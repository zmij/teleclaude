/**
 * Shows Telegram's "typing…" status in a chat while Claude works on a message
 * from it. Telegram clears the status after about five seconds, so it is
 * resent until a reply goes to that chat, or until the time limit passes
 * without one (the session may be busy, or decide not to answer).
 */

import { CHAT_ACTION_MAX_MS, type ChatAction } from "../shared/chat-actions.js";

/** How often the status is resent. */
export const TYPING_INTERVAL_MS = 4000;
/** How long the status is shown at most without a reply. */
export const TYPING_TIMEOUT_MS = CHAT_ACTION_MAX_MS;

export type { ChatAction } from "../shared/chat-actions.js";

export type SendTyping = (chatId: number, threadId?: number, action?: ChatAction) => Promise<void>;

interface Active {
  action: ChatAction;
  interval: NodeJS.Timeout;
  timeout: NodeJS.Timeout;
}

export class TypingIndicator {
  readonly #send: SendTyping;
  readonly #timeoutMs: number;
  readonly #log: (line: string) => void;
  readonly #active = new Map<string, Active>();

  constructor(
    send: SendTyping,
    options: { timeoutMs?: number; log?: (line: string) => void } = {},
  ) {
    this.#send = send;
    this.#timeoutMs = options.timeoutMs ?? TYPING_TIMEOUT_MS;
    this.#log = options.log ?? (() => {});
  }

  /**
   * Starts (or extends) the status in a chat and thread, replacing whatever
   * status this indicator showed there; `timeoutMs` overrides its time limit.
   * The same status already showing there is only extended: it is resent on
   * its own interval, not again at once (a runner asks every few seconds
   * while a turn runs, and each ask resending doubled the calls).
   */
  start(
    chatId: number,
    threadId?: number,
    action: ChatAction = "typing",
    timeoutMs: number = this.#timeoutMs,
  ): void {
    const key = keyOf(chatId, threadId);
    const showing = this.#active.get(key);
    if (showing !== undefined && showing.action === action) {
      clearTimeout(showing.timeout);
      showing.timeout = setTimeout(() => this.#clear(key), timeoutMs);
      showing.timeout.unref();
      return;
    }
    this.#clear(key);
    const send = () => {
      this.#send(chatId, threadId, action).catch((error: unknown) => {
        // A flood wait (429) is Telegram's, kept to by the switchboard and reported there:
        // not a line every few seconds for as long as it lasts.
        if ((error as { error_code?: unknown }).error_code === 429) {
          return;
        }
        this.#log(`showing "${action}" in chat ${chatId} failed: ${(error as Error).message}`);
      });
    };
    send();
    const interval = setInterval(send, TYPING_INTERVAL_MS);
    const timeout = setTimeout(() => this.#clear(key), timeoutMs);
    interval.unref();
    timeout.unref();
    this.#active.set(key, { action, interval, timeout });
  }

  /** Stops the status for a chat: in one thread, or in all its threads. */
  stop(chatId: number, threadId?: number): void {
    if (threadId !== undefined) {
      this.#clear(keyOf(chatId, threadId));
      return;
    }
    for (const key of [...this.#active.keys()]) {
      if (key === `${chatId}` || key.startsWith(`${chatId}:`)) {
        this.#clear(key);
      }
    }
  }

  /** Stops everything (on shutdown). */
  stopAll(): void {
    for (const key of [...this.#active.keys()]) {
      this.#clear(key);
    }
  }

  get activeChats(): number {
    return this.#active.size;
  }

  #clear(key: string): void {
    const active = this.#active.get(key);
    if (active !== undefined) {
      clearInterval(active.interval);
      clearTimeout(active.timeout);
      this.#active.delete(key);
    }
  }
}

function keyOf(chatId: number, threadId?: number): string {
  return threadId === undefined ? `${chatId}` : `${chatId}:${threadId}`;
}
