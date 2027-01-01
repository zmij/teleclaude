/**
 * The envoy's cache (docs/design/user-login.md#the-process): what it fetched through an account,
 * kept in the account's own database (the library's), so a message read for one bot isn't fetched
 * from Telegram again for another, and a backfill cut short goes on where it stopped. Its tables
 * are the envoy's (`envoy_*`), beside the library's.
 *
 * `envoy_messages` holds the messages; `envoy_history` each chat's fetched span: every message
 * from `oldest_id` to `newest_id` was fetched (the span is contiguous), and `start` says the
 * chat's first message is in it. `envoy_lookups` holds each lazy backfill's lookup of a chat by
 * its message (docs/design/user-login.md#the-backfill-as-built): one per chat, ever, for the
 * account's login, and what came of it. Its schema is versioned in `envoy_meta`; a database a
 * newer envoy wrote is refused rather than written into.
 */
import { ENVOY_MEDIA_KINDS, type HistoryMessage, type HistoryNote } from "../shared/envoy.js";
import type { SqlDatabase } from "./telegram.js";

/** The cache's schema version. */
export const CACHE_SCHEMA_VERSION = 3;

/** A message as fetched (`messages.getHistory`), as the cache keeps it. */
export type CachedMessage = HistoryMessage;

/** A chat's fetched span: contiguous, from `oldestId` (sent at `oldestAt`) to `newestId`. */
export interface CachedSpan {
  newestId: number;
  oldestId: number;
  oldestAt: number;
  /** The chat's first message is in the span: nothing older to fetch. */
  start: boolean;
}

/**
 * A lazy backfill's lookup of a chat by the person's message, as answered: `found` (the peer is
 * stored now), `not-found` (the message isn't that chat's), else Telegram's error code.
 */
export interface LookupRecord {
  chatId: number;
  messageId: number;
  /** When it was answered, ms since the epoch. */
  at: number;
  outcome: string;
}

/** Schema 2's added columns of `envoy_messages`. */
const MESSAGE_COLUMNS = [
  ["chat_name", "TEXT"],
  ["chat_username", "TEXT"],
  ["chat_bot", "INTEGER"],
  ["from_name", "TEXT"],
  ["from_username", "TEXT"],
  ["from_bot", "INTEGER"],
  ["note_kind", "TEXT"],
  ["duration", "INTEGER"],
  ["size", "INTEGER"],
  ["mime", "TEXT"],
] as const;

interface MessageRow {
  chat_id: number;
  message_id: number;
  at: number;
  outgoing: number;
  from_id: number | null;
  kind: string;
  text: string;
  edited_at: number | null;
  chat_name: string | null;
  chat_username: string | null;
  chat_bot: number | null;
  from_name: string | null;
  from_username: string | null;
  from_bot: number | null;
  note_kind: string | null;
  duration: number | null;
  size: number | null;
  mime: string | null;
}

const MESSAGE_FIELDS = `chat_id, message_id, at, outgoing, from_id, kind, text, edited_at, chat_name,
  chat_username, chat_bot, from_name, from_username, from_bot, note_kind, duration, size, mime`;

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
    }
    if (version < 2) {
      const present = new Set(
        (this.#db.prepare("PRAGMA table_info(envoy_messages)").all() as { name: string }[]).map(
          (column) => column.name,
        ),
      );
      for (const [name, type] of MESSAGE_COLUMNS) {
        if (!present.has(name)) {
          this.#db.exec(`ALTER TABLE envoy_messages ADD COLUMN ${name} ${type}`);
        }
      }
      this.#db.exec(`CREATE TABLE IF NOT EXISTS envoy_history (
        chat_id INTEGER PRIMARY KEY,
        newest_id INTEGER NOT NULL,
        oldest_id INTEGER NOT NULL,
        oldest_at INTEGER NOT NULL,
        start INTEGER NOT NULL
      )`);
    }
    if (version < 3) {
      this.#db.exec(`CREATE TABLE IF NOT EXISTS envoy_lookups (
        chat_id INTEGER PRIMARY KEY,
        message_id INTEGER NOT NULL,
        at INTEGER NOT NULL,
        outcome TEXT NOT NULL
      )`);
    }
    if (version < CACHE_SCHEMA_VERSION) {
      this.#db
        .prepare("INSERT OR REPLACE INTO envoy_meta (key, value) VALUES ('schema', ?)")
        .run(CACHE_SCHEMA_VERSION);
    }
  }

  /** Keeps fetched messages; a message fetched again replaces the older copy (a later edit). */
  put(messages: readonly CachedMessage[], fetchedAt: number): void {
    const insert = this.#db.prepare(
      `INSERT OR REPLACE INTO envoy_messages (${MESSAGE_FIELDS}, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const flag = (value: boolean | undefined) => (value === undefined ? null : value ? 1 : 0);
    for (const message of messages) {
      insert.run(
        message.chatId,
        message.messageId,
        message.at,
        message.outgoing ? 1 : 0,
        message.from?.id ?? null,
        message.kind,
        message.text,
        message.editedAt ?? null,
        message.chatName ?? null,
        message.chatUsername ?? null,
        flag(message.chatBot),
        message.from?.name ?? null,
        message.from?.username ?? null,
        flag(message.from?.bot),
        message.note?.kind ?? null,
        message.note?.duration ?? null,
        message.note?.size ?? null,
        message.note?.mime ?? null,
        fetchedAt,
      );
    }
  }

  /**
   * A chat's cached messages after a message id (oldest first), up to `throughId` when given, sent
   * at or after `since` when given.
   */
  after(
    chatId: number,
    afterId: number,
    limit: number,
    bounds: { throughId?: number | undefined; since?: number | undefined } = {},
  ): CachedMessage[] {
    const rows = this.#db
      .prepare(
        `SELECT ${MESSAGE_FIELDS} FROM envoy_messages
          WHERE chat_id = ? AND message_id > ? AND message_id <= ? AND at >= ?
          ORDER BY message_id LIMIT ?`,
      )
      .all(
        chatId,
        afterId,
        bounds.throughId ?? Number.MAX_SAFE_INTEGER,
        bounds.since ?? Number.MIN_SAFE_INTEGER,
        limit,
      ) as MessageRow[];
    return rows.map(messageOf);
  }

  /** A cached voice or video note, to download its file; undefined when the cache has none such. */
  note(chatId: number, messageId: number): HistoryNote | undefined {
    const row = this.#db
      .prepare(
        `SELECT ${MESSAGE_FIELDS} FROM envoy_messages
          WHERE chat_id = ? AND message_id = ? AND note_kind IS NOT NULL`,
      )
      .get(chatId, messageId) as MessageRow | undefined;
    return row === undefined ? undefined : messageOf(row).note;
  }

  /**
   * A cached message's kind when it is one whose file the envoy downloads
   * ({@link ENVOY_MEDIA_KINDS}); undefined when the cache has no such message.
   */
  media(chatId: number, messageId: number): string | undefined {
    const row = this.#db
      .prepare("SELECT kind FROM envoy_messages WHERE chat_id = ? AND message_id = ?")
      .get(chatId, messageId) as { kind: string } | undefined;
    return row !== undefined && ENVOY_MEDIA_KINDS.includes(row.kind) ? row.kind : undefined;
  }

  /** A chat's fetched span; undefined when nothing of it was fetched yet. */
  span(chatId: number): CachedSpan | undefined {
    const row = this.#db
      .prepare("SELECT newest_id, oldest_id, oldest_at, start FROM envoy_history WHERE chat_id = ?")
      .get(chatId) as
      | { newest_id: number; oldest_id: number; oldest_at: number; start: number }
      | undefined;
    return row === undefined
      ? undefined
      : {
          newestId: row.newest_id,
          oldestId: row.oldest_id,
          oldestAt: row.oldest_at,
          start: row.start === 1,
        };
  }

  /** Sets a chat's fetched span. */
  setSpan(chatId: number, span: CachedSpan): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO envoy_history (chat_id, newest_id, oldest_id, oldest_at, start)
          VALUES (?, ?, ?, ?, ?)`,
      )
      .run(chatId, span.newestId, span.oldestId, span.oldestAt, span.start ? 1 : 0);
  }

  /** A chat's lookup by message, when one was made and answered; undefined: never. */
  lookup(chatId: number): LookupRecord | undefined {
    const row = this.#db
      .prepare("SELECT message_id, at, outcome FROM envoy_lookups WHERE chat_id = ?")
      .get(chatId) as { message_id: number; at: number; outcome: string } | undefined;
    return row === undefined
      ? undefined
      : { chatId, messageId: row.message_id, at: row.at, outcome: row.outcome };
  }

  /** Records a chat's answered lookup; a chat has one only, the first kept. */
  setLookup(record: LookupRecord): void {
    this.#db
      .prepare(
        "INSERT OR IGNORE INTO envoy_lookups (chat_id, message_id, at, outcome) VALUES (?, ?, ?, ?)",
      )
      .run(record.chatId, record.messageId, record.at, record.outcome);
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
    this.#db.exec("DELETE FROM envoy_history");
    this.#db.exec("DELETE FROM envoy_lookups");
  }
}

function messageOf(row: MessageRow): CachedMessage {
  const from =
    row.from_id === null
      ? undefined
      : {
          id: row.from_id,
          ...(row.from_name !== null && { name: row.from_name }),
          ...(row.from_username !== null && { username: row.from_username }),
          ...(row.from_bot !== null && { bot: row.from_bot === 1 }),
        };
  const noteKind =
    row.note_kind === "voice" || row.note_kind === "video_note" ? row.note_kind : undefined;
  return {
    chatId: row.chat_id,
    messageId: row.message_id,
    at: row.at,
    outgoing: row.outgoing === 1,
    ...(row.chat_name !== null && { chatName: row.chat_name }),
    ...(row.chat_username !== null && { chatUsername: row.chat_username }),
    ...(row.chat_bot !== null && { chatBot: row.chat_bot === 1 }),
    ...(from !== undefined && { from }),
    kind: row.kind,
    text: row.text,
    ...(row.edited_at !== null && { editedAt: row.edited_at }),
    ...(noteKind !== undefined && {
      note: {
        kind: noteKind,
        ...(row.duration !== null && { duration: row.duration }),
        ...(row.size !== null && { size: row.size }),
        ...(row.mime !== null && { mime: row.mime }),
      },
    }),
  };
}
