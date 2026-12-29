import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import type { Caller, ExtensionDefinition, RoleView } from "../../src/extension-sdk/index.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { SettingsEditor } from "../../src/switchboard/settings-edit.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { githubExtension } from "./index.js";

// A fake token in the shape BotFather issues; GitHub is never asked.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const T = Date.parse("2026-12-15T10:20:30Z");
const FIRST = { name: "first", "app-id": 41, key: "/k/first.pem" };
const SECOND = { name: "second", "app-id": 42, key: "/k/second.pem" };
/** A sign-in-only App: no key, so no session ever acts as it. */
const ENVOY = {
  name: "envoy",
  "client-id": "Iv23liENVOYFAKE0",
  "client-secret-file": "/k/envoy-secret",
};

/** A session holding a role with `settings: true`, and one without. */
const ADMIN: Caller = {
  identity: "id-admin",
  name: "admin",
  roles: ["admin"],
  settings: true,
  maySendTo: () => true,
};
const PLAIN: Caller = {
  identity: "id-plain",
  name: "plain",
  roles: ["dev"],
  maySendTo: () => true,
};

describe("the GitHub settings tools, through the host and the settings API", () => {
  let dir: string;
  let configFile: string;
  let settingsFile: string;
  let store: MessageStore;
  let reloads: number;
  let roles: RoleView[];
  const hosts: ExtensionHost[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-settings-tools-"));
    configFile = path.join(dir, "config.yaml");
    settingsFile = path.join(dir, "alpha.yaml");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    reloads = 0;
    roles = [
      { name: "front-desk", settings: false },
      { name: "admin", settings: true },
      { name: "dev", settings: false },
    ];
    await writeFile(
      configFile,
      `# my bots
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    settings: ${settingsFile}
    extensions:
      github:
        # the Apps
        apps:
          - { name: first, app-id: 41, key: /k/first.pem }
          - { name: second, app-id: 42, key: /k/second.pem }
        repos: [zmij/one] # the repositories
`,
      { mode: 0o600 },
    );
    await writeFile(
      settingsFile,
      `# settings in git
roles:
  admin: { dispatch: first-available, settings: true } # the admins
  dev:
    dispatch: all # the devs
`,
    );
  });

  afterEach(async () => {
    for (const host of hosts.splice(0)) {
      await host.stop();
    }
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function start(options: { editable?: boolean; apps?: unknown[] } = {}) {
    const events = new Logger({ level: "warn", sinks: [] });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      staleAfterMs: () => 0,
      post: async () => {},
      now: () => Date.now(),
    });
    const editor = new SettingsEditor({
      configFile,
      section: ["telegram", "alpha_bot"],
      bot: "alpha_bot",
      now: () => T,
    });
    const definition = githubExtension({ fetch: (async () => new Response("{}")) as never }, {});
    const host = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: [
        {
          name: "github",
          value: { access: { apps: options.apps ?? [FIRST, SECOND], repos: ["zmij/one"] } },
          where: "telegram.alpha_bot.extensions.github",
        },
      ],
      load: async () => definition as unknown as ExtensionDefinition,
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
      roles: () => roles,
      reloadConfig: async () => {
        reloads++;
        return { unchanged: false, applied: ["roles"], restart: [] };
      },
      ...(options.editable !== false && {
        editSettings: (edits, check) => editor.edit(edits, check),
      }),
    });
    hosts.push(host);
    await host.start();
    return host;
  }

  const settingsText = () => readFile(settingsFile, "utf8");
  const configText = () => readFile(configFile, "utf8");

  it("are marked as settings tools, and refused to a session without a settings role", async () => {
    const host = await start();
    for (const tool of [
      "github_app_bind",
      "github_app_unbind",
      "github_repos",
      "github_app_bindings",
    ]) {
      expect(host.settingsTool(tool)).toBe(true);
      const answer = await host.callTool(tool, {}, PLAIN);
      expect(answer).toMatchObject({ error: true });
    }
    expect(host.settingsTool("github_token")).toBe(false);
    const before = [await configText(), await settingsText()];
    const answer = await host.callTool("github_app_bind", { role: "dev", app: "first" }, PLAIN);
    expect(answer.text).toMatch(/settings: true/);
    expect([await configText(), await settingsText()]).toEqual(before);
    expect(reloads).toBe(0);
  });

  it("marks the tools that act for the owner as owner-only, the others not", async () => {
    const host = await start();
    for (const tool of ["github_app_create", "github_app_use", "github_token_link"]) {
      expect(host.ownerTool(tool)).toBe(true);
      expect(await host.callTool(tool, {}, PLAIN)).toMatchObject({
        error: true,
        text: expect.stringContaining("acts for the owner"),
      });
    }
    for (const tool of ["github_token", "github_app_bind", "github_app_bindings"]) {
      expect(host.ownerTool(tool)).toBe(false);
    }
  });

  it("binds an App to a role in the settings file that holds roles:, keeping comments, and reloads", async () => {
    const host = await start();
    const answer = await host.callTool("github_app_bind", { role: "dev", app: "second" }, ADMIN);
    expect(answer.error).toBeUndefined();
    expect(answer.text).toContain("Bound the GitHub App second to the role dev.");
    expect(answer.data).toMatchObject({ files: [settingsFile], applied: ["roles"], restart: [] });
    const written = await settingsText();
    expect(written).toContain("# settings in git");
    expect(written).toContain("# the admins");
    expect(written).toContain("# the devs");
    expect(parse(written).roles.dev).toEqual({ dispatch: "all", "github-app": "second" });
    // config.yaml isn't touched; the settings file has a backup.
    expect(await configText()).not.toContain("github-app");
    expect(await readdir(dir)).toContain("alpha.yaml.bak-20261215-102030");
    expect(reloads).toBe(1);
  });

  it("adds a new role only when asked, with dispatch first-available", async () => {
    const host = await start();
    const refused = await host.callTool(
      "github_app_bind",
      { role: "reviewer", app: "first" },
      ADMIN,
    );
    expect(refused).toMatchObject({ error: true, text: expect.stringContaining("create: true") });
    const answer = await host.callTool(
      "github_app_bind",
      { role: "reviewer", app: "first", create: true },
      ADMIN,
    );
    expect(answer.error).toBeUndefined();
    expect(parse(await settingsText()).roles.reviewer).toEqual({
      dispatch: "first-available",
      "github-app": "first",
    });
  });

  it("refuses an App the bot doesn't have, and a result the config's parser refuses", async () => {
    const host = await start();
    const unknown = await host.callTool("github_app_bind", { role: "dev", app: "ghost" }, ADMIN);
    expect(unknown).toMatchObject({ error: true, text: expect.stringContaining("first, second") });
    // A settings file the parser refuses once edited: nothing is written.
    await writeFile(
      settingsFile,
      `# settings in git
roles:
  dev: { dispatch: nonsense }
`,
    );
    const before = await settingsText();
    const invalid = await host.callTool("github_app_bind", { role: "dev", app: "first" }, ADMIN);
    expect(invalid).toMatchObject({ error: true, text: expect.stringMatching(/^Not written: /) });
    expect(await settingsText()).toBe(before);
    expect(reloads).toBe(0);
  });

  it("refuses binding a sign-in-only App to a role, and marks it in the list", async () => {
    roles = [...roles, { name: "reviewer", settings: false, githubApp: "envoy" }];
    const host = await start({ apps: [FIRST, ENVOY] });
    const before = await settingsText();
    const answer = await host.callTool("github_app_bind", { role: "dev", app: "envoy" }, ADMIN);
    expect(answer).toMatchObject({
      error: true,
      text: expect.stringMatching(/envoy is sign-in only .*a role acts as an App with a key/),
    });
    expect(await settingsText()).toBe(before);
    expect(reloads).toBe(0);
    const list = await host.callTool("github_app_bindings", {}, ADMIN);
    expect(list.text).toMatch(/Sign-in only .*: envoy\./);
    expect(list.text).toMatch(
      /reviewer → envoy \(sign-in only: its sessions get no token from it!\)/,
    );
  });

  it("unbinds a role's App", async () => {
    roles = [
      ...roles.filter((role) => role.name !== "dev"),
      {
        name: "dev",
        settings: false,
        githubApp: "first",
      },
    ];
    await writeFile(
      settingsFile,
      `roles:
  dev:
    dispatch: all # the devs
    github-app: first
`,
    );
    const host = await start();
    const answer = await host.callTool("github_app_unbind", { role: "dev" }, ADMIN);
    expect(answer.error).toBeUndefined();
    const written = await settingsText();
    expect(written).toContain("# the devs");
    expect(parse(written).roles.dev).toEqual({ dispatch: "all" });
    expect(await host.callTool("github_app_unbind", { role: "admin" }, ADMIN)).toMatchObject({
      error: true,
      text: expect.stringContaining("has no GitHub App bound"),
    });
  });

  it("sets the repositories in the extension's own section of config.yaml", async () => {
    const host = await start();
    const answer = await host.callTool(
      "github_repos",
      { add: ["Zmij/Two"], remove: ["zmij/one"] },
      ADMIN,
    );
    expect(answer.error).toBeUndefined();
    expect(answer.data).toMatchObject({ files: [configFile] });
    const written = await configText();
    expect(written).toContain("# my bots");
    expect(written).toContain("# the Apps");
    expect(parse(written).telegram.alpha_bot.extensions.github.repos).toEqual(["zmij/two"]);
    // A repository that isn't owner/name is refused before anything is written.
    expect(await host.callTool("github_repos", { set: ["nope"] }, ADMIN)).toMatchObject({
      error: true,
    });
  });

  it("lists the bindings", async () => {
    roles = [...roles, { name: "reviewer", settings: false, githubApp: "second" }];
    const host = await start();
    const answer = await host.callTool("github_app_bindings", {}, ADMIN);
    expect(answer.data).toEqual({
      apps: ["first", "second"],
      bindings: { reviewer: "second" },
      settingsRoles: ["admin"],
      repos: ["zmij/one"],
    });
  });

  it("are refused where the bot's settings can't be edited", async () => {
    const host = await start({ editable: false });
    const answer = await host.callTool("github_app_bind", { role: "dev", app: "first" }, ADMIN);
    expect(answer).toMatchObject({ error: true, text: expect.stringContaining("can't be edited") });
  });
});
