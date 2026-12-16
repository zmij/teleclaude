import { mkdir, open, stat } from "node:fs/promises";
import path from "node:path";
import type { Reply } from "./client.js";
import {
  type HandOffFile,
  type HandOffInfo,
  MAX_SESSION_FILES,
  type RequestBody,
  TRANSFER_CHUNK_BYTES,
} from "./protocol.js";

/**
 * Files as contents (#225, step 12): the switchboard of another OS user never
 * writes into this user's folders, and from another host it can't open this
 * host's files. Its ctl uploads what it sends (on the same host: what the
 * switchboard's user couldn't read) and fetches what it downloads, in chunks
 * over the same connection.
 */

/** Telegram's limits for bots, checked here before anything is sent. */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/**
 * Whether a file's mode bits let users other than its owner read it (group or
 * world), so another user's switchboard on this host may open it by its path.
 * The switchboard checks for itself; this only spares the upload.
 */
export async function othersMayRead(file: string): Promise<boolean> {
  const info = await stat(file).catch(() => undefined);
  return info?.isFile() === true && (info.mode & 0o044) !== 0;
}

/** What {@link RequestSender} needs of a connection. */
export interface RequestSender {
  request(body: RequestBody): Promise<Reply>;
}

/** Uploads a file in chunks; returns the upload's id for a `send-media` file. */
export async function uploadFile(
  connection: RequestSender,
  sessionId: string,
  file: string,
): Promise<string> {
  if (!path.isAbsolute(file)) {
    throw new Error(`${file}: paths must be absolute`);
  }
  const info = await stat(file).catch(() => undefined);
  if (info === undefined || !info.isFile()) {
    throw new Error(`${file} is not a readable file`);
  }
  if (info.size === 0) {
    throw new Error(`${file} is empty`);
  }
  if (info.size > MAX_UPLOAD_BYTES) {
    throw new Error(`${file} is larger than 50 MB, which Telegram accepts at most from bots`);
  }
  const handle = await open(file, "r");
  try {
    let upload: string | undefined;
    let offset = 0;
    const buffer = Buffer.alloc(TRANSFER_CHUNK_BYTES);
    do {
      const { bytesRead } = await handle.read(buffer, 0, TRANSFER_CHUNK_BYTES, offset);
      if (bytesRead === 0) {
        throw new Error(`${file} got shorter while it was sent`);
      }
      const reply = await connection.request({
        type: "upload",
        sessionId,
        data: buffer.subarray(0, bytesRead).toString("base64"),
        ...(upload === undefined ? { name: path.basename(file) } : { upload }),
      });
      if (reply.transfer === undefined) {
        throw new Error("the switchboard did not take the upload");
      }
      upload = reply.transfer.id;
      offset += bytesRead;
    } while (offset < info.size);
    return upload;
  } finally {
    await handle.close();
  }
}

/**
 * Fetches a download's contents into `dir` under the name the switchboard gave
 * it; returns the file's path. Never replaces or follows anything there.
 */
export async function fetchDownload(
  connection: RequestSender,
  sessionId: string,
  transfer: string,
  dir: string,
  name: string,
): Promise<string> {
  const destination = path.join(dir, path.basename(name));
  const handle = await open(destination, "wx");
  let offset = 0;
  try {
    for (;;) {
      const reply = await connection.request({ type: "fetch", sessionId, transfer, offset });
      if (reply.chunk === undefined) {
        throw new Error("the switchboard sent no contents");
      }
      const bytes = Buffer.from(reply.chunk.data, "base64");
      await handle.write(bytes, 0, bytes.length, offset);
      offset += bytes.length;
      if (reply.chunk.eof) {
        break;
      }
      if (bytes.length === 0) {
        throw new Error("the download stopped short");
      }
    }
  } finally {
    await handle.close();
  }
  return destination;
}

/**
 * The files a session-send hands over (`--files`, a JSON array of absolute
 * paths), checked before anything is asked of the switchboard: 1 to 10 regular
 * files of at most 50 MB, none empty. A folder is refused with how to pack it.
 */
export async function sessionFiles(json: string): Promise<string[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("--files must be a JSON array of absolute paths");
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length < 1 ||
    parsed.length > MAX_SESSION_FILES ||
    !parsed.every((file) => typeof file === "string")
  ) {
    throw new Error(`files must list 1 to ${MAX_SESSION_FILES} paths`);
  }
  for (const file of parsed as string[]) {
    if (!path.isAbsolute(file)) {
      throw new Error(`${file}: paths must be absolute`);
    }
    const info = await stat(file).catch(() => undefined);
    if (info === undefined) {
      throw new Error(`${file} does not exist`);
    }
    if (info.isDirectory()) {
      throw new Error(
        `${file} is a folder: only files are handed over; pack it first (tar -czf <name>.tgz -C ${file} .) and send the archive`,
      );
    }
    if (!info.isFile()) {
      throw new Error(`${file} is not a regular file`);
    }
    if (info.size === 0) {
      throw new Error(`${file} is empty: there is nothing to hand over`);
    }
    if (info.size > MAX_UPLOAD_BYTES) {
      throw new Error(`${file} is larger than 50 MB, the most a hand-off takes`);
    }
  }
  return parsed as string[];
}

/**
 * Keeps the inbox out of git: a project's received files are not its own, and
 * a `git add .` would commit them. Written once; an existing one is kept.
 */
async function ignoreInGit(inbox: string): Promise<void> {
  try {
    const handle = await open(path.join(inbox, ".gitignore"), "wx", 0o600);
    try {
      await handle.writeFile("# Files other sessions handed to this one (teleclaude).\n*\n");
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
  }
}

/**
 * Fetches a hand-off's files from a switchboard on another host into
 * `<inbox>/<hand-off id>/`; returns them with their paths here. Never
 * replaces or follows anything there.
 */
export async function fetchHandOff(
  connection: RequestSender,
  sessionId: string,
  handOff: HandOffInfo,
  inbox: string,
): Promise<HandOffInfo> {
  const dir = path.join(inbox, handOff.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await ignoreInGit(inbox);
  const files: HandOffFile[] = [];
  for (const [index, file] of handOff.files.entries()) {
    // The switchboard made the name safe; it is checked again: it names a file here.
    const name = path.basename(file.name);
    if (name === "" || name.startsWith(".")) {
      throw new Error(`the hand-off names a file ${JSON.stringify(file.name)}, which is not safe`);
    }
    const destination = path.join(dir, name);
    const handle = await open(destination, "wx", 0o600);
    let offset = 0;
    try {
      for (;;) {
        const reply = await connection.request({
          type: "hand-off-fetch",
          sessionId,
          handOff: handOff.id,
          file: index,
          offset,
        });
        if (reply.chunk === undefined) {
          throw new Error("the switchboard sent no contents");
        }
        const bytes = Buffer.from(reply.chunk.data, "base64");
        await handle.write(bytes, 0, bytes.length, offset);
        offset += bytes.length;
        if (reply.chunk.eof) {
          break;
        }
        if (bytes.length === 0) {
          throw new Error("the hand-off stopped short");
        }
      }
    } finally {
      await handle.close();
    }
    files.push({ name, size: offset, path: destination });
  }
  return { id: handOff.id, files };
}

/** Checks a download's folder before anything is asked of the switchboard. */
export async function checkDownloadDir(dir: string): Promise<void> {
  if (!path.isAbsolute(dir)) {
    throw new Error("dir must be an absolute path");
  }
  const info = await stat(dir).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    throw new Error(`${dir} is not a directory`);
  }
}
