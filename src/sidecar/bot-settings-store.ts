import type { DatabaseSync } from "node:sqlite";

/**
 * Schema 54: the owner's own settings of the bot, changed by their commands
 * (not the config), one row per setting. The first is `budget-alert`
 * (`/budget_alert on|off`, off by default).
 */
export const BOT_SETTINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS bot_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at INTEGER NOT NULL  -- ms since epoch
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
