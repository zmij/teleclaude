import type { DatabaseSync } from "node:sqlite";
import type { FanOutRecord } from "./fan-out.js";

/**
 * Schema 51: the owner's fan-outs (docs/design/fan-out.md), one row each:
 * where the `@all` came from, so the answers that name it go back there as
 * replies to it. `fan_out_recipients` names the sessions that received it
 * (only they answer it). No message text. They go with the bot's retention.
 */
export const FAN_OUT_SCHEMA = `
  CREATE TABLE IF NOT EXISTS fan_outs (
    id         TEXT PRIMARY KEY,
    chat_id    INTEGER NOT NULL,
    thread_id  INTEGER,
    message_id INTEGER,
    at         INTEGER NOT NULL      -- ms since epoch
  );
  CREATE INDEX IF NOT EXISTS fan_outs_at ON fan_outs (at);
  CREATE TABLE IF NOT EXISTS fan_out_recipients (
    fan_out_id TEXT NOT NULL REFERENCES fan_outs (id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    PRIMARY KEY (fan_out_id, session_id)
  );
`;

/** Where fan-outs are kept: the store, or memory (tests, and a switchboard without one). */
export interface FanOutKeeper {
  add(record: Omit<FanOutRecord, "at">): FanOutRecord;
  get(id: string): FanOutRecord | undefined;
}

interface FanOutRow {
  id: string;
  chat_id: number;
  thread_id: number | null;
  message_id: number | null;
  at: number;
}

export class FanOutStore implements FanOutKeeper {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  add(record: Omit<FanOutRecord, "at">): FanOutRecord {
    const at = this.#now();
    this.#db.exec("BEGIN");
    try {
      this.#db
        .prepare(
          "INSERT INTO fan_outs (id, chat_id, thread_id, message_id, at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(record.id, record.chatId, record.threadId ?? null, record.messageId ?? null, at);
      const insert = this.#db.prepare(
        "INSERT OR IGNORE INTO fan_out_recipients (fan_out_id, session_id) VALUES (?, ?)",
      );
      for (const sessionId of record.recipients) {
        insert.run(record.id, sessionId);
      }
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    return { ...record, at };
  }

  get(id: string): FanOutRecord | undefined {
    const row = this.#db
      .prepare("SELECT id, chat_id, thread_id, message_id, at FROM fan_outs WHERE id = ?")
      .get(id) as FanOutRow | undefined;
    if (row === undefined) {
      return undefined;
    }
    const recipients = this.#db
      .prepare("SELECT session_id FROM fan_out_recipients WHERE fan_out_id = ?")
      .all(id) as { session_id: string }[];
    return {
      id: row.id,
      chatId: row.chat_id,
      ...(row.thread_id !== null && { threadId: row.thread_id }),
      ...(row.message_id !== null && { messageId: row.message_id }),
      recipients: new Set(recipients.map((recipient) => recipient.session_id)),
      at: row.at,
    };
  }

  /**
   * Whether a message is the owner's `@all` that fanned out: a fan-out came
   * from it, and the store has it from the owner (an `all` dispatch kept as a
   * fan-out may come from someone else).
   */
  fromOwner(chatId: number, messageId: number, ownerId: number): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM fan_outs f JOIN messages m
             ON m.chat_id = f.chat_id AND m.message_id = f.message_id
           WHERE f.chat_id = ? AND f.message_id = ? AND m.sender_id = ? LIMIT 1`,
        )
        .get(chatId, messageId, ownerId) !== undefined
    );
  }

  /** Drops the fan-outs made before `before` (the bot's retention); returns how many. */
  pruneBefore(before: number): number {
    this.#db
      .prepare(
        "DELETE FROM fan_out_recipients WHERE fan_out_id IN (SELECT id FROM fan_outs WHERE at < ?)",
      )
      .run(before);
    return Number(this.#db.prepare("DELETE FROM fan_outs WHERE at < ?").run(before).changes);
  }
}
