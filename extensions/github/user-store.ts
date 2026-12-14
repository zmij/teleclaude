import type { DatabaseSync } from "node:sqlite";

/**
 * GitHub sign-in for Mini Apps (schema 39, docs/design/github-user-sign-in.md):
 * one link per person between their Telegram id and their GitHub account,
 * with their tokens encrypted (github-users.ts holds the key; this table only
 * ever sees ciphertext), and an audit row per write action an app took in
 * their name. The audit table is written from phase 2 (approve) on.
 */
export const GITHUB_USERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS github_users (
    user_id            INTEGER PRIMARY KEY,  -- Telegram user id
    github_id          INTEGER NOT NULL,
    login              TEXT    NOT NULL,
    avatar             TEXT,
    access_token       TEXT    NOT NULL,     -- encrypted (AES-256-GCM, base64url)
    access_expires_at  INTEGER,              -- ms; NULL: the token doesn't expire
    refresh_token      TEXT,                 -- encrypted; NULL without expiring tokens
    refresh_expires_at INTEGER,
    state              TEXT    NOT NULL,     -- active | pending | expired
    created_at         INTEGER NOT NULL,
    last_used_at       INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS github_actions (
    id         INTEGER PRIMARY KEY,
    at         INTEGER NOT NULL,
    user_id    INTEGER NOT NULL,
    login      TEXT    NOT NULL,
    app        TEXT    NOT NULL,
    repo       TEXT    NOT NULL,
    action     TEXT    NOT NULL,             -- approve
    target     TEXT    NOT NULL,             -- e.g. pull/12@<sha>
    outcome    TEXT    NOT NULL
  );
`;

export type GithubLinkState = "active" | "pending" | "expired";

/** A stored link, tokens still encrypted. */
export interface GithubUserRow {
  userId: number;
  githubId: number;
  login: string;
  avatar?: string;
  accessToken: string;
  accessExpiresAt?: number;
  refreshToken?: string;
  refreshExpiresAt?: number;
  state: GithubLinkState;
  createdAt: number;
  lastUsedAt: number;
  /** The bot's App (its name in `apps`) the person signed in through; absent for older links. */
  githubApp?: string;
}

/** An audit row (github_actions). */
export interface GithubActionRow {
  at: number;
  userId: number;
  login: string;
  app: string;
  repo: string;
  action: string;
  /** e.g. pull/12@<sha> */
  target: string;
  /** approved, or why not (stale_head, own_pr, ...). */
  outcome: string;
}

interface Raw {
  user_id: number;
  github_id: number;
  login: string;
  avatar: string | null;
  access_token: string;
  access_expires_at: number | null;
  refresh_token: string | null;
  refresh_expires_at: number | null;
  state: string;
  created_at: number;
  last_used_at: number;
  github_app?: string | null;
}

export class GithubUserStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    // github_app: the bot's App the person signed in through (NULL: from before Apps had
    // names, the bot's first sign-in App). Added here, after GITHUB_USERS_SCHEMA, which is
    // also the shape the bot's store handed over in.
    const columns = db.prepare("PRAGMA table_info(github_users)").all() as { name: string }[];
    if (columns.length > 0 && !columns.some((column) => column.name === "github_app")) {
      db.exec("ALTER TABLE github_users ADD COLUMN github_app TEXT");
    }
  }

  get(userId: number): GithubUserRow | undefined {
    const raw = this.#db.prepare("SELECT * FROM github_users WHERE user_id = ?").get(userId) as
      | Raw
      | undefined;
    return raw === undefined ? undefined : rowOf(raw);
  }

  /** Every linked Telegram user id. */
  userIds(): number[] {
    return (
      this.#db.prepare("SELECT user_id FROM github_users ORDER BY user_id").all() as {
        user_id: number;
      }[]
    ).map((row) => row.user_id);
  }

  put(row: GithubUserRow): void {
    this.#db
      .prepare(
        `INSERT INTO github_users (user_id, github_id, login, avatar, access_token, access_expires_at,
           refresh_token, refresh_expires_at, state, created_at, last_used_at, github_app)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET github_id = excluded.github_id, login = excluded.login,
           avatar = excluded.avatar, access_token = excluded.access_token,
           access_expires_at = excluded.access_expires_at, refresh_token = excluded.refresh_token,
           refresh_expires_at = excluded.refresh_expires_at, state = excluded.state,
           last_used_at = excluded.last_used_at, github_app = excluded.github_app`,
      )
      .run(
        row.userId,
        row.githubId,
        row.login,
        row.avatar ?? null,
        row.accessToken,
        row.accessExpiresAt ?? null,
        row.refreshToken ?? null,
        row.refreshExpiresAt ?? null,
        row.state,
        row.createdAt,
        row.lastUsedAt,
        row.githubApp ?? null,
      );
  }

  setState(userId: number, state: GithubLinkState): void {
    this.#db.prepare("UPDATE github_users SET state = ? WHERE user_id = ?").run(state, userId);
  }

  touch(userId: number, at: number): void {
    this.#db.prepare("UPDATE github_users SET last_used_at = ? WHERE user_id = ?").run(at, userId);
  }

  delete(userId: number): void {
    this.#db.prepare("DELETE FROM github_users WHERE user_id = ?").run(userId);
  }

  /** An audit row for a write an app asked for in a person's name: no token, no text. */
  recordAction(row: GithubActionRow): void {
    this.#db
      .prepare(
        `INSERT INTO github_actions (at, user_id, login, app, repo, action, target, outcome)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.at, row.userId, row.login, row.app, row.repo, row.action, row.target, row.outcome);
  }

  /** The latest audit rows, newest first. */
  recentActions(limit = 50): GithubActionRow[] {
    return (
      this.#db
        .prepare(
          "SELECT at, user_id, login, app, repo, action, target, outcome FROM github_actions ORDER BY id DESC LIMIT ?",
        )
        .all(limit) as {
        at: number;
        user_id: number;
        login: string;
        app: string;
        repo: string;
        action: string;
        target: string;
        outcome: string;
      }[]
    ).map((raw) => ({
      at: raw.at,
      userId: raw.user_id,
      login: raw.login,
      app: raw.app,
      repo: raw.repo,
      action: raw.action,
      target: raw.target,
      outcome: raw.outcome,
    }));
  }

  /** Drops every link (their tokens can't be read any more: a lost or changed key). */
  clear(): void {
    this.#db.exec("DELETE FROM github_users");
  }
}

function rowOf(raw: Raw): GithubUserRow {
  return {
    userId: raw.user_id,
    githubId: raw.github_id,
    login: raw.login,
    ...(raw.avatar !== null && { avatar: raw.avatar }),
    accessToken: raw.access_token,
    ...(raw.access_expires_at !== null && { accessExpiresAt: raw.access_expires_at }),
    ...(raw.refresh_token !== null && { refreshToken: raw.refresh_token }),
    ...(raw.refresh_expires_at !== null && { refreshExpiresAt: raw.refresh_expires_at }),
    state: raw.state === "pending" || raw.state === "expired" ? raw.state : "active",
    createdAt: raw.created_at,
    lastUsedAt: raw.last_used_at,
    ...(typeof raw.github_app === "string" && { githubApp: raw.github_app }),
  };
}
