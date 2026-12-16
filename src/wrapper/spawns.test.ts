import { describe, expect, it } from "vitest";
import {
  type FolderState,
  prepareSpawn,
  revival,
  type SpawnContext,
  type SpawnFiles,
  type SpawnRecord,
  spawnName,
  spawnRecordsOf,
} from "./spawns.js";

/** A file system of folders, recorded. */
function fakeFiles(dirs: string[] = [], states: Record<string, FolderState> = {}) {
  const present = new Set(dirs);
  const made: string[] = [];
  const removed: string[] = [];
  const files: SpawnFiles = {
    isDirectory: async (dir) => present.has(dir),
    exists: async (file) => present.has(file),
    mkdir: async (dir) => {
      present.add(dir);
      made.push(dir);
    },
    remove: async (dir) => {
      present.delete(dir);
      removed.push(dir);
    },
    folderState: async (dir) => states[dir] ?? "missing",
  };
  return { files, made, removed };
}

const context: SpawnContext = {
  name: "front",
  cwd: "/work/front",
  root: "/work/spawns",
  lifetime: "persistent",
};
const now = new Date("2026-12-14T10:00:00Z");

describe("spawnName", () => {
  const free = async () => false;
  it("takes the name given, else one from the message, else spawn-N", async () => {
    expect(await spawnName({ folder: { kind: "root" }, name: "mine" }, free)).toBe("mine");
    expect(await spawnName({ folder: { kind: "root" }, message: "Fix CI now" }, free)).toBe(
      "fix-ci-now",
    );
    expect(await spawnName({ folder: { kind: "root" }, message: "Готово" }, free)).toBe("spawn-1");
  });

  it("numbers a made-up name that is taken, and refuses a given one", async () => {
    const taken = new Set(["fix-ci", "fix-ci-2", "spawn-1"]);
    const isTaken = async (name: string) => taken.has(name);
    expect(await spawnName({ folder: { kind: "root" }, message: "fix ci" }, isTaken)).toBe(
      "fix-ci-3",
    );
    expect(await spawnName({ folder: { kind: "root" } }, isTaken)).toBe("spawn-2");
    await expect(spawnName({ folder: { kind: "root" }, name: "fix-ci" }, isTaken)).rejects.toThrow(
      /the name fix-ci is taken here/,
    );
  });
});

describe("prepareSpawn", () => {
  it("makes a new folder under the root, named after the session", async () => {
    const { files, made } = fakeFiles();
    const prepared = await prepareSpawn(
      { folder: { kind: "root" }, message: "write docs", roles: ["writer"] },
      context,
      new Set(["front"]),
      files,
      now,
    );
    expect(prepared).toEqual({
      record: {
        name: "write-docs",
        cwd: "/work/spawns/write-docs",
        lifetime: "persistent",
        roles: ["writer"],
        created: true,
        at: "2026-12-14T10:00:00.000Z",
      },
      message: "write docs",
    });
    expect(made).toEqual(["/work/spawns/write-docs"]);
  });

  it("skips names whose folder is there already", async () => {
    const { files } = fakeFiles(["/work/spawns/spawn-1"]);
    const prepared = await prepareSpawn(
      { folder: { kind: "root" }, lifetime: "transient" },
      context,
      new Set(),
      files,
      now,
    );
    expect(prepared.record).toMatchObject({ name: "spawn-2", lifetime: "transient" });
  });

  it("runs in the wrapper's folder, or an existing one it is given, without making any", async () => {
    const { files, made } = fakeFiles(["/elsewhere"]);
    const same = await prepareSpawn(
      { folder: { kind: "same" }, name: "helper" },
      context,
      new Set(["front"]),
      files,
      now,
    );
    expect(same.record).toMatchObject({ name: "helper", cwd: "/work/front", created: false });
    const given = await prepareSpawn(
      { folder: { kind: "path", path: "/elsewhere" } },
      context,
      new Set(),
      files,
      now,
    );
    expect(given.record).toMatchObject({ name: "spawn-1", cwd: "/elsewhere", created: false });
    await expect(
      prepareSpawn({ folder: { kind: "path", path: "/nowhere" } }, context, new Set(), files, now),
    ).rejects.toThrow(/\/nowhere is not a folder here/);
    await expect(
      prepareSpawn({ folder: { kind: "same" }, name: "front" }, context, new Set(), files, now),
    ).rejects.toThrow(/taken/);
    expect(made).toEqual([]);
  });
});

describe("revival", () => {
  const record = (lifetime: SpawnRecord["lifetime"], created = true): SpawnRecord => ({
    name: "s",
    cwd: "/work/spawns/s",
    lifetime,
    created,
    at: "",
  });

  it("revives persistent spawns", async () => {
    expect(await revival(record("persistent"), fakeFiles().files)).toEqual({ kind: "revive" });
  });

  it("removes a transient spawn's folder only when the wrapper made it and nothing is lost", async () => {
    const at = (state: FolderState) => fakeFiles([], { "/work/spawns/s": state }).files;
    expect(await revival(record("transient"), at("clean"))).toEqual({ kind: "remove" });
    expect(await revival(record("transient"), at("empty"))).toEqual({ kind: "remove" });
    expect(await revival(record("transient"), at("dirty"))).toMatchObject({ kind: "keep" });
    expect(await revival(record("transient"), at("bare"))).toMatchObject({ kind: "keep" });
    expect(await revival(record("transient"), at("missing"))).toEqual({ kind: "drop" });
    expect(await revival(record("transient", false), at("clean"))).toEqual({ kind: "drop" });
  });
});

describe("spawnRecordsOf", () => {
  it("keeps the well-formed records", () => {
    expect(
      spawnRecordsOf([
        { name: "a", cwd: "/w/a", lifetime: "persistent", created: true, at: "t" },
        { name: "Bad", cwd: "/w/b", lifetime: "persistent" },
        { name: "c", cwd: "relative", lifetime: "persistent" },
        { name: "d", cwd: "/w/d", lifetime: "transient", roles: ["x"] },
        "junk",
      ]),
    ).toEqual([
      { name: "a", cwd: "/w/a", lifetime: "persistent", created: true, at: "t" },
      {
        name: "d",
        cwd: "/w/d",
        lifetime: "transient",
        roles: ["x"],
        created: false,
        at: "",
      },
    ]);
    expect(spawnRecordsOf(undefined)).toEqual([]);
  });

  it("keeps a record's custody plans when they are plan names", () => {
    expect(
      spawnRecordsOf([
        { name: "a", cwd: "/w/a", lifetime: "persistent", plans: ["sfp", "work"] },
        { name: "b", cwd: "/w/b", lifetime: "persistent", plans: ["../x"] },
      ]),
    ).toEqual([
      {
        name: "a",
        cwd: "/w/a",
        lifetime: "persistent",
        plans: ["sfp", "work"],
        created: false,
        at: "",
      },
      { name: "b", cwd: "/w/b", lifetime: "persistent", created: false, at: "" },
    ]);
  });
});
