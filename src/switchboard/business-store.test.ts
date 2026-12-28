import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CHAT_FACTS_SQL,
  chatFactsParams,
  type ImportedMessage,
  secretaryHistoryQuery,
} from "./business-store.js";
import { MessageStore } from "./store.js";

const CONNECTION = "conn-1";
const CHAT = 77;
const OWNER = 41;

/**
 * Secretary mode's record as the secretary role reads it: chat automation's messages and an
 * envoy backfill's together (docs/secretary.md#the-record-for-the-role).
 */
describe("the secretary role's history of a chat", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-business-history-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const live = (messageId: number, date: number, text: string, chatId = CHAT) =>
    store.business.record(
      {
        connectionId: CONNECTION,
        chatId,
        messageId,
        outgoing: false,
        byBot: false,
        from: { id: chatId },
        kind: "text",
        text,
        date,
      },
      date,
    );
  const imported = (
    messageId: number,
    at: number,
    text: string,
    over: Partial<ImportedMessage> = {},
  ): ImportedMessage => ({
    chatId: CHAT,
    messageId,
    at,
    outgoing: true,
    from: { id: OWNER },
    kind: "text",
    text,
    ...over,
  });
  const ids = (page: { messages: { messageId: number }[] } | undefined) =>
    page?.messages.map((message) => message.messageId);

  it("mixes chat automation's and the backfill's messages, each marked, a message both recorded once", () => {
    // The backfill imported 1-3; chat automation saw 3 (edited) and 4 live.
    store.business.importHistory(
      "personal",
      [imported(1, 1_000, "old"), imported(2, 2_000, "older reply"), imported(3, 3_000, "first")],
      10_000,
    );
    live(3, 3_000, "first");
    store.business.record(
      {
        connectionId: CONNECTION,
        chatId: CHAT,
        messageId: 3,
        outgoing: false,
        byBot: false,
        kind: "text",
        text: "first, edited",
        date: 3_000,
      },
      11_000,
      11_000,
    );
    live(4, 4_000, "latest");
    const page = store.business.history(CONNECTION, CHAT, { limit: 10 });
    expect(page?.more).toBe(false);
    expect(
      page?.messages.map((message) => [message.messageId, message.text, message.backfilled]),
    ).toEqual([
      [1, "old", true],
      [2, "older reply", true],
      [3, "first, edited", undefined],
      [4, "latest", undefined],
    ]);
    // Chat automation's version wins, with its earlier versions as before.
    expect(page?.messages[2]?.versions).toEqual([
      { kind: "text", text: "first", validFrom: 3_000, replacedAt: 11_000 },
    ]);
    // Another connection's live rows are not the owner's record now.
    store.business.record(
      {
        connectionId: "conn-old",
        chatId: CHAT,
        messageId: 9,
        outgoing: false,
        byBot: false,
        kind: "text",
        text: "elsewhere",
        date: 5_000,
      },
      5_000,
    );
    expect(ids(store.business.history(CONNECTION, CHAT, { limit: 10 }))).toEqual([1, 2, 3, 4]);
  });

  it("names the other side's latest message, for the envoy's lookup of an unknown peer", () => {
    expect(store.business.latestIncomingId(CONNECTION, CHAT)).toBeUndefined();
    // The owner's own messages are not theirs.
    store.business.importHistory("personal", [imported(1, 1_000, "mine")], 10_000);
    expect(store.business.latestIncomingId(CONNECTION, CHAT)).toBeUndefined();
    live(2, 2_000, "theirs");
    live(4, 4_000, "theirs, later");
    live(3, 3_000, "theirs, in between");
    expect(store.business.latestIncomingId(CONNECTION, CHAT)).toBe(4);
    expect(store.business.latestIncomingId(CONNECTION, CHAT + 1)).toBeUndefined();
  });

  it("pages: the latest, before and after a message, and a time window", () => {
    store.business.importHistory(
      "personal",
      Array.from({ length: 8 }, (_, index) =>
        imported(index + 1, (index + 1) * 1_000, `m${index}`),
      ),
      20_000,
    );
    live(9, 9_000, "live one");
    // Two in the same millisecond: the row breaks the tie, none lost between pages.
    live(10, 9_000, "same time");
    const page = (query: Parameters<typeof store.business.history>[2]) =>
      store.business.history(CONNECTION, CHAT, query);
    expect(ids(page({ limit: 3 }))).toEqual([8, 9, 10]);
    expect(page({ limit: 3 })?.more).toBe(true);
    expect(ids(page({ limit: 3, before: 10 }))).toEqual([7, 8, 9]);
    expect(ids(page({ limit: 3, before: 8 }))).toEqual([5, 6, 7]);
    expect(page({ limit: 10, before: 3 })).toEqual({
      messages: expect.any(Array),
      more: false,
    });
    expect(ids(page({ limit: 10, before: 3 }))).toEqual([1, 2]);
    // after (only a start): the earliest after it, paging forward.
    expect(ids(page({ limit: 3, after: 2 }))).toEqual([3, 4, 5]);
    expect(page({ limit: 3, after: 2 })?.more).toBe(true);
    expect(ids(page({ limit: 3, after: 9 }))).toEqual([10]);
    expect(page({ limit: 3, after: 9 })?.more).toBe(false);
    // since alone pages forward; until alone, or both, the latest of the window.
    expect(ids(page({ limit: 2, since: 4_000 }))).toEqual([4, 5]);
    expect(ids(page({ limit: 2, until: 4_000 }))).toEqual([3, 4]);
    expect(ids(page({ limit: 10, since: 3_000, until: 5_000 }))).toEqual([3, 4, 5]);
    expect(ids(page({ limit: 2, since: 3_000, until: 6_000 }))).toEqual([5, 6]);
    // A cursor and a window together: their intersection.
    expect(ids(page({ limit: 10, since: 5_000, before: 8 }))).toEqual([5, 6, 7]);
    expect(ids(page({ limit: 10, after: 3, before: 6 }))).toEqual([4, 5]);
    // A cursor the record doesn't hold: no page.
    expect(page({ limit: 3, before: 99 })).toBeUndefined();
  });

  it("shows a note's stored transcript, its failure, or that it can be transcribed", () => {
    store.business.importHistory(
      "personal",
      [
        imported(1, 1_000, "", {
          outgoing: false,
          from: { id: CHAT },
          kind: "voice",
          note: { kind: "voice", duration: 4 },
        }),
        imported(2, 2_000, "", { kind: "video_note", note: { kind: "video_note", duration: 9 } }),
      ],
      5_000,
    );
    store.business.record(
      {
        connectionId: CONNECTION,
        chatId: CHAT,
        messageId: 3,
        outgoing: false,
        byBot: false,
        kind: "voice",
        date: 3_000,
        note: { kind: "voice", fileId: "file-3", fileUniqueId: "u-3", duration: 7 },
      },
      3_000,
    );
    store.business.saveTranscript(CHAT, 1, { ok: true, text: "spoken words" });
    store.business.saveTranscript(CHAT, 2, { ok: false, error: "no audio" });
    expect(
      store.business.history(CONNECTION, CHAT, { limit: 10 })?.messages.map((m) => m.note),
    ).toEqual([
      { kind: "voice", duration: 4, file: true, transcript: { ok: true, text: "spoken words" } },
      { kind: "video_note", duration: 9, file: true, transcript: { ok: false, error: "no audio" } },
      { kind: "voice", duration: 7, file: true },
    ]);
  });

  it("lists the chats only a backfill knows, marked, a message both recorded counted once", () => {
    live(1, 1_000, "live only");
    store.business.importHistory("personal", [imported(1, 1_000, "live only")], 2_000);
    store.business.importHistory(
      "personal",
      [imported(5, 5_000, "imported", { chatId: 88, chatName: "Imported" })],
      6_000,
    );
    store.business.importHistory("personal", [imported(2, 2_000, "both")], 6_000);
    expect(store.business.chats(CONNECTION)).toEqual([
      expect.objectContaining({ chatId: 88, name: "Imported", live: false, backfilled: true }),
      expect.objectContaining({ chatId: CHAT, messages: 2, live: true, backfilled: true }),
    ]);
    // One chat's facts, by index: the backfill-only one, and one never recorded.
    expect(store.business.chatFacts(CONNECTION, 88)).toEqual({
      chatId: 88,
      name: "Imported",
      bot: false,
      person: false,
      live: false,
    });
    expect(store.business.chatFacts(CONNECTION, CHAT)).toMatchObject({ live: true, person: true });
    expect(store.business.chatFacts(CONNECTION, 99)).toBeUndefined();
    // Without a connection: the backfill's alone.
    expect(store.business.chats("").map((chat) => chat.chatId)).toEqual([88, CHAT]);
  });

  it("reads a page and its chat's facts by index: no sort of the chat, no scan of the table", () => {
    const explain = (sql: string, params: (string | number)[]) => {
      const db = new DatabaseSync(file, { readOnly: true });
      const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[];
      db.close();
      return rows.map((row) => row.detail).join("\n");
    };
    const plan = (query: Parameters<typeof secretaryHistoryQuery>[2]) => {
      const built = secretaryHistoryQuery(CONNECTION, CHAT, query, () => ({ at: 5, seq: 5 }));
      if (built === undefined) {
        throw new Error("no query");
      }
      return explain(built.sql, built.params);
    };
    const facts = explain(CHAT_FACTS_SQL, chatFactsParams(CONNECTION, CHAT));
    expect(facts).not.toMatch(/TEMP B-TREE|SCAN business_messages/);
    for (const index of [
      "sqlite_autoindex_business_messages_1",
      "business_messages_by_chat_date",
      "business_messages_by_chat_username",
      "business_messages_by_chat_sender",
    ]) {
      expect(facts).toContain(index);
    }
    for (const query of [
      { limit: 200 },
      { limit: 200, before: 5 },
      { limit: 200, after: 5 },
      { limit: 200, since: 1, until: 9 },
      { limit: 200, since: 1 },
    ]) {
      const detail = plan(query);
      expect(detail).toMatch(/SEARCH m USING INDEX business_messages_by_chat_date/);
      // The duplicate check is the primary key's lookup.
      expect(detail).toMatch(
        /SEARCH s USING (COVERING )?INDEX sqlite_autoindex_business_messages_1/,
      );
      expect(detail).not.toMatch(/TEMP B-TREE/);
      expect(detail).not.toMatch(/SCAN (m|s|business_messages)\b/);
    }
  });
});
