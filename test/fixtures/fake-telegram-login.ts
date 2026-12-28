import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";

/** The person Telegram signs in, as the fake puts them in the ID token. */
export interface FakeTelegramUser {
  id: number;
  name?: string;
  username?: string;
}

/**
 * A fake of Telegram's "Log In with Telegram" (OpenID Connect) for tests,
 * never the real network: `approve(url, user)` plays the person confirming in
 * Telegram and gives the callback address; the token endpoint checks Basic
 * auth, the code (once), PKCE S256 and the redirect URI, and answers with an
 * ID token signed with a key the JWKS endpoint publishes.
 */
export class FakeTelegramLogin {
  readonly clientId: string;
  readonly secret = "TEST-client-secret-not-real";
  readonly kid = "oidc-test-1";
  readonly tokenRequests: { authorization: string; form: URLSearchParams }[] = [];
  jwksFetches = 0;
  /** Claims to put over the usual ones in the next tokens (e.g. to break them). */
  override: Record<string, unknown> = {};
  now: () => number;
  readonly #key: KeyObject;
  readonly #public: Record<string, unknown>;
  readonly #codes = new Map<
    string,
    { challenge: string; redirect: string; nonce: string; user: FakeTelegramUser }
  >();

  constructor(clientId: string, now: () => number) {
    this.clientId = clientId;
    this.now = now;
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    this.#key = pair.privateKey;
    this.#public = { ...pair.publicKey.export({ format: "jwk" }), kid: this.kid, alg: "RS256" };
  }

  /** The person confirms in Telegram: the callback address (path and query) the browser goes to. */
  approve(authorizeUrl: string, user: FakeTelegramUser): string {
    const url = new URL(authorizeUrl);
    const params = url.searchParams;
    const code = randomBytes(16).toString("hex");
    this.#codes.set(code, {
      challenge: params.get("code_challenge") ?? "",
      redirect: params.get("redirect_uri") ?? "",
      nonce: params.get("nonce") ?? "",
      user,
    });
    const back = new URL(params.get("redirect_uri") ?? "");
    back.search = new URLSearchParams({ code, state: params.get("state") ?? "" }).toString();
    return `${back.pathname}${back.search}`;
  }

  /** The person declines: the callback address with an error. */
  deny(authorizeUrl: string): string {
    const params = new URL(authorizeUrl).searchParams;
    const back = new URL(params.get("redirect_uri") ?? "");
    back.search = new URLSearchParams({
      error: "access_denied",
      state: params.get("state") ?? "",
    }).toString();
    return `${back.pathname}${back.search}`;
  }

  /** Signs a token with the published key (or as told). */
  token(claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
    const head = Buffer.from(
      JSON.stringify({ alg: "RS256", typ: "JWT", kid: this.kid, ...header }),
    ).toString("base64url");
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const signature = sign("sha256", Buffer.from(`${head}.${body}`), this.#key);
    return `${head}.${body}.${signature.toString("base64url")}`;
  }

  /** The usual claims for a person. */
  claims(user: FakeTelegramUser, nonce: string): Record<string, unknown> {
    const now = Math.floor(this.now() / 1000);
    return {
      iss: "https://oauth.telegram.org",
      aud: this.clientId,
      sub: "opaque-subject",
      iat: now,
      exp: now + 3600,
      nonce,
      id: user.id,
      ...(user.name !== undefined && { name: user.name }),
      ...(user.username !== undefined && { preferred_username: user.username }),
      ...this.override,
    };
  }

  get jwks(): { keys: Record<string, unknown>[] } {
    return { keys: [this.#public] };
  }

  readonly fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://oauth.telegram.org/.well-known/jwks.json") {
      this.jwksFetches += 1;
      return Response.json(this.jwks);
    }
    if (url !== "https://oauth.telegram.org/token" || init.method !== "POST") {
      return new Response("not found", { status: 404 });
    }
    const headers = new Headers(init.headers);
    const form = new URLSearchParams(String(init.body));
    const authorization = headers.get("authorization") ?? "";
    this.tokenRequests.push({ authorization, form });
    const expected = `Basic ${Buffer.from(`${this.clientId}:${this.secret}`).toString("base64")}`;
    if (authorization !== expected) {
      return Response.json({ error: "invalid_client" }, { status: 401 });
    }
    const code = form.get("code") ?? "";
    const pending = this.#codes.get(code);
    this.#codes.delete(code);
    if (
      pending === undefined ||
      form.get("grant_type") !== "authorization_code" ||
      form.get("redirect_uri") !== pending.redirect ||
      createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url") !== pending.challenge
    ) {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    return Response.json({
      access_token: "fake-access",
      token_type: "Bearer",
      expires_in: 3600,
      id_token: this.token(this.claims(pending.user, pending.nonce)),
    });
  }) as typeof fetch;
}
