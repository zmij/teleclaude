import type { DatabaseSync } from "node:sqlite";
import type { AdminAction } from "../shared/admin.js";
import { type JoinSource, parseJoinSource } from "../shared/join-source.js";
import type { SenderRef } from "../shared/protocol.js";

/**
 * Group administration state in the bot's database (schema 13): the bot's own
 * membership in each chat (from `my_chat_member`, so groups show up even when
 * nobody has written there), member changes and join requests, the chats whose
 * member changes the session watches, and every admin action a session asked
 * for (the audit trail, including those waiting for the owner's confirmation).
 */
export const ADMIN_SCHEMA = `
  CREATE TABLE IF NOT EXISTS bot_membership (
    chat_id     INTEGER PRIMARY KEY,
    chat_type   TEXT    NOT NULL,
    title       TEXT,
    status      TEXT    NOT NULL,      -- creator | administrator | member | restricted | left | kicked
    rights      TEXT,                  -- JSON: the can_* rights it holds, when an administrator
    by_id       INTEGER,               -- who changed it
    updated_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS member_events (
    id          INTEGER PRIMARY KEY,
    chat_id     INTEGER NOT NULL,
    kind        TEXT    NOT NULL,      -- change | join-request
    user_id     INTEGER NOT NULL,
    user_name   TEXT,
    username    TEXT,
    old_status  TEXT,
    status      TEXT,
    by_id       INTEGER,
    detail      TEXT,                  -- join requests: the invite link used
    at          INTEGER NOT NULL
    -- source TEXT (JSON JoinSource, how a join happened) is added by the 27 → 28 step
  );
  CREATE INDEX IF NOT EXISTS member_events_by_chat ON member_events (chat_id, at);
  CREATE TABLE IF NOT EXISTS member_watches (
    chat_id     INTEGER PRIMARY KEY,
    created_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_actions (
    id            INTEGER PRIMARY KEY,
    chat_id       INTEGER,
    kind          TEXT    NOT NULL,
    action        TEXT    NOT NULL,    -- JSON: the validated action
    summary       TEXT    NOT NULL,
    requested_by  TEXT    NOT NULL,    -- the session's label
    status        TEXT    NOT NULL,    -- pending | done | cancelled | expired | failed | refused
    detail        TEXT,
    confirm_chat  INTEGER,             -- the owner's message asking for confirmation
    confirm_msg   INTEGER,
    created_at    INTEGER NOT NULL,
    finished_at   INTEGER
  );
`;

export interface BotMembership {
  chatId: number;
  chatType: string;
  title?: string;
  status: string;
  rights: string[];
  updatedAt: number;
}

export interface MemberEvent {
  kind: "change" | "join-request";
  user: SenderRef;
  oldStatus?: string;
  status?: string;
  byId?: number;
  detail?: string;
  /** For a change that is a join: how they joined. */
  source?: JoinSource;
  at: number;
}

export interface AdminRecord {
  id: number;
  chatId?: number;
  action: AdminAction;
  summary: string;
  requestedBy: string;
  status: string;
  confirmChat?: number;
  confirmMessage?: number;
  createdAt: number;
}

export class AdminStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  setMembership(m: BotMembership & { byId?: number }): void {
    this.#db
      .prepare(
        `INSERT INTO bot_membership (chat_id, chat_type, title, status, rights, by_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (chat_id) DO UPDATE SET chat_type = excluded.chat_type,
           title = coalesce(excluded.title, title), status = excluded.status,
           rights = excluded.rights, by_id = excluded.by_id, updated_at = excluded.updated_at`,
      )
      .run(
        m.chatId,
        m.chatType,
        m.title ?? null,
        m.status,
        JSON.stringify(m.rights),
        m.byId ?? null,
        m.updatedAt,
      );
  }

  membership(chatId: number): (BotMembership & { byId?: number }) | undefined {
    const row = this.#db
      .prepare(
        "SELECT chat_id, chat_type, title, status, rights, by_id, updated_at FROM bot_membership WHERE chat_id = ?",
      )
      .get(chatId) as MembershipRow | undefined;
    return row === undefined ? undefined : toMembership(row);
  }

  /** Chats the bot belongs to (not left or kicked), most recently changed first. */
  memberships(): BotMembership[] {
    const rows = this.#db
      .prepare(
        `SELECT chat_id, chat_type, title, status, rights, by_id, updated_at FROM bot_membership
         WHERE status NOT IN ('left', 'kicked') ORDER BY updated_at DESC`,
      )
      .all() as unknown as MembershipRow[];
    return rows.map(toMembership);
  }

  recordMemberEvent(chatId: number, event: MemberEvent): void {
    this.#db
      .prepare(
        `INSERT INTO member_events (chat_id, kind, user_id, user_name, username, old_status, status, by_id, detail, source, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        chatId,
        event.kind,
        event.user.id,
        event.user.name ?? null,
        event.user.username ?? null,
        event.oldStatus ?? null,
        event.status ?? null,
        event.byId ?? null,
        event.detail ?? null,
        event.source !== undefined ? JSON.stringify(event.source) : null,
        event.at,
      );
  }

  /**
   * Whether the stored member events show this person in the group before
   * `before` (ms): any change that left them a member, or out of it again.
   */
  wasMemberBefore(chatId: number, userId: number, before: number): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM member_events WHERE chat_id = ? AND user_id = ? AND kind = 'change'
             AND at < ? AND (status IN ('member', 'administrator', 'creator', 'restricted')
               OR old_status IN ('member', 'administrator', 'creator', 'restricted'))
           LIMIT 1`,
        )
        .get(chatId, userId, before) !== undefined
    );
  }

  /** The latest member events of a chat, newest first; `joinsOnly`: only joins with a known source. */
  memberEvents(chatId: number, limit: number, joinsOnly = false): MemberEvent[] {
    const rows = this.#db
      .prepare(
        `SELECT kind, user_id, user_name, username, old_status, status, by_id, detail, source, at
         FROM member_events WHERE chat_id = ? ${joinsOnly ? "AND source IS NOT NULL" : ""}
         ORDER BY at DESC, id DESC LIMIT ?`,
      )
      .all(chatId, limit) as {
      kind: string;
      user_id: number;
      user_name: string | null;
      username: string | null;
      old_status: string | null;
      status: string | null;
      by_id: number | null;
      detail: string | null;
      source: string | null;
      at: number;
    }[];
    return rows.map((r) => {
      const source = r.source === null ? undefined : readSource(r.source);
      return {
        kind: r.kind === "join-request" ? "join-request" : "change",
        user: {
          id: r.user_id,
          ...(r.user_name !== null && { name: r.user_name }),
          ...(r.username !== null && { username: r.username }),
        },
        ...(r.old_status !== null && { oldStatus: r.old_status }),
        ...(r.status !== null && { status: r.status }),
        ...(r.by_id !== null && { byId: r.by_id }),
        ...(r.detail !== null && { detail: r.detail }),
        ...(source !== undefined && { source }),
        at: r.at,
      };
    });
  }

  watchMembers(chatId: number, at = Date.now()): void {
    this.#db
      .prepare("INSERT OR IGNORE INTO member_watches (chat_id, created_at) VALUES (?, ?)")
      .run(chatId, at);
  }

  unwatchMembers(chatId: number): boolean {
    return (
      Number(this.#db.prepare("DELETE FROM member_watches WHERE chat_id = ?").run(chatId).changes) >
      0
    );
  }

  watchesMembers(chatId: number): boolean {
    return (
      this.#db.prepare("SELECT 1 FROM member_watches WHERE chat_id = ?").get(chatId) !== undefined
    );
  }

  /** Records an admin action a session asked for; returns its id. */
  recordAction(
    chatId: number | undefined,
    action: AdminAction,
    summary: string,
    requestedBy: string,
    status: string,
    at = Date.now(),
  ): number {
    const result = this.#db
      .prepare(
        `INSERT INTO admin_actions (chat_id, kind, action, summary, requested_by, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(chatId ?? null, action.kind, JSON.stringify(action), summary, requestedBy, status, at);
    return Number(result.lastInsertRowid);
  }

  setConfirmMessage(id: number, chatId: number, messageId: number): void {
    this.#db
      .prepare("UPDATE admin_actions SET confirm_chat = ?, confirm_msg = ? WHERE id = ?")
      .run(chatId, messageId, id);
  }

  /**
   * Finishes an action that is pending or running; false when it was already
   * finished (a second press, a timeout racing a confirmation).
   */
  finishAction(id: number, status: string, detail?: string, at = Date.now()): boolean {
    const result = this.#db
      .prepare(
        `UPDATE admin_actions SET status = ?, detail = ?, finished_at = ?
         WHERE id = ? AND status IN ('pending', 'running')`,
      )
      .run(status, detail ?? null, at, id);
    return Number(result.changes) > 0;
  }

  /** Moves a pending action to running; false when it is not pending (already decided). */
  claimPending(id: number): boolean {
    const result = this.#db
      .prepare("UPDATE admin_actions SET status = 'running' WHERE id = ? AND status = 'pending'")
      .run(id);
    return Number(result.changes) > 0;
  }

  action(id: number): AdminRecord | undefined {
    const row = this.#db
      .prepare(
        `SELECT id, chat_id, action, summary, requested_by, status, confirm_chat, confirm_msg, created_at
         FROM admin_actions WHERE id = ?`,
      )
      .get(id) as
      | {
          id: number;
          chat_id: number | null;
          action: string;
          summary: string;
          requested_by: string;
          status: string;
          confirm_chat: number | null;
          confirm_msg: number | null;
          created_at: number;
        }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    return {
      id: row.id,
      ...(row.chat_id !== null && { chatId: row.chat_id }),
      action: JSON.parse(row.action) as AdminAction,
      summary: row.summary,
      requestedBy: row.requested_by,
      status: row.status,
      ...(row.confirm_chat !== null && { confirmChat: row.confirm_chat }),
      ...(row.confirm_msg !== null && { confirmMessage: row.confirm_msg }),
      createdAt: row.created_at,
    };
  }

  /** Actions still waiting for the owner, for expiring them after a restart. */
  pendingActions(): AdminRecord[] {
    const ids = this.#db
      .prepare("SELECT id FROM admin_actions WHERE status = 'pending' ORDER BY id")
      .all() as { id: number }[];
    return ids.flatMap(({ id }) => {
      const record = this.action(id);
      return record === undefined ? [] : [record];
    });
  }

  pruneBefore(before: number): void {
    this.#db.prepare("DELETE FROM member_events WHERE at < ?").run(before);
    this.#db
      .prepare("DELETE FROM admin_actions WHERE created_at < ? AND status != 'pending'")
      .run(before);
  }
}

interface MembershipRow {
  chat_id: number;
  chat_type: string;
  title: string | null;
  status: string;
  rights: string | null;
  by_id: number | null;
  updated_at: number;
}

function toMembership(row: MembershipRow): BotMembership & { byId?: number } {
  return {
    chatId: row.chat_id,
    chatType: row.chat_type,
    ...(row.title !== null && { title: row.title }),
    status: row.status,
    rights: row.rights === null ? [] : (JSON.parse(row.rights) as string[]),
    ...(row.by_id !== null && { byId: row.by_id }),
    updatedAt: row.updated_at,
  };
}

/** A stored source; a row that no longer parses is shown without one. */
function readSource(json: string): JoinSource | undefined {
  try {
    return parseJoinSource(JSON.parse(json));
  } catch {
    return undefined;
  }
}
