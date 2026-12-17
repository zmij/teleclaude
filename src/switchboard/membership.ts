import type { GroupInfo } from "../shared/protocol.js";
import type { BotMembership } from "./admin-store.js";

/** How long after a failed lookup the same group is asked about again. */
export const MEMBERSHIP_RETRY_MS = 10 * 60_000;

export interface MembershipLearnerDeps {
  /** The bot's role and rights in a group (getChat + getChatMember). */
  lookup: (chatId: number) => Promise<GroupInfo>;
  /** The stored membership of a group, if any. */
  membership: (chatId: number) => BotMembership | undefined;
  setMembership: (membership: BotMembership) => void;
  /** Reports a lookup: learned (with the status) or failed (with the error). No message text. */
  report: (
    outcome:
      | { kind: "learned"; chatId: number; status: string }
      | { kind: "failed"; chatId: number; error: string },
  ) => void;
  now?: () => number;
  retryMs?: number;
}

/**
 * Learns the bot's membership of groups it hears from but has no record of.
 *
 * The membership table is filled from `my_chat_member` updates, which a bot
 * added while its switchboard was not running (or longer ago than Telegram keeps
 * updates) never receives. Any update from a group shows the bot is there, so
 * the first one from a group without a record asks Telegram once and records
 * the answer. A stored record is never overwritten here: `my_chat_member`
 * stays the authority once there is one.
 */
export class MembershipLearner {
  readonly #deps: MembershipLearnerDeps;
  readonly #now: () => number;
  readonly #retryMs: number;
  /** Groups being asked about now. */
  readonly #inFlight = new Map<number, Promise<void>>();
  /** Groups whose lookup failed, with when they may be asked about again. */
  readonly #retryAt = new Map<number, number>();

  constructor(deps: MembershipLearnerDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#retryMs = deps.retryMs ?? MEMBERSHIP_RETRY_MS;
  }

  /**
   * An update came from this chat: if it is a group with no stored
   * membership, start a lookup in the background (never awaited by the
   * caller). Returns the lookup's promise, or undefined when none starts.
   */
  observe(chatId: number): Promise<void> | undefined {
    if (chatId >= 0 || this.#deps.membership(chatId) !== undefined) {
      return undefined;
    }
    if (this.#inFlight.has(chatId)) {
      return undefined;
    }
    const retryAt = this.#retryAt.get(chatId);
    if (retryAt !== undefined && this.#now() < retryAt) {
      return undefined;
    }
    const lookup = this.#learn(chatId).finally(() => this.#inFlight.delete(chatId));
    this.#inFlight.set(chatId, lookup);
    return lookup;
  }

  /** Looks up the given groups one after another (those still without a record). */
  async backfill(chatIds: readonly number[]): Promise<void> {
    for (const chatId of chatIds) {
      await this.observe(chatId);
    }
  }

  /** Settles once every lookup now running has finished (for tests and shutdown). */
  async idle(): Promise<void> {
    await Promise.all(this.#inFlight.values());
  }

  async #learn(chatId: number): Promise<void> {
    let info: GroupInfo;
    try {
      info = await this.#deps.lookup(chatId);
    } catch (error) {
      this.#retryAt.set(chatId, this.#now() + this.#retryMs);
      this.#deps.report({ kind: "failed", chatId, error: (error as Error).message });
      return;
    }
    this.#retryAt.delete(chatId);
    try {
      // A my_chat_member update may have arrived meanwhile; it wins.
      if (this.#deps.membership(chatId) !== undefined) {
        return;
      }
      this.#deps.setMembership({
        chatId,
        chatType: info.type,
        ...(info.title !== undefined && { title: info.title }),
        status: info.status,
        rights: info.rights,
        updatedAt: this.#now(),
      });
    } catch (error) {
      // The store may be closing; nobody awaits this, so never reject.
      this.#retryAt.set(chatId, this.#now() + this.#retryMs);
      this.#deps.report({ kind: "failed", chatId, error: (error as Error).message });
      return;
    }
    this.#deps.report({ kind: "learned", chatId, status: info.status });
  }
}
