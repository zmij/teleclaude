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
  started(job: string, due: number): void {
    this.#db
      .prepare(
        "INSERT INTO job_runs (job, due) VALUES (?, ?) ON CONFLICT (job) DO UPDATE SET due = excluded.due",
      )
      .run(job, due);
  }
}
