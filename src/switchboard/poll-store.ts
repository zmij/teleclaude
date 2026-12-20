import type { DatabaseSync } from "node:sqlite";
import type {
  PollCloseReason,
  PollOptionState,
  PollState,
  PollSummary,
  PollVoter,
} from "../shared/polls.js";
import type { SenderRef } from "../shared/protocol.js";
import { parseWorkAttribution, type WorkAttribution } from "../shared/session-trust.js";

/**
 * Schema 70: whom the session that made a poll worked for then
 * (docs/design/model-tools.md#whom-a-call-is-for), as JSON (WorkAttribution):
 * the closed poll's work is theirs.
 */
export const POLL_ORIGIN_STEP = "ALTER TABLE polls ADD COLUMN origin TEXT";

/**
 * Polls the bot sent and every vote cast in them, in the bot's database
 * (schema 3). Votes are append-only: a change or a retraction is a new row,
 * so a voter's history stays and their latest row is their current vote.
 */
export const POLL_SCHEMA = `
  CREATE TABLE IF NOT EXISTS polls (
    id            TEXT    PRIMARY KEY,   -- Telegram's poll id
    chat_id       INTEGER NOT NULL,
    thread_id     INTEGER,
    message_id    INTEGER NOT NULL,
    question      TEXT    NOT NULL,
    type          TEXT    NOT NULL,      -- regular | quiz
    anonymous     INTEGER NOT NULL,
    multiple      INTEGER NOT NULL,
    correct       TEXT,                  -- JSON: quiz's correct option indexes
    options       TEXT    NOT NULL,      -- JSON: PollOptionState[]
    total_voters  INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,      -- ms since epoch
    closes_at     INTEGER,
    min_answers   INTEGER,
    notify_votes  INTEGER NOT NULL,
    closed_at     INTEGER,
    closed_by     TEXT                   -- timer | min-answers | session | telegram
  );
  CREATE TABLE IF NOT EXISTS poll_votes (
    id             INTEGER PRIMARY KEY,
    poll_id        TEXT    NOT NULL,
    voter_id       INTEGER NOT NULL,     -- user id, or the chat id of a voter voting as a chat
    voter_name     TEXT,
    voter_username TEXT,
    allowed        INTEGER NOT NULL,     -- whether the voter had access when voting
    option_ids     TEXT    NOT NULL,     -- JSON: chosen option indexes; [] is a retraction
    at             INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS poll_votes_by_poll ON poll_votes (poll_id, id);
`;

export interface NewPoll {
  id: string;
  chatId: number;
  threadId?: number | undefined;
  messageId: number;
  question: string;
  type: "regular" | "quiz";
  anonymous: boolean;
  multipleAnswers: boolean;
  correctOptions?: number[] | undefined;
  options: PollOptionState[];
  createdAt: number;
  closesAt?: number | undefined;
  minAnswers?: number | undefined;
  notifyVotes: boolean;
  /** Whom the session that made it worked for then. */
  origin?: WorkAttribution | undefined;
}

interface PollRow {
  id: string;
  chat_id: number;
  thread_id: number | null;
  message_id: number;
  question: string;
  type: string;
  anonymous: number;
  multiple: number;
  correct: string | null;
  options: string;
  total_voters: number;
  created_at: number;
  closes_at: number | null;
  min_answers: number | null;
  notify_votes: number;
  closed_at: number | null;
  closed_by: string | null;
}

interface VoteRow {
  voter_id: number;
  voter_name: string | null;
  voter_username: string | null;
  allowed: number;
  option_ids: string;
  at: number;
}

export class PollStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  insert(poll: NewPoll): void {
    this.#db
      .prepare(
        `INSERT INTO polls (id, chat_id, thread_id, message_id, question, type, anonymous, multiple,
                            correct, options, created_at, closes_at, min_answers, notify_votes,
                            origin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        poll.id,
        poll.chatId,
        poll.threadId ?? null,
        poll.messageId,
        poll.question,
        poll.type,
        poll.anonymous ? 1 : 0,
        poll.multipleAnswers ? 1 : 0,
        poll.correctOptions === undefined ? null : JSON.stringify(poll.correctOptions),
        JSON.stringify(poll.options),
        poll.createdAt,
        poll.closesAt ?? null,
        poll.minAnswers ?? null,
        poll.notifyVotes ? 1 : 0,
        poll.origin === undefined ? null : JSON.stringify(poll.origin),
      );
  }

  /** Whom the session that made a poll worked for then; undefined when not recorded. */
  originOf(id: string): WorkAttribution | undefined {
    const row = this.#db.prepare("SELECT origin FROM polls WHERE id = ?").get(id) as
      | { origin: string | null }
      | undefined;
    if (row?.origin === null || row?.origin === undefined) {
      return undefined;
    }
    try {
      return parseWorkAttribution(JSON.parse(row.origin));
    } catch {
      return undefined;
    }
  }

  /** A poll with its voters, or undefined when the bot has no such poll. */
  get(id: string): PollState | undefined {
    const row = this.#db.prepare("SELECT * FROM polls WHERE id = ?").get(id) as PollRow | undefined;
    if (row === undefined) {
      return undefined;
    }
    return { ...toSummary(row), voters: this.voters(id) };
  }

  /** The poll the bot sent as message `messageId` in a chat, without voters. */
  byMessage(chatId: number, messageId: number): PollSummary | undefined {
    const row = this.#db
      .prepare("SELECT * FROM polls WHERE chat_id = ? AND message_id = ?")
      .get(chatId, messageId) as PollRow | undefined;
    return row === undefined ? undefined : toSummary(row);
  }

  /** Polls, latest first (at most `limit`); only open ones with `openOnly`. */
  list(openOnly = false, limit = 50): PollSummary[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM polls ${openOnly ? "WHERE closed_at IS NULL" : ""}
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(limit) as unknown as PollRow[];
    return rows.map(toSummary);
  }

  /** Records a vote (or a change, or a retraction with no options). */
  recordVote(pollId: string, voter: SenderRef, allowed: boolean, optionIds: number[], at: number) {
    this.#db
      .prepare(
        `INSERT INTO poll_votes (poll_id, voter_id, voter_name, voter_username, allowed, option_ids, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        pollId,
        voter.id,
        voter.name ?? null,
        voter.username ?? null,
        allowed ? 1 : 0,
        JSON.stringify(optionIds),
        at,
      );
  }

  /** Each voter's current vote and history, in the order they first voted. */
  voters(pollId: string): PollVoter[] {
    const rows = this.#db
      .prepare(
        `SELECT voter_id, voter_name, voter_username, allowed, option_ids, at
         FROM poll_votes WHERE poll_id = ? ORDER BY id`,
      )
      .all(pollId) as unknown as VoteRow[];
    const voters = new Map<number, PollVoter>();
    for (const row of rows) {
      const optionIds = JSON.parse(row.option_ids) as number[];
      const voter: SenderRef = {
        id: row.voter_id,
        ...(row.voter_name !== null && { name: row.voter_name }),
        ...(row.voter_username !== null && { username: row.voter_username }),
      };
      const known = voters.get(row.voter_id);
      if (known === undefined) {
        voters.set(row.voter_id, {
          voter,
          allowed: row.allowed === 1,
          optionIds,
          at: row.at,
          history: [{ optionIds, at: row.at }],
        });
      } else {
        known.voter = voter;
        known.allowed = row.allowed === 1;
        known.optionIds = optionIds;
        known.at = row.at;
        known.history.push({ optionIds, at: row.at });
      }
    }
    return [...voters.values()];
  }

  /** How many people currently have a vote in (retractions excluded). */
  currentVoters(pollId: string): number {
    return this.voters(pollId).filter((voter) => voter.optionIds.length > 0).length;
  }

  /** Telegram's view of the options (added ones included) and the voter count. */
  updateOptions(pollId: string, options: PollOptionState[], totalVoters: number): void {
    this.#db
      .prepare("UPDATE polls SET options = ?, total_voters = ? WHERE id = ?")
      .run(JSON.stringify(options), totalVoters, pollId);
  }

  /** Marks a poll closed; false when it already was (or does not exist). */
  close(pollId: string, at: number, by: PollCloseReason): boolean {
    const result = this.#db
      .prepare("UPDATE polls SET closed_at = ?, closed_by = ? WHERE id = ? AND closed_at IS NULL")
      .run(at, by, pollId);
    return Number(result.changes) > 0;
  }

  /** Deletes polls closed before `before`, with their votes; returns how many polls. */
  pruneClosedBefore(before: number): number {
    this.#db
      .prepare("DELETE FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE closed_at < ?)")
      .run(before);
    return Number(this.#db.prepare("DELETE FROM polls WHERE closed_at < ?").run(before).changes);
  }
}

function toSummary(row: PollRow): PollSummary {
  return {
    id: row.id,
    chatId: row.chat_id,
    ...(row.thread_id !== null && { threadId: row.thread_id }),
    messageId: row.message_id,
    question: row.question,
    type: row.type === "quiz" ? "quiz" : "regular",
    anonymous: row.anonymous === 1,
    multipleAnswers: row.multiple === 1,
    options: JSON.parse(row.options) as PollOptionState[],
    ...(row.correct !== null && { correctOptions: JSON.parse(row.correct) as number[] }),
    totalVoters: row.total_voters,
    createdAt: row.created_at,
    ...(row.closes_at !== null && { closesAt: row.closes_at }),
    ...(row.min_answers !== null && { minAnswers: row.min_answers }),
    notifyVotes: row.notify_votes === 1,
    ...(row.closed_at !== null && { closedAt: row.closed_at }),
    ...(row.closed_by !== null && { closedBy: row.closed_by as PollCloseReason }),
  };
}
