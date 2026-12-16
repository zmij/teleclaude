import { readFile } from "node:fs/promises";
import { SwitchboardConnection } from "./client.js";

/**
 * Stops a bot's switchboard so a fresh one can start (`/teleclaude restart`):
 * asks it to shut down over its socket, and only if it does not answer, or
 * does not exit in time, signals the process the lock file names. Starting
 * the new switchboard is left to the caller (the session's bridge does it).
 */

export interface RestartTarget {
  socket: string;
  lock: string;
}

export type RestartOutcome =
  /** The switchboard shut down on request. */
  | { stopped: "requested"; pid?: number }
  /** It did not answer or exit, and was sent SIGTERM. */
  | { stopped: "signalled"; pid: number; reason: string }
  /** Nothing was running. */
  | { stopped: "not-running" };

export interface RestartDeps {
  /** Who asks, for the switchboard's notice (a session id, or "ctl"). */
  sessionId: string;
  /** Why, for the switchboard's notice and log ("updating to 0.1.59"). */
  reason?: string;
  /** How long to wait for the switchboard to exit, each time. */
  timeoutMs?: number;
  connect?: (socket: string) => Promise<SwitchboardConnection>;
  /** Whether a process of this user exists (EPERM, another user's, counts as no). */
  ownProcessAlive?: (pid: number) => boolean;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  sleep?: (ms: number) => Promise<void>;
}

export class RestartError extends Error {
  override name = "RestartError";
}

export async function restartSwitchboard(
  target: RestartTarget,
  deps: RestartDeps,
): Promise<RestartOutcome> {
  const timeoutMs = deps.timeoutMs ?? 10_000;
  const connect = deps.connect ?? ((socket: string) => SwitchboardConnection.connect(socket));
  const alive = deps.ownProcessAlive ?? ownProcessAlive;
  const kill = deps.kill ?? ((pid: number, signal: NodeJS.Signals) => process.kill(pid, signal));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const pid = await lockPid(target.lock);
  // Gone once the lock is released (or names a process that no longer runs).
  const exited = async (): Promise<boolean> => {
    const holder = await lockPid(target.lock);
    return holder === undefined || holder !== pid || !alive(holder);
  };
  const waitForExit = async (): Promise<boolean> => {
    for (let waited = 0; waited < timeoutMs; waited += 100) {
      if (await exited()) {
        return true;
      }
      await sleep(100);
    }
    return exited();
  };

  let reason: string;
  try {
    const connection = await connect(target.socket);
    try {
      await connection.request({
        type: "shutdown",
        sessionId: deps.sessionId,
        ...(deps.reason !== undefined && { reason: deps.reason }),
      });
    } finally {
      connection.close();
    }
    if (await waitForExit()) {
      return { stopped: "requested", ...(pid !== undefined && { pid }) };
    }
    reason = `it did not exit within ${Math.round(timeoutMs / 1000)} s`;
  } catch (error) {
    reason = `it did not answer (${(error as Error).message})`;
  }

  if (pid === undefined || !alive(pid)) {
    if (pid === undefined) {
      return { stopped: "not-running" };
    }
    return { stopped: "requested", pid };
  }
  // Only the process the lock names, and only one of this user's.
  kill(pid, "SIGTERM");
  if (!(await waitForExit())) {
    throw new RestartError(
      `the switchboard (pid ${pid}) did not exit after SIGTERM; stop it by hand (${reason})`,
    );
  }
  return { stopped: "signalled", pid, reason };
}

/** The PID a switchboard lock file names, if any. */
export async function lockPid(file: string): Promise<number | undefined> {
  const text = await readFile(file, "utf8").catch(() => "");
  const pid = Number.parseInt(text.trim(), 10);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
}

/** Whether a process of this user exists: signal 0 fails with EPERM for other users'. */
export function ownProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
