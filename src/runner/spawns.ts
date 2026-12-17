/**
 * The runner's spawned sessions (docs/design/spawning.md, step 1): what a
 * spawn request starts (its name and folder), the record kept of it in the
 * runner's state, and what a restart does with it. The file system sits
 * behind {@link SpawnFiles} and the extensions' folder providers behind
 * {@link SpawnFolders}, so the logic is tested with fakes. The core knows no
 * version control (docs/design/runner-extensions.md#cleanup-without-git-in-the-core):
 * a folder is told clean only by a provider.
 */
import path from "node:path";
import type { FolderProvider, FolderState } from "../runner-sdk/index.js";
import { PLAN_NAME } from "../shared/custody.js";
import {
  MAX_FOLDER_SPEC,
  plainAbsolute,
  SPAWN_EXTENSION,
  SPAWN_ID,
  SPAWN_LIFETIMES,
  SPAWN_MODEL,
  SPAWN_NAME,
  type SpawnLifetime,
  type SpawnSpec,
  slugOf,
} from "../shared/spawn.js";
import { jsonSize } from "./extensions.js";

export type { FolderState } from "../runner-sdk/index.js";

/** A spawned session, as the runner's state keeps it. */
export interface SpawnRecord {
  name: string;
  /** The folder it runs in. */
  cwd: string;
  lifetime: SpawnLifetime;
  /** Its roles on the runner's own bot, when the request set them. */
  roles?: string[];
  /**
   * The custody plans it runs on, inherited from the session it was spawned from
   * (docs/design/credential-custody.md); absent without custody.
   */
  plans?: string[];
  /** Whether the runner made its folder (under the root): only those are ever removed. */
  created: boolean;
  /**
   * The extension whose provider prepared its folder, with what the provider
   * keeps for cleanup; absent for the core's own folders.
   */
  extension?: { name: string; kept: unknown };
  /** What the provider calls the folder ("worktree on feat/292"). */
  label?: string;
  /** claude's `--model` for it, when the request set one. */
  model?: string;
  /**
   * The provider that model runs on, when it is not the runner's own
   * (`model.provider`): `codex` for a Codex model in an Anthropic runner, and back.
   */
  provider?: "anthropic" | "codex";
  /** When it was spawned (ISO). */
  at: string;
  /**
   * The switchboard's id for the spawn (SpawnEvent.spawnId): the session is
   * started with it, revived ones too, and presents it on attach.
   */
  spawnId?: string;
}

export interface SpawnFiles {
  /** Whether a path is a directory; false when there is nothing there (or not a directory). */
  isDirectory(dir: string): Promise<boolean>;
  /** Whether anything is at a path. */
  exists(file: string): Promise<boolean>;
  /** Makes a directory and its parents. */
  mkdir(dir: string): Promise<void>;
  /** Removes a directory and what is in it. */
  remove(dir: string): Promise<void>;
  /**
   * How a folder stands as far as the core can tell, without version control:
   * `missing`, `empty`, or `bare` (anything in it).
   */
  folderState(dir: string): Promise<"missing" | "empty" | "bare">;
  /** The folder through symbolic links (as busy folders are reported); the path when it can't be. */
  realpath(dir: string): Promise<string>;
}

/** The extensions' folder providers and the busy folders, as spawning uses them. */
export interface SpawnFolders {
  /** An extension's folder provider, when it runs here. */
  provider(extension: string): FolderProvider | undefined;
  /** A provider that claims a root folder the runner made, with what its `state` gets. */
  claim(folder: string): Promise<{ provider: FolderProvider; kept: unknown } | undefined>;
  /**
   * Who runs a session in a folder (resolved) in another runner of this OS
   * user on this host: "name (runner)"; undefined when no one does.
   */
  busyElsewhere(folder: string): string | undefined;
}

/** No extensions, and no other runners' folders. */
export const NO_SPAWN_FOLDERS: SpawnFolders = {
  provider: () => undefined,
  claim: async () => undefined,
  busyElsewhere: () => undefined,
};

/** The runner a spawn runs under: its own session's name and folder, and its spawn settings. */
export interface SpawnContext {
  /** The runner's own session's name. */
  name: string;
  /** Its folder. */
  cwd: string;
  /** `spawn.root`, or `spawns` next to the runner's folder. */
  root: string;
  /** `spawn.default`. */
  lifetime: SpawnLifetime;
}

/** What a spawn request starts: a record to keep, and the first input. */
export interface PreparedSpawn {
  record: SpawnRecord;
  message?: string;
}

/** The records in the runner's state; anything malformed is skipped. */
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
    const {
      name,
      cwd,
      lifetime,
      roles,
      plans,
      created,
      at,
      extension,
      label,
      model,
      provider,
      spawnId,
    } = raw;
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
      ...(keptExtension(extension) ?? {}),
      ...(typeof label === "string" && label.length <= 200 && { label }),
      ...(typeof model === "string" && SPAWN_MODEL.test(model) && { model }),
      ...((provider === "anthropic" || provider === "codex") && { provider }),
      ...(typeof spawnId === "string" && SPAWN_ID.test(spawnId) && { spawnId }),
    });
  }
  return records;
}

/** A record's extension off the state file, when it is one. */
function keptExtension(
  value: unknown,
): { extension: NonNullable<SpawnRecord["extension"]> } | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const { name, kept } = value as Record<string, unknown>;
  const size = jsonSize(kept);
  if (
    typeof name !== "string" ||
    !SPAWN_EXTENSION.test(name) ||
    size === undefined ||
    size > MAX_FOLDER_SPEC
  ) {
    return undefined;
  }
  return { extension: { name, kept } };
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
 * under the root must not; an extension's folder is its provider's to make.
 * `running` are the names of the runner's sessions (its own and its
 * spawns'). A folder another runner of this user runs a session in is
 * refused (docs/design/runner-extensions.md#busy-folders-across-runners).
 */
export async function prepareSpawn(
  spec: SpawnSpec,
  context: SpawnContext,
  running: ReadonlySet<string>,
  files: SpawnFiles,
  now: Date,
  folders: SpawnFolders = NO_SPAWN_FOLDERS,
): Promise<PreparedSpawn> {
  const folder = spec.folder;
  // Checked before a name is taken or anything is made.
  const provider = folder.kind === "extension" ? folders.provider(folder.extension) : undefined;
  if (folder.kind === "extension" && provider === undefined) {
    throw new Error(
      `this runner has no ${folder.extension} extension (extensions.${folder.extension} in its runner config)`,
    );
  }
  const name = await spawnName(
    spec,
    async (candidate) =>
      running.has(candidate) ||
      candidate === context.name ||
      ((folder.kind === "root" || folder.kind === "extension") &&
        (await files.exists(path.join(context.root, candidate)))),
  );
  const refuseBusy = async (dir: string): Promise<void> => {
    const who = folders.busyElsewhere(await files.realpath(dir));
    if (who !== undefined) {
      throw new Error(`${dir} is in use by ${who}`);
    }
  };
  let cwd: string;
  let created = false;
  let extension: SpawnRecord["extension"];
  let label: string | undefined;
  switch (folder.kind) {
    case "same":
      cwd = context.cwd;
      break;
    case "path":
      cwd = path.resolve(folder.path);
      if (!(await files.isDirectory(cwd))) {
        throw new Error(`${cwd} is not a folder here`);
      }
      await refuseBusy(cwd);
      break;
    case "root":
      cwd = path.join(context.root, name);
      if (await files.exists(cwd)) {
        throw new Error(`${cwd} is there already; pick another name`);
      }
      await files.mkdir(cwd);
      created = true;
      break;
    case "extension": {
      // Checked above; the narrowing does not survive the closures.
      const made = await (provider as FolderProvider).prepare(folder.spec, {
        name,
        root: context.root,
      });
      const size = jsonSize(made.kept);
      if (
        !plainAbsolute(made.path) ||
        !(await files.isDirectory(made.path)) ||
        size === undefined ||
        size > MAX_FOLDER_SPEC ||
        typeof made.label !== "string"
      ) {
        throw new Error(`the ${folder.extension} extension prepared no usable folder`);
      }
      cwd = made.path;
      created = made.created;
      if (!created) {
        await refuseBusy(cwd);
      }
      extension = { name: folder.extension, kept: made.kept };
      label = made.label.slice(0, 200);
      break;
    }
  }
  return {
    record: {
      name,
      cwd,
      lifetime: spec.lifetime ?? context.lifetime,
      ...(spec.roles !== undefined && { roles: spec.roles }),
      created,
      at: now.toISOString(),
      ...(extension !== undefined && { extension }),
      ...(label !== undefined && label !== "" && { label }),
      ...(spec.model !== undefined && { model: spec.model }),
    },
    ...(spec.message !== undefined && { message: spec.message }),
  };
}

/** What a runner's start does with a spawn it recorded. */
export type Revival =
  | { kind: "revive" }
  /** A transient spawn's folder the runner made, with nothing in it to lose: how it goes. */
  | { kind: "remove"; remove: () => Promise<void> }
  /** A transient spawn's folder kept: why. */
  | { kind: "keep"; why: string }
  /** A transient spawn with nothing left to do. */
  | { kind: "drop" };

/**
 * Persistent spawns come back; transient ones don't. A transient spawn's
 * folder goes only when the runner (or its extension's provider) made it and
 * it is empty, or clean by a provider: an extension's folder by the provider
 * that prepared it, a root folder by a provider that claims it (the GitHub
 * part does for a Git work tree of its own). Anything else is kept.
 */
export async function revival(
  record: SpawnRecord,
  files: SpawnFiles,
  folders: SpawnFolders = NO_SPAWN_FOLDERS,
): Promise<Revival> {
  if (record.lifetime === "persistent") {
    return { kind: "revive" };
  }
  if (!record.created) {
    return { kind: "drop" };
  }
  const extension = record.extension;
  if (extension !== undefined) {
    const provider = folders.provider(extension.name);
    if (provider === undefined) {
      return {
        kind: "keep",
        why: `its ${extension.name} extension is off here, and nothing else can tell it clean`,
      };
    }
    return judged(await provider.state(extension.kept), () => provider.remove(extension.kept));
  }
  const state = await files.folderState(record.cwd);
  if (state !== "bare") {
    return judged(state, () => files.remove(record.cwd));
  }
  const claim = await folders.claim(record.cwd);
  if (claim === undefined) {
    return { kind: "keep", why: "nothing tells it clean (no extension claims it)" };
  }
  return judged(await claim.provider.state(claim.kept), () => files.remove(record.cwd));
}

/** What a folder's state means for a transient spawn's folder. */
function judged(state: FolderState, remove: () => Promise<void>): Revival {
  switch (state) {
    case "missing":
      return { kind: "drop" };
    case "empty":
    case "clean":
      return { kind: "remove", remove };
    case "dirty":
      return { kind: "keep", why: "it has uncommitted, unpushed or stashed work" };
    case "bare":
      return { kind: "keep", why: "it is not under version control" };
  }
}
