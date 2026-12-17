import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Secret } from "../shared/config.js";

/**
 * The credentials of sandboxed apps (#160), which run in an opaque origin
 * where cookies aren't sent:
 *
 * - a **bearer token** for the app's API (`Authorization: Bearer ...`), held
 *   in the page's memory by the client library: bound to the app, its version
 *   and the person's session, short-lived and renewed through `_tc/token`;
 * - a **file capability**, a path segment (`<mount>_tc/s/<capability>/`) the
 *   app's files are served under, so relative links and `<script>`/`<img>`
 *   loads work without a cookie. It reads the app's files only, never its API.
 *
 * Both are signed (HMAC-SHA256) with a key derived from the bot token, so
 * they survive a switchboard restart and nothing is stored; both name the
 * session by its hash, so ending the session (logout, discard, lost access)
 * ends them too. Pure and side-effect free; never logged.
 */

export interface Bearer {
  app: string;
  version: number;
  /** The session's hash (the store's key). */
  session: string;
  expiresAt: number;
}

const HASH = /^[0-9a-f]{64}$/;
const MAC = /^[A-Za-z0-9_-]{43}$/;
/** The longest bearer token read (they are about 200 characters). */
const BEARER_MAX = 512;

/** The signing key, from the bot token (a different key from initData's). */
export function appTokenKey(token: Secret): Buffer {
  return createHmac("sha256", "teleclaude app tokens").update(token.reveal()).digest();
}

/** A random key, for a switchboard without a bot token (tests). */
export function randomTokenKey(): Buffer {
  return randomBytes(32);
}

function mac(key: Buffer, purpose: string, text: string): string {
  return createHmac("sha256", key).update(`${purpose}\n${text}`).digest("base64url");
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function signBearer(key: Buffer, bearer: Bearer): string {
  const payload = Buffer.from(
    JSON.stringify({ a: bearer.app, v: bearer.version, s: bearer.session, e: bearer.expiresAt }),
  ).toString("base64url");
  return `${payload}.${mac(key, "bearer", payload)}`;
}

/** A bearer token's contents when its signature holds and it hasn't expired. */
export function readBearer(key: Buffer, token: string, nowMs: number): Bearer | undefined {
  if (typeof token !== "string" || token.length > BEARER_MAX) {
    return undefined;
  }
  const [payload, signature, ...more] = token.split(".");
  if (payload === undefined || signature === undefined || more.length > 0 || !MAC.test(signature)) {
    return undefined;
  }
  if (!same(signature, mac(key, "bearer", payload))) {
    return undefined;
  }
  let fields: { a?: unknown; v?: unknown; s?: unknown; e?: unknown };
  try {
    fields = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as typeof fields;
  } catch {
    return undefined;
  }
  const { a, v, s, e } = fields ?? {};
  if (
    typeof a !== "string" ||
    typeof v !== "number" ||
    !Number.isSafeInteger(v) ||
    typeof s !== "string" ||
    !HASH.test(s) ||
    typeof e !== "number" ||
    e <= nowMs
  ) {
    return undefined;
  }
  return { app: a, version: v, session: s, expiresAt: e };
}

/** The path segment a session's view of an app's files is served under. */
export function fileCapability(key: Buffer, app: string, session: string): string {
  return `${session}.${mac(key, "files", `${app}\n${session}`)}`;
}

/** The session hash a file capability names, when it is this app's and signed. */
export function readCapability(key: Buffer, app: string, capability: string): string | undefined {
  const [session, signature, ...more] = capability.split(".");
  if (
    session === undefined ||
    signature === undefined ||
    more.length > 0 ||
    !HASH.test(session) ||
    !MAC.test(signature)
  ) {
    return undefined;
  }
  return same(signature, mac(key, "files", `${app}\n${session}`)) ? session : undefined;
}

/** The bearer token in an `Authorization: Bearer` header, if any. */
export function bearerOf(header: string | undefined): string | undefined {
  if (typeof header !== "string") {
    return undefined;
  }
  const match = /^Bearer ([A-Za-z0-9_.-]{1,512})$/.exec(header.trim());
  return match?.[1];
}
