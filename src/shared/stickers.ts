/**
 * Stickers (#163): making sticker files from pictures and managing the
 * bot's sticker sets. These are the actions and outcomes the switchboard's
 * StickerService runs (src/switchboard/stickers.ts), for sessions now and for
 * code commands (#165) and app routes later. Pure: types and validation.
 */

/** Where a picture comes from: a local file, or a stored message's media. */
export type StickerSource = { path: string } | { messageId: number; chatId?: number };

/** Optional clean-up before a picture becomes a sticker. */
export interface StickerCleanup {
  /** Crop away transparent margins (after the cut-out). Default true when cutout is set. */
  trim?: boolean;
  /** Make the plain background (the edges' colour) transparent; tolerance 0-255, default 40. */
  cutout?: boolean | { tolerance?: number };
  /** A white outline of this many pixels (0-32) around the shape, in the 512 px result's scale. */
  outline?: number;
}

/** One sticker for a set. */
export interface StickerInput {
  source: StickerSource;
  /** 1-20 emoji the sticker stands for; default ["🙂"]. */
  emoji?: string[];
  /** Up to 20 search keywords, 64 characters in all. */
  keywords?: string[];
}

/**
 * A set's kind: `regular` stickers (512 px), or `custom_emoji` (100×100),
 * which also serve as button icons and custom emoji in text.
 */
export type StickerSetType = "regular" | "custom_emoji";

export const STICKER_SET_TYPES: readonly StickerSetType[] = ["regular", "custom_emoji"];

export const PACK_OPS = [
  "create",
  "add",
  "remove",
  "move",
  "replace",
  "emoji",
  "keywords",
  "title",
  "thumbnail",
  "delete",
  "list",
  "info",
  "send",
] as const;
export type PackOp = (typeof PACK_OPS)[number];

export type StickersAction =
  | {
      kind: "create";
      source: StickerSource;
      /** Absolute directory the file is written to (under a generated name). */
      dir: string;
      cleanup?: StickerCleanup;
    }
  | { kind: "pack"; op: "list" }
  | {
      kind: "pack";
      op: "create";
      name: string;
      title: string;
      stickers: StickerInput[];
      userId?: number;
      /** Default regular. */
      type?: StickerSetType;
    }
  | { kind: "pack"; op: "add"; name: string; sticker: StickerInput }
  | { kind: "pack"; op: "remove"; name: string; position: number }
  | { kind: "pack"; op: "move"; name: string; position: number; to: number }
  | { kind: "pack"; op: "replace"; name: string; position: number; sticker: StickerInput }
  | { kind: "pack"; op: "emoji"; name: string; position: number; emoji: string[] }
  | { kind: "pack"; op: "keywords"; name: string; position: number; keywords: string[] }
  | { kind: "pack"; op: "title"; name: string; title: string }
  | { kind: "pack"; op: "thumbnail"; name: string; source?: StickerSource }
  | { kind: "pack"; op: "delete"; name: string }
  | { kind: "pack"; op: "info"; name: string }
  | {
      kind: "pack";
      op: "send";
      name: string;
      position: number;
      chatId?: number;
      threadId?: number;
      /** A message of that chat to reply to, which may be in another forum topic. */
      replyTo?: number;
    };

/** A sticker file made by a create action. */
export interface StickerFile {
  path: string;
  /** static: a 512 px PNG; video: a WebM VP9 video sticker. */
  format: "static" | "video";
  /** Static stickers only (a video's size comes from ffmpeg). */
  width?: number;
  height?: number;
  bytes: number;
}

/** A sticker set, as outcomes show it: no Telegram file ids. */
export interface StickerSetView {
  name: string;
  title: string;
  /** https://t.me/addstickers/<name> */
  url: string;
  count?: number;
  /** Its kind, as Telegram gives it: regular, mask or custom_emoji. */
  type?: string;
  stickers?: {
    position: number;
    emoji?: string;
    fileUniqueId: string;
    /** A custom emoji set's sticker: the emoji's id, for text and button icons. */
    customEmojiId?: string;
  }[];
  /** The user it belongs to (sets the bot created). */
  ownerId?: number;
  /** Ms since epoch (sets the bot created). */
  createdAt?: number;
}

export interface StickersOutcome {
  summary: string;
  sticker?: StickerFile;
  set?: StickerSetView;
  sets?: StickerSetView[];
  /** The sent message (op send). */
  messageId?: number;
  /** Why a sticker that was to reply went without the reply link (op send). */
  replyFallback?: string;
  /** Notes, such as a picture that was converted to fit. */
  notes?: string[];
}

export const MAX_SET_STICKERS_AT_CREATE = 50;
const MAX_EMOJI = 20;
const MAX_KEYWORDS = 20;
const MAX_PATH = 4096;

/** Validates an action from a session (or, later, a code command). Throws with the reason. */
export function parseStickersAction(value: unknown): StickersAction {
  const map = object(value, "action");
  const kind = map.kind;
  if (kind === "create") {
    const dir = text(map, "dir", MAX_PATH, true) as string;
    if (!dir.startsWith("/")) {
      throw new Error("dir must be an absolute path");
    }
    return {
      kind,
      source: parseSource(map.source),
      dir,
      ...(map.cleanup !== undefined &&
        map.cleanup !== null && { cleanup: parseCleanup(map.cleanup) }),
    };
  }
  if (kind !== "pack") {
    throw new Error("kind must be create or pack");
  }
  const op = map.op;
  if (typeof op !== "string" || !(PACK_OPS as readonly string[]).includes(op)) {
    throw new Error(`op must be one of ${PACK_OPS.join(", ")}`);
  }
  if (op === "list") {
    return { kind, op };
  }
  const name = text(map, "name", 64, true) as string;
  const position = (): number => {
    const entry = map.position;
    if (typeof entry !== "number" || !Number.isSafeInteger(entry) || entry < -200 || entry > 200) {
      throw new Error("position must be a sticker's place in the set (0 first, -1 last)");
    }
    return entry;
  };
  switch (op as PackOp) {
    case "create": {
      const stickers = map.stickers;
      if (
        !Array.isArray(stickers) ||
        stickers.length < 1 ||
        stickers.length > MAX_SET_STICKERS_AT_CREATE
      ) {
        throw new Error(`stickers must list 1 to ${MAX_SET_STICKERS_AT_CREATE} stickers`);
      }
      const userId = map.userId;
      if (
        userId !== undefined &&
        userId !== null &&
        (typeof userId !== "number" || !Number.isSafeInteger(userId) || userId <= 0)
      ) {
        throw new Error("userId must be a Telegram user id");
      }
      const type = map.type;
      if (
        type !== undefined &&
        type !== null &&
        (typeof type !== "string" || !(STICKER_SET_TYPES as readonly string[]).includes(type))
      ) {
        throw new Error(`type must be ${STICKER_SET_TYPES.join(" or ")}`);
      }
      return {
        kind,
        op: "create",
        name,
        title: title(map),
        stickers: stickers.map(parseInput),
        ...(typeof userId === "number" && { userId }),
        ...(type === "custom_emoji" && { type: "custom_emoji" as const }),
      };
    }
    case "add":
      return { kind, op: "add", name, sticker: parseInput(map.sticker) };
    case "remove":
      return { kind, op: "remove", name, position: position() };
    case "move": {
      const to = map.to;
      if (typeof to !== "number" || !Number.isSafeInteger(to) || to < 0 || to > 200) {
        throw new Error("to must be the new place (0 first)");
      }
      return { kind, op: "move", name, position: position(), to };
    }
    case "replace":
      return { kind, op: "replace", name, position: position(), sticker: parseInput(map.sticker) };
    case "emoji":
      return { kind, op: "emoji", name, position: position(), emoji: emojiList(map.emoji) ?? [] };
    case "keywords":
      return {
        kind,
        op: "keywords",
        name,
        position: position(),
        keywords: keywordList(map.keywords) ?? [],
      };
    case "title":
      return { kind, op: "title", name, title: title(map) };
    case "thumbnail":
      return {
        kind,
        op: "thumbnail",
        name,
        ...(map.source !== undefined && map.source !== null && { source: parseSource(map.source) }),
      };
    case "delete":
      return { kind, op: "delete", name };
    case "info":
      return { kind, op: "info", name };
    case "send": {
      const chatId = optionalInteger(map, "chatId");
      const threadId = optionalInteger(map, "threadId");
      const replyTo = optionalInteger(map, "replyTo");
      return {
        kind,
        op: "send",
        name,
        position: position(),
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(replyTo !== undefined && { replyTo }),
      };
    }
    default:
      throw new Error(`op must be one of ${PACK_OPS.join(", ")}`);
  }
}

function object(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(
  map: Record<string, unknown>,
  key: string,
  max: number,
  required: boolean,
): string | undefined {
  const entry = map[key];
  if (entry === undefined || entry === null) {
    if (required) {
      throw new Error(`${key} is required`);
    }
    return undefined;
  }
  if (typeof entry !== "string" || entry.length === 0 || entry.length > max) {
    throw new Error(`${key} must be a text of 1 to ${max} characters`);
  }
  return entry;
}

function title(map: Record<string, unknown>): string {
  return text(map, "title", 64, true) as string;
}

function optionalInteger(map: Record<string, unknown>, key: string): number | undefined {
  const entry = map[key];
  if (entry === undefined || entry === null) {
    return undefined;
  }
  if (typeof entry !== "number" || !Number.isSafeInteger(entry)) {
    throw new Error(`${key} must be an integer`);
  }
  return entry;
}

function parseSource(value: unknown): StickerSource {
  const map = object(value, "source");
  if (map.path !== undefined) {
    const path = text(map, "path", MAX_PATH, true) as string;
    if (!path.startsWith("/")) {
      throw new Error("source path must be absolute");
    }
    return { path };
  }
  const messageId = optionalInteger(map, "messageId");
  if (messageId === undefined || messageId <= 0) {
    throw new Error("source must be {path} or {messageId, chatId?}");
  }
  const chatId = optionalInteger(map, "chatId");
  return { messageId, ...(chatId !== undefined && { chatId }) };
}

function parseCleanup(value: unknown): StickerCleanup {
  const map = object(value, "cleanup");
  const cleanup: StickerCleanup = {};
  if (map.trim !== undefined) {
    if (typeof map.trim !== "boolean") {
      throw new Error("cleanup.trim must be true or false");
    }
    cleanup.trim = map.trim;
  }
  if (map.cutout !== undefined && map.cutout !== false) {
    if (map.cutout === true) {
      cleanup.cutout = true;
    } else {
      const cut = object(map.cutout, "cleanup.cutout");
      const tolerance = cut.tolerance;
      if (
        tolerance !== undefined &&
        (typeof tolerance !== "number" ||
          !Number.isInteger(tolerance) ||
          tolerance < 0 ||
          tolerance > 255)
      ) {
        throw new Error("cleanup.cutout.tolerance must be 0 to 255");
      }
      cleanup.cutout = typeof tolerance === "number" ? { tolerance } : true;
    }
  }
  if (map.outline !== undefined) {
    const outline = map.outline;
    if (typeof outline !== "number" || !Number.isInteger(outline) || outline < 0 || outline > 32) {
      throw new Error("cleanup.outline must be 0 to 32 pixels");
    }
    cleanup.outline = outline;
  }
  return cleanup;
}

function parseInput(value: unknown): StickerInput {
  const map = object(value, "sticker");
  const emoji = emojiList(map.emoji);
  const keywords = keywordList(map.keywords);
  return {
    source: parseSource(map.source),
    ...(emoji !== undefined && { emoji }),
    ...(keywords !== undefined && { keywords }),
  };
}

function emojiList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const list = typeof value === "string" ? [value] : value;
  if (
    !Array.isArray(list) ||
    list.length < 1 ||
    list.length > MAX_EMOJI ||
    !list.every(
      (entry) =>
        typeof entry === "string" && entry.length > 0 && entry.length <= 16 && !/\s/.test(entry),
    )
  ) {
    throw new Error(`emoji must list 1 to ${MAX_EMOJI} emoji`);
  }
  return list as string[];
}

function keywordList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (
    !Array.isArray(value) ||
    value.length > MAX_KEYWORDS ||
    !value.every((entry) => typeof entry === "string" && entry.length > 0) ||
    value.join("").length > 64
  ) {
    throw new Error(`keywords must list up to ${MAX_KEYWORDS} words, 64 characters in all`);
  }
  return value as string[];
}

/** A set's full name: `<name>_by_<bot>`, unless it already ends so. Throws when Telegram would refuse it. */
export function fullSetName(name: string, botUsername: string): string {
  const suffix = `_by_${botUsername}`;
  const full = name.toLowerCase().endsWith(suffix.toLowerCase()) ? name : `${name}${suffix}`;
  if (full.length > 64) {
    throw new Error(`the set name ${full} is longer than Telegram's 64 characters`);
  }
  const short = full.slice(0, full.length - suffix.length);
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(short) || short.includes("__") || short.endsWith("_")) {
    throw new Error(
      "a set name starts with a letter and has only English letters, digits and single underscores",
    );
  }
  return full;
}

export function setUrl(name: string): string {
  return `https://t.me/addstickers/${name}`;
}
