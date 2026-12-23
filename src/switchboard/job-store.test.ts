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
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 83 });
    check.close();
  });

  it("keeps how the last run went, and the last skipped turn", () => {
    const store = MessageStore.open(file);
    expect(store.jobs.record("cats")).toBeUndefined();
    store.jobs.started("cats", 60_000, 60_100);
    expect(store.jobs.record("cats")).toEqual({ due: 60_000, startedAt: 60_100 });
    store.jobs.finished("cats", 62_100, 2000, "exit code 1");
    store.jobs.skipped("cats", 120_000, "still_running");
    expect(store.jobs.record("cats")).toEqual({
      due: 60_000,
      startedAt: 60_100,
      finishedAt: 62_100,
      durationMs: 2000,
      outcome: "failed",
      error: "exit code 1",
      skippedAt: 120_000,
      skipReason: "still_running",
    });
    // A new run clears the last one's outcome, not the skipped turn.
    store.jobs.started("cats", 180_000, 180_050);
    store.jobs.finished("cats", 180_550, 500);
    expect(store.jobs.record("cats")).toEqual({
      due: 180_000,
      startedAt: 180_050,
      finishedAt: 180_550,
      durationMs: 500,
      outcome: "ok",
      skippedAt: 120_000,
      skipReason: "still_running",
    });
    store.close();
  });

  it("upgrades a schema 68 store, keeping the runs it knew", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec(`DROP TABLE job_runs;
      CREATE TABLE job_runs (job TEXT PRIMARY KEY, due INTEGER NOT NULL);
      INSERT INTO job_runs (job, due) VALUES ('cats', 60000);
      PRAGMA user_version = 68`);
    db.close();
    const store = MessageStore.open(file);
    expect(store.jobs.record("cats")).toEqual({ due: 60_000 });
    store.jobs.finished("cats", 61_000, 1000);
    expect(store.jobs.record("cats")?.outcome).toBe("ok");
    store.close();
    const check = new DatabaseSync(file);
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 83 });
    check.close();
  });
});
