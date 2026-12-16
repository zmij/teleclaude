import { open, readFile, stat, unlink } from "node:fs/promises";
import { connect } from "node:net";

/**
 * The per-bot lock that guarantees a single switchboard (and so a single Telegram
 * poller) per bot. Node has no portable `flock`, so this is a PID file created
 * with `O_EXCL`, plus careful handling of stale files:
 *
 * - A holder is live when its process exists and it serves the bot's socket,
 *   or when its lock is younger than the start-up grace period (a switchboard that
 *   has the lock but is not listening yet). A PID that exists but serves
 *   nothing after the grace period is a reused PID, not a switchboard.
 * - Removing a stale lock is itself serialised by a short-lived `.break` file,
 *   so two processes cannot both remove it and then both create a new one.
 */

export interface LockOptions {
  /** PID to record; defaults to this process. */
  pid?: number;
  /** Whether a process with this PID exists. */
  isAlive?: (pid: number) => boolean;
  /** Whether the lock holder is serving the bot's socket. */
  isServing?: () => Promise<boolean>;
  /** How long a holder may take to start serving, in milliseconds. */
  graceMs?: number;
}

const DEFAULT_GRACE_MS = 10_000;
/** A `.break` file older than this belongs to a process that died mid-break. */
const BREAK_STALE_MS = 10_000;
const MAX_ATTEMPTS = 20;

export class Lock {
  readonly #path: string;
  readonly #pid: number;

  constructor(path: string, pid: number) {
    this.#path = path;
    this.#pid = pid;
  }

  /** Removes the lock file if it still records this lock's PID. */
  async release(): Promise<void> {
    if ((await readPid(this.#path)) === this.#pid) {
      await unlink(this.#path).catch(() => {});
    }
  }
}

/**
 * Takes the lock, or resolves `undefined` when a live switchboard holds it.
 */
export async function acquireLock(
  lockPath: string,
  options: LockOptions = {},
): Promise<Lock | undefined> {
  const pid = options.pid ?? process.pid;
  const isAlive = options.isAlive ?? processExists;
  const isServing = options.isServing ?? (async () => false);
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;

  const holderIsLive = async (): Promise<boolean> => {
    const info = await stat(lockPath).catch(() => undefined);
    if (info === undefined) {
      return false;
    }
    const young = Date.now() - info.mtimeMs < graceMs;
    const holder = await readPid(lockPath);
    if (holder === undefined) {
      // Created but not written yet, or garbage: trust it only while young.
      return young;
    }
    if (!isAlive(holder)) {
      return false;
    }
    return young || (await isServing());
  };

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (await tryCreate(lockPath, pid)) {
      return new Lock(lockPath, pid);
    }
    if (await holderIsLive()) {
      return undefined;
    }
    await breakStaleLock(lockPath, pid, holderIsLive);
  }
  throw new Error(`could not acquire ${lockPath}`);
}

/** Whether a process exists (EPERM means it does, under another user). */
export function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether something accepts connections on a Unix socket. */
export function socketIsServing(socketPath: string, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(socketPath);
    const done = (serving: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(serving);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function tryCreate(lockPath: string, pid: number): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(lockPath, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      return false;
    }
    throw error;
  }
  try {
    await handle.writeFile(`${pid}\n`);
  } finally {
    await handle.close();
  }
  return true;
}

async function breakStaleLock(
  lockPath: string,
  pid: number,
  holderIsLive: () => Promise<boolean>,
): Promise<void> {
  const breakPath = `${lockPath}.break`;
  if (!(await tryCreate(breakPath, pid))) {
    // Someone else is breaking it; clear a break file abandoned by a crash, then retry.
    const info = await stat(breakPath).catch(() => undefined);
    if (info !== undefined && Date.now() - info.mtimeMs > BREAK_STALE_MS) {
      await unlink(breakPath).catch(() => {});
    }
    await delay(10 + Math.random() * 40);
    return;
  }
  try {
    // Re-check under the break lock: another process may have replaced it meanwhile.
    if (!(await holderIsLive())) {
      await unlink(lockPath).catch(() => {});
    }
  } finally {
    await unlink(breakPath).catch(() => {});
  }
}

async function readPid(file: string): Promise<number | undefined> {
  const text = await readFile(file, "utf8").catch(() => "");
  const pid = Number.parseInt(text.trim(), 10);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
