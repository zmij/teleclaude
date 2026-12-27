import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import type { EndpointDefinition } from "../extension-sdk/index.js";
import type { Logger } from "../shared/telemetry/logger.js";
import { HEALTH_PATH, MAX_WEBHOOK_BODY_BYTES, type WebhooksConfig } from "../shared/webhooks.js";
import { type HttpRoutes, limitBody, type StreamRouteDefinition } from "./http-routes.js";

/**
 * How long an extension's endpoint's or a core route's body may take to arrive (streamed routes
 * and the Mini Apps: a stall timeout instead).
 */
const REQUEST_TIMEOUT_MS = 30_000;
/** How long a streamed body, or a Mini App's, may stall, unless its route says. */
const STREAM_IDLE_MS = 60_000;

type DeadlineRequest = IncomingMessage & {
  clearDeadline?: () => void;
  /** Set while the body is held to a stall timeout: its reader calls it as bytes arrive. */
  bodyProgress?: () => void;
};

/**
 * Tells the listener that a request's body is still arriving, when it is held to a stall
 * timeout (the Mini Apps' bodies, read in apps-http.ts); nothing otherwise.
 */
export function bodyProgress(req: IncomingMessage): void {
  (req as DeadlineRequest).bodyProgress?.();
}

/**
 * The webhook listener (`webhooks:`): a small HTTP server in one bot's
 * switchboard, usually on 127.0.0.1 behind a tunnel. Under its base path it
 * answers `/health`, the endpoints extensions register (GitHub's deliveries
 * at `/webhooks/github` among them: extensions/github/webhook.ts), and the
 * Mini Apps (`apps:`). An endpoint's method and body cap are checked here;
 * the rest (a signature, the payload) is the extension's. The core's routes
 * (http-routes.ts, the one-shot links among them) come first, and may stream
 * their bodies.
 *
 * Bodies are never logged, nor are paths (a one-shot link's holds its token).
 */

export interface WebhookServerDeps {
  config: WebhooksConfig;
  events: Logger;
  /**
   * Other paths under the base path (Mini Apps, `apps:`), given the path after
   * the base; resolves false when it isn't theirs (answered 404).
   */
  apps?: (req: IncomingMessage, res: ServerResponse, path: string) => Promise<boolean>;
  /**
   * A WebSocket upgrade at a path under the base path (the app rooms' relay,
   * docs/design/app-rooms.md): true when it took the socket; refused with 404
   * otherwise.
   */
  upgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer, path: string) => boolean;
  /** An extension's endpoint at a path under the base path (docs/design/extensions.md). */
  endpoint?: (path: string) => EndpointDefinition | undefined;
  /** The core's routes (http-routes.ts), asked first. */
  routes?: HttpRoutes;
  /** Whether an app's mount holds a path: an extension's endpoint is not served there. */
  appHolds?: (path: string) => boolean;
  now?: () => number;
  /** REQUEST_TIMEOUT_MS and STREAM_IDLE_MS (tests shorten them). */
  requestTimeoutMs?: number;
  idleMs?: number;
}

export class WebhookServer {
  readonly #deps: WebhookServerDeps;
  #server: Server | undefined;
  #listening = false;
  #error: string | undefined;

  constructor(deps: WebhookServerDeps) {
    this.#deps = deps;
  }

  /** Starts listening; never rejects (a failure is logged and shown in status). */
  async start(): Promise<void> {
    const { host, port } = this.#deps.config;
    const server = createServer((req, res) => {
      deadline(req, res, this.#deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS);
      this.#handle(req, res).catch((error: unknown) => {
        this.#deps.events.warn("webhook.failed", "handling a webhook request failed", {
          error: (error as Error).message,
        });
        if (!res.headersSent) {
          answer(res, 500, "error");
        }
      });
    });
    // Slow clients don't hold the listener up. The body's deadline is set per
    // request (deadline below), not here: a streamed upload, or a Mini App's
    // large body, may take far longer than 30 s, so it is held to a stall
    // timeout instead (stall below). The headers' timeout holds for all.
    server.requestTimeout = 0;
    server.headersTimeout = 15_000;
    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      socket.on("error", () => {
        // A peer that went away: the socket's owner hears "close".
      });
      const base = this.#deps.config.basePath;
      const path = (req.url ?? "/").split("?")[0] ?? "/";
      const taken =
        path.startsWith(base) && this.#deps.upgrade?.(req, socket, head, path.slice(base.length));
      if (taken !== true) {
        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      }
    });
    this.#server = server;
    await new Promise<void>((resolve) => {
      server.once("error", (error) => {
        this.#error = (error as Error).message;
        this.#deps.events.warn("webhook.listen_failed", "the webhook listener could not start", {
          error: this.#error,
          host,
          port,
        });
        resolve();
      });
      server.listen(port, host, () => {
        this.#listening = true;
        this.#deps.events.info("webhook.listening", "the webhook listener is up", {
          host,
          port: this.port ?? port,
          base_path: this.#deps.config.basePath,
        });
        resolve();
      });
    });
  }

  /** The bound port (tests listen on port 0). */
  get port(): number | undefined {
    const address = this.#server?.address();
    return address !== null && typeof address === "object"
      ? (address as AddressInfo).port
      : undefined;
  }

  async close(): Promise<void> {
    const server = this.#server;
    this.#server = undefined;
    this.#listening = false;
    if (server === undefined) {
      return;
    }
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** One line for status. */
  describe(): string {
    const { host, port, basePath } = this.#deps.config;
    const where = `${host}:${this.port ?? port}${basePath}`;
    if (!this.#listening) {
      return `webhooks: not listening on ${where}${this.#error !== undefined ? ` (${this.#error})` : ""}`;
    }
    return `webhooks: listening on ${where}`;
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const base = this.#deps.config.basePath;
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    if (path === `${base}${HEALTH_PATH}`) {
      answer(res, req.method === "GET" || req.method === "HEAD" ? 200 : 405, "ok");
      return;
    }
    const apps = this.#deps.apps;
    const sub = path.slice(base.length);
    const route = path.startsWith(base) ? this.#deps.routes?.match(sub) : undefined;
    if (route !== undefined) {
      if (route.body === "stream") {
        await this.#stream(req, res, route, sub);
      } else {
        await this.#endpoint(req, res, route, sub);
      }
      return;
    }
    const held = path.startsWith(base) && this.#deps.appHolds?.(sub) === true;
    const endpoint = path.startsWith(base) && !held ? this.#deps.endpoint?.(sub) : undefined;
    if (endpoint !== undefined) {
      await this.#endpoint(req, res, endpoint, sub);
      return;
    }
    if (
      apps !== undefined &&
      path.startsWith(base) &&
      sub.startsWith("/") &&
      !sub.startsWith("/webhooks/")
    ) {
      // A Mini App's body is as large as the bot lets it be (apps.links.upload-max-size): it
      // may take long; a stall may not. The watch ends with the body.
      stall(req, this.#deps.idleMs ?? STREAM_IDLE_MS);
      if (await apps(req, res, sub)) {
        return;
      }
    }
    answer(res, 404, "not found");
  }

  /**
   * An extension's endpoint: its methods and body cap are checked here, the
   * rest (a signature, the payload) is the extension's. Its `after` work runs
   * once the answer went out.
   */
  async #endpoint(
    req: IncomingMessage,
    res: ServerResponse,
    endpoint: EndpointDefinition,
    sub: string,
  ): Promise<void> {
    const method = req.method ?? "GET";
    const methods = endpoint.methods ?? ["POST"];
    if (!(methods as readonly string[]).includes(method)) {
      answer(res, 405, `${methods.join(", ")} only`);
      req.resume();
      return;
    }
    const cap = endpoint.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > cap) {
      answer(res, 413, "too large");
      req.resume();
      return;
    }
    const body = await readBody(req, cap);
    if (body === undefined) {
      answer(res, 413, "too large");
      return;
    }
    const headers = headersOf(req);
    const url = new URL(req.url ?? "/", "http://listener");
    const result = await endpoint.handle({
      method,
      path: sub,
      query: url.searchParams,
      headers,
      body,
    });
    res.writeHead(result.status, {
      "content-type": result.contentType ?? "text/plain; charset=utf-8",
      ...result.headers,
    });
    res.end(result.body);
    await result.after?.();
  }

  /**
   * A streamed route: the method, the declared length and the stall timeout
   * are checked here; the handler reads the body with its own cap. A body
   * left unread (or cut off) closes the connection after the answer.
   */
  async #stream(
    req: IncomingMessage,
    res: ServerResponse,
    route: StreamRouteDefinition,
    sub: string,
  ): Promise<void> {
    const method = req.method ?? "GET";
    const refuse = (status: number, text: string): void => {
      res.setHeader("connection", "close");
      answer(res, status, text);
      res.once("finish", () => req.destroy());
    };
    if (!(route.methods as readonly string[]).includes(method)) {
      refuse(405, `${route.methods.join(", ")} only`);
      return;
    }
    const raw = req.headers["content-length"];
    const declared = raw === undefined ? undefined : Number(raw);
    if (declared !== undefined && (!Number.isSafeInteger(declared) || declared < 0)) {
      refuse(400, "bad Content-Length");
      return;
    }
    const chunked = req.headers["transfer-encoding"] !== undefined;
    if (declared === undefined && chunked && route.requireLength === true) {
      refuse(411, "Content-Length required");
      return;
    }
    if (declared !== undefined && declared > route.maxBodyBytes) {
      refuse(413, "too large");
      return;
    }
    // The body may take long; a stall may not.
    const clear = stall(req, route.idleMs ?? this.#deps.idleMs ?? STREAM_IDLE_MS);
    const touch = (): void => bodyProgress(req);
    const url = new URL(req.url ?? "/", "http://listener");
    let read = false;
    try {
      const result = await route.handle({
        method,
        path: sub,
        query: url.searchParams,
        headers: headersOf(req),
        ...(declared !== undefined && { length: declared }),
        body: (cap) => {
          if (read) {
            throw new Error("the body is read once");
          }
          read = true;
          return limitBody(req, cap, declared, touch);
        },
        discard: () => {
          read = true;
        },
      });
      const unread = !req.complete;
      res.writeHead(result.status, {
        "content-type": result.contentType ?? "text/plain; charset=utf-8",
        ...(unread && { connection: "close" }),
        ...result.headers,
      });
      res.end(result.body);
      if (unread) {
        res.once("finish", () => req.destroy());
      }
      await result.after?.();
    } finally {
      clear();
    }
  }
}

/**
 * A request's body must arrive within REQUEST_TIMEOUT_MS, as the server's own
 * requestTimeout did; a stall timeout (stall) lifts it (`clearDeadline`).
 */
function deadline(req: IncomingMessage, res: ServerResponse, timeoutMs: number): void {
  if (req.complete) {
    return;
  }
  const timer = setTimeout(() => {
    if (!req.complete) {
      req.socket.destroy();
    }
  }, timeoutMs);
  timer.unref?.();
  const clear = (): void => clearTimeout(timer);
  req.once("end", clear);
  req.once("close", clear);
  res.once("finish", clear);
  (req as DeadlineRequest).clearDeadline = clear;
}

/**
 * Holds a request's body to a stall timeout instead of the deadline: the
 * connection is dropped only when no bytes came for `idleMs` (its reader
 * calls bodyProgress as they come). Returns what ends the watch.
 */
function stall(req: IncomingMessage, idleMs: number): () => void {
  const timed = req as DeadlineRequest;
  timed.clearDeadline?.();
  let idle: NodeJS.Timeout | undefined;
  timed.bodyProgress = (): void => {
    clearTimeout(idle);
    if (!req.complete) {
      idle = setTimeout(() => req.socket.destroy(), idleMs);
      idle.unref?.();
    }
  };
  timed.bodyProgress();
  const clear = (): void => clearTimeout(idle);
  req.once("end", clear);
  req.once("close", clear);
  return clear;
}

/** The request's headers: lower-case names, repeated ones joined. */
function headersOf(req: IncomingMessage): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return headers;
}

function answer(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text === "" ? undefined : `${text}\n`);
}

/** The body, or undefined once it grows past the cap (the rest is drained, not kept). */
async function readBody(req: IncomingMessage, cap: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  let over = false;
  for await (const chunk of req) {
    const data = chunk as Buffer;
    size += data.length;
    if (size > cap) {
      over = true;
      continue;
    }
    chunks.push(data);
  }
  return over ? undefined : Buffer.concat(chunks);
}
