import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationEndReason } from "../shared/code-commands.js";
import { type Conversation, Conversations, conversationView } from "./conversations.js";
import { MessageStore } from "./store.js";

const KEY = { chatId: -100, threadId: 7, userId: 42 };
const OPTIONS = { chatType: "supergroup", user: { name: "Ann" }, timeoutMs: 60_000 };

describe("conversations", () => {
  let dir: string;
  let file: string;
  let store: MessageStore | undefined;
  let ended: { command: string; reason: ConversationEndReason; state?: unknown }[];

  const open = (now?: () => number) => {
    store ??= MessageStore.open(file);
    return new Conversations({
      store: store.conversations,
      onEnd: (conversation: Conversation, reason) =>
        ended.push({
          command: conversation.command,
          reason,
          ...(conversation.state !== undefined && { state: conversation.state }),
        }),
      ...(now !== undefined && { now }),
    });
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-conv-"));
    file = path.join(dir, "bot.sqlite");
    ended = [];
  });

  afterEach(async () => {
    vi.useRealTimers();
    store?.close();
    store = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("opens one per chat, topic and person, keeping state and prompt", () => {
    let now = 1_000_000;
    const conversations = open(() => now);
    const { id } = conversations.start("ask", KEY, { ...OPTIONS, state: { step: 1 } });
    expect(conversations.newestOf("ask", KEY)).toMatchObject({
      id,
      command: "ask",
      state: { step: 1 },
      startedAt: 1_000_000,
      expiresAt: 1_060_000,
    });
    expect(conversations.newestOf("other", KEY)).toBeUndefined();
    expect(conversations.at({ ...KEY, threadId: undefined })).toEqual([]);
    expect(conversations.at({ ...KEY, userId: 43 })).toEqual([]);

    expect(conversations.set(id, { step: 2 })).toBe(true);
    expect(conversations.set(id + 100, { step: 9 })).toBe(false);
    conversations.prompt(id, 555);
    now += 30_000;
    const touched = conversations.touch(id);
    expect(touched).toMatchObject({ state: { step: 2 }, prompt: 555, expiresAt: 1_090_000 });
    expect(touched === undefined ? undefined : conversationView(touched)).toEqual({
      id,
      state: { step: 2 },
      started: new Date(1_000_000).toISOString(),
      expires: new Date(1_090_000).toISOString(),
      prompt: 555,
    });
    expect(conversations.set(id, undefined)).toBe(true);
    expect(conversations.byId(id)?.state).toBeUndefined();
  });

  it("restarts the command's own silently, and replaces another command's with an end run", () => {
    const conversations = open();
    const first = conversations.start("ask", KEY, { ...OPTIONS, state: "first" });
    const second = conversations.start("ask", KEY, { ...OPTIONS, state: "second" });
    expect(ended).toEqual([]);
    expect(conversations.byId(first.id)).toBeUndefined();
    expect(conversations.at(KEY).map((one) => one.id)).toEqual([second.id]);
    conversations.start("spawn", KEY, OPTIONS);
    expect(ended).toEqual([{ command: "ask", reason: "replaced", state: "second" }]);
    expect(conversations.at(KEY).map((one) => one.command)).toEqual(["spawn"]);
  });

  it("keeps several of a concurrent command, routing by the prompt replied to, else the newest", () => {
    const conversations = open();
    const concurrent = { ...OPTIONS, mode: "concurrent" as const };
    const a = conversations.start("ask", KEY, { ...concurrent, state: "a" });
    conversations.prompt(a.id, 900);
    const b = conversations.start("ask", KEY, { ...concurrent, state: "b" });
    conversations.prompt(b.id, 901);
    expect(conversations.at(KEY).map((one) => one.id)).toEqual([a.id, b.id]);
    expect(conversations.forMessage(KEY, 900)?.id).toBe(a.id);
    expect(conversations.forMessage(KEY, 901)?.id).toBe(b.id);
    expect(conversations.forMessage(KEY, 12345)?.id).toBe(b.id);
    expect(conversations.forMessage(KEY, undefined)?.id).toBe(b.id);
    expect(conversations.newestOf("ask", KEY)?.id).toBe(b.id);
    // Another person's prompt is not theirs.
    expect(conversations.forMessage({ ...KEY, userId: 9 }, 900)).toBeUndefined();
    conversations.sent(a.id, [300, 301]);
    expect(conversations.forPress("ask", KEY, 301)?.id).toBe(a.id);
    expect(conversations.forPress("other", KEY, 301)).toBeUndefined();
    expect(conversations.forPress("ask", { ...KEY, userId: 9 }, 301)).toBeUndefined();
    expect(conversations.forPress("ask", KEY, 999)).toBeUndefined();
    conversations.taken(a.id, 77);
    expect(conversations.takenBy(KEY.chatId, 77)?.id).toBe(a.id);
    expect(conversations.end(a.id)).toBe(true);
    expect(conversations.takenBy(KEY.chatId, 77)).toBeUndefined();
    expect(conversations.forMessage(KEY, 900)?.id).toBe(b.id);
    expect(ended).toEqual([]);
  });

  it("ends as the command asks with no end run, and otherwise with one", () => {
    const conversations = open();
    const first = conversations.start("ask", KEY, OPTIONS);
    expect(conversations.end(first.id)).toBe(true);
    expect(conversations.end(first.id)).toBe(false);
    expect(ended).toEqual([]);
    const second = conversations.start("ask", KEY, OPTIONS);
    expect(conversations.close(second.id, "cancelled")?.command).toBe("ask");
    expect(conversations.close(second.id, "cancelled")).toBeUndefined();
    expect(ended).toEqual([{ command: "ask", reason: "cancelled" }]);
  });

  it("ends one idle past its timeout, and each touch restarts the clock", () => {
    vi.useFakeTimers({ now: 5_000_000 });
    const conversations = open();
    const first = conversations.start("ask", KEY, OPTIONS);
    const other = conversations.start(
      "ask",
      { ...KEY, userId: 7 },
      { ...OPTIONS, timeoutMs: 120_000 },
    );
    vi.advanceTimersByTime(45_000);
    conversations.touch(first.id);
    vi.advanceTimersByTime(45_000);
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(20_000);
    expect(ended).toEqual([{ command: "ask", reason: "timeout" }]);
    expect(conversations.byId(other.id)).toBeDefined();
    vi.advanceTimersByTime(20_000);
    expect(ended.map((one) => one.reason)).toEqual(["timeout", "timeout"]);
    expect(conversations.at(KEY)).toEqual([]);
    conversations.stop();
  });

  it("keeps them across a restart, ending those that expired while it was down", () => {
    let now = 1_000_000;
    const first = open(() => now);
    first.start("ask", KEY, { ...OPTIONS, state: { kept: true } });
    first.start("long", { ...KEY, userId: 9 }, { ...OPTIONS, timeoutMs: 600_000 });
    first.stop();
    store?.close();
    store = undefined;

    now += 120_000;
    const second = open(() => now);
    second.sweep();
    expect(ended).toEqual([{ command: "ask", reason: "timeout", state: { kept: true } }]);
    expect(second.newestOf("long", { ...KEY, userId: 9 })).toMatchObject({
      chatType: "supergroup",
    });
    second.stop();
  });

  it("upgrades a schema 55 store with the conversations table", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE conversations; DROP TABLE conversation_messages; PRAGMA user_version = 55");
    db.close();

    const conversations = open();
    expect(conversations.at(KEY)).toEqual([]);
    conversations.start("ask", KEY, OPTIONS);
    expect(conversations.at(KEY)[0]?.command).toBe("ask");
    conversations.stop();
    store?.close();
    store = undefined;
    const check = new DatabaseSync(file);
    expect(
      (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    ).toBe(56);
    check.close();
  });
});
