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
    conversations.start("ask", KEY, { ...OPTIONS, state: { step: 1 } });
    expect(conversations.of("ask", KEY)).toMatchObject({
      command: "ask",
      state: { step: 1 },
      startedAt: 1_000_000,
      expiresAt: 1_060_000,
    });
    expect(conversations.of("other", KEY)).toBeUndefined();
    expect(conversations.get({ ...KEY, threadId: undefined })).toBeUndefined();
    expect(conversations.get({ ...KEY, userId: 43 })).toBeUndefined();

    expect(conversations.set("ask", KEY, { step: 2 })).toBe(true);
    expect(conversations.set("other", KEY, { step: 9 })).toBe(false);
    conversations.prompt("ask", KEY, 555);
    now += 30_000;
    const touched = conversations.touch("ask", KEY);
    expect(touched).toMatchObject({ state: { step: 2 }, prompt: 555, expiresAt: 1_090_000 });
    expect(touched === undefined ? undefined : conversationView(touched)).toEqual({
      state: { step: 2 },
      started: new Date(1_000_000).toISOString(),
      expires: new Date(1_090_000).toISOString(),
      prompt: 555,
    });
    expect(conversations.set("ask", KEY, undefined)).toBe(true);
    expect(conversations.of("ask", KEY)?.state).toBeUndefined();
  });

  it("replaces one open at the same place, with an end run for it", () => {
    const conversations = open();
    conversations.start("ask", KEY, { ...OPTIONS, state: "first" });
    conversations.start("ask", KEY, { ...OPTIONS, state: "second" });
    conversations.start("spawn", KEY, OPTIONS);
    expect(ended).toEqual([
      { command: "ask", reason: "replaced", state: "first" },
      { command: "ask", reason: "replaced", state: "second" },
    ]);
    expect(conversations.of("spawn", KEY)).toBeDefined();
  });

  it("ends as the command asks with no end run, and otherwise with one", () => {
    const conversations = open();
    conversations.start("ask", KEY, OPTIONS);
    expect(conversations.end("other", KEY)).toBe(false);
    expect(conversations.end("ask", KEY)).toBe(true);
    expect(conversations.end("ask", KEY)).toBe(false);
    expect(ended).toEqual([]);
    conversations.start("ask", KEY, OPTIONS);
    expect(conversations.close(KEY, "cancelled")?.command).toBe("ask");
    expect(conversations.close(KEY, "cancelled")).toBeUndefined();
    expect(ended).toEqual([{ command: "ask", reason: "cancelled" }]);
  });

  it("ends one idle past its timeout, and each touch restarts the clock", () => {
    vi.useFakeTimers({ now: 5_000_000 });
    const conversations = open();
    conversations.start("ask", KEY, OPTIONS);
    conversations.start("ask", { ...KEY, userId: 7 }, { ...OPTIONS, timeoutMs: 120_000 });
    vi.advanceTimersByTime(45_000);
    conversations.touch("ask", KEY);
    vi.advanceTimersByTime(45_000);
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(20_000);
    expect(ended).toEqual([{ command: "ask", reason: "timeout" }]);
    expect(conversations.get({ ...KEY, userId: 7 })).toBeDefined();
    vi.advanceTimersByTime(20_000);
    expect(ended.map((one) => one.reason)).toEqual(["timeout", "timeout"]);
    expect(conversations.get(KEY)).toBeUndefined();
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
    expect(second.of("long", { ...KEY, userId: 9 })).toMatchObject({ chatType: "supergroup" });
    second.stop();
  });

  it("upgrades a schema 55 store with the conversations table", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE conversations; PRAGMA user_version = 55");
    db.close();

    const conversations = open();
    expect(conversations.get(KEY)).toBeUndefined();
    conversations.start("ask", KEY, OPTIONS);
    expect(conversations.get(KEY)?.command).toBe("ask");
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
