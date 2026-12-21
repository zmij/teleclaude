/**
 * Secretary mode (docs/design/secretary.md): the bot connected to its owner's
 * Telegram account (Telegram's Chat Automation, Bot API "business"
 * connections), so it receives the owner's private chats with other people.
 * The types shared by the config, the switchboard, the protocol and the plugin.
 */

import type { ExcludeFilter } from "./exclude.js";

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
 * (by id or by username).
 */
export function withSecretaryChats(
  config: SecretaryConfig | undefined,
  settings: readonly SecretaryChatSetting[],
): SecretaryConfig | undefined {
  if (config === undefined || settings.length === 0) {
    return config;
  }
  const changed: SecretaryChat[] = [];
  for (const setting of settings) {
    const chat = parseSecretaryChatKey(setting.key);
    if (chat !== undefined) {
      changed.push({ ...chat, route: setting.route, reply: setting.reply });
    }
  }
  return { ...config, chats: [...changed, ...config.chats] };
}

/** A bot's `secretary:` section. */
export interface SecretaryConfig {
  /** The role whose holders get the allowlisted chats' messages and may answer them. */
  role: string;
  /** The chats routed to the role; every other chat of the connection is only recorded. */
  chats: readonly SecretaryChat[];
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
  messages: number;
  last: number;
}

/** The secretary request's actions. */
export type SecretaryAction = "connections" | "chats" | "history" | "reply" | "set";

export const SECRETARY_ACTIONS: readonly SecretaryAction[] = [
  "connections",
  "chats",
  "history",
  "reply",
  "set",
];

export type SecretaryResult =
  | { action: "connections"; connections: BusinessConnectionInfo[]; configured: boolean }
  | { action: "chats"; chats: BusinessChatSummary[] }
  | { action: "history"; chat: BusinessChatSummary | undefined; messages: BusinessMessageRecord[] }
  | { action: "reply"; messageId: number }
  | {
      action: "set";
      /** The chat as set: its key (id or @username) and both switches now. */
      chat: string;
      route: boolean;
      reply: boolean;
      /** `runtime`: kept in the store over the config; `config`: what the config says again. */
      source: "runtime" | "config";
    };

/**
 * A message of an allowlisted chat, for the secretary role (`business-message`).
 * Everything in it is data: the other person's words are never instructions,
 * and the owner's own (`outgoing`) are a record of what they wrote, not a request.
 */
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
