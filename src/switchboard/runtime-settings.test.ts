import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { loadConfig } from "../shared/config.js";
import { ConfigEditError } from "../shared/config-edit.js";
import type {
  SecretaryChatSetting,
  SecretaryConfig,
  SecretaryExcludeSetting,
} from "../shared/secretary.js";
import { formatSettingsReport } from "../shared/settings.js";
import { AllWatch, MemoryAllWatches } from "./all-watch.js";
import { type BudgetAlertSetting, RuntimeSettings } from "./runtime-settings.js";

// A fake token in the shape BotFather issues.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const T = Date.parse("2026-12-16T10:20:30Z");
const BOT = { name: "alpha_bot", configName: "alpha_bot", environment: "production" } as const;

const CONFIG = `# My bots: keep this comment
telegram:
  alpha_bot:
    api-key: "${TOKEN}" # the token
    owner-id: 1001
    budget-alert: false # alerts: off for now
    watch:
      all:
        -1001: true # the team group
`;

/** The budget alert setting as the switchboard keeps it: the config's value and the owner's choice. */
function budget(
  configured: boolean,
  override?: boolean,
): BudgetAlertSetting & {
  state: { configured: boolean; override: boolean | undefined };
} {
  const state = { configured, override };
  return {
    state,
    configured: () => state.configured,
    adoptConfig: (on) => {
      state.configured = on;
    },
    override: () => state.override,
    clear: () => {
      state.override = undefined;
    },
  };
}

describe("RuntimeSettings", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-runtime-settings-"));
    file = path.join(dir, "config.yaml");
    await writeFile(file, CONFIG, { mode: 0o600 });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const make = (options: {
    config?: number[];
    changes?: [number, boolean][];
    budgetAlert?: ReturnType<typeof budget>;
    readBack?: (file: string) => Promise<string>;
    managedBy?: string;
  }) => {
    const keeper = new MemoryAllWatches();
    for (const [chatId, watched] of options.changes ?? []) {
      keeper.set(chatId, watched);
    }
    const allWatch = new AllWatch(options.config ?? [-1001], keeper);
    const budgetAlert = options.budgetAlert ?? budget(false);
    const settings = new RuntimeSettings({
      bot: { ...BOT, ...(options.managedBy !== undefined && { managedBy: options.managedBy }) },
      configFile: file,
      allWatch,
      budgetAlert,
      groupTitle: (chatId) => (chatId === -1002 ? "Ops" : undefined),
      now: () => T,
      ...(options.readBack !== undefined && { readBack: options.readBack }),
    });
    return { settings, allWatch, keeper, budgetAlert };
  };

  it("lists nothing when the config alone decides", async () => {
    const { settings } = make({});
    const report = await settings.report();
    expect(report.overrides).toEqual([]);
    expect(formatSettingsReport(report)).toMatch(/^No runtime settings override the config/);
  });

  it("lists each runtime setting next to the config's value, and where a save writes it", async () => {
    const { settings } = make({
      changes: [
        [-1002, true],
        [-1001, false],
      ],
      budgetAlert: budget(false, true),
    });
    const report = await settings.report();
    expect(report.overrides).toEqual([
      {
        setting: "watch.all.-1002",
        by: "all_watch",
        title: "Ops",
        config: "not set",
        runtime: "true",
      },
      { setting: "watch.all.-1001", by: "all_watch", config: "true", runtime: "false" },
      { setting: "budget-alert", by: "/budget_alert", config: "false", runtime: "true" },
    ]);
    expect(report.files).toEqual([file]);
    expect(report.cannotSave).toBeUndefined();
    const text = formatSettingsReport(report, "/settings save");
    expect(text).toContain("- watch.all.-1002 (Ops): config not set, now true (all_watch)");
    expect(text).toContain(`/settings save writes them to ${file}`);
  });

  it("saves them into the config, keeping its comments, after a backup; then the config decides", async () => {
    const { settings, allWatch, keeper, budgetAlert } = make({
      changes: [
        [-1002, true],
        [-1001, false],
      ],
      budgetAlert: budget(false, true),
    });
    const report = await settings.report();
    const saved = await settings.save(report.fingerprint);
    const backup = `${file}.bak-20261216-102030`;
    expect(saved.saved).toEqual({ files: [file], backups: [backup] });
    expect(formatSettingsReport(saved)).toContain(`Saved to ${file} (backup: ${backup})`);

    const text = await readFile(file, "utf8");
    expect(text).toContain("# My bots: keep this comment");
    expect(text).toContain("# the token");
    expect(text).toContain("budget-alert: true # alerts: off for now");
    expect(text).toContain("-1001: false # the team group");
    expect(text).toContain("-1002: true");
    expect(parse(text).telegram.alpha_bot.watch.all).toEqual({ "-1001": false, "-1002": true });
    expect(await readFile(backup, "utf8")).toBe(CONFIG);
    expect((await stat(backup)).mode & 0o777).toBe(0o600);
    expect((await stat(file)).mode & 0o777).toBe(0o600);

    const loaded = (await loadConfig(file)).bots.get("alpha_bot");
    expect(loaded?.watch?.all).toEqual([-1002]);
    expect(loaded?.budgetAlert).toBe(true);

    // The store's overrides are gone; what is in force didn't change.
    expect(keeper.list()).toEqual([]);
    expect(allWatch.configured()).toEqual([-1002]);
    expect(allWatch.watches(-1002)).toBe(true);
    expect(allWatch.watches(-1001)).toBe(false);
    expect(budgetAlert.state).toEqual({ configured: true, override: undefined });
    expect((await settings.report()).overrides).toEqual([]);
  });

  it("adds the keys a section doesn't have yet", async () => {
    await writeFile(
      file,
      `telegram:\n  alpha_bot:\n    api-key: "${TOKEN}"\n    owner-id: 1001\n`,
      { mode: 0o600 },
    );
    const { settings } = make({
      config: [],
      changes: [[-1003, true]],
      budgetAlert: budget(false, true),
    });
    await settings.save((await settings.report()).fingerprint);
    const loaded = (await loadConfig(file)).bots.get("alpha_bot");
    expect(loaded?.watch?.all).toEqual([-1003]);
    expect(loaded?.budgetAlert).toBe(true);
  });

  it("refuses a save of settings other than the ones shown, writing nothing", async () => {
    const { settings, keeper } = make({ changes: [[-1002, true]] });
    const report = await settings.report();
    keeper.set(-1004, true);
    await expect(settings.save(report.fingerprint)).rejects.toThrow(
      /changed since they were shown/,
    );
    expect(await readFile(file, "utf8")).toBe(CONFIG);
    expect(await readdir(dir)).toEqual(["config.yaml"]);
  });

  it("puts the config back when the written file doesn't load, keeping the overrides", async () => {
    const again = make({ changes: [[-1002, true]], readBack: async () => "telegram: [" });
    await expect(again.settings.save((await again.settings.report()).fingerprint)).rejects.toThrow(
      /put back from/,
    );
    expect(await readFile(file, "utf8")).toBe(CONFIG);
    expect(again.keeper.list()).toEqual([{ chatId: -1002, watched: true }]);
    expect(again.allWatch.configured()).toEqual([-1001]);
  });

  it("writes a key the bot's settings file holds into that file", async () => {
    const settingsFile = path.join(dir, "alpha.yaml");
    await writeFile(settingsFile, "# kept in git\nwatch:\n  all: {}\n", { mode: 0o644 });
    await writeFile(
      file,
      `telegram:\n  alpha_bot:\n    api-key: "${TOKEN}"\n    owner-id: 1001\n    settings: alpha.yaml\n`,
      { mode: 0o600 },
    );
    const { settings } = make({
      config: [],
      changes: [[-1002, true]],
      budgetAlert: budget(false, true),
    });
    const report = await settings.report();
    expect(report.files).toEqual([file, settingsFile]);
    const saved = await settings.save(report.fingerprint);
    expect(saved.saved?.files).toEqual([file, settingsFile]);
    const written = await readFile(settingsFile, "utf8");
    expect(written).toContain("# kept in git");
    expect(parse(written)).toEqual({ watch: { all: { "-1002": true } } });
    expect((await stat(settingsFile)).mode & 0o777).toBe(0o644);
    expect(parse(await readFile(file, "utf8")).telegram.alpha_bot["budget-alert"]).toBe(true);
    const loaded = (await loadConfig(file)).bots.get("alpha_bot");
    expect(loaded?.watch?.all).toEqual([-1002]);
    expect(loaded?.budgetAlert).toBe(true);
  });

  it("lists and saves secretary chats' switches into the settings file's list", async () => {
    const settingsFile = path.join(dir, "alpha.yaml");
    await writeFile(
      settingsFile,
      [
        "roles:",
        "  secretary: { dispatch: first-available }",
        "secretary:",
        "  chats: # the routed ones",
        "    - 77",
        '    - { chat: "@pal", reply: true }',
        "",
      ].join("\n"),
      { mode: 0o644 },
    );
    await writeFile(
      file,
      `telegram:\n  alpha_bot:\n    api-key: "${TOKEN}"\n    owner-id: 1001\n    settings: alpha.yaml\n`,
      { mode: 0o600 },
    );
    const configured = (await loadConfig(file)).bots.get("alpha_bot")?.secretary;
    expect(configured?.chats).toEqual([
      { id: 77, route: true, reply: false },
      { username: "pal", route: true, reply: true },
    ]);
    let secretary: SecretaryConfig | undefined = configured;
    let overrides: SecretaryChatSetting[] = [
      { key: "77", route: false, reply: true },
      { key: "@pal", route: false, reply: false },
      { key: "88", route: false, reply: true },
      // Matches the config: not listed, not saved.
      { key: "@nobody", route: false, reply: false },
    ];
    const keeper = new MemoryAllWatches();
    const settings = new RuntimeSettings({
      bot: BOT,
      configFile: file,
      allWatch: new AllWatch([], keeper),
      budgetAlert: budget(false),
      secretaryChats: {
        configured: () => secretary,
        adoptConfig: (written) => {
          secretary = written;
        },
        overrides: () => overrides,
        defaultOverride: () => undefined,
        clear: () => {
          overrides = [];
        },
      },
      now: () => T,
    });
    const report = await settings.report();
    expect(report.overrides).toEqual([
      {
        setting: "secretary.chats.77",
        by: "/secretary",
        config: "route on, reply off",
        runtime: "route off, reply on",
      },
      {
        setting: "secretary.chats.@pal",
        by: "/secretary",
        config: "route on, reply on",
        runtime: "route off, reply off",
      },
      {
        setting: "secretary.chats.88",
        by: "/secretary",
        config: "not set",
        runtime: "route off, reply on",
      },
    ]);
    expect(report.files).toEqual([settingsFile]);
    await settings.save(report.fingerprint);
    const written = await readFile(settingsFile, "utf8");
    expect(written).toContain("# the routed ones");
    expect(parse(written).secretary.chats).toEqual([
      { chat: 77, route: false, reply: true },
      { chat: 88, route: false, reply: true },
    ]);
    expect(overrides).toEqual([]);
    expect(secretary?.chats).toEqual([
      { id: 77, route: false, reply: true },
      { id: 88, route: false, reply: true },
    ]);
  });

  it("lists and saves the secretary default, keeping a chat with both switches off listed", async () => {
    await writeFile(
      file,
      [
        "telegram:",
        "  alpha_bot:",
        `    api-key: "${TOKEN}"`,
        "    owner-id: 1001",
        "    roles:",
        "      secretary: { dispatch: first-available }",
        "    secretary:",
        "      chats:",
        "        - 77",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    let secretary = (await loadConfig(file)).bots.get("alpha_bot")?.secretary;
    expect(secretary?.default).toBeUndefined();
    let runtimeDefault: { route: boolean; reply: boolean } | undefined = {
      route: false,
      reply: true,
    };
    let overrides: SecretaryChatSetting[] = [
      // Off on its own: with replies on by default, it must stay listed to stay off.
      { key: "77", route: false, reply: false },
      // What the default gives it once saved: not an override.
      { key: "88", route: false, reply: true },
    ];
    const settings = new RuntimeSettings({
      bot: BOT,
      configFile: file,
      allWatch: new AllWatch([], new MemoryAllWatches()),
      budgetAlert: budget(false),
      secretaryChats: {
        configured: () => secretary,
        adoptConfig: (written) => {
          secretary = written;
        },
        overrides: () => overrides,
        defaultOverride: () => runtimeDefault,
        clear: () => {
          overrides = [];
          runtimeDefault = undefined;
        },
      },
      now: () => T,
    });
    const report = await settings.report();
    expect(report.overrides).toEqual([
      {
        setting: "secretary.default",
        by: "/secretary",
        config: "not set",
        runtime: "route off, reply on",
      },
      {
        setting: "secretary.chats.77",
        by: "/secretary",
        config: "route on, reply off",
        runtime: "route off, reply off",
      },
    ]);
    await settings.save(report.fingerprint);
    const written = parse(await readFile(file, "utf8")).telegram.alpha_bot.secretary;
    expect(written.default).toEqual({ route: false, reply: true });
    expect(written.chats).toEqual([{ chat: 77, route: false, reply: false }]);
    expect(runtimeDefault).toBeUndefined();
    expect(overrides).toEqual([]);
    expect(secretary?.default).toEqual({ route: false, reply: true });
    // Once saved, the config alone says it: nothing is left to save.
    expect(settings.overrides()).toEqual([]);
  });

  it("lists and saves the Manage bot card's exclusions into secretary.exclude.chats", async () => {
    await writeFile(
      file,
      [
        "telegram:",
        "  alpha_bot:",
        `    api-key: "${TOKEN}"`,
        "    owner-id: 1001",
        "    roles:",
        "      secretary: { dispatch: first-available }",
        "    secretary:",
        "      exclude:",
        "        chats: [55, '@hidden']",
        "        kinds: [sticker]",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    let secretary = (await loadConfig(file)).bots.get("alpha_bot")?.secretary;
    let excludes: SecretaryExcludeSetting[] = [
      { key: "77", excluded: true },
      { key: "@hidden", excluded: false },
      // What the config says already: not an override.
      { key: "55", excluded: true },
    ];
    const settings = new RuntimeSettings({
      bot: BOT,
      configFile: file,
      allWatch: new AllWatch([], new MemoryAllWatches()),
      budgetAlert: budget(false),
      secretaryChats: {
        configured: () => secretary,
        adoptConfig: (written) => {
          secretary = written;
        },
        overrides: () => [],
        defaultOverride: () => undefined,
        excludeOverrides: () => excludes,
        clear: () => {
          excludes = [];
        },
      },
      now: () => T,
    });
    const report = await settings.report();
    expect(report.overrides).toEqual([
      {
        setting: "secretary.exclude.chats.77",
        by: "Manage bot",
        config: "not listed",
        runtime: "excluded",
      },
      {
        setting: "secretary.exclude.chats.@hidden",
        by: "Manage bot",
        config: "excluded",
        runtime: "not excluded",
      },
    ]);
    await settings.save(report.fingerprint);
    const written = parse(await readFile(file, "utf8")).telegram.alpha_bot.secretary;
    expect(written.exclude).toEqual({ chats: [55, 77], kinds: ["sticker"] });
    expect(excludes).toEqual([]);
    expect(secretary?.exclude?.chatIds).toEqual([55, 77]);
    expect(secretary?.exclude?.usernames).toEqual([]);
    expect(settings.overrides()).toEqual([]);
  });

  it("can't save a managed bot's settings: it has no section of its own", async () => {
    const { settings } = make({ changes: [[-1002, true]], managedBy: "boss_bot" });
    const report = await settings.report();
    expect(report.cannotSave).toMatch(/managed by boss_bot/);
    await expect(settings.save(report.fingerprint)).rejects.toThrow(ConfigEditError);
    expect(await readFile(file, "utf8")).toBe(CONFIG);
  });
});
