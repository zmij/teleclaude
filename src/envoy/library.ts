/**
 * The envoy's library, mtcute (`@mtcute/node`) with `better-sqlite3`, a native addon
 * (docs/design/user-login.md#the-library). esbuild can't bundle a native addon, and a release
 * ships bundles without `node_modules`, so the envoy's bundle leaves the library out and loads it
 * at run time: from the folder `teleclaude envoy install` installs it into, else (a checkout,
 * after `pnpm install`) from beside the bundle.
 *
 * The installed folder is the user's: `$XDG_DATA_HOME/teleclaude/envoy-library` (default
 * `~/.local/share/...`), made by `npm install` of the pinned versions below, which are the
 * repository's own (a test holds them to package.json).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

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

/**
 * Loads mtcute: from the installed folder when it has the pinned version, else from beside the
 * bundle. Rejects with what to do when it can't be loaded (not installed, or its native part
 * not built for this Node).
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
      // The native part first: its failure names the cause (a Node it wasn't built for).
      require("better-sqlite3");
      return (await importPackage(base, "@mtcute/node")) as MtcuteModule;
    } catch (error) {
      errors.push((error as Error).message.split("\n")[0] ?? "");
    }
  }
  throw new Error(
    `the envoy's library (mtcute) can't be loaded${errors.length === 0 ? "" : ` (${errors.join("; ")})`}: run teleclaude envoy install`,
  );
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
    // Its output is the person's to see: npm's progress and a build's errors.
    const child = spawn(file, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });

/** npm, next to the running Node when it is there, else on the PATH. */
function npmPath(): string {
  const beside = path.join(path.dirname(process.execPath), "npm");
  return existsSync(beside) ? beside : "npm";
}

/**
 * Installs the pinned library into its folder (made mode 700): a `package.json` naming the
 * pinned versions, then `npm install`, which builds or fetches `better-sqlite3`'s native part
 * for this Node. Then it loads it, so a failure shows here and not at the first login.
 */
export async function installLibrary(
  options: {
    dir?: string;
    run?: RunProgram;
    npm?: string;
    load?: (dir: string) => Promise<unknown>;
    out(line: string): void;
  } = { out: () => {} },
): Promise<void> {
  const dir = options.dir ?? libraryDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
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
  options.out("the envoy's library is installed and loads");
}
