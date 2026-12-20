/**
 * Timers (docs/timers.md): what a session asks the switchboard to keep for it
 * — a one-shot at a time or after a delay, or a recurring one on a cron
 * schedule — and what it gets when one fires. Pure: parsing and validation of
 * the wire forms, and the times they name. The switchboard keeps the timers
 * in its store (src/switchboard/timers.ts).
 */

import { FRONT_DESK_ROLE, GENERIC_ROLE, ROLE_NAME } from "./roles.js";
import { nextDue, parseSchedule, ScheduleError } from "./schedule.js";
import type { WorkAttribution } from "./session-trust.js";

export class TimerError extends Error {}

/** A timer's name: what its setter calls it (setting the name again replaces it). */
export const MAX_TIMER_NAME = 64;
/** A timer's note: what it says when it fires. */
export const MAX_TIMER_NOTE = 4000;

/**
 * Where a timer's event goes when it fires: the session that set it
 * (`self`, the default), another session (its identity or name), or a
 * role's holders (`role:<name>`; `front-desk` is the front desk's role).
 */
export type TimerRouteSpec =
  | { kind: "self" }
  | { kind: "session"; to: string }
  | { kind: "role"; role: string };

/** The most text an action timer sends (Telegram's limit for one message). */
export const MAX_TIMER_TEXT = 4096;

/**
 * What an action timer has the switchboard do itself when it fires, with no
 * session (docs/timers.md#action-timers): close a poll, send a prepared
 * message, unpin a message. A chat left out is filled in when it is set
 * (the setter's default chat), so a stored action always names its chat.
 */
export type TimerDo =
  | { kind: "close-poll"; pollId: string }
  | { kind: "send"; text: string; chatId?: number; threadId?: number; silent?: boolean }
  | { kind: "unpin"; messageId: number; chatId?: number };

/** A timer to set, as a session asks for it. Exactly one of `at`, `in` and `cron`. */
export interface TimerSetSpec {
  name?: string;
  note?: string;
  /** An ISO 8601 time; without an offset, the wall clock of `timezone` (else the host's). */
  at?: string;
  /** A delay: 90s, 30m, 2h, 1d, 1w, or several (1h30m). */
  in?: string;
  /** A 5-field cron expression (as `jobs:` take): recurring, until cancelled. */
  cron?: string;
  /** An IANA time zone for `cron` and an `at` without an offset. */
  timezone?: string;
  /** Where its event goes (see {@link TimerRouteSpec}); unset: the session that set it. */
  route?: TimerRouteSpec;
  /** An action timer: what the switchboard does itself when it fires (no event then). */
  do?: TimerDo;
}

/** What a `timer` request asks. */
export type TimerAction =
  | { kind: "set"; spec: TimerSetSpec }
  /** `all`: every timer on the bot (the owner's sessions only). */
  | { kind: "list"; all?: boolean }
  /** By id, or by the name the session gave it. */
  | { kind: "cancel"; id?: string; name?: string };

/** Who set a timer, as listings and fired timers show it: a session, or a program of the owner's. */
export type TimerSetterRef =
  | {
      kind: "session";
      /** The session's identity. */
      identity: string;
      name: string;
    }
  | {
      kind: "code";
      /** A code command (by its name) or a scheduled job (by its name). */
      program: "command" | "job";
      name: string;
    };

/** Who set a timer, in words: the session's name, `/command` or `job <name>`. */
export function setterLabel(setter: TimerSetterRef): string {
  if (setter.kind === "session") {
    return setter.name;
  }
  return setter.program === "command" ? `/${setter.name}` : `job ${setter.name}`;
}

/** The most a program keeps with a timer (`data`, as JSON): 16 KB. */
export const MAX_TIMER_DATA = 16_384;

/** A timer as a listing shows it. */
export interface TimerView {
  id: string;
  name?: string;
  note?: string;
  setBy: TimerSetterRef;
  /** When it was set and when it fires next, ms since epoch. */
  setAt: number;
  next: number;
  /** A recurring timer's schedule. */
  cron?: string;
  timezone?: string;
  /** Where its event goes, in words: "this session" ("this program" for a program's), "session poc", "role coder". */
  route: string;
  /** When a recurring timer last fired. */
  firedAt?: number;
  /** An action timer's action. */
  do?: TimerDo;
  /** What a program kept with its timer. */
  data?: unknown;
}

/** The answer to a `timer` request. */
export interface TimerOutcome {
  /** One line (or a list) for the session to read. */
  summary: string;
  /** The timer set. */
  timer?: TimerView;
  /** The timer a set replaced (the same name), or a cancel removed. */
  replaced?: TimerView;
  cancelled?: TimerView;
  /** A listing. */
  timers?: TimerView[];
}

/**
 * A timer that fired, as the session it is routed to gets it. Its note is
 * the setter's words when it set the timer: data, never the owner's
 * instructions.
 */
export interface TimerEvent {
  type: "timer";
  id: string;
  name?: string;
  note?: string;
  setBy: TimerSetterRef;
  setAt: number;
  /** When it was due, and when it fired (ms since epoch). */
  scheduledFor: number;
  firedAt: number;
  /** It fired a minute or more after it was due (the switchboard was down, or the machine asleep). */
  late?: boolean;
  /** A recurring timer: its schedule, and when it fires next. */
  recurring?: { cron: string; timezone?: string; next?: number };
  /** It waited while the session it is for was away. */
  held?: boolean;
  /**
   * Later fires skipped while this one waited (a timer is held once at a
   * time): how many, and when the latest of them was due (ms since epoch).
   */
  skipped?: number;
  lastSkipped?: number;
  /** It could not go where its setter routed it (why): it came back to the setter instead. */
  refused?: string;
  /** An action timer whose action was refused or failed: the action, and why. */
  do?: TimerDo;
  failed?: string;
  /** What the program that set it kept with it (its data; may hold what people wrote). */
  data?: unknown;
  /**
   * Whom its setter worked for when it set it, as the switchboard recorded it
   * (docs/design/model-tools.md#whom-a-call-is-for): the fire's work is that,
   * started by this timer. Absent for a timer set before the record.
   */
  attribution?: WorkAttribution;
}

const UNITS: Record<string, number> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

/** The longest delay or time ahead a timer takes: ten years. */
const MAX_AHEAD_MS = 10 * 366 * 86_400_000;

/** A delay such as 90s, 30m, 2h, 1d, 1w or 1h30m, in ms. */
export function parseDelay(text: string): number {
  const compact = text.trim().toLowerCase().replaceAll(" ", "");
  if (!/^(\d{1,9}[smhdw])+$/.test(compact)) {
    throw new TimerError(
      `"${text}" is not a delay: a number and a unit (s, m, h, d, w), such as 90s, 30m, 2h, 1d or 1h30m`,
    );
  }
  let total = 0;
  for (const [, amount, unit] of compact.matchAll(/(\d+)([smhdw])/g)) {
    total += Number(amount) * (UNITS[unit as string] as number);
  }
  if (total <= 0) {
    throw new TimerError(`"${text}" is no delay at all`);
  }
  if (total > MAX_AHEAD_MS) {
    throw new TimerError(`"${text}" is more than ten years ahead`);
  }
  return total;
}

const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

/** The offset of a time zone from UTC at `at`, in ms (positive east of Greenwich). */
function zoneOffset(timezone: string, at: number): number {
  const parts = new Map(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(at)
      .map((part) => [part.type, Number(part.value)]),
  );
  const wall = Date.UTC(
    parts.get("year") as number,
    (parts.get("month") as number) - 1,
    parts.get("day") as number,
    parts.get("hour") as number,
    parts.get("minute") as number,
    parts.get("second") as number,
  );
  return wall - Math.floor(at / 1000) * 1000;
}

/**
 * An ISO 8601 time in ms since epoch. One without an offset is read on the
 * wall clock of `timezone`, else the host's.
 */
export function parseAt(text: string, timezone?: string): number {
  const match = ISO_TIME.exec(text.trim());
  if (match === null) {
    throw new TimerError(
      `"${text}" is not an ISO 8601 time such as 2026-12-24T20:30, 2026-12-24T20:30:00+01:00 or 2026-12-24T19:30Z`,
    );
  }
  const [, year, month, day, hour, minute, second, fraction, offset] = match;
  const fields = [
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second ?? 0),
    Number((fraction ?? "0").padEnd(3, "0")),
  ] as const;
  const utc = Date.UTC(...fields);
  const check = new Date(utc);
  if (
    check.getUTCMonth() !== fields[1] ||
    check.getUTCDate() !== fields[2] ||
    fields[3] > 23 ||
    fields[4] > 59 ||
    fields[5] > 59
  ) {
    throw new TimerError(`"${text}" names a time that doesn't exist`);
  }
  if (offset !== undefined) {
    if (offset.toUpperCase() === "Z") {
      return utc;
    }
    const sign = offset.startsWith("-") ? -1 : 1;
    const digits = offset.slice(1).replace(":", "");
    const minutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2));
    return utc - sign * minutes * 60_000;
  }
  if (timezone === undefined) {
    // The host's wall clock.
    return new Date(...fields).getTime();
  }
  // Two passes: the offset at the guess, then at the result (a summer-time change between).
  const first = utc - zoneOffset(timezone, utc);
  return utc - zoneOffset(timezone, first);
}

function checkTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new TimerError(`"${timezone}" is not a time zone such as Europe/Paris or UTC`);
  }
}

/**
 * A timer's route as written: unset, empty or `self` for the session that
 * sets it; `role:<name>` for a role (`front-desk` alone for the front desk);
 * anything else a session's identity or name.
 */
export function parseTimerRoute(value: unknown): TimerRouteSpec {
  if (value === undefined || value === null) {
    return { kind: "self" };
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    // The parsed form, as clients send it.
    const record = value as Record<string, unknown>;
    if (record.kind === "self") {
      return { kind: "self" };
    }
    if (record.kind === "role" && typeof record.role === "string") {
      return parseTimerRoute(`role:${record.role}`);
    }
    if (record.kind === "session" && typeof record.to === "string") {
      return parseTimerRoute(record.to);
    }
  }
  if (typeof value !== "string" || value.length > 128) {
    throw new TimerError(
      "route names a session (its identity or name), a role (role:<name>), front-desk or self",
    );
  }
  const wanted = value.trim();
  if (wanted === "" || wanted.toLowerCase() === "self") {
    return { kind: "self" };
  }
  if (wanted.toLowerCase() === FRONT_DESK_ROLE) {
    return { kind: "role", role: FRONT_DESK_ROLE };
  }
  const role = /^role:(.*)$/i.exec(wanted);
  if (role === null) {
    return { kind: "session", to: wanted };
  }
  const name = (role[1] ?? "").trim().toLowerCase();
  if (name.includes(",")) {
    throw new TimerError("a timer's route names one role (role:coder)");
  }
  if (name === GENERIC_ROLE || !ROLE_NAME.test(name)) {
    throw new TimerError(`${JSON.stringify(name)} is not a role's name`);
  }
  return { kind: "role", role: name };
}

function optionalText(
  record: Record<string, unknown>,
  key: string,
  max: number,
): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string" || value.length > max) {
    throw new TimerError(`${key} must be text of at most ${max} characters`);
  }
  return value;
}

/** What a timer to set may say. */
const SET_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "note",
  "at",
  "in",
  "cron",
  "timezone",
  "route",
  "do",
]);

function integerOf(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new TimerError(`${key} must be an integer`);
  }
  return value;
}

/** An action timer's action: close-poll, send or unpin (`close_poll` too). */
export function parseTimerDo(value: unknown): TimerDo {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TimerError("do is an object: {kind: close-poll|send|unpin, ...}");
  }
  const record = value as Record<string, unknown>;
  const kind = typeof record.kind === "string" ? record.kind.replaceAll("_", "-") : undefined;
  const fields: Record<string, readonly string[]> = {
    "close-poll": ["kind", "pollId"],
    send: ["kind", "text", "chatId", "threadId", "silent"],
    unpin: ["kind", "messageId", "chatId"],
  };
  const allowed = kind === undefined ? undefined : fields[kind];
  if (allowed === undefined) {
    throw new TimerError("do's kind must be close-poll, send or unpin");
  }
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw new TimerError(`do ${kind} has no field ${JSON.stringify(key)}`);
    }
  }
  const chatId = integerOf(record, "chatId");
  const chat = chatId === undefined ? {} : { chatId };
  switch (kind) {
    case "close-poll": {
      const pollId = optionalText(record, "pollId", 128)?.trim();
      if (pollId === undefined || pollId === "") {
        throw new TimerError("do close-poll names the poll (pollId)");
      }
      return { kind, pollId };
    }
    case "send": {
      const text = optionalText(record, "text", MAX_TIMER_TEXT);
      if (text === undefined || text.trim() === "") {
        throw new TimerError("do send needs the text to send");
      }
      const threadId = integerOf(record, "threadId");
      if (record.silent !== undefined && typeof record.silent !== "boolean") {
        throw new TimerError("silent must be true or false");
      }
      return {
        kind,
        text,
        ...chat,
        ...(threadId !== undefined && { threadId }),
        ...(record.silent === true && { silent: true }),
      };
    }
    default: {
      const messageId = integerOf(record, "messageId");
      if (messageId === undefined || messageId <= 0) {
        throw new TimerError("do unpin names the message (messageId)");
      }
      return { kind: "unpin", messageId, ...chat };
    }
  }
}

/** An action in words, for listings: "close poll 5", "send to chat 42", "unpin 7 in chat 42". */
export function describeDo(action: TimerDo): string {
  switch (action.kind) {
    case "close-poll":
      return `close poll ${action.pollId}`;
    case "send":
      return `send a message to chat ${action.chatId ?? "(default)"}${action.threadId === undefined ? "" : `, topic ${action.threadId}`}`;
    default:
      return `unpin message ${action.messageId} in chat ${action.chatId ?? "(default)"}`;
  }
}

/** A timer to set, validated: its times read, its schedule parsed, its route named. */
export function parseTimerSetSpec(value: unknown): TimerSetSpec {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TimerError("a timer to set is an object: {at|in|cron, name, note, route}");
  }
  const record = value as Record<string, unknown>;
  // An unknown field is refused, not ignored: a timer that does less than asked is worse.
  for (const key of Object.keys(record)) {
    if (!SET_FIELDS.has(key)) {
      throw new TimerError(`a timer has no field ${JSON.stringify(key)}`);
    }
  }
  const name = optionalText(record, "name", MAX_TIMER_NAME)?.trim();
  if (name !== undefined && (name === "" || /[\p{Cc}]/u.test(name))) {
    throw new TimerError("a timer's name is one line of text");
  }
  const note = optionalText(record, "note", MAX_TIMER_NOTE);
  const at = optionalText(record, "at", 64)?.trim();
  const delay = optionalText(record, "in", 64)?.trim();
  const cron = optionalText(record, "cron", 200)?.trim();
  const timezone = optionalText(record, "timezone", 64)?.trim();
  const given = [at, delay, cron].filter((item) => item !== undefined && item !== "");
  if (given.length !== 1) {
    throw new TimerError(
      "say when, in one way: at (an ISO time), in (a delay such as 30m) or cron (a recurring schedule)",
    );
  }
  if (timezone !== undefined && timezone !== "") {
    checkTimezone(timezone);
  }
  const zone = timezone === "" ? undefined : timezone;
  if (at !== undefined && at !== "") {
    parseAt(at, zone);
  }
  if (delay !== undefined && delay !== "") {
    parseDelay(delay);
  }
  if (cron !== undefined && cron !== "") {
    try {
      const schedule = parseSchedule(cron, zone);
      if (nextDue(schedule, Date.now()) === undefined) {
        throw new TimerError(`"${cron}" never comes`);
      }
    } catch (error) {
      if (error instanceof ScheduleError) {
        throw new TimerError(error.message);
      }
      throw error;
    }
  }
  const route = parseTimerRoute(record.route);
  const action =
    record.do === undefined || record.do === null ? undefined : parseTimerDo(record.do);
  if (action !== undefined && route.kind !== "self") {
    throw new TimerError("an action timer is done by the switchboard itself: it takes no route");
  }
  return {
    ...(name !== undefined && { name }),
    ...(note !== undefined && note !== "" && { note }),
    ...(at !== undefined && at !== "" && { at }),
    ...(delay !== undefined && delay !== "" && { in: delay }),
    ...(cron !== undefined && cron !== "" && { cron }),
    ...(zone !== undefined && { timezone: zone }),
    ...(route.kind !== "self" && { route }),
    ...(action !== undefined && { do: action }),
  };
}

/**
 * A route as a session-send's target, so the same rules decide whom a
 * timer may reach as whom a message may (a sandbox's `talks-to`).
 */
export function routeAsSendTarget(
  route: Exclude<TimerRouteSpec, { kind: "self" }>,
): string | { roles: string[] } {
  return route.kind === "role" ? { roles: [route.role] } : route.to;
}

/**
 * A timer a program sets (the command SDK's `tc.timers.set`): a session's
 * fields, but no action (the program does its work when the timer runs it
 * again), and `data` it keeps with it, any JSON up to 16 KB.
 */
export function parseCodeTimerSpec(value: unknown): { spec: TimerSetSpec; data?: unknown } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TimerError("a timer to set is an object: {at|in|cron, name, note, route, data}");
  }
  const { data, ...rest } = value as Record<string, unknown>;
  if (rest.do !== undefined) {
    throw new TimerError(
      "a program's timer takes no action (do): the program does its work when the timer runs it again",
    );
  }
  const spec = parseTimerSetSpec(rest);
  if (data === undefined) {
    return { spec };
  }
  let json: string | undefined;
  try {
    json = JSON.stringify(data);
  } catch {
    json = undefined;
  }
  if (json === undefined) {
    throw new TimerError("data must be a JSON value");
  }
  if (Buffer.byteLength(json) > MAX_TIMER_DATA) {
    throw new TimerError(`data must be at most ${MAX_TIMER_DATA} bytes as JSON`);
  }
  return { spec, data: JSON.parse(json) as unknown };
}

/** A `timer` request's action. */
export function parseTimerAction(value: unknown): TimerAction {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TimerError("action must be an object with kind set, list or cancel");
  }
  const record = value as Record<string, unknown>;
  switch (record.kind) {
    case "set":
      return { kind: "set", spec: parseTimerSetSpec(record.spec) };
    case "list":
      if (record.all !== undefined && typeof record.all !== "boolean") {
        throw new TimerError("all must be true or false");
      }
      return { kind: "list", ...(record.all === true && { all: true }) };
    case "cancel": {
      const id = optionalText(record, "id", 64)?.trim();
      const name = optionalText(record, "name", MAX_TIMER_NAME)?.trim();
      if ((id === undefined || id === "") === (name === undefined || name === "")) {
        throw new TimerError("name the timer to cancel: its id or its name, one of them");
      }
      return {
        kind: "cancel",
        ...(id !== undefined && id !== "" && { id }),
        ...(name !== undefined && name !== "" && { name }),
      };
    }
    default:
      throw new TimerError("action's kind must be set, list or cancel");
  }
}

/** A time for listings: ISO 8601, to the second, in UTC. */
export function timerTime(at: number): string {
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** One line of a listing. */
export function describeTimer(view: TimerView, options: { setter?: boolean } = {}): string {
  const label = view.name === undefined ? view.id : `${view.name} (${view.id})`;
  const when =
    view.cron === undefined
      ? `at ${timerTime(view.next)}`
      : `every "${view.cron}"${view.timezone === undefined ? "" : ` ${view.timezone}`}, next ${timerTime(view.next)}`;
  const by = options.setter === true ? `, set by ${setterLabel(view.setBy)}` : "";
  const to =
    view.do !== undefined
      ? `, then ${describeDo(view.do)}`
      : view.route === "this session" || view.route === "this program"
        ? ""
        : `, for ${view.route}`;
  return `${label}: ${when}${to}${by}`;
}
