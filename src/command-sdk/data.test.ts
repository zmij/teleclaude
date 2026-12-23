import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DATA_FILE, kvOf, openDatabase } from "./data.js";

describe("a program's database and its key–value helper", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-data-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("opens data.sqlite in the state folder, making the folder when missing", async () => {
    const stateDir = path.join(dir, "commands", "app-game");
    const db = openDatabase(stateDir);
    db.exec("CREATE TABLE t (x INTEGER)");
    db.close();
    expect((await stat(path.join(stateDir, DATA_FILE))).isFile()).toBe(true);
    expect((await stat(stateDir)).mode & 0o777).toBe(0o700);
  });

  it("gets, sets, deletes, lists, counts and appends JSON values per namespace", () => {
    const db = openDatabase(dir);
    const votes = kvOf(db, "votes");
    const other = kvOf(db, "other");
    expect(votes.get("a")).toBeUndefined();
    votes.set("a", { yes: 1 });
    votes.set("b_1", [1]);
    votes.set("b%2", null);
    other.set("a", "elsewhere");
    expect(votes.get("a")).toEqual({ yes: 1 });
    expect(votes.get("b%2")).toBeNull();
    // A prefix is matched literally (no LIKE wildcards), keys in order.
    expect(votes.list({ prefix: "b_" })).toEqual([{ key: "b_1", value: [1] }]);
    expect(votes.list({ limit: 2 }).map((item) => item.key)).toEqual(["a", "b%2"]);
    expect(votes.incr("n")).toBe(1);
    expect(votes.incr("n", 4)).toBe(5);
    expect(() => votes.incr("a")).toThrow(/integer/);
    expect(votes.append("log", "x")).toBe(1);
    expect(votes.append("log", "y")).toBe(2);
    expect(votes.get("log")).toEqual(["x", "y"]);
    expect(() => votes.append("n", 1)).toThrow(/list/);
    expect(votes.delete("a")).toBe(true);
    expect(votes.delete("a")).toBe(false);
    expect(() => votes.set("u", undefined)).toThrow(/JSON/);
    expect(() => votes.get("")).toThrow(/key/);
    expect(other.get("a")).toBe("elsewhere");
    db.close();
    // It lasts: another run (another connection) reads it.
    const again = openDatabase(dir);
    expect(kvOf(again, "votes").get("n")).toBe(5);
    again.close();
  });
});
