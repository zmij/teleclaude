/**
 * Decides what happens to each incoming Telegram message. Pure: no I/O.
 *
 * - Private chats: text messages from the owner and from users granted DM
 *   access go to the session; anyone else gets a polite refusal.
 * - Groups: only messages that mention the bot, from the owner or a user
 *   granted group access, go to the session; everything else is stored only.
 *
 * Access grants live in the message store and are managed by the owner.
 *
 * The Telegram shapes below are the subset of the Bot API's `Message` this
 * module reads; grammY's types are structurally compatible.
 */

export interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
}

export interface TgEntity {
  type: string;
  offset: number;
  length: number;
  user?: TgUser;
}

export interface TgMessage {
  message_id: number;
  date: number;
  chat: TgChat;
  from?: TgUser;
  text?: string;
  caption?: string;
  entities?: TgEntity[];
  caption_entities?: TgEntity[];
}

export interface BotIdentity {
  id: number;
  username: string;
}

export interface Access {
  ownerId: number;
  /** Users besides the owner whose private messages reach the session. */
  dmUsers: ReadonlySet<number>;
  /** Users besides the owner whose group mentions reach the session. */
  groupUsers: ReadonlySet<number>;
}

export type IgnoreReason =
  /** A channel post or a message without a sender. */
  | "unsupported-chat"
  /** Sent by a bot. */
  | "from-bot"
  /** A group message that does not address this bot. */
  | "not-addressed"
  /** Addressed to the bot from a group by someone not allowed to. */
  | "not-allowed"
  /** No text to forward (stickers, media without caption, service messages). */
  | "no-text";

export type Route =
  | { action: "forward"; text: string }
  | { action: "refuse" }
  | { action: "ignore"; reason: IgnoreReason };

/** What a stranger who messages the bot privately is told. */
export const REFUSAL = "Sorry, this is a private bot; you are not on its list of allowed users.";

export function route(message: TgMessage, bot: BotIdentity, access: Access): Route {
  const { chat, from } = message;
  if (from === undefined || chat.type === "channel") {
    return { action: "ignore", reason: "unsupported-chat" };
  }
  if (from.is_bot) {
    return { action: "ignore", reason: "from-bot" };
  }
  const text = message.text ?? message.caption;

  if (chat.type === "private") {
    if (from.id !== access.ownerId && !access.dmUsers.has(from.id)) {
      return { action: "refuse" };
    }
    return text ? { action: "forward", text } : { action: "ignore", reason: "no-text" };
  }

  if (!mentionsBot(message, bot)) {
    return { action: "ignore", reason: "not-addressed" };
  }
  if (from.id !== access.ownerId && !access.groupUsers.has(from.id)) {
    return { action: "ignore", reason: "not-allowed" };
  }
  return text ? { action: "forward", text } : { action: "ignore", reason: "no-text" };
}

/** Whether the message mentions the bot by @username or as a text mention. */
export function mentionsBot(message: TgMessage, bot: BotIdentity): boolean {
  const text = message.text ?? message.caption ?? "";
  const entities = message.text !== undefined ? message.entities : message.caption_entities;
  const handle = `@${bot.username}`.toLowerCase();
  return (entities ?? []).some((entity) => {
    if (entity.type === "text_mention") {
      return entity.user?.id === bot.id;
    }
    if (entity.type === "mention") {
      // Entity offsets are in UTF-16 code units, as JavaScript strings are.
      return text.slice(entity.offset, entity.offset + entity.length).toLowerCase() === handle;
    }
    return false;
  });
}

/** A short display name for a sender. */
export function senderName(user: TgUser | undefined): string | undefined {
  if (user === undefined) {
    return undefined;
  }
  const full = [user.first_name, user.last_name].filter(Boolean).join(" ");
  return full || user.username;
}
