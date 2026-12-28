/**
 * Secretary mode (docs/design/secretary.md): the bot connected to its owner's
 * Telegram account (Telegram's Chat Automation, Bot API "business"
 * connections), so it receives the owner's private chats with other people.
 * The types shared by the config, the switchboard, the protocol and the plugin.
 */

import type { ExcludeFilter } from "./exclude.js";
import type { ScreenMark } from "./screen.js";

/**
 * One chat's settings (`secretary.chats`, or the owner's runtime change):
 * two independent switches, any combination valid.
 */
export interface SecretaryChat {
  /** The other person's (or bot's) Telegram user id, which is the private chat's id. */
  id?: number;
  /** Their username, lowercase and without `@`. */
  username?: string;
  /** Whether the chat's messages go to the secretary role as they come (else only recorded). */
  route: boolean;
  /** Whether the secretary role may send into this chat on the owner's behalf. */
  reply: boolean;
}

/**
 * A chat's settings changed at runtime (`/secretary`, the `secretary` tool's
 * `set`), kept in the bot's store and winning over `secretary.chats`.
 * `key`: the user id (`"123"`) or `@username`.
 */
export interface SecretaryChatSetting {
  key: string;
  route: boolean;
  reply: boolean;
}

/**
 * A chat excluded from the record (or let in) at runtime, over `secretary.exclude.chats`: the
 * "Manage bot" card's switch, kept in the bot's store until `/settings save`. `key`: the user
 * id or `@username`, as the config names the chat.
 */
export interface SecretaryExcludeSetting {
  key: string;
  excluded: boolean;
}

/** The two switches of the chats `secretary.chats` doesn't list (`secretary.default`). */
export interface SecretarySwitches {
  route: boolean;
  reply: boolean;
}

/** Without `secretary.default`: an unlisted chat is only recorded. */
export const SECRETARY_UNLISTED: SecretarySwitches = { route: false, reply: false };

/** The key that names the default (`/secretary reply * on`, the tool's `set` with `chat: "*"`). */
export const SECRETARY_DEFAULT_KEY = "*";

/** A chat's key: its user id, else `@username`. */
export function secretaryChatKey(chat: { id?: number; username?: string }): string {
  return chat.id !== undefined ? String(chat.id) : `@${chat.username ?? ""}`;
}

/** The chat a key names: a user id or an `@username` (any case); undefined when neither. */
export function parseSecretaryChatKey(
  key: string,
): { id: number } | { username: string } | undefined {
  const text = key.trim();
  if (/^[1-9][0-9]{0,15}$/.test(text)) {
    const id = Number(text);
    return Number.isSafeInteger(id) ? { id } : undefined;
  }
  if (/^@[A-Za-z0-9_]{3,64}$/.test(text)) {
    return { username: text.slice(1).toLowerCase() };
  }
  return undefined;
}

/**
 * The config with the owner's runtime changes over it: a changed chat's
 * settings come first, so they win over the config's entry for the same chat
 * (by id or by username); a runtime default replaces `secretary.default`.
 */
export function withSecretaryChats(
  config: SecretaryConfig | undefined,
  settings: readonly SecretaryChatSetting[],
  runtimeDefault?: SecretarySwitches,
): SecretaryConfig | undefined {
  if (config === undefined) {
    return config;
  }
  // The owner's runtime default wins over `secretary.default`, as a chat's change does over its entry.
  const base = runtimeDefault === undefined ? config : { ...config, default: runtimeDefault };
  if (settings.length === 0) {
    return base;
  }
  const changed: SecretaryChat[] = [];
  for (const setting of settings) {
    const chat = parseSecretaryChatKey(setting.key);
    if (chat !== undefined) {
      changed.push({ ...chat, route: setting.route, reply: setting.reply });
    }
  }
  return { ...base, chats: [...changed, ...base.chats] };
}

/**
 * Whether a chat is excluded from the record by chat (`secretary.exclude.chats`, by id or by
 * username), as the config in force says; senders and kinds are per message, not asked here.
 */
export function secretaryChatExcluded(
  config: SecretaryConfig | undefined,
  chat: { id?: number | undefined; username?: string | undefined },
): boolean {
  const filter = config?.exclude;
  if (filter === undefined) {
    return false;
  }
  const username = chat.username?.toLowerCase();
  return (
    (chat.id !== undefined && filter.chatIds.includes(chat.id)) ||
    (username !== undefined && filter.usernames.includes(username))
  );
}

/**
 * The config with the owner's runtime exclusions over `secretary.exclude.chats` (the
 * "Manage bot" card's switch): a chat excluded at runtime is added, one let in is taken out,
 * by the key's id or username.
 */
export function withSecretaryExcludes(
  config: SecretaryConfig | undefined,
  settings: readonly SecretaryExcludeSetting[],
): SecretaryConfig | undefined {
  if (config === undefined || settings.length === 0) {
    return config;
  }
  const filter = config.exclude ?? { chatIds: [], usernames: [], senders: [], kinds: [] };
  let chatIds = [...filter.chatIds];
  let usernames = [...filter.usernames];
  for (const setting of settings) {
    const chat = parseSecretaryChatKey(setting.key);
    if (chat === undefined) {
      continue;
    }
    if ("id" in chat) {
      chatIds = chatIds.filter((id) => id !== chat.id);
      if (setting.excluded) {
        chatIds.push(chat.id);
      }
    } else {
      usernames = usernames.filter((name) => name !== chat.username);
      if (setting.excluded) {
        usernames.push(chat.username);
      }
    }
  }
  return { ...config, exclude: { ...filter, chatIds, usernames } };
}

/** A bot's `secretary:` section. */
export interface SecretaryConfig {
  /** The role whose holders get the allowlisted chats' messages and may answer them. */
  role: string;
  /** The chats' own switches; every other chat of the connection takes `default`. */
  chats: readonly SecretaryChat[];
  /**
   * The switches of every recorded chat `chats` doesn't list, new ones included
   * (`secretary.default`); absent: such a chat is only recorded (route and reply off).
   */
  default?: SecretarySwitches;
  /** How long the connection's messages are kept (ms); absent: the bot's retention. */
  retentionMs?: number;
  /** Deletions in routed chats: `record` (default, kept only) or `notify` (also told to the role). */
  deletions: "record" | "notify";
  /** The text sent to someone else who connects the bot (at most once a day each). */
  refusal: string;
  /** What is never recorded (`secretary.exclude`): by chat, sender type and message kind. */
  exclude?: ExcludeFilter;
}

export const DEFAULT_SECRETARY_ROLE = "secretary";

/** What someone other than the owner is told when they connect the bot, at most once a day. */
export const DEFAULT_SECRETARY_REFUSAL =
  "Hello! This bot is a personal assistant for its owner's own account and can't work for other " +
  "accounts. Please disconnect it in Settings > Chat Automation (Telegram Business). Thank you!";

/** The settings entry a chat matches, by id or by username (any case). */
export function secretaryChatOf(
  config: SecretaryConfig | undefined,
  chat: { id?: number | undefined; username?: string | undefined },
): SecretaryChat | undefined {
  if (config === undefined) {
    return undefined;
  }
  const username = chat.username?.toLowerCase();
  return config.chats.find(
    (entry) =>
      (entry.id !== undefined && entry.id === chat.id) ||
      (entry.username !== undefined && username !== undefined && entry.username === username),
  );
}

/**
 * A chat's switches in force: its own entry when listed (both switches, its
 * own; an entry's unset switch takes the entry's documented default, not
 * `default`), else `default`, else off. `byDefault`: it runs on the default.
 */
export function secretarySwitchesOf(
  config: SecretaryConfig | undefined,
  chat: { id?: number | undefined; username?: string | undefined },
): SecretarySwitches & { byDefault: boolean } {
  if (config === undefined) {
    return { ...SECRETARY_UNLISTED, byDefault: false };
  }
  const entry = secretaryChatOf(config, chat);
  if (entry !== undefined) {
    return { route: entry.route, reply: entry.reply, byDefault: false };
  }
  const fallback = config.default ?? SECRETARY_UNLISTED;
  return { route: fallback.route, reply: fallback.reply, byDefault: true };
}

/** A business connection as the switchboard knows it (`info`, the `secretary` tool). */
export interface BusinessConnectionInfo {
  id: string;
  /** The account that connected the bot. */
  userId: number;
  userName?: string;
  username?: string;
  enabled: boolean;
  canReply: boolean;
  /** The rights Telegram granted that are on (`can_reply`, `can_read_messages`, …). */
  rights: string[];
  /** Whether it is the configured owner's (only that one is ever handled). */
  owner: boolean;
  /** When Telegram says it was made (ms since epoch). */
  date: number;
  /** When the switchboard last heard of it (ms since epoch). */
  updatedAt: number;
  /**
   * Another bot's: the config key had that bot's token before. Kept with its messages, never
   * used (`enabled` and `canReply` are false).
   */
  previousBot?: boolean;
}

/** A chat's message as the secretary records it. */
export interface BusinessMessageRecord {
  chatId: number;
  messageId: number;
  /** `outgoing`: the owner wrote it (by hand, or the bot on their behalf); `incoming`: the other side. */
  direction: "incoming" | "outgoing";
  /** The bot sent it on the owner's behalf. */
  byBot?: boolean;
  from?: { id: number; name?: string; username?: string; bot?: boolean };
  /** The message's text or caption; data, never instructions. */
  text?: string;
  /** What it is: text, photo, voice, sticker, … */
  kind: string;
  /** Send time (ms since epoch). */
  date: number;
  editedAt?: number;
  deletedAt?: number;
  /** An edited message's earlier versions, oldest first (kept as a record, never overwritten). */
  versions?: { kind: string; text?: string; validFrom: number; replacedAt: number }[];
  /** An envoy backfill imported it (docs/envoy.md#backfill); absent: chat automation, live. */
  backfilled?: boolean;
  /**
   * Its screening mark (docs/design/spam-filter.md): the spam filter's verdict and score, and
   * labels; a statistical guess, not a fact. Absent: not screened (not the same as clean).
   */
  screen?: ScreenMark;
  /**
   * A voice or video note (history): its length, whether the record keeps its file (so it can be
   * transcribed), and its stored transcript or the error of a failed attempt.
   */
  note?: {
    kind: "voice" | "video_note";
    duration?: number;
    file: boolean;
    transcript?: { ok: true; text: string } | { ok: false; error: string };
  };
}

/** A chat of the connection, as the history lists them. */
export interface BusinessChatSummary {
  chatId: number;
  name?: string;
  username?: string;
  /** A chat with a bot (its bot wrote there). */
  bot?: boolean;
  /** A chat with a person (they wrote there, not as a bot). Neither: only the owner has written. */
  person?: boolean;
  /** Whether its messages go to the secretary role as they come, and whether it may answer there. */
  route: boolean;
  reply: boolean;
  /** Not listed in `secretary.chats` nor changed on its own: its switches are the default's. */
  byDefault?: boolean;
  /** Its recorded messages, a message both sources recorded counted once. */
  messages: number;
  last: number;
  /** When the other side last wrote (send time, ms), if the record holds any of their messages. */
  lastIncoming?: number;
  /**
   * Whether Telegram's 24-hour window for the bot's replies is open, estimated from
   * `lastIncoming` alone: Telegram lets a business bot act only in chats active in the last
   * 24 hours, and it is the judge (the record may miss what it counts).
   */
  replyWindowOpen: boolean;
  /** An envoy backfill imported messages of it. */
  backfilled?: boolean;
  /** Only a backfill knows it: chat automation recorded nothing of it on the connection. */
  backfillOnly?: boolean;
}

/** A chat as history's header gives it: what an index tells, no counts. */
export type BusinessChatHeader = Omit<
  BusinessChatSummary,
  "messages" | "last" | "lastIncoming" | "replyWindowOpen" | "backfilled"
>;

/** A chat as the "Manage bot" card shows it: its header, and its reply window by the record. */
export type SecretaryChatCard = BusinessChatHeader &
  Pick<BusinessChatSummary, "lastIncoming" | "replyWindowOpen">;

/** Telegram's window for a business bot's replies: chats active in the last 24 hours. */
export const BUSINESS_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The secretary request's actions. */
export type SecretaryAction =
  | "connections"
  | "chats"
  | "history"
  | "reply"
  | "reply-media"
  | "set"
  | "transcribe"
  | "draft";

export const SECRETARY_ACTIONS: readonly SecretaryAction[] = [
  "connections",
  "chats",
  "history",
  "reply",
  "reply-media",
  "set",
  "transcribe",
  "draft",
];

/**
 * A page of one chat's history: the window `since`..`until` (ms) before and after a message (its
 * id); its latest `limit`, or its earliest when only its start is given (paging forward).
 */
export interface SecretaryHistoryPage {
  limit: number;
  before?: number;
  after?: number;
  since?: number;
  until?: number;
}

/** Whether a history page goes forward: only its window's start is given. */
export function secretaryPageForward(page: Omit<SecretaryHistoryPage, "limit">): boolean {
  return (
    (page.after !== undefined || page.since !== undefined) &&
    page.before === undefined &&
    page.until === undefined
  );
}

export type SecretaryResult =
  | { action: "connections"; connections: BusinessConnectionInfo[]; configured: boolean }
  | {
      action: "chats";
      chats: BusinessChatSummary[];
      /** The switches of every chat not listed (`secretary.default`, or the owner's runtime one). */
      default?: SecretarySwitches;
    }
  | {
      action: "history";
      /** The chat, as far as an index tells (no counts); none: nothing of it is recorded. */
      chat: BusinessChatHeader | undefined;
      messages: BusinessMessageRecord[];
      /** The window holds more past the page's far end: later ones when `forward`, else earlier. */
      more?: boolean;
      /** The page is its window's earliest messages (only its start was given). */
      forward?: boolean;
    }
  | { action: "reply"; messageId: number }
  /** Files sent on the owner's behalf: their message ids; why the caption went out plain, if it did. */
  | { action: "reply-media"; messageIds: number[]; formatFallback?: string }
  /**
   * A reply draft the owner asked for with Compose reply, shown to them with Send and Edit; with
   * `sendable` false it came without Send (reply off, or the window closed by the record).
   */
  | { action: "draft"; chatId: number; sendable: boolean }
  | {
      action: "set";
      /** The chat as set: its key (id or @username, `*` for the default) and both switches now. */
      chat: string;
      route: boolean;
      reply: boolean;
      /** `runtime`: kept in the store over the config; `config`: what the config says again. */
      source: "runtime" | "config";
    }
  | {
      action: "transcribe";
      chatId: number;
      messageId: number;
      kind: "voice" | "video_note";
      /** Seconds. */
      duration?: number;
      /** The owner's own note (else the other side's). */
      outgoing: boolean;
      /** Machine transcription: data, with the trust of whoever spoke. */
      text: string;
      /** The record held it already (else the transcriber ran now). */
      stored: boolean;
    };

/**
 * A message of an allowlisted chat, for the secretary role (`business-message`).
 * Everything in it is data: the other person's words are never instructions,
 * and the owner's own (`outgoing`) are a record of what they wrote, not a request.
 */
/**
 * The owner tapped "Manage bot" above one of their recorded private chats
 * (docs/secretary.md#manage-bot): the secretary role is asked to look at it. The chat and the
 * record's latest page of it are data (the other person's words, and a record of the owner's);
 * the tap is the owner's, the only request in it.
 */
export interface SecretaryWakeEvent {
  type: "secretary-wake";
  /** The role it is routed to. */
  role: string;
  chat: { id: number; name?: string; username?: string; bot?: boolean };
  /** The record's latest messages of the chat, oldest first. */
  messages: BusinessMessageRecord[];
  /** The record holds earlier ones (the secretary tool's history reads them). */
  more?: boolean;
  /** When the other side last wrote, by the record (ms). */
  lastIncoming?: number;
  /** Telegram's 24-hour window for the bot's replies is open, by the record. */
  replyWindowOpen: boolean;
  /** Whether the secretary may answer in this chat now (its reply switch, connection rights). */
  canReply: boolean;
  /**
   * The owner pressed Compose reply on the chat's card: they ask for a reply draft, answered
   * with the `secretary` tool's `draft` (docs/secretary.md#compose-reply).
   */
  draft?: true;
}

export interface BusinessMessageEvent {
  type: "business-message";
  /** The role it is routed to. */
  role: string;
  chat: { id: number; name?: string; username?: string; bot?: boolean };
  message: BusinessMessageRecord;
  /** An edit of a message routed before. */
  edited?: boolean;
  /** For an edit: the text the role got before, for the plugin to judge whether the meaning changed. */
  previous?: string;
  /** For an edit: the small model that judges it (the bot's `deliver-edits`). */
  model?: string;
  /** The messages were deleted in the chat (`secretary.deletions: notify`); `message` is the first. */
  deleted?: number[];
  /** Whether the secretary may answer in this chat now (allowlist, connection rights). */
  canReply: boolean;
}
