import type { PeerLimits } from "../shared/config.js";

/**
 * Loop guards for peer bots. Telegram leaves stopping bot-to-bot loops to the
 * bots, so per chat the switchboard holds back peer messages:
 *
 * - over `ratePerMinute` delivered in the last minute (`peer-rate-limited`);
 * - after `maxChain` delivered in a row with no person writing in the chat
 *   (`peer-loop`), until a person writes there again.
 *
 * Held-back messages are stored, not delivered. The first one held back in a
 * chat asks for a notice to the owner, at most once per cooldown per chat.
 * Pure apart from the clock.
 */

export type PeerVerdict = "deliver" | "peer-rate-limited" | "peer-loop";

export interface PeerAdmission {
  verdict: PeerVerdict;
  /** A guard just started holding messages back in this chat and the owner should hear of it. */
  notify: boolean;
}

interface ChatState {
  /** When delivered peer messages went out within the last minute. */
  recent: number[];
  /** Peer messages delivered since a person last wrote. */
  chain: number;
  /** Whether the last peer message was held back (so a notice isn't repeated for each). */
  holding: boolean;
  /** When the owner was last told about this chat. */
  notifiedAt?: number;
}

const MINUTE_MS = 60_000;

export class PeerGuard {
  readonly #limits: PeerLimits;
  readonly #cooldownMs: number;
  readonly #now: () => number;
  readonly #chats = new Map<number, ChatState>();

  constructor(limits: PeerLimits, cooldownMs: number, now: () => number = Date.now) {
    this.#limits = limits;
    this.#cooldownMs = cooldownMs;
    this.#now = now;
  }

  /** A person (not a bot) wrote in the chat: the chain starts over. */
  human(chatId: number): void {
    const state = this.#chats.get(chatId);
    if (state !== undefined) {
      state.chain = 0;
      state.holding = false;
    }
  }

  /** Whether a peer message that would be delivered in this chat may go; counts it if so. */
  admit(chatId: number): PeerAdmission {
    const now = this.#now();
    const state = this.#chats.get(chatId) ?? { recent: [], chain: 0, holding: false };
    this.#chats.set(chatId, state);
    state.recent = state.recent.filter((at) => now - at < MINUTE_MS);
    const verdict: PeerVerdict =
      state.chain >= this.#limits.maxChain
        ? "peer-loop"
        : state.recent.length >= this.#limits.ratePerMinute
          ? "peer-rate-limited"
          : "deliver";
    if (verdict === "deliver") {
      state.recent.push(now);
      state.chain += 1;
      state.holding = false;
      return { verdict, notify: false };
    }
    const starts = !state.holding;
    state.holding = true;
    const cooled = state.notifiedAt === undefined || now - state.notifiedAt >= this.#cooldownMs;
    const notify = starts && cooled;
    if (notify) {
      state.notifiedAt = now;
    }
    return { verdict, notify };
  }
}

/** What the owner is told when a guard holds peer messages back in a chat. */
export function peerGuardNotice(verdict: Exclude<PeerVerdict, "deliver">, chat: string): string {
  return verdict === "peer-loop"
    ? `Peer bots have written too many messages in a row in ${chat} with no person in between; ` +
        "their messages are stored but not passed on until someone writes there."
    : `Peer bots are writing too fast in ${chat}; their messages are stored but not passed on ` +
        "until the rate drops.";
}
