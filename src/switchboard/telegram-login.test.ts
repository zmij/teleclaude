import { generateKeyPairSync, type JsonWebKey, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FakeTelegramLogin } from "../../test/fixtures/fake-telegram-login.js";
import { Secret } from "../shared/config.js";
import { checkIdToken, keysOf, LOGIN_FLOW_TTL_MS, TelegramLogin } from "./telegram-login.js";

const T0 = Date.parse("2026-12-28T12:00:00Z");
const CLIENT = "123456";
const REDIRECT = "https://apps.example.test/tlc/_tc/auth/telegram/callback";

function setup() {
  const clock = { now: T0 };
  const fake = new FakeTelegramLogin(CLIENT, () => clock.now);
  const login = new TelegramLogin({
    clientId: CLIENT,
    clientSecret: async () => new Secret(fake.secret),
    redirectUri: REDIRECT,
    fetch: fake.fetch,
    now: () => clock.now,
  });
  return { clock, fake, login };
}

function keysFor(fake: FakeTelegramLogin): Map<string, JsonWebKey> {
  return keysOf(fake.jwks);
}

const expectFor = (nonce = "n1") => ({ clientId: CLIENT, nonce, nowMs: T0 });

describe("checkIdToken", () => {
  it("accepts a token Telegram signed for the bot, with the person's id and names", () => {
    const { fake } = setup();
    const token = fake.token(fake.claims({ id: 42, name: "Ann", username: "ann" }, "n1"));
    expect(checkIdToken(token, keysFor(fake), expectFor())).toEqual({
      ok: true,
      user: { userId: 42, name: "Ann", username: "ann" },
    });
  });

  it("takes an id written as a string, and aud as a list", () => {
    const { fake } = setup();
    const token = fake.token({ ...fake.claims({ id: 42 }, "n1"), id: "42", aud: [CLIENT] });
    expect(checkIdToken(token, keysFor(fake), expectFor())).toMatchObject({
      ok: true,
      user: { userId: 42 },
    });
  });

  it("refuses a tampered token, another issuer or client, stale or future tokens", () => {
    const { fake } = setup();
    const keys = keysFor(fake);
    const good = fake.claims({ id: 42 }, "n1");
    const [head, , signature] = fake.token(good).split(".");
    const forged = `${head}.${Buffer.from(JSON.stringify({ ...good, id: 1 })).toString("base64url")}.${signature}`;
    const reason = (token: string) => {
      const checked = checkIdToken(token, keys, expectFor());
      return checked.ok ? "ok" : checked.reason;
    };
    expect(reason(forged)).toBe("bad signature");
    expect(reason(fake.token({ ...good, iss: "https://evil.test" }))).toBe("another issuer");
    expect(reason(fake.token({ ...good, aud: "999" }))).toBe("for another client");
    // exp an hour after iat (Telegram's example); 5 minutes of skew, as launch data.
    const stale = { ...good, iat: T0 / 1000 - 4000, exp: T0 / 1000 - 400 };
    expect(reason(fake.token(stale))).toBe("expired");
    expect(reason(fake.token({ ...good, iat: T0 / 1000 + 600 }))).toBe("from the future");
    expect(reason(fake.token({ ...good, nonce: "other" }))).toBe("another nonce");
  });

  it("refuses missing fields: no id, no exp, no iat, not a JWT", () => {
    const { fake } = setup();
    const keys = keysFor(fake);
    const good = fake.claims({ id: 42 }, "n1");
    const without = (key: string) => {
      const claims = { ...good };
      delete claims[key];
      const checked = checkIdToken(fake.token(claims), keys, expectFor());
      return checked.ok ? "ok" : checked.reason;
    };
    expect(without("id")).toBe("no Telegram user id");
    expect(without("exp")).toBe("expired");
    expect(without("iat")).toBe("from the future");
    expect(without("aud")).toBe("for another client");
    // Without a nonce claim the flow's state and PKCE still bind it.
    expect(without("nonce")).toBe("ok");
    expect(checkIdToken("not.a.jwt", keys, expectFor())).toMatchObject({ ok: false });
    expect(checkIdToken("abc", keys, expectFor())).toEqual({ ok: false, reason: "not a JWT" });
  });

  it("refuses alg none and HS256, unknown keys and a key of another kind", () => {
    const { fake } = setup();
    const keys = keysFor(fake);
    const claims = fake.claims({ id: 42 }, "n1");
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const none = `${Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")}.${body}.`;
    expect(checkIdToken(none, keys, expectFor())).toMatchObject({ ok: false });
    expect(checkIdToken(fake.token(claims, { alg: "HS256" }), keys, expectFor())).toEqual({
      ok: false,
      reason: "algorithm HS256 not accepted",
    });
    expect(checkIdToken(fake.token(claims, { kid: "other" }), keys, expectFor())).toEqual({
      ok: false,
      reason: "no key for the token",
    });
    expect(checkIdToken(fake.token(claims, { alg: "ES256" }), keys, expectFor())).toEqual({
      ok: false,
      reason: "the key doesn't match the algorithm",
    });
  });

  it("verifies ES256 and EdDSA tokens, as Telegram may sign them", () => {
    const claims = {
      iss: "https://oauth.telegram.org",
      aud: CLIENT,
      iat: T0 / 1000,
      exp: T0 / 1000 + 3600,
      id: 7,
    };
    const jwt = (alg: string, kid: string, signer: (data: Buffer) => Buffer) => {
      const head = Buffer.from(JSON.stringify({ alg, kid })).toString("base64url");
      const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
      return `${head}.${body}.${signer(Buffer.from(`${head}.${body}`)).toString("base64url")}`;
    };
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const ed = generateKeyPairSync("ed25519");
    const keys = keysOf({
      keys: [
        { ...ec.publicKey.export({ format: "jwk" }), kid: "e", alg: "ES256" },
        { ...ed.publicKey.export({ format: "jwk" }), kid: "d", alg: "EdDSA" },
      ],
    });
    const es = jwt("ES256", "e", (data) =>
      sign("sha256", data, { key: ec.privateKey, dsaEncoding: "ieee-p1363" }),
    );
    const eddsa = jwt("EdDSA", "d", (data) => sign(null, data, ed.privateKey));
    expect(checkIdToken(es, keys, expectFor())).toMatchObject({ ok: true, user: { userId: 7 } });
    expect(checkIdToken(eddsa, keys, expectFor())).toMatchObject({ ok: true, user: { userId: 7 } });
  });
});

describe("TelegramLogin", () => {
  it("starts the code flow with PKCE S256, state and nonce, for the bot's client id", () => {
    const { login } = setup();
    const started = login.start({ app: "demo", popup: false });
    const url = new URL(started.url);
    expect(`${url.origin}${url.pathname}`).toBe("https://oauth.telegram.org/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT,
      redirect_uri: REDIRECT,
      response_type: "code",
      scope: "openid profile",
      state: started.state,
      code_challenge_method: "S256",
    });
    expect(url.searchParams.get("nonce")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(started.binding).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(started.binding).not.toBe(started.state);
  });

  it("finishes once: exchanges the code with Basic auth and the verifier, then checks the token", async () => {
    const { fake, login } = setup();
    const started = login.start({ app: "demo", returnTo: "/tlc/apps/demo/x", popup: true });
    const back = new URL(fake.approve(started.url, { id: 42, name: "Ann" }), "https://h.test");
    const params = {
      state: started.state,
      code: back.searchParams.get("code") ?? undefined,
      error: undefined,
      binding: started.binding,
    };
    expect(await login.finish(params)).toEqual({
      ok: true,
      target: { app: "demo", returnTo: "/tlc/apps/demo/x", popup: true },
      user: { userId: 42, name: "Ann" },
    });
    const request = fake.tokenRequests[0];
    expect(request?.authorization).toMatch(/^Basic /);
    expect(request?.form.get("client_id")).toBe(CLIENT);
    expect(request?.form.get("redirect_uri")).toBe(REDIRECT);
    // A replay of the same callback finds nothing.
    expect(await login.finish(params)).toEqual({ ok: false, reason: "unknown or used state" });
  });

  it("refuses a callback in another browser, after 10 minutes, or one Telegram refused", async () => {
    const { fake, login, clock } = setup();
    const first = login.start({ app: "demo", popup: false });
    const code = (url: string) =>
      new URL(fake.approve(url, { id: 42 }), "https://h.test").searchParams.get("code") ??
      undefined;
    expect(
      await login.finish({
        state: first.state,
        code: code(first.url),
        error: undefined,
        binding: "someone-else",
      }),
    ).toMatchObject({ ok: false, reason: "another browser", target: { app: "demo" } });
    const second = login.start({ app: "demo", popup: false });
    clock.now += LOGIN_FLOW_TTL_MS;
    expect(
      await login.finish({
        state: second.state,
        code: code(second.url),
        error: undefined,
        binding: second.binding,
      }),
    ).toMatchObject({ ok: false, reason: "expired" });
    const third = login.start({ app: "demo", popup: false });
    expect(
      await login.finish({
        state: third.state,
        code: undefined,
        error: "access_denied",
        binding: third.binding,
      }),
    ).toMatchObject({ ok: false, reason: "Telegram said access_denied" });
    // The secret was never sent for a flow that failed before the exchange.
    expect(fake.tokenRequests).toHaveLength(0);
  });

  it("says why the exchange failed, without the code or the secret", async () => {
    const { fake, login } = setup();
    const started = login.start({ app: "demo", popup: false });
    const outcome = await login.finish({
      state: started.state,
      code: "not-a-code",
      error: undefined,
      binding: started.binding,
    });
    expect(outcome).toMatchObject({
      ok: false,
      reason: "the token endpoint answered 400 (invalid_grant)",
    });
    expect(JSON.stringify(outcome)).not.toContain(fake.secret);
    expect(JSON.stringify(outcome)).not.toContain("not-a-code");
  });

  it("fetches Telegram's keys once, and again only for a key it doesn't know", async () => {
    const { fake, login } = setup();
    for (const id of [1, 2]) {
      const started = login.start({ app: "demo", popup: false });
      const back = new URL(fake.approve(started.url, { id }), "https://h.test");
      await login.finish({
        state: started.state,
        code: back.searchParams.get("code") ?? undefined,
        error: undefined,
        binding: started.binding,
      });
    }
    expect(fake.jwksFetches).toBe(1);
  });
});
