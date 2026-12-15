import {
  type BudgetFact,
  type BudgetSeverity,
  levelOf,
  levelRank,
  windowName,
} from "../shared/budget.js";
import { clockText } from "../shared/clock.js";

/**
 * Budget alerts (`/budget_alert on`): the owner is told in Telegram when an
 * account's usage window reaches warning, and again at critical. The level is
 * the one the source reports (Claude's `/usage` gives a severity), else 75%
 * for warning and 90% for critical.
 *
 * Each account, window and level is told once: not again until the window
 * resets (its reset time passes) or its level drops below it, so a window that
 * goes back down and up again is told again. Several sessions on one account
 * report the same windows; they count once. What was told is kept in memory:
 * a sidecar restart may tell a window's current level once more.
 */

interface Told {
  level: BudgetSeverity;
  resetsAt?: number;
}

export interface BudgetAlert {
  /** The window that crossed, as named to the owner (`week`, `5h`). */
  window: string;
  level: Exclude<BudgetSeverity, "normal">;
  text: string;
}

export class BudgetAlerts {
  /** Per account, per window kind: the level last told (or seen, when it dropped). */
  readonly #told = new Map<string, Map<string, Told>>();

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
    let windows = this.#told.get(account);
    if (windows === undefined) {
      windows = new Map();
      this.#told.set(account, windows);
    }
    const alerts: BudgetAlert[] = [];
    for (const window of fact.windows) {
      let told = windows.get(window.kind);
      if (told?.resetsAt !== undefined && told.resetsAt <= now) {
        // The window reset since: its levels may be told again.
        windows.delete(window.kind);
        told = undefined;
      }
      const level = levelOf(window);
      const resetsAt = window.resetsAt ?? told?.resetsAt;
      if (level === "normal") {
        windows.delete(window.kind);
        continue;
      }
      if (told !== undefined && levelRank(level) <= levelRank(told.level)) {
        // Told already, or dropped from critical to warning: remember the lower level.
        windows.set(window.kind, { level, ...(resetsAt !== undefined && { resetsAt }) });
        continue;
      }
      windows.set(window.kind, { level, ...(resetsAt !== undefined && { resetsAt }) });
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
