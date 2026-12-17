import { describe, expect, it } from "vitest";
import type { FolderProvider, FolderState } from "../runner-sdk/index.js";
import {
  prepareSpawn,
  revival,
  type SpawnContext,
  type SpawnFiles,
  type SpawnFolders,
  type SpawnRecord,
  spawnName,
  spawnRecordsOf,
} from "./spawns.js";

/** A file system of folders, recorded. */
function fakeFiles(dirs: string[] = [], states: Record<string, "missing" | "empty" | "bare"> = {}) {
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
    realpath: async (dir) => dir,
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

  it("runs in the runner's folder, or an existing one it is given, without making any", async () => {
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

  it("without a provider, removes a transient spawn's folder only when the runner made it and it is empty", async () => {
    const at = (state: "missing" | "empty" | "bare") => fakeFiles([], { "/work/spawns/s": state });
    const empty = at("empty");
    const removing = await revival(record("transient"), empty.files);
    expect(removing).toMatchObject({ kind: "remove" });
    if (removing.kind === "remove") {
      await removing.remove();
    }
    expect(empty.removed).toEqual(["/work/spawns/s"]);
    // Files and no extension to tell them clean (a git work tree too): kept.
    expect(await revival(record("transient"), at("bare").files)).toMatchObject({
      kind: "keep",
      why: expect.stringMatching(/no extension claims it/),
    });
    expect(await revival(record("transient"), at("missing").files)).toEqual({ kind: "drop" });
    expect(await revival(record("transient", false), at("empty").files)).toEqual({
      kind: "drop",
    });
  });

  it("asks a provider that claims a root folder whether it is clean", async () => {
    const bare = fakeFiles([], { "/work/spawns/s": "bare" });
    const states: FolderState[] = ["clean", "dirty"];
    const provider = fakeProvider(states);
    const folders: SpawnFolders = {
      provider: () => undefined,
      claim: async (folder) => ({ provider, kept: { root: folder } }),
      busyElsewhere: () => undefined,
    };
    const clean = await revival(record("transient"), bare.files, folders);
    expect(clean).toMatchObject({ kind: "remove" });
    if (clean.kind === "remove") {
      await clean.remove();
    }
    // The core removes a root folder it made; the provider only judged it.
    expect(bare.removed).toEqual(["/work/spawns/s"]);
    expect(provider.calls).toEqual([["state", { root: "/work/spawns/s" }]]);
    expect(await revival(record("transient"), bare.files, folders)).toMatchObject({
      kind: "keep",
      why: expect.stringMatching(/uncommitted/),
    });
  });

  it("leaves an extension's folder to its provider, and keeps it when the provider is gone", async () => {
    const files = fakeFiles().files;
    const kept = { worktree: "/work/spawns/s" };
    const withExtension: SpawnRecord = {
      ...record("transient"),
      extension: { name: "github", kept },
    };
    const provider = fakeProvider(["clean", "dirty", "missing"]);
    const folders: SpawnFolders = {
      provider: (name) => (name === "github" ? provider : undefined),
      claim: async () => undefined,
      busyElsewhere: () => undefined,
    };
    const clean = await revival(withExtension, files, folders);
    expect(clean).toMatchObject({ kind: "remove" });
    if (clean.kind === "remove") {
      await clean.remove();
    }
    expect(provider.calls).toEqual([
      ["state", kept],
      ["remove", kept],
    ]);
    expect(await revival(withExtension, files, folders)).toMatchObject({ kind: "keep" });
    expect(await revival(withExtension, files, folders)).toEqual({ kind: "drop" });
    expect(await revival(withExtension, files)).toMatchObject({
      kind: "keep",
      why: expect.stringMatching(/github extension is off here/),
    });
    // A folder it did not make (an existing worktree) is never removed.
    expect(await revival({ ...withExtension, created: false }, files, folders)).toEqual({
      kind: "drop",
    });
  });
});

/** A provider whose state() answers in turn, recording its calls. */
function fakeProvider(
  states: FolderState[],
  prepared?: Awaited<ReturnType<FolderProvider["prepare"]>>,
) {
  const calls: unknown[][] = [];
  const provider: FolderProvider & { calls: unknown[][] } = {
    kind: "worktree",
    calls,
    offer: async () => undefined,
    list: async () => ({ items: [], more: false }),
    resolve: async () => ({ error: "no" }),
    prepare: async (spec, spawn) => {
      calls.push(["prepare", spec, spawn]);
      if (prepared === undefined) {
        throw new Error("no worktree for you");
      }
      return prepared;
    },
    state: async (kept) => {
      calls.push(["state", kept]);
      return states.shift() ?? "dirty";
    },
    remove: async (kept) => {
      calls.push(["remove", kept]);
    },
  };
  return provider;
}

describe("prepareSpawn with extensions and busy folders", () => {
  it("has the provider make an extension's folder, and keeps what it gives for cleanup", async () => {
    const { files } = fakeFiles(["/work/spawns/issue-292"]);
    const provider = fakeProvider([], {
      path: "/work/spawns/issue-292",
      created: true,
      label: "worktree on feat/292",
      kept: { kind: "worktree", path: "/work/spawns/issue-292" },
    });
    const folders: SpawnFolders = {
      provider: (name) => (name === "github" ? provider : undefined),
      claim: async () => undefined,
      busyElsewhere: () => undefined,
    };
    const prepared = await prepareSpawn(
      {
        folder: { kind: "extension", extension: "github", spec: { option: "issue", number: 292 } },
        name: "issue-292b",
        model: "opus",
      },
      context,
      new Set(),
      files,
      now,
      folders,
    );
    expect(provider.calls[0]).toEqual([
      "prepare",
      { option: "issue", number: 292 },
      { name: "issue-292b", root: "/work/spawns" },
    ]);
    expect(prepared.record).toEqual({
      name: "issue-292b",
      cwd: "/work/spawns/issue-292",
      lifetime: "persistent",
      created: true,
      at: "2026-12-14T10:00:00.000Z",
      extension: { name: "github", kept: { kind: "worktree", path: "/work/spawns/issue-292" } },
      label: "worktree on feat/292",
      model: "opus",
    });
  });

  it("refuses an extension the runner does not run, and passes the provider's refusal on", async () => {
    const { files } = fakeFiles();
    const spec = {
      folder: { kind: "extension" as const, extension: "github", spec: { option: "ongoing" } },
    };
    await expect(prepareSpawn(spec, context, new Set(), files, now)).rejects.toThrow(
      /this runner has no github extension/,
    );
    const folders: SpawnFolders = {
      provider: () => fakeProvider([]),
      claim: async () => undefined,
      busyElsewhere: () => undefined,
    };
    await expect(prepareSpawn(spec, context, new Set(), files, now, folders)).rejects.toThrow(
      /no worktree for you/,
    );
  });

  it("refuses a folder a session of another runner of this user runs in", async () => {
    const { files } = fakeFiles(["/elsewhere"]);
    const folders: SpawnFolders = {
      provider: () => undefined,
      claim: async () => undefined,
      busyElsewhere: (folder) => (folder === "/elsewhere" ? "fix-ci (front-mac)" : undefined),
    };
    await expect(
      prepareSpawn(
        { folder: { kind: "path", path: "/elsewhere" } },
        context,
        new Set(),
        files,
        now,
        folders,
      ),
    ).rejects.toThrow(/\/elsewhere is in use by fix-ci \(front-mac\)/);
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

  it("keeps a spawn's id when it is one", () => {
    expect(
      spawnRecordsOf([
        { name: "a", cwd: "/w/a", lifetime: "persistent", spawnId: "w0123456789abcdef" },
        { name: "b", cwd: "/w/b", lifetime: "persistent", spawnId: "no; rm" },
      ]).map((record) => record.spawnId),
    ).toEqual(["w0123456789abcdef", undefined]);
  });

  it("keeps an extension's record, its label, its model and its provider", () => {
    expect(
      spawnRecordsOf([
        {
          name: "a",
          cwd: "/w/a",
          lifetime: "transient",
          created: true,
          extension: { name: "github", kept: { path: "/w/a" } },
          label: "worktree on feat/1",
          model: "gpt-6",
          provider: "codex",
        },
        {
          name: "b",
          cwd: "/w/b",
          lifetime: "transient",
          extension: { name: "Bad Name", kept: {} },
          model: "rm -rf",
          provider: "elsewhere",
        },
      ]),
    ).toEqual([
      {
        name: "a",
        cwd: "/w/a",
        lifetime: "transient",
        created: true,
        at: "",
        extension: { name: "github", kept: { path: "/w/a" } },
        label: "worktree on feat/1",
        model: "gpt-6",
        provider: "codex",
      },
      { name: "b", cwd: "/w/b", lifetime: "transient", created: false, at: "" },
    ]);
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
