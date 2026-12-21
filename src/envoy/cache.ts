/**
 * The envoy's cache (docs/design/user-login.md#the-process): what it fetched through an account,
 * kept in the account's own database (the library's), so a message read for one bot isn't fetched
 * from Telegram again for another. Its tables are the envoy's (`envoy_*`), beside the library's.
 *
 * Nothing fills it yet: the backfill (step 4) will. Its schema is versioned in `envoy_meta`; a
 * database a newer envoy wrote is refused rather than written into.
 */
import type { SqlDatabase } from "./telegram.js";

/** The cache's schema version. */
export const CACHE_SCHEMA_VERSION = 1;

/** A message as fetched (`messages.getHistory`), as the cache keeps it. */
export interface CachedMessage {
  /** The chat's peer id (the other user's id, for a private chat). */
  chatId: number;
  messageId: number;
  /** ms since the epoch. */
  at: number;
  outgoing: boolean;
  /** The sender's id. */
  fromId?: number;
  /** text, photo, voice, sticker, ... */
  kind: string;
  /** The text or caption, or a short description of the media. */
  text: string;
  /** When it was last edited, ms since the epoch. */
  editedAt?: number;
}

export class HistoryCache {
  readonly #db: SqlDatabase;

  constructor(db: SqlDatabase) {
    this.#db = db;
    this.#migrate();
  }

  #migrate(): void {
    this.#db.exec("CREATE TABLE IF NOT EXISTS envoy_meta (key TEXT PRIMARY KEY, value INTEGER)");
    const row = this.#db.prepare("SELECT value FROM envoy_meta WHERE key = 'schema'").get() as
      | { value: number }
      | undefined;
    const version = row?.value ?? 0;
    if (version > CACHE_SCHEMA_VERSION) {
      throw new Error(
        `the account's cache is of a newer envoy (schema ${version}, this one knows ${CACHE_SCHEMA_VERSION})`,
      );
    }
    if (version < 1) {
      this.#db.exec(`CREATE TABLE IF NOT EXISTS envoy_messages (
        chat_id INTEGER NOT NULL,
        message_id INTEGER NOT NULL,
        at INTEGER NOT NULL,
        outgoing INTEGER NOT NULL,
        from_id INTEGER,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        edited_at INTEGER,
        fetched_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, message_id)
      )`);
      this.#db
        .prepare("INSERT OR REPLACE INTO envoy_meta (key, value) VALUES ('schema', ?)")
        .run(CACHE_SCHEMA_VERSION);
    }
  }

  /** Keeps fetched messages; a message fetched again replaces the older copy (a later edit). */
  put(messages: readonly CachedMessage[], fetchedAt: number): void {
    const insert = this.#db.prepare(
      `INSERT OR REPLACE INTO envoy_messages
        (chat_id, message_id, at, outgoing, from_id, kind, text, edited_at, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const message of messages) {
      insert.run(
        message.chatId,
        message.messageId,
        message.at,
        message.outgoing ? 1 : 0,
        message.fromId ?? null,
        message.kind,
        message.text,
        message.editedAt ?? null,
        fetchedAt,
      );
    }
  }

  /** A chat's cached messages after a message id, oldest first. */
  after(chatId: number, afterId: number, limit: number): CachedMessage[] {
    const rows = this.#db
      .prepare(
        `SELECT chat_id, message_id, at, outgoing, from_id, kind, text, edited_at
          FROM envoy_messages WHERE chat_id = ? AND message_id > ?
          ORDER BY message_id LIMIT ?`,
      )
      .all(chatId, afterId, limit) as {
      chat_id: number;
      message_id: number;
      at: number;
      outgoing: number;
      from_id: number | null;
      kind: string;
      text: string;
      edited_at: number | null;
    }[];
    return rows.map((row) => ({
      chatId: row.chat_id,
      messageId: row.message_id,
      at: row.at,
      outgoing: row.outgoing === 1,
      ...(row.from_id !== null && { fromId: row.from_id }),
      kind: row.kind,
      text: row.text,
      ...(row.edited_at !== null && { editedAt: row.edited_at }),
    }));
  }

  /** How many messages the cache holds, for the status. */
  count(): number {
    const row = this.#db.prepare("SELECT COUNT(*) AS n FROM envoy_messages").get() as {
      n: number;
    };
    return Number(row.n);
  }

  /** Forgets what the cache holds (a log out). */
  clear(): void {
    this.#db.exec("DELETE FROM envoy_messages");
  }
}
