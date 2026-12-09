import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageStore } from "./store.js";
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
});
