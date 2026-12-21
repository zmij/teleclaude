import type { DatabaseSync } from "node:sqlite";
import type { ModelCallTokens } from "../shared/model-call-tokens.js";
import type {
  Meter,
  UsageBy,
  UsageModalities,
  UsageRange,
  UsageReport,
  UsageRow,
  UsageTotals,
} from "../shared/protocol.js";
import { UNKNOWN_TRIGGER, type UsageTrigger } from "../shared/usage-trigger.js";

/**
 * Daily token roll-ups as schema 25 made them: what each session spent through
 * the bot, per UTC day, model and route. The old upgrade steps create it; step
 * 63 rebuilds it as {@link USAGE_TRIGGERS_STEP} has it. Never edited.
 */
export const USAGE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS usage_daily (
    day           TEXT    NOT NULL,     -- UTC, YYYY-MM-DD
    session_id    TEXT    NOT NULL,
    session_label TEXT    NOT NULL,
    model         TEXT    NOT NULL,
    route         TEXT    NOT NULL,     -- agent, triage, delegate
    input         INTEGER NOT NULL DEFAULT 0,
    output        INTEGER NOT NULL DEFAULT 0,
    cache_read    INTEGER NOT NULL DEFAULT 0,
    cache_write   INTEGER NOT NULL DEFAULT 0,
    messages      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, session_id, model, route)
  );
`;

/**
 * Daily token roll-ups (schema 63): what each session spent through the bot,
 * as the plugin metered it, per UTC day, model, route and what started the
 * work (docs/metering.md#what-started-it): the trigger's kind and id, the
 * person behind it (`user_id`, 0: none), and the chat and topic it came from
 * (0: none). `messages` counts the metered messages a row's model was the
 * main model of (each message once). The store is per bot, so the bot is
 * implicit. No message content. Rows from before it are put down to `unknown`.
 */
export const USAGE_TRIGGERS_STEP = `
  CREATE TABLE usage_daily_attributed (
    day           TEXT    NOT NULL,     -- UTC, YYYY-MM-DD
    session_id    TEXT    NOT NULL,
    session_label TEXT    NOT NULL,
    model         TEXT    NOT NULL,
    route         TEXT    NOT NULL,     -- agent, triage, delegate
    trigger_kind  TEXT    NOT NULL DEFAULT 'unknown',
    trigger_id    TEXT    NOT NULL DEFAULT '',
    user_id       INTEGER NOT NULL DEFAULT 0,
    chat_id       INTEGER NOT NULL DEFAULT 0,
    thread_id     INTEGER NOT NULL DEFAULT 0,
    input         INTEGER NOT NULL DEFAULT 0,
    output        INTEGER NOT NULL DEFAULT 0,
    cache_read    INTEGER NOT NULL DEFAULT 0,
    cache_write   INTEGER NOT NULL DEFAULT 0,
    messages      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, session_id, model, route, trigger_kind, trigger_id, user_id, chat_id,
                 thread_id)
  );
  INSERT INTO usage_daily_attributed (day, session_id, session_label, model, route,
                                      input, output, cache_read, cache_write, messages)
    SELECT day, session_id, session_label, model, route,
           input, output, cache_read, cache_write, messages
      FROM usage_daily;
  DROP TABLE usage_daily;
  ALTER TABLE usage_daily_attributed RENAME TO usage_daily;
`;

/**
 * Daily token roll-ups (schema 72): as {@link USAGE_TRIGGERS_STEP} made them, with the runner
 * and the custody plan the tokens were spent under (docs/metering.md#where-it-goes): `runner`
 * is the runner's id as the switchboard knows it from its link or claim, `plan` the plan's
 * name; empty: none (a session no runner runs, the harness's own login). Rows from before it
 * keep both empty: nothing is guessed.
 */
export const USAGE_SOURCE_STEP = `
  CREATE TABLE usage_daily_sourced (
    day           TEXT    NOT NULL,     -- UTC, YYYY-MM-DD
    session_id    TEXT    NOT NULL,
    session_label TEXT    NOT NULL,
    model         TEXT    NOT NULL,
    route         TEXT    NOT NULL,     -- agent, triage, delegate
    trigger_kind  TEXT    NOT NULL DEFAULT 'unknown',
    trigger_id    TEXT    NOT NULL DEFAULT '',
    user_id       INTEGER NOT NULL DEFAULT 0,
    chat_id       INTEGER NOT NULL DEFAULT 0,
    thread_id     INTEGER NOT NULL DEFAULT 0,
    runner        TEXT    NOT NULL DEFAULT '',
    plan          TEXT    NOT NULL DEFAULT '',
    input         INTEGER NOT NULL DEFAULT 0,
    output        INTEGER NOT NULL DEFAULT 0,
    cache_read    INTEGER NOT NULL DEFAULT 0,
    cache_write   INTEGER NOT NULL DEFAULT 0,
    messages      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, session_id, model, route, trigger_kind, trigger_id, user_id, chat_id,
                 thread_id, runner, plan)
  );
  INSERT INTO usage_daily_sourced (day, session_id, session_label, model, route, trigger_kind,
                                   trigger_id, user_id, chat_id, thread_id,
                                   input, output, cache_read, cache_write, messages)
    SELECT day, session_id, session_label, model, route, trigger_kind,
           trigger_id, user_id, chat_id, thread_id,
           input, output, cache_read, cache_write, messages
      FROM usage_daily;
  DROP TABLE usage_daily;
  ALTER TABLE usage_daily_sourced RENAME TO usage_daily;
`;

/**
 * Schema 76: the roll-up's tokens by modality (docs/metering.md#where-it-goes), for model calls
 * whose provider splits them (image tokens are priced apart from text): the text and image parts
 * of the input (cached ones included) and of the output. A session's meter has no split: zero.
 * Rows from before it keep zero: nothing is guessed.
 */
export const USAGE_MODALITY_COLUMNS: readonly (readonly [string, string])[] = [
  ["text_input", "ALTER TABLE usage_daily ADD COLUMN text_input INTEGER NOT NULL DEFAULT 0"],
  ["image_input", "ALTER TABLE usage_daily ADD COLUMN image_input INTEGER NOT NULL DEFAULT 0"],
  ["text_output", "ALTER TABLE usage_daily ADD COLUMN text_output INTEGER NOT NULL DEFAULT 0"],
  ["image_output", "ALTER TABLE usage_daily ADD COLUMN image_output INTEGER NOT NULL DEFAULT 0"],
];

/**
 * The route a model call's tokens are put under in the roll-up: its capability
 * (docs/design/model-tools.md#metering), apart from a session's own `agent`, `triage` and
 * `delegate`.
 */
export type ModelCallRoute = "images.generate";

/** One model call's tokens, as the roll-up adds them. */
export interface ModelCallUsage {
  route: ModelCallRoute;
  model: string;
  /** Who made it: a session by name, or an app by id. */
  caller: { kind: "session" | "app"; name: string };
  tokens: ModelCallTokens;
  trigger: UsageTrigger;
  source?: MeterSource;
}

/**
 * The roll-up's session columns for a model call's caller: a session under its name (as its
 * meters' label), an app as `app:<id>`.
 */
export function callerSession(caller: ModelCallUsage["caller"]): { id: string; label: string } {
  return caller.kind === "session"
    ? { id: `session:${caller.name}`, label: caller.name }
    : { id: `app:${caller.name}`, label: `app:${caller.name}` };
}

/**
 * The runner and the custody plan a metered unit was spent under (docs/metering.md): the
 * runner's id as the switchboard knows it from its link or claim, and the plan's name. Absent:
 * none (no runner, the harness's own login), never guessed.
 */
export interface MeterSource {
  runner?: string;
  plan?: string;
}

/** The UTC day (YYYY-MM-DD) of a time in ms. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The first day a range covers, ending on the day of `now`. */
export function rangeStart(range: UsageRange, now: number): string {
  const days = range === "today" ? 1 : range === "7d" ? 7 : 30;
  return utcDay(now - (days - 1) * DAY_MS);
}

/**
 * The model a meter's message is counted under: the one that wrote the most
 * output (the first such on a tie).
 */
export function mainModel(meter: Meter): string {
  let best = meter.models[0] as Meter["models"][number];
  for (const model of meter.models) {
    if (model.output > best.output) {
      best = model;
    }
  }
  return best.model;
}

const COLUMN: Record<UsageBy, string> = {
  model: "model",
  session: "session_label",
  route: "route",
  day: "day",
  trigger: "trigger_kind",
  user: "CASE WHEN user_id = 0 THEN '' ELSE CAST(user_id AS TEXT) END",
  runner: "runner",
  plan: "plan",
};

/**
 * Names people for a user report: the owner as such, people with access by
 * the name and username their grant keeps (`Ann (@ann, 123)`); others not.
 */
export function userNamer(
  grants: readonly { userId: number; name?: string; username?: string }[],
  ownerId: number,
): (userId: number) => string | undefined {
  const named = new Map<number, string>();
  for (const grant of grants) {
    const handle = grant.username ? `@${grant.username}, ` : "";
    if (grant.name) {
      named.set(grant.userId, `${grant.name} (${handle}${grant.userId})`);
    } else if (grant.username) {
      named.set(grant.userId, `@${grant.username} (${grant.userId})`);
    }
  }
  return (userId) => (userId === ownerId ? `owner (${userId})` : named.get(userId));
}

/**
 * A runner report's rows named: a runner's id with the name of the session identity it is
 * (`main (01a2…)`), where the switchboard knows one; others (a sandbox's claim) as they are.
 */
export function labelRunners<R extends { by: string; rows: { key: string; label?: string }[] }>(
  report: R,
  nameOf: (runner: string) => string | undefined,
): R {
  if (report.by !== "runner") {
    return report;
  }
  return {
    ...report,
    rows: report.rows.map((row) => {
      const name = row.key === "" ? undefined : nameOf(row.key);
      return name === undefined ? row : { ...row, label: `${name} (${row.key})` };
    }),
  };
}

/** A user report's rows named: each person's id with their name where known. */
export function labelUsers(
  report: UsageReport,
  nameOf: (userId: number) => string | undefined,
): UsageReport {
  if (report.by !== "user") {
    return report;
  }
  return {
    ...report,
    rows: report.rows.map((row) => {
      const id = Number(row.key);
      const name = row.key === "" || !Number.isSafeInteger(id) ? undefined : nameOf(id);
      return name === undefined ? row : { ...row, label: name };
    }),
  };
}

/** A modality split with its zero parts left out (none: the row has no split). */
function presentModalities(split: Required<UsageModalities>): UsageModalities {
  const present: UsageModalities = {};
  for (const [name, value] of Object.entries(split) as [keyof UsageModalities, number][]) {
    if (value > 0) {
      present[name] = value;
    }
  }
  return present;
}

export class UsageStore {
  readonly #db: DatabaseSync;
  readonly #add;

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#add = db.prepare(`
      INSERT INTO usage_daily (day, session_id, session_label, model, route,
                               trigger_kind, trigger_id, user_id, chat_id, thread_id,
                               runner, plan, input, output, cache_read, cache_write, messages,
                               text_input, image_input, text_output, image_output)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (day, session_id, model, route, trigger_kind, trigger_id, user_id, chat_id,
                   thread_id, runner, plan) DO UPDATE SET
        session_label = excluded.session_label,
        input = input + excluded.input,
        output = output + excluded.output,
        cache_read = cache_read + excluded.cache_read,
        cache_write = cache_write + excluded.cache_write,
        messages = messages + excluded.messages,
        text_input = text_input + excluded.text_input,
        image_input = image_input + excluded.image_input,
        text_output = text_output + excluded.text_output,
        image_output = image_output + excluded.image_output
    `);
  }

  /**
   * Adds a meter to its day's roll-up, under what started its work and the runner and plan it
   * was spent under. `message`: the meter came with a message (a send, edit, poll, ...),
   * counted once, under its main model.
   */
  add(
    meter: Meter,
    session: { id: string; label: string },
    message: boolean,
    now = Date.now(),
    trigger: UsageTrigger = UNKNOWN_TRIGGER,
    source: MeterSource = {},
  ): void {
    const day = utcDay(now);
    let unmarked = message ? mainModel(meter) : undefined;
    for (const model of meter.models) {
      // The message counts once, under its main model (even if listed twice).
      const counted = model.model === unmarked ? 1 : 0;
      if (counted === 1) {
        unmarked = undefined;
      }
      this.#add.run(
        day,
        session.id,
        session.label,
        model.model,
        meter.route,
        trigger.kind,
        trigger.id ?? "",
        trigger.user ?? 0,
        trigger.chatId ?? 0,
        trigger.threadId ?? 0,
        source.runner ?? "",
        source.plan ?? "",
        model.input,
        model.output,
        model.cacheRead,
        model.cacheWrite,
        counted,
        0,
        0,
        0,
        0,
      );
    }
  }

  /**
   * Adds a model call's tokens to its day's roll-up, under its route (its capability), its
   * caller, what started it, and the runner and plan that made it: no message, and the
   * modality split as the provider reported it. The roll-up's `input` is the uncached part, as
   * a meter's.
   */
  addModelCall(call: ModelCallUsage, now = Date.now()): void {
    const session = callerSession(call.caller);
    const { tokens, trigger, source = {} } = call;
    this.#add.run(
      utcDay(now),
      session.id,
      session.label,
      call.model,
      call.route,
      trigger.kind,
      trigger.id ?? "",
      trigger.user ?? 0,
      trigger.chatId ?? 0,
      trigger.threadId ?? 0,
      source.runner ?? "",
      source.plan ?? "",
      tokens.input - tokens.cacheRead,
      tokens.output,
      tokens.cacheRead,
      0,
      0,
      tokens.inputText,
      tokens.inputImage,
      tokens.outputText,
      tokens.outputImage,
    );
  }

  /** The roll-up over a range, grouped by one of its columns ({@link UsageBy}). */
  report(range: UsageRange, by: UsageBy, now = Date.now()): UsageReport {
    const from = rangeStart(range, now);
    const to = utcDay(now);
    const column = COLUMN[by];
    const rows = this.#db
      .prepare(
        `SELECT ${column} AS key, sum(input) AS input, sum(output) AS output,
                sum(cache_read) AS cacheRead, sum(cache_write) AS cacheWrite,
                sum(messages) AS messages, sum(text_input) AS textInput,
                sum(image_input) AS imageInput, sum(text_output) AS textOutput,
                sum(image_output) AS imageOutput
           FROM usage_daily WHERE day >= ? AND day <= ?
          GROUP BY ${column}
          ORDER BY ${by === "day" ? "key" : "output DESC, key"}`,
      )
      .all(from, to) as unknown as (UsageRow & Required<UsageModalities>)[];
    const sums = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 };
    const split = { textInput: 0, imageInput: 0, textOutput: 0, imageOutput: 0 };
    const clean = rows.map((row) => {
      const out: UsageRow = {
        key: String(row.key),
        input: Number(row.input),
        output: Number(row.output),
        cacheRead: Number(row.cacheRead),
        cacheWrite: Number(row.cacheWrite),
        messages: Number(row.messages),
      };
      for (const name of Object.keys(sums) as (keyof typeof sums)[]) {
        sums[name] += out[name];
      }
      const modalities: Required<UsageModalities> = {
        textInput: Number(row.textInput),
        imageInput: Number(row.imageInput),
        textOutput: Number(row.textOutput),
        imageOutput: Number(row.imageOutput),
      };
      for (const name of Object.keys(split) as (keyof typeof split)[]) {
        split[name] += modalities[name];
      }
      return { ...out, ...presentModalities(modalities) };
    });
    const total: UsageTotals = { ...sums, ...presentModalities(split) };
    return { range, by, from, to, rows: clean, total };
  }

  /** Drops roll-ups of days before `before` (ms); returns how many rows went. */
  pruneBefore(before: number): number {
    const result = this.#db.prepare("DELETE FROM usage_daily WHERE day < ?").run(utcDay(before));
    return Number(result.changes);
  }
}
