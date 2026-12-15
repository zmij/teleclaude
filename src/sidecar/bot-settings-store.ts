import type { DatabaseSync } from "node:sqlite";
import { BUDGET_SEVERITIES, type BudgetSeverity } from "../shared/budget.js";

/**
 * Schema 54: the owner's own settings of the bot, changed by their commands
 * (not the config), one row per setting. The first is `budget-alert`
 * (`/budget_alert on|off`, off by default). Next to it, the budget alerts
 * the owner was sent (budget-alerts.ts): per account and window, the level
 * told and when that window resets, so a restart doesn't tell them again.
 */
export const BOT_SETTINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS bot_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at INTEGER NOT NULL  -- ms since epoch
  );
  CREATE TABLE IF NOT EXISTS budget_alerts_sent (
    account    TEXT NOT NULL,
    window     TEXT NOT NULL,
    level      TEXT NOT NULL,     -- warning | critical
    resets_at  INTEGER,           -- ms since epoch, when known
    PRIMARY KEY (account, window)
  );
`;

export class BotSettingsStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Whether the owner is told of budget windows filling up. */
  budgetAlert(): boolean {
    return this.#get("budget-alert") === "on";
  }

  setBudgetAlert(on: boolean, now = Date.now()): void {
    this.#set("budget-alert", on ? "on" : "off", now);
  }

  /**
   * The watched groups the owner was told of while the bot's privacy mode was
   * on (the group watch, server.ts), so a restart doesn't tell them again.
   */
  allWatchPrivacyTold(): number[] {
    const value = this.#get("all-watch-privacy-told");
    if (value === undefined) {
      return [];
    }
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.filter((id): id is number => typeof id === "number" && Number.isSafeInteger(id))
        : [];
    } catch {
      // A value this version can't read: told again, at worst.
      return [];
    }
  }

  setAllWatchPrivacyTold(chatIds: readonly number[], now = Date.now()): void {
    this.#set("all-watch-privacy-told", JSON.stringify(chatIds), now);
  }

  #get(key: string): string | undefined {
    const row = this.#db.prepare("SELECT value FROM bot_settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  #set(key: string, value: string, now: number): void {
    this.#db
      .prepare(
        `INSERT INTO bot_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, now);
  }
}

/** A budget alert sent: the level told for a window, and when that window resets. */
export interface BudgetAlertSent {
  level: Exclude<BudgetSeverity, "normal">;
  resetsAt?: number;
}

/** Where the budget alerts sent are kept: the store, or memory (tests, a sidecar without one). */
export interface BudgetAlertKeeper {
  get(account: string, window: string): BudgetAlertSent | undefined;
  set(account: string, window: string, sent: BudgetAlertSent): void;
  delete(account: string, window: string): void;
}

export class BudgetAlertStore implements BudgetAlertKeeper {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  get(account: string, window: string): BudgetAlertSent | undefined {
    const row = this.#db
      .prepare("SELECT level, resets_at FROM budget_alerts_sent WHERE account = ? AND window = ?")
      .get(account, window) as { level: string; resets_at: number | null } | undefined;
    if (
      row === undefined ||
      row.level === "normal" ||
      !(BUDGET_SEVERITIES as readonly string[]).includes(row.level)
    ) {
      return undefined;
    }
    return {
      level: row.level as BudgetAlertSent["level"],
      ...(row.resets_at !== null && { resetsAt: row.resets_at }),
    };
  }

  set(account: string, window: string, sent: BudgetAlertSent): void {
    this.#db
      .prepare(
        `INSERT INTO budget_alerts_sent (account, window, level, resets_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (account, window) DO UPDATE SET level = excluded.level, resets_at = excluded.resets_at`,
      )
      .run(account, window, sent.level, sent.resetsAt ?? null);
  }

  delete(account: string, window: string): void {
    this.#db
      .prepare("DELETE FROM budget_alerts_sent WHERE account = ? AND window = ?")
      .run(account, window);
  }
}

/** The keeper in memory. */
export class MemoryBudgetAlerts implements BudgetAlertKeeper {
  readonly #sent = new Map<string, BudgetAlertSent>();

  get(account: string, window: string): BudgetAlertSent | undefined {
    return this.#sent.get(`${account}\n${window}`);
  }

  set(account: string, window: string, sent: BudgetAlertSent): void {
    this.#sent.set(`${account}\n${window}`, sent);
  }

  delete(account: string, window: string): void {
    this.#sent.delete(`${account}\n${window}`);
  }
}
