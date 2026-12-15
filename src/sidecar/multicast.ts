/**
 * Multicast between sessions (docs/design/fan-out.md, step 3): one
 * `session_send` to a role's holders or to a list of sessions. The recipients
 * are chosen as a fan-out's are (fan-out.ts); this module keeps what an answer
 * needs: who sent each multicast and who received it, so an answer naming it
 * goes back to its sender only (the loop guard).
 */

import { randomBytes } from "node:crypto";
import { GENERIC_ROLE } from "../shared/roles.js";

export { MULTICAST_ID } from "../shared/protocol.js";

/** How long a multicast is kept for its answers. */
export const MULTICAST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** The most multicasts kept at once: the oldest go first. */
export const MAX_MULTICASTS = 1000;

/** A new multicast's id: short, and safe in envelope attributes and on the command line. */
export function newMulticastId(): string {
  return `mc-${randomBytes(6).toString("hex")}`;
}

/** What a multicast was sent to, as its recipients and the sender are told: `role:coder,design`. */
export function roleTargetLabel(roles: readonly string[]): string {
  return `role:${roles.join(",")}`;
}

/**
 * The one role a multicast named, when it named exactly one (not `generic`):
 * its holders work it as that role.
 */
export function namedRole(roles: readonly string[]): string | undefined {
  return roles.length === 1 && roles[0] !== GENERIC_ROLE ? roles[0] : undefined;
}

/** A multicast, as kept for its answers. */
export interface MulticastRecord {
  id: string;
  /** Who sent it: its harness session, and its identity when it has one (answers find it by that). */
  from: { sessionId: string; identity?: string; name: string };
  /** The sessions it went to: their harness sessions and identities. Only they answer it. */
  recipients: Set<string>;
  /** What it was sent to (`role:…` or the names listed). */
  target: string;
  /** The roles it named, when it was sent to roles (the response policies, step 4, look at them). */
  roles?: string[];
  at: number;
}

/**
 * Multicasts kept in memory, for a week at most and the newest
 * {@link MAX_MULTICASTS}: a sidecar restart forgets them, and an answer naming
 * one it forgot is refused (the session sends to the sender by name instead).
 */
export class Multicasts {
  readonly #records = new Map<string, MulticastRecord>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  add(record: Omit<MulticastRecord, "at">): MulticastRecord {
    const full = { ...record, at: this.#now() };
    this.#records.set(record.id, full);
    while (this.#records.size > MAX_MULTICASTS) {
      const oldest = this.#records.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#records.delete(oldest);
    }
    return full;
  }

  get(id: string): MulticastRecord | undefined {
    const record = this.#records.get(id);
    if (record === undefined) {
      return undefined;
    }
    if (this.#now() - record.at >= MULTICAST_TTL_MS) {
      this.#records.delete(id);
      return undefined;
    }
    return record;
  }
}
