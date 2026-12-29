import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Secret } from "../../src/shared/config.js";
import type { GithubAppConfig } from "./config.js";
import { parseTokenInput } from "./index.js";
import {
  describeToken,
  EXPIRY_MARGIN_MS,
  INSTALLATION_MS,
  SessionTokens,
  TokenRefusal,
} from "./session-tokens.js";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const T0 = Date.parse("2026-12-14T12:00:00Z");
const FAKE = "ghs_fake_token_for_tests_only";

const SLAVE: GithubAppConfig = { name: "slave", appId: "366444116", keyFile: "/k/slave.pem" };
const OTHER: GithubAppConfig = { name: "other", appId: "42", keyFile: "/k/other.pem" };
/** A sign-in-only App: no key, so never a token's. */
const ENVOY: GithubAppConfig = {
  name: "envoy",
  clientId: "Iv23liENVOYFAKE0",
  clientSecretFile: "/k/envoy-secret",
};

/** The App id a call to the fake GitHub was signed as. */
const issuer = (call: Call): string =>
  String(JSON.parse(Buffer.from(call.auth.split(".")[1] ?? "", "base64url").toString()).iss);

interface Call {
  method: string;
  path: string;
  auth: string;
  body: unknown;
}

/**
 * A fake GitHub: `installed` maps `<app id> <owner/name>` to an installation id;
 * every mint answers a new token that expires an hour after `now()`.
 */
function fakeGithub(installed: Record<string, number>, now: () => number) {
  const calls: Call[] = [];
  let minted = 0;
  let status: number | undefined;
  const fetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const auth = headers.authorization ?? "";
    calls.push({
      method: init?.method ?? "GET",
      path: url.pathname,
      auth,
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    });
    if (status !== undefined) {
      return new Response("{}", { status });
    }
    const issuer = String(
      JSON.parse(Buffer.from(auth.split(".")[1] ?? "", "base64url").toString()).iss,
    );
    const lookup = /^\/repos\/([^/]+\/[^/]+)\/installation$/.exec(url.pathname);
    if (lookup !== null) {
      const id = installed[`${issuer} ${lookup[1]}`];
      return id === undefined
        ? new Response('{"message":"Not Found"}', { status: 404 })
        : Response.json({ id, account: { login: "zmij" } });
    }
    if (/^\/app\/installations\/\d+\/access_tokens$/.test(url.pathname)) {
      minted += 1;
      return Response.json(
        {
          token: `${FAKE}_${minted}`,
          expires_at: new Date(now() + 60 * 60_000).toISOString(),
          permissions: { contents: "write", pull_requests: "write", metadata: "read" },
          repository_selection: "selected",
        },
        { status: 201 },
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof globalThis.fetch;
  return {
    fetch,
    calls,
    refuse: (code: number) => {
      status = code;
    },
  };
}

const REPOS = ["zmij/teleclaude", "zmij/other", "zmij/elsewhere"];

function setUp(
  apps: GithubAppConfig[],
  installed: Record<string, number> = {},
  own?: () => Promise<Secret | undefined>,
  repos: string[] = REPOS,
) {
  let now = T0;
  const clock = () => now;
  const github = fakeGithub(installed, clock);
  const logs: string[] = [];
  const tokens = new SessionTokens({
    apps,
    repos,
    ...(own !== undefined && { ownToken: own, ownSource: "token-command" as const }),
    fetch: github.fetch,
    now: clock,
    readKey: async () => privateKey,
    log: (event, _text, attributes) => logs.push(`${event} ${JSON.stringify(attributes)}`),
  });
  return {
    tokens,
    github,
    logs,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("SessionTokens with the bot's GitHub Apps", () => {
  it("mints an installation token narrowed to the repository, signed as the App", async () => {
    const { tokens, github } = setUp([SLAVE], { "366444116 zmij/teleclaude": 77 });
    const token = await tokens.token("Zmij/TeleClaude");
    expect(token.token.reveal()).toBe(`${FAKE}_1`);
    expect(token.as).toEqual({
      kind: "app",
      app: "slave",
      account: "zmij",
      permissions: { contents: "write", pull_requests: "write", metadata: "read" },
      repositories: "selected",
    });
    expect(github.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      "GET /repos/zmij/teleclaude/installation",
      "POST /app/installations/77/access_tokens",
    ]);
    // Narrowed to the one repository; every permission the installation grants (write included).
    expect(github.calls[1]?.body).toEqual({ repositories: ["teleclaude"] });
    const [header, payload, signature] = (
      github.calls[0]?.auth.slice("Bearer ".length) ?? ""
    ).split(".") as [string, string, string];
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({
      iat: T0 / 1000 - 60,
      exp: T0 / 1000 + 540,
      iss: "366444116",
    });
    expect(
      createVerify("RSA-SHA256")
        .update(`${header}.${payload}`)
        .verify(createPublicKey(privateKey), signature, "base64url"),
    ).toBe(true);
  });

  it("hands the same token out until shortly before it expires, then mints another", async () => {
    const { tokens, github, advance } = setUp([SLAVE], { "366444116 zmij/teleclaude": 77 });
    const first = await tokens.token("zmij/teleclaude");
    advance(60 * 60_000 - EXPIRY_MARGIN_MS - 1);
    expect((await tokens.token("zmij/teleclaude")).token.reveal()).toBe(first.token.reveal());
    advance(2);
    expect((await tokens.token("zmij/teleclaude")).token.reveal()).toBe(`${FAKE}_2`);
    // The installation was looked up again once it was older than INSTALLATION_MS.
    expect(INSTALLATION_MS).toBeLessThan(60 * 60_000);
    expect(github.calls.filter((call) => call.method === "POST")).toHaveLength(2);
  });

  it("mints once for callers asking at the same time", async () => {
    const { tokens, github } = setUp([SLAVE], { "366444116 zmij/teleclaude": 77 });
    const [a, b] = await Promise.all([
      tokens.token("zmij/teleclaude"),
      tokens.token("zmij/teleclaude"),
    ]);
    expect(a.token.reveal()).toBe(b.token.reveal());
    expect(github.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("takes the first of the bot's Apps installed on the repository, or the one named", async () => {
    const { tokens } = setUp([OTHER, SLAVE], {
      "366444116 zmij/teleclaude": 77,
      "42 zmij/other": 5,
      "366444116 zmij/other": 6,
    });
    expect((await tokens.token("zmij/teleclaude")).as).toMatchObject({ app: "slave" });
    expect((await tokens.token("zmij/other")).as).toMatchObject({ app: "other" });
    expect((await tokens.token("zmij/other", "slave")).as).toMatchObject({ app: "slave" });
  });

  it("mints one token per repository, each narrowed to it", async () => {
    const { tokens, github } = setUp([SLAVE], {
      "366444116 zmij/teleclaude": 77,
      "366444116 zmij/other": 77,
    });
    const a = await tokens.token("zmij/teleclaude");
    const b = await tokens.token("zmij/other");
    expect(a.token.reveal()).not.toBe(b.token.reveal());
    expect(github.calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([
      { repositories: ["teleclaude"] },
      { repositories: ["other"] },
    ]);
  });

  it("refuses a repository the bot isn't configured for, whatever is installed", async () => {
    const { tokens, github } = setUp(
      [SLAVE],
      { "366444116 zmij/secret": 77 },
      async () => new Secret("ghp_owner_fake"),
    );
    await expect(tokens.token("zmij/secret")).rejects.toThrow(
      /zmij\/secret isn't configured for this bot \(its extensions.github.repos: zmij\/teleclaude/,
    );
    expect(github.calls).toEqual([]);
  });

  it("falls back to the bot's configured token on a configured repository no App is on, saying so", async () => {
    const { tokens, logs } = setUp(
      [OTHER, SLAVE],
      { "366444116 zmij/teleclaude": 77 },
      async () => new Secret("ghp_owner_fake"),
    );
    const token = await tokens.token("zmij/elsewhere");
    expect(token.token.reveal()).toBe("ghp_owner_fake");
    expect(token.as).toEqual({ kind: "configured", source: "token-command" });
    expect(token.note).toMatch(
      /none of the bot's GitHub Apps \(other, slave\) is installed on zmij\/elsewhere, so this is the bot's configured GitHub token \(token-command\)/,
    );
    expect(token.note).not.toMatch(/owner/);
    expect(describeToken(token, "zmij/elsewhere")).toMatch(/Note: none of the bot's GitHub Apps/);
    expect(tokens.describe()).toMatch(
      /no App is installed on zmij\/elsewhere: sessions get the bot's configured GitHub token \(token-command\) there/,
    );
    expect(logs.join("\n")).not.toContain("ghp_owner_fake");
    // Naming an App asks for that App: no fallback.
    await expect(tokens.token("zmij/elsewhere", "slave")).rejects.toThrow(
      /the GitHub App slave isn't installed on zmij\/elsewhere: install it there/,
    );
  });

  it("names the configured repositories no App covers in status, once checked", async () => {
    const { tokens } = setUp([SLAVE], { "366444116 zmij/teleclaude": 77 });
    expect(tokens.describe()).not.toMatch(/no App is installed/);
    await tokens.checkCoverage();
    expect(tokens.describe()).toMatch(
      /no App is installed on zmij\/other, zmij\/elsewhere: sessions get no token there \(install the App\)/,
    );
  });

  it("checks again when an App's installation changes, and says no token without a source", async () => {
    const installed: Record<string, number> = { "366444116 zmij/teleclaude": 77 };
    const { tokens } = setUp([SLAVE], installed);
    await tokens.checkCoverage();
    expect(tokens.describe()).toMatch(/no App is installed on zmij\/other, zmij\/elsewhere/);
    // Installed on every repository of the account (the webhook's installation event).
    installed["366444116 zmij/other"] = 78;
    installed["366444116 zmij/elsewhere"] = 78;
    await tokens.installationsChanged();
    expect(tokens.describe()).not.toMatch(/no App is installed/);
  });

  it("says no token there when the bot has no configured source, whatever ownToken is", async () => {
    const tokens = new SessionTokens({
      apps: [SLAVE],
      repos: ["zmij/other"],
      ownToken: async () => undefined,
      fetch: fakeGithub({}, () => T0).fetch,
      now: () => T0,
      readKey: async () => privateKey,
    });
    await tokens.checkCoverage();
    expect(tokens.describe()).toMatch(/sessions get no token there \(install the App\)/);
  });

  it("names each App's own gaps when the bot has several", async () => {
    const { tokens } = setUp([OTHER, SLAVE], {
      "366444116 zmij/teleclaude": 77,
      "42 zmij/other": 5,
    });
    await tokens.checkCoverage();
    expect(tokens.gaps("slave")).toEqual(["zmij/other", "zmij/elsewhere"]);
    expect(tokens.gaps("other")).toEqual(["zmij/teleclaude", "zmij/elsewhere"]);
    expect(tokens.describe()).toMatch(
      /; other isn't installed on zmij\/teleclaude, zmij\/elsewhere; slave isn't installed on zmij\/other, zmij\/elsewhere; no App is installed on zmij\/elsewhere/,
    );
  });

  it("refuses, saying why: no repository, an App the bot lacks, none installed, GitHub's no", async () => {
    const { tokens, github } = setUp([OTHER, SLAVE], { "42 zmij/teleclaude": 1 });
    await expect(tokens.token()).rejects.toThrow(/name the repository/);
    await expect(tokens.token("not a repo")).rejects.toThrow(/owner\/name/);
    await expect(tokens.token("zmij/teleclaude", "third")).rejects.toThrow(
      /no GitHub App third \(its Apps: other, slave\)/,
    );
    await expect(tokens.token("zmij/elsewhere")).rejects.toThrow(
      /none of the bot's GitHub Apps \(other, slave\) is installed on zmij\/elsewhere, and the bot has no token of its own to fall back to: install the App on zmij\/elsewhere/,
    );
    await expect(tokens.token("zmij/elsewhere", "slave")).rejects.toThrow(
      /the GitHub App slave isn't installed/,
    );
    github.refuse(401);
    const refused = tokens.token("zmij/teleclaude").catch((error: unknown) => error);
    await expect(refused).resolves.toBeInstanceOf(TokenRefusal);
    expect(String(await refused)).toMatch(/signature \(401\)/);
  });

  it("asks again where an App wasn't installed: one installed a minute ago works at once", async () => {
    const installed: Record<string, number> = {};
    const { tokens } = setUp([SLAVE], installed);
    await expect(tokens.token("zmij/teleclaude")).rejects.toThrow(/isn't installed/);
    installed["366444116 zmij/teleclaude"] = 9;
    expect((await tokens.token("zmij/teleclaude")).as).toMatchObject({ app: "slave" });
  });

  it("never logs or tells a token", async () => {
    const { tokens, logs } = setUp([SLAVE], { "366444116 zmij/teleclaude": 77 });
    await tokens.token("zmij/teleclaude");
    expect(logs.join("\n")).not.toContain(FAKE);
    expect(tokens.describe()).toMatch(/act as the App on GitHub: slave/);
  });
});

describe("SessionTokens with a sign-in-only App", () => {
  it("never picks it for the bot's default App, nor looks up where it is installed", async () => {
    const { tokens, github } = setUp([ENVOY, SLAVE], { "366444116 zmij/teleclaude": 5 });
    expect((await tokens.token("zmij/teleclaude")).as).toMatchObject({ kind: "app", app: "slave" });
    await tokens.checkCoverage();
    await tokens.installationsChanged();
    // Every call to GitHub is signed as the App with a key.
    expect(github.calls.length).toBeGreaterThan(0);
    expect(new Set(github.calls.map(issuer))).toEqual(new Set(["366444116"]));
    expect(tokens.gaps("envoy")).toEqual([]);
    expect(tokens.describe()).toMatch(
      /act as the App on GitHub: slave; sign-in only \(no key, never used for tokens\): envoy/,
    );
  });

  it("refuses it named, by a caller or a role, saying it is sign-in only", async () => {
    const { tokens } = setUp([ENVOY, SLAVE], { "366444116 zmij/teleclaude": 5 });
    await expect(tokens.token("zmij/teleclaude", "envoy")).rejects.toThrow(
      /the GitHub App envoy is sign-in only .* it mints no installation tokens/,
    );
    // A role bound to it falls through to the bot's default App, saying why.
    const token = await tokens.token("zmij/teleclaude", { roles: [{ role: "dev", app: "envoy" }] });
    expect(token.as).toMatchObject({ app: "slave" });
    expect(token.note).toMatch(/role dev's App envoy is sign-in only \(no key\)/);
    // A sandbox acts as its roles' App or none: refused.
    await expect(
      tokens.token("zmij/teleclaude", { sandbox: true, roles: [{ role: "dev", app: "envoy" }] }),
    ).rejects.toThrow(/role dev's App envoy is sign-in only/);
  });

  it("alone, gives no access: the configured token if there is one, else none", async () => {
    const own = setUp([ENVOY], {}, async () => new Secret("ghp_owner_fake"));
    expect(own.tokens.usesApps).toBe(false);
    expect((await own.tokens.token("zmij/teleclaude")).as).toEqual({
      kind: "configured",
      source: "token-command",
    });
    await expect(own.tokens.token("zmij/teleclaude", "envoy")).rejects.toThrow(/sign-in only/);
    await own.tokens.checkCoverage();
    expect(own.github.calls).toEqual([]);
    expect(own.tokens.describe()).toMatch(/as it is .*; sign-in only .*: envoy/);
    const none = setUp([ENVOY]);
    expect(none.tokens.hasAccess).toBe(false);
    await expect(none.tokens.token("zmij/teleclaude")).rejects.toThrow(/no GitHub access yet/);
    expect(none.tokens.describe()).toMatch(/no GitHub access yet.*; sign-in only .*: envoy/);
  });
});

describe("SessionTokens without an App", () => {
  it("hands out the bot's configured token as it is, for a configured repository or none", async () => {
    const { tokens, github } = setUp([], {}, async () => new Secret("ghp_owner_fake"));
    expect((await tokens.token()).token.reveal()).toBe("ghp_owner_fake");
    const forRepo = await tokens.token("zmij/teleclaude");
    expect(forRepo.as).toEqual({ kind: "configured", source: "token-command" });
    expect(forRepo.note).toBeUndefined();
    await expect(tokens.token("zmij/secret")).rejects.toThrow(/isn't configured for this bot/);
    await tokens.checkCoverage();
    expect(github.calls).toEqual([]);
    expect(tokens.describe()).toMatch(
      /the bot's configured GitHub token \(token-command\) as it is.*as whoever it belongs to/,
    );
    expect(tokens.describe()).not.toMatch(/owner/);
  });

  it("refuses an App, and says when the token can't be read", async () => {
    const { tokens } = setUp([], {}, async () => undefined);
    await expect(tokens.token(undefined, "slave")).rejects.toThrow(/has no GitHub App/);
    await expect(tokens.token()).rejects.toThrow(/couldn't be read/);
  });
});

describe("github_token's input and text", () => {
  it("takes a repository and an App, nothing else", () => {
    expect(parseTokenInput({})).toEqual({});
    expect(parseTokenInput({ repo: "zmij/teleclaude", app: "slave" })).toEqual({
      repo: "zmij/teleclaude",
      app: "slave",
    });
    expect(parseTokenInput({ repo: "../x" })).toMatch(/owner\/name/);
    expect(parseTokenInput({ app: "Slave!" })).toMatch(/app/);
    expect(parseTokenInput({ scope: "all" })).toMatch(/unknown field/);
  });

  it("says whose the token is and how to use it", () => {
    const text = describeToken(
      {
        token: new Secret("ghs_x"),
        expiresAt: "2026-12-14T13:00:00Z",
        as: { kind: "app", app: "slave", account: "zmij", permissions: { contents: "write" } },
      },
      "zmij/teleclaude",
    );
    expect(text).toContain("for zmij/teleclaude");
    expect(text).toContain("GitHub App slave on zmij");
    expect(text).toContain("contents:write");
    expect(text).toContain("2026-12-14T13:00:00Z");
    expect(text.split("\n")).toContain("ghs_x");
    expect(
      describeToken(
        { token: new Secret("ghp_y"), as: { kind: "configured", source: "token-file" } },
        undefined,
      ),
    ).toMatch(/the bot's configured GitHub token \(token-file\), not an App's/);
  });
});
