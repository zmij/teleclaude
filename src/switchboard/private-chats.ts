import type { DatabaseSync } from "node:sqlite";

/**
 * The people who opened their private chat with the bot (docs/design/sandboxes.md,
 * "Before a creator has connected"): a bot can message someone only once they did. A
 * creator's sandbox session has the owner's DM for its terminal until then.
 *
 * Kept apart from the messages, which go after the retention period: that a person
 * opened the chat stays true.
 */

export const PRIVATE_CHATS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS private_chats (
    user_id   INTEGER PRIMARY KEY,
    opened_at INTEGER NOT NULL    -- their first private message the switchboard saw, ms since epoch
  );
`;

/**
 * The step that adds the table: the people already seen writing in their private chat
 * with the bot, from the messages still kept.
 */
export const PRIVATE_CHATS_BACKFILL = `
  INSERT OR IGNORE INTO private_chats (user_id, opened_at)
    SELECT sender_id, MIN(received_at) FROM messages
     WHERE chat_type = 'private' AND sender_id = chat_id AND sender_id > 0
     GROUP BY sender_id;
`;

export class PrivateChatStore {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  /** Whether the person opened their private chat with the bot. */
  opened(userId: number): boolean {
    return (
      this.#db.prepare("SELECT 1 FROM private_chats WHERE user_id = ?").get(userId) !== undefined
    );
  }

  /** Records that they did; whether this is the first time. */
  open(userId: number): boolean {
    const result = this.#db
      .prepare("INSERT OR IGNORE INTO private_chats (user_id, opened_at) VALUES (?, ?)")
      .run(userId, this.#now());
    return Number(result.changes) > 0;
  }
}
