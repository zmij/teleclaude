import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TYPING_INTERVAL_MS, TypingIndicator } from "./typing.js";

describe("TypingIndicator", () => {
  let calls: [number, number | undefined][];
  let typing: TypingIndicator;

  beforeEach(() => {
    vi.useFakeTimers();
    calls = [];
    typing = new TypingIndicator(
      async (chatId, threadId) => {
        calls.push([chatId, threadId]);
      },
      { timeoutMs: 60_000 },
    );
  });

  afterEach(() => {
    typing.stopAll();
    vi.useRealTimers();
  });

  it("shows typing at once and keeps it up until stopped", () => {
    typing.start(1);
    expect(calls).toEqual([[1, undefined]]);
    vi.advanceTimersByTime(TYPING_INTERVAL_MS * 3);
    expect(calls).toHaveLength(4);

    typing.stop(1);
    vi.advanceTimersByTime(TYPING_INTERVAL_MS * 3);
    expect(calls).toHaveLength(4);
    expect(typing.activeChats).toBe(0);
  });

  it("gives up after the time limit without a reply", () => {
    typing.start(1);
    vi.advanceTimersByTime(60_000);
    const shown = calls.length;
    vi.advanceTimersByTime(TYPING_INTERVAL_MS * 5);
    expect(calls).toHaveLength(shown);
    expect(typing.activeChats).toBe(0);
  });

  it("keeps threads' asks apart, and stopping a chat stops all its threads", () => {
    typing.start(1, 10);
    typing.start(1, 20);
    typing.start(2);
    expect(typing.activeChats).toBe(2);
    expect(typing.activeTopics).toBe(3);

    typing.stop(1, 10);
    expect(typing.activeChats).toBe(2);
    expect(typing.activeTopics).toBe(2);
    typing.stop(1);
    expect(typing.activeChats).toBe(1);
    expect(typing.activeTopics).toBe(1);
  });

  it("runs one loop per chat, in the topic that asked most recently", () => {
    typing.start(1, 10);
    typing.start(1, 20);
    expect(calls).toEqual([
      [1, 10],
      [1, 20],
    ]);
    calls.length = 0;
    // Both topics keep asking (a runner refreshes every 4.5 s): one call per interval, to 20.
    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(4_500);
      typing.start(1, 10);
      typing.start(1, 20);
    }
    expect(calls).toHaveLength(Math.floor(36_000 / TYPING_INTERVAL_MS));
    expect(calls.every(([chat, thread]) => chat === 1 && thread === 20)).toBe(true);

    // Topic 20's ask ends: the loop goes on in 10, with no extra call.
    calls.length = 0;
    typing.stop(1, 20);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(TYPING_INTERVAL_MS);
    expect(calls).toEqual([[1, 10]]);
  });

  it("keeps a chat's loop to one call per interval however many topics ask", () => {
    for (let thread = 1; thread <= 6; thread++) {
      typing.start(1, thread);
    }
    calls.length = 0;
    vi.advanceTimersByTime(40_000);
    expect(calls).toHaveLength(40_000 / TYPING_INTERVAL_MS);
    expect(new Set(calls.map(([, thread]) => thread))).toEqual(new Set([6]));
  });

  it("goes on in the other topic when one topic's time limit passes", () => {
    typing.start(1, 10, "typing", 60_000);
    typing.start(1, 20, "typing", 10_000);
    calls.length = 0;
    vi.advanceTimersByTime(12_000);
    expect(calls.at(-1)).toEqual([1, 10]);
    expect(typing.activeTopics).toBe(1);
  });

  it("restarts the time limit when another message arrives", () => {
    typing.start(1);
    vi.advanceTimersByTime(50_000);
    typing.start(1);
    vi.advanceTimersByTime(50_000);
    expect(typing.activeChats).toBe(1);
  });

  it("extends the same status without resending it at once", () => {
    // A runner asks again every few seconds while a turn runs: one call per interval, not two.
    typing.start(1, 5);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(4_500);
      typing.start(1, 5);
    }
    // 45 s: the first call, then one every TYPING_INTERVAL_MS.
    expect(calls).toHaveLength(1 + Math.floor(45_000 / TYPING_INTERVAL_MS));
    expect(typing.activeChats).toBe(1);
  });

  it("logs no line for a flood wait (429)", async () => {
    const log: string[] = [];
    const flooded = new TypingIndicator(
      async () =>
        Promise.reject(
          Object.assign(new Error("429: Too Many Requests: retry after 3"), { error_code: 429 }),
        ),
      { log: (line) => log.push(line) },
    );
    flooded.start(1);
    await vi.advanceTimersByTimeAsync(TYPING_INTERVAL_MS * 3);
    expect(log).toEqual([]);
    flooded.stopAll();
  });

  it("does not fail when Telegram refuses the status", async () => {
    const log: string[] = [];
    const failing = new TypingIndicator(async () => Promise.reject(new Error("blocked")), {
      log: (line) => log.push(line),
    });
    failing.start(1);
    await vi.runOnlyPendingTimersAsync();
    expect(log[0]).toMatch(/showing "typing" in chat 1 failed: blocked/);
    failing.stopAll();
  });
});

describe("TypingIndicator with other chat actions", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the action asked for, for its own time limit, and the latest replaces it", () => {
    vi.useFakeTimers();
    const calls: [number, number | undefined, string | undefined][] = [];
    const typing = new TypingIndicator(
      async (chatId, threadId, action) => {
        calls.push([chatId, threadId, action]);
      },
      { timeoutMs: 60_000 },
    );
    typing.start(1, 7, "upload_photo", 10_000);
    expect(calls).toEqual([[1, 7, "upload_photo"]]);
    vi.advanceTimersByTime(TYPING_INTERVAL_MS);
    expect(calls.at(-1)).toEqual([1, 7, "upload_photo"]);

    // A message arriving there turns it back into "typing…".
    typing.start(1, 7);
    expect(calls.at(-1)).toEqual([1, 7, "typing"]);
    expect(typing.activeChats).toBe(1);

    typing.start(2, undefined, "choose_sticker", 10_000);
    vi.advanceTimersByTime(10_000);
    expect(typing.activeChats).toBe(1); // chat 2's own limit passed; chat 1 still typing
    typing.stopAll();
  });
});
