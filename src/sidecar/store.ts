import { chmodSync, closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Route, senderName, type TgMessage } from "./routing.js";

/**
 * Every message a bot receives, in one SQLite database per bot identity:
 * `$XDG_DATA_HOME/teleclaude/<bot>.sqlite` (default `~/.local/share/…`).
 * Uses Node's built-in `node:sqlite`, so there is no native dependency.
 * The directory is private to the user; retention is not implemented yet.
 */

export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_DATA_HOME || path.join(homedir(), ".local", "share");
  return path.join(base, "teleclaude");
}

export function storePath(bot: string, dir = dataDir()): string {
  return path.join(dir, `${bot}.sqlite`);
}

const SCHEMA_VERSION = 1;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS messages (
    id              INTEGER PRIMARY KEY,
    received_at     INTEGER NOT NULL,  -- when the sidecar got it, ms since epoch
    sent_at         INTEGER NOT NULL,  -- Telegram's message date, ms since epoch
    chat_id         INTEGER NOT NULL,
    chat_type       TEXT    NOT NULL,
    chat_title      TEXT,
    message_id      INTEGER NOT NULL,
    sender_id       INTEGER,
    sender_username TEXT,
    sender_name     TEXT,
    text            TEXT,
    action          TEXT    NOT NULL,  -- forward | refuse | ignore
    reason          TEXT               -- why it was ignored
  );
  CREATE INDEX IF NOT EXISTS messages_by_chat ON messages (chat_id, action);
`;

export class MessageStore {
  readonly #db: DatabaseSync;
  readonly #insert;
  readonly #forwardedInChat;

  private constructor(db: DatabaseSync) {
    this.#db = db;
    this.#insert = db.prepare(`
      INSERT INTO messages (received_at, sent_at, chat_id, chat_type, chat_title, message_id,
                            sender_id, sender_username, sender_name, text, action, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.#forwardedInChat = db.prepare(
      "SELECT 1 FROM messages WHERE chat_id = ? AND action = 'forward' LIMIT 1",
    );
  }

  /** Opens (creating if needed) a store file in a directory only this user can enter. */
  static open(file: string): MessageStore {
    const dir = path.dirname(file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const info = lstatSync(dir);
    if (!info.isDirectory()) {
      throw new Error(`${dir} is not a directory`);
    }
    if ((info.mode & 0o077) !== 0) {
      chmodSync(dir, 0o700);
    }
    closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);

    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    const { user_version: version } = db.prepare("PRAGMA user_version").get() as {
      user_version: number;
    };
    if (version > SCHEMA_VERSION) {
      db.close();
      throw new Error(`${file} was written by a newer teleclaude (schema ${version})`);
    }
    db.exec(SCHEMA);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    return new MessageStore(db);
  }

  /** Records a received message and what was done with it. */
  record(message: TgMessage, route: Route, receivedAt = Date.now()): void {
    const { chat, from } = message;
    this.#insert.run(
      receivedAt,
      message.date * 1000,
      chat.id,
      chat.type,
      chat.title ?? null,
      message.message_id,
      from?.id ?? null,
      from?.username ?? null,
      senderName(from) ?? null,
      message.text ?? message.caption ?? null,
      route.action,
      route.action === "ignore" ? route.reason : null,
    );
  }

  /**
   * Whether the session may send to a chat: the owner's private chat, or a chat
   * where an allowed user has addressed the bot (a message was forwarded).
   */
  canReplyTo(chatId: number, ownerId: number): boolean {
    return chatId === ownerId || this.#forwardedInChat.get(chatId) !== undefined;
  }

  close(): void {
    this.#db.close();
  }
}
