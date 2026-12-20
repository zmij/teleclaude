/**
 * Finding and killing a stalled Bash tool's command (#225 follow-up: stall
 * checks). claude runs each Bash call as a direct child,
 * `bash -c "… eval '<the command, single-quoted>' && pwd -P >| …"`, which is
 * the leader of its own session and process group. So the command is found
 * among claude's descendants by its quoted form, and killed with its process
 * group (and any descendant that left the group).
 *
 * Codex (`codex app-server`) runs a command as a direct child too, in a process group of its
 * own, whose command line holds the command as it is: its sandbox wrapper
 * (`codex-linux-sandbox … -- /bin/bash -c '<its shell setup> … <the command>'`, checked with
 * 0.179.0), or the shell itself without the sandbox. The match by the command as it is finds
 * that one, and the kill takes the wrapper with what it started.
 *
 * The process table sits behind {@link ProcessTable}, so the matching and the
 * kill plan are tested on fixtures; {@link systemProcessTable} reads the real one.
 */
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";

/** One process: its parent, its process group, and (for claude's descendants) its arguments. */
export interface ProcessInfo {
  pid: number;
  ppid: number;
  pgid: number;
}

/** The machine's processes, read when asked. */
export interface ProcessTable {
  /** Every process's pid, parent and group. */
  list(): Promise<ProcessInfo[]>;
  /** A process's command line (arguments joined by spaces), or undefined when it is gone. */
  args(pid: number): Promise<string | undefined>;
}

/** How a POSIX shell writes `text` as one single-quoted word: `'it'"'"'s'`. */
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'"'"'`)}'`;
}

/** Every descendant of `root` (not `root` itself), parents before children. */
export function descendants(procs: readonly ProcessInfo[], root: number): ProcessInfo[] {
  const children = new Map<number, ProcessInfo[]>();
  for (const proc of procs) {
    if (proc.pid === proc.ppid) {
      continue;
    }
    const list = children.get(proc.ppid);
    if (list === undefined) {
      children.set(proc.ppid, [proc]);
    } else {
      list.push(proc);
    }
  }
  const out: ProcessInfo[] = [];
  const seen = new Set<number>([root]);
  const queue = [...(children.get(root) ?? [])];
  while (queue.length > 0) {
    const proc = queue.shift() as ProcessInfo;
    if (seen.has(proc.pid)) {
      continue;
    }
    seen.add(proc.pid);
    out.push(proc);
    queue.push(...(children.get(proc.pid) ?? []));
  }
  return out;
}

export type ToolMatch =
  | { kind: "found"; proc: ProcessInfo }
  | { kind: "none" }
  | { kind: "ambiguous"; count: number };

/**
 * The process running a Bash call's `command` among claude's descendants: the
 * one whose command line holds `eval '<command>'` (how claude runs it), else,
 * for a command long enough not to match by chance, a direct child of claude
 * whose command line holds it as it is. Of nested matches the outermost
 * counts; two separate matches are ambiguous, and nothing is killed then.
 */
export function matchTool(
  procs: readonly ProcessInfo[],
  args: ReadonlyMap<number, string>,
  claudePid: number,
  command: string,
): ToolMatch {
  if (command.trim() === "") {
    return { kind: "none" };
  }
  const below = descendants(procs, claudePid);
  const byPid = new Map(procs.map((proc) => [proc.pid, proc]));
  const outermost = (found: ProcessInfo[]): ProcessInfo[] => {
    const pids = new Set(found.map((proc) => proc.pid));
    return found.filter((proc) => {
      let parent = byPid.get(proc.ppid);
      while (parent !== undefined && parent.pid !== claudePid) {
        if (pids.has(parent.pid)) {
          return false;
        }
        parent = byPid.get(parent.ppid);
      }
      return true;
    });
  };
  const needle = `eval ${shellQuote(command)}`;
  let found = outermost(below.filter((proc) => args.get(proc.pid)?.includes(needle) === true));
  if (found.length === 0 && command.trim().length >= MIN_RAW_MATCH) {
    found = below.filter(
      (proc) => proc.ppid === claudePid && args.get(proc.pid)?.includes(command) === true,
    );
  }
  if (found.length === 0) {
    return { kind: "none" };
  }
  if (found.length > 1) {
    return { kind: "ambiguous", count: found.length };
  }
  return { kind: "found", proc: found[0] as ProcessInfo };
}

/** The shortest command matched as it is (not in claude's `eval` form). */
export const MIN_RAW_MATCH = 12;

/**
 * What to signal to kill `target` and everything under it: its process group
 * when it leads one that isn't claude's (`-pgid`), and each descendant
 * outside that group by its pid. Never claude, never claude's own group.
 */
export function killPlan(
  procs: readonly ProcessInfo[],
  target: ProcessInfo,
  claude: ProcessInfo | undefined,
): { group?: number; pids: number[] } {
  const claudePid = claude?.pid;
  const claudeGroup = claude?.pgid;
  const all = [target, ...descendants(procs, target.pid)].filter((proc) => proc.pid !== claudePid);
  const group =
    target.pgid === target.pid && target.pgid !== claudeGroup && target.pgid > 1
      ? target.pgid
      : undefined;
  const pids = all
    .filter((proc) => group === undefined || proc.pgid !== group)
    .map((proc) => proc.pid);
  return { ...(group !== undefined && { group }), pids };
}

export type KillOutcome =
  | { kind: "killed"; processes: number; forced: boolean }
  | { kind: "none" }
  | { kind: "ambiguous"; count: number }
  | { kind: "failed"; reason: string };

export interface KillDeps {
  table: ProcessTable;
  /** process.kill: a negative pid signals a process group. */
  signal(pid: number, signal: NodeJS.Signals): void;
  sleep(ms: number): Promise<void>;
}

/** How long SIGTERM has before SIGKILL follows. */
export const KILL_GRACE_MS = 3_000;

/**
 * Kills the process running a Bash call's `command` under claude (`claudePid`),
 * with everything under it: SIGTERM, then SIGKILL to whatever is still there
 * after the grace period. Refuses when the match is ambiguous.
 */
export async function killTool(
  deps: KillDeps,
  claudePid: number,
  command: string,
): Promise<KillOutcome> {
  let procs: ProcessInfo[];
  try {
    procs = await deps.table.list();
  } catch (error) {
    return { kind: "failed", reason: `could not list processes: ${(error as Error).message}` };
  }
  const args = new Map<number, string>();
  for (const proc of descendants(procs, claudePid)) {
    const line = await deps.table.args(proc.pid);
    if (line !== undefined) {
      args.set(proc.pid, line);
    }
  }
  const match = matchTool(procs, args, claudePid, command);
  if (match.kind !== "found") {
    return match;
  }
  const claude = procs.find((proc) => proc.pid === claudePid);
  const plan = killPlan(procs, match.proc, claude);
  const targets = new Set([
    match.proc.pid,
    ...descendants(procs, match.proc.pid).map((p) => p.pid),
  ]);
  const send = (signal: NodeJS.Signals): void => {
    if (plan.group !== undefined) {
      try {
        deps.signal(-plan.group, signal);
      } catch {
        // Gone already.
      }
    }
    for (const pid of plan.pids) {
      try {
        deps.signal(pid, signal);
      } catch {
        // Gone already.
      }
    }
  };
  send("SIGTERM");
  await deps.sleep(KILL_GRACE_MS);
  let left: ProcessInfo[] = [];
  try {
    left = (await deps.table.list()).filter(
      (proc) => targets.has(proc.pid) && proc.pid !== claudePid,
    );
  } catch {
    left = [];
  }
  if (left.length > 0) {
    for (const proc of left) {
      try {
        deps.signal(proc.pid, "SIGKILL");
      } catch {
        // Gone meanwhile.
      }
    }
  }
  return { kind: "killed", processes: targets.size, forced: left.length > 0 };
}

/**
 * A harness's commands as the stall checks see them (`HarnessProcesses`): whether one still runs
 * under the harness's process (`pid`), and killing it. The harness's own way of starting a command
 * is in {@link matchTool}.
 */
export function harnessProcesses(table: ProcessTable = systemProcessTable()): {
  find(pid: number, command: string): Promise<ToolMatch["kind"]>;
  kill(pid: number, command: string): Promise<KillOutcome>;
} {
  return {
    find: async (pid, command) => {
      const procs = await table.list();
      const args = new Map<number, string>();
      for (const proc of descendants(procs, pid)) {
        const line = await table.args(proc.pid);
        if (line !== undefined) {
          args.set(proc.pid, line);
        }
      }
      return matchTool(procs, args, pid, command).kind;
    },
    kill: (pid, command) =>
      killTool(
        {
          table,
          signal: (target, signal) => {
            process.kill(target, signal);
          },
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        },
        pid,
        command,
      ),
  };
}

/** Parses `/proc/<pid>/stat`: the parent and the process group (after the command's parentheses). */
export function parseProcStat(text: string): { ppid: number; pgid: number } | undefined {
  const end = text.lastIndexOf(")");
  if (end === -1) {
    return undefined;
  }
  const fields = text
    .slice(end + 1)
    .trim()
    .split(/\s+/);
  // state ppid pgrp …
  const ppid = Number(fields[1]);
  const pgid = Number(fields[2]);
  if (!Number.isSafeInteger(ppid) || !Number.isSafeInteger(pgid)) {
    return undefined;
  }
  return { ppid, pgid };
}

/** Parses `ps -A -o pid=,ppid=,pgid=` (macOS and other systems without /proc). */
export function parsePsList(text: string): ProcessInfo[] {
  const out: ProcessInfo[] = [];
  for (const line of text.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 3) {
      continue;
    }
    const [pid, ppid, pgid] = fields.map(Number) as [number, number, number];
    if (Number.isSafeInteger(pid) && Number.isSafeInteger(ppid) && Number.isSafeInteger(pgid)) {
      out.push({ pid, ppid, pgid });
    }
  }
  return out;
}

const run = promisify(execFile);

/**
 * The machine's process table: /proc on Linux, else `ps` (macOS). Arguments
 * are read one process at a time, so a newline inside one can't break a list.
 */
export function systemProcessTable(): ProcessTable {
  if (process.platform === "linux") {
    return {
      list: async () => {
        const out: ProcessInfo[] = [];
        for (const name of await readdir("/proc")) {
          const pid = Number(name);
          if (!Number.isSafeInteger(pid) || pid <= 0) {
            continue;
          }
          try {
            const stat = parseProcStat(await readFile(`/proc/${pid}/stat`, "utf8"));
            if (stat !== undefined) {
              out.push({ pid, ...stat });
            }
          } catch {
            // Gone meanwhile.
          }
        }
        return out;
      },
      args: async (pid) => {
        try {
          const raw = await readFile(`/proc/${pid}/cmdline`, "utf8");
          return raw.replace(/\0+$/, "").split("\0").join(" ");
        } catch {
          return undefined;
        }
      },
    };
  }
  return {
    list: async () => {
      const { stdout } = await run("ps", ["-A", "-o", "pid=,ppid=,pgid="], {
        maxBuffer: 16 * 1024 * 1024,
      });
      return parsePsList(stdout);
    },
    args: async (pid) => {
      try {
        const { stdout } = await run("ps", ["-ww", "-o", "command=", "-p", String(pid)], {
          maxBuffer: 4 * 1024 * 1024,
        });
        const line = stdout.replace(/\n$/, "");
        return line === "" ? undefined : line;
      } catch {
        return undefined;
      }
    },
  };
}
