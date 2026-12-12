import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, loadConfig, managedBotsPath, parseConfig, Secret } from "./config.js";
import { hasManagedBot, holdsToken, namedInConfig, writeManagedBot } from "./managed-config.js";

// Fake tokens in the shape BotFather issues.
const TOKEN_A = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TOKEN_M = "333333:MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM";
const TOKEN_N = "444444:NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN";

const CONFIG = `telegram:\n  manager_bot:\n    api-key: "${TOKEN_A}"\n    owner-id: 7\n`;

describe("managed-bots.yaml in the config", () => {
  it("adds managed bots to their section, with the manager that made them", () => {
    const config = parseConfig(CONFIG, "config.yaml", {
      source: "managed-bots.yaml",
      text:
        `telegram:\n  helper_bot:\n    api-key: "${TOKEN_M}"\n    owner-id: 7\n` +
        "    managed-by: manager_bot\n" +
        `telegram-test:\n  probe_bot:\n    api-key: "${TOKEN_N}"\n    owner-id: 7\n`,
    });
    expect([...config.bots.keys()].sort()).toEqual(["helper_bot", "manager_bot", "test:probe_bot"]);
    const helper = config.bots.get("helper_bot");
    expect(helper?.managedBy).toBe("manager_bot");
    expect(helper?.token.reveal()).toBe(TOKEN_M);
    expect(helper?.ownerId).toBe(7);
    expect(config.bots.get("manager_bot")?.managedBy).toBeUndefined();
    expect(config.bots.get("test:probe_bot")?.environment).toBe("test");
  });

  it("lets a bot written in config.yaml win over a managed one of the same name", () => {
    const config = parseConfig(CONFIG, "config.yaml", {
      source: "managed-bots.yaml",
      text: `telegram:\n  manager_bot:\n    api-key: "${TOKEN_M}"\n    owner-id: 9\n`,
    });
    expect(config.bots.get("manager_bot")?.token.reveal()).toBe(TOKEN_A);
    expect(config.bots.get("manager_bot")?.ownerId).toBe(7);
  });

  it("ignores unknown keys, and refuses invalid YAML without quoting the file", () => {
    expect(
      parseConfig(CONFIG, "config.yaml", {
        source: "managed-bots.yaml",
        text: `telegram:\n  helper_bot:\n    api-key: "${TOKEN_M}"\n    retention: 1d\n`,
      }).warnings,
    ).toEqual([
      'managed-bots.yaml: telegram.helper_bot: ignored unknown key "retention" (written for a newer teleclaude?)',
    ]);
    let message = "";
    try {
      parseConfig(CONFIG, "config.yaml", {
        source: "managed-bots.yaml",
        text: `telegram:\n  helper_bot:\n    api-key: "${TOKEN_M}\n   bad: [`,
      });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      message = (error as Error).message;
    }
    expect(message).toMatch(/managed-bots.yaml: invalid YAML/);
    expect(message).not.toContain("MMMM");
  });
});

describe("writing managed-bots.yaml", () => {
  let dir: string;
  let configFile: string;
  let managedFile: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-managed-"));
    configFile = path.join(dir, "config.yaml");
    managedFile = managedBotsPath(configFile);
    await writeFile(configFile, CONFIG, { mode: 0o600 });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes an entry the loader reads, privately, through a rename", async () => {
    await writeManagedBot(
      {
        environment: "production",
        name: "helper_bot",
        token: new Secret(TOKEN_M),
        ownerId: 7,
        managedBy: "manager_bot",
      },
      managedFile,
    );
    expect((await stat(managedFile)).mode & 0o777).toBe(0o600);
    expect((await readdir(dir)).sort()).toEqual(["config.yaml", "managed-bots.yaml"]);
    const config = await loadConfig(configFile);
    expect(config.bots.get("helper_bot")?.token.reveal()).toBe(TOKEN_M);
    expect(config.bots.get("helper_bot")?.managedBy).toBe("manager_bot");
    expect(await hasManagedBot("production", "helper_bot", managedFile)).toBe(true);
    expect(await hasManagedBot("test", "helper_bot", managedFile)).toBe(false);
    expect(await holdsToken("production", "helper_bot", new Secret(TOKEN_M), managedFile)).toBe(
      true,
    );
    expect(await holdsToken("production", "helper_bot", new Secret(TOKEN_N), managedFile)).toBe(
      false,
    );
  });

  it("replaces a bot's token and keeps the other entries", async () => {
    const entry = {
      environment: "production" as const,
      ownerId: 7,
      managedBy: "manager_bot",
    };
    await writeManagedBot({ ...entry, name: "one_bot", token: new Secret(TOKEN_M) }, managedFile);
    await writeManagedBot({ ...entry, name: "two_bot", token: new Secret(TOKEN_M) }, managedFile);
    await writeManagedBot({ ...entry, name: "one_bot", token: new Secret(TOKEN_N) }, managedFile);
    const config = await loadConfig(configFile);
    expect(config.bots.get("one_bot")?.token.reveal()).toBe(TOKEN_N);
    expect(config.bots.get("two_bot")?.token.reveal()).toBe(TOKEN_M);
    expect(await readFile(managedFile, "utf8")).toMatch(/^# Written by teleclaude/);
  });

  it("refuses a managed file others can read", async () => {
    await writeFile(managedFile, "", { mode: 0o600 });
    await chmod(managedFile, 0o644);
    await expect(loadConfig(configFile)).rejects.toThrow(/accessible by other users/);
  });

  it("tells whether config.yaml names a bot", async () => {
    expect(await namedInConfig(configFile, "production", "manager_bot")).toBe(true);
    expect(await namedInConfig(configFile, "production", "helper_bot")).toBe(false);
    expect(await namedInConfig(configFile, "test", "manager_bot")).toBe(false);
  });

  it("refuses a value that is not a token", async () => {
    await expect(
      writeManagedBot(
        {
          environment: "production",
          name: "helper_bot",
          token: new Secret("nonsense"),
          ownerId: 7,
          managedBy: "manager_bot",
        },
        managedFile,
      ),
    ).rejects.toThrow(/not a bot token/);
  });
});
