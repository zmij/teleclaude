import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BudgetFact } from "../shared/budget.js";
import { BudgetAlerts } from "./budget-alerts.js";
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

  it("wins over the config's budget-alert; a choice that matches the config is dropped", () => {
    store = MessageStore.open(file);
    expect(store.settings.budgetAlert(true)).toBe(true);
    expect(budgetAlertCommand("off", store, true)).toBe("Budget alerts are off.");
    expect(store.settings.budgetAlertOverride()).toBe(false);
    expect(store.settings.budgetAlert(true)).toBe(false);
    expect(budgetAlertCommand("on", store, true)).toMatch(/^Budget alerts are on/);
    expect(store.settings.budgetAlertOverride()).toBeUndefined();
    store.settings.setBudgetAlert(true);
    store.settings.clearBudgetAlert();
    expect(store.settings.budgetAlertOverride()).toBeUndefined();
  });

  it("keeps the budget alerts sent across a restart, and clears them on a reset or a drop", () => {
    const now = Date.parse("2026-12-15T12:00:00Z");
    const resetsAt = now + 3_600_000;
    const reading = (percent: number, at = now): BudgetFact => ({
      source: "claude",
      windows: [{ kind: "five_hour", percent, resetsAt }],
      limited: false,
      at,
    });
    store = MessageStore.open(file);
    expect(new BudgetAlerts(store.budgetAlerts).check("a", "s", reading(80), now)).toHaveLength(1);
    expect(store.budgetAlerts.get("a", "five_hour")).toEqual({ level: "warning", resetsAt });
    // A restart (every release): a new switchboard over the same store tells nothing again.
    store.close();
    store = MessageStore.open(file);
    expect(new BudgetAlerts(store.budgetAlerts).check("a", "s", reading(85), now)).toEqual([]);
    // A drop to normal clears it, and a rise is told again.
    const alerts = new BudgetAlerts(store.budgetAlerts);
    expect(alerts.check("a", "s", reading(10), now)).toEqual([]);
    expect(store.budgetAlerts.get("a", "five_hour")).toBeUndefined();
    expect(alerts.check("a", "s", reading(80), now)).toHaveLength(1);
    // Past the reset time, it goes with the next reading.
    expect(alerts.check("a", "s", reading(10), resetsAt + 1)).toEqual([]);
    expect(store.budgetAlerts.get("a", "five_hour")).toBeUndefined();
  });

  it("upgrades a schema 53 store with the settings and budget alert tables", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE bot_settings; DROP TABLE budget_alerts_sent; PRAGMA user_version = 53");
    db.close();

    store = MessageStore.open(file);
    expect(store.settings.budgetAlert()).toBe(false);
    store.settings.setBudgetAlert(true);
    expect(store.settings.budgetAlert()).toBe(true);
    store.budgetAlerts.set("a", "seven_day", { level: "warning", resetsAt: 5 });
    expect(store.budgetAlerts.get("a", "seven_day")).toEqual({ level: "warning", resetsAt: 5 });
    store.close();
    store = undefined;
    const check = new DatabaseSync(file);
    expect(
      (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    ).toBe(71);
    check.close();
  });
});
