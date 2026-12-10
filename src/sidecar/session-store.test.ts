import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isResumable, readResumable, renameRouteSettings } from "./session-store.js";
import { MessageStore } from "./store.js";

describe("SessionStore", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-sessions-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps an attachment open until it ends, and lets a dropped one resume", () => {
    store.sessions.attached("s1", "proj (s1)", undefined, 1000);
    expect(store.sessions.latest()).toEqual({
      sessionId: "s1",
      label: "proj (s1)",
      attachedAt: 1000,
    });
    expect(store.sessions.resumable("s1")).toBe(false);

    store.sessions.ended("s1", "dropped", 2000);
    expect(store.sessions.latest()).toMatchObject({ ended: "dropped", endedAt: 2000 });
    expect(store.sessions.resumable("s1")).toBe(true);
    expect(store.sessions.resumable("s2")).toBe(false);

    // Resuming opens the same row again.
    store.sessions.attached("s1", "proj (s1)", undefined, 3000);
    expect(store.sessions.latest()).toEqual({
      sessionId: "s1",
      label: "proj (s1)",
      attachedAt: 3000,
    });
  });

  it("never resumes a deliberate detach", () => {
    store.sessions.attached("s1", "a", undefined, 1000);
    store.sessions.ended("s1", "disconnected", 2000);
    // A later drop does not rewrite how it ended.
    store.sessions.ended("s1", "dropped", 3000);
    expect(store.sessions.latest()).toMatchObject({ ended: "disconnected", endedAt: 2000 });
    expect(store.sessions.resumable("s1")).toBe(false);
  });

  it("ends a taken-over attachment, and only the latest session may resume", () => {
    store.sessions.attached("s1", "a", undefined, 1000);
    store.sessions.attached("s2", "b", "s1", 2000);
    expect(store.sessions.resumable("s1")).toBe(false);
    store.sessions.ended("s2", "dropped", 3000);
    expect(store.sessions.resumable("s2")).toBe(true);
    expect(store.sessions.resumable("s1")).toBe(false);
    const db = new DatabaseSync(file, { readOnly: true });
    expect(db.prepare("SELECT ended FROM sessions WHERE session_id = 's1'").get()).toEqual({
      ended: "taken-over",
    });
    db.close();
  });

  it("drops an attachment left open by a sidecar that died", () => {
    store.sessions.attached("s1", "a", undefined, 1000);
    store.close();
    store = MessageStore.open(file);
    store.sessions.dropOpen(5000);
    expect(store.sessions.latest()).toMatchObject({ ended: "dropped", endedAt: 5000 });
    expect(store.sessions.resumable("s1")).toBe(true);
  });

  it("reads a store read-only for the sessions ctl may resume", () => {
    expect(readResumable(path.join(dir, "missing.sqlite"), "s1")).toBeUndefined();
    store.sessions.attached("s1", "proj (s1)", undefined, 1000);
    expect(readResumable(file, "s1")).toBeUndefined();
    store.sessions.ended("s1", "dropped", 2000);
    expect(readResumable(file, "s1")).toMatchObject({ sessionId: "s1", label: "proj (s1)" });
    expect(readResumable(file, "s2")).toBeUndefined();
  });

  it("upgrades a schema 17 store with the sessions table", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE sessions; PRAGMA user_version = 17;");
    db.close();
    // Before the upgrade, ctl finds nothing to resume (and changes nothing).
    expect(readResumable(file, "s1")).toBeUndefined();

    store = MessageStore.open(file);
    store.sessions.attached("s1", "a", undefined, 1000);
    expect(store.sessions.latest()).toMatchObject({ sessionId: "s1" });
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 26 });
    check.close();
  });

  it("keeps a session's settings while it may resume them", () => {
    store.sessions.attached("s1", "a", undefined, 1000);
    store.sessions.saveSettings("s1", '{"tagOverrides":[{"tag":"bug"}]}');
    store.sessions.saveSettings("s1", '{"delegation":{"mode":"triage"}}');
    expect(store.sessions.settings("s1")).toBe('{"delegation":{"mode":"triage"}}');
    store.close();
    store = MessageStore.open(file);
    store.sessions.dropOpen(2500);
    expect(store.sessions.settings("s1")).toBe('{"delegation":{"mode":"triage"}}');
    // Resuming keeps them.
    store.sessions.attached("s1", "a", undefined, 3000);
    expect(store.sessions.settings("s1")).toBe('{"delegation":{"mode":"triage"}}');
  });

  it("clears a session's settings on a deliberate detach", () => {
    store.sessions.attached("s1", "a", undefined, 1000);
    store.sessions.saveSettings("s1", "{}");
    store.sessions.ended("s1", "disconnected", 2000);
    expect(store.sessions.settings("s1")).toBeUndefined();
  });

  it("clears the settings of the other sessions when one attaches", () => {
    store.sessions.attached("s1", "a", undefined, 1000);
    store.sessions.saveSettings("s1", "{}");
    store.sessions.attached("s2", "b", "s1", 2000);
    expect(store.sessions.settings("s1")).toBeUndefined();
    // A dropped attachment that another session attached after cannot resume either.
    store.sessions.saveSettings("s2", "{}");
    store.sessions.ended("s2", "dropped", 3000);
    store.sessions.attached("s3", "c", undefined, 4000);
    expect(store.sessions.settings("s2")).toBeUndefined();
  });

  it("upgrades a schema 19 store with the session settings table", () => {
    store.sessions.attached("s1", "a", undefined, 1000);
    store.sessions.ended("s1", "dropped", 2000);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE session_settings; PRAGMA user_version = 19;");
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.resumable("s1")).toBe(true);
    expect(store.sessions.settings("s1")).toBeUndefined();
    store.sessions.saveSettings("s1", "{}");
    expect(store.sessions.settings("s1")).toBe("{}");
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 26 });
    check.close();
  });

  it("upgrades a schema 25 store, renaming stored settings to the shared route names", () => {
    store.sessions.attached("s1", "a", undefined, 1000);
    const old = {
      delegation: { mode: "agent+triage", model: "haiku", escalation: "tool" },
      widgetHandlers: {
        "*": { mode: "session" },
        clock: { mode: "agent", model: "haiku", instructions: "Time." },
        board: { mode: "triage" },
      },
      tagOverrides: [
        { tag: "bug", watch: { to: "agent", model: "haiku", retention: "3d" } },
        { tag: "idea", watch: { to: "session" } },
        { tag: "log" },
      ],
    };
    store.sessions.saveSettings("s1", JSON.stringify(old));
    store.sessions.ended("s1", "dropped", 2000);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE moved_messages; PRAGMA user_version = 25;");
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.resumable("s1")).toBe(true);
    expect(JSON.parse(store.sessions.settings("s1") ?? "null")).toEqual({
      delegation: { mode: "delegate+triage", model: "haiku", escalation: "tool" },
      widgetHandlers: {
        "*": { route: "agent" },
        clock: { route: "delegate", model: "haiku", instructions: "Time." },
        board: { route: "triage" },
      },
      tagOverrides: [
        { tag: "bug", watch: { route: "delegate", model: "haiku", retention: "3d" } },
        { tag: "idea", watch: { route: "agent" } },
        { tag: "log" },
      ],
    });
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 26 });
    expect(check.prepare("SELECT count(*) AS n FROM moved_messages").get()).toEqual({ n: 0 });
    check.close();
    // Settings already in the new names stay as they are.
    expect(renameRouteSettings('{"delegation":{"mode":"delegate"}}')).toBe(
      '{"delegation":{"mode":"delegate"}}',
    );
    expect(renameRouteSettings("not json")).toBe("not json");
  });

  it("keeps only the latest attachments", () => {
    for (let i = 0; i < 60; i++) {
      store.sessions.attached(`s${i}`, `l${i}`, i > 0 ? `s${i - 1}` : undefined, 1000 + i);
    }
    const db = new DatabaseSync(file, { readOnly: true });
    expect(db.prepare("SELECT count(*) AS n FROM sessions").get()).toEqual({ n: 50 });
    db.close();
  });
});

describe("isResumable", () => {
  it("needs the latest attachment to be this session's and dropped", () => {
    expect(isResumable(undefined, "s1")).toBe(false);
    expect(isResumable({ sessionId: "s1", label: "a", attachedAt: 1 }, "s1")).toBe(false);
    expect(
      isResumable({ sessionId: "s1", label: "a", attachedAt: 1, ended: "dropped" }, "s1"),
    ).toBe(true);
    expect(
      isResumable({ sessionId: "s1", label: "a", attachedAt: 1, ended: "taken-over" }, "s1"),
    ).toBe(false);
  });
});
