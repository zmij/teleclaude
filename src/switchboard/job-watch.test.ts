import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RUNNER_STALL } from "../shared/config.js";
import { type JobNoticeButton, JobWatcher, jobStallMs } from "./job-watch.js";

describe("jobStallMs", () => {
  it("is the bot's runner.stall.tool, the runner's default without a runner section", () => {
    expect(jobStallMs(undefined)).toBe(DEFAULT_RUNNER_STALL.tool);
    expect(
      jobStallMs({
        progress: "line",
        drafts: true,
        updates: true,
        stall: { ...DEFAULT_RUNNER_STALL, tool: 5 * 60_000 },
      }),
    ).toBe(5 * 60_000);
    expect(jobStallMs({ progress: "line", drafts: true, updates: true, stall: false })).toBe(false);
  });
});

describe("JobWatcher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function watcher(threshold: number | false = 10 * 60_000) {
    const sent: { text: string; buttons: JobNoticeButton[][] }[] = [];
    const edits: { messageId: number; text: string }[] = [];
    const jobs = new JobWatcher({
      owner: "images",
      thresholdMs: () => threshold,
      send: async (text, buttons) => {
        sent.push({ text, buttons });
        return 40 + sent.length;
      },
      edit: async (messageId, text) => {
        edits.push({ messageId, text });
      },
      log: () => {},
    });
    return { jobs, sent, edits };
  }

  it("tells nothing of a job that ends in time", async () => {
    const { jobs, sent } = watcher();
    const watch = jobs.watch({ id: "img-1", line: "🎨 Image job img-1 (app sketch)" });
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    watch.end();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sent).toEqual([]);
    expect(jobs.size).toBe(0);
  });

  it("tells the owner once past the threshold, and says so when it finishes", async () => {
    const { jobs, sent, edits } = watcher();
    const cancel = vi.fn();
    const watch = jobs.watch({
      id: "img-1",
      line: "🎨 Image job img-1 (app sketch)",
      cancel: { text: "✖ Cancel", run: cancel },
    });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent).toEqual([
      {
        text: "⏳ 🎨 Image job img-1 (app sketch) has been running for 10 m.",
        buttons: [
          [
            { text: "✖ Cancel", data: "xj:images:1:cancel" },
            { text: "⏳ Keep waiting", data: "xj:images:1:wait" },
          ],
        ],
      },
    ]);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sent).toHaveLength(1);
    expect(cancel).not.toHaveBeenCalled();
    watch.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(edits).toEqual([
      { messageId: 41, text: "✓ 🎨 Image job img-1 (app sketch) finished after 1 h 10 m." },
    ]);
  });

  it("cancels on the owner's press, and waits when told to", async () => {
    const { jobs, edits } = watcher(60_000);
    const cancel = vi.fn();
    jobs.watch({ id: "a", line: "job a", cancel: { text: "✖ Cancel", run: cancel } });
    const waited = jobs.watch({ id: "b", line: "job b" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(jobs.press("1:cancel")).toBeUndefined();
    expect(cancel).toHaveBeenCalledOnce();
    expect(jobs.press("1:cancel")).toBe("That job is no longer running.");
    expect(jobs.press("2:wait")).toBeUndefined();
    waited.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(edits).toEqual([
      { messageId: 41, text: "✖ Cancelled job a after 1 m." },
      { messageId: 42, text: "⏳ job b has been running for 1 m: waiting." },
    ]);
  });

  it("stops a job's clock while it waits on the owner, and goes on from there", async () => {
    const { jobs, sent } = watcher(10 * 60_000);
    const watch = jobs.watch({ id: "a", line: "job a" });
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    watch.pause();
    // The grant prompt waits an hour: no age grows, nothing is told.
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sent).toEqual([]);
    watch.resume();
    await vi.advanceTimersByTimeAsync(6 * 60_000 - 1);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent.map((notice) => notice.text)).toEqual(["⏳ job a has been running for 10 m."]);
  });

  it("watches nothing when the bot's stall checks are off", async () => {
    const { jobs, sent } = watcher(false);
    jobs.watch({ id: "a", line: "job a" });
    expect(jobs.size).toBe(0);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(sent).toEqual([]);
  });
});
