import { describe, expect, it } from "vitest";
import {
  descendants,
  KILL_GRACE_MS,
  killPlan,
  killTool,
  matchTool,
  type ProcessInfo,
  type ProcessTable,
  parseProcStat,
  parsePsList,
  shellQuote,
} from "./processes.js";

/**
 * A process tree as claude builds it: claude (200, in the service's group
 * 100), and each Bash call as `bash -c "… eval '<command>' …"`, leading its
 * own group, with what the command started under it.
 */
const CLAUDE = 200;
const procs: ProcessInfo[] = [
  { pid: 1, ppid: 0, pgid: 1 },
  { pid: 100, ppid: 1, pgid: 100 },
  { pid: CLAUDE, ppid: 100, pgid: 100 },
  // pnpm test, still running: bash → pnpm → node (one left the group).
  { pid: 300, ppid: CLAUDE, pgid: 300 },
  { pid: 301, ppid: 300, pgid: 300 },
  { pid: 302, ppid: 301, pgid: 302 },
  // A background dev server.
  { pid: 400, ppid: CLAUDE, pgid: 400 },
  { pid: 401, ppid: 400, pgid: 400 },
  // Something else's process.
  { pid: 900, ppid: 1, pgid: 900 },
];

function shell(command: string): string {
  return `/bin/bash -c source /home/u/.claude/shell-snapshots/snapshot.sh 2>/dev/null || true && eval ${shellQuote(command)} \\< /dev/null && pwd -P >| /tmp/claude-1-cwd`;
}

const args = new Map<number, string>([
  [CLAUDE, "/home/u/.local/bin/claude -p --output-format stream-json"],
  [300, shell("pnpm test")],
  [301, "node /usr/bin/pnpm test"],
  [302, "node vitest run"],
  [400, shell("pnpm dev --port 3000")],
  [401, "node vite --port 3000"],
  [900, shell("pnpm test")],
]);

describe("process matching", () => {
  it("quotes a command as a POSIX shell's single-quoted word", () => {
    expect(shellQuote("echo 'hi' there")).toBe(`'echo '"'"'hi'"'"' there'`);
  });

  it("lists a process's descendants, not other processes", () => {
    expect(descendants(procs, 300).map((p) => p.pid)).toEqual([301, 302]);
    expect(descendants(procs, CLAUDE).map((p) => p.pid)).toEqual([300, 400, 301, 401, 302]);
  });

  it("finds the shell running a Bash call's command under claude only", () => {
    const match = matchTool(procs, args, CLAUDE, "pnpm test");
    expect(match).toEqual({ kind: "found", proc: procs[3] });
    expect(matchTool(procs, args, CLAUDE, "pnpm dev --port 3000")).toEqual({
      kind: "found",
      proc: procs[6],
    });
  });

  it("finds nothing for a command that isn't running", () => {
    expect(matchTool(procs, args, CLAUDE, "make")).toEqual({ kind: "none" });
    expect(matchTool(procs, args, CLAUDE, "  ")).toEqual({ kind: "none" });
  });

  it("matches the quoted form exactly: quotes in the command included", () => {
    const quoted = new Map(args);
    quoted.set(300, shell("grep 'a b' file.txt"));
    expect(matchTool(procs, quoted, CLAUDE, "grep 'a b' file.txt").kind).toBe("found");
    expect(matchTool(procs, quoted, CLAUDE, "grep a b file.txt").kind).toBe("none");
  });

  it("refuses when two separate shells run the same command", () => {
    const twice = new Map(args);
    twice.set(400, shell("pnpm test"));
    expect(matchTool(procs, twice, CLAUDE, "pnpm test")).toEqual({ kind: "ambiguous", count: 2 });
  });

  it("takes the outermost of nested matches", () => {
    const nested = new Map(args);
    nested.set(301, shell("pnpm test"));
    expect(matchTool(procs, nested, CLAUDE, "pnpm test")).toEqual({
      kind: "found",
      proc: procs[3],
    });
  });

  it("matches a long command as it is in a direct child (another shell's form)", () => {
    const plain = new Map(args);
    plain.set(300, "/bin/zsh -c cargo build --release --workspace");
    expect(matchTool(procs, plain, CLAUDE, "cargo build --release --workspace").kind).toBe("found");
    // A short command doesn't match by chance.
    plain.set(300, "/bin/zsh -c ls");
    expect(matchTool(procs, plain, CLAUDE, "ls").kind).toBe("none");
  });

  it("finds a command Codex runs in its sandbox, and kills the sandbox with what it started", () => {
    // codex app-server (200) → its sandbox wrapper, leading a group → bwrap, leading its own.
    const codex: ProcessInfo[] = [
      { pid: 1, ppid: 0, pgid: 1 },
      { pid: 100, ppid: 1, pgid: 100 },
      { pid: 200, ppid: 100, pgid: 100 },
      { pid: 210, ppid: 200, pgid: 210 },
      { pid: 220, ppid: 200, pgid: 220 },
      { pid: 221, ppid: 220, pgid: 221 },
      { pid: 222, ppid: 221, pgid: 222 },
    ];
    const script = (command: string) =>
      `__CODEX_SNAPSHOT_OVERRIDE_SET_0="\${X+x}"\nexport PATH\n${command}`;
    const codexArgs = new Map<number, string>([
      [200, "codex app-server"],
      [210, "/home/u/.codex/bin/codex-code-mode-host --listen grpc+stdio://"],
      [
        220,
        `/home/u/.codex/tmp/codex-linux-sandbox --sandbox-policy-cwd /w --command-cwd /w -- /bin/bash -c ${script("sleep 31 && echo done")}`,
      ],
      [
        221,
        `bwrap --as-pid-1 --new-session --die-with-parent -- /bin/bash -c ${script("sleep 31 && echo done")}`,
      ],
      [222, "sleep 31"],
    ]);
    const match = matchTool(codex, codexArgs, 200, "sleep 31 && echo done");
    expect(match).toEqual({ kind: "found", proc: codex[4] });
    expect(killPlan(codex, codex[4] as ProcessInfo, codex[2])).toEqual({
      group: 220,
      pids: [221, 222],
    });
    expect(matchTool(codex, codexArgs, 200, "sleep 99 && echo done").kind).toBe("none");
  });

  it("plans to signal the command's group and what left it, never claude", () => {
    const claude = procs[2];
    expect(killPlan(procs, procs[3] as ProcessInfo, claude)).toEqual({ group: 300, pids: [302] });
    // A shell in claude's own group: each process by its pid, the group never.
    const inClaudeGroup: ProcessInfo[] = [
      ...procs.slice(0, 3),
      { pid: 500, ppid: CLAUDE, pgid: 100 },
      { pid: 501, ppid: 500, pgid: 100 },
    ];
    expect(killPlan(inClaudeGroup, inClaudeGroup[3] as ProcessInfo, claude)).toEqual({
      pids: [500, 501],
    });
  });

  it("parses /proc stat lines, parentheses in the name included", () => {
    expect(parseProcStat("300 (bash) S 200 300 300 0 -1")).toEqual({ ppid: 200, pgid: 300 });
    expect(parseProcStat("301 (we (ird) name) R 300 300 300")).toEqual({ ppid: 300, pgid: 300 });
    expect(parseProcStat("garbage")).toBeUndefined();
  });

  it("parses ps output", () => {
    expect(parsePsList("  300   200   300\n  301   300   300\n\nbad line\n")).toEqual([
      { pid: 300, ppid: 200, pgid: 300 },
      { pid: 301, ppid: 300, pgid: 300 },
    ]);
  });
});

describe("killTool", () => {
  function table(live: ProcessInfo[][]): ProcessTable {
    let call = 0;
    return {
      list: async () => live[Math.min(call++, live.length - 1)] as ProcessInfo[],
      args: async (pid) => args.get(pid),
    };
  }

  it("sends SIGTERM to the group and stragglers, and SIGKILL to what is left", async () => {
    const signals: string[] = [];
    const waits: number[] = [];
    const after = procs.filter((p) => p.pid !== 300 && p.pid !== 301);
    const outcome = await killTool(
      {
        table: table([procs, after]),
        signal: (pid, signal) => signals.push(`${pid} ${signal}`),
        sleep: async (ms) => {
          waits.push(ms);
        },
      },
      CLAUDE,
      "pnpm test",
    );
    expect(signals).toEqual(["-300 SIGTERM", "302 SIGTERM", "302 SIGKILL"]);
    expect(waits).toEqual([KILL_GRACE_MS]);
    expect(outcome).toEqual({ kind: "killed", processes: 3, forced: true });
  });

  it("needs no SIGKILL when SIGTERM was enough", async () => {
    const signals: string[] = [];
    const gone = procs.filter((p) => ![300, 301, 302].includes(p.pid));
    const outcome = await killTool(
      {
        table: table([procs, gone]),
        signal: (pid, signal) => signals.push(`${pid} ${signal}`),
        sleep: async () => {},
      },
      CLAUDE,
      "pnpm test",
    );
    expect(signals).toEqual(["-300 SIGTERM", "302 SIGTERM"]);
    expect(outcome).toEqual({ kind: "killed", processes: 3, forced: false });
  });

  it("kills nothing when the match is ambiguous or missing", async () => {
    const signals: string[] = [];
    const deps = {
      table: table([procs]),
      signal: (pid: number, signal: NodeJS.Signals) => signals.push(`${pid} ${signal}`),
      sleep: async () => {},
    };
    expect(await killTool(deps, CLAUDE, "make")).toEqual({ kind: "none" });
    expect(signals).toEqual([]);
  });

  it("reports a process table it couldn't read", async () => {
    const outcome = await killTool(
      {
        table: {
          list: async () => {
            throw new Error("no /proc");
          },
          args: async () => undefined,
        },
        signal: () => {},
        sleep: async () => {},
      },
      CLAUDE,
      "pnpm test",
    );
    expect(outcome).toEqual({ kind: "failed", reason: "could not list processes: no /proc" });
  });
});
