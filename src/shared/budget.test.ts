import { describe, expect, it } from "vitest";
import {
  type BudgetFact,
  budgetFromCodex,
  budgetFromLimits,
  budgetFromUsageOutput,
  budgetSummary,
  budgetText,
  creditsText,
  levelOf,
  parseBudgetFact,
} from "./budget.js";

const AT = Date.parse("2026-12-15T12:00:00Z");
const UTC = "UTC";

/** What `claude -p --output-format stream-json --verbose "/usage"` prints (trimmed). */
const USAGE_OUTPUT = [
  JSON.stringify({ type: "system", subtype: "init", session_id: "s", tools: [] }),
  JSON.stringify({
    type: "assistant",
    message: {
      model: "<synthetic>",
      role: "assistant",
      content: [{ type: "text", text: "Current week (all models): 41% used" }],
    },
    usage_report: {
      rate_limits: {
        limits: [
          {
            kind: "session",
            group: "session",
            percent: 23,
            resets_at: "2026-12-15T15:00:00+00:00",
            scope: null,
            severity: "normal",
            is_active: false,
          },
          {
            kind: "weekly_all",
            group: "weekly",
            percent: 41,
            resets_at: "2026-12-21T06:00:00.035110+00:00",
            scope: null,
            severity: "normal",
            is_active: true,
          },
          {
            kind: "weekly_scoped",
            group: "weekly",
            percent: 80,
            resets_at: "2026-12-21T06:00:00+00:00",
            scope: { model: { display_name: "Opus" }, surface: null },
            severity: "warning",
            is_active: false,
          },
        ],
        extra_usage: {
          is_enabled: true,
          monthly_limit: 10000,
          used_credits: 0,
          utilization: 0,
          currency: "USD",
        },
      },
    },
  }),
  "not json",
  JSON.stringify({ type: "result", subtype: "success", local_command: "usage", total_cost_usd: 0 }),
].join("\n");

/** `account/rateLimits/read`'s result from `codex app-server`. */
const CODEX_RESULT = {
  rateLimits: {
    limitId: "codex",
    planType: "plus",
    primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: AT / 1000 + 3600 },
    secondary: { usedPercent: 93, windowDurationMins: 10080, resetsAt: AT / 1000 + 86_400 },
    credits: { hasCredits: true, unlimited: false, balance: "42" },
    spendControlReached: false,
    rateLimitReachedType: null,
  },
  rateLimitsByLimitId: {},
  ordinaryUsageAllowed: true,
};

describe("budget from Claude's /usage", () => {
  it("reads the windows, severities and credits from the stream-json output", () => {
    const fact = budgetFromUsageOutput(USAGE_OUTPUT, AT);
    expect(fact).toEqual({
      source: "claude",
      windows: [
        {
          kind: "five_hour",
          percent: 23,
          resetsAt: Date.parse("2026-12-15T15:00:00Z"),
          severity: "normal",
        },
        {
          kind: "seven_day",
          percent: 41,
          resetsAt: Date.parse("2026-12-21T06:00:00.035Z"),
          severity: "normal",
        },
        {
          kind: "seven_day:opus",
          label: "Opus",
          percent: 80,
          resetsAt: Date.parse("2026-12-21T06:00:00Z"),
          severity: "warning",
        },
      ],
      limited: false,
      credits: { usedMinor: 0, limitMinor: 10000, currency: "USD", enabled: true },
      at: AT,
    });
    // What it reads passes the fact's own validation (the request and the store).
    expect(parseBudgetFact(JSON.parse(JSON.stringify(fact)))).toEqual(fact);
  });

  it("keeps only the windows reported, and is limited at 100%", () => {
    const output = JSON.stringify({
      type: "assistant",
      message: {
        usage_report: {
          rate_limits: {
            limits: [{ kind: "weekly_all", percent: 100, resets_at: "2026-12-21T06:00:00Z" }],
            extra_usage: null,
          },
        },
      },
    });
    const fact = budgetFromUsageOutput(output, AT);
    expect(fact?.windows.map((window) => window.kind)).toEqual(["seven_day"]);
    expect(fact?.limited).toBe(true);
    expect(fact?.resetsAt).toBe(Date.parse("2026-12-21T06:00:00Z"));
    expect(fact?.credits).toBeUndefined();
  });

  it("has none without a usage report (an API key, or no profile scope)", () => {
    expect(budgetFromUsageOutput("", AT)).toBeUndefined();
    expect(
      budgetFromUsageOutput(
        JSON.stringify({ type: "assistant", usage_report: { rate_limits: null } }),
        AT,
      ),
    ).toBeUndefined();
  });
});

describe("budget from Codex's app-server", () => {
  it("maps the primary and secondary windows and the credits", () => {
    expect(budgetFromCodex(CODEX_RESULT, AT)).toEqual({
      source: "codex",
      windows: [
        { kind: "five_hour", percent: 12, resetsAt: AT + 3_600_000 },
        { kind: "seven_day", percent: 93, resetsAt: AT + 86_400_000 },
      ],
      limited: false,
      credits: { balance: "42" },
      at: AT,
    });
  });

  it("is limited when a limit was reached or ordinary usage is not allowed", () => {
    const reached = budgetFromCodex(
      {
        ...CODEX_RESULT,
        rateLimits: { ...CODEX_RESULT.rateLimits, rateLimitReachedType: "primary" },
      },
      AT,
    );
    expect(reached?.limited).toBe(true);
    expect(budgetFromCodex({ ...CODEX_RESULT, ordinaryUsageAllowed: false }, AT)?.limited).toBe(
      true,
    );
    expect(
      budgetFromCodex(
        {
          rateLimits: {
            primary: { usedPercent: 5, windowDurationMins: 60 },
            credits: { unlimited: true },
          },
        },
        AT,
      ),
    ).toEqual({
      source: "codex",
      windows: [{ kind: "60_min", percent: 5 }],
      limited: false,
      credits: { unlimited: true },
      at: AT,
    });
    expect(budgetFromCodex({}, AT)).toBeUndefined();
  });
});

describe("budget from a usage report", () => {
  it("takes the plugin's and the wrapper's windows as they are", () => {
    expect(
      budgetFromLimits(
        [{ kind: "five_hour", percentUsed: 55.55, resetsAt: AT + 1 }],
        true,
        AT + 1,
        AT,
      ),
    ).toEqual({
      source: "claude",
      windows: [{ kind: "five_hour", percent: 55.6, resetsAt: AT + 1 }],
      limited: true,
      resetsAt: AT + 1,
      at: AT,
    });
  });
});

describe("parseBudgetFact", () => {
  it("refuses what isn't a budget", () => {
    expect(() => parseBudgetFact({ source: "gemini", windows: [], limited: false, at: 1 })).toThrow(
      /source/,
    );
    expect(() =>
      parseBudgetFact({
        source: "claude",
        windows: [{ kind: "x", percent: -1 }],
        limited: false,
        at: 1,
      }),
    ).toThrow(/percent/);
    expect(() =>
      parseBudgetFact({
        source: "claude",
        windows: [{ kind: "x", percent: 1, severity: "dire" }],
        limited: false,
        at: 1,
      }),
    ).toThrow(/severity/);
    expect(() => parseBudgetFact({ source: "claude", windows: [], limited: "no", at: 1 })).toThrow(
      /limited/,
    );
  });
});

describe("budget display", () => {
  const fact: BudgetFact = {
    source: "claude",
    windows: [
      { kind: "five_hour", percent: 23, resetsAt: AT + 3 * 3_600_000 },
      { kind: "seven_day", percent: 41, resetsAt: Date.parse("2026-12-21T06:00:00Z") },
    ],
    limited: false,
    credits: { usedMinor: 0, limitMinor: 10000, currency: "USD", enabled: true },
    at: AT,
  };

  it("shows each window, when the fullest resets, and the credits", () => {
    expect(budgetText(fact, AT, UTC)).toBe(
      "5h 23% · week 41% (resets Mon 06:00) · credits $0/$100 this month",
    );
    expect(budgetSummary(fact, AT, UTC)).toBe("week 41%");
  });

  it("says when the account is out of usage", () => {
    const limited = { ...fact, limited: true, resetsAt: AT + 3_600_000 };
    expect(budgetSummary(limited, AT, UTC)).toBe("out of usage until 13:00");
    expect(budgetText(limited, AT, UTC)).toMatch(/^out of usage until 13:00 · 5h 23%/);
  });

  it("names a model's week, and other credits", () => {
    expect(
      budgetText(
        {
          source: "claude",
          windows: [{ kind: "seven_day:opus", label: "Opus", percent: 5 }],
          limited: false,
          at: AT,
        },
        AT,
        UTC,
      ),
    ).toBe("week (Opus) 5%");
    expect(creditsText({ usedMinor: 1250, currency: "EUR", enabled: false })).toBe(
      "credits 12.50 EUR this month (off)",
    );
    expect(creditsText({ balance: "42" })).toBe("credits 42");
    expect(creditsText({ unlimited: true })).toBe("credits unlimited");
  });
});

describe("levelOf", () => {
  it("takes the source's severity, else 75% and 90%", () => {
    expect(levelOf({ kind: "w", percent: 10, severity: "critical" })).toBe("critical");
    expect(levelOf({ kind: "w", percent: 74.9 })).toBe("normal");
    expect(levelOf({ kind: "w", percent: 75 })).toBe("warning");
    expect(levelOf({ kind: "w", percent: 90 })).toBe("critical");
  });
});
