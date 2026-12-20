import { describe, expect, it } from "vitest";
import { formatJobsReport } from "../shared/jobs.js";
import { parseSchedule } from "../shared/schedule.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import type { RunOutcome } from "./code-commands.js";
import type { JobRunRecord } from "./job-store.js";
import { CATCH_UP_MINUTES, JobClock } from "./jobs.js";

const OK: RunOutcome = { ok: true, exitCode: 0, timedOut: false, calls: 1 };

/** A clock whose time the test moves: `to` fires what is due on the way. */
function harness(
  start: string,
  outcome: (run: number) => RunOutcome | Promise<RunOutcome>,
  /** What the store kept from before a restart. */
  last = new Map<string, number>(),
) {
  let now = Date.parse(start);
  let timer: { at: number; wake: () => void } | undefined;
  const runs: string[] = [];
  const told: string[] = [];
  const records: LogRecord[] = [];
  const clock = new JobClock({
    jobs: new Map([
      ["cats", { schedule: parseSchedule("7 * * * *", "UTC"), chatId: -100, threadId: 4 }],
    ]),
    run: async (name, scheduled) => {
      runs.push(`${name} ${new Date(scheduled).toISOString().slice(11, 16)}`);
      return outcome(runs.length);
    },
    runs: { lastRun: (name) => last.get(name), started: (name, due) => last.set(name, due) },
    tellOwner: (text) => told.push(text),
    events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }, "jobs"),
    now: () => now,
    setTimer: (ms, wake) => {
      const mine = { at: now + ms, wake };
      timer = mine;
      return () => {
        if (timer === mine) {
          timer = undefined;
        }
      };
    },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    clock,
    runs,
    told,
    records,
    /** The records of an event, as event name and attributes. */
    events(name: string) {
      return records.filter((record) => record.event === name).map((record) => record.attributes);
    },
    async to(time: string) {
      const target = Date.parse(time);
      while (timer !== undefined && timer.at <= target) {
        const due = timer;
        timer = undefined;
        now = due.at;
        due.wake();
        await settle();
      }
      now = target;
    },
    /** The machine slept: time passed and the timer fires late. */
    async sleepUntil(time: string) {
      now = Date.parse(time);
      const due = timer;
      timer = undefined;
      due?.wake();
      await settle();
    },
  };
}

describe("the job clock", () => {
  it("runs a job at its minute, every hour, and stops", async () => {
    const h = harness("2026-12-17T16:00:30Z", () => OK);
    h.clock.start();
    await h.to("2026-12-17T16:06:59Z");
    expect(h.runs).toEqual([]);
    await h.to("2026-12-17T18:30:00Z");
    expect(h.runs).toEqual(["cats 16:07", "cats 17:07", "cats 18:07"]);
    h.clock.stop();
    await h.to("2026-12-17T20:00:00Z");
    expect(h.runs).toHaveLength(3);
  });

  it("logs the jobs it keeps time for, and each run", async () => {
    const h = harness("2026-12-17T16:00:30Z", () => OK);
    h.clock.start();
    expect(h.events("jobs.loaded")).toEqual([{ component: "jobs", jobs: 1 }]);
    expect(h.events("job.scheduled")).toEqual([
      {
        component: "jobs",
        job: "cats",
        schedule: "7 * * * *",
        timezone: "UTC",
        chat_id: -100,
        thread_id: 4,
        next_due: "2026-12-17T16:07:00.000Z",
      },
    ]);
    await h.to("2026-12-17T16:10:00Z");
    expect(
      h.records
        .filter((r) => r.event?.startsWith("job.") === true && r.event !== "job.scheduled")
        .map((r) => r.event),
    ).toEqual(["job.started", "job.finished"]);
    expect(h.events("job.started")).toEqual([
      { component: "jobs", job: "cats", scheduled: "2026-12-17T16:07:00.000Z" },
    ]);
  });

  it("runs a job it starts within the minute of, unless that run had started before", async () => {
    const ran = new Map([["cats", Date.parse("2026-12-17T15:07:00Z")]]);
    const missed = harness("2026-12-17T16:07:20Z", () => OK, ran);
    missed.clock.start();
    expect(missed.runs).toEqual(["cats 16:07"]);
    missed.clock.stop();
    // Restarted again in the same minute, with what the store kept.
    const again = harness("2026-12-17T16:07:40Z", () => OK, ran);
    again.clock.start();
    expect(again.events("job.skipped")).toEqual([
      {
        component: "jobs",
        job: "cats",
        scheduled: "2026-12-17T16:07:00.000Z",
        reason: "already_started",
      },
    ]);
    // Its run for this minute is done, so the next one is due in an hour.
    expect(again.events("job.scheduled")[0]?.next_due).toBe("2026-12-17T17:07:00.000Z");
    await again.to("2026-12-17T17:06:00Z");
    expect(again.runs).toEqual([]);
    await again.to("2026-12-17T17:08:00Z");
    expect(again.runs).toEqual(["cats 17:07"]);
  });

  it("leaves a run alone whose minute was over when it started", async () => {
    const h = harness("2026-12-17T16:08:00Z", () => OK);
    h.clock.start();
    await h.to("2026-12-17T16:59:00Z");
    expect(h.runs).toEqual([]);
  });

  it("skips what it slept through, without catching up", async () => {
    const h = harness("2026-12-17T16:00:00Z", () => OK);
    h.clock.start();
    await h.sleepUntil("2026-12-17T20:30:00Z");
    expect(h.runs).toEqual([]);
    await h.to("2026-12-17T21:10:00Z");
    expect(h.runs).toEqual(["cats 21:07"]);
  });

  it("skips a turn while the last run still goes", async () => {
    let finish: (outcome: RunOutcome) => void = () => {};
    const h = harness("2026-12-17T16:00:00Z", (run) =>
      run === 1 ? new Promise((resolve) => (finish = resolve)) : OK,
    );
    h.clock.start();
    await h.to("2026-12-17T17:30:00Z");
    expect(h.runs).toEqual(["cats 16:07"]);
    expect(h.events("job.skipped")).toEqual([
      {
        component: "jobs",
        job: "cats",
        scheduled: "2026-12-17T17:07:00.000Z",
        reason: "still_running",
      },
    ]);
    finish(OK);
    await h.to("2026-12-17T18:30:00Z");
    expect(h.runs).toEqual(["cats 16:07", "cats 18:07"]);
    expect(h.events("job.finished")[0]).toEqual({
      component: "jobs",
      job: "cats",
      scheduled: "2026-12-17T16:07:00.000Z",
      // It ended at 17:30; the clock reads the time at its next wake, 17:31.
      duration_ms: 84 * 60_000,
    });
  });

  it("tells the owner once while a job fails, and again after it went well", async () => {
    const failed: RunOutcome = { ...OK, exitCode: 1, error: "exited with 1" };
    const refused: RunOutcome = { ok: false, refused: "Too much is running" };
    const h = harness(
      "2026-12-17T10:00:00Z",
      (run) => [failed, refused, OK, failed][run - 1] as RunOutcome,
    );
    h.clock.start();
    await h.to("2026-12-17T11:30:00Z");
    expect(h.told).toHaveLength(1);
    expect(h.told[0]).toContain("The job cats failed: exited with 1");
    expect(h.events("job.failed")).toEqual([
      expect.objectContaining({
        job: "cats",
        scheduled: "2026-12-17T10:07:00.000Z",
        error: "exited with 1",
      }),
      expect.objectContaining({
        job: "cats",
        scheduled: "2026-12-17T11:07:00.000Z",
        error: "Too much is running",
      }),
    ]);
    await h.to("2026-12-17T13:30:00Z");
    expect(h.runs).toHaveLength(4);
    expect(h.told).toHaveLength(2);
  });
});

describe("the job clock's wakes", () => {
  /**
   * A clock with a timer source wired, as the switchboard has. `early`: how much sooner than
   * asked its timer fires that was asked for a given time (Node counts whole milliseconds, so a
   * wake now and then comes a millisecond before the minute). `work`: how long each read of the
   * timer store takes.
   */
  function wakes(start: string, o: { early?: (at: number) => number; work?: number } = {}) {
    let now = Date.parse(start);
    let timer: { at: number; wake: () => void } | undefined;
    const runs: string[] = [];
    const records: LogRecord[] = [];
    const last = new Map<string, number>();
    const clock = new JobClock({
      jobs: new Map([["cats", { schedule: parseSchedule("7 * * * *", "UTC") }]]),
      run: async (name, scheduled) => {
        runs.push(`${name} ${new Date(scheduled).toISOString().slice(11, 16)}`);
        return OK;
      },
      runs: { lastRun: (name) => last.get(name), started: (name, due) => last.set(name, due) },
      tellOwner: () => {},
      events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }, "jobs"),
      timers: {
        store: {
          due: () => {
            now += o.work ?? 0;
            return [];
          },
          next: () => {
            now += o.work ?? 0;
            return undefined;
          },
          advance: () => {},
          remove: () => true,
          count: () => 0,
        },
        fire: () => {},
      },
      now: () => now,
      setTimer: (ms, wake) => {
        const mine = { at: now + ms - (o.early?.(now + ms) ?? 0), wake };
        timer = mine;
        return () => {
          if (timer === mine) {
            timer = undefined;
          }
        };
      },
    });
    return {
      clock,
      runs,
      last,
      /** The records of an event, as event name and attributes. */
      events(name: string) {
        return records.filter((record) => record.event === name).map((record) => record.attributes);
      },
      /** The process is busy or stopped: the timer it waits for fires this much later. */
      stall(ms: number) {
        if (timer !== undefined) {
          timer.at += ms;
        }
      },
      async to(time: string) {
        const target = Date.parse(time);
        while (timer !== undefined && timer.at <= target) {
          const due = timer;
          timer = undefined;
          now = Math.max(now, due.at);
          due.wake();
          await new Promise((resolve) => setImmediate(resolve));
        }
        now = target;
      },
    };
  }

  it("looks at a minute that began while it was awake just before it", async () => {
    // An hourly job lost runs this way: the wake came a millisecond before the minute, and the
    // minute began while it read the timer store, so it slept until the minute after.
    const minute = Date.parse("2026-12-18T15:07:00Z");
    const h = wakes("2026-12-18T15:05:30Z", {
      // The wake asked for 15:07 comes at 15:06:59.999.
      early: (at) => (at >= minute && at < minute + 10 ? at - minute + 1 : 0),
      work: 1,
    });
    h.clock.start();
    await h.to("2026-12-18T17:30:00Z");
    expect(h.runs).toEqual(["cats 15:07", "cats 16:07", "cats 17:07"]);
    expect(h.events("job.started").some((attributes) => attributes?.late === true)).toBe(false);
  });

  it("runs, marked late, what a late wake passed over since the last minute it looked at", async () => {
    const h = wakes("2026-12-18T15:05:30Z");
    h.clock.start();
    await h.to("2026-12-18T15:06:30Z");
    // The process is busy for a while: the wake asked for 15:07 comes at 15:09:30.
    h.stall(150_000);
    await h.to("2026-12-18T15:09:40Z");
    expect(h.runs).toEqual(["cats 15:07"]);
    expect(h.events("job.started")).toEqual([
      { component: "jobs", job: "cats", scheduled: "2026-12-18T15:07:00.000Z", late: true },
    ]);
    await h.to("2026-12-18T16:10:00Z");
    expect(h.runs).toEqual(["cats 15:07", "cats 16:07"]);
    expect(h.events("job.started")[1]).toEqual({
      component: "jobs",
      job: "cats",
      scheduled: "2026-12-18T16:07:00.000Z",
    });
  });

  it(`catches up no further than ${CATCH_UP_MINUTES} minutes back`, async () => {
    const h = wakes("2026-12-18T15:05:30Z");
    h.clock.start();
    await h.to("2026-12-18T15:06:30Z");
    // The wake asked for 15:07 comes at 15:13:00: 15:07 is six minutes before it.
    h.stall(6 * 60_000);
    await h.to("2026-12-18T16:00:00Z");
    expect(h.runs).toEqual([]);
    await h.to("2026-12-18T16:08:00Z");
    expect(h.runs).toEqual(["cats 16:07"]);
  });

  it("runs a job once for the minutes a late wake passed over, and never a run again", async () => {
    let now = Date.parse("2026-12-18T15:05:30Z");
    let timer: { at: number; wake: () => void } | undefined;
    const runs: string[] = [];
    const last = new Map<string, number>();
    const clock = new JobClock({
      jobs: new Map([
        ["every", { schedule: parseSchedule("* * * * *", "UTC") }],
        ["cats", { schedule: parseSchedule("7 * * * *", "UTC") }],
      ]),
      run: async (name, scheduled) => {
        runs.push(`${name} ${new Date(scheduled).toISOString().slice(11, 16)}`);
        return OK;
      },
      runs: { lastRun: (name) => last.get(name), started: (name, due) => last.set(name, due) },
      tellOwner: () => {},
      events: new Logger({ level: "debug", sinks: [] }, "jobs"),
      now: () => now,
      setTimer: (ms, wake) => {
        timer = { at: now + ms, wake };
        return () => {
          timer = undefined;
        };
      },
    });
    clock.start();
    expect(runs).toEqual(["every 15:05"]);
    await new Promise((resolve) => setImmediate(resolve));
    // cats' 15:07 run had started before a restart, kept in the store.
    last.set("cats", Date.parse("2026-12-18T15:07:00Z"));
    // The wake asked for 15:06 comes at 15:09:10.
    now = Date.parse("2026-12-18T15:09:10Z");
    timer?.wake();
    await new Promise((resolve) => setImmediate(resolve));
    expect(runs).toEqual(["every 15:05", "every 15:09"]);
  });
});

describe("the job clock's list", () => {
  it("shows each job's schedule, next run and how its last run went", async () => {
    let now = Date.parse("2026-12-17T16:06:30Z");
    let wakeAt: { at: number; wake: () => void } | undefined;
    const records = new Map<string, JobRunRecord>();
    let release: ((outcome: RunOutcome) => void) | undefined;
    const clock = new JobClock({
      jobs: new Map([
        ["cats", { schedule: parseSchedule("7 * * * *", "UTC"), chatId: -100, threadId: 4 }],
        ["dogs", { schedule: parseSchedule("0 9 * * *", "UTC") }],
      ]),
      run: (name) =>
        name === "cats"
          ? new Promise<RunOutcome>((resolve) => {
              release = resolve;
            })
          : Promise.resolve(OK),
      runs: {
        lastRun: (name) => records.get(name)?.due,
        started: (name, due, at) =>
          records.set(name, { due, ...(at !== undefined && { startedAt: at }) }),
        finished: (name, at, durationMs, error) => {
          const record = records.get(name);
          if (record !== undefined) {
            records.set(name, {
              ...record,
              finishedAt: at,
              durationMs,
              outcome: error === undefined ? "ok" : "failed",
              ...(error !== undefined && { error }),
            });
          }
        },
        skipped: (name, at, reason) => {
          const record = records.get(name);
          if (record !== undefined) {
            records.set(name, { ...record, skippedAt: at, skipReason: reason });
          }
        },
        record: (name) => records.get(name),
      },
      tellOwner: () => {},
      events: new Logger({ level: "debug", sinks: [] }, "jobs"),
      now: () => now,
      setTimer: (ms, wake) => {
        wakeAt = { at: now + ms, wake };
        return () => {
          wakeAt = undefined;
        };
      },
    });
    clock.start();
    expect(clock.list()).toEqual([
      {
        name: "cats",
        schedule: "7 * * * *",
        timezone: "UTC",
        chatId: -100,
        threadId: 4,
        next: "2026-12-17T16:07:00.000Z",
      },
      { name: "dogs", schedule: "0 9 * * *", timezone: "UTC", next: "2026-12-18T09:00:00.000Z" },
    ]);
    // 16:07: cats starts, and still runs.
    const due = wakeAt;
    wakeAt = undefined;
    if (due !== undefined) {
      now = due.at;
      due.wake();
    }
    await new Promise((resolve) => setImmediate(resolve));
    expect(clock.list()[0]?.last).toEqual({
      scheduled: "2026-12-17T16:07:00.000Z",
      started: "2026-12-17T16:07:00.000Z",
      outcome: "running",
    });
    expect(clock.list()[0]?.next).toBe("2026-12-17T17:07:00.000Z");
    now = Date.parse("2026-12-17T16:07:02.500Z");
    release?.({ ok: true, exitCode: 1, timedOut: false, calls: 0, error: "exit code 1" });
    await new Promise((resolve) => setImmediate(resolve));
    const cats = clock.list()[0];
    expect(cats?.last).toEqual({
      scheduled: "2026-12-17T16:07:00.000Z",
      started: "2026-12-17T16:07:00.000Z",
      finished: "2026-12-17T16:07:02.500Z",
      durationMs: 2500,
      outcome: "failed",
      error: "exit code 1",
    });
    expect(cats?.failing).toBe(true);
    clock.stop();
  });

  it("formats the report for people", () => {
    expect(formatJobsReport({ jobs: [] })).toMatch(/^No scheduled jobs/);
    const text = formatJobsReport({
      jobs: [
        {
          name: "cats",
          schedule: "7 * * * *",
          timezone: "UTC",
          next: "2026-12-17T17:07:00.000Z",
          last: {
            scheduled: "2026-12-17T16:07:00.000Z",
            started: "2026-12-17T16:07:00.000Z",
            durationMs: 2500,
            outcome: "failed",
            error: "exit code 1",
          },
          skipped: { at: "2026-12-17T15:07:00.000Z", reason: "still_running" },
          failing: true,
        },
      ],
    });
    expect(text).toContain("• cats: 7 * * * * (UTC)");
    expect(text).toContain("next: 2026-12-17 17:07 UTC");
    expect(text).toContain("last: 2026-12-17 16:07 UTC, failed: exit code 1, took 2.5 s");
    expect(text).toContain("last skipped: 2026-12-17 15:07 UTC (its last run still went)");
    expect(text).toContain("failing:");
  });
});
