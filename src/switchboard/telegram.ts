import { createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Api, Bot, BotError, GrammyError, InputFile } from "grammy";
import type {
  InputMediaAudio,
  InputMediaDocument,
  InputMediaPhoto,
  InputMediaVideo,
  ReactionType,
} from "grammy/types";
import { BOOST_SOURCES, type BoostSource } from "../shared/boosts.js";
import { type BotEnvironment, DEFAULT_API_ROOT, type Secret } from "../shared/config.js";
import { splitFormatted, type TgEntity } from "../shared/format.js";
import type { JoinLink, JoinPerson } from "../shared/join-source.js";
import type { BotSettings, GroupInfo, MySettings } from "../shared/protocol.js";
import { type CustomEmojiInfo, customEmojiIdOf, type TgReactionType } from "../shared/reactions.js";
import {
  BUSINESS_UPDATE_TYPES,
  type BusinessUpdate,
  businessUpdateOf,
} from "./business-updates.js";
import {
  type BudgetKind,
  type BudgetOutcome,
  ChatBudget,
  type ChatBudgetEvents,
  type ChatBudgetSettings,
  DEFAULT_CHAT_BUDGET,
} from "./chat-budget.js";
import { FloodGate, type FloodHold, floodFamily } from "./flood-gate.js";
import { type ActivitySnapshot, ApiActivity } from "./health.js";
import { MAX_DOWNLOAD_BYTES, type SendKind } from "./media.js";
import type { BotIdentity, TgMessage } from "./routing.js";
import { classifyApiError, type SwitchboardTelemetry } from "./telemetry.js";
import type { PollUpdate, SendPollArgs, TgPoll } from "./tg-poll.js";
import type { ChatAction } from "./typing.js";
import { describeUpdate, type UnrecognisedUpdate } from "./unrecognised.js";
import type { ReplyKeyboardMarkup, ReplyKeyboardRemove } from "./user-requests.js";

/** Telegram's limit for one text message, in UTF-16 code units. */
export const MAX_MESSAGE_LENGTH = 4096;

export interface MenuCommand {
  command: string;
  description: string;
  /** Telegram sends the command ephemerally (only its sender and the bot see it). */
  ephemeral?: boolean;
}

/**
 * An ephemeral send (Bot API 10.2): only `receiverId` and the bot see the
 * message, which expires after a while. Telegram may not deliver it.
 */
export interface EphemeralSend {
  receiverId: number;
  /** The ephemeral message it answers; Telegram allows that only within 15 s of it. */
  replyTo?: number | undefined;
}

/** How a text is shown: Telegram entities (formatting) and link preview options. */
export interface SendFormatting {
  entities?: TgEntity[] | undefined;
  /** Telegram's LinkPreviewOptions. */
  linkPreview?: Record<string, unknown> | undefined;
}

/** How a text is sent: where, to whom, with which buttons and formatting, and how loudly. */
export interface SendOptions extends SendFormatting {
  /** Thread or forum topic; the chat itself when the thread is gone. */
  threadId?: number | undefined;
  /** Ephemeral to one user (with the ephemeral message it answers). */
  ephemeral?: EphemeralSend | undefined;
  /** Buttons, under the last part. */
  replyMarkup?: InlineKeyboard | undefined;
  /**
   * A reply keyboard (request-users buttons) or its removal, on the last part,
   * instead of buttons (Telegram takes one reply_markup).
   */
  replyKeyboard?: ReplyKeyboardMarkup | ReplyKeyboardRemove | undefined;
  /**
   * Telegram's ForceReply on the last part instead of buttons (Telegram takes
   * one reply_markup): the client opens a reply to it. `selective`: only for
   * the sender of the message it replies to.
   */
  forceReply?: ForceReply | undefined;
  /** Without a notification sound (Telegram's disable_notification), on every part. */
  silent?: boolean | undefined;
  /**
   * A message of the chat the first part replies to (not with `ephemeral`);
   * sent anyway, as a plain message, when that message is gone.
   */
  replyTo?: number | undefined;
  /**
   * With `replyTo`: fail (Telegram's "message to be replied not found") when
   * that message is gone, instead of sending it as a plain message.
   */
  replyStrict?: boolean | undefined;
  /**
   * A part of the replied message's text to quote (with `replyTo`); the reply
   * goes without it when Telegram refuses it.
   */
  quote?: string | undefined;
  /** Told why, when a reply went without its reply link or its quote. */
  onReplyFallback?: ((reason: string, linked: boolean) => void) | undefined;
  /**
   * When the thread is gone, throw MissingThreadError instead of sending to
   * the chat itself, so the caller can pick another thread.
   */
  strictThread?: boolean | undefined;
}

/** Telegram refused a send because its thread is gone (with `strictThread`). */
export class MissingThreadError extends Error {
  constructor(
    readonly chatId: number,
    readonly threadId: number,
  ) {
    super(`thread ${threadId} in chat ${chatId} not found`);
    this.name = "MissingThreadError";
  }
}

/** A prompt's ForceReply, before it becomes Telegram's (`input_field_placeholder`, `selective`). */
export interface ForceReply {
  placeholder?: string | undefined;
  selective?: boolean | undefined;
}

/** Buttons under a message, as Telegram takes them (`InlineKeyboardMarkup`). */
export interface InlineKeyboard {
  inline_keyboard: {
    text: string;
    callback_data?: string;
    url?: string;
    copy_text?: { text: string };
    /** A Telegram Mini App (private chats only). */
    web_app?: { url: string };
    /** A custom emoji shown before the text (Bot API 9.4). */
    icon_custom_emoji_id?: string;
    /** The button's colour: danger, success or primary (Bot API 9.4). */
    style?: string;
  }[][];
}

/** A chat member as Telegram reports it (ChatMember): status, user, and any rights flags. */
export interface TgChatMember {
  status: string;
  user: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
    language_code?: string;
    is_premium?: boolean;
  };
  [flag: string]: unknown;
}

/** The chat a membership update is about. */
export interface TgUpdateChat {
  id: number;
  type: string;
  title?: string;
}

/**
 * Membership updates: the bot's own status (`my_chat_member`), someone else's
 * (`chat_member`, only for administrators that ask for it), and join requests.
 */
export type MembershipUpdate =
  | {
      kind: "bot" | "member";
      chat: TgUpdateChat;
      from: TgChatMember["user"];
      old: TgChatMember;
      new: TgChatMember;
      /** The invite link they joined through, if any (ChatMemberUpdated.invite_link). */
      link?: JoinLink;
      /** They joined after their join request was approved. */
      viaJoinRequest?: boolean;
      /** They joined through a chat folder invite link. */
      viaFolderLink?: boolean;
      date: number;
    }
  | {
      kind: "join-request";
      chat: TgUpdateChat;
      from: TgChatMember["user"];
      bio?: string;
      inviteLink?: string;
      /** The invite link's details, when the request came through one. */
      link?: JoinLink;
      /**
       * The guard query (Bot API 10.1), when the group made the bot its guard:
       * it must be answered within 10 seconds.
       */
      queryId?: string;
      date: number;
    };

/** A display name from Telegram's first and last name. */
function displayName(user: { first_name?: string; last_name?: string }): string | undefined {
  const name = [user.first_name, user.last_name]
    .filter((part) => typeof part === "string" && part !== "")
    .join(" ");
  return name === "" ? undefined : name;
}

/**
 * Reads a ChatInviteLink at the boundary. Links other administrators made come
 * shortened (the end replaced by "…"), but their creator is still given.
 */
export function parseInviteLink(raw: unknown): JoinLink | undefined {
  if (typeof raw !== "object" || raw === null) {
    return undefined;
  }
  const r = raw as Record<string, unknown>;
  const creatorRaw = r.creator as Record<string, unknown> | undefined;
  let creator: JoinPerson | undefined;
  if (typeof creatorRaw === "object" && creatorRaw !== null && typeof creatorRaw.id === "number") {
    const name = displayName(creatorRaw as { first_name?: string; last_name?: string });
    creator = {
      id: creatorRaw.id,
      ...(typeof creatorRaw.username === "string" && { username: creatorRaw.username }),
      ...(name !== undefined && { name }),
    };
  }
  return {
    ...(typeof r.invite_link === "string" && { link: r.invite_link }),
    ...(typeof r.name === "string" && r.name !== "" && { name: r.name }),
    ...(creator !== undefined && { creator }),
    ...(typeof r.creates_join_request === "boolean" && { approval: r.creates_join_request }),
  };
}

/** A press of a callback button (Bot API `CallbackQuery`, the parts the switchboard reads). */
export interface CallbackPress {
  /** Telegram's id for the press, to answer it. */
  id: string;
  from: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  /** The message the button is under; absent when it is too old for Telegram to say. */
  message?: {
    message_id: number;
    /** Set on ephemeral messages (their `message_id` is 0). */
    ephemeral_message_id?: number;
    chat: { id: number };
    message_thread_id?: number;
    is_topic_message?: boolean;
  };
  /**
   * Set instead of `message` for a button under a message an inline result
   * posted (via the bot), in any chat, the bot a member of it or not.
   */
  inline_message_id?: string;
  data?: string;
}

/** How long after an ephemeral message Telegram accepts an ephemeral reply to it. */
export const EPHEMERAL_REPLY_WINDOW_MS = 15_000;

/** Where a command menu applies (a subset of Telegram's `BotCommandScope`). */
export type MenuScope =
  | { type: "all_private_chats" }
  | { type: "all_group_chats" }
  | { type: "chat"; chat_id: number };

/** A file to send, already checked by the caller. */
export interface OutgoingMedia {
  path: string;
  kind: SendKind;
}

export interface SendMediaOptions {
  /** On the single message, or on the first file of an album. */
  caption?: string | undefined;
  threadId?: number | undefined;
  silent?: boolean | undefined;
  /** Blur photos, videos and GIFs until tapped. */
  spoiler?: boolean | undefined;
  /** Send ephemerally (single files only: Telegram has no ephemeral albums). */
  ephemeral?: EphemeralSend | undefined;
  /** Buttons under the message (single files only: albums take none). */
  replyMarkup?: InlineKeyboard | undefined;
  /** Formatting of the caption. */
  captionEntities?: TgEntity[] | undefined;
  /** As SendOptions.strictThread. */
  strictThread?: boolean | undefined;
  /**
   * A message of the chat the message (or the album) replies to, which may be
   * in another forum topic than threadId; sent anyway, as a plain message,
   * when that message is gone. Not with `ephemeral`.
   */
  replyTo?: number | undefined;
  /** Told why, when a reply went without its reply link. */
  onReplyFallback?: ((reason: string) => void) | undefined;
}

/**
 * A reaction update: one person's change (`message_reaction`), or the
 * anonymous totals of a message (`message_reaction_count`). Telegram sends
 * them only when asked for, in groups only to administrators, and never for
 * reactions set by bots.
 */
/** A request from a widget (Bot API 10.4 `widget_query`); grammY's types predate it. */
export interface TgWidgetQuery {
  id: string;
  from: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  chat?: { id: number; type: string; title?: string };
  message_id?: number;
  inline_message_id?: string;
  /** Data of the query, 1-64 bytes. */
  data: string;
  type?: { type: string };
  widget_id?: string;
}

/**
 * A bot this bot manages was created, or its token or owner changed (Bot API 9.6
 * `managed_bot`, a ManagedBotUpdated); grammY's types predate it. Never carries
 * the token: that is fetched with getManagedBotToken.
 */
export interface TgManagedBotUpdate {
  /** Who created the bot (its owner). */
  user: { id: number; is_bot?: boolean; first_name?: string; username?: string };
  bot: { id: number; is_bot?: boolean; first_name?: string; username?: string };
}

/**
 * A group boost added or removed (Bot API `chat_boost` / `removed_chat_boost`,
 * sent only to administrators that ask for them), parsed at the boundary.
 */
export type BoostUpdate = {
  chat: TgUpdateChat;
  boostId: string;
  source: BoostSource;
  /** Who boosted, when Telegram says (not for unclaimed giveaways). */
  user?: TgChatMember["user"];
} & (
  | { kind: "added"; addedAt: number; expiresAt: number }
  | { kind: "removed"; removedAt: number }
);

/** Reads a raw ChatBoostUpdated / ChatBoostRemoved; undefined when it isn't one. */
export function parseBoostUpdate(kind: "added" | "removed", raw: unknown): BoostUpdate | undefined {
  if (raw === null || typeof raw !== "object") {
    return undefined;
  }
  const u = raw as Record<string, unknown>;
  const chat = u.chat as { id?: unknown; type?: unknown; title?: unknown } | undefined;
  if (chat === undefined || typeof chat.id !== "number" || typeof chat.type !== "string") {
    return undefined;
  }
  const boost = (kind === "added" ? u.boost : u) as Record<string, unknown> | undefined;
  if (boost === undefined || typeof boost.boost_id !== "string") {
    return undefined;
  }
  const rawSource = boost.source as { source?: unknown; user?: unknown } | undefined;
  const source =
    typeof rawSource?.source === "string" &&
    (BOOST_SOURCES as readonly string[]).includes(rawSource.source)
      ? (rawSource.source as BoostSource)
      : "unknown";
  const user = rawSource?.user as TgChatMember["user"] | undefined;
  const base = {
    chat: {
      id: chat.id,
      type: chat.type,
      ...(typeof chat.title === "string" && { title: chat.title }),
    },
    boostId: boost.boost_id,
    source,
    ...(user !== undefined && typeof user.id === "number" && { user }),
  };
  if (kind === "added") {
    if (typeof boost.add_date !== "number" || typeof boost.expiration_date !== "number") {
      return undefined;
    }
    return { ...base, kind, addedAt: boost.add_date, expiresAt: boost.expiration_date };
  }
  if (typeof u.remove_date !== "number") {
    return undefined;
  }
  return { ...base, kind, removedAt: u.remove_date };
}

export type ReactionUpdate =
  | {
      kind: "change";
      chatId: number;
      messageId: number;
      user?: { id: number; name?: string | undefined; username?: string | undefined };
      /** The chat an anonymous reaction was made on behalf of. */
      actor?: string;
      old: TgReactionType[];
      new: TgReactionType[];
      date: number;
    }
  | {
      kind: "count";
      chatId: number;
      messageId: number;
      counts: { type: TgReactionType; total: number }[];
      date: number;
    };

/**
 * An inline query (`@bot <query>` typed in any chat) or a result someone
 * chose from one (`chosen_inline_result`, only with inline feedback on),
 * parsed at the boundary. The query is untrusted text; there is no chat id.
 */
/** Who sent an inline query or chose a result (names are people's data). */
export interface InlineSender {
  id: number;
  isBot: boolean;
  firstName?: string;
  lastName?: string;
  username?: string;
}

export type InlineUpdate =
  | {
      kind: "query";
      id: string;
      from: InlineSender;
      query: string;
      offset: string;
      /** sender, private, group, supergroup or channel; absent in secret chats. */
      chatType?: string;
    }
  | {
      kind: "chosen";
      resultId: string;
      from: InlineSender;
      /** The query the result was chosen for. */
      query: string;
      inlineMessageId?: string;
    };

/** Reads a raw inline_query or chosen_inline_result; undefined when it isn't one. */
export function parseInlineUpdate(
  kind: "query" | "chosen",
  raw: unknown,
): InlineUpdate | undefined {
  if (raw === null || typeof raw !== "object") {
    return undefined;
  }
  const u = raw as Record<string, unknown>;
  const from = u.from as
    | {
        id?: unknown;
        is_bot?: unknown;
        first_name?: unknown;
        last_name?: unknown;
        username?: unknown;
      }
    | undefined;
  if (from === undefined || typeof from.id !== "number") {
    return undefined;
  }
  const sender: InlineSender = {
    id: from.id,
    isBot: from.is_bot === true,
    ...(typeof from.first_name === "string" && { firstName: from.first_name }),
    ...(typeof from.last_name === "string" && { lastName: from.last_name }),
    ...(typeof from.username === "string" && { username: from.username }),
  };
  if (kind === "query") {
    if (typeof u.id !== "string" || typeof u.query !== "string") {
      return undefined;
    }
    return {
      kind,
      id: u.id,
      from: sender,
      query: u.query,
      offset: typeof u.offset === "string" ? u.offset : "",
      ...(typeof u.chat_type === "string" && { chatType: u.chat_type }),
    };
  }
  if (typeof u.result_id !== "string") {
    return undefined;
  }
  return {
    kind,
    resultId: u.result_id,
    from: sender,
    query: typeof u.query === "string" ? u.query : "",
    ...(typeof u.inline_message_id === "string" && { inlineMessageId: u.inline_message_id }),
  };
}

/** Why polling ended. */
export type PollingEnd =
  | { kind: "stopped" }
  | { kind: "conflict" }
  | { kind: "unauthorized" }
  | { kind: "error"; message: string };

/**
 * How the switchboard takes Telegram's updates (`telegram.updates`): the long
 * poll, or Telegram delivering them to the webhook listener at `url`, each
 * request carrying `secret` in its X-Telegram-Bot-Api-Secret-Token header.
 */
export type UpdatesSource = { kind: "poll" } | { kind: "webhook"; url: string; secret: Secret };

/** An update as Telegram delivers it to a webhook: an object with its update_id. */
export type WebhookUpdate = { update_id: number } & Record<string, unknown>;

/** What the switchboard needs from Telegram; faked in tests. */
/** A Stop press under one of the bot's drafts (Bot API MessageGenerationStopped). */
export interface GenerationStopped {
  chatId: number;
  threadId?: number;
  draftId: number;
}

/** Reads a stopped_message_generation update; undefined when it isn't one. */
export function parseGenerationStopped(raw: unknown): GenerationStopped | undefined {
  if (raw === null || typeof raw !== "object") {
    return undefined;
  }
  const r = raw as { chat?: { id?: unknown }; message_thread_id?: unknown; draft_id?: unknown };
  const chatId = r.chat?.id;
  if (typeof chatId !== "number" || !Number.isSafeInteger(chatId)) {
    return undefined;
  }
  if (typeof r.draft_id !== "number" || !Number.isSafeInteger(r.draft_id)) {
    return undefined;
  }
  return {
    chatId,
    ...(typeof r.message_thread_id === "number" && { threadId: r.message_thread_id }),
    draftId: r.draft_id,
  };
}

export interface TelegramPort {
  identify(): Promise<BotIdentity>;
  /**
   * Sends a text (split when longer than Telegram allows); returns the sent
   * message ids, or with `ephemeral` their ephemeral message ids.
   */
  send(chatId: number, text: string, options?: SendOptions): Promise<number[]>;
  /**
   * Answers a button press (stops its spinner), with a short notice when
   * `text` is given; `alert` shows it as a dialog to dismiss instead of a toast.
   */
  answerCallback(callbackId: string, text?: string, alert?: boolean): Promise<void>;
  /** Removes the buttons under a public message the bot sent. */
  removeButtons(chatId: number, messageId: number): Promise<void>;
  /**
   * Downloads a file by its Telegram file id to `destination` (written
   * through a temporary name, so a partial download never stays); returns
   * its size in bytes.
   */
  downloadFile(fileId: string, destination: string): Promise<number>;
  /**
   * Sends files: one as a single message, several as an album. Returns the
   * sent message ids (ephemeral ids for an ephemeral send).
   */
  sendMedia(chatId: number, files: OutgoingMedia[], options: SendMediaOptions): Promise<number[]>;
  /**
   * Sends one picture, from a file or by a file id Telegram returned before
   * (no upload). Returns the sent message id (the ephemeral id for an
   * ephemeral send) and the file id to reuse next time.
   */
  sendPhotoFile(
    chatId: number,
    photo: { path: string } | { fileId: string },
    options: {
      caption?: string | undefined;
      threadId?: number | undefined;
      ephemeral?: EphemeralSend | undefined;
    },
  ): Promise<{ messageId: number; fileId?: string }>;
  /**
   * Sets the bot's reaction on a message: one emoji, or a custom emoji as
   * `custom:<id>`; `undefined` clears it.
   */
  react(chatId: number, messageId: number, reaction: string | undefined): Promise<void>;
  /** What custom emoji are: the plain emoji each stands for, its set and format. */
  describeCustomEmoji(ids: readonly string[]): Promise<CustomEmojiInfo[]>;
  /** Shows "typing…" (or another chat action) in a chat for a few seconds. */
  sendTyping(chatId: number, threadId?: number, action?: ChatAction): Promise<void>;
  /** Sends a poll; returns its message id and the poll as Telegram created it. */
  /** `replyFallback`: why a poll that was to reply went without the reply link. */
  sendPoll(
    args: SendPollArgs,
  ): Promise<{ messageId: number; poll: TgPoll; replyFallback?: string | undefined }>;
  /** Closes a poll the bot sent; returns its final state. */
  stopPoll(chatId: number, messageId: number): Promise<TgPoll>;
  /**
   * How `startPolling` takes updates from its next start: the long poll (the
   * default), or by webhook (it subscribes with setWebhook, and updates come
   * through `handleUpdate`; `polling` says whether Telegram took the
   * subscription).
   */
  setUpdatesSource(source: UpdatesSource): void;
  /**
   * An update from outside the long poll (a webhook delivery, its secret
   * checked, or one replayed from the update log), handled in turn, one at a
   * time, through the same handlers. Resolves true once handled (a handler's
   * failure is logged, as for polled ones), false when the bot couldn't be
   * readied (getMe failed): it isn't handled. Undefined when no updates are
   * taken (not started, or stopped). An update id seen lately is handled once.
   */
  handleUpdate(update: WebhookUpdate): Promise<boolean> | undefined;
  /**
   * Starts taking updates in the background (the long poll, or the webhook
   * subscription: setUpdatesSource); `onEnd` runs once when it stops.
   * Poll votes and poll state changes go to `onPoll`, reaction changes to
   * `onReaction`.
   */
  startPolling(
    onMessage: (message: TgMessage) => Promise<void>,
    onEnd: (end: PollingEnd) => void,
    onPoll?: (update: PollUpdate) => Promise<void>,
    onReaction?: (update: ReactionUpdate) => Promise<void>,
    onCallback?: (press: CallbackPress) => Promise<void>,
    onMembership?: (update: MembershipUpdate) => Promise<void>,
    onWidgetQuery?: (query: TgWidgetQuery) => Promise<void>,
    onManagedBot?: (update: TgManagedBotUpdate) => Promise<void>,
    onBoost?: (update: BoostUpdate) => Promise<void>,
    /** An update no handler took (a type the switchboard does not handle, or one not wired). */
    onUnrecognised?: (update: UnrecognisedUpdate) => void,
    /** Inline queries and chosen results; given only when inline mode is configured, which asks for them. */
    onInline?: (update: InlineUpdate) => Promise<void>,
    /** A user pressed Stop under one of the bot's drafts (Bot API 10.3). */
    onGenerationStopped?: (update: GenerationStopped) => Promise<void>,
    /** An edited message (only code commands' dialogs act on edits); given, it asks for them. */
    onEdited?: (message: TgMessage) => Promise<void>,
    /** Business updates (secretary mode): connections, and the connected accounts' messages. */
    onBusiness?: (update: BusinessUpdate) => Promise<void>,
  ): void;
  stopPolling(): Promise<void>;
  /** The bot's own settings. */
  describeBot(): Promise<BotSettings>;
  /**
   * Changes the bot's own settings (setMySettings), sending them all: the
   * change merged over what getMe reports and the inline feedback the
   * switchboard last set ({@link mySettingsParams}), so no setting is reset
   * by being left out. Every setMySettings call goes through it.
   */
  setMySettings(settings: MySettings): Promise<void>;
  /** The bot's role and rights in a group, and the group's settings. */
  describeGroup(chatId: number, botId: number): Promise<GroupInfo>;
  /** A user's member status in a chat (creator, administrator, member, …). */
  memberStatus(chatId: number, userId: number): Promise<string>;
  /**
   * Calls a Bot API method by name with plain parameters (the admin actions:
   * topics, pins, invite links, members…) and returns Telegram's result.
   */
  callApi(method: string, params: Record<string, unknown>): Promise<unknown>;
  /**
   * As callApi, for methods that upload files (the sticker methods): any
   * `{ localFile: path }` in the parameters, at any depth, is uploaded as
   * that file (`{ localBytes: bytes }` as those bytes). The method name
   * comes from the switchboard's own code.
   */
  callApiWithFiles(method: string, params: Record<string, unknown>): Promise<unknown>;
  /** Sets a group's photo from a local file. */
  setChatPhoto(chatId: number, path: string): Promise<void>;
  /** Publishes a command list for Telegram's command menu, in a scope (default: everywhere). */
  setCommands(commands: MenuCommand[], scope?: MenuScope): Promise<void>;
  readonly polling: boolean;
  /** What the switchboard last heard from Telegram (heartbeat, updates, API errors); fakes may omit it. */
  readonly activity?: ActivitySnapshot | undefined;
  /**
   * Tells `listener` of each flood wait Telegram asks for (a 429 with
   * `retry_after`), as it is held (flood-gate.ts); fakes may omit it.
   */
  onFloodHold?(listener: (hold: FloodHold) => void): void;
  /** The calls waiting for their chats' budgets now (chat-budget.ts); fakes may omit it. */
  readonly budgetWaiting?: number;
}

/**
 * Telegram via grammY long polling. Polling is never retried on a conflict
 * (another process polling the same token) or a rejected token; grammY
 * surfaces both by rejecting `bot.start()`, and the caller decides what next.
 */
/**
 * The settings getMe reports (BotFullInfo) that setMySettings also takes. They
 * are sent back as getMe gave them with every change: a setting is never
 * left out of a setMySettings call, so none can fall back to its default.
 */
const MIRRORED_SETTINGS = [
  "supports_inline_queries",
  "inline_query_placeholder",
  "needs_inline_query_location",
  "can_join_groups",
  "can_read_all_group_messages",
  "can_connect_to_business",
  "can_manage_bots",
  "supports_guest_queries",
  "supports_join_request_queries",
  "has_topics_enabled",
  "allows_users_to_create_topics",
  "has_topic_sidebar",
] as const;

/**
 * The full setMySettings parameters for a change: the bot's current settings
 * as getMe reports them (`me`), the inline feedback share the switchboard
 * knows (getMe has no field for it), and the change over them.
 */
export function mySettingsParams(
  me: Record<string, unknown>,
  change: MySettings,
  inlineFeedback?: number,
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const key of MIRRORED_SETTINGS) {
    const value = me[key];
    if (typeof value === "boolean" || (typeof value === "string" && value !== "")) {
      params[key] = value;
    }
  }
  const feedback = change.inlineFeedback ?? inlineFeedback;
  return {
    ...params,
    ...(feedback !== undefined && { inline_feedback_share_denominator: feedback }),
    ...(change.supportsInlineQueries !== undefined && {
      supports_inline_queries: change.supportsInlineQueries,
    }),
    ...(change.inlineQueryPlaceholder !== undefined && {
      inline_query_placeholder: change.inlineQueryPlaceholder,
    }),
    ...(change.hasTopics !== undefined && { has_topics_enabled: change.hasTopics }),
    ...(change.usersCreateTopics !== undefined && {
      allows_users_to_create_topics: change.usersCreateTopics,
    }),
    ...(change.topicSidebar !== undefined && { has_topic_sidebar: change.topicSidebar }),
  };
}

/** Structured log events of the Telegram adapter (the switchboard's logger has these). */
export interface TelegramEvents {
  debug(event: string, body: string, attributes?: Record<string, string | number>): void;
  info(event: string, body: string, attributes?: Record<string, string | number>): void;
  warn(event: string, body: string, attributes?: Record<string, string | number>): void;
}

/** The chat budget's metrics and log events. */
function budgetEvents(
  telemetry: SwitchboardTelemetry | undefined,
  events: TelegramEvents | undefined,
): ChatBudgetEvents {
  return {
    counted: (kind: BudgetKind, outcome: BudgetOutcome) => telemetry?.budget(kind, outcome),
    debug: (line, attributes) => events?.debug("telegram.budget", line, attributes),
    over: (chatId, forMs, waiting) =>
      events?.warn(
        "telegram.over_budget",
        `chat ${chatId} has been over its call budget for ${Math.round(forMs / 1000)} s (${waiting} calls waiting); "typing…" and drafts are dropped, edits merged, messages wait`,
        { chat: chatId, waiting },
      ),
    recovered: (chatId, forMs) =>
      events?.info(
        "telegram.budget_recovered",
        `chat ${chatId} is within its call budget again, after ${Math.round(forMs / 1000)} s over it`,
        { chat: chatId },
      ),
  };
}

export class Telegram implements TelegramPort {
  readonly #token: Secret;
  readonly #api: Api;
  readonly #log: (line: string) => void;
  readonly #activity = new ApiActivity();
  /** Telegram's flood waits, kept to: calls into one fail here (flood-gate.ts). */
  readonly #flood: FloodGate;
  readonly #floodListeners: ((hold: FloodHold) => void)[] = [];
  /** The per-chat budget of calls (chat-budget.ts); none with `telegram.budget: off`. */
  readonly #budget: ChatBudget | undefined;
  readonly #fetch: typeof fetch;
  readonly #telemetry: SwitchboardTelemetry | undefined;
  #bot: Bot | undefined;
  #source: UpdatesSource = { kind: "poll" };
  /** The webhook subscription, while taking updates by webhook. */
  #webhook: WebhookRun | undefined;
  /** Updates handed over from outside the long poll, while a bot runs. */
  #handed: HandedUpdates | undefined;
  /** The inline feedback share the switchboard last set: getMe doesn't report it. */
  #inlineFeedback: number | undefined;
  /** setMySettings calls, one after another. */
  #settingsQueue: Promise<void> = Promise.resolve();

  readonly #environment: BotEnvironment;
  /** Where every call and file download goes (`telegram.api-root`): Telegram's, or a router's. */
  readonly #apiRoot: string;

  constructor(
    token: Secret,
    log: (line: string) => void,
    options: {
      environment?: BotEnvironment;
      /** The Bot API's root URL, no trailing slash; Telegram's own by default. */
      apiRoot?: string;
      fetch?: typeof fetch;
      telemetry?: SwitchboardTelemetry;
      /** The clock flood waits and the chat budget are kept by (tests pass a fake one). */
      now?: () => number;
      /** The per-chat budget (`telegram.budget`); false: none. Default: DEFAULT_CHAT_BUDGET. */
      budget?: ChatBudgetSettings | false;
      /** Where the budget's debug lines and its warnings go (the switchboard's logger). */
      events?: TelegramEvents;
    } = {},
  ) {
    this.#token = token;
    this.#flood = new FloodGate(options.now);
    this.#budget =
      options.budget === false
        ? undefined
        : new ChatBudget(options.budget ?? DEFAULT_CHAT_BUDGET, {
            ...(options.now !== undefined && { now: options.now }),
            held: (method, payload) => this.#flood.check(method, payload) !== undefined,
            events: budgetEvents(options.telemetry, options.events),
          });
    this.#environment = options.environment ?? "production";
    this.#apiRoot = options.apiRoot ?? DEFAULT_API_ROOT;
    this.#fetch = options.fetch ?? fetch;
    this.#api = new Api(
      token.reveal(),
      clientOptions(this.#environment, options.fetch, this.#apiRoot).client,
    );
    this.#api.config.use(this.#observe);
    this.#log = log;
    this.#telemetry = options.telemetry;
  }

  get activity(): ActivitySnapshot {
    return this.#activity.snapshot();
  }

  /** The calls waiting for their chats' budgets now. */
  get budgetWaiting(): number {
    return this.#budget?.waitingTotal ?? 0;
  }

  onFloodHold(listener: (hold: FloodHold) => void): void {
    this.#floodListeners.push(listener);
  }

  /** The flood waits in force now. */
  get floodHolds(): FloodHold[] {
    return this.#flood.active();
  }

  /**
   * Records every Bot API call's outcome: a successful getUpdates is the
   * polling heartbeat, a failure is the last error (method and Telegram's
   * description only; payloads are never looked at).
   */
  readonly #observe: Parameters<Api["config"]["use"]>[0] = async (
    prev,
    method,
    payload,
    signal,
  ) => {
    type Result = Awaited<ReturnType<typeof prev>>;
    const telemetry = this.#telemetry;
    /** Inside a flood wait Telegram asked for: refused here, as Telegram would (flood-gate.ts). */
    const held = (call: typeof payload): Result | undefined => {
      const hold = this.#flood.check(method, call);
      if (hold === undefined) {
        return undefined;
      }
      // Not counted as Telegram's error: it was not asked.
      telemetry?.apiCall(method, "held");
      return {
        ok: false,
        error_code: 429,
        description: `Too Many Requests: retry after ${hold.leftS} (held by the switchboard until Telegram's flood wait ends)`,
        parameters: { retry_after: hold.leftS },
      } as Result;
    };
    const call = async (call: typeof payload): Promise<Result> => {
      // A flood wait may have started while the call waited for its chat's budget.
      const refused = held(call);
      if (refused !== undefined) {
        return refused;
      }
      // Long polls are the heartbeat, not operations: no span for getUpdates.
      const traced = telemetry?.tracer.enabled === true && method !== "getUpdates";
      const span = traced
        ? telemetry.tracer.start(`telegram ${method}`, {
            kind: "client",
            attributes: { "telegram.method": method },
          })
        : undefined;
      const started = performance.now();
      const elapsed = () => (performance.now() - started) / 1000;
      try {
        const result = await prev(method, call, signal);
        if (result.ok) {
          if (method === "getUpdates") {
            this.#activity.pollOk();
          }
          telemetry?.apiCall(method, "ok", elapsed());
        } else {
          this.#activity.error(method, `${result.error_code}: ${result.description}`);
          const outcome = classifyApiError(result.error_code);
          telemetry?.apiCall(method, outcome, elapsed(), result.parameters?.retry_after);
          if (result.error_code === 429) {
            this.#holdFlood(method, call, result.parameters?.retry_after);
          }
          span?.setAttribute("telegram.error_code", result.error_code);
          span?.fail(`${result.error_code}: ${result.description}`);
        }
        return result;
      } catch (error) {
        // Stopping polling aborts the pending getUpdates: not an error.
        if (!signal?.aborted) {
          this.#activity.error(method, describeError(error));
          telemetry?.apiCall(method, "network", elapsed());
          span?.fail(describeError(error));
        }
        throw error;
      } finally {
        span?.end();
      }
    };
    const refused = held(payload);
    if (refused !== undefined) {
      return refused;
    }
    const budget = this.#budget;
    if (budget === undefined) {
      return call(payload);
    }
    // The chat's budget (chat-budget.ts): at once, after a wait, merged into a waiting edit of
    // the same message, or (an action or a draft over it) not at all, answered as Telegram would.
    return budget.run(
      method,
      payload,
      (latest) => call(latest as typeof payload),
      () => ({ ok: true, result: true }) as Result,
    );
  };

  #holdFlood(method: string, payload: unknown, retryAfter: unknown): void {
    const hold = this.#flood.refused(method, payload, retryAfter);
    if (hold === undefined) {
      return;
    }
    if (hold.chatId !== undefined) {
      // The chat's budget empties, and for a hold of its messages stays empty until it ends.
      this.#budget?.pause(
        hold.chatId,
        floodFamily(hold.method) === "message" ? hold.until : undefined,
      );
    }
    for (const listener of this.#floodListeners) {
      try {
        listener(hold);
      } catch (error) {
        this.#log(`a flood wait's listener failed: ${(error as Error).message}`);
      }
    }
  }

  async identify(): Promise<BotIdentity> {
    const me = await this.#api.getMe();
    if (!me.username) {
      throw new Error("Telegram returned no username for the bot");
    }
    return {
      id: me.id,
      username: me.username,
      ...(me.first_name !== "" && { firstName: me.first_name }),
    };
  }

  async downloadFile(fileId: string, destination: string): Promise<number> {
    const file = await this.#api.getFile(fileId);
    if (file.file_path === undefined) {
      throw new Error(
        "Telegram gave no download path (files over 20 MB cannot be downloaded by bots)",
      );
    }
    if (file.file_size !== undefined && file.file_size > MAX_DOWNLOAD_BYTES) {
      throw new Error("the file is larger than the 20 MB bots may download");
    }
    // The URL holds the token: it never goes into an error or a log line.
    const response = await this.#fetch(
      fileDownloadUrl(this.#token.reveal(), file.file_path, this.#environment, this.#apiRoot),
    ).catch(() => {
      throw new Error("could not reach Telegram to download the file");
    });
    if (!response.ok || response.body === null) {
      throw new Error(`Telegram refused the download (HTTP ${response.status})`);
    }
    const partial = `${destination}.partial`;
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        done(size > MAX_DOWNLOAD_BYTES ? new Error("the file is larger than 20 MB") : null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
        limit,
        createWriteStream(partial, { flags: "wx", mode: 0o600 }),
      );
      await rename(partial, destination);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    return size;
  }

  async sendMedia(
    chatId: number,
    files: OutgoingMedia[],
    options: SendMediaOptions,
  ): Promise<number[]> {
    if (options.replyMarkup !== undefined && files.length > 1) {
      throw new Error(
        "Telegram puts no buttons under an album: send one file, or a text with them",
      );
    }
    if (options.ephemeral !== undefined && files.length > 1) {
      throw new Error(
        "Telegram cannot send an album ephemerally: send the files one at a time, or publicly",
      );
    }
    const send = (threadId: number | undefined) =>
      files.length === 1
        ? this.#sendOne(chatId, files[0] as OutgoingMedia, options, threadId).then((id) => [id])
        : this.#sendAlbum(chatId, files, options, threadId);
    try {
      return await send(options.threadId);
    } catch (error) {
      if (options.threadId === undefined || !isMissingThread(error)) {
        throw error;
      }
      if (options.strictThread === true) {
        throw new MissingThreadError(chatId, options.threadId);
      }
      this.#log(
        `thread ${options.threadId} in chat ${chatId} is gone; sending to the chat instead`,
      );
      return send(undefined);
    }
  }

  async sendPhotoFile(
    chatId: number,
    photo: { path: string } | { fileId: string },
    options: {
      caption?: string | undefined;
      threadId?: number | undefined;
      ephemeral?: EphemeralSend | undefined;
    },
  ): Promise<{ messageId: number; fileId?: string }> {
    const input = "path" in photo ? new InputFile(photo.path) : photo.fileId;
    const sent = await this.#api.sendPhoto(chatId, input, {
      ...(options.caption !== undefined && { caption: options.caption }),
      ...(options.threadId !== undefined && { message_thread_id: options.threadId }),
      ...ephemeralParams(options.ephemeral),
    });
    // The largest size comes last; its file id resends the same picture.
    const fileId = sent.photo?.at(-1)?.file_id;
    return { messageId: sentId(sent, options.ephemeral), ...(fileId !== undefined && { fileId }) };
  }

  async #sendOne(
    chatId: number,
    file: OutgoingMedia,
    options: SendMediaOptions,
    threadId: number | undefined,
  ): Promise<number> {
    const input = new InputFile(file.path);
    const common = {
      ...(options.caption !== undefined && { caption: options.caption }),
      ...(options.captionEntities !== undefined &&
        options.captionEntities.length > 0 && {
          // grammY's MessageEntity is a union of literal types; ours are checked by format.ts.
          caption_entities: options.captionEntities as never,
        }),
      ...(threadId !== undefined && { message_thread_id: threadId }),
      ...(options.silent === true && { disable_notification: true }),
      ...ephemeralParams(options.ephemeral),
      ...(options.replyMarkup !== undefined && { reply_markup: options.replyMarkup }),
      ...replyParams(options),
    };
    const spoiler = options.spoiler === true ? { has_spoiler: true } : {};
    const sent = await (async (): Promise<SentLike> => {
      switch (file.kind) {
        case "photo":
          return this.#api.sendPhoto(chatId, input, { ...common, ...spoiler });
        case "video":
          return this.#api.sendVideo(chatId, input, { ...common, ...spoiler });
        case "animation":
          return this.#api.sendAnimation(chatId, input, { ...common, ...spoiler });
        case "audio":
          return this.#api.sendAudio(chatId, input, common);
        case "voice":
          return this.#api.sendVoice(chatId, input, common);
        case "document":
          return this.#api.sendDocument(chatId, input, common);
        case "sticker": {
          // Stickers take no caption.
          const {
            caption: _caption,
            caption_entities: _entities,
            ...rest
          } = common as Record<string, unknown>;
          return this.#api.sendSticker(chatId, input, rest);
        }
      }
    })();
    if (replyParams(options).reply_parameters !== undefined) {
      checkReplyLink(sent, options.replyTo, options.onReplyFallback);
    }
    return sentId(sent, options.ephemeral);
  }

  async #sendAlbum(
    chatId: number,
    files: OutgoingMedia[],
    options: SendMediaOptions,
    threadId: number | undefined,
  ): Promise<number[]> {
    const media = files.map((file, index) => {
      const item = {
        type: file.kind,
        media: new InputFile(file.path),
        ...(index === 0 && options.caption !== undefined && { caption: options.caption }),
        ...(index === 0 &&
          options.captionEntities !== undefined &&
          options.captionEntities.length > 0 && { caption_entities: options.captionEntities }),
        ...(options.spoiler === true &&
          (file.kind === "photo" || file.kind === "video") && { has_spoiler: true }),
        // Telegram sniffs a document's content and takes a .webp for a sticker, which an
        // album can't hold ("wrong file identifier"): documents go as plain files.
        ...(file.kind === "document" && { disable_content_type_detection: true }),
      };
      return item as InputMediaPhoto | InputMediaVideo | InputMediaAudio | InputMediaDocument;
    });
    // The caller checked the album's kinds go together (media.albumProblem);
    // grammY types each allowed combination separately.
    const sent = await this.#api.sendMediaGroup(chatId, media as InputMediaPhoto[], {
      ...(threadId !== undefined && { message_thread_id: threadId }),
      ...(options.silent === true && { disable_notification: true }),
      ...replyParams(options),
    });
    const first = sent[0];
    if (first !== undefined && replyParams(options).reply_parameters !== undefined) {
      checkReplyLink(first, options.replyTo, options.onReplyFallback);
    }
    return sent.map((message) => message.message_id);
  }

  async react(chatId: number, messageId: number, reaction: string | undefined): Promise<void> {
    // grammY types the emoji as a union of the ones Telegram allows; callers
    // check it against that list (see shared/reactions.ts).
    await this.#api.setMessageReaction(
      chatId,
      messageId,
      // Emoji are checked against Telegram's list by callers; grammY types them
      // as a union of those.
      reactionTypes(reaction) as ReactionType[],
    );
  }

  async describeCustomEmoji(ids: readonly string[]): Promise<CustomEmojiInfo[]> {
    const result: CustomEmojiInfo[] = [];
    // Telegram describes at most 200 custom emoji per call.
    for (let start = 0; start < ids.length; start += 200) {
      const stickers = await this.#api.getCustomEmojiStickers(ids.slice(start, start + 200));
      for (const sticker of stickers) {
        const info = customEmojiInfo(sticker);
        if (info !== undefined) {
          result.push(info);
        }
      }
    }
    return result;
  }

  async sendTyping(
    chatId: number,
    threadId?: number,
    action: ChatAction = "typing",
  ): Promise<void> {
    try {
      await this.#api.sendChatAction(
        chatId,
        action,
        threadId === undefined ? {} : { message_thread_id: threadId },
      );
    } catch (error) {
      if (threadId === undefined || !isMissingThread(error)) {
        throw error;
      }
      await this.#api.sendChatAction(chatId, action);
    }
  }

  async send(chatId: number, text: string, options: SendOptions = {}): Promise<number[]> {
    const { ephemeral } = options;
    const replyMarkup =
      options.replyMarkup ??
      options.replyKeyboard ??
      (options.forceReply === undefined
        ? undefined
        : {
            force_reply: true as const,
            ...(options.forceReply.placeholder !== undefined && {
              input_field_placeholder: options.forceReply.placeholder,
            }),
            ...(options.forceReply.selective === true && { selective: true }),
          });
    let thread = options.threadId;
    const ids: number[] = [];
    let first = true;
    // Entities are cut at the same places as the text, so every part stays valid.
    const parts = splitFormatted({ text, entities: options.entities ?? [] }, MAX_MESSAGE_LENGTH);
    for (const [index, { text: part, entities }] of parts.entries()) {
      // Only the first part answers the message an ephemeral reply is for.
      const target =
        ephemeral === undefined || first ? ephemeral : { receiverId: ephemeral.receiverId };
      const replying = first && ephemeral === undefined && options.replyTo !== undefined;
      const reply = replying
        ? {
            reply_parameters: {
              message_id: options.replyTo,
              allow_sending_without_reply: options.replyStrict !== true,
              ...(options.quote !== undefined && { quote: options.quote }),
            },
          }
        : {};
      first = false;
      // Buttons go under the last part, where they read as the end of the message.
      const markup =
        replyMarkup !== undefined && index === parts.length - 1
          ? { reply_markup: replyMarkup }
          : {};
      let extra = {
        ...ephemeralParams(target),
        ...reply,
        ...markup,
        ...(entities.length > 0 && { entities: entities as never }),
        ...(options.linkPreview !== undefined && {
          link_preview_options: options.linkPreview as never,
        }),
        ...(options.silent === true && { disable_notification: true }),
      };
      const sendPart = async (): Promise<SentLike> => {
        try {
          return await this.#api.sendMessage(chatId, part, {
            ...(thread !== undefined && { message_thread_id: thread }),
            ...extra,
          });
        } catch (error) {
          // Threads can disappear (deleted, or threaded mode turned off): deliver
          // to the chat itself rather than not at all.
          if (thread === undefined || !isMissingThread(error)) {
            throw error;
          }
          if (options.strictThread === true && ids.length === 0) {
            throw new MissingThreadError(chatId, thread);
          }
          this.#log(`thread ${thread} in chat ${chatId} is gone; sending to the chat instead`);
          thread = undefined;
          return this.#api.sendMessage(chatId, part, extra);
        }
      };
      let sent: SentLike;
      try {
        sent = await sendPart();
      } catch (error) {
        // A quote that is not in the replied message: a plain reply rather than none.
        if (!replying || options.quote === undefined || !isQuoteError(error)) {
          throw error;
        }
        options.onReplyFallback?.(
          `Telegram refused the quote (${(error as Error).message}): replied without it`,
          true,
        );
        extra = {
          ...extra,
          reply_parameters: { message_id: options.replyTo, allow_sending_without_reply: true },
        };
        sent = await sendPart();
      }
      if (replying) {
        checkReplyLink(sent, options.replyTo, options.onReplyFallback);
      }
      ids.push(sentId(sent, target));
    }
    return ids;
  }

  async answerCallback(callbackId: string, text?: string, alert?: boolean): Promise<void> {
    await this.#api.answerCallbackQuery(
      callbackId,
      text === undefined ? {} : { text, ...(alert === true && { show_alert: true }) },
    );
  }

  async removeButtons(chatId: number, messageId: number): Promise<void> {
    await this.#api.editMessageReplyMarkup(chatId, messageId, {
      reply_markup: { inline_keyboard: [] },
    });
  }

  async sendPoll(
    args: SendPollArgs,
  ): Promise<{ messageId: number; poll: TgPoll; replyFallback?: string | undefined }> {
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
    const asked = args.reply_parameters?.message_id;
    let replyFallback: string | undefined;
    if (asked !== undefined) {
      checkReplyLink(message, asked, (reason) => {
        replyFallback = reason;
      });
    }
    return {
      messageId: message.message_id,
      poll: message.poll as TgPoll,
      ...(replyFallback !== undefined && { replyFallback }),
    };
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
      usersCreateTopics: me.allows_users_to_create_topics === true,
      topicSidebar: me.has_topic_sidebar === true,
      canManageBots: me.can_manage_bots === true,
      supportsInlineQueries: me.supports_inline_queries === true,
      ...(typeof me.inline_query_placeholder === "string" &&
        me.inline_query_placeholder !== "" && {
          inlineQueryPlaceholder: me.inline_query_placeholder,
        }),
    };
  }

  setMySettings(settings: MySettings): Promise<void> {
    // One at a time: two changes read at once would each send the other's old value.
    const run = this.#settingsQueue.then(async () => {
      const me = (await this.#api.getMe()) as unknown as Record<string, unknown>;
      await this.callApi("setMySettings", mySettingsParams(me, settings, this.#inlineFeedback));
      if (settings.inlineFeedback !== undefined) {
        this.#inlineFeedback = settings.inlineFeedback;
      }
    });
    this.#settingsQueue = run.catch(() => {});
    return run;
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

  async memberStatus(chatId: number, userId: number): Promise<string> {
    return (await this.#api.getChatMember(chatId, userId)).status;
  }

  async callApi(method: string, params: Record<string, unknown>): Promise<unknown> {
    // The method name comes from the admin action table, never from Telegram or a session.
    return callRaw(this.#api, method, params);
  }

  async callApiWithFiles(method: string, params: Record<string, unknown>): Promise<unknown> {
    // grammY uploads an InputFile wherever it sits in the payload (attach:// for nested ones).
    return this.callApi(method, withInputFiles(params) as Record<string, unknown>);
  }

  async setChatPhoto(chatId: number, path: string): Promise<void> {
    await this.#api.setChatPhoto(chatId, new InputFile(path));
  }

  async setCommands(commands: MenuCommand[], scope?: MenuScope): Promise<void> {
    // grammY's BotCommand predates is_ephemeral (Bot API 10.2), hence the cast.
    const list = commands.map(({ command, description, ephemeral }) => ({
      command,
      description,
      ...(ephemeral === true && { is_ephemeral: true }),
    })) as { command: string; description: string }[];
    await this.#api.setMyCommands(list, scope === undefined ? {} : { scope });
  }

  get polling(): boolean {
    if (this.#webhook !== undefined) {
      return this.#webhook.subscribed;
    }
    return this.#bot?.isRunning() ?? false;
  }

  setUpdatesSource(source: UpdatesSource): void {
    this.#source = source;
  }

  handleUpdate(update: WebhookUpdate): Promise<boolean> | undefined {
    const handed = this.#handed;
    if (handed === undefined) {
      return undefined;
    }
    // Telegram delivers again what it didn't see answered: each update is handled once.
    const id = update.update_id;
    if (handed.seen.has(id)) {
      return Promise.resolve(true);
    }
    handed.seen.add(id);
    if (handed.seen.size > SEEN_UPDATE_IDS) {
      const oldest = handed.seen.values().next().value as number;
      handed.seen.delete(oldest);
    }
    const bot = handed.bot;
    // One at a time and in order, as the long poll hands them over.
    const handled = handed.queue.then(async () => {
      try {
        // handleUpdate needs the bot's own identity; fetched once (bot.start does the same).
        await bot.init();
      } catch {
        handed.seen.delete(id);
        return false;
      }
      try {
        await bot.handleUpdate(update as unknown as Parameters<Bot["handleUpdate"]>[0]);
      } catch (error) {
        const cause = error instanceof BotError ? error.error : error;
        this.#log(`handling an update failed: ${describeError(cause)}`);
      }
      return true;
    });
    handed.queue = handled.then(() => undefined);
    return handled;
  }

  startPolling(
    onMessage: (message: TgMessage) => Promise<void>,
    onEnd: (end: PollingEnd) => void,
    onPoll?: (update: PollUpdate) => Promise<void>,
    onReaction?: (update: ReactionUpdate) => Promise<void>,
    onCallback?: (press: CallbackPress) => Promise<void>,
    onMembership?: (update: MembershipUpdate) => Promise<void>,
    onWidgetQuery?: (query: TgWidgetQuery) => Promise<void>,
    onManagedBot?: (update: TgManagedBotUpdate) => Promise<void>,
    onBoost?: (update: BoostUpdate) => Promise<void>,
    onUnrecognised?: (update: UnrecognisedUpdate) => void,
    onInline?: (update: InlineUpdate) => Promise<void>,
    onGenerationStopped?: (update: GenerationStopped) => Promise<void>,
    onEdited?: (message: TgMessage) => Promise<void>,
    onBusiness?: (update: BusinessUpdate) => Promise<void>,
  ): void {
    if (this.#bot !== undefined || this.#webhook !== undefined) {
      throw new Error("already polling");
    }
    // A grammY Bot cannot be started twice, so each polling run gets its own.
    const bot = new Bot(
      this.#token.reveal(),
      clientOptions(
        this.#environment,
        this.#fetch === fetch ? undefined : this.#fetch,
        this.#apiRoot,
      ),
    );
    bot.api.config.use(this.#observe);
    bot.use((ctx, next) => {
      this.#activity.update();
      const telemetry = this.#telemetry;
      if (telemetry === undefined) {
        return next();
      }
      // The update's type is its one field besides update_id (message, poll_answer, …).
      const update = ctx.update as unknown as Record<string, unknown>;
      const type = Object.keys(update).find((key) => key !== "update_id") ?? "unknown";
      const date = (update[type] as { date?: unknown } | undefined)?.date;
      telemetry.update(type, typeof date === "number" ? Date.now() / 1000 - date : undefined);
      // Each update starts a trace; routing, delivery and the replies nest under it.
      return telemetry.tracer.withSpan(
        "telegram update",
        { kind: "consumer", parent: null, attributes: { "telegram.update.type": type } },
        () => next(),
      );
    });
    if (onWidgetQuery !== undefined) {
      // grammY's filters don't know widget_query (Bot API 10.4): read it off the raw update.
      bot.use((ctx, next) => {
        const query = (ctx.update as { widget_query?: TgWidgetQuery }).widget_query;
        return query === undefined ? next() : onWidgetQuery(query);
      });
    }
    if (onManagedBot !== undefined) {
      // grammY's filters don't know managed_bot (Bot API 9.6): read it off the raw update.
      bot.use((ctx, next) => {
        const update = (ctx.update as { managed_bot?: TgManagedBotUpdate }).managed_bot;
        return update === undefined ? next() : onManagedBot(update);
      });
    }
    if (onGenerationStopped !== undefined) {
      // grammY's filters don't know stopped_message_generation (Bot API 10.3): read it off the raw update.
      bot.use((ctx, next) => {
        const raw = (ctx.update as { stopped_message_generation?: unknown })
          .stopped_message_generation;
        if (raw === undefined) {
          return next();
        }
        const update = parseGenerationStopped(raw);
        if (update === undefined) {
          this.#log("a stopped_message_generation update could not be read; ignored");
          return;
        }
        return onGenerationStopped(update);
      });
    }
    if (onBoost !== undefined) {
      // Read off the raw update and parsed at the boundary (BoostUpdate).
      bot.use((ctx, next) => {
        const raw = ctx.update as { chat_boost?: unknown; removed_chat_boost?: unknown };
        const update =
          raw.chat_boost !== undefined
            ? parseBoostUpdate("added", raw.chat_boost)
            : raw.removed_chat_boost !== undefined
              ? parseBoostUpdate("removed", raw.removed_chat_boost)
              : undefined;
        if (update !== undefined) {
          return onBoost(update);
        }
        if (raw.chat_boost !== undefined || raw.removed_chat_boost !== undefined) {
          this.#log("a boost update could not be read; ignored");
          return;
        }
        return next();
      });
    }
    if (onBusiness !== undefined) {
      // Secretary mode: read off the raw update and parsed at the boundary (BusinessUpdate).
      bot.use((ctx, next) => {
        const update = businessUpdateOf(ctx.update as unknown as Record<string, unknown>);
        if (update === undefined) {
          return next();
        }
        if (update === "invalid") {
          this.#log("a business update could not be read; ignored");
          return;
        }
        return onBusiness(update);
      });
    }
    if (onInline !== undefined) {
      // Parsed at the boundary (InlineUpdate); the query text is untrusted.
      bot.on("inline_query", (ctx) => {
        const update = parseInlineUpdate("query", ctx.inlineQuery);
        return update === undefined ? undefined : onInline(update);
      });
      bot.on("chosen_inline_result", (ctx) => {
        const update = parseInlineUpdate("chosen", ctx.chosenInlineResult);
        return update === undefined ? undefined : onInline(update);
      });
    }
    bot.on("message", (ctx) => onMessage(ctx.message));
    if (onEdited !== undefined) {
      bot.on("edited_message", (ctx) => onEdited(ctx.editedMessage as unknown as TgMessage));
    }
    if (onPoll !== undefined) {
      bot.on("poll_answer", (ctx) => onPoll({ kind: "answer", answer: ctx.pollAnswer }));
      bot.on("poll", (ctx) => onPoll({ kind: "poll", poll: ctx.poll as unknown as TgPoll }));
    }
    if (onReaction !== undefined) {
      bot.on("message_reaction", (ctx) => {
        const update = ctx.messageReaction;
        const user = update.user;
        const name =
          user === undefined
            ? undefined
            : [user.first_name, user.last_name].filter(Boolean).join(" ");
        return onReaction({
          kind: "change",
          chatId: update.chat.id,
          messageId: update.message_id,
          ...(user !== undefined && {
            user: {
              id: user.id,
              ...(name && { name }),
              ...(user.username !== undefined && { username: user.username }),
            },
          }),
          ...(update.actor_chat !== undefined && {
            actor: update.actor_chat.title ?? `chat ${update.actor_chat.id}`,
          }),
          old: update.old_reaction as TgReactionType[],
          new: update.new_reaction as TgReactionType[],
          date: update.date,
        });
      });
      bot.on("message_reaction_count", (ctx) => {
        const update = ctx.messageReactionCount;
        return onReaction({
          kind: "count",
          chatId: update.chat.id,
          messageId: update.message_id,
          counts: update.reactions.map((count) => ({
            type: count.type as TgReactionType,
            total: count.total_count,
          })),
          date: update.date,
        });
      });
    }
    if (onCallback !== undefined) {
      // grammY's types predate ephemeral messages; the press is read through CallbackPress.
      bot.on("callback_query", (ctx) => onCallback(ctx.callbackQuery as unknown as CallbackPress));
    }
    if (onMembership !== undefined) {
      // grammY's member types are richer than the switchboard needs; read through TgChatMember.
      const member = (kind: "bot" | "member", update: unknown) => {
        const u = update as {
          chat: TgUpdateChat;
          from: TgChatMember["user"];
          old_chat_member: TgChatMember;
          new_chat_member: TgChatMember;
          invite_link?: unknown;
          via_join_request?: boolean;
          via_chat_folder_invite_link?: boolean;
          date: number;
        };
        const link = parseInviteLink(u.invite_link);
        return onMembership({
          kind,
          chat: { id: u.chat.id, type: u.chat.type, ...(u.chat.title && { title: u.chat.title }) },
          from: u.from,
          old: u.old_chat_member,
          new: u.new_chat_member,
          ...(link !== undefined && { link }),
          ...(u.via_join_request === true && { viaJoinRequest: true }),
          ...(u.via_chat_folder_invite_link === true && { viaFolderLink: true }),
          date: u.date,
        });
      };
      bot.on("my_chat_member", (ctx) => member("bot", ctx.myChatMember));
      bot.on("chat_member", (ctx) => member("member", ctx.chatMember));
      bot.on("chat_join_request", (ctx) => {
        const r = ctx.chatJoinRequest as unknown as {
          chat: TgUpdateChat;
          from: TgChatMember["user"];
          bio?: string;
          invite_link?: { invite_link: string };
          query_id?: unknown;
          date: number;
        };
        const queryId =
          typeof r.query_id === "string" && r.query_id !== ""
            ? r.query_id
            : typeof r.query_id === "number"
              ? String(r.query_id)
              : undefined;
        const link = parseInviteLink(r.invite_link);
        return onMembership({
          kind: "join-request",
          chat: { id: r.chat.id, type: r.chat.type, ...(r.chat.title && { title: r.chat.title }) },
          from: r.from,
          ...(r.bio !== undefined && { bio: r.bio }),
          ...(r.invite_link !== undefined && { inviteLink: r.invite_link.invite_link }),
          ...(link !== undefined && { link }),
          ...(queryId !== undefined && { queryId }),
          date: r.date,
        });
      });
    }
    if (onUnrecognised !== undefined) {
      // Last: only updates no handler above took get here.
      bot.use((ctx) => {
        onUnrecognised(describeUpdate(ctx.update as unknown as Record<string, unknown>));
      });
    }
    bot.catch((error) => this.#log(`handling an update failed: ${describeError(error.error)}`));
    this.#bot = bot;
    this.#handed = { bot, queue: Promise.resolve(), seen: new Set() };
    // Reaction and chat_member updates are never sent unless asked for by name.
    const allowedUpdates: AllowedUpdates = [
      "message",
      "poll",
      "poll_answer",
      "message_reaction",
      "message_reaction_count",
      "callback_query",
      // Membership: the bot's own status, others' (admins only, by name), join requests.
      "my_chat_member",
      "chat_member",
      "chat_join_request",
      // Requests from widgets (Bot API 10.4); grammY's update list predates it.
      "widget_query" as "message",
      // Bots this bot manages: created, new token, new owner (Bot API 9.6).
      "managed_bot" as "message",
      // Group boosts (administrators only, by name).
      "chat_boost",
      "removed_chat_boost",
      // Stop presses under the bot's drafts (Bot API 10.3).
      "stopped_message_generation" as "message",
      // Inline mode, only when configured (inline:), so a bot without it gets none.
      ...(onInline === undefined ? [] : (["inline_query", "chosen_inline_result"] as const)),
      // Edits, only when asked for (a code command's dialog takes edits of its answers).
      ...(onEdited === undefined ? [] : (["edited_message"] as const)),
      // Secretary mode: business connections and the connected accounts' messages.
      ...(onBusiness === undefined ? [] : BUSINESS_UPDATE_TYPES),
    ];
    const source = this.#source;
    if (source.kind === "webhook") {
      this.#subscribe(bot, source, allowedUpdates, onEnd);
      return;
    }
    // grammY deletes a webhook left set (deleteWebhook, keeping what is pending)
    // before its first getUpdates: Telegram refuses the long poll while one is set.
    bot
      .start({ allowed_updates: allowedUpdates })
      .then(
        () => ({ kind: "stopped" }) as const,
        (error: unknown) => classifyPollingError(error),
      )
      .then((end) => {
        if (this.#bot === bot) {
          this.#bot = undefined;
        }
        if (this.#handed?.bot === bot) {
          this.#handed = undefined;
        }
        onEnd(end);
      });
  }

  /**
   * Subscribes to updates by webhook: setWebhook with the URL, the secret and
   * the same update types the long poll asks for. One update at a time is
   * delivered (max_connections 1), so they are handled in order, as polled
   * ones are. What Telegram holds already stays pending and comes in.
   */
  #subscribe(
    bot: Bot,
    source: Extract<UpdatesSource, { kind: "webhook" }>,
    allowedUpdates: AllowedUpdates,
    onEnd: (end: PollingEnd) => void,
  ): void {
    const run: WebhookRun = { bot, subscribed: false, onEnd };
    this.#webhook = run;
    (async () => {
      await bot.init();
      await bot.api.setWebhook(source.url, {
        // Kept in the Secret until this call: never logged, never in an error.
        secret_token: source.secret.reveal(),
        allowed_updates: allowedUpdates,
        max_connections: 1,
      });
    })().then(
      () => {
        if (this.#webhook === run) {
          run.subscribed = true;
          this.#log("taking updates by webhook");
        }
      },
      (error: unknown) => {
        if (this.#webhook !== run) {
          return;
        }
        this.#webhook = undefined;
        if (this.#bot === bot) {
          this.#bot = undefined;
        }
        if (this.#handed?.bot === bot) {
          this.#handed = undefined;
        }
        onEnd(classifyPollingError(error));
      },
    );
  }

  /**
   * Stops taking updates. By webhook, the subscription is left set at
   * Telegram: what comes while the switchboard is down waits there (Telegram
   * retries) until the next start subscribes again. Updates already taken
   * are handled before this resolves.
   */
  async stopPolling(): Promise<void> {
    const run = this.#webhook;
    if (run !== undefined) {
      this.#webhook = undefined;
      run.subscribed = false;
      if (this.#bot === run.bot) {
        this.#bot = undefined;
      }
      await this.#endHanded();
      run.onEnd({ kind: "stopped" });
      return;
    }
    const bot = this.#bot;
    this.#bot = undefined;
    await bot?.stop();
    await this.#endHanded();
  }

  /** Stops taking updates from outside the poll, once those in hand are handled. */
  async #endHanded(): Promise<void> {
    const handed = this.#handed;
    this.#handed = undefined;
    await handed?.queue;
  }
}

/** The update types the switchboard asks Telegram for. */
type AllowedUpdates = NonNullable<NonNullable<Parameters<Bot["start"]>[0]>["allowed_updates"]>;

/** How many update ids handed over are remembered, to handle a redelivery once. */
const SEEN_UPDATE_IDS = 1000;

/** A webhook subscription: its bot, and whether Telegram took it. */
interface WebhookRun {
  bot: Bot;
  subscribed: boolean;
  onEnd: (end: PollingEnd) => void;
}

/** Updates handed over from outside the long poll (handleUpdate), for one running bot. */
interface HandedUpdates {
  bot: Bot;
  /** The updates in hand, handled one after another. */
  queue: Promise<void>;
  /** Update ids seen lately, oldest first. */
  seen: Set<number>;
}

/** Whether Telegram refused a message because its thread no longer exists. */
export function isMissingThread(error: unknown): boolean {
  return (
    error instanceof GrammyError &&
    error.error_code === 400 &&
    /thread not found|topic.*(closed|deleted|not found)/i.test(error.description)
  );
}

/**
 * Whether Telegram refused a topic's change (editForumTopic) because the topic
 * is gone: deleted, or never there. A closed topic is not gone.
 */
export function isGoneTopic(error: unknown): boolean {
  return (
    error instanceof GrammyError &&
    error.error_code === 400 &&
    /thread not found|TOPIC_ID_INVALID|topic.*(deleted|not found)/i.test(error.description)
  );
}

/**
 * Whether Telegram refused a business bot's message into the owner's chat because the chat is
 * out of its reach: Telegram lets the bot act only in chats active in the last 24 hours.
 */
export function isBusinessPeerUsageMissing(error: unknown): boolean {
  return (
    error instanceof GrammyError &&
    error.error_code === 400 &&
    /BUSINESS_PEER_USAGE_MISSING/.test(error.description)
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

/** The Bot API reaction list for a stored reaction text (an emoji, or `custom:<id>`); empty clears. */
export function reactionTypes(reaction: string | undefined): TgReactionType[] {
  if (reaction === undefined) {
    return [];
  }
  const customId = customEmojiIdOf(reaction);
  return customId !== undefined
    ? [{ type: "custom_emoji", custom_emoji_id: customId }]
    : [{ type: "emoji", emoji: reaction }];
}

/** What a custom emoji is, from the sticker `getCustomEmojiStickers` returns for it. */
export function customEmojiInfo(sticker: {
  custom_emoji_id?: string | undefined;
  emoji?: string | undefined;
  set_name?: string | undefined;
  is_animated?: boolean | undefined;
  is_video?: boolean | undefined;
}): CustomEmojiInfo | undefined {
  if (sticker.custom_emoji_id === undefined) {
    return undefined;
  }
  return {
    id: sticker.custom_emoji_id,
    ...(sticker.emoji !== undefined && { emoji: sticker.emoji }),
    ...(sticker.set_name !== undefined && { setName: sticker.set_name }),
    format: sticker.is_video ? "video" : sticker.is_animated ? "animated" : "static",
  };
}

/** What a send method returns, as far as the ids go. */
interface SentLike {
  message_id: number;
}

/**
 * Tells `onFallback` when a message sent as a reply to `replyTo` came back
 * without that reply (`allow_sending_without_reply`: the message is gone, or
 * not one of the chat's), so the sender learns it went as a plain message.
 */
export function checkReplyLink(
  sent: unknown,
  replyTo: number | undefined,
  onFallback: ((reason: string, linked: false) => void) | undefined,
): void {
  if (replyTo === undefined || onFallback === undefined) {
    return;
  }
  const linked = (sent as { reply_to_message?: { message_id?: unknown } } | undefined)
    ?.reply_to_message?.message_id;
  if (linked !== replyTo) {
    onFallback(
      `message ${replyTo} is gone or not in this chat, so Telegram sent it without the reply link`,
      false,
    );
  }
}

/** Whether Telegram refused a reply's quote (it is not in the replied message). */
function isQuoteError(error: unknown): boolean {
  return /quote/i.test((error as Error)?.message ?? "");
}

/**
 * The parameters that make a send ephemeral. grammY's types predate them
 * (Bot API 10.2/10.3), so they are returned as a loose object that callers
 * spread into the method's options; grammY passes unknown options through.
 */
// biome-ignore lint/suspicious/noExplicitAny: fields grammY's types do not have yet (see above).
function ephemeralParams(ephemeral: EphemeralSend | undefined): any {
  if (ephemeral === undefined) {
    return {};
  }
  return {
    ephemeral_message_parameters: { receiver_user_id: ephemeral.receiverId },
    ...(ephemeral.replyTo !== undefined && {
      reply_parameters: { ephemeral_message_id: ephemeral.replyTo },
    }),
  };
}

/** The id of a sent message: its ephemeral message id when it was sent ephemerally. */
function sentId(sent: SentLike, ephemeral: EphemeralSend | undefined): number {
  if (ephemeral === undefined) {
    return sent.message_id;
  }
  const id = (sent as SentLike & { ephemeral_message_id?: number }).ephemeral_message_id;
  if (typeof id !== "number") {
    throw new Error("Telegram returned no ephemeral message id");
  }
  return id;
}

/**
 * Calls a Bot API method as another bot (a bot this one manages), with its
 * token. The method name comes from teleclaude's own code, never from Telegram
 * or a session; grammY's errors name the method, never the token. A managed
 * bot is a bot of its own on Telegram, so its calls go to Telegram's Bot API
 * even when the manager is a tenant: a router holds only its own bot's token.
 */
export async function callApiAs(
  token: Secret,
  environment: BotEnvironment,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const api = new Api(token.reveal(), clientOptions(environment).client);
  return callRaw(api, method, params);
}

/**
 * The Bot API methods that grammY's raw API calls without a payload: it binds
 * an empty payload itself, so their first argument is the abort signal, and a
 * params object there fails with "Incorrect abort signal instance found!".
 * Mirrors `methodsWithoutPayload` in grammY's core/client.js (not exported);
 * telegram.test.ts checks the two agree.
 */
export const PAYLOADLESS_METHODS: ReadonlySet<string> = new Set([
  "getMe",
  "getWebhookInfo",
  "getForumTopicIconStickers",
  "getAvailableGifts",
  "logOut",
  "close",
  "getMyStarBalance",
  "removeMyProfilePhoto",
  "getChatShareThemeBackdrops",
]);

/**
 * Calls a Bot API method by name through grammY's raw API, passing params only
 * to methods that take a payload. The method name comes from teleclaude's own
 * tables, never from Telegram or a session.
 */
export async function callRaw(
  api: Api,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const raw = api.raw as unknown as Record<
    string,
    (params?: Record<string, unknown>) => Promise<unknown>
  >;
  const call = raw[method];
  if (typeof call !== "function") {
    throw new Error(`unknown Bot API method ${method}`);
  }
  if (PAYLOADLESS_METHODS.has(method)) {
    if (Object.keys(params).length > 0) {
      throw new Error(`Bot API method ${method} takes no parameters`);
    }
    return call.call(api.raw);
  }
  return call.call(api.raw, params);
}

/**
 * grammY client options for a bot's environment and Bot API root: calls go to
 * `<apiRoot>/bot<token>/<method>`, and on the test server `/test/` follows the
 * token (grammY builds that itself). A tenant's root is its router's
 * (`telegram.api-root`, docs/design/tenants.md), with its key for the token.
 */
export function clientOptions(
  environment: BotEnvironment,
  customFetch?: typeof fetch,
  apiRoot: string = DEFAULT_API_ROOT,
): { client: { environment: "prod" | "test"; apiRoot: string; fetch?: typeof fetch } } {
  return {
    client: {
      environment: environment === "test" ? "test" : "prod",
      apiRoot,
      // biome-ignore lint/suspicious/noExplicitAny: grammY types its fetch as node-fetch's; ours is the global one.
      ...(customFetch !== undefined && { fetch: customFetch as any }),
    },
  };
}

/**
 * Where a file is downloaded from, `<apiRoot>/file/bot<token>/<path>`; it holds
 * the token, so it never goes into an error or a log line. On the test server,
 * file paths get the same `test/` prefix as methods.
 */
export function fileDownloadUrl(
  token: string,
  filePath: string,
  environment: BotEnvironment,
  apiRoot: string = DEFAULT_API_ROOT,
): string {
  const prefix = environment === "test" ? "test/" : "";
  return `${apiRoot}/file/bot${token}/${prefix}${filePath}`;
}

/**
 * Replaces each `{ localFile: path }` (and `{ localBytes: bytes }`, a file held in memory) in a
 * Bot API payload with an InputFile, at any depth.
 */
export function withInputFiles(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withInputFiles);
  }
  if (value !== null && typeof value === "object" && !(value instanceof InputFile)) {
    const map = value as Record<string, unknown>;
    const keys = Object.keys(map);
    if (keys.length === 1 && keys[0] === "localFile" && typeof map.localFile === "string") {
      return new InputFile(map.localFile);
    }
    if (keys.length === 1 && keys[0] === "localBytes" && map.localBytes instanceof Uint8Array) {
      return new InputFile(map.localBytes);
    }
    return Object.fromEntries(keys.map((key) => [key, withInputFiles(map[key])]));
  }
  return value;
}

/**
 * reply_parameters for a media send: the message may be in another topic of
 * the same forum (Bot API 7.0 lets replies cross topics); a reply to a message
 * that is gone goes out as a plain message. Ephemeral sends reply their own way.
 */
function replyParams(options: SendMediaOptions): {
  reply_parameters?: { message_id: number; allow_sending_without_reply: true };
} {
  if (options.replyTo === undefined || options.ephemeral !== undefined) {
    return {};
  }
  return { reply_parameters: { message_id: options.replyTo, allow_sending_without_reply: true } };
}
