import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TgMessage } from "./routing.js";
import { KEEP_FOREVER, MessageStore } from "./store.js";

const OWNER = 1;
const GROUP = -100123;

const message = (chatId: number, id: number, text: string): TgMessage => ({
  message_id: id,
  date: 1_700_000_000 + id,
  chat: chatId > 0 ? { id: chatId, type: "private" } : { id: chatId, type: "group", title: "Team" },
  from: { id: OWNER, first_name: "Ada", username: "ada" },
  text,
});

describe("MessageStore retention and pins", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-retention-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** Records messages 1..n in a chat, received at 1000 + id. */
  const seed = (chatId: number, n: number) => {
    for (let id = 1; id <= n; id++) {
      store.record(
        message(chatId, id, `m${id}`),
        { action: "ignore", reason: "not-addressed" },
        1000 + id,
      );
    }
  };
  const ids = (chatId: number) =>
    store
      .history({ chatId, range: { kind: "last", count: 200 }, limit: 200 })
      .messages.map((m) => m.id);
  const list = (...ids: number[]) => ({ kind: "list" as const, ids });

  it("keeps messages past the default retention until their own time", () => {
    seed(GROUP, 4);
    expect(store.setKeep({ chatId: GROUP, range: list(1) }, KEEP_FOREVER, "keep")).toBe(1);
    expect(store.setKeep({ chatId: GROUP, range: list(2) }, 5000, "keep")).toBe(1);
    // Everything is past the default retention; 1 is kept for ever, 2 until 5000.
    expect(store.pruneBefore(10_000, { now: 4000 })).toBe(2);
    expect(ids(GROUP)).toEqual([1, 2]);
    expect(store.pruneBefore(10_000, { now: 6000 })).toBe(1);
    expect(ids(GROUP)).toEqual([1]);
  });

  it("marks kept messages in history and filters them", () => {
    seed(OWNER, 3);
    store.setKeep({ chatId: OWNER, range: list(2) }, KEEP_FOREVER, "keep");
    store.setKeep({ chatId: OWNER, range: list(3) }, 9000, "keep");
    const page = store.history({
      chatId: OWNER,
      range: { kind: "last", count: 10 },
      kept: true,
      limit: 10,
    });
    expect(page.messages.map((m) => [m.id, m.keptUntil])).toEqual([
      [2, "forever"],
      [3, 9000],
    ]);
    expect(
      store.historyCount({ chatId: OWNER, range: { kind: "last", count: 10 }, kept: true }).total,
    ).toBe(2);
  });

  it("keeps only the last N for a last range, and goes back to the default", () => {
    seed(OWNER, 5);
    expect(
      store.setKeep({ chatId: OWNER, range: { kind: "last", count: 2 } }, KEEP_FOREVER, "keep"),
    ).toBe(2);
    expect(store.retentionCounts()).toEqual({ kept: 2, pinned: 0 });
    expect(store.setKeep({ chatId: OWNER, range: list(5) }, null, "keep")).toBe(1);
    expect(store.retentionCounts()).toEqual({ kept: 1, pinned: 0 });
  });

  it("lets a reaction lengthen a keep but never shorten it, and release only its own", () => {
    seed(OWNER, 2);
    store.setKeep({ chatId: OWNER, range: list(1) }, 9000, "keep");
    // The longest applicable retention wins.
    expect(store.setKeep({ chatId: OWNER, range: list(1) }, 5000, "reaction")).toBe(0);
    expect(store.setKeep({ chatId: OWNER, range: list(1) }, null, "reaction")).toBe(0);
    expect(store.retentionCounts().kept).toBe(1);
    expect(store.setKeep({ chatId: OWNER, range: list(2) }, KEEP_FOREVER, "reaction")).toBe(1);
    expect(store.setKeep({ chatId: OWNER, range: list(2) }, null, "reaction")).toBe(1);
    expect(store.retentionCounts().kept).toBe(1);
  });

  it("keeps an ephemeral message by its ephemeral id", () => {
    store.record(
      {
        ...message(GROUP, 0, "secret"),
        ephemeral_message_id: 7,
        receiver_user: { id: 99, first_name: "Bot" },
      },
      { action: "ignore", reason: "not-addressed" },
      1000,
    );
    seed(GROUP, 1);
    expect(
      store.setKeep(
        { chatId: GROUP, range: { kind: "ids" }, ephemeralId: 7 },
        KEEP_FOREVER,
        "keep",
      ),
    ).toBe(1);
    store.pruneBefore(10_000);
    expect(
      store
        .history({ chatId: GROUP, range: { kind: "last", count: 10 }, limit: 10 })
        .messages.map((m) => m.text),
    ).toEqual(["secret"]);
  });

  it("keeps a kept message's reactions with it", () => {
    seed(OWNER, 2);
    for (const messageId of [1, 2]) {
      store.recordReaction({
        chatId: OWNER,
        messageId,
        user: { id: 5 },
        old: [],
        new: ["👍"],
        at: 1500,
      });
    }
    store.setKeep({ chatId: OWNER, range: list(1) }, KEEP_FOREVER, "keep");
    store.pruneBefore(10_000);
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      expect(db.prepare("SELECT message_id FROM reactions").all()).toEqual([{ message_id: 1 }]);
    } finally {
      db.close();
    }
  });

  it("records pins once, lists them and keeps them by the pin retention", () => {
    seed(GROUP, 3);
    seed(OWNER, 1);
    expect(
      store.markPinned({
        chatId: GROUP,
        messageId: 2,
        at: 2000,
        by: 5,
        byUsername: "bo",
        source: "service",
      }),
    ).toBe(true);
    expect(store.markPinned({ chatId: GROUP, messageId: 2, at: 3000, source: "chat" })).toBe(false);
    expect(store.markPinned({ chatId: GROUP, messageId: 99, at: 3000, source: "chat" })).toBe(
      false,
    );
    store.markPinned({ chatId: OWNER, messageId: 1, at: 2500, source: "bot" });
    expect(store.pins()).toEqual([
      expect.objectContaining({ chatId: OWNER, messageId: 1, pinnedAt: 2500, source: "bot" }),
      {
        chatId: GROUP,
        chatTitle: "Team",
        messageId: 2,
        sentAt: (1_700_000_000 + 2) * 1000,
        senderId: OWNER,
        senderUsername: "ada",
        text: "m2",
        pinnedAt: 2000,
        pinnedBy: 5,
        pinnedByUsername: "bo",
        source: "service",
      },
    ]);
    expect(store.pins([GROUP]).map((p) => p.messageId)).toEqual([2]);
    expect(store.pinnedChats().sort()).toEqual([GROUP, OWNER].sort());
    const pinned = store.history({
      chatId: GROUP,
      range: { kind: "last", count: 10 },
      pinned: true,
      limit: 10,
    });
    expect(pinned.messages.map((m) => [m.id, m.pinned])).toEqual([
      [2, { at: 2000, by: 5, byUsername: "bo" }],
    ]);

    // Pins are kept for ever by default...
    expect(store.pruneBefore(10_000)).toBe(2);
    expect(ids(GROUP)).toEqual([2]);
    // ...or by their own retention, counted from the pin.
    expect(store.pruneBefore(10_000, { pinnedBefore: 2100 })).toBe(1);
    expect(store.pins()).toEqual([expect.objectContaining({ chatId: OWNER })]);
  });

  it("a pinned and kept message stays while either rule keeps it", () => {
    seed(OWNER, 1);
    store.markPinned({ chatId: OWNER, messageId: 1, at: 1000, source: "bot" });
    store.setKeep({ chatId: OWNER, range: list(1) }, 9000, "keep");
    expect(store.pruneBefore(10_000, { now: 5000, pinnedBefore: 2000 })).toBe(0);
    expect(store.pruneBefore(10_000, { now: 9500, pinnedBefore: 2000 })).toBe(1);
  });

  it("releases or deletes pins in the store by chat, ids or time", () => {
    seed(GROUP, 3);
    seed(OWNER, 2);
    store.markPinned({ chatId: GROUP, messageId: 1, at: 1000, source: "service" });
    store.markPinned({ chatId: GROUP, messageId: 2, at: 3000, source: "service" });
    store.markPinned({ chatId: OWNER, messageId: 1, at: 1000, source: "bot" });
    store.markPinned({ chatId: OWNER, messageId: 2, at: 4000, source: "bot" });

    expect(store.prunePins({ chatIds: [GROUP], messageIds: [2], action: "release" })).toBe(1);
    expect(ids(GROUP)).toEqual([1, 2, 3]);
    expect(store.prunePins({ chatIds: [], action: "delete" })).toBe(0);
    expect(store.prunePins({ chatIds: [GROUP, OWNER], pinnedBefore: 2000, action: "delete" })).toBe(
      2,
    );
    expect(ids(GROUP)).toEqual([2, 3]);
    expect(ids(OWNER)).toEqual([2]);
    expect(store.prunePins({ chatIds: [OWNER], action: "release" })).toBe(1);
    expect(store.retentionCounts()).toEqual({ kept: 0, pinned: 0 });
  });

  it("upgrades a schema 15 store with the retention columns", () => {
    seed(OWNER, 1);
    store.close();
    const db = new DatabaseSync(file);
    db.exec(
      ["keep_until", "keep_reason", "pinned_at", "pinned_by", "pinned_by_username", "pin_source"]
        .map((column) => `ALTER TABLE messages DROP COLUMN ${column};`)
        .join(" ") + " PRAGMA user_version = 15;",
    );
    db.close();
    store = MessageStore.open(file);
    expect(store.setKeep({ chatId: OWNER, range: list(1) }, KEEP_FOREVER, "keep")).toBe(1);
    expect(store.markPinned({ chatId: OWNER, messageId: 1, at: 1, source: "bot" })).toBe(true);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 38 });
    check.close();
  });
});
