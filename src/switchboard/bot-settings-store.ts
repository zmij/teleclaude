import type { DatabaseSync } from "node:sqlite";
import { BUDGET_SEVERITIES, type BudgetSeverity } from "../shared/budget.js";
import type {
  SecretaryChatSetting,
  SecretaryExcludeSetting,
  SecretarySwitches,
} from "../shared/secretary.js";

/** The key prefix of a secretary chat's runtime settings (`secretary-chat:<id or @username>`). */
const SECRETARY_CHAT = "secretary-chat:";

/** The key prefix of a chat's runtime exclusion (`secretary-exclude:<id or @username>`: on or off). */
const SECRETARY_EXCLUDE = "secretary-exclude:";

/** The key of the secretary's runtime default, for the chats `secretary.chats` doesn't list. */
const SECRETARY_DEFAULT = "secretary-default";

/**
 * Schema 54: the owner's own settings of the bot, changed by their commands
 * (not the config), one row per setting. The first is `budget-alert`
 * (`/budget_alert on|off`, winning over the config's `budget-alert`, off by
 * default; `settings save` writes it to the config and drops it). Next to it, the budget alerts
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

  /**
   * Whether the owner is told of budget windows filling up: their
   * `/budget_alert`, else the config's `budget-alert` (`configured`).
   */
  budgetAlert(configured = false): boolean {
    return this.budgetAlertOverride() ?? configured;
  }

  /** The owner's `/budget_alert`, when they set one (it wins over the config). */
  budgetAlertOverride(): boolean | undefined {
    const value = this.#get("budget-alert");
    return value === undefined ? undefined : value === "on";
  }

  /**
   * The owner's lazy backfill through the envoy (docs/envoy.md#lazy-backfill), as `/backfill`
   * set it: `off`, `full` (the whole history), or a span (`1y`); undefined: never set.
   */
  lazyBackfill(): string | undefined {
    return this.#get("envoy-lazy-backfill");
  }

  setLazyBackfill(value: string, now = Date.now()): void {
    this.#set("envoy-lazy-backfill", value, now);
  }

  setBudgetAlert(on: boolean, now = Date.now()): void {
    this.#set("budget-alert", on ? "on" : "off", now);
  }

  /** Drops the owner's `/budget_alert`, so the config decides again. */
  clearBudgetAlert(): void {
    this.#delete("budget-alert");
  }

  /**
   * The watched groups the owner was told the bot can't read (the group
   * watch, server.ts), so a restart doesn't tell them again.
   */
  allWatchUnreadableTold(): number[] {
    const value = this.#get("all-watch-unreadable-told");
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

  setAllWatchUnreadableTold(chatIds: readonly number[], now = Date.now()): void {
    this.#set("all-watch-unreadable-told", JSON.stringify(chatIds), now);
  }

  /** The owner's `/brief on|off` for a sandbox session (#409), by its slot; it wins over the config. */
  briefChoice(slot: string): boolean | undefined {
    const value = this.#get(`brief:${slot}`);
    return value === undefined ? undefined : value === "on";
  }

  setBriefChoice(slot: string, on: boolean, now = Date.now()): void {
    this.#set(`brief:${slot}`, on ? "on" : "off", now);
  }

  /**
   * The owner's runtime changes of secretary chats (`/secretary`, the
   * `secretary` tool's `set`): each chat's two switches, winning over
   * `secretary.chats`.
   */
  secretaryChats(): SecretaryChatSetting[] {
    const rows = this.#db
      .prepare("SELECT key, value FROM bot_settings WHERE key LIKE ? ORDER BY updated_at")
      .all(`${SECRETARY_CHAT}%`) as { key: string; value: string }[];
    const settings: SecretaryChatSetting[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.value) as { route?: unknown; reply?: unknown };
        if (typeof parsed.route === "boolean" && typeof parsed.reply === "boolean") {
          settings.push({
            key: row.key.slice(SECRETARY_CHAT.length),
            route: parsed.route,
            reply: parsed.reply,
          });
        }
      } catch {
        // A value this version can't read: the config decides for that chat.
      }
    }
    return settings;
  }

  setSecretaryChat(setting: SecretaryChatSetting, now = Date.now()): void {
    this.#set(
      `${SECRETARY_CHAT}${setting.key}`,
      JSON.stringify({ route: setting.route, reply: setting.reply }),
      now,
    );
  }

  /** Drops a chat's runtime settings (one key), or all of them: the config decides again. */
  clearSecretaryChat(key?: string): void {
    if (key === undefined) {
      this.#db.prepare("DELETE FROM bot_settings WHERE key LIKE ?").run(`${SECRETARY_CHAT}%`);
    } else {
      this.#delete(`${SECRETARY_CHAT}${key}`);
    }
  }

  /**
   * The owner's runtime exclusions of secretary chats (the "Manage bot" card), over
   * `secretary.exclude.chats`, oldest first.
   */
  secretaryExcludes(): SecretaryExcludeSetting[] {
    const rows = this.#db
      .prepare("SELECT key, value FROM bot_settings WHERE key LIKE ? ORDER BY updated_at")
      .all(`${SECRETARY_EXCLUDE}%`) as { key: string; value: string }[];
    return rows
      .filter((row) => row.value === "on" || row.value === "off")
      .map((row) => ({
        key: row.key.slice(SECRETARY_EXCLUDE.length),
        excluded: row.value === "on",
      }));
  }

  setSecretaryExclude(setting: SecretaryExcludeSetting, now = Date.now()): void {
    this.#set(`${SECRETARY_EXCLUDE}${setting.key}`, setting.excluded ? "on" : "off", now);
  }

  /** Drops a chat's runtime exclusion (one key), or all of them: the config decides again. */
  clearSecretaryExclude(key?: string): void {
    if (key === undefined) {
      this.#db.prepare("DELETE FROM bot_settings WHERE key LIKE ?").run(`${SECRETARY_EXCLUDE}%`);
    } else {
      this.#delete(`${SECRETARY_EXCLUDE}${key}`);
    }
  }

  /**
   * The owner's runtime default for secretary chats not listed (`/secretary
   * route|reply * on|off`, the tool's `set` with `chat: "*"`), winning over
   * `secretary.default`; undefined: the config decides.
   */
  secretaryDefault(): SecretarySwitches | undefined {
    const value = this.#get(SECRETARY_DEFAULT);
    if (value === undefined) {
      return undefined;
    }
    try {
      const parsed = JSON.parse(value) as { route?: unknown; reply?: unknown };
      return typeof parsed.route === "boolean" && typeof parsed.reply === "boolean"
        ? { route: parsed.route, reply: parsed.reply }
        : undefined;
    } catch {
      // A value this version can't read: the config decides.
      return undefined;
    }
  }

  setSecretaryDefault(switches: SecretarySwitches, now = Date.now()): void {
    this.#set(
      SECRETARY_DEFAULT,
      JSON.stringify({ route: switches.route, reply: switches.reply }),
      now,
    );
  }

  /** Drops the runtime default: `secretary.default` decides again. */
  clearSecretaryDefault(): void {
    this.#delete(SECRETARY_DEFAULT);
  }

  /**
   * The bot id (getMe) the switchboard last ran with: a config key whose token now belongs to
   * another bot keeps its store, and this tells the two apart.
   */
  lastBotId(): number | undefined {
    const value = Number(this.#get("bot-id"));
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }

  setLastBotId(botId: number, now: number): void {
    this.#set("bot-id", String(botId), now);
  }

  #get(key: string): string | undefined {
    const row = this.#db.prepare("SELECT value FROM bot_settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  #delete(key: string): void {
    this.#db.prepare("DELETE FROM bot_settings WHERE key = ?").run(key);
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

/** Where the budget alerts sent are kept: the store, or memory (tests, a switchboard without one). */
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
