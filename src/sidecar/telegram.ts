import { Api, Bot, GrammyError } from "grammy";
import type { Secret } from "../shared/config.js";
import type { BotIdentity, TgMessage } from "./routing.js";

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
  /** Starts long polling in the background; `onEnd` runs once when it stops. */
  startPolling(
    onMessage: (message: TgMessage) => Promise<void>,
    onEnd: (end: PollingEnd) => void,
  ): void;
  stopPolling(): Promise<void>;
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

  async send(chatId: number, text: string, threadId?: number): Promise<void> {
    const options = threadId === undefined ? {} : { message_thread_id: threadId };
    for (const part of splitMessage(text)) {
      await this.#api.sendMessage(chatId, part, options);
    }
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
  ): void {
    if (this.#bot !== undefined) {
      throw new Error("already polling");
    }
    // A grammY Bot cannot be started twice, so each polling run gets its own.
    const bot = new Bot(this.#token.reveal());
    bot.on("message", (ctx) => onMessage(ctx.message));
    bot.catch((error) => this.#log(`handling an update failed: ${describeError(error.error)}`));
    this.#bot = bot;
    bot
      .start({ allowed_updates: ["message"] })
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
