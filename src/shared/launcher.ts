import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { appendFile, open, stat } from "node:fs/promises";
import { classifyScopeFailure, scopeCommand } from "./scope.js";

/**
 * Lazy switchboard start-up: try the bot's socket; if nothing answers, start a
 * switchboard in the background and wait for its socket. Several clients may do
 * this at once; the switchboard's lock lets only one of the started processes
 * stay, and every client ends up connected to it.
 */

/** The part of `child_process.spawn` the launcher uses (a fake in tests). */
export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => {
  on(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  unref(): void;
};

export interface LaunchOptions<C> {
  /** Connects to the socket, rejecting while nothing listens there. */
  connect: () => Promise<C>;
  /** Command line that starts the switchboard, e.g. `[process.execPath, "switchboard.mjs", "--bot", name]`. */
  command: readonly string[];
  /** File the switchboard's output is appended to. */
  logPath: string;
  /** How long to wait for the socket after starting the switchboard. */
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /**
   * Start the switchboard in this transient systemd scope (through
   * `systemd-run --user --scope`); if systemd-run fails, start it directly.
   */
  scopeUnit?: string;
  /**
   * Start the switchboard through its service instead (`systemctl --user start <unit>`,
   * `launchctl kickstart <target>`; see switchboard-service.ts): when that command
   * succeeds, wait for the service's switchboard; when it fails, start one as above.
   */
  serviceStart?: readonly string[];
  spawn?: SpawnFn;
  /** What is started, in messages (default "the switchboard"). */
  what?: string;
  /** A line for the log when it starts one (which build, and why). */
  startNote?: string;
}

interface Exit {
  code: number | null;
  signal: string | null;
  /** The process could not be started at all (e.g. the executable is missing). */
  spawnError?: string;
}

export async function connectOrStart<C>(options: LaunchOptions<C>): Promise<C> {
  try {
    return await options.connect();
  } catch {
    // Not running (or a stale socket): start one below.
  }
  if (options.command[0] === undefined) {
    throw new Error("no switchboard command given");
  }
  const spawn = options.spawn ?? (nodeSpawn as unknown as SpawnFn);
  const what = options.what ?? "the switchboard";

  const start = async (argv: readonly string[]): Promise<{ exited?: Exit }> => {
    const [executable, ...args] = argv as [string, ...string[]];
    const state: { exited?: Exit } = {};
    const log = await open(options.logPath, "a", 0o600);
    try {
      const child = spawn(executable, args, {
        detached: true,
        stdio: ["ignore", log.fd, log.fd],
        env: options.env ?? process.env,
      });
      child.on("exit", (code, signal) => {
        state.exited ??= { code, signal };
      });
      child.on("error", (error) => {
        state.exited ??= { code: null, signal: null, spawnError: error.message };
      });
      child.unref();
    } finally {
      await log.close();
    }
    return state;
  };

  const note = (text: string) =>
    appendFile(options.logPath, `[teleclaude launcher] ${new Date().toISOString()} ${text}\n`, {
      mode: 0o600,
    }).catch(() => undefined);

  if (options.startNote !== undefined) {
    await note(options.startNote);
  }
  let scoped = options.scopeUnit !== undefined;
  // Where this start's output begins in the log, to read systemd-run's own.
  let logStart = 0;
  const startOwn = async () => {
    logStart = scoped ? await logSize(options.logPath) : 0;
    return start(
      scoped ? scopeCommand(options.scopeUnit as string, options.command) : options.command,
    );
  };
  let viaService = options.serviceStart !== undefined && options.serviceStart.length > 0;
  let current = viaService
    ? await start(options.serviceStart as readonly string[])
    : await startOwn();
  const fallBack = async (why: string) => {
    scoped = false;
    await note(`could not start ${what} in ${options.scopeUnit} (${why}); starting it directly`);
    current = await start(options.command);
  };

  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  let wait = 25;
  let existing = false;
  for (;;) {
    try {
      return await options.connect();
    } catch {
      // Keep waiting below.
    }
    const exited = current.exited;
    if (viaService && exited !== undefined && exited.code !== 0) {
      viaService = false;
      await note(
        `could not start ${what} through its service (${exited.spawnError ?? `${(options.serviceStart as readonly string[])[0]} exited with code ${exited.code}`}); starting it directly`,
      );
      current = await startOwn();
      continue;
    }
    if (exited !== undefined && exited.code !== 0 && !existing) {
      if (scoped && exited.spawnError !== undefined) {
        await fallBack(exited.spawnError);
        continue;
      }
      if (scoped && exited.code !== null) {
        const failure = classifyScopeFailure(await readFrom(options.logPath, logStart));
        if (failure === "exists") {
          // A switchboard for this bot runs or is starting in that scope: wait for its socket.
          existing = true;
        } else if (failure === "systemd-run") {
          await fallBack(`systemd-run exited with code ${exited.code}`);
          continue;
        }
      }
      // A clean exit means another switchboard won the lock; keep waiting for it.
      if (!existing) {
        throw new Error(
          `${what} exited (${exited.signal ?? exited.spawnError ?? `code ${exited.code}`}); see ${options.logPath}`,
        );
      }
    }
    if (Date.now() > deadline) {
      throw new Error(
        existing
          ? `${what} in ${options.scopeUnit} did not answer in time; see ${options.logPath}`
          : `${what} did not start in time; see ${options.logPath}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(wait * 2, 250);
  }
}

async function logSize(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

/** The log's text from `offset` on (at most 64 KiB of it). */
async function readFrom(file: string, offset: number): Promise<string> {
  try {
    const handle = await open(file, "r");
    try {
      const buffer = Buffer.alloc(64 * 1024);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      return buffer.subarray(0, bytesRead).toString("utf8");
    } finally {
      await handle.close();
    }
  } catch {
    return "";
  }
}
