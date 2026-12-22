import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Secret } from "../shared/config.js";

/**
 * Telegram Mini App launch data (`Telegram.WebApp.initData`), checked as
 * Telegram specifies (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app):
 * every field but `hash`, sorted by key and joined as `key=value` lines, is
 * signed with HMAC-SHA256 under `HMAC-SHA256("WebAppData", bot token)`.
 * Pure and side-effect free; the key never leaves the closure app.ts keeps.
 */

/** The longest initData accepted (Telegram's are well under 2 KB). */
export const INIT_DATA_MAX = 4096;
/** How old a launch may be. */
export const INIT_DATA_MAX_AGE_S = 3600;
/** How far in the future a launch may claim to be (clock skew). */
export const INIT_DATA_MAX_SKEW_S = 300;

export interface InitData {
  userId: number;
  /** The person's first name and username, as Telegram signed them: display data only. */
  firstName?: string;
  username?: string;
  /** When Telegram signed it, in Unix seconds. */
  authDate: number;
  /** `startapp` of a link launch. */
  startParam?: string;
  /** For link launches: the kind of chat it was opened from. */
  chatType?: string;
  /** For link launches: Telegram's id of the chat it was opened from (not the chat's id). */
  chatInstance?: string;
  /** The chat it was opened from, when Telegram says (attachment-menu launches in groups only). */
  chat?: { id: number; type: string };
}

export type InitDataCheck = { ok: true; data: InitData } | { ok: false; reason: string };

/** The signing key, from the bot token: `HMAC-SHA256(key="WebAppData", data=token)`. */
export function webAppKey(token: Secret): Buffer {
  return createHmac("sha256", "WebAppData").update(token.reveal()).digest();
}

/** Checks initData's signature, freshness and user; `nowMs` is the current time. */
export function checkInitData(raw: string, key: Buffer, nowMs: number): InitDataCheck {
  if (typeof raw !== "string" || raw === "" || raw.length > INIT_DATA_MAX) {
    return { ok: false, reason: "no init data, or too long" };
  }
  const fields = new Map<string, string>();
  for (const [name, value] of new URLSearchParams(raw)) {
    if (fields.has(name)) {
      return { ok: false, reason: `duplicate field ${name}` };
    }
    fields.set(name, value);
  }
  const hash = fields.get("hash");
  if (hash === undefined || !/^[0-9a-f]{64}$/.test(hash)) {
    return { ok: false, reason: "no hash" };
  }
  fields.delete("hash");
  const check = [...fields.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");
  const expected = createHmac("sha256", key).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, "hex"))) {
    return { ok: false, reason: "bad signature" };
  }
  const authDate = Number(fields.get("auth_date"));
  if (!Number.isSafeInteger(authDate) || authDate <= 0) {
    return { ok: false, reason: "no auth_date" };
  }
  const now = Math.floor(nowMs / 1000);
  if (now - authDate > INIT_DATA_MAX_AGE_S) {
    return { ok: false, reason: "expired" };
  }
  if (authDate - now > INIT_DATA_MAX_SKEW_S) {
    return { ok: false, reason: "from the future" };
  }
  const userJson = fields.get("user");
  if (userJson === undefined) {
    return { ok: false, reason: "no user" };
  }
  let user: unknown;
  try {
    user = JSON.parse(userJson);
  } catch {
    return { ok: false, reason: "bad user" };
  }
  const id = (user as { id?: unknown } | null)?.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    return { ok: false, reason: "bad user" };
  }
  if ((user as { is_bot?: unknown }).is_bot === true) {
    return { ok: false, reason: "a bot" };
  }
  const startParam = fields.get("start_param");
  const chatType = fields.get("chat_type");
  const chatInstance = fields.get("chat_instance");
  const chat = chatOf(fields.get("chat"));
  const firstName = displayText((user as { first_name?: unknown }).first_name);
  const username = displayText((user as { username?: unknown }).username);
  return {
    ok: true,
    data: {
      userId: id,
      ...(firstName !== undefined && { firstName }),
      ...(username !== undefined && { username }),
      authDate,
      ...(startParam !== undefined && startParam !== "" && { startParam }),
      ...(chatType !== undefined && { chatType }),
      ...(chatInstance !== undefined && /^-?\d{1,20}$/.test(chatInstance) && { chatInstance }),
      ...(chat !== undefined && { chat }),
    },
  };
}

/** The launch's `chat` (signed with the rest): its id and type, when well formed. */
function chatOf(json: string | undefined): { id: number; type: string } | undefined {
  if (json === undefined) {
    return undefined;
  }
  try {
    const chat = JSON.parse(json) as { id?: unknown; type?: unknown } | null;
    const id = chat?.id;
    const type = chat?.type;
    return typeof id === "number" &&
      Number.isSafeInteger(id) &&
      id !== 0 &&
      typeof type === "string" &&
      /^[a-z]{1,20}$/.test(type)
      ? { id, type }
      : undefined;
  } catch {
    return undefined;
  }
}

/** A short display string (names are display data, never trusted for anything else). */
function displayText(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" && value.length <= 256 ? value : undefined;
}

/**
 * A direct link's `startapp`: the app's id, then `__` and the app's own
 * parameter, if any. App ids have no `_`, so the first `__` always ends the
 * id. Telegram allows A-Z, a-z, 0-9, _ and - (up to 512), which ids and
 * params keep to.
 */
export function startParamOf(app: string, param?: string): string {
  return param === undefined || param === "" ? app : `${app}__${param}`;
}

/** Splits a link launch's `start_param` (`<id>` or `<id>__<param>`), as startParamOf builds it. */
export function splitStartParam(value: string): { app: string; param?: string } {
  const at = value.indexOf("__");
  return at < 0 ? { app: value } : { app: value.slice(0, at), param: value.slice(at + 2) };
}

/**
 * A link token's shape: `tc` and 32 hex digits (128 random bits). The switchboard
 * puts one in the links it posts in a chat (docs/apps.md#links-that-know-their-chat),
 * at the start of the app's part of `startapp`: `<token>` or `<token>__<param>`.
 */
const CHAT_TOKEN = /^tc[0-9a-f]{32}$/;

/** A new link token: random, never derived from the chat. */
export function newChatToken(): string {
  return `tc${randomBytes(16).toString("hex")}`;
}

/** The app's part of `startapp` with a link token in front: `<token>` or `<token>__<param>`. */
export function withChatToken(token: string, param?: string): string {
  return param === undefined || param === "" ? token : `${token}__${param}`;
}

/**
 * The link token at the start of the app's part of `startapp`, and what follows
 * it; undefined when it starts with none (it is then the app's own, untouched).
 * Whether the token is one of ours, and for which app, is the store's to say.
 */
export function splitChatToken(param: string): { token: string; param?: string } | undefined {
  const at = param.indexOf("__");
  const token = at < 0 ? param : param.slice(0, at);
  if (!CHAT_TOKEN.test(token)) {
    return undefined;
  }
  const rest = at < 0 ? "" : param.slice(at + 2);
  return { token, ...(rest !== "" && { param: rest }) };
}
