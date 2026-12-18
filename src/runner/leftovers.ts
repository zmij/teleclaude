/**
 * The folders ended spawns leave, and `/spawn clean`, which removes them
 * (docs/design/spawning.md#cleanup). When the owner ends a spawn, or a transient
 * spawn's folder is kept at a restart, the folder stays; when the runner (or its
 * extension's provider) made it, it is kept here as a leftover in the runner's
 * state, so the owner can remove it later. Only those are ever removed.
 *
 * How a folder stands is told as at a restart (spawns.ts, `revival`): an
 * extension's folder by the provider that prepared it, a root folder by a
 * provider that claims it, else by the core, which can tell only `empty`,
 * `missing` or `bare`. An empty, clean or missing one goes at the owner's word;
 * a dirty or bare one only once the owner confirmed it (`force`). A folder a
 * session runs in is never removed. The core knows no version control: a
 * provider removes what it prepared (a worktree: without `--force`, so Git may
 * refuse, and its answer is the owner's).
 */
import path from "node:path";
import { MAX_FOLDER_SPEC, SPAWN_EXTENSION, SPAWN_NAME } from "../shared/spawn.js";
import {
  clip,
  type LeftoverEntry,
  type LeftoverState,
  MAX_CHOICE_TEXT,
  type SpawnControl,
  type SpawnControlAnswer,
} from "../shared/spawn-query.js";
import { jsonSize } from "./extensions.js";
import type { SpawnFiles, SpawnFolders, SpawnRecord } from "./spawns.js";

/** The folder an ended spawn left, as the runner's state keeps it. */
export interface Leftover {
  /** The ended spawn's name. */
  name: string;
  /** Its folder. */
  cwd: string;
  /** The extension whose provider prepared it, with what the provider keeps for cleanup. */
  extension?: { name: string; kept: unknown };
  /** What the provider called it. */
  label?: string;
  /** When the spawn ended (ISO). */
  at: string;
}

/** The leftovers in the runner's state; anything malformed is skipped. */
export function leftoversOf(value: unknown): Leftover[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const leftovers: Leftover[] = [];
  for (const item of value) {
    if (item === null || typeof item !== "object") {
      continue;
    }
    const { name, cwd, extension, label, at } = item as Record<string, unknown>;
    if (
      typeof name !== "string" ||
      !SPAWN_NAME.test(name) ||
      typeof cwd !== "string" ||
      !path.isAbsolute(cwd)
    ) {
      continue;
    }
    let kept: Leftover["extension"];
    if (extension !== null && typeof extension === "object") {
      const raw = extension as Record<string, unknown>;
      const size = jsonSize(raw.kept);
      if (
        typeof raw.name !== "string" ||
        !SPAWN_EXTENSION.test(raw.name) ||
        size === undefined ||
        size > MAX_FOLDER_SPEC
      ) {
        continue;
      }
      kept = { name: raw.name, kept: raw.kept };
    }
    leftovers.push({
      name,
      cwd,
      ...(kept !== undefined && { extension: kept }),
      ...(typeof label === "string" && label.length <= 200 && { label }),
      at: typeof at === "string" ? at : "",
    });
  }
  return leftovers;
}

/**
 * What an ended spawn leaves to clean up: its folder, when the runner (or its provider) made
 * it; a folder it was given (the runner's own, a path, an existing worktree) is never removed.
 */
export function leftoverOf(record: SpawnRecord, at: Date): Leftover | undefined {
  if (!record.created) {
    return undefined;
  }
  return {
    name: record.name,
    cwd: record.cwd,
    ...(record.extension !== undefined && { extension: record.extension }),
    ...(record.label !== undefined && { label: record.label }),
    at: at.toISOString(),
  };
}

/** How a leftover stands, and how it goes; `unknown` with why nothing can tell. */
export type JudgedFolder =
  | { state: Exclude<LeftoverState, "unknown">; remove: () => Promise<void> }
  | { state: "unknown"; why: string };

/** How a leftover's folder stands, by its provider, a provider that claims it, or the core. */
export async function judgeFolder(
  leftover: Pick<Leftover, "cwd" | "extension">,
  files: SpawnFiles,
  folders: SpawnFolders,
): Promise<JudgedFolder> {
  const extension = leftover.extension;
  if (extension !== undefined) {
    const provider = folders.provider(extension.name);
    if (provider === undefined) {
      return {
        state: "unknown",
        why: `its ${extension.name} extension is off here: only it can tell and remove the folder`,
      };
    }
    return {
      state: await provider.state(extension.kept),
      remove: () => provider.remove(extension.kept),
    };
  }
  const remove = () => files.remove(leftover.cwd);
  const state = await files.folderState(leftover.cwd);
  if (state !== "bare") {
    return { state, remove };
  }
  const claim = await folders.claim(leftover.cwd);
  if (claim === undefined) {
    return { state: "bare", remove };
  }
  return { state: await claim.provider.state(claim.kept), remove };
}

/** What `/spawn clean` needs of the runner. */
export interface LeftoverDeps {
  /** The leftovers, in the order they were left. */
  leftovers(): readonly Leftover[];
  /** Keeps the leftovers in the runner's state. */
  keep(leftovers: Leftover[]): Promise<void>;
  /**
   * The folders its sessions run in now and its recorded spawns' (resolved through symbolic
   * links), with whose they are.
   */
  inUse(): Promise<ReadonlyMap<string, string>>;
  files: SpawnFiles;
  folders: SpawnFolders;
  log(line: string): void;
}

/**
 * Who runs a session in a folder (or a folder inside it) now, here or in another runner of
 * this user; undefined: no one.
 */
async function userOf(deps: LeftoverDeps, folder: string): Promise<string | undefined> {
  const real = await deps.files.realpath(folder);
  const within = (candidate: string): boolean =>
    candidate === real ||
    candidate === folder ||
    candidate.startsWith(`${real}${path.sep}`) ||
    candidate.startsWith(`${folder}${path.sep}`);
  for (const [dir, who] of await deps.inUse()) {
    if (within(dir)) {
      return who;
    }
  }
  return deps.folders.busyElsewhere(real);
}

/** Why each state asks first, or can't be removed. */
const STATE_WHY: Partial<Record<LeftoverState, string>> = {
  dirty: "it has uncommitted, unpushed or stashed work",
  bare: "it is not under version control: nothing tells whether it holds work",
};

/** The leftovers with how each stands now: what a `leftovers` query answers. */
export async function listLeftovers(deps: LeftoverDeps): Promise<{ folders: LeftoverEntry[] }> {
  const folders = await Promise.all(
    deps.leftovers().map(async (leftover): Promise<LeftoverEntry> => {
      let judged: JudgedFolder;
      try {
        judged = await judgeFolder(leftover, deps.files, deps.folders);
      } catch (error) {
        judged = { state: "unknown", why: (error as Error).message };
      }
      const inUse = judged.state === "missing" ? undefined : await userOf(deps, leftover.cwd);
      const why = judged.state === "unknown" ? judged.why : STATE_WHY[judged.state];
      return {
        name: leftover.name,
        folder: leftover.cwd,
        ...(leftover.label !== undefined && { label: clip(leftover.label, MAX_CHOICE_TEXT) }),
        state: judged.state,
        ...(why !== undefined && { why: clip(why, MAX_CHOICE_TEXT) }),
        ...(inUse !== undefined && { inUse: clip(inUse, MAX_CHOICE_TEXT) }),
        ...(leftover.at !== "" && { at: leftover.at }),
      };
    }),
  );
  return { folders };
}

/**
 * Removes a leftover's folder (a `clean` control): an empty, clean or missing one at once, a
 * dirty or bare one only when the owner confirmed it (`force`), never one a session runs in or
 * one nothing can tell. The leftover is forgotten once its folder is gone.
 */
export async function cleanLeftover(
  deps: LeftoverDeps,
  control: SpawnControl,
): Promise<SpawnControlAnswer> {
  const leftover = deps
    .leftovers()
    .find((candidate) => candidate.name === control.name && candidate.cwd === control.folder);
  if (leftover === undefined) {
    return { ok: false, reason: `this runner keeps no folder of ${control.name} to clean up` };
  }
  const forget = async (): Promise<void> => {
    await deps.keep(deps.leftovers().filter((candidate) => candidate !== leftover));
  };
  let judged: JudgedFolder;
  try {
    judged = await judgeFolder(leftover, deps.files, deps.folders);
  } catch (error) {
    return { ok: false, reason: clip((error as Error).message, MAX_CHOICE_TEXT) };
  }
  if (judged.state === "missing") {
    await forget();
    deps.log(`the folder ${leftover.cwd} of ended spawn ${leftover.name} is gone already`);
    return { ok: true };
  }
  if (judged.state === "unknown") {
    return { ok: false, reason: clip(judged.why, MAX_CHOICE_TEXT) };
  }
  const user = await userOf(deps, leftover.cwd);
  if (user !== undefined) {
    return { ok: false, reason: clip(`${user} runs in it now`, MAX_CHOICE_TEXT) };
  }
  if ((judged.state === "dirty" || judged.state === "bare") && control.force !== true) {
    return { ok: false, reason: `${STATE_WHY[judged.state]}: removing it needs your yes` };
  }
  try {
    await judged.remove();
  } catch (error) {
    return {
      ok: false,
      reason: clip(`not removed: ${(error as Error).message}`, MAX_CHOICE_TEXT),
    };
  }
  await forget();
  deps.log(
    `the owner removed the folder ${leftover.cwd} of ended spawn ${leftover.name} (${judged.state})`,
  );
  return { ok: true };
}
