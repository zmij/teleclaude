import type { DatabaseSync } from "node:sqlite";

/**
 * Schema 61: when each scheduled job (docs/jobs.md) last ran: the minute it
 * was due, written as the run starts. A switchboard that starts within a
 * job's minute runs it then, unless this says it ran.
 */
export const JOB_RUNS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS job_runs (
    job  TEXT PRIMARY KEY,
    due  INTEGER NOT NULL  -- ms since epoch, the start of the minute
  );
`;

/**
 * Schema 69: how each job's last run went, for `jobs` (docs/jobs.md#listing-jobs):
 * when it started and ended, its outcome and error, and its last skipped turn.
 */
export const JOB_RUN_OUTCOME_COLUMNS: readonly (readonly [string, string])[] = [
  ["started_at", "ALTER TABLE job_runs ADD COLUMN started_at INTEGER"],
  ["finished_at", "ALTER TABLE job_runs ADD COLUMN finished_at INTEGER"],
  ["duration_ms", "ALTER TABLE job_runs ADD COLUMN duration_ms INTEGER"],
  ["outcome", "ALTER TABLE job_runs ADD COLUMN outcome TEXT"],
  ["error", "ALTER TABLE job_runs ADD COLUMN error TEXT"],
  ["skipped_at", "ALTER TABLE job_runs ADD COLUMN skipped_at INTEGER"],
  ["skip_reason", "ALTER TABLE job_runs ADD COLUMN skip_reason TEXT"],
];

/** How a job's last run went, as kept. */
export interface JobRunRecord {
  /** The minute (its start) the last run was due. */
  due: number;
  startedAt?: number;
  finishedAt?: number;
  durationMs?: number;
  outcome?: "ok" | "failed";
  error?: string;
  /** The last turn skipped, and why (`still_running`, `already_started`). */
  skippedAt?: number;
  skipReason?: string;
}

interface JobRunRow {
  due: number;
  started_at: number | null;
  finished_at: number | null;
  duration_ms: number | null;
  outcome: string | null;
  error: string | null;
  skipped_at: number | null;
  skip_reason: string | null;
}

export class JobStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** The minute (its start) of the job's last run, if it ever ran. */
  lastRun(job: string): number | undefined {
    const row = this.#db.prepare("SELECT due FROM job_runs WHERE job = ?").get(job) as
      | { due: number }
      | undefined;
    return row?.due;
  }

  /** Notes a run as it starts, so a restart during it doesn't start it twice. */
  started(job: string, due: number, at?: number): void {
    this.#db
      .prepare(
        `INSERT INTO job_runs (job, due, started_at) VALUES (?, ?, ?)
         ON CONFLICT (job) DO UPDATE SET due = excluded.due, started_at = excluded.started_at,
           finished_at = NULL, duration_ms = NULL, outcome = NULL, error = NULL`,
      )
      .run(job, due, at ?? null);
  }

  /** Notes how the run that started last ended; `error` when it failed. */
  finished(job: string, at: number, durationMs: number, error?: string): void {
    this.#db
      .prepare(
        "UPDATE job_runs SET finished_at = ?, duration_ms = ?, outcome = ?, error = ? WHERE job = ?",
      )
      .run(at, durationMs, error === undefined ? "ok" : "failed", error ?? null, job);
  }

  /** Notes a turn the job skipped, and why. */
  skipped(job: string, at: number, reason: string): void {
    this.#db
      .prepare("UPDATE job_runs SET skipped_at = ?, skip_reason = ? WHERE job = ?")
      .run(at, reason, job);
  }

  /** Forgets a job's runs (a job made at runtime, removed): one made again starts afresh. */
  forget(job: string): void {
    this.#db.prepare("DELETE FROM job_runs WHERE job = ?").run(job);
  }

  /** How the job's last run went; none if it never ran. */
  record(job: string): JobRunRecord | undefined {
    const row = this.#db
      .prepare(
        "SELECT due, started_at, finished_at, duration_ms, outcome, error, skipped_at, skip_reason FROM job_runs WHERE job = ?",
      )
      .get(job) as JobRunRow | undefined;
    if (row === undefined) {
      return undefined;
    }
    return {
      due: row.due,
      ...(row.started_at !== null && { startedAt: row.started_at }),
      ...(row.finished_at !== null && { finishedAt: row.finished_at }),
      ...(row.duration_ms !== null && { durationMs: row.duration_ms }),
      ...((row.outcome === "ok" || row.outcome === "failed") && { outcome: row.outcome }),
      ...(row.error !== null && { error: row.error }),
      ...(row.skipped_at !== null && { skippedAt: row.skipped_at }),
      ...(row.skip_reason !== null && { skipReason: row.skip_reason }),
    };
  }
}
