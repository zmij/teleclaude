import type { DatabaseSync } from "node:sqlite";
import {
  columnsOfMark,
  markOfColumns,
  type ScreenColumns,
  type ScreenMark,
} from "../shared/screen.js";
import {
  type BusinessMessageRecord,
  type SecretaryHistoryPage,
  secretaryPageForward,
} from "../shared/secretary.js";
import type { BusinessMediaFile, BusinessNoteFile } from "./business-updates.js";
import type { MediaInfo } from "./media.js";

/**
 * The store of secretary mode (docs/design/secretary.md): the business
 * connections Telegram reported, and the messages of the owner's connection.
 * Its own tables, keyed by connection and chat: a business chat's id is the
 * other person's user id, the same number as that person's private chat with
 * the bot, which lives in `messages` and never mixes with these.
 */

/** Schema 67: business connections and their chats' messages. */
export const BUSINESS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS business_connections (
    id          TEXT    PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    user_name   TEXT,
    username    TEXT,
    user_chat_id INTEGER,
    enabled     INTEGER NOT NULL,
    rights      TEXT    NOT NULL,     -- JSON: the rights that are on
    date        INTEGER NOT NULL,     -- when Telegram says it was made (ms)
    updated_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS business_messages (
    connection_id TEXT    NOT NULL,
    chat_id       INTEGER NOT NULL,
    message_id    INTEGER NOT NULL,
    chat_name     TEXT,
    chat_username TEXT,
    outgoing      INTEGER NOT NULL,   -- the owner's side (by hand or by the bot)
    by_bot        INTEGER NOT NULL DEFAULT 0,
    from_id       INTEGER,
    from_name     TEXT,
    from_username TEXT,
    from_bot      INTEGER NOT NULL DEFAULT 0,
    kind          TEXT    NOT NULL,
    text          TEXT,
    date          INTEGER NOT NULL,   -- send time (ms)
    edited_at     INTEGER,
    deleted_at    INTEGER,
    received_at   INTEGER NOT NULL,
    PRIMARY KEY (connection_id, chat_id, message_id)
  );
  CREATE INDEX IF NOT EXISTS business_messages_by_received ON business_messages (received_at);
`;

/**
 * Schema 68: every earlier version of an edited business message (kept as
 * evidence, never overwritten), whether a message was routed to the
 * secretary role (its edits follow it), and when a stranger was last refused.
 */
export const BUSINESS_EDITS_STEP = `
  CREATE TABLE IF NOT EXISTS business_message_edits (
    connection_id TEXT    NOT NULL,
    chat_id       INTEGER NOT NULL,
    message_id    INTEGER NOT NULL,
    kind          TEXT    NOT NULL,
    text          TEXT,
    valid_from    INTEGER NOT NULL,   -- when this version was written (send or edit time, ms)
    replaced_at   INTEGER NOT NULL    -- when the next version replaced it (ms)
  );
  CREATE INDEX IF NOT EXISTS business_edits_by_message
    ON business_message_edits (connection_id, chat_id, message_id);
`;

/** Schema 68's added columns, each added only where it is missing. */
export const BUSINESS_EDITS_COLUMNS = [
  [
    "business_messages",
    "routed",
    "ALTER TABLE business_messages ADD COLUMN routed INTEGER NOT NULL DEFAULT 0",
  ],
  [
    "business_connections",
    "refused_at",
    "ALTER TABLE business_connections ADD COLUMN refused_at INTEGER",
  ],
] as const;

/**
 * Schema 75: a voice or video note's file (to download and transcribe it
 * later, as `media` keeps one for the bot's own chats), and its stored
 * transcript or the error of a failed attempt. Notes recorded before have none.
 */
export const BUSINESS_NOTE_COLUMNS = [
  ["file_id", "ALTER TABLE business_messages ADD COLUMN file_id TEXT"],
  ["file_unique_id", "ALTER TABLE business_messages ADD COLUMN file_unique_id TEXT"],
  ["file_size", "ALTER TABLE business_messages ADD COLUMN file_size INTEGER"],
  ["mime", "ALTER TABLE business_messages ADD COLUMN mime TEXT"],
  ["duration", "ALTER TABLE business_messages ADD COLUMN duration INTEGER"],
  ["transcript", "ALTER TABLE business_messages ADD COLUMN transcript TEXT"],
  ["transcript_status", "ALTER TABLE business_messages ADD COLUMN transcript_status TEXT"],
  ["transcribed_at", "ALTER TABLE business_messages ADD COLUMN transcribed_at INTEGER"],
] as const;

/**
 * Schema 77: where a recorded message came from (`business`: chat automation, live; `envoy`: the
 * owner's backfill through an envoy account, docs/envoy.md#backfill), and the lookup by chat and
 * message that keeps one record of a message both gave.
 */
export const BUSINESS_SOURCE_COLUMNS = [
  ["source", "ALTER TABLE business_messages ADD COLUMN source TEXT NOT NULL DEFAULT 'business'"],
] as const;
export const BUSINESS_SOURCE_INDEX = `
  CREATE INDEX IF NOT EXISTS business_messages_by_message ON business_messages (chat_id, message_id);
`;

/**
 * Schema 82: a message's screening mark (docs/design/spam-filter.md#where-it-is-kept), the same
 * columns on `messages` and `business_messages`: the verdict (`screen`; NULL: not screened), its
 * score, the small model's label and a person's, and a held message's hand-over (`screen_held`,
 * JSON: what goes to the model once a label says it isn't spam; NULL: nothing held).
 */
export function screenColumns(table: "messages" | "business_messages"): [string, string][] {
  return [
    ["screen", `ALTER TABLE ${table} ADD COLUMN screen TEXT`],
    ["screen_score", `ALTER TABLE ${table} ADD COLUMN screen_score REAL`],
    ["screen_model", `ALTER TABLE ${table} ADD COLUMN screen_model TEXT`],
    ["screen_label", `ALTER TABLE ${table} ADD COLUMN screen_label TEXT`],
    ["screen_held", `ALTER TABLE ${table} ADD COLUMN screen_held TEXT`],
  ];
}
/**
 * Schema 83: the bot a connection belongs to (a connection id is one bot's: when a bot's config
 * key gets another bot's token, the old bot's connections stay in the record). NULL: not known
 * (recorded before it, until the switchboard settles it at its start); {@link ANOTHER_BOT}:
 * another bot's, which one not known (this bot's token can't read it).
 */
export const BUSINESS_BOT_COLUMNS = [
  ["bot_id", "ALTER TABLE business_connections ADD COLUMN bot_id INTEGER"],
] as const;

/** A connection's `bot_id` when it is another bot's, which one not known (no bot has id 0). */
export const ANOTHER_BOT = 0;

/** Schema 82: a sender's messages in a chat, counted as each screened message comes. */
export const MESSAGES_BY_SENDER_INDEX = `
  CREATE INDEX IF NOT EXISTS messages_by_sender ON messages (chat_id, sender_id);
`;

/**
 * Schema 79: the chats an envoy account's backfill read, and how far back (`since`, ms; NULL: the
 * whole history), so a lazy backfill never runs twice for a chat (docs/envoy.md#lazy-backfill). A
 * later, longer backfill moves `since` back; a shorter one leaves it. Kept past retention: what
 * is imported is the record's, what was asked of the envoy is this.
 */
export const ENVOY_BACKFILLED_SCHEMA = `
  CREATE TABLE IF NOT EXISTS envoy_backfilled (
    account TEXT NOT NULL,
    chat_id INTEGER NOT NULL,
    since   INTEGER,           -- ms since epoch; NULL: the whole history
    at      INTEGER NOT NULL,  -- ms since epoch, when it was done
    PRIMARY KEY (account, chat_id)
  );
`;

/**
 * Schema 80: the record read in order per chat (`stored`, as the knowledge extension pages it) and
 * the per-chat facts each row carries, by index: without them every row scanned its whole chat
 * and every page sorted it, quadratic in a chat's size (a backfilled chat holds tens of thousands).
 */
export const BUSINESS_READ_INDEXES = `
  CREATE INDEX IF NOT EXISTS business_messages_by_chat_date ON business_messages (chat_id, date);
  CREATE INDEX IF NOT EXISTS business_messages_by_chat_username
    ON business_messages (chat_id, chat_username);
  CREATE INDEX IF NOT EXISTS business_messages_by_chat_sender
    ON business_messages (chat_id, from_bot, outgoing);
`;

/** The connection id an envoy account's backfill records its messages under. */
export function envoyConnectionId(account: string): string {
  return `envoy:${account}`;
}

/**
 * The file id a backfilled voice or video note is recorded with: the envoy downloads it (not the
 * Bot API, whose file ids never hold a colon).
 */
export function envoyNoteFileId(account: string, chatId: number, messageId: number): string {
  return `envoy:${account}:${chatId}:${messageId}`;
}

/** An envoy note's file id, read back; undefined for a Bot API file id. */
export function parseEnvoyNoteFileId(
  fileId: string,
): { account: string; chatId: number; messageId: number } | undefined {
  const match = /^envoy:([A-Za-z0-9][A-Za-z0-9_-]{0,63}):(\d+):(\d+)$/.exec(fileId);
  if (match === null) {
    return undefined;
  }
  const chatId = Number(match[2]);
  const messageId = Number(match[3]);
  return Number.isSafeInteger(chatId) && Number.isSafeInteger(messageId)
    ? { account: match[1] as string, chatId, messageId }
    : undefined;
}

/** A message a backfill imports: as the envoy fetched it. */
export interface ImportedMessage {
  chatId: number;
  messageId: number;
  at: number;
  outgoing: boolean;
  chatName?: string | undefined;
  chatUsername?: string | undefined;
  from?: { id: number; name?: string; username?: string; bot?: boolean } | undefined;
  kind: string;
  text: string;
  editedAt?: number | undefined;
  note?: { kind: "voice" | "video_note"; duration?: number; size?: number; mime?: string };
}

/** A recorded voice or video note: its file and stored transcript, to transcribe it. */
export interface BusinessNote {
  chatId: number;
  messageId: number;
  chatUsername?: string;
  outgoing: boolean;
  fromBot: boolean;
  /** The owner of the connection it was recorded through, if the connection is known. */
  ownerId?: number;
  media: MediaInfo;
}

/** A recorded message that may have a file, for the secretary role's download. */
export interface BusinessMediaMessage {
  chatId: number;
  messageId: number;
  /** As secretary mode names kinds: photo, document, ... (a GIF may be `document`). */
  kind: string;
  chatUsername?: string;
  outgoing: boolean;
  fromBot: boolean;
  /** The owner of the connection it was recorded through, if the connection is known. */
  ownerId?: number;
  /** Its file's id, when the record keeps one (a backfilled note's is the envoy's). */
  fileId?: string;
  /** Bytes, when known. */
  size?: number;
  mime?: string;
  /** The envoy account a backfill recorded it through: its file comes through that envoy. */
  account?: string;
}

export interface StoredConnection {
  id: string;
  userId: number;
  userName?: string;
  username?: string;
  userChatId?: number;
  enabled: boolean;
  rights: string[];
  date: number;
  updatedAt: number;
  /** The bot it belongs to; undefined: not known (recorded before schema 83). */
  botId?: number;
}

/** Whether a connection may be this bot's: its own, or of a bot not known (yet). */
export function isThisBots(connection: StoredConnection, botId: number): boolean {
  return connection.botId === undefined || connection.botId === botId;
}

/**
 * The owner's connection to this bot: of the owner's connections that may be this bot's, one
 * known to be its own first, then the most recently reported. Another bot's never.
 */
export function ownerConnectionOf(
  connections: readonly StoredConnection[],
  ownerId: number,
  botId: number,
): StoredConnection | undefined {
  const owners = connections.filter((c) => c.userId === ownerId && isThisBots(c, botId));
  return owners.find((c) => c.botId === botId) ?? owners[0];
}

/** A business message to record. */
export interface BusinessMessageRow {
  connectionId: string;
  chatId: number;
  messageId: number;
  chatName?: string | undefined;
  chatUsername?: string | undefined;
  outgoing: boolean;
  byBot: boolean;
  from?: { id: number; name?: string; username?: string; bot?: boolean } | undefined;
  kind: string;
  text?: string | undefined;
  date: number;
  /** A voice or video note's file. */
  note?: BusinessNoteFile | undefined;
  /** Any other file (a photo, a document, ...): for the secretary role's download. */
  file?: BusinessMediaFile | undefined;
}

interface MessageRowShape extends Partial<ScreenColumns> {
  chat_id: number;
  message_id: number;
  outgoing: number;
  by_bot: number;
  from_id: number | null;
  from_name: string | null;
  from_username: string | null;
  from_bot: number;
  kind: string;
  text: string | null;
  date: number;
  edited_at: number | null;
  deleted_at: number | null;
}

export interface BusinessChatRow {
  chatId: number;
  name?: string;
  username?: string;
  /** The other side wrote, as a bot. */
  bot: boolean;
  /** The other side wrote, not as a bot. Neither: only the owner has written so far. */
  person: boolean;
  messages: number;
  last: number;
  /** When the other side last wrote (send time, ms), if the record holds any of their messages. */
  lastIncoming?: number;
  /** Chat automation recorded messages of it on the connection. */
  live: boolean;
  /** An envoy backfill imported messages of it. */
  backfilled: boolean;
}

/** A page of one chat's record for the secretary role ({@link BusinessStore.history}). */
export type SecretaryHistoryQuery = SecretaryHistoryPage;

/**
 * The query {@link BusinessStore.history} runs, with its parameters; `position` finds a cursor
 * message (undefined: none such, and so no query). Every part is read by index: the chat's
 * rows by send time (schema 80), whether chat automation recorded a backfilled message too by
 * the primary key. The page goes one way along the index, never sorting the chat.
 */
export function secretaryHistoryQuery(
  connectionId: string,
  chatId: number,
  query: SecretaryHistoryQuery,
  position: (messageId: number) => { at: number; seq: number } | undefined,
): { sql: string; params: (number | string)[]; ascending: boolean } | undefined {
  // A backfilled message chat automation recorded too is read once, as chat automation has it.
  const where = [
    "m.chat_id = ?",
    "(m.connection_id = ? OR m.source = 'envoy')",
    `NOT (m.source = 'envoy' AND EXISTS (SELECT 1 FROM business_messages s
         WHERE s.connection_id = ? AND s.chat_id = m.chat_id AND s.message_id = m.message_id))`,
  ];
  const params: (number | string)[] = [chatId, connectionId, connectionId];
  if (query.since !== undefined) {
    where.push("m.date >= ?");
    params.push(query.since);
  }
  if (query.until !== undefined) {
    where.push("m.date <= ?");
    params.push(query.until);
  }
  for (const [id, op] of [
    [query.before, "<"],
    [query.after, ">"],
  ] as const) {
    if (id === undefined) {
      continue;
    }
    const at = position(id);
    if (at === undefined) {
      return undefined;
    }
    // The send time bounds the index's range; the row breaks a tie within one millisecond.
    where.push(`m.date ${op}= ? AND (m.date ${op} ? OR m.rowid ${op} ?)`);
    params.push(at.at, at.at, at.seq);
  }
  const ascending = secretaryPageForward(query);
  const order = ascending ? "" : " DESC";
  // One more than the page: whether the window goes on past it.
  params.push(Math.max(1, query.limit) + 1);
  return {
    sql: `SELECT m.rowid AS seq, m.connection_id, m.chat_id, m.message_id, m.outgoing, m.by_bot,
                m.from_id, m.from_name, m.from_username, m.from_bot, m.kind, m.text, m.date,
                m.edited_at, m.deleted_at, m.source, m.duration, m.file_id IS NOT NULL AS has_file,
                m.transcript, m.transcript_status, m.screen, m.screen_score, m.screen_model,
                m.screen_label
         FROM business_messages m
         WHERE ${where.join(" AND ")}
         ORDER BY m.date${order}, m.rowid${order} LIMIT ?`,
    params,
    ascending,
  };
}

/** What one chat's work needs of it ({@link BusinessStore.chatFacts}). */
export type BusinessChatFacts = Omit<
  BusinessChatRow,
  "messages" | "last" | "lastIncoming" | "backfilled"
>;

/**
 * {@link BusinessStore.chatFacts}'s query (its parameters: {@link chatFactsParams}). Each part
 * is one lookup by index: the primary key, the chat by send time, username and sender (schema 80).
 */
export const CHAT_FACTS_SQL = `
  SELECT live,
    -- Asked only of a chat not seen live: its rows are then a backfill's, the first one found.
    CASE WHEN live THEN 1 ELSE EXISTS (SELECT 1 FROM business_messages
      WHERE chat_id = ? AND source = 'envoy') END AS recorded,
    (SELECT chat_name FROM business_messages WHERE chat_id = ? ORDER BY date DESC LIMIT 1) AS name,
    (SELECT MAX(chat_username) FROM business_messages WHERE chat_id = ?) AS username,
    EXISTS (SELECT 1 FROM business_messages
            WHERE chat_id = ? AND from_bot = 1 AND outgoing = 0) AS bot,
    EXISTS (SELECT 1 FROM business_messages
            WHERE chat_id = ? AND from_bot = 0 AND outgoing = 0) AS person
  FROM (SELECT EXISTS (SELECT 1 FROM business_messages
          WHERE connection_id = ? AND chat_id = ?) AS live)`;

export function chatFactsParams(connectionId: string, chatId: number): (string | number)[] {
  return [chatId, chatId, chatId, chatId, chatId, connectionId, chatId];
}

/** A query of {@link BusinessStore.stored}. */
export interface StoredBusinessQuery {
  since?: number | undefined;
  until?: number | undefined;
  /** After this message: its chat, send time and row. */
  after?: { chatId: number; at: number; seq: number } | undefined;
  /** Only these chats; none: every chat. */
  chats?: readonly number[] | undefined;
  limit: number;
}

/** A recorded message as {@link BusinessStore.stored} gives it. */
export interface StoredBusinessRow {
  /** The store's own row id. */
  seq: number;
  chatId: number;
  chatName?: string;
  chatUsername?: string;
  /** A bot wrote in the chat. */
  chatBot?: boolean;
  messageId: number;
  at: number;
  outgoing: boolean;
  from: { id: number; name?: string; bot?: boolean };
  kind: string;
  text?: string;
  edited?: boolean;
  deleted?: boolean;
  /** Its screening mark (schema 82 on), when it was screened. */
  screen?: ScreenMark;
  /** A voice or video note: its length, whether its file is kept, its stored transcript. */
  note?: {
    kind: "voice" | "video_note";
    duration?: number;
    /** The record keeps its file (recorded since schema 75), so it can be transcribed. */
    file: boolean;
    transcript?: { ok: true; text: string } | { ok: false; error: string };
  };
}

function transcriptOf(
  status: string | null,
  text: string | null,
): { ok: true; text: string } | { ok: false; error: string } | undefined {
  return status === "ok"
    ? { ok: true, text: text ?? "" }
    : status === "failed"
      ? { ok: false, error: text ?? "unknown error" }
      : undefined;
}

/**
 * The query {@link BusinessStore.stored} runs, with its parameters. Every part is read by index
 * (schema 80): a page costs its own rows, never its chat's size.
 */
export function storedBusinessQuery(query: StoredBusinessQuery): {
  sql: string;
  params: (number | string)[];
} {
  // A backfilled message chat automation recorded too (an edit seen live) is read once, as
  // chat automation has it.
  const where = [
    "m.by_bot = 0",
    `NOT (m.source = 'envoy' AND EXISTS (SELECT 1 FROM business_messages s
         WHERE s.chat_id = m.chat_id AND s.message_id = m.message_id AND s.source = 'business'))`,
  ];
  const params: (number | string)[] = [];
  if (query.since !== undefined) {
    where.push("m.date >= ?");
    params.push(query.since);
  }
  if (query.until !== undefined) {
    where.push("m.date <= ?");
    params.push(query.until);
  }
  if (query.after !== undefined) {
    where.push("(m.chat_id, m.date, m.rowid) > (?, ?, ?)");
    params.push(query.after.chatId, query.after.at, query.after.seq);
  }
  if (query.chats !== undefined) {
    where.push("m.chat_id IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(query.chats));
  }
  params.push(Math.max(1, Math.min(query.limit, 1000)));
  return {
    sql: `SELECT m.rowid AS seq, m.chat_id, m.message_id, m.chat_name, m.outgoing, m.from_id,
                coalesce(m.chat_username, (SELECT MAX(u.chat_username) FROM business_messages u
                  WHERE u.chat_id = m.chat_id)) AS chat_username,
                m.from_name, m.from_bot, m.kind, m.text, m.date, m.edited_at, m.deleted_at,
                m.duration, m.file_id IS NOT NULL AS has_file, m.transcript, m.transcript_status,
                m.screen, m.screen_score, m.screen_model, m.screen_label,
                c.user_id AS owner_id,
                EXISTS (SELECT 1 FROM business_messages b WHERE b.chat_id = m.chat_id
                          AND b.outgoing = 0 AND b.from_bot = 1) AS chat_bot
         FROM business_messages m LEFT JOIN business_connections c ON c.id = m.connection_id
         WHERE ${where.join(" AND ")}
         ORDER BY m.chat_id, m.date, m.rowid LIMIT ?`,
    params,
  };
}

export class BusinessStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Stores a connection as Telegram last reported it; returns the one it replaced. */
  putConnection(connection: StoredConnection): StoredConnection | undefined {
    const before = this.connection(connection.id);
    this.#db
      .prepare(
        `INSERT INTO business_connections (id, user_id, user_name, username, user_chat_id, enabled, rights, date, updated_at, bot_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET user_id = excluded.user_id, user_name = excluded.user_name,
           username = excluded.username, user_chat_id = excluded.user_chat_id, enabled = excluded.enabled,
           rights = excluded.rights, date = excluded.date, updated_at = excluded.updated_at,
           bot_id = COALESCE(excluded.bot_id, bot_id)`,
      )
      .run(
        connection.id,
        connection.userId,
        connection.userName ?? null,
        connection.username ?? null,
        connection.userChatId ?? null,
        connection.enabled ? 1 : 0,
        JSON.stringify(connection.rights),
        connection.date,
        connection.updatedAt,
        connection.botId ?? null,
      );
    return before;
  }

  /** Records which bot a connection belongs to ({@link ANOTHER_BOT}: another, not known which). */
  setConnectionBot(id: string, botId: number): void {
    this.#db.prepare("UPDATE business_connections SET bot_id = ? WHERE id = ?").run(botId, id);
  }

  /** Gives every connection whose bot is not known to this bot; returns how many. */
  setUnknownConnectionsBot(botId: number): number {
    return Number(
      this.#db.prepare("UPDATE business_connections SET bot_id = ? WHERE bot_id IS NULL").run(botId)
        .changes,
    );
  }

  connection(id: string): StoredConnection | undefined {
    const row = this.#db.prepare("SELECT * FROM business_connections WHERE id = ?").get(id) as
      | ConnectionRowShape
      | undefined;
    return row === undefined ? undefined : connectionOf(row);
  }

  connections(): StoredConnection[] {
    return (
      this.#db
        .prepare("SELECT * FROM business_connections ORDER BY updated_at DESC")
        .all() as unknown as ConnectionRowShape[]
    ).map(connectionOf);
  }

  /**
   * Records a message, or an edit of one recorded before (its text and kind
   * change, `edited_at` is set; who sent it stays). Returns the row as it was
   * before, if there was one.
   */
  record(
    row: BusinessMessageRow,
    receivedAt: number,
    editedAt?: number,
  ): { byBot: boolean; routed: boolean; text?: string } | undefined {
    // A note's file, or any other the message carries (the secretary role's download).
    const file = row.note ?? row.file;
    const before = this.#db
      .prepare(
        `SELECT by_bot, routed, kind, text, date, edited_at FROM business_messages
         WHERE connection_id = ? AND chat_id = ? AND message_id = ?`,
      )
      .get(row.connectionId, row.chatId, row.messageId) as
      | {
          by_bot: number;
          routed: number;
          kind: string;
          text: string | null;
          date: number;
          edited_at: number | null;
        }
      | undefined;
    if (before !== undefined) {
      if (before.text !== (row.text ?? null) || before.kind !== row.kind) {
        // The version being replaced is kept: an edit never overwrites what was said.
        this.#db
          .prepare(
            `INSERT INTO business_message_edits (connection_id, chat_id, message_id, kind, text, valid_from, replaced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            row.connectionId,
            row.chatId,
            row.messageId,
            before.kind,
            before.text,
            before.edited_at ?? before.date,
            editedAt ?? receivedAt,
          );
      }
      this.#db
        .prepare(
          `UPDATE business_messages SET text = ?, kind = ?, edited_at = COALESCE(?, edited_at),
             by_bot = MAX(by_bot, ?), chat_name = COALESCE(?, chat_name), chat_username = COALESCE(?, chat_username)
           WHERE connection_id = ? AND chat_id = ? AND message_id = ?`,
        )
        .run(
          row.text ?? null,
          row.kind,
          editedAt ?? null,
          row.byBot ? 1 : 0,
          row.chatName ?? null,
          row.chatUsername ?? null,
          row.connectionId,
          row.chatId,
          row.messageId,
        );
      if (file !== undefined) {
        // An edit's note file: the same file keeps its transcript, another one drops it.
        this.#db
          .prepare(
            `UPDATE business_messages SET
               transcript = CASE WHEN file_unique_id IS ? THEN transcript ELSE NULL END,
               transcript_status = CASE WHEN file_unique_id IS ? THEN transcript_status ELSE NULL END,
               transcribed_at = CASE WHEN file_unique_id IS ? THEN transcribed_at ELSE NULL END,
               file_id = ?, file_unique_id = ?, file_size = ?, mime = ?, duration = ?
             WHERE connection_id = ? AND chat_id = ? AND message_id = ?`,
          )
          .run(
            file.fileUniqueId,
            file.fileUniqueId,
            file.fileUniqueId,
            ...noteValues(file),
            row.connectionId,
            row.chatId,
            row.messageId,
          );
      }
      return {
        byBot: before.by_bot === 1,
        routed: before.routed === 1,
        ...(before.text !== null && { text: before.text }),
      };
    }
    this.#db
      .prepare(
        `INSERT INTO business_messages (connection_id, chat_id, message_id, chat_name, chat_username, outgoing,
           by_bot, from_id, from_name, from_username, from_bot, kind, text, date, edited_at, received_at,
           file_id, file_unique_id, file_size, mime, duration)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.connectionId,
        row.chatId,
        row.messageId,
        row.chatName ?? null,
        row.chatUsername ?? null,
        row.outgoing ? 1 : 0,
        row.byBot ? 1 : 0,
        row.from?.id ?? null,
        row.from?.name ?? null,
        row.from?.username ?? null,
        row.from?.bot === true ? 1 : 0,
        row.kind,
        row.text ?? null,
        row.date,
        editedAt ?? null,
        receivedAt,
        ...(file === undefined ? [null, null, null, null, null] : noteValues(file)),
      );
    return undefined;
  }

  /**
   * Imports a backfill's messages (docs/envoy.md#backfill) under the account's connection,
   * marked `envoy`, received now. A message the record holds already, from chat automation or an
   * earlier backfill, is left as it is: one record per message. Returns how many were new.
   */
  importHistory(account: string, messages: readonly ImportedMessage[], receivedAt: number): number {
    const present = this.#db.prepare(
      "SELECT 1 FROM business_messages WHERE chat_id = ? AND message_id = ? LIMIT 1",
    );
    const insert = this.#db.prepare(
      `INSERT INTO business_messages (connection_id, chat_id, message_id, chat_name, chat_username, outgoing,
         by_bot, from_id, from_name, from_username, from_bot, kind, text, date, edited_at, received_at,
         file_id, file_unique_id, file_size, mime, duration, source)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'envoy')`,
    );
    const connectionId = envoyConnectionId(account);
    let added = 0;
    for (const message of messages) {
      if (present.get(message.chatId, message.messageId) !== undefined) {
        continue;
      }
      const note = message.note;
      const fileId =
        note === undefined ? null : envoyNoteFileId(account, message.chatId, message.messageId);
      insert.run(
        connectionId,
        message.chatId,
        message.messageId,
        message.chatName ?? null,
        message.chatUsername ?? null,
        message.outgoing ? 1 : 0,
        message.from?.id ?? null,
        message.from?.name ?? null,
        message.from?.username ?? null,
        message.from?.bot === true ? 1 : 0,
        message.kind,
        message.text === "" ? null : message.text,
        message.at,
        message.editedAt ?? null,
        receivedAt,
        fileId,
        fileId === null ? null : `envoy:${message.chatId}:${message.messageId}`,
        note?.size ?? null,
        note?.mime ?? null,
        note?.duration ?? null,
      );
      added += 1;
    }
    return added;
  }

  /**
   * How far back an account's backfill read a chat: `null` for the whole history, a time (ms) for
   * since then; undefined when no backfill read it.
   */
  backfilledSince(account: string, chatId: number): number | null | undefined {
    const row = this.#db
      .prepare("SELECT since FROM envoy_backfilled WHERE account = ? AND chat_id = ?")
      .get(account, chatId) as { since: number | null } | undefined;
    return row === undefined ? undefined : row.since;
  }

  /** The chats an account's backfill read, by chat id. */
  backfilledChats(account: string): Set<number> {
    const rows = this.#db
      .prepare("SELECT chat_id FROM envoy_backfilled WHERE account = ?")
      .all(account) as unknown as { chat_id: number }[];
    return new Set(rows.map((row) => row.chat_id));
  }

  /**
   * Records that a backfill read a chat back to `since` (undefined: the whole history), keeping
   * the earlier of the two when it read it before.
   */
  recordBackfilled(account: string, chatId: number, since: number | undefined, at: number): void {
    this.#db
      .prepare(
        `INSERT INTO envoy_backfilled (account, chat_id, since, at) VALUES (?, ?, ?, ?)
         ON CONFLICT (account, chat_id) DO UPDATE SET
           since = CASE WHEN envoy_backfilled.since IS NULL OR excluded.since IS NULL THEN NULL
                        ELSE MIN(envoy_backfilled.since, excluded.since) END,
           at = excluded.at`,
      )
      .run(account, chatId, since ?? null, at);
  }

  /**
   * An envoy account renamed, or merged into another (docs/envoy.md#the-accounts-name): what its
   * backfills recorded follows it, the messages' connection and note file ids, and the chats read
   * with how far back (the earlier of the two kept when both read a chat). A message both names
   * hold stays under the old one. In one transaction.
   */
  renameEnvoyAccount(from: string, to: string): void {
    const oldConnection = envoyConnectionId(from);
    const newConnection = envoyConnectionId(to);
    const oldPrefix = `${oldConnection}:`;
    this.#db.exec("BEGIN");
    try {
      for (const table of ["business_messages", "business_message_edits"]) {
        this.#db
          .prepare(`UPDATE OR IGNORE ${table} SET connection_id = ? WHERE connection_id = ?`)
          .run(newConnection, oldConnection);
      }
      this.#db
        .prepare(
          "UPDATE business_messages SET file_id = ? || substr(file_id, ?) WHERE substr(file_id, 1, ?) = ?",
        )
        .run(`${newConnection}:`, oldPrefix.length + 1, oldPrefix.length, oldPrefix);
      this.#db
        .prepare(
          `INSERT INTO envoy_backfilled (account, chat_id, since, at)
             SELECT ?, chat_id, since, at FROM envoy_backfilled WHERE account = ?
           ON CONFLICT (account, chat_id) DO UPDATE SET
             since = CASE WHEN envoy_backfilled.since IS NULL OR excluded.since IS NULL THEN NULL
                          ELSE MIN(envoy_backfilled.since, excluded.since) END,
             at = MAX(envoy_backfilled.at, excluded.at)`,
        )
        .run(to, from);
      this.#db.prepare("DELETE FROM envoy_backfilled WHERE account = ?").run(from);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /** A chat of the record by its username (any source), for naming one to backfill. */
  chatByUsername(username: string): number | undefined {
    const row = this.#db
      .prepare(
        "SELECT chat_id FROM business_messages WHERE lower(chat_username) = lower(?) LIMIT 1",
      )
      .get(username) as { chat_id: number } | undefined;
    return row?.chat_id;
  }

  /**
   * A recorded voice or video note of the owner's chats (not one the bot sent
   * as the owner) with its file, to transcribe it; undefined when the record
   * has none such, or keeps no file for it (recorded before schema 75).
   */
  note(chatId: number, messageId: number): BusinessNote | undefined {
    const row = this.#db
      .prepare(
        `SELECT m.chat_id, m.message_id, m.outgoing, m.from_bot, m.kind, m.file_id, m.file_unique_id,
                m.file_size, m.mime, m.duration, m.transcript, m.transcript_status,
                coalesce(m.chat_username, (SELECT MAX(u.chat_username) FROM business_messages u
                  WHERE u.chat_id = m.chat_id)) AS chat_username,
                c.user_id AS owner_id
         FROM business_messages m LEFT JOIN business_connections c ON c.id = m.connection_id
         WHERE m.chat_id = ? AND m.message_id = ? AND m.by_bot = 0 AND m.file_id IS NOT NULL
           AND m.kind IN ('voice', 'video_note')
         ORDER BY m.received_at DESC LIMIT 1`,
      )
      .get(chatId, messageId) as
      | {
          chat_id: number;
          message_id: number;
          outgoing: number;
          from_bot: number;
          kind: "voice" | "video_note";
          file_id: string;
          file_unique_id: string | null;
          file_size: number | null;
          mime: string | null;
          duration: number | null;
          transcript: string | null;
          transcript_status: string | null;
          chat_username: string | null;
          owner_id: number | null;
        }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    const transcript = transcriptOf(row.transcript_status, row.transcript);
    return {
      chatId: row.chat_id,
      messageId: row.message_id,
      ...(row.chat_username !== null && { chatUsername: row.chat_username }),
      outgoing: row.outgoing === 1,
      fromBot: row.from_bot === 1,
      ...(row.owner_id !== null && { ownerId: row.owner_id }),
      media: {
        kind: row.kind,
        fileId: row.file_id,
        fileUniqueId: row.file_unique_id ?? "",
        ...(row.mime !== null && { mime: row.mime }),
        ...(row.file_size !== null && { size: row.file_size }),
        ...(row.duration !== null && { duration: row.duration }),
        ...(transcript !== undefined && { transcript }),
      },
    };
  }

  /**
   * A recorded message of the owner's chats (not one the bot sent as the owner), for the
   * secretary role's download (docs/secretary.md#files): its kind, its file id when the record
   * keeps one (a live message recorded since files were kept; a backfilled note's is the envoy's),
   * and the envoy account a backfill recorded it through. Undefined when the record has no such
   * message.
   */
  mediaMessage(chatId: number, messageId: number): BusinessMediaMessage | undefined {
    const row = this.#db
      .prepare(
        `SELECT m.chat_id, m.message_id, m.connection_id, m.outgoing, m.from_bot, m.kind, m.file_id,
                m.file_size, m.mime, m.source,
                coalesce(m.chat_username, (SELECT MAX(u.chat_username) FROM business_messages u
                  WHERE u.chat_id = m.chat_id)) AS chat_username,
                c.user_id AS owner_id
         FROM business_messages m LEFT JOIN business_connections c ON c.id = m.connection_id
         WHERE m.chat_id = ? AND m.message_id = ? AND m.by_bot = 0
         ORDER BY m.file_id IS NOT NULL DESC, m.received_at DESC LIMIT 1`,
      )
      .get(chatId, messageId) as
      | {
          chat_id: number;
          message_id: number;
          connection_id: string;
          outgoing: number;
          from_bot: number;
          kind: string;
          file_id: string | null;
          file_size: number | null;
          mime: string | null;
          source: string;
          chat_username: string | null;
          owner_id: number | null;
        }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    const envoyPrefix = envoyConnectionId("");
    const account =
      row.source === "envoy" && row.connection_id.startsWith(envoyPrefix)
        ? row.connection_id.slice(envoyPrefix.length)
        : undefined;
    return {
      chatId: row.chat_id,
      messageId: row.message_id,
      kind: row.kind,
      ...(row.chat_username !== null && { chatUsername: row.chat_username }),
      outgoing: row.outgoing === 1,
      fromBot: row.from_bot === 1,
      ...(row.owner_id !== null && { ownerId: row.owner_id }),
      ...(row.file_id !== null && { fileId: row.file_id }),
      ...(row.file_size !== null && { size: row.file_size }),
      ...(row.mime !== null && { mime: row.mime }),
      ...(account !== undefined && { account }),
    };
  }

  /**
   * Stores a recorded note's transcript (or the error of a failed attempt);
   * returns whether there was such a note to store it on.
   */
  saveTranscript(
    chatId: number,
    messageId: number,
    result: { ok: true; text: string } | { ok: false; error: string },
    at = Date.now(),
  ): boolean {
    const changed = this.#db
      .prepare(
        `UPDATE business_messages SET transcript = ?, transcript_status = ?, transcribed_at = ?
         WHERE chat_id = ? AND message_id = ? AND file_id IS NOT NULL`,
      )
      .run(
        result.ok ? result.text : result.error,
        result.ok ? "ok" : "failed",
        at,
        chatId,
        messageId,
      );
    return Number(changed.changes) > 0;
  }

  /** Marks messages deleted (Telegram's deleted_business_messages); the text stays until retention. */
  deleted(connectionId: string, chatId: number, messageIds: readonly number[], at: number): number {
    let changed = 0;
    const statement = this.#db.prepare(
      "UPDATE business_messages SET deleted_at = ? WHERE connection_id = ? AND chat_id = ? AND message_id = ? AND deleted_at IS NULL",
    );
    for (const id of messageIds) {
      changed += Number(statement.run(at, connectionId, chatId, id).changes);
    }
    return changed;
  }

  /** One recorded message, if kept. */
  find(connectionId: string, chatId: number, messageId: number): BusinessMessageRecord | undefined {
    const row = this.#db
      .prepare(
        `SELECT chat_id, message_id, outgoing, by_bot, from_id, from_name, from_username, from_bot,
                kind, text, date, edited_at, deleted_at, screen, screen_score, screen_model, screen_label
         FROM business_messages WHERE connection_id = ? AND chat_id = ? AND message_id = ?`,
      )
      .get(connectionId, chatId, messageId) as MessageRowShape | undefined;
    return row === undefined ? undefined : recordOf(row);
  }

  /**
   * Sets (or, with none, clears) a recorded message's screening mark (chat automation's record:
   * a backfill's messages are never screened). False when the record has no such message.
   */
  setScreenMark(chatId: number, messageId: number, mark: ScreenMark | undefined): boolean {
    const result = this.#db
      .prepare(
        `UPDATE business_messages SET screen = ?, screen_score = ?, screen_model = ?, screen_label = ?
         WHERE chat_id = ? AND message_id = ? AND source = 'business'`,
      )
      .run(...columnsOfMark(mark), chatId, messageId);
    return Number(result.changes) > 0;
  }

  /** A recorded message's screening mark, if it has one. */
  screenMark(chatId: number, messageId: number): ScreenMark | undefined {
    const row = this.#db
      .prepare(
        `SELECT screen, screen_score, screen_model, screen_label FROM business_messages
         WHERE chat_id = ? AND message_id = ? AND source = 'business' LIMIT 1`,
      )
      .get(chatId, messageId) as ScreenColumns | undefined;
    return row === undefined ? undefined : markOfColumns(row);
  }

  /** Keeps a held message's hand-over (JSON) on its record, until a label releases it. */
  holdScreened(chatId: number, messageId: number, handOver: string): void {
    this.#db
      .prepare(
        `UPDATE business_messages SET screen_held = ?
         WHERE chat_id = ? AND message_id = ? AND source = 'business'`,
      )
      .run(handOver, chatId, messageId);
  }

  /** Takes a held message's hand-over off its record; undefined when none is held. */
  takeScreenHeld(chatId: number, messageId: number): string | undefined {
    const row = this.#db
      .prepare(
        `SELECT screen_held FROM business_messages
         WHERE chat_id = ? AND message_id = ? AND source = 'business' AND screen_held IS NOT NULL
         LIMIT 1`,
      )
      .get(chatId, messageId) as { screen_held: string } | undefined;
    if (row === undefined) {
      return undefined;
    }
    this.#db
      .prepare(
        `UPDATE business_messages SET screen_held = NULL
         WHERE chat_id = ? AND message_id = ? AND source = 'business'`,
      )
      .run(chatId, messageId);
    return row.screen_held;
  }

  /**
   * What the record knows of a chat, for screening one of its messages: nothing earlier of the
   * chat (in either direction, live or backfilled), and the owner never wrote there by hand.
   */
  screenFacts(
    chatId: number,
    messageId: number,
  ): { firstContact: boolean; ownerNeverWrote: boolean } {
    const earlier = this.#db
      .prepare("SELECT 1 FROM business_messages WHERE chat_id = ? AND message_id <> ? LIMIT 1")
      .get(chatId, messageId);
    const wrote = this.#db
      .prepare(
        "SELECT 1 FROM business_messages WHERE chat_id = ? AND outgoing = 1 AND by_bot = 0 LIMIT 1",
      )
      .get(chatId);
    return { firstContact: earlier === undefined, ownerNeverWrote: wrote === undefined };
  }

  /** Marks a message routed to the secretary role: its edits follow it. */
  markRouted(connectionId: string, chatId: number, messageId: number): void {
    this.#db
      .prepare(
        "UPDATE business_messages SET routed = 1 WHERE connection_id = ? AND chat_id = ? AND message_id = ?",
      )
      .run(connectionId, chatId, messageId);
  }

  /** A message's earlier versions, oldest first. */
  versions(
    connectionId: string,
    chatId: number,
    messageId: number,
  ): { kind: string; text?: string; validFrom: number; replacedAt: number }[] {
    const rows = this.#db
      .prepare(
        `SELECT kind, text, valid_from, replaced_at FROM business_message_edits
         WHERE connection_id = ? AND chat_id = ? AND message_id = ? ORDER BY replaced_at, rowid`,
      )
      .all(connectionId, chatId, messageId) as unknown as {
      kind: string;
      text: string | null;
      valid_from: number;
      replaced_at: number;
    }[];
    return rows.map((row) => ({
      kind: row.kind,
      ...(row.text !== null && { text: row.text }),
      validFrom: row.valid_from,
      replacedAt: row.replaced_at,
    }));
  }

  /** When this user was last refused (any of their connections), if ever. */
  refusedAt(userId: number): number | undefined {
    const row = this.#db
      .prepare("SELECT MAX(refused_at) AS at FROM business_connections WHERE user_id = ?")
      .get(userId) as { at: number | null } | undefined;
    return row?.at ?? undefined;
  }

  /** Notes that this user was refused now. */
  noteRefused(userId: number, at: number): void {
    this.#db
      .prepare("UPDATE business_connections SET refused_at = ? WHERE user_id = ?")
      .run(at, userId);
  }

  /** Whether a bot ever wrote in the chat (it is a chat with a bot). */
  isBotChat(connectionId: string, chatId: number): boolean {
    return (
      this.#db
        .prepare(
          "SELECT 1 FROM business_messages WHERE connection_id = ? AND chat_id = ? AND from_bot = 1 AND outgoing = 0 LIMIT 1",
        )
        .get(connectionId, chatId) !== undefined
    );
  }

  /**
   * The owner's chats, most recent first: those of the connection (chat automation, live) and
   * those an envoy backfill imported (docs/envoy.md#backfill), a chat only a backfill knows
   * included. A message both recorded counts once. One aggregate over the record, for a list
   * asked for; what one chat's work needs is {@link chatFacts}, by index.
   */
  chats(connectionId: string): BusinessChatRow[] {
    const rows = this.#db
      .prepare(
        `SELECT chat_id, MAX(chat_name) AS name, MAX(chat_username) AS username,
                MAX(CASE WHEN outgoing = 0 THEN from_bot ELSE 0 END) AS bot,
                MAX(CASE WHEN outgoing = 0 AND from_bot = 0 THEN 1 ELSE 0 END) AS person,
                COUNT(DISTINCT message_id) AS messages, MAX(date) AS last,
                MAX(CASE WHEN outgoing = 0 THEN date END) AS last_incoming,
                MAX(connection_id = ?) AS live, MAX(source = 'envoy') AS backfilled
         FROM business_messages WHERE connection_id = ? OR source = 'envoy'
         GROUP BY chat_id ORDER BY last DESC`,
      )
      .all(connectionId, connectionId) as unknown as {
      chat_id: number;
      name: string | null;
      username: string | null;
      bot: number;
      person: number;
      messages: number;
      last: number;
      last_incoming: number | null;
      live: number;
      backfilled: number;
    }[];
    return rows.map((row) => ({
      chatId: row.chat_id,
      ...(row.name !== null && { name: row.name }),
      ...(row.username !== null && { username: row.username }),
      bot: row.bot === 1,
      person: row.bot !== 1 && row.person === 1,
      messages: row.messages,
      last: row.last,
      ...(row.last_incoming !== null && { lastIncoming: row.last_incoming }),
      live: row.live === 1,
      backfilled: row.backfilled === 1,
    }));
  }

  /**
   * When the other side of a chat last wrote (send time, ms), as the record knows it: the
   * connection's messages and a backfill's. Undefined when the record holds none of theirs.
   */
  lastIncoming(connectionId: string, chatId: number): number | undefined {
    const row = this.#db
      .prepare(
        `SELECT MAX(date) AS last FROM business_messages
         WHERE chat_id = ? AND outgoing = 0 AND (connection_id = ? OR source = 'envoy')`,
      )
      .get(chatId, connectionId) as { last: number | null } | undefined;
    return row?.last ?? undefined;
  }

  /**
   * The id of the other side's latest message in a chat (by send time), as the record knows it:
   * the connection's messages and a backfill's. Undefined when the record holds none of theirs.
   */
  latestIncomingId(connectionId: string, chatId: number): number | undefined {
    const row = this.#db
      .prepare(
        `SELECT message_id FROM business_messages
         WHERE chat_id = ? AND outgoing = 0 AND (connection_id = ? OR source = 'envoy')
         ORDER BY date DESC LIMIT 1`,
      )
      .get(chatId, connectionId) as { message_id: number } | undefined;
    return row?.message_id;
  }

  /**
   * What one chat's work needs of it (history's header, a reply, a deletion's notice): its name
   * (the latest message's), username, who wrote there, and whether chat automation recorded it
   * on the connection (else only a backfill knows it). Every part a lookup by index, never the
   * chat's rows; undefined when the record holds nothing of it.
   */
  chatFacts(connectionId: string, chatId: number): BusinessChatFacts | undefined {
    const row = this.#db.prepare(CHAT_FACTS_SQL).get(...chatFactsParams(connectionId, chatId)) as {
      live: number;
      /** Recorded at all: seen live, else imported. */
      recorded: number;
      name: string | null;
      username: string | null;
      bot: number;
      person: number;
    };
    if (row.recorded !== 1) {
      return undefined;
    }
    return {
      chatId,
      ...(row.name !== null && { name: row.name }),
      ...(row.username !== null && { username: row.username }),
      bot: row.bot === 1,
      person: row.bot !== 1 && row.person === 1,
      live: row.live === 1,
    };
  }

  /**
   * A page of one chat's record for the secretary role (the `secretary` tool's history), oldest
   * first: chat automation's messages on the connection and what an envoy backfill imported,
   * each marked by its source; a message both recorded is read once, as chat automation has it.
   * The window is `since`..`until` (send times), before and after a message of the chat; the
   * page is its latest `limit`, or its earliest when only its start is given (paging forward).
   * `more`: the window holds more past the page's far end. Read by index (schema 80): a page
   * costs its own rows, never the chat's size. Undefined when `before` or `after` names no
   * message of the chat's record.
   */
  history(
    connectionId: string,
    chatId: number,
    query: SecretaryHistoryQuery,
  ): { messages: BusinessMessageRecord[]; more: boolean } | undefined {
    const plan = secretaryHistoryQuery(connectionId, chatId, query, (messageId) =>
      this.#position(connectionId, chatId, messageId),
    );
    if (plan === undefined) {
      return undefined;
    }
    const rows = this.#db.prepare(plan.sql).all(...plan.params) as unknown as (MessageRowShape & {
      connection_id: string;
      source: string;
      duration: number | null;
      has_file: number;
      transcript: string | null;
      transcript_status: string | null;
    })[];
    const limit = Math.max(1, query.limit);
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    if (!plan.ascending) {
      page.reverse();
    }
    const messages = page.map((row): BusinessMessageRecord => {
      const transcript = transcriptOf(row.transcript_status, row.transcript);
      const record: BusinessMessageRecord = {
        ...recordOf(row),
        ...(row.source === "envoy" && { backfilled: true }),
        ...((row.kind === "voice" || row.kind === "video_note") && {
          note: {
            kind: row.kind,
            ...(row.duration !== null && { duration: row.duration }),
            file: row.has_file === 1,
            ...(transcript !== undefined && { transcript }),
          },
        }),
      };
      if (row.edited_at === null) {
        return record;
      }
      // Earlier versions are kept for what chat automation saw edited (a backfill has none).
      const versions = this.versions(row.connection_id, chatId, row.message_id);
      return versions.length === 0 ? record : { ...record, versions };
    });
    return { messages, more };
  }

  /** Where a message of a chat's record sits in it (send time, row), as history reads it. */
  #position(
    connectionId: string,
    chatId: number,
    messageId: number,
  ): { at: number; seq: number } | undefined {
    // Chat automation's row first: the one history shows when both recorded the message.
    const row = this.#db
      .prepare(
        `SELECT date, rowid AS seq FROM business_messages
         WHERE chat_id = ? AND message_id = ? AND (connection_id = ? OR source = 'envoy')
         ORDER BY connection_id = ? DESC LIMIT 1`,
      )
      .get(chatId, messageId, connectionId, connectionId) as
      | { date: number; seq: number }
      | undefined;
    return row === undefined ? undefined : { at: row.date, seq: row.seq };
  }

  /** A chat's last `limit` messages, oldest first (both sources, as {@link history}). */
  messages(connectionId: string, chatId: number, limit: number): BusinessMessageRecord[] {
    return this.history(connectionId, chatId, { limit })?.messages ?? [];
  }

  /**
   * The record read back for an extension (`sdk.history.secretaryMessages`):
   * chat by chat (across the owner's connections), each in time order, after
   * a cursor. Never what the bot sent as the owner (it was never observed).
   * Each message with its latest text; a sender the record doesn't name is the
   * owner on their side, the other person on theirs.
   */
  stored(query: StoredBusinessQuery): StoredBusinessRow[] {
    const { sql, params } = storedBusinessQuery(query);
    const rows = this.#db.prepare(sql).all(...params) as unknown as {
      seq: number;
      chat_id: number;
      message_id: number;
      chat_name: string | null;
      chat_username: string | null;
      outgoing: number;
      from_id: number | null;
      from_name: string | null;
      from_bot: number;
      kind: string;
      text: string | null;
      date: number;
      edited_at: number | null;
      deleted_at: number | null;
      duration: number | null;
      has_file: number;
      transcript: string | null;
      transcript_status: string | null;
      owner_id: number | null;
      chat_bot: number;
      screen: string | null;
      screen_score: number | null;
      screen_model: string | null;
      screen_label: string | null;
    }[];
    return rows.map((row) => {
      const outgoing = row.outgoing === 1;
      const transcript = transcriptOf(row.transcript_status, row.transcript);
      return {
        seq: row.seq,
        chatId: row.chat_id,
        ...(row.chat_name !== null && { chatName: row.chat_name }),
        ...(row.chat_username !== null && { chatUsername: row.chat_username }),
        ...(row.chat_bot === 1 && { chatBot: true }),
        messageId: row.message_id,
        at: row.date,
        outgoing,
        from: {
          id: row.from_id ?? (outgoing ? (row.owner_id ?? 0) : row.chat_id),
          ...(row.from_name !== null && { name: row.from_name }),
          ...(row.from_bot === 1 && { bot: true }),
        },
        kind: row.kind,
        ...(row.text !== null && { text: row.text }),
        ...(row.edited_at !== null && { edited: true }),
        ...(row.deleted_at !== null && { deleted: true }),
        ...(markOfColumns(row) !== undefined && { screen: markOfColumns(row) as ScreenMark }),
        ...((row.kind === "voice" || row.kind === "video_note") && {
          note: {
            kind: row.kind,
            ...(row.duration !== null && { duration: row.duration }),
            file: row.has_file === 1,
            ...(transcript !== undefined && { transcript }),
          },
        }),
      };
    });
  }

  /** Deletes messages received before `before`; returns how many. */
  pruneBefore(before: number): number {
    const pruned = Number(
      this.#db.prepare("DELETE FROM business_messages WHERE received_at < ?").run(before).changes,
    );
    // Earlier versions go with their message.
    this.#db.exec(
      `DELETE FROM business_message_edits WHERE NOT EXISTS (SELECT 1 FROM business_messages m
         WHERE m.connection_id = business_message_edits.connection_id
           AND m.chat_id = business_message_edits.chat_id AND m.message_id = business_message_edits.message_id)`,
    );
    return pruned;
  }
}

interface ConnectionRowShape {
  id: string;
  user_id: number;
  user_name: string | null;
  username: string | null;
  user_chat_id: number | null;
  enabled: number;
  rights: string;
  date: number;
  updated_at: number;
  bot_id: number | null;
}

function connectionOf(row: ConnectionRowShape): StoredConnection {
  let rights: string[] = [];
  try {
    const parsed = JSON.parse(row.rights) as unknown;
    if (Array.isArray(parsed)) {
      rights = parsed.filter((right): right is string => typeof right === "string");
    }
  } catch {
    // A row this code wrote is always JSON; an unreadable one has no rights.
  }
  return {
    id: row.id,
    userId: row.user_id,
    ...(row.user_name !== null && { userName: row.user_name }),
    ...(row.username !== null && { username: row.username }),
    ...(row.user_chat_id !== null && { userChatId: row.user_chat_id }),
    enabled: row.enabled === 1,
    rights,
    date: row.date,
    updatedAt: row.updated_at,
    ...(row.bot_id !== null && row.bot_id !== undefined && { botId: row.bot_id }),
  };
}

/** A file's columns: file_id, file_unique_id, file_size, mime, duration. */
function noteValues(
  note: BusinessNoteFile | BusinessMediaFile,
): [string, string, number | null, string | null, number | null] {
  return [
    note.fileId,
    note.fileUniqueId,
    note.size ?? null,
    note.mime ?? null,
    note.duration ?? null,
  ];
}

function recordOf(row: MessageRowShape): BusinessMessageRecord {
  return {
    chatId: row.chat_id,
    messageId: row.message_id,
    direction: row.outgoing === 1 ? "outgoing" : "incoming",
    ...(row.by_bot === 1 && { byBot: true }),
    ...(row.from_id !== null && {
      from: {
        id: row.from_id,
        ...(row.from_name !== null && { name: row.from_name }),
        ...(row.from_username !== null && { username: row.from_username }),
        ...(row.from_bot === 1 && { bot: true }),
      },
    }),
    ...(row.text !== null && { text: row.text }),
    kind: row.kind,
    date: row.date,
    ...(row.edited_at !== null && { editedAt: row.edited_at }),
    ...(row.deleted_at !== null && { deletedAt: row.deleted_at }),
    ...(markOfColumns(row) !== undefined && { screen: markOfColumns(row) as ScreenMark }),
  };
}
