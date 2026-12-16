import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

/**
 * Paths from sessions of other OS users on this host (#225, step 12): the
 * switchboard runs as the owner, so it opens such a path only when that user
 * could read it themselves, by the file's own mode bits. That is the OS's
 * read permission, nothing more: owner bits for the file's owner, group bits
 * for its group's members, the rest for everyone else; and every folder on
 * the way must let them through. Symlinks are resolved first, so a link
 * can't point at what they couldn't read. Sessions on other hosts send
 * contents instead: their files aren't on this host.
 */

/** Who asks: the proven uid and the user's groups. */
export interface PathUser {
  uid: number;
  user: string;
  groups: readonly number[];
}

/** The mode bits that matter, from stat. */
interface ModeFacts {
  uid: number;
  gid: number;
  mode: number;
}

/** Whether `who` may do what `bits` (4 read, 1 search/execute) asks, by POSIX precedence. */
export function permits(facts: ModeFacts, who: PathUser, bits: number): boolean {
  if (facts.uid === who.uid) {
    return ((facts.mode >> 6) & bits) === bits;
  }
  if (who.groups.includes(facts.gid)) {
    return ((facts.mode >> 3) & bits) === bits;
  }
  return (facts.mode & bits) === bits;
}

/** Why `who` can't pass through every folder above `target`, or undefined. */
async function ancestorsProblem(target: string, who: PathUser): Promise<string | undefined> {
  let dir = path.dirname(target);
  const seen: string[] = [];
  for (;;) {
    seen.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  for (const folder of seen.reverse()) {
    const info = await stat(folder);
    if (!permits(info, who, 1)) {
      return `${who.user} can't pass through ${folder}`;
    }
  }
  return undefined;
}

/** Why the switchboard itself can't read `target`, or undefined. */
async function switchboardProblem(target: string, mode: number): Promise<string | undefined> {
  try {
    await access(target, mode);
    return undefined;
  } catch {
    return `the switchboard's user can't read ${target}`;
  }
}

/**
 * Why `who` may not hand the switchboard the file `file`, or undefined. The
 * file is resolved (symlinks too) and must be a regular file `who` can read.
 */
export async function fileProblem(file: string, who: PathUser): Promise<string | undefined> {
  if (!path.isAbsolute(file)) {
    return `${file}: paths must be absolute`;
  }
  let real: string;
  try {
    real = await realpath(file);
  } catch {
    return `${file} does not exist`;
  }
  const info = await stat(real);
  if (!info.isFile()) {
    return `${file} is not a regular file`;
  }
  const through = await ancestorsProblem(real, who);
  if (through !== undefined) {
    return through;
  }
  if (!permits(info, who, 4)) {
    return `${who.user} can't read ${file} (its mode bits don't let them)`;
  }
  return switchboardProblem(real, constants.R_OK);
}

/** Folders not walked in an app folder, as the app snapshot skips them. */
function skipped(name: string): boolean {
  return name.startsWith(".") || name === "node_modules";
}

/** Entries looked at in a folder before giving up (the app snapshot's limit). */
const MAX_ENTRIES = 5000;

/**
 * Why `who` may not hand the switchboard the folder `dir` (an app to publish),
 * or undefined: the folder and every folder and plain file the app snapshot
 * would read in it must be readable by `who`. Symlinks inside are never
 * followed by the snapshot, so they are not checked.
 */
export async function folderProblem(dir: string, who: PathUser): Promise<string | undefined> {
  if (!path.isAbsolute(dir)) {
    return `${dir}: paths must be absolute`;
  }
  let real: string;
  try {
    real = await realpath(dir);
  } catch {
    return `${dir} does not exist`;
  }
  const info = await stat(real);
  if (!info.isDirectory()) {
    return `${dir} is not a folder`;
  }
  const through = await ancestorsProblem(real, who);
  if (through !== undefined) {
    return through;
  }
  let count = 0;
  const visit = async (folder: string): Promise<string | undefined> => {
    const facts = await stat(folder);
    if (!permits(facts, who, 5)) {
      return `${who.user} can't read the folder ${folder}`;
    }
    const switchboard = await switchboardProblem(folder, constants.R_OK | constants.X_OK);
    if (switchboard !== undefined) {
      return switchboard;
    }
    for (const item of await readdir(folder, { withFileTypes: true })) {
      if (++count > MAX_ENTRIES) {
        return undefined;
      }
      const child = path.join(folder, item.name);
      if (item.isDirectory()) {
        if (!skipped(item.name)) {
          const why = await visit(child);
          if (why !== undefined) {
            return why;
          }
        }
      } else if (item.isFile()) {
        const file = await lstat(child);
        if (!permits(file, who, 4)) {
          return `${who.user} can't read ${child} (its mode bits don't let them)`;
        }
        const switchboardFile = await switchboardProblem(child, constants.R_OK);
        if (switchboardFile !== undefined) {
          return switchboardFile;
        }
      }
    }
    return undefined;
  };
  return visit(real);
}

const run = promisify(execFile);

/** A user's group ids, from `id -G` (Linux and macOS); no shell. */
export async function groupsOf(user: string): Promise<number[]> {
  const { stdout } = await run("id", ["-G", "--", user]);
  return stdout
    .trim()
    .split(/\s+/)
    .map(Number)
    .filter((gid) => Number.isInteger(gid) && gid >= 0);
}

/** How long a user's groups are kept before `id -G` is asked again. */
const GROUPS_TTL_MS = 60_000;

/** `groupsOf`, cached for a minute per user. */
export function cachedGroups(
  lookup: (user: string) => Promise<number[]> = groupsOf,
  now: () => number = Date.now,
): (user: string) => Promise<number[]> {
  const cache = new Map<string, { at: number; groups: number[] }>();
  return async (user) => {
    const hit = cache.get(user);
    if (hit !== undefined && now() - hit.at < GROUPS_TTL_MS) {
      return hit.groups;
    }
    const groups = await lookup(user);
    cache.set(user, { at: now(), groups });
    return groups;
  };
}
