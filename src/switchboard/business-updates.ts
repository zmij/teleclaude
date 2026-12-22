/**
 * Telegram's business updates (Bot API "Business Accounts", the bot connected
 * to a user's account through Chat Automation), parsed at the boundary.
 * Everything in them is untrusted: names, usernames and texts are people's.
 */

import { messageKind } from "../shared/exclude.js";
import { type MediaKind, mediaOf, type TgMedia } from "./media.js";

export interface BusinessConnectionUpdate {
  id: string;
  user: { id: number; name?: string; username?: string };
  userChatId?: number;
  /** When Telegram says the connection was made (ms since epoch). */
  date: number;
  enabled: boolean;
  /** The rights that are on, by Telegram's names (`can_reply`, `can_read_messages`, …). */
  rights: string[];
}

export interface BusinessMessageUpdate {
  connectionId: string;
  chat: { id: number; type: string; name?: string; username?: string };
  messageId: number;
  /** Send time (ms since epoch). */
  date: number;
  /** Edit time, on an edit (ms since epoch). */
  editDate?: number;
  from?: { id: number; bot: boolean; name?: string; username?: string; premium?: boolean };
  /** The bot that sent it on the account's behalf (`sender_business_bot`), by id. */
  senderBusinessBot?: number;
  text?: string;
  /** What it is: text, photo, voice, … (the first content field it has). */
  kind: string;
  /** It was forwarded: someone else's words (its edits are recorded, never passed on). */
  forwarded?: boolean;
  /** Where a forwarded message came from (`forward_origin`'s type), for the spam filter's signals. */
  forwardOrigin?: "user" | "hidden_user" | "chat" | "channel";
  /** Sent through an inline bot (`via_bot`). */
  viaBot?: boolean;
  /** The text's or caption's entities (offsets in UTF-16 units), for the spam filter's signals. */
  entities?: BusinessEntity[];
  /** A voice or video note's file, kept to transcribe it later (docs/transcription.md). */
  note?: BusinessNoteFile;
  /**
   * Any other file (a photo's largest size, a document, a video, ...), kept for the secretary
   * role's download (docs/secretary.md#files).
   */
  file?: BusinessMediaFile;
}

/** A business message's file, as Telegram describes it. */
export interface BusinessMediaFile {
  kind: MediaKind;
  fileId: string;
  fileUniqueId: string;
  /** Bytes. */
  size?: number;
  mime?: string;
  /** Seconds. */
  duration?: number;
}

/** An entity of a business message's text, as far as the spam filter's signals read it. */
export interface BusinessEntity {
  type: string;
  offset: number;
  length: number;
  url?: string;
}

/** The entities of a message's text or caption that can be read; undefined when none. */
function entitiesOf(r: Record<string, unknown>): BusinessEntity[] | undefined {
  const raw = Array.isArray(r.entities)
    ? r.entities
    : Array.isArray(r.caption_entities)
      ? r.caption_entities
      : undefined;
  if (raw === undefined) {
    return undefined;
  }
  const out: BusinessEntity[] = [];
  for (const item of raw) {
    const entity = record(item);
    if (
      entity === undefined ||
      typeof entity.type !== "string" ||
      !isCount(entity.offset) ||
      !isCount(entity.length)
    ) {
      continue;
    }
    const url = str(entity.url);
    out.push({
      type: entity.type,
      offset: entity.offset,
      length: entity.length,
      ...(url !== undefined && { url }),
    });
  }
  return out.length === 0 ? undefined : out;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

const FORWARD_ORIGINS = new Set(["user", "hidden_user", "chat", "channel"]);

/** A business voice or video note's file, as Telegram describes it. */
export interface BusinessNoteFile {
  kind: "voice" | "video_note";
  fileId: string;
  fileUniqueId: string;
  /** Bytes. */
  size?: number;
  mime?: string;
  /** Seconds. */
  duration?: number;
}

export type BusinessUpdate =
  | { kind: "connection"; connection: BusinessConnectionUpdate }
  | { kind: "message"; edited: boolean; message: BusinessMessageUpdate }
  | { kind: "deleted"; connectionId: string; chatId: number; messageIds: number[] };

/** The business update types, as `allowed_updates` names them. */
export const BUSINESS_UPDATE_TYPES = [
  "business_connection",
  "business_message",
  "edited_business_message",
  "deleted_business_messages",
] as const;

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function personName(raw: Record<string, unknown>): string | undefined {
  const name = [str(raw.first_name), str(raw.last_name)].filter(Boolean).join(" ");
  return name === "" ? str(raw.title) : name;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** A voice or video note's file in a message; undefined when it has none, or it can't be read. */
function noteFileOf(r: Record<string, unknown>, kind: string): BusinessNoteFile | undefined {
  if (kind !== "voice" && kind !== "video_note") {
    return undefined;
  }
  const file = record(r[kind]);
  const fileId = str(file?.file_id);
  const fileUniqueId = str(file?.file_unique_id);
  if (file === undefined || fileId === undefined || fileUniqueId === undefined) {
    return undefined;
  }
  const mime = str(file.mime_type);
  return {
    kind,
    fileId,
    fileUniqueId,
    ...(isId(file.file_size) && file.file_size >= 0 && { size: file.file_size }),
    ...(mime !== undefined && { mime }),
    ...(isId(file.duration) && file.duration >= 0 && { duration: file.duration }),
  };
}

/**
 * A message's file other than a voice or video note (the largest size of a photo); undefined when
 * it has none, or it can't be read.
 */
function mediaFileOf(r: Record<string, unknown>): BusinessMediaFile | undefined {
  // mediaOf reads Telegram's shape; what it found is checked here before it is kept.
  const photo = r.photo;
  if (photo !== undefined && !(Array.isArray(photo) && photo.every((size) => record(size)))) {
    return undefined;
  }
  const media = mediaOf(r as TgMedia);
  if (
    media === undefined ||
    media.kind === "voice" ||
    media.kind === "video_note" ||
    typeof media.fileId !== "string" ||
    media.fileId === "" ||
    typeof media.fileUniqueId !== "string" ||
    media.fileUniqueId === ""
  ) {
    return undefined;
  }
  const mime = typeof media.mime === "string" && media.mime !== "" ? media.mime : undefined;
  return {
    kind: media.kind,
    fileId: media.fileId,
    fileUniqueId: media.fileUniqueId,
    ...(isId(media.size) && media.size >= 0 && { size: media.size }),
    ...(mime !== undefined && { mime: mime.slice(0, 200) }),
    ...(isId(media.duration) && media.duration >= 0 && { duration: media.duration }),
  };
}

/** A business_connection object; undefined when it can't be read. */
export function parseBusinessConnection(raw: unknown): BusinessConnectionUpdate | undefined {
  const r = record(raw);
  const user = record(r?.user);
  if (r === undefined || user === undefined) {
    return undefined;
  }
  const id = str(r.id);
  if (id === undefined || !isId(user.id) || !isId(r.date) || typeof r.is_enabled !== "boolean") {
    return undefined;
  }
  const rights = new Set<string>();
  const granted = record(r.rights);
  for (const [key, value] of Object.entries(granted ?? {})) {
    if (value === true && /^[a-z_]{1,64}$/.test(key)) {
      rights.add(key);
    }
  }
  // Before Bot API 9.0 the connection said only whether it may reply.
  if (r.can_reply === true) {
    rights.add("can_reply");
  }
  const name = personName(user);
  const username = str(user.username);
  return {
    id,
    user: { id: user.id, ...(name !== undefined && { name }), ...(username && { username }) },
    ...(isId(r.user_chat_id) && { userChatId: r.user_chat_id }),
    date: r.date * 1000,
    enabled: r.is_enabled,
    rights: [...rights].sort(),
  };
}

/** A business message (or an edit of one); undefined when it can't be read. */
export function parseBusinessMessage(raw: unknown): BusinessMessageUpdate | undefined {
  const r = record(raw);
  const chat = record(r?.chat);
  if (r === undefined || chat === undefined) {
    return undefined;
  }
  const connectionId = str(r.business_connection_id);
  if (
    connectionId === undefined ||
    !isId(chat.id) ||
    typeof chat.type !== "string" ||
    !isId(r.message_id) ||
    !isId(r.date)
  ) {
    return undefined;
  }
  const from = record(r.from);
  const fromName = from === undefined ? undefined : personName(from);
  const fromUsername = str(from?.username);
  const chatName = personName(chat);
  const chatUsername = str(chat.username);
  const sender = record(r.sender_business_bot);
  const text = str(r.text) ?? str(r.caption);
  const kind = messageKind(r);
  const note = noteFileOf(r, kind);
  const entities = entitiesOf(r);
  const origin = record(r.forward_origin)?.type;
  const file = note === undefined ? mediaFileOf(r) : undefined;
  return {
    connectionId,
    chat: {
      id: chat.id,
      type: chat.type,
      ...(chatName !== undefined && { name: chatName }),
      ...(chatUsername !== undefined && { username: chatUsername }),
    },
    messageId: r.message_id,
    date: r.date * 1000,
    ...(isId(r.edit_date) && { editDate: r.edit_date * 1000 }),
    ...(from !== undefined &&
      isId(from.id) && {
        from: {
          id: from.id,
          bot: from.is_bot === true,
          ...(fromName !== undefined && { name: fromName }),
          ...(fromUsername !== undefined && { username: fromUsername }),
          ...(from.is_premium === true && { premium: true }),
        },
      }),
    ...(sender !== undefined && isId(sender.id) && { senderBusinessBot: sender.id }),
    ...(text !== undefined && { text }),
    kind,
    ...(r.forward_origin !== undefined && { forwarded: true }),
    ...(typeof origin === "string" &&
      FORWARD_ORIGINS.has(origin) && {
        forwardOrigin: origin as NonNullable<BusinessMessageUpdate["forwardOrigin"]>,
      }),
    ...(r.via_bot !== undefined && r.via_bot !== null && { viaBot: true }),
    ...(entities !== undefined && { entities }),
    ...(note !== undefined && { note }),
    ...(file !== undefined && { file }),
  };
}

/**
 * The business update an update carries: undefined when it carries none,
 * `"invalid"` when it carries one that can't be read.
 */
export function businessUpdateOf(
  update: Record<string, unknown>,
): BusinessUpdate | "invalid" | undefined {
  if (update.business_connection !== undefined) {
    const connection = parseBusinessConnection(update.business_connection);
    return connection === undefined ? "invalid" : { kind: "connection", connection };
  }
  for (const [key, edited] of [
    ["business_message", false],
    ["edited_business_message", true],
  ] as const) {
    if (update[key] !== undefined) {
      const message = parseBusinessMessage(update[key]);
      return message === undefined ? "invalid" : { kind: "message", edited, message };
    }
  }
  if (update.deleted_business_messages !== undefined) {
    const r = record(update.deleted_business_messages);
    const chat = record(r?.chat);
    const connectionId = str(r?.business_connection_id);
    const ids = Array.isArray(r?.message_ids) ? r.message_ids.filter(isId) : undefined;
    if (connectionId === undefined || chat === undefined || !isId(chat.id) || ids === undefined) {
      return "invalid";
    }
    return { kind: "deleted", connectionId, chatId: chat.id, messageIds: ids };
  }
  return undefined;
}
