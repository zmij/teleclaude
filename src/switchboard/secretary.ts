import {
  type BusinessChatSummary,
  type BusinessConnectionInfo,
  type BusinessMessageEvent,
  type BusinessMessageRecord,
  type SecretaryConfig,
  type SecretaryResult,
  secretaryChatOf,
} from "../shared/secretary.js";
import type { BusinessStore, StoredConnection } from "./business-store.js";
import {
  type BusinessConnectionUpdate,
  type BusinessMessageUpdate,
  type BusinessUpdate,
  parseBusinessConnection,
} from "./business-updates.js";
import { type PeerGuard, type PeerVerdict, peerGuardNotice } from "./peers.js";

/**
 * Secretary mode (docs/design/secretary.md): the bot connected to its owner's
 * Telegram account through Chat Automation.
 *
 * - **Discovery, always:** every business connection Telegram reports is
 *   stored and the owner told of it (made, changed, ended), whoever made it.
 *   Only the configured owner's connection is ever handled.
 * - **Recording, with `secretary:`:** every message, edit and deletion of the
 *   owner's connection is stored in its own tables. Without `secretary:`
 *   nothing of the chats is kept.
 * - **Routing, by the allowlist:** messages of the chats in `secretary.chats`
 *   go to the secretary role as data (`business-message`); the rest are only
 *   recorded.
 * - **Loop guards:** the owner's chat with this bot itself is dropped (those
 *   messages reach the bot the normal way); what the bot sent on the owner's
 *   behalf is recorded but never routed, nor its edits; a chat with a bot is
 *   routed only under the peer loop guards.
 * - **Replies:** the role sends into an allowlisted chat with `reply: true`,
 *   while the connection is enabled and may reply.
 */

export interface SecretaryDeps {
  /** The bot's own user id. */
  botId: number;
  ownerId: number;
  /** The bot's `secretary:` now (reloads change it). */
  config: () => SecretaryConfig | undefined;
  store: BusinessStore;
  /** The loop guards for chats with bots (the bot's `peers:` limits), counted per business chat. */
  peerGuard: PeerGuard;
  /** Calls the Bot API (getBusinessConnection, sendMessage). */
  callApi: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Tells the owner in their chat with the bot. */
  tellOwner: (text: string, kind: "connection" | "peer-guard") => Promise<void>;
  /** Hands a routed message to the sessions (routed to its role). */
  deliver: (event: BusinessMessageEvent) => void;
  /** Logs with ids only: never names or texts. */
  log: (event: string, text: string, attributes: Record<string, string | number | boolean>) => void;
  now?: () => number;
}

/** Telegram's limit on a text message. */
const MAX_TEXT = 4096;

export class SecretaryError extends Error {
  override name = "SecretaryError";
}

export class Secretary {
  readonly #deps: SecretaryDeps;
  readonly #now: () => number;
  /** Connection ids getBusinessConnection could not read: asked again only when Telegram reports them. */
  readonly #unreadable = new Set<string>();

  constructor(deps: SecretaryDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  async onUpdate(update: BusinessUpdate): Promise<void> {
    switch (update.kind) {
      case "connection":
        this.#unreadable.delete(update.connection.id);
        await this.#connection(update.connection);
        return;
      case "message":
        await this.#message(update.message, update.edited);
        return;
      case "deleted": {
        const connection = await this.#ownerConnection(update.connectionId);
        if (connection === undefined || this.#deps.config() === undefined) {
          return;
        }
        const changed = this.#deps.store.deleted(
          update.connectionId,
          update.chatId,
          update.messageIds,
          this.#now(),
        );
        this.#deps.log("secretary.deleted", "messages of a business chat were deleted", {
          chat_id: update.chatId,
          count: changed,
        });
        return;
      }
    }
  }

  /** The connections the bot knows, most recent first. */
  connections(): BusinessConnectionInfo[] {
    return this.#deps.store.connections().map((connection) => this.#info(connection));
  }

  /** The owner's connection's chats, most recent first. */
  chats(): BusinessChatSummary[] {
    const connection = this.#current();
    if (connection === undefined) {
      return [];
    }
    return this.#deps.store.chats(connection.id).map((chat) => this.#summary(chat));
  }

  /** One chat's last messages, oldest first. */
  history(chatId: number, limit: number): Extract<SecretaryResult, { action: "history" }> {
    const connection = this.#current();
    if (connection === undefined) {
      throw new SecretaryError("the owner's account has not connected this bot");
    }
    const chat = this.#deps.store
      .chats(connection.id)
      .find((candidate) => candidate.chatId === chatId);
    return {
      action: "history",
      chat: chat === undefined ? undefined : this.#summary(chat),
      messages: this.#deps.store.messages(connection.id, chatId, limit),
    };
  }

  /** Sends a text into an allowlisted chat on the owner's behalf; returns its message id. */
  async reply(chatId: number, text: string): Promise<number> {
    const config = this.#deps.config();
    if (config === undefined) {
      throw new SecretaryError("secretary mode is not configured for this bot (secretary:)");
    }
    if (text.trim() === "") {
      throw new SecretaryError("the text is empty");
    }
    if (text.length > MAX_TEXT) {
      throw new SecretaryError(`the text is longer than Telegram's ${MAX_TEXT} characters`);
    }
    const connection = this.#current();
    if (connection === undefined) {
      throw new SecretaryError("the owner's account has not connected this bot");
    }
    if (!connection.enabled) {
      throw new SecretaryError("the owner's connection is paused or ended in Telegram");
    }
    if (!connection.rights.includes("can_reply")) {
      throw new SecretaryError(
        "the owner's connection does not let the bot reply (Telegram's rights)",
      );
    }
    const chat = this.#deps.store.chats(connection.id).find((known) => known.chatId === chatId);
    const entry = secretaryChatOf(config, {
      id: chatId,
      ...(chat?.username !== undefined && { username: chat.username }),
    });
    if (entry === undefined) {
      throw new SecretaryError("the chat is not on secretary.chats");
    }
    if (!entry.reply) {
      throw new SecretaryError("the chat is on secretary.chats without reply: true");
    }
    const sent = (await this.#deps.callApi("sendMessage", {
      business_connection_id: connection.id,
      chat_id: chatId,
      text,
    })) as { message_id?: unknown; date?: unknown } | undefined;
    const messageId = sent?.message_id;
    if (typeof messageId !== "number") {
      throw new SecretaryError("Telegram returned no message id");
    }
    this.#deps.store.record(
      {
        connectionId: connection.id,
        chatId,
        messageId,
        chatName: chat?.name,
        chatUsername: chat?.username,
        outgoing: true,
        byBot: true,
        from: { id: connection.userId },
        kind: "text",
        text,
        date: typeof sent?.date === "number" ? sent.date * 1000 : this.#now(),
      },
      this.#now(),
    );
    this.#deps.log("secretary.replied", "the secretary answered on the owner's behalf", {
      chat_id: chatId,
      message_id: messageId,
    });
    return messageId;
  }

  async #connection(update: BusinessConnectionUpdate): Promise<void> {
    const stored: StoredConnection = {
      id: update.id,
      userId: update.user.id,
      ...(update.user.name !== undefined && { userName: update.user.name }),
      ...(update.user.username !== undefined && { username: update.user.username }),
      ...(update.userChatId !== undefined && { userChatId: update.userChatId }),
      enabled: update.enabled,
      rights: update.rights,
      date: update.date,
      updatedAt: this.#now(),
    };
    const before = this.#deps.store.putConnection(stored);
    const owner = stored.userId === this.#deps.ownerId;
    this.#deps.log("secretary.connection", "a business connection was reported", {
      user_id: stored.userId,
      owner,
      enabled: stored.enabled,
      can_reply: stored.rights.includes("can_reply"),
      known: before !== undefined,
    });
    const changed =
      before === undefined ||
      before.enabled !== stored.enabled ||
      before.rights.join(",") !== stored.rights.join(",");
    if (!changed) {
      return;
    }
    try {
      await this.#deps.tellOwner(this.#connectionNotice(stored, before), "connection");
    } catch (error) {
      this.#deps.log("secretary.notice_failed", "telling the owner about a connection failed", {
        error: (error as Error).message,
      });
    }
  }

  #connectionNotice(connection: StoredConnection, before: StoredConnection | undefined): string {
    const who = [
      connection.userName,
      connection.username === undefined ? undefined : `@${connection.username}`,
      `id ${connection.userId}`,
    ]
      .filter(Boolean)
      .join(", ");
    const owner = connection.userId === this.#deps.ownerId;
    const what = !connection.enabled
      ? "ended or paused the connection of their account to this bot (Chat Automation)"
      : before === undefined || !before.enabled
        ? "connected their account to this bot (Chat Automation)"
        : "changed what this bot may do in their account (Chat Automation)";
    const lines = [`${owner ? "Your account" : `Someone else (${who})`} ${what}.`];
    if (connection.enabled) {
      lines.push(
        `Can reply: ${connection.rights.includes("can_reply") ? "yes" : "no"}; rights: ${
          connection.rights.length === 0 ? "none" : connection.rights.join(", ")
        }.`,
      );
      if (!owner) {
        lines.push("teleclaude handles only your own account's connection: this one is ignored.");
      } else if (this.#deps.config() === undefined) {
        lines.push(
          "Secretary mode is not configured for this bot (secretary:), so nothing of the chats is recorded.",
        );
      } else {
        lines.push("Its chats are recorded; those on secretary.chats go to the secretary role.");
      }
    }
    return lines.join("\n");
  }

  /** The owner's connection by id, looked up when not known yet; undefined for anyone else's. */
  async #ownerConnection(id: string): Promise<StoredConnection | undefined> {
    let connection = this.#deps.store.connection(id);
    if (connection === undefined && !this.#unreadable.has(id)) {
      try {
        const raw = await this.#deps.callApi("getBusinessConnection", {
          business_connection_id: id,
        });

        const parsed = parseBusinessConnection(raw);
        if (parsed === undefined) {
          this.#unreadable.add(id);
        } else {
          await this.#connection(parsed);
          connection = this.#deps.store.connection(id);
        }
      } catch (error) {
        this.#unreadable.add(id);
        this.#deps.log("secretary.lookup_failed", "reading a business connection failed", {
          error: (error as Error).message,
        });
      }
    }
    return connection !== undefined && connection.userId === this.#deps.ownerId
      ? connection
      : undefined;
  }

  /** The owner's most recently reported connection. */
  #current(): StoredConnection | undefined {
    return this.#deps.store.connections().find((c) => c.userId === this.#deps.ownerId);
  }

  async #message(message: BusinessMessageUpdate, edited: boolean): Promise<void> {
    const ids = { chat_id: message.chat.id, message_id: message.messageId, edited };
    if (message.chat.id === this.#deps.botId) {
      // The owner's chat with this bot: it reaches the bot the normal way.
      this.#deps.log(
        "secretary.own_chat",
        "a business message in the chat with this bot itself; dropped",
        ids,
      );
      return;
    }
    const connection = await this.#ownerConnection(message.connectionId);
    if (connection === undefined) {
      this.#deps.log(
        "secretary.not_owner",
        "a business message of a connection not the owner's; dropped",
        ids,
      );
      return;
    }
    const config = this.#deps.config();
    if (config === undefined) {
      this.#deps.log(
        "secretary.unconfigured",
        "a business message; secretary: is not configured, not recorded",
        ids,
      );
      return;
    }
    // The owner's side: written by them, or by a bot on their behalf. Telegram's
    // docs don't say whether the owner's own messages arrive at all; both are handled.
    const outgoing =
      message.from?.id === connection.userId || message.senderBusinessBot !== undefined;
    const sentByThisBot = message.senderBusinessBot === this.#deps.botId;
    const fromBot = !outgoing && message.from?.bot === true;
    const before = this.#deps.store.record(
      {
        connectionId: connection.id,
        chatId: message.chat.id,
        messageId: message.messageId,
        chatName: message.chat.name,
        chatUsername: message.chat.username,
        outgoing,
        byBot: sentByThisBot,
        from: message.from,
        kind: message.kind,
        text: message.text,
        date: message.date,
      },
      this.#now(),
      edited ? (message.editDate ?? this.#now()) : undefined,
    );
    if (sentByThisBot || before?.byBot === true) {
      // What the bot sent on the owner's behalf never comes back to the session.
      this.#deps.log(
        "secretary.own_send",
        "a message the bot sent on the owner's behalf; recorded",
        ids,
      );
      return;
    }
    const entry = secretaryChatOf(config, message.chat);
    if (entry === undefined) {
      return;
    }
    const botChat = fromBot || this.#deps.store.isBotChat(connection.id, message.chat.id);
    if (botChat) {
      if (outgoing) {
        this.#deps.peerGuard.human(message.chat.id);
      } else {
        const { verdict, notify } = this.#deps.peerGuard.admit(message.chat.id);
        if (verdict !== "deliver") {
          this.#deps.log(
            "secretary.peer_held",
            `a loop guard held a bot's message back (${verdict})`,
            ids,
          );
          if (notify) {
            await this.#guardNotice(verdict, message);
          }
          return;
        }
      }
    }
    const record: BusinessMessageRecord = {
      chatId: message.chat.id,
      messageId: message.messageId,
      direction: outgoing ? "outgoing" : "incoming",
      ...(message.from !== undefined && {
        from: {
          id: message.from.id,
          ...(message.from.name !== undefined && { name: message.from.name }),
          ...(message.from.username !== undefined && { username: message.from.username }),
          ...(message.from.bot && { bot: true }),
        },
      }),
      ...(message.text !== undefined && { text: message.text }),
      kind: message.kind,
      date: message.date,
      ...(edited && message.editDate !== undefined && { editedAt: message.editDate }),
    };
    this.#deps.deliver({
      type: "business-message",
      role: config.role,
      chat: {
        id: message.chat.id,
        ...(message.chat.name !== undefined && { name: message.chat.name }),
        ...(message.chat.username !== undefined && { username: message.chat.username }),
        ...(botChat && { bot: true }),
      },
      message: record,
      ...(edited && { edited: true }),
      canReply: entry.reply && connection.enabled && connection.rights.includes("can_reply"),
    });
    this.#deps.log("secretary.routed", "a business message goes to the secretary role", ids);
  }

  async #guardNotice(
    verdict: Exclude<PeerVerdict, "deliver">,
    message: BusinessMessageUpdate,
  ): Promise<void> {
    const chat =
      message.chat.username !== undefined
        ? `your chat with @${message.chat.username}`
        : "a chat of your account";
    try {
      await this.#deps.tellOwner(peerGuardNotice(verdict, chat), "peer-guard");
    } catch (error) {
      this.#deps.log("secretary.notice_failed", "telling the owner about a loop guard failed", {
        error: (error as Error).message,
      });
    }
  }

  #info(connection: StoredConnection): BusinessConnectionInfo {
    return {
      id: connection.id,
      userId: connection.userId,
      ...(connection.userName !== undefined && { userName: connection.userName }),
      ...(connection.username !== undefined && { username: connection.username }),
      enabled: connection.enabled,
      canReply: connection.rights.includes("can_reply"),
      rights: connection.rights,
      owner: connection.userId === this.#deps.ownerId,
      date: connection.date,
      updatedAt: connection.updatedAt,
    };
  }

  #summary(chat: {
    chatId: number;
    name?: string;
    username?: string;
    bot: boolean;
    messages: number;
    last: number;
  }): BusinessChatSummary {
    const entry = secretaryChatOf(this.#deps.config(), {
      id: chat.chatId,
      ...(chat.username !== undefined && { username: chat.username }),
    });
    return {
      chatId: chat.chatId,
      ...(chat.name !== undefined && { name: chat.name }),
      ...(chat.username !== undefined && { username: chat.username }),
      ...(chat.bot && { bot: true }),
      allowed: entry !== undefined,
      reply: entry?.reply === true,
      messages: chat.messages,
      last: chat.last,
    };
  }
}
