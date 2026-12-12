/**
 * The wrapper's link to the bot's sidecar: once claude reports its session
 * id, the wrapper registers as that session's wrapper (`wrap`), so the
 * owner's private-chat messages come here instead of to the session's
 * bridge; it sends the session's transcript back through the same
 * connection. The connection is made again when it drops.
 */
import type { Reply } from "../shared/client.js";
import type { RequestBody, SessionEvent, WrapResult } from "../shared/protocol.js";
import type { OwnerMessage, TelegramOut } from "./conversion.js";

/** The part of a sidecar connection the link uses. */
export interface LinkConnection {
  request(body: RequestBody): Promise<Reply>;
  onEvent(listener: (event: SessionEvent) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

export interface LinkDeps {
  /** Connects to the bot's sidecar, starting it if needed. */
  connect(): Promise<LinkConnection>;
  /** Waits `ms`; resolves early when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  log(line: string): void;
  debug(line: string): void;
}

/** Waits between reconnection attempts, growing up to the last value. */
export const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;
/** How long "typing…" shows while a turn runs, unless a message ends it first. */
export const TYPING_MS = 60_000;
/** How long a send waits for the link to come up before it is dropped. */
export const READY_WAIT_MS = 30_000;

interface Wrapped {
  connection: LinkConnection;
  sessionId: string;
  place: WrapResult;
}

export class SidecarLink implements TelegramOut {
  readonly #deps: LinkDeps;
  readonly #name: string;
  readonly #onMessage: (message: OwnerMessage) => void;
  readonly #onDraftStopped: ((draftId: number) => void) | undefined;
  #sessionId: string | undefined;
  #wrapped: Wrapped | undefined;
  #waiters: (() => void)[] = [];
  /** Wakes the run loop when the session id changes. */
  #wake: (() => void) | undefined;

  constructor(
    deps: LinkDeps,
    options: {
      name: string;
      onMessage: (message: OwnerMessage) => void;
      /** The owner pressed Stop under one of the wrapper's drafts. */
      onDraftStopped?: (draftId: number) => void;
    },
  ) {
    this.#deps = deps;
    this.#name = options.name;
    this.#onMessage = options.onMessage;
    this.#onDraftStopped = options.onDraftStopped;
  }

  /** The session claude runs (from its init event): wrap it, again if it changed. */
  setSession(sessionId: string): void {
    if (sessionId === this.#sessionId) {
      return;
    }
    this.#sessionId = sessionId;
    // A new session: drop the old wrap, the loop wraps the new one.
    this.#wrapped?.connection.close();
    this.#wake?.();
  }

  /** Whether the owner's chat is linked to the session now. */
  get linked(): boolean {
    return this.#wrapped !== undefined;
  }

  /** Keeps the link up until `signal` aborts. */
  async run(signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      const sessionId = this.#sessionId;
      if (sessionId === undefined) {
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        this.#wake = undefined;
        continue;
      }
      let connection: LinkConnection | undefined;
      try {
        connection = await this.#deps.connect();
        const closed = new Promise<void>((resolve) => connection?.onClose(resolve));
        connection.onEvent((event) => {
          if (event.type === "message") {
            this.#onMessage(event);
          } else if (event.type === "draft-stopped") {
            this.#onDraftStopped?.(event.draftId);
          }
        });
        const reply = await connection.request({ type: "wrap", sessionId, name: this.#name });
        const place = reply.wrap ?? { chatId: 0 };
        this.#wrapped = { connection, sessionId, place };
        this.#deps.log(
          `linked to the owner's chat${place.threadId === undefined ? "" : ` (topic ${place.threadId})`}`,
        );
        failures = 0;
        for (const wake of this.#waiters.splice(0)) {
          wake();
        }
        const aborted = new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        await Promise.race([closed, aborted]);
        this.#wrapped = undefined;
        if (signal.aborted) {
          connection.close();
          return;
        }
        if (this.#sessionId === sessionId) {
          this.#deps.log("the link to the sidecar dropped; linking again");
        }
      } catch (error) {
        this.#wrapped = undefined;
        connection?.close();
        if (failures === 0) {
          this.#deps.log(`linking to the sidecar failed: ${(error as Error).message}`);
        }
        failures += 1;
      }
      if (this.#sessionId !== sessionId) {
        continue;
      }
      const wait = RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)] ?? 1_000;
      await this.#deps.sleep(wait, signal);
    }
  }

  async send(
    text: string,
    options: { markdown?: boolean; silent?: boolean },
  ): Promise<number[] | undefined> {
    const wrapped = await this.#ready();
    if (wrapped === undefined) {
      this.#deps.log("a message for the owner was dropped: not linked to the sidecar");
      return undefined;
    }
    try {
      const reply = await wrapped.connection.request({
        type: "send",
        sessionId: wrapped.sessionId,
        text,
        chatId: wrapped.place.chatId,
        ...(wrapped.place.threadId !== undefined && { threadId: wrapped.place.threadId }),
        ...(options.markdown === true && { format: "markdown" as const }),
        ...(options.silent === true && { silent: true }),
      });
      return reply.sent?.messageIds;
    } catch (error) {
      this.#deps.log(`sending to the owner failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  async edit(messageId: number, text: string): Promise<void> {
    const wrapped = await this.#ready();
    if (wrapped === undefined) {
      return;
    }
    try {
      await wrapped.connection.request({
        type: "edit",
        sessionId: wrapped.sessionId,
        chatId: wrapped.place.chatId,
        messageId,
        text,
      });
    } catch (error) {
      this.#deps.debug(`editing the progress line failed: ${(error as Error).message}`);
    }
  }

  async draft(draftId: number, text: string): Promise<boolean> {
    // No waiting for the link: a draft is only worth showing now.
    const wrapped = this.#wrapped;
    if (wrapped === undefined) {
      return true;
    }
    try {
      await wrapped.connection.request({
        type: "draft",
        sessionId: wrapped.sessionId,
        draftId,
        text,
        markdown: true,
        canStop: true,
      });
      return true;
    } catch (error) {
      this.#deps.log(`a draft was refused: ${(error as Error).message}`);
      return false;
    }
  }

  async typing(): Promise<void> {
    const wrapped = this.#wrapped;
    if (wrapped === undefined) {
      return;
    }
    try {
      await wrapped.connection.request({
        type: "chat-action",
        sessionId: wrapped.sessionId,
        chatId: wrapped.place.chatId,
        ...(wrapped.place.threadId !== undefined && { threadId: wrapped.place.threadId }),
        action: "typing",
        durationMs: TYPING_MS,
      });
    } catch (error) {
      this.#deps.debug(`"typing…" failed: ${(error as Error).message}`);
    }
  }

  async transcribe(messageId: number): Promise<string | undefined> {
    const wrapped = await this.#ready();
    if (wrapped === undefined) {
      return undefined;
    }
    try {
      const reply = await wrapped.connection.request({
        type: "transcribe",
        sessionId: wrapped.sessionId,
        chatId: wrapped.place.chatId,
        messageId,
      });
      return reply.transcript?.text;
    } catch (error) {
      this.#deps.log(`transcribing a voice message failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** The link, waiting up to READY_WAIT_MS for it. */
  async #ready(): Promise<Wrapped | undefined> {
    if (this.#wrapped !== undefined) {
      return this.#wrapped;
    }
    const controller = new AbortController();
    await Promise.race([
      new Promise<void>((resolve) => this.#waiters.push(resolve)),
      this.#deps.sleep(READY_WAIT_MS, controller.signal),
    ]);
    controller.abort();
    return this.#wrapped;
  }
}
