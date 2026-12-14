import { mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Handoff files: when data moves out of the bot's store into an extension
 * (docs/design/extensions.md#steps), the store's upgrade writes that data to
 * a one-time file per bot and extension, then drops its tables. The extension
 * imports the file on its first load and removes it once it has the rows.
 * The core never writes an extension's own storage, and an extension never
 * reads the core's tables.
 *
 * The file sits beside the store: `<dir>/<store's name>.handoff/<extension>.json`,
 * readable by this OS user only (it may hold encrypted tokens).
 */
export function handoffPath(storeFile: string, extension: string): string {
  const dir = path.dirname(storeFile);
  const base = path.basename(storeFile, ".sqlite");
  return path.join(dir, `${base}.handoff`, `${extension}.json`);
}

/** Writes a handoff file, whole or not at all. */
export function writeHandoff(storeFile: string, extension: string, data: unknown): void {
  const file = handoffPath(storeFile, extension);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(data)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

/** A handoff file's data, or undefined when there is none. */
export function readHandoff(storeFile: string, extension: string): unknown {
  let text: string;
  try {
    text = readFileSync(handoffPath(storeFile, extension), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  return JSON.parse(text) as unknown;
}

/** Removes a handoff file once its extension has the rows (and its folder when empty). */
export function removeHandoff(storeFile: string, extension: string): void {
  const file = handoffPath(storeFile, extension);
  rmSync(file, { force: true });
  try {
    rmdirSync(path.dirname(file));
  } catch {
    // Other extensions' files are still there: the folder stays.
  }
}
