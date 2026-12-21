/**
 * New releases for a runner installed on its own (the installation script's
 * `$TELECLAUDE_HOME/releases/<version>` and its `current` link, not Claude Code's plugin;
 * docs/design/harness-adapters.md#installation). The runner follows `current` as a plugin's
 * runner follows the plugin (upgrade.ts); with the bot's `runner.updates: ask` or `auto` it also
 * looks for a newer release now and then, and asks the owner or installs it, as the script does:
 * the archive checked against its SHA-256, unpacked beside the others, `current` moved to it, the
 * two releases before kept.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readlinkSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { ReleaseMode } from "../shared/config.js";
import type { AskButton } from "./asks.js";

/** How often a runner looks for a newer release (`ask`, `auto`). */
export const RELEASE_CHECK_MS = 6 * 3_600_000;

/** Where releases are published. */
export const RELEASES_URL = "https://github.com/zmij/teleclaude/releases";

/** The installation's folder: `$TELECLAUDE_HOME`, else `~/.local/share/teleclaude`. */
export function installHome(home: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.TELECLAUDE_HOME || path.join(home, ".local", "share", "teleclaude");
}

/** The release a runner runs from, when it is one of the installation's (`releases/<version>`). */
export function ownRelease(ownRoot: string, installation: string): string | undefined {
  const releases = path.join(path.resolve(installation), "releases");
  const root = path.resolve(ownRoot);
  return path.dirname(root) === releases ? path.basename(root) : undefined;
}

/** What the runner needs to read the installation. */
export interface ReleaseFiles {
  /** A link's target as written; undefined when it isn't a link. */
  readLink(file: string): string | undefined;
  exists(file: string): boolean;
}

/**
 * The release `current` points at, when it isn't the one this runner runs from and holds the
 * runner: the folder to restart on. Undefined for a runner that isn't the installation's.
 */
export function currentTarget(
  ownRoot: string,
  installation: string,
  files: ReleaseFiles,
): string | undefined {
  if (ownRelease(ownRoot, installation) === undefined) {
    return undefined;
  }
  const link = files.readLink(path.join(installation, "current"));
  if (link === undefined) {
    return undefined;
  }
  const target = path.resolve(installation, link);
  if (
    target === path.resolve(ownRoot) ||
    !files.exists(path.join(target, "dist", "teleclaude.mjs"))
  ) {
    return undefined;
  }
  return target;
}

/** A version's numbers (`1.2.3`, a leading `v` allowed); undefined for anything else. */
function numbers(version: string): number[] | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  return match === null ? undefined : match.slice(1).map(Number);
}

/** Whether `candidate` is a newer version than `current` (both `x.y.z`). */
export function newer(candidate: string, current: string): boolean {
  const a = numbers(candidate);
  const b = numbers(current);
  if (a === undefined || b === undefined) {
    return false;
  }
  for (let index = 0; index < 3; index++) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) {
      return diff > 0;
    }
  }
  return false;
}

/** The latest release's version, from where `releases/latest` redirects (`…/tag/v1.2.3`). */
export function latestOf(location: string | null): string | undefined {
  const match = /\/tag\/v?(\d+\.\d+\.\d+)$/.exec(location ?? "");
  return match?.[1];
}

/** The SHA-256 a `.sha256` file names (its first word). */
export function checksumOf(text: string): string | undefined {
  const word = text.trim().split(/\s+/)[0] ?? "";
  return /^[0-9a-f]{64}$/i.test(word) ? word.toLowerCase() : undefined;
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** What installing a release needs: the network, the files, `tar`. */
export interface InstallDeps {
  /** The bytes at a URL; rejects on an HTTP error. */
  download(url: string): Promise<Uint8Array>;
  /** A new empty folder in the installation for the work (so moving out of it is a rename). */
  workDir(installation: string): Promise<string>;
  writeFile(file: string, bytes: Uint8Array): Promise<void>;
  readFile(file: string): Promise<string | undefined>;
  /** `tar -xzf archive -C dir`. */
  untar(archive: string, dir: string): Promise<void>;
  exists(file: string): boolean;
  mkdir(dir: string): Promise<void>;
  /** Replaces `to` (removing what was there) with `from`, its time now. */
  replace(from: string, to: string): Promise<void>;
  /** Points `link` at `target` (relative), replacing the link, never following it. */
  link(target: string, link: string): Promise<void>;
  /** The releases' folders, newest first (by their time). */
  releases(dir: string): Promise<string[]>;
  remove(dir: string): Promise<void>;
  /**
   * Takes the installation's lock, so two runners don't install at once: its release, or
   * undefined while another process holds it.
   */
  lock(installation: string): Promise<(() => Promise<void>) | undefined>;
}

/**
 * Installs release `version` as the installation script does: the archive downloaded and
 * checked against its SHA-256, unpacked into `releases/<version>`, `current` moved to it, the two
 * releases before kept. Its version is what the archive says. Rejects, changing nothing, when the
 * download or its check fails.
 */
export async function installRelease(
  version: string,
  installation: string,
  deps: InstallDeps,
): Promise<string> {
  const base = `${RELEASES_URL}/download/v${version}`;
  const unlock = await deps.lock(installation);
  if (unlock === undefined) {
    throw new Error("another runner is installing a release now");
  }
  let work: string | undefined;
  try {
    work = await deps.workDir(installation);
    const archive = await deps.download(`${base}/teleclaude.tar.gz`);
    const expected = checksumOf(
      new TextDecoder().decode(await deps.download(`${base}/teleclaude.tar.gz.sha256`)),
    );
    if (expected === undefined || sha256(archive) !== expected) {
      throw new Error("the download doesn't match its checksum; nothing was installed");
    }
    const file = path.join(work, "teleclaude.tar.gz");
    await deps.writeFile(file, archive);
    const unpacked = path.join(work, "release");
    await deps.mkdir(unpacked);
    await deps.untar(file, unpacked);
    if (!deps.exists(path.join(unpacked, "dist", "teleclaude.mjs"))) {
      throw new Error("the release holds no dist/teleclaude.mjs");
    }
    const manifest = await deps.readFile(path.join(unpacked, ".claude-plugin", "plugin.json"));
    const named = (JSON.parse(manifest ?? "{}") as { version?: unknown }).version;
    if (typeof named !== "string" || numbers(named) === undefined) {
      throw new Error("the release names no version");
    }
    const releases = path.join(installation, "releases");
    await deps.mkdir(releases);
    const target = path.join(releases, named);
    await deps.replace(unpacked, target);
    await deps.link(path.join("releases", named), path.join(installation, "current"));
    // The two releases before this one stay, for a running service to finish on.
    for (const old of (await deps.releases(releases)).filter((each) => each !== named).slice(2)) {
      await deps.remove(path.join(releases, old));
    }
    return named;
  } finally {
    if (work !== undefined) {
      await deps.remove(work);
    }
    await unlock();
  }
}

/** The press labels of the runner's release messages. */
const PRESS = /^release:(\d+\.\d+\.\d+):(install)$/;

export interface ReleaseWatchDeps {
  mode: ReleaseMode;
  /** The version this runner runs. */
  version: string;
  /** The latest release's version; undefined when it can't be told. */
  latest(): Promise<string | undefined>;
  /** Installs a release (moving `current`); its version. */
  install(version: string): Promise<string>;
  /** Whether this runner (or another) already offered `version`: offered once per version. */
  offered(version: string): Promise<boolean>;
  /** Says to the owner, in the runner's own chat. */
  send(text: string, options: { silent?: boolean; buttons?: AskButton[][] }): Promise<unknown>;
  /** A release installed: the runner restarts on it once its sessions are idle. */
  installed(): void;
  log(line: string): void;
}

/**
 * Looks for a newer release (`runner.updates: ask` or `auto`): `ask` offers it to the owner with
 * an Install button, once per version; `auto` installs it. Either way the runner then restarts on
 * it between turns, as on a plugin update.
 */
export class ReleaseWatch {
  readonly #deps: ReleaseWatchDeps;
  #busy = false;

  constructor(deps: ReleaseWatchDeps) {
    this.#deps = deps;
  }

  /** Whether a press is one of these messages' (handled, then). */
  onPress(label: string): boolean {
    const match = PRESS.exec(label);
    if (match?.[1] === undefined) {
      return false;
    }
    void this.#install(match[1]);
    return true;
  }

  /** Looks for a newer release; never throws. */
  async check(): Promise<void> {
    if (this.#deps.mode === "manual" || this.#busy) {
      return;
    }
    let latest: string | undefined;
    try {
      latest = await this.#deps.latest();
    } catch (error) {
      this.#deps.log(`looking for a new release failed: ${(error as Error).message}`);
      return;
    }
    if (latest === undefined || !newer(latest, this.#deps.version)) {
      return;
    }
    if (this.#deps.mode === "auto") {
      this.#deps.log(`release ${latest} is out: installing it`);
      await this.#install(latest);
      return;
    }
    if (await this.#deps.offered(latest)) {
      return;
    }
    this.#deps.log(`release ${latest} is out: asking the owner`);
    await this.#deps.send(
      `⬆️ teleclaude ${latest} is out (this runner runs ${this.#deps.version}). Install it? The runner restarts on it once its sessions are idle.`,
      {
        silent: true,
        buttons: [[{ text: `Install ${latest}`, label: `release:${latest}:install` }]],
      },
    );
  }

  async #install(version: string): Promise<void> {
    if (this.#busy) {
      return;
    }
    this.#busy = true;
    try {
      const installed = await this.#deps.install(version);
      this.#deps.log(`installed release ${installed}`);
      await this.#deps.send(
        `⬆️ Installed teleclaude ${installed}: the runner restarts on it once its sessions are idle.`,
        { silent: true },
      );
      this.#deps.installed();
    } catch (error) {
      const why = (error as Error).message;
      this.#deps.log(`installing release ${version} failed: ${why}`);
      await this.#deps.send(`⚠️ Installing teleclaude ${version} failed: ${why}.`, {
        silent: true,
      });
    } finally {
      this.#busy = false;
    }
  }
}

/** The latest release's version, from where GitHub's `releases/latest` redirects. */
export async function fetchLatest(fetcher: typeof fetch = fetch): Promise<string | undefined> {
  const response = await fetcher(`${RELEASES_URL}/latest`, { redirect: "manual" });
  return latestOf(response.headers.get("location"));
}

/** The installation's files as they are on disk. */
export const diskReleaseFiles: ReleaseFiles = {
  readLink: (file) => {
    try {
      return readlinkSync(file);
    } catch {
      return undefined;
    }
  },
  exists: (file) => existsSync(file),
};

const run = promisify(execFile);

/** Whether a process runs (the holder of a lock). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Installing on this machine, downloading with `fetcher` (the runner's traces its requests). */
export function installDepsWith(fetcher: typeof fetch): InstallDeps {
  return { ...diskInstallParts, download: (url) => download(url, fetcher) };
}

async function download(url: string, fetcher: typeof fetch): Promise<Uint8Array> {
  const response = await fetcher(url);
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

const diskInstallParts: Omit<InstallDeps, "download"> = {
  workDir: (installation) => mkdtemp(path.join(installation, ".install-")),
  writeFile: (file, bytes) => writeFile(file, bytes),
  readFile: (file) => readFile(file, "utf8").catch(() => undefined),
  untar: async (archive, dir) => {
    await run("tar", ["-xzf", archive, "-C", dir]);
  },
  exists: (file) => existsSync(file),
  mkdir: async (dir) => {
    await mkdir(dir, { recursive: true });
  },
  replace: async (from, to) => {
    await rm(to, { recursive: true, force: true });
    await rename(from, to);
    // Its time is the install's, not the archive's: the releases before are told by it.
    const now = new Date();
    await utimes(to, now, now);
  },
  link: async (target, link) => {
    const staged = `${link}.new`;
    await rm(staged, { force: true });
    await symlink(target, staged);
    // A rename over the old link replaces it, never following it.
    await rename(staged, link);
  },
  releases: async (dir) => {
    const names = await readdir(dir).catch(() => [] as string[]);
    const times = await Promise.all(
      names.map(async (name) => ({
        name,
        at: (await stat(path.join(dir, name)).catch(() => undefined))?.mtimeMs ?? 0,
      })),
    );
    return times.sort((a, b) => b.at - a.at).map((each) => each.name);
  },
  remove: (dir) => rm(dir, { recursive: true, force: true }),
  lock: async (installation) => {
    const file = path.join(installation, "install.lock");
    await mkdir(installation, { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await writeFile(file, String(process.pid), { flag: "wx" });
        return () => rm(file, { force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }
        const holder = Number((await readFile(file, "utf8").catch(() => "")).trim());
        if (Number.isSafeInteger(holder) && holder > 0 && alive(holder)) {
          return undefined;
        }
        // Its holder is gone: the lock is stale.
        await rm(file, { force: true });
      }
    }
    return undefined;
  },
};

/** Installing on this machine: fetch, the files, `tar`. */
export const diskInstallDeps: InstallDeps = installDepsWith((input, init) => fetch(input, init));

/**
 * Whether `version` was offered to the owner already, by this runner or another of the
 * installation's: noted in `offered` beside the releases, so it is offered once.
 */
export async function offeredOnce(installation: string, version: string): Promise<boolean> {
  const file = path.join(installation, "offered");
  const before = (await readFile(file, "utf8").catch(() => "")).trim();
  if (before === version) {
    return true;
  }
  await mkdir(installation, { recursive: true });
  await writeFile(file, `${version}\n`);
  return false;
}
