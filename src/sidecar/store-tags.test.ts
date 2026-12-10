import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TgMessage } from "./routing.js";
import { KEEP_FOREVER, MessageStore } from "./store.js";

const GROUP = -100123;

const message = (id: number, text: string): TgMessage => ({
  message_id: id,
  date: 1_700_000_000 + id,
  chat: { id: GROUP, type: "supergroup", title: "Team" },
  from: { id: 5, first_name: "Ann" },
  text,
});

const IGNORED = { action: "ignore", reason: "not-addressed" } as const;

describe("MessageStore hashtags", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-tags-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const tagged = (tag: string) =>
    store
      .history({ chatId: GROUP, range: { kind: "last", count: 50 }, tag, limit: 50 })
      .messages.map((m) => m.id);

  it("filters history by one whole hashtag", () => {
    store.record(message(1, "#bug one"), IGNORED, 1000, ["bug"]);
    store.record(message(2, "#bugs two"), IGNORED, 1001, ["bugs"]);
    store.record(message(3, "#ui #bug three"), IGNORED, 1002, ["ui", "bug"]);
    store.record(message(4, "none"), IGNORED, 1003);
    expect(tagged("bug")).toEqual([1, 3]);
    expect(tagged("ui")).toEqual([3]);
    // No LIKE wildcards: an underscore is just an underscore.
    expect(tagged("b_g")).toEqual([]);
    expect(
      store.historyCount({ chatId: GROUP, range: { kind: "last", count: 50 }, tag: "bug" }),
    ).toEqual({ total: 2, unread: 0 });
  });

  it("keeps a tagged row only longer, never shorter", () => {
    const row = store.record(message(1, "#bug"), IGNORED, 1000, ["bug"]);
    expect(store.keepRow(row, 5000, "tag:bug")).toBe(true);
    expect(store.keepRow(row, 4000, "tag:other")).toBe(false);
    expect(store.keepRow(row, KEEP_FOREVER, "tag:release")).toBe(true);
    const db = new DatabaseSync(file, { readOnly: true });
    expect(
      db.prepare("SELECT keep_until, keep_reason FROM messages WHERE id = ?").get(row),
    ).toEqual({ keep_until: KEEP_FOREVER, keep_reason: "tag:release" });
    db.close();
    // Pruning leaves it.
    expect(store.pruneBefore(10_000, { now: 6000 })).toBe(0);
  });

  it("upgrades a schema 18 store, finding the tags of stored messages in their text", () => {
    store.record(message(1, "Found a #Bug, see #ui"), IGNORED, 1000);
    store.record(message(2, "no tags, a#b"), IGNORED, 1001);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE messages DROP COLUMN tags; PRAGMA user_version = 18;");
    db.close();

    store = MessageStore.open(file);
    expect(tagged("bug")).toEqual([1]);
    expect(tagged("ui")).toEqual([1]);
    expect(tagged("b")).toEqual([]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 29 });
    check.close();
  });
});
