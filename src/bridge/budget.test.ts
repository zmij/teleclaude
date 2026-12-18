import { mkdtemp, readdir, rm, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BudgetPoller,
  budgetAccountOf,
  budgetSourceOf,
  type ClaudeRunner,
  type CodexProcess,
  readCodexRateLimits,
} from "./budget.js";

const MINUTE = 60_000;

/** A `/usage` run's output with one weekly window at `percent`. */
function usageOutput(percent: number): string {
  return JSON.stringify({
    type: "assistant",
    usage_report: {
      rate_limits: {
        limits: [{ kind: "weekly_all", percent, resets_at: "2026-12-21T06:00:00Z" }],
        extra_usage: null,
      },
    },
  });
}

describe("the bridge's budget poll", () => {
  let dir: string;
  let now: number;
  let runs: string[][];
  let percent: number;
  let logs: string[];
  const runClaude: ClaudeRunner = async (args) => {
    runs.push(args);
    return usageOutput(percent);
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-budget-"));
    now = Date.parse("2026-12-15T12:00:00Z");
    runs = [];
    percent = 41;
    logs = [];
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function poller(account = ""): BudgetPoller {
    return new BudgetPoller({
      source: "claude",
      dir,
      account,
      everyMs: 15 * MINUTE,
      runClaude,
      log: (line) => logs.push(line),
      clock: () => now,
    });
  }

  it("runs claude's /usage without a session, and reads its report", async () => {
    const fact = await poller().read();
    expect(runs).toEqual([
      [
        "-p",
        "--safe-mode",
        "--no-session-persistence",
        "--output-format",
        "stream-json",
        "--verbose",
        "/usage",
      ],
    ]);
    expect(fact).toMatchObject({ source: "claude", windows: [{ kind: "seven_day", percent: 41 }] });
  });

  it("polls once per account: the other sessions take the cached reading", async () => {
    const first = await poller().read();
    const second = await poller().read();
    expect(runs).toHaveLength(1);
    expect(second).toEqual(first);
    // Another account of the same OS user (its own config directory) has its own.
    await poller("/home/me/.claude-work").read();
    expect(runs).toHaveLength(2);
    // Once the reading is old, the next read polls again.
    now += 15 * MINUTE;
    percent = 50;
    expect((await poller().read())?.windows[0]?.percent).toBe(50);
    expect(runs).toHaveLength(3);
  });

  it("waits for another bridge's poll, and takes over a lock left behind", async () => {
    const fact = await poller().read();
    now += 15 * MINUTE - 6 * MINUTE;
    const cache = (await readdir(dir)).find((name) => name.endsWith(".json")) ?? "";
    const lock = path.join(dir, `${cache.slice(0, -".json".length)}.lock`);
    // Read again past the freshness window, while another bridge holds the lock.
    now += 5 * MINUTE;
    await writeFile(lock, "");
    // The lock's age is its file's: as if written now.
    await utimes(lock, now / 1000, now / 1000);
    expect(await poller().read()).toEqual(fact);
    expect(runs).toHaveLength(1);
    // A lock older than two runs' time was left by a bridge that died.
    now += 5 * MINUTE;
    await poller().read();
    expect(runs).toHaveLength(2);
  });

  it("caches a failure for the round, and stops when the CLI isn't installed", async () => {
    let failure: Error = new Error("not signed in");
    const failing = new BudgetPoller({
      source: "claude",
      dir,
      everyMs: 15 * MINUTE,
      runClaude: async () => {
        runs.push([]);
        throw failure;
      },
      log: (line) => logs.push(line),
      clock: () => now,
    });
    expect(await failing.read()).toBeUndefined();
    expect(await failing.read()).toBeUndefined();
    expect(runs).toHaveLength(1);
    expect(logs).toEqual(["reading the claude budget failed: not signed in"]);
    now += 15 * MINUTE;
    failure = Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" });
    expect(await failing.read()).toBeUndefined();
    now += 15 * MINUTE;
    expect(await failing.read()).toBeUndefined();
    expect(runs).toHaveLength(2);
    expect(logs.at(-1)).toBe("no claude CLI on PATH: the budget is not polled");
  });

  it("reads fresh on request: polls past the age asked, and waits for another bridge's poll", async () => {
    await poller().read();
    now += 3 * MINUTE;
    // Fresh enough for the round, not for a refusal's check of two minutes.
    expect(await poller().read()).toBeDefined();
    expect(runs).toHaveLength(1);
    percent = 60;
    expect((await poller().read({ maxAgeMs: 2 * MINUTE }))?.windows[0]?.percent).toBe(60);
    expect(runs).toHaveLength(2);
    // Within the age asked, the cache answers.
    now += MINUTE;
    await poller().read({ maxAgeMs: 2 * MINUTE });
    expect(runs).toHaveLength(2);
    // Another bridge polls: a fresh read waits for its reading rather than take the old one.
    now += 5 * MINUTE;
    const cache = (await readdir(dir)).find((name) => name.endsWith(".json")) ?? "";
    const lock = path.join(dir, `${cache.slice(0, -".json".length)}.lock`);
    await writeFile(lock, "");
    await utimes(lock, now / 1000, now / 1000);
    let slept = 0;
    const waiting = new BudgetPoller({
      source: "claude",
      dir,
      everyMs: 15 * MINUTE,
      runClaude,
      log: (line) => logs.push(line),
      clock: () => now,
      sleep: async () => {
        slept += 1;
        if (slept === 2) {
          // The other bridge's poll ends (with a failure: nothing cached).
          await unlink(lock);
        }
      },
    });
    percent = 70;
    expect((await waiting.read({ maxAgeMs: 2 * MINUTE }))?.windows[0]?.percent).toBe(70);
    expect(slept).toBe(2);
    expect(runs).toHaveLength(3);
  });

  it("gives up a fresh read when another bridge holds the lock too long", async () => {
    await poller().read();
    now += 5 * MINUTE;
    const cache = (await readdir(dir)).find((name) => name.endsWith(".json")) ?? "";
    const lock = path.join(dir, `${cache.slice(0, -".json".length)}.lock`);
    await writeFile(lock, "");
    await utimes(lock, now / 1000, now / 1000);
    let slept = 0;
    const waiting = new BudgetPoller({
      source: "claude",
      dir,
      everyMs: 15 * MINUTE,
      runClaude,
      log: (line) => logs.push(line),
      clock: () => now,
      sleep: async () => {
        slept += 1;
      },
    });
    expect(await waiting.read({ maxAgeMs: 2 * MINUTE })).toBeUndefined();
    expect(slept).toBe(60);
    expect(runs).toHaveLength(1);
    expect(logs.at(-1)).toBe("no fresh claude budget reading: another poll held the lock too long");
  });
});

/** A fake `codex app-server`: answers initialize and the rate-limit read. */
function fakeCodex(answer: (message: Record<string, unknown>) => unknown | undefined): {
  start: () => CodexProcess;
  written: Record<string, unknown>[];
  killed: () => boolean;
} {
  const written: Record<string, unknown>[] = [];
  let listener: ((line: string) => void) | undefined;
  let killed = false;
  return {
    written,
    killed: () => killed,
    start: () => ({
      write: (line) => {
        const message = JSON.parse(line) as Record<string, unknown>;
        written.push(message);
        const reply = answer(message);
        if (reply !== undefined) {
          queueMicrotask(() => listener?.(JSON.stringify(reply)));
        }
      },
      onLine: (next) => {
        listener = next;
      },
      onExit: () => undefined,
      kill: () => {
        killed = true;
      },
    }),
  };
}

describe("codex app-server's rate limits", () => {
  it("initializes, then reads the rate limits, and nothing else", async () => {
    const codex = fakeCodex((message) =>
      message.id === 0
        ? { id: 0, result: { userAgent: "codex" } }
        : message.id === 1
          ? { id: 1, result: { rateLimits: { primary: { usedPercent: 7 } } } }
          : undefined,
    );
    const result = await readCodexRateLimits(codex.start, 5000);
    expect(result).toEqual({ rateLimits: { primary: { usedPercent: 7 } } });
    expect(codex.written.map((message) => message.method)).toEqual([
      "initialize",
      "initialized",
      "account/rateLimits/read",
    ]);
    expect(codex.written[0]?.params).toEqual({ clientInfo: { name: "teleclaude", version: "1" } });
    // Never the call that spends a credit.
    expect(codex.written.some((message) => String(message.method).includes("consume"))).toBe(false);
    expect(codex.killed()).toBe(true);
  });

  it("fails on an error answer or no answer in time", async () => {
    const refusing = fakeCodex((message) =>
      message.id === 0
        ? { id: 0, result: {} }
        : message.id === 1
          ? { id: 1, error: { code: -32600, message: "not signed in" } }
          : undefined,
    );
    await expect(readCodexRateLimits(refusing.start, 5000)).rejects.toThrow(/not signed in/);
    vi.useFakeTimers();
    try {
      const silent = fakeCodex(() => undefined);
      const reading = readCodexRateLimits(silent.start, 5000);
      const failed = expect(reading).rejects.toThrow(/did not answer in time/);
      await vi.advanceTimersByTimeAsync(5000);
      await failed;
      expect(silent.killed()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("polls through the poller as the codex source", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-budget-"));
    try {
      const codex = fakeCodex((message) =>
        message.id === 0
          ? { id: 0, result: {} }
          : message.id === 1
            ? {
                id: 1,
                result: {
                  rateLimits: { secondary: { usedPercent: 80, windowDurationMins: 10080 } },
                },
              }
            : undefined,
      );
      const fact = await new BudgetPoller({
        source: "codex",
        dir,
        everyMs: 15 * MINUTE,
        spawnCodex: codex.start,
        log: () => undefined,
        clock: () => 1000,
      }).read();
      expect(fact).toEqual({
        source: "codex",
        windows: [{ kind: "seven_day", percent: 80 }],
        limited: false,
        at: 1000,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("which CLI reports a session's budget", () => {
  it("is codex for a session on Codex models, none on an API key or a gateway", () => {
    expect(budgetSourceOf({})).toBe("claude");
    expect(budgetSourceOf({ TELECLAUDE_PROVIDER: "codex", ANTHROPIC_BASE_URL: "http://x" })).toBe(
      "codex",
    );
    expect(budgetSourceOf({ ANTHROPIC_API_KEY: "k" })).toBeUndefined();
    expect(budgetSourceOf({ ANTHROPIC_BASE_URL: "http://gateway" })).toBeUndefined();
    expect(budgetAccountOf("claude", { CLAUDE_CONFIG_DIR: "/a", CODEX_HOME: "/b" })).toBe("/a");
    expect(budgetAccountOf("codex", { CLAUDE_CONFIG_DIR: "/a", CODEX_HOME: "/b" })).toBe("/b");
  });

  it("is none on a custody plan or a setup-token: /usage would read the account-wide login", () => {
    expect(budgetSourceOf({ TELECLAUDE_PLAN: "sfp" })).toBeUndefined();
    expect(budgetSourceOf({ CLAUDE_CODE_OAUTH_TOKEN: "fake-token" })).toBeUndefined();
    expect(budgetSourceOf({ TELECLAUDE_PLAN: "", CLAUDE_CODE_OAUTH_TOKEN: "" })).toBe("claude");
  });
});
