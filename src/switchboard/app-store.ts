import type { DatabaseSync } from "node:sqlite";
import { type AppSpec, normalizeSpec, type RouteAccess } from "../shared/apps.js";

/**
 * Mini Apps (schema 33): the apps the bot serves (scratch and permanent),
 * the sessions people's browsers hold, and the entry-link tickets waiting to
 * be used. Sessions and tickets are stored as SHA-256 hashes, never as the
 * values themselves. A scratch app's bot command is a column of its row.
 */
export const APPS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS apps (
    id            TEXT    PRIMARY KEY,
    kind          TEXT    NOT NULL,     -- scratch | config
    mount         TEXT    NOT NULL,
    title         TEXT    NOT NULL,
    version       INTEGER NOT NULL,
    spec          TEXT    NOT NULL,     -- JSON AppSpec as validated
    files         TEXT    NOT NULL,     -- JSON {path: {size, sha256}} of the current version
    digest        TEXT    NOT NULL,     -- of the current version's files and spec
    source_dir    TEXT    NOT NULL,
    command       TEXT,                 -- a scratch app's bot command, and its description
    command_description TEXT,
    created_by    TEXT,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    last_used_at  INTEGER,
    warned_at     INTEGER,              -- the owner was told it will be discarded unused
    discarded_at  INTEGER,
    discard_reason TEXT
  );
  CREATE TABLE IF NOT EXISTS app_sessions (
    token_hash  TEXT    PRIMARY KEY,
    app         TEXT    NOT NULL,
    user_id     INTEGER NOT NULL,
    param       TEXT,
    created_at  INTEGER NOT NULL,
    last_at     INTEGER NOT NULL,
    via         TEXT                  -- 'telegram': started from a Mini App launch (initData)
  );
  CREATE INDEX IF NOT EXISTS app_sessions_by_app ON app_sessions (app);
  CREATE TABLE IF NOT EXISTS app_tickets (
    ticket_hash TEXT    PRIMARY KEY,
    app         TEXT    NOT NULL,
    user_id     INTEGER NOT NULL,
    mount       TEXT    NOT NULL,
    param       TEXT,
    expires_at  INTEGER NOT NULL
  );
`;

/**
 * Mini App storage (schema 34): the values apps keep, per namespace and
 * scope (`""` for the app, the user id for per-person namespaces, the chat for per-chat ones: chatScopeKey). Values
 * are JSON text; `bytes` counts the key and the value, for the app's cap.
 * Survives new versions and moves; goes when the app is forgotten (a week
 * after discard).
 */
export const APP_STORAGE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_storage (
    app         TEXT    NOT NULL,
    ns          TEXT    NOT NULL,
    scope_key   TEXT    NOT NULL,
    key         TEXT    NOT NULL,
    value       TEXT    NOT NULL,
    bytes       INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (app, ns, scope_key, key)
  );
`;

/**
 * Mini Apps' named event channels (schema 36): who may receive each, as the
 * session gave it (JSON: "app", "members", "owner" or a list of user ids). Only what the
 * switchboard needs to enforce delivery; events themselves are never stored. Goes
 * when the app is discarded or forgotten.
 */
export const APP_CHANNELS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_channels (
    app         TEXT    NOT NULL,
    channel     TEXT    NOT NULL,
    access      TEXT    NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (app, channel)
  );
`;

/**
 * Direct links of the bot's `/newapp` Mini Apps (schema 38): BotFather's
 * short name → the app it opens. Only BotFather can create such a link (its
 * Web App URL is `<public-url>/_tc/launch/<app>`); the session records it
 * here, so links to that app use `t.me/<bot>/<name>`. Kept when the app is
 * discarded (the link still exists in Telegram): listed as such, and in use
 * again if an app with that id comes back.
 */
export const APP_DIRECT_LINKS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_direct_links (
    name        TEXT    PRIMARY KEY,
    app         TEXT    NOT NULL,
    created_at  INTEGER NOT NULL
  );
`;

/**
 * Schema 77: where a Telegram launch opened an app from, as its launch data
 * said, for the app's server code (docs/apps.md#server-code): the chat (only
 * attachment-menu launches report it), its type and Telegram's chat instance.
 * Sessions from before it, and entry links, know none.
 */
export const APP_SESSION_LAUNCH_COLUMNS: readonly (readonly [string, string])[] = [
  ["chat_id", "ALTER TABLE app_sessions ADD COLUMN chat_id INTEGER"],
  ["chat_type", "ALTER TABLE app_sessions ADD COLUMN chat_type TEXT"],
  ["chat_instance", "ALTER TABLE app_sessions ADD COLUMN chat_instance TEXT"],
];

/**
 * Schema 81: the chats and topics an app's links were posted in
 * (docs/apps.md#links-that-know-their-chat). A link the switchboard posts in a chat
 * carries one of these tokens in its `startapp`; a launch from it opens the app
 * from the token's chat and topic. One token per app, chat and topic, reused for
 * every link there. Not a secret (everyone in the chat sees it), but random, so
 * no one can make one up for a chat. Kept while the app is (a discarded one may
 * come back); goes when the app is forgotten, with its storage.
 */
export const APP_CHAT_LINKS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_chat_links (
    token       TEXT    PRIMARY KEY,
    app         TEXT    NOT NULL,
    chat_id     INTEGER NOT NULL,
    thread_id   INTEGER,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS app_chat_links_by_chat ON app_chat_links (app, chat_id, thread_id);
`;

/**
 * Schema 81: a launch's topic (only a link token knows it), and where its chat
 * came from: `link` (a token) or `telegram` (the launch data's own chat).
 */
export const APP_SESSION_LINK_COLUMNS: readonly (readonly [string, string])[] = [
  ["thread_id", "ALTER TABLE app_sessions ADD COLUMN thread_id INTEGER"],
  ["chat_via", "ALTER TABLE app_sessions ADD COLUMN chat_via TEXT"],
];

/** A link token's app, chat and topic. */
export interface AppChatLink {
  app: string;
  chatId: number;
  threadId?: number;
}

/** Where a Telegram launch opened an app from, as far as its launch data said. */
export interface AppLaunchChat {
  /** The chat's id: attachment-menu launches report it, link tokens name it. */
  chatId?: number;
  /** The topic: only a link token posted in one names it. */
  threadId?: number;
  /** Where `chatId` came from: a link token, or Telegram's launch data. */
  chatVia?: "link" | "telegram";
  /** `sender`, `private`, `group`, `supergroup` or `channel` (link launches). */
  chatType?: string;
  /** Telegram's id of that chat for this bot's Mini Apps (link launches). */
  chatInstance?: string;
}

/** A recorded direct link: BotFather's short name and the app it opens. */
export interface DirectLinkRecord {
  name: string;
  app: string;
  createdAt: number;
}

/** A stored value: its JSON text and the bytes it counts. */
export interface StoredValue {
  key: string;
  scopeKey: string;
  json: string;
  bytes: number;
}

/** A file of an app's current version. */
export interface AppFile {
  size: number;
  sha256: string;
}

export interface AppRecord {
  id: string;
  kind: "scratch" | "config";
  mount: string;
  title: string;
  version: number;
  spec: AppSpec;
  files: Record<string, AppFile>;
  digest: string;
  sourceDir: string;
  command?: { name: string; description: string };
  createdBy?: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
  warnedAt?: number;
  discardedAt?: number;
  discardReason?: string;
}

export interface AppSession {
  app: string;
  userId: number;
  param?: string;
  createdAt: number;
  lastAt: number;
  /** Started from a Telegram Mini App launch (initData), not an entry link. */
  telegram?: boolean;
  /** Where that launch opened it from, when its launch data said. */
  launch?: AppLaunchChat;
}

interface AppRow {
  id: string;
  kind: string;
  mount: string;
  title: string;
  version: number;
  spec: string;
  files: string;
  digest: string;
  source_dir: string;
  command: string | null;
  command_description: string | null;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
  warned_at: number | null;
  discarded_at: number | null;
  discard_reason: string | null;
}

function fromRow(row: AppRow): AppRecord {
  return {
    id: row.id,
    kind: row.kind === "config" ? "config" : "scratch",
    mount: row.mount,
    title: row.title,
    version: row.version,
    spec: normalizeSpec(JSON.parse(row.spec) as AppSpec),
    files: JSON.parse(row.files) as Record<string, AppFile>,
    digest: row.digest,
    sourceDir: row.source_dir,
    ...(row.command !== null && {
      command: { name: row.command, description: row.command_description ?? "" },
    }),
    ...(row.created_by !== null && { createdBy: row.created_by }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.last_used_at !== null && { lastUsedAt: row.last_used_at }),
    ...(row.warned_at !== null && { warnedAt: row.warned_at }),
    ...(row.discarded_at !== null && { discardedAt: row.discarded_at }),
    ...(row.discard_reason !== null && { discardReason: row.discard_reason }),
  };
}

export class AppStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Every app, discarded ones included (they answer 410 for a while). */
  all(): AppRecord[] {
    return (this.#db.prepare("SELECT * FROM apps ORDER BY id").all() as unknown as AppRow[]).map(
      fromRow,
    );
  }

  /** Apps that are served (not discarded). */
  live(): AppRecord[] {
    return this.all().filter((app) => app.discardedAt === undefined);
  }

  get(id: string): AppRecord | undefined {
    const row = this.#db.prepare("SELECT * FROM apps WHERE id = ?").get(id) as unknown as
      | AppRow
      | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /** Creates or replaces an app's row (a new version, a move, a revival). */
  put(app: AppRecord): void {
    this.#db
      .prepare(
        `INSERT INTO apps (id, kind, mount, title, version, spec, files, digest, source_dir,
           command, command_description, created_by, created_at, updated_at, last_used_at,
           warned_at, discarded_at, discard_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, mount = excluded.mount,
           title = excluded.title, version = excluded.version, spec = excluded.spec,
           files = excluded.files, digest = excluded.digest, source_dir = excluded.source_dir,
           command = excluded.command, command_description = excluded.command_description,
           created_by = excluded.created_by, created_at = excluded.created_at,
           updated_at = excluded.updated_at, last_used_at = excluded.last_used_at,
           warned_at = excluded.warned_at, discarded_at = excluded.discarded_at,
           discard_reason = excluded.discard_reason`,
      )
      .run(
        app.id,
        app.kind,
        app.mount,
        app.title,
        app.version,
        JSON.stringify(app.spec),
        JSON.stringify(app.files),
        app.digest,
        app.sourceDir,
        app.command?.name ?? null,
        app.command?.description ?? null,
        app.createdBy ?? null,
        app.createdAt,
        app.updatedAt,
        app.lastUsedAt ?? null,
        app.warnedAt ?? null,
        app.discardedAt ?? null,
        app.discardReason ?? null,
      );
  }

  touch(id: string, at: number): void {
    this.#db.prepare("UPDATE apps SET last_used_at = ?, warned_at = NULL WHERE id = ?").run(at, id);
  }

  markWarned(id: string, at: number): void {
    this.#db.prepare("UPDATE apps SET warned_at = ? WHERE id = ?").run(at, id);
  }

  /** Marks an app discarded and ends its sessions and tickets. */
  discard(id: string, at: number, reason: string): void {
    this.#db
      .prepare(
        "UPDATE apps SET discarded_at = ?, discard_reason = ?, command = NULL, command_description = NULL WHERE id = ?",
      )
      .run(at, reason, id);
    this.#db.prepare("DELETE FROM app_channels WHERE app = ?").run(id);
    this.revoke(id);
  }

  /**
   * Forgets an app entirely, its storage too (a discarded one, after a
   * while; a permanent one gone from the config).
   */
  remove(id: string): void {
    this.#db.prepare("DELETE FROM apps WHERE id = ?").run(id);
    this.#db.prepare("DELETE FROM app_storage WHERE app = ?").run(id);
    this.#db.prepare("DELETE FROM app_channels WHERE app = ?").run(id);
    this.#db.prepare("DELETE FROM app_chat_links WHERE app = ?").run(id);
    this.revoke(id);
  }

  /** The token of an app's links in a chat (and topic), if one was issued. */
  chatLinkToken(app: string, chatId: number, threadId: number | undefined): string | undefined {
    const row = this.#db
      .prepare(
        "SELECT token FROM app_chat_links WHERE app = ? AND chat_id = ? AND thread_id IS ? ORDER BY created_at, rowid LIMIT 1",
      )
      .get(app, chatId, threadId ?? null) as { token: string } | undefined;
    return row?.token;
  }

  /** Records a new link token. */
  addChatLink(token: string, link: AppChatLink, at: number): void {
    this.#db
      .prepare(
        "INSERT INTO app_chat_links (token, app, chat_id, thread_id, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(token, link.app, link.chatId, link.threadId ?? null, at);
  }

  /** What a link token names, if it is one of ours. */
  chatLink(token: string): AppChatLink | undefined {
    const row = this.#db
      .prepare("SELECT app, chat_id, thread_id FROM app_chat_links WHERE token = ?")
      .get(token) as { app: string; chat_id: number; thread_id: number | null } | undefined;
    return row === undefined
      ? undefined
      : {
          app: row.app,
          chatId: row.chat_id,
          ...(row.thread_id !== null && { threadId: row.thread_id }),
        };
  }

  /** A named event channel's access, if the session has given it. */
  channelAccess(app: string, channel: string): RouteAccess | undefined {
    const row = this.#db
      .prepare("SELECT access FROM app_channels WHERE app = ? AND channel = ?")
      .get(app, channel) as { access: string } | undefined;
    return row === undefined ? undefined : (JSON.parse(row.access) as RouteAccess);
  }

  /** Sets a named event channel's access. */
  setChannelAccess(app: string, channel: string, access: RouteAccess, at: number): void {
    this.#db
      .prepare(
        `INSERT INTO app_channels (app, channel, access, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (app, channel) DO UPDATE SET access = excluded.access, updated_at = excluded.updated_at`,
      )
      .run(app, channel, JSON.stringify(access), at);
  }

  /** The named event channels of an app and their access. */
  channels(app: string): Array<{ channel: string; access: RouteAccess }> {
    return (
      this.#db
        .prepare("SELECT channel, access FROM app_channels WHERE app = ? ORDER BY channel")
        .all(app) as Array<{ channel: string; access: string }>
    ).map((row) => ({ channel: row.channel, access: JSON.parse(row.access) as RouteAccess }));
  }

  /** The recorded direct links, by name. */
  directLinks(): DirectLinkRecord[] {
    return (
      this.#db
        .prepare("SELECT name, app, created_at FROM app_direct_links ORDER BY name")
        .all() as Array<{ name: string; app: string; created_at: number }>
    ).map((row) => ({ name: row.name, app: row.app, createdAt: row.created_at }));
  }

  /** The direct link an app's links use: the oldest recorded for it. */
  directLinkOf(app: string): string | undefined {
    const row = this.#db
      .prepare("SELECT name FROM app_direct_links WHERE app = ? ORDER BY created_at, rowid LIMIT 1")
      .get(app) as { name: string } | undefined;
    return row?.name;
  }

  /** Records (or repoints) a direct link. */
  setDirectLink(name: string, app: string, at: number): void {
    this.#db
      .prepare(
        `INSERT INTO app_direct_links (name, app, created_at) VALUES (?, ?, ?)
         ON CONFLICT (name) DO UPDATE SET app = excluded.app, created_at = excluded.created_at`,
      )
      .run(name, app, at);
  }

  /** Forgets a direct link; whether there was one. */
  removeDirectLink(name: string): boolean {
    return (
      Number(this.#db.prepare("DELETE FROM app_direct_links WHERE name = ?").run(name).changes) > 0
    );
  }

  storageGet(app: string, ns: string, scopeKey: string, key: string): StoredValue | undefined {
    const row = this.#db
      .prepare(
        "SELECT value, bytes FROM app_storage WHERE app = ? AND ns = ? AND scope_key = ? AND key = ?",
      )
      .get(app, ns, scopeKey, key) as { value: string; bytes: number } | undefined;
    return row === undefined ? undefined : { key, scopeKey, json: row.value, bytes: row.bytes };
  }

  storagePut(
    app: string,
    ns: string,
    scopeKey: string,
    key: string,
    json: string,
    bytes: number,
    at: number,
  ): void {
    this.#db
      .prepare(
        `INSERT INTO app_storage (app, ns, scope_key, key, value, bytes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (app, ns, scope_key, key) DO UPDATE SET value = excluded.value,
           bytes = excluded.bytes, updated_at = excluded.updated_at`,
      )
      .run(app, ns, scopeKey, key, json, bytes, at);
  }

  storageDelete(app: string, ns: string, scopeKey: string, key: string): boolean {
    const result = this.#db
      .prepare("DELETE FROM app_storage WHERE app = ? AND ns = ? AND scope_key = ? AND key = ?")
      .run(app, ns, scopeKey, key);
    return Number(result.changes) > 0;
  }

  /** Values of a namespace by key (one scope, or every scope), from a prefix. */
  storageList(
    app: string,
    ns: string,
    scopeKey: string | undefined,
    prefix: string,
    limit: number,
  ): StoredValue[] {
    // Keys may hold _, a LIKE wildcard: match the prefix literally.
    const like = `${prefix.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const rows = (scopeKey === undefined
      ? this.#db
          .prepare(
            `SELECT scope_key, key, value, bytes FROM app_storage
               WHERE app = ? AND ns = ? AND key LIKE ? ESCAPE '\\'
               ORDER BY key, scope_key LIMIT ?`,
          )
          .all(app, ns, like, limit)
      : this.#db
          .prepare(
            `SELECT scope_key, key, value, bytes FROM app_storage
               WHERE app = ? AND ns = ? AND scope_key = ? AND key LIKE ? ESCAPE '\\'
               ORDER BY key LIMIT ?`,
          )
          .all(app, ns, scopeKey, like, limit)) as unknown as {
      scope_key: string;
      key: string;
      value: string;
      bytes: number;
    }[];
    return rows.map((row) => ({
      key: row.key,
      scopeKey: row.scope_key,
      json: row.value,
      bytes: row.bytes,
    }));
  }

  /** Keys a namespace holds in one scope. */
  storageKeys(app: string, ns: string, scopeKey: string): number {
    const row = this.#db
      .prepare("SELECT count(*) AS n FROM app_storage WHERE app = ? AND ns = ? AND scope_key = ?")
      .get(app, ns, scopeKey) as { n: number };
    return row.n;
  }

  /** Bytes an app's storage holds. */
  storageBytes(app: string): number {
    const row = this.#db
      .prepare("SELECT coalesce(sum(bytes), 0) AS n FROM app_storage WHERE app = ?")
      .get(app) as { n: number };
    return row.n;
  }

  /** Ends every session and ticket of an app (discard, move). */
  revoke(id: string): void {
    this.#db.prepare("DELETE FROM app_sessions WHERE app = ?").run(id);
    this.#db.prepare("DELETE FROM app_tickets WHERE app = ?").run(id);
  }

  addTicket(
    hash: string,
    ticket: { app: string; userId: number; mount: string; param?: string; expiresAt: number },
  ): void {
    this.#db
      .prepare(
        "INSERT INTO app_tickets (ticket_hash, app, user_id, mount, param, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(hash, ticket.app, ticket.userId, ticket.mount, ticket.param ?? null, ticket.expiresAt);
  }

  /** Takes a ticket (it is deleted: single use), whatever its state. */
  takeTicket(
    hash: string,
  ): { app: string; userId: number; mount: string; param?: string; expiresAt: number } | undefined {
    const row = this.#db
      .prepare(
        "SELECT app, user_id, mount, param, expires_at FROM app_tickets WHERE ticket_hash = ?",
      )
      .get(hash) as
      | { app: string; user_id: number; mount: string; param: string | null; expires_at: number }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    this.#db.prepare("DELETE FROM app_tickets WHERE ticket_hash = ?").run(hash);
    return {
      app: row.app,
      userId: row.user_id,
      mount: row.mount,
      ...(row.param !== null && { param: row.param }),
      expiresAt: row.expires_at,
    };
  }

  addSession(hash: string, session: AppSession): void {
    this.#db
      .prepare(
        "INSERT INTO app_sessions (token_hash, app, user_id, param, created_at, last_at, via, chat_id, chat_type, chat_instance, thread_id, chat_via) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        hash,
        session.app,
        session.userId,
        session.param ?? null,
        session.createdAt,
        session.lastAt,
        session.telegram === true ? "telegram" : null,
        session.launch?.chatId ?? null,
        session.launch?.chatType ?? null,
        session.launch?.chatInstance ?? null,
        session.launch?.threadId ?? null,
        session.launch?.chatVia ?? null,
      );
  }

  session(hash: string): AppSession | undefined {
    const row = this.#db
      .prepare(
        "SELECT app, user_id, param, created_at, last_at, via, chat_id, chat_type, chat_instance, thread_id, chat_via FROM app_sessions WHERE token_hash = ?",
      )
      .get(hash) as
      | {
          app: string;
          user_id: number;
          param: string | null;
          created_at: number;
          last_at: number;
          via: string | null;
          chat_id: number | null;
          chat_type: string | null;
          chat_instance: string | null;
          thread_id: number | null;
          chat_via: string | null;
        }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    const launch: AppLaunchChat = {
      ...(row.chat_id !== null && { chatId: row.chat_id }),
      ...(row.chat_type !== null && { chatType: row.chat_type }),
      ...(row.chat_instance !== null && { chatInstance: row.chat_instance }),
      ...(row.thread_id !== null && { threadId: row.thread_id }),
      // Sessions from before schema 81 only had Telegram's own chat.
      ...(row.chat_id !== null && {
        chatVia: row.chat_via === "link" ? ("link" as const) : ("telegram" as const),
      }),
    };
    return {
      app: row.app,
      userId: row.user_id,
      ...(row.param !== null && { param: row.param }),
      createdAt: row.created_at,
      lastAt: row.last_at,
      ...(row.via === "telegram" && { telegram: true }),
      ...(Object.keys(launch).length > 0 && { launch }),
    };
  }

  slideSession(hash: string, at: number): void {
    this.#db.prepare("UPDATE app_sessions SET last_at = ? WHERE token_hash = ?").run(at, hash);
  }

  endSession(hash: string): void {
    this.#db.prepare("DELETE FROM app_sessions WHERE token_hash = ?").run(hash);
  }

  /** Drops expired tickets and sessions; returns how many sessions ended. */
  prune(now: number, idleMs: number, maxMs: number): number {
    this.#db.prepare("DELETE FROM app_tickets WHERE expires_at <= ?").run(now);
    const result = this.#db
      .prepare("DELETE FROM app_sessions WHERE last_at <= ? OR created_at <= ?")
      .run(now - idleMs, now - maxMs);
    return Number(result.changes);
  }

  sessionCount(app: string): number {
    const row = this.#db
      .prepare("SELECT count(*) AS n FROM app_sessions WHERE app = ?")
      .get(app) as { n: number };
    return row.n;
  }
}
