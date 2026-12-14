import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageStore } from "./store.js";
import { BASELINE_VERSION } from "./store-baseline.js";

/** A store's structure: tables with their columns, and indexes with theirs. */
function structure(file: string): unknown {
  const db = new DatabaseSync(file, { readOnly: true });
  const names = (type: string) =>
    db
      .prepare(
        "SELECT name, tbl_name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all(type) as { name: string; tbl_name: string }[];
  const tables = Object.fromEntries(
    names("table").map(({ name }) => [
      name,
      db.prepare(`PRAGMA table_xinfo(${JSON.stringify(name)})`).all(),
    ]),
  );
  const indexes = Object.fromEntries(
    names("index").map(({ name, tbl_name }) => [
      name,
      {
        table: tbl_name,
        columns: db.prepare(`PRAGMA index_xinfo(${JSON.stringify(name)})`).all(),
        unique: (
          db.prepare(`PRAGMA index_list(${JSON.stringify(tbl_name)})`).all() as {
            name: string;
            unique: number;
          }[]
        ).find((index) => index.name === name)?.unique,
      },
    ]),
  );
  const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  db.close();
  return { user_version, tables, indexes };
}

describe("the store's baseline", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-baseline-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("makes a new store just like one upgraded through every step", () => {
    const fresh = path.join(dir, "fresh.sqlite");
    MessageStore.open(fresh).close();
    // An empty store at schema 2 (the oldest the steps start from) takes every step.
    const upgraded = path.join(dir, "upgraded.sqlite");
    const db = new DatabaseSync(upgraded);
    db.exec("PRAGMA user_version = 2");
    db.close();
    MessageStore.open(upgraded).close();
    const expected = structure(upgraded) as { user_version: number; tables: object };
    expect(expected.user_version).toBeGreaterThanOrEqual(BASELINE_VERSION);
    expect(Object.keys(expected.tables).length).toBeGreaterThan(40);
    expect(structure(fresh)).toEqual(expected);
  });
});
