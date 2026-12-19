import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BusinessMessageEvent, SecretaryConfig } from "../shared/secretary.js";
import { businessUpdateOf, parseBusinessConnection } from "./business-updates.js";
import { PeerGuard } from "./peers.js";
import { Secretary, SecretaryError } from "./secretary.js";
import { MessageStore } from "./store.js";

const BOT = 900;
const OWNER = 41;
const FRIEND = 77;
const HELPER_BOT = 555;

const connectionRaw = (over: Record<string, unknown> = {}) => ({
  id: "conn-1",
  user: { id: OWNER, is_bot: false, first_name: "Owner", username: "owner" },
  user_chat_id: OWNER,
  date: 1_700_000_000,
  is_enabled: true,
  rights: { can_reply: true, can_read_messages: true, can_change_gift_settings: false },
  ...over,
});

let nextId = 1;
const messageRaw = (over: {
  chat?: Record<string, unknown>;
  from?: Record<string, unknown>;
  text?: string;
  sender_business_bot?: Record<string, unknown>;
  message_id?: number;
  connection?: string;
}) => ({
  business_connection_id: over.connection ?? "conn-1",
  message_id: over.message_id ?? nextId++,
  date: 1_700_000_100,
  chat: over.chat ?? { id: FRIEND, type: "private", first_name: "Friend", username: "friend" },
  from: over.from ?? { id: FRIEND, is_bot: false, first_name: "Friend", username: "friend" },
  text: over.text ?? "hello",
  ...(over.sender_business_bot !== undefined && { sender_business_bot: over.sender_business_bot }),
});

const message = (over: Parameters<typeof messageRaw>[0], edited = false) => {
  const update = businessUpdateOf({
    update_id: 1,
    [edited ? "edited_business_message" : "business_message"]: messageRaw(over),
  });
  if (update === undefined || update === "invalid") {
    throw new Error("test message did not parse");
  }
  return update;
};

describe("business updates at the boundary", () => {
  it("reads a connection's rights, and the older can_reply", () => {
    expect(parseBusinessConnection(connectionRaw())).toEqual({
      id: "conn-1",
      user: { id: OWNER, name: "Owner", username: "owner" },
      userChatId: OWNER,
      date: 1_700_000_000_000,
      enabled: true,
      rights: ["can_read_messages", "can_reply"],
    });
    expect(
      parseBusinessConnection({ ...connectionRaw(), rights: undefined, can_reply: true })?.rights,
    ).toEqual(["can_reply"]);
    expect(parseBusinessConnection({ ...connectionRaw(), is_enabled: "yes" })).toBeUndefined();
  });

  it("reads messages, edits and deletions, and refuses what it can't read", () => {
    const update = businessUpdateOf({
      update_id: 1,
      business_message: {
        ...messageRaw({ message_id: 3, sender_business_bot: { id: BOT, is_bot: true } }),
        text: undefined,
        photo: [{}],
        caption: "look",
      },
    });
    expect(update).toEqual({
      kind: "message",
      edited: false,
      message: {
        connectionId: "conn-1",
        chat: { id: FRIEND, type: "private", name: "Friend", username: "friend" },
        messageId: 3,
        date: 1_700_000_100_000,
        from: { id: FRIEND, bot: false, name: "Friend", username: "friend" },
        senderBusinessBot: BOT,
        text: "look",
        kind: "photo",
      },
    });
    expect(
      businessUpdateOf({
        update_id: 2,
        deleted_business_messages: {
          business_connection_id: "conn-1",
          chat: { id: FRIEND, type: "private" },
          message_ids: [1, 2],
        },
      }),
    ).toEqual({ kind: "deleted", connectionId: "conn-1", chatId: FRIEND, messageIds: [1, 2] });
    expect(businessUpdateOf({ update_id: 3, business_message: { chat: {} } })).toBe("invalid");
    expect(businessUpdateOf({ update_id: 4, message: {} })).toBeUndefined();
  });
});

describe("Secretary", () => {
  let dir: string;
  let store: MessageStore;
  let config: SecretaryConfig | undefined;
  let told: { text: string; kind: string }[];
  let delivered: BusinessMessageEvent[];
  let calls: { method: string; params: Record<string, unknown> }[];
  let sentId: number;
  let secretary: Secretary;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-secretary-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    config = undefined;
    told = [];
    delivered = [];
    calls = [];
    sentId = 1000;
    secretary = new Secretary({
      botId: BOT,
      ownerId: OWNER,
      config: () => config,
      store: store.business,
      peerGuard: new PeerGuard({ ratePerMinute: 100, maxChain: 2 }, 60_000, () => 0),
      callApi: async (method, params) => {
        calls.push({ method, params });
        if (method === "getBusinessConnection") {
          return connectionRaw({ id: params.business_connection_id });
        }
        return { message_id: sentId++, date: 1_700_000_200 };
      },
      tellOwner: async (text, kind) => {
        told.push({ text, kind });
      },
      deliver: (event) => delivered.push(event),
      log: () => {},
      now: () => 1_700_000_500_000,
    });
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const connect = async (over: Record<string, unknown> = {}) => {
    const update = businessUpdateOf({ update_id: 1, business_connection: connectionRaw(over) });
    if (update === undefined || update === "invalid") {
      throw new Error("bad connection");
    }
    await secretary.onUpdate(update);
  };

  it("discovers connections always, and tells the owner of changes only", async () => {
    await connect();
    expect(told).toHaveLength(1);
    expect(told[0]?.text).toMatch(/^Your account connected/);
    expect(told[0]?.text).toMatch(/not configured.*nothing of the chats is recorded/);
    await connect();
    expect(told).toHaveLength(1);
    await connect({ is_enabled: false });
    expect(told[1]?.text).toMatch(/ended or paused/);
    await connect({ id: "other", user: { id: 9, first_name: "Stranger" } });
    expect(told[2]?.text).toMatch(/Someone else \(Stranger, id 9\).*\n.*\nteleclaude handles only/);
    expect(
      secretary
        .connections()
        .map((c) => [c.id, c.owner, c.enabled])
        .sort(),
    ).toEqual([
      ["conn-1", true, false],
      ["other", false, true],
    ]);
  });

  it("records nothing without secretary:", async () => {
    await connect();
    await secretary.onUpdate(message({}));
    expect(store.business.chats("conn-1")).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("records every chat with secretary:, and routes only the allowlisted ones", async () => {
    config = { role: "secretary", chats: [] };
    await connect();
    await secretary.onUpdate(message({ text: "hi" }));
    expect(store.business.messages("conn-1", FRIEND, 10)).toMatchObject([
      { direction: "incoming", text: "hi", from: { id: FRIEND } },
    ]);
    expect(delivered).toEqual([]);

    config = { role: "secretary", chats: [{ username: "friend", reply: true }] };
    await secretary.onUpdate(message({ text: "again" }));
    await secretary.onUpdate(
      message({ from: { id: OWNER, is_bot: false, first_name: "Owner" }, text: "mine" }),
    );
    expect(delivered.map((e) => [e.role, e.message.direction, e.message.text, e.canReply])).toEqual(
      [
        ["secretary", "incoming", "again", true],
        ["secretary", "outgoing", "mine", true],
      ],
    );
  });

  it("drops the chat with the bot itself and a connection not the owner's", async () => {
    config = { role: "secretary", chats: [{ id: BOT, reply: true }] };
    await connect();
    await secretary.onUpdate(message({ chat: { id: BOT, type: "private" } }));
    await connect({ id: "other", user: { id: 9, first_name: "Stranger" } });
    await secretary.onUpdate(message({ connection: "other" }));
    expect(store.business.chats("conn-1")).toEqual([]);
    expect(store.business.chats("other")).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("looks up a connection it hasn't heard of", async () => {
    config = { role: "secretary", chats: [{ id: FRIEND, reply: false }] };
    await secretary.onUpdate(message({ connection: "late" }));
    expect(calls).toEqual([
      { method: "getBusinessConnection", params: { business_connection_id: "late" } },
    ]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.canReply).toBe(false);
  });

  it("never routes what the bot sent on the owner's behalf, nor its edits", async () => {
    config = { role: "secretary", chats: [{ id: FRIEND, reply: true }] };
    await connect();
    const id = await secretary.reply(FRIEND, "on my way");
    expect(calls.at(-1)).toEqual({
      method: "sendMessage",
      params: { business_connection_id: "conn-1", chat_id: FRIEND, text: "on my way" },
    });
    // Telegram's echo of it, and an edit of it, with or without sender_business_bot.
    await secretary.onUpdate(
      message({ message_id: id, from: { id: OWNER, is_bot: false }, text: "on my way" }),
    );
    await secretary.onUpdate(
      message({ message_id: id, from: { id: OWNER, is_bot: false }, text: "edited" }, true),
    );
    await secretary.onUpdate(
      message({
        from: { id: OWNER, is_bot: false },
        sender_business_bot: { id: BOT, is_bot: true },
      }),
    );
    expect(delivered).toEqual([]);
    // Oldest first: the one sent with sender_business_bot is older than the reply.
    expect(store.business.messages("conn-1", FRIEND, 10)).toMatchObject([
      { byBot: true },
      { messageId: id, byBot: true, text: "edited", direction: "outgoing" },
    ]);
  });

  it("refuses replies outside the allowlist, without reply: true, or without the right", async () => {
    config = { role: "secretary", chats: [{ id: FRIEND, reply: false }] };
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/not connected/);
    await connect();
    await expect(secretary.reply(12, "x")).rejects.toThrow(/not on secretary.chats/);
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/without reply: true/);
    config = { role: "secretary", chats: [{ id: FRIEND, reply: true }] };
    await connect({ rights: { can_read_messages: true } });
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/does not let the bot reply/);
    await connect({ is_enabled: false });
    await expect(secretary.reply(FRIEND, "x")).rejects.toBeInstanceOf(SecretaryError);
    config = undefined;
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/not configured/);
    expect(calls.filter((call) => call.method === "sendMessage")).toEqual([]);
  });

  it("routes a chat with a bot only under the peer loop guards", async () => {
    config = { role: "secretary", chats: [{ id: HELPER_BOT, reply: false }] };
    await connect();
    const botChat = { id: HELPER_BOT, type: "private", first_name: "Helper", username: "help_bot" };
    const fromBot = { id: HELPER_BOT, is_bot: true, first_name: "Helper" };
    for (let i = 0; i < 3; i += 1) {
      await secretary.onUpdate(message({ chat: botChat, from: fromBot }));
    }
    expect(delivered).toHaveLength(2);
    expect(delivered[0]?.chat.bot).toBe(true);
    expect(told.filter((t) => t.kind === "peer-guard")).toHaveLength(1);
    // The owner writing there starts the chain over.
    await secretary.onUpdate(message({ chat: botChat, from: { id: OWNER, is_bot: false } }));
    await secretary.onUpdate(message({ chat: botChat, from: fromBot }));
    expect(delivered).toHaveLength(4);
    expect(store.business.messages("conn-1", HELPER_BOT, 10)).toHaveLength(5);
  });

  it("marks deletions, and reads chats and history for the role", async () => {
    config = { role: "secretary", chats: [{ id: FRIEND, reply: true }] };
    await connect();
    await secretary.onUpdate(message({ message_id: 50, text: "gone soon" }));
    await secretary.onUpdate({
      kind: "deleted",
      connectionId: "conn-1",
      chatId: FRIEND,
      messageIds: [50],
    });
    expect(secretary.chats()).toEqual([
      expect.objectContaining({ chatId: FRIEND, allowed: true, reply: true, messages: 1 }),
    ]);
    expect(secretary.history(FRIEND, 10).messages).toMatchObject([
      { messageId: 50, deletedAt: 1_700_000_500_000 },
    ]);
  });
});

describe("the business tables", () => {
  it("upgrades a schema 66 store", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-business-store-"));
    const file = path.join(dir, "bot.sqlite");
    try {
      MessageStore.open(file).close();
      const db = new DatabaseSync(file);
      db.exec(
        "DROP TABLE business_messages; DROP TABLE business_connections; PRAGMA user_version = 66",
      );
      db.close();
      const store = MessageStore.open(file);
      store.business.putConnection({
        id: "c",
        userId: 1,
        enabled: true,
        rights: ["can_reply"],
        date: 1,
        updatedAt: 2,
      });
      expect(store.business.connections()).toHaveLength(1);
      store.close();
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 67 });
      check.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
