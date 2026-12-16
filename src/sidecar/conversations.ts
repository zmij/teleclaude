import type { DatabaseSync } from "node:sqlite";
import type {
  ConversationEndReason,
  ConversationInvocation,
  ConversationMode,
} from "../shared/code-commands.js";

/**
 * Conversations (docs/design/conversations.md): a code command's open
 * exchange with one person in one chat and topic, so that what they type
 * next goes to the command and not to a session. Kept in the bot's store, so
 * a restart keeps them; an expiry that fell while the sidecar was down is
 * handled when it starts. A command declared `conversation: concurrent` may
 * keep several open for the same person there; an answer goes to the one
 * whose prompt it replies to, else to the newest.
 */

/**
 * Schema 56: the open conversations, and the messages that tie to one: its
 * prompts (a reply to one answers that conversation), what its runs sent (a
 * press on a button under one is that conversation's) and the messages it
 * took (an edit of one goes to it).
 */
export const CONVERSATIONS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS conversations (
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
  CREATE INDEX IF NOT EXISTS conversations_key ON conversations (chat_id, thread_id, user_id);
  CREATE INDEX IF NOT EXISTS conversations_expiry ON conversations (expires_at);
  CREATE TABLE IF NOT EXISTS conversation_messages (
    chat_id         INTEGER NOT NULL,
    message_id      INTEGER NOT NULL,
    kind            TEXT    NOT NULL, -- prompt or sent (the bot's), or taken (the person's)
    conversation_id INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id, kind)
  );
  CREATE INDEX IF NOT EXISTS conversation_messages_of
    ON conversation_messages (conversation_id);
`;

/** Where a conversation is: a chat, a topic in it (or none), a person. */
export interface ConversationKey {
  chatId: number;
  threadId: number | undefined;
  userId: number;
}

/** An open conversation. */
export interface Conversation extends ConversationKey {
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

/** A message tied to a conversation: one of its prompts, or a message it took. */
export type ConversationMessageKind = "prompt" | "taken" | "sent";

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

function fromRow(row: Row): Conversation {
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

/** The open conversations, in the bot's store. */
export class ConversationStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  get(id: number): Conversation | undefined {
    const row = this.#db.prepare("SELECT * FROM conversations WHERE id = ?").get(id) as
      | Row
      | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /** Those open at a key, oldest first. */
  at(key: ConversationKey): Conversation[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM conversations WHERE chat_id = ? AND thread_id = ? AND user_id = ? ORDER BY id",
      )
      .all(key.chatId, key.threadId ?? 0, key.userId) as unknown as Row[];
    return rows.map(fromRow);
  }

  /** Stores a new conversation; returns it with its id. */
  insert(conversation: Omit<Conversation, "id">): Conversation {
    const result = this.#db
      .prepare(
        `INSERT INTO conversations (chat_id, thread_id, user_id, command, chat_type, user_name,
           username, state, prompt, timeout_ms, started_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        conversation.chatId,
        conversation.threadId ?? 0,
        conversation.userId,
        conversation.command,
        conversation.chatType,
        conversation.user.name ?? null,
        conversation.user.username ?? null,
        conversation.state === undefined ? null : JSON.stringify(conversation.state),
        conversation.prompt ?? null,
        conversation.timeoutMs,
        conversation.startedAt,
        conversation.expiresAt,
      );
    const id = Number(result.lastInsertRowid);
    if (conversation.prompt !== undefined) {
      this.note(id, conversation.chatId, conversation.prompt, "prompt");
    }
    return { ...conversation, id };
  }

  /** Writes a conversation's state, prompt and expiry. */
  update(conversation: Conversation): void {
    this.#db
      .prepare("UPDATE conversations SET state = ?, prompt = ?, expires_at = ? WHERE id = ?")
      .run(
        conversation.state === undefined ? null : JSON.stringify(conversation.state),
        conversation.prompt ?? null,
        conversation.expiresAt,
        conversation.id,
      );
  }

  /** Forgets a conversation and the messages tied to it. */
  delete(id: number): void {
    this.#db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
    this.#db.prepare("DELETE FROM conversation_messages WHERE conversation_id = ?").run(id);
  }

  /** Ties a message to a conversation. */
  note(id: number, chatId: number, messageId: number, kind: ConversationMessageKind): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO conversation_messages (chat_id, message_id, kind, conversation_id)
         VALUES (?, ?, ?, ?)`,
      )
      .run(chatId, messageId, kind, id);
  }

  /** The conversation a message is tied to, if it is still open. */
  byMessage(
    chatId: number,
    messageId: number,
    kind: ConversationMessageKind,
  ): Conversation | undefined {
    const row = this.#db
      .prepare(
        `SELECT c.* FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE m.chat_id = ? AND m.message_id = ? AND m.kind = ?`,
      )
      .get(chatId, messageId, kind) as Row | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /** Those idle past their expiry at `now`. */
  expired(now: number): Conversation[] {
    const rows = this.#db
      .prepare("SELECT * FROM conversations WHERE expires_at <= ? ORDER BY expires_at, id")
      .all(now) as unknown as Row[];
    return rows.map(fromRow);
  }

  /** When the next one expires, if any is open. */
  nextExpiry(): number | undefined {
    const row = this.#db.prepare("SELECT min(expires_at) AS at FROM conversations").get() as
      | { at: number | null }
      | undefined;
    return row?.at ?? undefined;
  }
}

/** A conversation as a run sees it (`invocation.conversation`). */
export function conversationView(
  conversation: Conversation,
  reason?: ConversationEndReason,
): ConversationInvocation {
  return {
    id: conversation.id,
    ...(conversation.state !== undefined && { state: conversation.state }),
    started: new Date(conversation.startedAt).toISOString(),
    expires: new Date(conversation.expiresAt).toISOString(),
    ...(conversation.prompt !== undefined && { prompt: conversation.prompt }),
    ...(reason !== undefined && { reason }),
  };
}

export interface ConversationsDeps {
  store: ConversationStore;
  /** An ending the command did not ask for: app.ts runs its end run. */
  onEnd: (conversation: Conversation, reason: ConversationEndReason) => void;
  now?: () => number;
}

/** The longest setTimeout Node takes. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * The open conversations: opening (which replaces another command's, or, for
 * `restart`, the command's own), state, prompts, the idle clock and its
 * expiry, and endings.
 */
export class Conversations {
  readonly #store: ConversationStore;
  readonly #onEnd: ConversationsDeps["onEnd"];
  readonly #now: () => number;
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(deps: ConversationsDeps) {
    this.#store = deps.store;
    this.#onEnd = deps.onEnd;
    this.#now = deps.now ?? Date.now;
  }

  /** Ends those that expired (while the sidecar was down too), and sets the timer for the next. */
  sweep(): void {
    if (this.#stopped) {
      return;
    }
    for (const conversation of this.#store.expired(this.#now())) {
      this.#store.delete(conversation.id);
      this.#onEnd(conversation, "timeout");
    }
    this.#arm();
  }

  /** Stops the timer (the sidecar stops); conversations stay in the store. */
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

  /** The conversations open at a key, oldest first. */
  at(key: ConversationKey): Conversation[] {
    this.#expire();
    return this.#store.at(key);
  }

  /** An open conversation by its id. */
  byId(id: number): Conversation | undefined {
    this.#expire();
    return this.#store.get(id);
  }

  /** The newest of the command's conversations at a key. */
  newestOf(command: string, key: ConversationKey): Conversation | undefined {
    return this.at(key)
      .filter((one) => one.command === command)
      .at(-1);
  }

  /**
   * The conversation at a key a message from its person goes to: the one
   * whose prompt it replies to, else the newest.
   */
  forMessage(key: ConversationKey, replyTo: number | undefined): Conversation | undefined {
    const open = this.at(key);
    if (replyTo !== undefined) {
      const prompted = this.#store.byMessage(key.chatId, replyTo, "prompt");
      if (prompted !== undefined && open.some((one) => one.id === prompted.id)) {
        return prompted;
      }
    }
    return open.at(-1);
  }

  /** The open conversation that took a message, if any. */
  takenBy(chatId: number, messageId: number): Conversation | undefined {
    this.#expire();
    return this.#store.byMessage(chatId, messageId, "taken");
  }

  /**
   * Opens a conversation for the command at the key. Another command's open
   * there end first, with reason `replaced`; the command's own are replaced
   * silently (`restart`) or stay open beside it (`concurrent`).
   */
  start(
    command: string,
    key: ConversationKey,
    options: {
      chatType: string;
      user: { name?: string; username?: string };
      state?: unknown;
      timeoutMs: number;
      prompt?: number;
      mode?: ConversationMode;
    },
  ): Conversation {
    for (const open of this.at(key)) {
      if (open.command !== command) {
        this.#store.delete(open.id);
        this.#onEnd(open, "replaced");
      } else if (options.mode !== "concurrent") {
        this.#store.delete(open.id);
      }
    }
    const now = this.#now();
    const conversation = this.#store.insert({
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
    return conversation;
  }

  /** Replaces a conversation's state; false when it is not open. */
  set(id: number, state: unknown): boolean {
    const conversation = this.byId(id);
    if (conversation === undefined) {
      return false;
    }
    const { state: _old, ...rest } = conversation;
    this.#store.update(state === undefined ? rest : { ...rest, state });
    return true;
  }

  /** Keeps a prompt with a conversation: a reply to it answers this one. */
  prompt(id: number, messageId: number): void {
    const conversation = this.byId(id);
    if (conversation !== undefined) {
      this.#store.update({ ...conversation, prompt: messageId });
      this.#store.note(id, conversation.chatId, messageId, "prompt");
    }
  }

  /** Keeps what a conversation's run sent: a press on a button under one is this one's. */
  sent(id: number, messageIds: readonly number[]): void {
    const conversation = this.#store.get(id);
    if (conversation !== undefined) {
      for (const messageId of messageIds) {
        this.#store.note(id, conversation.chatId, messageId, "sent");
      }
    }
  }

  /**
   * The conversation a press on a button under one of the bot's messages is
   * for: the open one of the command, with the presser, whose run sent it.
   */
  forPress(command: string, key: ConversationKey, messageId: number): Conversation | undefined {
    this.#expire();
    const owner = this.#store.byMessage(key.chatId, messageId, "sent");
    return owner !== undefined &&
      owner.command === command &&
      owner.userId === key.userId &&
      owner.threadId === key.threadId
      ? owner
      : undefined;
  }

  /** Keeps a message a conversation took: an edit of it goes to this one. */
  taken(id: number, messageId: number): void {
    const conversation = this.#store.get(id);
    if (conversation !== undefined) {
      this.#store.note(id, conversation.chatId, messageId, "taken");
    }
  }

  /** Restarts a conversation's idle clock; the conversation, when it is open. */
  touch(id: number): Conversation | undefined {
    const conversation = this.byId(id);
    if (conversation === undefined) {
      return undefined;
    }
    const touched = { ...conversation, expiresAt: this.#now() + conversation.timeoutMs };
    this.#store.update(touched);
    this.#arm();
    return touched;
  }

  /** Ends a conversation as its command asked (no end run); false when it was not open. */
  end(id: number): boolean {
    if (this.byId(id) === undefined) {
      return false;
    }
    this.#store.delete(id);
    this.#arm();
    return true;
  }

  /** Ends a conversation for a reason its command did not choose; it gets its end run. */
  close(id: number, reason: ConversationEndReason): Conversation | undefined {
    const conversation = this.#store.get(id);
    if (conversation === undefined) {
      return undefined;
    }
    this.#store.delete(id);
    this.#arm();
    this.#onEnd(conversation, reason);
    return conversation;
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
