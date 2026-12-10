import type { DatabaseSync } from "node:sqlite";
import type { BoostSource } from "../shared/boosts.js";

/**
 * Schema 26: group boosts, from Telegram's `chat_boost` / `removed_chat_boost`
 * updates. A boost ends when it is removed (a Premium user moved the slot to
 * another chat) or when it expires; Telegram may send nothing on expiry, so a
 * boost counts as active only until `expires_at`.
 */
export const BOOST_SCHEMA = `
  CREATE TABLE IF NOT EXISTS boosts (
    chat_id     INTEGER NOT NULL,
    boost_id    TEXT NOT NULL,
    user_id     INTEGER,             -- absent for unclaimed giveaways
    username    TEXT,
    source      TEXT NOT NULL,       -- premium, gift_code, giveaway (or unknown)
    added_at    INTEGER,             -- ms since epoch
    expires_at  INTEGER,             -- ms since epoch
    removed_at  INTEGER,             -- ms since epoch
    PRIMARY KEY (chat_id, boost_id)
  );
  CREATE INDEX IF NOT EXISTS boosts_by_chat ON boosts (chat_id, expires_at);
`;

export interface BoostRecord {
  chatId: number;
  boostId: string;
  userId?: number;
  username?: string;
  source: BoostSource;
  addedAt?: number;
  expiresAt?: number;
  removedAt?: number;
}

/** One booster of a group and how many active boosts they hold. */
export interface Booster {
  userId?: number;
  username?: string;
  boosts: number;
}

interface Row {
  chat_id: number;
  boost_id: string;
  user_id: number | null;
  username: string | null;
  source: string;
  added_at: number | null;
  expires_at: number | null;
  removed_at: number | null;
}

export class BoostStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** A boost added (or renewed: the same boost id again). */
  added(boost: {
    chatId: number;
    boostId: string;
    userId?: number;
    username?: string;
    source: BoostSource;
    addedAt: number;
    expiresAt: number;
  }): void {
    this.#db
      .prepare(
        `INSERT INTO boosts (chat_id, boost_id, user_id, username, source, added_at, expires_at, removed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT (chat_id, boost_id) DO UPDATE SET
           user_id = coalesce(excluded.user_id, user_id),
           username = coalesce(excluded.username, username),
           source = excluded.source, added_at = excluded.added_at,
           expires_at = excluded.expires_at, removed_at = NULL`,
      )
      .run(
        boost.chatId,
        boost.boostId,
        boost.userId ?? null,
        boost.username ?? null,
        boost.source,
        boost.addedAt,
        boost.expiresAt,
      );
  }

  /** A boost removed; recorded even when its addition was never seen. */
  removed(boost: {
    chatId: number;
    boostId: string;
    userId?: number;
    username?: string;
    source: BoostSource;
    removedAt: number;
  }): void {
    this.#db
      .prepare(
        `INSERT INTO boosts (chat_id, boost_id, user_id, username, source, removed_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (chat_id, boost_id) DO UPDATE SET
           user_id = coalesce(excluded.user_id, user_id),
           username = coalesce(excluded.username, username),
           removed_at = excluded.removed_at`,
      )
      .run(
        boost.chatId,
        boost.boostId,
        boost.userId ?? null,
        boost.username ?? null,
        boost.source,
        boost.removedAt,
      );
  }

  /** The group's boosts that are active at `now`: added, not removed, not expired. */
  active(chatId: number, now = Date.now()): BoostRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM boosts WHERE chat_id = ? AND removed_at IS NULL
         AND added_at IS NOT NULL AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY added_at`,
      )
      .all(chatId, now) as unknown as Row[];
    return rows.map(toRecord);
  }

  /** Who holds the group's active boosts, most boosts first. */
  boosters(chatId: number, now = Date.now()): Booster[] {
    const byUser = new Map<string, Booster>();
    for (const boost of this.active(chatId, now)) {
      const key = boost.userId === undefined ? "?" : String(boost.userId);
      const entry = byUser.get(key) ?? {
        ...(boost.userId !== undefined && { userId: boost.userId }),
        ...(boost.username !== undefined && { username: boost.username }),
        boosts: 0,
      };
      entry.boosts += 1;
      byUser.set(key, entry);
    }
    return [...byUser.values()].sort((a, b) => b.boosts - a.boosts);
  }
}

function toRecord(row: Row): BoostRecord {
  return {
    chatId: row.chat_id,
    boostId: row.boost_id,
    ...(row.user_id !== null && { userId: row.user_id }),
    ...(row.username !== null && { username: row.username }),
    source: row.source as BoostSource,
    ...(row.added_at !== null && { addedAt: row.added_at }),
    ...(row.expires_at !== null && { expiresAt: row.expires_at }),
    ...(row.removed_at !== null && { removedAt: row.removed_at }),
  };
}
