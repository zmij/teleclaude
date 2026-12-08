import { mkdtemp, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TgMessage } from "./routing.js";
import { dataDir, MessageStore, storePath } from "./store.js";

const OWNER = 1;
const GROUP = -100123;

const message = (chatId: number, text?: string): TgMessage => ({
  message_id: 7,
  date: 1_700_000_000,
  chat: chatId > 0 ? { id: chatId, type: "private" } : { id: chatId, type: "group", title: "Team" },
  from: { id: OWNER, first_name: "Ada", username: "ada" },
  ...(text !== undefined && { text }),
});

describe("store paths", () => {
  it("lives under XDG_DATA_HOME, else ~/.local/share", () => {
    expect(dataDir({ XDG_DATA_HOME: "/data" })).toBe("/data/teleclaude");
    expect(dataDir({})).toBe(path.join(homedir(), ".local/share/teleclaude"));
    expect(storePath("my_bot", "/d")).toBe("/d/my_bot.sqlite");
  });
});

describe("MessageStore", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-store-"));
    file = path.join(dir, "data", "bot.sqlite");
    store = MessageStore.open(file);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const rows = () => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return db.prepare("SELECT * FROM messages ORDER BY id").all();
    } finally {
      db.close();
    }
  };

  it.skipIf(process.platform === "win32")("keeps the database private to the user", async () => {
    expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it("records every message with what was done with it", () => {
    store.record(message(OWNER, "hello"), { action: "forward", text: "hello" }, 1234);
    store.record(message(GROUP, "chatter"), { action: "ignore", reason: "not-addressed" }, 1235);
    store.record(message(OWNER), { action: "ignore", reason: "no-text" }, 1236);

    expect(rows()).toEqual([
      expect.objectContaining({
        received_at: 1234,
        sent_at: 1_700_000_000_000,
        chat_id: OWNER,
        chat_type: "private",
        sender_id: OWNER,
        sender_username: "ada",
        sender_name: "Ada",
        text: "hello",
        action: "forward",
        reason: null,
      }),
      expect.objectContaining({
        chat_id: GROUP,
        chat_title: "Team",
        action: "ignore",
        reason: "not-addressed",
      }),
      expect.objectContaining({ text: null, reason: "no-text" }),
    ]);
  });

  it("allows replies to the owner's chat and to chats where a message was forwarded", () => {
    expect(store.canReplyTo(OWNER, OWNER)).toBe(true);
    expect(store.canReplyTo(GROUP, OWNER)).toBe(false);

    store.record(message(GROUP, "chatter"), { action: "ignore", reason: "not-addressed" });
    expect(store.canReplyTo(GROUP, OWNER)).toBe(false);

    store.record(message(GROUP, "@bot hi"), { action: "forward", text: "@bot hi" });
    expect(store.canReplyTo(GROUP, OWNER)).toBe(true);
    expect(store.canReplyTo(-100999, OWNER)).toBe(false);
  });

  it("starts with no grants: only the owner has access", () => {
    expect(store.grants()).toEqual([]);
    expect(store.access(OWNER)).toEqual({
      ownerId: OWNER,
      dmUsers: new Set(),
      groupUsers: new Set(),
    });
  });

  it("grants and revokes access per scope", () => {
    store.grant({ id: 5, name: "Bea", username: "bea" }, "dm", 100);
    store.grant({ id: 5 }, "group", 200);
    store.grant({ id: 6, name: "Cy" }, "group", 300);

    expect(store.grants()).toEqual([
      { userId: 5, name: "Bea", username: "bea", dm: true, group: true, updatedAt: 200 },
      { userId: 6, name: "Cy", dm: false, group: true, updatedAt: 300 },
    ]);
    expect(store.access(OWNER)).toEqual({
      ownerId: OWNER,
      dmUsers: new Set([5]),
      groupUsers: new Set([5, 6]),
    });

    expect(store.revoke(5, "dm")).toBe(true);
    expect(store.revoke(5, "dm")).toBe(false);
    expect(store.access(OWNER).dmUsers).toEqual(new Set());
    expect(store.access(OWNER).groupUsers).toEqual(new Set([5, 6]));

    expect(store.revoke(6)).toBe(true);
    expect(store.revoke(99)).toBe(false);
    expect(store.grants().map((g) => g.userId)).toEqual([5]);
  });

  it("keeps grants across restarts", () => {
    store.grant({ id: 5 }, "dm");
    store.close();
    store = MessageStore.open(file);
    expect(store.access(OWNER).dmUsers).toEqual(new Set([5]));
  });

  it("deletes messages received before a cut-off, keeping access grants", () => {
    store.record(message(OWNER, "old"), { action: "forward", text: "old" }, 1000);
    store.record(message(OWNER, "new"), { action: "forward", text: "new" }, 5000);
    store.grant({ id: 5 }, "dm");

    expect(store.pruneBefore(3000)).toBe(1);
    expect(rows()).toEqual([expect.objectContaining({ text: "new" })]);
    expect(store.pruneBefore(3000)).toBe(0);
    expect(store.access(OWNER).dmUsers).toEqual(new Set([5]));
  });

  it("lists the groups it has messages from, most recent first, with their latest title", () => {
    const inGroup = (id: number, title: string): TgMessage => ({
      ...message(id, "x"),
      chat: { id, type: "supergroup", title },
    });
    store.record(inGroup(-1, "Old name"), { action: "ignore", reason: "not-addressed" }, 1000);
    store.record(inGroup(-2, "Other"), { action: "ignore", reason: "not-addressed" }, 2000);
    store.record(inGroup(-1, "New name"), { action: "ignore", reason: "not-addressed" }, 3000);
    store.record(message(OWNER, "dm"), { action: "forward", text: "dm" }, 4000);

    expect(store.knownGroups()).toEqual([
      { id: -1, type: "supergroup", title: "New name" },
      { id: -2, type: "supergroup", title: "Other" },
    ]);
  });

  it("reopens an existing database", () => {
    store.record(message(OWNER, "kept"), { action: "forward", text: "kept" });
    store.close();
    store = MessageStore.open(file);
    expect(rows()).toHaveLength(1);
  });

  it("refuses a database from a newer schema", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("PRAGMA user_version = 99");
    db.close();
    expect(() => MessageStore.open(file)).toThrow(/newer teleclaude/);
    store = MessageStore.open(path.join(dir, "other.sqlite"));
  });
});
