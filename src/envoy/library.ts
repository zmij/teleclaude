/**
 * The envoy's library, mtcute (`@mtcute/node`) with `better-sqlite3`, a native addon
 * (docs/design/user-login.md#the-library). esbuild can't bundle a native addon, and a release
 * ships bundles without `node_modules`, so the envoy's bundle leaves the library out and loads it
 * at run time: from the folder `teleclaude envoy install` installs it into, else (a checkout,
 * after `pnpm install`) from beside the bundle.
 *
 * The installed folder is the user's: `$XDG_DATA_HOME/teleclaude/envoy-library` (default
 * `~/.local/share/...`), made by `npm install` of the pinned versions below, which are the
 * repository's own (a test holds them to package.json). The envoy installs it by itself
 * ({@link libraryLoader}) when it can't load it, or when the folder holds other versions or a
 * native part built for another Node: after an upgrade of teleclaude or of Node.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { acquireLock, type LockOptions } from "../switchboard/lock.js";

/** The packages the envoy loads, pinned: those package.json pins. */
export const LIBRARY_PACKAGES: Readonly<Record<string, string>> = {
  "@mtcute/node": "0.32.9",
  "better-sqlite3": "12.11.1",
};

/** The folder `teleclaude envoy install` installs the library into. */
export function libraryDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const base = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  return path.join(base, "teleclaude", "envoy-library");
}

/** The library's module (types only: its code is loaded at run time). */
export type MtcuteModule = typeof import("@mtcute/node");

/** The library can't be loaded: `detail` says why, the message also what to do. */
export class LibraryLoadError extends Error {
  readonly detail: string;

  constructor(detail: string, installError?: string) {
    super(
      `the envoy's library (mtcute) can't be loaded${detail === "" ? "" : ` (${detail})`}${
        installError === undefined ? "" : `, and installing it failed (${installError})`
      }: run teleclaude envoy install`,
    );
    this.detail = detail;
  }
}

/**
 * Loads mtcute: from the installed folder when there is one, else from beside the bundle.
 * Rejects with a {@link LibraryLoadError} when it can't be loaded (not installed, or its native
 * part not built for this Node).
 */
export async function loadLibrary(
  dir = libraryDir(),
  beside: string = import.meta.url,
): Promise<MtcuteModule> {
  const errors: string[] = [];
  for (const base of [path.join(dir, "package.json"), beside]) {
    if (base !== beside && !existsSync(base)) {
      continue;
    }
    try {
      const require = createRequire(base);
      // The native part first (a database loads it, not the module): its failure names the
      // cause (a Node it wasn't built for).
      const Database = require("better-sqlite3") as new (file: string) => { close(): void };
      new Database(":memory:").close();
      return (await importPackage(base, "@mtcute/node")) as MtcuteModule;
    } catch (error) {
      errors.push((error as Error).message.split("\n")[0] ?? "");
    }
  }
  throw new LibraryLoadError(errors.join("; "));
}

/**
 * Imports a package's ES module as found from `base` (mtcute's CommonJS build is deprecated):
 * resolved as `require` would, then its package's `exports["."].import` entry.
 */
async function importPackage(base: string, name: string): Promise<unknown> {
  const require = createRequire(base);
  const resolved = require.resolve(name);
  for (let dir = path.dirname(resolved); ; dir = path.dirname(dir)) {
    const file = path.join(dir, "package.json");
    if (existsSync(file)) {
      const manifest = JSON.parse(await readFile(file, "utf8")) as {
        name?: string;
        exports?: Record<string, { import?: string | { default?: string } }>;
      };
      if (manifest.name === name) {
        const entry = manifest.exports?.["."]?.import;
        const module = typeof entry === "string" ? entry : entry?.default;
        return module === undefined
          ? require(name)
          : import(pathToFileURL(path.join(dir, module)).href);
      }
    }
    if (path.dirname(dir) === dir) {
      return require(name);
    }
  }
}

/** Runs a program with arguments (never a shell); its exit code. */
export type RunProgram = (file: string, args: string[], cwd: string) => Promise<number>;

const runProgram: RunProgram = (file, args, cwd) =>
  new Promise((resolve, reject) => {
    // Its output is the person's to see (npm's progress and a build's errors); the envoy's goes
    // to its log.
    const child = spawn(file, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });

/** npm, next to the running Node when it is there, else on the PATH. */
function npmPath(): string {
  const beside = path.join(path.dirname(process.execPath), "npm");
  return existsSync(beside) ? beside : "npm";
}

/** What the installed folder records of its install, beside its `package.json`. */
const MARKER = ".teleclaude-install.json";

interface InstallMarker {
  /** The Node ABI its native part was built for (`process.versions.modules`). */
  node: string;
  packages: Record<string, string>;
}

async function readMarker(dir: string): Promise<InstallMarker | undefined> {
  try {
    const marker = JSON.parse(await readFile(path.join(dir, MARKER), "utf8")) as unknown;
    if (
      typeof marker === "object" &&
      marker !== null &&
      typeof (marker as InstallMarker).node === "string"
    ) {
      return marker as InstallMarker;
    }
  } catch {
    // None (an install before they were recorded), or not readable: taken as unrecorded.
  }
  return undefined;
}

/** How often an install waiting for another one looks at its lock again. */
const LOCK_POLL_MS = 500;

export interface InstallOptions {
  dir?: string;
  run?: RunProgram;
  npm?: string;
  /** Loads the installed library, rejecting when it can't be: the check that ends the install. */
  load?: (dir: string) => Promise<unknown>;
  out(line: string): void;
  /** The running Node's ABI (tests). */
  node?: string;
  /** The lock's options (tests: whether its holder lives). */
  lock?: LockOptions;
  /** Waits before looking at another install's lock again (tests). */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Installs the pinned library into its folder (made mode 700): a `package.json` naming the
 * pinned versions, then `npm install`, which builds or fetches `better-sqlite3`'s native part
 * for this Node. Then it loads it, so a failure shows here and not at the first login, and
 * records the install (the versions and the Node's ABI) beside it.
 *
 * One install at a time: a lock file in the folder, held by a live process, is waited for. A
 * folder installed for another Node (or before installs were recorded) is installed afresh, as
 * `npm install` keeps a native part that is there.
 */
export async function installLibrary(options: InstallOptions = { out: () => {} }): Promise<void> {
  const dir = options.dir ?? libraryDir();
  const node = options.node ?? process.versions.modules;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lockFile = path.join(dir, ".install.lock");
  // Its holder is live while its process is: an install serves nothing to ask.
  const lockOptions: LockOptions = { isServing: async () => true, ...options.lock };
  let lock = await acquireLock(lockFile, lockOptions);
  if (lock === undefined) {
    options.out(`another install into ${dir} is under way: waiting for it`);
    const sleep =
      options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    while (lock === undefined) {
      await sleep(LOCK_POLL_MS);
      lock = await acquireLock(lockFile, lockOptions);
    }
  }
  try {
    const manifest = {
      name: "teleclaude-envoy-library",
      private: true,
      description: "The library of teleclaude's envoy; installed by teleclaude envoy install.",
      dependencies: LIBRARY_PACKAGES,
    };
    const file = path.join(dir, "package.json");
    const before = existsSync(file) ? await readFile(file, "utf8") : undefined;
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    if (before !== text) {
      await writeFile(file, text, { mode: 0o600 });
    }
    const modules = path.join(dir, "node_modules");
    if (existsSync(modules) && (await readMarker(dir))?.node !== node) {
      options.out(`${modules} may be built for another Node: installing it afresh`);
      await rm(path.join(dir, MARKER), { force: true });
      await rm(modules, { recursive: true, force: true });
    }
    options.out(
      `installing ${Object.entries(LIBRARY_PACKAGES)
        .map(([name, version]) => `${name}@${version}`)
        .join(", ")} into ${dir}`,
    );
    const npm = options.npm ?? npmPath();
    const code = await (options.run ?? runProgram)(
      npm,
      ["install", "--omit=dev", "--no-audit", "--no-fund"],
      dir,
    );
    if (code !== 0) {
      throw new Error(`npm install in ${dir} failed (exit ${code})`);
    }
    await (options.load ?? ((at) => loadLibrary(at, path.join(at, "package.json"))))(dir);
    const marker: InstallMarker = { node, packages: { ...LIBRARY_PACKAGES } };
    await writeFile(path.join(dir, MARKER), `${JSON.stringify(marker, null, 2)}\n`, {
      mode: 0o600,
    });
    options.out("the envoy's library is installed and loads");
  } finally {
    await lock.release();
  }
}

/** A package's version as installed in the folder; none when it isn't. */
async function installedVersion(dir: string, name: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(
      await readFile(path.join(dir, "node_modules", name, "package.json"), "utf8"),
    ) as { version?: unknown };
    return typeof manifest.version === "string" ? manifest.version : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Loads `better-sqlite3`'s native part from the folder in a Node of its own, so a part built for
 * another Node is found without loading it here (a native module, once loaded, stays: one
 * installed afresh would not be loaded again). Its exit code.
 */
function probeNative(dir: string, run: RunProgram): Promise<number> {
  return run(
    process.execPath,
    [
      "-e",
      'const D = require("node:module").createRequire(process.argv[1])("better-sqlite3"); new D(":memory:").close();',
      path.join(dir, "package.json"),
    ],
    dir,
  );
}

/**
 * Why the installed folder doesn't do for this envoy: other versions than the pinned ones, a
 * native part built for another Node (as recorded, or as it fails to load). None when it does,
 * or when there is no installed folder (a checkout loads the library from beside its bundle).
 */
export async function libraryMismatch(
  dir = libraryDir(),
  options: { node?: string; run?: RunProgram } = {},
): Promise<string | undefined> {
  if (!existsSync(path.join(dir, "package.json"))) {
    return undefined;
  }
  for (const [name, pinned] of Object.entries(LIBRARY_PACKAGES)) {
    const version = await installedVersion(dir, name);
    if (version !== pinned) {
      return version === undefined
        ? `${name} isn't installed in ${dir}`
        : `${dir} holds ${name} ${version}, not ${pinned}`;
    }
  }
  const node = options.node ?? process.versions.modules;
  const marker = await readMarker(dir);
  if (marker !== undefined && marker.node !== node) {
    return `${dir} was installed for another Node (ABI ${marker.node}, this one's ${node})`;
  }
  if ((await probeNative(dir, options.run ?? runProgram)) !== 0) {
    return `better-sqlite3's native part in ${dir} doesn't load under this Node`;
  }
  return undefined;
}

export interface LibraryLoaderDeps {
  /** Loads the library (rejecting with a {@link LibraryLoadError} when it can't). */
  load(): Promise<MtcuteModule>;
  /** Why the installed folder doesn't do; none when it does, or there is none. */
  mismatch(): Promise<string | undefined>;
  /** Installs the library (rejecting with why it couldn't). */
  install(): Promise<void>;
  log(line: string): void;
}

/** The loader's dependencies as they are: the user's folder, npm, the envoy's log. */
export function diskLibraryLoaderDeps(
  log: (line: string) => void,
  dir = libraryDir(),
): LibraryLoaderDeps {
  return {
    load: () => loadLibrary(dir),
    mismatch: () => libraryMismatch(dir),
    install: () =>
      installLibrary({
        dir,
        out: log,
        // Checked in a Node of its own: the envoy loads it once, after the install.
        load: async (at) => {
          if ((await probeNative(at, runProgram)) !== 0) {
            throw new Error("better-sqlite3's native part doesn't load under this Node");
          }
        },
      }),
    log,
  };
}

/**
 * The envoy's loader of its library: it installs the library by itself, once per start of the
 * envoy, when the installed folder doesn't do (other versions, another Node) or when the library
 * can't be loaded, then loads it. An install that failed isn't tried again until the envoy
 * starts again (a new version or a new Node starts a new envoy); its error goes with each later
 * failure to load, which still loads again each time, so a `teleclaude envoy install` by hand
 * counts.
 */
export function libraryLoader(deps: LibraryLoaderDeps): () => Promise<MtcuteModule> {
  let attempted = false;
  let installError: string | undefined;
  const attempt = async (reason: string): Promise<void> => {
    attempted = true;
    deps.log(`installing the envoy's library by itself: ${reason}`);
    try {
      await deps.install();
      deps.log("installed the envoy's library");
    } catch (error) {
      installError = (error as Error).message;
      deps.log(`installing the envoy's library failed: ${installError}`);
    }
  };
  const failure = (error: unknown): Error =>
    error instanceof LibraryLoadError && installError !== undefined
      ? new LibraryLoadError(error.detail, installError)
      : (error as Error);
  return async () => {
    if (!attempted) {
      const mismatch = await deps.mismatch().catch((error: unknown) => {
        deps.log(`checking the envoy's library failed: ${(error as Error).message}`);
        return undefined;
      });
      if (mismatch !== undefined) {
        await attempt(mismatch);
      }
    }
    try {
      return await deps.load();
    } catch (error) {
      if (attempted) {
        throw failure(error);
      }
      await attempt(error instanceof LibraryLoadError ? error.detail : (error as Error).message);
    }
    try {
      return await deps.load();
    } catch (error) {
      throw failure(error);
    }
  };
}
