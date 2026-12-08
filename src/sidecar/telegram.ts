import { Api, Bot, GrammyError } from "grammy";
import type { Secret } from "../shared/config.js";
import type { BotSettings, GroupInfo } from "../shared/protocol.js";
import type { BotIdentity, TgMessage } from "./routing.js";
import type { PollUpdate, SendPollArgs, TgPoll } from "./tg-poll.js";

/** Telegram's limit for one text message, in UTF-16 code units. */
export const MAX_MESSAGE_LENGTH = 4096;

export interface MenuCommand {
  command: string;
  description: string;
}

/** Where a command menu applies (a subset of Telegram's `BotCommandScope`). */
export type MenuScope =
  | { type: "all_private_chats" }
  | { type: "all_group_chats" }
  | { type: "chat"; chat_id: number };

/** Why polling ended. */
export type PollingEnd =
  | { kind: "stopped" }
  | { kind: "conflict" }
  | { kind: "unauthorized" }
  | { kind: "error"; message: string };

/** What the sidecar needs from Telegram; faked in tests. */
export interface TelegramPort {
  identify(): Promise<BotIdentity>;
  send(chatId: number, text: string, threadId?: number): Promise<void>;
  /** Puts an emoji reaction on a message. */
  react(chatId: number, messageId: number, emoji: string): Promise<void>;
  /** Shows "typing…" in a chat for a few seconds. */
  sendTyping(chatId: number, threadId?: number): Promise<void>;
  /** Sends a poll; returns its message id and the poll as Telegram created it. */
  sendPoll(args: SendPollArgs): Promise<{ messageId: number; poll: TgPoll }>;
  /** Closes a poll the bot sent; returns its final state. */
  stopPoll(chatId: number, messageId: number): Promise<TgPoll>;
  /**
   * Starts long polling in the background; `onEnd` runs once when it stops.
   * Poll votes and poll state changes go to `onPoll`.
   */
  startPolling(
    onMessage: (message: TgMessage) => Promise<void>,
    onEnd: (end: PollingEnd) => void,
    onPoll?: (update: PollUpdate) => Promise<void>,
  ): void;
  stopPolling(): Promise<void>;
  /** The bot's own settings. */
  describeBot(): Promise<BotSettings>;
  /** The bot's role and rights in a group, and the group's settings. */
  describeGroup(chatId: number, botId: number): Promise<GroupInfo>;
  /** Publishes a command list for Telegram's command menu, in a scope (default: everywhere). */
  setCommands(commands: MenuCommand[], scope?: MenuScope): Promise<void>;
  readonly polling: boolean;
}

/**
 * Telegram via grammY long polling. Polling is never retried on a conflict
 * (another process polling the same token) or a rejected token; grammY
 * surfaces both by rejecting `bot.start()`, and the caller decides what next.
 */
export class Telegram implements TelegramPort {
  readonly #token: Secret;
  readonly #api: Api;
  readonly #log: (line: string) => void;
  #bot: Bot | undefined;

  constructor(token: Secret, log: (line: string) => void) {
    this.#token = token;
    this.#api = new Api(token.reveal());
    this.#log = log;
  }

  async identify(): Promise<BotIdentity> {
    const me = await this.#api.getMe();
    if (!me.username) {
      throw new Error("Telegram returned no username for the bot");
    }
    return { id: me.id, username: me.username };
  }

  async react(chatId: number, messageId: number, emoji: string): Promise<void> {
    // grammY types the emoji as a union of the ones Telegram allows.
    await this.#api.setMessageReaction(chatId, messageId, [
      { type: "emoji", emoji: emoji as "👀" },
    ]);
  }

  async sendTyping(chatId: number, threadId?: number): Promise<void> {
    try {
      await this.#api.sendChatAction(
        chatId,
        "typing",
        threadId === undefined ? {} : { message_thread_id: threadId },
      );
    } catch (error) {
      if (threadId === undefined || !isMissingThread(error)) {
        throw error;
      }
      await this.#api.sendChatAction(chatId, "typing");
    }
  }

  async send(chatId: number, text: string, threadId?: number): Promise<void> {
    let thread = threadId;
    for (const part of splitMessage(text)) {
      try {
        await this.#api.sendMessage(
          chatId,
          part,
          thread === undefined ? {} : { message_thread_id: thread },
        );
      } catch (error) {
        // Threads can disappear (deleted, or threaded mode turned off): deliver
        // to the chat itself rather than not at all.
        if (thread === undefined || !isMissingThread(error)) {
          throw error;
        }
        this.#log(`thread ${thread} in chat ${chatId} is gone; sending to the chat instead`);
        thread = undefined;
        await this.#api.sendMessage(chatId, part);
      }
    }
  }

  async sendPoll(args: SendPollArgs): Promise<{ messageId: number; poll: TgPoll }> {
    let message: { message_id: number; poll?: unknown };
    try {
      message = await this.#api.raw.sendPoll(args);
    } catch (error) {
      if (args.message_thread_id === undefined || !isMissingThread(error)) {
        throw error;
      }
      const { message_thread_id: _gone, ...rest } = args;
      this.#log(`thread ${_gone} in chat ${args.chat_id} is gone; sending the poll to the chat`);
      message = await this.#api.raw.sendPoll(rest);
    }
    if (message.poll === undefined) {
      throw new Error("Telegram returned no poll");
    }
    return { messageId: message.message_id, poll: message.poll as TgPoll };
  }

  async stopPoll(chatId: number, messageId: number): Promise<TgPoll> {
    return (await this.#api.stopPoll(chatId, messageId)) as unknown as TgPoll;
  }

  async describeBot(): Promise<BotSettings> {
    const me = (await this.#api.getMe()) as unknown as Record<string, unknown>;
    return {
      id: Number(me.id),
      username: String(me.username ?? ""),
      canJoinGroups: me.can_join_groups === true,
      canReadAllGroupMessages: me.can_read_all_group_messages === true,
      topicsEnabled: me.has_topics_enabled === true,
      canManageBots: me.can_manage_bots === true,
    };
  }

  async describeGroup(chatId: number, botId: number): Promise<GroupInfo> {
    const [chat, member] = (await Promise.all([
      this.#api.getChat(chatId),
      this.#api.getChatMember(chatId, botId),
    ])) as unknown as [Record<string, unknown>, Record<string, unknown>];
    const switchedOn = (value: unknown): string[] =>
      Object.entries((value as Record<string, unknown> | undefined) ?? {})
        .filter(([key, on]) => key.startsWith("can_") && on === true)
        .map(([key]) => key);
    return {
      id: Number(chat.id),
      ...(typeof chat.title === "string" && { title: chat.title }),
      type: String(chat.type),
      status: String(member.status),
      rights: switchedOn(member),
      isForum: chat.is_forum === true,
      joinToSend: chat.join_to_send_messages === true,
      memberPermissions: switchedOn(chat.permissions),
    };
  }

  async setCommands(commands: MenuCommand[], scope?: MenuScope): Promise<void> {
    await this.#api.setMyCommands(commands, scope === undefined ? {} : { scope });
  }

  get polling(): boolean {
    return this.#bot?.isRunning() ?? false;
  }

  startPolling(
    onMessage: (message: TgMessage) => Promise<void>,
    onEnd: (end: PollingEnd) => void,
    onPoll?: (update: PollUpdate) => Promise<void>,
  ): void {
    if (this.#bot !== undefined) {
      throw new Error("already polling");
    }
    // A grammY Bot cannot be started twice, so each polling run gets its own.
    const bot = new Bot(this.#token.reveal());
    bot.on("message", (ctx) => onMessage(ctx.message));
    if (onPoll !== undefined) {
      bot.on("poll_answer", (ctx) => onPoll({ kind: "answer", answer: ctx.pollAnswer }));
      bot.on("poll", (ctx) => onPoll({ kind: "poll", poll: ctx.poll as unknown as TgPoll }));
    }
    bot.catch((error) => this.#log(`handling an update failed: ${describeError(error.error)}`));
    this.#bot = bot;
    bot
      .start({ allowed_updates: ["message", "poll", "poll_answer"] })
      .then(
        () => ({ kind: "stopped" }) as const,
        (error: unknown) => classifyPollingError(error),
      )
      .then((end) => {
        if (this.#bot === bot) {
          this.#bot = undefined;
        }
        onEnd(end);
      });
  }

  async stopPolling(): Promise<void> {
    const bot = this.#bot;
    this.#bot = undefined;
    await bot?.stop();
  }
}

/** Whether Telegram refused a message because its thread no longer exists. */
export function isMissingThread(error: unknown): boolean {
  return (
    error instanceof GrammyError &&
    error.error_code === 400 &&
    /thread not found|topic.*(closed|deleted|not found)/i.test(error.description)
  );
}

export function classifyPollingError(error: unknown): PollingEnd {
  if (error instanceof GrammyError) {
    if (error.error_code === 409) {
      return { kind: "conflict" };
    }
    if (error.error_code === 401) {
      return { kind: "unauthorized" };
    }
  }
  return { kind: "error", message: describeError(error) };
}

/** An error's message, which for grammY errors never includes the bot token. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Splits text into parts Telegram accepts, preferring to break at line ends,
 * then at spaces, and never inside a surrogate pair.
 */
export function splitMessage(text: string, max = MAX_MESSAGE_LENGTH): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) {
      cut = rest.lastIndexOf(" ", max);
    }
    if (cut < max / 2) {
      cut = max;
      // Do not split a surrogate pair (an emoji, for instance).
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        cut--;
      }
    }
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^[\n ]/, "");
  }
  if (rest !== "" || parts.length === 0) {
    parts.push(rest);
  }
  return parts;
}
