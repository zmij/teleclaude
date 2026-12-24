import {
  closeSync,
  fdatasyncSync,
  fstatSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import type { WebhookUpdate } from "./telegram.js";

/**
 * The write-ahead log of updates Telegram delivered by webhook
 * (`telegram.updates: webhook`): an update is written here, and synced to
 * disk, before Telegram gets its 200, and marked done once handled; a
 * switchboard that stopped (or crashed) in between replays what isn't done
 * when it starts. Not the switchboard's database: a plain append-only file
 * per bot next to it, `<bot>.updates.ndjson`, mode 0600 (it holds messages'
 * contents, so its lines are never logged).
 *
 * One JSON object a line: `{"u": <update>}` taken, `{"d": <update_id>}`
 * done. A line that doesn't parse (the last one, torn by a crash) is skipped.
 * The file is emptied whenever nothing in it is left undone, and rewritten
 * with only what is undone when it has grown past COMPACT_BYTES meanwhile.
 *
 * Only the taken lines are synced (fdatasync, about 0.6 ms median and 1.1 ms
 * p99 on an NVMe ext4 disk, against a round trip from Telegram of tens of
 * milliseconds, and one delivery at a time); a done mark lost to a crash
 * means that update is handled again, never lost.
 */

/** Past this many bytes with something still undone, the file is rewritten with only that. */
export const COMPACT_BYTES = 4 * 1024 * 1024;

export interface UpdateLogOptions {
  /** Sync each taken update to disk before it is answered (default true). */
  sync?: boolean;
  /** A line that couldn't be read or written (never its content). */
  warn?: (text: string) => void;
}

export class UpdateLog {
  readonly #file: string;
  readonly #sync: boolean;
  readonly #warn: (text: string) => void;
  #fd: number;
  /** Updates taken and not done yet, by id, in the order taken. */
  readonly #undone = new Map<number, WebhookUpdate>();
  #bytes: number;

  /**
   * Opens (or creates) the log, and returns it with the updates a previous
   * run took and didn't finish, oldest first, for replaying.
   */
  static open(
    file: string,
    options: UpdateLogOptions = {},
  ): { log: UpdateLog; undone: WebhookUpdate[] } {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const log = new UpdateLog(file, options);
    const undone = [...log.#undone.values()];
    return { log, undone };
  }

  private constructor(file: string, options: UpdateLogOptions) {
    this.#file = file;
    this.#sync = options.sync ?? true;
    this.#warn = options.warn ?? (() => {});
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
    let skipped = 0;
    for (const line of text.split("\n")) {
      if (line === "") {
        continue;
      }
      const entry = readLine(line);
      if (entry === undefined) {
        skipped++;
      } else if ("u" in entry) {
        this.#undone.set(entry.u.update_id, entry.u);
      } else {
        this.#undone.delete(entry.d);
      }
    }
    if (skipped > 0) {
      this.#warn(`skipped ${skipped} unreadable line(s) of the update log (torn by a crash?)`);
    }
    // Start from what is undone only: the rest of the old file is history.
    this.#fd = this.#rewrite();
    this.#bytes = fstatSync(this.#fd).size;
  }

  /** How many updates are taken and not done. */
  get undone(): number {
    return this.#undone.size;
  }

  /** Whether an update is taken and not done yet (Telegram delivering it again). */
  holds(updateId: number): boolean {
    return this.#undone.has(updateId);
  }

  /**
   * Writes an update down (synced, unless the log was opened without);
   * throws when it can't be, and then the update must not be answered.
   */
  take(update: WebhookUpdate): void {
    this.#write(`${JSON.stringify({ u: update })}\n`);
    if (this.#sync) {
      fdatasyncSync(this.#fd);
    }
    this.#undone.set(update.update_id, update);
  }

  /** Marks an update handled; empties or compacts the file when it can. */
  done(updateId: number): void {
    if (!this.#undone.delete(updateId)) {
      return;
    }
    try {
      if (this.#undone.size === 0) {
        ftruncateSync(this.#fd, 0);
        this.#bytes = 0;
        return;
      }
      this.#write(`${JSON.stringify({ d: updateId })}\n`);
      if (this.#bytes > COMPACT_BYTES) {
        const old = this.#fd;
        this.#fd = this.#rewrite();
        closeSync(old);
        this.#bytes = fstatSync(this.#fd).size;
      }
    } catch (error) {
      // Not fatal: the update may be handled again after a restart.
      this.#warn(`marking an update done in the update log failed: ${(error as Error).message}`);
    }
  }

  close(): void {
    closeSync(this.#fd);
  }

  #write(line: string): void {
    const bytes = Buffer.from(line);
    let at = 0;
    while (at < bytes.length) {
      at += writeSync(this.#fd, bytes, at);
    }
    this.#bytes += bytes.length;
  }

  /** Writes only the undone updates to a new file put in place, and opens it for appending. */
  #rewrite(): number {
    const temporary = `${this.#file}.new`;
    rmSync(temporary, { force: true });
    const fd = openSync(temporary, "w", 0o600);
    try {
      const lines = [...this.#undone.values()].map((u) => `${JSON.stringify({ u })}\n`).join("");
      if (lines !== "") {
        writeSync(fd, lines);
      }
      fdatasyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, this.#file);
    return openSync(this.#file, "a", 0o600);
  }
}

/** One line of the log, or undefined when it isn't one (torn, or not ours). */
function readLine(line: string): { u: WebhookUpdate } | { d: number } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object") {
    return undefined;
  }
  const entry = parsed as { u?: unknown; d?: unknown };
  if (typeof entry.d === "number" && Number.isSafeInteger(entry.d)) {
    return { d: entry.d };
  }
  const update = entry.u as { update_id?: unknown } | undefined;
  if (
    update !== null &&
    typeof update === "object" &&
    typeof update.update_id === "number" &&
    Number.isSafeInteger(update.update_id)
  ) {
    return { u: update as WebhookUpdate };
  }
  return undefined;
}

/** The log's file for a bot, next to its database. */
export function updateLogPath(dir: string, fileKey: string): string {
  return path.join(dir, `${fileKey}.updates.ndjson`);
}
