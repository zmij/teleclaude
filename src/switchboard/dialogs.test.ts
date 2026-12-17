import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DialogEndReason } from "../shared/code-commands.js";
import { type Dialog, Dialogs, dialogView } from "./dialogs.js";
import { MessageStore } from "./store.js";

const KEY = { chatId: -100, threadId: 7, userId: 42 };
const OPTIONS = { chatType: "supergroup", user: { name: "Ann" }, timeoutMs: 60_000 };

describe("dialogs", () => {
  let dir: string;
  let file: string;
  let store: MessageStore | undefined;
  let ended: { command: string; reason: DialogEndReason; state?: unknown }[];

  const open = (now?: () => number) => {
    store ??= MessageStore.open(file);
    return new Dialogs({
      store: store.dialogs,
      onEnd: (dialog: Dialog, reason) =>
        ended.push({
          command: dialog.command,
          reason,
          ...(dialog.state !== undefined && { state: dialog.state }),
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
    const dialogs = open(() => now);
    const { id } = dialogs.start("ask", KEY, { ...OPTIONS, state: { step: 1 } });
    expect(dialogs.newestOf("ask", KEY)).toMatchObject({
      id,
      command: "ask",
      state: { step: 1 },
      startedAt: 1_000_000,
      expiresAt: 1_060_000,
    });
    expect(dialogs.newestOf("other", KEY)).toBeUndefined();
    expect(dialogs.at({ ...KEY, threadId: undefined })).toEqual([]);
    expect(dialogs.at({ ...KEY, userId: 43 })).toEqual([]);

    expect(dialogs.set(id, { step: 2 })).toBe(true);
    expect(dialogs.set(id + 100, { step: 9 })).toBe(false);
    dialogs.prompt(id, 555);
    now += 30_000;
    const touched = dialogs.touch(id);
    expect(touched).toMatchObject({ state: { step: 2 }, prompt: 555, expiresAt: 1_090_000 });
    expect(touched === undefined ? undefined : dialogView(touched)).toEqual({
      id,
      state: { step: 2 },
      started: new Date(1_000_000).toISOString(),
      expires: new Date(1_090_000).toISOString(),
      prompt: 555,
    });
    expect(dialogs.set(id, undefined)).toBe(true);
    expect(dialogs.byId(id)?.state).toBeUndefined();
  });

  it("restarts the command's own silently, and replaces another command's with an end run", () => {
    const dialogs = open();
    const first = dialogs.start("ask", KEY, { ...OPTIONS, state: "first" });
    const second = dialogs.start("ask", KEY, { ...OPTIONS, state: "second" });
    expect(ended).toEqual([]);
    expect(dialogs.byId(first.id)).toBeUndefined();
    expect(dialogs.at(KEY).map((one) => one.id)).toEqual([second.id]);
    dialogs.start("spawn", KEY, OPTIONS);
    expect(ended).toEqual([{ command: "ask", reason: "replaced", state: "second" }]);
    expect(dialogs.at(KEY).map((one) => one.command)).toEqual(["spawn"]);
  });

  it("keeps several of a concurrent command, routing by the prompt replied to, else the newest", () => {
    const dialogs = open();
    const concurrent = { ...OPTIONS, mode: "concurrent" as const };
    const a = dialogs.start("ask", KEY, { ...concurrent, state: "a" });
    dialogs.prompt(a.id, 900);
    const b = dialogs.start("ask", KEY, { ...concurrent, state: "b" });
    dialogs.prompt(b.id, 901);
    expect(dialogs.at(KEY).map((one) => one.id)).toEqual([a.id, b.id]);
    expect(dialogs.forMessage(KEY, 900)?.id).toBe(a.id);
    expect(dialogs.forMessage(KEY, 901)?.id).toBe(b.id);
    expect(dialogs.forMessage(KEY, 12345)?.id).toBe(b.id);
    expect(dialogs.forMessage(KEY, undefined)?.id).toBe(b.id);
    expect(dialogs.newestOf("ask", KEY)?.id).toBe(b.id);
    // Another person's prompt is not theirs.
    expect(dialogs.forMessage({ ...KEY, userId: 9 }, 900)).toBeUndefined();
    dialogs.sent(a.id, [300, 301]);
    expect(dialogs.forPress("ask", KEY, 301)?.id).toBe(a.id);
    expect(dialogs.forPress("other", KEY, 301)).toBeUndefined();
    expect(dialogs.forPress("ask", { ...KEY, userId: 9 }, 301)).toBeUndefined();
    expect(dialogs.forPress("ask", KEY, 999)).toBeUndefined();
    dialogs.taken(a.id, 77);
    expect(dialogs.takenBy(KEY.chatId, 77)?.id).toBe(a.id);
    expect(dialogs.end(a.id)).toBe(true);
    expect(dialogs.takenBy(KEY.chatId, 77)).toBeUndefined();
    expect(dialogs.forMessage(KEY, 900)?.id).toBe(b.id);
    expect(ended).toEqual([]);
  });

  it("ends as the command asks with no end run, and otherwise with one", () => {
    const dialogs = open();
    const first = dialogs.start("ask", KEY, OPTIONS);
    expect(dialogs.end(first.id)).toBe(true);
    expect(dialogs.end(first.id)).toBe(false);
    expect(ended).toEqual([]);
    const second = dialogs.start("ask", KEY, OPTIONS);
    expect(dialogs.close(second.id, "cancelled")?.command).toBe("ask");
    expect(dialogs.close(second.id, "cancelled")).toBeUndefined();
    expect(ended).toEqual([{ command: "ask", reason: "cancelled" }]);
  });

  it("ends one idle past its timeout, and each touch restarts the clock", () => {
    vi.useFakeTimers({ now: 5_000_000 });
    const dialogs = open();
    const first = dialogs.start("ask", KEY, OPTIONS);
    const other = dialogs.start("ask", { ...KEY, userId: 7 }, { ...OPTIONS, timeoutMs: 120_000 });
    vi.advanceTimersByTime(45_000);
    dialogs.touch(first.id);
    vi.advanceTimersByTime(45_000);
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(20_000);
    expect(ended).toEqual([{ command: "ask", reason: "timeout" }]);
    expect(dialogs.byId(other.id)).toBeDefined();
    vi.advanceTimersByTime(20_000);
    expect(ended.map((one) => one.reason)).toEqual(["timeout", "timeout"]);
    expect(dialogs.at(KEY)).toEqual([]);
    dialogs.stop();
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

  it("upgrades a schema 55 store with the dialogs table", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE dialogs; DROP TABLE dialog_messages; PRAGMA user_version = 55");
    db.close();

    const dialogs = open();
    expect(dialogs.at(KEY)).toEqual([]);
    dialogs.start("ask", KEY, OPTIONS);
    expect(dialogs.at(KEY)[0]?.command).toBe("ask");
    dialogs.stop();
    store?.close();
    store = undefined;
    const check = new DatabaseSync(file);
    expect(
      (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    ).toBe(60);
    check.close();
  });
});
