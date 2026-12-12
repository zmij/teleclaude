import { beforeEach, describe, expect, it } from "vitest";
import { Attachments, type Effect } from "./attachment.js";
import { clockText, hasHeadroom, readingOf } from "./limits.js";

// Connection ids for sessions A, B and C.
const A = 1;
const B = 2;
const C = 3;
// 2026-12-12 (a Saturday) 10:00 UTC.
const NOW = Date.UTC(2026, 11, 12, 10, 0);
const HOUR = 60 * 60 * 1000;

describe("Attachments: usage limits (#225, step 6)", () => {
  let now = NOW;
  let registry: Attachments;
  const ownerTexts = (effects: readonly Effect[]): string[] =>
    effects.flatMap((effect) => (effect.kind === "owner" ? [effect.text] : []));
  const open = (percentUsed: number) => readingOf([{ kind: "five_hour", percentUsed }], false);
  const limited = (resetsAt: number) =>
    readingOf([{ kind: "five_hour", percentUsed: 100, resetsAt }], true, resetsAt);

  beforeEach(() => {
    now = NOW;
    registry = new Attachments({ now: () => now, timeZone: "UTC" });
    registry.register(A, "session-a", "project-a");
    registry.register(B, "session-b", "project-b");
    registry.register(C, "session-c", "project-c");
    registry.attach("session-a", { at: 1, capable: true });
    registry.attach("session-b", { at: 2, capable: true });
    registry.attach("session-c", { at: 3, capable: true });
  });

  it("fails the front desk over to the least used capable session with headroom", () => {
    registry.setUsage("session-b", open(60));
    registry.setUsage("session-c", open(20));
    const effects = registry.setUsage("session-a", limited(NOW + 2 * HOUR));
    expect(registry.attached?.sessionId).toBe("session-c");
    expect(ownerTexts(effects)).toEqual([
      "Front desk is now project-c (project-a is out of limits until 12:00).",
    ]);
    expect(effects[0]).toMatchObject({ notice: "front-desk" });
    expect(registry.frontLimited()).toBe(false);
  });

  it("does not fail over to a session that is not capable", () => {
    registry.setCapable("session-b", false);
    registry.setCapable("session-c", false);
    const effects = registry.setUsage("session-a", limited(NOW + 2 * HOUR));
    expect(registry.attached?.sessionId).toBe("session-a");
    expect(ownerTexts(effects)).toEqual([
      "No front desk: messages are held (project-a is out of limits until 12:00).",
    ]);
  });

  it("does not switch back when the limit lifts", () => {
    registry.setUsage("session-a", limited(NOW + HOUR));
    expect(registry.attached?.sessionId).toBe("session-b");
    now = NOW + 2 * HOUR;
    expect(registry.failOver()).toEqual([]);
    expect(registry.setUsage("session-a", open(0))).toEqual([]);
    expect(registry.attached?.sessionId).toBe("session-b");
  });

  it("holds when no capable session has headroom, and says so once", () => {
    registry.setUsage("session-b", limited(NOW + 3 * HOUR));
    registry.setUsage("session-c", limited(NOW + 4 * HOUR));
    const effects = registry.setUsage("session-a", limited(NOW + 2 * HOUR));
    expect(registry.attached?.sessionId).toBe("session-a");
    expect(registry.frontLimited()).toBe(true);
    expect(ownerTexts(effects)).toEqual([
      "No front desk: messages are held (project-a is out of limits until 12:00).",
    ]);
    expect(registry.setUsage("session-a", limited(NOW + 2 * HOUR))).toEqual([]);
    expect(registry.nextReset()).toBe(NOW + 2 * HOUR);
    // The front desk's own limit lifts: it takes messages again, nothing to say.
    now = NOW + 2 * HOUR;
    expect(registry.failOver()).toEqual([]);
    expect(registry.frontLimited()).toBe(false);
  });

  it("hands the role to the first session whose limit lifts while all were limited", () => {
    registry.setUsage("session-b", limited(NOW + HOUR));
    registry.setUsage("session-c", limited(NOW + 4 * HOUR));
    registry.setUsage("session-a", limited(NOW + 2 * HOUR));
    now = NOW + HOUR + 1;
    expect(ownerTexts(registry.failOver())).toEqual([
      "Front desk is now project-b (project-a is out of limits until 12:00).",
    ]);
    expect(registry.frontLimited()).toBe(false);
  });

  it("lets a session that reports a lifted limit take over a limited front desk", () => {
    registry.setUsage("session-b", limited(NOW + 3 * HOUR));
    registry.setUsage("session-c", limited(NOW + 4 * HOUR));
    registry.setUsage("session-a", limited(NOW + 2 * HOUR));
    const effects = registry.setUsage("session-c", open(5));
    expect(registry.attached?.sessionId).toBe("session-c");
    expect(ownerTexts(effects)).toEqual([
      "Front desk is now project-c (project-a is out of limits until 12:00).",
    ]);
  });

  it("gives the role to a capable session attaching while the front desk is limited", () => {
    registry.detach("session-b");
    registry.detach("session-c");
    registry.setUsage("session-a", limited(NOW + 26 * HOUR));
    const result = registry.attach("session-b", { at: 4, capable: true });
    expect(registry.attached?.sessionId).toBe("session-b");
    expect(ownerTexts(result.effects)).toEqual([
      "Attached to project-b.",
      "Front desk is now project-b (project-a is out of limits until Sun 12:00).",
    ]);
  });

  it("picks the least used session with headroom when the front desk leaves", () => {
    registry.setUsage("session-b", limited(NOW + HOUR));
    registry.setUsage("session-c", open(50));
    registry.detach("session-a");
    expect(registry.attached?.sessionId).toBe("session-c");
  });

  it("changes nothing for other sessions' readings while the front desk has headroom", () => {
    expect(registry.setUsage("session-b", open(99))).toEqual([]);
    expect(registry.setUsage("session-c", limited(NOW + HOUR))).toEqual([]);
    expect(registry.attached?.sessionId).toBe("session-a");
    expect(registry.hasHeadroom("session-c")).toBe(false);
    expect(registry.usage("session-b")?.percentUsed).toBe(99);
  });
});

describe("limits", () => {
  it("reads the fullest window and keeps the reset only with a limit", () => {
    const reading = readingOf(
      [
        { kind: "five_hour", percentUsed: 30 },
        { kind: "seven_day", percentUsed: 70 },
      ],
      false,
      NOW,
    );
    expect(reading).toMatchObject({ limited: false, percentUsed: 70 });
    expect(reading.resetsAt).toBeUndefined();
    expect(readingOf([], false).percentUsed).toBeUndefined();
  });

  it("tells reset times as a clock, a weekday or a date", () => {
    expect(clockText(NOW + 5 * 60_000, NOW, "UTC")).toBe("10:05");
    expect(clockText(NOW + 24 * HOUR, NOW, "UTC")).toBe("Sun 10:00");
    expect(clockText(NOW + 10 * 24 * HOUR, NOW, "UTC")).toBe("2026-12-22 10:00");
  });

  it("has headroom without a reading, without a limit, or past the reset", () => {
    expect(hasHeadroom(undefined, NOW)).toBe(true);
    expect(hasHeadroom(readingOf([], false), NOW)).toBe(true);
    expect(hasHeadroom(readingOf([], true, NOW + 1), NOW)).toBe(false);
    expect(hasHeadroom(readingOf([], true, NOW), NOW)).toBe(true);
    expect(hasHeadroom(readingOf([], true), NOW)).toBe(false);
  });
});
