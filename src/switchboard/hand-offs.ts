import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  chown,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import {
  type HandOffFile,
  type HandOffInfo,
  MAX_SESSION_FILES,
  TRANSFER_CHUNK_BYTES,
} from "../shared/protocol.js";

/**
 * Files handed from one session to another with a `session-send`
 * (docs/design/multi-session.md, step 11). The switchboard copies each file
 * into the bot's hand-off folder when the message is sent, so the sender may
 * change or delete its own afterwards. A session on the switchboard's host opens
 * the copy by its path; one on another host fetches its contents in chunks.
 *
 * Each hand-off is a folder named by a random id, with the files under safe
 * names and its record (`.hand-off.json`, which no safe name can be). It goes
 * when the session it was given to has fetched every file's contents (for a
 * multicast, every one of its recipients), or after {@link HAND_OFF_TTL_MS},
 * whichever is first: a session that opens the copies by their paths leaves
 * them for the week.
 *
 * The folder is private to the switchboard's user, or, for a bot shared with
 * other OS users, in the shared folder and readable by its group: every
 * member of the group can read every hand-off there, not only its recipient.
 */

/** How long a hand-off is kept at most. */
export const HAND_OFF_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** How often expired hand-offs are swept. */
export const HAND_OFF_SWEEP_MS = 60 * 60 * 1000;
/** The largest file a hand-off takes. */
export const MAX_HAND_OFF_BYTES = 50 * 1024 * 1024;

const ID = /^[0-9a-f]{32}$/;
const RECORD = ".hand-off.json";

/** Where hand-offs go: a folder, and the group that may read them (a shared bot's). */
export interface HandOffFolder {
  dir: string;
  /** The shared folder's group: hand-offs are made its, group-readable. */
  gid?: number;
}

interface HandOffRecord {
  createdAt: number;
  files: { name: string; size: number }[];
  /** The indexes of files whose contents were fetched to the end (one recipient). */
  fetched: number[];
  /** How many sessions it was given to (a multicast's recipients); absent: one. */
  recipients?: number;
  /** With several recipients: the files each of them fetched to the end, by who fetched. */
  fetchedBy?: Record<string, number[]>;
}

/** A file to hand over: the file to copy (already checked by the caller) and its name. */
export interface HandOffSource {
  file: string;
  name: string;
}

/**
 * A safe name for a handed-over file: its base name, with no folders, control
 * characters or leading dots and spaces, at most 120 characters; `file` when
 * nothing is left. Names already `taken` get a number in front.
 */
export function handOffName(raw: string, taken: ReadonlySet<string> = new Set()): string {
  const base = raw.split(/[/\\]/).pop() ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "_").replace(/^[.\s]+/, "");
  let name = cleaned.trim().slice(0, 120) || "file";
  for (let n = 2; taken.has(name); n += 1) {
    name = `${n}-${cleaned.trim().slice(0, 116) || "file"}`;
  }
  return name;
}

export class HandOffs {
  readonly #locate: () => HandOffFolder;
  readonly #now: () => number;
  readonly #uid: number | undefined;
  /** Each hand-off's record updates, one after another (recipients fetch and let go at once). */
  readonly #updating = new Map<string, Promise<void>>();

  /** `locate` says where hand-offs go now (it changes when the bot's sharing does). */
  constructor(locate: () => HandOffFolder, options: { now?: () => number; uid?: number } = {}) {
    this.#locate = locate;
    this.#now = options.now ?? Date.now;
    this.#uid = options.uid ?? process.getuid?.();
  }

  /**
   * Copies the files into a new hand-off; returns it. A folder, anything but
   * a regular file, or a file over 50 MB is refused, and nothing is kept.
   * `recipients`: how many sessions it goes to (a multicast's), each of which
   * may fetch the files before it goes.
   */
  async create(sources: readonly HandOffSource[], recipients = 1): Promise<HandOffInfo> {
    if (sources.length < 1 || sources.length > MAX_SESSION_FILES) {
      throw new Error(`a message hands over 1 to ${MAX_SESSION_FILES} files`);
    }
    for (const source of sources) {
      await checkSource(source.file);
    }
    const folder = this.#locate();
    const base = await this.#base(folder);
    const id = randomBytes(16).toString("hex");
    const dir = path.join(base, id);
    await mkdir(dir, { mode: folder.gid === undefined ? 0o700 : 0o750 });
    try {
      await this.#own(dir, folder, 0o750);
      const taken = new Set<string>();
      const files: HandOffFile[] = [];
      for (const source of sources) {
        const name = handOffName(source.name, taken);
        taken.add(name);
        const copy = path.join(dir, name);
        await copyFile(source.file, copy, constants.COPYFILE_EXCL);
        const { size } = await stat(copy);
        if (size > MAX_HAND_OFF_BYTES) {
          throw new Error(`${source.name} grew past 50 MB while it was copied`);
        }
        await this.#own(copy, folder, 0o640);
        files.push({ name, size, path: copy });
      }
      const record: HandOffRecord = {
        createdAt: this.#now(),
        files: files.map(({ name, size }) => ({ name, size })),
        fetched: [],
        ...(recipients > 1 && { recipients, fetchedBy: {} }),
      };
      await writeFile(path.join(dir, RECORD), JSON.stringify(record), { mode: 0o600 });
      return { id, files };
    } catch (error) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** A hand-off's files, while it is kept. */
  async list(id: string): Promise<HandOffInfo> {
    const { dir, record } = await this.#read(id);
    return {
      id,
      files: record.files.map((file) => ({ ...file, path: path.join(dir, file.name) })),
    };
  }

  /**
   * A chunk of a hand-off's file from an offset (base64), and whether it ends
   * the file. Once every file was fetched to its end (by every recipient, for
   * a hand-off with several: `by` names who fetches), the hand-off goes.
   */
  async fetch(
    id: string,
    index: number,
    offset: number,
    by = "",
  ): Promise<{ data: string; eof: boolean }> {
    const { dir, record } = await this.#read(id);
    const file = record.files[index];
    if (file === undefined) {
      throw new Error(`the hand-off has no file ${index}`);
    }
    if (offset > file.size) {
      throw new Error("the offset is past the end of the file");
    }
    const length = Math.min(TRANSFER_CHUNK_BYTES, file.size - offset);
    const buffer = Buffer.alloc(length);
    const handle = await open(path.join(dir, file.name), "r");
    try {
      await handle.read(buffer, 0, length, offset);
    } finally {
      await handle.close();
    }
    const eof = offset + length >= file.size;
    if (eof) {
      await this.#fetched(id, [index], by);
    }
    return { data: buffer.toString("base64"), eof };
  }

  /**
   * Records that `by` fetched files to their end; removes the hand-off once
   * every recipient has every file. One update at a time per hand-off, from
   * its record as it is then, so recipients fetching at once all count.
   */
  async #fetched(id: string, indexes: readonly number[], by: string): Promise<void> {
    const before = this.#updating.get(id) ?? Promise.resolve();
    const update = before.then(() => this.#record(id, indexes, by));
    const settled = update.catch(() => undefined);
    this.#updating.set(id, settled);
    try {
      await update;
    } finally {
      if (this.#updating.get(id) === settled) {
        this.#updating.delete(id);
      }
    }
  }

  async #record(id: string, indexes: readonly number[], by: string): Promise<void> {
    let read: { dir: string; record: HandOffRecord };
    try {
      read = await this.#read(id);
    } catch {
      // Gone already: every recipient had it, or it expired.
      return;
    }
    const { dir, record } = read;
    const recipients = record.recipients ?? 1;
    let changed = false;
    if (recipients <= 1) {
      for (const index of indexes) {
        if (!record.fetched.includes(index)) {
          record.fetched.push(index);
          changed = true;
        }
      }
    } else {
      const fetchedBy = record.fetchedBy ?? {};
      const mine = fetchedBy[by] ?? [];
      const added = indexes.filter((index) => !mine.includes(index));
      if (added.length > 0) {
        fetchedBy[by] = [...mine, ...added];
        record.fetchedBy = fetchedBy;
        changed = true;
      }
    }
    if (!changed) {
      return;
    }
    const done =
      recipients <= 1
        ? record.fetched.length >= record.files.length
        : Object.values(record.fetchedBy ?? {}).filter(
            (fetched) => fetched.length >= record.files.length,
          ).length >= recipients;
    if (done) {
      await rm(dir, { recursive: true, force: true });
    } else {
      await writeFile(path.join(dir, RECORD), JSON.stringify(record), { mode: 0o600 });
    }
  }

  /**
   * Lets one recipient's share of a hand-off go without its fetching the
   * files (its plugin can't receive them): counted as if `by` had fetched
   * every file, so the hand-off goes once the others have. One already gone
   * is fine.
   */
  async release(id: string, by = ""): Promise<void> {
    let files: number;
    try {
      files = (await this.#read(id)).record.files.length;
    } catch {
      return;
    }
    await this.#fetched(
      id,
      Array.from({ length: files }, (_, index) => index),
      by,
    );
  }

  /** Removes a hand-off now (its files were handed on in another); one already gone is fine. */
  async discard(id: string): Promise<void> {
    if (!ID.test(id)) {
      return;
    }
    await rm(path.join(this.#locate().dir, id), { recursive: true, force: true });
  }

  /** Removes the expired hand-offs; returns how many went. */
  async sweep(): Promise<number> {
    const folder = this.#locate();
    const entries = await readdir(folder.dir).catch(() => [] as string[]);
    let removed = 0;
    for (const entry of entries) {
      if (!ID.test(entry)) {
        continue;
      }
      const dir = path.join(folder.dir, entry);
      const createdAt = await readRecord(dir).then(
        (record) => record.createdAt,
        // No record (a hand-off cut short): by the folder's own age.
        async () => (await lstat(dir).catch(() => undefined))?.mtimeMs ?? 0,
      );
      if (this.#now() - createdAt >= HAND_OFF_TTL_MS) {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
        removed += 1;
      }
    }
    return removed;
  }

  async #read(id: string): Promise<{ dir: string; record: HandOffRecord }> {
    if (!ID.test(id)) {
      throw new Error("no such hand-off");
    }
    const dir = path.join(this.#locate().dir, id);
    const record = await readRecord(dir).catch(() => undefined);
    if (record === undefined || this.#now() - record.createdAt >= HAND_OFF_TTL_MS) {
      throw new Error("no such hand-off: it was fetched already, or it expired");
    }
    return { dir, record };
  }

  /**
   * The hand-off folder, made when missing. One that is there must be a real
   * folder of the switchboard's user: in a shared folder, another member of the
   * group could have made it first.
   */
  async #base(folder: HandOffFolder): Promise<string> {
    const shared = folder.gid !== undefined;
    await mkdir(folder.dir, { recursive: !shared, mode: shared ? 0o750 : 0o700 }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") {
          throw error;
        }
      },
    );
    const info = await lstat(folder.dir);
    if (!info.isDirectory() || (this.#uid !== undefined && info.uid !== this.#uid)) {
      throw new Error(
        `the hand-off folder ${folder.dir} is not the switchboard's own: remove it and try again`,
      );
    }
    await this.#own(folder.dir, folder, 0o750);
    return folder.dir;
  }

  /** Gives a hand-off's file or folder to the shared group (`shared` mode), or keeps it private. */
  async #own(target: string, folder: HandOffFolder, shared: number): Promise<void> {
    if (folder.gid === undefined) {
      await chmod(target, shared & 0o700);
      return;
    }
    await chown(target, -1, folder.gid);
    await chmod(target, shared);
  }
}

/** Why a file can't be handed over, as an error; nothing when it can. */
async function checkSource(file: string): Promise<void> {
  const info = await stat(file).catch(() => undefined);
  if (info === undefined) {
    throw new Error(`${file} is not a readable file`);
  }
  if (info.isDirectory()) {
    throw new Error(
      `${file} is a folder: only files are handed over; pack it first (tar -czf <name>.tgz -C ${file} .) and send the archive`,
    );
  }
  if (!info.isFile()) {
    throw new Error(`${file} is not a regular file`);
  }
  if (info.size > MAX_HAND_OFF_BYTES) {
    throw new Error(`${file} is larger than 50 MB, the most a hand-off takes`);
  }
}

async function readRecord(dir: string): Promise<HandOffRecord> {
  const parsed = JSON.parse(await readFile(path.join(dir, RECORD), "utf8")) as HandOffRecord;
  if (
    typeof parsed.createdAt !== "number" ||
    !Array.isArray(parsed.files) ||
    !Array.isArray(parsed.fetched)
  ) {
    throw new Error("a broken hand-off record");
  }
  return parsed;
}
