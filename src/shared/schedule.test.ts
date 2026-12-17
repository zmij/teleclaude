import { describe, expect, it } from "vitest";
import { matches, parseSchedule } from "./schedule.js";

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

  it("refuses an unknown time zone", () => {
    expect(() => parseSchedule("0 9 * * *", "Europe/Atlantis")).toThrow(/not a time zone/);
  });
});
