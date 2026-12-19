import type { DatabaseSync } from "node:sqlite";
import type { BusinessMessageRecord } from "../shared/secretary.js";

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
}

interface MessageRowShape {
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
  bot: boolean;
  messages: number;
  last: number;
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
        `INSERT INTO business_connections (id, user_id, user_name, username, user_chat_id, enabled, rights, date, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET user_id = excluded.user_id, user_name = excluded.user_name,
           username = excluded.username, user_chat_id = excluded.user_chat_id, enabled = excluded.enabled,
           rights = excluded.rights, date = excluded.date, updated_at = excluded.updated_at`,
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
      );
    return before;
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
  ): { byBot: boolean } | undefined {
    const before = this.#db
      .prepare(
        "SELECT by_bot FROM business_messages WHERE connection_id = ? AND chat_id = ? AND message_id = ?",
      )
      .get(row.connectionId, row.chatId, row.messageId) as { by_bot: number } | undefined;
    if (before !== undefined) {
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
      return { byBot: before.by_bot === 1 };
    }
    this.#db
      .prepare(
        `INSERT INTO business_messages (connection_id, chat_id, message_id, chat_name, chat_username, outgoing,
           by_bot, from_id, from_name, from_username, from_bot, kind, text, date, edited_at, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      );
    return undefined;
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

  /** The connection's chats, most recent first. */
  chats(connectionId: string): BusinessChatRow[] {
    const rows = this.#db
      .prepare(
        `SELECT chat_id, MAX(chat_name) AS name, MAX(chat_username) AS username,
                MAX(CASE WHEN outgoing = 0 THEN from_bot ELSE 0 END) AS bot,
                COUNT(*) AS messages, MAX(date) AS last
         FROM business_messages WHERE connection_id = ? GROUP BY chat_id ORDER BY last DESC`,
      )
      .all(connectionId) as unknown as {
      chat_id: number;
      name: string | null;
      username: string | null;
      bot: number;
      messages: number;
      last: number;
    }[];
    return rows.map((row) => ({
      chatId: row.chat_id,
      ...(row.name !== null && { name: row.name }),
      ...(row.username !== null && { username: row.username }),
      bot: row.bot === 1,
      messages: row.messages,
      last: row.last,
    }));
  }

  /** A chat's last `limit` messages, oldest first. */
  messages(connectionId: string, chatId: number, limit: number): BusinessMessageRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM (SELECT chat_id, message_id, outgoing, by_bot, from_id, from_name, from_username, from_bot,
                  kind, text, date, edited_at, deleted_at
           FROM business_messages WHERE connection_id = ? AND chat_id = ?
           ORDER BY date DESC, message_id DESC LIMIT ?) ORDER BY date, message_id`,
      )
      .all(connectionId, chatId, limit) as unknown as MessageRowShape[];
    return rows.map(recordOf);
  }

  /** Deletes messages received before `before`; returns how many. */
  pruneBefore(before: number): number {
    return Number(
      this.#db.prepare("DELETE FROM business_messages WHERE received_at < ?").run(before).changes,
    );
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
  };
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
  };
}
