import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EnvoyLinkEvent, HistoryMessage } from "../shared/envoy.js";
import type { ExcludeFilter } from "../shared/exclude.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { envoyConnectionId, envoyNoteFileId } from "./business-store.js";
import { type EnvoyBackfillDeps, EnvoyBackfills, parseBackfillArgs } from "./envoy-backfill.js";
import { MessageStore } from "./store.js";

const message = (over: Partial<HistoryMessage> & { messageId: number }): HistoryMessage => ({
  chatId: 7,
  at: 1_000 + over.messageId,
  outgoing: false,
  from: { id: 7, name: "Ann" },
  kind: "text",
  text: `private words ${over.messageId}`,
  ...over,
});

describe("the owner's backfill, on the switchboard", () => {
  let dir: string;
  let store: MessageStore;
  let sent: EnvoyLinkEvent[];
  let shown: string[];
  let logs: string[];
  let spans: SpanRecord[];
  let secretary: { exclude?: ExcludeFilter } | undefined;
  let linked: boolean;
  let ids: number;

  const make = (extra: Partial<EnvoyBackfillDeps> = {}) =>
    new EnvoyBackfills({
      send: (_account, event) => {
        if (linked) {
          sent.push(event);
        }
        return linked;
      },
      importHistory: (account, messages, at) => store.business.importHistory(account, messages, at),
      secretary: () => secretary,
      progress: async (html) => {
        shown.push(html);
      },
      progressDone: () => shown.push("(done)"),
      log: (line) => logs.push(line),
      tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }),
      now: () => 5_000,
      newId: () => `id${ids++}`,
      ...extra,
    });

  /** A backfill with the lazy setting, the store's record of what was read, and its hand-offs. */
  const lazyMake = (setting: { on: false } | { on: true; spanMs?: number }) => {
    const told: string[] = [];
    const handed: { chats: number[]; since?: number; until: number }[] = [];
    const backfills = make({
      lazySetting: () => setting,
      backfilled: {
        since: (account, chatId) => store.business.backfilledSince(account, chatId),
        record: (account, chatId, since, at) =>
          store.business.recordBackfilled(account, chatId, since, at),
      },
      notify: async (html) => {
        told.push(html);
      },
      imported: (chats, since, until) =>
        handed.push({ chats, ...(since !== undefined && { since }), until }),
    });
    return { backfills, told, handed };
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-backfill-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    sent = [];
    shown = [];
    logs = [];
    spans = [];
    secretary = {};
    linked = true;
    ids = 1;
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("starts only on a bot with a secretary record, one at a time, and asks the envoy", () => {
    const backfills = make();
    secretary = undefined;
    expect(backfills.start("personal", [7])).toMatch(/keeps none: set secretary:/);
    secretary = {};
    expect(backfills.start("personal", [])).toMatch(/no chats to backfill/);
    linked = false;
    expect(backfills.start("personal", [7])).toMatch(/isn't linked/);
    linked = true;
    expect(backfills.start("personal", [7, 8, 7], { since: 100, threadId: 3 })).toBeUndefined();
    expect(sent).toEqual([
      { type: "envoy-history", account: "personal", run: "id2", chats: [7, 8], since: 100 },
    ]);
    expect(backfills.start("personal", [9])).toBe("a backfill is under way already");
    expect(backfills.running()).toContain("Backfill of 2 chat(s)");
  });

  it("imports pages into the record once, applies the excludes, and shows how far it got", async () => {
    const backfills = make();
    secretary = {
      exclude: { chatIds: [], usernames: [], senders: ["bots"], kinds: ["sticker"] },
    };
    backfills.start("personal", [7]);
    await expect(backfills.step("personal", "nope", { kind: "done" })).rejects.toThrow(
      /no such backfill/,
    );
    await backfills.step("personal", "id1", {
      kind: "messages",
      chatId: 7,
      cached: false,
      messages: [
        message({ messageId: 1 }),
        message({ messageId: 2, outgoing: true, from: { id: 42 } }),
        message({ messageId: 3, kind: "sticker", text: "" }),
        message({ messageId: 4, kind: "voice", text: "", note: { kind: "voice", duration: 4 } }),
      ],
    });
    // The same page again (another run, the cache): nothing twice.
    await backfills.step("personal", "id1", {
      kind: "messages",
      chatId: 7,
      cached: true,
      messages: [message({ messageId: 1 })],
    });
    await backfills.step("personal", "id1", { kind: "flood-wait", seconds: 30 });
    expect(backfills.running()).toContain("Telegram asked to wait 30 s");
    await backfills.step("personal", "id1", {
      kind: "chat-done",
      chatId: 7,
      cached: 1,
      fetched: 4,
    });
    await backfills.step("personal", "id1", { kind: "done" });
    expect(backfills.running()).toBeUndefined();
    const stored = store.business.stored({ limit: 10 });
    expect(stored.map((row) => [row.messageId, row.outgoing, row.kind])).toEqual([
      [1, false, "text"],
      [2, true, "text"],
      [4, false, "voice"],
    ]);
    expect(stored[2]?.note).toEqual({ kind: "voice", duration: 4, file: true });
    expect(store.business.note(7, 4)?.media.fileId).toBe("envoy:personal:7:4");
    expect(shown.at(-2)).toContain("3 message(s) new in the record, 1 there already, 1 excluded");
    expect(shown.at(-2)).toContain("✅ Done.");
    expect(shown.at(-1)).toBe("(done)");
    expect([...shown, ...logs].join("\n")).not.toContain("private words");
    const span = spans.find((each) => each.name === "envoy backfill");
    expect(span?.attributes).toMatchObject({
      "teleclaude.outcome": "done",
      "teleclaude.envoy.backfill.imported": 3,
      "teleclaude.envoy.backfill.excluded": 1,
      "teleclaude.telegram.flood_wait_s": 30,
    });
    expect(JSON.stringify(spans)).not.toContain("private words");
  });

  it("sends its start in its span, so the envoy's is its child", () => {
    const backfills = make();
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const contexts: unknown[] = [];
    const traced = new EnvoyBackfills({
      send: () => {
        contexts.push(tracer.currentContext());
        return true;
      },
      importHistory: () => 0,
      secretary: () => ({}),
      progress: async () => {},
      progressDone: () => {},
      log: () => {},
      tracer,
      now: () => 0,
    });
    expect(backfills).toBeDefined();
    traced.start("personal", [7]);
    expect(contexts[0]).toMatchObject({ traceparent: expect.stringMatching(/^00-/) });
  });

  it("stops when the owner says so or the link closes, and says so", async () => {
    const backfills = make();
    backfills.start("personal", [7]);
    expect(backfills.stop()).toBe(true);
    expect(sent.at(-1)).toEqual({ type: "envoy-history-cancel", run: "id1" });
    expect(shown.at(-2)).toContain("Stopped by you");
    expect(backfills.stop()).toBe(false);
    backfills.start("personal", [7]);
    backfills.linkClosed("personal", "the envoy stopped");
    expect(shown.at(-2)).toContain("It ended: the envoy stopped");
    await expect(backfills.step("personal", "id2", { kind: "done" })).rejects.toThrow();
  });

  it("backs a chat up lazily on a person's first message, with the set span, once", async () => {
    const { backfills, told, handed } = lazyMake({ on: true, spanMs: 1_000 });
    backfills.lazy("personal", 7);
    expect(sent).toEqual([
      { type: "envoy-history", account: "personal", run: "id1", chats: [7], since: 4_000 },
    ]);
    expect(backfills.running()).toContain("⚡ Lazy backfill of 1 chat(s)");
    // Quiet: no progress message.
    expect(shown).toEqual([]);
    // A later message of the same chat, while it runs: nothing more.
    backfills.lazy("personal", 7);
    await backfills.step("personal", "id1", {
      kind: "messages",
      chatId: 7,
      messages: [message({ messageId: 1, at: 4_500 })],
      cached: false,
    });
    await backfills.step("personal", "id1", {
      kind: "chat-done",
      chatId: 7,
      cached: 0,
      fetched: 1,
    });
    await backfills.step("personal", "id1", { kind: "done" });
    expect(store.business.backfilledSince("personal", 7)).toBe(4_000);
    // What it imported goes on to knowledge, as a manual run's does.
    expect(handed).toEqual([{ chats: [7], since: 4_000, until: 5_000 }]);
    // And after it: the chat was read.
    backfills.lazy("personal", 7);
    expect(sent).toHaveLength(1);
    expect(told).toEqual([]);
    const span = spans.find((each) => each.name === "envoy backfill");
    expect(span?.attributes["teleclaude.envoy.backfill.lazy"]).toBe(true);
    expect(span?.attributes["teleclaude.envoy.backfill.chat_ids"]).toBeUndefined();
  });

  it("does nothing lazily while the setting is off, or for a chat a backfill read", () => {
    const off = lazyMake({ on: false });
    off.backfills.lazy("personal", 7);
    expect(sent).toEqual([]);
    store.business.recordBackfilled("personal", 8, undefined, 1);
    const on = lazyMake({ on: true });
    on.backfills.lazy("personal", 8);
    expect(sent).toEqual([]);
    // The full history: no since.
    on.backfills.lazy("personal", 9);
    expect(sent).toEqual([{ type: "envoy-history", account: "personal", run: "id1", chats: [9] }]);
  });

  it("queues lazy chats behind a run, and takes all that wait in one run", async () => {
    const { backfills } = lazyMake({ on: true });
    expect(backfills.start("personal", [1])).toBeUndefined();
    backfills.lazy("personal", 7);
    backfills.lazy("personal", 8);
    expect(sent).toHaveLength(1);
    expect(backfills.waiting()).toBe(2);
    await backfills.step("personal", "id1", { kind: "done" });
    expect(sent.at(-1)).toEqual({
      type: "envoy-history",
      account: "personal",
      run: "id2",
      chats: [7, 8],
    });
    expect(backfills.waiting()).toBe(0);
    // The owner's backfill asked meanwhile waits for the lazy run, ahead of new lazy chats.
    expect(backfills.start("personal", [2])).toBeUndefined();
    expect(backfills.running()).toContain("Your backfill of 1 chat(s) starts after it");
    backfills.lazy("personal", 9);
    await backfills.step("personal", "id2", { kind: "done" });
    expect(sent.at(-1)).toMatchObject({ run: "id3", chats: [2] });
    await backfills.step("personal", "id3", { kind: "done" });
    expect(sent.at(-1)).toMatchObject({ run: "id4", chats: [9] });
  });

  it("tells the owner of a lazy run's failure, not of its success", async () => {
    const { backfills, told } = lazyMake({ on: true });
    backfills.lazy("personal", 7);
    await backfills.step("personal", "id1", { kind: "failed", error: "frozen" });
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("frozen");
    linked = false;
    backfills.lazy("personal", 8);
    expect(told).toHaveLength(2);
    expect(told[1]).toContain("isn't linked");
  });

  it("hands each finished chat's import on, under the run's span, and a partly read chat at its end", async () => {
    const { backfills, handed } = lazyMake({ on: false });
    expect(backfills.start("personal", [7, 8], { since: 100 })).toBeUndefined();
    await backfills.step("personal", "id1", {
      kind: "messages",
      chatId: 7,
      messages: [message({ messageId: 1 })],
      cached: false,
    });
    expect(handed).toEqual([]);
    await backfills.step("personal", "id1", {
      kind: "chat-done",
      chatId: 7,
      cached: 0,
      fetched: 1,
    });
    expect(handed).toEqual([{ chats: [7], since: 100, until: 5_000 }]);
    await backfills.step("personal", "id1", {
      kind: "messages",
      chatId: 8,
      messages: [message({ messageId: 2, chatId: 8, from: { id: 8 } })],
      cached: false,
    });
    backfills.stop();
    expect(handed).toEqual([
      { chats: [7], since: 100, until: 5_000 },
      { chats: [8], since: 100, until: 5_000 },
    ]);
    const run = spans.find((each) => each.name === "envoy backfill");
    const handOffs = spans.filter((each) => each.name === "envoy backfill hand-off");
    expect(handOffs).toHaveLength(2);
    for (const handOff of handOffs) {
      expect(handOff.traceId).toBe(run?.traceId);
      expect(handOff.parentSpanId).toBe(run?.spanId);
      expect(handOff.attributes["teleclaude.envoy.backfill.chats"]).toBe(1);
    }
  });

  it("hands nothing on for a chat with nothing new", async () => {
    const { backfills, handed } = lazyMake({ on: false });
    store.business.importHistory("personal", [message({ messageId: 1 })], 1);
    expect(backfills.start("personal", [7])).toBeUndefined();
    await backfills.step("personal", "id1", {
      kind: "messages",
      chatId: 7,
      messages: [message({ messageId: 1 })],
      cached: true,
    });
    await backfills.step("personal", "id1", {
      kind: "chat-done",
      chatId: 7,
      cached: 1,
      fetched: 0,
    });
    await backfills.step("personal", "id1", { kind: "done" });
    expect(handed).toEqual([]);
  });

  it("downloads a backfilled note's file through the envoy", async () => {
    const backfills = make();
    const file = path.join(dir, "note.ogg");
    const download = backfills.download("personal", 7, 4, file);
    expect(sent).toEqual([
      { type: "envoy-media", account: "personal", request: "id1", chatId: 7, messageId: 4, file },
    ]);
    await writeFile(file, "12345");
    backfills.downloaded("other", "id1", true);
    backfills.downloaded("personal", "id1", true);
    await expect(download).resolves.toBe(5);
    const failing = backfills.download("personal", 7, 5, path.join(dir, "x.ogg"));
    backfills.downloaded("personal", "id2", false, "no such note");
    await expect(failing).rejects.toThrow("no such note");
    const cut = backfills.download("personal", 7, 6, path.join(dir, "y.ogg"));
    backfills.linkClosed("personal");
    await expect(cut).rejects.toThrow(/link to this bot closed/);
    linked = false;
    await expect(backfills.download("personal", 7, 6, path.join(dir, "z.ogg"))).rejects.toThrow(
      /isn't linked/,
    );
  });

  it("moves what an account's backfills recorded to its new name", () => {
    const message = { chatId: 7, outgoing: false, kind: "voice", text: "" } as const;
    store.business.importHistory(
      "personal",
      [{ ...message, messageId: 1, at: 1_000, note: { kind: "voice", duration: 2 } }],
      2_000,
    );
    store.business.recordBackfilled("personal", 7, 500, 2_000);
    store.business.recordBackfilled("personal", 8, undefined, 2_000);
    store.business.recordBackfilled("anna", 7, 800, 3_000);
    store.business.renameEnvoyAccount("personal", "anna");
    // The message's connection is the new name's (`live` reads "of this connection").
    expect(store.business.chatFacts(envoyConnectionId("personal"), 7)?.live).toBe(false);
    expect(store.business.chatFacts(envoyConnectionId("anna"), 7)).toMatchObject({ live: true });
    expect(store.business.note(7, 1)?.media.fileId).toBe(envoyNoteFileId("anna", 7, 1));
    expect(store.business.backfilledChats("personal").size).toBe(0);
    // The earlier of the two reads is kept; a whole history stays whole.
    expect(store.business.backfilledSince("anna", 7)).toBe(500);
    expect(store.business.backfilledSince("anna", 8)).toBe(null);
  });
});

describe("/backfill's words", () => {
  const byUsername = (name: string) => (name.toLowerCase() === "ann_k" ? 7 : undefined);

  it("takes a span back and chats by id or a username the record knows", () => {
    expect(parseBackfillArgs("", byUsername)).toEqual({ chats: [] });
    expect(parseBackfillArgs(" 3m 7 @Ann_K 12345", byUsername)).toEqual({
      sinceMs: 90 * 24 * 60 * 60 * 1000,
      chats: [7, 7, 12345],
    });
    expect(parseBackfillArgs("@nobody_here", byUsername)).toMatchObject({
      error: expect.stringContaining("no chat of secretary mode's record"),
    });
    expect(parseBackfillArgs("7 3m", byUsername)).toMatchObject({ error: expect.any(String) });
  });
});
