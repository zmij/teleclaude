import { mkdtemp, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { storedBusinessQuery } from "./business-store.js";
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

const texts = (page: { messages: { text?: string }[] }) => page.messages.map((m) => m.text);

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

  it("tells whether a chat's thread went on after a message (the default reply in DMs)", () => {
    store.recordSent({ chatId: 1, threadId: 7, messageIds: [10], text: "a", by: "session a" });
    expect(store.hasNewerMessage(1, 7, 10)).toBe(false);
    // Another thread, the chat itself and ephemeral messages don't count.
    store.recordSent({ chatId: 1, threadId: 8, messageIds: [11], text: "b", by: "switchboard" });
    store.recordSent({ chatId: 1, messageIds: [12], text: "c", by: "switchboard" });
    store.recordSent({
      chatId: 1,
      threadId: 7,
      messageIds: [13],
      text: "d",
      by: "session a",
      ephemeralTo: 5,
    });
    expect(store.hasNewerMessage(1, 7, 10)).toBe(false);
    expect(store.hasNewerMessage(1, undefined, 10)).toBe(true);
    store.recordSent({ chatId: 1, threadId: 7, messageIds: [14], text: "e", by: "session b" });
    expect(store.hasNewerMessage(1, 7, 10)).toBe(true);
    expect(store.hasNewerMessage(1, 7, 14)).toBe(false);
  });

  it("reads stored messages back for extensions, conversation by conversation, after a cursor", () => {
    const at = (s: number) => ({ date: 1_700_000_000 + s });
    const topic = (threadId: number) => ({ is_topic_message: true, message_thread_id: threadId });
    store.record(
      { ...message(GROUP, "b in topic 5"), ...at(20), ...topic(5) },
      { action: "tagged" },
    );
    store.record(
      { ...message(GROUP, "a in topic 5"), ...at(10), ...topic(5) },
      {
        action: "forward",
        text: "a",
      },
    );
    store.record(
      { ...message(GROUP, "outside topics"), ...at(30) },
      {
        action: "ignore",
        reason: "not-addressed",
      },
    );
    store.record(
      { ...message(GROUP, "a stranger"), ...at(31) },
      {
        action: "ignore",
        reason: "not-allowed",
      },
    );
    store.record({ ...message(GROUP, "refused"), ...at(32) }, { action: "refuse" });
    store.record({ ...message(GROUP), ...at(33) }, { action: "ignore", reason: "not-addressed" });
    store.record({ ...message(OWNER, "private"), ...at(5) }, { action: "forward", text: "p" });
    store.recordSent({ chatId: GROUP, messageIds: [50], text: "status", by: "status" });
    store.recordSent({ chatId: GROUP, messageIds: [51], text: "a reply", by: "session a" });
    const all = store.storedMessages({ limit: 100 });
    expect(all.map((m) => [m.chatId, m.threadId ?? 0, m.text])).toEqual([
      [GROUP, 0, "outside topics"],
      [GROUP, 0, "a reply"],
      [GROUP, 5, "a in topic 5"],
      [GROUP, 5, "b in topic 5"],
      [OWNER, 0, "private"],
    ]);
    expect(all[1]).toMatchObject({ action: "sent", sentBy: "session a" });
    expect(all[1]?.chatType).toBeUndefined();
    expect(all[3]).toMatchObject({ action: "tagged", senderId: OWNER, senderName: "Ada" });
    const first = all[2] as (typeof all)[number];
    const after = { chatId: first.chatId, threadId: 5, at: first.at, seq: first.seq };
    expect(store.storedMessages({ after, limit: 1 }).map((m) => m.text)).toEqual(["b in topic 5"]);
    expect(store.storedMessages({ chats: [OWNER], limit: 10 }).map((m) => m.text)).toEqual([
      "private",
    ]);
    expect(
      store.storedMessages({ excludeChats: [OWNER], since: 1_700_000_015_000, limit: 10 }),
    ).toHaveLength(3);
    expect(store.storedMessages({ until: 1_700_000_009_000, limit: 10 })).toHaveLength(1);
  });

  it("reads back what the excludes look at: a bot sender, the chat's username, the kind", () => {
    store.record(
      {
        ...message(GROUP, "beep"),
        chat: { id: GROUP, type: "supergroup", title: "Team", username: "team_chat" },
        from: { id: 70, is_bot: true, first_name: "Helper" },
      },
      { action: "ignore", reason: "not-addressed" },
    );
    store.record(
      {
        ...message(GROUP, "a caption"),
        photo: [{ file_id: "p", file_unique_id: "pu", width: 1, height: 1 }],
      },
      { action: "ignore", reason: "not-addressed" },
    );
    store.recordSent({ chatId: GROUP, messageIds: [51], text: "a reply", by: "session a" });
    store.record(
      {
        ...message(5, "hi"),
        chat: { id: 5, type: "private" },
        from: { id: 5, first_name: "Bo", username: "bo_user" },
      },
      { action: "forward", text: "hi" },
    );
    store.recordSent({ chatId: 5, messageIds: [52], text: "hello Bo", by: "session a" });
    expect(
      store
        .storedMessages({ limit: 10 })
        .map((m) => [m.text, m.senderBot ?? false, m.chatUsername, m.kind]),
    ).toEqual([
      ["beep", true, "team_chat", "text"],
      ["a caption", false, "team_chat", "photo"],
      ["a reply", false, "team_chat", "text"],
      ["hi", false, "bo_user", "text"],
      ["hello Bo", false, "bo_user", "text"],
    ]);
  });

  it("reads back voice notes without a caption only when asked, with their transcripts", () => {
    const note = (id: number, extra: Partial<TgMessage> = {}): TgMessage => ({
      ...message(GROUP),
      message_id: id,
      date: 1_700_000_000 + id,
      voice: { file_id: `f${id}`, file_unique_id: `u${id}`, duration: 12 },
      ...extra,
    });
    store.record(message(GROUP, "text"), { action: "forward", text: "text" });
    store.record(note(8), { action: "forward", text: "" });
    store.record(note(9, { caption: "a caption" }), { action: "forward", text: "" });
    store.record(note(10), { action: "forward", text: "" });
    store.saveTranscript(GROUP, 8, { ok: true, text: "spoken words" });
    store.saveTranscript(GROUP, 10, { ok: false, error: "the transcriber failed" });
    expect(store.storedMessages({ limit: 10 }).map((m) => m.text)).toEqual(["text", "a caption"]);
    expect(store.storedMessages({ notes: true, limit: 10 }).map((m) => [m.text, m.note])).toEqual([
      ["text", undefined],
      ["", { kind: "voice", duration: 12, transcript: { ok: true, text: "spoken words" } }],
      ["a caption", { kind: "voice", duration: 12 }],
      [
        "",
        { kind: "voice", duration: 12, transcript: { ok: false, error: "the transcriber failed" } },
      ],
    ]);
    expect(store.senderOf(GROUP, 8)).toBe(OWNER);
    store.recordSent({ chatId: GROUP, messageIds: [60], text: "a reply", by: "session a" });
    expect(store.senderOf(GROUP, 60)).toBeUndefined();
  });

  it("upgrades a schema 78 store: no chat was backfilled through the envoy yet", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE envoy_backfilled; PRAGMA user_version = 78;");
    db.close();
    store = MessageStore.open(file);
    expect(store.business.backfilledSince("personal", 5)).toBeUndefined();
    store.business.recordBackfilled("personal", 5, 1000, 1);
    expect(store.business.backfilledSince("personal", 5)).toBe(1000);
    // A shorter backfill leaves it, a longer one moves it back, the whole history wins.
    store.business.recordBackfilled("personal", 5, 2000, 2);
    expect(store.business.backfilledSince("personal", 5)).toBe(1000);
    store.business.recordBackfilled("personal", 5, 500, 3);
    expect(store.business.backfilledSince("personal", 5)).toBe(500);
    store.business.recordBackfilled("personal", 5, undefined, 4);
    store.business.recordBackfilled("personal", 5, 100, 5);
    expect(store.business.backfilledSince("personal", 5)).toBeNull();
    expect(store.business.backfilledChats("personal")).toEqual(new Set([5]));
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 79 store: the secretary record is read by index, never sorted or rescanned", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`DROP INDEX business_messages_by_chat_date; DROP INDEX business_messages_by_chat_username;
      DROP INDEX business_messages_by_chat_sender; PRAGMA user_version = 79;`);
    db.close();
    store = MessageStore.open(file);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
    const plans = [
      storedBusinessQuery({ chats: [5], after: { chatId: 5, at: 1, seq: 1 }, limit: 100 }),
      storedBusinessQuery({ since: 1, until: 2, limit: 100 }),
    ].map(({ sql, params }) => {
      const explain = new DatabaseSync(file, { readOnly: true });
      const rows = explain.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as {
        detail: string;
      }[];
      explain.close();
      return rows.map((row) => row.detail).join("\n");
    });
    for (const plan of plans) {
      expect(plan).not.toMatch(/TEMP B-TREE/);
      expect(plan).toMatch(/business_messages_by_chat_date/);
      expect(plan).toMatch(/business_messages_by_chat_username/);
      expect(plan).toMatch(/business_messages_by_chat_sender/);
    }
  });

  it("upgrades a schema 73 store: its messages know no bot sender and no chat username", () => {
    store.record(message(GROUP, "before"), { action: "forward", text: "before" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec(
      "ALTER TABLE messages DROP COLUMN sender_bot; ALTER TABLE messages DROP COLUMN chat_username; PRAGMA user_version = 73;",
    );
    db.close();
    store = MessageStore.open(file);
    store.record(
      { ...message(GROUP, "after"), from: { id: 70, is_bot: true, first_name: "Helper" } },
      { action: "forward", text: "after" },
    );
    expect(store.storedMessages({ limit: 10 }).map((m) => [m.text, m.senderBot])).toEqual([
      ["before", undefined],
      ["after", true],
    ]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 56 store: what the sidecar sent and edited is the switchboard's", () => {
    store.recordSent({ chatId: 1, messageIds: [20], text: "a", by: "switchboard" });
    store.recordSent({ chatId: 1, messageIds: [21], text: "b", by: "session a" });
    const own = store.ownMessage(1, { messageId: 20 });
    store.recordEdit(own as NonNullable<typeof own>, "a2", "switchboard");
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      UPDATE messages SET sent_by = 'sidecar' WHERE sent_by = 'switchboard';
      UPDATE message_edits SET by = 'sidecar';
      PRAGMA user_version = 56;
    `);
    db.close();
    store = MessageStore.open(file);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("SELECT sent_by FROM messages ORDER BY message_id").all()).toEqual([
      { sent_by: "switchboard" },
      { sent_by: "session a" },
    ]);
    expect(check.prepare("SELECT by FROM message_edits").all()).toEqual([{ by: "switchboard" }]);
    expect(
      (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    ).toBe(87);
    check.close();
  });

  it("stores a person's edit of a kept message, with the text it had (#214)", () => {
    store.record(message(OWNER, "hi"), { action: "forward", text: "hi" }, 5_000);
    expect(store.recordReceivedEdit(OWNER, 7, "hello", `user:${OWNER}`, 9_000)).toBe("hi");
    expect(store.recordReceivedEdit(OWNER, 7, "hello!", `user:${OWNER}`, 9_500)).toBe("hello");
    expect(store.recordReceivedEdit(OWNER, 8, "nope", `user:${OWNER}`, 9_500)).toBeUndefined();
    store.close();
    const check = new DatabaseSync(file);
    expect(check.prepare("SELECT text, edited_at FROM messages").all()).toEqual([
      { text: "hello!", edited_at: 9_500 },
    ]);
    expect(
      check.prepare("SELECT by, old_text, new_text FROM message_edits ORDER BY id").all(),
    ).toEqual([
      { by: `user:${OWNER}`, old_text: "hi", new_text: "hello" },
      { by: `user:${OWNER}`, old_text: "hello", new_text: "hello!" },
    ]);
    check.close();
    store = MessageStore.open(file);
  });

  it("upgrades a schema 57 store: who opened their private chat, from the messages kept", () => {
    // OWNER writes in their private chat; a group message and the bot's own send don't count.
    store.record(message(OWNER, "hi"), { action: "forward", text: "hi" }, 5_000);
    store.record(message(GROUP, "hello"), { action: "forward", text: "hello" }, 6_000);
    store.recordSent({ chatId: 4242, messageIds: [30], text: "x", by: "switchboard" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      DROP TABLE private_chats;
      PRAGMA user_version = 57;
    `);
    db.close();
    store = MessageStore.open(file);
    expect(store.privateChats.opened(OWNER)).toBe(true);
    expect(store.privateChats.opened(4242)).toBe(false);
    expect(store.privateChats.open(4242)).toBe(true);
    expect(store.privateChats.open(4242)).toBe(false);
    expect(store.privateChats.opened(4242)).toBe(true);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(
      check.prepare("SELECT opened_at FROM private_chats WHERE user_id = ?").get(OWNER),
    ).toEqual({ opened_at: 5_000 });
    expect(
      (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    ).toBe(87);
    check.close();
  });

  it("keeps the status message past retention and finds the latest one", () => {
    expect(store.statusMessage(1)).toBeUndefined();
    store.recordStatusMessage(1, 50, "status v1", 1000);
    store.recordSent(
      { chatId: 1, messageIds: [51], text: "something else", by: "switchboard" },
      1000,
    );
    const first = store.statusMessage(1);
    expect(first).toEqual({
      row: expect.any(Number),
      messageId: 50,
      text: "status v1",
      pinned: false,
    });
    store.updateStatusText(first?.row ?? 0, "status v2", 2000);
    expect(store.statusMessage(1)?.text).toBe("status v2");
    // Retention drops the other switchboard message, never the status message.
    store.pruneBefore(10_000, { now: 10_000 });
    expect(store.statusMessage(1)?.messageId).toBe(50);
    // Retired (Telegram can't edit it any more): a new one takes over.
    store.retireStatusMessage(first?.row ?? 0);
    expect(store.statusMessage(1)).toBeUndefined();
    store.recordStatusMessage(1, 60, "status v3", 3000);
    expect(store.statusMessage(1)?.messageId).toBe(60);
    expect(store.statusMessage(2)).toBeUndefined();
  });

  it("keeps General's intro past retention so the front desk's name can be changed (#225)", () => {
    expect(store.introMessage(1)).toBeUndefined();
    store.recordIntroMessage(1, 40, "Front desk: ... (alpha).", 7, 1000);
    store.recordSent({ chatId: 1, messageIds: [41], text: "other", by: "switchboard" }, 1000);
    const intro = store.introMessage(1);
    expect(intro).toEqual({
      row: expect.any(Number),
      messageId: 40,
      text: "Front desk: ... (alpha).",
    });
    store.updateStatusText(intro?.row ?? 0, "Front desk: ... (beta).", 2000);
    store.pruneBefore(10_000, { now: 10_000 });
    expect(store.introMessage(1)?.text).toBe("Front desk: ... (beta).");
    expect(store.introMessage(2)).toBeUndefined();
  });

  it("knows whether the status message is pinned, and forgets the pin when it is retired", () => {
    store.recordStatusMessage(1, 50, "status", 1000);
    expect(store.statusMessage(1)?.pinned).toBe(false);
    store.markPinned({ chatId: 1, messageId: 50, at: 2000, by: 900, source: "bot" });
    expect(store.statusMessage(1)?.pinned).toBe(true);
    store.retireStatusMessage(store.statusMessage(1)?.row ?? 0);
    store.recordStatusMessage(1, 60, "status", 3000);
    expect(store.statusMessage(1)).toMatchObject({ messageId: 60, pinned: false });
    expect(store.pins([1])).toEqual([]);
  });

  it("tells which stored messages addressed the bot, for replies that continue them", () => {
    const at = (id: number, chatId = GROUP): TgMessage => ({
      ...message(chatId, "x"),
      message_id: id,
    });
    store.record(at(1), { action: "forward", text: "x" }, 1000);
    store.record(at(2), { action: "ignore", reason: "not-addressed" }, 1000);
    store.record(at(3), { action: "stale" }, 1000);
    store.record(at(4), { action: "tagged" }, 1000);
    expect(store.wasAddressed(GROUP, 1)).toBe(true);
    expect(store.wasAddressed(GROUP, 2)).toBe(false);
    expect(store.wasAddressed(GROUP, 3)).toBe(true);
    expect(store.wasAddressed(GROUP, 4)).toBe(true);
    expect(store.wasAddressed(GROUP, 5)).toBe(false);
    expect(store.wasAddressed(-100999, 1)).toBe(false);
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

  describe("history", () => {
    let nextId = 100;
    const add = (
      text: string,
      action: "forward" | "collect" | "ignore",
      extra: Partial<TgMessage> = {},
    ): number => {
      const msg: TgMessage = {
        ...message(OWNER, text),
        message_id: nextId++,
        date: 1_700_000_000 + nextId,
        ...extra,
      };
      return store.record(
        msg,
        action === "forward"
          ? { action, text }
          : action === "collect"
            ? { action }
            : { action, reason: "not-addressed" },
      );
    };
    const query = (range: Parameters<MessageStore["history"]>[0]["range"], limit = 50) =>
      store.history({ chatId: OWNER, range, limit });
    const fwd = { forward_origin: { type: "hidden_user", sender_user_name: "Bob" } };

    it("returns everything since the instruction before the latest one by default", () => {
      add("old instruction", "forward");
      add("a", "collect", fwd);
      add("b", "collect", fwd);
      add("apply these", "forward");
      add("sent with it", "collect", fwd);
      expect(texts(query({ kind: "since-instruction" }))).toEqual([
        "a",
        "b",
        "apply these",
        "sent with it",
      ]);
      expect(query({ kind: "since-instruction" }).messages[0]).toMatchObject({
        forwardedFrom: "Bob",
        from: { id: OWNER, name: "Ada" },
        unread: true,
      });
    });

    it("selects what came after the latest instruction", () => {
      add("before", "collect", fwd);
      add("comment", "forward");
      add("with 1", "collect", fwd);
      add("with 2", "collect", fwd);
      expect(texts(query({ kind: "after-instruction" }))).toEqual(["with 1", "with 2"]);
    });

    it("keeps forwards unread until marked read, and filters and counts them", () => {
      add("comment", "forward");
      add("f1", "collect", fwd);
      add("f2", "collect", fwd);
      add("chatter", "ignore");
      const [f1, f2] = [nextId - 3, nextId - 2];
      expect(store.unreadCount(OWNER)).toBe(2);
      expect(
        texts(
          store.history({
            chatId: OWNER,
            range: { kind: "last", count: 9 },
            unread: true,
            limit: 9,
          }),
        ),
      ).toEqual(["f1", "f2"]);
      expect(store.historyCount({ chatId: OWNER, range: { kind: "last", count: 9 } })).toEqual({
        total: 4,
        unread: 2,
      });

      expect(store.markRead(OWNER, [f1, nextId - 1])).toEqual([f1]);
      expect(store.markRead(OWNER, [f1])).toEqual([]);
      expect(store.unreadCount(OWNER)).toBe(1);
      expect(query({ kind: "list", ids: [f1, f2] }).messages.map((m) => m.unread)).toEqual([
        undefined,
        true,
      ]);
      expect(
        store.historyCount({ chatId: OWNER, range: { kind: "after-instruction" }, unread: true }),
      ).toEqual({ total: 1, unread: 1 });
    });

    it("reports when a chat last received a message and its latest instruction", () => {
      store.record(message(OWNER, "x"), { action: "forward", text: "x" }, 1_000);
      store.record({ ...message(OWNER, "y"), message_id: 8, ...fwd }, { action: "collect" }, 1_200);
      expect(store.activity(OWNER)).toEqual({ lastAt: 1_200, instructionAt: 1_000 });
      expect(store.activity(GROUP)).toEqual({});
    });

    it("selects an exact list of message ids", () => {
      for (const text of ["m1", "m2", "m3"]) {
        add(text, "ignore");
      }
      expect(texts(query({ kind: "list", ids: [nextId - 1, nextId - 3, 999_999] }))).toEqual([
        "m1",
        "m3",
      ]);
    });

    it("selects the last N, id ranges and time ranges, keeping the latest when truncated", () => {
      for (const text of ["m1", "m2", "m3", "m4"]) {
        add(text, "ignore");
      }
      expect(texts(query({ kind: "last", count: 2 }))).toEqual(["m3", "m4"]);
      const first = nextId - 4;
      expect(texts(query({ kind: "ids", from: first + 1, to: first + 2 }))).toEqual(["m2", "m3"]);
      expect(texts(query({ kind: "ids", from: first + 2 }))).toEqual(["m3", "m4"]);
      const at = (1_700_000_000 + first + 2) * 1000;
      expect(texts(query({ kind: "time", from: at }))).toEqual(["m2", "m3", "m4"]);
      expect(query({ kind: "time", from: 0 }, 3)).toMatchObject({ truncated: true });
      expect(texts(query({ kind: "time", from: 0 }, 3))).toEqual(["m2", "m3", "m4"]);
    });

    it("filters by thread and records replies", () => {
      add("in topic", "ignore", { is_topic_message: true, message_thread_id: 5 });
      add("elsewhere", "ignore", { reply_to_message: { ...message(OWNER), message_id: 3 } });
      expect(
        texts(
          store.history({
            chatId: OWNER,
            threadId: 5,
            range: { kind: "last", count: 9 },
            limit: 9,
          }),
        ),
      ).toEqual(["in topic"]);
      expect(query({ kind: "last", count: 1 }).messages[0]).toMatchObject({ replyTo: 3 });
    });
  });

  it("keeps polls and every vote, and prunes closed polls with the messages", () => {
    store.polls.insert({
      id: "p1",
      chatId: OWNER,
      messageId: 5,
      question: "Ship?",
      type: "regular",
      anonymous: false,
      multipleAnswers: false,
      options: [
        { index: 0, text: "yes", votes: 0 },
        { index: 1, text: "no", votes: 0 },
      ],
      createdAt: 1000,
      closesAt: 9000,
      notifyVotes: false,
    });
    store.polls.recordVote("p1", { id: 2, name: "Bo" }, true, [0], 1100);
    store.polls.recordVote("p1", { id: 3 }, false, [1], 1200);
    store.polls.recordVote("p1", { id: 2, name: "Bo" }, true, [], 1300);
    expect(store.polls.currentVoters("p1")).toBe(1);
    expect(store.polls.get("p1")?.voters[0]).toEqual({
      voter: { id: 2, name: "Bo" },
      allowed: true,
      optionIds: [],
      at: 1300,
      history: [
        { optionIds: [0], at: 1100 },
        { optionIds: [], at: 1300 },
      ],
    });
    expect(store.polls.list(true).map((poll) => poll.id)).toEqual(["p1"]);
    expect(store.polls.close("p1", 2000, "session")).toBe(true);
    expect(store.polls.close("p1", 2100, "timer")).toBe(false);
    expect(store.polls.list(true)).toEqual([]);
    expect(store.polls.get("p1")).toMatchObject({
      closedAt: 2000,
      closedBy: "session",
      closesAt: 9000,
    });

    store.pruneBefore(1999);
    expect(store.polls.get("p1")).toBeDefined();
    store.pruneBefore(2001);
    expect(store.polls.get("p1")).toBeUndefined();
    expect(store.polls.voters("p1")).toEqual([]);
  });

  it("lists contacts from stored messages and grants, latest names, no text", () => {
    const from = (id: number, first: string, username?: string) => ({
      id,
      first_name: first,
      ...(username !== undefined && { username }),
    });
    const at = (
      chatId: number,
      sender: TgMessage["from"],
      date: number,
      title?: string,
    ): TgMessage => ({
      message_id: date,
      date,
      chat:
        chatId > 0
          ? { id: chatId, type: "private" }
          : { id: chatId, type: "supergroup", ...(title !== undefined && { title }) },
      from: sender,
      text: "secret",
    });
    const ignore = { action: "ignore", reason: "not-addressed" } as const;
    store.record(at(OWNER, from(OWNER, "Ada", "ada"), 10), { action: "forward", text: "secret" });
    store.record(at(GROUP, from(5, "Bo"), 20, "Old"), ignore);
    store.record(at(GROUP, from(5, "Bob", "bob"), 30, "Team"), ignore);
    store.record(at(5, from(5, "Bob", "bob"), 40), { action: "refuse" });
    store.grant({ id: 9, name: "Quiet", username: "quiet" }, "dm");
    store.grant({ id: 5 }, "group");

    const contacts = store.contacts(OWNER, "all", 10);
    expect(contacts).toEqual({
      users: [
        {
          id: 5,
          name: "Bob",
          username: "bob",
          access: { dm: false, group: true },
          privateMessages: 1,
          privateLastAt: 40_000,
          groupMessages: 2,
          groupLastAt: 30_000,
        },
        {
          id: OWNER,
          name: "Ada",
          username: "ada",
          owner: true,
          access: { dm: false, group: false },
          privateMessages: 1,
          privateLastAt: 10_000,
          groupMessages: 0,
        },
        {
          id: 9,
          name: "Quiet",
          username: "quiet",
          access: { dm: true, group: false },
          privateMessages: 0,
          groupMessages: 0,
        },
      ],
      groups: [{ id: GROUP, type: "supergroup", title: "Team", messages: 2, lastAt: 30_000 }],
      truncated: false,
    });
    expect(JSON.stringify(contacts)).not.toContain("secret");
    expect(store.contacts(OWNER, "users", 1)).toMatchObject({
      users: [{ id: 5 }],
      groups: [],
      truncated: true,
    });
    expect(store.contacts(OWNER, "groups", 5).users).toEqual([]);
  });

  it("stores media details, describes them in history and finds them for download", () => {
    const photo: TgMessage = {
      ...message(OWNER),
      message_id: 50,
      caption: "look",
      photo: [
        { file_id: "FILE", file_unique_id: "UNIQ", width: 640, height: 480, file_size: 2048 },
      ],
    };
    store.record(photo, { action: "forward", text: "look" });
    expect(store.mediaFor(OWNER, 50)).toEqual({
      kind: "photo",
      fileId: "FILE",
      fileUniqueId: "UNIQ",
      mime: "image/jpeg",
      size: 2048,
      width: 640,
      height: 480,
    });
    expect(store.mediaFor(OWNER, 51)).toBeUndefined();
    const [stored] = store.history({
      chatId: OWNER,
      range: { kind: "last", count: 1 },
      limit: 1,
    }).messages;
    expect(stored).toMatchObject({
      id: 50,
      text: "look",
      media: { kind: "photo", description: "[photo 640×480, 2 KB]", downloadable: true },
    });
    expect(JSON.stringify(stored)).not.toContain("FILE");

    // Pruning a message takes its media along.
    store.pruneBefore(Date.now() + 1000);
    expect(store.mediaFor(OWNER, 50)).toBeUndefined();
  });

  it("caches what custom emoji are and describes them in history", () => {
    expect(store.customEmoji(["1"]).size).toBe(0);
    store.saveCustomEmoji([{ id: "1", emoji: "😛", setName: "CreepyEmoji", format: "animated" }]);
    store.saveCustomEmoji([{ id: "2", format: "static" }]);
    expect(store.customEmoji(["1", "2", "3"])).toEqual(
      new Map([
        ["1", { id: "1", emoji: "😛", setName: "CreepyEmoji", format: "animated" }],
        ["2", { id: "2", format: "static" }],
      ]),
    );
    expect(store.describeReaction("custom:1")).toBe("😛 (custom, CreepyEmoji)");
    expect(store.describeReaction("custom:2")).toBe("? (custom)");
    expect(store.describeReaction("custom:3")).toBe("custom:3");
    expect(store.describeReaction("👍")).toBe("👍");

    store.record(message(OWNER, "a"), { action: "forward", text: "a" });
    store.setBotReaction(OWNER, 7, "custom:1", false);
    store.recordReaction({
      chatId: OWNER,
      messageId: 7,
      user: { id: OWNER, name: "Ada" },
      old: [],
      new: ["custom:1", "custom:3"],
      at: 1000,
    });
    const [shown] = store.history({
      chatId: OWNER,
      range: { kind: "last", count: 1 },
      limit: 1,
    }).messages;
    expect(shown?.botReaction).toBe("😛 (custom, CreepyEmoji)");
    expect(shown?.reactions?.map((r) => r.reaction)).toEqual([
      "😛 (custom, CreepyEmoji)",
      "custom:3",
    ]);
  });

  it("keeps a voice note's transcript, or the failure, and shows it in history", () => {
    const voice = (messageId: number): TgMessage => ({
      ...message(OWNER),
      message_id: messageId,
      voice: { file_id: "f", file_unique_id: "u", duration: 12, file_size: 4000 },
    });
    store.record(voice(50), { action: "forward", text: "" });
    store.record(voice(51), { action: "forward", text: "" });
    expect(store.saveTranscript(OWNER, 50, { ok: true, text: "привет" })).toBe(true);
    expect(store.saveTranscript(OWNER, 51, { ok: false, error: "exit 1" })).toBe(true);
    expect(store.saveTranscript(OWNER, 99, { ok: true, text: "x" })).toBe(false);

    expect(store.mediaFor(OWNER, 50)?.transcript).toEqual({ ok: true, text: "привет" });
    expect(store.mediaFor(OWNER, 51)?.transcript).toEqual({ ok: false, error: "exit 1" });
    const shown = store.history({ chatId: OWNER, range: { kind: "last", count: 5 }, limit: 5 });
    expect(shown.messages.map((m) => m.media?.description)).toEqual([
      "[voice message 0:12, transcribed] привет",
      "[voice message 0:12, transcription failed]",
    ]);
    expect(shown.messages[0]?.media).toMatchObject({ transcription: "ok", transcript: "привет" });
  });

  describe("ephemeral messages", () => {
    const BOT = { id: 900, is_bot: true, first_name: "Bot" };
    const ephemeral = (text: string, ephemeralId: number): TgMessage => ({
      ...message(GROUP, text),
      message_id: 0,
      ephemeral_message_id: ephemeralId,
      receiver_user: BOT,
    });

    it("keeps them apart by ephemeral id, never by their message id 0", () => {
      store.record(ephemeral("/status", 111), { action: "command", command: "status", args: "" });
      store.record(ephemeral("hello bot", 222), { action: "forward", text: "hello bot" }, 5_000);
      store.recordSent({
        chatId: GROUP,
        messageIds: [333],
        text: "only for Ada",
        by: "session s",
        ephemeralTo: OWNER,
      });
      store.recordSent({ chatId: GROUP, messageIds: [44], text: "for everyone", by: "session s" });

      const page = store.history({ chatId: GROUP, range: { kind: "last", count: 10 }, limit: 10 });
      expect(page.messages).toEqual([
        expect.objectContaining({
          id: 0,
          text: "/status",
          ephemeral: { id: 111, receiverId: 900 },
        }),
        expect.objectContaining({
          id: 0,
          text: "hello bot",
          delivered: true,
          ephemeral: { id: 222, receiverId: 900 },
        }),
        expect.objectContaining({
          id: 0,
          text: "only for Ada",
          fromBot: "session s",
          ephemeral: { id: 333, receiverId: OWNER },
        }),
        expect.objectContaining({ id: 44, text: "for everyone" }),
      ]);
      expect(page.messages[3]).not.toHaveProperty("ephemeral");
      expect(store.ephemeralReceivedAt(GROUP, 222)).toBe(5_000);
      // The bot's own ephemeral message is not one it received.
      expect(store.ephemeralReceivedAt(GROUP, 333)).toBeUndefined();
      expect(store.ephemeralReceivedAt(GROUP, 999)).toBeUndefined();
    });

    it("does not take a reply to an ephemeral message as a reply to message 0", () => {
      store.record(
        { ...ephemeral("answer", 555), reply_to_message: ephemeral("question", 444) },
        { action: "forward", text: "answer" },
      );
      const page = store.history({ chatId: GROUP, range: { kind: "last", count: 1 }, limit: 1 });
      expect(page.messages[0]).not.toHaveProperty("replyTo");
    });

    it("counts an ephemeral instruction as an instruction", () => {
      store.record(message(GROUP, "earlier"), { action: "forward", text: "earlier" });
      store.record(ephemeral("latest", 666), { action: "forward", text: "latest" });
      const page = store.history({
        chatId: GROUP,
        range: { kind: "since-instruction" },
        limit: 10,
      });
      expect(page.messages.map((m) => m.text)).toEqual(["latest"]);
    });
  });

  describe("topics", () => {
    const FORUM = -1001894224892;
    let nextId = 500;
    const inTopic = (
      thread: number,
      extra: Partial<TgMessage> = {},
      date = 1_700_000_000,
    ): TgMessage => ({
      message_id: nextId++,
      date,
      chat: { id: FORUM, type: "supergroup", title: "Team", is_forum: true },
      from: { id: OWNER, first_name: "Ada" },
      message_thread_id: thread,
      is_topic_message: true,
      ...extra,
    });
    const ignore = { action: "ignore", reason: "no-text" } as const;

    it("names topics from their service messages and follows renames, closing and reopening", () => {
      store.record(
        inTopic(42, { forum_topic_created: { name: "Release planning", icon_color: 7322096 } }),
        ignore,
      );
      store.record(inTopic(42, { text: "hi" }, 1_700_000_100), {
        action: "ignore",
        reason: "not-addressed",
      });
      store.record(inTopic(7, { text: "elsewhere" }), {
        action: "ignore",
        reason: "not-addressed",
      });
      expect(store.topicName(FORUM, 42)).toBe("Release planning");
      expect(store.topicName(FORUM, 7)).toBeUndefined();
      expect(store.topicName(FORUM, undefined)).toBeUndefined();

      store.record(inTopic(42, { forum_topic_edited: { name: "Releases" } }), ignore);
      store.record(inTopic(42, { forum_topic_closed: {} }), ignore);
      expect(store.topics(FORUM)).toEqual([
        {
          threadId: 42,
          name: "Releases",
          closed: true,
          iconColor: 7322096,
          lastActivity: 1_700_000_100_000,
        },
        { threadId: 7, closed: false, lastActivity: 1_700_000_000_000 },
      ]);
      store.record(
        inTopic(42, {
          forum_topic_reopened: {},
          forum_topic_edited: { icon_custom_emoji_id: "55" },
        }),
        ignore,
      );
      expect(store.topics(FORUM)[0]).toMatchObject({ closed: false, iconCustomEmojiId: "55" });
      store.record(inTopic(42, { forum_topic_edited: { icon_custom_emoji_id: "" } }), ignore);
      expect(store.topics(FORUM)[0]?.iconCustomEmojiId).toBeUndefined();
    });

    it("tracks the General topic's hidden state, and shows topic names in history", () => {
      store.record(
        {
          message_id: nextId++,
          date: 1_700_000_000,
          chat: { id: FORUM, type: "supergroup", title: "Team" },
          general_forum_topic_hidden: {},
        },
        ignore,
      );
      expect(store.topics(FORUM)).toEqual([
        { threadId: 1, name: "General", closed: false, hidden: true },
      ]);

      store.record(inTopic(9, { forum_topic_created: { name: "Bugs" } }), ignore);
      store.record(inTopic(9, { text: "crash on start" }), {
        action: "ignore",
        reason: "not-addressed",
      });
      const page = store.history({ chatId: FORUM, range: { kind: "last", count: 5 }, limit: 5 });
      expect(page.messages.at(-1)).toMatchObject({
        text: "crash on start",
        threadId: 9,
        topic: "Bugs",
      });
    });

    it("upgrades a schema 10 store, keeping the topics seen so far (unnamed)", () => {
      store.record(inTopic(33, { text: "old" }), { action: "ignore", reason: "not-addressed" });
      store.close();
      const db = new DatabaseSync(file);
      db.exec("DROP TABLE topics; PRAGMA user_version = 10;");
      db.close();

      store = MessageStore.open(file);
      expect(store.topics(FORUM)).toEqual([
        { threadId: 33, closed: false, lastActivity: 1_700_000_000_000 },
      ]);
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });

    it("upgrades a schema 16 store with widget types, interactive and owners", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec(`
        ALTER TABLE widgets DROP COLUMN widget_type;
        ALTER TABLE widgets DROP COLUMN interactive;
        ALTER TABLE widgets DROP COLUMN owner;
        INSERT INTO widgets (chat_id, message_id, layout_path, html, sent_at, subscribed,
                             created_by, created_at, updated_at)
        VALUES (${OWNER}, 900, '/tmp/My Dashboard.html', '<p>x</p>', 1, 0, 'session old', 1, 1);
        PRAGMA user_version = 16;
      `);
      db.close();
      store = MessageStore.open(file);
      expect(store.widgets.get(1)).toMatchObject({
        type: "My-Dashboard",
        interactive: true,
        stopped: true,
        owner: "session old",
        createdBy: "session old",
      });
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });
  });

  describe("buttons", () => {
    it("reads back an Approve button sent before GitHub moved into its extension", () => {
      const sha = "a".repeat(40);
      // Written as the core wrote them then: kind approve, the target in the label.
      const db = new DatabaseSync(file);
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO buttons (chat_id, position, kind, text, label, once, created_at)
           VALUES (?, 0, 'approve', 'Approve', ?, 0, 1000)`,
        )
        .run(OWNER, `approve:board:o/r#3@${sha}`);
      db.close();
      const id = Number(lastInsertRowid);
      store.attachButtons([id], 60, false);
      expect(store.pressedButton(`b:${id}`, OWNER, 60, false)?.approve).toEqual({
        repo: "o/r",
        pr: 3,
        app: "board",
        sha,
      });
    });

    it("keeps labels off Telegram's data and ties buttons to their message", () => {
      const { keyboard, ids } = store.createButtons(
        OWNER,
        [
          [
            { text: "Yes", label: "approve-deploy", toast: "OK" },
            { text: "Docs", url: "https://x.dev" },
          ],
        ],
        true,
        1000,
      );
      expect(keyboard.inline_keyboard[0]?.[0]).toEqual({
        text: "Yes",
        callback_data: `b:${ids[0]}`,
      });
      expect(keyboard.inline_keyboard[0]?.[1]).toEqual({ text: "Docs", url: "https://x.dev" });
      // Not sent yet: no message to press it under.
      expect(store.pressedButton(`b:${ids[0]}`, OWNER, 55, false)).toBeUndefined();

      store.attachButtons(ids, 55, false);
      const button = store.pressedButton(`b:${ids[0]}`, OWNER, 55, false);
      expect(button).toMatchObject({
        text: "Yes",
        label: "approve-deploy",
        toast: "OK",
        once: true,
      });
      // The wrong message, chat, kind or made-up data name no button.
      expect(store.pressedButton(`b:${ids[0]}`, OWNER, 56, false)).toBeUndefined();
      expect(store.pressedButton(`b:${ids[0]}`, GROUP, 55, false)).toBeUndefined();
      expect(store.pressedButton(`b:${ids[0]}`, OWNER, 55, true)).toBeUndefined();
      expect(store.pressedButton(`b:${ids[1]}`, OWNER, 55, false)).toBeUndefined();
      expect(store.pressedButton("approve-deploy", OWNER, 55, false)).toBeUndefined();

      store.recordPress(button as NonNullable<typeof button>, { id: 7, name: "Ann" }, true, 2000);
      store.recordPress(button as NonNullable<typeof button>, { id: 8 }, false, 3000);
      expect(store.buttonPresses(OWNER, 55)).toEqual([
        {
          text: "Yes",
          label: "approve-deploy",
          user: { id: 7, name: "Ann" },
          allowed: true,
          at: 2000,
        },
        { text: "Yes", label: "approve-deploy", user: { id: 8 }, allowed: false, at: 3000 },
      ]);
      expect(store.buttonsOn(OWNER, 55, false)).toEqual({ texts: ["Yes", "Docs"], removed: false });
      store.markButtonsRemoved(OWNER, 55, false);
      expect(store.pressedButton(`b:${ids[0]}`, OWNER, 55, false)?.removed).toBe(true);

      // Retention removes old buttons and presses.
      store.pruneBefore(5000);
      expect(store.buttonPresses(OWNER, 55)).toEqual([]);
      expect(store.buttonsOn(OWNER, 55, false)).toBeUndefined();
    });

    it("gives Telegram each button's icon and style, of any kind", () => {
      const { keyboard, ids } = store.createButtons(
        OWNER,
        [
          [
            { text: "Hit", label: "hit", icon: "5368324170671202286", style: "success" },
            { text: "Docs", url: "https://x.dev", style: "primary" },
            { text: "Code", copy: "abc", icon: "7" },
          ],
        ],
        false,
      );
      expect(keyboard.inline_keyboard[0]).toEqual([
        {
          text: "Hit",
          callback_data: `b:${ids[0]}`,
          icon_custom_emoji_id: "5368324170671202286",
          style: "success",
        },
        { text: "Docs", url: "https://x.dev", style: "primary" },
        { text: "Code", copy_text: { text: "abc" }, icon_custom_emoji_id: "7" },
      ]);
    });

    it("tells whose a code command's buttons under a message are, from its runs' newest", () => {
      const label = (command: string) => `\u0001cmd:${command}\u0001hit`;
      const attach = (messageId: number, command: string, starter?: number) =>
        store.attachButtons(
          store.createButtons(
            GROUP,
            [[{ text: "Hit", label: label(command) }]],
            false,
            Date.now(),
            "access",
            undefined,
            starter,
          ).ids,
          messageId,
          false,
        );
      attach(10, "duel", 7);
      attach(10, "duel", 8);
      store.markButtonsRemoved(GROUP, 10, false);
      expect(store.codeButtonsStarter(GROUP, 10, "duel")).toBe(8);
      // Another command's, or buttons no run sent (no person recorded), or none at all.
      attach(11, "quiz", 7);
      attach(12, "duel");
      expect(store.codeButtonsStarter(GROUP, 11, "duel")).toBeUndefined();
      expect(store.codeButtonsStarter(GROUP, 12, "duel")).toBeUndefined();
      expect(store.codeButtonsStarter(GROUP, 13, "duel")).toBeUndefined();
      expect(store.codeButtonsStarter(OWNER, 10, "duel")).toBeUndefined();
    });

    it("forgets buttons whose message was never sent", () => {
      const { ids } = store.createButtons(OWNER, [[{ text: "A" }]], false);
      store.discardButtons(ids);
      store.attachButtons(ids, 9, false);
      expect(store.buttonsOn(OWNER, 9, false)).toBeUndefined();
    });

    it("upgrades a schema 11 store with the buttons tables", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec("DROP TABLE buttons; DROP TABLE button_presses; PRAGMA user_version = 11;");
      db.close();
      store = MessageStore.open(file);
      const { ids } = store.createButtons(OWNER, [[{ text: "A" }]], false);
      expect(ids).toHaveLength(1);
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });

    it("upgrades a schema 16 store with widget types, interactive and owners", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec(`
        ALTER TABLE widgets DROP COLUMN widget_type;
        ALTER TABLE widgets DROP COLUMN interactive;
        ALTER TABLE widgets DROP COLUMN owner;
        INSERT INTO widgets (chat_id, message_id, layout_path, html, sent_at, subscribed,
                             created_by, created_at, updated_at)
        VALUES (${OWNER}, 900, '/tmp/My Dashboard.html', '<p>x</p>', 1, 0, 'session old', 1, 1);
        PRAGMA user_version = 16;
      `);
      db.close();
      store = MessageStore.open(file);
      expect(store.widgets.get(1)).toMatchObject({
        type: "My-Dashboard",
        interactive: true,
        stopped: true,
        owner: "session old",
        createdBy: "session old",
      });
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });
  });

  describe("admin state", () => {
    it("keeps the bot's membership, member events, watches and admin actions", () => {
      store.admin.setMembership({
        chatId: GROUP,
        chatType: "supergroup",
        title: "Team",
        status: "administrator",
        rights: ["can_pin_messages"],
        byId: OWNER,
        updatedAt: 1000,
      });
      expect(store.admin.membership(GROUP)).toMatchObject({ status: "administrator", byId: OWNER });
      store.admin.setMembership({
        chatId: GROUP,
        chatType: "supergroup",
        status: "left",
        rights: [],
        updatedAt: 2000,
      });
      expect(store.admin.memberships()).toEqual([]);
      expect(store.admin.membership(GROUP)?.title).toBe("Team");

      store.admin.recordMemberEvent(GROUP, {
        kind: "change",
        user: { id: 7, name: "Ann" },
        oldStatus: "left",
        status: "member",
        at: 10,
      });
      store.admin.recordMemberEvent(GROUP, { kind: "join-request", user: { id: 8 }, at: 20 });
      expect(store.admin.memberEvents(GROUP, 5).map((e) => e.kind)).toEqual([
        "join-request",
        "change",
      ]);
      expect(store.admin.watchesMembers(GROUP)).toBe(false);
      store.admin.watchMembers(GROUP);
      expect(store.admin.watchesMembers(GROUP)).toBe(true);
      expect(store.admin.unwatchMembers(GROUP)).toBe(true);

      const id = store.admin.recordAction(
        GROUP,
        { kind: "unpin-all" },
        "unpin all",
        "session x",
        "pending",
      );
      expect(store.admin.pendingActions().map((a) => a.id)).toEqual([id]);
      expect(store.admin.claimPending(id)).toBe(true);
      expect(store.admin.claimPending(id)).toBe(false);
      expect(store.admin.finishAction(id, "done")).toBe(true);
      expect(store.admin.finishAction(id, "expired")).toBe(false);
      expect(store.admin.action(id)?.status).toBe("done");
    });

    it("upgrades a schema 12 store with the admin tables", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec(
        "DROP TABLE bot_membership; DROP TABLE member_events; DROP TABLE member_watches; DROP TABLE admin_actions; PRAGMA user_version = 12;",
      );
      db.close();
      store = MessageStore.open(file);
      store.admin.watchMembers(GROUP);
      expect(store.admin.watchesMembers(GROUP)).toBe(true);
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });

    it("upgrades a schema 16 store with widget types, interactive and owners", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec(`
        ALTER TABLE widgets DROP COLUMN widget_type;
        ALTER TABLE widgets DROP COLUMN interactive;
        ALTER TABLE widgets DROP COLUMN owner;
        INSERT INTO widgets (chat_id, message_id, layout_path, html, sent_at, subscribed,
                             created_by, created_at, updated_at)
        VALUES (${OWNER}, 900, '/tmp/My Dashboard.html', '<p>x</p>', 1, 0, 'session old', 1, 1);
        PRAGMA user_version = 16;
      `);
      db.close();
      store = MessageStore.open(file);
      expect(store.widgets.get(1)).toMatchObject({
        type: "My-Dashboard",
        interactive: true,
        stopped: true,
        owner: "session old",
        createdBy: "session old",
      });
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });
  });

  describe("the bot's own messages", () => {
    it("finds only the bot's own messages, records edits and deletes, and keeps the old text", () => {
      store.recordSent({ chatId: OWNER, messageIds: [70], text: "working", by: "session a" });
      store.recordSent({
        chatId: GROUP,
        messageIds: [9001],
        text: "private",
        by: "session a",
        ephemeralTo: OWNER,
      });
      store.record(message(OWNER, "incoming"), { action: "forward", text: "incoming" });

      const own = store.ownMessage(OWNER, { messageId: 70 });
      expect(own).toMatchObject({ chatId: OWNER, messageId: 70, text: "working", deleted: false });
      expect(store.ownMessage(GROUP, { ephemeralId: 9001 })).toMatchObject({
        messageId: 0,
        ephemeralId: 9001,
        receiverId: OWNER,
      });
      // An incoming message (id 7) is not the bot's; nor is message id 0.
      expect(store.ownMessage(OWNER, { messageId: 7 })).toBeUndefined();
      expect(store.ownMessage(GROUP, { messageId: 0 })).toBeUndefined();

      store.recordEdit(own as NonNullable<typeof own>, "done", "session a", 5000);
      expect(store.ownMessage(OWNER, { messageId: 70 })?.text).toBe("done");
      expect(store.editsOf((own as NonNullable<typeof own>).row)).toEqual([
        { at: 5000, by: "session a", oldText: "working", newText: "done" },
      ]);
      store.markDeleted([(own as NonNullable<typeof own>).row]);
      expect(store.ownMessage(OWNER, { messageId: 70 })?.deleted).toBe(true);
    });

    it("upgrades a schema 13 store with edit and delete tracking", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec(
        "DROP TABLE message_edits; ALTER TABLE messages DROP COLUMN edited_at; ALTER TABLE messages DROP COLUMN deleted_at; ALTER TABLE buttons DROP COLUMN private_reply; PRAGMA user_version = 13;",
      );
      db.close();
      store = MessageStore.open(file);
      store.recordSent({ chatId: OWNER, messageIds: [71], text: "a", by: "switchboard" });
      const own = store.ownMessage(OWNER, { messageId: 71 });
      store.recordEdit(own as NonNullable<typeof own>, "b", "switchboard");
      const { ids } = store.createButtons(OWNER, [[{ text: "A", reply: "hi" }]], false);
      store.attachButtons(ids, 71, false);
      const data = `b:${ids[0]}`;
      expect(store.pressedButton(data, OWNER, 71, false)?.privateReply).toBe("hi");
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });

    it("upgrades a schema 16 store with widget types, interactive and owners", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec(`
        ALTER TABLE widgets DROP COLUMN widget_type;
        ALTER TABLE widgets DROP COLUMN interactive;
        ALTER TABLE widgets DROP COLUMN owner;
        INSERT INTO widgets (chat_id, message_id, layout_path, html, sent_at, subscribed,
                             created_by, created_at, updated_at)
        VALUES (${OWNER}, 900, '/tmp/My Dashboard.html', '<p>x</p>', 1, 0, 'session old', 1, 1);
        PRAGMA user_version = 16;
      `);
      db.close();
      store = MessageStore.open(file);
      expect(store.widgets.get(1)).toMatchObject({
        type: "My-Dashboard",
        interactive: true,
        stopped: true,
        owner: "session old",
        createdBy: "session old",
      });
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });
  });

  describe("widgets", () => {
    const base = {
      chatId: OWNER,
      messageId: 900,
      layoutPath: "/w.html",
      html: "<p>x</p>",
      publicData: "",
      chatData: "",
      type: "w",
      interactive: true,
      createdBy: "session a",
      createdAt: 1000,
      updatedAt: 1000,
      sentAt: 1000,
    };

    it("keeps widgets with their data, moves them on resend and forgets removed ones", () => {
      const id = store.widgets.add({ ...base, height: 120 });
      store.widgets.setData(id, { publicData: '{"n":1}' }, 2000);
      expect(store.widgets.get(id)).toMatchObject({
        publicData: '{"n":1}',
        publicBytes: 7,
        height: 120,
      });
      store.widgets.moveTo(id, 901, 3000);
      expect(store.widgets.byMessage(OWNER, 901)?.id).toBe(id);
      expect(store.widgets.byMessage(OWNER, 900)).toBeUndefined();
      store.widgets.setStopped(id, true);
      expect(store.widgets.get(id)?.stopped).toBe(true);
      store.widgets.setOwner(id, "session b");
      expect(store.widgets.get(id)).toMatchObject({ owner: "session b", createdBy: "session a" });
      const other = store.widgets.add({ ...base, messageId: 950 });
      store.widgets.remove(id, 4000);
      expect(store.widgets.list().map((w) => w.id)).toEqual([other]);
    });

    it("upgrades a schema 14 store with the widgets table", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec("DROP TABLE widgets; PRAGMA user_version = 14;");
      db.close();
      store = MessageStore.open(file);
      expect(store.widgets.add(base)).toBe(1);
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });

    it("upgrades a schema 16 store with widget types, interactive and owners", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec(`
        ALTER TABLE widgets DROP COLUMN widget_type;
        ALTER TABLE widgets DROP COLUMN interactive;
        ALTER TABLE widgets DROP COLUMN owner;
        INSERT INTO widgets (chat_id, message_id, layout_path, html, sent_at, subscribed,
                             created_by, created_at, updated_at)
        VALUES (${OWNER}, 900, '/tmp/My Dashboard.html', '<p>x</p>', 1, 0, 'session old', 1, 1);
        PRAGMA user_version = 16;
      `);
      db.close();
      store = MessageStore.open(file);
      expect(store.widgets.get(1)).toMatchObject({
        type: "My-Dashboard",
        interactive: true,
        stopped: true,
        owner: "session old",
        createdBy: "session old",
      });
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });
  });

  it("upgrades a schema 9 store by adding the ephemeral columns", async () => {
    store.record(message(GROUP, "before"), { action: "ignore", reason: "not-addressed" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec(
      "ALTER TABLE messages DROP COLUMN ephemeral_id; ALTER TABLE messages DROP COLUMN receiver_id; PRAGMA user_version = 9;",
    );
    db.close();

    store = MessageStore.open(file);
    store.recordSent({
      chatId: GROUP,
      messageIds: [12],
      text: "psst",
      by: "switchboard",
      ephemeralTo: OWNER,
    });
    const page = store.history({ chatId: GROUP, range: { kind: "last", count: 5 }, limit: 5 });
    expect(page.messages.map((m) => [m.text, m.ephemeral])).toEqual([
      ["before", undefined],
      ["psst", { id: 12, receiverId: OWNER }],
    ]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 83 store: its grants have no app-level access", async () => {
    store.grant({ id: 5, name: "Bea" }, "dm", 100);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE access DROP COLUMN app; PRAGMA user_version = 83;");
    db.close();

    store = MessageStore.open(file);
    expect(store.standingOf(5, OWNER)).toBe("dm");
    expect(store.grants()).toEqual([
      { userId: 5, name: "Bea", dm: true, group: false, updatedAt: 100 },
    ]);
    store.grant({ id: 6 }, "app", 200);
    expect(store.standingOf(6, OWNER)).toBe("app");
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 84 store: apps' storage is dropped, not copied", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE IF NOT EXISTS app_storage (
        app TEXT NOT NULL, ns TEXT NOT NULL, scope_key TEXT NOT NULL, key TEXT NOT NULL,
        value TEXT NOT NULL, bytes INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (app, ns, scope_key, key)
      );
      INSERT INTO app_storage VALUES ('votes', 'tally', '', 'a', '3', 4, 100);
      PRAGMA user_version = 84;
    `);
    db.close();

    store = MessageStore.open(file);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(
      check.prepare("SELECT name FROM sqlite_master WHERE name = 'app_storage'").all(),
    ).toEqual([]);
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 8 store by adding the replied poll option", async () => {
    store.record(message(GROUP, "before"), { action: "ignore", reason: "not-addressed" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE messages DROP COLUMN reply_to_option; PRAGMA user_version = 8;");
    db.close();

    store = MessageStore.open(file);
    store.record(
      {
        ...message(GROUP, "about this option"),
        message_id: 20,
        reply_to_message: { ...message(GROUP), message_id: 15 },
        reply_to_poll_option_id: "opt-b",
      },
      { action: "ignore", reason: "not-addressed" },
    );
    expect(store.optionReplies(GROUP, 15)).toEqual([
      expect.objectContaining({ persistentId: "opt-b", messageId: 20, text: "about this option" }),
    ]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 7 store by adding transcript columns", async () => {
    store.record(
      {
        ...message(OWNER),
        message_id: 60,
        voice: { file_id: "f", file_unique_id: "u", duration: 3 },
      },
      { action: "forward", text: "" },
    );
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`ALTER TABLE media DROP COLUMN transcript; ALTER TABLE media DROP COLUMN transcript_status;
      ALTER TABLE media DROP COLUMN transcribed_at; PRAGMA user_version = 7;`);
    db.close();
    store = MessageStore.open(file);
    expect(store.mediaFor(OWNER, 60)?.transcript).toBeUndefined();
    store.saveTranscript(OWNER, 60, { ok: true, text: "kept" });
    expect(store.mediaFor(OWNER, 60)?.transcript).toEqual({ ok: true, text: "kept" });
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 6 store by adding the custom emoji cache", async () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE custom_emoji; PRAGMA user_version = 6;");
    db.close();
    store = MessageStore.open(file);
    store.saveCustomEmoji([{ id: "9", emoji: "🔥", format: "video" }]);
    expect(store.customEmoji(["9"]).get("9")?.emoji).toBe("🔥");
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 4 store, taking stored forwards as read", async () => {
    store.record(
      {
        ...message(OWNER, "old forward"),
        forward_origin: { type: "hidden_user", sender_user_name: "B" },
      },
      { action: "collect" },
      5_000,
    );
    store.close();
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE messages DROP COLUMN read_at; PRAGMA user_version = 4;");
    db.close();

    store = MessageStore.open(file);
    expect(store.unreadCount(OWNER)).toBe(0);
    store.record(
      {
        ...message(OWNER, "new forward"),
        message_id: 12,
        forward_origin: { type: "hidden_user", sender_user_name: "B" },
      },
      { action: "collect" },
    );
    expect(store.unreadCount(OWNER)).toBe(1);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 3 store (with polls) by adding the media table", async () => {
    store.polls.insert({
      id: "p1",
      chatId: OWNER,
      messageId: 5,
      question: "Ship?",
      type: "regular",
      anonymous: false,
      multipleAnswers: false,
      options: [
        { index: 0, text: "yes", votes: 0 },
        { index: 1, text: "no", votes: 0 },
      ],
      createdAt: 1000,
      notifyVotes: false,
    });
    store.polls.recordVote("p1", { id: 2, name: "Bo" }, true, [0], 1100);
    store.close();
    // Make it a schema 3 store: no media table yet.
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE media; PRAGMA user_version = 3;");
    db.close();

    store = MessageStore.open(file);
    expect(store.polls.currentVoters("p1")).toBe(1);
    store.record(
      {
        ...message(OWNER),
        message_id: 11,
        document: { file_id: "D", file_unique_id: "E", file_name: "a.pdf" },
      },
      { action: "forward", text: "" },
    );
    expect(store.mediaFor(OWNER, 11)).toMatchObject({ kind: "document", fileName: "a.pdf" });
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
    store = MessageStore.open(file);
  });

  it("upgrades a schema 2 store through polls (3) to media (4)", async () => {
    store.close();
    const old = path.join(dir, "v2.sqlite");
    const db = new DatabaseSync(old);
    db.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, received_at INTEGER NOT NULL,
      sent_at INTEGER NOT NULL, chat_id INTEGER NOT NULL, chat_type TEXT NOT NULL, chat_title TEXT,
      message_id INTEGER NOT NULL, sender_id INTEGER, sender_username TEXT, sender_name TEXT,
      text TEXT, action TEXT NOT NULL, reason TEXT, thread_id INTEGER, forward_from TEXT,
      reply_to INTEGER);
      INSERT INTO messages VALUES (1, 1, 1000, 1, 'private', NULL, 9, 1, NULL, 'Ada', 'kept',
        'forward', NULL, NULL, NULL, NULL);
      PRAGMA user_version = 2;`);
    db.close();
    store = MessageStore.open(old);
    store.record(
      {
        ...message(OWNER),
        message_id: 10,
        voice: { file_id: "V", file_unique_id: "W", duration: 3 },
      },
      { action: "forward", text: "" },
    );
    expect(
      store
        .history({ chatId: OWNER, range: { kind: "last", count: 5 }, limit: 5 })
        .messages.map((m) => m.media?.description ?? m.text),
    ).toEqual(["kept", "[voice message 0:03]"]);
    // The polls step ran on the way.
    expect(store.polls.list()).toEqual([]);
  });

  it("upgrades a schema 1 store in place", async () => {
    store.close();
    const old = path.join(dir, "old.sqlite");
    const db = new DatabaseSync(old);
    db.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, received_at INTEGER NOT NULL,
      sent_at INTEGER NOT NULL, chat_id INTEGER NOT NULL, chat_type TEXT NOT NULL, chat_title TEXT,
      message_id INTEGER NOT NULL, sender_id INTEGER, sender_username TEXT, sender_name TEXT,
      text TEXT, action TEXT NOT NULL, reason TEXT);
      INSERT INTO messages VALUES (1, 1, 1000, 1, 'private', NULL, 9, 1, NULL, 'Ada', 'kept', 'forward', NULL);
      PRAGMA user_version = 1;`);
    db.close();
    store = MessageStore.open(old);
    store.record(message(OWNER, "new"), { action: "forward", text: "new" });
    expect(
      texts(store.history({ chatId: OWNER, range: { kind: "last", count: 5 }, limit: 5 })),
    ).toEqual(["kept", "new"]);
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

  it("allows replies to groups the bot is a member of, whoever added it", () => {
    const status = (value: string, updatedAt: number) =>
      store.admin.setMembership({
        chatId: GROUP,
        chatType: "group",
        status: value,
        rights: [],
        byId: 77, // someone without access: who added the bot doesn't matter
        updatedAt,
      });
    expect(store.canReplyTo(GROUP, OWNER)).toBe(false); // never seen
    status("member", 1000);
    expect(store.canReplyTo(GROUP, OWNER)).toBe(true);
    status("administrator", 2000);
    expect(store.canReplyTo(GROUP, OWNER)).toBe(true);
    status("left", 3000);
    expect(store.canReplyTo(GROUP, OWNER)).toBe(false);
    status("member", 4000);
    status("kicked", 5000);
    expect(store.canReplyTo(GROUP, OWNER)).toBe(false);
    expect(store.isGroupMember(OWNER)).toBe(false);
  });

  it("lists groups heard from that have no membership record", () => {
    expect(store.groupsWithoutMembership()).toEqual([]);
    store.record(message(GROUP, "chatter"), { action: "ignore", reason: "from-bot" });
    store.record(message(-100999, "more"), { action: "ignore", reason: "not-addressed" });
    store.record(message(OWNER, "dm"), { action: "forward", text: "dm" });
    expect(store.groupsWithoutMembership().sort()).toEqual([GROUP, -100999].sort());
    store.admin.setMembership({
      chatId: GROUP,
      chatType: "group",
      status: "left",
      rights: [],
      updatedAt: 1,
    });
    expect(store.groupsWithoutMembership()).toEqual([-100999]);
  });

  it("starts with no grants: only the owner has access", () => {
    expect(store.grants()).toEqual([]);
    expect(store.access(OWNER)).toEqual({
      ownerId: OWNER,
      dmUsers: new Set(),
      groupUsers: new Set(),
      peerBots: new Set(),
    });
  });

  it("keeps peer bots apart from access grants", () => {
    store.grantPeer({ id: 70, name: "Other", username: "other_bot" }, 100);
    store.grantPeer({ id: 70 }, 200);
    expect(store.peers()).toEqual([
      { botId: 70, name: "Other", username: "other_bot", updatedAt: 200 },
    ]);
    expect(store.isPeer(70)).toBe(true);
    expect(store.access(OWNER).peerBots).toEqual(new Set([70]));
    // A peer has no access: nothing that access allows (buttons, keep, pins) opens to it.
    expect(store.accessOf(70, OWNER)).toBe("none");
    expect(store.access(OWNER).groupUsers).toEqual(new Set());
    expect(store.revokePeer(70)).toBe(true);
    expect(store.revokePeer(70)).toBe(false);
    expect(store.isPeer(70)).toBe(false);
  });

  it("finds a sender by @username, case ignored", () => {
    expect(store.senderByUsername("@Other_Bot")).toBeUndefined();
    store.record(
      {
        message_id: 1,
        date: 1,
        chat: { id: GROUP, type: "supergroup", title: "Team" },
        from: { id: 70, is_bot: true, first_name: "Other", username: "other_bot" },
        text: "hi",
      },
      { action: "ignore", reason: "from-bot" },
    );
    expect(store.senderByUsername("@Other_Bot")).toEqual({
      id: 70,
      name: "Other",
      username: "other_bot",
    });
  });

  it("upgrades a schema 20 store with the peers table", () => {
    store.grant({ id: 5 }, "dm");
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE peers; PRAGMA user_version = 20;");
    db.close();
    store = MessageStore.open(file);
    expect(store.peers()).toEqual([]);
    expect(store.access(OWNER).dmUsers).toEqual(new Set([5]));
    store.grantPeer({ id: 70 });
    expect(store.isPeer(70)).toBe(true);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 21 store with the managed bots table", () => {
    store.grantPeer({ id: 70 });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE managed_bots; PRAGMA user_version = 21;");
    db.close();
    store = MessageStore.open(file);
    expect(store.managedBots()).toEqual([]);
    expect(store.isPeer(70)).toBe(true);
    store.recordManagedBot({ botId: 80, username: "new_bot", createdBy: OWNER }, 100);
    store.recordManagedBot({ botId: 80, name: "New" }, 200);
    expect(store.managedBots()).toEqual([
      {
        botId: 80,
        username: "new_bot",
        name: "New",
        createdBy: OWNER,
        createdAt: 100,
        updatedAt: 200,
      },
    ]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 22 store with the access requests table", () => {
    store.recordManagedBot({ botId: 80, username: "new_bot", createdBy: OWNER }, 100);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE access_requests; PRAGMA user_version = 22;");
    db.close();
    store = MessageStore.open(file);
    expect(store.managedBots()).toHaveLength(1);
    expect(store.accessRequest(5)).toBeUndefined();
    store.noteAccessAttempt({ user: { id: 5 }, chatId: 5, chatType: "private", at: 1 });
    expect(store.accessRequest(5)?.count).toBe(1);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 23 store with the welcome tables", () => {
    store.noteAccessAttempt({ user: { id: 5 }, chatId: 5, chatType: "private", at: 1 });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE welcomes; DROP TABLE welcome_messages; PRAGMA user_version = 23;");
    db.close();
    store = MessageStore.open(file);
    expect(store.accessRequest(5)?.count).toBe(1);
    expect(store.welcome.welcomedBefore(-100, 5)).toBe(0);
    store.welcome.noteWelcomed(-100, 5, 10);
    expect(store.welcome.welcomedBefore(-100, 5)).toBe(1);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("counts welcomes and keeps welcome messages to delete until they are due", () => {
    store.welcome.noteWelcomed(-100, 5, 10);
    store.welcome.noteWelcomed(-100, 5, 20);
    expect(store.welcome.welcomedBefore(-100, 5)).toBe(2);
    expect(store.welcome.welcomedBefore(-200, 5)).toBe(0);
    store.welcome.scheduleDelete(-100, 7, 500);
    store.welcome.scheduleDelete(-100, 8, 300);
    expect(store.welcome.nextDelete()).toBe(300);
    expect(store.welcome.dueDeletes(400)).toEqual([{ chatId: -100, messageId: 8, deleteAt: 300 }]);
    store.welcome.dropDelete(-100, 8);
    expect(store.welcome.nextDelete()).toBe(500);
    expect(store.welcome.dueDeletes(400)).toEqual([]);
  });

  it("tells whether member events show someone in a group before", () => {
    const user = { id: 5, name: "Eve" };
    store.admin.recordMemberEvent(-100, {
      kind: "change",
      user,
      oldStatus: "left",
      status: "member",
      at: 100,
    });
    store.admin.recordMemberEvent(-100, {
      kind: "change",
      user,
      oldStatus: "member",
      status: "left",
      at: 200,
    });
    expect(store.admin.wasMemberBefore(-100, 5, 100)).toBe(false);
    expect(store.admin.wasMemberBefore(-100, 5, 300)).toBe(true);
    expect(store.admin.wasMemberBefore(-200, 5, 300)).toBe(false);
  });

  it("upgrades a schema 27 store with join sources on member events", () => {
    store.admin.recordMemberEvent(-100, {
      kind: "change",
      user: { id: 5 },
      oldStatus: "left",
      status: "member",
      at: 100,
    });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE member_events DROP COLUMN source; PRAGMA user_version = 27;");
    db.close();
    store = MessageStore.open(file);
    store.admin.recordMemberEvent(-100, {
      kind: "change",
      user: { id: 6 },
      oldStatus: "left",
      status: "member",
      source: { kind: "added", by: { id: 7, username: "ann" }, ownerInvited: false },
      at: 200,
    });
    expect(store.admin.memberEvents(-100, 5).map((e) => [e.user.id, e.source?.kind])).toEqual([
      [6, "added"],
      [5, undefined],
    ]);
    expect(store.admin.memberEvents(-100, 5, true).map((e) => e.user.id)).toEqual([6]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 28 store with the guard's join requests", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE join_requests; PRAGMA user_version = 28;");
    db.close();
    store = MessageStore.open(file);
    store.guard.requested({
      chatId: -100,
      userId: 5,
      username: "eve",
      name: "Eve",
      chatTitle: "Group",
      requestedAt: 100,
      query: true,
    });
    expect(store.guard.get(-100, 5)).toEqual({
      chatId: -100,
      userId: 5,
      username: "eve",
      name: "Eve",
      chatTitle: "Group",
      requestedAt: 100,
      query: true,
      status: "pending",
    });
    store.guard.decided(-100, 5, {
      decision: "queue",
      by: "fallback",
      reason: "no session",
      at: 200,
      status: "queued",
    });
    store.guard.setOwnerMessage(-100, 5, 42);
    expect(store.guard.get(-100, 5)).toMatchObject({
      decision: "queue",
      decidedBy: "fallback",
      reason: "no session",
      decidedAt: 200,
      status: "queued",
      ownerMessageId: 42,
    });
    expect(store.guard.queuedCount(-100)).toBe(1);
    expect(store.guard.recent(-100).map((r) => r.userId)).toEqual([5]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 29 store with owner-only buttons", () => {
    // Buttons and a press from before: they count for anyone with access.
    const before = store.createButtons(-100, [[{ text: "Old", label: "old" }]], false, 50);
    store.attachButtons(before.ids, 7, false);
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      ALTER TABLE buttons DROP COLUMN who;
      ALTER TABLE button_presses DROP COLUMN refused;
      PRAGMA user_version = 29;
    `);
    db.close();
    store = MessageStore.open(file);
    expect(store.pressedButton(`b:${before.ids[0]}`, -100, 7, false)?.ownerOnly).toBe(false);
    const created = store.createButtons(
      -100,
      [
        [
          { text: "Go", label: "go" },
          { text: "Look", label: "look", who: "access" },
        ],
      ],
      false,
      100,
      "owner",
    );
    store.attachButtons(created.ids, 8, false);
    const go = store.pressedButton(`b:${created.ids[0]}`, -100, 8, false);
    const look = store.pressedButton(`b:${created.ids[1]}`, -100, 8, false);
    expect(go?.ownerOnly).toBe(true);
    expect(look?.ownerOnly).toBe(false);
    if (go === undefined) {
      throw new Error("no button");
    }
    store.recordPress(go, { id: 5, name: "Eve" }, true, 200, "owner-only");
    store.recordPress(go, { id: 1, name: "Owner" }, true, 300);
    expect(store.buttonPresses(-100, 8)).toEqual([
      {
        text: "Go",
        label: "go",
        user: { id: 5, name: "Eve" },
        allowed: true,
        refused: "owner-only",
        at: 200,
      },
      { text: "Go", label: "go", user: { id: 1, name: "Owner" }, allowed: true, at: 300 },
    ]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("counts a stranger's attempts in one access request, and drops or denies it", () => {
    const first = store.noteAccessAttempt({
      user: { id: 5, name: "Eve", username: "eve" },
      chatId: 5,
      chatType: "private",
      messageId: 10,
      at: 100,
    });
    expect(first).toEqual({
      userId: 5,
      name: "Eve",
      username: "eve",
      status: "pending",
      count: 1,
      firstAt: 100,
      lastAt: 100,
      lastChatId: 5,
      lastChatType: "private",
      lastMessageId: 10,
    });
    store.setAccessRequestMessage(5, 77);
    const second = store.noteAccessAttempt({
      user: { id: 5 },
      chatId: -100,
      chatType: "supergroup",
      chatTitle: "Group",
      threadId: 3,
      at: 200,
    });
    expect(second).toMatchObject({
      name: "Eve",
      count: 2,
      firstAt: 100,
      lastAt: 200,
      lastChatId: -100,
      lastChatTitle: "Group",
      lastThreadId: 3,
      ownerMessageId: 77,
    });
    expect(second.lastMessageId).toBeUndefined();
    expect(store.denyAccessRequest(5, 300)).toBe(true);
    expect(store.accessRequest(5)).toMatchObject({ status: "denied", decidedAt: 300 });
    // Attempts after a denial still count, and stay denied.
    expect(
      store.noteAccessAttempt({ user: { id: 5 }, chatId: 5, chatType: "private", at: 400 }),
    ).toMatchObject({ status: "denied", count: 3 });
    expect(store.dropAccessRequest(5)).toBe(true);
    expect(store.accessRequest(5)).toBeUndefined();
    expect(store.dropAccessRequest(5)).toBe(false);
  });

  it("tells a user's access: owner, DM, group, both or none", () => {
    expect(store.accessOf(OWNER, OWNER)).toBe("owner");
    expect(store.accessOf(2, OWNER)).toBe("none");
    store.grant({ id: 2 }, "dm");
    expect(store.accessOf(2, OWNER)).toBe("dm");
    store.grant({ id: 2 }, "group");
    expect(store.accessOf(2, OWNER)).toBe("both");
    store.revoke(2, "dm");
    expect(store.accessOf(2, OWNER)).toBe("group");
    store.revoke(2);
    expect(store.accessOf(2, OWNER)).toBe("none");
  });

  it("keeps app-level access apart from everything that goes by access", () => {
    store.grant({ id: 8, name: "Gus" }, "app", 100);
    // A stranger to routing, delegation, knowledge and the rest...
    expect(store.accessOf(8, OWNER)).toBe("none");
    expect(store.access(OWNER).dmUsers.has(8)).toBe(false);
    expect(store.access(OWNER).groupUsers.has(8)).toBe(false);
    // ...but the apps see the standing, and the owner sees the grant.
    expect(store.standingOf(8, OWNER)).toBe("app");
    expect(store.grants()).toEqual([
      { userId: 8, name: "Gus", dm: false, group: false, app: true, updatedAt: 100 },
    ]);
    // More access wins the standing; the app-level grant stays under it.
    store.grant({ id: 8 }, "group", 200);
    expect(store.standingOf(8, OWNER)).toBe("group");
    expect(store.accessOf(8, OWNER)).toBe("group");
    expect(store.revoke(8, "group")).toBe(true);
    expect(store.standingOf(8, OWNER)).toBe("app");
    // A revoke without a scope takes app-level access too.
    expect(store.revoke(8)).toBe(true);
    expect(store.standingOf(8, OWNER)).toBe("none");
    expect(store.grants()).toEqual([]);
    // The owner and creators.
    expect(store.standingOf(OWNER, OWNER)).toBe("owner");
    store.setConfiguredAccess([{ id: 9, name: "Cy" }]);
    expect(store.standingOf(9, OWNER)).toBe("creator");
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
      peerBots: new Set(),
    });

    expect(store.revoke(5, "dm")).toBe(true);
    expect(store.revoke(5, "dm")).toBe(false);
    expect(store.access(OWNER).dmUsers).toEqual(new Set());
    expect(store.access(OWNER).groupUsers).toEqual(new Set([5, 6]));

    expect(store.revoke(6)).toBe(true);
    expect(store.revoke(99)).toBe(false);
    expect(store.grants().map((g) => g.userId)).toEqual([5]);
  });

  it("counts people the config gives access, without writing grants for them", () => {
    store.grant({ id: 6, name: "Cy", username: "cy" }, "group", 300);
    store.setConfiguredAccess(
      [
        { id: 6, name: "Cyrus" },
        { id: 7, name: "Dee" },
      ],
      400,
    );
    expect(store.grants()).toEqual([
      {
        userId: 6,
        name: "Cy",
        username: "cy",
        dm: true,
        group: true,
        updatedAt: 300,
        creator: true,
      },
      { userId: 7, name: "Dee", dm: true, group: true, updatedAt: 400, creator: true },
    ]);
    expect(store.accessOf(7, OWNER)).toBe("both");
    expect(store.access(OWNER).dmUsers).toEqual(new Set([6, 7]));
    expect(store.hasConfiguredAccess(7)).toBe(true);

    store.setConfiguredAccess([]);
    expect(store.accessOf(7, OWNER)).toBe("none");
    expect(store.grants()).toEqual([
      { userId: 6, name: "Cy", username: "cy", dm: false, group: true, updatedAt: 300 },
    ]);
  });

  describe("the bot's own messages and reactions", () => {
    it("records sent messages as the bot's, outside contacts and instruction ranges", () => {
      store.record(message(OWNER, "do it"), { action: "forward", text: "do it" }, 1_000);
      store.recordSent(
        { chatId: OWNER, messageIds: [20, 21], text: "a long answer", by: "session a" },
        // History shows messages by send time: after the test message's 2023 date.
        1_700_000_001_000,
      );
      const page = store.history({ chatId: OWNER, range: { kind: "last", count: 10 }, limit: 10 });
      expect(page.messages.map((m) => [m.id, m.fromBot ?? null, m.delivered ?? null])).toEqual([
        [7, null, true],
        [20, "session a", null],
        [21, "session a", null],
      ]);
      expect(store.sentByBot(OWNER, 20)).toBe(true);
      expect(store.sentByBot(OWNER, 7)).toBe(false);
      // Not a contact, and not the chat's latest activity for the forward burst.
      expect(store.contacts(OWNER, "users", 10).users.map((u) => u.id)).toEqual([OWNER]);
      expect(store.activity(OWNER).lastAt).toBe(1_000);
      expect(store.historyCount({ chatId: OWNER, range: { kind: "after-instruction" } })).toEqual({
        total: 2,
        unread: 0,
      });
    });

    it("keeps the bot's reaction and tells teleclaude's own from a session's", () => {
      store.record(message(OWNER, "a"), { action: "forward", text: "a" });
      store.record({ ...message(OWNER, "b"), message_id: 8 }, { action: "forward", text: "b" });
      store.setBotReaction(OWNER, 7, "👀", true);
      store.setBotReaction(OWNER, 8, "👀", false);
      expect(store.autoReacted(OWNER, "👀")).toEqual([7]);
      store.setBotReaction(OWNER, 7, "👌", true);
      expect(store.autoReacted(OWNER, "👀")).toEqual([]);
      const page = store.history({ chatId: OWNER, range: { kind: "last", count: 5 }, limit: 5 });
      expect(page.messages.map((m) => m.botReaction)).toEqual(["👌", "👀"]);
    });

    it("keeps each person's latest reaction, merged with anonymous totals", () => {
      store.recordSent({ chatId: GROUP, messageIds: [30], text: "vote", by: "session a" });
      const change = (user: number, name: string, old: string[], now: string[], at: number) =>
        store.recordReaction({
          chatId: GROUP,
          messageId: 30,
          user: { id: user, name },
          old,
          new: now,
          at,
        });
      change(1, "Ada", [], ["👍"], 1);
      change(2, "Bob", [], ["👍", "🔥"], 2);
      change(1, "Ada", ["👍"], ["👎"], 3);
      expect(store.reactionsOn(GROUP, [30]).get(30)).toEqual([
        { reaction: "👍", count: 1, by: ["Bob"] },
        { reaction: "🔥", count: 1, by: ["Bob"] },
        { reaction: "👎", count: 1, by: ["Ada"] },
      ]);
      // Anonymous totals: the larger count wins, names stay where known.
      store.recordReactionCounts(GROUP, 30, [
        { reaction: "👍", count: 5 },
        { reaction: "❤", count: 2 },
      ]);
      expect(store.reactionsOn(GROUP, [30]).get(30)).toEqual([
        { reaction: "👍", count: 5, by: ["Bob"] },
        { reaction: "🔥", count: 1, by: ["Bob"] },
        { reaction: "👎", count: 1, by: ["Ada"] },
        { reaction: "❤", count: 2 },
      ]);
      // A retracted reaction disappears.
      change(2, "Bob", ["👍", "🔥"], [], 4);
      expect(
        store
          .reactionsOn(GROUP, [30])
          .get(30)
          ?.find((r) => r.reaction === "🔥"),
      ).toBeUndefined();
    });

    it("subscribes to one message or a whole chat, and unsubscribes", () => {
      expect(store.reactionsSubscribed(OWNER, 5)).toBe(false);
      store.subscribeReactions(OWNER, 5);
      store.subscribeReactions(OWNER, 5); // repeating is harmless
      expect(store.reactionsSubscribed(OWNER, 5)).toBe(true);
      expect(store.reactionsSubscribed(OWNER, 6)).toBe(false);
      store.subscribeReactions(GROUP);
      expect(store.reactionsSubscribed(GROUP, 99)).toBe(true);
      expect(store.unsubscribeReactions(OWNER, 5)).toBe(1);
      expect(store.reactionsSubscribed(OWNER, 5)).toBe(false);
      expect(store.unsubscribeReactions(GROUP)).toBe(1);
      expect(store.reactionsSubscribed(GROUP, 99)).toBe(false);
    });

    it("upgrades a schema 5 store", () => {
      store.record(message(OWNER, "kept"), { action: "forward", text: "kept" });
      store.close();
      const db = new DatabaseSync(file);
      db.exec(`
        ALTER TABLE messages DROP COLUMN sent_by;
        ALTER TABLE messages DROP COLUMN bot_reaction;
        ALTER TABLE messages DROP COLUMN bot_reaction_auto;
        DROP TABLE reactions; DROP TABLE reaction_counts; DROP TABLE reaction_subscriptions;
        PRAGMA user_version = 5;
      `);
      db.close();

      store = MessageStore.open(file);
      store.recordSent({ chatId: OWNER, messageIds: [40], text: "answer", by: "switchboard" });
      store.setBotReaction(OWNER, 7, "👀", true);
      store.subscribeReactions(OWNER);
      const page = store.history({ chatId: OWNER, range: { kind: "last", count: 5 }, limit: 5 });
      expect(page.messages.map((m) => [m.text, m.botReaction ?? null, m.fromBot ?? null])).toEqual([
        ["kept", "👀", null],
        ["answer", null, "switchboard"],
      ]);
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });

    it("upgrades a schema 16 store with widget types, interactive and owners", () => {
      store.close();
      const db = new DatabaseSync(file);
      db.exec(`
        ALTER TABLE widgets DROP COLUMN widget_type;
        ALTER TABLE widgets DROP COLUMN interactive;
        ALTER TABLE widgets DROP COLUMN owner;
        INSERT INTO widgets (chat_id, message_id, layout_path, html, sent_at, subscribed,
                             created_by, created_at, updated_at)
        VALUES (${OWNER}, 900, '/tmp/My Dashboard.html', '<p>x</p>', 1, 0, 'session old', 1, 1);
        PRAGMA user_version = 16;
      `);
      db.close();
      store = MessageStore.open(file);
      expect(store.widgets.get(1)).toMatchObject({
        type: "My-Dashboard",
        interactive: true,
        stopped: true,
        owner: "session old",
        createdBy: "session old",
      });
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    });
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
