import { describe, expect, it } from "vitest";
import { limitsReport, limitWindows, usageLimitReset } from "../hooks/limits.js";
import { parseRequest } from "../src/shared/protocol.js";

const NOW = Date.UTC(2026, 11, 12, 10, 0);
const IN_TWO_HOURS = "2026-12-12T12:00:00.000Z";

describe("the plugin's usage reading (#225, step 6)", () => {
  it("takes the engine's windows, with resets in ms", () => {
    expect(
      limitWindows([
        { kind: "five_hour", percentUsed: 23.5, resetsAt: IN_TWO_HOURS },
        { kind: "seven_day", percentUsed: 7 },
        { kind: "", percentUsed: 1 },
        { kind: "broken", percentUsed: Number.NaN },
      ]),
    ).toEqual([
      { kind: "five_hour", percentUsed: 23.5, resetsAt: Date.parse(IN_TWO_HOURS) },
      { kind: "seven_day", percentUsed: 7 },
    ]);
  });

  it("is limited while a window is full, until its reset", () => {
    const windows = limitWindows([{ kind: "five_hour", percentUsed: 100, resetsAt: IN_TWO_HOURS }]);
    expect(limitsReport(windows, NOW)).toEqual({
      windows,
      limited: true,
      resetsAt: Date.parse(IN_TWO_HOURS),
    });
    expect(usageLimitReset(windows, NOW)).toBe(Date.parse(IN_TWO_HOURS));
    expect(limitsReport(limitWindows([{ kind: "five_hour", percentUsed: 80 }]), NOW).limited).toBe(
      false,
    );
  });

  it("counts a rate_limit stop failure only with a full window (else a plain 429)", () => {
    expect(usageLimitReset(limitWindows([{ kind: "five_hour", percentUsed: 99 }]), NOW)).toBe(
      undefined,
    );
    expect(limitsReport([], NOW, NOW + 1000)).toEqual({
      windows: [],
      limited: true,
      resetsAt: NOW + 1000,
    });
    expect(limitsReport([], NOW, NOW - 1).limited).toBe(false);
  });

  it("makes a request the switchboard takes", () => {
    const report = limitsReport(
      limitWindows([{ kind: "five_hour", percentUsed: 100, resetsAt: IN_TWO_HOURS }]),
      NOW,
    );
    expect(parseRequest({ id: 1, type: "limits", sessionId: "s", ...report })).toEqual({
      id: 1,
      type: "limits",
      sessionId: "s",
      ...report,
    });
  });
});
