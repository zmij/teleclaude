import { open, stat } from "node:fs/promises";
import path from "node:path";
import type { Reply } from "./client.js";
import { type RequestBody, TRANSFER_CHUNK_BYTES } from "./protocol.js";

/**
 * Files as contents (#225, step 12): the sidecar of another OS user never
 * writes into this user's folders, and from another host it can't open this
 * host's files. Its ctl uploads what it sends (on the same host: what the
 * sidecar's user couldn't read) and fetches what it downloads, in chunks
 * over the same connection.
 */

/** Telegram's limits for bots, checked here before anything is sent. */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/**
 * Whether a file's mode bits let users other than its owner read it (group or
 * world), so another user's sidecar on this host may open it by its path.
 * The sidecar checks for itself; this only spares the upload.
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
        throw new Error("the sidecar did not take the upload");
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
 * Fetches a download's contents into `dir` under the name the sidecar gave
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
        throw new Error("the sidecar sent no contents");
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

/** Checks a download's folder before anything is asked of the sidecar. */
export async function checkDownloadDir(dir: string): Promise<void> {
  if (!path.isAbsolute(dir)) {
    throw new Error("dir must be an absolute path");
  }
  const info = await stat(dir).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    throw new Error(`${dir} is not a directory`);
  }
}
