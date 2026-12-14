import type { Dirent, Stats } from "node:fs";
import { lstat, opendir, statfs } from "node:fs/promises";
import { availableParallelism, loadavg } from "node:os";
import path from "node:path";
import type { DirSizeFact, DiskFact, LoadFact } from "./session-facts.js";

/**
 * Measuring the periodic facts (docs/design/session-metadata.md) on the
 * session's host. The bridge runs these, never the plugin: the plugin runs
 * without Node, and a long count must not hold up anything the session waits on.
 */

/** The 5-minute load average and the CPUs sharing it. */
export function measureLoad(now: number): LoadFact {
  return { avg5: loadavg()[1] ?? 0, cpus: Math.max(1, availableParallelism()), at: now };
}

/** Free (for this user) and total bytes on the filesystem holding `dir`. */
export async function measureDisk(dir: string, now: number): Promise<DiskFact> {
  const stats = await statfs(dir);
  return {
    free: Math.max(0, Math.floor(stats.bavail * stats.bsize)),
    total: Math.max(0, Math.floor(stats.blocks * stats.bsize)),
    at: now,
  };
}

/** How a directory's size is counted. */
export interface DirSizeOptions {
  /** Stop counting after this long: the result is then a lower bound. */
  budgetMs: number;
  /** Stops the count early, as running out of time does. */
  signal?: AbortSignal;
  /** The clock, for tests. */
  clock?: () => number;
}

/** What {@link measureDirSize} found, and why it is short if it is. */
export interface DirSizeResult extends DirSizeFact {
  /** Entries it could not read (permissions, or gone while counting). */
  unreadable: number;
  /** It ran out of time (or was stopped). */
  timedOut: boolean;
}

/**
 * The bytes `dir` takes on disk, as `du -s` counts them (allocated blocks;
 * hard links once; symbolic links not followed), by an asynchronous walk that
 * yields between directories and stops at the time budget. Anything it
 * couldn't count marks the result incomplete (a lower bound), never skipped
 * silently.
 */
export async function measureDirSize(dir: string, options: DirSizeOptions): Promise<DirSizeResult> {
  const clock = options.clock ?? Date.now;
  const started = clock();
  const deadline = started + options.budgetMs;
  const seen = new Set<string>();
  let bytes = 0;
  let unreadable = 0;
  let timedOut = false;
  const out = (): boolean => {
    if (options.signal?.aborted === true || clock() >= deadline) {
      timedOut = true;
    }
    return timedOut;
  };
  const count = (stats: Stats): void => {
    if (stats.nlink > 1 && !stats.isDirectory()) {
      const key = `${stats.dev}:${stats.ino}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
    }
    // Allocated 512-byte blocks where the platform reports them, else the length.
    bytes += Number.isFinite(stats.blocks) ? stats.blocks * 512 : stats.size;
  };

  try {
    count(await lstat(dir));
  } catch {
    return { bytes: 0, complete: false, at: started, unreadable: 1, timedOut: false };
  }
  const pending: string[] = [dir];
  while (pending.length > 0 && !out()) {
    const current = pending.pop() as string;
    const entries: Dirent[] = [];
    try {
      const handle = await opendir(current);
      for await (const entry of handle) {
        entries.push(entry);
      }
    } catch {
      unreadable++;
      continue;
    }
    // A directory's entries at once, in slices, so a huge one still yields.
    for (let i = 0; i < entries.length && !out(); i += 64) {
      const slice = entries.slice(i, i + 64);
      const stats = await Promise.all(
        slice.map((entry) =>
          lstat(path.join(current, entry.name)).catch(() => {
            unreadable++;
            return undefined;
          }),
        ),
      );
      stats.forEach((stat, index) => {
        if (stat === undefined) {
          return;
        }
        count(stat);
        if (stat.isDirectory()) {
          pending.push(path.join(current, (slice[index] as Dirent).name));
        }
      });
    }
  }
  return {
    bytes,
    complete: !timedOut && unreadable === 0,
    at: started,
    unreadable,
    timedOut,
  };
}
