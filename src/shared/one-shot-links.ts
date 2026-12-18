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
  /** Folders a secret link may write into, besides the bot's secrets folder (`secret-folders`). */
  secretFolders?: string[];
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
/** The largest secret a secret link takes, typed or as a file (chosen: 64 KiB). */
export const SECRET_MAX_BYTES = 64 * 1024;
/** A secret link's lifetime unless the session says (chosen: 30 minutes); at most a day. */
export const DEFAULT_SECRET_EXPIRY_MS = 30 * MINUTE_MS;
export const MAX_SECRET_EXPIRY_MS = DAY_MS;

/** A secret's file name in the bot's secrets folder: a-z, A-Z, 0-9, `.`, `_`, `-`; no leading dot. */
export const SECRET_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;

/** What a session asks for: a link sent to a person, or handed back. */
export interface OneShotLinkSpec {
  /** An upload page, or a secret drop (a masked field, or a small key file). */
  kind: "upload" | "secret";
  /** What the link is for, shown on the page and in the event (1-100 characters). */
  label: string;
  /** The person it is for (default the owner). */
  userId?: number;
  /** A group to send it to ephemerally; otherwise the person's private chat. */
  chatId?: number;
  threadId?: number;
  /** The message with the button (default: a short one naming the label). */
  text?: string;
  /** Uploads: the largest file, under the bot's cap. */
  maxBytes?: number;
  /**
   * Secrets: where the value is written. A plain name is a file in the bot's
   * secrets folder; an absolute path must be inside one of `secret-folders`.
   * Default: a new name in the secrets folder, from the label.
   */
  target?: string;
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

/**
 * A person used a secret link: the value is in a 0600 file at `path`. The
 * session never gets the value: not here, not in any reply or log. It uses
 * the secret by path (a config's `*-file` key, a script reading the file).
 */
export interface SecretReceivedEvent {
  type: "secret-received";
  label: string;
  user: { id: number; name?: string; username?: string; access?: string };
  handedBack?: boolean;
  chatId?: number;
  /** The file holding it. */
  path: string;
  /** Whether it replaced a file that was there. */
  replaced?: boolean;
  at: number;
  held?: boolean;
}

/** An event a one-shot link's use sends its session. */
export type OneShotLinkEvent = UploadReceivedEvent | SecretReceivedEvent;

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
  if (map.kind !== "upload" && map.kind !== "secret") {
    throw new Error("kind must be upload or secret");
  }
  const kind = map.kind;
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
  const longest = kind === "secret" ? MAX_SECRET_EXPIRY_MS : MAX_LINK_EXPIRY_MS;
  if (expiresMs !== undefined && (expiresMs < MIN_LINK_EXPIRY_MS || expiresMs > longest)) {
    throw new Error(
      `a${kind === "secret" ? " secret" : "n upload"} link expires after 5 minutes at the least, ${kind === "secret" ? "a day" : "7 days"} at the most`,
    );
  }
  if (kind === "secret" && maxBytes !== undefined) {
    throw new Error("max_size is for upload links; a secret is at most 64 KiB");
  }
  const target = map.target;
  if (target !== undefined && target !== null) {
    if (kind !== "secret") {
      throw new Error("target is for secret links");
    }
    if (typeof target !== "string" || !targetShapeOk(target)) {
      throw new Error(
        "target must be a name for the bot's secrets folder (letters, digits, ., _, -) or an absolute path in one of the bot's apps.links.secret-folders",
      );
    }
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
    kind,
    label: label.trim(),
    ...(userId !== undefined && { userId }),
    ...(typeof chatId === "number" && { chatId }),
    ...(threadId !== undefined && { threadId }),
    ...(typeof text === "string" && text.trim() !== "" && { text }),
    ...(maxBytes !== undefined && { maxBytes }),
    ...(expiresMs !== undefined && { expiresMs }),
    ...(map.returnUrl === true && { returnUrl: true }),
    ...(typeof target === "string" && { target }),
  };
}

/** A target's shape: a plain name, or an absolute path of plain segments (checked again on disk). */
function targetShapeOk(target: string): boolean {
  if (target.length > 1024) {
    return false;
  }
  if (!target.startsWith("/")) {
    return SECRET_NAME.test(target);
  }
  const parts = target.split("/").slice(1);
  return (
    parts.length > 0 &&
    parts.every((part) => part !== "" && part !== "." && part !== ".." && !part.includes("\0"))
  );
}

/** A file name for a secret from its label: lower-case letters, digits and -. */
export function secretNameFrom(label: string): string {
  const slug = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug === "" ? "secret" : slug;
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
