import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SettingsEditor } from "./settings-edit.js";

// A fake token in the shape BotFather issues.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** A bot's settings file as a person keeps it: padded flow maps, a folded text, aligned comments. */
const SETTINGS = `# alpha's settings, in git
groups:
  -1001111111111:            # Dev chat
    topics: { pin: true }
  -1002222222222:            # Friends
    topics: { pin: false }
commands:
  hello:                     # the greeting
    description: "Say hello"
    response: >-
      Hello there,
      this is a bot
      that folds
      its greeting.
envoy:
  account: personal          # the envoy's
custody:
  plans: [ main ]            # in order
`;

function config(settingsFile: string): string {
  return `# my bots
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001           # me
    settings: ${settingsFile}
    quiet-notices: true       # fewer pings
    strangers:
      refusal: >-
        Sorry,
        not now.
`;
}

/** The lines one text has that the other hasn't, each way. */
function changed(before: string, after: string): { removed: string[]; added: string[] } {
  const a = before.split("\n");
  const b = after.split("\n");
  return {
    removed: a.filter((line) => !b.includes(line)),
    added: b.filter((line) => !a.includes(line)),
  };
}

describe("the bot's settings, written back", () => {
  let dir: string;
  let configFile: string;
  let settingsFile: string;
  let editor: SettingsEditor;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-settings-edit-"));
    configFile = path.join(dir, "config.yaml");
    settingsFile = path.join(dir, "alpha.yaml");
    await writeFile(configFile, config(settingsFile), { mode: 0o600 });
    await writeFile(settingsFile, SETTINGS, { mode: 0o600 });
    editor = new SettingsEditor({
      configFile,
      section: ["telegram", "alpha_bot"],
      bot: "alpha_bot",
    });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("changes the envoy's account in the settings file, and nothing else there or in config.yaml", async () => {
    await editor.edit([{ path: ["envoy", "account"], value: "anna" }]);
    expect(changed(SETTINGS, await readFile(settingsFile, "utf8"))).toEqual({
      removed: ["  account: personal          # the envoy's"],
      added: ["  account: anna          # the envoy's"],
    });
    expect(await readFile(configFile, "utf8")).toBe(config(settingsFile));
  });

  it("writes a plan list in place, its padding and comment kept", async () => {
    await editor.edit([
      { path: ["custody", "plans"], value: ["main", "spare"], preferSettings: true },
    ]);
    expect(changed(SETTINGS, await readFile(settingsFile, "utf8"))).toEqual({
      removed: ["  plans: [ main ]            # in order"],
      added: ["  plans: [ main, spare ]            # in order"],
    });
  });

  it("adds a key on its own line", async () => {
    await editor.edit([{ path: ["envoy", "lazy-backfill"], value: "1y" }]);
    const text = await readFile(settingsFile, "utf8");
    expect(changed(SETTINGS, text)).toEqual({ removed: [], added: ["  lazy-backfill: 1y"] });
  });

  it("removes a section's lines only", async () => {
    await editor.edit([{ path: ["envoy"] }]);
    const text = await readFile(settingsFile, "utf8");
    expect(text).toBe(SETTINGS.replace("envoy:\n  account: personal          # the envoy's\n", ""));
  });

  it("writes a new key into config.yaml without reflowing it", async () => {
    await editor.edit([{ path: ["budget-alert"], value: true }]);
    expect(changed(config(settingsFile), await readFile(configFile, "utf8"))).toEqual({
      removed: [],
      added: ["    budget-alert: true"],
    });
    expect(await readFile(settingsFile, "utf8")).toBe(SETTINGS);
  });
});
