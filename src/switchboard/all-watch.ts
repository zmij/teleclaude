import type { DatabaseSync } from "node:sqlite";
import type { AllWatchReport } from "../shared/protocol.js";

/**
 * The group watch (docs/design/fan-out.md#the-group-watch): the groups where
 * the owner's `@all` fans out, per bot; off unless set. The config's
 * `watch: all:` names some; the owner's `all_watch` changes them, kept here
 * in the bot's store, one row per group it changed: on (watched) or off (a
 * configured group the owner stopped watching). A change that matches the
 * config is dropped, so the config decides again.
 */

/** What the owner can do when the bot can't read a watched group's messages. */
export const ALL_WATCH_UNREADABLE_FIX =
  "For every @all of yours there to fan out, make the bot an administrator in the group, or " +
  "turn its privacy mode off in @BotFather (/setprivacy, Disable).";

/** Schema 55: the owner's changes to the group watch, one row per group. */
export const ALL_WATCH_SCHEMA = `
  CREATE TABLE IF NOT EXISTS all_watches (
    chat_id    INTEGER PRIMARY KEY,
    watched    INTEGER NOT NULL,    -- 1 on, 0 off (a configured group turned off)
    updated_at INTEGER NOT NULL     -- ms since epoch
  );
`;

/** One group's change: watched or not, whatever the config says. */
export interface AllWatchChange {
  chatId: number;
  watched: boolean;
}

/** Where the owner's changes are kept: the store, or memory (tests, a switchboard without one). */
export interface AllWatchKeeper {
  /** The changes, in the order they were made. */
  list(): AllWatchChange[];
  set(chatId: number, watched: boolean): void;
  delete(chatId: number): void;
}

export class AllWatchStore implements AllWatchKeeper {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  list(): AllWatchChange[] {
    const rows = this.#db
      .prepare("SELECT chat_id, watched FROM all_watches ORDER BY updated_at, chat_id")
      .all() as { chat_id: number; watched: number }[];
    return rows.map((row) => ({ chatId: row.chat_id, watched: row.watched === 1 }));
  }

  set(chatId: number, watched: boolean): void {
    this.#db
      .prepare(
        `INSERT INTO all_watches (chat_id, watched, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (chat_id) DO UPDATE SET watched = excluded.watched, updated_at = excluded.updated_at`,
      )
      .run(chatId, watched ? 1 : 0, this.#now());
  }

  delete(chatId: number): void {
    this.#db.prepare("DELETE FROM all_watches WHERE chat_id = ?").run(chatId);
  }
}

/** The keeper in memory. */
export class MemoryAllWatches implements AllWatchKeeper {
  readonly #changes = new Map<number, boolean>();

  list(): AllWatchChange[] {
    return [...this.#changes].map(([chatId, watched]) => ({ chatId, watched }));
  }

  set(chatId: number, watched: boolean): void {
    this.#changes.delete(chatId);
    this.#changes.set(chatId, watched);
  }

  delete(chatId: number): void {
    this.#changes.delete(chatId);
  }
}

/**
 * The group watch in force: the config's groups and the owner's changes.
 * Pure, so the server and its tests read it the same way.
 */
export class AllWatch {
  #config: ReadonlySet<number>;
  readonly #keeper: AllWatchKeeper;

  constructor(config: readonly number[], keeper: AllWatchKeeper) {
    this.#config = new Set(config);
    this.#keeper = keeper;
  }

  /** The groups the config watches, as the switchboard has it now. */
  configured(): number[] {
    return [...this.#config];
  }

  /** The owner's changes, each a group where they differ from the config. */
  changes(): AllWatchChange[] {
    return this.#keeper.list();
  }

  /**
   * The config was written with the owner's changes (`settings save`): it
   * becomes the config in force, and the changes it now holds are dropped,
   * so the config alone decides (what is watched doesn't change).
   */
  adoptConfig(config: readonly number[]): void {
    this.#config = new Set(config);
    for (const change of this.#keeper.list()) {
      if (this.#config.has(change.chatId) === change.watched) {
        this.#keeper.delete(change.chatId);
      }
    }
  }

  /** Whether the owner's `@all` fans out in this group. */
  watches(chatId: number): boolean {
    const change = this.#keeper.list().find((entry) => entry.chatId === chatId);
    return change !== undefined ? change.watched : this.#config.has(chatId);
  }

  /** Turns the group watch on or off in a group: kept only where it differs from the config. */
  set(chatId: number, watched: boolean): void {
    if (this.#config.has(chatId) === watched) {
      this.#keeper.delete(chatId);
    } else {
      this.#keeper.set(chatId, watched);
    }
  }

  /** The groups watched (config first, then the owner's), and the configured ones turned off. */
  report(title: (chatId: number) => string | undefined = () => undefined): AllWatchReport {
    const changes = new Map(this.#keeper.list().map((entry) => [entry.chatId, entry.watched]));
    const entry = (chatId: number, source: "config" | "tool") => {
      const name = title(chatId);
      return { chatId, source, ...(name !== undefined && { title: name }) };
    };
    const watched = [
      ...[...this.#config]
        .filter((chatId) => changes.get(chatId) !== false)
        .map((chatId) => entry(chatId, "config")),
      ...[...changes]
        .filter(([chatId, on]) => on && !this.#config.has(chatId))
        .map(([chatId]) => entry(chatId, "tool")),
    ];
    const off = [...this.#config]
      .filter((chatId) => changes.get(chatId) === false)
      .map((chatId) => entry(chatId, "config"));
    return { watched, off };
  }
}
