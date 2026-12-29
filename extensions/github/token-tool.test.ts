import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Caller, ExtensionDefinition, RoleView } from "../../src/extension-sdk/index.js";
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
/** A second App, bound to the reviewer role in the tests that use roles. */
const REVIEWER = { name: "reviewer-app", "app-id": 2002, key: "/k/reviewer.pem" };
const ROLES: RoleView[] = [
  { name: "front-desk", settings: false },
  { name: "reviewer", settings: false, githubApp: "reviewer-app" },
  { name: "dev", settings: false },
];

/** The App a request's JWT is for (its `iss`), or undefined for another kind of token. */
function jwtApp(auth: string): number | undefined {
  const [, payload] = auth.replace(/^Bearer /, "").split(".");
  if (payload === undefined) {
    return undefined;
  }
  try {
    return Number(JSON.parse(Buffer.from(payload, "base64url").toString()).iss);
  } catch {
    return undefined;
  }
}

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
  async function start(
    access: Record<string, unknown>,
    options: { roles?: RoleView[]; installed?: number[] } = {},
  ) {
    const requests: { path: string; auth: string }[] = [];
    const fetchFake = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      const auth = ((init?.headers ?? {}) as Record<string, string>).authorization ?? "";
      requests.push({ path: url.pathname, auth });
      if (url.pathname === "/repos/zmij/teleclaude/installation") {
        const app = jwtApp(auth);
        if (options.installed !== undefined && !options.installed.includes(app ?? -1)) {
          return Response.json({ message: "Not Found" }, { status: 404 });
        }
        return Response.json({
          id: app === REVIEWER["app-id"] ? 78 : 77,
          account: { login: "zmij" },
        });
      }
      if (
        url.pathname === "/app/installations/77/access_tokens" ||
        url.pathname === "/app/installations/78/access_tokens"
      ) {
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
      ...(options.roles !== undefined && { roles: () => options.roles ?? [] }),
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
      why: "the bot's default App for zmij/teleclaude (the first of its Apps installed there): none of your roles has an App",
    });
    expect(answer.text).toContain("Why this one: the bot's default App");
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
    expect(answer.data).toEqual({
      token: FAKE_OWN_TOKEN,
      as: { configured: "token-env" },
      why: "the bot has no GitHub App",
    });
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
    // Taking the access away takes effect at once too: no restart, and no token after it.
    expect(
      await host.applySections([{ name: "github", value: {}, where: "config: test" }]),
    ).toEqual({ applied: ["extensions.github"], restart: [] });
    const gone = await host.callTool("github_token", { repo: "zmij/teleclaude" }, CALLER);
    expect(gone).toMatchObject({ error: true });
    expect(gone.text).toMatch(/^no GitHub access yet/);
  });

  describe("with no access yet (no token, no App)", () => {
    it("starts, says so in status, and answers token calls with the reason", async () => {
      const { host } = await start({});
      expect(host.describe().join("\n")).toMatch(/no GitHub access yet/);
      for (const input of [{}, { repo: "zmij/teleclaude" }, { app: "slave" }]) {
        const answer = await host.callTool("github_token", input, CALLER);
        expect(answer).toMatchObject({ error: true });
        expect(answer.text).toMatch(
          /^no GitHub access yet: give the bot a token \(\/github_token .*\) or a GitHub App \(\/github_app .*\), or set token-env, token-file or token-command/,
        );
      }
      // The log says so at start.
      expect(logs.join("\n")).toMatch(/github\.no_access/);
    });

    it("gains a token source on a config reload, without a restart", async () => {
      const { host } = await start({ repos: ["zmij/teleclaude"] });
      const sections = [
        {
          name: "github",
          value: { access: { "token-env": "GH", repos: ["zmij/teleclaude"] } },
          where: "config: test",
        },
      ];
      host.checkSections(sections);
      expect(await host.applySections(sections)).toEqual({
        applied: ["extensions.github"],
        restart: [],
      });
      const answer = await host.callTool("github_token", {}, CALLER);
      expect(answer.error).toBeUndefined();
      expect(answer.data).toMatchObject({ token: FAKE_OWN_TOKEN, as: { configured: "token-env" } });
      expect(host.describe().join("\n")).not.toMatch(/no GitHub access yet/);
      // The token never reaches the logs.
      expect(logs.join("\n")).not.toContain(FAKE_OWN_TOKEN);
    });

    it("gains an App on a config reload, without a restart", async () => {
      const { host } = await start({});
      const sections = [
        {
          name: "github",
          value: { access: { apps: [SLAVE], repos: ["zmij/teleclaude"] } },
          where: "config: test",
        },
      ];
      host.checkSections(sections);
      expect(await host.applySections(sections)).toEqual({
        applied: ["extensions.github"],
        restart: [],
      });
      const answer = await host.callTool("github_token", { repo: "zmij/teleclaude" }, CALLER);
      expect(answer.error).toBeUndefined();
      expect(answer.data).toMatchObject({ token: FAKE_APP_TOKEN, as: { app: "slave" } });
    });
  });

  describe("which App", () => {
    const repos = ["zmij/teleclaude"];

    it("is the caller's role's App first, then the bot's default App", async () => {
      const { host } = await start({ apps: [SLAVE, REVIEWER], repos }, { roles: ROLES });
      const reviewer = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude" },
        { ...CALLER, roles: ["dev", "reviewer"] },
      );
      expect(reviewer.data).toMatchObject({
        as: { app: "reviewer-app" },
        why: "the App of your role reviewer",
      });
      // A role without an App: the bot's default, the first of its Apps installed there.
      const dev = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude" },
        { ...CALLER, roles: ["dev"] },
      );
      expect(dev.data).toMatchObject({ as: { app: "slave" } });
      expect(String((dev.data as { why: string }).why)).toMatch(/^the bot's default App/);
      // The owner's session may name another.
      const named = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude", app: "slave" },
        { ...CALLER, roles: ["reviewer"], owner: true },
      );
      expect(named.data).toMatchObject({ as: { app: "slave" }, why: "the App you named" });
    });

    it("falls back to the default App, saying so, where the role's isn't installed", async () => {
      const { host } = await start(
        { apps: [SLAVE, REVIEWER], repos },
        { roles: ROLES, installed: [SLAVE["app-id"]] },
      );
      const answer = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude" },
        { ...CALLER, roles: ["reviewer"] },
      );
      expect(answer.data).toMatchObject({ as: { app: "slave" } });
      expect(String((answer.data as { note: string }).note)).toMatch(
        /role reviewer's App reviewer-app isn't installed on zmij\/teleclaude, so this is the bot's default App slave/,
      );
    });

    it("keeps a sandbox to its roles' App: it names no other, and gets no other's", async () => {
      const { host } = await start(
        { apps: [SLAVE, REVIEWER], repos },
        { roles: ROLES, installed: [SLAVE["app-id"]] },
      );
      const sandbox: Caller = { ...CALLER, roles: ["reviewer"], owner: false, sandbox: true };
      const other = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude", app: "slave" },
        sandbox,
      );
      expect(other).toMatchObject({ error: true });
      expect(other.text).toMatch(/acts as its roles' GitHub App \(reviewer-app\), never another/);
      // Its role's App isn't installed: refused, not the default App.
      const missed = await host.callTool("github_token", { repo: "zmij/teleclaude" }, sandbox);
      expect(missed).toMatchObject({ error: true });
      expect(missed.text).toMatch(/reviewer-app isn't installed on zmij\/teleclaude/);
      // A sandbox without a role App gets the bot's default App, never the configured token.
      const plain = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude" },
        { ...sandbox, roles: [] },
      );
      expect(plain.data).toMatchObject({ as: { app: "slave" } });
    });

    it("refuses a sandbox the configured token", async () => {
      const { host } = await start({ "token-env": "GH", repos }, { roles: ROLES });
      const answer = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude" },
        { ...CALLER, sandbox: true, owner: false },
      );
      expect(answer).toMatchObject({ error: true });
      expect(answer.text).toMatch(/a sandbox session gets no configured token/);
    });

    it("serves a caller outside any session only when it names an App", async () => {
      const { host } = await start({ apps: [SLAVE], repos }, { roles: ROLES });
      const outside: Caller = {
        identity: "",
        roles: [],
        owner: true,
        outside: true,
        maySendTo: () => false,
      };
      const refused = await host.callTool("github_token", { repo: "zmij/teleclaude" }, outside);
      expect(refused).toMatchObject({ error: true });
      const named = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude", app: "slave" },
        outside,
      );
      expect(named.data).toMatchObject({ as: { app: "slave" } });
    });
  });

  describe("with a sign-in-only App (no key)", () => {
    /** People sign in through it; it has no key, so it never mints a token. */
    const ENVOY = {
      name: "envoy",
      "client-id": "Iv23liENVOYFAKE0",
      "client-secret-file": "/k/envoy-secret",
    };

    it("never gives its token: the default skips it, naming it is refused, reads use the other", async () => {
      const { host, handle, requests } = await start({
        apps: [ENVOY, SLAVE],
        repos: ["zmij/teleclaude"],
      });
      const given = await host.callTool("github_token", { repo: "zmij/teleclaude" }, CALLER);
      expect(given.data).toMatchObject({ as: { app: "slave" } });
      const named = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude", app: "envoy" },
        { ...CALLER, owner: true },
      );
      expect(named).toMatchObject({ error: true });
      expect(named.text).toMatch(/envoy is sign-in only/);
      const read = await handle.proxy?.get("zmij/teleclaude", [], new URLSearchParams());
      expect(read?.status).toBe(200);
      // Every JWT sent to GitHub is the App with a key's.
      const signed = requests.map((request) => jwtApp(request.auth)).filter(Boolean);
      expect(signed.length).toBeGreaterThan(0);
      expect(new Set(signed)).toEqual(new Set([SLAVE["app-id"]]));
      // Status (and doctor) describe it as sign-in only, and the extension is healthy.
      expect(host.describe().join("\n")).toMatch(
        /act as the App on GitHub: slave; sign-in only \(no key, never used for tokens\): envoy/,
      );
      expect(host.health()).toEqual([{ extension: "github", ok: true, message: "on" }]);
    });

    it("alone gives no GitHub access: status says so, and a role bound to it gets no token", async () => {
      const { host, requests } = await start(
        { apps: [ENVOY], repos: ["zmij/teleclaude"] },
        { roles: [{ name: "dev", settings: false, githubApp: "envoy" }] },
      );
      expect(host.describe().join("\n")).toMatch(
        /no GitHub access yet.*; sign-in only \(no key, never used for tokens\): envoy/,
      );
      expect(host.health()).toEqual([{ extension: "github", ok: true, message: "on" }]);
      const answer = await host.callTool(
        "github_token",
        { repo: "zmij/teleclaude" },
        { ...CALLER, roles: ["dev"] },
      );
      expect(answer).toMatchObject({ error: true });
      expect(answer.text).toMatch(/no GitHub access yet/);
      expect(requests).toEqual([]);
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
