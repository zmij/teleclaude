/**
 * The `one` response policy (docs/design/fan-out.md, "Response policies"):
 * a role's holders coordinate through a claim, and only the holder of the
 * claim answers. The first holder to claim the fan-out (or multicast) holds
 * it; the others are told "claimed by X" and stay silent. A claim the owner
 * gave an expiry (`claim-expiry:` on the role) is released when its holder
 * has not answered in that time, and another holder may claim it then; once
 * the holder answered, the claim stands.
 *
 * Pure: the server keeps one {@link Claim} per fan-out or multicast, runs the
 * expiry timer, and tells the other holders what changed.
 */

/** One holder of the role a claim is between. */
export interface ClaimRecipient {
  sessionId: string;
  /** Its identity, when it has one: the same session under another harness session still counts. */
  identity?: string;
  name: string;
}

/** A session asking: its harness session and identity. */
export interface ClaimAsker {
  sessionId: string;
  identity?: string;
}

/** What a claim request came to. */
export type ClaimOutcome =
  /** This session holds the claim (now, or already did): it answers. */
  | { status: "claimed"; expiresAt?: number; answered: boolean; already: boolean }
  /** Another holder holds it: this one stays silent. */
  | { status: "taken"; by: string; expiresAt?: number; answered: boolean }
  | { status: "not-a-recipient" };

/** Whether a session may answer: only the holder of the claim does. */
export type ClaimAnswerCheck = { ok: true } | { ok: false; reason: string };

interface Held {
  recipient: ClaimRecipient;
  at: number;
  answered: boolean;
}

export class Claim {
  readonly id: string;
  readonly role: string;
  /** How long a claim holds before its holder answers (ms); undefined: until it answers. */
  readonly expiryMs: number | undefined;
  readonly #recipients: ClaimRecipient[];
  #held: Held | undefined;

  constructor(id: string, role: string, recipients: readonly ClaimRecipient[], expiryMs?: number) {
    this.id = id;
    this.role = role;
    this.#recipients = [...recipients];
    this.expiryMs = expiryMs;
  }

  /** The recipient a session is, by its harness session, else by its identity. */
  recipientOf(sessionId: string, identity?: string): ClaimRecipient | undefined {
    return (
      this.#recipients.find((recipient) => recipient.sessionId === sessionId) ??
      (identity === undefined
        ? undefined
        : this.#recipients.find((recipient) => recipient.identity === identity))
    );
  }

  /** Who holds the claim, if anyone. */
  get holder(): ClaimRecipient | undefined {
    return this.#held?.recipient;
  }

  /** Whether the holder has answered (then the claim never expires). */
  get answered(): boolean {
    return this.#held?.answered === true;
  }

  /** When the claim is released unless its holder answers (ms since epoch). */
  get expiresAt(): number | undefined {
    const held = this.#held;
    return held === undefined || held.answered || this.expiryMs === undefined
      ? undefined
      : held.at + this.expiryMs;
  }

  /** The recipients other than this one. */
  others(recipient: ClaimRecipient): ClaimRecipient[] {
    return this.#recipients.filter((other) => other.sessionId !== recipient.sessionId);
  }

  /** A holder claims it: the first one holds it; a later one learns who does. */
  claim(asker: ClaimAsker, now: number): ClaimOutcome {
    const recipient = this.recipientOf(asker.sessionId, asker.identity);
    if (recipient === undefined) {
      return { status: "not-a-recipient" };
    }
    const held = this.#held;
    if (held === undefined) {
      this.#held = { recipient, at: now, answered: false };
      return {
        status: "claimed",
        answered: false,
        already: false,
        ...(this.expiresAt !== undefined && { expiresAt: this.expiresAt }),
      };
    }
    const expiresAt = this.expiresAt;
    if (held.recipient.sessionId === recipient.sessionId) {
      return {
        status: "claimed",
        answered: held.answered,
        already: true,
        ...(expiresAt !== undefined && { expiresAt }),
      };
    }
    return {
      status: "taken",
      by: held.recipient.name,
      answered: held.answered,
      ...(expiresAt !== undefined && { expiresAt }),
    };
  }

  /** Whether this session may answer now: it must hold the claim. */
  check(asker: ClaimAsker): ClaimAnswerCheck {
    const recipient = this.recipientOf(asker.sessionId, asker.identity);
    if (recipient === undefined) {
      return { ok: false, reason: `${this.id} was not sent to this session` };
    }
    const held = this.#held;
    if (held === undefined) {
      return {
        ok: false,
        reason: `the ${this.role} role answers ${this.id} with one holder: claim it first (the claim tool); only the holder of the claim answers`,
      };
    }
    if (held.recipient.sessionId !== recipient.sessionId) {
      return {
        ok: false,
        reason: `${this.id} is claimed by ${held.recipient.name}: it answers, and you stay silent`,
      };
    }
    return { ok: true };
  }

  /** The holder answered: the claim stands from now on. */
  answer(asker: ClaimAsker): void {
    const recipient = this.recipientOf(asker.sessionId, asker.identity);
    if (this.#held !== undefined && recipient?.sessionId === this.#held.recipient.sessionId) {
      this.#held.answered = true;
    }
  }

  /**
   * Releases a claim whose time is up and whose holder has not answered;
   * returns who held it (undefined: nothing to release).
   */
  expire(now: number): ClaimRecipient | undefined {
    const expiresAt = this.expiresAt;
    const held = this.#held;
    if (held === undefined || expiresAt === undefined || now < expiresAt) {
      return undefined;
    }
    this.#held = undefined;
    return held.recipient;
  }
}
