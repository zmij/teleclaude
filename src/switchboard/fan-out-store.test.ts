import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageStore } from "./store.js";

describe("FanOutStore", () => {
  let dir: string;
  let file: string;
  let store: MessageStore | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-fan-out-store-"));
    file = path.join(dir, "bot.sqlite");
  });

  afterEach(async () => {
    store?.close();
    store = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps one record per fan-out, naming its recipients, across a reopen", () => {
    store = MessageStore.open(file);
    const added = store.fanOuts.add({
      id: "fo-000000000001",
      chatId: 1001,
      threadId: 77,
      messageId: 42,
      recipients: new Set(["alpha", "beta"]),
    });
    store.fanOuts.add({ id: "fo-000000000002", chatId: 1001, recipients: new Set(["alpha"]) });
    store.close();

    store = MessageStore.open(file);
    expect(store.fanOuts.get("fo-000000000001")).toEqual({
      id: "fo-000000000001",
      chatId: 1001,
      threadId: 77,
      messageId: 42,
      recipients: new Set(["alpha", "beta"]),
      at: added.at,
    });
    expect(store.fanOuts.get("fo-000000000002")).toMatchObject({
      chatId: 1001,
      recipients: new Set(["alpha"]),
    });
    expect(store.fanOuts.get("fo-000000000002")?.threadId).toBeUndefined();
    expect(store.fanOuts.get("fo-ffffffffffff")).toBeUndefined();
  });

  it("goes with the bot's retention", () => {
    store = MessageStore.open(file);
    const { at } = store.fanOuts.add({ id: "fo-1", chatId: 1, recipients: new Set(["s"]) });
    store.pruneBefore(at);
    expect(store.fanOuts.get("fo-1")).toBeDefined();
    store.pruneBefore(at + 1);
    expect(store.fanOuts.get("fo-1")).toBeUndefined();
  });

  it("upgrades a schema 50 store with the fan-out tables", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE fan_out_recipients; DROP TABLE fan_outs; PRAGMA user_version = 50");
    db.close();

    store = MessageStore.open(file);
    store.fanOuts.add({ id: "fo-1", chatId: 1, recipients: new Set(["s"]) });
    expect(store.fanOuts.get("fo-1")?.recipients).toEqual(new Set(["s"]));
    store.close();
    store = undefined;
    const check = new DatabaseSync(file);
    expect(
      (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    ).toBe(60);
    check.close();
  });
});
