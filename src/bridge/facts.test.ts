import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirSizeResult } from "../shared/measure-facts.js";
import type { PeriodicFacts } from "../shared/session-facts.js";
import { type FactsMeasurer, FactsReporter } from "./facts.js";

const MINUTE = 60_000;

describe("the bridge's periodic facts", () => {
  let measured: { load: number; disk: number; dirSize: number };
  let measure: FactsMeasurer;
  let dirSize: DirSizeResult;
  let logs: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    measured = { load: 0, disk: 0, dirSize: 0 };
    dirSize = { bytes: 100, complete: true, at: 0, unreadable: 0, timedOut: false };
    logs = [];
    measure = {
      load: (now) => {
        measured.load++;
        return { avg5: 1, cpus: 2, at: now };
      },
      disk: async (now) => {
        measured.disk++;
        return { free: 10, total: 20, at: now };
      },
      dirSize: async () => {
        measured.dirSize++;
        return dirSize;
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function reporter(): { reporter: FactsReporter; sent: PeriodicFacts[] } {
    const sent: PeriodicFacts[] = [];
    const facts = new FactsReporter({
      measure,
      everyMs: 5 * MINUTE,
      dirSizeEveryMs: 30 * MINUTE,
      log: (line) => logs.push(line),
      clock: () => Date.now(),
    });
    return { reporter: facts, sent };
  }

  it("measures at once, reports when connected, then on its intervals", async () => {
    const { reporter: facts, sent } = reporter();
    facts.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(measured).toEqual({ load: 1, disk: 1, dirSize: 1 });
    await facts.connected(async (value) => {
      sent.push(value);
    });
    expect(sent.at(-1)).toMatchObject({
      load: { avg5: 1 },
      disk: { free: 10 },
      dirSize: { bytes: 100, complete: true },
    });
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    // The load and disk every 5 minutes, the directory every 30.
    expect(measured).toEqual({ load: 7, disk: 7, dirSize: 2 });
    expect(sent.length).toBeGreaterThanOrEqual(8);
    facts.stop();
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(measured.load).toBe(7);
  });

  it("measures afresh when the session attaches", async () => {
    const { reporter: facts, sent } = reporter();
    facts.start();
    await facts.connected(async (value) => {
      sent.push(value);
    });
    await vi.advanceTimersByTimeAsync(MINUTE);
    const before = measured.load;
    await facts.attached();
    expect(measured.load).toBe(before + 1);
    expect(sent.at(-1)?.load?.at).toBe(Date.now());
    facts.stop();
  });

  it("logs a lower bound, and a failing report once", async () => {
    dirSize = { bytes: 50, complete: false, at: 0, unreadable: 2, timedOut: true };
    const { reporter: facts } = reporter();
    facts.start();
    await facts.connected(async () => {
      throw new Error("not attached");
    });
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(facts.facts.dirSize).toEqual({ bytes: 50, complete: false, at: 0 });
    expect(logs).toContain(
      "the session directory's size is a lower bound: the count ran out of time, 2 entries could not be read",
    );
    expect(logs.filter((line) => line.includes("could not be reported"))).toHaveLength(1);
    facts.stop();
  });

  it("reads the budget at start, at attach and every budgetEveryMs, reporting changes", async () => {
    let reads = 0;
    let percent = 10;
    const sent: PeriodicFacts[] = [];
    const facts = new FactsReporter({
      measure: {
        ...measure,
        budget: async () => {
          reads++;
          return {
            source: "claude",
            windows: [{ kind: "seven_day", percent }],
            limited: false,
            at: 1,
          };
        },
      },
      everyMs: 5 * MINUTE,
      dirSizeEveryMs: 30 * MINUTE,
      budgetEveryMs: 15 * MINUTE,
      log: (line) => logs.push(line),
    });
    await facts.connected(async (value) => {
      sent.push(value);
    });
    facts.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toBe(1);
    expect(sent.at(-1)?.budget?.windows[0]?.percent).toBe(10);
    const reports = sent.length;
    // At attach: the quick facts' report, and the same budget again (the shared cache) adds none.
    await facts.attached();
    expect(reads).toBe(2);
    expect(sent).toHaveLength(reports + 1);
    percent = 20;
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    expect(reads).toBe(3);
    expect(sent.at(-1)?.budget?.windows[0]?.percent).toBe(20);
    facts.stop();
  });
});
