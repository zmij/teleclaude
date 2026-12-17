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

/**
 * Schema 40: stickers code commands stashed for inline answers (#184). Each
 * is a sticker file Telegram already has, kept by its file id under an opaque
 * id the command holds; the file id never reaches the command.
 */
export const STICKER_STASH_SCHEMA = `
  CREATE TABLE IF NOT EXISTS sticker_stash (
    id          TEXT PRIMARY KEY,   -- opaque, random
    command     TEXT NOT NULL,      -- the code command that stashed it
    file_id     TEXT NOT NULL,      -- Telegram's file id of the sticker (or photo)
    format      TEXT NOT NULL,      -- static or video (stickers), or photo
    created_at  INTEGER NOT NULL    -- ms since epoch
  );
  CREATE INDEX IF NOT EXISTS sticker_stash_command ON sticker_stash (command, created_at);
`;

/** A stashed sticker's format (static or video), or `photo` for a stashed photo. */
export type StashFormat = "static" | "video" | "photo";

export interface StashedSticker {
  id: string;
  command: string;
  fileId: string;
  format: StashFormat;
  createdAt: number;
}

interface StashRow {
  id: string;
  command: string;
  file_id: string;
  format: string;
  created_at: number;
}

export class StickerStashStore {
  readonly #add: StatementSync;
  readonly #get: StatementSync;
  readonly #drop: StatementSync;
  readonly #list: StatementSync;
  readonly #count: StatementSync;

  constructor(db: DatabaseSync) {
    this.#add = db.prepare(
      "INSERT INTO sticker_stash (id, command, file_id, format, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    this.#get = db.prepare("SELECT * FROM sticker_stash WHERE command = ? AND id = ?");
    this.#drop = db.prepare("DELETE FROM sticker_stash WHERE command = ? AND id = ?");
    this.#list = db.prepare(
      "SELECT * FROM sticker_stash WHERE command = ? ORDER BY created_at, rowid",
    );
    this.#count = db.prepare("SELECT count(*) AS n FROM sticker_stash WHERE command = ?");
  }

  add(sticker: StashedSticker): void {
    this.#add.run(sticker.id, sticker.command, sticker.fileId, sticker.format, sticker.createdAt);
  }

  get(command: string, id: string): StashedSticker | undefined {
    const row = this.#get.get(command, id) as StashRow | undefined;
    return row === undefined ? undefined : stashFromRow(row);
  }

  /** Drops a stashed sticker; false when the command had none by that id. */
  drop(command: string, id: string): boolean {
    return Number(this.#drop.run(command, id).changes) > 0;
  }

  list(command: string): StashedSticker[] {
    return (this.#list.all(command) as unknown as StashRow[]).map(stashFromRow);
  }

  count(command: string): number {
    return Number((this.#count.get(command) as { n: number }).n);
  }
}

function stashFromRow(row: StashRow): StashedSticker {
  return {
    id: row.id,
    command: row.command,
    fileId: row.file_id,
    format: row.format === "video" || row.format === "photo" ? row.format : "static",
    createdAt: row.created_at,
  };
}
