import { describe, expect, it } from "vitest";
import {
  describeTimer,
  parseAt,
  parseCodeTimerSpec,
  parseDelay,
  parseTimerAction,
  parseTimerDo,
  parseTimerRoute,
  parseTimerSetSpec,
  routeAsSendTarget,
  setterLabel,
  TimerError,
} from "./timers.js";

describe("timer delays", () => {
  it("reads a number and a unit, or several", () => {
    expect(parseDelay("90s")).toBe(90_000);
    expect(parseDelay("30m")).toBe(30 * 60_000);
    expect(parseDelay("2h")).toBe(2 * 3_600_000);
    expect(parseDelay("1d")).toBe(86_400_000);
    expect(parseDelay("1w")).toBe(7 * 86_400_000);
    expect(parseDelay("1h30m")).toBe(90 * 60_000);
    expect(parseDelay(" 1H 30M ")).toBe(90 * 60_000);
  });

  it("refuses what is not one", () => {
    for (const text of ["", "30", "m", "1.5h", "-5m", "0s", "1y", "11000d"]) {
      expect(() => parseDelay(text), text).toThrow(TimerError);
    }
  });
});

describe("timer times", () => {
  it("reads ISO 8601 with an offset or Z", () => {
    expect(parseAt("2026-12-24T19:30Z")).toBe(Date.UTC(2026, 11, 24, 19, 30));
    expect(parseAt("2026-12-24T20:30:00+01:00")).toBe(Date.UTC(2026, 11, 24, 19, 30));
    expect(parseAt("2026-12-24T14:30-0500")).toBe(Date.UTC(2026, 11, 24, 19, 30));
    expect(parseAt("2026-12-24 19:30:15.250Z")).toBe(Date.UTC(2026, 11, 24, 19, 30, 15, 250));
  });

  it("reads one without an offset on a time zone's wall clock", () => {
    // Paris is UTC+1 in winter, UTC+2 in summer.
    expect(parseAt("2026-12-24T20:30", "Europe/Paris")).toBe(Date.UTC(2026, 11, 24, 19, 30));
    expect(parseAt("2026-07-14T20:30", "Europe/Paris")).toBe(Date.UTC(2026, 6, 14, 18, 30));
    expect(parseAt("2026-07-14T20:30", "UTC")).toBe(Date.UTC(2026, 6, 14, 20, 30));
  });

  it("reads one without an offset or zone on the host's clock", () => {
    expect(parseAt("2026-12-24T20:30")).toBe(new Date(2026, 11, 24, 20, 30).getTime());
  });

  it("refuses what is not a time", () => {
    for (const text of ["tomorrow", "2026-12-24", "2026-02-30T10:00Z", "2026-12-24T25:00Z"]) {
      expect(() => parseAt(text), text).toThrow(TimerError);
    }
  });
});

describe("timer routes", () => {
  it("reads self, a role, the front desk and a session", () => {
    expect(parseTimerRoute(undefined)).toEqual({ kind: "self" });
    expect(parseTimerRoute("self")).toEqual({ kind: "self" });
    expect(parseTimerRoute("role:Coder")).toEqual({ kind: "role", role: "coder" });
    expect(parseTimerRoute("front-desk")).toEqual({ kind: "role", role: "front-desk" });
    expect(parseTimerRoute("poc")).toEqual({ kind: "session", to: "poc" });
    expect(parseTimerRoute({ kind: "role", role: "design" })).toEqual({
      kind: "role",
      role: "design",
    });
  });

  it("names one role, never generic", () => {
    expect(() => parseTimerRoute("role:a,b")).toThrow("one role");
    expect(() => parseTimerRoute("role:generic")).toThrow(TimerError);
    expect(() => parseTimerRoute(42)).toThrow(TimerError);
  });

  it("is checked as a session-send's target would be", () => {
    expect(routeAsSendTarget({ kind: "role", role: "coder" })).toEqual({ roles: ["coder"] });
    expect(routeAsSendTarget({ kind: "session", to: "poc" })).toBe("poc");
  });
});

describe("a timer to set", () => {
  it("takes exactly one of at, in and cron", () => {
    expect(parseTimerSetSpec({ in: "30m", name: "polls", note: "close the polls" })).toEqual({
      in: "30m",
      name: "polls",
      note: "close the polls",
    });
    expect(
      parseTimerSetSpec({ cron: "30 20 * * *", timezone: "Europe/Paris", route: "role:coder" }),
    ).toEqual({
      cron: "30 20 * * *",
      timezone: "Europe/Paris",
      route: { kind: "role", role: "coder" },
    });
    expect(() => parseTimerSetSpec({ note: "when?" })).toThrow("say when");
    expect(() => parseTimerSetSpec({ in: "5m", cron: "* * * * *" })).toThrow("say when");
  });

  it("refuses a bad schedule, zone or name", () => {
    expect(() => parseTimerSetSpec({ cron: "61 * * * *" })).toThrow("minute");
    expect(() => parseTimerSetSpec({ cron: "0 0 30 2 *" })).toThrow("never comes");
    expect(() => parseTimerSetSpec({ in: "5m", timezone: "Mars/Olympus" })).toThrow("time zone");
    expect(() => parseTimerSetSpec({ in: "5m", name: "a\nb" })).toThrow("one line");
    expect(() => parseTimerSetSpec({ in: "5m", name: "x".repeat(65) })).toThrow(TimerError);
    expect(() => parseTimerSetSpec({ in: "5m", note: "x".repeat(4001) })).toThrow(TimerError);
  });
});

describe("timer actions", () => {
  it("reads set, list and cancel", () => {
    expect(parseTimerAction({ kind: "set", spec: { in: "1h" } })).toEqual({
      kind: "set",
      spec: { in: "1h" },
    });
    expect(parseTimerAction({ kind: "list" })).toEqual({ kind: "list" });
    expect(parseTimerAction({ kind: "list", all: true })).toEqual({ kind: "list", all: true });
    expect(parseTimerAction({ kind: "cancel", id: "tm-0123456789" })).toEqual({
      kind: "cancel",
      id: "tm-0123456789",
    });
    expect(parseTimerAction({ kind: "cancel", name: "polls" })).toEqual({
      kind: "cancel",
      name: "polls",
    });
  });

  it("cancels by id or name, one of them", () => {
    expect(() => parseTimerAction({ kind: "cancel" })).toThrow("id or its name");
    expect(() => parseTimerAction({ kind: "cancel", id: "a", name: "b" })).toThrow(TimerError);
    expect(() => parseTimerAction({ kind: "stop" })).toThrow(TimerError);
  });
});

describe("a timer's line", () => {
  it("says when, where and by whom", () => {
    const base = {
      id: "tm-0123456789",
      setBy: { kind: "session" as const, identity: "id", name: "poc" },
      setAt: 0,
      next: Date.UTC(2026, 11, 24, 19, 30),
      route: "this session",
    };
    expect(describeTimer({ ...base, name: "polls" })).toBe(
      "polls (tm-0123456789): at 2026-12-24T19:30:00Z",
    );
    expect(
      describeTimer(
        { ...base, cron: "30 20 * * *", timezone: "Europe/Paris", route: "role coder" },
        { setter: true },
      ),
    ).toBe(
      'tm-0123456789: every "30 20 * * *" Europe/Paris, next 2026-12-24T19:30:00Z, for role coder, set by poc',
    );
  });
});

describe("action timers' actions", () => {
  it("reads close-poll, send and unpin", () => {
    expect(parseTimerDo({ kind: "close_poll", pollId: "p1" })).toEqual({
      kind: "close-poll",
      pollId: "p1",
    });
    expect(
      parseTimerDo({ kind: "send", text: "hi", chatId: -100, threadId: 4, silent: true }),
    ).toEqual({ kind: "send", text: "hi", chatId: -100, threadId: 4, silent: true });
    expect(parseTimerDo({ kind: "unpin", messageId: 7 })).toEqual({ kind: "unpin", messageId: 7 });
  });

  it("refuses what it can't do, or fields of another kind", () => {
    expect(() => parseTimerDo({ kind: "delete", messageId: 7 })).toThrow(
      "close-poll, send or unpin",
    );
    expect(() => parseTimerDo({ kind: "send", text: " " })).toThrow("text");
    expect(() => parseTimerDo({ kind: "send", text: "x".repeat(4097) })).toThrow(TimerError);
    expect(() => parseTimerDo({ kind: "unpin" })).toThrow("messageId");
    expect(() => parseTimerDo({ kind: "unpin", messageId: 7, text: "x" })).toThrow(
      'no field "text"',
    );
    expect(() => parseTimerDo({ kind: "close-poll" })).toThrow("pollId");
  });

  it("takes no route: the switchboard does it itself", () => {
    expect(() =>
      parseTimerSetSpec({ in: "5m", route: "poc", do: { kind: "unpin", messageId: 1 } }),
    ).toThrow("no route");
  });

  it("is listed with what it does", () => {
    expect(
      describeTimer({
        id: "tm-0123456789",
        setBy: { kind: "session", identity: "id", name: "poc" },
        setAt: 0,
        next: Date.UTC(2026, 11, 24, 19, 30),
        route: "this session",
        do: { kind: "unpin", messageId: 7, chatId: -100 },
      }),
    ).toBe("tm-0123456789: at 2026-12-24T19:30:00Z, then unpin message 7 in chat -100");
  });
});

describe("a program's timers", () => {
  it("takes a session's fields and data, but no action", () => {
    expect(parseCodeTimerSpec({ in: "1h", name: "x", data: { n: [1, 2] } })).toEqual({
      spec: { in: "1h", name: "x" },
      data: { n: [1, 2] },
    });
    expect(parseCodeTimerSpec({ cron: "0 9 * * *", route: "role:coder" })).toEqual({
      spec: { cron: "0 9 * * *", route: { kind: "role", role: "coder" } },
    });
    expect(() => parseCodeTimerSpec({ in: "1h", do: { kind: "unpin", messageId: 1 } })).toThrow(
      TimerError,
    );
    expect(() => parseCodeTimerSpec({ in: "1h", data: "x".repeat(16_384) })).toThrow(
      /at most 16384 bytes/,
    );
    expect(() => parseCodeTimerSpec({ in: "1h", data: () => 1 })).toThrow(/a JSON value/);
    expect(() => parseCodeTimerSpec("1h")).toThrow(TimerError);
  });

  it("names its setter as a command or a job", () => {
    expect(setterLabel({ kind: "code", program: "command", name: "remind" })).toBe("/remind");
    expect(setterLabel({ kind: "code", program: "job", name: "digest" })).toBe("job digest");
    expect(setterLabel({ kind: "session", identity: "id", name: "poc" })).toBe("poc");
  });
});
