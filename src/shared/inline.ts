/**
 * A bot's inline mode (`inline:`, in its config or settings file): what
 * `@bot <query>` answers in any chat (docs/design/inline-mode.md, #184). The
 * first word of a query picks a handler by keyword; handlers answer from the
 * config (`static`), the bot's Mini Apps (`apps`), a sticker pack the bot
 * owns (`stickers`), or a command handled by code (`command`), without a model.
 * With `discovery: triage`, a query whose first word is no keyword is mapped to
 * one by the small triage model; never by the main session. Errors are plain
 * Errors, so the config parser raises its own kind.
 */

import { type Formatted, formatText, TEXT_FORMATS, type TextFormat } from "./format.js";
import { checkUnknownKeys, noteWarning } from "./unknown-keys.js";

/**
 * Who may use a handler: the owner, everyone with access (default), listed
 * people with access, or `any`: anyone with a Telegram account (not bots),
 * people without access to the bot too. `any` only for the handler types that
 * involve no session and no model (INLINE_ANY_TYPES).
 */
export type InlineHandlerAccess = "owner" | "access" | "any" | { users: number[] };

/** What the `apps` handler offers: the results button, share cards, or both. */
export type InlineAppsOffer = "open" | "share" | "both";
export const INLINE_APPS_OFFERS: readonly InlineAppsOffer[] = ["open", "share", "both"];

/** One fixed result of a `static` handler. */
export interface InlineStaticResult {
  title: string;
  description?: string;
  /** The message it posts, as plain text and entities. */
  message: Formatted;
  /** A link button under the posted message. */
  url?: string;
  /** The link button's text (default "Open"). */
  button?: string;
  thumbnail?: string;
}

export type InlineHandler = {
  keyword: string;
  /** A line for the keyword menu and the status. */
  description?: string;
  access: InlineHandlerAccess;
} & (
  | { type: "static"; results: InlineStaticResult[] }
  | { type: "apps"; offer: InlineAppsOffer }
  | { type: "stickers"; pack: string; limit: number }
  | { type: "command"; command: string }
);

/**
 * Where a code command's stashed stickers are posted (and deleted at once) to
 * get their Telegram file ids: the owner's private chat (default) or a chat the
 * bot controls. An uploadStickerFile id is no use here: Telegram takes it for
 * sticker sets only and refuses it in inline answers (STICKER_DOCUMENT_INVALID).
 */
export type StickerStash = "owner" | { chatId: number };

export type InlineHandlerType = InlineHandler["type"];

/**
 * The handler types that may be open to anyone (`access: any`): answered from
 * the config or by the command's own code, never by a session or a model. An
 * `apps` handler offers such people only the apps open to anyone.
 */
export const INLINE_ANY_TYPES: readonly InlineHandlerType[] = ["static", "command", "apps"];

/** How a query finds its handler: its first word alone, or the triage model for unknown words. */
export type InlineDiscovery = "keywords" | "triage";

/**
 * An inline query whose first word is no keyword, for an attached session's
 * plugin to map to one of the keywords with a small model (`discovery:
 * triage`), answered with `inline-discover-answer` before the deadline. Never
 * shown to the session's model: the query is what someone typed, data.
 */
export interface InlineDiscoverEvent {
  type: "inline-discover";
  request: string;
  /** What the person typed (untrusted). */
  query: string;
  /** The keywords the person may use, with their descriptions. */
  keywords: { keyword: string; description?: string }[];
  /** When an answer is refused (ms since epoch). */
  deadline: number;
}

export interface InlineConfig {
  /** The input hint after `@bot`; applied at start-up when given. */
  placeholder?: string;
  /** Share of chosen results reported back (1, 10, 100, 1000; 0 off); applied at start-up when given. */
  feedback?: number;
  /** People with group-only access may use inline mode (default no). */
  groupUsers: boolean;
  /** How long an answer is cached, by us and by Telegram (ms). */
  cacheMs: number;
  /**
   * The empty query: `true` the keyword menu, `false` an empty answer (the
   * default), or a handler's keyword, run with an empty argument as if typed.
   */
  menu: boolean | string;
  /** `triage`: the triage model maps a query whose first word is no keyword to one (default `keywords`). */
  discovery: InlineDiscovery;
  /** Handlers by keyword (lower case), in config order. */
  handlers: Map<string, InlineHandler>;
  /** The handler for queries whose first word is no keyword; undefined: an empty answer. */
  default?: string;
  /** Where stashed stickers are posted for their file ids (default the owner's chat). */
  stickerStash: StickerStash;
}

export const DEFAULT_INLINE_CACHE_MS = 30_000;
/** Telegram's limits: results per answer, query length; ours: the longest cache. */
export const MAX_INLINE_RESULTS = 50;
export const MAX_INLINE_CACHE_MS = 3_600_000;
export const INLINE_FEEDBACK_VALUES = [0, 1, 10, 100, 1000];
export const INLINE_KEYWORD = /^[a-z0-9_-]{1,32}$/;
const MAX_PLACEHOLDER = 256;
const MAX_TITLE = 256;
const MAX_MESSAGE = 4096;

const KEYS = [
  "placeholder",
  "feedback",
  "group-users",
  "cache",
  "menu",
  "discovery",
  "handlers",
  "default",
  "sticker-stash",
];
const COMMON_KEYS = ["type", "description", "access"];
const TYPE_KEYS: Record<string, string[]> = {
  static: ["results"],
  apps: ["offer"],
  stickers: ["pack", "limit"],
  command: ["command"],
};
const RESULT_KEYS = ["title", "description", "text", "format", "url", "button", "thumbnail"];

/** Handler types of later phases, refused with a note rather than as unknown. */
const LATER_TYPES: Record<string, string> = {
  model: "model answers are deferred (docs/design/inline-mode.md, section 6)",
};

/** Parses `inline:`. */
export function parseInlineConfig(
  value: unknown,
  where: string,
  options: { allowEmpty?: boolean } = {},
): InlineConfig {
  const map = expectMap(value, where);
  rejectUnknown(map, KEYS, where);
  const placeholder = map.placeholder;
  if (
    placeholder !== undefined &&
    (typeof placeholder !== "string" || placeholder.length > MAX_PLACEHOLDER)
  ) {
    throw new Error(`${where}.placeholder must be text of at most ${MAX_PLACEHOLDER} characters`);
  }
  const feedback = map.feedback;
  if (
    feedback !== undefined &&
    (typeof feedback !== "number" || !INLINE_FEEDBACK_VALUES.includes(feedback))
  ) {
    throw new Error(`${where}.feedback must be one of ${INLINE_FEEDBACK_VALUES.join(", ")}`);
  }
  const groupUsers = flag(map["group-users"], `${where}.group-users`);
  const menu = map.menu ?? false;
  if (typeof menu !== "boolean" && (typeof menu !== "string" || !INLINE_KEYWORD.test(menu))) {
    throw new Error(`${where}.menu must be true, false or the keyword of a handler`);
  }
  const cacheMs =
    map.cache === undefined ? DEFAULT_INLINE_CACHE_MS : parseCache(map.cache, `${where}.cache`);
  if (map.discovery !== undefined && map.discovery !== "keywords" && map.discovery !== "triage") {
    throw new Error(`${where}.discovery must be keywords or triage`);
  }
  const discovery: InlineDiscovery = map.discovery === "triage" ? "triage" : "keywords";
  const handlers = new Map<string, InlineHandler>();
  if (map.handlers !== undefined && map.handlers !== null) {
    for (const [keyword, raw] of Object.entries(expectMap(map.handlers, `${where}.handlers`))) {
      const at = `${where}.handlers.${keyword}`;
      if (!INLINE_KEYWORD.test(keyword)) {
        throw new Error(`${at}: keywords are 1-32 lower-case letters, digits, _ or -`);
      }
      handlers.set(keyword, parseHandler(keyword, raw, at));
    }
  }
  if (handlers.size === 0 && options.allowEmpty !== true) {
    throw new Error(`${where}.handlers must name at least one handler`);
  }
  // With allowEmpty, handlers may still come from commands' inline keywords:
  // the caller checks the menu's keyword once they are in (checkInlineMenu).
  if (options.allowEmpty !== true) {
    checkInlineMenu({ menu, handlers }, where);
  }
  const fallback = map.default;
  if (fallback !== undefined && fallback !== "none") {
    if (typeof fallback !== "string" || !handlers.has(fallback)) {
      throw new Error(`${where}.default must be none or the keyword of a handler`);
    }
  }
  const stash = map["sticker-stash"];
  let stickerStash: StickerStash = "owner";
  if (stash === "upload") {
    // The old default, whose file ids Telegram refuses in inline answers.
    noteWarning(
      `${where}.sticker-stash: upload is no longer supported; stickers are posted to the owner's chat instead`,
    );
  } else if (stash !== undefined && stash !== "owner") {
    if (typeof stash !== "number" || !Number.isSafeInteger(stash) || stash === 0) {
      throw new Error(`${where}.sticker-stash must be owner or the id of a chat the bot posts to`);
    }
    stickerStash = { chatId: stash };
  }
  return {
    ...(placeholder !== undefined && { placeholder }),
    ...(feedback !== undefined && { feedback }),
    groupUsers,
    cacheMs,
    menu,
    discovery,
    handlers,
    ...(typeof fallback === "string" && fallback !== "none" && { default: fallback }),
    stickerStash,
  };
}

/** Refuses a `menu:` keyword that names no handler. */
export function checkInlineMenu(
  config: Pick<InlineConfig, "menu" | "handlers">,
  where: string,
): void {
  if (typeof config.menu === "string" && !config.handlers.has(config.menu)) {
    throw new Error(
      `${where}.menu: ${config.menu} is not the keyword of a handler (menu must be true, false or a handler's keyword)`,
    );
  }
}

function parseHandler(keyword: string, value: unknown, where: string): InlineHandler {
  const map = expectMap(value, where);
  const type = map.type;
  if (typeof type === "string" && LATER_TYPES[type] !== undefined) {
    throw new Error(`${where}: type ${type} is not supported yet: ${LATER_TYPES[type]}`);
  }
  if (typeof type !== "string" || TYPE_KEYS[type] === undefined) {
    throw new Error(`${where}.type must be one of ${Object.keys(TYPE_KEYS).join(", ")}`);
  }
  rejectUnknown(map, [...COMMON_KEYS, ...(TYPE_KEYS[type] as string[])], where);
  const description = map.description;
  if (
    description !== undefined &&
    (typeof description !== "string" || description.length > MAX_TITLE)
  ) {
    throw new Error(`${where}.description must be text of at most ${MAX_TITLE} characters`);
  }
  const common = {
    keyword,
    ...(typeof description === "string" && { description }),
    access: parseAccess(map.access, `${where}.access`),
  };
  if (common.access === "any" && !(INLINE_ANY_TYPES as readonly string[]).includes(type)) {
    throw new Error(
      `${where}.access: any is only for ${INLINE_ANY_TYPES.join(", ")} handlers (answered without a session or a model), not ${type}`,
    );
  }
  switch (type) {
    case "static": {
      if (!Array.isArray(map.results) || map.results.length === 0) {
        throw new Error(`${where}.results must be a list of at least one result`);
      }
      if (map.results.length > MAX_INLINE_RESULTS) {
        throw new Error(`${where}.results: at most ${MAX_INLINE_RESULTS} results`);
      }
      return {
        ...common,
        type,
        results: map.results.map((result, i) => parseResult(result, `${where}.results[${i}]`)),
      };
    }
    case "apps": {
      const offer = map.offer ?? "both";
      if (!(INLINE_APPS_OFFERS as readonly unknown[]).includes(offer)) {
        throw new Error(`${where}.offer must be one of ${INLINE_APPS_OFFERS.join(", ")}`);
      }
      return { ...common, type, offer: offer as InlineAppsOffer };
    }
    case "command": {
      const command = map.command;
      if (typeof command !== "string" || !/^[a-z0-9_]{1,32}$/.test(command)) {
        throw new Error(`${where}.command must name a command handled by code (commands:)`);
      }
      return { ...common, type, command };
    }
    default: {
      const pack = map.pack;
      if (typeof pack !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(pack)) {
        throw new Error(`${where}.pack must be the name of a sticker set the bot made`);
      }
      const limit = map.limit ?? MAX_INLINE_RESULTS;
      if (
        typeof limit !== "number" ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > MAX_INLINE_RESULTS
      ) {
        throw new Error(`${where}.limit must be a whole number from 1 to ${MAX_INLINE_RESULTS}`);
      }
      return { ...common, type: "stickers", pack, limit };
    }
  }
}

function parseResult(value: unknown, where: string): InlineStaticResult {
  const map = expectMap(value, where);
  rejectUnknown(map, RESULT_KEYS, where);
  const title = text(map.title, `${where}.title`, MAX_TITLE);
  const description =
    map.description === undefined
      ? undefined
      : text(map.description, `${where}.description`, MAX_TITLE);
  const source = text(map.text, `${where}.text`, MAX_MESSAGE);
  const format = map.format ?? "plain";
  if (!(TEXT_FORMATS as readonly unknown[]).includes(format)) {
    throw new Error(`${where}.format must be one of ${TEXT_FORMATS.join(", ")}`);
  }
  let message: Formatted;
  try {
    message = formatText(source, format as TextFormat);
  } catch (error) {
    throw new Error(`${where}.text: ${(error as Error).message}`);
  }
  if (message.text.trim() === "") {
    throw new Error(`${where}.text must not be empty`);
  }
  const url = map.url === undefined ? undefined : linkUrl(map.url, `${where}.url`);
  const thumbnail =
    map.thumbnail === undefined ? undefined : linkUrl(map.thumbnail, `${where}.thumbnail`);
  const button = map.button === undefined ? undefined : text(map.button, `${where}.button`, 64);
  if (button !== undefined && url === undefined) {
    throw new Error(`${where}.button needs url`);
  }
  return {
    title,
    ...(description !== undefined && { description }),
    message,
    ...(url !== undefined && { url }),
    ...(button !== undefined && { button }),
    ...(thumbnail !== undefined && { thumbnail }),
  };
}

function parseAccess(value: unknown, where: string): InlineHandlerAccess {
  if (value === undefined || value === "access") {
    return "access";
  }
  if (value === "owner" || value === "any") {
    return value;
  }
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)
  ) {
    return { users: [...new Set(value as number[])] };
  }
  throw new Error(`${where} must be owner, access, any, or a list of Telegram user ids`);
}

function parseCache(value: unknown, where: string): number {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([sm])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const ms = amount * (match?.[2]?.toLowerCase() === "m" ? 60_000 : 1000);
  if (match === null || !Number.isSafeInteger(amount) || ms > MAX_INLINE_CACHE_MS) {
    throw new Error(`${where} must be a duration such as 0s, 30s or 5m, at most 60m`);
  }
  return ms;
}

function flag(value: unknown, where: string): boolean {
  if (value === undefined) {
    return false;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${where} must be true or false`);
  }
  return value;
}

function text(value: unknown, where: string, max: number): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new Error(`${where} must be text of 1-${max} characters`);
  }
  return value;
}

function linkUrl(value: unknown, where: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "tg:") {
        return value;
      }
    } catch {
      // Not a URL: refused below.
    }
  }
  throw new Error(`${where} must be an http(s) or tg: link`);
}

function expectMap(value: unknown, where: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be a map`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(map: Record<string, unknown>, keys: readonly string[], where: string): void {
  checkUnknownKeys(map, keys, where, (message) => new Error(message));
}
