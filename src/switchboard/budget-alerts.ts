import {
  type BudgetFact,
  type BudgetSeverity,
  levelOf,
  levelRank,
  windowName,
} from "../shared/budget.js";
import { clockText } from "../shared/clock.js";
import { type BudgetAlertKeeper, MemoryBudgetAlerts } from "./bot-settings-store.js";

/**
 * Budget alerts (`/budget_alert on`): the owner is told in Telegram when an
 * account's usage window reaches warning, and again at critical. The level is
 * the one the source reports (Claude's `/usage` gives a severity), else 75%
 * for warning and 90% for critical.
 *
 * Each account, window and level is told once: not again until the window
 * resets (its reset time passes) or its level drops below it, so a window that
 * goes back down and up again is told again. Several sessions on one account
 * report the same windows; they count once. What was told is kept in the
 * store (`budget_alerts_sent`), so a switchboard restart (every release) doesn't
 * tell it again; a reset or a drop clears it.
 */

export interface BudgetAlert {
  /** The window that crossed, as named to the owner (`week`, `5h`). */
  window: string;
  level: Exclude<BudgetSeverity, "normal">;
  text: string;
}

export class BudgetAlerts {
  /** Per account and window kind: the level last told (or seen, when it dropped). */
  readonly #sent: BudgetAlertKeeper;

  constructor(sent: BudgetAlertKeeper = new MemoryBudgetAlerts()) {
    this.#sent = sent;
  }

  /**
   * The alerts a new reading makes for an account (`who` names it in the
   * text: the session that reported it). Updates what was told.
   */
  check(
    account: string,
    who: string,
    fact: BudgetFact,
    now: number,
    timeZone?: string,
  ): BudgetAlert[] {
    const alerts: BudgetAlert[] = [];
    for (const window of fact.windows) {
      let told = this.#sent.get(account, window.kind);
      if (told?.resetsAt !== undefined && told.resetsAt <= now) {
        // The window reset since: its levels may be told again.
        this.#sent.delete(account, window.kind);
        told = undefined;
      }
      const level = levelOf(window);
      if (level === "normal") {
        if (told !== undefined) {
          this.#sent.delete(account, window.kind);
        }
        continue;
      }
      const resetsAt = window.resetsAt ?? told?.resetsAt;
      const next = { level, ...(resetsAt !== undefined && { resetsAt }) };
      if (told !== undefined && levelRank(level) <= levelRank(told.level)) {
        // Told already, or dropped from critical to warning: remember the lower level.
        if (told.level !== level || told.resetsAt !== resetsAt) {
          this.#sent.set(account, window.kind, next);
        }
        continue;
      }
      this.#sent.set(account, window.kind, next);
      const name = windowName(window);
      const resets =
        window.resetsAt === undefined
          ? ""
          : `, resets ${clockText(window.resetsAt, now, timeZone)}`;
      const icon = level === "critical" ? "🔴" : "🟠";
      alerts.push({
        window: name,
        level,
        text: `${icon} Budget ${level}: ${name} at ${Math.round(window.percent)}% on the ${fact.source} account of ${who}${resets}.`,
      });
    }
    return alerts;
  }
}
