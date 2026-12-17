import type { DatabaseSync } from "node:sqlite";

/**
 * A restart that reports back (docs/design/extensions.md#a-restart-that-reports-back):
 * whoever asks the switchboard to restart (an extension, a form, a code command)
 * hands over a note of what to do once it is back. The note goes into the store
 * before the switchboard stops, since the process that took it is gone by then;
 * the new switchboard delivers it once its extensions have started, and drops it.
 *
 * Delivering a note: the message it names is edited ("Restarted ✓" and the new
 * version), and the requester's own "restarted" handler runs with the data it
 * passed (an extension's `onRestarted`, a code command's `restarted` run). When
 * neither happens (the requester is gone, or has no handler, and no message was
 * named or it can't be edited), a plain "Restarted" message goes where the
 * restart was asked from.
 *
 * A note that is not delivered within its window (the restart failed, or the
 * switchboard did not come back) expires: it is dropped, never delivered late.
 */

/** Schema 59: the notes of restarts asked for, until the new switchboard delivers them. */
export const RESTART_NOTES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS restart_notes (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    requester_kind TEXT NOT NULL,     -- extension | command | owner
    requester      TEXT NOT NULL,     -- the extension's or command's name; '' for the owner
    chat_id        INTEGER NOT NULL,  -- where the restart was asked from
    thread_id      INTEGER,
    message_id     INTEGER,           -- a message to edit once the restart is done
    html           TEXT,              -- that message's text then, before the restarted line
    data           TEXT,              -- JSON the requester handed over, handed back to it
    reason         TEXT NOT NULL,
    created_at     INTEGER NOT NULL,  -- ms since epoch
    expires_at     INTEGER NOT NULL   -- ms since epoch
  );
`;

/** How long a note waits for the new switchboard. */
export const RESTART_NOTE_MS = 15 * 60_000;
/** The most data a requester may hand over (JSON). */
export const MAX_RESTART_DATA = 16 * 1024;

/** Who asked for the restart. */
export type RestartRequester =
  | { kind: "extension"; name: string }
  | { kind: "command"; name: string }
  | { kind: "owner" };

/** What a requester hands over with its restart. */
export interface RestartNotice {
  /** Where the restart was asked from: the fallback message goes there. */
  chatId: number;
  threadId?: number;
  /** A message (of that chat) edited once the restart is done. */
  messageId?: number;
  /** Its text then (HTML), before the restarted line; default: the line alone. */
  html?: string;
  /** JSON handed back to the requester's "restarted" handler (up to 16 KB). */
  data?: unknown;
}

export interface RestartNote extends RestartNotice {
  id: number;
  requester: RestartRequester;
  reason: string;
  createdAt: number;
  expiresAt: number;
}

/** What a requester's "restarted" handler gets. */
export interface Restarted {
  /** The data it handed over, if any. */
  data?: unknown;
  /** The new switchboard's build (`0.1.70 (abc123)`). */
  version: string;
  reason: string;
  /** Where the restart was asked from. */
  chatId: number;
  threadId?: number;
  /** The message core edited, when the notice named one. */
  messageId?: number;
}

/** Thrown when a notice can't be kept (bad data): nothing is recorded, nothing restarts. */
export class RestartNoticeError extends Error {
  override name = "RestartNoticeError";
}

interface Row {
  id: number;
  requester_kind: string;
  requester: string;
  chat_id: number;
  thread_id: number | null;
  message_id: number | null;
  html: string | null;
  data: string | null;
  reason: string;
  created_at: number;
  expires_at: number;
}

export class RestartNoteStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Records a note; its id. Expired notes go first. */
  add(
    requester: RestartRequester,
    reason: string,
    notice: RestartNotice,
    now: number,
    windowMs = RESTART_NOTE_MS,
  ): number {
    let data: string | undefined;
    if (notice.data !== undefined) {
      try {
        data = JSON.stringify(notice.data);
      } catch (error) {
        throw new RestartNoticeError(`the restart's data isn't JSON: ${(error as Error).message}`);
      }
      if (data === undefined || Buffer.byteLength(data) > MAX_RESTART_DATA) {
        throw new RestartNoticeError(
          `the restart's data must be JSON of at most ${MAX_RESTART_DATA} bytes`,
        );
      }
    }
    this.expire(now);
    const result = this.#db
      .prepare(
        `INSERT INTO restart_notes (requester_kind, requester, chat_id, thread_id, message_id,
                                    html, data, reason, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        requester.kind,
        requester.kind === "owner" ? "" : requester.name,
        notice.chatId,
        notice.threadId ?? null,
        notice.messageId ?? null,
        notice.html ?? null,
        data ?? null,
        reason,
        now,
        now + windowMs,
      );
    return Number(result.lastInsertRowid);
  }

  /** Drops a note (its restart failed, or it was delivered). */
  drop(id: number): void {
    this.#db.prepare("DELETE FROM restart_notes WHERE id = ?").run(id);
  }

  /** Drops the notes whose window ended; how many. */
  expire(now: number): number {
    const result = this.#db.prepare("DELETE FROM restart_notes WHERE expires_at <= ?").run(now);
    return Number(result.changes);
  }

  /** Every note kept, oldest first. */
  list(): RestartNote[] {
    const rows = this.#db
      .prepare("SELECT * FROM restart_notes ORDER BY id")
      .all() as unknown as Row[];
    return rows.map(noteOf);
  }
}

function noteOf(row: Row): RestartNote {
  let data: unknown;
  if (row.data !== null) {
    try {
      data = JSON.parse(row.data);
    } catch {
      data = undefined; // written by this module as JSON; unreadable means left out
    }
  }
  const requester: RestartRequester =
    row.requester_kind === "extension"
      ? { kind: "extension", name: row.requester }
      : row.requester_kind === "command"
        ? { kind: "command", name: row.requester }
        : { kind: "owner" };
  return {
    id: row.id,
    requester,
    reason: row.reason,
    chatId: row.chat_id,
    ...(row.thread_id !== null && { threadId: row.thread_id }),
    ...(row.message_id !== null && { messageId: row.message_id }),
    ...(row.html !== null && { html: row.html }),
    ...(data !== undefined && { data }),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

/** The line a restarted message ends with. */
export function restartedLine(version: string): string {
  return `✅ Restarted ✓ (teleclaude ${version})`;
}

/** What delivering the notes needs. */
export interface RestartDeliveryDeps {
  notes: RestartNoteStore;
  /** The new switchboard's build label. */
  version: string;
  now: () => number;
  /** Edits a message (HTML, no buttons). */
  edit: (chatId: number, messageId: number, html: string) => Promise<void>;
  /** Sends a message (HTML). */
  send: (chatId: number, threadId: number | undefined, html: string) => Promise<void>;
  /**
   * Runs the requester's own "restarted" handler: true when one ran, false
   * when the requester is gone or has none. A throw is its failure.
   */
  notify: (requester: RestartRequester, restarted: Restarted) => Promise<boolean>;
  log: (event: string, text: string, attributes: Record<string, string | number>) => void;
}

/** What delivering came to, for tests and the log. */
export interface DeliveryOutcome {
  delivered: number;
  expired: number;
}

/**
 * Delivers the notes kept by the switchboard before this one (call it once its
 * extensions started), then drops them. Expired ones are dropped undelivered.
 */
export async function deliverRestartNotes(deps: RestartDeliveryDeps): Promise<DeliveryOutcome> {
  const expired = deps.notes.expire(deps.now());
  if (expired > 0) {
    deps.log("restart.notes_expired", "dropped restart notes whose window ended", { expired });
  }
  const notes = deps.notes.list();
  for (const note of notes) {
    // Dropped first: a note is delivered at most once, even if delivering it fails half-way.
    deps.notes.drop(note.id);
    await deliverOne(deps, note);
  }
  return { delivered: notes.length, expired };
}

async function deliverOne(deps: RestartDeliveryDeps, note: RestartNote): Promise<void> {
  const line = restartedLine(deps.version);
  const who =
    note.requester.kind === "owner" ? "owner" : `${note.requester.kind} ${note.requester.name}`;
  let edited = false;
  if (note.messageId !== undefined) {
    try {
      await deps.edit(
        note.chatId,
        note.messageId,
        note.html === undefined ? line : `${note.html}\n\n${line}`,
      );
      edited = true;
    } catch (error) {
      deps.log("restart.edit_failed", "a restarted message couldn't be edited", {
        requester: who,
        error: (error as Error).message,
      });
    }
  }
  let handled = false;
  try {
    handled = await deps.notify(note.requester, {
      ...(note.data !== undefined && { data: note.data }),
      version: deps.version,
      reason: note.reason,
      chatId: note.chatId,
      ...(note.threadId !== undefined && { threadId: note.threadId }),
      ...(edited && note.messageId !== undefined && { messageId: note.messageId }),
    });
  } catch (error) {
    deps.log("restart.handler_failed", "a requester's restarted handler failed", {
      requester: who,
      error: (error as Error).message,
    });
  }
  if (!edited && !handled) {
    try {
      await deps.send(note.chatId, note.threadId, `Restarted (teleclaude ${deps.version}).`);
    } catch (error) {
      deps.log("restart.notice_failed", "the restarted notice couldn't be sent", {
        requester: who,
        error: (error as Error).message,
      });
    }
  }
  deps.log("restart.delivered", "a restart note was delivered", {
    requester: who,
    edited: edited ? 1 : 0,
    handled: handled ? 1 : 0,
  });
}
