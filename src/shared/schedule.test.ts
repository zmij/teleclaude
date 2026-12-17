import { describe, expect, it } from "vitest";
import { matches, nextDue, parseSchedule } from "./schedule.js";

const at = (iso: string) => Date.parse(iso);
/** The minutes of a UTC day a schedule names, as HH:MM. */
function timesOn(day: string, text: string, timezone = "UTC"): string[] {
  const schedule = parseSchedule(text, timezone);
  const start = at(`${day}T00:00:00Z`);
  const times: string[] = [];
  for (let minute = 0; minute < 24 * 60; minute++) {
    if (matches(schedule, start + minute * 60_000)) {
      times.push(new Date(start + minute * 60_000).toISOString().slice(11, 16));
    }
  }
  return times;
}

describe("schedules", () => {
  it("runs hourly at a given minute, and within hours", () => {
    expect(timesOn("2026-12-17", "7 * * * *")).toHaveLength(24);
    expect(timesOn("2026-12-17", "7 * * * *").slice(0, 2)).toEqual(["00:07", "01:07"]);
    expect(timesOn("2026-12-17", "7 9-11 * * *")).toEqual(["09:07", "10:07", "11:07"]);
  });

  it("reads lists, steps and names", () => {
    expect(timesOn("2026-12-17", "0,30 8 * * *")).toEqual(["08:00", "08:30"]);
    expect(timesOn("2026-12-17", "*/20 8 * * *")).toEqual(["08:00", "08:20", "08:40"]);
    expect(timesOn("2026-12-17", "50/5 8 * * *")).toEqual(["08:50", "08:55"]);
    // 17 December 2026 is a Thursday, the 20th a Sunday (0 and 7).
    expect(timesOn("2026-12-17", "0 9 * dec mon-fri")).toEqual(["09:00"]);
    expect(timesOn("2026-12-20", "0 9 * * mon-fri")).toEqual([]);
    expect(timesOn("2026-12-20", "0 9 * * 7")).toEqual(["09:00"]);
  });

  it("takes either day field when both are given, as cron does", () => {
    expect(timesOn("2026-12-17", "0 9 1 * thu")).toEqual(["09:00"]);
    expect(timesOn("2026-12-01", "0 9 1 * thu")).toEqual(["09:00"]);
    expect(timesOn("2026-12-18", "0 9 1 * thu")).toEqual([]);
  });

  it("follows the time zone's clock, summer time included", () => {
    expect(timesOn("2026-01-15", "0 9 * * *", "Europe/Paris")).toEqual(["08:00"]);
    expect(timesOn("2026-07-15", "0 9 * * *", "Europe/Paris")).toEqual(["07:00"]);
  });

  it.each([
    ["* * * *", /five fields/],
    ["60 * * * *", /minute field takes 0 to 59/],
    ["* * * * funday", /day of the week field/],
    ["*/0 * * * *", /step must be 1 or more/],
    ["9-5 * * * *", /goes backwards/],
    ["0 0 31 2,4 *", /never comes/],
    ["1-2-3 * * * *", /can't be read/],
  ])("refuses %s", (text, message) => {
    expect(() => parseSchedule(text)).toThrow(message);
  });

  it("finds the next minute due", () => {
    const next = (text: string, from: string, timezone = "UTC") => {
      const due = nextDue(parseSchedule(text, timezone), at(from));
      return due === undefined ? undefined : new Date(due).toISOString();
    };
    expect(next("7 * * * *", "2026-12-17T16:07:00Z")).toBe("2026-12-17T16:07:00.000Z");
    expect(next("7 * * * *", "2026-12-17T16:07:01Z")).toBe("2026-12-17T17:07:00.000Z");
    expect(next("0 9 1 * *", "2026-12-17T10:00:00Z")).toBe("2027-01-01T09:00:00.000Z");
    expect(next("0 0 29 2 *", "2026-12-17T10:00:00Z")).toBe("2028-02-29T00:00:00.000Z");
    expect(next("30 2 * * *", "2026-03-28T12:00:00Z", "Europe/Paris")).toBe(
      "2026-03-30T00:30:00.000Z",
    );
    expect(
      nextDue(parseSchedule("0 0 29 2 *"), at("2026-12-17T10:00:00Z"), 24 * 3_600_000),
    ).toBeUndefined();
  });

  it.each([
    ["*/20 0-1 * * *", "Europe/Paris", "2026-03-28T20:00:00Z"],
    ["*/20 0-3 * * *", "Europe/Paris", "2026-10-24T20:00:00Z"],
    ["15 0 * * sun", "Europe/Paris", "2026-10-24T20:00:00Z"],
    ["0,30 2 * * *", "Australia/Lord_Howe", "2026-10-03T00:00:00Z"],
    ["45 5 * * *", "Asia/Kathmandu", "2026-12-17T00:01:00Z"],
  ])("finds what a minute-by-minute look finds: %s in %s", (text, timezone, from) => {
    const schedule = parseSchedule(text, timezone);
    let start = at(from);
    for (let found = 0; found < 6; found++) {
      let slow = start;
      while (!matches(schedule, slow)) {
        slow += 60_000;
      }
      expect(nextDue(schedule, start)).toBe(slow);
      start = slow + 60_000;
    }
  });

  it("refuses an unknown time zone", () => {
    expect(() => parseSchedule("0 9 * * *", "Europe/Atlantis")).toThrow(/not a time zone/);
  });
});
