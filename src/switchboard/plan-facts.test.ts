import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageStore } from "./store.js";

describe("the plan facts", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-plan-facts-"));
    file = path.join(dir, "bot.sqlite");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const reading = (readAt: number, percent: number) => ({
    custodian: "alice@a",
    plan: "max",
    windows: [{ kind: "five_hour", percentUsed: percent, resetsAt: 9_000 }],
    limited: false,
    readAt,
  });

  it("keeps each plan's newest reading, across a restart", () => {
    const store = MessageStore.open(file);
    store.planFacts.record(reading(200, 40));
    store.planFacts.record(reading(100, 10)); // older: ignored
    store.planFacts.record({ ...reading(150, 70), custodian: "bob@b" });
    store.close();
    const again = MessageStore.open(file);
    expect(again.planFacts.get("alice@a", "max")).toEqual(reading(200, 40));
    expect(again.planFacts.list().map((fact) => fact.custodian)).toEqual(["alice@a", "bob@b"]);
    again.planFacts.forget("alice@a", "max");
    expect(again.planFacts.get("alice@a", "max")).toBeUndefined();
    again.close();
  });

  it("upgrades a schema 72 database: no facts yet", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE plan_facts; PRAGMA user_version = 72;");
    db.close();
    const store = MessageStore.open(file);
    expect(store.planFacts.list()).toEqual([]);
    store.planFacts.record(reading(1, 5));
    expect(store.planFacts.get("alice@a", "max")?.windows[0]?.percentUsed).toBe(5);
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 85 });
    check.close();
  });
});
