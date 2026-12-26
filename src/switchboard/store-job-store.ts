import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { JobMaker, JobOwner, StoreJobSpec } from "../shared/store-jobs.js";

/**
 * Schema 86: the jobs made at runtime (docs/jobs.md#jobs-made-at-runtime),
 * by name: the spec (schedule, timezone, program, chat, unjailed), its owner
 * (the principal that made it, as the switchboard knew it) and who made or
 * last changed it, as JSON. How each one's runs went is in `job_runs`, as for
 * the config's jobs.
 */
export const STORE_JOBS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS store_jobs (
    name       TEXT PRIMARY KEY,
    spec       TEXT NOT NULL,     -- JSON: StoreJobSpec
    owner      TEXT NOT NULL,     -- JSON: JobOwner, set when it is made, never changed
    made_by    TEXT NOT NULL,     -- JSON: JobMaker, who made it or changed it last
    created_at INTEGER NOT NULL,  -- ms since epoch
    updated_at INTEGER NOT NULL
  );
`;

/** A job made at runtime, as kept. */
export interface StoredJob {
  name: string;
  spec: StoreJobSpec;
  owner: JobOwner;
  madeBy: JobMaker;
  createdAt: number;
  updatedAt: number;
}

interface Row {
  name: string;
  spec: string;
  owner: string;
  made_by: string;
  created_at: number;
  updated_at: number;
}

export class StoreJobStore {
  readonly #all: StatementSync;
  readonly #get: StatementSync;
  readonly #upsert: StatementSync;
  readonly #delete: StatementSync;

  constructor(db: DatabaseSync) {
    this.#all = db.prepare("SELECT * FROM store_jobs ORDER BY name");
    this.#get = db.prepare("SELECT * FROM store_jobs WHERE name = ?");
    // The owner is the maker's, kept as it was made: a change never moves it.
    this.#upsert = db.prepare(`
      INSERT INTO store_jobs (name, spec, owner, made_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (name) DO UPDATE SET
        spec = excluded.spec, made_by = excluded.made_by, updated_at = excluded.updated_at
    `);
    this.#delete = db.prepare("DELETE FROM store_jobs WHERE name = ?");
  }

  /** Every job kept, by name; a row that doesn't read (written by hand, say) is left out. */
  all(): StoredJob[] {
    const jobs: StoredJob[] = [];
    for (const row of this.#all.all() as unknown as Row[]) {
      const job = read(row);
      if (job !== undefined) {
        jobs.push(job);
      }
    }
    return jobs;
  }

  get(name: string): StoredJob | undefined {
    const row = this.#get.get(name) as Row | undefined;
    return row === undefined ? undefined : read(row);
  }

  /** Keeps a job, made or changed (its owner and creation time stay). */
  put(name: string, spec: StoreJobSpec, owner: JobOwner, madeBy: JobMaker, now: number): void {
    this.#upsert.run(
      name,
      JSON.stringify(spec),
      JSON.stringify(owner),
      JSON.stringify(madeBy),
      now,
      now,
    );
  }

  /** Drops a job; whether there was one. */
  remove(name: string): boolean {
    return Number(this.#delete.run(name).changes) > 0;
  }
}

const OWNER_KINDS = ["operator", "os-user", "sandbox"];

function read(row: Row): StoredJob | undefined {
  try {
    const spec = JSON.parse(row.spec) as StoreJobSpec;
    const owner = JSON.parse(row.owner) as JobOwner;
    const madeBy = JSON.parse(row.made_by) as JobMaker;
    if (
      typeof spec?.schedule !== "string" ||
      typeof spec.program?.name !== "string" ||
      !OWNER_KINDS.includes(owner?.kind)
    ) {
      return undefined;
    }
    return {
      name: row.name,
      spec,
      owner,
      madeBy,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  } catch {
    return undefined;
  }
}
