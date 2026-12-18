import type { DatabaseSync } from "node:sqlite";
import { type HistoryRange, MAX_HISTORY_MESSAGES } from "../shared/protocol.js";
import type { WorkAttribution } from "../shared/session-trust.js";
import type { UsageTrigger } from "../shared/usage-trigger.js";

/**
 * Schema 64: the messages sessions send each other (`session_send`: to one
 * session, a role or a list of them, and the answers to those multicasts),
 * one row per message as sent, whoever it reached. They go with the bot's
 * retention, as Telegram messages do. Files are named, never kept here (their
 * hand-off keeps them for a week). `recipients` is JSON (the sessions it
 * reached or is held for), `target` what it was addressed to, `conversation`
 * the sessions it is between (see {@link sessionConversation}), and
 * `concerns`, `attribution` and `trigger` are JSON too.
 */
export const SESSION_MESSAGES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS session_messages (
    id            INTEGER PRIMARY KEY,
    sent_at       INTEGER NOT NULL,  -- ms since epoch
    from_identity TEXT    NOT NULL,  -- the sender's identity (its session id when it has none)
    from_name     TEXT    NOT NULL,
    target        TEXT    NOT NULL,  -- what it was addressed to: a session, role:<a>[,<b>], a list, or an answer
    multicast     TEXT,              -- the multicast's id, when it was one
    reply_to      TEXT,              -- the multicast it answers
    recipients    TEXT    NOT NULL,  -- JSON: [{identity, name, held?}]
    conversation  TEXT    NOT NULL,  -- the sessions it is between
    text          TEXT    NOT NULL,
    files         TEXT,              -- JSON: [{name, size}]
    hand_off      TEXT,              -- the files' hand-off, while it is kept
    concerns      TEXT,              -- JSON: what the sender said it is about
    attribution   TEXT,              -- JSON: WorkAttribution
    trigger       TEXT               -- JSON: UsageTrigger
  );
  CREATE INDEX IF NOT EXISTS session_messages_sent_at ON session_messages (sent_at);
  CREATE INDEX IF NOT EXISTS session_messages_conversation
    ON session_messages (conversation, sent_at, id);
  CREATE INDEX IF NOT EXISTS session_messages_from ON session_messages (from_identity, sent_at);
`;

/** A session, as a stored session message names it. */
export interface StoredSessionParty {
  identity: string;
  name: string;
}

/** A recipient of a stored session message: `held` when it was away (or out of usage). */
export interface StoredSessionRecipient extends StoredSessionParty {
  held?: boolean;
}

/** What a session message was addressed to. */
export type SessionMessageTarget =
  | { kind: "session"; name: string }
  | { kind: "roles"; roles: string[] }
  | { kind: "sessions"; names: string[] }
  | { kind: "answer"; multicast: string };

/** A session message to store. */
export interface SessionMessageRecord {
  at: number;
  from: StoredSessionParty;
  to: StoredSessionRecipient[];
  target: SessionMessageTarget;
  /** It was a multicast: its id. */
  multicast?: string;
  /** It answers this multicast. */
  replyTo?: string;
  text: string;
  files?: { name: string; size: number }[];
  handOff?: string;
  concerns?: unknown[];
  attribution?: WorkAttribution;
  trigger?: UsageTrigger;
}

/** A stored session message, read back. */
export interface StoredSessionMessage extends SessionMessageRecord {
  /** The store's id (what `ids` ranges name). */
  id: number;
  conversation: string;
}

/** Where a read in conversation order is: after this message. */
export interface SessionMessageCursor {
  conversation: string;
  at: number;
  seq: number;
}

/**
 * The sessions a message is between, as one key: the sender and the role(s)
 * for a message to roles (whoever holds them), else the sender and its
 * recipients, sorted. The knowledge extension's `agent:` conversations are
 * these keys.
 */
export function sessionConversation(
  from: string,
  to: readonly string[],
  roles?: readonly string[],
): string {
  if (roles !== undefined && roles.length > 0) {
    return `${from}|role:${[...roles].sort().join(",")}`;
  }
  return [...new Set([from, ...to])].sort().join("|");
}

/**
 * Chosen here, to be confirmed: without a range, a read returns the last 20
 * messages.
 */
export const DEFAULT_SESSION_HISTORY = 20;

interface Row {
  id: number;
  sent_at: number;
  from_identity: string;
  from_name: string;
  target: string;
  multicast: string | null;
  reply_to: string | null;
  recipients: string;
  conversation: string;
  text: string;
  files: string | null;
  hand_off: string | null;
  concerns: string | null;
  attribution: string | null;
  trigger: string | null;
}

function parse<T>(json: string | null): T | undefined {
  if (json === null) {
    return undefined;
  }
  try {
    return JSON.parse(json) as T;
  } catch {
    return undefined;
  }
}

function toMessage(row: Row): StoredSessionMessage {
  const files = parse<{ name: string; size: number }[]>(row.files);
  const concerns = parse<unknown[]>(row.concerns);
  const attribution = parse<WorkAttribution>(row.attribution);
  const trigger = parse<UsageTrigger>(row.trigger);
  return {
    id: row.id,
    at: row.sent_at,
    from: { identity: row.from_identity, name: row.from_name },
    to: parse<StoredSessionRecipient[]>(row.recipients) ?? [],
    target: parse<SessionMessageTarget>(row.target) ?? { kind: "session", name: "?" },
    ...(row.multicast !== null && { multicast: row.multicast }),
    ...(row.reply_to !== null && { replyTo: row.reply_to }),
    conversation: row.conversation,
    text: row.text,
    ...(files !== undefined && { files }),
    ...(row.hand_off !== null && { handOff: row.hand_off }),
    ...(concerns !== undefined && { concerns }),
    ...(attribution !== undefined && { attribution }),
    ...(trigger !== undefined && { trigger }),
  };
}

/** Matches a message the session `?` sent or received (by identity). */
const PARTY = `(s.from_identity = ? OR EXISTS (SELECT 1 FROM json_each(s.recipients) r
  WHERE json_extract(r.value, '$.identity') = ?))`;
/** Matches a message a session sent or received, by its identity or its name. */
const WITH = `(s.from_identity = ? OR s.from_name = ? OR EXISTS (SELECT 1 FROM json_each(s.recipients) r
  WHERE json_extract(r.value, '$.identity') = ? OR json_extract(r.value, '$.name') = ?))`;

/** The messages between sessions, in the bot's store (docs/design/multi-session.md#messages-between-sessions). */
export class SessionMessageStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Stores a message; returns its id. */
  record(message: SessionMessageRecord): number {
    const roles = message.target.kind === "roles" ? message.target.roles : undefined;
    const conversation = sessionConversation(
      message.from.identity,
      message.to.map((to) => to.identity),
      roles,
    );
    const result = this.#db
      .prepare(
        `INSERT INTO session_messages (sent_at, from_identity, from_name, target, multicast, reply_to,
           recipients, conversation, text, files, hand_off, concerns, attribution, trigger)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        message.at,
        message.from.identity,
        message.from.name,
        JSON.stringify(message.target),
        message.multicast ?? null,
        message.replyTo ?? null,
        JSON.stringify(
          message.to.map((to) => ({
            identity: to.identity,
            name: to.name,
            ...(to.held === true && { held: true }),
          })),
        ),
        conversation,
        message.text,
        message.files === undefined || message.files.length === 0
          ? null
          : JSON.stringify(message.files.map((file) => ({ name: file.name, size: file.size }))),
        message.handOff ?? null,
        message.concerns === undefined || message.concerns.length === 0
          ? null
          : JSON.stringify(message.concerns),
        message.attribution === undefined ? null : JSON.stringify(message.attribution),
        message.trigger === undefined ? null : JSON.stringify(message.trigger),
      );
    return Number(result.lastInsertRowid);
  }

  /**
   * Reads stored messages for the history tool, oldest first: those `party`
   * sent or received (all of them without one), narrowed to those `with` (an
   * identity or a name) sent or received, in a range. At most
   * {@link MAX_HISTORY_MESSAGES}: the newest of the range; `truncated` when
   * older ones matched too.
   */
  read(query: { range: HistoryRange; party?: string; with?: string }): {
    messages: StoredSessionMessage[];
    truncated: boolean;
  } {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (query.party !== undefined) {
      where.push(PARTY);
      params.push(query.party, query.party);
    }
    if (query.with !== undefined) {
      where.push(WITH);
      params.push(query.with, query.with, query.with, query.with);
    }
    let limit = MAX_HISTORY_MESSAGES;
    const range = query.range;
    switch (range.kind) {
      case "last":
        limit = Math.min(Math.max(range.count, 1), MAX_HISTORY_MESSAGES);
        break;
      case "list":
        if (range.ids.length === 0) {
          return { messages: [], truncated: false };
        }
        where.push(`s.id IN (${range.ids.map(() => "?").join(", ")})`);
        params.push(...range.ids);
        break;
      case "ids":
        if (range.from !== undefined) {
          where.push("s.id >= ?");
          params.push(range.from);
        }
        if (range.to !== undefined) {
          where.push("s.id <= ?");
          params.push(range.to);
        }
        break;
      case "time":
        where.push("s.sent_at >= ?");
        params.push(range.from);
        if (range.to !== undefined) {
          where.push("s.sent_at <= ?");
          params.push(range.to);
        }
        break;
      default:
        // No range (the instructions' ranges mean nothing here): the latest few.
        limit = DEFAULT_SESSION_HISTORY;
    }
    const rows = this.#db
      .prepare(
        `SELECT * FROM session_messages s ${where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`}
         ORDER BY s.id DESC LIMIT ?`,
      )
      .all(...params, limit + 1) as unknown as Row[];
    const truncated = rows.length > limit && range.kind !== "last";
    return { messages: rows.slice(0, limit).reverse().map(toMessage), truncated };
  }

  /**
   * Stored messages in conversation order (by {@link sessionConversation},
   * then time), from after `after`, for the extensions (`sdk.history`).
   */
  stored(query: {
    since?: number | undefined;
    until?: number | undefined;
    after?: SessionMessageCursor | undefined;
    limit: number;
  }): StoredSessionMessage[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (query.since !== undefined) {
      where.push("s.sent_at >= ?");
      params.push(query.since);
    }
    if (query.until !== undefined) {
      where.push("s.sent_at <= ?");
      params.push(query.until);
    }
    if (query.after !== undefined) {
      where.push("(s.conversation, s.sent_at, s.id) > (?, ?, ?)");
      params.push(query.after.conversation, query.after.at, query.after.seq);
    }
    const rows = this.#db
      .prepare(
        `SELECT * FROM session_messages s ${where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`}
         ORDER BY s.conversation, s.sent_at, s.id LIMIT ?`,
      )
      .all(...params, Math.max(1, Math.min(query.limit, 1000))) as unknown as Row[];
    return rows.map(toMessage);
  }

  /** Deletes the messages sent before `before`; how many. */
  pruneBefore(before: number): number {
    const result = this.#db.prepare("DELETE FROM session_messages WHERE sent_at < ?").run(before);
    return Number(result.changes);
  }
}
