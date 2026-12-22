/**
 * The classifier's counts and labels in SQLite: tables in the knowledge
 * extension's own database (`knowledge.sqlite`, beside the registry), never in
 * the bot's store. The registry owns the database's `user_version`, so these
 * tables keep their own schema version in `spam_meta`.
 */

import type { DatabaseSync } from "node:sqlite";
import { newKey, packHashes, unpackHashes } from "./hash.js";
import type { ClassCounts } from "./score.js";
import {
  type CountsDelta,
  EPSILON,
  LABEL_SOURCES,
  type LabelFilter,
  type LabelSource,
  type SpamClass,
  type SpamStorage,
  type StoredLabel,
} from "./storage.js";

/** The version of the tables below; a database with a later one is refused. */
export const SPAM_SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS spam_meta (
  name TEXT PRIMARY KEY,
  value BLOB NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS spam_features (
  hash TEXT PRIMARY KEY,
  spam REAL NOT NULL,
  ham REAL NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS spam_labels (
  chat INTEGER NOT NULL,
  message INTEGER NOT NULL,
  sender INTEGER NOT NULL,
  source TEXT NOT NULL,
  label TEXT NOT NULL,
  weight REAL NOT NULL,
  by INTEGER,
  at INTEGER NOT NULL,
  features BLOB NOT NULL,
  PRIMARY KEY (chat, message)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS spam_labels_sender ON spam_labels (chat, sender);
`;

interface LabelRow {
  chat: number;
  message: number;
  sender: number;
  source: string;
  label: string;
  weight: number;
  by: number | null;
  at: number;
  features: Uint8Array;
}

function fromRow(row: LabelRow): StoredLabel {
  if (!(LABEL_SOURCES as readonly string[]).includes(row.source)) {
    throw new Error(`the spam filter's labels hold an unknown source: ${row.source}`);
  }
  if (row.label !== "spam" && row.label !== "ham") {
    throw new Error(`the spam filter's labels hold an unknown label: ${row.label}`);
  }
  const label: StoredLabel = {
    chat: row.chat,
    message: row.message,
    sender: row.sender,
    source: row.source as LabelSource,
    label: row.label as SpamClass,
    weight: row.weight,
    at: row.at,
    features: unpackHashes(row.features),
  };
  if (row.by !== null) {
    label.by = row.by;
  }
  return label;
}

export class SqliteSpamStorage implements SpamStorage {
  readonly #db: DatabaseSync;
  #depth = 0;

  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(SCHEMA);
    const row = db.prepare("SELECT value FROM spam_meta WHERE name = 'schema'").get() as
      | { value: number }
      | undefined;
    if (row !== undefined && Number(row.value) > SPAM_SCHEMA_VERSION) {
      throw new Error(
        `the spam filter's tables were written by a newer version (schema ${row.value}); this one knows ${SPAM_SCHEMA_VERSION}`,
      );
    }
    db.prepare("INSERT OR REPLACE INTO spam_meta (name, value) VALUES ('schema', ?)").run(
      SPAM_SCHEMA_VERSION,
    );
  }

  key(): Uint8Array {
    const row = this.#db.prepare("SELECT value FROM spam_meta WHERE name = 'key'").get() as
      | { value: Uint8Array }
      | undefined;
    if (row !== undefined) {
      return new Uint8Array(row.value);
    }
    const key = newKey();
    this.#db.prepare("INSERT INTO spam_meta (name, value) VALUES ('key', ?)").run(key);
    return key;
  }

  counts(): Iterable<[string, ClassCounts]> {
    const rows = this.#db.prepare("SELECT hash, spam, ham FROM spam_features").all() as {
      hash: string;
      spam: number;
      ham: number;
    }[];
    return rows.map((row) => [row.hash, { spam: row.spam, ham: row.ham }]);
  }

  adjust(delta: CountsDelta): void {
    const upsert = this.#db.prepare(
      `INSERT INTO spam_features (hash, spam, ham) VALUES (?, ?, ?)
       ON CONFLICT (hash) DO UPDATE SET spam = spam + excluded.spam, ham = ham + excluded.ham`,
    );
    const snap = this.#db.prepare(
      `UPDATE spam_features SET spam = CASE WHEN ABS(spam) < ? THEN 0 ELSE spam END,
       ham = CASE WHEN ABS(ham) < ? THEN 0 ELSE ham END WHERE hash = ?`,
    );
    const prune = this.#db.prepare(
      "DELETE FROM spam_features WHERE hash = ? AND spam = 0 AND ham = 0",
    );
    this.transaction(() => {
      for (const [hash, change] of delta.features) {
        upsert.run(hash, change.spam, change.ham);
        snap.run(EPSILON, EPSILON, hash);
        prune.run(hash);
      }
    });
  }

  label(chat: number, message: number): StoredLabel | undefined {
    const row = this.#db
      .prepare("SELECT * FROM spam_labels WHERE chat = ? AND message = ?")
      .get(chat, message) as LabelRow | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  putLabel(label: StoredLabel): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO spam_labels (chat, message, sender, source, label, weight, by, at, features)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        label.chat,
        label.message,
        label.sender,
        label.source,
        label.label,
        label.weight,
        label.by ?? null,
        label.at,
        packHashes(label.features),
      );
  }

  deleteLabel(chat: number, message: number): void {
    this.#db.prepare("DELETE FROM spam_labels WHERE chat = ? AND message = ?").run(chat, message);
  }

  labels(filter: LabelFilter): StoredLabel[] {
    const where: string[] = [];
    const params: (number | string)[] = [];
    if (filter.chat !== undefined) {
      where.push("chat = ?");
      params.push(filter.chat);
    }
    if (filter.sender !== undefined) {
      where.push("sender = ?");
      params.push(filter.sender);
    }
    if (filter.source !== undefined) {
      where.push("source = ?");
      params.push(filter.source);
    }
    const sql = `SELECT * FROM spam_labels${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY chat, message`;
    return (this.#db.prepare(sql).all(...params) as unknown as LabelRow[]).map(fromRow);
  }

  clear(): void {
    this.transaction(() => {
      this.#db.exec("DELETE FROM spam_features; DELETE FROM spam_labels;");
    });
  }

  transaction<T>(fn: () => T): T {
    const savepoint = `spam_${this.#depth}`;
    this.#db.exec(`SAVEPOINT ${savepoint}`);
    this.#depth++;
    try {
      const result = fn();
      this.#depth--;
      this.#db.exec(`RELEASE ${savepoint}`);
      return result;
    } catch (error) {
      this.#depth--;
      this.#db.exec(`ROLLBACK TO ${savepoint}`);
      this.#db.exec(`RELEASE ${savepoint}`);
      throw error;
    }
  }
}
