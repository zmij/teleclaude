import type { DatabaseSync } from "node:sqlite";

/**
 * Schema 31 (kept for upgrading older stores in order; schema 50 drops what
 * GitHub kept here, see WATCH_DROPPED_SCHEMA): what the watches (`watch:`) last saw, so a restart neither
 * floods old events nor misses what happened while the switchboard was down,
 * and the events that came while no session was attached to take them.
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
    dropped      INTEGER NOT NULL DEFAULT 0,  -- queued events dropped for a full queue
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
  -- Events for a session that came while none was attached, handed over on attach.
  CREATE TABLE IF NOT EXISTS watch_queue (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    source     TEXT NOT NULL,
    target     TEXT NOT NULL,
    event      TEXT NOT NULL,       -- the event as JSON
    queued_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS watch_queue_target ON watch_queue (source, target, id);
`;

/**
 * Schema 50: the core keeps only the queue of events for the next session and,
 * per source and target, how many it dropped for a full queue. What a source
 * last saw is the source's own (the GitHub extension's storage).
 */
export const WATCH_DROPPED_SCHEMA = `
  CREATE TABLE IF NOT EXISTS watch_dropped (
    source   TEXT NOT NULL,
    target   TEXT NOT NULL,
    dropped  INTEGER NOT NULL,
    PRIMARY KEY (source, target)
  );
`;

/** A queued event, as stored. */
export interface QueuedWatchEvent {
  id: number;
  target: string;
  /** The event as JSON. */
  event: string;
}

export class WatchStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /**
   * Queues an event for the next session, then drops the oldest beyond `cap`
   * for this target, counting them. Returns how many were dropped.
   */
  enqueue(source: string, target: string, event: string, queuedAt: number, cap: number): number {
    this.#db
      .prepare("INSERT INTO watch_queue (source, target, event, queued_at) VALUES (?, ?, ?, ?)")
      .run(source, target, event, queuedAt);
    const { changes } = this.#db
      .prepare(
        `DELETE FROM watch_queue WHERE source = ? AND target = ? AND id NOT IN (
           SELECT id FROM watch_queue WHERE source = ? AND target = ? ORDER BY id DESC LIMIT ?)`,
      )
      .run(source, target, source, target, cap);
    const dropped = Number(changes);
    if (dropped > 0) {
      this.#db
        .prepare(
          `INSERT INTO watch_dropped (source, target, dropped) VALUES (?, ?, ?)
           ON CONFLICT (source, target) DO UPDATE SET dropped = dropped + excluded.dropped`,
        )
        .run(source, target, dropped);
    }
    return dropped;
  }

  /** The queued events, oldest first. */
  queued(source: string): QueuedWatchEvent[] {
    return this.#db
      .prepare("SELECT id, target, event FROM watch_queue WHERE source = ? ORDER BY id")
      .all(source) as unknown as QueuedWatchEvent[];
  }

  /** Removes queued events once handed over (or no longer wanted). */
  unqueue(ids: readonly number[]): void {
    const remove = this.#db.prepare("DELETE FROM watch_queue WHERE id = ?");
    for (const id of ids) {
      remove.run(id);
    }
  }

  /** Per target: events queued now, and how many were ever dropped for a full queue. */
  queueCounts(source: string): Map<string, { queued: number; dropped: number }> {
    const counts = new Map<string, { queued: number; dropped: number }>();
    const queued = this.#db
      .prepare("SELECT target, COUNT(*) AS n FROM watch_queue WHERE source = ? GROUP BY target")
      .all(source) as { target: string; n: number }[];
    for (const { target, n } of queued) {
      counts.set(target, { queued: n, dropped: 0 });
    }
    const dropped = this.#db
      .prepare("SELECT target, dropped FROM watch_dropped WHERE source = ? AND dropped > 0")
      .all(source) as { target: string; dropped: number }[];
    for (const { target, dropped: n } of dropped) {
      counts.set(target, { queued: counts.get(target)?.queued ?? 0, dropped: n });
    }
    return counts;
  }
}
