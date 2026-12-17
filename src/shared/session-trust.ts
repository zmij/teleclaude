/**
 * Trust between a bot's sessions (docs/design/multi-session.md#trust-between-sessions):
 * what started a session's work (its attribution), and whether a message
 * from another session is instructions or data to its recipient, decided by
 * the bot config's `instructions-from:` on the recipient's roles. Pure: the
 * switchboard tracks the work and stamps the messages; this decides.
 */

import type { RolesConfig } from "./roles.js";
import { GENERIC_ROLE } from "./roles.js";

/**
 * What starts work without a person behind it, by a stable name. Each is
 * what the switchboard delivered:
 *
 * - `github-webhook`: a GitHub watch event (an issue, a pull request, a
 *   release) that came through GitHub's webhook (`source: webhook`);
 * - `github-poll`: the same, found by polling the repository;
 * - `event-source`: an event of an extension's event source other than GitHub's;
 * - `watch-backlog`: watch events queued while no session was attached,
 *   summarised past the bot's stale-after;
 * - `poll-closed`: a poll the session made closed (its time ran out, it got
 *   its answers, or it was closed) with its result;
 * - `peer-bot`: a message from a peer bot the owner allowed;
 * - `telegram-event`: something Telegram reports with no person named (an
 *   anonymous reaction, a watched topic or the bot's membership changed by
 *   nobody named, a managed bot created).
 */
export const TRIGGER_KINDS = [
  "github-webhook",
  "github-poll",
  "event-source",
  "watch-backlog",
  "poll-closed",
  "peer-bot",
  "telegram-event",
] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

/** A person's access, as `instructions-from` names it (`people:`). */
export const PEOPLE_ACCESS = ["owner", "creator", "dm", "group", "stranger"] as const;
export type PeopleAccess = (typeof PEOPLE_ACCESS)[number];

/**
 * What started a session's current work:
 *
 * - `person`: the person whose message (or press, vote, request) it was:
 *   their Telegram id and their access to the bot when it was delivered
 *   (`both`: DM and group access; `stranger`: none), and `creator` when they
 *   are one of the bot's creators (docs/design/sandboxes.md);
 * - `trigger`: a non-human trigger, by kind;
 * - `unknown`: nothing the switchboard delivered (the session's own terminal,
 *   or nothing yet since it attached).
 */
export type WorkAttribution =
  | {
      kind: "person";
      id: number;
      access: "owner" | "dm" | "group" | "both" | "stranger";
      creator?: true;
    }
  | { kind: "trigger"; trigger: TriggerKind }
  | { kind: "unknown" };

/** One entry of a role's `instructions-from:`. */
export interface InstructionsFromEntry {
  /** The role the sender must hold (`generic`: a sender holding none). */
  role: string;
  /** The people whose work is trusted, by access; unset: any person. */
  people?: PeopleAccess[];
  /** The non-human triggers whose work is trusted as well; unset: none. */
  triggeredBy?: TriggerKind[];
}

/** How a recipient takes a session message. */
export type Treatment = "instructions" | "data";

/** Why a session message is instructions: the recipient's role and the sender's role that matched. */
export interface TrustMatch {
  /** The recipient's role whose `instructions-from` matched. */
  role: string;
  /** The role the sender holds that the entry names. */
  senderRole: string;
}

/**
 * An attribution as the switchboard stored it (a spawn's, as JSON); unknown
 * when it isn't one, never anything wider.
 */
export function parseWorkAttribution(value: unknown): WorkAttribution {
  if (typeof value !== "object" || value === null) {
    return { kind: "unknown" };
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "trigger") {
    const trigger = record.trigger;
    return (TRIGGER_KINDS as readonly unknown[]).includes(trigger)
      ? { kind: "trigger", trigger: trigger as TriggerKind }
      : { kind: "unknown" };
  }
  if (record.kind === "person") {
    const { id, access } = record;
    if (
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      !(
        access === "owner" ||
        access === "dm" ||
        access === "group" ||
        access === "both" ||
        access === "stranger"
      )
    ) {
      return { kind: "unknown" };
    }
    return {
      kind: "person",
      id,
      access,
      ...(record.creator === true && { creator: true as const }),
    };
  }
  return { kind: "unknown" };
}

/** The access levels a person's attribution matches in `people:`. */
export function peopleAccessOf(
  attribution: Extract<WorkAttribution, { kind: "person" }>,
): PeopleAccess[] {
  if (attribution.access === "owner") {
    return ["owner"];
  }
  const levels: PeopleAccess[] = [];
  if (attribution.creator === true) {
    levels.push("creator");
  }
  if (attribution.access === "dm" || attribution.access === "both") {
    levels.push("dm");
  }
  if (attribution.access === "group" || attribution.access === "both") {
    levels.push("group");
  }
  if (attribution.access === "stranger") {
    levels.push("stranger");
  }
  return levels;
}

/**
 * Whether an entry trusts work so attributed. A person matches an entry
 * whose `people` lists one of their access levels, or one without `people`
 * (any person, `triggered-by` or not). A trigger matches only an entry whose
 * `triggered-by` lists its kind. Unknown work matches nothing.
 */
export function attributionMatches(
  entry: InstructionsFromEntry,
  attribution: WorkAttribution,
): boolean {
  switch (attribution.kind) {
    case "person": {
      if (entry.people === undefined) {
        return true;
      }
      const levels = peopleAccessOf(attribution);
      return entry.people.some((level) => levels.includes(level));
    }
    case "trigger":
      return entry.triggeredBy?.includes(attribution.trigger) === true;
    case "unknown":
      return false;
  }
}

/**
 * How a recipient holding `recipientRoles` takes a message from a sender
 * holding `senderRoles` whose work is `attribution`: instructions when one of
 * the recipient's roles has an `instructions-from` entry naming a role the
 * sender holds (`generic`: it holds none) and matching the attribution; data
 * otherwise. The first match, in the recipient's roles' order, is the reason.
 */
export function treatmentOf(
  recipientRoles: readonly string[],
  senderRoles: readonly string[],
  attribution: WorkAttribution,
  roles: RolesConfig,
): { treatment: "instructions"; trust: TrustMatch } | { treatment: "data" } {
  const sender = senderRoles.length === 0 ? [GENERIC_ROLE] : senderRoles;
  for (const role of recipientRoles) {
    for (const entry of roles.defined.get(role)?.instructionsFrom ?? []) {
      if (sender.includes(entry.role) && attributionMatches(entry, attribution)) {
        return { treatment: "instructions", trust: { role, senderRole: entry.role } };
      }
    }
  }
  return { treatment: "data" };
}
