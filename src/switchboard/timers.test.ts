import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseSchedule } from "../shared/schedule.js";
import { Logger } from "../shared/telemetry/logger.js";
import { TimerError } from "../shared/timers.js";
import { JobClock, type TimerFire } from "./jobs.js";
import { MessageStore } from "./store.js";
import type { TimerRecord, TimerSetter } from "./timer-store.js";
import { Timers } from "./timers.js";

const POC: TimerSetter = { kind: "session", identity: "id-poc", name: "poc" };
const DESIGN: TimerSetter = { kind: "session", identity: "id-design", name: "design" };
/** 2026-12-18 12:00:00 UTC, on a minute. */
const NOON = Date.UTC(2026, 11, 18, 12, 0);
const MINUTE = 60_000;

describe("timers", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;
  let now: number;
  let fired: { timer: TimerRecord; fire: TimerFire }[];
  let wake: (() => void) | undefined;
  let sleeps: number[];
  let ids: number;

  /**
   * Timers on the jobs clock (no config jobs), as the switchboard has them:
   * `start` and `stop` are the clock's.
   */
  const timers = (
    fire: (timer: TimerRecord, fire: TimerFire) => void = (timer, fire) => {
      fired.push({ timer, fire });
    },
  ): Timers & { start: () => void; stop: () => void } => {
    const events = new Logger({ level: "debug", sinks: [] }, "jobs");
    const clock = new JobClock({
      jobs: new Map(),
      run: async () => ({ ok: true }) as never,
      runs: { lastRun: () => undefined, started: () => {} },
      tellOwner: () => {},
      events,
      now: () => now,
      timers: { store: store.timers, fire },
      setTimer: (ms, callback) => {
        sleeps.push(ms);
        wake = callback;
        return () => {
          if (wake === callback) {
            wake = undefined;
          }
        };
      },
    });
    const kept = new Timers({
      store: store.timers,
      events,
      now: () => now,
      changed: () => clock.rescheduled(),
      newId: () => `tm-${String(++ids).padStart(10, "0")}`,
    });
    return Object.assign(kept, { start: () => clock.start(), stop: () => clock.stop() });
  };

  /** Moves the clock to `at` and wakes the timer it set, as the system timer would. */
  const advance = (at: number): void => {
    now = at;
    const pending = wake;
    wake = undefined;
    pending?.();
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-timers-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
    now = NOON;
    fired = [];
    wake = undefined;
    sleeps = [];
    ids = 0;
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("fires a one-shot once, after its delay, and forgets it", () => {
    const clock = timers();
    clock.start();
    const { timer } = clock.set(POC, { in: "90s", note: "close the polls" });
    expect(timer.due).toBe(NOON + 90_000);
    expect(sleeps.at(-1)).toBe(90_000);
    advance(NOON + 90_000);
    expect(fired).toHaveLength(1);
    expect(fired[0]?.timer.spec.note).toBe("close the polls");
    expect(fired[0]?.fire).toEqual({
      scheduledFor: NOON + 90_000,
      firedAt: NOON + 90_000,
      late: false,
    });
    expect(clock.list()).toEqual([]);
    expect(wake).toBeUndefined();
  });

  it("fires a recurring one at each minute its schedule names, until cancelled", () => {
    const clock = timers();
    clock.start();
    const { timer } = clock.set(POC, { cron: "*/15 * * * *", timezone: "UTC" });
    expect(timer.due).toBe(NOON);
    advance(NOON);
    expect(fired[0]?.fire).toMatchObject({
      scheduledFor: NOON,
      late: false,
      next: NOON + 15 * MINUTE,
    });
    expect(clock.get(timer.id)?.due).toBe(NOON + 15 * MINUTE);
    expect(clock.get(timer.id)?.firedAt).toBe(NOON);
    advance(NOON + 15 * MINUTE + 200);
    expect(fired).toHaveLength(2);
    expect(clock.cancel(timer, "poc")).toBe(true);
    expect(clock.cancel(timer, "poc")).toBe(false);
    expect(wake).toBeUndefined();
  });

  it("sleeps at most an hour, and fires nothing early", () => {
    const clock = timers();
    clock.start();
    clock.set(POC, { in: "1d" });
    expect(sleeps.at(-1)).toBe(60 * MINUTE);
    advance(NOON + 60 * MINUTE);
    expect(fired).toEqual([]);
    expect(sleeps.at(-1)).toBe(60 * MINUTE);
  });

  it("replaces a timer of the setter's with the same name, not another's", () => {
    const clock = timers();
    clock.start();
    const first = clock.set(POC, { in: "1h", name: "polls" });
    const other = clock.set(DESIGN, { in: "1h", name: "polls" });
    const again = clock.set(POC, { in: "2h", name: "polls", note: "later" });
    expect(again.replaced?.id).toBe(first.timer.id);
    expect(other.replaced).toBeUndefined();
    expect(clock.list("session:id-poc").map((timer) => timer.id)).toEqual([again.timer.id]);
    expect(clock.list().map((timer) => timer.id)).toEqual([other.timer.id, again.timer.id]);
    expect(clock.named("session:id-poc", "polls")?.spec.note).toBe("later");
  });

  it("refuses a time that has passed", () => {
    const clock = timers();
    expect(() => clock.set(POC, { at: "2026-12-18T11:00Z" })).toThrow(TimerError);
    // Within the last minute: it fires at once.
    clock.set(POC, { at: "2026-12-18T11:59:30Z" });
    clock.start();
    expect(fired).toHaveLength(1);
  });

  it("keeps timers across a restart, and fires the missed ones once, late", () => {
    const before = timers();
    before.start();
    before.set(POC, { in: "10m", note: "one-shot" });
    before.set(POC, { cron: "* * * * *", timezone: "UTC", note: "every minute" });
    before.set(POC, { in: "3h", note: "later" });
    before.stop();
    store.close();

    // The switchboard is down for an hour.
    store = MessageStore.open(file);
    now = NOON + 60 * MINUTE + 5_000;
    const after = timers();
    after.start();
    expect(fired.map((entry) => entry.timer.spec.note)).toEqual(["every minute", "one-shot"]);
    expect(fired.every((entry) => entry.fire.late)).toBe(true);
    // The recurring one fires once, not sixty times, and goes on from the next minute.
    expect(fired[0]?.fire.next).toBe(NOON + 61 * MINUTE);
    expect(after.list().map((timer) => timer.spec.note)).toEqual(["every minute", "later"]);
  });

  it("keeps time after a delivery fails", () => {
    const clock = timers(() => {
      throw new Error("no session");
    });
    clock.start();
    clock.set(POC, { cron: "* * * * *", timezone: "UTC" });
    advance(NOON);
    expect(clock.list()).toHaveLength(1);
    expect(wake).toBeDefined();
  });

  it("shares one clock with the config's jobs: each wakes it on time", async () => {
    const runs: number[] = [];
    const clock = new JobClock({
      jobs: new Map([["minutely", { schedule: parseSchedule("* * * * *", "UTC") }]]),
      run: async (_name, scheduled) => {
        runs.push(scheduled);
        return { ok: true } as never;
      },
      runs: { lastRun: () => undefined, started: () => {} },
      tellOwner: () => {},
      events: new Logger({ level: "debug", sinks: [] }, "jobs"),
      now: () => now,
      timers: {
        store: store.timers,
        fire: (timer, fire) => {
          fired.push({ timer, fire });
        },
      },
      setTimer: (ms, callback) => {
        sleeps.push(ms);
        wake = callback;
        return () => {
          if (wake === callback) {
            wake = undefined;
          }
        };
      },
    });
    const kept = new Timers({
      store: store.timers,
      events: new Logger({ level: "debug", sinks: [] }, "jobs"),
      now: () => now,
      changed: () => clock.rescheduled(),
    });
    now = NOON + 10_000;
    clock.start();
    // The next minute for the job.
    expect(sleeps.at(-1)).toBe(50_000);
    kept.set(POC, { in: "20s" });
    // Sooner: the timer.
    expect(sleeps.at(-1)).toBe(20_000);
    advance(NOON + 30_000);
    expect(fired).toHaveLength(1);
    // The job's run of this minute, at start (docs/jobs.md), and no other yet.
    expect(runs).toEqual([NOON]);
    expect(sleeps.at(-1)).toBe(30_000);
    // Its first run has ended.
    await new Promise((resolve) => setImmediate(resolve));
    advance(NOON + MINUTE);
    expect(runs).toEqual([NOON, NOON + MINUTE]);
    clock.stop();
  });

  it("upgrades a schema 61 store", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE timers; PRAGMA user_version = 61");
    db.close();
    store = MessageStore.open(file);
    const clock = timers();
    clock.set(POC, { in: "5m", name: "x" });
    expect(clock.list()).toHaveLength(1);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 76 });
    check.close();
  });
});
