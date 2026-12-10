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

/**
 * The runtime settings of the attached session (schema 20): what it changed
 * while attached (watched hashtags, delegation, widget handlers), as the
 * plugin keeps them, so they come back when the session resumes its
 * attachment after a restart. Only the latest attachment can resume, so only
 * its session's settings are kept: another session attaching clears the rest,
 * and a deliberate detach clears the session's own.
 */
export const SESSION_SETTINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS session_settings (
    session_id TEXT    PRIMARY KEY,
    settings   TEXT    NOT NULL,     -- JSON object, opaque to the sidecar
    updated_at INTEGER NOT NULL
  );
`;

/**
 * Names from before the shared route vocabulary (schema 25 and earlier), as
 * the plugin stored them in a session's settings, and their new names.
 */
const RENAMED_DELEGATION_MODES: Record<string, string> = {
  agent: "delegate",
  "agent+triage": "delegate+triage",
};
const RENAMED_WIDGET_HANDLERS: Record<string, string> = {
  session: "agent",
  off: "agent",
  agent: "delegate",
  triage: "triage",
};
const RENAMED_TAG_TARGETS: Record<string, string> = {
  session: "agent",
  agent: "delegate",
  triage: "triage",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A session's stored settings (the plugin's entry for the bot: delegation,
 * widgetHandlers, tagOverrides) with the old route names replaced by the
 * shared vocabulary: delegation modes agent → delegate, agent+triage →
 * delegate+triage; a widget handler's `mode` (session, triage, agent) becomes
 * its `route` (agent, triage, delegate); a tag change's `to` (session, triage,
 * agent) becomes its `route` (agent, triage, delegate). Anything else is kept
 * as it is; text that is not a JSON object comes back unchanged.
 */
export function renameRouteSettings(text: string): string {
  let settings: unknown;
  try {
    settings = JSON.parse(text);
  } catch {
    return text;
  }
  if (!isRecord(settings)) {
    return text;
  }
  const delegation = settings.delegation;
  if (isRecord(delegation) && typeof delegation.mode === "string") {
    delegation.mode = RENAMED_DELEGATION_MODES[delegation.mode] ?? delegation.mode;
  }
  const handlers = settings.widgetHandlers;
  if (isRecord(handlers)) {
    for (const handler of Object.values(handlers)) {
      if (isRecord(handler) && typeof handler.mode === "string" && handler.route === undefined) {
        handler.route = RENAMED_WIDGET_HANDLERS[handler.mode] ?? handler.mode;
        delete handler.mode;
      }
    }
  }
  const overrides = settings.tagOverrides;
  if (Array.isArray(overrides)) {
    for (const override of overrides) {
      const watch = isRecord(override) ? override.watch : undefined;
      if (isRecord(watch) && typeof watch.to === "string" && watch.route === undefined) {
        watch.route = RENAMED_TAG_TARGETS[watch.to] ?? watch.to;
        delete watch.to;
      }
    }
  }
  return JSON.stringify(settings);
}

/** 25 → 26: rewrites every stored session's settings with the shared route names. */
export function upgradeSessionSettings(db: DatabaseSync): void {
  const rows = db.prepare("SELECT session_id, settings FROM session_settings").all() as {
    session_id: string;
    settings: string;
  }[];
  const update = db.prepare("UPDATE session_settings SET settings = ? WHERE session_id = ?");
  for (const row of rows) {
    const renamed = renameRouteSettings(row.settings);
    if (renamed !== row.settings) {
      update.run(renamed, row.session_id);
    }
  }
}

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
  readonly #saveSettings;
  readonly #settings;
  readonly #clearSettings;
  readonly #clearOthersSettings;
  readonly #label;

  constructor(db: DatabaseSync) {
    this.#label = db.prepare("SELECT label FROM sessions WHERE session_id = ?");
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
    this.#saveSettings = db.prepare(`
      INSERT INTO session_settings (session_id, settings, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (session_id) DO UPDATE SET
        settings = excluded.settings, updated_at = excluded.updated_at
    `);
    this.#settings = db.prepare("SELECT settings FROM session_settings WHERE session_id = ?");
    this.#clearSettings = db.prepare("DELETE FROM session_settings WHERE session_id = ?");
    this.#clearOthersSettings = db.prepare("DELETE FROM session_settings WHERE session_id != ?");
  }

  /**
   * A session attached: its row opens (again), and any other open row ends
   * `taken-over` (a takeover) or `dropped` (left open by a sidecar that died).
   * No other session can resume after this, so their settings go.
   */
  attached(sessionId: string, label: string, takenOverFrom?: string, at = Date.now()): void {
    if (takenOverFrom !== undefined && takenOverFrom !== sessionId) {
      this.#end.run("taken-over", at, takenOverFrom);
    }
    this.#endOpen.run("dropped", at);
    this.#upsert.run(sessionId, label, at);
    this.#prune.run(KEPT_SESSIONS);
    this.#clearOthersSettings.run(sessionId);
  }

  /**
   * A session's attachment ended (only an open one; a later end never rewrites
   * it). Its settings are kept only if it dropped, for it to resume them.
   */
  ended(sessionId: string, end: SessionEnd, at = Date.now()): void {
    this.#end.run(end, at, sessionId);
    if (end !== "dropped") {
      this.#clearSettings.run(sessionId);
    }
  }

  /** Records the session's runtime settings (a JSON object), replacing what it had. */
  saveSettings(sessionId: string, settings: string, at = Date.now()): void {
    this.#saveSettings.run(sessionId, settings, at);
  }

  /** The session's recorded runtime settings (JSON), if any. */
  settings(sessionId: string): string | undefined {
    const row = this.#settings.get(sessionId) as { settings: string } | undefined;
    return row?.settings;
  }

  /** The label a session last attached with, if it ever attached. */
  label(sessionId: string): string | undefined {
    const row = this.#label.get(sessionId) as { label: string } | undefined;
    return row?.label;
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
