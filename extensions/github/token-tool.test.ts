import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Caller, ExtensionDefinition } from "../../src/extension-sdk/index.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { type GithubExtensionHandle, githubExtension } from "./index.js";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const FAKE_APP_TOKEN = "ghs_fake_app_token_for_tests";
const FAKE_OWN_TOKEN = "ghp_fake_owner_token_for_tests";
/** One of the bot's GitHub Apps, as `extensions.github.apps` lists it. */
const SLAVE = { name: "slave", "app-id": 366444116, key: "/k/slave.pem" };
const CALLER: Caller = { identity: "id-1", roles: [], maySendTo: () => true };

describe("github_token, through the extension host", () => {
  let dir: string;
  let store: MessageStore;
  let logs: string[];
  const hosts: ExtensionHost[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-token-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    logs = [];
  });

  afterEach(async () => {
    for (const host of hosts.splice(0)) {
      await host.stop();
    }
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** The extension on a bot with `access` (its `extensions.github`); GitHub is a fake. */
  async function start(access: Record<string, unknown>) {
    const requests: { path: string; auth: string }[] = [];
    const fetchFake = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      const auth = ((init?.headers ?? {}) as Record<string, string>).authorization ?? "";
      requests.push({ path: url.pathname, auth });
      if (url.pathname === "/repos/zmij/teleclaude/installation") {
        return Response.json({ id: 77, account: { login: "zmij" } });
      }
      if (url.pathname === "/app/installations/77/access_tokens") {
        return Response.json(
          {
            token: FAKE_APP_TOKEN,
            expires_at: "2099-01-01T00:00:00Z",
            permissions: { contents: "write" },
          },
          { status: 201 },
        );
      }
      if (url.pathname === "/repos/zmij/teleclaude") {
        return Response.json({ full_name: "zmij/teleclaude" });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const events = new Logger({
      level: "debug",
      sinks: [(record) => logs.push(JSON.stringify(record))],
    });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      staleAfterMs: () => 0,
      post: async () => {},
      now: () => Date.now(),
    });
    const handle: GithubExtensionHandle = {};
    const definition = githubExtension(
      { fetch: fetchFake, env: { GH: FAKE_OWN_TOKEN }, readKey: async () => privateKey },
      handle,
    );
    const host = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: [
        {
          name: "github",
          value: { access },
          where: "config: test",
        },
      ],
      load: async () => definition as unknown as ExtensionDefinition,
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
    });
    hosts.push(host);
    await host.start();
    return { host, handle, requests };
  }

  it("gives a session the App's installation token, as text and as data, and status says whose", async () => {
    const { host, requests } = await start({ apps: [SLAVE], repos: ["zmij/teleclaude"] });
    expect(host.tools().map((tool) => tool.name)).toContain("github_token");
    const answer = await host.callTool("github_token", { repo: "zmij/teleclaude" }, CALLER);
    expect(answer.error).toBeUndefined();
    expect(answer.data).toEqual({
      token: FAKE_APP_TOKEN,
      expiresAt: "2099-01-01T00:00:00Z",
      as: { app: "slave" },
    });
    expect(answer.text).toContain(FAKE_APP_TOKEN);
    expect(answer.text).toContain("GitHub App slave");
    expect(requests.map((request) => request.path)).toEqual([
      "/repos/zmij/teleclaude/installation",
      "/app/installations/77/access_tokens",
    ]);
    expect(host.describe().join("\n")).toMatch(/act as the App on GitHub: slave/);
    expect(host.skill()).toContain("teleclaude git-credential");
    // Logged that it was given, never the token itself.
    expect(logs.join("\n")).toContain("session_token.given");
    expect(logs.join("\n")).not.toContain(FAKE_APP_TOKEN);
  });

  it("refuses without a repository when the bot uses an App", async () => {
    const { host } = await start({ apps: [SLAVE] });
    const answer = await host.callTool("github_token", {}, CALLER);
    expect(answer).toMatchObject({ error: true });
    expect(answer.text).toMatch(/name the repository/);
    expect(answer.data).toBeUndefined();
  });

  it("gives the bot's configured token without an App, and status names its source", async () => {
    const { host, requests } = await start({ "token-env": "GH", repos: ["zmij/teleclaude"] });
    const answer = await host.callTool("github_token", {}, CALLER);
    expect(answer.data).toEqual({ token: FAKE_OWN_TOKEN, as: { configured: "token-env" } });
    expect(answer.text).toMatch(/the bot's configured GitHub token \(token-env\)/);
    expect(answer.text).not.toMatch(/owner's/);
    expect(requests).toEqual([]);
    expect(host.describe().join("\n")).toMatch(
      /the bot's configured GitHub token \(token-env\) as it is/,
    );
  });

  it("falls back to the bot's configured token where no App is installed, and says so", async () => {
    const { host } = await start({
      apps: [SLAVE],
      "token-env": "GH",
      repos: ["zmij/teleclaude", "zmij/elsewhere"],
    });
    const answer = await host.callTool("github_token", { repo: "zmij/elsewhere" }, CALLER);
    expect(answer.error).toBeUndefined();
    expect(answer.data).toMatchObject({ token: FAKE_OWN_TOKEN, as: { configured: "token-env" } });
    expect(String((answer.data as { note?: unknown }).note)).toMatch(
      /isn't installed on zmij\/elsewhere, so this is the bot's configured GitHub token \(token-env\)/,
    );
    expect(answer.text).toMatch(/Note: the GitHub App slave isn't installed on zmij\/elsewhere/);
    expect(host.describe().join("\n")).toMatch(
      /no App is installed on zmij\/elsewhere: sessions get the bot's configured GitHub token \(token-env\) there/,
    );
    const refused = await host.callTool("github_token", { repo: "zmij/secret" }, CALLER);
    expect(refused).toMatchObject({ error: true });
    expect(refused.text).toMatch(/zmij\/secret isn't configured for this bot/);
  });

  it("takes a new App from a reloaded config and mints its tokens, without a restart", async () => {
    const { host } = await start({ apps: [SLAVE], repos: ["zmij/teleclaude"] });
    const before = await host.callTool(
      "github_token",
      { repo: "zmij/teleclaude", app: "newbie" },
      CALLER,
    );
    expect(before).toMatchObject({ error: true });
    expect(before.text).toMatch(/no GitHub App newbie/);
    const NEWBIE = { name: "newbie", "app-id": 2, key: "/k/newbie.pem" };
    const sections = [
      {
        name: "github",
        value: { access: { apps: [SLAVE, NEWBIE], repos: ["zmij/teleclaude"] } },
        where: "config: test",
      },
    ];
    // A section the extension's parser refuses is refused before anything changes.
    expect(() =>
      host.checkSections([
        { ...sections[0], value: { access: { apps: [{ name: "Bad Name!" }] } } } as never,
      ]),
    ).toThrow(/config: test/);
    host.checkSections(sections);
    expect(await host.applySections(sections)).toEqual({
      applied: ["extensions.github"],
      restart: [],
    });
    const after = await host.callTool(
      "github_token",
      { repo: "zmij/teleclaude", app: "newbie" },
      CALLER,
    );
    expect(after.error).toBeUndefined();
    expect(after.data).toMatchObject({ token: FAKE_APP_TOKEN, as: { app: "newbie" } });
    expect(host.describe().join("\n")).toMatch(/newbie/);
    // The same section again changes nothing.
    expect(await host.applySections(sections)).toEqual({ applied: [], restart: [] });
    // Turning the access off (or on) takes a restart.
    expect(
      await host.applySections([{ name: "github", value: {}, where: "config: test" }]),
    ).toEqual({
      applied: ["extensions.github"],
      restart: ["extensions.github: its access (repos, apps, a token source) turned on or off"],
    });
  });

  it("reads for app routes with the App's token when the bot has no token source", async () => {
    const { handle, requests } = await start({ apps: [SLAVE], repos: ["zmij/teleclaude"] });
    const answer = await handle.proxy?.get("zmij/teleclaude", [], new URLSearchParams());
    expect(answer?.status).toBe(200);
    const read = requests.find((request) => request.path === "/repos/zmij/teleclaude");
    expect(read?.auth).toBe(`Bearer ${FAKE_APP_TOKEN}`);
  });
});
