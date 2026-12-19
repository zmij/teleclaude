import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type SessionMessageRecord, sessionConversation } from "./session-message-store.js";
import { MessageStore } from "./store.js";

const DEV = { identity: "id-dev", name: "dev" };
const QA = { identity: "id-qa", name: "qa" };
const OPS = { identity: "id-ops", name: "ops" };
const T = 1_800_000_000_000;

function message(
  from: { identity: string; name: string },
  to: { identity: string; name: string; held?: boolean }[],
  at: number,
  text: string,
  extra: Partial<SessionMessageRecord> = {},
): SessionMessageRecord {
  return {
    at,
    from,
    to,
    target: { kind: "session", name: to[0]?.name ?? "?" },
    text,
    attribution: { kind: "unknown" },
    trigger: { kind: "unknown" },
    ...extra,
  };
}

describe("the messages between sessions", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-session-messages-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps a message with its sender, recipients, target, files, concerns and work", () => {
    const id = store.sessionMessages.record(
      message(DEV, [QA, { ...OPS, held: true }], T, "please review", {
        target: { kind: "roles", roles: ["review"] },
        multicast: "mc-0123456789ab",
        files: [{ name: "diff.patch", size: 120 }],
        handOff: "h1",
        concerns: [{ kind: "task", text: "Review the diff" }],
        attribution: { kind: "person", id: 42, access: "owner" },
        trigger: { kind: "owner", user: 42 },
      }),
    );
    const { messages, truncated } = store.sessionMessages.read({
      range: { kind: "last", count: 5 },
    });
    expect(truncated).toBe(false);
    expect(messages).toEqual([
      {
        id,
        at: T,
        from: DEV,
        to: [QA, { ...OPS, held: true }],
        target: { kind: "roles", roles: ["review"] },
        multicast: "mc-0123456789ab",
        conversation: "id-dev|role:review",
        text: "please review",
        files: [{ name: "diff.patch", size: 120 }],
        handOff: "h1",
        concerns: [{ kind: "task", text: "Review the diff" }],
        attribution: { kind: "person", id: 42, access: "owner" },
        trigger: { kind: "owner", user: 42 },
      },
    ]);
  });

  it("reads what a session sent or received, narrowed to another session, by range", () => {
    store.sessionMessages.record(message(DEV, [QA], T, "one"));
    store.sessionMessages.record(message(QA, [DEV], T + 1, "two"));
    store.sessionMessages.record(message(OPS, [QA], T + 2, "three"));
    store.sessionMessages.record(
      message(DEV, [OPS], T + 3, "four", { replyTo: "mc-0123456789ab" }),
    );
    const texts = (query: Parameters<typeof store.sessionMessages.read>[0]) =>
      store.sessionMessages.read(query).messages.map((m) => m.text);
    expect(texts({ range: { kind: "last", count: 10 } })).toEqual(["one", "two", "three", "four"]);
    expect(texts({ range: { kind: "last", count: 10 }, party: "id-dev" })).toEqual([
      "one",
      "two",
      "four",
    ]);
    expect(texts({ range: { kind: "last", count: 10 }, party: "id-ops" })).toEqual([
      "three",
      "four",
    ]);
    // `with` by identity or by name.
    expect(texts({ range: { kind: "last", count: 10 }, party: "id-dev", with: "qa" })).toEqual([
      "one",
      "two",
    ]);
    expect(texts({ range: { kind: "last", count: 10 }, with: "id-ops" })).toEqual([
      "three",
      "four",
    ]);
    expect(texts({ range: { kind: "last", count: 2 } })).toEqual(["three", "four"]);
    expect(texts({ range: { kind: "time", from: T + 1, to: T + 2 } })).toEqual(["two", "three"]);
    const ids = store.sessionMessages.read({ range: { kind: "last", count: 10 } }).messages;
    const second = ids[1]?.id ?? 0;
    expect(texts({ range: { kind: "ids", from: second } })).toEqual(["two", "three", "four"]);
    expect(texts({ range: { kind: "list", ids: [second] } })).toEqual(["two"]);
    // The instructions' ranges mean the latest few.
    expect(texts({ range: { kind: "since-instruction" } })).toHaveLength(4);
  });

  it("returns the newest of a range too large, saying older ones were left out", () => {
    for (let i = 0; i < 205; i += 1) {
      store.sessionMessages.record(message(DEV, [QA], T + i, `m${i}`));
    }
    const page = store.sessionMessages.read({ range: { kind: "time", from: T } });
    expect(page.truncated).toBe(true);
    expect(page.messages).toHaveLength(200);
    expect(page.messages[0]?.text).toBe("m5");
    expect(
      store.sessionMessages.read({ range: { kind: "since-instruction" } }).messages,
    ).toHaveLength(20);
  });

  it("reads conversation by conversation for the extensions, from a cursor", () => {
    store.sessionMessages.record(message(QA, [DEV], T + 5, "b2"));
    store.sessionMessages.record(message(DEV, [QA], T, "b1"));
    store.sessionMessages.record(message(DEV, [OPS], T + 1, "a1"));
    const all = store.sessionMessages.stored({ limit: 10 });
    expect(all.map((m) => [m.conversation, m.text])).toEqual([
      ["id-dev|id-ops", "a1"],
      ["id-dev|id-qa", "b1"],
      ["id-dev|id-qa", "b2"],
    ]);
    const first = all[0] as (typeof all)[number];
    const rest = store.sessionMessages.stored({
      after: { conversation: first.conversation, at: first.at, seq: first.id },
      limit: 10,
    });
    expect(rest.map((m) => m.text)).toEqual(["b1", "b2"]);
    expect(store.sessionMessages.stored({ since: T + 2, limit: 10 }).map((m) => m.text)).toEqual([
      "b2",
    ]);
  });

  it("goes with the bot's retention", () => {
    store.sessionMessages.record(message(DEV, [QA], T - 10, "old"));
    store.sessionMessages.record(message(DEV, [QA], T + 10, "new"));
    store.pruneBefore(T, { now: T });
    expect(
      store.sessionMessages
        .read({ range: { kind: "last", count: 10 } })
        .messages.map((m) => m.text),
    ).toEqual(["new"]);
  });

  it("records the session a bot message was sent for, and reads it back", () => {
    store.recordSent({
      chatId: 5,
      messageIds: [10],
      text: "from dev",
      by: "session dev",
      session: { identity: "id-dev", name: "dev" },
    });
    store.recordSent({ chatId: 5, messageIds: [11], text: "a notice", by: "switchboard" });
    const rows = store.storedMessages({ limit: 10 });
    expect(rows.map((row) => row.session)).toEqual([
      { identity: "id-dev", name: "dev" },
      undefined,
    ]);
  });

  it("upgrades a schema 63 store with the table and the sending session's columns", () => {
    store.recordSent({ chatId: 5, messageIds: [10], text: "before", by: "session dev" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      DROP TABLE session_messages;
      ALTER TABLE messages DROP COLUMN sent_by_identity;
      ALTER TABLE messages DROP COLUMN sent_by_name;
      PRAGMA user_version = 63;
    `);
    db.close();
    store = MessageStore.open(file);
    expect(store.storedMessages({ limit: 10 }).map((row) => [row.text, row.session])).toEqual([
      ["before", undefined],
    ]);
    store.sessionMessages.record(message(DEV, [QA], T, "after"));
    expect(store.sessionMessages.read({ range: { kind: "last", count: 1 } }).messages).toHaveLength(
      1,
    );
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 67 });
    check.close();
  });

  it("names a conversation by its sender and recipients, or by its roles", () => {
    expect(sessionConversation("b", ["c", "a"])).toBe("a|b|c");
    expect(sessionConversation("b", ["a"], ["qa", "dev"])).toBe("b|role:dev,qa");
  });
});
