import {
  createHash,
  createPublicKey,
  type JsonWebKey,
  type KeyObject,
  randomBytes,
  timingSafeEqual,
  verify,
} from "node:crypto";
import { TICKET_TTL_MS } from "../shared/apps.js";
import type { Secret } from "../shared/config.js";
import { INIT_DATA_MAX_SKEW_S } from "./init-data.js";

/**
 * "Log In with Telegram" for the apps' web pages (#289): Telegram's OpenID Connect
 * flow (https://core.telegram.org/bots/telegram-login), the authorization code
 * flow with PKCE. The switchboard is the client: the bot's id is the client id,
 * BotFather's Login Widget gives the client secret, and the one redirect URI is
 * `<public-url>/_tc/auth/telegram/callback`.
 *
 * start() makes the authorization URL and remembers the flow (state, PKCE
 * verifier, nonce, a binding to the browser that started it); finish() takes
 * the flow by its state (once), exchanges the code at the token endpoint and
 * verifies the ID token against Telegram's published keys. The client secret,
 * the code and the tokens are never logged or returned.
 */

/** Telegram's OIDC endpoints, as its discovery document publishes them. */
export const TELEGRAM_ISSUER = "https://oauth.telegram.org";
export const TELEGRAM_AUTHORIZE = "https://oauth.telegram.org/auth";
export const TELEGRAM_TOKEN = "https://oauth.telegram.org/token";
export const TELEGRAM_JWKS = "https://oauth.telegram.org/.well-known/jwks.json";

/** Where Telegram sends a sign-in back to, under the bot's base path. */
export const TELEGRAM_LOGIN_CALLBACK_PATH = "/_tc/auth/telegram/callback";

/** The redirect URI to register in BotFather's Login Widget: `<public-url>/_tc/auth/telegram/callback`. */
export function telegramLoginCallback(publicUrl: string): string {
  return `${publicUrl}${TELEGRAM_LOGIN_CALLBACK_PATH}`;
}

/** What the switchboard asks for: the ID token (openid) with the person's Telegram id (profile). */
export const TELEGRAM_SCOPE = "openid profile";

/**
 * How long a started sign-in may take until it comes back: an entry link's
 * lifetime (TICKET_TTL_MS, 10 minutes), the existing bound for a person to
 * finish signing in.
 */
export const LOGIN_FLOW_TTL_MS = TICKET_TTL_MS;

/**
 * Sign-ins started and not yet back, at most; the oldest goes first. The same
 * bound as the GitHub sign-in's pending flows (extensions/github/users.ts).
 */
export const MAX_PENDING_LOGINS = 500;

/** How long a request to Telegram may take: the GitHub sign-in's (extensions/github/users.ts). */
export const LOGIN_FETCH_TIMEOUT_MS = 15_000;

/** The ID token's signing algorithms Telegram lists, and how each verifies. */
const ALGORITHMS: Readonly<
  Record<string, { kty: string; crv?: string; hash: string | null; p1363: boolean }>
> = {
  RS256: { kty: "RSA", hash: "sha256", p1363: false },
  ES256: { kty: "EC", crv: "P-256", hash: "sha256", p1363: true },
  ES256K: { kty: "EC", crv: "secp256k1", hash: "sha256", p1363: true },
  EdDSA: { kty: "OKP", crv: "Ed25519", hash: null, p1363: false },
};

/** Where a sign-in goes back to: the app, and the page within it. */
export interface LoginTarget {
  app: string;
  /** A path under the app's mount (checked by the caller); absent: the app's start page. */
  returnTo?: string;
  /** Started in a popup: the callback tells the page that opened it, then closes. */
  popup: boolean;
}

/** The person an ID token names. Names are display data only. */
export interface TelegramLoginUser {
  userId: number;
  name?: string;
  username?: string;
}

export type IdTokenCheck = { ok: true; user: TelegramLoginUser } | { ok: false; reason: string };

export type LoginFinish =
  | { ok: true; target: LoginTarget; user: TelegramLoginUser }
  | { ok: false; reason: string; target?: LoginTarget };

export interface TelegramLoginDeps {
  /** The bot's id: Telegram's client id for it. */
  clientId: string;
  /** The client secret, read when it is needed (from its file), never kept. */
  clientSecret: () => Promise<Secret>;
  /** `<public-url>/_tc/auth/telegram/callback`, as registered with BotFather. */
  redirectUri: string;
  /** Tests pass a fake; the real one is the global fetch. */
  fetch?: typeof fetch;
  now: () => number;
}

interface Pending {
  target: LoginTarget;
  verifier: string;
  nonce: string;
  binding: string;
  expiresAt: number;
}

export class TelegramLogin {
  readonly #deps: TelegramLoginDeps;
  readonly #pending = new Map<string, Pending>();
  #keys: Map<string, JsonWebKey> | undefined;
  #loading: Promise<Map<string, JsonWebKey>> | undefined;

  constructor(deps: TelegramLoginDeps) {
    this.#deps = deps;
  }

  get redirectUri(): string {
    return this.#deps.redirectUri;
  }

  /**
   * Starts a sign-in: the URL to send the browser to, and the binding the
   * browser keeps (a cookie) for the callback to show it is the same browser.
   */
  start(target: LoginTarget): { url: string; state: string; binding: string } {
    const now = this.#deps.now();
    for (const [state, pending] of this.#pending) {
      if (pending.expiresAt <= now) {
        this.#pending.delete(state);
      }
    }
    while (this.#pending.size >= MAX_PENDING_LOGINS) {
      const oldest = this.#pending.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#pending.delete(oldest);
    }
    const state = random();
    const verifier = random();
    const nonce = random();
    const binding = random();
    this.#pending.set(state, {
      target,
      verifier,
      nonce,
      binding,
      expiresAt: now + LOGIN_FLOW_TTL_MS,
    });
    const url = new URL(TELEGRAM_AUTHORIZE);
    url.search = new URLSearchParams({
      client_id: this.#deps.clientId,
      redirect_uri: this.#deps.redirectUri,
      response_type: "code",
      scope: TELEGRAM_SCOPE,
      state,
      nonce,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    return { url: url.toString(), state, binding };
  }

  /**
   * Finishes a sign-in: takes the flow (once), checks the browser's binding,
   * exchanges the code and verifies the ID token.
   */
  async finish(params: {
    state: string;
    code: string | undefined;
    error: string | undefined;
    binding: string | undefined;
  }): Promise<LoginFinish> {
    const pending = this.#pending.get(params.state);
    if (pending === undefined) {
      return { ok: false, reason: "unknown or used state" };
    }
    this.#pending.delete(params.state);
    const target = pending.target;
    if (pending.expiresAt <= this.#deps.now()) {
      return { ok: false, reason: "expired", target };
    }
    if (params.binding === undefined || !sameText(params.binding, pending.binding)) {
      return { ok: false, reason: "another browser", target };
    }
    if (params.error !== undefined) {
      return { ok: false, reason: `Telegram said ${shortCode(params.error)}`, target };
    }
    if (params.code === undefined || params.code === "" || params.code.length > 2048) {
      return { ok: false, reason: "no code", target };
    }
    let idToken: string;
    try {
      idToken = await this.#exchange(params.code, pending.verifier);
    } catch (error) {
      return { ok: false, reason: (error as Error).message, target };
    }
    let keys: Map<string, JsonWebKey>;
    try {
      keys = await this.#jwks(kidOf(idToken));
    } catch (error) {
      return { ok: false, reason: `keys: ${(error as Error).message}`, target };
    }
    const checked = checkIdToken(idToken, keys, {
      clientId: this.#deps.clientId,
      nonce: pending.nonce,
      nowMs: this.#deps.now(),
    });
    return checked.ok ? { ok: true, target, user: checked.user } : { ...checked, target };
  }

  async #exchange(code: string, verifier: string): Promise<string> {
    const secret = await this.#deps.clientSecret();
    const fetcher = this.#deps.fetch ?? fetch;
    // As Telegram documents it: base64(client_id:client_secret), not form-encoded first.
    const credentials = Buffer.from(`${this.#deps.clientId}:${secret.reveal()}`).toString("base64");
    let response: Response;
    try {
      response = await fetcher(TELEGRAM_TOKEN, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(LOGIN_FETCH_TIMEOUT_MS),
        headers: {
          authorization: `Basic ${credentials}`,
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: this.#deps.redirectUri,
          client_id: this.#deps.clientId,
          code_verifier: verifier,
        }).toString(),
      });
    } catch (error) {
      throw new Error(`the token endpoint didn't answer (${(error as Error).name})`);
    }
    const body = (await response.json().catch(() => undefined)) as
      | { id_token?: unknown; error?: unknown }
      | undefined;
    if (!response.ok) {
      const code = typeof body?.error === "string" ? ` (${shortCode(body.error)})` : "";
      throw new Error(`the token endpoint answered ${response.status}${code}`);
    }
    const idToken = body?.id_token;
    if (typeof idToken !== "string" || idToken === "") {
      throw new Error("no id_token in the token endpoint's answer");
    }
    return idToken;
  }

  /** Telegram's signing keys by kid; fetched again when a token names one not known yet. */
  async #jwks(kid: string | undefined): Promise<Map<string, JsonWebKey>> {
    if (this.#keys !== undefined && (kid === undefined || this.#keys.has(kid))) {
      return this.#keys;
    }
    this.#loading ??= this.#loadKeys().finally(() => {
      this.#loading = undefined;
    });
    this.#keys = await this.#loading;
    return this.#keys;
  }

  async #loadKeys(): Promise<Map<string, JsonWebKey>> {
    const fetcher = this.#deps.fetch ?? fetch;
    let response: Response;
    try {
      response = await fetcher(TELEGRAM_JWKS, {
        redirect: "error",
        signal: AbortSignal.timeout(LOGIN_FETCH_TIMEOUT_MS),
        headers: { accept: "application/json" },
      });
    } catch (error) {
      throw new Error(`Telegram's keys didn't come (${(error as Error).name})`);
    }
    if (!response.ok) {
      throw new Error(`Telegram's keys answered ${response.status}`);
    }
    return keysOf(await response.json().catch(() => undefined));
  }
}

/** A JWKS document's keys by kid (keys without one get an index). */
export function keysOf(document: unknown): Map<string, JsonWebKey> {
  const list = (document as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(list)) {
    throw new Error("not a key set");
  }
  const keys = new Map<string, JsonWebKey>();
  list.forEach((key: unknown, index) => {
    if (key !== null && typeof key === "object") {
      const kid = (key as { kid?: unknown }).kid;
      keys.set(typeof kid === "string" ? kid : `#${index}`, key as JsonWebKey);
    }
  });
  return keys;
}

/**
 * Checks an ID token: its signature (one of Telegram's keys, an algorithm
 * Telegram lists, never `none`), `iss`, `aud` (the bot's id), `exp`, `iat`,
 * the `nonce` when the token carries one, and the person's Telegram id (`id`,
 * the profile scope). Clock skew: what launch data allows (INIT_DATA_MAX_SKEW_S).
 */
export function checkIdToken(
  token: string,
  keys: ReadonlyMap<string, JsonWebKey>,
  expect: { clientId: string; nonce: string; nowMs: number },
): IdTokenCheck {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 16_384) {
    return { ok: false, reason: "not a JWT" };
  }
  const [head, payload, signature] = parts as [string, string, string];
  const header = jsonPart(head);
  const claims = jsonPart(payload);
  if (header === undefined || claims === undefined) {
    return { ok: false, reason: "not a JWT" };
  }
  const alg = header.alg;
  const spec = typeof alg === "string" ? ALGORITHMS[alg] : undefined;
  if (spec === undefined) {
    return { ok: false, reason: `algorithm ${String(alg)} not accepted` };
  }
  const kid = typeof header.kid === "string" ? header.kid : undefined;
  const candidates =
    kid !== undefined
      ? [keys.get(kid)].filter((key) => key !== undefined)
      : [...keys.values()].filter((key) => key.kty === spec.kty && (key.alg ?? alg) === alg);
  const jwk = candidates[0];
  if (jwk === undefined || candidates.length > 1) {
    return { ok: false, reason: "no key for the token" };
  }
  if (jwk.kty !== spec.kty || (jwk.alg !== undefined && jwk.alg !== alg)) {
    return { ok: false, reason: "the key doesn't match the algorithm" };
  }
  if (spec.crv !== undefined && jwk.crv !== spec.crv) {
    return { ok: false, reason: "the key doesn't match the algorithm" };
  }
  let key: KeyObject;
  try {
    key = createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    return { ok: false, reason: "an unusable key" };
  }
  let valid = false;
  try {
    valid = verify(
      spec.hash,
      Buffer.from(`${head}.${payload}`),
      spec.p1363 ? { key, dsaEncoding: "ieee-p1363" } : key,
      Buffer.from(signature, "base64url"),
    );
  } catch {
    valid = false;
  }
  if (!valid) {
    return { ok: false, reason: "bad signature" };
  }
  if (claims.iss !== TELEGRAM_ISSUER) {
    return { ok: false, reason: "another issuer" };
  }
  const aud = claims.aud;
  const audiences = Array.isArray(aud) ? aud : [aud];
  if (!audiences.some((one) => String(one) === expect.clientId)) {
    return { ok: false, reason: "for another client" };
  }
  const now = Math.floor(expect.nowMs / 1000);
  const exp = claims.exp;
  if (typeof exp !== "number" || exp + INIT_DATA_MAX_SKEW_S <= now) {
    return { ok: false, reason: "expired" };
  }
  const iat = claims.iat;
  if (typeof iat !== "number" || iat - now > INIT_DATA_MAX_SKEW_S) {
    return { ok: false, reason: "from the future" };
  }
  if (claims.nonce !== undefined && claims.nonce !== expect.nonce) {
    return { ok: false, reason: "another nonce" };
  }
  const id = claims.id;
  const userId =
    typeof id === "number"
      ? id
      : typeof id === "string" && /^\d{1,16}$/.test(id)
        ? Number(id)
        : NaN;
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return { ok: false, reason: "no Telegram user id" };
  }
  const name = displayText(claims.name);
  const username = displayText(claims.preferred_username);
  return {
    ok: true,
    user: {
      userId,
      ...(name !== undefined && { name }),
      ...(username !== undefined && { username }),
    },
  };
}

function jsonPart(part: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function kidOf(token: string): string | undefined {
  const header = jsonPart(token.split(".")[0] ?? "");
  return typeof header?.kid === "string" ? header.kid : undefined;
}

function random(): string {
  return randomBytes(32).toString("base64url");
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** An error code from Telegram, kept short and plain for the log. */
function shortCode(text: string): string {
  return /^[A-Za-z0-9_.-]{1,64}$/.test(text) ? text : "an error";
}

function displayText(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" && value.length <= 256 ? value : undefined;
}
