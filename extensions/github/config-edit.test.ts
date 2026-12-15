import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { addGithubApp, ConfigEditError, configuredAppNames } from "./config-edit.js";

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
});
