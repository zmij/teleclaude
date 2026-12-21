import { randomBytes } from "node:crypto";
import { appendFile, mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TRANSFER_CHUNK_BYTES } from "../shared/protocol.js";
import { MAX_DOWNLOAD_BYTES, MAX_UPLOAD_BYTES } from "./media.js";

/**
 * Files that travel as contents (#225, step 12): uploads a session of another
 * OS user sends in chunks before `send-media`, and downloads it fetches in
 * chunks after `download` with `contents`. They live in a private folder of
 * the switchboard's, each tied to the connection that made it, and go when that
 * connection closes (or after {@link TRANSFER_TTL_MS}, whichever is first).
 */

/** How long an upload or download is kept at most. */
export const TRANSFER_TTL_MS = 10 * 60 * 1000;

interface Transfer {
  connection: number;
  file: string;
  /** The name the first chunk of an upload gave. */
  name?: string;
  size: number;
  /** An upload still being written; downloads are complete. */
  upload: boolean;
  timer: NodeJS.Timeout;
}

export class Transfers {
  readonly #transfers = new Map<string, Transfer>();
  readonly #base: string;
  #dir: Promise<string> | undefined;

  /** `base`: where the private folder is made (default the system's temporary folder). */
  constructor(base = tmpdir()) {
    this.#base = base;
  }

  /** The private folder, made on first use. */
  dir(): Promise<string> {
    this.#dir ??= mkdtemp(path.join(this.#base, "teleclaude-transfers-")).then(async (dir) => {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      return dir;
    });
    return this.#dir;
  }

  /** Starts an upload (no id) or adds a chunk to one; returns it so far. */
  async upload(
    connection: number,
    chunk: { upload?: string; name?: string; data: string },
  ): Promise<{ id: string; size: number }> {
    const bytes = Buffer.from(chunk.data, "base64");
    if (bytes.length > TRANSFER_CHUNK_BYTES) {
      throw new Error("a chunk is at most 512 KiB");
    }
    let id = chunk.upload;
    let transfer: Transfer | undefined;
    if (id === undefined) {
      id = randomBytes(16).toString("hex");
      // The extension stays: the kind of a sent file is guessed from it.
      const extension = path.extname(chunk.name ?? "").slice(0, 16);
      const safe = /^\.[A-Za-z0-9]+$/.test(extension) ? extension : "";
      transfer = this.#add(id, connection, path.join(await this.dir(), `${id}${safe}`), true);
      if (chunk.name !== undefined) {
        transfer.name = chunk.name;
      }
    } else {
      transfer = this.#transfers.get(id);
      if (transfer === undefined || transfer.connection !== connection || !transfer.upload) {
        throw new Error("no such upload on this connection");
      }
    }
    if (transfer.size + bytes.length > MAX_UPLOAD_BYTES) {
      this.#drop(id);
      throw new Error("the file is larger than 50 MB, which Telegram accepts at most from bots");
    }
    await appendFile(transfer.file, bytes, { mode: 0o600 });
    transfer.size += bytes.length;
    return { id, size: transfer.size };
  }

  /** The file of a finished upload on a connection, for sending. */
  uploaded(connection: number, id: string): string {
    const transfer = this.#transfers.get(id);
    if (transfer === undefined || transfer.connection !== connection || !transfer.upload) {
      throw new Error("no such upload on this connection");
    }
    return transfer.file;
  }

  /** A finished upload on a connection: its file and the name it was sent with. */
  uploadedFile(connection: number, id: string): { file: string; name: string } {
    const file = this.uploaded(connection, id);
    return { file, name: this.#transfers.get(id)?.name ?? path.basename(file) };
  }

  /** Registers a downloaded file (in {@link dir}) for fetching; returns its id. */
  async downloaded(connection: number, file: string): Promise<string> {
    const id = randomBytes(16).toString("hex");
    const { size } = await stat(file);
    if (size > MAX_DOWNLOAD_BYTES) {
      await rm(file, { force: true });
      throw new Error("the file is larger than 20 MB");
    }
    const transfer = this.#add(id, connection, file, false);
    transfer.size = size;
    return id;
  }

  /**
   * Holds bytes for a connection to fetch (a model call's input, for the runner making it): a
   * download, as {@link downloaded}; returns its id.
   */
  async offer(connection: number, bytes: Uint8Array, name: string): Promise<string> {
    const extension = path.extname(name).slice(0, 16);
    const safe = /^\.[A-Za-z0-9]+$/.test(extension) ? extension : "";
    const file = path.join(await this.dir(), `${randomBytes(16).toString("hex")}${safe}`);
    await writeFile(file, bytes, { mode: 0o600, flag: "wx" });
    return await this.downloaded(connection, file);
  }

  /** Takes a finished upload of a connection (a model call's picture): its bytes; it goes. */
  async take(connection: number, id: string): Promise<Uint8Array> {
    const file = this.uploaded(connection, id);
    try {
      return new Uint8Array(await readFile(file));
    } finally {
      this.#drop(id);
    }
  }

  /** A chunk of a download from an offset (base64), and whether it ends the file. */
  async fetch(
    connection: number,
    id: string,
    offset: number,
  ): Promise<{ data: string; eof: boolean }> {
    const transfer = this.#transfers.get(id);
    if (transfer === undefined || transfer.connection !== connection || transfer.upload) {
      throw new Error("no such download on this connection");
    }
    if (offset > transfer.size) {
      throw new Error("the offset is past the end of the file");
    }
    const length = Math.min(TRANSFER_CHUNK_BYTES, transfer.size - offset);
    const buffer = Buffer.alloc(length);
    const handle = await open(transfer.file, "r");
    try {
      await handle.read(buffer, 0, length, offset);
    } finally {
      await handle.close();
    }
    const eof = offset + length >= transfer.size;
    if (eof) {
      this.#drop(id);
    }
    return { data: buffer.toString("base64"), eof };
  }

  /** Drops everything a connection left. */
  closed(connection: number): void {
    for (const [id, transfer] of this.#transfers) {
      if (transfer.connection === connection) {
        this.#drop(id);
      }
    }
  }

  /** Drops everything and the private folder. */
  async close(): Promise<void> {
    for (const id of [...this.#transfers.keys()]) {
      this.#drop(id);
    }
    if (this.#dir !== undefined) {
      const dir = await this.#dir.catch(() => undefined);
      if (dir !== undefined) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }

  get size(): number {
    return this.#transfers.size;
  }

  #add(id: string, connection: number, file: string, upload: boolean): Transfer {
    const timer = setTimeout(() => this.#drop(id), TRANSFER_TTL_MS);
    timer.unref();
    const transfer: Transfer = { connection, file, size: 0, upload, timer };
    this.#transfers.set(id, transfer);
    return transfer;
  }

  #drop(id: string): void {
    const transfer = this.#transfers.get(id);
    if (transfer === undefined) {
      return;
    }
    this.#transfers.delete(id);
    clearTimeout(transfer.timer);
    void rm(transfer.file, { force: true }).catch(() => undefined);
  }
}
