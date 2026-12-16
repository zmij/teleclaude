import type { DatabaseSync } from "node:sqlite";
import type {
  Meter,
  UsageBy,
  UsageRange,
  UsageReport,
  UsageRow,
  UsageTotals,
} from "../shared/protocol.js";

/**
 * Daily token roll-ups (schema 25): what each session spent through the bot,
 * per UTC day, model and route, as the plugin metered it. One row per
 * (day, session, model, route); `messages` counts the metered messages a row's
 * model was the main model of (each message once). The store is per bot, so
 * the bot is implicit. No message content.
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
};

export class UsageStore {
  readonly #db: DatabaseSync;
  readonly #add;

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#add = db.prepare(`
      INSERT INTO usage_daily (day, session_id, session_label, model, route,
                               input, output, cache_read, cache_write, messages)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (day, session_id, model, route) DO UPDATE SET
        session_label = excluded.session_label,
        input = input + excluded.input,
        output = output + excluded.output,
        cache_read = cache_read + excluded.cache_read,
        cache_write = cache_write + excluded.cache_write,
        messages = messages + excluded.messages
    `);
  }

  /**
   * Adds a meter to its day's roll-up. `message`: the meter came with a
   * message (a send, edit, poll, ...), counted once, under its main model.
   */
  add(
    meter: Meter,
    session: { id: string; label: string },
    message: boolean,
    now = Date.now(),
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
        model.input,
        model.output,
        model.cacheRead,
        model.cacheWrite,
        counted,
      );
    }
  }

  /** The roll-up over a range, grouped by model, session, route or day. */
  report(range: UsageRange, by: UsageBy, now = Date.now()): UsageReport {
    const from = rangeStart(range, now);
    const to = utcDay(now);
    const column = COLUMN[by];
    const rows = this.#db
      .prepare(
        `SELECT ${column} AS key, sum(input) AS input, sum(output) AS output,
                sum(cache_read) AS cacheRead, sum(cache_write) AS cacheWrite,
                sum(messages) AS messages
           FROM usage_daily WHERE day >= ? AND day <= ?
          GROUP BY ${column}
          ORDER BY ${by === "day" ? "key" : "output DESC, key"}`,
      )
      .all(from, to) as unknown as UsageRow[];
    const total: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 };
    const clean = rows.map((row) => {
      const out: UsageRow = {
        key: String(row.key),
        input: Number(row.input),
        output: Number(row.output),
        cacheRead: Number(row.cacheRead),
        cacheWrite: Number(row.cacheWrite),
        messages: Number(row.messages),
      };
      total.input += out.input;
      total.output += out.output;
      total.cacheRead += out.cacheRead;
      total.cacheWrite += out.cacheWrite;
      total.messages += out.messages;
      return out;
    });
    return { range, by, from, to, rows: clean, total };
  }

  /** Drops roll-ups of days before `before` (ms); returns how many rows went. */
  pruneBefore(before: number): number {
    const result = this.#db.prepare("DELETE FROM usage_daily WHERE day < ?").run(utcDay(before));
    return Number(result.changes);
  }
}
