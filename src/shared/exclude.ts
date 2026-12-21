/**
 * Hard excludes (docs/knowledge.md#excludes): what the owner never wants kept,
 * by chat, by sender type and by message kind. Deterministic: no model judges
 * them. The same shape serves the knowledge extension (`extensions.knowledge.exclude`:
 * never extracted, live or by a backfill) and secretary mode (`secretary.exclude`:
 * never recorded). They apply from when they are set; nothing already kept is
 * deleted.
 *
 * ```yaml
 * exclude:
 *   chats: [-1001234567890, "@someone"]
 *   senders: [bots]
 *   kinds: [sticker, voice]
 * ```
 */

/**
 * The kinds of Telegram message, in the order a message's kind is named by
 * (its first content field that is there); `other` for anything else.
 */
export const MESSAGE_KINDS = [
  "text",
  "photo",
  "video",
  "voice",
  "video_note",
  "audio",
  "document",
  "animation",
  "sticker",
  "location",
  "venue",
  "contact",
  "poll",
  "dice",
  "story",
  "checklist",
  "gift",
] as const;

/** The kind of a raw Telegram message: its first content field, else `other`. */
export function messageKind(raw: Record<string, unknown>): string {
  return MESSAGE_KINDS.find((key) => raw[key] !== undefined) ?? "other";
}

/** The sender types an exclude names. */
export const EXCLUDE_SENDERS = ["bots"] as const;
export type ExcludeSender = (typeof EXCLUDE_SENDERS)[number];

export interface ExcludeFilter {
  /** Chats by id. */
  chatIds: readonly number[];
  /** Chats by username (lowercase, without `@`). */
  usernames: readonly string[];
  senders: readonly ExcludeSender[];
  kinds: readonly string[];
}

/** What a filter looks at in a message. */
export interface ExcludeSubject {
  chatId: number;
  /** The chat's username, where known. */
  chatUsername?: string | undefined;
  /** The sender is a bot (not the bot itself writing for a session). */
  fromBot?: boolean | undefined;
  /** The message's kind (MESSAGE_KINDS, or other); absent: not known. */
  kind?: string | undefined;
}

const KEYS = ["chats", "senders", "kinds"];

function isMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function list(value: unknown, where: string, what: string): unknown[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${where} must be a list of ${what}`);
  }
  return value;
}

/** Parses an `exclude:` section; a throw names what is wrong. */
export function parseExclude(value: unknown, where: string): ExcludeFilter | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isMap(value)) {
    throw new Error(`${where} must be a map with chats, senders and kinds`);
  }
  for (const key of Object.keys(value)) {
    if (!KEYS.includes(key)) {
      throw new Error(`${where}.${key} is not a key here (known: ${KEYS.join(", ")})`);
    }
  }
  const chatIds: number[] = [];
  const usernames: string[] = [];
  for (const [index, chat] of list(
    value.chats,
    `${where}.chats`,
    "chat ids and @usernames",
  ).entries()) {
    if (typeof chat === "number" && Number.isSafeInteger(chat) && chat !== 0) {
      chatIds.push(chat);
    } else if (typeof chat === "string" && /^@[A-Za-z0-9_]{3,64}$/.test(chat)) {
      usernames.push(chat.slice(1).toLowerCase());
    } else {
      throw new Error(`${where}.chats[${index}]: a chat is a chat id or an @username`);
    }
  }
  const senders = list(value.senders, `${where}.senders`, EXCLUDE_SENDERS.join(", "));
  for (const sender of senders) {
    if (!(EXCLUDE_SENDERS as readonly unknown[]).includes(sender)) {
      throw new Error(
        `${where}.senders: ${String(sender)} is not one of ${EXCLUDE_SENDERS.join(", ")}`,
      );
    }
  }
  const known: readonly string[] = [...MESSAGE_KINDS, "other"];
  const kinds = list(value.kinds, `${where}.kinds`, "message kinds");
  for (const kind of kinds) {
    if (typeof kind !== "string" || !known.includes(kind)) {
      throw new Error(
        `${where}.kinds: ${String(kind)} is not a message kind (${known.join(", ")})`,
      );
    }
  }
  return {
    chatIds,
    usernames,
    senders: senders as ExcludeSender[],
    kinds: kinds as string[],
  };
}

/** Whether a filter excludes a message; why, for the logs (never its content). */
export function excludedBy(
  filter: ExcludeFilter | undefined,
  subject: ExcludeSubject,
): "chat" | "sender" | "kind" | undefined {
  if (filter === undefined) {
    return undefined;
  }
  const username = subject.chatUsername?.toLowerCase();
  if (
    filter.chatIds.includes(subject.chatId) ||
    (username !== undefined && filter.usernames.includes(username))
  ) {
    return "chat";
  }
  if (subject.fromBot === true && filter.senders.includes("bots")) {
    return "sender";
  }
  if (subject.kind !== undefined && filter.kinds.includes(subject.kind)) {
    return "kind";
  }
  return undefined;
}
