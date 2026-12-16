import type { DatabaseSync } from "node:sqlite";
import type { DialogEndReason, DialogInvocation, DialogMode } from "../shared/code-commands.js";

/**
 * Dialogs (docs/design/dialogs.md): a code command's open
 * exchange with one person in one chat and topic, so that what they type
 * next goes to the command and not to a session. Kept in the bot's store, so
 * a restart keeps them; an expiry that fell while the switchboard was down is
 * handled when it starts. A command declared `dialog: concurrent` may
 * keep several open for the same person there; an answer goes to the one
 * whose prompt it replies to, else to the newest.
 */

/**
 * Schema 56: the open dialogs, and the messages that tie to one: its
 * prompts (a reply to one answers that dialog), what its runs sent (a
 * press on a button under one is that dialog's) and the messages it
 * took (an edit of one goes to it).
 */
export const DIALOGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS dialogs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id     INTEGER NOT NULL,
    thread_id   INTEGER NOT NULL,     -- 0: the chat itself (no topic)
    user_id     INTEGER NOT NULL,
    command     TEXT    NOT NULL,
    chat_type   TEXT    NOT NULL,
    user_name   TEXT,
    username    TEXT,
    state       TEXT,                 -- JSON, or NULL when none was set
    prompt      INTEGER,              -- the last prompt's message id
    timeout_ms  INTEGER NOT NULL,
    started_at  INTEGER NOT NULL,     -- ms since epoch
    expires_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS dialogs_key ON dialogs (chat_id, thread_id, user_id);
  CREATE INDEX IF NOT EXISTS dialogs_expiry ON dialogs (expires_at);
  CREATE TABLE IF NOT EXISTS dialog_messages (
    chat_id         INTEGER NOT NULL,
    message_id      INTEGER NOT NULL,
    kind            TEXT    NOT NULL, -- prompt or sent (the bot's), or taken (the person's)
    dialog_id INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id, kind)
  );
  CREATE INDEX IF NOT EXISTS dialog_messages_of
    ON dialog_messages (dialog_id);
`;

/** Where a dialog is: a chat, a topic in it (or none), a person. */
export interface DialogKey {
  chatId: number;
  threadId: number | undefined;
  userId: number;
}

/** An open dialog. */
export interface Dialog extends DialogKey {
  id: number;
  command: string;
  chatType: string;
  user: { name?: string; username?: string };
  /** JSON-able; undefined when none was set. */
  state?: unknown;
  prompt?: number;
  timeoutMs: number;
  startedAt: number;
  expiresAt: number;
}

/** A message tied to a dialog: one of its prompts, or a message it took. */
export type DialogMessageKind = "prompt" | "taken" | "sent";

interface Row {
  id: number;
  chat_id: number;
  thread_id: number;
  user_id: number;
  command: string;
  chat_type: string;
  user_name: string | null;
  username: string | null;
  state: string | null;
  prompt: number | null;
  timeout_ms: number;
  started_at: number;
  expires_at: number;
}

function fromRow(row: Row): Dialog {
  let state: unknown;
  if (row.state !== null) {
    try {
      state = JSON.parse(row.state);
    } catch {
      state = undefined;
    }
  }
  return {
    id: row.id,
    chatId: row.chat_id,
    threadId: row.thread_id === 0 ? undefined : row.thread_id,
    userId: row.user_id,
    command: row.command,
    chatType: row.chat_type,
    user: {
      ...(row.user_name !== null && { name: row.user_name }),
      ...(row.username !== null && { username: row.username }),
    },
    ...(state !== undefined && { state }),
    ...(row.prompt !== null && { prompt: row.prompt }),
    timeoutMs: row.timeout_ms,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
  };
}

/** The open dialogs, in the bot's store. */
export class DialogStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  get(id: number): Dialog | undefined {
    const row = this.#db.prepare("SELECT * FROM dialogs WHERE id = ?").get(id) as Row | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /** Those open at a key, oldest first. */
  at(key: DialogKey): Dialog[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM dialogs WHERE chat_id = ? AND thread_id = ? AND user_id = ? ORDER BY id",
      )
      .all(key.chatId, key.threadId ?? 0, key.userId) as unknown as Row[];
    return rows.map(fromRow);
  }

  /** Stores a new dialog; returns it with its id. */
  insert(dialog: Omit<Dialog, "id">): Dialog {
    const result = this.#db
      .prepare(
        `INSERT INTO dialogs (chat_id, thread_id, user_id, command, chat_type, user_name,
           username, state, prompt, timeout_ms, started_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        dialog.chatId,
        dialog.threadId ?? 0,
        dialog.userId,
        dialog.command,
        dialog.chatType,
        dialog.user.name ?? null,
        dialog.user.username ?? null,
        dialog.state === undefined ? null : JSON.stringify(dialog.state),
        dialog.prompt ?? null,
        dialog.timeoutMs,
        dialog.startedAt,
        dialog.expiresAt,
      );
    const id = Number(result.lastInsertRowid);
    if (dialog.prompt !== undefined) {
      this.note(id, dialog.chatId, dialog.prompt, "prompt");
    }
    return { ...dialog, id };
  }

  /** Writes a dialog's state, prompt and expiry. */
  update(dialog: Dialog): void {
    this.#db
      .prepare("UPDATE dialogs SET state = ?, prompt = ?, expires_at = ? WHERE id = ?")
      .run(
        dialog.state === undefined ? null : JSON.stringify(dialog.state),
        dialog.prompt ?? null,
        dialog.expiresAt,
        dialog.id,
      );
  }

  /** Forgets a dialog and the messages tied to it. */
  delete(id: number): void {
    this.#db.prepare("DELETE FROM dialogs WHERE id = ?").run(id);
    this.#db.prepare("DELETE FROM dialog_messages WHERE dialog_id = ?").run(id);
  }

  /** Ties a message to a dialog. */
  note(id: number, chatId: number, messageId: number, kind: DialogMessageKind): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO dialog_messages (chat_id, message_id, kind, dialog_id)
         VALUES (?, ?, ?, ?)`,
      )
      .run(chatId, messageId, kind, id);
  }

  /** The dialog a message is tied to, if it is still open. */
  byMessage(chatId: number, messageId: number, kind: DialogMessageKind): Dialog | undefined {
    const row = this.#db
      .prepare(
        `SELECT c.* FROM dialog_messages m JOIN dialogs c ON c.id = m.dialog_id
         WHERE m.chat_id = ? AND m.message_id = ? AND m.kind = ?`,
      )
      .get(chatId, messageId, kind) as Row | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /** Those idle past their expiry at `now`. */
  expired(now: number): Dialog[] {
    const rows = this.#db
      .prepare("SELECT * FROM dialogs WHERE expires_at <= ? ORDER BY expires_at, id")
      .all(now) as unknown as Row[];
    return rows.map(fromRow);
  }

  /** When the next one expires, if any is open. */
  nextExpiry(): number | undefined {
    const row = this.#db.prepare("SELECT min(expires_at) AS at FROM dialogs").get() as
      | { at: number | null }
      | undefined;
    return row?.at ?? undefined;
  }
}

/** A dialog as a run sees it (`invocation.dialog`). */
export function dialogView(dialog: Dialog, reason?: DialogEndReason): DialogInvocation {
  return {
    id: dialog.id,
    ...(dialog.state !== undefined && { state: dialog.state }),
    started: new Date(dialog.startedAt).toISOString(),
    expires: new Date(dialog.expiresAt).toISOString(),
    ...(dialog.prompt !== undefined && { prompt: dialog.prompt }),
    ...(reason !== undefined && { reason }),
  };
}

export interface DialogsDeps {
  store: DialogStore;
  /** An ending the command did not ask for: app.ts runs its end run. */
  onEnd: (dialog: Dialog, reason: DialogEndReason) => void;
  now?: () => number;
}

/** The longest setTimeout Node takes. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * The open dialogs: opening (which replaces another command's, or, for
 * `restart`, the command's own), state, prompts, the idle clock and its
 * expiry, and endings.
 */
export class Dialogs {
  readonly #store: DialogStore;
  readonly #onEnd: DialogsDeps["onEnd"];
  readonly #now: () => number;
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(deps: DialogsDeps) {
    this.#store = deps.store;
    this.#onEnd = deps.onEnd;
    this.#now = deps.now ?? Date.now;
  }

  /** Ends those that expired (while the switchboard was down too), and sets the timer for the next. */
  sweep(): void {
    if (this.#stopped) {
      return;
    }
    for (const dialog of this.#store.expired(this.#now())) {
      this.#store.delete(dialog.id);
      this.#onEnd(dialog, "timeout");
    }
    this.#arm();
  }

  /** Stops the timer (the switchboard stops); dialogs stay in the store. */
  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
  }

  /** Ends the expired ones the timer has not come round to yet. */
  #expire(): void {
    const now = this.#now();
    if ((this.#store.nextExpiry() ?? Number.POSITIVE_INFINITY) <= now) {
      this.sweep();
    }
  }

  /** The dialogs open at a key, oldest first. */
  at(key: DialogKey): Dialog[] {
    this.#expire();
    return this.#store.at(key);
  }

  /** An open dialog by its id. */
  byId(id: number): Dialog | undefined {
    this.#expire();
    return this.#store.get(id);
  }

  /** The newest of the command's dialogs at a key. */
  newestOf(command: string, key: DialogKey): Dialog | undefined {
    return this.at(key)
      .filter((one) => one.command === command)
      .at(-1);
  }

  /**
   * The dialog at a key a message from its person goes to: the one
   * whose prompt it replies to, else the newest.
   */
  forMessage(key: DialogKey, replyTo: number | undefined): Dialog | undefined {
    const open = this.at(key);
    if (replyTo !== undefined) {
      const prompted = this.#store.byMessage(key.chatId, replyTo, "prompt");
      if (prompted !== undefined && open.some((one) => one.id === prompted.id)) {
        return prompted;
      }
    }
    return open.at(-1);
  }

  /** The open dialog that took a message, if any. */
  takenBy(chatId: number, messageId: number): Dialog | undefined {
    this.#expire();
    return this.#store.byMessage(chatId, messageId, "taken");
  }

  /**
   * Opens a dialog for the command at the key. Another command's open
   * there end first, with reason `replaced`; the command's own are replaced
   * silently (`restart`) or stay open beside it (`concurrent`).
   */
  start(
    command: string,
    key: DialogKey,
    options: {
      chatType: string;
      user: { name?: string; username?: string };
      state?: unknown;
      timeoutMs: number;
      prompt?: number;
      mode?: DialogMode;
    },
  ): Dialog {
    for (const open of this.at(key)) {
      if (open.command !== command) {
        this.#store.delete(open.id);
        this.#onEnd(open, "replaced");
      } else if (options.mode !== "concurrent") {
        this.#store.delete(open.id);
      }
    }
    const now = this.#now();
    const dialog = this.#store.insert({
      chatId: key.chatId,
      threadId: key.threadId,
      userId: key.userId,
      command,
      chatType: options.chatType,
      user: options.user,
      ...(options.state !== undefined && { state: options.state }),
      ...(options.prompt !== undefined && { prompt: options.prompt }),
      timeoutMs: options.timeoutMs,
      startedAt: now,
      expiresAt: now + options.timeoutMs,
    });
    this.#arm();
    return dialog;
  }

  /** Replaces a dialog's state; false when it is not open. */
  set(id: number, state: unknown): boolean {
    const dialog = this.byId(id);
    if (dialog === undefined) {
      return false;
    }
    const { state: _old, ...rest } = dialog;
    this.#store.update(state === undefined ? rest : { ...rest, state });
    return true;
  }

  /** Keeps a prompt with a dialog: a reply to it answers this one. */
  prompt(id: number, messageId: number): void {
    const dialog = this.byId(id);
    if (dialog !== undefined) {
      this.#store.update({ ...dialog, prompt: messageId });
      this.#store.note(id, dialog.chatId, messageId, "prompt");
    }
  }

  /** Keeps what a dialog's run sent: a press on a button under one is this one's. */
  sent(id: number, messageIds: readonly number[]): void {
    const dialog = this.#store.get(id);
    if (dialog !== undefined) {
      for (const messageId of messageIds) {
        this.#store.note(id, dialog.chatId, messageId, "sent");
      }
    }
  }

  /**
   * The dialog a press on a button under one of the bot's messages is
   * for: the open one of the command, with the presser, whose run sent it.
   */
  forPress(command: string, key: DialogKey, messageId: number): Dialog | undefined {
    this.#expire();
    const owner = this.#store.byMessage(key.chatId, messageId, "sent");
    return owner !== undefined &&
      owner.command === command &&
      owner.userId === key.userId &&
      owner.threadId === key.threadId
      ? owner
      : undefined;
  }

  /** Keeps a message a dialog took: an edit of it goes to this one. */
  taken(id: number, messageId: number): void {
    const dialog = this.#store.get(id);
    if (dialog !== undefined) {
      this.#store.note(id, dialog.chatId, messageId, "taken");
    }
  }

  /** Restarts a dialog's idle clock; the dialog, when it is open. */
  touch(id: number): Dialog | undefined {
    const dialog = this.byId(id);
    if (dialog === undefined) {
      return undefined;
    }
    const touched = { ...dialog, expiresAt: this.#now() + dialog.timeoutMs };
    this.#store.update(touched);
    this.#arm();
    return touched;
  }

  /** Ends a dialog as its command asked (no end run); false when it was not open. */
  end(id: number): boolean {
    if (this.byId(id) === undefined) {
      return false;
    }
    this.#store.delete(id);
    this.#arm();
    return true;
  }

  /** Ends a dialog for a reason its command did not choose; it gets its end run. */
  close(id: number, reason: DialogEndReason): Dialog | undefined {
    const dialog = this.#store.get(id);
    if (dialog === undefined) {
      return undefined;
    }
    this.#store.delete(id);
    this.#arm();
    this.#onEnd(dialog, reason);
    return dialog;
  }

  #arm(): void {
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    if (this.#stopped) {
      return;
    }
    const next = this.#store.nextExpiry();
    if (next === undefined) {
      return;
    }
    const wait = Math.min(Math.max(0, next - this.#now()), MAX_TIMER_MS);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.sweep();
    }, wait);
    this.#timer.unref();
  }
}
