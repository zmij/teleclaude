import type { DatabaseSync } from "node:sqlite";
import type { LimitWindow } from "../shared/protocol.js";

/**
 * Schema 73: plan facts (docs/design/credential-custody.md#usage-and-limits), the newest usage
 * reading of each custody plan, by its custodian (`user@host`) and name: the windows a session's
 * turn reported on it (`rate_limit_event`) or a runner read after a model call on it, whether it
 * was out of usage, and when it was read.
 * The newest reading wins. No secret is in it.
 */
export const PLAN_FACTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS plan_facts (
    custodian TEXT    NOT NULL,   -- user@host
    plan      TEXT    NOT NULL,
    windows   TEXT    NOT NULL,   -- JSON: [{kind, percentUsed, resetsAt?}]
    limited   INTEGER NOT NULL,   -- 0 | 1
    resets_at INTEGER,            -- ms since epoch, when limited
    read_at   INTEGER NOT NULL,   -- ms since epoch
    PRIMARY KEY (custodian, plan)
  );
`;

/** A plan's newest reading. */
export interface PlanFact {
  custodian: string;
  plan: string;
  windows: LimitWindow[];
  limited: boolean;
  resetsAt?: number;
  readAt: number;
}

interface PlanFactRow {
  custodian: string;
  plan: string;
  windows: string;
  limited: number;
  resets_at: number | null;
  read_at: number;
}

function windowsOf(text: string): LimitWindow[] {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (entry): entry is LimitWindow =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as LimitWindow).kind === "string" &&
        typeof (entry as LimitWindow).percentUsed === "number",
    );
  } catch {
    return [];
  }
}

function factOf(row: PlanFactRow): PlanFact {
  return {
    custodian: row.custodian,
    plan: row.plan,
    windows: windowsOf(row.windows),
    limited: row.limited === 1,
    ...(row.resets_at !== null && { resetsAt: row.resets_at }),
    readAt: row.read_at,
  };
}

export class PlanFactStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Keeps a reading as the plan's fact, unless a newer one is kept already. */
  record(fact: PlanFact): void {
    this.#db
      .prepare(
        `INSERT INTO plan_facts (custodian, plan, windows, limited, resets_at, read_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (custodian, plan) DO UPDATE SET
           windows = excluded.windows, limited = excluded.limited,
           resets_at = excluded.resets_at, read_at = excluded.read_at
         WHERE excluded.read_at >= plan_facts.read_at`,
      )
      .run(
        fact.custodian,
        fact.plan,
        JSON.stringify(fact.windows),
        fact.limited ? 1 : 0,
        fact.resetsAt ?? null,
        fact.readAt,
      );
  }

  /** A plan's fact, if any session on it has reported a reading. */
  get(custodian: string, plan: string): PlanFact | undefined {
    const row = this.#db
      .prepare("SELECT * FROM plan_facts WHERE custodian = ? AND plan = ?")
      .get(custodian, plan) as PlanFactRow | undefined;
    return row === undefined ? undefined : factOf(row);
  }

  /** Every plan's fact. */
  list(): PlanFact[] {
    return (
      this.#db
        .prepare("SELECT * FROM plan_facts ORDER BY custodian, plan")
        .all() as unknown as PlanFactRow[]
    ).map(factOf);
  }

  /** A deleted plan's fact goes with it. */
  forget(custodian: string, plan: string): void {
    this.#db
      .prepare("DELETE FROM plan_facts WHERE custodian = ? AND plan = ?")
      .run(custodian, plan);
  }
}
