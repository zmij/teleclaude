import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageStore } from "./store.js";

describe("the grant store", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-grant-store-"));
    file = path.join(dir, "bot.sqlite");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps grants and denials per subject and capability until revoked", () => {
    const store = MessageStore.open(file);
    const grants = store.permissionGrants;
    grants.put({
      subject: { kind: "person", id: 5 },
      capability: "images.generate",
      verdict: "allow",
      givenAt: 100,
      source: { kind: "session", name: "artist" },
    });
    grants.put({
      subject: { kind: "timer", timer: "tm-ab", person: 5 },
      capability: "images.generate",
      verdict: "deny",
      givenAt: 200,
      source: { kind: "app", name: "board" },
    });
    store.close();
    const again = MessageStore.open(file);
    expect(again.permissionGrants.get({ kind: "person", id: 5 }, "images.generate")).toEqual({
      subject: { kind: "person", id: 5 },
      capability: "images.generate",
      verdict: "allow",
      givenAt: 100,
      source: { kind: "session", name: "artist" },
    });
    expect(again.permissionGrants.get({ kind: "person", id: 6 }, "images.generate")).toBe(
      undefined,
    );
    expect(again.permissionGrants.list().map((grant) => grant.subject)).toEqual([
      { kind: "timer", timer: "tm-ab", person: 5 },
      { kind: "person", id: 5 },
    ]);
    // A new "always" replaces the one before.
    again.permissionGrants.put({
      subject: { kind: "person", id: 5 },
      capability: "images.generate",
      verdict: "deny",
      givenAt: 300,
      source: { kind: "session", name: "front" },
    });
    expect(again.permissionGrants.get({ kind: "person", id: 5 }, "images.generate")?.verdict).toBe(
      "deny",
    );
    expect(again.permissionGrants.revoke({ kind: "person", id: 5 }, "images.generate")).toBe(true);
    expect(again.permissionGrants.revoke({ kind: "person", id: 5 }, "images.generate")).toBe(false);
    expect(again.permissionGrants.list()).toHaveLength(1);
    again.close();
  });

  it("upgrades a schema 69 store with the grants table and the polls' origin", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec(`DROP TABLE grants;
      ALTER TABLE polls DROP COLUMN origin;
      INSERT INTO polls (id, chat_id, message_id, question, type, anonymous, multiple, options,
                         created_at, notify_votes)
        VALUES ('p1', 1, 2, 'Lunch?', 'regular', 0, 0, '[]', 10, 0);
      PRAGMA user_version = 69`);
    db.close();
    const store = MessageStore.open(file);
    expect(store.permissionGrants.list()).toEqual([]);
    expect(store.polls.originOf("p1")).toBeUndefined();
    store.polls.insert({
      id: "p2",
      chatId: 1,
      messageId: 3,
      question: "Dinner?",
      type: "regular",
      anonymous: false,
      multipleAnswers: false,
      options: [],
      createdAt: 20,
      notifyVotes: false,
      origin: { kind: "person", id: 5, access: "dm" },
    });
    expect(store.polls.originOf("p2")).toEqual({ kind: "person", id: 5, access: "dm" });
    store.permissionGrants.put({
      subject: { kind: "watch", watch: "github:o/r" },
      capability: "images.generate",
      verdict: "allow",
      givenAt: 1,
      source: { kind: "session", name: "a" },
    });
    expect(store.permissionGrants.list()).toHaveLength(1);
    store.close();
    const check = new DatabaseSync(file);
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 82 });
    check.close();
  });
});
