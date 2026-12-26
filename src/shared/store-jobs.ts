/**
 * Jobs made at runtime (docs/jobs.md#jobs-made-at-runtime): scheduled jobs a
 * session, a terminal or a program makes, kept in the bot's store rather than
 * the config. Each runs a program its owner may name (a job's or a code
 * command's, by name, never a path), by the same clock and the same rules as
 * the config's jobs, the jail's included (docs/jobs.md#owners-and-the-jail,
 * docs/design/program-isolation.md). Pure: parsing, naming and the jail's
 * rule; the switchboard keeps them.
 */

import { COMMAND_NAME, JOB_NAME } from "./config.js";
import { parseSchedule } from "./schedule.js";

export class StoreJobError extends Error {}

/** The program a job runs: a config job's (`job:<name>`) or a code command's (`command:<name>`). */
export interface JobProgram {
  kind: "job" | "command";
  name: string;
}

/**
 * Whose a job is (docs/design/program-isolation.md#whose-code-it-is): the
 * principal that made it, as the switchboard knows it (never the caller's
 * word). A config job is the operator's (the bot owner's); so is a program's
 * job, programs being the operator's for now.
 */
export type JobOwner =
  | { kind: "operator" }
  /** Another OS user's session (trusted or not), on this host or another. */
  | { kind: "os-user"; user: string; host?: string }
  /** A sandbox profile's session, for its creator when the profile has one per creator. */
  | { kind: "sandbox"; profile: string; creator?: number };

/** The owner as a key: `operator`, `user:<name>[@host]`, `sandbox:<profile>[:<creator>]`. */
export function ownerKey(owner: JobOwner): string {
  return owner.kind === "operator"
    ? "operator"
    : owner.kind === "os-user"
      ? `user:${owner.user}${owner.host === undefined ? "" : `@${owner.host}`}`
      : `sandbox:${owner.profile}${owner.creator === undefined ? "" : `:${owner.creator}`}`;
}

/**
 * The jail's rule, one for the config's jobs and those made at runtime: a job
 * runs outside the jail only with `unjailed: true`, which only the operator
 * sets. Until the jail is built (program-isolation.md's steps 1 to 3), the
 * operator's own jobs keep today's behaviour: unset is unjailed for them, and
 * jailed for everyone else's.
 */
export function runsUnjailed(owner: JobOwner, unjailed: boolean | undefined): boolean {
  return unjailed ?? owner.kind === "operator";
}

/** Why a jailed job doesn't run, as long as this host has no jail (decision 5). */
export const NO_JAIL =
  "it runs in the jail, and this host has no sandbox for programs yet (docs/design/program-isolation.md); it is kept, and runs once there is one, or with unjailed: true set by the bot's owner";

/** A job made at runtime, as kept. */
export interface StoreJobSpec {
  /** Cron, five fields, read on `timezone`'s clock (the host's when unset). */
  schedule: string;
  timezone?: string;
  program: JobProgram;
  /** Where it posts; unset: the bot owner's private chat. */
  chatId?: number;
  threadId?: number;
  /** Runs outside the jail: the operator's to set (runsUnjailed). */
  unjailed?: boolean;
}

/** What a `jobs` request (or a program's `tc.jobs`) asks. */
export type JobsAction =
  | { kind: "list" }
  | { kind: "create"; name: string; spec: StoreJobSpec }
  /** The fields given replace the job's; the rest stay. */
  | { kind: "update"; name: string; patch: Partial<StoreJobSpec> }
  | { kind: "remove"; name: string };

/** Who made or changed a job made at runtime. */
export type JobMaker =
  | { kind: "session"; identity: string; name: string }
  | { kind: "terminal" }
  | { kind: "program"; program: JobProgram };

/** `job:<name>` or `command:<name>`. */
export function programLabel(program: JobProgram): string {
  return `${program.kind}:${program.name}`;
}

/** Who made it, in a few words. */
export function makerLabel(by: JobMaker): string {
  return by.kind === "session"
    ? `session ${by.name}`
    : by.kind === "program"
      ? `program ${programLabel(by.program)}`
      : "a terminal";
}

const PROGRAM_HELP =
  '"job:<name>" (a job of the config) or "command:<name>" (a code command of the config)';

/** Reads `job:<name>` or `command:<name>` (or `/<name>`, a command). */
export function parseJobProgram(value: unknown): JobProgram {
  if (typeof value !== "string") {
    throw new StoreJobError(`program is the program to run: ${PROGRAM_HELP}`);
  }
  const text = value.trim();
  const match = /^(job|command):(.+)$/.exec(text);
  const kind = match !== null ? (match[1] as "job" | "command") : "command";
  const name = match !== null ? (match[2] as string) : text.startsWith("/") ? text.slice(1) : "";
  if (name === "") {
    throw new StoreJobError(`program "${text}" is not ${PROGRAM_HELP}`);
  }
  if (!(kind === "job" ? JOB_NAME : COMMAND_NAME).test(name)) {
    throw new StoreJobError(`program "${text}": "${name}" is not a ${kind}'s name`);
  }
  return { kind, name };
}

function optionalInteger(
  record: Record<string, unknown>,
  key: string,
  what: string,
  positive: boolean,
): number | undefined {
  const value = record[key];
  if (value === undefined) {
    return undefined;
  }
  if (!Number.isSafeInteger(value) || value === 0 || (positive && (value as number) < 0)) {
    throw new StoreJobError(`${key} must be ${what}`);
  }
  return value as number;
}

const FIELDS = ["name", "schedule", "timezone", "program", "chatId", "threadId", "unjailed"];

/** A job's fields; `partial` (an update): none but the name is required. */
function parseFields(
  value: unknown,
  partial: boolean,
): { name: string; spec: Partial<StoreJobSpec> } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new StoreJobError(`job must be an object: ${FIELDS.join(", ")}`);
  }
  const record = value as Record<string, unknown>;
  // An unknown field is refused rather than ignored: a job doing less than it was asked is worse.
  for (const key of Object.keys(record)) {
    if (!FIELDS.includes(key)) {
      throw new StoreJobError(`a job has no field "${key}" (it takes ${FIELDS.join(", ")})`);
    }
  }
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!JOB_NAME.test(name)) {
    throw new StoreJobError(
      "a job's name is 1 to 32 lowercase letters, digits and dashes, starting with a letter or digit",
    );
  }
  const spec: Partial<StoreJobSpec> = {};
  if (record.schedule !== undefined) {
    if (typeof record.schedule !== "string") {
      throw new StoreJobError('schedule must be a cron expression such as "0 9 * * *"');
    }
    spec.schedule = record.schedule.trim();
  } else if (!partial) {
    throw new StoreJobError('schedule is required: a cron expression such as "0 9 * * *"');
  }
  if (record.timezone !== undefined) {
    if (typeof record.timezone !== "string" || record.timezone.trim() === "") {
      throw new StoreJobError("timezone must be a time zone such as Europe/Paris");
    }
    spec.timezone = record.timezone.trim();
  }
  if (record.program !== undefined) {
    spec.program = parseJobProgram(record.program);
  } else if (!partial) {
    throw new StoreJobError(`program is required: ${PROGRAM_HELP}`);
  }
  const chatId = optionalInteger(record, "chatId", "a chat's numeric id", false);
  const threadId = optionalInteger(record, "threadId", "a topic's numeric id", true);
  if (chatId !== undefined) {
    spec.chatId = chatId;
  }
  if (threadId !== undefined) {
    spec.threadId = threadId;
  }
  if (record.unjailed !== undefined) {
    if (typeof record.unjailed !== "boolean") {
      throw new StoreJobError("unjailed must be true or false");
    }
    spec.unjailed = record.unjailed;
  }
  return { name, spec };
}

/** Checks a whole spec (made, or an update merged): its schedule and time zone read. */
export function checkStoreJobSpec(spec: StoreJobSpec): StoreJobSpec {
  try {
    parseSchedule(spec.schedule, spec.timezone);
  } catch (error) {
    throw new StoreJobError(`schedule: ${(error as Error).message}`);
  }
  if (spec.threadId !== undefined && spec.chatId === undefined) {
    throw new StoreJobError("threadId needs chatId: the chat the topic is in");
  }
  return spec;
}

/**
 * A JobsAction's `spec` or `patch` as the fields of a job (its program as
 * `job:<name>`), to be read again: the wire carries a JobsAction as made.
 */
function fieldsOf(name: unknown, spec: unknown): unknown {
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
    return spec;
  }
  const { program, ...rest } = spec as Record<string, unknown>;
  const kind = (program as Record<string, unknown> | undefined)?.kind;
  const named = (program as Record<string, unknown> | undefined)?.name;
  return {
    name,
    ...rest,
    ...(program !== undefined && {
      program: typeof kind === "string" && typeof named === "string" ? `${kind}:${named}` : program,
    }),
  };
}

/**
 * Reads a `jobs` action: `{kind: list}`, `{kind: create|update, job}` (a
 * job's fields, its program `job:<name>`) or a JobsAction as made
 * (`{kind: create, name, spec}`, `{kind: update, name, patch}`), and
 * `{kind: remove, name}`. Checked the same either way.
 */
export function parseJobsAction(value: unknown): JobsAction {
  if (value === undefined) {
    return { kind: "list" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new StoreJobError("action must be an object with kind list, create, update or remove");
  }
  const given = value as Record<string, unknown>;
  const record =
    given.job === undefined && (given.spec !== undefined || given.patch !== undefined)
      ? { kind: given.kind, job: fieldsOf(given.name, given.spec ?? given.patch) }
      : given;
  switch (record.kind) {
    case "list":
      return { kind: "list" };
    case "create": {
      const { name, spec } = parseFields(record.job, false);
      return { kind: "create", name, spec: checkStoreJobSpec(spec as StoreJobSpec) };
    }
    case "update": {
      const { name, spec } = parseFields(record.job, true);
      if (Object.keys(spec).length === 0) {
        throw new StoreJobError(
          "the update changes nothing: give schedule, timezone, program, chatId, threadId or unjailed",
        );
      }
      return { kind: "update", name, patch: spec };
    }
    case "remove": {
      const name = typeof record.name === "string" ? record.name.trim() : "";
      if (!JOB_NAME.test(name)) {
        throw new StoreJobError("name the job to remove");
      }
      return { kind: "remove", name };
    }
    default:
      throw new StoreJobError("action's kind must be list, create, update or remove");
  }
}
