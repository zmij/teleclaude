/**
 * Acting on spam in the bot's chats for a press on an extension's flag
 * (docs/design/spam-filter.md#part-2-acting-on-spam-in-the-bots-chats): delete a sender's
 * messages, ban them (a channel posting: `banChatSenderChat`), mute them in a supergroup, take a
 * person's access away in the bot's private chat, and undo a ban or a mute.
 *
 * The switchboard decides, not the extension: the press must be the owner's or, in a group, an
 * administrator's holding the right the action needs (asked of Telegram at the press, never
 * cached), the bot must hold it too (asked again), and only messages the store keeps from the
 * named sender in that chat are touched. Every action is recorded where the admin tools record
 * theirs (`admin_actions`): who pressed (by id), what, and how it ended. Nothing here acts
 * without a press.
 */

import {
  type BotChatRights,
  type ButtonPress,
  type ModerationAction,
  type ModerationKind,
  type ModerationOutcome,
  missingRight,
} from "../extension-sdk/index.js";
import { type AdminAction, apiCall, describeAction, MEMBER_PERMISSIONS } from "../shared/admin.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { AdminStore } from "./admin-store.js";
import type { TelegramPort } from "./telegram.js";

/** Telegram's accounts that stand in for a chat posting in a group (`from` beside `sender_chat`). */
export const CHAT_SENDER_ACCOUNTS: ReadonlySet<number> = new Set([
  136817688, // @Channel_Bot: a channel's post
  1087968824, // @GroupAnonymousBot: an anonymous administrator
  777000, // Telegram: a linked channel's automatic forward
]);

/** deleteMessages takes 1-100 ids a call. */
const MAX_MESSAGES = 100;

export interface ModerationDeps {
  telegram: Pick<TelegramPort, "callApi" | "describeGroup">;
  admin: Pick<AdminStore, "recordAction" | "finishAction" | "action">;
  store: {
    /** The senders of stored messages in a chat (not the bot's own), by message id. */
    senders: (chatId: number, messageIds: readonly number[]) => Map<number, number | undefined>;
    /** Marks messages of a chat deleted; the store keeps them until retention. */
    markDeleted: (chatId: number, messageIds: readonly number[], at: number) => void;
  };
  botId: number;
  ownerId: number;
  /** Takes a person's access away as `/revoke` does; says what changed. */
  revoke: (userId: number) => Promise<string>;
  events: Pick<Logger, "info" | "warn">;
  now?: () => number;
}

class Refused extends Error {
  constructor(
    message: string,
    readonly missing?: ModerationOutcome["missing"],
  ) {
    super(message);
  }
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value !== 0;
}

/** Validates an extension's action at the boundary. Throws on a malformed one. */
export function parseModerationAction(value: unknown): ModerationAction {
  if (value === null || typeof value !== "object") {
    throw new Error("an action must be an object");
  }
  const r = value as Record<string, unknown>;
  if (r.kind === "undo") {
    if (!isInt(r.actionId) || r.actionId < 0) {
      throw new Error("an undo needs the action's id");
    }
    return { kind: "undo", actionId: r.actionId };
  }
  if (!isInt(r.chatId) || !isInt(r.senderId)) {
    throw new Error("an action needs a chat and a sender");
  }
  const { chatId, senderId } = r as { chatId: number; senderId: number };
  const kind = r.kind;
  if (kind !== "delete" && kind !== "ban" && kind !== "mute" && kind !== "revoke") {
    throw new Error(`unknown action ${JSON.stringify(kind)}`);
  }
  const ids = r.messageIds;
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > MAX_MESSAGES ||
    !ids.every((id) => isInt(id) && id > 0)
  ) {
    throw new Error(`messageIds must be 1-${MAX_MESSAGES} message ids`);
  }
  return { kind, chatId, senderId, messageIds: [...new Set(ids as number[])] };
}

/** The kinds this service records, by the admin action each is. */
const RECORDED = new Set(["ban", "ban-sender-chat", "restrict"]);

export class Moderation {
  readonly #deps: ModerationDeps;

  constructor(deps: ModerationDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /** The bot's status and rights in a chat, asked of Telegram now. */
  async rights(chatId: number): Promise<BotChatRights> {
    if (chatId > 0) {
      return { status: "private", rights: [], type: "private" };
    }
    const info = await this.#deps.telegram.describeGroup(chatId, this.#deps.botId);
    return { status: info.status, rights: info.rights, type: info.type };
  }

  /** A presser's status and rights in a group, asked of Telegram now. */
  async #member(chatId: number, userId: number): Promise<{ status: string; rights: string[] }> {
    const member = (await this.#deps.telegram.callApi("getChatMember", {
      chat_id: chatId,
      user_id: userId,
    })) as Record<string, unknown> | null;
    if (member === null || typeof member !== "object" || typeof member.status !== "string") {
      throw new Error("Telegram gave no member status");
    }
    return {
      status: member.status,
      rights: Object.entries(member)
        .filter(([key, on]) => key.startsWith("can_") && on === true)
        .map(([key]) => key),
    };
  }

  /**
   * Who pressed, and whether they may do `kind` in the chat: the owner anywhere; a group's
   * creator or an administrator with the right, in that group only. A failed lookup refuses.
   */
  async #checkPresser(
    press: ButtonPress,
    kind: ModerationKind,
    chatId: number,
    type: string,
  ): Promise<string> {
    if (press.user.id === this.#deps.ownerId) {
      return "the owner";
    }
    if (chatId > 0 || kind === "revoke") {
      throw new Refused("only the bot's owner can do this");
    }
    let member: { status: string; rights: string[] };
    try {
      member = await this.#member(chatId, press.user.id);
    } catch (error) {
      this.#deps.events.warn("moderation.member_failed", "a presser's standing is unknown", {
        chat_id: chatId,
        user_id: press.user.id,
        error: (error as Error).message,
      });
      throw new Refused("Telegram couldn't confirm you administer this group");
    }
    const missing = missingRight(kind, member, type);
    if (missing === "administrator") {
      throw new Refused("only the bot's owner or an administrator of the group can do this", {
        who: "presser",
        right: missing,
      });
    }
    if (missing !== undefined) {
      throw new Refused(`you need the right ${missing} in the group`, {
        who: "presser",
        right: missing,
      });
    }
    return `administrator ${press.user.id}`;
  }

  /** The bot's right for `kind`, asked again at the press. */
  async #checkBot(kind: ModerationKind, chatId: number): Promise<BotChatRights> {
    let rights: BotChatRights;
    try {
      rights = await this.rights(chatId);
    } catch (error) {
      throw new Refused(`the bot's rights can't be read: ${(error as Error).message}`);
    }
    const missing = missingRight(kind, rights, rights.type);
    if (missing !== undefined) {
      throw new Refused(this.#lacks(missing), { who: "bot", right: missing });
    }
    return rights;
  }

  #lacks(missing: string): string {
    switch (missing) {
      case "administrator":
        return "the bot is not an administrator there";
      case "supergroup":
        return "muting works in supergroups only";
      case "group":
        return "this works in groups only";
      case "private":
        return "this works in the bot's private chats only";
      default:
        return `the bot lacks the admin right ${missing} there`;
    }
  }

  /** Carries out an extension's action for a press, checked here. */
  async act(
    extension: string,
    press: ButtonPress,
    value: ModerationAction,
  ): Promise<ModerationOutcome> {
    const action = parseModerationAction(value);
    try {
      if (action.kind === "undo") {
        return await this.#undo(extension, press, action.actionId);
      }
      if (action.chatId > 0 && action.chatId !== action.senderId) {
        throw new Refused("in a private chat, only the person it is with can be acted on");
      }
      if (action.senderId === action.chatId && action.chatId < 0) {
        throw new Refused("a group can't be acted on in itself");
      }
      if (action.senderId === this.#deps.ownerId || action.senderId === this.#deps.botId) {
        throw new Refused("the bot and its owner are never acted on");
      }
      if (action.kind === "mute" && action.senderId < 0) {
        throw new Refused("a channel posting can be banned, not muted");
      }
      if (action.kind === "revoke" && action.chatId < 0) {
        throw new Refused(this.#lacks("private"), { who: "bot", right: "private" });
      }
      const bot = await this.#checkBot(action.kind, action.chatId);
      const by = await this.#checkPresser(press, action.kind, action.chatId, bot.type);
      // Only someone the store saw write there, by the messages the flag names.
      const theirs = this.#theirs(action.chatId, action.senderId, action.messageIds);
      if (theirs.length === 0) {
        throw new Refused(
          "none of these messages is the sender's in this chat, as the bot's store keeps it",
        );
      }
      const requestedBy = `${extension} spam flag, pressed by ${by}`;
      switch (action.kind) {
        case "delete":
          return await this.#delete(action.chatId, theirs, action.messageIds.length, requestedBy);
        case "ban":
          return await this.#ban(press, action, theirs, bot, requestedBy);
        case "mute":
          return await this.#run(
            action.chatId,
            {
              kind: "restrict",
              userId: action.senderId,
              permissions: Object.fromEntries(MEMBER_PERMISSIONS.map((right) => [right, false])),
            },
            requestedBy,
            `muted user ${action.senderId} until undone`,
          );
        case "revoke":
          return await this.#revoke(action.senderId, requestedBy);
      }
    } catch (error) {
      if (error instanceof Refused) {
        this.#log(extension, value, "refused", press, error.missing?.right);
        return {
          status: "refused",
          summary: error.message,
          ...(error.missing !== undefined && { missing: error.missing }),
        };
      }
      throw error;
    }
  }

  /** The messages of `senderId` among `ids` in the chat, as the store keeps them. */
  #theirs(chatId: number, senderId: number, ids: readonly number[]): number[] {
    const senders = this.#deps.store.senders(chatId, ids);
    return ids.filter((id) => {
      const sender = senders.get(id);
      if (sender === undefined) {
        return false;
      }
      // A chat posting (a channel, an anonymous administrator) comes from Telegram's stand-in.
      return senderId < 0 ? CHAT_SENDER_ACCOUNTS.has(sender) : sender === senderId;
    });
  }

  async #delete(
    chatId: number,
    theirs: readonly number[],
    asked: number,
    requestedBy: string,
  ): Promise<ModerationOutcome> {
    const skipped = asked - theirs.length;
    const outcome = await this.#run(
      chatId,
      { kind: "delete-messages", messageIds: [...theirs] },
      requestedBy,
      `deleted ${theirs.length} message(s)`,
    );
    if (outcome.status === "done") {
      this.#deps.store.markDeleted(chatId, theirs, this.#now());
    }
    return {
      ...outcome,
      ...(outcome.status === "done" && { deleted: theirs.length }),
      ...(skipped > 0 && { skipped }),
    };
  }

  async #ban(
    press: ButtonPress,
    action: Extract<ModerationAction, { kind: ModerationKind }>,
    theirs: readonly number[],
    bot: BotChatRights,
    requestedBy: string,
  ): Promise<ModerationOutcome> {
    const { chatId, senderId } = action;
    const ban: AdminAction =
      senderId < 0
        ? { kind: "ban-sender-chat", senderChatId: senderId }
        : { kind: "ban", userId: senderId };
    const banned = await this.#run(
      chatId,
      ban,
      requestedBy,
      senderId < 0 ? `banned the chat ${senderId}` : `banned user ${senderId}`,
    );
    if (banned.status !== "done") {
      return banned;
    }
    // The flagged messages go with the ban (decision 20), where the bot and the presser may delete.
    const botMissing = missingRight("delete", bot, bot.type);
    let presserMissing: string | undefined;
    if (botMissing === undefined && press.user.id !== this.#deps.ownerId) {
      try {
        presserMissing = missingRight(
          "delete",
          await this.#member(chatId, press.user.id),
          bot.type,
        );
      } catch {
        presserMissing = "administrator";
      }
    }
    if (botMissing !== undefined || presserMissing !== undefined) {
      return {
        ...banned,
        note:
          botMissing !== undefined
            ? `their messages were not deleted: ${this.#lacks(botMissing)}`
            : `their messages were not deleted: you need the right ${presserMissing} there`,
      };
    }
    const deleted = await this.#delete(chatId, theirs, action.messageIds.length, requestedBy);
    return {
      ...banned,
      ...(deleted.deleted !== undefined && { deleted: deleted.deleted }),
      ...(deleted.skipped !== undefined && { skipped: deleted.skipped }),
      ...(deleted.status !== "done" && {
        note: `their messages were not deleted: ${deleted.summary}`,
      }),
    };
  }

  async #revoke(userId: number, requestedBy: string): Promise<ModerationOutcome> {
    const action: AdminAction = { kind: "revoke-access", userId };
    const id = this.#deps.admin.recordAction(
      undefined,
      action,
      describeAction(action, "the bot"),
      requestedBy,
      "running",
      this.#now(),
    );
    try {
      const summary = await this.#deps.revoke(userId);
      this.#deps.admin.finishAction(id, "done", summary, this.#now());
      this.#logDone("revoke", userId, "done", requestedBy);
      return { status: "done", summary, actionId: id };
    } catch (error) {
      const message = (error as Error).message;
      this.#deps.admin.finishAction(id, "failed", message, this.#now());
      this.#logDone("revoke", userId, "failed", requestedBy);
      return { status: "failed", summary: message, actionId: id };
    }
  }

  /** Undoes a ban or a mute this extension's flag did, checked as the action itself was. */
  async #undo(extension: string, press: ButtonPress, actionId: number): Promise<ModerationOutcome> {
    const record = this.#deps.admin.action(actionId);
    if (
      record === undefined ||
      record.chatId === undefined ||
      record.status !== "done" ||
      !RECORDED.has(record.action.kind) ||
      !record.requestedBy.startsWith(`${extension} spam flag`)
    ) {
      throw new Refused("there is no ban or mute of this flag to undo");
    }
    const chatId = record.chatId;
    const kind: ModerationKind = record.action.kind === "restrict" ? "mute" : "ban";
    const bot = await this.#checkBot(kind, chatId);
    const by = await this.#checkPresser(press, kind, chatId, bot.type);
    const requestedBy = `${extension} spam flag, pressed by ${by} (undo of #${actionId})`;
    const original = record.action;
    const inverse: AdminAction =
      original.kind === "ban-sender-chat"
        ? { kind: "unban-sender-chat", senderChatId: original.senderChatId }
        : original.kind === "ban"
          ? { kind: "unban", userId: original.userId }
          : {
              kind: "restrict",
              userId: (original as Extract<AdminAction, { kind: "restrict" }>).userId,
              permissions: Object.fromEntries(MEMBER_PERMISSIONS.map((right) => [right, true])),
            };
    return this.#run(
      chatId,
      inverse,
      requestedBy,
      original.kind === "restrict" ? "lifted the mute" : "lifted the ban",
    );
  }

  /** Records an admin action, calls Telegram, and finishes the record with how it went. */
  async #run(
    chatId: number,
    action: AdminAction,
    requestedBy: string,
    done: string,
  ): Promise<ModerationOutcome> {
    const call = apiCall(action, chatId);
    if (call === undefined) {
      throw new Error(`${action.kind} has no Bot API call`);
    }
    const id = this.#deps.admin.recordAction(
      chatId,
      action,
      describeAction(action, `chat ${chatId}`),
      requestedBy,
      "running",
      this.#now(),
    );
    try {
      await this.#deps.telegram.callApi(call.method, call.params);
      this.#deps.admin.finishAction(id, "done", done, this.#now());
      this.#logDone(action.kind, chatId, "done", requestedBy);
      return { status: "done", summary: done, actionId: id };
    } catch (error) {
      const message = (error as Error).message;
      this.#deps.admin.finishAction(id, "failed", message, this.#now());
      this.#logDone(action.kind, chatId, "failed", requestedBy);
      return { status: "failed", summary: `Telegram refused: ${message}`, actionId: id };
    }
  }

  #logDone(kind: string, chatId: number, outcome: string, requestedBy: string): void {
    this.#deps.events.info("moderation.action", "a spam flag's action was carried out", {
      chat_id: chatId,
      action: kind,
      outcome,
      by: requestedBy,
    });
  }

  #log(
    extension: string,
    action: ModerationAction,
    outcome: string,
    press: ButtonPress,
    missing?: string,
  ): void {
    this.#deps.events.info("moderation.refused", "a spam flag's action was refused", {
      extension,
      action: action.kind,
      ...("chatId" in action && { chat_id: action.chatId }),
      outcome,
      user_id: press.user.id,
      ...(missing !== undefined && { missing }),
    });
  }
}
