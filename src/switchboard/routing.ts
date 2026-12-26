/**
 * Decides what happens to each incoming Telegram message. Pure: no I/O.
 *
 * - Private chats: text messages from the owner and from users granted DM
 *   access go to the session; anyone else gets a polite refusal.
 * - Groups: only messages that mention the bot or reply to one of its
 *   messages, from the owner or a user granted group access, go to the
 *   session; everything else is stored only.
 *
 * - Bot commands (`/status`, or `/status@bot` in groups) from the owner or any
 *   user with DM or group access are answered by the switchboard itself, in
 *   private chats and groups alike, and never reach the session. Owner-only
 *   commands are routed the same way; the handler checks who may run them.
 *
 * - Forwarded messages are never commands or instructions: in private chats
 *   from someone with access they are stored and acknowledged (collected), in
 *   groups only stored; the session reads them through history.
 *
 * - Bots: ignored, except peer bots the owner allowed. A peer's group message
 *   that addresses this bot (mention, reply, or a command naming it) goes to
 *   the session as data, never as a command; the switchboard's loop guards
 *   (peers.ts) may still hold it back. Private messages from bots are ignored.
 *
 * Access grants and peers live in the message store and are managed by the owner.
 *
 * The Telegram shapes below are the subset of the Bot API's `Message` this
 * module reads; grammY's types are structurally compatible.
 */

import { type CommandWhere, commandUsableIn, type ReservedCommand } from "../shared/config.js";
import { mediaOf, type TgMedia } from "./media.js";
import { isQueueButtonData } from "./queue-marks.js";

/**
 * Whether a message's buttons (its `reply_markup`, untrusted) are a teleclaude queued
 * message's: an inline keyboard with a `qm:` button (docs/design/queued-messages.md).
 */
export function queueNoticeButtons(markup: unknown): boolean {
  const rows = (markup as { inline_keyboard?: unknown } | null | undefined)?.inline_keyboard;
  return (
    Array.isArray(rows) &&
    rows.some(
      (row) =>
        Array.isArray(row) &&
        row.some((button) =>
          isQueueButtonData((button as { callback_data?: unknown } | null)?.callback_data),
        ),
    )
  );
}

export interface TgUser {
  id: number;
  is_bot?: boolean | undefined;
  first_name?: string | undefined;
  last_name?: string | undefined;
  username?: string | undefined;
  /** A Telegram Premium user (a spam signal, docs/design/spam-filter.md#signals). */
  is_premium?: boolean | undefined;
}

export interface TgChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string | undefined;
  /** A public chat's username, or a private chat's other side's (untrusted). */
  username?: string | undefined;
  /** A supergroup with topics. */
  is_forum?: boolean | undefined;
}

/** A forum topic as its service messages describe it (Bot API ForumTopicCreated / Edited). */
export interface TgTopicService {
  name?: string | undefined;
  icon_color?: number | undefined;
  /** Edited: an empty string means the icon was removed. */
  icon_custom_emoji_id?: string | undefined;
}

export interface TgEntity {
  type: string;
  offset: number;
  length: number;
  user?: TgUser | undefined;
  /** Set on text_link entities: where the link goes. */
  url?: string | undefined;
}

/** Where a forwarded message came from (Bot API `MessageOrigin`, simplified). */
export interface TgForwardOrigin {
  type: string;
  /** Set when `type` is "user". */
  sender_user?: TgUser | undefined;
  /** Set when `type` is "hidden_user": the sender hides their account. */
  sender_user_name?: string | undefined;
  /** Set when `type` is "chat": the group or channel that sent it anonymously. */
  sender_chat?: { title?: string | undefined } | undefined;
  /** Set when `type` is "channel". */
  chat?: { title?: string | undefined } | undefined;
}

/** Who a forwarded message came from, for display. */
export function originName(origin: TgForwardOrigin): string {
  switch (origin.type) {
    case "user":
      return senderName(origin.sender_user) ?? "a user";
    case "hidden_user":
      return origin.sender_user_name ?? "a hidden user";
    case "chat":
      return origin.sender_chat?.title ?? "a chat";
    case "channel":
      return origin.chat?.title ?? "a channel";
    default:
      return "unknown";
  }
}

export interface TgMessage extends TgMedia {
  /** 0 for ephemeral messages, which have an `ephemeral_message_id` instead. */
  message_id: number;
  /**
   * Service message: a message was pinned. The pinned message itself, or an
   * inaccessible one (`date` 0) when the bot can't see it.
   */
  pinned_message?: TgMessage | undefined;
  /**
   * Set on ephemeral messages (Bot API 10.2): seen only by the sender and the
   * receiver. It may be reused once the message is deleted or expires.
   */
  ephemeral_message_id?: number | undefined;
  /** For ephemeral messages: who received it (the bot, for one sent to it). */
  receiver_user?: TgUser | undefined;
  /** Set on forwarded messages. */
  forward_origin?: TgForwardOrigin | undefined;
  /** The message this one replies to. */
  reply_to_message?: TgMessage | undefined;
  /** A bot's message: the buttons under it (read only through {@link queueNoticeButtons}). */
  reply_markup?: unknown;
  /** Set when it replies to one option of a poll: that option's persistent id. */
  reply_to_poll_option_id?: string | undefined;
  /** The thread or forum topic, in supergroups and private chats with threads. */
  message_thread_id?: number | undefined;
  /** Whether the message belongs to a topic (forum topic or private-chat thread). */
  is_topic_message?: boolean | undefined;
  /** Topic service messages; the message's thread id is the topic's. */
  forum_topic_created?: TgTopicService | undefined;
  forum_topic_edited?: TgTopicService | undefined;
  forum_topic_closed?: object | undefined;
  forum_topic_reopened?: object | undefined;
  /** The General topic, which has no thread id of its own in messages. */
  general_forum_topic_hidden?: object | undefined;
  general_forum_topic_unhidden?: object | undefined;
  /**
   * Service message: the sender picked users with a request-users button
   * (Telegram's UsersShared; read by user-requests.ts).
   */
  users_shared?: unknown;
  /** Service message: the sender boosted the group (`boost_count` boosts at once). */
  boost_added?: { boost_count: number } | undefined;
  /** Service messages: the group became a supergroup, with this new id (in the old chat)… */
  migrate_to_chat_id?: number | undefined;
  /** …and, in the new supergroup, the basic group's old id (chat-migration.ts). */
  migrate_from_chat_id?: number | undefined;
  date: number;
  chat: TgChat;
  from?: TgUser | undefined;
  text?: string | undefined;
  caption?: string | undefined;
  /** The album the message is one file of: each file of an album comes as its own message. */
  media_group_id?: string | undefined;
  /** When it was last edited (seconds since epoch), on an `edited_message`. */
  edit_date?: number | undefined;
  entities?: TgEntity[] | undefined;
  caption_entities?: TgEntity[] | undefined;
  /**
   * Sent on behalf of a chat: a channel's post, or an anonymous administrator (the group
   * itself). `from` is then Telegram's service bot.
   */
  sender_chat?: TgChat | undefined;
  /** The linked channel's post, forwarded into its discussion group by Telegram. */
  is_automatic_forward?: boolean | undefined;
  /** The inline bot it was sent through. */
  via_bot?: TgUser | undefined;
}

export interface BotIdentity {
  id: number;
  username: string;
  /** getMe's first_name: what the bot is called in Telegram. */
  firstName?: string;
}

export interface Access {
  ownerId: number;
  /** Users besides the owner whose private messages reach the session. */
  dmUsers: ReadonlySet<number>;
  /** Users besides the owner whose group mentions reach the session. */
  groupUsers: ReadonlySet<number>;
  /** Peer bots: their group messages that address this bot reach the session, as data. */
  peerBots?: ReadonlySet<number> | undefined;
  /**
   * Whether a stored message of a chat reached the session through this bot
   * (it addressed the bot), so a reply to it continues the conversation.
   * Absent: only the replied-to message itself is checked.
   */
  wasAddressed?: ((chatId: number, messageId: number) => boolean) | undefined;
  /**
   * Whether a stored message is the owner's `@all` that fanned out
   * (docs/design/fan-out.md): a reply to it addresses nobody by replying,
   * even when the `@all` mentioned the bot; the sessions answer it.
   */
  ownerFanOut?: ((chatId: number, messageId: number) => boolean) | undefined;
}

export type IgnoreReason =
  /** A channel post or a message without a sender. */
  | "unsupported-chat"
  /** Sent by a bot that is not a peer (or by any bot in a private chat). */
  | "from-bot"
  /** A peer bot's group message that does not address this bot. */
  | "peer-not-addressed"
  /**
   * A peer teleclaude bot's queued-message notice (its Send now and Cancel buttons): about
   * that bot's own session, nothing for this one's.
   */
  | "peer-queue-notice"
  /** Set by the switchboard: a peer bot's message over the per-chat rate limit. */
  | "peer-rate-limited"
  /** Set by the switchboard: too many peer messages in a row with no person writing in between. */
  | "peer-loop"
  /** A group message that does not address this bot. */
  | "not-addressed"
  /** Addressed to the bot from a group by someone not allowed to. */
  | "not-allowed"
  /** Nothing to forward: no text and no media (service messages, polls, locations…). */
  | "no-text"
  /** A forwarded message in a group: stored, readable through history, never acted on. */
  | "forwarded"
  /** A message the bot learned of only because it was pinned (from a pin service message or getChat). */
  | "pinned"
  /** A command not declared for this kind of chat (`where:`), not clearly asked of the bot. */
  | "not-here"
  /** A service message: someone boosted the group. Stored as a boost event, never acted on. */
  | "boost";

/** Commands the switchboard answers itself. */
export const BOT_COMMANDS = {
  help: { description: "What this bot does and how to use it", ownerOnly: false },
  status: { description: "Show whether a Claude session is connected", ownerOnly: false },
  allow: {
    description:
      "Grant access: /allow dm|group|both on a forwarded message, or /allow bot for a peer",
    ownerOnly: true,
  },
  revoke: {
    description: "Revoke access: /revoke [dm|group], on a forwarded message",
    ownerOnly: true,
  },
  users: { description: "List who has access", ownerOnly: true },
  info: { description: "Show the bot's settings and its rights in groups", ownerOnly: true },
  usage: {
    description:
      "Tokens sessions spent through the bot: /usage [today|7d|30d] [model|session|route|day]",
    ownerOnly: true,
  },
  inline: {
    description: "Inline mode: /inline [on [placeholder] | off]",
    ownerOnly: true,
  },
  frontdesk: {
    description: "Make this session the front desk (in a session's own topic)",
    ownerOnly: true,
  },
  rename: {
    description: "Rename this session (in a session's own topic): /rename <name>",
    ownerOnly: true,
  },
  handoff: {
    description:
      "Hand a session's held messages to another: /handoff <to> in its topic, else /handoff <from> <to>",
    ownerOnly: true,
  },
  role: {
    description:
      "This session's roles (in a session's own topic): /role, /role add|remove|lead <role>",
    ownerOnly: true,
  },
  spawn: {
    description:
      "Start a new session in a runner: /spawn <name> [folder], its first message on the next lines",
    ownerOnly: true,
  },
  sessions: {
    description: "Manage the runners' sessions: model, restart, clear, stop or start, end",
    ownerOnly: true,
  },
  budget_alert: {
    description: "Tell me when a session's usage window fills up: /budget_alert [on|off]",
    ownerOnly: true,
  },
  settings: {
    description:
      "Runtime settings over the config: /settings, /settings save to write them into it",
    ownerOnly: true,
  },
  // Not /reload: Telegram reads `/reload-plugins` (a runner's) as /reload.
  reload_config: {
    description: "Read the bot's config again: what took effect, what needs a restart",
    ownerOnly: true,
  },
  // Not /restart: a session's or a project's command may well be called that.
  restart_switchboard: {
    description: "Restart the bot's switchboard; I say so here once it is back",
    ownerOnly: true,
  },
  timers: {
    description: "Every timer sessions set, with a button to cancel each",
    ownerOnly: true,
  },
  jobs: {
    description: "Every scheduled job: its schedule, next run and how the last one went",
    ownerOnly: true,
  },
  secretary: {
    description: "Secretary mode's chats: /secretary, /secretary route|reply <chat>|* on|off",
    ownerOnly: true,
  },
  grants: {
    description: "Who may use model tools without asking: grants and denials, each to revoke",
    ownerOnly: true,
  },
  // Exactly the names the config refuses (RESERVED_COMMANDS): one list, checked here.
} as const satisfies Record<ReservedCommand, { description: string; ownerOnly: boolean }>;

export type BotCommand = keyof typeof BOT_COMMANDS;

/** A Telegram command addressed to this bot that teleclaude does not implement itself. */
export interface UserCommand {
  name: string;
  args: string;
}

interface AddressedCommand extends UserCommand {
  /** Whether it named this bot (`/name@this_bot`). */
  explicit: boolean;
}

export type Route =
  /** `peer`: from a peer bot, delivered as data (never a command). */
  | { action: "forward"; text: string; command?: UserCommand; peer?: true }
  /**
   * Answered by the switchboard with a configured response: text, a picture, or
   * both; or, for an app command, an entry link to `app` (or a refusal); or,
   * for a command handled by code, a run of the command named `code` with
   * what followed it (`args`).
   */
  | {
      action: "respond";
      text?: string;
      photo?: string;
      app?: string;
      code?: string;
      /** An extension's command, by its name (docs/design/extensions.md#commands). */
      extension?: string;
      args?: string;
    }
  | { action: "command"; command: BotCommand; args: string }
  /**
   * A forwarded message from someone with access, in a private chat: stored and
   * acknowledged, but not delivered. Forwarded messages are never instructions;
   * the session reads them through history when an instruction refers to them.
   */
  | { action: "collect" }
  /**
   * Set by the switchboard, never by route(): a message that would have been
   * delivered but arrived too late (a backlog), so it is stored only.
   */
  | { action: "stale" }
  /**
   * Set by the switchboard, never by route(): a group message not addressed to the
   * bot, delivered to the session only because it carries a watched hashtag.
   */
  | { action: "tagged" }
  /**
   * Set by the switchboard, never by route(): plain text taken by a code
   * command's open dialog (docs/design/dialogs.md), not routed.
   */
  | { action: "dialog"; command: string }
  | { action: "refuse" }
  | { action: "ignore"; reason: IgnoreReason };

/** What a stranger who messages the bot privately is told. */
export const REFUSAL = "Sorry, this is a private bot; you are not on its list of allowed users.";

export function route(
  message: TgMessage,
  bot: BotIdentity,
  access: Access,
  responses: ReadonlyMap<
    string,
    {
      response?: string | undefined;
      photo?: string | undefined;
      app?: string | undefined;
      code?: unknown;
      extension?: string | undefined;
      /** `any`: open to anyone where it may be used (answered without a session or a model). */
      access?: string | undefined;
      /** The kinds of chat it may be used in; unset: as the chat's rules allow (`any`: private). */
      where?: CommandWhere | undefined;
    }
  > = new Map(),
): Route {
  const { chat, from } = message;
  if (message.boost_added !== undefined) {
    return { action: "ignore", reason: "boost" };
  }
  if (from === undefined || chat.type === "channel") {
    return { action: "ignore", reason: "unsupported-chat" };
  }
  if (from.is_bot) {
    return routePeer(message, bot, access);
  }
  const text = messageText(message);

  // Forwarded messages are someone else's words: never a command or an
  // instruction, whatever they contain.
  if (message.forward_origin !== undefined) {
    if (chat.type !== "private") {
      return { action: "ignore", reason: "forwarded" };
    }
    return from.id === access.ownerId || access.dmUsers.has(from.id)
      ? { action: "collect" }
      : { action: "refuse" };
  }

  const candidate = addressedCommand(message, bot);
  // In a group, a bare /name is ours only if we know the command: Telegram
  // adds @bot only when several bots could take it. An ephemeral message to
  // the bot is addressed to it whatever it says.
  const toBot = isEphemeralToBot(message, bot);
  const addressed =
    candidate !== undefined &&
    (chat.type === "private" ||
      candidate.explicit ||
      toBot ||
      Object.hasOwn(BOT_COMMANDS, candidate.name) ||
      responses.has(candidate.name))
      ? candidate
      : undefined;
  if (addressed !== undefined && !Object.hasOwn(BOT_COMMANDS, addressed.name)) {
    // A Telegram command for this bot that teleclaude does not implement:
    // same access as a message in this chat, then a configured response or
    // the session.
    const allowedHere =
      from.id === access.ownerId ||
      (chat.type === "private" ? access.dmUsers.has(from.id) : access.groupUsers.has(from.id));
    const configured = responses.get(addressed.name);
    const answered =
      configured !== undefined &&
      configured.extension === undefined &&
      (configured.code !== undefined ||
        configured.app !== undefined ||
        configured.response !== undefined ||
        configured.photo !== undefined);
    // A command open to anyone (`access: any`, answered without a session or a
    // model) takes people without access too, where it may be used: by its
    // `where`, else private chats with the bot only.
    const openToAnyone =
      answered &&
      configured?.access === "any" &&
      commandUsableIn(configured.where, chat.type, "private");
    if (!allowedHere && !openToAnyone) {
      return chat.type === "private"
        ? { action: "refuse" }
        : { action: "ignore", reason: "not-allowed" };
    }
    if (answered && !commandUsableIn(configured?.where, chat.type)) {
      // Not declared for this kind of chat: said where it was clearly asked
      // for (a private chat, /name@bot, an ephemeral message to the bot).
      return chat.type === "private" || addressed.explicit || toBot
        ? { action: "respond", text: `/${addressed.name} isn't available here.` }
        : { action: "ignore", reason: "not-here" };
    }
    if (configured?.app !== undefined) {
      return { action: "respond", app: configured.app };
    }
    if (configured?.extension !== undefined) {
      return { action: "respond", extension: addressed.name, args: addressed.args };
    }
    if (configured?.code !== undefined) {
      return { action: "respond", code: addressed.name, args: addressed.args };
    }
    if (configured?.response !== undefined || configured?.photo !== undefined) {
      return {
        action: "respond",
        ...(configured.response !== undefined && { text: configured.response }),
        ...(configured.photo !== undefined && { photo: configured.photo }),
      };
    }
    return {
      action: "forward",
      text: message.text ?? `/${addressed.name}`,
      command: { name: addressed.name, args: addressed.args },
    };
  }

  const command = botCommand(message, bot);
  if (command !== undefined) {
    const allowed =
      from.id === access.ownerId || access.dmUsers.has(from.id) || access.groupUsers.has(from.id);
    if (allowed) {
      return { action: "command", command: command.name, args: command.args };
    }
    return chat.type === "private"
      ? { action: "refuse" }
      : { action: "ignore", reason: "not-allowed" };
  }

  if (chat.type === "private") {
    if (from.id !== access.ownerId && !access.dmUsers.has(from.id)) {
      return { action: "refuse" };
    }
    return deliverable(message, text);
  }

  if (!toBot && !mentionsBot(message, bot) && !repliesToAddressed(message, bot, access)) {
    return { action: "ignore", reason: "not-addressed" };
  }
  if (from.id !== access.ownerId && !access.groupUsers.has(from.id)) {
    return { action: "ignore", reason: "not-allowed" };
  }
  return deliverable(message, text);
}

/**
 * A bot's message: only a peer's, in a group, that addresses this bot reaches
 * the session, as plain text (a command in it is never run).
 */
function routePeer(message: TgMessage, bot: BotIdentity, access: Access): Route {
  const { chat, from } = message;
  if (
    from === undefined ||
    from.id === bot.id ||
    access.peerBots?.has(from.id) !== true ||
    (chat.type !== "group" && chat.type !== "supergroup")
  ) {
    return { action: "ignore", reason: "from-bot" };
  }
  if (message.forward_origin !== undefined) {
    return { action: "ignore", reason: "forwarded" };
  }
  if (queueNoticeButtons(message.reply_markup)) {
    return { action: "ignore", reason: "peer-queue-notice" };
  }
  const addressed =
    isEphemeralToBot(message, bot) ||
    mentionsBot(message, bot) ||
    repliesToAddressed(message, bot, access) ||
    addressedCommand(message, bot)?.explicit === true;
  if (!addressed) {
    return { action: "ignore", reason: "peer-not-addressed" };
  }
  const routed = deliverable(message, messageText(message));
  return routed.action === "forward" ? { ...routed, peer: true } : routed;
}

/** Text, or media (with or without a caption), goes to the session; anything else has nothing to deliver. */
function deliverable(message: TgMessage, text: string | undefined): Route {
  if (text) {
    return { action: "forward", text };
  }
  return mediaOf(message) !== undefined
    ? { action: "forward", text: "" }
    : { action: "ignore", reason: "no-text" };
}

/**
 * The switchboard command a message starts with: `/name`, or `/name@bot` naming
 * this bot. Commands addressed to another bot, and unknown commands, are not
 * switchboard commands.
 */
export function botCommand(
  message: TgMessage,
  bot: BotIdentity,
): { name: BotCommand; args: string } | undefined {
  const command = addressedCommand(message, bot);
  if (command === undefined || !Object.hasOwn(BOT_COMMANDS, command.name)) {
    return undefined;
  }
  return { name: command.name as BotCommand, args: command.args };
}

/**
 * Any command a message starts with that is addressed to this bot: `/name`
 * (unambiguous: in a group, Telegram adds `@bot` only to tell bots apart) or
 * `/name@this_bot`. A command naming another bot is not addressed to this one.
 */
export function addressedCommand(
  message: TgMessage,
  bot: BotIdentity,
): AddressedCommand | undefined {
  const text = message.text;
  const first = message.entities?.find((entity) => entity.offset === 0);
  if (text === undefined || first?.type !== "bot_command") {
    return undefined;
  }
  const [name = "", target] = text.slice(1, first.length).toLowerCase().split("@");
  if (target !== undefined && target !== bot.username.toLowerCase()) {
    return undefined;
  }
  return { name, args: text.slice(first.length).trim(), explicit: target !== undefined };
}

/** Whether a message is ephemeral (seen only by its sender and its receiver). */
export function isEphemeral(message: TgMessage): boolean {
  return message.ephemeral_message_id !== undefined && message.message_id === 0;
}

/** Whether a message is an ephemeral one sent to this bot (only the sender and the bot see it). */
export function isEphemeralToBot(message: TgMessage, bot: BotIdentity): boolean {
  return isEphemeral(message) && message.receiver_user?.id === bot.id;
}

/**
 * Whether the message replies to one of the bot's own messages (any kind of
 * message: text, voice, media). In a forum topic every message "replies" to
 * the topic's first message, which is not a reply to the bot.
 */
export function repliesToBot(message: TgMessage, bot: BotIdentity): boolean {
  const target = replyTarget(message);
  return target !== undefined && target.from?.id === bot.id;
}

/**
 * Whether a group message continues a conversation with the bot by replying:
 * to one of the bot's own messages, to a message that mentions the bot, or to
 * a message that reached the session through this bot (a follow-up to a
 * follow-up). Access rules still apply to the replying sender.
 */
export function repliesToAddressed(message: TgMessage, bot: BotIdentity, access: Access): boolean {
  const target = replyTarget(message);
  if (target === undefined || access.ownerFanOut?.(message.chat.id, target.message_id) === true) {
    return false;
  }
  return (
    target.from?.id === bot.id ||
    mentionsBot(target, bot) ||
    access.wasAddressed?.(message.chat.id, target.message_id) === true
  );
}

/**
 * The message this one really replies to: none when it only "replies" to its
 * forum topic's first message, as every message in a topic does. In a group
 * that message's id is the thread's; in a private chat's topics it isn't, so
 * the topic's "created" service message is never taken as a reply either.
 */
export function replyTarget(message: TgMessage): TgMessage | undefined {
  const target = message.reply_to_message;
  if (target === undefined || target.forum_topic_created !== undefined) {
    return undefined;
  }
  return message.is_topic_message === true && target.message_id === message.message_thread_id
    ? undefined
    : target;
}

/**
 * A message's text (or caption) with the address of each text link written
 * after it, "Releases (https://…)", since the delivered text has no markup and
 * the address would be lost otherwise. A link whose text already is its
 * address is left as it is. Offsets are UTF-16 code units, as JavaScript
 * strings are.
 */
export function textWithLinks(text: string, entities: readonly TgEntity[] | undefined): string {
  const links = (entities ?? [])
    .filter(
      (entity): entity is TgEntity & { url: string } =>
        entity.type === "text_link" && typeof entity.url === "string" && entity.url !== "",
    )
    .filter((entity) => text.slice(entity.offset, entity.offset + entity.length) !== entity.url)
    .sort((a, b) => b.offset + b.length - (a.offset + a.length));
  let out = text;
  // From the end, so the earlier offsets stay valid.
  for (const link of links) {
    const end = link.offset + link.length;
    if (end > out.length) {
      continue;
    }
    out = `${out.slice(0, end)} (${link.url})${out.slice(end)}`;
  }
  return out;
}

/** A message's text, else its caption, with text links' addresses kept (see textWithLinks). */
/** What the store keeps as the text of a service message it recognises (no text of its own). */
export function serviceText(message: TgMessage): string | undefined {
  if (message.boost_added !== undefined) {
    const count = message.boost_added.boost_count;
    return count > 1 ? `[boosted the group ×${count}]` : "[boosted the group]";
  }
  return undefined;
}

export function messageText(message: TgMessage): string | undefined {
  if (message.text !== undefined) {
    return textWithLinks(message.text, message.entities);
  }
  return message.caption === undefined
    ? undefined
    : textWithLinks(message.caption, message.caption_entities);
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
