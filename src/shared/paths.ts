import { createHash } from "node:crypto";
import { chmod, lstat, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Per-user runtime files: one socket, lock and log per bot, in a directory only
 * the user can enter. Linux uses `$XDG_RUNTIME_DIR/teleclaude` (cleared on
 * logout); elsewhere, including macOS, `$TMPDIR/teleclaude-<uid>`.
 */

/**
 * Unix socket paths are limited to about 104 bytes on macOS and 108 on Linux.
 * Longer socket paths fall back to a hashed file name.
 */
export const MAX_SOCKET_PATH = 100;

export interface BotPaths {
  socket: string;
  lock: string;
  log: string;
}

export function runtimeDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.XDG_RUNTIME_DIR) {
    return path.join(env.XDG_RUNTIME_DIR, "teleclaude");
  }
  const uid = process.getuid?.() ?? "user";
  return path.join(tmpdir(), `teleclaude-${uid}`);
}

export function botPaths(bot: string, dir = runtimeDir()): BotPaths {
  let socket = path.join(dir, `${bot}.sock`);
  if (Buffer.byteLength(socket) > MAX_SOCKET_PATH) {
    const digest = createHash("sha256").update(bot).digest("hex").slice(0, 16);
    socket = path.join(dir, `${digest}.sock`);
  }
  return {
    socket,
    lock: path.join(dir, `${bot}.lock`),
    log: path.join(dir, `${bot}.log`),
  };
}

/**
 * Creates the runtime directory if needed and checks it is a real directory
 * owned by this user and closed to everyone else. Throws otherwise rather than
 * putting sockets where another user could reach them.
 */
export async function ensureRuntimeDir(dir = runtimeDir()): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`${dir} is not a directory`);
  }
  const uid = process.getuid?.();
  if (uid !== undefined && info.uid !== uid) {
    throw new Error(`${dir} belongs to another user`);
  }
  if ((info.mode & 0o077) !== 0) {
    await chmod(dir, 0o700);
  }
  return dir;
}
