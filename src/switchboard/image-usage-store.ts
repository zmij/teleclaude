import type { DatabaseSync } from "node:sqlite";
import type {
  ImageUsageBy,
  ImageUsageReport,
  ImageUsageRow,
  ImageUsageTotals,
} from "../shared/image-usage.js";
import type { UsageRange } from "../shared/protocol.js";
import type { UsageTrigger } from "../shared/usage-trigger.js";
import { type MeterSource, rangeStart, utcDay } from "./usage-store.js";

/**
 * Schema 71: the daily roll-up of image generation (docs/design/model-tools.md#metering), per
 * UTC day, provider, model, caller (a session by name, or an app by id), what started the work
 * (the trigger's kind and id, the person behind it, the chat and topic it came from) and the size
 * asked: the calls, the images made, the calls that edited given images, the denials, the
 * provider's refusals and the failures, and what the provider reported spending (`spent`, its
 * numbers summed by name, JSON). The store is per bot. No prompt, no image.
 */
export const IMAGE_USAGE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS image_usage_daily (
    day          TEXT    NOT NULL,     -- UTC, YYYY-MM-DD
    provider     TEXT    NOT NULL,
    model        TEXT    NOT NULL,
    caller_kind  TEXT    NOT NULL,     -- session | app
    caller       TEXT    NOT NULL,     -- the session's name, or the app's id
    trigger_kind TEXT    NOT NULL DEFAULT 'unknown',
    trigger_id   TEXT    NOT NULL DEFAULT '',
    user_id      INTEGER NOT NULL DEFAULT 0,
    chat_id      INTEGER NOT NULL DEFAULT 0,
    thread_id    INTEGER NOT NULL DEFAULT 0,
    size         TEXT    NOT NULL DEFAULT '',
    calls        INTEGER NOT NULL DEFAULT 0,
    images       INTEGER NOT NULL DEFAULT 0,
    edits        INTEGER NOT NULL DEFAULT 0,
    denials      INTEGER NOT NULL DEFAULT 0,
    refusals     INTEGER NOT NULL DEFAULT 0,
    failures     INTEGER NOT NULL DEFAULT 0,
    spent        TEXT    NOT NULL DEFAULT '{}',
    PRIMARY KEY (day, provider, model, caller_kind, caller, trigger_kind, trigger_id, user_id,
                 chat_id, thread_id, size)
  );
`;

/**
 * Schema 72: the image roll-up as {@link IMAGE_USAGE_SCHEMA} made it, with the runner and the
 * custody plan the call ran under (docs/metering.md#where-it-goes); empty: none. The switchboard
 * makes image calls itself today, with no runner and no plan, so both stay empty until the calls
 * move into runners (docs/design/model-tools.md#where-model-calls-run). Rows from before it keep
 * both empty.
 */
export const IMAGE_USAGE_SOURCE_STEP = `
  CREATE TABLE image_usage_daily_sourced (
    day          TEXT    NOT NULL,     -- UTC, YYYY-MM-DD
    provider     TEXT    NOT NULL,
    model        TEXT    NOT NULL,
    caller_kind  TEXT    NOT NULL,     -- session | app
    caller       TEXT    NOT NULL,     -- the session's name, or the app's id
    trigger_kind TEXT    NOT NULL DEFAULT 'unknown',
    trigger_id   TEXT    NOT NULL DEFAULT '',
    user_id      INTEGER NOT NULL DEFAULT 0,
    chat_id      INTEGER NOT NULL DEFAULT 0,
    thread_id    INTEGER NOT NULL DEFAULT 0,
    size         TEXT    NOT NULL DEFAULT '',
    runner       TEXT    NOT NULL DEFAULT '',
    plan         TEXT    NOT NULL DEFAULT '',
    calls        INTEGER NOT NULL DEFAULT 0,
    images       INTEGER NOT NULL DEFAULT 0,
    edits        INTEGER NOT NULL DEFAULT 0,
    denials      INTEGER NOT NULL DEFAULT 0,
    refusals     INTEGER NOT NULL DEFAULT 0,
    failures     INTEGER NOT NULL DEFAULT 0,
    spent        TEXT    NOT NULL DEFAULT '{}',
    PRIMARY KEY (day, provider, model, caller_kind, caller, trigger_kind, trigger_id, user_id,
                 chat_id, thread_id, size, runner, plan)
  );
  INSERT INTO image_usage_daily_sourced (day, provider, model, caller_kind, caller, trigger_kind,
                                         trigger_id, user_id, chat_id, thread_id, size, calls,
                                         images, edits, denials, refusals, failures, spent)
    SELECT day, provider, model, caller_kind, caller, trigger_kind,
           trigger_id, user_id, chat_id, thread_id, size, calls,
           images, edits, denials, refusals, failures, spent
      FROM image_usage_daily;
  DROP TABLE image_usage_daily;
  ALTER TABLE image_usage_daily_sourced RENAME TO image_usage_daily;
`;

/** How an image call ended, as the roll-up counts it. */
export type ImageCallOutcome = "done" | "denied" | "refused" | "failed";

/** One image call, as metering records it. */
export interface ImageCall {
  provider: string;
  model: string;
  caller: { kind: "session" | "app"; name: string };
  trigger: UsageTrigger;
  /** The size asked (none: the model's default). */
  size?: string;
  outcome: ImageCallOutcome;
  /** It edited given images rather than making new ones. */
  edit: boolean;
  /** The images it made. */
  images: number;
  /** What the provider reported spending, by name. */
  spent?: Readonly<Record<string, number>>;
  /**
   * The runner it ran in and the custody plan it ran on (docs/metering.md); absent: none.
   * A record of no call (a denial) has neither.
   */
  source?: MeterSource;
}

/** The largest number a spent entry adds (nonsense above it is dropped). */
const MAX_SPENT = 1e12;

/** A spent map's entries that are names and finite, non-negative numbers. */
export function cleanSpent(
  spent: Readonly<Record<string, number>> | undefined,
): Record<string, number> {
  const clean: Record<string, number> = {};
  for (const [name, value] of Object.entries(spent ?? {})) {
    if (
      /^[\w.:-]{1,128}$/.test(name) &&
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= MAX_SPENT
    ) {
      clean[name] = value;
    }
  }
  return clean;
}

function addSpent(into: Record<string, number>, more: Readonly<Record<string, number>>): void {
  for (const [name, value] of Object.entries(more)) {
    into[name] = (into[name] ?? 0) + value;
  }
}

function parseSpent(text: string): Record<string, number> {
  try {
    return cleanSpent(JSON.parse(text) as Record<string, number>);
  } catch {
    return {};
  }
}

const COLUMN: Record<ImageUsageBy, string> = {
  user: "CASE WHEN user_id = 0 THEN '' ELSE CAST(user_id AS TEXT) END",
  session: "caller_kind || ' ' || caller",
  model: "model",
  day: "day",
  runner: "runner",
  plan: "plan",
};

const emptyTotals = (): ImageUsageTotals => ({
  calls: 0,
  images: 0,
  edits: 0,
  denials: 0,
  refusals: 0,
  failures: 0,
  spent: {},
});

export class ImageUsageStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Adds a call to its day's roll-up. */
  add(call: ImageCall, now = Date.now()): void {
    const key = [
      utcDay(now),
      call.provider,
      call.model,
      call.caller.kind,
      call.caller.name,
      call.trigger.kind,
      call.trigger.id ?? "",
      call.trigger.user ?? 0,
      call.trigger.chatId ?? 0,
      call.trigger.threadId ?? 0,
      call.size ?? "",
      call.source?.runner ?? "",
      call.source?.plan ?? "",
    ] as const;
    const where = `day = ? AND provider = ? AND model = ? AND caller_kind = ? AND caller = ?
      AND trigger_kind = ? AND trigger_id = ? AND user_id = ? AND chat_id = ? AND thread_id = ?
      AND size = ? AND runner = ? AND plan = ?`;
    const done = call.outcome === "done";
    this.#db.exec("BEGIN");
    try {
      const row = this.#db
        .prepare(`SELECT spent FROM image_usage_daily WHERE ${where}`)
        .get(...key) as { spent: string } | undefined;
      const spent = row === undefined ? {} : parseSpent(row.spent);
      addSpent(spent, cleanSpent(call.spent));
      this.#db
        .prepare(`
          INSERT INTO image_usage_daily (day, provider, model, caller_kind, caller, trigger_kind,
                                         trigger_id, user_id, chat_id, thread_id, size,
                                         runner, plan, calls, images, edits, denials, refusals,
                                         failures, spent)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (day, provider, model, caller_kind, caller, trigger_kind, trigger_id,
                       user_id, chat_id, thread_id, size, runner, plan) DO UPDATE SET
            calls = calls + 1,
            images = images + excluded.images,
            edits = edits + excluded.edits,
            denials = denials + excluded.denials,
            refusals = refusals + excluded.refusals,
            failures = failures + excluded.failures,
            spent = excluded.spent
        `)
        .run(
          ...key,
          done ? Math.max(0, Math.floor(call.images)) : 0,
          done && call.edit ? 1 : 0,
          call.outcome === "denied" ? 1 : 0,
          call.outcome === "refused" ? 1 : 0,
          call.outcome === "failed" ? 1 : 0,
          JSON.stringify(spent),
        );
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /** The roll-up over a range, grouped by person, caller, model, day, runner or plan. */
  report(range: UsageRange, by: ImageUsageBy, now = Date.now()): ImageUsageReport {
    const from = rangeStart(range, now);
    const to = utcDay(now);
    const rows = this.#db
      .prepare(
        `SELECT ${COLUMN[by]} AS key, calls, images, edits, denials, refusals, failures, spent
           FROM image_usage_daily WHERE day >= ? AND day <= ?`,
      )
      .all(from, to) as {
      key: string;
      calls: number;
      images: number;
      edits: number;
      denials: number;
      refusals: number;
      failures: number;
      spent: string;
    }[];
    const grouped = new Map<string, ImageUsageRow>();
    const total = emptyTotals();
    for (const row of rows) {
      const key = String(row.key);
      const into = grouped.get(key) ?? { key, ...emptyTotals() };
      const spent = parseSpent(row.spent);
      for (const totals of [into, total]) {
        totals.calls += Number(row.calls);
        totals.images += Number(row.images);
        totals.edits += Number(row.edits);
        totals.denials += Number(row.denials);
        totals.refusals += Number(row.refusals);
        totals.failures += Number(row.failures);
        addSpent(totals.spent, spent);
      }
      grouped.set(key, into);
    }
    const sorted = [...grouped.values()].sort((a, b) =>
      by === "day" ? a.key.localeCompare(b.key) : b.images - a.images || a.key.localeCompare(b.key),
    );
    return { range, by, from, to, rows: sorted, total };
  }

  /** Drops roll-ups of days before `before` (ms); returns how many rows went. */
  pruneBefore(before: number): number {
    const result = this.#db
      .prepare("DELETE FROM image_usage_daily WHERE day < ?")
      .run(utcDay(before));
    return Number(result.changes);
  }
}

/** A user report's rows named, as the token report's are. */
export function labelImageUsers(
  report: ImageUsageReport,
  nameOf: (userId: number) => string | undefined,
): ImageUsageReport {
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
