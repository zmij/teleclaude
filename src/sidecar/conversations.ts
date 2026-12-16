import type { DatabaseSync } from "node:sqlite";
import type { ConversationEndReason, ConversationInvocation } from "../shared/code-commands.js";

/**
 * Conversations (docs/design/conversations.md): a code command's open
 * exchange with one person in one chat and topic, so that what they type
 * next goes to the command and not to a session. Kept in the bot's store, so
 * a restart keeps them; an expiry that fell while the sidecar was down is
 * handled when it starts.
 */

/** Schema 56: the open conversations, one per chat, topic and person. */
export const CONVERSATIONS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS conversations (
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
    expires_at  INTEGER NOT NULL,
    PRIMARY KEY (chat_id, thread_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS conversations_expiry ON conversations (expires_at);
`;

/** Where a conversation is: a chat, a topic in it (or none), a person. */
export interface ConversationKey {
  chatId: number;
  threadId: number | undefined;
  userId: number;
}

/** An open conversation. */
export interface Conversation extends ConversationKey {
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

interface Row {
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

  get(key: ConversationKey): Conversation | undefined {
    const row = this.#db
      .prepare("SELECT * FROM conversations WHERE chat_id = ? AND thread_id = ? AND user_id = ?")
      .get(key.chatId, key.threadId ?? 0, key.userId) as Row | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  put(conversation: Conversation): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO conversations (chat_id, thread_id, user_id, command, chat_type,
           user_name, username, state, prompt, timeout_ms, started_at, expires_at)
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
  }

  delete(key: ConversationKey): void {
    this.#db
      .prepare("DELETE FROM conversations WHERE chat_id = ? AND thread_id = ? AND user_id = ?")
      .run(key.chatId, key.threadId ?? 0, key.userId);
  }

  /** Those idle past their expiry at `now`. */
  expired(now: number): Conversation[] {
    const rows = this.#db
      .prepare("SELECT * FROM conversations WHERE expires_at <= ? ORDER BY expires_at")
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
  /** The longest a timer is set for (tests shorten it); it is set again when it fires early. */
  maxTimerMs?: number;
}

/** The longest setTimeout Node takes. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * The open conversations: opening (which replaces one at the same key),
 * state, prompts, the idle clock and its expiry, and endings.
 */
export class Conversations {
  readonly #store: ConversationStore;
  readonly #onEnd: ConversationsDeps["onEnd"];
  readonly #now: () => number;
  readonly #maxTimerMs: number;
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(deps: ConversationsDeps) {
    this.#store = deps.store;
    this.#onEnd = deps.onEnd;
    this.#now = deps.now ?? Date.now;
    this.#maxTimerMs = Math.min(deps.maxTimerMs ?? MAX_TIMER_MS, MAX_TIMER_MS);
  }

  /** Ends those that expired (while the sidecar was down too), and sets the timer for the next. */
  sweep(): void {
    if (this.#stopped) {
      return;
    }
    for (const conversation of this.#store.expired(this.#now())) {
      this.#store.delete(conversation);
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

  /** The open conversation at a key, if it has not expired. */
  get(key: ConversationKey): Conversation | undefined {
    const conversation = this.#store.get(key);
    if (conversation !== undefined && conversation.expiresAt <= this.#now()) {
      // Expired, and the timer has not come round yet.
      this.sweep();
      return undefined;
    }
    return conversation;
  }

  /** The command's open conversation at a key, if that is whose it is. */
  of(command: string, key: ConversationKey): Conversation | undefined {
    const conversation = this.get(key);
    return conversation?.command === command ? conversation : undefined;
  }

  /**
   * Opens a conversation for the command at the key. One open there (of this
   * command or another) ends first, with reason `replaced`.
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
    },
  ): Conversation {
    const previous = this.get(key);
    if (previous !== undefined) {
      this.#store.delete(previous);
      this.#onEnd(previous, "replaced");
    }
    const now = this.#now();
    const conversation: Conversation = {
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
    };
    this.#store.put(conversation);
    this.#arm();
    return conversation;
  }

  /** Replaces the state of the command's conversation at the key; false when none is open. */
  set(command: string, key: ConversationKey, state: unknown): boolean {
    const conversation = this.of(command, key);
    if (conversation === undefined) {
      return false;
    }
    const { state: _old, ...rest } = conversation;
    this.#store.put(state === undefined ? rest : { ...rest, state });
    return true;
  }

  /** Keeps a prompt's message id with the command's conversation at the key, when one is open. */
  prompt(command: string, key: ConversationKey, messageId: number): void {
    const conversation = this.of(command, key);
    if (conversation !== undefined) {
      this.#store.put({ ...conversation, prompt: messageId });
    }
  }

  /** Restarts the idle clock of the command's conversation at the key, when one is open. */
  touch(command: string, key: ConversationKey): Conversation | undefined {
    const conversation = this.of(command, key);
    if (conversation === undefined) {
      return undefined;
    }
    const touched = { ...conversation, expiresAt: this.#now() + conversation.timeoutMs };
    this.#store.put(touched);
    this.#arm();
    return touched;
  }

  /** Ends the command's conversation at the key as it asked (no end run); false when none was open. */
  end(command: string, key: ConversationKey): boolean {
    const conversation = this.of(command, key);
    if (conversation === undefined) {
      return false;
    }
    this.#store.delete(conversation);
    this.#arm();
    return true;
  }

  /** Ends the conversation at the key for a reason the command did not choose; it gets its end run. */
  close(key: ConversationKey, reason: ConversationEndReason): Conversation | undefined {
    const conversation = this.#store.get(key);
    if (conversation === undefined) {
      return undefined;
    }
    this.#store.delete(conversation);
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
    const wait = Math.min(Math.max(0, next - this.#now()), this.#maxTimerMs);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.sweep();
    }, wait);
    this.#timer.unref();
  }
}
