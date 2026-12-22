import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markSaysSpam, parseScreenMark } from "../shared/screen.js";
import type { TgMessage } from "./routing.js";
import { MessageStore } from "./store.js";

const GROUP = -100_200;
const SCREEN_COLUMNS = ["screen", "screen_score", "screen_model", "screen_label", "screen_held"];

const message = (id: number, from: number, text: string): TgMessage => ({
  message_id: id,
  date: 1_700_000_000,
  chat: { id: GROUP, type: "supergroup", title: "Team" },
  from: { id: from, first_name: `user${from}` },
  text,
});

describe("spam filter marks in the store", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-screen-"));
    file = path.join(dir, "bot.sqlite");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const columns = (db: DatabaseSync, table: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

  it("upgrades a schema 81 store: no mark on what it held, a mark on what comes", () => {
    // A schema 81 database: today's, without the step's columns and index.
    const first = MessageStore.open(file);
    first.record(message(1, 7, "before"), { action: "tagged" }, 1_700_000_000_000, []);
    first.close();
    const old = new DatabaseSync(file);
    old.exec("DROP INDEX messages_by_sender");
    for (const table of ["messages", "business_messages"]) {
      for (const column of SCREEN_COLUMNS) {
        old.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
      }
    }
    old.exec("PRAGMA user_version = 81");
    old.close();

    const store = MessageStore.open(file);
    expect(store.screenMark(GROUP, 1)).toBeUndefined();
    store.record(message(2, 7, "after"), { action: "tagged" }, 1_700_000_001_000, [], {
      verdict: "spam",
      score: 0.93,
    });
    expect(store.screenMark(GROUP, 2)).toEqual({ verdict: "spam", score: 0.93 });
    store.close();

    const check = new DatabaseSync(file);
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 82 });
    for (const table of ["messages", "business_messages"]) {
      expect(columns(check, table)).toEqual(expect.arrayContaining(SCREEN_COLUMNS));
    }
    expect(
      check.prepare("SELECT name FROM sqlite_master WHERE name = 'messages_by_sender'").get(),
    ).toEqual({ name: "messages_by_sender" });
    check.close();
  });

  it("keeps a mark, a label over it, and a held hand-over taken once", () => {
    const store = MessageStore.open(file);
    try {
      store.record(message(1, 7, "win"), { action: "tagged" }, 1_700_000_000_000, [], {
        verdict: "unsure",
        score: 0.5,
        model: "spam",
      });
      expect(store.setScreenMark(GROUP, 1, { verdict: "unsure", score: 0.5, label: "ham" })).toBe(
        true,
      );
      expect(store.setScreenMark(GROUP, 99, { verdict: "clean", score: 0 })).toBe(false);
      const mark = store.screenMark(GROUP, 1);
      expect(mark).toEqual({ verdict: "unsure", score: 0.5, label: "ham" });
      expect(markSaysSpam(mark)).toBe(false);

      const page = store.history({
        chatId: GROUP,
        range: { kind: "list", ids: [1] },
        limit: 10,
      } as Parameters<MessageStore["history"]>[0]);
      expect(page.messages[0]?.screen).toEqual(mark);
      expect(store.storedMessages({ chats: [GROUP], limit: 10 })[0]?.screen).toEqual(mark);

      const row = store.record(message(2, 8, "held"), { action: "tagged" }, 1_700_000_000_000, [], {
        verdict: "spam",
        score: 0.99,
      });
      store.holdScreened(row, '{"kind":"x"}');
      expect(store.takeScreenHeld(GROUP, 2)).toBe('{"kind":"x"}');
      expect(store.takeScreenHeld(GROUP, 2)).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it("counts a sender's standing in a chat", () => {
    const store = MessageStore.open(file);
    try {
      expect(store.screenStanding(GROUP, 7)).toEqual({ countInChat: 0 });
      store.record(message(1, 7, "one"), { action: "tagged" }, 1_700_000_000_000, []);
      store.record(message(2, 7, "two"), { action: "tagged" }, 1_700_000_000_000, []);
      store.record(message(3, 8, "other"), { action: "tagged" }, 1_700_000_000_000, []);
      expect(store.screenStanding(GROUP, 7)).toMatchObject({ countInChat: 2 });
    } finally {
      store.close();
    }
  });
});

describe("parseScreenMark", () => {
  it("takes a valid mark, clamps its score, and refuses anything else", () => {
    expect(parseScreenMark({ verdict: "spam", score: 1.5, model: "spam", label: "ham" })).toEqual({
      verdict: "spam",
      score: 1,
      model: "spam",
      label: "ham",
    });
    expect(parseScreenMark({ verdict: "maybe", score: 0.5 })).toBeUndefined();
    expect(parseScreenMark({ verdict: "spam", score: "high" })).toBeUndefined();
    expect(parseScreenMark({ verdict: "spam", score: 0.5, label: "unsure" })).toBeUndefined();
    expect(parseScreenMark(null)).toBeUndefined();
  });

  it("says spam by the owner's label first, then the model's, then the verdict", () => {
    expect(markSaysSpam(undefined)).toBe(false);
    expect(markSaysSpam({ verdict: "spam", score: 0.9 })).toBe(true);
    expect(markSaysSpam({ verdict: "spam", score: 0.9, model: "ham" })).toBe(false);
    expect(markSaysSpam({ verdict: "clean", score: 0.1, model: "spam" })).toBe(true);
    expect(markSaysSpam({ verdict: "clean", score: 0.1, model: "spam", label: "ham" })).toBe(false);
    expect(markSaysSpam({ verdict: "unsure", score: 0.5, label: "spam" })).toBe(true);
  });
});
