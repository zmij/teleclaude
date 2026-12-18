import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageStore } from "./store.js";

describe("the job store", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-job-store-"));
    file = path.join(dir, "bot.sqlite");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps each job's last run across restarts", () => {
    const store = MessageStore.open(file);
    expect(store.jobs.lastRun("cats")).toBeUndefined();
    store.jobs.started("cats", 60_000);
    store.jobs.started("cats", 120_000);
    store.jobs.started("dogs", 60_000);
    store.close();
    const again = MessageStore.open(file);
    expect(again.jobs.lastRun("cats")).toBe(120_000);
    expect(again.jobs.lastRun("dogs")).toBe(60_000);
    again.close();
  });

  it("upgrades a schema 60 store", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE job_runs; PRAGMA user_version = 60");
    db.close();
    const store = MessageStore.open(file);
    store.jobs.started("cats", 60_000);
    expect(store.jobs.lastRun("cats")).toBe(60_000);
    store.close();
    const check = new DatabaseSync(file);
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 65 });
    check.close();
  });
});
