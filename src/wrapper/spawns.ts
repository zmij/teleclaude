/**
 * The wrapper's spawned sessions (docs/design/spawning.md, step 1): what a
 * spawn request starts (its name and folder), the record kept of it in the
 * wrapper's state, and what a restart does with it. The file system and git
 * sit behind {@link SpawnFiles}, so the logic is tested with fakes.
 */
import path from "node:path";
import { PLAN_NAME } from "../shared/custody.js";
import {
  SPAWN_LIFETIMES,
  SPAWN_NAME,
  type SpawnLifetime,
  type SpawnSpec,
  slugOf,
} from "../shared/spawn.js";

/** A spawned session, as the wrapper's state keeps it. */
export interface SpawnRecord {
  name: string;
  /** The folder it runs in. */
  cwd: string;
  lifetime: SpawnLifetime;
  /** Its roles on the wrapper's own bot, when the request set them. */
  roles?: string[];
  /**
   * The custody plans it runs on, inherited from the session it was spawned from
   * (docs/design/credential-custody.md); absent without custody.
   */
  plans?: string[];
  /** Whether the wrapper made its folder (under the root): only those are ever removed. */
  created: boolean;
  /** When it was spawned (ISO). */
  at: string;
}

/** How a folder stands in version control, for what a restart does with a transient spawn's. */
export type FolderState =
  /** Nothing in it. */
  | "empty"
  /** A git work tree with nothing uncommitted and nothing unpushed. */
  | "clean"
  /** A git work tree with uncommitted or unpushed work. */
  | "dirty"
  /** Files, but no version control: nothing tells what is safe to lose. */
  | "bare"
  /** It is gone already. */
  | "missing";

export interface SpawnFiles {
  /** Whether a path is a directory; false when there is nothing there (or not a directory). */
  isDirectory(dir: string): Promise<boolean>;
  /** Whether anything is at a path. */
  exists(file: string): Promise<boolean>;
  /** Makes a directory and its parents. */
  mkdir(dir: string): Promise<void>;
  /** Removes a directory and what is in it. */
  remove(dir: string): Promise<void>;
  /** How a folder stands (see {@link FolderState}). */
  folderState(dir: string): Promise<FolderState>;
}

/** The wrapper a spawn runs under: its own session's name and folder, and its spawn settings. */
export interface SpawnContext {
  /** The wrapper's own session's name. */
  name: string;
  /** Its folder. */
  cwd: string;
  /** `spawn.root`, or `spawns` next to the wrapper's folder. */
  root: string;
  /** `spawn.default`. */
  lifetime: SpawnLifetime;
}

/** What a spawn request starts: a record to keep, and the first input. */
export interface PreparedSpawn {
  record: SpawnRecord;
  message?: string;
}

/** The records in the wrapper's state; anything malformed is skipped. */
export function spawnRecordsOf(value: unknown): SpawnRecord[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const records: SpawnRecord[] = [];
  for (const item of value) {
    if (item === null || typeof item !== "object") {
      continue;
    }
    const raw = item as Record<string, unknown>;
    // Records of 0.1.195 also carry `by` (the session that asked): ignored.
    const { name, cwd, lifetime, roles, plans, created, at } = raw;
    if (
      typeof name !== "string" ||
      !SPAWN_NAME.test(name) ||
      typeof cwd !== "string" ||
      !path.isAbsolute(cwd) ||
      !SPAWN_LIFETIMES.includes(lifetime as SpawnLifetime)
    ) {
      continue;
    }
    records.push({
      name,
      cwd,
      lifetime: lifetime as SpawnLifetime,
      ...(Array.isArray(roles) &&
        roles.every((role) => typeof role === "string") && { roles: roles as string[] }),
      ...(Array.isArray(plans) &&
        plans.every((plan) => typeof plan === "string" && PLAN_NAME.test(plan)) && {
          plans: plans as string[],
        }),
      created: created === true,
      at: typeof at === "string" ? at : "",
    });
  }
  return records;
}

/**
 * The spawn's name: the one asked for (refused when taken), else one made from
 * the first message, else `spawn-N`; a made-up one gets `-2`, `-3`... when
 * taken. `taken` tells whether a name is in use (by a session or a folder).
 */
export async function spawnName(
  spec: SpawnSpec,
  taken: (name: string) => Promise<boolean>,
): Promise<string> {
  if (spec.name !== undefined) {
    if (await taken(spec.name)) {
      throw new Error(`the name ${spec.name} is taken here; pick another`);
    }
    return spec.name;
  }
  const base = spec.message === undefined ? undefined : slugOf(spec.message);
  if (base !== undefined) {
    for (let n = 1; n < 100; n++) {
      const name = n === 1 ? base : `${base}-${n}`;
      if (!(await taken(name))) {
        return name;
      }
    }
  }
  for (let n = 1; n < 1000; n++) {
    const name = `spawn-${n}`;
    if (!(await taken(name))) {
      return name;
    }
  }
  throw new Error("no free name for the spawn; give one");
}

/**
 * Works out what a spawn request starts, and makes its folder when it gets a
 * new one: the request's folder must exist when it names one; a new folder
 * under the root must not. `running` are the names of the wrapper's sessions
 * (its own and its spawns').
 */
export async function prepareSpawn(
  spec: SpawnSpec,
  context: SpawnContext,
  running: ReadonlySet<string>,
  files: SpawnFiles,
  now: Date,
): Promise<PreparedSpawn> {
  const name = await spawnName(
    spec,
    async (candidate) =>
      running.has(candidate) ||
      candidate === context.name ||
      (spec.folder.kind === "root" && (await files.exists(path.join(context.root, candidate)))),
  );
  let cwd: string;
  let created = false;
  switch (spec.folder.kind) {
    case "same":
      cwd = context.cwd;
      break;
    case "path":
      cwd = path.resolve(spec.folder.path);
      if (!(await files.isDirectory(cwd))) {
        throw new Error(`${cwd} is not a folder here`);
      }
      break;
    case "root":
      cwd = path.join(context.root, name);
      if (await files.exists(cwd)) {
        throw new Error(`${cwd} is there already; pick another name`);
      }
      await files.mkdir(cwd);
      created = true;
      break;
  }
  return {
    record: {
      name,
      cwd,
      lifetime: spec.lifetime ?? context.lifetime,
      ...(spec.roles !== undefined && { roles: spec.roles }),
      created,
      at: now.toISOString(),
    },
    ...(spec.message !== undefined && { message: spec.message }),
  };
}

/** What a wrapper's start does with a spawn it recorded. */
export type Revival =
  | { kind: "revive" }
  /** A transient spawn's folder the wrapper made, with nothing in it to lose. */
  | { kind: "remove" }
  /** A transient spawn's folder kept: why. */
  | { kind: "keep"; why: string }
  /** A transient spawn with nothing left to do. */
  | { kind: "drop" };

/**
 * Persistent spawns come back; transient ones don't. A transient spawn's
 * folder goes only when the wrapper made it and it is empty or a clean git
 * work tree (nothing uncommitted, nothing unpushed); a dirty or bare one stays.
 */
export async function revival(record: SpawnRecord, files: SpawnFiles): Promise<Revival> {
  if (record.lifetime === "persistent") {
    return { kind: "revive" };
  }
  if (!record.created) {
    return { kind: "drop" };
  }
  const state = await files.folderState(record.cwd);
  switch (state) {
    case "missing":
      return { kind: "drop" };
    case "empty":
    case "clean":
      return { kind: "remove" };
    case "dirty":
      return { kind: "keep", why: "it has uncommitted or unpushed work" };
    case "bare":
      return { kind: "keep", why: "it is not under version control" };
  }
}
