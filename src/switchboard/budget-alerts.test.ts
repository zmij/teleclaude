import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BudgetFact, BudgetWindow } from "../shared/budget.js";
import { BudgetAlerts } from "./budget-alerts.js";

const HOUR = 3_600_000;
const START = Date.parse("2026-12-15T12:00:00Z");

function fact(...windows: BudgetWindow[]): BudgetFact {
  return { source: "claude", windows, limited: false, at: Date.now() };
}

describe("budget alerts", () => {
  let alerts: BudgetAlerts;
  const check = (reading: BudgetFact, account = "local@:claude") =>
    alerts.check(account, "project-a", reading, Date.now(), "UTC").map((alert) => alert.text);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    alerts = new BudgetAlerts();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("tells warning at 75% and critical at 90% without a severity, once each", () => {
    const resetsAt = START + 5 * HOUR;
    expect(check(fact({ kind: "five_hour", percent: 74, resetsAt }))).toEqual([]);
    expect(check(fact({ kind: "five_hour", percent: 75, resetsAt }))).toEqual([
      "🟠 Budget warning: 5h at 75% on the claude account of project-a, resets 17:00.",
    ]);
    expect(check(fact({ kind: "five_hour", percent: 80, resetsAt }))).toEqual([]);
    expect(check(fact({ kind: "five_hour", percent: 90, resetsAt }))).toEqual([
      "🔴 Budget critical: 5h at 90% on the claude account of project-a, resets 17:00.",
    ]);
    expect(check(fact({ kind: "five_hour", percent: 99, resetsAt }))).toEqual([]);
  });

  it("goes by the source's severity when it gives one", () => {
    expect(check(fact({ kind: "seven_day", percent: 60, severity: "warning" }))).toHaveLength(1);
    expect(check(fact({ kind: "seven_day", percent: 95, severity: "warning" }))).toEqual([]);
    expect(check(fact({ kind: "seven_day", percent: 70, severity: "critical" }))).toEqual([
      "🔴 Budget critical: week at 70% on the claude account of project-a.",
    ]);
  });

  it("tells a level again after it dropped below it", () => {
    expect(check(fact({ kind: "seven_day", percent: 91 }))).toHaveLength(1);
    // Down to warning: not told (it was critical), but critical again is.
    expect(check(fact({ kind: "seven_day", percent: 85 }))).toEqual([]);
    expect(check(fact({ kind: "seven_day", percent: 92 }))).toHaveLength(1);
    // Back to normal: warning is told again.
    expect(check(fact({ kind: "seven_day", percent: 10 }))).toEqual([]);
    expect(check(fact({ kind: "seven_day", percent: 76 }))).toHaveLength(1);
  });

  it("tells again once the window reset", () => {
    const resetsAt = START + 2 * HOUR;
    expect(check(fact({ kind: "five_hour", percent: 80, resetsAt }))).toHaveLength(1);
    vi.advanceTimersByTime(HOUR);
    expect(check(fact({ kind: "five_hour", percent: 85, resetsAt }))).toEqual([]);
    vi.advanceTimersByTime(HOUR);
    // The reset time passed: a reading at warning is a new window's.
    expect(
      check(fact({ kind: "five_hour", percent: 78, resetsAt: resetsAt + 5 * HOUR })),
    ).toHaveLength(1);
  });

  it("keeps accounts and windows apart", () => {
    expect(check(fact({ kind: "five_hour", percent: 80 }))).toHaveLength(1);
    expect(check(fact({ kind: "seven_day", percent: 80 }))).toHaveLength(1);
    expect(check(fact({ kind: "five_hour", percent: 80 }), "user:bea@:claude")).toHaveLength(1);
    expect(check(fact({ kind: "five_hour", percent: 80 }))).toEqual([]);
  });
});
