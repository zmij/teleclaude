import type { DatabaseSync, StatementSync } from "node:sqlite";

/**
 * Schema 35: the sticker sets the bot created (#163). Telegram has no call to
 * list a bot's sets, so the bot remembers their names; the stickers
 * themselves stay with Telegram.
 */
export const STICKER_SETS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS sticker_sets (
    name        TEXT PRIMARY KEY,   -- the full name, <name>_by_<bot>
    title       TEXT NOT NULL,
    owner_id    INTEGER NOT NULL,   -- the user Telegram ties the set to
    created_at  INTEGER NOT NULL    -- ms since epoch
  );
`;

export interface StoredStickerSet {
  name: string;
  title: string;
  ownerId: number;
  createdAt: number;
}

interface Row {
  name: string;
  title: string;
  owner_id: number;
  created_at: number;
}

export class StickerSetStore {
  readonly #upsert: StatementSync;
  readonly #title: StatementSync;
  readonly #delete: StatementSync;
  readonly #all: StatementSync;
  readonly #get: StatementSync;

  constructor(db: DatabaseSync) {
    this.#upsert = db.prepare(
      `INSERT INTO sticker_sets (name, title, owner_id, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET title = excluded.title, owner_id = excluded.owner_id`,
    );
    this.#title = db.prepare("UPDATE sticker_sets SET title = ? WHERE name = ?");
    this.#delete = db.prepare("DELETE FROM sticker_sets WHERE name = ?");
    this.#all = db.prepare("SELECT * FROM sticker_sets ORDER BY created_at, name");
    this.#get = db.prepare("SELECT * FROM sticker_sets WHERE name = ?");
  }

  add(set: StoredStickerSet): void {
    this.#upsert.run(set.name, set.title, set.ownerId, set.createdAt);
  }

  setTitle(name: string, title: string): void {
    this.#title.run(title, name);
  }

  remove(name: string): void {
    this.#delete.run(name);
  }

  get(name: string): StoredStickerSet | undefined {
    const row = this.#get.get(name) as Row | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  all(): StoredStickerSet[] {
    return (this.#all.all() as unknown as Row[]).map(fromRow);
  }
}

function fromRow(row: Row): StoredStickerSet {
  return { name: row.name, title: row.title, ownerId: row.owner_id, createdAt: row.created_at };
}
