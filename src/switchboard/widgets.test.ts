import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import { MessageStore } from "./store.js";
import type { TgWidgetQuery } from "./telegram.js";
import { DELETE_WINDOW_MS, WidgetService } from "./widgets.js";

describe("WidgetService removal", () => {
  let dir: string;
  let store: MessageStore;
  let now: number;
  let calls: { method: string; params: Record<string, unknown> }[];
  let service: WidgetService;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-widgets-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    now = 1_000_000;
    calls = [];
    service = new WidgetService({
      callApi: async (method, params) => {
        calls.push({ method, params });
        return method === "sendWidget" ? { message_id: 55 } : true;
      },
      store: store.widgets,
      canSendTo: () => true,
      accessOf: () => ({ ownerId: 1, dmUsers: new Set(), groupUsers: new Set() }),
      notify: () => true,
      log: () => {},
      now: () => now,
    });
    service.setDriver("session a");
  });

  afterEach(async () => {
    service.stop();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("deletes a widget's message within 48 hours and refuses after, with the reason", async () => {
    const file = path.join(dir, "w.html");
    await writeFile(file, "<p>x</p>");
    await service.run(1, { kind: "create", layoutPath: file }, "session a");
    await service.run(1, { kind: "create", layoutPath: file }, "session a");
    now += DELETE_WINDOW_MS - 1000;
    await service.run(1, { kind: "remove", widgetId: 1 }, "session a");
    expect(calls.at(-1)).toEqual({
      method: "deleteMessage",
      params: { chat_id: 1, message_id: 55 },
    });
    now += 2000;
    await expect(service.run(1, { kind: "remove", widgetId: 2 }, "session a")).rejects.toThrow(
      /only within 48 hours/,
    );
    expect(store.widgets.get(2)).toBeDefined();
  });

  it("sends a widget as a reply, and says when Telegram dropped the reply link", async () => {
    const file = path.join(dir, "w.html");
    await writeFile(file, "<p>x</p>");
    // The fake answers without reply_to_message: the message replied to is gone.
    const gone = await service.run(1, { kind: "create", layoutPath: file, replyTo: 12 }, "a");
    expect(calls.at(-1)?.params.reply_parameters).toEqual({
      message_id: 12,
      allow_sending_without_reply: true,
    });
    expect(gone.replyFallback).toMatch(/message 12 is gone .* without the reply link/);
    const plain = await service.run(1, { kind: "create", layoutPath: file }, "a");
    expect(calls.at(-1)?.params).not.toHaveProperty("reply_parameters");
    expect(plain.replyFallback).toBeUndefined();
  });
});

describe("WidgetService events", () => {
  let dir: string;
  let store: MessageStore;
  let now: number;
  let records: LogRecord[];
  let queries: string[];
  let answers: { by: string; seconds: number }[];
  let service: WidgetService;
  let file: string;

  const query = (id: string, data = "refresh", messageId = 55): TgWidgetQuery => ({
    id,
    from: { id: 1, first_name: "Owner", username: "owner" },
    chat: { id: 1, type: "private" },
    message_id: messageId,
    data,
  });
  const named = (event: string) => records.filter((record) => record.event === event);
  const access = () => ({ ownerId: 1, dmUsers: new Set<number>(), groupUsers: new Set<number>() });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-widget-events-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    file = path.join(dir, "dashboard.html");
    await writeFile(file, "<p>x</p>");
    now = 1_000_000;
    records = [];
    queries = [];
    answers = [];
    service = new WidgetService({
      callApi: async (method) => (method === "sendWidget" ? { message_id: 55 } : true),
      store: store.widgets,
      canSendTo: () => true,
      accessOf: access,
      notify: () => true,
      log: () => {},
      events: new Logger({ level: "info", sinks: [(record) => records.push(record)] }),
      metrics: {
        query: (route) => queries.push(route),
        answer: (by, seconds) => answers.push({ by, seconds }),
      },
      now: () => now,
      autoAnswerMs: 50,
    });
    service.setDriver("session a");
  });

  afterEach(async () => {
    service.stop();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("logs a request, where it went, and who answered it how fast; never the data", async () => {
    await service.run(1, { kind: "create", layoutPath: file, silent: true }, "session a");
    expect(named("widget.created")[0]?.attributes).toMatchObject({
      widget_id: 1,
      widget_type: "dashboard",
      chat_id: 1,
      message_id: 55,
      interactive: true,
      silent: true,
    });

    await service.onQuery(query("q1", "secret-payload"));
    expect(named("widget.query")[0]?.attributes).toMatchObject({
      widget_id: 1,
      widget_type: "dashboard",
      chat_id: 1,
      user_id: 1,
      query_id: "q1",
      data_bytes: 14,
      route: "session",
      session: "session a",
    });
    now += 1500;
    await service.run(
      1,
      { kind: "answer", queryId: "q1", data: "secret-answer", by: "triage" },
      "session a",
    );
    expect(named("widget.answered")[0]?.attributes).toMatchObject({
      widget_id: 1,
      query_id: "q1",
      answered_by: "triage",
      latency_ms: 1500,
      data_bytes: 13,
    });
    expect(queries).toEqual(["session"]);
    expect(answers).toEqual([{ by: "triage", seconds: 1.5 }]);
    // Request data and answers are content: never in a record.
    expect(JSON.stringify(records)).not.toMatch(/secret/);
  });

  it("logs an auto-empty answer when nobody answers in time", async () => {
    await service.run(1, { kind: "create", layoutPath: file }, "session a");
    await service.onQuery(query("q2"));
    await vi.waitFor(() => expect(named("widget.auto_answered")).toHaveLength(1));
    expect(named("widget.auto_answered")[0]?.attributes).toMatchObject({
      widget_id: 1,
      query_id: "q2",
    });
    expect(answers.map((answer) => answer.by)).toEqual(["auto-empty"]);
  });

  it("logs why a request was answered empty at once", async () => {
    await service.run(1, { kind: "create", layoutPath: file, interactive: false }, "session a");
    await service.onQuery(query("q3"));
    await service.onQuery(query("q4", "x", 999));
    expect(named("widget.query").map((record) => record.attributes.route)).toEqual([
      "display-only",
      "unknown-widget",
    ]);
    expect(queries).toEqual(["display-only", "unknown-widget"]);
  });

  it("logs handler changes, stops, removals and failed sends", async () => {
    await service.run(
      1,
      { kind: "handler", type: "dashboard", route: "triage", model: "haiku" },
      "session a",
    );
    expect(named("widget.handler")[0]?.attributes).toMatchObject({
      widget_type: "dashboard",
      route: "triage",
      model: "haiku",
      by: "session a",
    });
    await service.run(1, { kind: "create", layoutPath: file }, "session a");
    await service.run(1, { kind: "stop", widgetId: 1 }, "session a");
    await service.run(1, { kind: "remove", widgetId: 1 }, "session a");
    expect(records.map((record) => record.event)).toEqual(
      expect.arrayContaining(["widget.stopped", "widget.inert", "widget.removed"]),
    );

    const failing = new WidgetService({
      callApi: async () => {
        throw new Error("Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED");
      },
      store: store.widgets,
      canSendTo: () => true,
      accessOf: access,
      notify: () => true,
      log: () => {},
      events: new Logger({ level: "info", sinks: [(record) => records.push(record)] }),
    });
    await expect(failing.run(1, { kind: "create", layoutPath: file }, "session a")).rejects.toThrow(
      /hasn't enabled widgets/,
    );
    failing.stop();
    expect(named("widget.failed").at(-1)).toMatchObject({
      level: "warn",
      attributes: { operation: "send", chat_id: 1 },
    });
  });
});
