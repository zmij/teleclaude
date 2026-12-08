import { spawn } from "node:child_process";
import { open } from "node:fs/promises";

/**
 * Lazy sidecar start-up: try the bot's socket; if nothing answers, start a
 * sidecar in the background and wait for its socket. Several clients may do
 * this at once; the sidecar's lock lets only one of the started processes
 * stay, and every client ends up connected to it.
 */

export interface LaunchOptions<C> {
  /** Connects to the socket, rejecting while nothing listens there. */
  connect: () => Promise<C>;
  /** Command line that starts the sidecar, e.g. `[process.execPath, "sidecar.mjs", "--bot", name]`. */
  command: readonly string[];
  /** File the sidecar's output is appended to. */
  logPath: string;
  /** How long to wait for the socket after starting the sidecar. */
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export async function connectOrStart<C>(options: LaunchOptions<C>): Promise<C> {
  try {
    return await options.connect();
  } catch {
    // Not running (or a stale socket): start one below.
  }

  const [executable, ...args] = options.command;
  if (executable === undefined) {
    throw new Error("no sidecar command given");
  }
  const log = await open(options.logPath, "a", 0o600);
  let exited: { code: number | null; signal: string | null } | undefined;
  try {
    const child = spawn(executable, args, {
      detached: true,
      stdio: ["ignore", log.fd, log.fd],
      env: options.env ?? process.env,
    });
    child.on("exit", (code, signal) => {
      exited = { code, signal };
    });
    child.on("error", () => {
      exited = { code: null, signal: null };
    });
    child.unref();
  } finally {
    await log.close();
  }

  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  let wait = 25;
  for (;;) {
    try {
      return await options.connect();
    } catch {
      // Keep waiting below.
    }
    // A clean exit means another sidecar won the lock; keep waiting for it.
    if (exited !== undefined && exited.code !== 0) {
      throw new Error(
        `the sidecar exited (${exited.signal ?? `code ${exited.code}`}); see ${options.logPath}`,
      );
    }
    if (Date.now() > deadline) {
      throw new Error(`the sidecar did not start in time; see ${options.logPath}`);
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(wait * 2, 250);
  }
}
