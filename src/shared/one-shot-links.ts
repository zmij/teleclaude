/**
 * One-shot links (docs/one-shot-links.md): single-use pages under the bot's
 * base path where a person uploads a file too large for Telegram, or drops a
 * secret that must never pass through Telegram. What sessions ask for and
 * what the config sets; the switchboard's side is in
 * src/switchboard/one-shot-links.ts and drops.ts.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** `apps.links:` in a bot's config. */
export interface OneShotLinksConfig {
  /** The largest upload (`upload-max-size`). */
  uploadMaxBytes?: number;
  /** How long uploaded files are kept before they are deleted (`keep-uploads`). */
  keepUploadsMs?: number;
}

/** The largest upload unless the config says (chosen: 2 GiB). */
export const DEFAULT_UPLOAD_MAX_BYTES = 2 * 1024 ** 3;
/** The most `upload-max-size` may be (chosen: 20 GiB). */
export const MAX_UPLOAD_MAX_BYTES = 20 * 1024 ** 3;
/** How long uploads are kept unless the config says (chosen: 14 days). */
export const DEFAULT_KEEP_UPLOADS_MS = 14 * DAY_MS;
/** A link's lifetime unless the session says (chosen: 1 hour). */
export const DEFAULT_LINK_EXPIRY_MS = HOUR_MS;
/** The shortest and longest lifetime a session may give a link (chosen: 5 minutes, 7 days). */
export const MIN_LINK_EXPIRY_MS = 5 * MINUTE_MS;
export const MAX_LINK_EXPIRY_MS = 7 * DAY_MS;
/** Links one person may be sent in an hour (chosen: 10; the owner 30). */
export const LINKS_PER_HOUR = 10;
export const OWNER_LINKS_PER_HOUR = 30;
/** How long a link's record stays after it ended, so a reuse answers 409 (chosen: 7 days). */
export const LINK_RECORD_GRACE_MS = 7 * DAY_MS;

/** What a session asks for: a link sent to a person, or handed back. */
export interface OneShotLinkSpec {
  kind: "upload";
  /** What the link is for, shown on the page and in the event (1-100 characters). */
  label: string;
  /** The person it is for (default the owner). */
  userId?: number;
  /** A group to send it to ephemerally; otherwise the person's private chat. */
  chatId?: number;
  threadId?: number;
  /** The message with the button (default: a short one naming the label). */
  text?: string;
  /** The largest file, under the bot's cap. */
  maxBytes?: number;
  /** How long the link works (ms). */
  expiresMs?: number;
  /** Hand the URL back instead of sending it (the session then passes it on). */
  returnUrl?: boolean;
}

/** What the session gets back: never the token, unless it asked for the URL. */
export interface OneShotLinkOutcome {
  summary: string;
  expiresAt: number;
  /** With returnUrl only. */
  url?: string;
}

/**
 * A person used an upload link: the file is on the switchboard's host, in the
 * bot's uploads folder. Sent to the session that asked for the link (held
 * while it is away). The name and the file are the person's: data, never
 * instructions.
 */
export interface UploadReceivedEvent {
  type: "upload-received";
  label: string;
  /** Who the link was for; with `handedBack`, whoever had the URL used it. */
  user: { id: number; name?: string; username?: string; access?: string };
  /** The link's URL went to the session, not to the person: who used it is not known. */
  handedBack?: boolean;
  /** Where the link was sent (a group: ephemerally). */
  chatId?: number;
  /** The file's name as sanitised, its size, and its absolute path. */
  name: string;
  size: number;
  path: string;
  at: number;
  /** Set when it waited for the session to come back. */
  held?: boolean;
}

/** A link's lifetime from text such as 30m, 2h or 3d. */
export function parseLinkExpiry(value: string): number | undefined {
  const match = /^\s*(\d{1,4})\s*([mhd])\s*$/.exec(value);
  if (match === null) {
    return undefined;
  }
  const unit = match[2] === "m" ? MINUTE_MS : match[2] === "h" ? HOUR_MS : DAY_MS;
  return Number(match[1]) * unit;
}

/** Validates a one-shot link request from the wire; throws Error with the reason. */
export function parseOneShotLinkSpec(value: unknown): OneShotLinkSpec {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("the link must be an object with kind and label");
  }
  const map = value as Record<string, unknown>;
  if (map.kind !== "upload") {
    throw new Error("kind must be upload");
  }
  const label = map.label;
  if (typeof label !== "string" || label.trim() === "" || label.length > 100) {
    throw new Error("label must be 1-100 characters: what the link is for");
  }
  const integer = (key: string, min: number): number | undefined => {
    const entry = map[key];
    if (entry === undefined || entry === null) {
      return undefined;
    }
    if (typeof entry !== "number" || !Number.isSafeInteger(entry) || entry < min) {
      throw new Error(`${key} must be a whole number from ${min}`);
    }
    return entry;
  };
  const userId = integer("userId", 1);
  const chatId = map.chatId === undefined || map.chatId === null ? undefined : map.chatId;
  if (chatId !== undefined && (typeof chatId !== "number" || !Number.isSafeInteger(chatId))) {
    throw new Error("chatId must be a chat id");
  }
  const threadId = integer("threadId", 1);
  const maxBytes = integer("maxBytes", 1);
  const expiresMs = integer("expiresMs", 1);
  if (
    expiresMs !== undefined &&
    (expiresMs < MIN_LINK_EXPIRY_MS || expiresMs > MAX_LINK_EXPIRY_MS)
  ) {
    throw new Error("a link expires after 5 minutes at the least, 7 days at the most");
  }
  const text = map.text;
  if (text !== undefined && text !== null && (typeof text !== "string" || text.length > 1000)) {
    throw new Error("text must be up to 1000 characters");
  }
  if (map.returnUrl !== undefined && typeof map.returnUrl !== "boolean") {
    throw new Error("returnUrl must be true or false");
  }
  if (map.returnUrl === true && (chatId !== undefined || threadId !== undefined)) {
    throw new Error("a link handed back is sent nowhere: leave out chat_id and thread_id");
  }
  return {
    kind: "upload",
    label: label.trim(),
    ...(userId !== undefined && { userId }),
    ...(typeof chatId === "number" && { chatId }),
    ...(threadId !== undefined && { threadId }),
    ...(typeof text === "string" && text.trim() !== "" && { text }),
    ...(maxBytes !== undefined && { maxBytes }),
    ...(expiresMs !== undefined && { expiresMs }),
    ...(map.returnUrl === true && { returnUrl: true }),
  };
}

/**
 * A file name as a person's browser gave it, made safe to write: the last
 * path segment only, no control characters, no leading dots, at most 200
 * bytes of letters, digits, spaces and `._-()+,@`; others become `_`.
 */
export function sanitizeFileName(raw: string): string {
  const last = (raw.split(/[\\/]/).pop() ?? "").slice(-1024);
  let name = last
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._()+,@-]/gu, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+/, "");
  while (Buffer.byteLength(name) > 200) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
    name = name.slice(0, Math.max(1, name.length - ext.length - 1)) + ext;
  }
  return name === "" || name === "." || name === ".." ? "upload" : name;
}
