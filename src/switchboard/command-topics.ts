/**
 * Topics by name for code commands (#165): `send(text, {topic: "Errors"})`
 * works the same whatever the chat is, and the switchboard works out what the
 * chat can do.
 *
 * - The owner's private chat with topics: the named topic, made on first use
 *   and kept (DmTopics.named).
 * - A forum group: a topic of that name the bot has seen (open), else a new
 *   one when the bot may create topics there and the command still may.
 * - Anything else (a chat without topics, a private chat other than the
 *   owner's, a forum where the topic can't be made): no thread, and a note.
 */

import type { DmTopics } from "./dm-topics.js";

export interface TopicChoice {
  /** The topic's thread; undefined: the caller keeps its usual place. */
  threadId?: number;
  /** A topic was created for this. */
  created?: boolean;
  /** Why it is not in the named topic. */
  note?: string;
}

export interface CommandTopicsDeps {
  ownerId: number;
  dmTopics: Pick<DmTopics, "named">;
  /** Whether a group is a forum, and whether the bot may create topics in it. */
  describeGroup: (chatId: number) => Promise<{ isForum: boolean; canCreate: boolean }>;
  /** The topics the bot has seen in a chat. */
  seen: (chatId: number) => { threadId: number; name?: string; closed: boolean }[];
  /** Creates a forum topic; returns its thread id. */
  create: (chatId: number, name: string) => Promise<number>;
  /** Remembers a topic the bot created (its name). */
  remember: (chatId: number, threadId: number, name: string) => void;
  log: (line: string) => void;
}

export class CommandTopics {
  readonly #deps: CommandTopicsDeps;

  constructor(deps: CommandTopicsDeps) {
    this.#deps = deps;
  }

  /**
   * Where a message to `chatId` with `topic: name` goes. `mayCreate` is false
   * when the command has created enough topics for now.
   */
  async choose(chatId: number, name: string, mayCreate: boolean): Promise<TopicChoice> {
    if (chatId === this.#deps.ownerId) {
      try {
        const threadId = await this.#deps.dmTopics.named(name);
        return threadId === undefined
          ? { note: "the owner's chat has no topics: sent to the chat" }
          : { threadId };
      } catch (error) {
        return { note: `${(error as Error).message}: sent to the chat` };
      }
    }
    if (chatId > 0) {
      return { note: "named topics are kept only in the owner's private chat: sent to the chat" };
    }
    let group: { isForum: boolean; canCreate: boolean };
    try {
      group = await this.#deps.describeGroup(chatId);
    } catch (error) {
      return { note: `cannot tell whether the chat has topics (${(error as Error).message})` };
    }
    if (!group.isForum) {
      return { note: "the chat has no topics: sent to the chat" };
    }
    const wanted = name.trim().toLowerCase();
    const known = this.#deps
      .seen(chatId)
      .find((topic) => !topic.closed && topic.name?.trim().toLowerCase() === wanted);
    if (known !== undefined) {
      return { threadId: known.threadId };
    }
    if (!group.canCreate) {
      return {
        note: `the bot may not create the topic "${name.trim()}" here: sent to this thread`,
      };
    }
    if (!mayCreate) {
      return { note: `the command created enough topics for now: sent to this thread` };
    }
    try {
      const threadId = await this.#deps.create(chatId, name.trim());
      this.#deps.remember(chatId, threadId, name.trim());
      return { threadId, created: true };
    } catch (error) {
      this.#deps.log(
        `creating topic "${name.trim()}" in ${chatId} failed: ${(error as Error).message}`,
      );
      return {
        note: `creating the topic failed (${(error as Error).message}): sent to this thread`,
      };
    }
  }
}
