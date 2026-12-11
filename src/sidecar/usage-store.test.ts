import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Meter } from "../shared/protocol.js";
import { formatUsage, shortCount, usageLine } from "../shared/usage.js";
import { MessageStore } from "./store.js";
import { mainModel, rangeStart, utcDay } from "./usage-store.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 10, 12);

const opus = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  model: "claude-opus-5-5",
  input,
  output,
  cacheRead,
  cacheWrite,
});
const haiku = (input: number, output: number) => ({
  model: "claude-haiku-5-5",
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
});
const agent = (...models: Meter["models"]): Meter => ({ route: "agent", models });

describe("usage roll-up", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;
  const main = { id: "session-main", label: "teleclaude" };
  const other = { id: "session-other", label: "website" };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-usage-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("sums meters per model and counts each message once, under its main model", () => {
    store.usage.add(agent(opus(10, 100, 5000, 200), haiku(50, 20)), main, true, NOW);
    store.usage.add(agent(opus(5, 50, 6000)), main, true, NOW);
    // A turn's remainder: tokens without a message.
    store.usage.add(agent(opus(1, 10)), main, false, NOW);
    const report = store.usage.report("today", "model", NOW);
    expect(report).toEqual({
      range: "today",
      by: "model",
      from: "2026-12-10",
      to: "2026-12-10",
      rows: [
        {
          key: "claude-opus-5-5",
          input: 16,
          output: 160,
          cacheRead: 11000,
          cacheWrite: 200,
          messages: 2,
        },
        {
          key: "claude-haiku-5-5",
          input: 50,
          output: 20,
          cacheRead: 0,
          cacheWrite: 0,
          messages: 0,
        },
      ],
      total: { input: 66, output: 180, cacheRead: 11000, cacheWrite: 200, messages: 2 },
    });
  });

  it("groups by session, route and day, within the range", () => {
    store.usage.add(agent(opus(1, 100)), main, true, NOW);
    store.usage.add({ route: "triage", models: [haiku(10, 5)] }, other, true, NOW);
    store.usage.add(agent(opus(1, 7)), other, true, NOW - 3 * DAY);
    store.usage.add(agent(opus(1, 1000)), other, true, NOW - 10 * DAY);

    expect(store.usage.report("today", "session", NOW).rows.map((row) => row.key)).toEqual([
      "teleclaude",
      "website",
    ]);
    expect(
      store.usage.report("today", "route", NOW).rows.map((row) => [row.key, row.output]),
    ).toEqual([
      ["agent", 100],
      ["triage", 5],
    ]);
    const week = store.usage.report("7d", "day", NOW);
    expect(week.from).toBe("2026-12-04");
    expect(week.rows.map((row) => [row.key, row.output])).toEqual([
      ["2026-12-07", 7],
      ["2026-12-10", 105],
    ]);
    expect(store.usage.report("30d", "session", NOW).total.output).toBe(1112);
  });

  it("prunes days before a cut-off", () => {
    store.usage.add(agent(opus(1, 1)), main, true, NOW - 400 * DAY);
    store.usage.add(agent(opus(1, 1)), main, true, NOW);
    expect(store.usage.pruneBefore(NOW - 365 * DAY)).toBe(1);
    expect(store.usage.report("30d", "day", NOW).rows).toHaveLength(1);
  });

  it("upgrades a schema 24 store with the usage table", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE usage_daily; PRAGMA user_version = 24;");
    db.close();
    store = MessageStore.open(file);
    store.usage.add(agent(opus(1, 2)), main, true, NOW);
    expect(store.usage.report("today", "model", NOW).total.messages).toBe(1);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 33 });
    check.close();
  });
});

describe("usage helpers", () => {
  it("counts a message under the model that wrote the most", () => {
    expect(mainModel(agent(haiku(1000, 10), opus(1, 50)))).toBe("claude-opus-5-5");
    expect(mainModel(agent(haiku(1, 5), opus(1, 5)))).toBe("claude-haiku-5-5");
  });

  it("works in UTC days", () => {
    expect(utcDay(Date.UTC(2026, 0, 1, 23, 59))).toBe("2026-01-01");
    expect(rangeStart("today", NOW)).toBe("2026-12-10");
    expect(rangeStart("30d", NOW)).toBe("2026-11-11");
  });

  it("shortens counts", () => {
    expect([950, 1000, 12_400, 999_999, 3_100_000, 2_000_000_000].map(shortCount)).toEqual([
      "950",
      "1k",
      "12.4k",
      "1M",
      "3.1M",
      "2B",
    ]);
  });

  it("formats a report, input including the cache", () => {
    expect(
      usageLine({ input: 100, output: 2000, cacheRead: 9000, cacheWrite: 900, messages: 1 }),
    ).toBe("2k out · 10k in (90% cached) · 1 message");
    expect(
      formatUsage({
        range: "7d",
        by: "model",
        from: "2026-12-04",
        to: "2026-12-10",
        rows: [
          {
            key: "claude-opus-5-5",
            input: 10,
            output: 20,
            cacheRead: 0,
            cacheWrite: 0,
            messages: 2,
          },
        ],
        total: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, messages: 2 },
      }),
    ).toBe(
      [
        "Last 7 days (UTC, 2026-12-04 to 2026-12-10), by model",
        "• claude-opus-5-5: 20 out · 10 in (0% cached) · 2 messages",
        "Total: 20 out · 10 in (0% cached) · 2 messages",
      ].join("\n"),
    );
    expect(
      formatUsage({
        range: "today",
        by: "session",
        from: "2026-12-10",
        to: "2026-12-10",
        rows: [],
        total: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 },
      }),
    ).toBe("Today (UTC, 2026-12-10), by session: nothing metered.");
  });
});
