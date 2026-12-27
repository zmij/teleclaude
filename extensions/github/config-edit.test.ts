import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  addGithubApp,
  ConfigEditError,
  configuredAppNames,
  readBotSetup,
  setGithubTokenFile,
} from "./config-edit.js";

// A fake token in the shape BotFather issues.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const T = Date.parse("2026-12-15T10:20:30Z");
const SECTION = ["telegram", "alpha_bot"] as const;

const CONFIG = `# My bots: keep this comment
telegram:
  alpha_bot:
    api-key: "${TOKEN}" # the token
    owner-id: 1001
    extensions:
      github:
        repos: [o/r] # flow style stays
        apps:
          # the first App
          - name: first
            app-id: 1
            key: ~/first.pem
`;

const ENTRY = { name: "second", "app-id": 42, key: "~/.config/teleclaude/second.pem" };

describe("addGithubApp", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-config-edit-"));
    file = path.join(dir, "config.yaml");
    await writeFile(file, CONFIG, { mode: 0o600 });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("adds the App, keeping the file's comments and layout, after a private backup", async () => {
    const result = await addGithubApp({ file, section: SECTION, entry: ENTRY, now: () => T });
    const text = await readFile(file, "utf8");
    expect(text).toContain("# My bots: keep this comment");
    expect(text).toContain("# the token");
    expect(text).toContain("# the first App");
    expect(text).toContain("repos: [o/r] # flow style stays");
    const apps = parse(text).telegram.alpha_bot.extensions.github.apps;
    expect(apps).toEqual([
      { name: "first", "app-id": 1, key: "~/first.pem" },
      { name: "second", "app-id": 42, key: "~/.config/teleclaude/second.pem" },
    ]);
    expect(result.backup).toBe(`${file}.bak-20261215-102030`);
    expect(await readFile(result.backup, "utf8")).toBe(CONFIG);
    expect((await stat(result.backup)).mode & 0o777).toBe(0o600);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await configuredAppNames(file, SECTION)).toEqual(["first", "second"]);
  });

  it("refuses an App whose name the bot has, writing nothing", async () => {
    await expect(
      addGithubApp({ file, section: SECTION, entry: { ...ENTRY, name: "first" }, now: () => T }),
    ).rejects.toThrow(/already has a GitHub App named first/);
    expect(await readFile(file, "utf8")).toBe(CONFIG);
    expect(await readdir(dir)).toEqual(["config.yaml"]);
  });

  it("refuses a result the config wouldn't load, writing nothing", async () => {
    await expect(
      addGithubApp({ file, section: SECTION, entry: { ...ENTRY, name: "Bad Name" }, now: () => T }),
    ).rejects.toThrow(ConfigEditError);
    expect(await readFile(file, "utf8")).toBe(CONFIG);
    expect(await readdir(dir)).toEqual(["config.yaml"]);
  });

  it("puts the backup back when the written file doesn't load", async () => {
    await expect(
      addGithubApp({
        file,
        section: SECTION,
        entry: ENTRY,
        now: () => T,
        readBack: async () => "telegram: [broken",
      }),
    ).rejects.toThrow(/put back from .*bak-20261215-102030/);
    expect(await readFile(file, "utf8")).toBe(CONFIG);
  });

  it("never replaces a backup of the same second", async () => {
    await writeFile(`${file}.bak-20261215-102030`, "older");
    await expect(
      addGithubApp({ file, section: SECTION, entry: ENTRY, now: () => T }),
    ).rejects.toThrow(/backup/);
    expect(await readFile(`${file}.bak-20261215-102030`, "utf8")).toBe("older");
    expect(await readFile(file, "utf8")).toBe(CONFIG);
  });

  it("makes extensions.github a map when it was only turned on, and sets the webhook secret", async () => {
    await writeFile(
      file,
      `telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    webhooks:
      port: 8080
    extensions:
      github: true
`,
    );
    const result = await addGithubApp({
      file,
      section: SECTION,
      entry: ENTRY,
      webhookSecretFile: "~/.config/teleclaude/second.webhook-secret",
      now: () => T,
    });
    const bot = parse(await readFile(file, "utf8")).telegram.alpha_bot;
    expect(bot.extensions.github).toEqual({ apps: [ENTRY] });
    expect(bot.webhooks.github).toEqual({
      "secret-file": "~/.config/teleclaude/second.webhook-secret",
    });
    expect(result.webhookSecret).toBe("set");
  });

  it("keeps a webhook secret the bot has", async () => {
    await writeFile(
      file,
      `telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    webhooks:
      port: 8080
      github:
        secret-file: ~/old.secret
    extensions:
      github: {}
`,
    );
    const result = await addGithubApp({
      file,
      section: SECTION,
      entry: ENTRY,
      webhookSecretFile: "~/new.secret",
      now: () => T,
    });
    expect(result.webhookSecret).toBe("kept");
    const bot = parse(await readFile(file, "utf8")).telegram.alpha_bot;
    expect(bot.webhooks.github).toEqual({ "secret-file": "~/old.secret" });
  });

  it("refuses a bot that isn't in the file", async () => {
    await expect(
      addGithubApp({ file, section: ["telegram", "other_bot"], entry: ENTRY, now: () => T }),
    ).rejects.toThrow(/isn't in the config file/);
  });

  it("binds the App to an existing role, keeping comments, and the repositories to the bot", async () => {
    await writeFile(
      file,
      `telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    extensions:
      github:
        repos: [o/r, o/old] # the bot's
    roles:
      # the playground's work
      playground:
        dispatch: all
    sandboxes:
      playground:
        repos: [o/play]
        roles: [playground]
`,
    );
    await addGithubApp({
      file,
      section: SECTION,
      entry: ENTRY,
      binding: { kind: "role", role: "playground" },
      repos: ["o/r", "O/New"],
      removeRepos: ["o/old"],
      now: () => T,
    });
    const text = await readFile(file, "utf8");
    expect(text).toContain("# the playground's work");
    expect(text).toContain("# the bot's");
    const bot = parse(text).telegram.alpha_bot;
    expect(bot.extensions.github.repos).toEqual(["o/r", "o/new"]);
    expect(bot.roles.playground).toEqual({ dispatch: "all", "github-app": "second" });
    expect(bot.sandboxes.playground).toEqual({ repos: ["o/play"], roles: ["playground"] });
    expect(await readBotSetup(file, SECTION)).toEqual({
      apps: ["second"],
      repos: ["o/r", "o/new"],
      roles: [{ name: "playground", githubApp: "second" }],
      sandboxRepos: ["o/play"],
    });
  });

  it("adds a new role in the settings file that holds roles:", async () => {
    const settings = path.join(dir, "alpha.yaml");
    await writeFile(
      settings,
      `# settings in git
roles:
  dev: { dispatch: all } # the devs
creators:
  2001: { name: Alice, sandbox: playground, repos: [alice/stuff] }
sandboxes:
  playground: {}
`,
    );
    await writeFile(
      file,
      `telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    settings: ${settings}
`,
    );
    const result = await addGithubApp({
      file,
      section: SECTION,
      entry: ENTRY,
      binding: { kind: "role", role: "alice", create: true },
      repos: ["alice/stuff"],
      now: () => T,
    });
    expect(result.settingsBackup).toBe(`${settings}.bak-20261215-102030`);
    const written = await readFile(settings, "utf8");
    expect(written).toContain("# settings in git");
    expect(written).toContain("# the devs");
    expect(parse(written).roles).toEqual({
      dev: { dispatch: "all" },
      alice: { dispatch: "first-available", "github-app": "second" },
    });
    const bot = parse(await readFile(file, "utf8")).telegram.alpha_bot;
    expect(bot.extensions.github).toEqual({ apps: [ENTRY], repos: ["alice/stuff"] });
    expect(bot.roles).toBeUndefined();
    const setup = await readBotSetup(file, SECTION);
    expect(setup.roles).toEqual([{ name: "dev" }, { name: "alice", githubApp: "second" }]);
    expect(setup.sandboxRepos).toEqual(["alice/stuff"]);
  });

  it("makes roles: in config.yaml when no file has it", async () => {
    await addGithubApp({
      file,
      section: SECTION,
      entry: ENTRY,
      binding: { kind: "role", role: "reviewer", create: true },
      now: () => T,
    });
    expect(parse(await readFile(file, "utf8")).telegram.alpha_bot.roles).toEqual({
      reviewer: { dispatch: "first-available", "github-app": "second" },
    });
  });

  it("refuses a binding to a role that isn't there, unless asked to add it, writing nothing", async () => {
    await expect(
      addGithubApp({
        file,
        section: SECTION,
        entry: ENTRY,
        binding: { kind: "role", role: "nowhere" },
        now: () => T,
      }),
    ).rejects.toThrow(/defines no role nowhere/);
    expect(await readFile(file, "utf8")).toBe(CONFIG);
  });
});

describe("setGithubTokenFile", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-token-file-"));
    file = path.join(dir, "config.yaml");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const bot = (github: string) => `telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
${github}`;

  it("makes the section on a bot with none, after a backup", async () => {
    await writeFile(file, bot(""), { mode: 0o600 });
    const result = await setGithubTokenFile({
      file,
      section: SECTION,
      tokenFile: "/s/github-token",
      now: () => T,
    });
    expect(result).toEqual({ backup: `${file}.bak-20261215-102030` });
    expect(parse(await readFile(file, "utf8")).telegram.alpha_bot.extensions.github).toEqual({
      "token-file": "/s/github-token",
    });
  });

  it("takes the place of another token source, keeping the rest; the same file again writes nothing", async () => {
    await writeFile(
      file,
      bot(
        "    extensions:\n      github:\n        token-command: /bin/gh-token # mine\n        token-ttl-minutes: 30\n        repos: [o/r]\n",
      ),
      { mode: 0o600 },
    );
    const result = await setGithubTokenFile({
      file,
      section: SECTION,
      tokenFile: "/s/github-token",
      now: () => T,
    });
    expect(result.replaced).toBe("token-command");
    const github = parse(await readFile(file, "utf8")).telegram.alpha_bot.extensions.github;
    expect(github).toEqual({ repos: ["o/r"], "token-file": "/s/github-token" });
    const again = await setGithubTokenFile({
      file,
      section: SECTION,
      tokenFile: "/s/github-token",
      now: () => T,
    });
    expect(again).toEqual({ replaced: "token-file" });
  });
});
