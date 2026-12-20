/**
 * Per-user grants (docs/design/model-tools.md#permission-per-user-grants): the
 * capabilities a model tool asks for, whom a call is for (a person, a timer
 * or a watch), and the grants the bot config gives in advance (`grants:`).
 * Pure: the switchboard keeps the stored grants and denials, asks the owner
 * and decides (src/switchboard/grants.ts).
 */

import {
  PEOPLE_ACCESS,
  type PeopleAccess,
  type PersonAttribution,
  peopleAccessOf,
  type TriggerKind,
  type WorkAttribution,
} from "./session-trust.js";

/**
 * The capabilities a grant is for, by the key the config and the store use.
 * `images.generate` covers generating and editing images, whatever the model.
 */
export const CAPABILITIES = ["images.generate"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export function isCapability(value: unknown): value is Capability {
  return (CAPABILITIES as readonly unknown[]).includes(value);
}

/** How long a prompt waits for the owner unless the caller says otherwise. */
export const DEFAULT_PERMISSION_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * One grant given in advance (`grants.<capability>[]`): it allows a call
 * whose person has one of the access levels (`people`), whose work is for a
 * role (`role`), whose session runs in a sandbox profile (`sandbox`), or
 * whose person is this one (`person`). One key per entry.
 */
export type GrantEntry =
  | { people: PeopleAccess[] }
  | { role: string }
  | { sandbox: string }
  | { person: number };

/** The config's grants, by capability. */
export type GrantsConfig = ReadonlyMap<Capability, readonly GrantEntry[]>;

/** What the config's parser lends the grants' (no import cycle with config.ts). */
export interface GrantParseHelpers {
  fail: (message: string) => never;
  /** Why a role can't be named (the bot doesn't define it), or undefined when it can. */
  roleProblem: (role: string) => string | undefined;
  /** Why a sandbox profile can't be named, or undefined when it can. */
  sandboxProblem: (profile: string) => string | undefined;
}

const ENTRY_KEYS = ["people", "role", "sandbox", "person"] as const;

/** Parses a bot's `grants:`: undefined when absent or empty. */
export function parseGrants(
  value: unknown,
  where: string,
  helpers: GrantParseHelpers,
): GrantsConfig | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    helpers.fail(`${where} must be a map of capabilities (${CAPABILITIES.join(", ")})`);
  }
  const grants = new Map<Capability, GrantEntry[]>();
  for (const [capability, list] of Object.entries(value as Record<string, unknown>)) {
    const at = `${where}.${capability}`;
    if (!isCapability(capability)) {
      helpers.fail(`${at}: ${capability} is not a capability (${CAPABILITIES.join(", ")})`);
    }
    if (list === null || list === undefined) {
      continue;
    }
    if (!Array.isArray(list)) {
      helpers.fail(`${at} must be a list of entries ({ people: [...] }, { role: ... }, ...)`);
    }
    const entries = list.map((entry, index) => parseEntry(entry, `${at}[${index}]`, helpers));
    if (entries.length > 0) {
      grants.set(capability, entries);
    }
  }
  return grants.size === 0 ? undefined : grants;
}

function parseEntry(entry: unknown, at: string, helpers: GrantParseHelpers): GrantEntry {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return helpers.fail(`${at} must be a map with one of ${ENTRY_KEYS.join(", ")}`);
  }
  const keys = Object.keys(entry);
  const [key] = keys;
  if (keys.length !== 1 || !(ENTRY_KEYS as readonly string[]).includes(key ?? "")) {
    return helpers.fail(`${at} must have exactly one of ${ENTRY_KEYS.join(", ")}`);
  }
  const value = (entry as Record<string, unknown>)[key as string];
  switch (key) {
    case "people": {
      if (!Array.isArray(value) || value.length === 0) {
        return helpers.fail(`${at}.people must be a list of ${PEOPLE_ACCESS.join(", ")}`);
      }
      const people: PeopleAccess[] = [];
      for (const level of value) {
        if (!(PEOPLE_ACCESS as readonly unknown[]).includes(level)) {
          return helpers.fail(
            `${at}.people: ${String(level)} is not one of ${PEOPLE_ACCESS.join(", ")}`,
          );
        }
        if (!people.includes(level as PeopleAccess)) {
          people.push(level as PeopleAccess);
        }
      }
      return { people };
    }
    case "role": {
      if (typeof value !== "string") {
        return helpers.fail(`${at}.role must be a role's name`);
      }
      const problem = helpers.roleProblem(value);
      if (problem !== undefined) {
        return helpers.fail(`${at}.role: ${problem}`);
      }
      return { role: value };
    }
    case "sandbox": {
      if (typeof value !== "string") {
        return helpers.fail(`${at}.sandbox must be a sandbox profile's name`);
      }
      const problem = helpers.sandboxProblem(value);
      if (problem !== undefined) {
        return helpers.fail(`${at}.sandbox: ${problem}`);
      }
      return { sandbox: value };
    }
    default: {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
        return helpers.fail(`${at}.person must be a person's numeric Telegram user ID`);
      }
      return { person: value };
    }
  }
}

/**
 * Whom a grant is keyed on: a person, by their Telegram id, or a timer or a
 * watch, by its identity, with the person behind it where known.
 */
export type GrantSubject =
  | { kind: "person"; id: number }
  | { kind: "timer"; timer: string; person?: number }
  | { kind: "watch"; watch: string; person?: number };

/** The key a subject's grants are kept under: `person:<id>`, `timer:<id>`, `watch:<watch>`. */
export function subjectKey(subject: GrantSubject): string {
  switch (subject.kind) {
    case "person":
      return `person:${subject.id}`;
    case "timer":
      return `timer:${subject.timer}`;
    case "watch":
      return `watch:${subject.watch}`;
  }
}

/** A stored key read back (with the person behind it, kept beside it), or undefined. */
export function subjectOfKey(key: string, person?: number): GrantSubject | undefined {
  const at = key.indexOf(":");
  const kind = key.slice(0, at);
  const rest = key.slice(at + 1);
  if (at <= 0 || rest === "") {
    return undefined;
  }
  const behind = person === undefined ? {} : { person };
  switch (kind) {
    case "person": {
      const id = Number(rest);
      return Number.isSafeInteger(id) ? { kind: "person", id } : undefined;
    }
    case "timer":
      return { kind: "timer", timer: rest, ...behind };
    case "watch":
      return { kind: "watch", watch: rest, ...behind };
    default:
      return undefined;
  }
}

/**
 * Whom a call is for, from the work it serves:
 *
 * - `peer-bot`: work a peer bot's message started: denied with no prompt;
 * - `subject`: a person, a timer or a watch a grant can be keyed on, with
 *   the person behind it (`person`) where there is one;
 * - `none`: a trigger with nobody to key a grant on (something Telegram
 *   reported with no person named, a watch backlog): the owner is asked,
 *   with no "always" to give.
 *
 * Work nothing delivered started (a session's own terminal) is the owner's.
 */
export type GrantFor =
  | { kind: "peer-bot" }
  | { kind: "subject"; subject: GrantSubject; person?: PersonAttribution }
  | { kind: "none"; trigger: TriggerKind };

export function grantForOf(attribution: WorkAttribution, ownerId: number): GrantFor {
  if (attribution.kind === "trigger" && attribution.trigger === "peer-bot") {
    return { kind: "peer-bot" };
  }
  const person: PersonAttribution | undefined =
    attribution.kind === "person"
      ? attribution
      : attribution.kind === "unknown"
        ? { kind: "person", id: ownerId, access: "owner" }
        : undefined;
  const behind = person === undefined ? {} : { person: person.id };
  if (attribution.timer !== undefined) {
    return {
      kind: "subject",
      subject: { kind: "timer", timer: attribution.timer, ...behind },
      ...(person !== undefined && { person }),
    };
  }
  if (attribution.kind === "trigger") {
    return attribution.watch === undefined
      ? { kind: "none", trigger: attribution.trigger }
      : { kind: "subject", subject: { kind: "watch", watch: attribution.watch } };
  }
  const owned = person as PersonAttribution;
  return { kind: "subject", subject: { kind: "person", id: owned.id }, person: owned };
}

/** What a config entry is checked against: whom the call is for, its work's role, its sandbox. */
export interface GrantCallFacts {
  for: GrantFor;
  /** The role the work is for (`as_role`, a session message's role). */
  role?: string;
  /** The sandbox profile of the calling session. */
  sandbox?: string;
}

/**
 * The config entry that allows a call, if one does. `people` and `person`
 * match a call for a person (a timer's or a watch's are keyed on their own);
 * `role` the role the work is for; `sandbox` the calling session's profile.
 */
export function configGrantFor(
  entries: readonly GrantEntry[] | undefined,
  facts: GrantCallFacts,
): GrantEntry | undefined {
  const person =
    facts.for.kind === "subject" && facts.for.subject.kind === "person"
      ? facts.for.person
      : undefined;
  return entries?.find((entry) => {
    if ("people" in entry) {
      if (person === undefined) {
        return false;
      }
      const levels = peopleAccessOf(person);
      return entry.people.some((level) => levels.includes(level));
    }
    if ("person" in entry) {
      return person?.id === entry.person;
    }
    if ("role" in entry) {
      return facts.role === entry.role;
    }
    return facts.sandbox === entry.sandbox;
  });
}

/** A config entry in words, for `/grants`. */
export function grantEntryText(entry: GrantEntry): string {
  if ("people" in entry) {
    return `people: ${entry.people.join(", ")}`;
  }
  if ("role" in entry) {
    return `role: ${entry.role}`;
  }
  if ("sandbox" in entry) {
    return `sandbox: ${entry.sandbox}`;
  }
  return `person: ${entry.person}`;
}
