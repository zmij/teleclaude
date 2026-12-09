import { DatabaseSync } from "node:sqlite";

/**
 * The sessions attached to the bot (schema 18): who, when, and how each
 * attachment ended, so a session whose connection dropped (its process
 * restarted, or the sidecar stopped) can attach again by itself.
 *
 * A row is open (`ended` NULL) while its session is attached. A deliberate
 * detach ends it `disconnected`, another session attaching ends it
 * `taken-over`, and a closed bridge connection or a stopped sidecar ends it
 * `dropped`. Only a `dropped` attachment that is still the latest one may be
 * resumed; there is no time limit, and any other session can always take over.
 */
export const SESSIONS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS sessions (
    session_id  TEXT    PRIMARY KEY,
    label       TEXT    NOT NULL,
    attached_at INTEGER NOT NULL,
    ended       TEXT,                 -- NULL while attached; disconnected, taken-over, dropped
    ended_at    INTEGER
  );
  CREATE INDEX IF NOT EXISTS sessions_by_attached ON sessions (attached_at);
`;

/** How an attachment ended. */
export type SessionEnd = "disconnected" | "taken-over" | "dropped";

export interface SessionRecord {
  sessionId: string;
  label: string;
  attachedAt: number;
  ended?: SessionEnd;
  endedAt?: number;
}

/** Rows kept: the latest attachments, the older ones pruned on each attach. */
const KEPT_SESSIONS = 50;

interface SessionRow {
  session_id: string;
  label: string;
  attached_at: number;
  ended: string | null;
  ended_at: number | null;
}

function toRecord(row: SessionRow): SessionRecord {
  return {
    sessionId: row.session_id,
    label: row.label,
    attachedAt: row.attached_at,
    ...(row.ended !== null && { ended: row.ended as SessionEnd }),
    ...(row.ended_at !== null && { endedAt: row.ended_at }),
  };
}

const LATEST = `SELECT session_id, label, attached_at, ended, ended_at FROM sessions
                ORDER BY attached_at DESC, rowid DESC LIMIT 1`;

/** Whether the latest attachment is this session's, and it dropped (so it may resume). */
export function isResumable(latest: SessionRecord | undefined, sessionId: string): boolean {
  return latest !== undefined && latest.sessionId === sessionId && latest.ended === "dropped";
}

export class SessionStore {
  readonly #upsert;
  readonly #end;
  readonly #endOpen;
  readonly #latest;
  readonly #prune;

  constructor(db: DatabaseSync) {
    this.#upsert = db.prepare(`
      INSERT INTO sessions (session_id, label, attached_at, ended, ended_at)
      VALUES (?, ?, ?, NULL, NULL)
      ON CONFLICT (session_id) DO UPDATE SET
        label = excluded.label, attached_at = excluded.attached_at, ended = NULL, ended_at = NULL
    `);
    this.#end = db.prepare(
      "UPDATE sessions SET ended = ?, ended_at = ? WHERE session_id = ? AND ended IS NULL",
    );
    this.#endOpen = db.prepare("UPDATE sessions SET ended = ?, ended_at = ? WHERE ended IS NULL");
    this.#latest = db.prepare(LATEST);
    this.#prune = db.prepare(`
      DELETE FROM sessions WHERE session_id NOT IN
        (SELECT session_id FROM sessions ORDER BY attached_at DESC, rowid DESC LIMIT ?)
    `);
  }

  /**
   * A session attached: its row opens (again), and any other open row ends
   * `taken-over` (a takeover) or `dropped` (left open by a sidecar that died).
   */
  attached(sessionId: string, label: string, takenOverFrom?: string, at = Date.now()): void {
    if (takenOverFrom !== undefined && takenOverFrom !== sessionId) {
      this.#end.run("taken-over", at, takenOverFrom);
    }
    this.#endOpen.run("dropped", at);
    this.#upsert.run(sessionId, label, at);
    this.#prune.run(KEPT_SESSIONS);
  }

  /** A session's attachment ended (only an open one; a later end never rewrites it). */
  ended(sessionId: string, end: SessionEnd, at = Date.now()): void {
    this.#end.run(end, at, sessionId);
  }

  /** Ends whatever is still open as `dropped`: on start-up, after a sidecar that died. */
  dropOpen(at = Date.now()): void {
    this.#endOpen.run("dropped", at);
  }

  /** The latest attachment, if any session ever attached. */
  latest(): SessionRecord | undefined {
    const row = this.#latest.get() as SessionRow | undefined;
    return row === undefined ? undefined : toRecord(row);
  }

  /** Whether this session may attach again by itself (see {@link isResumable}). */
  resumable(sessionId: string): boolean {
    return isResumable(this.latest(), sessionId);
  }
}

/**
 * Reads a bot's store, read-only and without its sidecar, for whether this
 * session's attachment dropped and is still the latest. A missing store, or
 * one from before schema 18, has nothing to resume.
 */
export function readResumable(file: string, sessionId: string): SessionRecord | undefined {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(file, { readOnly: true });
  } catch {
    return undefined;
  }
  try {
    db.exec("PRAGMA busy_timeout = 2000");
    const table = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'")
      .get();
    if (table === undefined) {
      return undefined;
    }
    const row = db.prepare(LATEST).get() as SessionRow | undefined;
    const latest = row === undefined ? undefined : toRecord(row);
    return isResumable(latest, sessionId) ? latest : undefined;
  } finally {
    db.close();
  }
}
