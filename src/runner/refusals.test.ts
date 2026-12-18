import { describe, expect, it } from "vitest";
import type { BudgetFact } from "../shared/budget.js";
import {
  checkRefusal,
  chooseReset,
  FRESH_LIMITS_MS,
  limitsResetOf,
  limitsShown,
  limitsSourceOf,
  RESET_AGREE_MS,
} from "./refusals.js";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const HOUR = 3600_000;

const fact = (percents: number[], extra: Partial<BudgetFact> = {}): BudgetFact => ({
  source: "codex",
  windows: percents.map((percent, i) => ({
    kind: i === 0 ? "five_hour" : "seven_day",
    percent,
    resetsAt: NOW + (i + 1) * HOUR,
  })),
  limited: false,
  at: NOW,
  ...extra,
});

describe("checking a refusal against the account's limits", () => {
  it("reads Codex's limits for Codex, claude's otherwise", () => {
    expect(limitsSourceOf("codex")).toBe("codex");
    expect(limitsSourceOf("anthropic")).toBe("claude");
    expect(limitsSourceOf(undefined)).toBe("claude");
  });

  it("confirms on a limited account or a full window", () => {
    expect(checkRefusal(fact([40], { limited: true }), "codex", NOW).verdict).toBe("confirms");
    expect(checkRefusal(fact([27, 100]), "codex", NOW).verdict).toBe("confirms");
  });

  it("contradicts when every window is short of full", () => {
    const check = checkRefusal(fact([27, 41]), "codex", NOW + 1000);
    expect(check).toMatchObject({
      verdict: "contradicts",
      shows: "the 5-hour window at 27% used, the weekly window at 41%",
    });
  });

  it("has nothing to go by without a fresh reading of the same source with windows", () => {
    expect(checkRefusal(undefined, "codex", NOW).verdict).toBe("none");
    expect(checkRefusal(fact([27]), "claude", NOW).verdict).toBe("none");
    expect(checkRefusal(fact([27]), "codex", NOW + FRESH_LIMITS_MS + 1).verdict).toBe("none");
    expect(checkRefusal(fact([]), "codex", NOW).verdict).toBe("none");
  });

  it("names the windows, the account's limit first", () => {
    expect(limitsShown(fact([100.4], { limited: true }))).toBe(
      "the account limited, the 5-hour window at 100% used",
    );
    expect(limitsShown({ ...fact([]), windows: [{ kind: "120_min", percent: 3 }] })).toBe(
      "the 2h window at 3% used",
    );
  });

  it("takes the reading's reset when the error gives none or disagrees", () => {
    expect(chooseReset(undefined, undefined)).toEqual({ from: "none" });
    expect(chooseReset(NOW, undefined)).toEqual({ at: NOW, from: "error" });
    expect(chooseReset(undefined, NOW)).toEqual({ at: NOW, from: "limits" });
    expect(chooseReset(NOW, NOW + RESET_AGREE_MS)).toEqual({ at: NOW, from: "error" });
    expect(chooseReset(NOW, NOW + RESET_AGREE_MS + 1)).toEqual({
      at: NOW + RESET_AGREE_MS + 1,
      from: "limits",
      disagree: true,
    });
  });

  it("reads the reset from the account's, else its full windows'", () => {
    expect(limitsResetOf(fact([100, 100], { resetsAt: NOW + 5 * HOUR }))).toBe(NOW + 5 * HOUR);
    expect(limitsResetOf(fact([100, 100]))).toBe(NOW + 2 * HOUR);
    expect(limitsResetOf(fact([100, 41]))).toBe(NOW + HOUR);
    expect(limitsResetOf(fact([27, 41]))).toBeUndefined();
  });
});
