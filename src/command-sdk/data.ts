/**
 * A program's own data (docs/apps.md#your-apps-data): a SQLite database in
 * its state folder (`<stateDir>/data.sqlite`), opened in the program's own
 * process, never by the switchboard. The program has full control of it: any
 * tables, any SQL, its own rules. `kv` is a small key–value helper on top of
 * it, for what needs no tables of its own.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

/** The database's file in a program's state folder. */
export const DATA_FILE = "data.sqlite";

/**
 * Opens (creating when new) the program's database in its state folder.
 * `node:sqlite` is loaded only here, so a program that never opens its
 * database never loads it.
 */
export function openDatabase(stateDir: string): DatabaseSync {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const { DatabaseSync: Database } = process.getBuiltinModule(
    "node:sqlite",
  ) as typeof import("node:sqlite");
  const db = new Database(path.join(stateDir, DATA_FILE));
  // Runs of one program may overlap: they wait for each other's writes.
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  return db;
}

/** One namespace of the key–value helper: JSON values by key. */
export interface Kv {
  readonly ns: string;
  /** The value, or undefined when the key isn't set. */
  get<T = unknown>(key: string): T | undefined;
  /** Sets a key to any JSON value. */
  set(key: string, value: unknown): void;
  /** Whether there was a key to delete. */
  delete(key: string): boolean;
  /** Keys in order, from a prefix (all by default), at most `limit` of them. */
  list<T = unknown>(options?: { prefix?: string; limit?: number }): { key: string; value: T }[];
  /** Adds `by` (default 1) to an integer key (missing: 0); the new value. */
  incr(key: string, by?: number): number;
  /** Appends to a list key (missing: empty); the list's new length. */
  append(key: string, value: unknown): number;
}

const KV_SCHEMA = `
  CREATE TABLE IF NOT EXISTS kv (
    ns          TEXT    NOT NULL,
    key         TEXT    NOT NULL,
    value       TEXT    NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (ns, key)
  );
`;

/** The key–value helper's namespace `ns` in a database (its `kv` table is made when missing). */
export function kvOf(db: DatabaseSync, ns: string): Kv {
  if (typeof ns !== "string" || ns === "") {
    throw new Error("a kv namespace is a non-empty string");
  }
  db.exec(KV_SCHEMA);
  const read = (key: string): string | undefined =>
    (
      db.prepare("SELECT value FROM kv WHERE ns = ? AND key = ?").get(ns, checkKey(key)) as
        | { value: string }
        | undefined
    )?.value;
  const write = (key: string, value: unknown): void => {
    if (value === undefined) {
      throw new Error("a kv value is any JSON value, not undefined");
    }
    db.prepare(
      `INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(ns, checkKey(key), JSON.stringify(value), Date.now());
  };
  // A read and a write as one, so overlapping runs never lose an update.
  const update = <T>(key: string, change: (current: unknown) => [unknown, T]): T => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const text = read(key);
      const [next, result] = change(text === undefined ? undefined : JSON.parse(text));
      write(key, next);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  return {
    ns,
    get: <T>(key: string) => {
      const text = read(key);
      return text === undefined ? undefined : (JSON.parse(text) as T);
    },
    set: write,
    delete: (key) =>
      Number(db.prepare("DELETE FROM kv WHERE ns = ? AND key = ?").run(ns, checkKey(key)).changes) >
      0,
    list: <T>(options: { prefix?: string; limit?: number } = {}) => {
      const prefix = options.prefix ?? "";
      const limit = options.limit ?? -1;
      const rows = db
        .prepare(
          `SELECT key, value FROM kv WHERE ns = ? AND substr(key, 1, ?) = ?
           ORDER BY key LIMIT ?`,
        )
        .all(ns, prefix.length, prefix, limit) as { key: string; value: string }[];
      return rows.map((row) => ({ key: row.key, value: JSON.parse(row.value) as T }));
    },
    incr: (key, by = 1) =>
      update(key, (current) => {
        const start = current ?? 0;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(by)) {
          throw new Error(`${key} doesn't hold an integer (or by isn't one)`);
        }
        const value = (start as number) + by;
        return [value, value];
      }),
    append: (key, value) =>
      update(key, (current) => {
        const list = current ?? [];
        if (!Array.isArray(list)) {
          throw new Error(`${key} doesn't hold a list`);
        }
        const next = [...list, value === undefined ? null : value];
        return [next, next.length];
      }),
  };
}

function checkKey(key: string): string {
  if (typeof key !== "string" || key === "") {
    throw new Error("a kv key is a non-empty string");
  }
  return key;
}
