/**
 * Shows Telegram's "typing…" status in a chat while Claude works on a message
 * from it. Telegram clears the status after about five seconds, so it is
 * resent until a reply goes to that chat, or until the time limit passes
 * without one (the session may be busy, or decide not to answer).
 *
 * One status per chat, not per topic: each topic (thread) that wants one is
 * remembered, with its own action and time limit, but a chat has one loop,
 * which shows the status of the topic whose ask started most recently. A
 * chat whose sessions each work in a topic of their own (a runner's sessions
 * in the owner's chat) asked Telegram for a status per topic every few
 * seconds, most of the calls that chat made; Telegram's flood control counts
 * them per chat. When that topic's ask ends, the loop goes on with the
 * newest one still asking.
 */

import { CHAT_ACTION_MAX_MS, type ChatAction } from "../shared/chat-actions.js";

/** How often the status is resent. */
export const TYPING_INTERVAL_MS = 4000;
/** How long the status is shown at most without a reply. */
export const TYPING_TIMEOUT_MS = CHAT_ACTION_MAX_MS;

export type { ChatAction } from "../shared/chat-actions.js";

export type SendTyping = (chatId: number, threadId?: number, action?: ChatAction) => Promise<void>;

/** A topic's ask for a status: its action and time limit. */
interface Ask {
  threadId: number | undefined;
  action: ChatAction;
  timeout: NodeJS.Timeout;
  /** When it started (a new ask, not an extension), for which topic shows: a counter. */
  order: number;
}

/** A chat's one loop, and the topics asking. */
interface ChatLoop {
  /** By thread key (`-` for none). */
  asks: Map<string, Ask>;
  interval: NodeJS.Timeout | undefined;
}

export class TypingIndicator {
  readonly #send: SendTyping;
  readonly #timeoutMs: number;
  readonly #log: (line: string) => void;
  readonly #chats = new Map<number, ChatLoop>();
  #order = 0;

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
   * The same status already asked for there is only extended: it is resent on
   * the chat's interval, not again at once (a runner asks every few seconds
   * while a turn runs, and each ask resending doubled the calls). A new ask
   * (or another action) shows at once, in its topic, and that topic is the
   * chat's from then on.
   */
  start(
    chatId: number,
    threadId?: number,
    action: ChatAction = "typing",
    timeoutMs: number = this.#timeoutMs,
  ): void {
    const key = threadKey(threadId);
    let chat = this.#chats.get(chatId);
    const asked = chat?.asks.get(key);
    if (chat !== undefined && asked !== undefined && asked.action === action) {
      clearTimeout(asked.timeout);
      asked.timeout = this.#limit(chatId, key, timeoutMs);
      return;
    }
    if (chat === undefined) {
      chat = { asks: new Map(), interval: undefined };
      this.#chats.set(chatId, chat);
    }
    if (asked !== undefined) {
      clearTimeout(asked.timeout);
    }
    this.#order += 1;
    chat.asks.set(key, {
      threadId,
      action,
      timeout: this.#limit(chatId, key, timeoutMs),
      order: this.#order,
    });
    // Shown at once in its topic; the chat's loop starts over from now.
    this.#show(chatId, chat);
    if (chat.interval !== undefined) {
      clearInterval(chat.interval);
    }
    const loop = chat;
    chat.interval = setInterval(() => this.#show(chatId, loop), TYPING_INTERVAL_MS);
    chat.interval.unref();
  }

  /** Stops the status for a chat: in one thread, or in all its threads. */
  stop(chatId: number, threadId?: number): void {
    if (threadId !== undefined) {
      this.#end(chatId, threadKey(threadId));
      return;
    }
    const chat = this.#chats.get(chatId);
    if (chat === undefined) {
      return;
    }
    for (const ask of chat.asks.values()) {
      clearTimeout(ask.timeout);
    }
    chat.asks.clear();
    this.#drop(chatId, chat);
  }

  /** Stops everything (on shutdown). */
  stopAll(): void {
    for (const chatId of [...this.#chats.keys()]) {
      this.stop(chatId);
    }
  }

  /** The chats with a status loop running (one each, whatever their topics ask). */
  get activeChats(): number {
    return this.#chats.size;
  }

  /** The topics asking for a status, over all chats. */
  get activeTopics(): number {
    let count = 0;
    for (const chat of this.#chats.values()) {
      count += chat.asks.size;
    }
    return count;
  }

  #limit(chatId: number, key: string, timeoutMs: number): NodeJS.Timeout {
    const timeout = setTimeout(() => this.#end(chatId, key), timeoutMs);
    timeout.unref();
    return timeout;
  }

  /** One topic's ask ends: the loop goes on with the newest other one, or stops. */
  #end(chatId: number, key: string): void {
    const chat = this.#chats.get(chatId);
    const ask = chat?.asks.get(key);
    if (chat === undefined || ask === undefined) {
      return;
    }
    clearTimeout(ask.timeout);
    chat.asks.delete(key);
    if (chat.asks.size === 0) {
      this.#drop(chatId, chat);
    }
  }

  #drop(chatId: number, chat: ChatLoop): void {
    if (chat.interval !== undefined) {
      clearInterval(chat.interval);
    }
    this.#chats.delete(chatId);
  }

  /** Sends the status of the chat's newest ask. */
  #show(chatId: number, chat: ChatLoop): void {
    let newest: Ask | undefined;
    for (const ask of chat.asks.values()) {
      if (newest === undefined || ask.order > newest.order) {
        newest = ask;
      }
    }
    if (newest === undefined) {
      return;
    }
    const { action } = newest;
    this.#send(chatId, newest.threadId, action).catch((error: unknown) => {
      // A flood wait (429) is Telegram's, kept to by the switchboard and reported there:
      // not a line every few seconds for as long as it lasts.
      if ((error as { error_code?: unknown }).error_code === 429) {
        return;
      }
      this.#log(`showing "${action}" in chat ${chatId} failed: ${(error as Error).message}`);
    });
  }
}

function threadKey(threadId: number | undefined): string {
  return threadId === undefined ? "-" : String(threadId);
}
