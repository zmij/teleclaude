import type { DatabaseSync } from "node:sqlite";
import type { OwnerTopic } from "./owner-topic.js";
import {
  MissingThreadError,
  type SendMediaOptions,
  type SendOptions,
  type TelegramPort,
} from "./telegram.js";

/**
 * Standing topics in private chats with topics (threaded DMs, #149).
 *
 * When the bot's private chats have topics, a message sent without a thread
 * lands outside every topic. So the sidecar keeps a **General** topic in the
 * private chat of everyone with DM access, and a **Status** topic in the
 * owner's, where the pinned status board lives. They are created when the
 * person first writes, or lazily on the first send to an older chat, and
 * created again when the person deleted them.
 *
 * A message to a private chat that names no thread goes to the owner's active
 * topic (OwnerTopic, #148) in the owner's chat, else to General. A thread the
 * sender names is kept. Chats of people without DM access, chats without
 * topics, and groups are left as they were.
 */

export type StandingRole = "general" | "status";
/**
 * A topic's role: a standing one, or a topic a code command asked for by
 * name in the owner's chat (`topic:Errors`, #165).
 */
export type DmTopicRole = StandingRole | `topic:${string}`;

/** The names the standing topics get. */
export const DM_TOPIC_NAMES: Readonly<Record<StandingRole, string>> = {
  general: "General",
  status: "Status",
};

/** The name a topic of this role has. */
export function topicName(role: DmTopicRole): string {
  return role.startsWith("topic:")
    ? role.slice("topic:".length)
    : DM_TOPIC_NAMES[role as StandingRole];
}

/** The longest name Telegram takes for a topic. */
export const TOPIC_NAME_MAX = 128;
/** How many named topics the owner's chat may get. */
export const MAX_NAMED_TOPICS = 20;

/** Schema 32: the standing topics of private chats. */
export const DM_TOPICS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS dm_topics (
    chat_id     INTEGER NOT NULL,
    role        TEXT    NOT NULL,   -- general | status | topic:<name>
    thread_id   INTEGER NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (chat_id, role)
  );
`;

export class DmTopicStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  get(chatId: number, role: DmTopicRole): number | undefined {
    const row = this.#db
      .prepare("SELECT thread_id FROM dm_topics WHERE chat_id = ? AND role = ?")
      .get(chatId, role) as { thread_id: number } | undefined;
    return row?.thread_id;
  }

  set(chatId: number, role: DmTopicRole, threadId: number, at = Date.now()): void {
    this.#db
      .prepare(
        `INSERT INTO dm_topics (chat_id, role, thread_id, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (chat_id, role) DO UPDATE SET thread_id = excluded.thread_id,
           created_at = excluded.created_at`,
      )
      .run(chatId, role, threadId, at);
  }

  /** How many named topics (`topic:<name>`) a chat has. */
  namedCount(chatId: number): number {
    const row = this.#db
      .prepare("SELECT COUNT(*) AS n FROM dm_topics WHERE chat_id = ? AND role LIKE 'topic:%'")
      .get(chatId) as { n: number };
    return row.n;
  }

  /** The role a thread of a chat has, if it is one of the standing topics. */
  roleOf(chatId: number, threadId: number): DmTopicRole | undefined {
    const row = this.#db
      .prepare("SELECT role FROM dm_topics WHERE chat_id = ? AND thread_id = ?")
      .get(chatId, threadId) as { role: DmTopicRole } | undefined;
    return row?.role;
  }
}

/** How long whether the bot's private chats have topics is remembered. */
export const TOPICS_ENABLED_TTL_MS = 10 * 60_000;
/** After a topic could not be created, how long before trying again. */
export const CREATE_RETRY_MS = 10 * 60_000;

export interface DmTopicsDeps {
  ownerId: number;
  /** Turned off in the config (`dm-topics: false`). */
  disabled?: boolean | undefined;
  /** Whether the bot's private chats have topics (getMe's has_topics_enabled). */
  topicsEnabled: () => Promise<boolean>;
  /** Whether a private chat's user has DM access (the owner always has). */
  hasDmAccess: (userId: number) => boolean;
  /** Creates a topic in a private chat; returns its thread id. */
  create: (chatId: number, name: string) => Promise<number>;
  store: DmTopicStore;
  now: () => number;
  log: (text: string) => void;
}

export class DmTopics {
  readonly #deps: DmTopicsDeps;
  #enabled: { value: boolean; at: number } | undefined;
  /** Creations in flight, so two sends don't create the same topic twice. */
  readonly #creating = new Map<string, Promise<number | undefined>>();
  /** When creating failed, per chat and role. */
  readonly #failedAt = new Map<string, number>();

  constructor(deps: DmTopicsDeps) {
    this.#deps = deps;
  }

  /** The roles a private chat gets: Status only in the owner's. */
  roles(chatId: number): DmTopicRole[] {
    return chatId === this.#deps.ownerId ? ["general", "status"] : ["general"];
  }

  /** Whether a chat gets standing topics at all (before asking Telegram). */
  #eligible(chatId: number): boolean {
    return (
      this.#deps.disabled !== true &&
      chatId > 0 &&
      (chatId === this.#deps.ownerId || this.#deps.hasDmAccess(chatId))
    );
  }

  async #topicsEnabled(): Promise<boolean> {
    const now = this.#deps.now();
    if (this.#enabled !== undefined && now - this.#enabled.at < TOPICS_ENABLED_TTL_MS) {
      return this.#enabled.value;
    }
    let value = false;
    try {
      value = await this.#deps.topicsEnabled();
    } catch (error) {
      this.#deps.log(
        `checking whether private chats have topics failed: ${(error as Error).message}`,
      );
      // Keep what was known; try again on the next send after the TTL.
      value = this.#enabled?.value ?? false;
    }
    this.#enabled = { value, at: now };
    return value;
  }

  /** Whether a private chat has topics: eligible, and the bot's private chats have them. */
  async threaded(chatId: number): Promise<boolean> {
    return this.#eligible(chatId) && (await this.#topicsEnabled());
  }

  /**
   * A topic of the owner's chat with this name, made on first use and kept
   * (made again when deleted), for code commands. Undefined when the chat has
   * no topics, creating failed, or the owner's chat has MAX_NAMED_TOPICS
   * already. Throws on a bad name.
   */
  async named(name: string): Promise<number | undefined> {
    const trimmed = name.trim();
    if (trimmed === "" || trimmed.length > TOPIC_NAME_MAX || /[\r\n]/.test(trimmed)) {
      throw new Error(`a topic name is 1 to ${TOPIC_NAME_MAX} characters on one line`);
    }
    const chatId = this.#deps.ownerId;
    if (!(await this.threaded(chatId))) {
      return undefined;
    }
    const role: DmTopicRole = `topic:${trimmed}`;
    const known = this.known(chatId, role);
    if (known !== undefined) {
      return known;
    }
    if (this.#deps.store.namedCount(chatId) >= MAX_NAMED_TOPICS) {
      throw new Error(`the owner's chat has ${MAX_NAMED_TOPICS} named topics already`);
    }
    return this.#create(chatId, role);
  }

  /** A known standing topic, without creating anything. */
  known(chatId: number, role: DmTopicRole): number | undefined {
    try {
      return this.#deps.store.get(chatId, role);
    } catch {
      return undefined;
    }
  }

  /** Whether a thread is one of a chat's standing topics. */
  roleOf(chatId: number, threadId: number): DmTopicRole | undefined {
    try {
      return this.#deps.store.roleOf(chatId, threadId);
    } catch {
      return undefined;
    }
  }

  /**
   * The thread of a chat's standing topic, created when missing. Undefined
   * when the chat gets none (no topics, no DM access, turned off) or creating
   * it failed.
   */
  async thread(chatId: number, role: DmTopicRole): Promise<number | undefined> {
    if (!this.#eligible(chatId) || !this.roles(chatId).includes(role)) {
      return undefined;
    }
    if (!(await this.#topicsEnabled())) {
      return undefined;
    }
    return this.known(chatId, role) ?? (await this.#create(chatId, role));
  }

  /** Creates every standing topic a chat is missing (a person's first message). */
  async ensure(chatId: number): Promise<void> {
    try {
      for (const role of this.roles(chatId)) {
        await this.thread(chatId, role);
      }
    } catch (error) {
      this.#deps.log(`setting up the topics of chat ${chatId} failed: ${(error as Error).message}`);
    }
  }

  /** A standing topic Telegram says is gone: created again. */
  async recreate(chatId: number, role: DmTopicRole): Promise<number | undefined> {
    if (!this.#eligible(chatId) || !(await this.#topicsEnabled())) {
      return undefined;
    }
    this.#deps.log(`the ${topicName(role)} topic in chat ${chatId} is gone; creating it again`);
    this.#failedAt.delete(`${chatId}:${role}`);
    return this.#create(chatId, role);
  }

  #create(chatId: number, role: DmTopicRole): Promise<number | undefined> {
    const key = `${chatId}:${role}`;
    const failed = this.#failedAt.get(key);
    if (failed !== undefined && this.#deps.now() - failed < CREATE_RETRY_MS) {
      return Promise.resolve(undefined);
    }
    const inFlight = this.#creating.get(key);
    if (inFlight !== undefined) {
      return inFlight;
    }
    const creating = (async () => {
      try {
        const threadId = await this.#deps.create(chatId, topicName(role));
        this.#deps.store.set(chatId, role, threadId, this.#deps.now());
        this.#failedAt.delete(key);
        return threadId;
      } catch (error) {
        this.#failedAt.set(key, this.#deps.now());
        this.#deps.log(
          `creating the ${topicName(role)} topic in chat ${chatId} failed: ${(error as Error).message}`,
        );
        return undefined;
      } finally {
        this.#creating.delete(key);
      }
    })();
    this.#creating.set(key, creating);
    return creating;
  }
}

/**
 * Where messages to private chats go when they name no thread: the owner's
 * active topic in the owner's chat, else the chat's General topic.
 */
export class DmThreads {
  readonly #owner: OwnerTopic;
  readonly #topics: DmTopics;
  readonly #ownerId: number;

  constructor(ownerId: number, owner: OwnerTopic, topics: DmTopics) {
    this.#ownerId = ownerId;
    this.#owner = owner;
    this.#topics = topics;
  }

  get topics(): DmTopics {
    return this.#topics;
  }

  /** The thread a message to `chatId` goes to: the one given, else as above. */
  async resolve(chatId: number, threadId: number | undefined): Promise<number | undefined> {
    if (threadId !== undefined || chatId <= 0) {
      return threadId;
    }
    if (chatId === this.#ownerId) {
      const active = this.#owner.current();
      if (active !== undefined) {
        return active;
      }
    }
    return this.#topics.thread(chatId, "general");
  }

  /**
   * Whether a thread is one the sidecar picked or keeps (a standing topic or
   * the owner's active one), so a send there should learn when it is gone
   * instead of quietly landing outside every topic.
   */
  ours(chatId: number, threadId: number | undefined): boolean {
    if (threadId === undefined || chatId <= 0) {
      return false;
    }
    return (
      this.#topics.roleOf(chatId, threadId) !== undefined ||
      (chatId === this.#ownerId && this.#owner.current() === threadId)
    );
  }

  /**
   * A thread Telegram says is gone: a standing topic is created again; the
   * owner's active topic is forgotten for General. Undefined: send to the chat.
   */
  async replacement(chatId: number, threadId: number): Promise<number | undefined> {
    const role = this.#topics.roleOf(chatId, threadId);
    if (role !== undefined) {
      return this.#topics.recreate(chatId, role);
    }
    if (chatId === this.#ownerId && this.#owner.current() === threadId) {
      this.#owner.gone(threadId);
      return this.#topics.thread(chatId, "general");
    }
    return undefined;
  }
}

/**
 * A port whose text and media sends to private chats without a thread go
 * where DmThreads says, and whose sends to a thread the sidecar keeps recover
 * when that thread is gone (created again, once). Everything else passes
 * through.
 */
export function dmTopicPort(port: TelegramPort, threads: DmThreads): TelegramPort {
  async function deliver<O extends SendOptions | SendMediaOptions, R>(
    chatId: number,
    options: O,
    go: (options: O) => Promise<R>,
  ): Promise<R> {
    if (options.ephemeral !== undefined || chatId <= 0) {
      return go(options);
    }
    const threadId = await threads.resolve(chatId, options.threadId);
    const resolved = threadId === undefined ? options : { ...options, threadId };
    if (!threads.ours(chatId, threadId)) {
      return go(resolved);
    }
    try {
      return await go({ ...resolved, strictThread: true } as O);
    } catch (error) {
      if (!(error instanceof MissingThreadError) || threadId === undefined) {
        throw error;
      }
      const next = await threads.replacement(chatId, threadId);
      const { threadId: _gone, ...rest } = resolved;
      return go((next === undefined ? rest : { ...rest, threadId: next }) as O);
    }
  }
  const send = (chatId: number, text: string, options: SendOptions = {}) =>
    deliver(chatId, options, (o) => port.send(chatId, text, o));
  const sendMedia = (
    chatId: number,
    files: Parameters<TelegramPort["sendMedia"]>[1],
    options: SendMediaOptions,
  ) => deliver(chatId, options, (o) => port.sendMedia(chatId, files, o));
  return new Proxy(port, {
    get(target, property) {
      if (property === "send") {
        return send;
      }
      if (property === "sendMedia") {
        return sendMedia;
      }
      const value = Reflect.get(target, property, target) as unknown;
      // Bound, so implementations with private fields keep working.
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
