import type { DatabaseSync } from "node:sqlite";
import type { GuardDecidedBy, GuardDecision } from "../shared/guard.js";

/**
 * Schema 29: join requests the guard answered (`guard:`), the latest one per
 * person and group: the decision, who made it, and the owner's message about
 * a queued one (its buttons approve or decline later, across restarts).
 */
export const GUARD_SCHEMA = `
  CREATE TABLE IF NOT EXISTS join_requests (
    chat_id          INTEGER NOT NULL,
    user_id          INTEGER NOT NULL,
    username         TEXT,
    name             TEXT,
    chat_title       TEXT,
    requested_at     INTEGER NOT NULL,  -- ms since epoch
    query            INTEGER NOT NULL DEFAULT 0, -- 1: a guard query (the group made the bot its guard)
    decision         TEXT,              -- approve, decline, queue; absent while undecided
    decided_by       TEXT,              -- settings, triage, fallback, default, owner
    reason           TEXT,
    decided_at       INTEGER,           -- ms since epoch
    status           TEXT NOT NULL,     -- pending, approved, declined, queued, closed
    owner_message_id INTEGER,
    PRIMARY KEY (chat_id, user_id)
  );
`;

export type JoinRequestStatus = "pending" | "approved" | "declined" | "queued" | "closed";

export interface JoinRequestRecord {
  chatId: number;
  userId: number;
  username?: string;
  name?: string;
  chatTitle?: string;
  requestedAt: number;
  query: boolean;
  decision?: GuardDecision;
  decidedBy?: GuardDecidedBy;
  reason?: string;
  decidedAt?: number;
  status: JoinRequestStatus;
  ownerMessageId?: number;
}

interface Row {
  chat_id: number;
  user_id: number;
  username: string | null;
  name: string | null;
  chat_title: string | null;
  requested_at: number;
  query: number;
  decision: string | null;
  decided_by: string | null;
  reason: string | null;
  decided_at: number | null;
  status: string;
  owner_message_id: number | null;
}

const STATUSES: readonly JoinRequestStatus[] = [
  "pending",
  "approved",
  "declined",
  "queued",
  "closed",
];

function fromRow(r: Row): JoinRequestRecord {
  return {
    chatId: r.chat_id,
    userId: r.user_id,
    ...(r.username !== null && { username: r.username }),
    ...(r.name !== null && { name: r.name }),
    ...(r.chat_title !== null && { chatTitle: r.chat_title }),
    requestedAt: r.requested_at,
    query: r.query === 1,
    ...(r.decision !== null && { decision: r.decision as GuardDecision }),
    ...(r.decided_by !== null && { decidedBy: r.decided_by as GuardDecidedBy }),
    ...(r.reason !== null && { reason: r.reason }),
    ...(r.decided_at !== null && { decidedAt: r.decided_at }),
    status: (STATUSES as readonly string[]).includes(r.status)
      ? (r.status as JoinRequestStatus)
      : "closed",
    ...(r.owner_message_id !== null && { ownerMessageId: r.owner_message_id }),
  };
}

export class GuardStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** A new request (replacing the person's earlier one in the group): pending. */
  requested(request: {
    chatId: number;
    userId: number;
    username?: string;
    name?: string;
    chatTitle?: string;
    requestedAt: number;
    query: boolean;
  }): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO join_requests
           (chat_id, user_id, username, name, chat_title, requested_at, query, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
      )
      .run(
        request.chatId,
        request.userId,
        request.username ?? null,
        request.name ?? null,
        request.chatTitle ?? null,
        request.requestedAt,
        request.query ? 1 : 0,
      );
  }

  /** The decision on a request, and the status it leaves it in. */
  decided(
    chatId: number,
    userId: number,
    decision: {
      decision: GuardDecision;
      by: GuardDecidedBy;
      reason?: string;
      at: number;
      status: JoinRequestStatus;
    },
  ): void {
    this.#db
      .prepare(
        `UPDATE join_requests SET decision = ?, decided_by = ?, reason = ?, decided_at = ?, status = ?
         WHERE chat_id = ? AND user_id = ?`,
      )
      .run(
        decision.decision,
        decision.by,
        decision.reason ?? null,
        decision.at,
        decision.status,
        chatId,
        userId,
      );
  }

  /** The owner's message about a request (its buttons decide it). */
  setOwnerMessage(chatId: number, userId: number, messageId: number): void {
    this.#db
      .prepare("UPDATE join_requests SET owner_message_id = ? WHERE chat_id = ? AND user_id = ?")
      .run(messageId, chatId, userId);
  }

  get(chatId: number, userId: number): JoinRequestRecord | undefined {
    const row = this.#db
      .prepare("SELECT * FROM join_requests WHERE chat_id = ? AND user_id = ?")
      .get(chatId, userId) as Row | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /** The group's requests, newest first. */
  recent(chatId: number, limit = 5): JoinRequestRecord[] {
    const rows = this.#db
      .prepare("SELECT * FROM join_requests WHERE chat_id = ? ORDER BY requested_at DESC LIMIT ?")
      .all(chatId, limit) as unknown as Row[];
    return rows.map(fromRow);
  }

  /** How many of the group's requests wait for a person (queued). */
  queuedCount(chatId: number): number {
    const row = this.#db
      .prepare("SELECT count(*) AS n FROM join_requests WHERE chat_id = ? AND status = 'queued'")
      .get(chatId) as { n: number };
    return row.n;
  }
}
