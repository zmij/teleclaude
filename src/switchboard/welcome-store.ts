import type { DatabaseSync } from "node:sqlite";

/**
 * Schema 24: welcome messages. `welcomes` counts who was welcomed in which
 * group (so a returning member is told apart); `welcome_messages` holds the
 * welcomes still to delete once their group's retention ends, so a switchboard
 * restart doesn't leave them. No message text.
 */
export const WELCOME_SCHEMA = `
  CREATE TABLE IF NOT EXISTS welcomes (
    chat_id   INTEGER NOT NULL,
    user_id   INTEGER NOT NULL,
    count     INTEGER NOT NULL,
    first_at  INTEGER NOT NULL,      -- ms since epoch
    last_at   INTEGER NOT NULL,      -- ms since epoch
    PRIMARY KEY (chat_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS welcome_messages (
    chat_id    INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    delete_at  INTEGER NOT NULL,     -- ms since epoch
    PRIMARY KEY (chat_id, message_id)
  );
  CREATE INDEX IF NOT EXISTS welcome_messages_due ON welcome_messages (delete_at);
`;

export interface DueWelcome {
  chatId: number;
  messageId: number;
  deleteAt: number;
}

export class WelcomeStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** How many times this person was welcomed in this group before (0: never). */
  welcomedBefore(chatId: number, userId: number): number {
    const row = this.#db
      .prepare("SELECT count FROM welcomes WHERE chat_id = ? AND user_id = ?")
      .get(chatId, userId) as { count: number } | undefined;
    return row?.count ?? 0;
  }

  /** Counts a welcome of this person in this group. */
  noteWelcomed(chatId: number, userId: number, at = Date.now()): void {
    this.#db
      .prepare(
        `INSERT INTO welcomes (chat_id, user_id, count, first_at, last_at) VALUES (?, ?, 1, ?, ?)
         ON CONFLICT (chat_id, user_id) DO UPDATE SET count = count + 1, last_at = excluded.last_at`,
      )
      .run(chatId, userId, at, at);
  }

  /** A welcome message to delete at `deleteAt`. */
  scheduleDelete(chatId: number, messageId: number, deleteAt: number): void {
    this.#db
      .prepare(
        `INSERT INTO welcome_messages (chat_id, message_id, delete_at) VALUES (?, ?, ?)
         ON CONFLICT (chat_id, message_id) DO UPDATE SET delete_at = excluded.delete_at`,
      )
      .run(chatId, messageId, deleteAt);
  }

  /** Welcome messages due for deletion by `now`, oldest first. */
  dueDeletes(now: number, limit = 50): DueWelcome[] {
    const rows = this.#db
      .prepare(
        `SELECT chat_id, message_id, delete_at FROM welcome_messages
         WHERE delete_at <= ? ORDER BY delete_at LIMIT ?`,
      )
      .all(now, limit) as { chat_id: number; message_id: number; delete_at: number }[];
    return rows.map((r) => ({ chatId: r.chat_id, messageId: r.message_id, deleteAt: r.delete_at }));
  }

  /** When the next welcome is due for deletion, if any. */
  nextDelete(): number | undefined {
    const row = this.#db.prepare("SELECT min(delete_at) AS at FROM welcome_messages").get() as
      | { at: number | null }
      | undefined;
    return row?.at ?? undefined;
  }

  /** Forgets a welcome message (deleted, or no longer deletable). */
  dropDelete(chatId: number, messageId: number): void {
    this.#db
      .prepare("DELETE FROM welcome_messages WHERE chat_id = ? AND message_id = ?")
      .run(chatId, messageId);
  }
}
