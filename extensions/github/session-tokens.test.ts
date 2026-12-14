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

function setUp(
  apps: GithubAppConfig[],
  installed: Record<string, number> = {},
  own?: () => Promise<Secret | undefined>,
) {
  let now = T0;
  const clock = () => now;
  const github = fakeGithub(installed, clock);
  const logs: string[] = [];
  const tokens = new SessionTokens({
    apps,
    ...(own !== undefined && { ownToken: own }),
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
  it("mints an installation token with the installation's permissions, signed as the App", async () => {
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
    // No body: no narrowing, the token carries what the installation grants (write included).
    expect(github.calls[1]?.body).toBeUndefined();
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

  it("refuses, saying why: no repository, an App the bot lacks, none installed, GitHub's no", async () => {
    const { tokens, github } = setUp([OTHER, SLAVE], { "42 zmij/teleclaude": 1 });
    await expect(tokens.token()).rejects.toThrow(/name the repository/);
    await expect(tokens.token("not a repo")).rejects.toThrow(/owner\/name/);
    await expect(tokens.token("zmij/teleclaude", "third")).rejects.toThrow(
      /no GitHub App third \(its Apps: other, slave\)/,
    );
    await expect(tokens.token("zmij/elsewhere")).rejects.toThrow(
      /none of the bot's GitHub Apps \(other, slave\) is installed on zmij\/elsewhere/,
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

describe("SessionTokens without an App", () => {
  it("hands out the owner's own token as it is, for any repository or none", async () => {
    const { tokens, github } = setUp([], {}, async () => new Secret("ghp_owner_fake"));
    expect((await tokens.token()).token.reveal()).toBe("ghp_owner_fake");
    const forRepo = await tokens.token("zmij/teleclaude");
    expect(forRepo.as).toEqual({ kind: "personal" });
    expect(github.calls).toEqual([]);
    expect(tokens.describe()).toMatch(/the owner's own GitHub token as it is.*act as the owner/);
  });

  it("refuses an App, and says when the token can't be read", async () => {
    const { tokens } = setUp([], {}, async () => undefined);
    await expect(tokens.token(undefined, "slave")).rejects.toThrow(/uses no GitHub App/);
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
      describeToken({ token: new Secret("ghp_y"), as: { kind: "personal" } }, undefined),
    ).toMatch(/the bot owner's own GitHub token: you act as the owner/);
  });
});
