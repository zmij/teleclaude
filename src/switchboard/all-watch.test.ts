import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AllWatch, MemoryAllWatches } from "./all-watch.js";
import { MessageStore } from "./store.js";

describe("AllWatch", () => {
  it("is off unless set: the config's groups, and the owner's changes over them", () => {
    const watch = new AllWatch([-1, -2], new MemoryAllWatches());
    expect(watch.watches(-1)).toBe(true);
    expect(watch.watches(-3)).toBe(false);
    watch.set(-3, true);
    watch.set(-2, false);
    expect(watch.watches(-3)).toBe(true);
    expect(watch.watches(-2)).toBe(false);
    expect(watch.report((chatId) => (chatId === -3 ? "Team" : undefined))).toEqual({
      watched: [
        { chatId: -1, source: "config" },
        { chatId: -3, source: "tool", title: "Team" },
      ],
      off: [{ chatId: -2, source: "config" }],
    });
  });

  it("keeps only changes that differ from the config", () => {
    const keeper = new MemoryAllWatches();
    const watch = new AllWatch([-1], keeper);
    watch.set(-1, true);
    expect(keeper.list()).toEqual([]);
    watch.set(-1, false);
    watch.set(-1, true);
    expect(keeper.list()).toEqual([]);
    watch.set(-5, true);
    watch.set(-5, false);
    expect(keeper.list()).toEqual([]);
    expect(watch.watches(-5)).toBe(false);
  });
});

describe("AllWatchStore", () => {
  let dir: string;
  let file: string;
  let store: MessageStore | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-all-watch-"));
    file = path.join(dir, "bot.sqlite");
  });

  afterEach(async () => {
    store?.close();
    store = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps the owner's changes across a restart", () => {
    store = MessageStore.open(file);
    new AllWatch([-1], store.allWatches).set(-7, true);
    new AllWatch([-1], store.allWatches).set(-1, false);
    store.close();
    store = MessageStore.open(file);
    const watch = new AllWatch([-1], store.allWatches);
    expect(watch.watches(-7)).toBe(true);
    expect(watch.watches(-1)).toBe(false);
  });

  it("upgrades a schema 54 store with the group watch table", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE all_watches; PRAGMA user_version = 54");
    db.close();

    store = MessageStore.open(file);
    expect(store.allWatches.list()).toEqual([]);
    store.allWatches.set(-9, true);
    expect(store.allWatches.list()).toEqual([{ chatId: -9, watched: true }]);
    store.close();
    store = undefined;
    const check = new DatabaseSync(file);
    expect(
      (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    ).toBe(67);
    check.close();
  });
});
