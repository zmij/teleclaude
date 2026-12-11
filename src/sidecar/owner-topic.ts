import type { SendMediaOptions, SendOptions, TelegramPort } from "./telegram.js";

/**
 * Where the sidecar's own messages to the owner go when the owner's private
 * chat with the bot has topics (threaded DMs).
 *
 * A message sent there without a thread lands outside every topic, where the
 * owner neither sees it next to the conversation nor can use its buttons. So a
 * message to the owner's chat that names no thread goes to the topic of the
 * owner's latest message there. A chat without topics, or an owner whose
 * latest message was in none, keeps getting messages without a thread.
 */
export class OwnerTopic {
  readonly #ownerId: number;
  readonly #load: () => number | undefined;
  /** null: not loaded from the store yet. */
  #thread: number | undefined | null = null;

  /** `load` reads the thread of the owner's latest stored message in their chat. */
  constructor(ownerId: number, load: () => number | undefined) {
    this.#ownerId = ownerId;
    this.#load = load;
  }

  /** Notes a message the owner sent in their private chat with the bot. */
  seen(chatId: number, fromId: number | undefined, threadId: number | undefined): void {
    if (chatId === this.#ownerId && fromId === this.#ownerId) {
      this.#thread = threadId;
    }
  }

  /** The thread the owner was last active in, if any. */
  current(): number | undefined {
    if (this.#thread === null) {
      try {
        this.#thread = this.#load();
      } catch {
        // The store may be what is failing; send without a thread, as before.
        return undefined;
      }
    }
    return this.#thread;
  }

  /** The thread a message to `chatId` goes to: the one given, else the owner's. */
  resolve(chatId: number, threadId: number | undefined): number | undefined {
    return threadId !== undefined || chatId !== this.#ownerId ? threadId : this.current();
  }
}

/**
 * A port whose text and media sends to the owner's chat without a thread go
 * to the owner's topic (see OwnerTopic). Everything else passes through.
 */
export function ownerTopicPort(port: TelegramPort, topic: OwnerTopic): TelegramPort {
  const send = (chatId: number, text: string, options: SendOptions = {}) =>
    port.send(chatId, text, withThread(topic, chatId, options));
  const sendMedia = (
    chatId: number,
    files: Parameters<TelegramPort["sendMedia"]>[1],
    options: SendMediaOptions,
  ) => port.sendMedia(chatId, files, withThread(topic, chatId, options));
  return new Proxy(port, {
    get(target, property) {
      if (property === "send") {
        return send;
      }
      if (property === "sendMedia") {
        return sendMedia;
      }
      const value = Reflect.get(target, property, target) as unknown;
      // Bound, so implementations with private fields keep working.
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function withThread<T extends { threadId?: number | undefined; ephemeral?: unknown }>(
  topic: OwnerTopic,
  chatId: number,
  options: T,
): T {
  if (options.threadId !== undefined || options.ephemeral !== undefined) {
    return options;
  }
  const threadId = topic.resolve(chatId, undefined);
  return threadId === undefined ? options : { ...options, threadId };
}
