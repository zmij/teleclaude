import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { budgetAlertCommand } from "./commands.js";
import { MessageStore } from "./store.js";

describe("the bot's own settings and /budget_alert", () => {
  let dir: string;
  let file: string;
  let store: MessageStore | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-settings-"));
    file = path.join(dir, "bot.sqlite");
  });

  afterEach(async () => {
    store?.close();
    store = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("is off by default; /budget_alert on|off sets it, alone it says it", () => {
    store = MessageStore.open(file);
    expect(store.settings.budgetAlert()).toBe(false);
    expect(budgetAlertCommand("", store)).toMatch(/^Budget alerts are off\./);
    expect(budgetAlertCommand(" ON ", store)).toMatch(/^Budget alerts are on/);
    expect(store.settings.budgetAlert()).toBe(true);
    expect(budgetAlertCommand("", store)).toMatch(/^Budget alerts are on/);
    expect(budgetAlertCommand("maybe", store)).toMatch(/^Use \/budget_alert on/);
    expect(store.settings.budgetAlert()).toBe(true);
    expect(budgetAlertCommand("off", store)).toBe("Budget alerts are off.");
    // Kept in the store: a restart keeps it.
    store.settings.setBudgetAlert(true);
    store.close();
    store = MessageStore.open(file);
    expect(store.settings.budgetAlert()).toBe(true);
  });

  it("upgrades a schema 52 store with the settings table", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE bot_settings; PRAGMA user_version = 52");
    db.close();

    store = MessageStore.open(file);
    expect(store.settings.budgetAlert()).toBe(false);
    store.settings.setBudgetAlert(true);
    expect(store.settings.budgetAlert()).toBe(true);
    store.close();
    store = undefined;
    const check = new DatabaseSync(file);
    expect(
      (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    ).toBe(54);
    check.close();
  });
});
