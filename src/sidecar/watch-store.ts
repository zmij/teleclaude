import type { DatabaseSync } from "node:sqlite";

/**
 * Schema 30: what the watches (`watch:`) last saw, so a restart neither
 * floods old events nor misses what happened while the sidecar was down.
 *
 * Kept generic for later sources: `source` is the kind (github), `target`
 * what it follows (owner/name), `item` one thing in it (an issue or PR number).
 */
export const WATCH_SCHEMA = `
  CREATE TABLE IF NOT EXISTS watch_cursors (
    source       TEXT NOT NULL,
    target       TEXT NOT NULL,
    since        TEXT,              -- the source's own cursor (GitHub: an updated_at time)
    url          TEXT,              -- the last request, and its ETag for a conditional repeat
    etag         TEXT,
    baseline_at  INTEGER NOT NULL,  -- ms since epoch: the first look; older items are not news
    polled_at    INTEGER,           -- the last successful poll
    PRIMARY KEY (source, target)
  );
  CREATE TABLE IF NOT EXISTS watch_items (
    source      TEXT NOT NULL,
    target      TEXT NOT NULL,
    item        TEXT NOT NULL,
    state       TEXT NOT NULL,      -- GitHub: open, closed or merged
    updated_at  INTEGER NOT NULL,   -- ms since epoch, as the source reports it
    PRIMARY KEY (source, target, item)
  );
`;

export interface WatchCursor {
  since?: string;
  url?: string;
  etag?: string;
  baselineAt: number;
  polledAt?: number;
}

interface CursorRow {
  since: string | null;
  url: string | null;
  etag: string | null;
  baseline_at: number;
  polled_at: number | null;
}

/** Items kept per target: the most recently updated ones; older ones are forgotten. */
export const MAX_WATCH_ITEMS = 5000;

export class WatchStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  cursor(source: string, target: string): WatchCursor | undefined {
    const row = this.#db
      .prepare(
        "SELECT since, url, etag, baseline_at, polled_at FROM watch_cursors WHERE source = ? AND target = ?",
      )
      .get(source, target) as CursorRow | undefined;
    if (row === undefined) {
      return undefined;
    }
    return {
      ...(row.since !== null && { since: row.since }),
      ...(row.url !== null && { url: row.url }),
      ...(row.etag !== null && { etag: row.etag }),
      baselineAt: row.baseline_at,
      ...(row.polled_at !== null && { polledAt: row.polled_at }),
    };
  }

  setCursor(source: string, target: string, cursor: WatchCursor): void {
    this.#db
      .prepare(
        `INSERT INTO watch_cursors (source, target, since, url, etag, baseline_at, polled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (source, target) DO UPDATE SET since = excluded.since, url = excluded.url,
           etag = excluded.etag, baseline_at = excluded.baseline_at, polled_at = excluded.polled_at`,
      )
      .run(
        source,
        target,
        cursor.since ?? null,
        cursor.url ?? null,
        cursor.etag ?? null,
        cursor.baselineAt,
        cursor.polledAt ?? null,
      );
  }

  /** The states last seen of these items (absent: never seen). */
  states(source: string, target: string, items: readonly string[]): Map<string, string> {
    const states = new Map<string, string>();
    const get = this.#db.prepare(
      "SELECT state FROM watch_items WHERE source = ? AND target = ? AND item = ?",
    );
    for (const item of items) {
      const row = get.get(source, target, item) as { state: string } | undefined;
      if (row !== undefined) {
        states.set(item, row.state);
      }
    }
    return states;
  }

  /** Records items' states, then forgets the oldest beyond MAX_WATCH_ITEMS. */
  setStates(
    source: string,
    target: string,
    items: readonly { item: string; state: string; updatedAt: number }[],
  ): void {
    if (items.length === 0) {
      return;
    }
    const put = this.#db.prepare(
      `INSERT INTO watch_items (source, target, item, state, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (source, target, item) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
    );
    for (const { item, state, updatedAt } of items) {
      put.run(source, target, item, state, updatedAt);
    }
    this.#db
      .prepare(
        `DELETE FROM watch_items WHERE source = ? AND target = ? AND item NOT IN (
           SELECT item FROM watch_items WHERE source = ? AND target = ?
           ORDER BY updated_at DESC LIMIT ?)`,
      )
      .run(source, target, source, target, MAX_WATCH_ITEMS);
  }

  /** Forgets targets no longer watched. */
  forgetOthers(source: string, targets: readonly string[]): void {
    const keep = new Set(targets);
    const rows = this.#db
      .prepare("SELECT target FROM watch_cursors WHERE source = ?")
      .all(source) as { target: string }[];
    for (const { target } of rows) {
      if (!keep.has(target)) {
        this.#db
          .prepare("DELETE FROM watch_cursors WHERE source = ? AND target = ?")
          .run(source, target);
        this.#db
          .prepare("DELETE FROM watch_items WHERE source = ? AND target = ?")
          .run(source, target);
      }
    }
  }
}
