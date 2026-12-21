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
        { chatId: 7, messageId: 1, at: 1000, outgoing: false, fromId: 7, kind: "text", text: "a" },
        { chatId: 7, messageId: 2, at: 2000, outgoing: true, kind: "photo", text: "[photo]" },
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
      { chatId: 7, messageId: 2, at: 2000, outgoing: true, kind: "photo", text: "[photo]" },
    ]);
    expect(cache.after(7, 1, 10).map((message) => message.messageId)).toEqual([2]);
    expect(cache.count()).toBe(3);
    cache.clear();
    expect(cache.count()).toBe(0);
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
});
