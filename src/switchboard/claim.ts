/**
 * The `one` response policy (docs/design/fan-out.md, step 6): what reaches
 * every holder of a role is answered by one of them, through a claim. The
 * first holder to claim it (or to answer it unclaimed) answers; the others
 * are told who took it and stay silent. A claim lapses if its holder doesn't
 * answer in time, or gives it back, or goes away: then any holder may claim
 * it again. This module is the pure part: who holds the claim and until
 * when; the server delivers, times and tells.
 */

import type { CollectRecipient } from "./collect.js";

/** A session a claimable message went to (as a collection waits on them). */
export type ClaimRecipient = CollectRecipient;

/** What a claim (or an answer, which claims an open one) came to. */
export type ClaimResult =
  /** This session holds it now, until `until` (ms since epoch) unless it answers. */
  | { status: "claimed"; until: number }
  /** It was this session's already (`until` absent once it answered). */
  | { status: "yours"; until?: number }
  /** Another session holds it (`answered`: and answered it): stay silent. */
  | { status: "taken"; by: string; answered: boolean }
  | { status: "not-a-recipient" };

/** What giving a claim back came to. */
export type ReleaseResult = "released" | "not-yours" | "answered" | "not-a-recipient";

export class Claim {
  readonly id: string;
  readonly role: string;
  /** How long a claim holds without an answer. */
  readonly ttlMs: number;
  readonly #recipients: ClaimRecipient[];
  #holder: ClaimRecipient | undefined;
  #until: number | undefined;
  #answered = false;

  constructor(id: string, role: string, recipients: readonly ClaimRecipient[], ttlMs: number) {
    this.id = id;
    this.role = role;
    this.ttlMs = ttlMs;
    this.#recipients = [...recipients];
  }

  /** The recipient a session is, by its harness session or its identity. */
  recipientOf(sessionId: string, identity?: string): ClaimRecipient | undefined {
    return (
      this.#recipients.find((recipient) => recipient.sessionId === sessionId) ??
      (identity === undefined
        ? undefined
        : this.#recipients.find((recipient) => recipient.identity === identity))
    );
  }

  /** Who holds the claim now, if anyone. */
  get holder(): ClaimRecipient | undefined {
    return this.#holder;
  }

  /** Whether its holder answered: then the claim is final. */
  get answered(): boolean {
    return this.#answered;
  }

  /** When the claim lapses without an answer (ms since epoch); absent while open or answered. */
  get until(): number | undefined {
    return this.#answered ? undefined : this.#until;
  }

  /** The recipients but `except` (the holder): the ones told who took it. */
  others(except: ClaimRecipient | undefined): ClaimRecipient[] {
    return this.#recipients.filter((recipient) => recipient !== except);
  }

  /** A session claims it: the first claim wins; a second by the holder changes nothing. */
  claim(sessionId: string, identity: string | undefined, now: number): ClaimResult {
    const recipient = this.recipientOf(sessionId, identity);
    if (recipient === undefined) {
      return { status: "not-a-recipient" };
    }
    if (this.#holder === recipient) {
      return this.#answered ? { status: "yours" } : { status: "yours", until: this.#until ?? now };
    }
    if (this.#holder !== undefined) {
      return { status: "taken", by: this.#holder.name, answered: this.#answered };
    }
    this.#holder = recipient;
    this.#until = now + this.ttlMs;
    return { status: "claimed", until: this.#until };
  }

  /**
   * A session answers it: the holder's answer makes the claim final; an
   * answer while nobody holds it claims it first. Another holder's is refused
   * (`taken`).
   */
  answer(sessionId: string, identity: string | undefined, now: number): ClaimResult {
    const result = this.claim(sessionId, identity, now);
    if (result.status === "claimed" || result.status === "yours") {
      this.#answered = true;
    }
    return result;
  }

  /** The holder gives the claim back before answering it: anyone may claim it again. */
  release(sessionId: string, identity: string | undefined): ReleaseResult {
    const recipient = this.recipientOf(sessionId, identity);
    if (recipient === undefined) {
      return "not-a-recipient";
    }
    if (this.#holder !== recipient) {
      return "not-yours";
    }
    if (this.#answered) {
      return "answered";
    }
    this.#drop();
    return "released";
  }

  /**
   * Lapses the claim if its time is up without an answer, or if `force` (its
   * holder went away or out of usage): returns the holder it had, if any.
   */
  lapse(now: number, force = false): ClaimRecipient | undefined {
    const holder = this.#holder;
    if (holder === undefined || this.#answered) {
      return undefined;
    }
    if (!force && (this.#until === undefined || now < this.#until)) {
      return undefined;
    }
    this.#drop();
    return holder;
  }

  #drop(): void {
    this.#holder = undefined;
    this.#until = undefined;
  }
}
