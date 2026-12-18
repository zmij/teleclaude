import { describe, expect, it } from "vitest";
import type { FolderProvider, FolderState } from "../runner-sdk/index.js";
import { parseLeftovers, parseSpawnControl } from "../shared/spawn-query.js";
import {
  cleanLeftover,
  type Leftover,
  type LeftoverDeps,
  leftoverOf,
  leftoversOf,
  listLeftovers,
} from "./leftovers.js";
import { controlSpawn, type SpawnControlDeps } from "./spawn-control.js";
import {
  NO_SPAWN_FOLDERS,
  type SpawnFiles,
  type SpawnFolders,
  type SpawnRecord,
} from "./spawns.js";

/** Folders by their state as the core tells it, removals recorded. */
function fakeFiles(states: Record<string, "missing" | "empty" | "bare">) {
  const removed: string[] = [];
  const files: SpawnFiles = {
    isDirectory: async (dir) => (states[dir] ?? "missing") !== "missing",
    exists: async (dir) => (states[dir] ?? "missing") !== "missing",
    mkdir: async () => {},
    remove: async (dir) => {
      removed.push(dir);
      states[dir] = "missing";
    },
    folderState: async (dir) => states[dir] ?? "missing",
    realpath: async (dir) => dir,
  };
  return { files, removed };
}

/** A provider whose folders stand as given; `refuse`: its remove fails (Git's no). */
function fakeProvider(state: FolderState, refuse?: string) {
  const calls: unknown[][] = [];
  const provider: FolderProvider = {
    kind: "worktree",
    offer: async () => undefined,
    list: async () => ({ items: [], more: false }),
    resolve: async () => ({ error: "no" }),
    prepare: async () => {
      throw new Error("no");
    },
    state: async (kept) => {
      calls.push(["state", kept]);
      return state;
    },
    remove: async (kept) => {
      calls.push(["remove", kept]);
      if (refuse !== undefined) {
        throw new Error(refuse);
      }
    },
  };
  return { provider, calls };
}

function setup(
  leftovers: Leftover[],
  states: Record<string, "missing" | "empty" | "bare">,
  options: { folders?: SpawnFolders; inUse?: Record<string, string> } = {},
) {
  const { files, removed } = fakeFiles(states);
  const kept: Leftover[][] = [];
  let current = leftovers;
  const deps: LeftoverDeps = {
    leftovers: () => current,
    keep: async (next) => {
      current = next;
      kept.push(next);
    },
    inUse: async () => new Map(Object.entries(options.inUse ?? {})),
    files,
    folders: options.folders ?? NO_SPAWN_FOLDERS,
    log: () => {},
  };
  return { deps, removed, kept, current: () => current };
}

const root = (name: string): Leftover => ({
  name,
  cwd: `/w/spawns/${name}`,
  at: "2026-12-18T10:00:00.000Z",
});

describe("leftovers", () => {
  it("keeps only folders the runner (or its provider) made", () => {
    const record: SpawnRecord = {
      name: "fix",
      cwd: "/w/spawns/fix",
      lifetime: "persistent",
      created: true,
      at: "",
      extension: { name: "github", kept: { kind: "worktree" } },
      label: "worktree on feat/1",
    };
    const at = new Date("2026-12-18T10:00:00Z");
    expect(leftoverOf(record, at)).toEqual({
      name: "fix",
      cwd: "/w/spawns/fix",
      extension: { name: "github", kept: { kind: "worktree" } },
      label: "worktree on feat/1",
      at: "2026-12-18T10:00:00.000Z",
    });
    expect(leftoverOf({ ...record, created: false }, at)).toBeUndefined();
  });

  it("reads them back from the state, skipping anything malformed", () => {
    expect(
      leftoversOf([
        root("a"),
        { name: "Bad Name", cwd: "/w/x" },
        { name: "rel", cwd: "w/rel" },
        { name: "ext", cwd: "/w/ext", extension: { name: "github", kept: { a: 1 } } },
        { name: "badext", cwd: "/w/b", extension: { name: "../x", kept: {} } },
        null,
      ]),
    ).toEqual([
      root("a"),
      { name: "ext", cwd: "/w/ext", extension: { name: "github", kept: { a: 1 } }, at: "" },
    ]);
    expect(leftoversOf(undefined)).toEqual([]);
  });

  it("lists how each stands: the core's, a provider's, and why it can't be told or removed", async () => {
    const { provider } = fakeProvider("dirty");
    const { deps } = setup(
      [
        root("empty"),
        root("bare"),
        root("gone"),
        { ...root("wt"), extension: { name: "github", kept: {} } },
        { ...root("off"), extension: { name: "other", kept: {} } },
        root("used"),
      ],
      {
        "/w/spawns/empty": "empty",
        "/w/spawns/bare": "bare",
        "/w/spawns/wt": "bare",
        "/w/spawns/off": "bare",
        "/w/spawns/used": "empty",
      },
      {
        folders: {
          ...NO_SPAWN_FOLDERS,
          provider: (name) => (name === "github" ? provider : undefined),
        },
        inUse: { "/w/spawns/used/sub": "inner" },
      },
    );
    const { folders } = await listLeftovers(deps);
    expect(folders.map((entry) => [entry.name, entry.state, entry.inUse])).toEqual([
      ["empty", "empty", undefined],
      ["bare", "bare", undefined],
      ["gone", "missing", undefined],
      ["wt", "dirty", undefined],
      ["off", "unknown", undefined],
      ["used", "empty", "inner"],
    ]);
    expect(folders[4]?.why).toMatch(/other extension is off here/);
    expect(folders[3]?.why).toMatch(/uncommitted, unpushed or stashed/);
    // What the switchboard checks takes it.
    expect(parseLeftovers({ folders })).toHaveLength(6);
  });

  it("removes an empty or clean folder at once, and forgets a missing one", async () => {
    const claimed = fakeProvider("clean");
    const { deps, removed, current } = setup(
      [root("empty"), root("git"), root("gone")],
      {
        "/w/spawns/empty": "empty",
        "/w/spawns/git": "bare",
      },
      {
        folders: {
          ...NO_SPAWN_FOLDERS,
          claim: async () => ({ provider: claimed.provider, kept: "k" }),
        },
      },
    );
    const clean = (name: string) =>
      cleanLeftover(
        deps,
        parseSpawnControl({ name, action: "clean", folder: `/w/spawns/${name}` }),
      );
    expect(await clean("empty")).toEqual({ ok: true });
    expect(await clean("git")).toEqual({ ok: true });
    expect(await clean("gone")).toEqual({ ok: true });
    expect(removed).toEqual(["/w/spawns/empty", "/w/spawns/git"]);
    expect(current()).toEqual([]);
    expect(await clean("gone")).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/no folder of gone/),
    });
  });

  it("removes a dirty or bare folder only with the owner's yes", async () => {
    const { deps, removed, current } = setup([root("bare")], { "/w/spawns/bare": "bare" });
    const control = { name: "bare", action: "clean", folder: "/w/spawns/bare" };
    expect(await cleanLeftover(deps, parseSpawnControl(control))).toEqual({
      ok: false,
      reason: expect.stringMatching(/not under version control.*needs your yes/),
    });
    expect(removed).toEqual([]);
    expect(await cleanLeftover(deps, parseSpawnControl({ ...control, force: true }))).toEqual({
      ok: true,
    });
    expect(removed).toEqual(["/w/spawns/bare"]);
    expect(current()).toEqual([]);
  });

  it("never removes a folder a session runs in, or one its extension can't judge", async () => {
    const { deps, removed } = setup(
      [root("used"), { ...root("off"), extension: { name: "github", kept: {} } }],
      { "/w/spawns/used": "empty", "/w/spawns/off": "bare" },
      { inUse: { "/w/spawns/used": "used" } },
    );
    expect(
      await cleanLeftover(
        deps,
        parseSpawnControl({ name: "used", action: "clean", folder: "/w/spawns/used", force: true }),
      ),
    ).toEqual({ ok: false, reason: "used runs in it now" });
    expect(
      await cleanLeftover(
        deps,
        parseSpawnControl({ name: "off", action: "clean", folder: "/w/spawns/off", force: true }),
      ),
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/github extension is off/) });
    expect(removed).toEqual([]);
  });

  it("has a provider remove its worktree, and keeps the leftover when it refuses", async () => {
    const { provider, calls } = fakeProvider("dirty", "contains modified or untracked files");
    const { deps, current } = setup(
      [{ ...root("wt"), extension: { name: "github", kept: { w: 1 } } }],
      { "/w/spawns/wt": "bare" },
      { folders: { ...NO_SPAWN_FOLDERS, provider: () => provider } },
    );
    const answer = await cleanLeftover(
      deps,
      parseSpawnControl({ name: "wt", action: "clean", folder: "/w/spawns/wt", force: true }),
    );
    expect(answer).toEqual({
      ok: false,
      reason: "not removed: contains modified or untracked files",
    });
    expect(calls).toEqual([
      ["state", { w: 1 }],
      ["remove", { w: 1 }],
    ]);
    expect(current()).toHaveLength(1);
  });

  it("goes through the session control, which checks the request", async () => {
    const { deps } = setup([root("a")], { "/w/spawns/a": "empty" });
    const control: SpawnControlDeps = {
      own: { name: "front", cwd: "/w/front" },
      sessions: () => new Map(),
      records: () => [],
      defaultProvider: "anthropic",
      end: async () => undefined,
      revive: async () => {},
      clean: (value) => cleanLeftover(deps, value),
      log: () => {},
    };
    expect(
      await controlSpawn(control, { name: "a", action: "clean", folder: "/w/spawns/a" }),
    ).toEqual({
      ok: true,
    });
    await expect(controlSpawn(control, { name: "a", action: "clean" })).rejects.toThrow(
      /control.folder must be an absolute path/,
    );
    await expect(
      controlSpawn(control, { name: "a", action: "stop", folder: "/w/spawns/a" }),
    ).rejects.toThrow(/only with the clean action/);
  });
});
