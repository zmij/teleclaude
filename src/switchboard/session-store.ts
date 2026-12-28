import { DatabaseSync } from "node:sqlite";
import { parseStoredFacts, type SessionFacts } from "../shared/session-facts.js";
import { parseWorkAttribution, type WorkAttribution } from "../shared/session-trust.js";

/**
 * The sessions attached to the bot (schema 18): who, when, and how each
 * attachment ended, so a session whose connection dropped (its process
 * restarted, or the switchboard stopped) can attach again by itself.
 *
 * A row is open (`ended` NULL) while its session is attached. A deliberate
 * detach ends it `disconnected`, another session attaching ends it
 * `taken-over`, and a closed bridge connection or a stopped switchboard ends it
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
 * and a deliberate detach clears the session's own. Schema 42 moved them to
 * `identity_settings` and dropped this table; it is only created on the way
 * up from an older store.
 */
export const SESSION_SETTINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS session_settings (
    session_id TEXT    PRIMARY KEY,
    settings   TEXT    NOT NULL,     -- JSON object, opaque to the switchboard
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

/**
 * Session identities (schema 42, #225): the id the switchboard gave each harness
 * when it first attached, and what the harness last said about itself. The
 * id is what a session holds things under (its settings below; topics,
 * bindings and watches in later steps), so a harness that comes back with it
 * after a restart or `/clear` is the same session. Names need not be unique.
 */
export const SESSION_IDENTITIES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS session_identities (
    id           TEXT    PRIMARY KEY,  -- UUIDv7
    name         TEXT    NOT NULL,
    project      TEXT,
    host         TEXT,
    os_user      TEXT,
    role         TEXT,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    named_at     INTEGER,             -- set when the session was named on purpose (schema 45)
    front_desk_at INTEGER,            -- the owner's latest /frontdesk chose it (schema 46)
    roles        TEXT,                -- JSON array of the roles set for it; NULL: none (schema 47)
    roles_by_command INTEGER          -- 1: set by a person's command, not at launch (schema 47)
  );
`;

/**
 * 44 → 45: identities named on purpose (#231). A name set with
 * `/teleclaude name`, the session_name tool, or by the owner in Telegram is
 * kept: what the harness says about itself on attach no longer replaces it.
 */
export function upgradeIdentityNames(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(session_identities)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "named_at")) {
    db.exec("ALTER TABLE session_identities ADD COLUMN named_at INTEGER");
  }
}

/**
 * 45 → 46: the owner's `/frontdesk` choice survives a switchboard restart. The
 * identity the owner last made the front desk is marked; it gets the role
 * back when it attaches again by itself (see SwitchboardServer).
 */
export function upgradeFrontDeskChoice(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(session_identities)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "front_desk_at")) {
    db.exec("ALTER TABLE session_identities ADD COLUMN front_desk_at INTEGER");
  }
}

/**
 * 46 → 47: roles (docs/design/roles.md, #255). A session's roles on this bot
 * are kept with its identity, and whether a person's command set them (one
 * wins over roles given at launch, `--role`). The front-desk capability
 * recorded before (`frontDesk` in a session's settings) is not carried over:
 * nothing reads it any more.
 */
export function upgradeRoles(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(session_identities)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "roles")) {
    db.exec("ALTER TABLE session_identities ADD COLUMN roles TEXT");
    db.exec("ALTER TABLE session_identities ADD COLUMN roles_by_command INTEGER");
  }
}

/**
 * 47 → 48: the owner's lead choice for each `one-active` role other than the
 * front desk (`/role lead <role>`, routing by role): the identity that takes
 * the role's work when the one taking it now goes, and after a restart.
 */
export const ROLE_LEADS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS role_leads (
    role       TEXT    PRIMARY KEY,
    identity   TEXT    NOT NULL,      -- session_identities.id
    chosen_at  INTEGER NOT NULL
  );
`;

/**
 * 52 → 53: the role conditions (`require:`) the owner was warned an identity
 * doesn't meet, one row each (its key: role, kind and condition), so the
 * warning isn't repeated after a restart: only when it changes. A condition
 * met again is dropped, so not meeting it later is told again.
 */
export const ROLE_WARNINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS role_warnings (
    identity   TEXT    NOT NULL,      -- session_identities.id
    warning    TEXT    NOT NULL,      -- role, kind and condition
    warned_at  INTEGER NOT NULL,
    PRIMARY KEY (identity, warning)
  );
`;

/**
 * 48 → 49: the roles some attached session ever held (#261, answer 3): the
 * evidence that a role had holders. A role nobody ever held has its work
 * taken by a stand-in; a role that had holders, none available now, has it
 * kept for the owner to hand over or discard.
 */
export const ROLES_HELD_SCHEMA = `
  CREATE TABLE IF NOT EXISTS roles_held (
    role      TEXT    PRIMARY KEY,
    first_at  INTEGER NOT NULL
  );
`;

/**
 * A session's runtime settings (schema 42; `session_settings` by harness
 * session id before): what it changed while attached (watched hashtags,
 * watched topics, delegation, widget handlers), as the plugin keeps them, so
 * they come back when the same session attaches again. Kept until the session
 * disconnects on purpose or forgets its identity.
 */
export const IDENTITY_SETTINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS identity_settings (
    identity   TEXT    PRIMARY KEY,   -- session_identities.id
    settings   TEXT    NOT NULL,      -- JSON object, opaque to the switchboard
    updated_at INTEGER NOT NULL
  );
`;

/**
 * What each session made (schema 43, #225): messages it sent and polls it
 * created, by `chat:message` or `poll:<id>`, with the identity it was attached
 * under. Replies, button presses, votes and reactions on them go back to that
 * session while it is attached (origin and reply routing), across switchboard
 * restarts. Pruned with the bot's message retention, and with the identity.
 */
export const MADE_BY_SCHEMA = `
  CREATE TABLE IF NOT EXISTS made_by (
    key      TEXT    PRIMARY KEY,  -- 'chat:message' or 'poll:<id>'
    identity TEXT    NOT NULL,     -- session_identities.id
    made_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS made_by_made_at ON made_by (made_at);
  CREATE INDEX IF NOT EXISTS made_by_identity ON made_by (identity);
`;

/**
 * Messages held for a detached session (schema 44, #225): the owner's
 * messages in a session's own topic while it is away, delivered when it
 * attaches again under the same identity. `message` is the message event
 * as JSON. Kept per identity up to MAX_HELD; dropped with the identity, and
 * with the bot's message retention.
 */
export const HELD_MESSAGES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS held_messages (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    identity TEXT    NOT NULL,     -- session_identities.id
    message  TEXT    NOT NULL,     -- the message event, JSON
    held_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS held_messages_identity ON held_messages (identity, id);
`;

/** Messages held per identity at most; the oldest go first. */
export const MAX_HELD = 100;

/** "proj (1a2b3c4d)", the label a session attached with, as a name: "proj". */
function nameOfLabel(label: string): string {
  return label.replace(/\s*\([0-9a-f]{6,}\)\s*$/i, "").trim() || label;
}

/**
 * 41 → 42: every recorded attachment gets an identity of its own (so the
 * session that left it can still resume it, and learns its id then), and the
 * settings kept by harness session id move to that identity.
 */
export function upgradeToIdentities(db: DatabaseSync, makeId: (at: number) => string): void {
  const columns = db.prepare("PRAGMA table_info(sessions)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "identity")) {
    db.exec("ALTER TABLE sessions ADD COLUMN identity TEXT");
  }
  const rows = db
    .prepare("SELECT session_id, label, attached_at FROM sessions WHERE identity IS NULL")
    .all() as { session_id: string; label: string; attached_at: number }[];
  const insert = db.prepare(`
    INSERT INTO session_identities (id, name, created_at, last_seen_at) VALUES (?, ?, ?, ?)
  `);
  const link = db.prepare("UPDATE sessions SET identity = ? WHERE session_id = ?");
  for (const row of rows) {
    const id = makeId(row.attached_at);
    insert.run(id, nameOfLabel(row.label), row.attached_at, row.attached_at);
    link.run(id, row.session_id);
  }
  const old = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_settings'")
    .get();
  if (old !== undefined) {
    db.exec(`
      INSERT OR REPLACE INTO identity_settings (identity, settings, updated_at)
        SELECT sessions.identity, session_settings.settings, session_settings.updated_at
        FROM session_settings JOIN sessions ON sessions.session_id = session_settings.session_id
        WHERE sessions.identity IS NOT NULL;
      DROP TABLE session_settings;
    `);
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
  /** The identity it attached under (schema 42 on). */
  identity?: string;
}

/** A session identity as stored. */
export interface SessionIdentity {
  id: string;
  name: string;
  project?: string;
  host?: string;
  user?: string;
  role?: string;
  /** Named on purpose (#231): the harness's own name no longer replaces it. */
  named?: true;
  /** When it was named on purpose (with `named`). */
  namedAt?: number;
  createdAt: number;
  lastSeenAt: number;
}

/** What an identity says about its session: where it runs, and its role. */
export type IdentityDetails = Pick<SessionIdentity, "project" | "host" | "user" | "role">;

/** What a harness presents and says about itself when it attaches. */
export interface IdentityClaim {
  /** The identity it stored, if any. */
  id?: string;
  name?: string;
  /**
   * When `name` was given explicitly to the run it comes from (the runner's `--name` or its
   * config's `name:`, at the runner's start): it replaces a name the identity was given on
   * purpose before then (docs/running-as-a-service.md).
   */
  nameGivenAt?: number;
  project?: string;
  host?: string;
  user?: string;
}

/**
 * The name an explicitly given name replaces an identity's with (`claim.name`), when the
 * identity was named on purpose before the run that gave it started; undefined otherwise.
 */
export function givenNameOver(
  identity: { name: string; namedAt?: number } | undefined,
  claim: Pick<IdentityClaim, "name" | "nameGivenAt"> | undefined,
): string | undefined {
  if (
    identity?.namedAt === undefined ||
    claim?.name === undefined ||
    claim.nameGivenAt === undefined ||
    identity.namedAt >= claim.nameGivenAt ||
    identity.name === claim.name
  ) {
    return undefined;
  }
  return claim.name;
}

/** An identity's roles as stored (#255): the set, and whether a person's command set it. */
export interface StoredRoles {
  roles: string[];
  byCommand: boolean;
}

interface RolesRow {
  roles: string;
  roles_by_command: number | null;
}

function toRoles(row: RolesRow): StoredRoles {
  let roles: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.roles);
    if (Array.isArray(parsed)) {
      roles = parsed.filter((role): role is string => typeof role === "string");
    }
  } catch {
    roles = [];
  }
  return { roles, byCommand: row.roles_by_command === 1 };
}

/** Rows kept: the latest attachments, the older ones pruned on each attach. */
const KEPT_SESSIONS = 50;

interface SessionRow {
  session_id: string;
  label: string;
  attached_at: number;
  ended: string | null;
  ended_at: number | null;
  identity?: string | null;
}

function toRecord(row: SessionRow): SessionRecord {
  return {
    sessionId: row.session_id,
    label: row.label,
    attachedAt: row.attached_at,
    ...(row.ended !== null && { ended: row.ended as SessionEnd }),
    ...(row.ended_at !== null && { endedAt: row.ended_at }),
    ...(typeof row.identity === "string" && { identity: row.identity }),
  };
}

interface IdentityRow {
  id: string;
  name: string;
  project: string | null;
  host: string | null;
  os_user: string | null;
  role: string | null;
  created_at: number;
  last_seen_at: number;
  named_at?: number | null;
}

function toIdentity(row: IdentityRow): SessionIdentity {
  return {
    id: row.id,
    name: row.name,
    ...(row.project !== null && { project: row.project }),
    ...(row.host !== null && { host: row.host }),
    ...(row.os_user !== null && { user: row.os_user }),
    ...(row.role !== null && { role: row.role }),
    ...(typeof row.named_at === "number" && { named: true as const, namedAt: row.named_at }),
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

const LATEST_COLUMNS = "session_id, label, attached_at, ended, ended_at";
const latestQuery = (withIdentity: boolean) =>
  `SELECT ${LATEST_COLUMNS}${withIdentity ? ", identity" : ""} FROM sessions
   ORDER BY attached_at DESC, rowid DESC LIMIT 1`;
/**
 * A session's own latest attachment: by its harness session id, or (schema 42
 * on) by its identity. Several sessions attach side by side (#225), so another
 * session's later attachment no longer stands in the way of a resume.
 */
const ownLatestQuery = (withIdentity: boolean) =>
  `SELECT ${LATEST_COLUMNS}${withIdentity ? ", identity" : ""} FROM sessions
   WHERE session_id = ?${withIdentity ? " OR identity = ?" : ""}
   ORDER BY attached_at DESC, rowid DESC LIMIT 1`;

/**
 * Whether a session's own latest attachment dropped (so it may resume). Its
 * own: the same harness session id, or (schema 42 on) the same identity, so a
 * harness that restarted under a new session id resumes.
 */
export function isResumable(
  latest: SessionRecord | undefined,
  sessionId: string,
  identity?: string,
): boolean {
  if (latest === undefined || latest.ended !== "dropped") {
    return false;
  }
  return latest.sessionId === sessionId || (identity !== undefined && latest.identity === identity);
}

export class SessionStore {
  readonly #upsert;
  readonly #end;
  readonly #endOpen;
  readonly #latest;
  readonly #ownLatest;
  readonly #prune;
  readonly #saveSettings;
  readonly #settings;
  readonly #clearSettings;
  readonly #label;
  readonly #identityOf;
  readonly #identity;
  readonly #identitiesNamed;
  readonly #insertIdentity;
  readonly #touchIdentity;
  readonly #renameIdentity;
  readonly #deleteIdentity;
  readonly #chooseFrontDesk;
  readonly #unchooseFrontDesk;
  readonly #frontDeskChoice;
  readonly #roles;
  readonly #setRoles;
  readonly #setFacts;
  readonly #facts;
  readonly #roleWarnings;
  readonly #addRoleWarning;
  readonly #forgetRoleWarnings;
  readonly #everyRoles;
  readonly #unlinkIdentity;
  readonly #roleLead;
  readonly #setRoleLead;
  readonly #clearRoleLead;
  readonly #forgetLeads;
  readonly #roleHeld;
  readonly #markRoleHeld;
  readonly #heldCount;
  readonly #noteMade;
  readonly #madeBy;
  readonly #repliesTo;
  readonly #forgetMade;
  readonly #forgetRepliesTo;
  readonly #noteSpawn;
  readonly #spawnWork;
  readonly #claimSpawn;
  readonly #forgetSpawn;
  readonly #forgetSpawnsOf;
  readonly #pruneMade;
  readonly #hold;
  readonly #trimHeld;
  readonly #held;
  readonly #forgetHeld;
  readonly #pruneHeld;
  readonly #heldRows;
  readonly #replaceHeld;
  readonly #makeId: (at: number) => string;

  constructor(db: DatabaseSync, makeId: (at: number) => string) {
    this.#makeId = makeId;
    this.#label = db.prepare("SELECT label FROM sessions WHERE session_id = ?");
    this.#identityOf = db.prepare("SELECT identity FROM sessions WHERE session_id = ?");
    this.#upsert = db.prepare(`
      INSERT INTO sessions (session_id, label, attached_at, ended, ended_at, identity)
      VALUES (?, ?, ?, NULL, NULL, ?)
      ON CONFLICT (session_id) DO UPDATE SET
        label = excluded.label, attached_at = excluded.attached_at, ended = NULL, ended_at = NULL,
        identity = excluded.identity
    `);
    this.#end = db.prepare(
      "UPDATE sessions SET ended = ?, ended_at = ? WHERE session_id = ? AND ended IS NULL",
    );
    this.#endOpen = db.prepare("UPDATE sessions SET ended = ?, ended_at = ? WHERE ended IS NULL");
    this.#latest = db.prepare(latestQuery(true));
    this.#ownLatest = db.prepare(ownLatestQuery(true));
    this.#prune = db.prepare(`
      DELETE FROM sessions WHERE session_id NOT IN
        (SELECT session_id FROM sessions ORDER BY attached_at DESC, rowid DESC LIMIT ?)
    `);
    this.#saveSettings = db.prepare(`
      INSERT INTO identity_settings (identity, settings, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (identity) DO UPDATE SET
        settings = excluded.settings, updated_at = excluded.updated_at
    `);
    this.#settings = db.prepare("SELECT settings FROM identity_settings WHERE identity = ?");
    this.#clearSettings = db.prepare("DELETE FROM identity_settings WHERE identity = ?");
    this.#identity = db.prepare("SELECT * FROM session_identities WHERE id = ?");
    this.#identitiesNamed = db.prepare(
      "SELECT * FROM session_identities ORDER BY last_seen_at DESC, rowid DESC",
    );
    this.#insertIdentity = db.prepare(`
      INSERT INTO session_identities (id, name, project, host, os_user, created_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    this.#touchIdentity = db.prepare(`
      UPDATE session_identities
        SET name = CASE WHEN named_at IS NULL THEN ? ELSE name END, project = COALESCE(?, project),
        host = COALESCE(?, host), os_user = COALESCE(?, os_user), last_seen_at = ?
      WHERE id = ?
    `);
    this.#renameIdentity = db.prepare(
      "UPDATE session_identities SET name = ?, named_at = ? WHERE id = ?",
    );
    this.#deleteIdentity = db.prepare("DELETE FROM session_identities WHERE id = ?");
    this.#chooseFrontDesk = db.prepare(
      "UPDATE session_identities SET front_desk_at = CASE WHEN id = ? THEN ? ELSE NULL END WHERE id = ? OR front_desk_at IS NOT NULL",
    );
    this.#unchooseFrontDesk = db.prepare(
      "UPDATE session_identities SET front_desk_at = NULL WHERE id = ? AND front_desk_at IS NOT NULL",
    );
    this.#frontDeskChoice = db.prepare(
      "SELECT id FROM session_identities WHERE front_desk_at IS NOT NULL ORDER BY front_desk_at DESC LIMIT 1",
    );
    this.#roles = db.prepare(
      "SELECT roles, roles_by_command FROM session_identities WHERE id = ? AND roles IS NOT NULL",
    );
    this.#setRoles = db.prepare(
      "UPDATE session_identities SET roles = ?, roles_by_command = ? WHERE id = ?",
    );
    this.#setFacts = db.prepare(
      "UPDATE session_identities SET facts = ?, facts_at = ? WHERE id = ?",
    );
    this.#facts = db.prepare(
      "SELECT facts FROM session_identities WHERE id = ? AND facts IS NOT NULL",
    );
    this.#roleWarnings = db.prepare(
      "SELECT warning FROM role_warnings WHERE identity = ? ORDER BY warning",
    );
    this.#addRoleWarning = db.prepare(
      "INSERT OR IGNORE INTO role_warnings (identity, warning, warned_at) VALUES (?, ?, ?)",
    );
    this.#forgetRoleWarnings = db.prepare("DELETE FROM role_warnings WHERE identity = ?");
    this.#everyRoles = db.prepare(
      "SELECT id, roles, roles_by_command FROM session_identities WHERE roles IS NOT NULL",
    );
    this.#unlinkIdentity = db.prepare("UPDATE sessions SET identity = NULL WHERE identity = ?");
    this.#roleLead = db.prepare("SELECT identity FROM role_leads WHERE role = ?");
    this.#setRoleLead = db.prepare(`
      INSERT INTO role_leads (role, identity, chosen_at) VALUES (?, ?, ?)
      ON CONFLICT (role) DO UPDATE SET identity = excluded.identity, chosen_at = excluded.chosen_at
    `);
    this.#clearRoleLead = db.prepare("DELETE FROM role_leads WHERE role = ? AND identity = ?");
    this.#forgetLeads = db.prepare("DELETE FROM role_leads WHERE identity = ?");
    this.#roleHeld = db.prepare("SELECT 1 AS held FROM roles_held WHERE role = ?");
    this.#markRoleHeld = db.prepare(
      "INSERT INTO roles_held (role, first_at) VALUES (?, ?) ON CONFLICT (role) DO NOTHING",
    );
    this.#heldCount = db.prepare("SELECT COUNT(*) AS count FROM held_messages WHERE identity = ?");
    this.#noteMade = db.prepare(`
      INSERT INTO made_by (key, identity, made_at, replies_to) VALUES (?, ?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET identity = excluded.identity, made_at = excluded.made_at,
        replies_to = excluded.replies_to
    `);
    this.#madeBy = db.prepare("SELECT identity FROM made_by WHERE key = ?");
    this.#repliesTo = db.prepare(
      "SELECT COALESCE(replies_to, identity) AS identity FROM made_by WHERE key = ?",
    );
    this.#forgetMade = db.prepare("DELETE FROM made_by WHERE identity = ?");
    this.#forgetRepliesTo = db.prepare("UPDATE made_by SET replies_to = NULL WHERE replies_to = ?");
    this.#noteSpawn = db.prepare(`
      INSERT INTO spawn_work (spawn, attribution, issued_at) VALUES (?, ?, ?)
      ON CONFLICT (spawn) DO UPDATE SET attribution = excluded.attribution,
        issued_at = excluded.issued_at, identity = NULL
    `);
    this.#spawnWork = db.prepare("SELECT attribution, identity FROM spawn_work WHERE spawn = ?");
    this.#claimSpawn = db.prepare(
      "UPDATE spawn_work SET identity = ? WHERE spawn = ? AND identity IS NULL",
    );
    this.#forgetSpawn = db.prepare("DELETE FROM spawn_work WHERE spawn = ?");
    this.#forgetSpawnsOf = db.prepare("DELETE FROM spawn_work WHERE identity = ?");
    this.#pruneMade = db.prepare("DELETE FROM made_by WHERE made_at < ?");
    this.#hold = db.prepare(
      "INSERT INTO held_messages (identity, message, held_at) VALUES (?, ?, ?)",
    );
    this.#trimHeld = db.prepare(`
      DELETE FROM held_messages WHERE identity = ?1 AND id NOT IN
        (SELECT id FROM held_messages WHERE identity = ?1 ORDER BY id DESC LIMIT ?2)
    `);
    this.#held = db.prepare("SELECT message FROM held_messages WHERE identity = ? ORDER BY id");
    this.#forgetHeld = db.prepare("DELETE FROM held_messages WHERE identity = ?");
    this.#pruneHeld = db.prepare("DELETE FROM held_messages WHERE held_at < ?");
    this.#heldRows = db.prepare(
      "SELECT id, message FROM held_messages WHERE identity = ? ORDER BY id",
    );
    this.#replaceHeld = db.prepare("UPDATE held_messages SET message = ? WHERE id = ?");
  }

  /** Holds a message (JSON) for the detached session under `identity`, the latest MAX_HELD kept. */
  hold(identity: string, message: string, at = Date.now()): void {
    this.#hold.run(identity, message, at);
    this.#trimHeld.run(identity, MAX_HELD);
  }

  /** The messages held for `identity`, oldest first; they are no longer held. */
  takeHeld(identity: string): string[] {
    const rows = this.#held.all(identity) as { message: string }[];
    this.#forgetHeld.run(identity);
    return rows.map((row) => row.message);
  }

  /** The items held for `identity`, oldest first, with their row ids; they stay held. */
  heldItems(identity: string): { id: number; message: string }[] {
    return this.#heldRows.all(identity) as { id: number; message: string }[];
  }

  /** Rewrites a held item in place (its place in the queue and its age stay); whether it was there. */
  replaceHeld(id: number, message: string): boolean {
    return this.#replaceHeld.run(message, id).changes > 0;
  }

  /**
   * Records that the session under `identity` made these (`chat:message`,
   * `poll:<id>`). `repliesTo`: the identity of the session it was working
   * for (a session message's sender), where replies to them go.
   */
  noteMade(identity: string, keys: readonly string[], at = Date.now(), repliesTo?: string): void {
    for (const key of keys) {
      this.#noteMade.run(key, identity, at, repliesTo ?? null);
    }
  }

  /** The identity that made a message or poll, if recorded. */
  madeBy(key: string): string | undefined {
    const row = this.#madeBy.get(key) as { identity: string } | undefined;
    return row?.identity;
  }

  /**
   * The identity a reply to a message goes to, if recorded: the session the
   * one that made it was working for, else the one that made it.
   */
  repliesTo(key: string): string | undefined {
    const row = this.#repliesTo.get(key) as { identity: string } | undefined;
    return row?.identity;
  }

  /** Records whom a spawn is for, by the id the switchboard issued it. */
  noteSpawn(spawn: string, attribution: WorkAttribution, at = Date.now()): void {
    this.#noteSpawn.run(spawn, JSON.stringify(attribution), at);
  }

  /** Whom a spawn is for, and the identity of the session it started once one presented it. */
  spawnWork(spawn: string): { attribution: WorkAttribution; identity?: string } | undefined {
    const row = this.#spawnWork.get(spawn) as
      | { attribution: string; identity: string | null }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    let stored: unknown;
    try {
      stored = JSON.parse(row.attribution);
    } catch {
      stored = undefined;
    }
    return {
      attribution: parseWorkAttribution(stored),
      ...(row.identity !== null && { identity: row.identity }),
    };
  }

  /** The identity of the session a spawn started, the first time one presents it. */
  claimSpawn(spawn: string, identity: string): void {
    this.#claimSpawn.run(identity, spawn);
  }

  /** Drops spawns' records: they were discarded, or never started. */
  forgetSpawns(spawns: readonly string[]): void {
    for (const spawn of spawns) {
      this.#forgetSpawn.run(spawn);
    }
  }

  /** Forgets what was made before `before` (ms since epoch), with the bot's message retention. */
  pruneMadeBefore(before: number): number {
    return (
      Number(this.#pruneMade.run(before).changes) + Number(this.#pruneHeld.run(before).changes)
    );
  }

  /**
   * The identity a harness attaches under: the one it presented, when this
   * store knows it; else the one its harness session last attached under (a
   * plugin from before identities, or a harness that lost its file); else a
   * new one. What it says about itself (name, project, host, user) is kept,
   * as a label only.
   */
  resolveIdentity(
    sessionId: string,
    claim: IdentityClaim,
    at = Date.now(),
  ): { identity: SessionIdentity; fresh: boolean } {
    const known = this.knownIdentity(sessionId, claim.id);
    if (known !== undefined) {
      this.#touchIdentity.run(
        claim.name ?? known.name,
        claim.project ?? null,
        claim.host ?? null,
        claim.user ?? null,
        at,
        known.id,
      );
      return { identity: this.identity(known.id) ?? known, fresh: false };
    }
    const id = this.#makeId(at);
    this.#insertIdentity.run(
      id,
      claim.name ?? "session",
      claim.project ?? null,
      claim.host ?? null,
      claim.user ?? null,
      at,
      at,
    );
    return { identity: this.identity(id) as SessionIdentity, fresh: true };
  }

  /**
   * The identity a harness would attach under, without recording anything:
   * the presented one when known, else the one its session last attached under.
   */
  knownIdentity(sessionId: string, presented?: string): SessionIdentity | undefined {
    return (
      (presented !== undefined ? this.identity(presented) : undefined) ?? this.#ofSession(sessionId)
    );
  }

  /**
   * Names an identity on purpose (#231): kept from then on, whatever name its
   * harness says on attach. False when the identity is unknown.
   */
  renameIdentity(id: string, name: string, at = Date.now()): boolean {
    return Number(this.#renameIdentity.run(name, at, id).changes) > 0;
  }

  /**
   * The identity the owner last made the front desk (`/frontdesk`), while
   * that choice stands; it survives a switchboard restart.
   */
  frontDeskChoice(): string | undefined {
    const row = this.#frontDeskChoice.get() as { id: string } | undefined;
    return row?.id;
  }

  /** Records the owner's `/frontdesk` choice, replacing any earlier one. */
  setFrontDeskChoice(identity: string, at = Date.now()): void {
    this.#chooseFrontDesk.run(identity, at, identity);
  }

  /** Forgets the owner's `/frontdesk` choice if it is this identity. */
  clearFrontDeskChoice(identity: string): void {
    this.#unchooseFrontDesk.run(identity);
  }

  /** The identity the owner chose to lead a `one-active` role (`/role lead`), if any. */
  roleLead(role: string): string | undefined {
    const row = this.#roleLead.get(role) as { identity: string } | undefined;
    return row?.identity;
  }

  /** Records the owner's lead choice for a role, replacing any earlier one. */
  setRoleLead(role: string, identity: string, at = Date.now()): void {
    this.#setRoleLead.run(role, identity, at);
  }

  /** Whether some attached session ever held a role (the evidence survives restarts). */
  roleEverHeld(role: string): boolean {
    return this.#roleHeld.get(role) !== undefined;
  }

  /** Records that an attached session holds a role; the first time is kept. */
  markRoleHeld(role: string, at = Date.now()): void {
    this.#markRoleHeld.run(role, at);
  }

  /** How many messages are held for an identity (or a role's key). */
  heldCount(identity: string): number {
    const row = this.#heldCount.get(identity) as { count: number } | undefined;
    return Number(row?.count ?? 0);
  }

  /** Forgets the lead choice for a role if it is this identity. */
  clearRoleLead(role: string, identity: string): void {
    this.#clearRoleLead.run(role, identity);
  }

  /**
   * The roles set for an identity (#255), and whether a person's command set
   * them; undefined when none are set (it holds the bot's default role).
   */
  roles(id: string): StoredRoles | undefined {
    const row = this.#roles.get(id) as RolesRow | undefined;
    return row === undefined ? undefined : toRoles(row);
  }

  /**
   * Sets an identity's roles (undefined: none set); `byCommand` when a
   * person's command set them, not the session's launch (`--role`).
   */
  setRoles(id: string, roles: readonly string[] | undefined, byCommand: boolean): void {
    this.#setRoles.run(
      roles === undefined ? null : JSON.stringify(roles),
      roles === undefined ? null : byCommand ? 1 : 0,
      id,
    );
  }

  /**
   * An identity's facts (docs/design/session-metadata.md): the latest report
   * replaces the last, whole, with when it was taken.
   */
  setFacts(id: string, facts: SessionFacts, at: number): void {
    this.#setFacts.run(JSON.stringify(facts), at, id);
  }

  /** The role conditions the owner was warned an identity doesn't meet (their keys). */
  roleWarnings(id: string): string[] {
    return (this.#roleWarnings.all(id) as { warning: string }[]).map((row) => row.warning);
  }

  /**
   * Replaces what the owner was warned an identity doesn't meet: the ones not
   * in `warnings` are dropped (met now, or no longer asked for), new ones added.
   */
  setRoleWarnings(id: string, warnings: readonly string[], at = Date.now()): void {
    this.#forgetRoleWarnings.run(id);
    for (const warning of warnings) {
      this.#addRoleWarning.run(id, warning, at);
    }
  }

  /** An identity's latest facts, if it reported any. */
  facts(id: string): SessionFacts | undefined {
    const row = this.#facts.get(id) as { facts: string } | undefined;
    return row === undefined ? undefined : parseStoredFacts(row.facts);
  }

  /** Every identity with roles set, for dropping roles the config no longer defines. */
  everyRoles(): { id: string; stored: StoredRoles }[] {
    return (this.#everyRoles.all() as unknown as (RolesRow & { id: string })[]).map((row) => ({
      id: row.id,
      stored: toRoles(row),
    }));
  }

  /** A stored identity, by id. */
  identity(id: string): SessionIdentity | undefined {
    const row = this.#identity.get(id) as IdentityRow | undefined;
    return row === undefined ? undefined : toIdentity(row);
  }

  /**
   * The stored identities going by a name, case-insensitively, the most
   * recently seen first (a route names its session by name, #225).
   */
  identitiesNamed(name: string): SessionIdentity[] {
    // Compared here, not in SQL: SQLite's lower() folds ASCII only.
    const key = name.toLowerCase();
    return (this.#identitiesNamed.all() as unknown as IdentityRow[])
      .filter((row) => row.name.toLowerCase() === key)
      .map(toIdentity);
  }

  #ofSession(sessionId: string): SessionIdentity | undefined {
    const row = this.#identityOf.get(sessionId) as { identity: string | null } | undefined;
    return row?.identity == null ? undefined : this.identity(row.identity);
  }

  /** Drops an identity and everything kept under it (`forget`); false when it was unknown. */
  forgetIdentity(id: string): boolean {
    this.#clearSettings.run(id);
    this.#forgetMade.run(id);
    this.#forgetRepliesTo.run(id);
    this.#forgetSpawnsOf.run(id);
    this.#forgetHeld.run(id);
    this.#forgetLeads.run(id);
    this.#forgetRoleWarnings.run(id);
    this.#unlinkIdentity.run(id);
    return Number(this.#deleteIdentity.run(id).changes) > 0;
  }

  /**
   * A session attached under an identity: its row opens (again). The session
   * it took over on purpose, if any, ends `taken-over`. Other sessions stay
   * open: several attach side by side (#225); rows left open by a switchboard that
   * died are ended on start-up ({@link dropOpen}). Settings stay with their
   * identities.
   */
  attached(
    sessionId: string,
    label: string,
    identity: string | undefined,
    takenOverFrom?: string,
    at = Date.now(),
  ): void {
    if (takenOverFrom !== undefined && takenOverFrom !== sessionId) {
      this.#end.run("taken-over", at, takenOverFrom);
    }
    this.#upsert.run(sessionId, label, at, identity ?? null);
    this.#prune.run(KEPT_SESSIONS);
  }

  /**
   * A session's attachment ended (only an open one; a later end never rewrites
   * it). A deliberate detach clears what its identity kept; a drop or a
   * takeover keeps it, for the same session to have back when it attaches again.
   */
  ended(sessionId: string, end: SessionEnd, at = Date.now()): void {
    this.#end.run(end, at, sessionId);
    if (end === "disconnected") {
      const identity = this.#ofSession(sessionId);
      if (identity !== undefined) {
        this.#clearSettings.run(identity.id);
        // A session that ended on purpose no longer holds the owner's /frontdesk.
        this.#unchooseFrontDesk.run(identity.id);
      }
    }
  }

  /** Records an identity's runtime settings (a JSON object), replacing what it had. */
  saveSettings(identity: string, settings: string, at = Date.now()): void {
    this.#saveSettings.run(identity, settings, at);
  }

  /** An identity's recorded runtime settings (JSON), if any. */
  settings(identity: string): string | undefined {
    const row = this.#settings.get(identity) as { settings: string } | undefined;
    return row?.settings;
  }

  /** The label a session last attached with, if it ever attached. */
  label(sessionId: string): string | undefined {
    const row = this.#label.get(sessionId) as { label: string } | undefined;
    return row?.label;
  }

  /** Ends whatever is still open as `dropped`: on start-up, after a switchboard that died. */
  dropOpen(at = Date.now()): void {
    this.#endOpen.run("dropped", at);
  }

  /** The latest attachment, if any session ever attached. */
  latest(): SessionRecord | undefined {
    const row = this.#latest.get() as SessionRow | undefined;
    return row === undefined ? undefined : toRecord(row);
  }

  /** A session's own latest attachment, by its harness session id or its identity. */
  ownLatest(sessionId: string, identity?: string): SessionRecord | undefined {
    const row = this.#ownLatest.get(sessionId, identity ?? null) as SessionRow | undefined;
    return row === undefined ? undefined : toRecord(row);
  }

  /** Whether this session may attach again by itself (see {@link isResumable}). */
  resumable(sessionId: string, identity?: string): boolean {
    return isResumable(this.ownLatest(sessionId, identity), sessionId, identity);
  }
}

/**
 * Reads a bot's store, read-only and without its switchboard, for whether this
 * session's own latest attachment dropped (by its harness session id, or by
 * its identity when given). A missing store, or one from before schema 18,
 * has nothing to resume.
 */
export function readResumable(
  file: string,
  sessionId: string,
  identity?: string,
): SessionRecord | undefined {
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
    // A store a switchboard from before schema 42 still runs has no identities.
    const columns = db.prepare("PRAGMA table_info(sessions)").all() as { name: string }[];
    const withIdentity = columns.some((column) => column.name === "identity");
    const query = db.prepare(ownLatestQuery(withIdentity));
    const row = (withIdentity ? query.get(sessionId, identity ?? null) : query.get(sessionId)) as
      | SessionRow
      | undefined;
    const latest = row === undefined ? undefined : toRecord(row);
    return isResumable(latest, sessionId, identity) ? latest : undefined;
  } finally {
    db.close();
  }
}
