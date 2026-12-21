import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import {
  type AppSpec,
  checkFilePath,
  isServerFile,
  MAX_APP_DEPTH,
  MAX_APP_FILES,
  matchesPattern,
} from "../shared/apps.js";
import type { AppFile } from "./app-store.js";

/**
 * Snapshots of an app folder: the declared files (or every allowed one) are
 * copied into the switchboard's data directory, so later changes to the folder,
 * symlinks or deleted files can't change what is served until the next
 * publish. Symlinks are never followed (refused when listed, skipped
 * otherwise); files are opened with O_NOFOLLOW and checked again.
 */

/** Entries walked in an app folder before giving up: it is not an app folder. */
export const MAX_WALK_ENTRIES = 5000;

/** The manifest's file name: read, never served. */
export const MANIFEST_FILE = "app.json";

interface Entry {
  rel: string;
  kind: "file" | "symlink" | "other";
  size: number;
}

/** Reads `app.json` from a folder (absent: `{}`). Never follows a symlink. */
export async function readManifest(
  dir: string,
): Promise<{ manifest: unknown } | { error: string }> {
  const file = path.join(dir, MANIFEST_FILE);
  try {
    const info = await lstat(file);
    if (info.isSymbolicLink() || !info.isFile()) {
      return { error: "app.json must be a plain file" };
    }
    if (info.size > 256 * 1024) {
      return { error: "app.json is larger than 256 KiB" };
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { manifest: {} };
    }
    return { error: `app.json can't be read: ${(error as Error).message}` };
  }
  try {
    return { manifest: JSON.parse(await readFile(file, "utf8")) as unknown };
  } catch {
    return { error: "app.json is not valid JSON" };
  }
}

/** Why a folder can't be an app folder, or undefined. */
export async function checkFolder(dir: string, home: string): Promise<string | undefined> {
  if (!path.isAbsolute(dir)) {
    return "dir must be an absolute path";
  }
  const resolved = path.resolve(dir);
  if (resolved === "/" || resolved === path.resolve(home)) {
    return "dir must be a folder of its own, not / or the home directory";
  }
  try {
    const info = await lstat(resolved);
    if (info.isSymbolicLink()) {
      return `${dir} is a symlink; give the folder itself`;
    }
    if (!info.isDirectory()) {
      return `${dir} is not a folder`;
    }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? `${dir} does not exist`
      : `${dir} can't be read: ${(error as Error).message}`;
  }
  return undefined;
}

async function walk(dir: string): Promise<Entry[] | string> {
  const entries: Entry[] = [];
  const visit = async (rel: string, depth: number): Promise<string | undefined> => {
    const items = await readdir(path.join(dir, rel), { withFileTypes: true });
    for (const item of items) {
      // Dot folders (.git, .cache) are never part of an app; dotfiles are recorded to be skipped.
      const childRel = rel === "" ? item.name : `${rel}/${item.name}`;
      if (item.isDirectory()) {
        if (item.name.startsWith(".") || item.name === "node_modules" || depth >= MAX_APP_DEPTH) {
          continue;
        }
        const why = await visit(childRel, depth + 1);
        if (why !== undefined) {
          return why;
        }
        continue;
      }
      if (entries.length >= MAX_WALK_ENTRIES) {
        return `the folder has more than ${MAX_WALK_ENTRIES} files; give an app folder of its own`;
      }
      if (item.isSymbolicLink()) {
        entries.push({ rel: childRel, kind: "symlink", size: 0 });
      } else if (item.isFile()) {
        const info = await lstat(path.join(dir, childRel));
        entries.push({ rel: childRel, kind: "file", size: info.size });
      } else {
        entries.push({ rel: childRel, kind: "other", size: 0 });
      }
    }
    return undefined;
  };
  const why = await visit("", 1);
  return why ?? entries;
}

export interface Selection {
  files: { rel: string; size: number }[];
  skipped: string[];
  errors: string[];
}

/**
 * Picks the files of an app: the manifest's patterns (every match must be a
 * plain, allowed file), or every allowed file (others skipped and listed).
 * `provided` are files supplied from elsewhere (a permanent app's `files:`
 * in the config), by name and size: they are always among the app's files,
 * in place of the folder's file of that name, and count toward the limits.
 */
export async function selectFiles(
  dir: string,
  spec: AppSpec,
  limits: { maxBytes: number; provided?: Record<string, number> },
): Promise<Selection> {
  const walked = await walk(dir);
  if (typeof walked === "string") {
    return { files: [], skipped: [], errors: [walked] };
  }
  const errors: string[] = [];
  const skipped: string[] = [];
  const chosen = new Map<string, number>();
  const provided = Object.entries(limits.provided ?? {});
  if (spec.files === undefined) {
    for (const entry of walked) {
      if (entry.rel === MANIFEST_FILE) {
        continue;
      }
      if (entry.kind !== "file") {
        skipped.push(`${entry.rel} (${entry.kind === "symlink" ? "symlink" : "not a file"})`);
        continue;
      }
      const why = checkFilePath(entry.rel);
      if (why !== undefined) {
        skipped.push(`${entry.rel} (${why.includes("extension") ? "extension" : "name"})`);
        continue;
      }
      chosen.set(entry.rel, entry.size);
    }
  } else {
    // Server code's files are published too (never served): code routes' `run` files and
    // `server-files`, besides what `files` lists.
    const runs = Object.values(spec.routes).flatMap((route) =>
      route.handler.type === "code" ? [route.handler.run] : [],
    );
    const listed = [
      ...spec.files.map((pattern) => ({ pattern, field: "files" })),
      ...(spec.serverFiles ?? []).map((pattern) => ({ pattern, field: "server-files" })),
      // A missing run file is reported with its route, below.
      ...runs.map((pattern) => ({ pattern, field: undefined })),
    ];
    for (const { pattern, field } of listed) {
      const matches = walked.filter(
        (entry) =>
          matchesPattern(pattern, entry.rel) && !provided.some(([name]) => name === entry.rel),
      );
      if (
        matches.length === 0 &&
        field !== undefined &&
        !provided.some(([name]) => matchesPattern(pattern, name))
      ) {
        errors.push(`${field}: ${JSON.stringify(pattern)} matches no file`);
      }
      for (const entry of matches) {
        if (entry.kind === "symlink") {
          errors.push(`${entry.rel} is a symlink; symlinks are never followed`);
          continue;
        }
        if (entry.kind !== "file" || entry.rel === MANIFEST_FILE) {
          errors.push(`${entry.rel} can't be served`);
          continue;
        }
        const why = checkFilePath(entry.rel);
        if (why !== undefined) {
          errors.push(why);
          continue;
        }
        chosen.set(entry.rel, entry.size);
      }
    }
  }
  for (const [name, size] of provided) {
    chosen.set(name, size);
  }
  if (!chosen.has(spec.entry)) {
    errors.push(`the entry ${spec.entry} is missing (or not among the app's files)`);
  }
  if (spec.files === undefined && spec.serverFiles !== undefined) {
    for (const pattern of spec.serverFiles) {
      if (![...chosen.keys()].some((file) => matchesPattern(pattern, file))) {
        errors.push(`server-files: ${JSON.stringify(pattern)} matches no file`);
      }
    }
  }
  for (const [name, route] of Object.entries(spec.routes)) {
    if (route.handler.type === "static-json" && !chosen.has(route.handler.file)) {
      errors.push(`routes.${name}: ${route.handler.file} is not among the app's files`);
    }
    if (route.handler.type === "static-json" && isServerFile(spec, route.handler.file)) {
      errors.push(`routes.${name}: ${route.handler.file} is a server file, never served`);
    }
    if (route.handler.type === "code" && !chosen.has(route.handler.run)) {
      errors.push(`routes.${name}: ${route.handler.run} is missing (or not among the app's files)`);
    }
    if (
      "instructionsFile" in route.handler &&
      route.handler.instructionsFile !== undefined &&
      !chosen.has(route.handler.instructionsFile)
    ) {
      errors.push(
        `routes.${name}: instructions-file ${route.handler.instructionsFile} is not among the app's files (a .txt file, say)`,
      );
    }
  }
  if (chosen.size > MAX_APP_FILES) {
    errors.push(`${chosen.size} files; an app may have at most ${MAX_APP_FILES}`);
  }
  const total = [...chosen.values()].reduce((sum, size) => sum + size, 0);
  if (total > limits.maxBytes) {
    errors.push(`the files hold ${total} bytes; an app may hold at most ${limits.maxBytes}`);
  }
  return {
    files: [...chosen]
      .map(([rel, size]) => ({ rel, size }))
      .sort((a, b) => (a.rel < b.rel ? -1 : 1)),
    skipped,
    errors,
  };
}

/**
 * Copies the selected files into `target` (a new folder), checking each is
 * still a plain file within the limit. Returns their sizes and hashes, or
 * the reason it failed (the partial copy is removed).
 */
export async function copyFiles(
  dir: string,
  files: { rel: string }[],
  target: string,
  maxBytes: number,
): Promise<{ files: Record<string, AppFile> } | { error: string }> {
  const out: Record<string, AppFile> = {};
  let total = 0;
  try {
    await mkdir(target, { recursive: true, mode: 0o700 });
    for (const { rel } of files) {
      const handle = await open(path.join(dir, rel), constants.O_RDONLY | constants.O_NOFOLLOW);
      let data: Buffer;
      try {
        const info = await handle.stat();
        if (!info.isFile()) {
          throw new Error(`${rel} is not a plain file`);
        }
        if (total + info.size > maxBytes) {
          throw new Error(`the files hold more than ${maxBytes} bytes`);
        }
        data = await handle.readFile();
      } finally {
        await handle.close();
      }
      total += data.length;
      if (total > maxBytes) {
        throw new Error(`the files hold more than ${maxBytes} bytes`);
      }
      const destination = path.join(target, rel);
      await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      const output = await open(destination, "wx", 0o600);
      try {
        await output.writeFile(data);
      } finally {
        await output.close();
      }
      out[rel] = { size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
    }
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    const code = (error as NodeJS.ErrnoException).code;
    return {
      error:
        code === "ELOOP"
          ? "a file became a symlink while publishing; publish again"
          : `copying the files failed: ${(error as Error).message}`,
    };
  }
  return { files: out };
}

/**
 * Writes files supplied as text (a permanent app's `files:`) into `target`,
 * a folder {@link copyFiles} made, and returns their sizes and hashes.
 */
export async function writeProvidedFiles(
  files: Record<string, string>,
  target: string,
): Promise<Record<string, AppFile>> {
  const out: Record<string, AppFile> = {};
  for (const [rel, text] of Object.entries(files)) {
    const data = Buffer.from(text, "utf8");
    const destination = path.join(target, rel);
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    const output = await open(destination, "wx", 0o600);
    try {
      await output.writeFile(data);
    } finally {
      await output.close();
    }
    out[rel] = { size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
  }
  return out;
}

/** A digest of a version: its files and the settings that change what is served. */
export function versionDigest(files: Record<string, AppFile>, spec: AppSpec): string {
  const { expiresAt: _expires, ...served } = spec;
  const hash = createHash("sha256");
  for (const rel of Object.keys(files).sort()) {
    hash.update(`${rel}\0${(files[rel] as AppFile).sha256}\n`);
  }
  hash.update(JSON.stringify(served));
  return hash.digest("hex");
}

/** A temporary folder name next to the versions, for a copy in progress. */
export function tempName(): string {
  return `.tmp-${randomBytes(6).toString("hex")}`;
}
