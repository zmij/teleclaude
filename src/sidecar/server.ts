import { chmod } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { encode, NdjsonDecoder } from "../shared/ndjson.js";
import {
  type ErrorCode,
  parseRequest,
  type Request,
  type Response,
  type ServerMessage,
} from "../shared/protocol.js";
import { Attachments, type ConnectionId, type Effect } from "./attachment.js";

/** Where messages for the Telegram owner go. Implemented by the Telegram adapter. */
export interface OwnerChannel {
  send(text: string): Promise<void>;
}

export interface SidecarServerOptions {
  owner: OwnerChannel;
  /** How long to wait with no registered session before {@link onIdle} fires. */
  idleTimeoutMs: number;
  /** Called once the sidecar has been idle for {@link idleTimeoutMs}. */
  onIdle: () => void;
  /** Diagnostic log; never receives message contents or secrets. */
  log?: (line: string) => void;
}

/** Reply to the owner when nobody can receive their message. */
export const NO_SESSION_REPLY = "No Claude session is attached to this bot.";

/**
 * The sidecar's IPC endpoint: accepts bridge and ctl connections on a Unix
 * socket, applies their requests to the attachment registry and delivers the
 * resulting events. Telegram stays outside: owner messages come in through
 * {@link deliverOwnerMessage} and go out through the {@link OwnerChannel}.
 */
export class SidecarServer {
  readonly #attachments = new Attachments();
  readonly #connections = new Map<ConnectionId, Socket>();
  readonly #options: SidecarServerOptions;
  readonly #server: Server;
  #nextConnection = 1;
  #idleTimer: NodeJS.Timeout | undefined;

  constructor(options: SidecarServerOptions) {
    this.#options = options;
    this.#server = createServer((socket) => this.#accept(socket));
  }

  /** Starts listening on a Unix socket path, accessible by the owning user only. */
  async listen(socketPath: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(socketPath, () => {
        this.#server.off("error", reject);
        resolve();
      });
    });
    await chmod(socketPath, 0o600);
    this.#armIdleTimer();
  }

  /** Stops accepting connections and closes the open ones. */
  async close(): Promise<void> {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = undefined;
    for (const socket of this.#connections.values()) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  /** Routes a message from the Telegram owner to the attached session. */
  async deliverOwnerMessage(text: string): Promise<void> {
    const attached = this.#attachments.attached;
    if (attached === undefined) {
      await this.#sendToOwner(NO_SESSION_REPLY);
      return;
    }
    this.#write(attached.connection, { type: "event", event: { type: "message", text } });
  }

  /** Number of registered sessions. */
  get sessions(): number {
    return this.#attachments.size;
  }

  #accept(socket: Socket): void {
    const connection = this.#nextConnection++;
    this.#connections.set(connection, socket);
    socket.setEncoding("utf8");
    const decoder = new NdjsonDecoder();
    // Requests on one connection are handled strictly in order.
    let queue = Promise.resolve();

    socket.on("data", (chunk: string) => {
      let values: unknown[];
      try {
        values = decoder.push(chunk);
      } catch (error) {
        this.#log(`connection ${connection}: ${(error as Error).message}; closing`);
        socket.destroy();
        return;
      }
      for (const value of values) {
        queue = queue.then(() => this.#handle(connection, value));
      }
    });
    socket.on("error", (error) => this.#log(`connection ${connection}: ${error.message}`));
    socket.on("close", () => {
      this.#connections.delete(connection);
      void this.#apply(this.#attachments.unregister(connection));
      this.#armIdleTimer();
    });
  }

  async #handle(connection: ConnectionId, value: unknown): Promise<void> {
    let request: Request;
    try {
      request = parseRequest(value);
    } catch (error) {
      const id = (value as { id?: unknown } | null)?.id;
      this.#respond(connection, typeof id === "number" ? id : 0, "bad-request", error as Error);
      return;
    }
    const { id, sessionId } = request;
    switch (request.type) {
      case "register": {
        let effects: Effect[];
        try {
          effects = this.#attachments.register(connection, sessionId, request.label);
        } catch (error) {
          this.#respond(connection, id, "bad-request", error as Error);
          return;
        }
        clearTimeout(this.#idleTimer);
        this.#idleTimer = undefined;
        this.#write(connection, { type: "response", id, ok: true });
        await this.#apply(effects);
        return;
      }
      case "attach": {
        const result = this.#attachments.attach(sessionId);
        if (!result.ok) {
          this.#respond(connection, id, "not-registered", "session has no bridge connected");
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        await this.#apply(result.effects);
        return;
      }
      case "detach": {
        const effects = this.#attachments.detach(sessionId);
        this.#write(connection, { type: "response", id, ok: true });
        await this.#apply(effects);
        return;
      }
      case "status":
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          status: this.#attachments.status(sessionId),
        });
        return;
      case "send": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can send");
          return;
        }
        try {
          await this.#options.owner.send(request.text);
        } catch (error) {
          this.#respond(connection, id, "send-failed", error as Error);
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
    }
  }

  async #apply(effects: Effect[]): Promise<void> {
    for (const effect of effects) {
      if (effect.kind === "session") {
        this.#write(effect.connection, { type: "event", event: effect.event });
      } else {
        await this.#sendToOwner(effect.text);
      }
    }
  }

  async #sendToOwner(text: string): Promise<void> {
    try {
      await this.#options.owner.send(text);
    } catch (error) {
      this.#log(`notifying the owner failed: ${(error as Error).message}`);
    }
  }

  #respond(connection: ConnectionId, id: number, error: ErrorCode, cause: Error | string): void {
    const message = typeof cause === "string" ? cause : cause.message;
    const response: Response = { type: "response", id, ok: false, error, message };
    this.#write(connection, response);
  }

  #write(connection: ConnectionId, message: ServerMessage): void {
    const socket = this.#connections.get(connection);
    if (socket !== undefined && !socket.destroyed) {
      socket.write(encode(message));
    }
  }

  #armIdleTimer(): void {
    if (this.#attachments.size > 0 || this.#idleTimer !== undefined || !this.#server.listening) {
      return;
    }
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined;
      if (this.#attachments.size === 0) {
        this.#options.onIdle();
      }
    }, this.#options.idleTimeoutMs);
    this.#idleTimer.unref();
  }

  #log(line: string): void {
    this.#options.log?.(line);
  }
}
