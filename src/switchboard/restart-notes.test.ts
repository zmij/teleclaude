import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deliverRestartNotes,
  MAX_RESTART_DATA,
  RESTART_NOTE_MS,
  type RestartDeliveryDeps,
  type Restarted,
  RestartNoticeError,
  type RestartRequester,
  restartedLine,
} from "./restart-notes.js";
import { MessageStore } from "./store.js";

const OWNER = 1001;

describe("restart notes", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-restart-notes-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** A delivery with fakes: what was edited, sent and handed to requesters. */
  function delivery(
    now: number,
    handlers: Partial<Record<string, (restarted: Restarted) => void>> = {},
    failEdit = false,
  ) {
    const edited: { chatId: number; messageId: number; html: string }[] = [];
    const sent: { chatId: number; threadId?: number; html: string }[] = [];
    const told: { requester: RestartRequester; restarted: Restarted }[] = [];
    const deps: RestartDeliveryDeps = {
      notes: store.restartNotes,
      version: "0.1.70 (abc123)",
      now: () => now,
      edit: async (chatId, messageId, html) => {
        if (failEdit) {
          throw new Error("message to edit not found");
        }
        edited.push({ chatId, messageId, html });
      },
      send: async (chatId, threadId, html) => {
        sent.push({ chatId, ...(threadId !== undefined && { threadId }), html });
      },
      notify: async (requester, restarted) => {
        const handler =
          requester.kind === "owner" ? undefined : handlers[`${requester.kind}:${requester.name}`];
        if (handler === undefined) {
          return false;
        }
        told.push({ requester, restarted });
        handler(restarted);
        return true;
      },
      log: () => {},
    };
    return { deps, edited, sent, told };
  }

  it("keeps a note in the store across a restart, then edits the message and tells the requester", async () => {
    store.restartNotes.add(
      { kind: "extension", name: "github" },
      "load the GitHub App slave",
      {
        chatId: OWNER,
        messageId: 55,
        html: "🐙 <b>Created slave</b>",
        data: { app: "slave" },
      },
      1_000,
    );
    // The switchboard stops; a new one opens the same store.
    store.close();
    store = MessageStore.open(file);
    const seen: Restarted[] = [];
    const { deps, edited, sent, told } = delivery(2_000, {
      "extension:github": (restarted) => seen.push(restarted),
    });
    expect(await deliverRestartNotes(deps)).toEqual({ delivered: 1, expired: 0 });
    expect(edited).toEqual([
      {
        chatId: OWNER,
        messageId: 55,
        html: `🐙 <b>Created slave</b>\n\n${restartedLine("0.1.70 (abc123)")}`,
      },
    ]);
    expect(edited[0]?.html).toContain("Restarted ✓");
    expect(seen).toEqual([
      {
        data: { app: "slave" },
        version: "0.1.70 (abc123)",
        reason: "load the GitHub App slave",
        chatId: OWNER,
        messageId: 55,
      },
    ]);
    expect(told).toHaveLength(1);
    expect(sent).toEqual([]);
    // Delivered once: the next switchboard finds nothing.
    expect(store.restartNotes.list()).toEqual([]);
    expect(await deliverRestartNotes(delivery(3_000).deps)).toEqual({ delivered: 0, expired: 0 });
  });

  it("falls back to a plain message where it was asked when the requester is gone", async () => {
    store.restartNotes.add(
      { kind: "command", name: "settings" },
      "new settings",
      { chatId: -100, threadId: 7, data: { step: 2 } },
      1_000,
    );
    const { deps, sent, told } = delivery(2_000);
    await deliverRestartNotes(deps);
    expect(told).toEqual([]);
    expect(sent).toEqual([
      { chatId: -100, threadId: 7, html: "Restarted (teleclaude 0.1.70 (abc123))." },
    ]);
  });

  it("falls back to a plain message when the message can't be edited and nobody handles it", async () => {
    store.restartNotes.add({ kind: "owner" }, "reload", { chatId: OWNER, messageId: 9 }, 1_000);
    const { deps, sent } = delivery(2_000, {}, true);
    await deliverRestartNotes(deps);
    expect(sent).toEqual([{ chatId: OWNER, html: "Restarted (teleclaude 0.1.70 (abc123))." }]);
  });

  it("drops a note whose window ended without delivering it", async () => {
    store.restartNotes.add({ kind: "owner" }, "never came back", { chatId: OWNER }, 1_000);
    store.restartNotes.add({ kind: "owner" }, "came back", { chatId: OWNER }, 1_000, 60 * 60_000);
    const { deps, sent } = delivery(1_000 + RESTART_NOTE_MS + 1);
    expect(await deliverRestartNotes(deps)).toEqual({ delivered: 1, expired: 1 });
    expect(sent).toHaveLength(1);
    expect(store.restartNotes.list()).toEqual([]);
  });

  it("refuses data that isn't JSON or is too big, recording nothing", () => {
    expect(() =>
      store.restartNotes.add(
        { kind: "owner" },
        "x",
        { chatId: OWNER, data: "a".repeat(MAX_RESTART_DATA) },
        1_000,
      ),
    ).toThrow(RestartNoticeError);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() =>
      store.restartNotes.add({ kind: "owner" }, "x", { chatId: OWNER, data: cyclic }, 1_000),
    ).toThrow(RestartNoticeError);
    expect(store.restartNotes.list()).toEqual([]);
  });

  it("upgrades a schema 58 store with the restart notes table", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE restart_notes; PRAGMA user_version = 58;");
    db.close();
    store = MessageStore.open(file);
    const id = store.restartNotes.add({ kind: "owner" }, "x", { chatId: OWNER }, 1_000);
    expect(store.restartNotes.list()).toMatchObject([{ id, reason: "x", chatId: OWNER }]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 72 });
    check.close();
  });
});
