import { describe, expect, it } from "vitest";
import { historyRange, parseTimePoint } from "./history.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");

describe("parseTimePoint", () => {
  it("reads spans back from now (m is minutes) and ISO times", () => {
    expect(parseTimePoint("30m", NOW, "since")).toBe(NOW - 30 * 60_000);
    expect(parseTimePoint("90min", NOW, "since")).toBe(NOW - 90 * 60_000);
    expect(parseTimePoint("2h", NOW, "since")).toBe(NOW - 2 * 3_600_000);
    expect(parseTimePoint("1w", NOW, "since")).toBe(NOW - 7 * 86_400_000);
    expect(parseTimePoint("2026-12-08T10:00:00Z", NOW, "since")).toBe(
      Date.parse("2026-12-08T10:00:00Z"),
    );
    expect(() => parseTimePoint("yesterday", NOW, "since")).toThrow(/since must be a span/);
  });
});

describe("historyRange", () => {
  it("defaults to since-instruction and maps each option to a range", () => {
    expect(historyRange({}, NOW)).toEqual({ kind: "since-instruction" });
    expect(historyRange({ last: "5" }, NOW)).toEqual({ kind: "last", count: 5 });
    expect(historyRange({ sinceId: 10 }, NOW)).toEqual({ kind: "ids", from: 10 });
    expect(historyRange({ fromId: 3, toId: 7 }, NOW)).toEqual({ kind: "ids", from: 3, to: 7 });
    expect(historyRange({ since: "1h", until: "10m" }, NOW)).toEqual({
      kind: "time",
      from: NOW - 3_600_000,
      to: NOW - 600_000,
    });
  });

  it("asks for what came after the latest instruction", () => {
    expect(historyRange({ afterInstruction: true })).toEqual({ kind: "after-instruction" });
    expect(() => historyRange({ afterInstruction: true, last: 3 })).toThrow(/give one range/);
  });

  it("reads exact id lists, as text or numbers", () => {
    expect(historyRange({ ids: "3948, 3949" })).toEqual({ kind: "list", ids: [3948, 3949] });
    expect(historyRange({ ids: [7] })).toEqual({ kind: "list", ids: [7] });
    expect(() => historyRange({ ids: "1,x" })).toThrow(/ids must be a positive integer/);
    expect(() => historyRange({ ids: "1", last: 2 })).toThrow(/give one range/);
  });

  it("refuses mixed or malformed ranges", () => {
    expect(() => historyRange({ last: 5, since: "1h" }, NOW)).toThrow(/give one range/);
    expect(() => historyRange({ last: "0" }, NOW)).toThrow(/last must be a positive integer/);
    expect(() => historyRange({ until: "1h" }, NOW)).toThrow(/until needs since/);
  });
});
