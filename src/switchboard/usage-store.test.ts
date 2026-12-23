import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Meter } from "../shared/protocol.js";
import { formatUsage, shortCount, usageLine } from "../shared/usage.js";
import { MessageStore } from "./store.js";
import {
  labelRunners,
  labelUsers,
  mainModel,
  rangeStart,
  userNamer,
  utcDay,
} from "./usage-store.js";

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
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 83 });
    check.close();
  });

  it("breaks usage down by what started it and by the person behind it", () => {
    store.usage.add(agent(opus(1, 100)), main, true, NOW, { kind: "owner", user: 1, chatId: 1 });
    store.usage.add(agent(opus(1, 50)), main, true, NOW, {
      kind: "creator",
      user: 7,
      chatId: -100,
      threadId: 4,
    });
    store.usage.add(agent(opus(1, 20)), other, false, NOW, {
      kind: "role",
      id: "coder",
      user: 7,
    });
    store.usage.add(agent(opus(1, 5)), other, true, NOW, { kind: "timer", id: "tm-0a" });
    store.usage.add(agent(opus(1, 3)), main, true, NOW);
    const byTrigger = store.usage.report("today", "trigger", NOW);
    expect(byTrigger.rows.map((row) => [row.key, row.output])).toEqual([
      ["owner", 100],
      ["creator", 50],
      ["role", 20],
      ["timer", 5],
      ["unknown", 3],
    ]);
    const byUser = store.usage.report("today", "user", NOW);
    expect(byUser.rows.map((row) => [row.key, row.output, row.messages])).toEqual([
      ["1", 100, 1],
      ["7", 70, 1],
      ["", 8, 2],
    ]);
    expect(byUser.total.output).toBe(178);
    const named = labelUsers(byUser, userNamer([{ userId: 7, name: "Ann", username: "ann" }], 1));
    expect(named.rows.map((row) => row.label)).toEqual(["owner (1)", "Ann (@ann, 7)", undefined]);
    expect(formatUsage(named).split("\n").slice(1, 4)).toEqual([
      "• owner (1): 100 out · 1 in (0% cached) · 1 message",
      "• Ann (@ann, 7): 70 out · 2 in (0% cached) · 1 message",
      "• no person (timers, watches, …): 8 out · 2 in (0% cached) · 2 messages",
    ]);
  });

  it("upgrades a schema 62 roll-up, its rows put down to unknown", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      DROP TABLE usage_daily;
      CREATE TABLE usage_daily (
        day TEXT NOT NULL, session_id TEXT NOT NULL, session_label TEXT NOT NULL,
        model TEXT NOT NULL, route TEXT NOT NULL,
        input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0,
        cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
        messages INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, session_id, model, route)
      );
      INSERT INTO usage_daily VALUES ('2026-12-10', 'session-main', 'teleclaude',
        'claude-opus-5-5', 'agent', 1, 40, 0, 0, 2);
      PRAGMA user_version = 62;
    `);
    db.close();
    store = MessageStore.open(file);
    store.usage.add(agent(opus(1, 2)), main, true, NOW, { kind: "owner", user: 1 });
    expect(
      store.usage.report("today", "trigger", NOW).rows.map((row) => [row.key, row.output]),
    ).toEqual([
      ["unknown", 40],
      ["owner", 2],
    ]);
    expect(store.usage.report("today", "model", NOW).total.messages).toBe(3);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 83 });
    check.close();
  });

  it("records the runner and the plan, and groups and names by them", () => {
    store.usage.add(agent(opus(1, 100)), main, true, NOW, undefined, {
      runner: "runner-id",
      plan: "max1",
    });
    store.usage.add(agent(opus(1, 50)), main, true, NOW, undefined, {
      runner: "runner-id",
      plan: "max2",
    });
    store.usage.add(agent(opus(1, 5)), other, true, NOW);
    const byRunner = store.usage.report("today", "runner", NOW);
    expect(byRunner.rows.map((row) => [row.key, row.output, row.messages])).toEqual([
      ["runner-id", 150, 2],
      ["", 5, 1],
    ]);
    const named = labelRunners(byRunner, (id) => (id === "runner-id" ? "main" : undefined));
    expect(formatUsage(named).split("\n").slice(1, 3)).toEqual([
      "• main (runner-id): 150 out · 2 in (0% cached) · 2 messages",
      "• no runner (not run by one, or before runners were recorded): 5 out · 1 in (0% cached) · 1 message",
    ]);
    expect(
      store.usage.report("today", "plan", NOW).rows.map((row) => [row.key, row.output]),
    ).toEqual([
      ["max1", 100],
      ["max2", 50],
      ["", 5],
    ]);
  });

  it("upgrades a schema 71 roll-up, its rows with no runner and no plan", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      DROP TABLE usage_daily;
      CREATE TABLE usage_daily (
        day TEXT NOT NULL, session_id TEXT NOT NULL, session_label TEXT NOT NULL,
        model TEXT NOT NULL, route TEXT NOT NULL,
        trigger_kind TEXT NOT NULL DEFAULT 'unknown', trigger_id TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL DEFAULT 0, chat_id INTEGER NOT NULL DEFAULT 0,
        thread_id INTEGER NOT NULL DEFAULT 0,
        input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0,
        cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
        messages INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, session_id, model, route, trigger_kind, trigger_id, user_id, chat_id,
                     thread_id)
      );
      INSERT INTO usage_daily VALUES ('2026-12-10', 'session-main', 'teleclaude',
        'claude-opus-5-5', 'agent', 'owner', '', 1, 1, 0, 1, 40, 0, 0, 2);
      PRAGMA user_version = 71;
    `);
    db.close();
    store = MessageStore.open(file);
    store.usage.add(
      agent(opus(1, 2)),
      main,
      true,
      NOW,
      { kind: "owner", user: 1, chatId: 1 },
      {
        runner: "runner-id",
        plan: "max1",
      },
    );
    expect(
      store.usage.report("today", "runner", NOW).rows.map((row) => [row.key, row.output]),
    ).toEqual([
      ["", 40],
      ["runner-id", 2],
    ]);
    expect(
      store.usage.report("today", "plan", NOW).rows.map((row) => [row.key, row.output]),
    ).toEqual([
      ["", 40],
      ["max1", 2],
    ]);
    expect(store.usage.report("today", "trigger", NOW).rows).toEqual([
      expect.objectContaining({ key: "owner", output: 42, messages: 3 }),
    ]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 83 });
    check.close();
  });

  it("adds a model call's tokens with their modality split, the uncached input apart", () => {
    const tokens = {
      input: 50,
      output: 1300,
      cacheRead: 20,
      inputText: 40,
      inputImage: 10,
      outputText: 100,
      outputImage: 1200,
    };
    const call = {
      route: "images.generate" as const,
      model: "gpt-image-2",
      caller: { kind: "app" as const, name: "board" },
      tokens,
      trigger: { kind: "app" as const, id: "board", user: 7 },
      source: { runner: "runner-id", plan: "pics" },
    };
    store.usage.addModelCall(call, NOW);
    store.usage.addModelCall(call, NOW);
    store.usage.add(agent(opus(1, 10)), main, true, NOW);
    const report = store.usage.report("today", "route", NOW);
    expect(report.rows).toEqual([
      {
        key: "images.generate",
        input: 60,
        output: 2600,
        cacheRead: 40,
        cacheWrite: 0,
        messages: 0,
        textInput: 80,
        imageInput: 20,
        textOutput: 200,
        imageOutput: 2400,
      },
      { key: "agent", input: 1, output: 10, cacheRead: 0, cacheWrite: 0, messages: 1 },
    ]);
    expect(report.total).toMatchObject({ output: 2610, imageOutput: 2400, messages: 1 });
    expect(store.usage.report("today", "session", NOW).rows.map((row) => row.key)).toEqual([
      "app:board",
      "teleclaude",
    ]);
    expect(formatUsage(report).split("\n")[1]).toBe(
      "• images.generate: 2.6k out · 100 in (40% cached) · 0 messages · image tokens: 2.4k out, 20 in",
    );
  });

  it("upgrades a schema 75 roll-up, its rows with no modality split", () => {
    store.usage.add(agent(opus(1, 40)), main, true, NOW);
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      ALTER TABLE usage_daily DROP COLUMN text_input;
      ALTER TABLE usage_daily DROP COLUMN image_input;
      ALTER TABLE usage_daily DROP COLUMN text_output;
      ALTER TABLE usage_daily DROP COLUMN image_output;
      PRAGMA user_version = 75;
    `);
    db.close();
    store = MessageStore.open(file);
    store.usage.addModelCall(
      {
        route: "images.generate",
        model: "gpt-image-2",
        caller: { kind: "session", name: "artist" },
        tokens: {
          input: 10,
          output: 100,
          cacheRead: 0,
          inputText: 10,
          inputImage: 0,
          outputText: 0,
          outputImage: 100,
        },
        trigger: { kind: "owner", user: 1 },
      },
      NOW,
    );
    expect(store.usage.report("today", "route", NOW).rows).toEqual([
      expect.objectContaining({ key: "images.generate", output: 100, imageOutput: 100 }),
      { key: "agent", input: 1, output: 40, cacheRead: 0, cacheWrite: 0, messages: 1 },
    ]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 83 });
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
