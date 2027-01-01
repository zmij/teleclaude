import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { CACHE_SCHEMA_VERSION, HistoryCache } from "./cache.js";
import type { SqlDatabase } from "./telegram.js";

const open = () => new DatabaseSync(":memory:") as unknown as SqlDatabase;

describe("the envoy's cache", () => {
  it("keeps fetched messages, a later fetch replacing the earlier copy", () => {
    const db = open();
    const cache = new HistoryCache(db);
    cache.put(
      [
        {
          chatId: 7,
          messageId: 1,
          at: 1000,
          outgoing: false,
          chatName: "Ann",
          chatUsername: "ann",
          chatBot: false,
          from: { id: 7, name: "Ann", username: "ann", bot: false },
          kind: "text",
          text: "a",
        },
        { chatId: 7, messageId: 2, at: 2000, outgoing: true, kind: "photo", text: "" },
        {
          chatId: 7,
          messageId: 3,
          at: 2500,
          outgoing: false,
          kind: "voice",
          text: "",
          note: { kind: "voice", duration: 12, size: 3456, mime: "audio/ogg" },
        },
        { chatId: 8, messageId: 1, at: 3000, outgoing: false, kind: "text", text: "other" },
      ],
      5000,
    );
    cache.put(
      [
        {
          chatId: 7,
          messageId: 1,
          at: 1000,
          outgoing: false,
          kind: "text",
          text: "b",
          editedAt: 4000,
        },
      ],
      6000,
    );
    expect(cache.after(7, 0, 10)).toEqual([
      {
        chatId: 7,
        messageId: 1,
        at: 1000,
        outgoing: false,
        kind: "text",
        text: "b",
        editedAt: 4000,
      },
      { chatId: 7, messageId: 2, at: 2000, outgoing: true, kind: "photo", text: "" },
      {
        chatId: 7,
        messageId: 3,
        at: 2500,
        outgoing: false,
        kind: "voice",
        text: "",
        note: { kind: "voice", duration: 12, size: 3456, mime: "audio/ogg" },
      },
    ]);
    expect(cache.after(7, 1, 10).map((message) => message.messageId)).toEqual([2, 3]);
    expect(
      cache.after(7, 0, 10, { throughId: 2, since: 1500 }).map((message) => message.messageId),
    ).toEqual([2]);
    expect(cache.note(7, 3)).toEqual({
      kind: "voice",
      duration: 12,
      size: 3456,
      mime: "audio/ogg",
    });
    expect(cache.note(7, 2)).toBeUndefined();
    expect(cache.count()).toBe(4);
    cache.setSpan(7, { newestId: 3, oldestId: 1, oldestAt: 1000, start: true });
    expect(cache.span(7)).toEqual({ newestId: 3, oldestId: 1, oldestAt: 1000, start: true });
    expect(cache.span(8)).toBeUndefined();
    cache.clear();
    expect(cache.count()).toBe(0);
    expect(cache.span(7)).toBeUndefined();
  });

  it("opens an existing cache again, and refuses a newer envoy's", () => {
    const db = open();
    new HistoryCache(db).put(
      [{ chatId: 1, messageId: 1, at: 1, outgoing: false, kind: "text", text: "x" }],
      1,
    );
    expect(new HistoryCache(db).count()).toBe(1);
    db.prepare("UPDATE envoy_meta SET value = ? WHERE key = 'schema'").run(
      CACHE_SCHEMA_VERSION + 1,
    );
    expect(() => new HistoryCache(db)).toThrow(/newer envoy/);
  });

  it("upgrades a cache of schema 1, keeping its messages", () => {
    const db = open();
    db.exec("CREATE TABLE envoy_meta (key TEXT PRIMARY KEY, value INTEGER)");
    db.exec(`CREATE TABLE envoy_messages (
      chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL, at INTEGER NOT NULL,
      outgoing INTEGER NOT NULL, from_id INTEGER, kind TEXT NOT NULL, text TEXT NOT NULL,
      edited_at INTEGER, fetched_at INTEGER NOT NULL, PRIMARY KEY (chat_id, message_id))`);
    db.prepare("INSERT INTO envoy_meta (key, value) VALUES ('schema', 1)").run();
    db.prepare(
      "INSERT INTO envoy_messages (chat_id, message_id, at, outgoing, from_id, kind, text, fetched_at) VALUES (5, 9, 10, 0, 5, 'text', 'hi', 11)",
    ).run();
    const cache = new HistoryCache(db);
    expect(cache.after(5, 0, 10)).toEqual([
      {
        chatId: 5,
        messageId: 9,
        at: 10,
        outgoing: false,
        from: { id: 5 },
        kind: "text",
        text: "hi",
      },
    ]);
    expect(
      (db.prepare("SELECT value FROM envoy_meta WHERE key = 'schema'").get() as { value: number })
        .value,
    ).toBe(CACHE_SCHEMA_VERSION);
    cache.setSpan(5, { newestId: 9, oldestId: 9, oldestAt: 10, start: false });
    expect(cache.span(5)?.newestId).toBe(9);
  });

  it("keeps a chat's lookup, the first one only", () => {
    const db = open();
    const cache = new HistoryCache(db);
    expect(cache.lookup(9)).toBeUndefined();
    cache.setLookup({ chatId: 9, messageId: 500, at: 10, outcome: "not-found" });
    cache.setLookup({ chatId: 9, messageId: 501, at: 20, outcome: "found" });
    expect(new HistoryCache(db).lookup(9)).toEqual({
      chatId: 9,
      messageId: 500,
      at: 10,
      outcome: "not-found",
    });
  });

  it("upgrades a cache of schema 2, keeping its messages and spans", () => {
    const db = open();
    const v2 = new HistoryCache(db);
    v2.put([{ chatId: 5, messageId: 9, at: 10, outgoing: false, kind: "text", text: "hi" }], 11);
    v2.setSpan(5, { newestId: 9, oldestId: 9, oldestAt: 10, start: true });
    // Back to schema 2: no lookups table.
    db.exec("DROP TABLE envoy_lookups");
    db.prepare("UPDATE envoy_meta SET value = 2 WHERE key = 'schema'").run();
    const cache = new HistoryCache(db);
    expect(cache.count()).toBe(1);
    expect(cache.span(5)).toEqual({ newestId: 9, oldestId: 9, oldestAt: 10, start: true });
    cache.setLookup({ chatId: 5, messageId: 9, at: 12, outcome: "MESSAGE_IDS_EMPTY" });
    expect(cache.lookup(5)?.outcome).toBe("MESSAGE_IDS_EMPTY");
    expect(
      (db.prepare("SELECT value FROM envoy_meta WHERE key = 'schema'").get() as { value: number })
        .value,
    ).toBe(3);
  });
});
