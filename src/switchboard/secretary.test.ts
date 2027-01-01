import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { GrammyError } from "grammy";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StoredSecretaryCursor } from "../extension-sdk/index.js";
import type { BusinessMessageEvent, SecretaryConfig } from "../shared/secretary.js";
import { businessUpdateOf, parseBusinessConnection } from "./business-updates.js";
import { readSecretaryHistory } from "./extensions.js";
import { Secretary, type SecretaryDeps, SecretaryError, secretaryCommand } from "./secretary.js";
import { MessageStore } from "./store.js";

const BOT = 900;
const OWNER = 41;
const FRIEND = 77;
const HELPER_BOT = 555;
const BASE = { role: "secretary", deletions: "record", refusal: "Not yours, sorry." } as const;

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

  it("reads what the spam filter's signals need: entities, the forward's origin, an inline bot, Premium", () => {
    const update = businessUpdateOf({
      update_id: 5,
      business_message: {
        ...messageRaw({
          message_id: 9,
          from: { id: FRIEND, is_bot: false, first_name: "Friend", is_premium: true },
          text: "see example.com",
        }),
        entities: [
          { type: "url", offset: 4, length: 11 },
          { type: "text_link", offset: 0, length: 3, url: "https://example.org/x" },
          { type: "mention", offset: -1, length: 2 }, // unreadable: left out
        ],
        forward_origin: { type: "hidden_user", sender_user_name: "Someone", date: 1 },
        via_bot: { id: 5, is_bot: true, first_name: "Inline" },
      },
    });
    expect(update).toMatchObject({
      kind: "message",
      message: {
        from: { id: FRIEND, premium: true },
        forwarded: true,
        forwardOrigin: "hidden_user",
        viaBot: true,
        entities: [
          { type: "url", offset: 4, length: 11 },
          { type: "text_link", offset: 0, length: 3, url: "https://example.org/x" },
        ],
      },
    });
    const plain = businessUpdateOf({ update_id: 6, business_message: messageRaw({}) });
    expect(plain).toMatchObject({ kind: "message" });
    const parsed = (plain as unknown as { message: Record<string, unknown> }).message;
    expect(parsed.entities).toBeUndefined();
    expect(parsed.viaBot).toBeUndefined();
    expect(parsed.forwardOrigin).toBeUndefined();
  });
});

describe("Secretary", () => {
  let dir: string;
  let store: MessageStore;
  let config: SecretaryConfig | undefined;
  let told: { text: string; kind: string }[];
  let delivered: BusinessMessageEvent[];
  let persons: [number, number][];
  let observed: {
    text: string;
    outgoing: boolean;
    edited?: boolean;
    chatId: number;
    chatBot?: boolean;
  }[];
  let calls: { method: string; params: Record<string, unknown> }[];
  let sentId: number;
  let secretary: Secretary;
  let deps: SecretaryDeps;
  let logs: { event: string; text: string; attributes: Record<string, unknown> }[];
  let deliverEdits: { debounceMs: number; model: string } | undefined;
  let timers: (() => void)[];
  let clock: number;

  beforeEach(async () => {
    logs = [];
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-secretary-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    config = undefined;
    told = [];
    delivered = [];
    observed = [];
    persons = [];
    calls = [];
    sentId = 1000;
    deliverEdits = undefined;
    timers = [];
    clock = 1_700_000_500_000;
    deps = {
      botId: BOT,
      ownerId: OWNER,
      config: () => config,
      chatSettings: {
        list: () => store.settings.secretaryChats(),
        set: (setting) => store.settings.setSecretaryChat(setting),
        clear: (key) => store.settings.clearSecretaryChat(key),
        getDefault: () => store.settings.secretaryDefault(),
        setDefault: (switches) => store.settings.setSecretaryDefault(switches),
        clearDefault: () => store.settings.clearSecretaryDefault(),
      },
      store: store.business,
      callApi: async (method, params) => {
        calls.push({ method, params });
        if (method === "getBusinessConnection") {
          return connectionRaw({ id: params.business_connection_id });
        }
        return {
          message_id: sentId++,
          date: 1_700_000_200,
          chat: {
            id: params.chat_id,
            type: "private",
            ...(params.chat_id === FRIEND && { username: "friend" }),
          },
        };
      },
      tellOwner: async (text, kind) => {
        told.push({ text, kind });
      },
      deliver: (event) => delivered.push(event),
      observe: (event) =>
        observed.push({
          text: event.text,
          outgoing: event.outgoing,
          chatId: event.chatId,
          ...(event.edited === true && { edited: true }),
          ...(event.chatBot === true && { chatBot: true }),
        }),
      log: (event, text, attributes) => logs.push({ event, text, attributes }),
      personMessage: (chatId, messageId) => persons.push([chatId, messageId]),
      deliverEdits: () => deliverEdits,
      setTimer: (_ms, run) => {
        timers.push(run);
        return { cancel: () => timers.splice(timers.indexOf(run), 1) };
      },
      now: () => clock,
    };
    secretary = new Secretary(deps);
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
    config = { ...BASE, chats: [] };
    await connect();
    await secretary.onUpdate(message({ text: "hi" }));
    expect(store.business.messages("conn-1", FRIEND, 10)).toMatchObject([
      { direction: "incoming", text: "hi", from: { id: FRIEND } },
    ]);
    expect(delivered).toEqual([]);

    config = { ...BASE, chats: [{ username: "friend", route: true, reply: true }] };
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

  it("says when a person wrote (for the lazy backfill): not the owner, not an edit, not a bot", async () => {
    config = { ...BASE, chats: [] };
    await connect();
    await secretary.onUpdate(message({ text: "hi", message_id: 41 }));
    await secretary.onUpdate(message({ text: "hi (edited)" }, true));
    await secretary.onUpdate(
      message({ from: { id: OWNER, is_bot: false, first_name: "Owner" }, text: "mine" }),
    );
    expect(persons).toEqual([[FRIEND, 41]]);
  });

  it("tells the observing extensions what it records, never the bot's own sends", async () => {
    await connect();
    await secretary.onUpdate(message({ text: "unrecorded" }));
    expect(observed).toEqual([]);
    config = { ...BASE, chats: [] };
    await secretary.onUpdate(message({ text: "hi" }));
    await secretary.onUpdate(message({ text: "hi there" }, true));
    await secretary.onUpdate(
      message({ from: { id: OWNER, is_bot: false, first_name: "Owner" }, text: "mine" }),
    );
    await secretary.onUpdate(
      message({
        from: { id: OWNER, is_bot: false },
        sender_business_bot: { id: BOT, is_bot: true },
        text: "sent as the owner",
      }),
    );
    expect(observed).toEqual([
      { text: "hi", outgoing: false, chatId: FRIEND },
      { text: "hi there", outgoing: false, chatId: FRIEND, edited: true },
      { text: "mine", outgoing: true, chatId: FRIEND },
    ]);
  });

  it("screens what a person wrote, marks the record, and holds a routed hand-over asked to", async () => {
    const inputs: Parameters<NonNullable<SecretaryDeps["screen"]>>[0][] = [];
    let hold = false;
    secretary = new Secretary({
      ...deps,
      hasAccess: () => false,
      screen: (input) => {
        inputs.push(input);
        return { verdict: "spam", score: 0.95, ...(hold && { hold: true }) };
      },
    });
    config = { ...BASE, chats: [{ username: "friend", route: true, reply: true }] };
    await connect();
    const first = message({ text: "buy now", message_id: 501 });
    await secretary.onUpdate(first);
    expect(inputs[0]).toMatchObject({
      kind: "message",
      access: false,
      stranger: false,
      handOver: "secretary-routes",
    });
    expect(store.business.screenMark(FRIEND, 501)).toEqual({ verdict: "spam", score: 0.95 });
    expect(delivered.map((e) => e.message.screen)).toEqual([{ verdict: "spam", score: 0.95 }]);

    hold = true;
    await secretary.onUpdate(message({ text: "buy now, really", message_id: 502 }));
    expect(delivered).toHaveLength(1);
    expect(store.business.screenMark(FRIEND, 502)).toEqual({ verdict: "spam", score: 0.95 });
    const held = JSON.parse(store.business.takeScreenHeld(FRIEND, 502) ?? "null");
    expect(held).toMatchObject({ kind: "secretary", path: "secretary-routes" });
    expect(store.business.takeScreenHeld(FRIEND, 502)).toBeUndefined();
    expect(logs.map((l) => l.event)).toContain("secretary.held");

    // The screener sees the signals the update carries.
    await secretary.onUpdate(
      businessUpdateOf({
        update_id: 7,
        business_message: {
          ...messageRaw({ text: "visit example.com", message_id: 503 }),
          entities: [{ type: "url", offset: 6, length: 11 }],
          via_bot: { id: 5, is_bot: true, first_name: "Inline" },
        },
      }) as Exclude<ReturnType<typeof businessUpdateOf>, undefined | "invalid">,
    );
    expect(inputs.at(-1)?.message).toMatchObject({
      type: "business-message",
      from: { id: FRIEND, username: "friend" },
      entities: [{ type: "url", offset: 6, length: 11 }],
      viaBot: true,
    });

    // The owner's own messages are never screened.
    await secretary.onUpdate(
      message({ from: { id: OWNER, is_bot: false, first_name: "Owner" }, text: "mine" }),
    );
    expect(inputs).toHaveLength(3);
  });

  it("tells the screener an unlisted chat's sender without access is a stranger, and drops what it asks to", async () => {
    const inputs: Parameters<NonNullable<SecretaryDeps["screen"]>>[0][] = [];
    let access = false;
    secretary = new Secretary({
      ...deps,
      hasAccess: () => access,
      screen: (input) => {
        inputs.push(input);
        return input.stranger ? { verdict: "spam", score: 0.97, drop: true } : undefined;
      },
    });
    config = { ...BASE, chats: [], default: { route: true, reply: true } };
    await connect();
    await secretary.onUpdate(message({ text: "earn 500$ a day", message_id: 601 }));
    expect(inputs[0]).toMatchObject({ stranger: true, handOver: "secretary-routes" });
    // Dropped: recorded and marked, never handed to the role, nothing held to release.
    expect(delivered).toEqual([]);
    expect(store.business.screenMark(FRIEND, 601)).toEqual({ verdict: "spam", score: 0.97 });
    expect(store.business.takeScreenHeld(FRIEND, 601)).toBeUndefined();
    expect(logs.map((l) => l.event)).toContain("secretary.dropped");

    // People with access are no strangers, and neither is a chat secretary.chats lists.
    access = true;
    await secretary.onUpdate(message({ text: "hi", message_id: 602 }));
    access = false;
    config = { ...BASE, chats: [{ username: "friend", route: true, reply: true }] };
    await secretary.onUpdate(message({ text: "hi again", message_id: 603 }));
    expect(inputs.slice(1).map((input) => input.stranger)).toEqual([false, false]);
    expect(delivered).toHaveLength(2);
  });

  it("reads the record back for extensions, chat by chat, without the bot's own sends", async () => {
    config = { ...BASE, chats: [] };
    await connect();
    await secretary.onUpdate(message({ message_id: 1, text: "hi" }));
    await secretary.onUpdate(message({ message_id: 1, text: "hi there" }, true));
    await secretary.onUpdate(
      message({
        message_id: 2,
        from: { id: OWNER, is_bot: false, first_name: "Owner" },
        text: "mine",
      }),
    );
    await secretary.onUpdate(
      message({
        message_id: 3,
        chat: { id: HELPER_BOT, type: "private", first_name: "Helper" },
        from: { id: HELPER_BOT, is_bot: true, first_name: "Helper" },
        text: "beep",
      }),
    );
    config = { ...BASE, chats: [{ id: FRIEND, route: false, reply: true }] };
    await secretary.reply(FRIEND, "sent as the owner");
    expect(store.business.messages("conn-1", FRIEND, 10)).toHaveLength(3);
    const rows = readSecretaryHistory(
      { secretaryHistory: (query) => store.business.stored(query) },
      { limit: 10 },
    );
    expect(rows.map((row) => [row.chatId, row.text, row.outgoing, row.edited ?? false])).toEqual([
      [FRIEND, "hi there", false, true],
      [FRIEND, "mine", true, false],
      [HELPER_BOT, "beep", false, false],
    ]);
    expect(rows[2]).toMatchObject({ chatBot: true, from: { id: HELPER_BOT, bot: true } });
    // Paged after a cursor, and bounded in time.
    const after = readSecretaryHistory(
      { secretaryHistory: (query) => store.business.stored(query) },
      { limit: 10, after: rows[0]?.cursor as StoredSecretaryCursor },
    );
    expect(after.map((row) => row.text)).toEqual(["mine", "beep"]);
    // Only some chats (an envoy backfill's import).
    expect(
      readSecretaryHistory(
        { secretaryHistory: (query) => store.business.stored(query) },
        { limit: 10, chats: [HELPER_BOT] },
      ).map((row) => row.text),
    ).toEqual(["beep"]);
    expect(
      readSecretaryHistory(
        { secretaryHistory: (query) => store.business.stored(query) },
        { limit: 10, until: 1 },
      ),
    ).toEqual([]);
  });

  /** A voice note from the friend, as Telegram sends it. */
  const voice = (messageId: number, file = `file-${messageId}`, edited = false) => {
    const update = businessUpdateOf({
      update_id: 1,
      [edited ? "edited_business_message" : "business_message"]: {
        ...messageRaw({ message_id: messageId }),
        text: undefined,
        voice: {
          file_id: file,
          file_unique_id: `u-${file}`,
          duration: 12,
          file_size: 9000,
          mime_type: "audio/ogg",
        },
      },
    });
    if (update === undefined || update === "invalid") {
      throw new Error("test voice did not parse");
    }
    return update;
  };

  it("keeps a voice note's file and stored transcript, for transcribing it later", async () => {
    config = { ...BASE, chats: [] };
    await connect();
    const update = voice(5);
    expect(update.kind === "message" && update.message.note).toEqual({
      kind: "voice",
      fileId: "file-5",
      fileUniqueId: "u-file-5",
      size: 9000,
      mime: "audio/ogg",
      duration: 12,
    });
    await secretary.onUpdate(update);
    await secretary.onUpdate(message({ message_id: 6, text: "words" }));
    expect(store.business.note(FRIEND, 5)).toEqual({
      chatId: FRIEND,
      messageId: 5,
      chatUsername: "friend",
      outgoing: false,
      fromBot: false,
      ownerId: OWNER,
      media: {
        kind: "voice",
        fileId: "file-5",
        fileUniqueId: "u-file-5",
        mime: "audio/ogg",
        size: 9000,
        duration: 12,
      },
    });
    expect(store.business.note(FRIEND, 6)).toBeUndefined();
    expect(store.business.saveTranscript(FRIEND, 5, { ok: true, text: "spoken" })).toBe(true);
    expect(store.business.saveTranscript(FRIEND, 6, { ok: true, text: "no" })).toBe(false);
    // An edit with the same file keeps the transcript; another file drops it.
    await secretary.onUpdate(voice(5, "file-5", true));
    expect(store.business.note(FRIEND, 5)?.media.transcript).toEqual({ ok: true, text: "spoken" });
    const read = () =>
      readSecretaryHistory(
        { secretaryHistory: (query) => store.business.stored(query) },
        {
          limit: 10,
        },
      ).map((row) => [row.text, row.note]);
    expect(read()).toEqual([
      ["(voice)", { kind: "voice", duration: 12, transcript: "spoken" }],
      ["words", undefined],
    ]);
    await secretary.onUpdate(voice(5, "file-5b", true));
    expect(store.business.note(FRIEND, 5)?.media).toMatchObject({ fileId: "file-5b" });
    expect(store.business.note(FRIEND, 5)?.media.transcript).toBeUndefined();
    store.business.saveTranscript(FRIEND, 5, { ok: false, error: "the transcriber failed" });
    expect(read()[0]).toEqual(["(voice)", { kind: "voice", duration: 12, failed: true }]);
  });

  it("keeps a photo's (its largest size) and a document's file, for the role's download", async () => {
    config = { ...BASE, chats: [] };
    await connect();
    const media = (messageId: number, content: Record<string, unknown>) => {
      const update = businessUpdateOf({
        update_id: 1,
        business_message: { ...messageRaw({ message_id: messageId }), text: undefined, ...content },
      });
      if (update === undefined || update === "invalid") {
        throw new Error("test media did not parse");
      }
      return update;
    };
    const photo = media(7, {
      photo: [
        { file_id: "small", file_unique_id: "u-s", width: 90, height: 60, file_size: 900 },
        { file_id: "large", file_unique_id: "u-l", width: 1280, height: 960, file_size: 90_000 },
      ],
      caption: "the bill",
    });
    expect(photo.kind === "message" && photo.message.file).toEqual({
      kind: "photo",
      fileId: "large",
      fileUniqueId: "u-l",
      size: 90_000,
      mime: "image/jpeg",
    });
    expect(photo.kind === "message" && photo.message.note).toBeUndefined();
    await secretary.onUpdate(photo);
    await secretary.onUpdate(
      media(8, {
        document: {
          file_id: "pdf",
          file_unique_id: "u-pdf",
          file_name: "invoice.pdf",
          mime_type: "application/pdf",
          file_size: 5000,
        },
      }),
    );
    // A malformed photo keeps no file, and the message is still recorded.
    await secretary.onUpdate(media(9, { photo: "not sizes" }));
    expect(store.business.mediaMessage(FRIEND, 7)).toEqual({
      chatId: FRIEND,
      messageId: 7,
      kind: "photo",
      chatUsername: "friend",
      outgoing: false,
      fromBot: false,
      ownerId: OWNER,
      fileId: "large",
      size: 90_000,
      mime: "image/jpeg",
    });
    expect(store.business.mediaMessage(FRIEND, 8)).toMatchObject({
      kind: "document",
      fileId: "pdf",
      mime: "application/pdf",
    });
    expect(store.business.mediaMessage(FRIEND, 9)).toMatchObject({ kind: "photo" });
    expect(store.business.mediaMessage(FRIEND, 9)?.fileId).toBeUndefined();
    // Not a note: nothing to transcribe.
    expect(store.business.note(FRIEND, 7)).toBeUndefined();
    expect(store.business.mediaMessage(FRIEND, 99)).toBeUndefined();
  });

  it("upgrades a schema 74 store: notes recorded before keep no file", async () => {
    config = { ...BASE, chats: [] };
    await connect();
    await secretary.onUpdate(voice(1));
    store.close();
    const file = path.join(dir, "bot.sqlite");
    const db = new DatabaseSync(file);
    db.exec(
      `${[
        "file_id",
        "file_unique_id",
        "file_size",
        "mime",
        "duration",
        "transcript",
        "transcript_status",
        "transcribed_at",
      ]
        .map((column) => `ALTER TABLE business_messages DROP COLUMN ${column};`)
        .join(" ")} PRAGMA user_version = 74;`,
    );
    db.close();
    store = MessageStore.open(file);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
    store.business.record(
      {
        connectionId: "conn-1",
        chatId: FRIEND,
        messageId: 2,
        outgoing: false,
        byBot: false,
        from: { id: FRIEND },
        kind: "voice",
        date: 1_700_000_200_000,
        note: { kind: "voice", fileId: "file-2", fileUniqueId: "u-file-2", duration: 4 },
      },
      clock,
    );
    expect(store.business.note(FRIEND, 1)).toBeUndefined();
    expect(store.business.note(FRIEND, 2)?.media.fileId).toBe("file-2");
    expect(
      readSecretaryHistory(
        { secretaryHistory: (query) => store.business.stored(query) },
        { limit: 10 },
      ).map((row) => row.note),
    ).toEqual([
      { kind: "voice", noFile: true },
      { kind: "voice", duration: 4 },
    ]);
  });

  it("never records, observes or routes what secretary.exclude names", async () => {
    const OTHER = 78;
    config = {
      ...BASE,
      chats: [
        { id: FRIEND, route: true, reply: true },
        { id: OTHER, route: true, reply: true },
      ],
      exclude: { chatIds: [], usernames: ["friend"], senders: ["bots"], kinds: ["sticker"] },
    };
    await connect();
    // By the chat's username.
    await secretary.onUpdate(message({ text: "excluded chat" }));
    await secretary.onUpdate(message({ text: "excluded chat, edited" }, true));
    // By the sender: a bot.
    await secretary.onUpdate(
      message({
        chat: { id: HELPER_BOT, type: "private", first_name: "Helper" },
        from: { id: HELPER_BOT, is_bot: true, first_name: "Helper" },
        text: "beep",
      }),
    );
    // By the kind.
    const sticker = businessUpdateOf({
      update_id: 1,
      business_message: {
        ...messageRaw({ chat: { id: OTHER, type: "private" }, from: { id: OTHER } }),
        text: undefined,
        sticker: { file_id: "s" },
      },
    });
    if (sticker === undefined || sticker === "invalid") {
      throw new Error("test sticker did not parse");
    }
    await secretary.onUpdate(sticker);
    // The bot's own reply into an excluded chat is sent, and not recorded either.
    await secretary.reply(FRIEND, "on my way");
    expect(store.business.chats("conn-1")).toEqual([]);
    expect(observed).toEqual([]);
    expect(delivered).toEqual([]);
    // Anything else is recorded as before.
    await secretary.onUpdate(
      message({ chat: { id: OTHER, type: "private" }, from: { id: OTHER }, text: "kept" }),
    );
    expect(store.business.messages("conn-1", OTHER, 10).map((m) => m.text)).toEqual(["kept"]);
    expect(delivered).toHaveLength(1);
  });

  it("drops the chat with the bot itself and a connection not the owner's", async () => {
    config = { ...BASE, chats: [{ id: BOT, route: true, reply: true }] };
    await connect();
    await secretary.onUpdate(message({ chat: { id: BOT, type: "private" } }));
    await connect({ id: "other", user: { id: 9, first_name: "Stranger" } });
    await secretary.onUpdate(message({ connection: "other" }));
    expect(store.business.chats("conn-1")).toEqual([]);
    expect(store.business.chats("other")).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("looks up a connection it hasn't heard of", async () => {
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: false }] };
    await secretary.onUpdate(message({ connection: "late" }));
    expect(calls).toEqual([
      { method: "getBusinessConnection", params: { business_connection_id: "late" } },
    ]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.canReply).toBe(false);
  });

  describe("a config key given another bot's token", () => {
    const OLD_BOT = 800;
    // The old bot's connections, reported after this bot's: newer, the first a plain pick would take.
    const oldConnection = (id: string, enabled: boolean, botId?: number) =>
      store.business.putConnection({
        id,
        userId: OWNER,
        userName: "Owner",
        enabled,
        rights: ["can_reply"],
        date: 1,
        updatedAt: clock + 1000,
        ...(botId !== undefined && { botId }),
      });

    it("never replies through another bot's connection, and lists it as the previous bot's", async () => {
      config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
      await connect();
      oldConnection("old-1", true, OLD_BOT);
      oldConnection("old-2", false, OLD_BOT);
      await secretary.onUpdate(message({ text: "hi" }));
      await secretary.reply(FRIEND, "answer");
      expect(
        calls.filter((call) => call.method === "sendMessage").map((c) => c.params),
      ).toMatchObject([{ business_connection_id: "conn-1" }]);
      expect(secretary.chats().map((chat) => chat.chatId)).toEqual([FRIEND]);
      expect(
        secretary.connections().map((c) => [c.id, c.enabled, c.canReply, c.previousBot]),
      ).toEqual([
        ["conn-1", true, true, undefined],
        ["old-1", false, false, true],
        ["old-2", false, false, true],
      ]);
    });

    it("gives unknown connections to the bot the store last ran with", async () => {
      config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
      oldConnection("old-1", true);
      await secretary.settleBots(OLD_BOT);
      expect(store.business.connection("old-1")?.botId).toBe(OLD_BOT);
      await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/not connected/);
      // The same bot: they are its own, used as before.
      oldConnection("old-2", true);
      await secretary.settleBots(BOT);
      expect(store.business.connection("old-2")?.botId).toBe(BOT);
      expect(calls).toEqual([]);
    });

    it("asks Telegram of unknown connections when no bot was noted: refused, another bot's", async () => {
      config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
      oldConnection("old-1", true);
      oldConnection("mine", true);
      const callApi = deps.callApi;
      deps.callApi = async (method, params) => {
        if (method === "getBusinessConnection" && params.business_connection_id === "old-1") {
          calls.push({ method, params });
          throw new GrammyError(
            "Call to 'getBusinessConnection' failed!",
            {
              ok: false,
              error_code: 400,
              description: "Bad Request: business connection not found",
            },
            "getBusinessConnection",
            params,
          );
        }
        return callApi(method, params);
      };
      secretary = new Secretary(deps);
      await secretary.settleBots(undefined);
      expect(calls.map((c) => c.params.business_connection_id).sort()).toEqual(["mine", "old-1"]);
      expect(store.business.connection("old-1")?.botId).toBe(0);
      expect(store.business.connection("mine")?.botId).toBe(BOT);
      expect(secretary.connections().map((c) => [c.id, c.previousBot])).toEqual([
        ["mine", undefined],
        ["old-1", true],
      ]);
      await secretary.reply(FRIEND, "answer");
      expect(calls.at(-1)?.params).toMatchObject({ business_connection_id: "mine" });
      // Settled: a second start asks nothing.
      calls = [];
      await secretary.settleBots(undefined);
      expect(calls).toEqual([]);
    });

    it("leaves a connection unknown when Telegram can't be reached", async () => {
      oldConnection("old-1", true);
      deps.callApi = async () => {
        throw new Error("network down");
      };
      secretary = new Secretary(deps);
      await secretary.settleBots(undefined);
      expect(store.business.connection("old-1")?.botId).toBeUndefined();
      expect(secretary.connections()[0]?.previousBot).toBeUndefined();
    });
  });

  it("never routes what the bot sent on the owner's behalf, nor its edits", async () => {
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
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
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: false }] };
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/not connected/);
    await connect();
    await expect(secretary.reply(12, "x")).rejects.toThrow(/replies are off in this chat/);
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/replies are off in this chat/);
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
    await connect({ rights: { can_read_messages: true } });
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/does not let the bot reply/);
    await connect({ is_enabled: false });
    await expect(secretary.reply(FRIEND, "x")).rejects.toBeInstanceOf(SecretaryError);
    config = undefined;
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/not configured/);
    expect(calls.filter((call) => call.method === "sendMessage")).toEqual([]);
  });

  it("keeps route and reply independent: answers without routing, routing without answers", async () => {
    config = { ...BASE, chats: [{ id: FRIEND, route: false, reply: true }] };
    await connect();
    await secretary.onUpdate(message({ text: "not routed" }));
    expect(delivered).toEqual([]);
    expect(store.business.messages("conn-1", FRIEND, 10)).toHaveLength(1);
    await secretary.reply(FRIEND, "sent anyway");
    expect(calls.filter((call) => call.method === "sendMessage")).toHaveLength(1);
    expect(secretary.chats()[0]).toMatchObject({ chatId: FRIEND, route: false, reply: true });

    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: false }] };
    await secretary.onUpdate(message({ text: "routed" }));
    expect(delivered.map((e) => [e.message.text, e.canReply])).toEqual([["routed", false]]);
    await expect(secretary.reply(FRIEND, "no")).rejects.toThrow(/replies are off/);
  });

  it("explains Telegram's refusal of a reply out of its 24-hour window, other errors unchanged", async () => {
    config = { ...BASE, chats: [{ id: FRIEND, route: false, reply: true }] };
    await connect();
    const refuse = (description: string) => {
      deps.callApi = async (method) => {
        throw new GrammyError(
          `Call to '${method}' failed!`,
          { ok: false, error_code: 400, description },
          method,
          {},
        );
      };
      secretary = new Secretary(deps);
    };
    refuse("Bad Request: BUSINESS_PEER_USAGE_MISSING");
    // Nothing of theirs in the record.
    const empty = secretary.reply(FRIEND, "late");
    await expect(empty).rejects.toBeInstanceOf(SecretaryError);
    await expect(empty).rejects.toThrow(
      /only in chats where the other person wrote in the last 24 hours\. The record holds no message from them in this chat\. The owner can still answer themselves in Telegram\./,
    );
    // Their last word, by the record (the owner's own later message doesn't count).
    await secretary.onUpdate(message({ text: "hello" }));
    await secretary.onUpdate(
      message({ from: { id: OWNER, is_bot: false, first_name: "Owner" }, text: "mine" }),
    );
    await expect(secretary.reply(FRIEND, "late")).rejects.toThrow(
      /they last wrote at 2023-11-14T22:15:00\.000Z\./,
    );
    // Any other refusal passes through as Telegram gave it.
    refuse("Bad Request: chat not found");
    const other = secretary.reply(FRIEND, "x");
    await expect(other).rejects.toBeInstanceOf(GrammyError);
    await expect(other).rejects.toThrow(/chat not found/);
  });

  describe("media replies", () => {
    const file = async (name: string) => {
      const filePath = path.join(dir, name);
      await writeFile(filePath, "data");
      return filePath;
    };
    // Telegram's answer to a send: the message, with the file it carries.
    const sentMessage = (params: Record<string, unknown>, kind: string, index = 0) => ({
      message_id: sentId++,
      date: 1_700_000_200,
      chat: { id: params.chat_id, type: "private" },
      ...(kind === "photo"
        ? { photo: [{ file_id: `ph-${index}`, file_unique_id: `u-${index}`, width: 9, height: 9 }] }
        : { [kind]: { file_id: `${kind}-${index}`, file_unique_id: `u-${index}` } }),
      ...(index === 0 && typeof params.caption === "string" && { caption: params.caption }),
    });

    beforeEach(() => {
      deps.callApiWithFiles = async (method, params) => {
        calls.push({ method, params });
        if (method === "sendMediaGroup") {
          const media = params.media as { type: string; caption?: string }[];
          return media.map((item, index) =>
            sentMessage({ ...params, caption: item.caption }, item.type, index),
          );
        }
        const kind = method.replace(/^send/, "").toLowerCase();
        return sentMessage(params, kind === "videonote" ? "video_note" : kind);
      };
      deps.ownerMedia = (messageId) =>
        messageId === 5 ? { kind: "photo", fileId: "owner-photo" } : undefined;
      secretary = new Secretary(deps);
    });

    it("sends a photo as the owner, recorded with its file", async () => {
      config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
      await connect();
      const photo = await file("look.jpg");
      const ids = await secretary.replyMedia(FRIEND, { files: [{ path: photo }] });
      expect(calls.at(-1)).toEqual({
        method: "sendPhoto",
        params: { business_connection_id: "conn-1", chat_id: FRIEND, photo: { localFile: photo } },
      });
      expect(store.business.messages("conn-1", FRIEND, 10)).toMatchObject([
        { messageId: ids[0], direction: "outgoing", byBot: true, kind: "photo" },
      ]);
      const db = new DatabaseSync(path.join(dir, "bot.sqlite"));
      expect(
        db
          .prepare("SELECT kind, file_id FROM business_messages WHERE message_id = ?")
          .get(ids[0] as number),
      ).toEqual({ kind: "photo", file_id: "ph-0" });
      db.close();
      expect(delivered).toEqual([]);
    });

    it("sends an album, its caption on the first", async () => {
      config = { ...BASE, chats: [{ id: FRIEND, route: false, reply: true }] };
      await connect();
      const one = await file("a.jpg");
      const two = await file("b.mp4");
      const ids = await secretary.replyMedia(FRIEND, {
        files: [{ path: one }, { path: two }],
        caption: "both",
      });
      expect(ids).toHaveLength(2);
      expect(calls.at(-1)).toEqual({
        method: "sendMediaGroup",
        params: {
          business_connection_id: "conn-1",
          chat_id: FRIEND,
          media: [
            { type: "photo", media: { localFile: one }, caption: "both" },
            { type: "video", media: { localFile: two } },
          ],
        },
      });
      expect(store.business.messages("conn-1", FRIEND, 10).map((m) => [m.kind, m.text])).toEqual([
        ["photo", "both"],
        ["video", undefined],
      ]);
      // Telegram's album rules, before anything goes.
      const voice = await file("c.ogg");
      await expect(
        secretary.replyMedia(FRIEND, { files: [{ path: one }, { path: voice }] }),
      ).rejects.toThrow(/an album can mix photos and videos/);
    });

    it("sends a document with a formatted caption", async () => {
      config = { ...BASE, chats: [{ id: FRIEND, route: false, reply: true }] };
      await connect();
      const pdf = await file("bill.pdf");
      const entities = [{ type: "bold" as const, offset: 0, length: 4 }];
      await secretary.replyMedia(FRIEND, {
        files: [{ path: pdf }],
        caption: "Paid in full",
        captionEntities: entities,
      });
      expect(calls.at(-1)).toEqual({
        method: "sendDocument",
        params: {
          business_connection_id: "conn-1",
          chat_id: FRIEND,
          document: { localFile: pdf },
          caption: "Paid in full",
          caption_entities: entities,
        },
      });
      // A sticker takes none.
      const sticker = await file("s.webp");
      await expect(
        secretary.replyMedia(FRIEND, {
          files: [{ path: sticker, kind: "sticker" }],
          caption: "x",
        }),
      ).rejects.toThrow(/takes no caption/);
    });

    it("copies a file of the owner's chat with the bot by its file id", async () => {
      config = { ...BASE, chats: [{ id: FRIEND, route: false, reply: true }] };
      await connect();
      await secretary.replyMedia(FRIEND, { copy: [5], caption: "from the bot" });
      expect(calls.at(-1)).toEqual({
        method: "sendPhoto",
        params: {
          business_connection_id: "conn-1",
          chat_id: FRIEND,
          photo: "owner-photo",
          caption: "from the bot",
        },
      });
      await expect(secretary.replyMedia(FRIEND, { copy: [6] })).rejects.toThrow(
        /message 6 of the owner's chat with the bot has no file/,
      );
    });

    it("refuses as the text reply does: the chats, the connection, the window", async () => {
      const photo = await file("p.jpg");
      const both = async () => {
        const text = await secretary.reply(FRIEND, "x").then(
          () => "sent",
          (error: Error) => error.message,
        );
        const media = await secretary.replyMedia(FRIEND, { files: [{ path: photo }] }).then(
          () => "sent",
          (error: Error) => error.message,
        );
        return { text, media };
      };
      const same = async (pattern: RegExp) => {
        const { text, media } = await both();
        expect(text).toMatch(pattern);
        expect(media).toBe(text);
      };
      await same(/not configured/);
      config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: false }] };
      await same(/not connected/);
      await connect();
      await same(/replies are off in this chat/);
      config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
      await connect({ rights: { can_read_messages: true } });
      await same(/does not let the bot reply/);
      await connect({ is_enabled: false });
      await same(/paused or ended/);
      await connect();
      // Out of Telegram's 24-hour window: the same explanation.
      const refuse = async (method: string): Promise<never> => {
        throw new GrammyError(
          `Call to '${method}' failed!`,
          { ok: false, error_code: 400, description: "Bad Request: BUSINESS_PEER_USAGE_MISSING" },
          method,
          {},
        );
      };
      deps.callApi = refuse;
      deps.callApiWithFiles = refuse;
      secretary = new Secretary(deps);
      await same(/only in chats where the other person wrote in the last 24 hours/);
      expect(
        calls.filter((call) => call.method !== "getBusinessConnection").map((c) => c.method),
      ).toEqual([]);
    });
  });

  it("lists when the other side last wrote, and the reply window by that record", async () => {
    config = { ...BASE, chats: [{ id: FRIEND, route: false, reply: true }] };
    await connect();
    await secretary.onUpdate(
      message({ from: { id: OWNER, is_bot: false, first_name: "Owner" }, text: "the owner first" }),
    );
    expect(secretary.chats()[0]).toMatchObject({ chatId: FRIEND, replyWindowOpen: false });
    expect(secretary.chats()[0]?.lastIncoming).toBeUndefined();
    await secretary.onUpdate(message({ text: "hello" }));
    expect(secretary.chats()[0]).toMatchObject({
      lastIncoming: 1_700_000_100_000,
      replyWindowOpen: true,
    });
    // A day after their last word: closed, by the record.
    clock = 1_700_000_100_000 + 24 * 60 * 60 * 1000;
    expect(secretary.chats()[0]).toMatchObject({
      lastIncoming: 1_700_000_100_000,
      replyWindowOpen: false,
    });
  });

  it("changes a chat's switches at runtime, over the config, and drops a change that matches it", async () => {
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: false }] };
    await connect();
    await secretary.onUpdate(message({ text: "seen" }));
    // By @username: resolved to the recorded chat's id.
    expect(secretary.setChat("@Friend", { route: false })).toEqual({
      action: "set",
      chat: String(FRIEND),
      route: false,
      reply: false,
      source: "runtime",
    });
    expect(store.settings.secretaryChats()).toEqual([
      { key: String(FRIEND), route: false, reply: false },
    ]);
    await secretary.onUpdate(message({ text: "quiet now" }));
    expect(delivered.map((e) => e.message.text)).toEqual(["seen"]);
    expect(secretary.setChat(String(FRIEND), { reply: true })).toMatchObject({
      route: false,
      reply: true,
      source: "runtime",
    });
    await secretary.reply(FRIEND, "as the owner");
    // Back to what the config says: the runtime setting goes.
    expect(secretary.setChat(String(FRIEND), { route: true, reply: false })).toMatchObject({
      source: "config",
    });
    expect(store.settings.secretaryChats()).toEqual([]);
    // A chat the config doesn't list, by a username never seen: kept by its username.
    expect(secretary.setChat("@someone_new", { reply: true })).toMatchObject({
      chat: "@someone_new",
      route: false,
      reply: true,
    });
    expect(() => secretary.setChat("nobody", { reply: true })).toThrow(/user id or an @username/);
    expect(() => secretary.setChat("12", {})).toThrow(/route or reply/);
    config = undefined;
    expect(() => secretary.setChat("12", { route: true })).toThrow(/not configured/);
  });

  it("answers /secretary: the chats and their switches, and changes them", async () => {
    expect(secretaryCommand(secretary, "", false)).toMatch(/isn't configured/);
    config = { ...BASE, chats: [{ id: HELPER_BOT, route: true, reply: false }] };
    await connect();
    await secretary.onUpdate(message({ text: "hi" }));
    const list = secretaryCommand(secretary, "", true);
    expect(list).toMatch(new RegExp(`${HELPER_BOT}: route on, reply off\n`));
    expect(list).toMatch(new RegExp(`${FRIEND} \\(Friend\\): route off, reply off`));
    expect(secretaryCommand(secretary, `reply ${FRIEND} on`, true)).toBe(
      `${FRIEND}: route off, reply on (kept here over the config).`,
    );
    expect(secretaryCommand(secretary, "", true)).toMatch(
      new RegExp(`${FRIEND} \\(Friend\\): route off, reply on \\(changed here\\)`),
    );
    expect(secretaryCommand(secretary, `route ${HELPER_BOT} on`, true)).toBe(
      `${HELPER_BOT}: route on, reply off (as the config says).`,
    );
    expect(secretaryCommand(secretary, "reply nobody on", true)).toMatch(/^Not changed: /);
    expect(secretaryCommand(secretary, "mute 1", true)).toMatch(/^\/secretary route/);
  });

  it("finds the chats only a backfill imported: listed for the role, counted in /secretary", async () => {
    config = { ...BASE, chats: [] };
    const imported = (chatId: number, messageId: number, name: string) => ({
      chatId,
      messageId,
      at: 1_600_000_000_000 + messageId,
      outgoing: false,
      chatName: name,
      from: { id: chatId },
      kind: "text",
      text: `from ${name}`,
    });
    // Before the owner connected the bot: the backfill's record alone.
    store.business.importHistory(
      "personal",
      [imported(201, 1, "Old"), imported(202, 2, "Older")],
      5,
    );
    expect(secretary.chats().map((chat) => [chat.chatId, chat.backfillOnly])).toEqual([
      [202, true],
      [201, true],
    ]);
    expect(secretary.history(201, { limit: 10 })).toMatchObject({
      chat: { chatId: 201, name: "Old", backfillOnly: true },
      messages: [{ messageId: 1, text: "from Old", backfilled: true }],
    });
    await connect();
    await secretary.onUpdate(message({ message_id: 3, text: "live" }));
    expect(secretary.chats()).toEqual([
      expect.objectContaining({ chatId: FRIEND, messages: 1 }),
      expect.objectContaining({ chatId: 202, backfilled: true, backfillOnly: true }),
      expect.objectContaining({ chatId: 201, backfilled: true, backfillOnly: true }),
    ]);
    expect(secretary.chats()[0]?.backfillOnly).toBeUndefined();
    // /secretary: too many for one message once a whole account is imported, so counted;
    // one with settings is listed, marked.
    let list = secretaryCommand(secretary, "", true);
    expect(list).toMatch(new RegExp(`${FRIEND} \\(Friend\\): route off, reply off`));
    expect(list).not.toMatch(/\b201\b/);
    expect(list).toMatch(/and 2 more chats only a backfill imported \(never seen live\)/);
    secretaryCommand(secretary, "route 201 on", true);
    list = secretaryCommand(secretary, "", true);
    expect(list).toMatch(/201 \(Old\), backfill only: route on, reply off \(changed here\)/);
    expect(list).toMatch(/and 1 more chat only a backfill imported/);
    // A cursor the record doesn't hold is refused.
    expect(() => secretary.history(201, { limit: 10, before: 99 })).toThrow(SecretaryError);
  });

  it("gives a chat only a backfill imported the default's switches, as any recorded chat", async () => {
    config = { ...BASE, chats: [], default: { route: true, reply: true } };
    await connect();
    store.business.importHistory(
      "personal",
      [
        {
          chatId: 201,
          messageId: 1,
          at: 1_600_000_000_000,
          outgoing: false,
          chatName: "Old",
          from: { id: 201 },
          kind: "text",
          text: "from Old",
        },
      ],
      5,
    );
    // Listed for the role with the default's switches, marked as such.
    expect(secretary.chats()).toEqual([
      expect.objectContaining({
        chatId: 201,
        route: true,
        reply: true,
        byDefault: true,
        backfillOnly: true,
      }),
    ]);
    expect(secretary.history(201, { limit: 10 }).chat).toMatchObject({
      reply: true,
      byDefault: true,
      backfillOnly: true,
    });
    // /secretary counts it, on the default; set on its own, it is listed.
    expect(secretaryCommand(secretary, "", true)).toMatch(
      /and 1 more chat only a backfill imported \(never seen live\), on the default/,
    );
    secretaryCommand(secretary, "reply 201 off", true);
    expect(secretaryCommand(secretary, "", true)).toMatch(
      /201 \(Old\), backfill only: route on, reply off \(changed here\)/,
    );
    await expect(secretary.reply(201, "x")).rejects.toThrow(/replies are off/);
    // Back on the default (reply on): the role may answer there, as in any chat not listed;
    // its answer is then chat automation's record, so the chat is no longer backfill-only.
    secretaryCommand(secretary, "reply 201 on", true);
    await secretary.reply(201, "answered by default");
    expect(calls.at(-1)).toMatchObject({ method: "sendMessage", params: { chat_id: 201 } });
    expect(secretary.chats()[0]?.backfillOnly).toBeUndefined();
  });

  it("applies secretary.default to chats not listed, new ones included; a listed chat keeps its own", async () => {
    const STRANGER = 88;
    const stranger = { id: STRANGER, type: "private", first_name: "New", username: "newcomer" };
    const fromStranger = { id: STRANGER, is_bot: false, first_name: "New" };
    // Without a default: a new chat is only recorded, and can't be answered.
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: false }] };
    await connect();
    await secretary.onUpdate(message({ chat: stranger, from: fromStranger, text: "first" }));
    expect(delivered).toEqual([]);
    await expect(secretary.reply(STRANGER, "x")).rejects.toThrow(/replies are off/);

    // With one: the new chat is routed and may be answered; the listed chat keeps reply off.
    config = { ...config, default: { route: true, reply: true } };
    await secretary.onUpdate(message({ chat: stranger, from: fromStranger, text: "second" }));
    await secretary.onUpdate(message({ text: "listed" }));
    expect(delivered.map((e) => [e.chat.id, e.message.text, e.canReply])).toEqual([
      [STRANGER, "second", true],
      [FRIEND, "listed", false],
    ]);
    await secretary.reply(STRANGER, "answered by default");
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/replies are off/);
    // A chat listed by username alone keeps its entry's own defaults (route on, reply off).
    config = { ...config, chats: [{ username: "newcomer", route: true, reply: false }] };
    await expect(secretary.reply(STRANGER, "x")).rejects.toThrow(/replies are off/);
    expect(secretary.chats().find((c) => c.chatId === STRANGER)).toMatchObject({
      route: true,
      reply: false,
    });
    expect(secretary.chats().find((c) => c.chatId === FRIEND)).toMatchObject({
      route: true,
      reply: true,
      byDefault: true,
    });

    // exclude wins: an excluded chat is never recorded, so the default never applies.
    config = { ...config, exclude: { chatIds: [99], usernames: [], senders: [], kinds: [] } };
    await secretary.onUpdate(
      message({
        chat: { id: 99, type: "private", first_name: "Hidden" },
        from: { id: 99, is_bot: false, first_name: "Hidden" },
        text: "hidden",
      }),
    );
    expect(delivered.map((e) => e.chat.id)).not.toContain(99);
    expect(store.business.messages("conn-1", 99, 10)).toEqual([]);
  });

  it("sets the default at runtime with *, over the config, kept across a restart", async () => {
    config = { ...BASE, chats: [{ id: HELPER_BOT, route: true, reply: false }] };
    await connect();
    expect(secretaryCommand(secretary, "", true)).toMatch(
      /^Default \(\*, every chat not listed\): route off, reply off: chats not listed don't come to the secretary; no replies in chats not listed\./,
    );
    expect(secretaryCommand(secretary, "reply * on", true)).toBe(
      "Default (*, every chat not listed): route off, reply on (kept here over the config).",
    );
    expect(store.settings.secretaryDefault()).toEqual({ route: false, reply: true });
    expect(store.settings.secretaryChats()).toEqual([]);
    expect(logs).toContainEqual({
      event: "secretary.default_set",
      text: "the secretary default for chats not listed changed: route off, reply on",
      attributes: { route: false, reply: true, runtime: true },
    });
    await secretary.onUpdate(message({ text: "not routed" }));
    expect(delivered).toEqual([]);
    await secretary.reply(FRIEND, "allowed by the default");
    const status = secretaryCommand(secretary, "", true);
    expect(status).toMatch(
      /^Default \(\*, every chat not listed\): route off, reply on \(changed here\): chats not listed don't come to the secretary; replies allowed in every chat not listed, new ones included\./,
    );
    expect(status).toMatch(new RegExp(`${FRIEND} \\(Friend\\): route off, reply on \\(default\\)`));
    expect(status).toMatch(new RegExp(`${HELPER_BOT}: route on, reply off\n`));

    // A chat set on its own, against the default, is kept as a runtime setting.
    expect(secretary.setChat(String(FRIEND), { reply: false })).toMatchObject({
      reply: false,
      source: "runtime",
    });
    // Back to the default's value: the chat's own setting goes.
    expect(secretary.setChat(String(FRIEND), { reply: true })).toMatchObject({
      source: "config",
    });
    expect(store.settings.secretaryChats()).toEqual([]);

    // A restart: the runtime default is read back from the store.
    store.close();
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    secretary = new Secretary({ ...deps, store: store.business });
    expect(secretary.defaultSwitches()).toEqual({ route: false, reply: true, source: "runtime" });
    await secretary.reply(FRIEND, "still allowed");

    // The runtime default wins over secretary.default; set back to the config, it goes.
    config = { ...config, default: { route: true, reply: false } };
    expect(secretary.defaultSwitches().source).toBe("runtime");
    expect(secretary.setChat("*", { route: true, reply: false })).toEqual({
      action: "set",
      chat: "*",
      route: true,
      reply: false,
      source: "config",
    });
    expect(store.settings.secretaryDefault()).toBeUndefined();
    expect(secretaryCommand(secretary, "", true)).toMatch(
      /^Default \(\*, every chat not listed\): route on, reply off \(secretary\.default\)/,
    );
    await expect(secretary.reply(FRIEND, "x")).rejects.toThrow(/replies are off/);
    expect(() => secretary.setChat("*", {})).toThrow(/route or reply/);
  });

  it("routes a chat with a bot like any other: no peer loop guard", async () => {
    config = { ...BASE, chats: [{ id: HELPER_BOT, route: true, reply: false }] };
    await connect();
    const botChat = { id: HELPER_BOT, type: "private", first_name: "Helper", username: "help_bot" };
    const fromBot = { id: HELPER_BOT, is_bot: true, first_name: "Helper" };
    for (let i = 0; i < 3; i += 1) {
      await secretary.onUpdate(message({ chat: botChat, from: fromBot }));
    }
    expect(delivered).toHaveLength(3);
    expect(delivered[0]?.chat.bot).toBe(true);
    expect(told).toHaveLength(1);
    await secretary.onUpdate(message({ chat: botChat, from: { id: OWNER, is_bot: false } }));
    await secretary.onUpdate(message({ chat: botChat, from: fromBot }));
    expect(delivered).toHaveLength(5);
    expect(store.business.messages("conn-1", HELPER_BOT, 10)).toHaveLength(5);
    // The owner's own message there is known to go to a bot, for the observers and the list.
    expect(observed.filter((o) => o.chatId === HELPER_BOT).every((o) => o.chatBot === true)).toBe(
      true,
    );
    expect(secretary.chats()).toEqual([expect.objectContaining({ chatId: HELPER_BOT, bot: true })]);
    expect(secretary.chats()[0]?.person).toBeUndefined();
  });

  it("marks deletions, and reads chats and history for the role", async () => {
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
    await connect();
    await secretary.onUpdate(message({ message_id: 50, text: "gone soon" }));
    await secretary.onUpdate({
      kind: "deleted",
      connectionId: "conn-1",
      chatId: FRIEND,
      messageIds: [50],
    });
    expect(secretary.chats()).toEqual([
      expect.objectContaining({
        chatId: FRIEND,
        person: true,
        route: true,
        reply: true,
        messages: 1,
      }),
    ]);
    expect(secretary.history(FRIEND, { limit: 10 }).messages).toMatchObject([
      { messageId: 50, deletedAt: 1_700_000_500_000 },
    ]);
  });
});

describe("Secretary: edits, deletions and others' connections", () => {
  let dir: string;
  let store: MessageStore;
  let config: SecretaryConfig | undefined;
  let delivered: BusinessMessageEvent[];
  let calls: { method: string; params: Record<string, unknown> }[];
  let deliverEdits: { debounceMs: number; model: string } | undefined;
  let timers: (() => void)[];
  let clock: number;
  let secretary: Secretary;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-secretary-edits-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
    delivered = [];
    calls = [];
    deliverEdits = undefined;
    timers = [];
    // Close to the messages' send time, so their edits are not "over a day old".
    clock = 1_700_000_500_000;
    secretary = new Secretary({
      botId: BOT,
      ownerId: OWNER,
      config: () => config,
      store: store.business,
      callApi: async (method, params) => {
        calls.push({ method, params });
        return { message_id: 1, date: 1 };
      },
      tellOwner: async () => {},
      deliver: (event) => delivered.push(event),
      log: () => {},
      deliverEdits: () => deliverEdits,
      setTimer: (_ms, run) => {
        timers.push(run);
        return {
          cancel: () => {
            const at = timers.indexOf(run);
            if (at >= 0) {
              timers.splice(at, 1);
            }
          },
        };
      },
      now: () => clock,
    });
    const update = businessUpdateOf({ update_id: 1, business_connection: connectionRaw() });
    if (update === undefined || update === "invalid") {
      throw new Error("bad connection");
    }
    await secretary.onUpdate(update);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const fire = () => {
    for (const run of timers.splice(0)) {
      run();
    }
  };

  it("keeps every version of an edited message, and stores edits only without deliver-edits", async () => {
    await secretary.onUpdate(message({ message_id: 7, text: "I'll pay 100" }));
    await secretary.onUpdate(message({ message_id: 7, text: "I'll pay 10" }, true));
    await secretary.onUpdate(message({ message_id: 7, text: "I never said that" }, true));
    fire();
    expect(delivered.map((event) => event.message.text)).toEqual(["I'll pay 100"]);
    const [kept] = secretary.history(FRIEND, { limit: 10 }).messages;
    expect(kept?.text).toBe("I never said that");
    expect(kept?.versions?.map((version) => version.text)).toEqual(["I'll pay 100", "I'll pay 10"]);
  });

  it("passes a routed message's edit on by the bot's edit rules: debounced, with the text the role got", async () => {
    deliverEdits = { debounceMs: 30_000, model: "haiku" };
    await secretary.onUpdate(message({ message_id: 8, text: "meet at 5" }));
    await secretary.onUpdate(message({ message_id: 8, text: "meet at 6" }, true));
    await secretary.onUpdate(message({ message_id: 8, text: "meet at 7" }, true));
    expect(delivered).toHaveLength(1);
    fire();
    expect(delivered).toHaveLength(2);
    expect(delivered[1]).toMatchObject({
      edited: true,
      previous: "meet at 5",
      model: "haiku",
      message: { messageId: 8, text: "meet at 7" },
    });
    // Edited and back to what the role got within the debounce: nothing to pass on.
    await secretary.onUpdate(message({ message_id: 8, text: "meet at 8" }, true));
    await secretary.onUpdate(message({ message_id: 8, text: "meet at 7" }, true));
    fire();
    expect(delivered).toHaveLength(2);
  });

  it("never passes on edits of messages it didn't route", async () => {
    deliverEdits = { debounceMs: 30_000, model: "haiku" };
    config = { ...BASE, chats: [] };
    await secretary.onUpdate(message({ message_id: 9, text: "a" }));
    config = { ...BASE, chats: [{ id: FRIEND, route: true, reply: true }] };
    await secretary.onUpdate(message({ message_id: 9, text: "b" }, true));
    fire();
    expect(delivered).toEqual([]);
    expect(secretary.history(FRIEND, { limit: 10 }).messages[0]?.versions).toHaveLength(1);
  });

  it("records deletions only, unless deletions: notify", async () => {
    const deleted = {
      kind: "deleted" as const,
      connectionId: "conn-1",
      chatId: FRIEND,
      messageIds: [20, 21],
    };
    await secretary.onUpdate(message({ message_id: 20, text: "first" }));
    await secretary.onUpdate(message({ message_id: 21, text: "second" }));
    await secretary.onUpdate(deleted);
    expect(delivered).toHaveLength(2);
    config = { ...BASE, deletions: "notify", chats: [{ id: FRIEND, route: true, reply: true }] };
    await secretary.onUpdate(deleted);
    expect(delivered[2]).toMatchObject({
      deleted: [20, 21],
      message: { messageId: 20, text: "first" },
      canReply: false,
    });
  });

  it("refuses someone else's connection politely, at most once a day", async () => {
    const stranger = { id: "theirs", user: { id: 9, first_name: "Stranger" }, user_chat_id: 9 };
    const connect = async () => {
      const update = businessUpdateOf({
        update_id: 2,
        business_connection: connectionRaw(stranger),
      });
      if (update === undefined || update === "invalid") {
        throw new Error("bad connection");
      }
      await secretary.onUpdate(update);
    };
    await connect();
    await secretary.onUpdate(message({ connection: "theirs" }));
    const refusals = () => calls.filter((call) => call.method === "sendMessage");
    expect(refusals()).toEqual([
      { method: "sendMessage", params: { chat_id: 9, text: "Not yours, sorry." } },
    ]);
    clock += 24 * 60 * 60 * 1000;
    await secretary.onUpdate(message({ connection: "theirs" }));
    expect(refusals()).toHaveLength(2);
    expect(delivered).toEqual([]);
    expect(store.business.chats("theirs")).toEqual([]);
  });
});

describe("the business tables", () => {
  it("upgrades a schema 67 store: earlier versions, routed marks, refusals", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-business-store-"));
    const file = path.join(dir, "bot.sqlite");
    try {
      MessageStore.open(file).close();
      const db = new DatabaseSync(file);
      db.exec(
        "DROP TABLE business_message_edits; DROP TABLE business_messages; DROP TABLE business_connections; PRAGMA user_version = 66",
      );
      db.close();
      // Back to 67 as it shipped, then the step to 68.
      MessageStore.open(file).close();
      const old = new DatabaseSync(file);
      old.exec(
        "DROP TABLE business_message_edits; ALTER TABLE business_messages DROP COLUMN routed; ALTER TABLE business_connections DROP COLUMN refused_at; PRAGMA user_version = 67",
      );
      old.close();
      const store = MessageStore.open(file);
      store.business.putConnection({
        id: "c",
        userId: 1,
        enabled: true,
        rights: [],
        date: 1,
        updatedAt: 2,
      });
      store.business.noteRefused(1, 5);
      expect(store.business.refusedAt(1)).toBe(5);
      const row = {
        connectionId: "c",
        chatId: 2,
        messageId: 3,
        outgoing: false,
        byBot: false,
        kind: "text",
        date: 1,
      };
      store.business.record({ ...row, text: "a" }, 1);
      store.business.markRouted("c", 2, 3);
      expect(store.business.record({ ...row, text: "b" }, 2, 2)).toMatchObject({
        routed: true,
        text: "a",
      });
      expect(store.business.versions("c", 2, 3)).toEqual([
        { kind: "text", text: "a", validFrom: 1, replacedAt: 2 },
      ]);
      store.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("upgrades a schema 82 store: its connections' bot is not known", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-business-store-"));
    const file = path.join(dir, "bot.sqlite");
    try {
      MessageStore.open(file).close();
      const db = new DatabaseSync(file);
      db.exec("ALTER TABLE business_connections DROP COLUMN bot_id; PRAGMA user_version = 82");
      db.prepare(
        `INSERT INTO business_connections (id, user_id, enabled, rights, date, updated_at)
         VALUES ('c', 1, 1, '["can_reply"]', 1, 2)`,
      ).run();
      db.close();
      const store = MessageStore.open(file);
      expect(store.business.connection("c")).toMatchObject({ id: "c", enabled: true });
      expect(store.business.connection("c")?.botId).toBeUndefined();
      store.business.setConnectionBot("c", 7);
      expect(store.business.connection("c")?.botId).toBe(7);
      // A report without a bot keeps the one known.
      store.business.putConnection({
        id: "c",
        userId: 1,
        enabled: false,
        rights: [],
        date: 1,
        updatedAt: 3,
      });
      expect(store.business.connection("c")?.botId).toBe(7);
      expect(store.settings.lastBotId()).toBeUndefined();
      store.settings.setLastBotId(7, 1);
      expect(store.settings.lastBotId()).toBe(7);
      store.close();
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("upgrades a schema 66 store", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-business-store-"));
    const file = path.join(dir, "bot.sqlite");
    try {
      MessageStore.open(file).close();
      const db = new DatabaseSync(file);
      db.exec(
        "DROP TABLE business_message_edits; DROP TABLE business_messages; DROP TABLE business_connections; PRAGMA user_version = 66",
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
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
      check.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("upgrades a schema 76 store: what it recorded is chat automation's; a backfill joins it once", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-business-store-"));
    const file = path.join(dir, "bot.sqlite");
    try {
      const before = MessageStore.open(file);
      const live = {
        connectionId: "c",
        chatId: 2,
        messageId: 3,
        outgoing: false,
        byBot: false,
        from: { id: 2 },
        kind: "text",
        text: "live",
        date: 10,
      };
      before.business.record(live, 11);
      before.close();
      const db = new DatabaseSync(file);
      db.exec(
        "DROP INDEX business_messages_by_message; ALTER TABLE business_messages DROP COLUMN source; PRAGMA user_version = 76",
      );
      db.close();
      const store = MessageStore.open(file);
      // The backfill brings message 3 again (left as chat automation has it), and older ones.
      const imported = store.business.importHistory(
        "personal",
        [
          {
            chatId: 2,
            messageId: 3,
            at: 10,
            outgoing: false,
            kind: "text",
            text: "fetched",
          },
          {
            chatId: 2,
            messageId: 2,
            at: 5,
            outgoing: true,
            chatName: "Anna",
            from: { id: 1 },
            kind: "text",
            text: "older",
          },
        ],
        20,
      );
      expect(imported).toBe(1);
      expect(store.business.stored({ limit: 10 }).map((row) => [row.messageId, row.text])).toEqual([
        [2, "older"],
        [3, "live"],
      ]);
      // An edit chat automation sees live of a backfilled message: one record, chat automation's.
      store.business.record(
        { ...live, messageId: 2, outgoing: true, text: "edited", date: 5 },
        30,
        30,
      );
      expect(store.business.stored({ limit: 10 }).map((row) => [row.messageId, row.text])).toEqual([
        [2, "edited"],
        [3, "live"],
      ]);
      store.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
