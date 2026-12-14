/**
 * Fan-out (docs/design/fan-out.md, #262): the owner's `@all` at the start of
 * a message sends it to every matching session. This module is the pure
 * part: reading the prefix, choosing the recipients, and the recipients line
 * the owner gets. The server delivers, and remembers each fan-out so the
 * answers that name it go back where it came from.
 */

import { randomBytes } from "node:crypto";
import { GENERIC_ROLE, ROLE_NAME } from "../shared/roles.js";

/** What an `@all` prefix names: every session, or the holders of some roles. */
export type FanOutTarget = { kind: "all" } | { kind: "roles"; roles: string[] };

/** A message's `@all` prefix, read: what it names, and the text after it. */
export interface FanOutPrefix {
  target: FanOutTarget;
  /** The prefix as the owner wrote it, normalised (`@all`, `@all:coder,design`). */
  label: string;
  /** The message without the prefix (leading whitespace dropped). */
  text: string;
}

/**
 * Reads the `@all` prefix: the message's first word is `@all`, or
 * `@all:<role>[,<role>...]`. Anything else (`@all` later in the text,
 * `@alliance`, an empty role list) is ordinary text: undefined. Role names
 * are lower-cased and kept once each, in order; they are not checked against
 * the bot config here (an unknown one is the recipients' business).
 */
export function parseFanOut(text: string): FanOutPrefix | undefined {
  const match = /^\s*@all(?::([^\s]*))?(?=\s|$)/i.exec(text);
  if (match === null) {
    return undefined;
  }
  const rest = text.slice(match[0].length).replace(/^\s+/, "");
  const list = match[1];
  if (list === undefined) {
    return { target: { kind: "all" }, label: "@all", text: rest };
  }
  const roles = [
    ...new Set(
      list
        .split(",")
        .map((role) => role.trim().toLowerCase())
        .filter((role) => role !== ""),
    ),
  ];
  if (roles.length === 0) {
    return undefined;
  }
  return {
    target: { kind: "roles", roles },
    label: `@all:${roles.join(",")}`,
    text: rest,
  };
}

/** A session that could receive a fan-out, as the server knows it. */
export interface FanOutCandidate {
  sessionId: string;
  name: string;
  /** The roles it holds on this bot; empty for a generic session. */
  roles: readonly string[];
  /** Attached now. Away sessions are skipped, never held: a fan-out is about now. */
  attached: boolean;
  /** Within its usage limits. */
  headroom: boolean;
  /** When its limits reset, as "until 14:05", if known and it has none. */
  until?: string;
}

/** Why a matching session did not get a fan-out. */
export type SkipReason = "away" | "out-of-usage";

export interface FanOutSkip {
  name: string;
  reason: SkipReason;
  /** For out-of-usage: " until 14:05", if known. */
  until?: string;
}

/** Who gets a fan-out and who doesn't. */
export interface FanOutRecipients {
  recipients: FanOutCandidate[];
  skipped: FanOutSkip[];
  /** Roles the prefix named that the bot config doesn't define (then nobody gets it). */
  unknownRoles: string[];
}

/**
 * The matching sessions that are attached and have usage budget left. `@all`
 * matches every session, generic ones included; `@all:<roles>` the holders of
 * any of them, each session once (`generic` names the sessions with no role).
 * A role the bot doesn't define makes it a fan-out to nobody: the owner is
 * told which, with the roles defined.
 */
export function fanOutRecipients(
  target: FanOutTarget,
  candidates: readonly FanOutCandidate[],
  definedRoles: readonly string[],
): FanOutRecipients {
  if (target.kind === "roles") {
    const defined = new Set(definedRoles);
    const unknownRoles = target.roles.filter(
      (role) => role !== GENERIC_ROLE && (!ROLE_NAME.test(role) || !defined.has(role)),
    );
    if (unknownRoles.length > 0) {
      return { recipients: [], skipped: [], unknownRoles };
    }
  }
  const matches = (candidate: FanOutCandidate): boolean => {
    if (target.kind === "all") {
      return true;
    }
    return target.roles.some((role) =>
      role === GENERIC_ROLE ? candidate.roles.length === 0 : candidate.roles.includes(role),
    );
  };
  const recipients: FanOutCandidate[] = [];
  const skipped: FanOutSkip[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate.sessionId) || !matches(candidate)) {
      continue;
    }
    seen.add(candidate.sessionId);
    if (!candidate.attached) {
      skipped.push({ name: candidate.name, reason: "away" });
    } else if (!candidate.headroom) {
      skipped.push({
        name: candidate.name,
        reason: "out-of-usage",
        ...(candidate.until !== undefined && candidate.until !== "" && { until: candidate.until }),
      });
    } else {
      recipients.push(candidate);
    }
  }
  return { recipients, skipped, unknownRoles: [] };
}

/** "review (away)", "qa (out of usage until 14:00)". */
export function skipText(skip: FanOutSkip): string {
  return skip.reason === "away"
    ? `${skip.name} (away)`
    : `${skip.name} (out of usage${skip.until ?? ""})`;
}

/**
 * The one line the owner gets: who received the fan-out and who was skipped,
 * and why. With no recipient it says so; with an unknown role, which, and the
 * roles the bot defines.
 */
export function recipientsLine(
  result: FanOutRecipients,
  definedRoles: readonly string[],
  empty = false,
): string {
  if (result.unknownRoles.length > 0) {
    const roles = [GENERIC_ROLE, ...definedRoles.filter((role) => role !== GENERIC_ROLE)];
    return (
      `Sent to nobody: no role named ${result.unknownRoles.join(", ")}. ` +
      `Roles here: ${roles.join(", ")}.`
    );
  }
  if (empty) {
    return "Sent to nobody: there was nothing after the @all.";
  }
  const skipped =
    result.skipped.length === 0 ? "" : ` Skipped: ${result.skipped.map(skipText).join(", ")}.`;
  if (result.recipients.length === 0) {
    return `Sent to nobody: no session matches it.${skipped}`;
  }
  const names = result.recipients.map((recipient) => recipient.name).join(", ");
  return `Sent to ${result.recipients.length}: ${names}.${skipped}`;
}

/** A new fan-out's id: short, and safe in envelope attributes and on the command line. */
export function newFanOutId(): string {
  return `fo-${randomBytes(6).toString("hex")}`;
}

/** A fan-out id as `newFanOutId` makes them (checked where sessions name one). */
export { FAN_OUT_ID } from "../shared/protocol.js";

/** Where a fan-out came from, and who received it: what its answers need. */
export interface FanOutRecord {
  id: string;
  chatId: number;
  threadId?: number;
  messageId?: number;
  /** The sessions that received it: only they answer it. */
  recipients: Set<string>;
  at: number;
}

/** How long a fan-out's answers are routed back to where it came from. */
export const FAN_OUT_TTL_MS = 24 * 60 * 60 * 1000;
/** At most this many fan-outs are remembered (the oldest go first). */
export const FAN_OUT_MAX = 200;

/**
 * The fan-outs the sidecar remembers, in memory: a restart forgets them, and
 * an answer naming a forgotten one is refused with a reason (the session then
 * sends to the chat itself).
 */
export class FanOuts {
  readonly #records = new Map<string, FanOutRecord>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  add(record: Omit<FanOutRecord, "at">): FanOutRecord {
    this.#prune();
    const full = { ...record, at: this.#now() };
    this.#records.set(record.id, full);
    while (this.#records.size > FAN_OUT_MAX) {
      const oldest = this.#records.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#records.delete(oldest);
    }
    return full;
  }

  get(id: string): FanOutRecord | undefined {
    this.#prune();
    return this.#records.get(id);
  }

  #prune(): void {
    const now = this.#now();
    for (const [id, record] of this.#records) {
      if (now - record.at > FAN_OUT_TTL_MS) {
        this.#records.delete(id);
      }
    }
  }
}
