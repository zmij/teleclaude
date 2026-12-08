import { chmodSync, closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Access, type Route, senderName, type TgMessage } from "./routing.js";

/**
 * Per-bot state in one SQLite database per bot identity:
 * `$XDG_DATA_HOME/teleclaude/<bot>.sqlite` (default `~/.local/share/…`):
 * every message the bot receives (kept for the configured retention), and the
 * access the owner has granted (kept until revoked).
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
    action          TEXT    NOT NULL,  -- forward | command | refuse | ignore
    reason          TEXT               -- why it was ignored
  );
  CREATE INDEX IF NOT EXISTS messages_by_chat ON messages (chat_id, action);

  CREATE TABLE IF NOT EXISTS access (
    user_id    INTEGER PRIMARY KEY,
    name       TEXT,
    username   TEXT,
    dm         INTEGER NOT NULL DEFAULT 0,  -- private messages reach the session
    grp        INTEGER NOT NULL DEFAULT 0,  -- group mentions reach the session
    updated_at INTEGER NOT NULL             -- ms since epoch
  );
`;

/** What a grant covers: private messages, or mentions in groups. */
export type AccessScope = "dm" | "group";

export interface AccessGrant {
  userId: number;
  name?: string;
  username?: string;
  dm: boolean;
  group: boolean;
  updatedAt: number;
}

/** Who the grant is for, as far as Telegram told us. */
export interface Grantee {
  id: number;
  name?: string | undefined;
  username?: string | undefined;
}

const SCOPE_COLUMN: Record<AccessScope, "dm" | "grp"> = { dm: "dm", group: "grp" };

export class MessageStore {
  readonly #db: DatabaseSync;
  readonly #insert;
  readonly #forwardedInChat;
  readonly #grants;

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
    this.#grants = db.prepare(
      "SELECT user_id, name, username, dm, grp, updated_at FROM access WHERE dm = 1 OR grp = 1 ORDER BY user_id",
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

  /** Groups the bot has stored messages from, most recently active first, with their latest title. */
  knownGroups(): { id: number; type: string; title?: string }[] {
    const rows = this.#db
      .prepare(
        `SELECT chat_id, chat_type, chat_title, MAX(received_at) AS last FROM messages
         WHERE chat_type IN ('group', 'supergroup') GROUP BY chat_id ORDER BY last DESC`,
      )
      .all() as { chat_id: number; chat_type: string; chat_title: string | null }[];
    return rows.map((row) => ({
      id: row.chat_id,
      type: row.chat_type,
      ...(row.chat_title !== null && { title: row.chat_title }),
    }));
  }

  /** Deletes messages received before `before` (ms since epoch); returns how many. */
  pruneBefore(before: number): number {
    const result = this.#db.prepare("DELETE FROM messages WHERE received_at < ?").run(before);
    return Number(result.changes);
  }

  /**
   * Whether the session may send to a chat: the owner's private chat, or a chat
   * where an allowed user has addressed the bot (a message was forwarded), which
   * includes the private chats of users granted DM access once they write.
   */
  canReplyTo(chatId: number, ownerId: number): boolean {
    return chatId === ownerId || this.#forwardedInChat.get(chatId) !== undefined;
  }

  /** Grants a user access in a scope, keeping any other scope they have. */
  grant(user: Grantee, scope: AccessScope, at = Date.now()): void {
    const column = SCOPE_COLUMN[scope];
    this.#db
      .prepare(
        `INSERT INTO access (user_id, name, username, ${column}, updated_at) VALUES (?, ?, ?, 1, ?)
         ON CONFLICT (user_id) DO UPDATE SET
           ${column} = 1,
           name = coalesce(excluded.name, name),
           username = coalesce(excluded.username, username),
           updated_at = excluded.updated_at`,
      )
      .run(user.id, user.name ?? null, user.username ?? null, at);
  }

  /** Revokes a user's access in one scope, or in all when none is given. Returns whether anything changed. */
  revoke(userId: number, scope?: AccessScope, at = Date.now()): boolean {
    const columns = scope === undefined ? ["dm", "grp"] : [SCOPE_COLUMN[scope]];
    const set = columns.map((column) => `${column} = 0`).join(", ");
    const held = columns.map((column) => `${column} = 1`).join(" OR ");
    const result = this.#db
      .prepare(`UPDATE access SET ${set}, updated_at = ? WHERE user_id = ? AND (${held})`)
      .run(at, userId);
    return Number(result.changes) > 0;
  }

  /** Current grants, for listing to the owner. */
  grants(): AccessGrant[] {
    return this.#grants.all().map((row) => {
      const r = row as {
        user_id: number;
        name: string | null;
        username: string | null;
        dm: number;
        grp: number;
        updated_at: number;
      };
      return {
        userId: r.user_id,
        ...(r.name !== null && { name: r.name }),
        ...(r.username !== null && { username: r.username }),
        dm: r.dm === 1,
        group: r.grp === 1,
        updatedAt: r.updated_at,
      };
    });
  }

  /** The access rules for routing, the owner always included. */
  access(ownerId: number): Access {
    const grants = this.grants();
    return {
      ownerId,
      dmUsers: new Set(grants.filter((g) => g.dm).map((g) => g.userId)),
      groupUsers: new Set(grants.filter((g) => g.group).map((g) => g.userId)),
    };
  }

  close(): void {
    this.#db.close();
  }
}
