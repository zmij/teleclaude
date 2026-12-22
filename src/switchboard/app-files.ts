import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { checkAppId } from "../shared/apps.js";
import { sniff } from "./image.js";

/**
 * Model files for apps (docs/design/model-tools.md#results-for-apps-files-and-retention): what a
 * model tool made for a Mini App, written by the switchboard into a folder of the app's own under
 * the bot's state (`apps-files/<app id>/<result id>/`, 0700, files 0600), never inside the app's
 * published folder. Served at `<mount>_tc/files/<result id>/<n>.<ext>` under the app's own access
 * rules. Each result is kept for the `keep` its call gave, recorded in the bot's store, and swept
 * once that runs out; a result kept `forever` stays until it is deleted or its app is forgotten.
 */

/**
 * Schema 71: the results kept for apps: the app, the result's random id, when it was written,
 * when it goes (null: kept until deleted), and its files (JSON: name, MIME type, size in pixels).
 */
export const APP_FILES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_files (
    app_id     TEXT    NOT NULL,
    result_id  TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    files      TEXT    NOT NULL,
    PRIMARY KEY (app_id, result_id)
  );
  CREATE INDEX IF NOT EXISTS app_files_expiry ON app_files (expires_at);
`;

/** A file of a result. */
export interface AppFile {
  /** Its name in the result's folder and its URL: `<n>.<ext>`. */
  name: string;
  mime: string;
  width?: number;
  height?: number;
}

/** A result kept for an app. */
export interface AppResult {
  appId: string;
  id: string;
  createdAt: number;
  /** When it goes (ms since epoch); absent: kept until deleted. */
  expiresAt?: number;
  files: AppFile[];
}

const RESULT_ID = /^[A-Za-z0-9_-]{16,64}$/;
const FILE_NAME = /^[1-9][0-9]{0,2}\.(png|jpg|webp|gif|bin)$/;

function extensionOf(mime: string): string {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return "bin";
  }
}

export class AppFileStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  add(result: AppResult): void {
    this.#db
      .prepare(
        "INSERT INTO app_files (app_id, result_id, created_at, expires_at, files) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        result.appId,
        result.id,
        result.createdAt,
        result.expiresAt ?? null,
        JSON.stringify(result.files),
      );
  }

  get(appId: string, id: string): AppResult | undefined {
    const row = this.#db
      .prepare(
        "SELECT created_at, expires_at, files FROM app_files WHERE app_id = ? AND result_id = ?",
      )
      .get(appId, id) as
      | { created_at: number; expires_at: number | null; files: string }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    let files: AppFile[] = [];
    try {
      files = JSON.parse(row.files) as AppFile[];
    } catch {
      files = [];
    }
    return {
      appId,
      id,
      createdAt: row.created_at,
      ...(row.expires_at !== null && { expiresAt: row.expires_at }),
      files,
    };
  }

  remove(appId: string, id: string): void {
    this.#db.prepare("DELETE FROM app_files WHERE app_id = ? AND result_id = ?").run(appId, id);
  }

  /** The results whose keep ran out by `now`. */
  expired(now: number): { appId: string; id: string }[] {
    return (
      this.#db
        .prepare(
          "SELECT app_id, result_id FROM app_files WHERE expires_at IS NOT NULL AND expires_at <= ?",
        )
        .all(now) as { app_id: string; result_id: string }[]
    ).map((row) => ({ appId: row.app_id, id: row.result_id }));
  }

  /** The apps that have results. */
  apps(): string[] {
    return (
      this.#db.prepare("SELECT DISTINCT app_id FROM app_files").all() as { app_id: string }[]
    ).map((row) => row.app_id);
  }

  removeApp(appId: string): void {
    this.#db.prepare("DELETE FROM app_files WHERE app_id = ?").run(appId);
  }
}

/** An image to keep for an app. */
export interface AppFileInput {
  bytes: Uint8Array;
  mime: string;
}

/** The app files of one bot: written, read back, served and swept. */
export class AppFiles {
  readonly #store: AppFileStore;
  readonly #dir: string;
  readonly #now: () => number;

  /** `dir`: the bot's `apps-files` folder. */
  constructor(store: AppFileStore, dir: string, now: () => number = Date.now) {
    this.#store = store;
    this.#dir = dir;
    this.#now = now;
  }

  #folder(appId: string, id?: string): string {
    const why = checkAppId(appId);
    if (why !== undefined) {
      throw new Error(why);
    }
    return id === undefined ? path.join(this.#dir, appId) : path.join(this.#dir, appId, id);
  }

  /** Writes a result's files and records how long it is kept (`keepMs`; none: until deleted). */
  async write(
    appId: string,
    images: readonly AppFileInput[],
    keepMs: number | undefined,
  ): Promise<AppResult> {
    const id = randomBytes(18).toString("base64url");
    const folder = this.#folder(appId, id);
    await mkdir(this.#folder(appId), { recursive: true, mode: 0o700 });
    await mkdir(folder, { mode: 0o700 });
    const files: AppFile[] = [];
    try {
      for (const [index, image] of images.entries()) {
        const name = `${index + 1}.${extensionOf(image.mime)}`;
        await writeFile(path.join(folder, name), image.bytes, { flag: "wx", mode: 0o600 });
        const header = sniff(image.bytes);
        files.push({
          name,
          mime: image.mime,
          ...(header !== undefined && { width: header.width, height: header.height }),
        });
      }
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
    const createdAt = this.#now();
    const result: AppResult = {
      appId,
      id,
      createdAt,
      ...(keepMs !== undefined && { expiresAt: createdAt + keepMs }),
      files,
    };
    this.#store.add(result);
    return result;
  }

  /** A result that is still kept; undefined when unknown or its keep ran out. */
  get(appId: string, id: string): AppResult | undefined {
    if (!RESULT_ID.test(id)) {
      return undefined;
    }
    const result = this.#store.get(appId, id);
    if (
      result === undefined ||
      (result.expiresAt !== undefined && result.expiresAt <= this.#now())
    ) {
      return undefined;
    }
    return result;
  }

  /** A kept result's file, for serving: its path and type; undefined when not there. */
  file(appId: string, id: string, name: string): { path: string; mime: string } | undefined {
    if (!FILE_NAME.test(name)) {
      return undefined;
    }
    const file = this.get(appId, id)?.files.find((known) => known.name === name);
    return file === undefined
      ? undefined
      : { path: path.join(this.#folder(appId, id), file.name), mime: file.mime };
  }

  /**
   * A kept result's file by its 0-based index (as `read` takes it), for sending it: its path,
   * which never leaves the switchboard. Undefined when unknown, no longer kept, or out of range.
   */
  pathOf(appId: string, id: string, index: number): string | undefined {
    const file = Number.isSafeInteger(index) ? this.get(appId, id)?.files[index] : undefined;
    return file === undefined ? undefined : path.join(this.#folder(appId, id), file.name);
  }

  /** A kept result's file's bytes (an earlier result as a new call's input). */
  async read(appId: string, id: string, index: number): Promise<AppFileInput | undefined> {
    const result = this.get(appId, id);
    const file = result?.files[index];
    if (file === undefined) {
      return undefined;
    }
    return {
      bytes: await readFile(path.join(this.#folder(appId, id), file.name)),
      mime: file.mime,
    };
  }

  /** Deletes a result now. */
  async delete(appId: string, id: string): Promise<boolean> {
    if (!RESULT_ID.test(id) || this.#store.get(appId, id) === undefined) {
      return false;
    }
    this.#store.remove(appId, id);
    await rm(this.#folder(appId, id), { recursive: true, force: true });
    return true;
  }

  /** Deletes every result of an app (it was forgotten). */
  async deleteApp(appId: string): Promise<void> {
    this.#store.removeApp(appId);
    await rm(this.#folder(appId), { recursive: true, force: true });
  }

  /** Deletes the results whose keep ran out, and those of apps no longer known; returns how many results went. */
  async sweep(known: (appId: string) => boolean): Promise<number> {
    let removed = 0;
    for (const { appId, id } of this.#store.expired(this.#now())) {
      this.#store.remove(appId, id);
      await rm(this.#folder(appId, id), { recursive: true, force: true });
      removed += 1;
    }
    for (const appId of this.#store.apps()) {
      if (!known(appId)) {
        await this.deleteApp(appId);
      }
    }
    return removed;
  }
}
