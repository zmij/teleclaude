/**
 * Messages one session sent another that the other has not answered yet
 * (docs/routing.md, "Messages between sessions"): when the recipient runs
 * out of its usage limits before it answers, the sender is told it can't
 * (a `session-message-failed` event), instead of waiting for an answer that
 * will not come.
 *
 * An answer is any session-send from the recipient that reaches the sender:
 * a message to it, or an answer to its multicast. It answers every message
 * the sender had pending with the recipient, not one in particular. Entries
 * are kept for a day at most, and a few per recipient.
 */

/** How long a delivered message counts as waiting for its answer. */
export const UNANSWERED_TTL_MS = 24 * 60 * 60 * 1000;
/** At most this many unanswered messages per recipient (the oldest go first). */
export const MAX_UNANSWERED_PER_RECIPIENT = 20;
/** How many characters of a message's text its excerpt keeps. */
export const EXCERPT_LENGTH = 80;

/** One delivered message still waiting for its answer. */
export interface UnansweredMessage {
  /** The sending session: its harness session and identity, if it has one. */
  sender: { sessionId: string; identity?: string };
  /** The recipient as the sender named it in the delivery. */
  recipient: { identity?: string; name: string };
  /** When it was sent, ms since epoch. */
  sentAt: number;
  /** Its first words. */
  excerpt: string;
}

/** A message's first words, on one line: what the sender is reminded of. */
export function excerptOf(text: string, length = EXCERPT_LENGTH): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= length ? line : `${line.slice(0, length - 1).trimEnd()}…`;
}

/** Whether a sender (session and identity) is the one `peer` names. */
function same(
  sender: { sessionId: string; identity?: string },
  peer: { sessionId?: string; identity?: string },
): boolean {
  return (
    (peer.sessionId !== undefined && peer.sessionId === sender.sessionId) ||
    (peer.identity !== undefined && peer.identity === sender.identity)
  );
}

export class UnansweredPeers {
  /** By the recipient's harness session id. */
  readonly #byRecipient = new Map<string, UnansweredMessage[]>();
  readonly #ttlMs: number;
  readonly #max: number;

  constructor(options: { ttlMs?: number; max?: number } = {}) {
    this.#ttlMs = options.ttlMs ?? UNANSWERED_TTL_MS;
    this.#max = options.max ?? MAX_UNANSWERED_PER_RECIPIENT;
  }

  /** A message was delivered to the attached session `recipientSessionId`. */
  delivered(recipientSessionId: string, message: UnansweredMessage): void {
    const list = this.#fresh(recipientSessionId, message.sentAt);
    list.push(message);
    if (list.length > this.#max) {
      list.splice(0, list.length - this.#max);
    }
    this.#byRecipient.set(recipientSessionId, list);
  }

  /**
   * The session `fromSessionId` sent something that reached `to`: every
   * message `to` was waiting for it to answer is answered.
   */
  answered(fromSessionId: string, to: { sessionId?: string; identity?: string }): void {
    const list = this.#byRecipient.get(fromSessionId);
    if (list === undefined) {
      return;
    }
    const left = list.filter((message) => !same(message.sender, to));
    if (left.length === 0) {
      this.#byRecipient.delete(fromSessionId);
    } else {
      this.#byRecipient.set(fromSessionId, left);
    }
  }

  /**
   * Whether `fromSessionId` has a message from `to` it has not answered yet
   * (sent within the TTL): what it sends `to` now answers it.
   */
  waiting(fromSessionId: string, to: { sessionId?: string; identity?: string }): boolean {
    return this.#fresh(fromSessionId, Date.now()).some((message) => same(message.sender, to));
  }

  /** Takes the messages `recipientSessionId` has not answered (sent within the TTL). */
  take(recipientSessionId: string, now: number): UnansweredMessage[] {
    const list = this.#fresh(recipientSessionId, now);
    this.#byRecipient.delete(recipientSessionId);
    return list;
  }

  /** The recipient's harness session ended: it answers nothing any more. */
  forget(recipientSessionId: string): void {
    this.#byRecipient.delete(recipientSessionId);
  }

  /** How many messages wait for an answer, for tests and status. */
  get size(): number {
    let count = 0;
    for (const list of this.#byRecipient.values()) {
      count += list.length;
    }
    return count;
  }

  #fresh(recipientSessionId: string, now: number): UnansweredMessage[] {
    return (this.#byRecipient.get(recipientSessionId) ?? []).filter(
      (message) => now - message.sentAt < this.#ttlMs,
    );
  }
}
