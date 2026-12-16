/**
 * Where the switchboard's own messages to the owner go when the owner's private
 * chat with the bot has topics (threaded DMs).
 *
 * A message sent there without a thread lands outside every topic, where the
 * owner neither sees it next to the conversation nor can use its buttons. So a
 * message to the owner's chat that names no thread goes to the topic of the
 * owner's latest message there. A chat without topics, or an owner whose
 * latest message was in none, keeps getting messages without a thread, or
 * the General topic (see dm-topics.ts, which wraps the port).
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

  /** The owner's active topic is gone (deleted): forgotten until the owner writes again. */
  gone(threadId: number): void {
    if (this.#thread === threadId) {
      this.#thread = undefined;
    }
  }

  /** The thread a message to `chatId` goes to: the one given, else the owner's. */
  resolve(chatId: number, threadId: number | undefined): number | undefined {
    return threadId !== undefined || chatId !== this.#ownerId ? threadId : this.current();
  }
}
