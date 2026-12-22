/**
 * Careful edits of the owner's YAML config files (config.yaml, a bot's
 * settings file), shared by the places teleclaude writes them: the GitHub
 * extension adding an App it created, and `settings save` writing runtime
 * settings back (docs/configuration.md#saving-runtime-settings).
 *
 * - The file is edited as a YAML document, so its comments and layout stay.
 * - The new text is checked before anything is written: a refusal leaves the
 *   file alone.
 * - A backup (`<file>.bak-<time>`, mode 600) is written first, the new text
 *   goes in through a private temporary file and a rename (keeping the file's
 *   mode), and the file is read and checked again: if it doesn't load, the
 *   backup goes back.
 *
 * Nothing here logs or returns a file's contents.
 */

import { randomBytes } from "node:crypto";
import { chmod, open, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { type Document, parseDocument } from "yaml";
import { preservingText } from "./yaml-preserve.js";

/** A refusal: the file was left as it was (or put back); the message says why. */
export class ConfigEditError extends Error {}

/** `YYYYMMDD-HHMMSS` (UTC), for a backup's name. */
export function backupStamp(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/\.\d{3}Z$/, "")
    .replaceAll("-", "")
    .replaceAll(":", "")
    .replace("T", "-");
}

/** Writes text through a private temporary file and a rename, keeping the file's mode. */
export async function replaceFile(file: string, text: string, mode: number): Promise<void> {
  const temp = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${randomBytes(6).toString("hex")}.tmp`,
  );
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await chmod(temp, mode & 0o777);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** Writes a new private file; never replaces one. */
export async function writeExclusive(file: string, text: string): Promise<void> {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Reads a config file as a YAML document; throws a ConfigEditError on YAML errors. */
export async function readConfigDocument(
  file: string,
): Promise<{ original: string; mode: number; doc: Document.Parsed }> {
  const original = await readFile(file, "utf8");
  const info = await stat(file);
  const doc = parseDocument(original, { keepSourceTokens: false });
  if (doc.errors.length > 0) {
    throw new ConfigEditError(`${file} has YAML errors; fix them first`);
  }
  return { original, mode: info.mode, doc };
}

/**
 * An edited document's text as teleclaude writes it back: the file as it was read (`original`)
 * with only the edit's changes spliced in, the rest byte for byte (yaml-preserve.ts).
 */
export function documentText(doc: Document, original: string): string {
  return preservingText(original, doc);
}

export interface WriteConfigInput {
  file: string;
  /** The file as it was read (the backup's contents). */
  original: string;
  /** Its mode, kept. */
  mode: number;
  /** The new text, already checked. */
  text: string;
  /** Checks the file's text after writing; throws when it doesn't load. */
  check: (text: string) => void;
  now?: () => number;
  /** Reads the file back after writing it (tests make it fail). */
  readBack?: (file: string) => Promise<string>;
}

/**
 * Writes an edited config file: the backup first, then the new text, then
 * the check of what was written; when that fails, the original goes back and
 * a ConfigEditError says so. Returns the backup's path.
 */
export async function writeConfigEdit(input: WriteConfigInput): Promise<string> {
  const { file, original, mode, text } = input;
  const backup = `${file}.bak-${backupStamp((input.now ?? Date.now)())}`;
  try {
    await writeExclusive(backup, original);
  } catch (error) {
    throw new ConfigEditError(
      `couldn't write the backup ${backup}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`,
    );
  }
  await replaceFile(file, text, mode);
  try {
    input.check(await (input.readBack ?? ((f) => readFile(f, "utf8")))(file));
  } catch (error) {
    await replaceFile(file, original, mode);
    throw new ConfigEditError(
      `${(error as Error).message}; the config was put back from ${backup}`,
    );
  }
  return backup;
}
