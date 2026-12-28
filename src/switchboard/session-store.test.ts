import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isUuid } from "../shared/identity.js";
import {
  givenNameOver,
  isResumable,
  MAX_HELD,
  readResumable,
  renameRouteSettings,
} from "./session-store.js";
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

  /** Attaches a harness session the way the server does: resolve its identity, record it. */
  function attach(
    sessionId: string,
    label: string,
    at: number,
    takenOverFrom?: string,
    claim: { id?: string; name?: string } = {},
  ): string {
    const { identity } = store.sessions.resolveIdentity(sessionId, claim, at);
    store.sessions.attached(sessionId, label, identity.id, takenOverFrom, at);
    return identity.id;
  }

  it("keeps an attachment open until it ends, and lets a dropped one resume", () => {
    const id = attach("s1", "proj (s1)", 1000);
    expect(store.sessions.latest()).toEqual({
      sessionId: "s1",
      label: "proj (s1)",
      attachedAt: 1000,
      identity: id,
    });
    expect(store.sessions.resumable("s1")).toBe(false);

    store.sessions.ended("s1", "dropped", 2000);
    expect(store.sessions.latest()).toMatchObject({ ended: "dropped", endedAt: 2000 });
    expect(store.sessions.resumable("s1")).toBe(true);
    expect(store.sessions.resumable("s2")).toBe(false);

    // Resuming opens the same row again, under the same identity.
    expect(attach("s1", "proj (s1)", 3000)).toBe(id);
    expect(store.sessions.latest()).toEqual({
      sessionId: "s1",
      label: "proj (s1)",
      attachedAt: 3000,
      identity: id,
    });
  });

  it("never resumes a deliberate detach", () => {
    attach("s1", "a", 1000);
    store.sessions.ended("s1", "disconnected", 2000);
    // A later drop does not rewrite how it ended.
    store.sessions.ended("s1", "dropped", 3000);
    expect(store.sessions.latest()).toMatchObject({ ended: "disconnected", endedAt: 2000 });
    expect(store.sessions.resumable("s1")).toBe(false);
  });

  it("ends a taken-over attachment, and only the latest session may resume", () => {
    attach("s1", "a", 1000);
    attach("s2", "b", 2000, "s1");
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

  it("drops an attachment left open by a switchboard that died", () => {
    attach("s1", "a", 1000);
    store.close();
    store = MessageStore.open(file);
    store.sessions.dropOpen(5000);
    expect(store.sessions.latest()).toMatchObject({ ended: "dropped", endedAt: 5000 });
    expect(store.sessions.resumable("s1")).toBe(true);
  });

  it("reads a store read-only for the sessions ctl may resume", () => {
    expect(readResumable(path.join(dir, "missing.sqlite"), "s1")).toBeUndefined();
    const id = attach("s1", "proj (s1)", 1000);
    expect(readResumable(file, "s1")).toBeUndefined();
    store.sessions.ended("s1", "dropped", 2000);
    expect(readResumable(file, "s1")).toMatchObject({ sessionId: "s1", label: "proj (s1)" });
    expect(readResumable(file, "s2")).toBeUndefined();
    // A harness that restarted under a new session id is the same session by its identity.
    expect(readResumable(file, "s2", id)).toMatchObject({ sessionId: "s1", identity: id });
  });

  it("upgrades a schema 17 store with the sessions table", () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE sessions; PRAGMA user_version = 17;");
    db.close();
    // Before the upgrade, ctl finds nothing to resume (and changes nothing).
    expect(readResumable(file, "s1")).toBeUndefined();

    store = MessageStore.open(file);
    attach("s1", "a", 1000);
    expect(store.sessions.latest()).toMatchObject({ sessionId: "s1" });
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("keeps an identity's settings when its session drops, and gives them back", () => {
    const id = attach("s1", "a", 1000);
    store.sessions.saveSettings(id, '{"tagOverrides":[{"tag":"bug"}]}');
    store.sessions.saveSettings(id, '{"delegation":{"mode":"triage"}}');
    expect(store.sessions.settings(id)).toBe('{"delegation":{"mode":"triage"}}');
    store.close();
    store = MessageStore.open(file);
    store.sessions.dropOpen(2500);
    expect(store.sessions.settings(id)).toBe('{"delegation":{"mode":"triage"}}');
    // Coming back under the same identity keeps them.
    expect(attach("s1", "a", 3000)).toBe(id);
    expect(store.sessions.settings(id)).toBe('{"delegation":{"mode":"triage"}}');
  });

  it("clears an identity's settings on a deliberate detach", () => {
    const id = attach("s1", "a", 1000);
    store.sessions.saveSettings(id, "{}");
    store.sessions.ended("s1", "disconnected", 2000);
    expect(store.sessions.settings(id)).toBeUndefined();
  });

  it("keeps the settings of a session another one took over from", () => {
    const first = attach("s1", "a", 1000);
    store.sessions.saveSettings(first, '{"delegation":{"mode":"triage"}}');
    attach("s2", "b", 2000, "s1");
    expect(store.sessions.settings(first)).toBe('{"delegation":{"mode":"triage"}}');
  });

  it("gives a harness a new identity, or the one it presents, or its session's", () => {
    const made = store.sessions.resolveIdentity("s1", { name: "proj", project: "/p" }, 1000);
    expect(made.fresh).toBe(true);
    expect(isUuid(made.identity.id)).toBe(true);
    expect(made.identity).toMatchObject({ name: "proj", project: "/p", createdAt: 1000 });

    // Presented by another harness session (a restart): the same identity, metadata updated.
    const again = store.sessions.resolveIdentity(
      "s2",
      { id: made.identity.id, name: "proj2", host: "box", user: "me" },
      2000,
    );
    expect(again.fresh).toBe(false);
    expect(again.identity).toMatchObject({
      id: made.identity.id,
      name: "proj2",
      project: "/p",
      host: "box",
      user: "me",
      lastSeenAt: 2000,
    });

    // An unknown presented id gets a fresh one.
    const unknown = store.sessions.resolveIdentity(
      "s3",
      { id: "00000000-0000-7000-8000-000000000000" },
      3000,
    );
    expect(unknown.fresh).toBe(true);
    expect(unknown.identity.id).not.toBe("00000000-0000-7000-8000-000000000000");

    // Without a presented id, the identity the harness session last attached under.
    store.sessions.attached("s4", "x", made.identity.id, undefined, 4000);
    expect(store.sessions.knownIdentity("s4")?.id).toBe(made.identity.id);
    expect(store.sessions.resolveIdentity("s4", {}, 5000)).toMatchObject({
      fresh: false,
      identity: { id: made.identity.id },
    });
  });

  it("forgets an identity and what it held", () => {
    const id = attach("s1", "a", 1000);
    store.sessions.saveSettings(id, "{}");
    expect(store.sessions.forgetIdentity(id)).toBe(true);
    expect(store.sessions.identity(id)).toBeUndefined();
    expect(store.sessions.settings(id)).toBeUndefined();
    expect(store.sessions.knownIdentity("s1")).toBeUndefined();
    expect(store.sessions.forgetIdentity(id)).toBe(false);
    // The same harness session attaching again gets a new one.
    expect(store.sessions.resolveIdentity("s1", { id }, 2000).fresh).toBe(true);
  });

  it("upgrades a schema 41 store: each attachment gets an identity, settings move to it", () => {
    store.close();
    // A schema 41 store: settings by harness session id, no identities.
    const db = new DatabaseSync(file);
    db.exec(`
      DROP TABLE identity_settings;
      DROP TABLE session_identities;
      DELETE FROM sessions;
      CREATE TABLE session_settings (
        session_id TEXT PRIMARY KEY, settings TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      ALTER TABLE sessions DROP COLUMN identity;
      INSERT INTO sessions (session_id, label, attached_at, ended, ended_at)
        VALUES ('old', 'proj (0123abcd)', 1000, 'dropped', 2000),
               ('older', 'other (99887766)', 500, 'taken-over', 1000);
      INSERT INTO session_settings VALUES ('old', '{"delegation":{"mode":"triage"}}', 1500);
      PRAGMA user_version = 41;
    `);
    db.close();
    // A switchboard from before still runs: ctl reads the old store without identities.
    expect(readResumable(file, "old")).toMatchObject({
      sessionId: "old",
      label: "proj (0123abcd)",
    });

    store = MessageStore.open(file);
    const known = store.sessions.knownIdentity("old");
    expect(known).toMatchObject({ name: "proj", createdAt: 1000 });
    expect(isUuid(known?.id)).toBe(true);
    expect(store.sessions.knownIdentity("older")).toMatchObject({ name: "other" });
    expect(store.sessions.settings(known?.id ?? "")).toBe('{"delegation":{"mode":"triage"}}');
    // The session that dropped still resumes, now by its identity too.
    expect(store.sessions.resumable("old")).toBe(true);
    expect(store.sessions.resumable("restarted", known?.id)).toBe(true);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    expect(
      check
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_settings'")
        .get(),
    ).toBeUndefined();
    check.close();
  });

  it("upgrades a schema 42 store with a table of what sessions made", () => {
    const id = attach("s1", "proj (s1)", 1000);
    store.sessions.saveSettings(id, '{"delegation":{"mode":"triage"}}', 1000);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE made_by; PRAGMA user_version = 42;");
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.settings(id)).toBe('{"delegation":{"mode":"triage"}}');
    expect(store.sessions.madeBy("1001:5")).toBeUndefined();
    store.sessions.noteMade(id, ["1001:5"], 2000);
    expect(store.sessions.madeBy("1001:5")).toBe(id);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 59 store: what a post was made for, where replies go, whom spawns are for", () => {
    const id = attach("s1", "proj (s1)", 1000);
    const requester = attach("s2", "proj (s2)", 1000);
    store.sessions.noteMade(id, ["1001:5"], 2000);
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE made_by_old (key TEXT PRIMARY KEY, identity TEXT NOT NULL, made_at INTEGER NOT NULL);
      INSERT INTO made_by_old SELECT key, identity, made_at FROM made_by;
      DROP TABLE made_by;
      ALTER TABLE made_by_old RENAME TO made_by;
      DROP TABLE spawn_work;
      PRAGMA user_version = 59;
    `);
    db.close();

    store = MessageStore.open(file);
    // Kept as it was: a reply goes to the session that made it.
    expect(store.sessions.madeBy("1001:5")).toBe(id);
    expect(store.sessions.repliesTo("1001:5")).toBe(id);
    // Made for another session: replies go there; origin stays the maker's.
    store.sessions.noteMade(id, ["1001:6"], 3000, requester);
    expect(store.sessions.madeBy("1001:6")).toBe(id);
    expect(store.sessions.repliesTo("1001:6")).toBe(requester);
    // Forgetting the session it was made for sends replies back to the maker.
    store.sessions.forgetIdentity(requester);
    expect(store.sessions.repliesTo("1001:6")).toBe(id);
    // Whom a spawn is for, by its id; the session it started claims it once; it goes with it.
    const owner = { kind: "person", id: 1001, access: "owner" } as const;
    store.sessions.noteSpawn("w-spawn-one", owner, 4000);
    expect(store.sessions.spawnWork("w-spawn-one")).toEqual({ attribution: owner });
    store.sessions.claimSpawn("w-spawn-one", id);
    store.sessions.claimSpawn("w-spawn-one", requester);
    expect(store.sessions.spawnWork("w-spawn-one")).toEqual({ attribution: owner, identity: id });
    store.sessions.noteSpawn("w-spawn-two", { kind: "trigger", trigger: "github-webhook" });
    store.sessions.forgetSpawns(["w-spawn-two"]);
    expect(store.sessions.spawnWork("w-spawn-two")).toBeUndefined();
    store.sessions.forgetIdentity(id);
    expect(store.sessions.spawnWork("w-spawn-one")).toBeUndefined();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 43 store with a table of held messages", () => {
    const id = attach("s1", "proj (s1)", 1000);
    store.sessions.noteMade(id, ["1001:5"], 1000);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE held_messages; PRAGMA user_version = 43;");
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.madeBy("1001:5")).toBe(id);
    expect(store.sessions.takeHeld(id)).toEqual([]);
    store.sessions.hold(id, '{"text":"hi"}', 2000);
    expect(store.sessions.takeHeld(id)).toEqual(['{"text":"hi"}']);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("keeps a name given on purpose over the harness's own (#231)", () => {
    const id = attach("s1", "proj (s1)", 1000, undefined, { name: "proj" });
    expect(store.sessions.identity(id)?.named).toBeUndefined();
    expect(store.sessions.renameIdentity(id, "tlc-main", 2000)).toBe(true);
    expect(store.sessions.identity(id)).toMatchObject({
      name: "tlc-main",
      named: true,
      namedAt: 2000,
    });
    // Attaching again with the folder's name keeps the chosen one.
    attach("s2", "proj (s2)", 3000, undefined, { id, name: "proj" });
    expect(store.sessions.identity(id)?.name).toBe("tlc-main");
    expect(store.sessions.renameIdentity("01234567-0000-7000-8000-000000000000", "x")).toBe(false);
  });

  it("says when an explicitly given name replaces one given on purpose", () => {
    const named = { name: "self", namedAt: 2000 };
    expect(givenNameOver(named, { name: "dev-mac", nameGivenAt: 3000 })).toBe("dev-mac");
    // Named after the run started, or no explicit name, or not named on purpose: kept.
    expect(givenNameOver(named, { name: "dev-mac", nameGivenAt: 1000 })).toBeUndefined();
    expect(givenNameOver(named, { name: "dev-mac", nameGivenAt: 2000 })).toBeUndefined();
    expect(givenNameOver(named, { name: "dev-mac" })).toBeUndefined();
    expect(givenNameOver({ name: "x" }, { name: "dev-mac", nameGivenAt: 3000 })).toBeUndefined();
    expect(givenNameOver(named, { name: "self", nameGivenAt: 3000 })).toBeUndefined();
    expect(givenNameOver(undefined, { name: "dev-mac", nameGivenAt: 3000 })).toBeUndefined();
  });

  it("finds identities by name, any case, the latest seen first (#225)", () => {
    const a = attach("s1", "a", 1000, undefined, { name: "design" });
    const b = attach("s2", "b", 2000, undefined, { name: "Дизайн" });
    expect(store.sessions.identitiesNamed("DESIGN").map((i) => i.id)).toEqual([a]);
    expect(store.sessions.identitiesNamed("дизайн").map((i) => i.id)).toEqual([b]);
    expect(store.sessions.identitiesNamed("coder")).toEqual([]);
  });

  it("upgrades a schema 44 store: identities keep their names, none named on purpose", () => {
    const id = attach("s1", "proj (s1)", 1000, undefined, { name: "proj" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE session_identities DROP COLUMN named_at; PRAGMA user_version = 44;");
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.identity(id)).toMatchObject({ name: "proj" });
    expect(store.sessions.identity(id)?.named).toBeUndefined();
    attach("s2", "other (s2)", 2000, undefined, { id, name: "other" });
    expect(store.sessions.identity(id)?.name).toBe("other");
    store.sessions.renameIdentity(id, "named", 3000);
    expect(store.sessions.identity(id)?.named).toBe(true);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("keeps the owner's /frontdesk choice until another is made or it ends on purpose", () => {
    const a = attach("s1", "a (s1)", 1000, undefined, { name: "a" });
    const b = attach("s2", "b (s2)", 1000, undefined, { name: "b" });
    expect(store.sessions.frontDeskChoice()).toBeUndefined();
    store.sessions.setFrontDeskChoice(a, 2000);
    expect(store.sessions.frontDeskChoice()).toBe(a);
    store.sessions.setFrontDeskChoice(b, 3000);
    expect(store.sessions.frontDeskChoice()).toBe(b);
    // Forgetting another identity's choice changes nothing.
    store.sessions.clearFrontDeskChoice(a);
    expect(store.sessions.frontDeskChoice()).toBe(b);
    // A drop keeps it; a deliberate detach forgets it.
    store.sessions.ended("s2", "dropped", 4000);
    expect(store.sessions.frontDeskChoice()).toBe(b);
    attach("s2", "b (s2)", 5000, undefined, { id: b, name: "b" });
    store.sessions.ended("s2", "disconnected", 6000);
    expect(store.sessions.frontDeskChoice()).toBeUndefined();
    // Forgetting the identity forgets it too.
    store.sessions.setFrontDeskChoice(a, 7000);
    store.sessions.forgetIdentity(a);
    expect(store.sessions.frontDeskChoice()).toBeUndefined();
  });

  it("upgrades a schema 45 store: no /frontdesk choice is kept", () => {
    const id = attach("s1", "proj (s1)", 1000, undefined, { name: "proj" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE session_identities DROP COLUMN front_desk_at; PRAGMA user_version = 45;");
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.identity(id)).toMatchObject({ name: "proj" });
    expect(store.sessions.frontDeskChoice()).toBeUndefined();
    store.sessions.setFrontDeskChoice(id, 2000);
    expect(store.sessions.frontDeskChoice()).toBe(id);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("keeps an identity's roles, and whether a person's command set them (roles)", () => {
    const a = attach("a", "a (a)", 1000);
    const b = attach("b", "b (b)", 1000);
    expect(store.sessions.roles(a)).toBeUndefined();
    store.sessions.setRoles(a, ["front-desk", "designer"], true);
    store.sessions.setRoles(b, [], false);
    expect(store.sessions.roles(a)).toEqual({ roles: ["front-desk", "designer"], byCommand: true });
    // A cleared set is kept (a person cleared it: the bot's default applies, not --role).
    expect(store.sessions.roles(b)).toEqual({ roles: [], byCommand: false });
    expect(
      store.sessions
        .everyRoles()
        .map((entry) => entry.id)
        .sort(),
    ).toEqual([a, b].sort());
    store.sessions.setRoles(b, undefined, false);
    expect(store.sessions.roles(b)).toBeUndefined();
    store.sessions.forgetIdentity(a);
    expect(store.sessions.roles(a)).toBeUndefined();
  });

  it("upgrades a schema 46 store: no roles, the old front-desk flag is not carried over", () => {
    const capable = attach("s1", "one (s1)", 1000, undefined, { name: "one" });
    const declined = attach("s2", "two (s2)", 1000, undefined, { name: "two" });
    const silent = attach("s3", "three (s3)", 1000, undefined, { name: "three" });
    store.sessions.saveSettings(capable, JSON.stringify({ frontDesk: true }));
    store.sessions.saveSettings(declined, JSON.stringify({ frontDesk: false }));
    store.close();
    const db = new DatabaseSync(file);
    db.exec(
      "ALTER TABLE session_identities DROP COLUMN roles; ALTER TABLE session_identities DROP COLUMN roles_by_command; PRAGMA user_version = 46;",
    );
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.roles(capable)).toBeUndefined();
    store.sessions.setRoles(capable, ["front-desk"], true);
    expect(store.sessions.roles(capable)).toEqual({ roles: ["front-desk"], byCommand: true });
    expect(store.sessions.roles(declined)).toBeUndefined();
    expect(store.sessions.roles(silent)).toBeUndefined();
    expect(store.sessions.identity(capable)).toMatchObject({ name: "one" });
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("keeps the owner's lead choice per role, and upgrades a schema 47 store to hold them", () => {
    const one = attach("s1", "one (s1)", 1000, undefined, { name: "one" });
    const two = attach("s2", "two (s2)", 1000, undefined, { name: "two" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE role_leads; PRAGMA user_version = 47;");
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.roleLead("reviewer")).toBeUndefined();
    store.sessions.setRoleLead("reviewer", one);
    store.sessions.setRoleLead("reviewer", two);
    store.sessions.setRoleLead("planner", one);
    expect(store.sessions.roleLead("reviewer")).toBe(two);
    // Cleared only by the identity it names.
    store.sessions.clearRoleLead("reviewer", one);
    expect(store.sessions.roleLead("reviewer")).toBe(two);
    store.sessions.clearRoleLead("reviewer", two);
    expect(store.sessions.roleLead("reviewer")).toBeUndefined();
    store.sessions.forgetIdentity(one);
    expect(store.sessions.roleLead("planner")).toBeUndefined();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("keeps the roles ever held, and upgrades a schema 48 store to record them", () => {
    const one = attach("s1", "one (s1)", 1000, undefined, { name: "one" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE roles_held; PRAGMA user_version = 48;");
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.roleEverHeld("front-desk")).toBe(false);
    store.sessions.markRoleHeld("front-desk", 1000);
    store.sessions.markRoleHeld("front-desk", 2000);
    expect(store.sessions.roleEverHeld("front-desk")).toBe(true);
    expect(store.sessions.roleEverHeld("reviewer")).toBe(false);
    expect(store.sessions.heldCount("role:reviewer")).toBe(0);
    store.sessions.hold("role:reviewer", "a", 1000);
    store.sessions.hold("role:reviewer", "b", 1000);
    store.sessions.hold(one, "c", 1000);
    expect(store.sessions.heldCount("role:reviewer")).toBe(2);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("keeps each identity's latest facts, and upgrades a schema 51 store to hold them", () => {
    const one = attach("s1", "one (s1)", 1000, undefined, { name: "one" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      ALTER TABLE session_identities DROP COLUMN facts;
      ALTER TABLE session_identities DROP COLUMN facts_at;
      PRAGMA user_version = 51;
    `);
    db.close();

    store = MessageStore.open(file);
    // An identity from before keeps its name and has no facts yet.
    expect(store.sessions.identity(one)?.name).toBe("one");
    expect(store.sessions.facts(one)).toBeUndefined();
    store.sessions.setFacts(one, { os: "linux", harness: "claude-code 2.1.341" }, 2000);
    expect(store.sessions.facts(one)).toEqual({ os: "linux", harness: "claude-code 2.1.341" });
    // The latest report replaces the last, whole.
    store.sessions.setFacts(one, { os: "darwin", via: "ssh" }, 3000);
    expect(store.sessions.facts(one)).toEqual({ os: "darwin", via: "ssh" });
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    expect(check.prepare("SELECT facts_at FROM session_identities WHERE id = ?").get(one)).toEqual({
      facts_at: 3000,
    });
    check.close();
  });

  it("keeps the role warnings an identity was given, and upgrades a schema 52 store to hold them", () => {
    const one = attach("s1", "one (s1)", 1000, undefined, { name: "one" });
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      DROP TABLE role_warnings;
      PRAGMA user_version = 52;
    `);
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.roleWarnings(one)).toEqual([]);
    store.sessions.setRoleWarnings(one, ["dev require os=linux", "dev require arch=x64"], 2000);
    expect(store.sessions.roleWarnings(one)).toEqual([
      "dev require arch=x64",
      "dev require os=linux",
    ]);
    // The latest replaces the last, whole: met ones go.
    store.sessions.setRoleWarnings(one, ["dev require os=linux"], 3000);
    expect(store.sessions.roleWarnings(one)).toEqual(["dev require os=linux"]);
    // Forgetting the identity drops them.
    store.sessions.forgetIdentity(one);
    expect(store.sessions.roleWarnings(one)).toEqual([]);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("holds messages for an identity until taken, the latest MAX_HELD, and drops them with it", () => {
    const a = attach("a", "a (a)", 1000);
    const b = attach("b", "b (b)", 1000);
    for (let i = 0; i < MAX_HELD + 2; i++) {
      store.sessions.hold(a, `${i}`, 1000 + i);
    }
    store.sessions.hold(b, "pruned", 1000);
    const held = store.sessions.takeHeld(a);
    expect(held).toHaveLength(MAX_HELD);
    expect(held[0]).toBe("2");
    expect(store.sessions.takeHeld(a)).toEqual([]);
    store.sessions.hold(a, "again", 5000);
    store.sessions.forgetIdentity(a);
    expect(store.sessions.takeHeld(a)).toEqual([]);
    // The bot's message retention prunes them too.
    store.pruneBefore(2000);
    expect(store.sessions.takeHeld(b)).toEqual([]);
  });

  it("remembers who made what until the retention or the identity goes", () => {
    const a = attach("a", "a (a)", 1000);
    const b = attach("b", "b (b)", 1000);
    store.sessions.noteMade(a, ["1001:1", "poll:p1"], 1000);
    store.sessions.noteMade(b, ["1001:2"], 5000);
    expect(store.sessions.madeBy("poll:p1")).toBe(a);
    expect(store.sessions.madeBy("1001:2")).toBe(b);

    // The bot's message retention prunes it with the messages.
    store.pruneBefore(2000);
    expect(store.sessions.madeBy("1001:1")).toBeUndefined();
    expect(store.sessions.madeBy("1001:2")).toBe(b);

    // Forgetting an identity forgets what it made.
    store.sessions.noteMade(a, ["1001:3"], 6000);
    store.sessions.forgetIdentity(a);
    expect(store.sessions.madeBy("1001:3")).toBeUndefined();
    expect(store.sessions.madeBy("1001:2")).toBe(b);
  });

  it("upgrades a schema 25 store, renaming stored settings to the shared route names", () => {
    store.close();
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
    const db = new DatabaseSync(file);
    db.exec(`
      DROP TABLE identity_settings;
      DROP TABLE session_identities;
      DROP TABLE moved_messages;
      ALTER TABLE sessions DROP COLUMN identity;
      CREATE TABLE session_settings (
        session_id TEXT PRIMARY KEY, settings TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      INSERT INTO sessions (session_id, label, attached_at, ended, ended_at)
        VALUES ('s1', 'a', 1000, 'dropped', 2000);
      PRAGMA user_version = 25;
    `);
    db.prepare("INSERT INTO session_settings VALUES ('s1', ?, 1500)").run(JSON.stringify(old));
    db.close();

    store = MessageStore.open(file);
    expect(store.sessions.resumable("s1")).toBe(true);
    const id = store.sessions.knownIdentity("s1")?.id ?? "";
    expect(JSON.parse(store.sessions.settings(id) ?? "null")).toEqual({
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
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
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
      attach(`s${i}`, `l${i}`, 1000 + i, i > 0 ? `s${i - 1}` : undefined);
    }
    const db = new DatabaseSync(file, { readOnly: true });
    expect(db.prepare("SELECT count(*) AS n FROM sessions").get()).toEqual({ n: 50 });
    db.close();
  });
});

describe("isResumable", () => {
  it("needs the latest attachment to be this session's (or identity's) and dropped", () => {
    expect(isResumable(undefined, "s1")).toBe(false);
    expect(isResumable({ sessionId: "s1", label: "a", attachedAt: 1 }, "s1")).toBe(false);
    expect(
      isResumable({ sessionId: "s1", label: "a", attachedAt: 1, ended: "dropped" }, "s1"),
    ).toBe(true);
    expect(
      isResumable({ sessionId: "s1", label: "a", attachedAt: 1, ended: "taken-over" }, "s1"),
    ).toBe(false);
    const dropped = { sessionId: "s1", label: "a", attachedAt: 1, ended: "dropped" as const };
    expect(isResumable({ ...dropped, identity: "i1" }, "s2", "i1")).toBe(true);
    expect(isResumable({ ...dropped, identity: "i1" }, "s2", "i2")).toBe(false);
    expect(isResumable(dropped, "s2", "i1")).toBe(false);
  });
});
