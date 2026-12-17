import { describe, expect, it } from "vitest";
import { parseSchedule } from "../shared/schedule.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import type { RunOutcome } from "./code-commands.js";
import { JobClock } from "./jobs.js";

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
