/**
 * `/teleclaude install-cli`: a `teleclaude` launcher in ~/.local/bin, written
 * only on request (and by the installation script, scripts/install.sh). It never
 * points at a version's folder (updates replace those): each run asks Claude
 * Code's list of installed plugins where teleclaude is now, and runs that
 * version's dist/teleclaude.mjs; without the plugin, the installation script's
 * current version (`TELECLAUDE_HOME`, ~/.local/share/teleclaude, `current`).
 */
import {
  access,
  chmod,
  constants,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

/** The line that marks a file as ours: only such a file is replaced or removed. */
export const LAUNCHER_MARKER = "# teleclaude launcher, written by /teleclaude install-cli";

/**
 * Prints the folder of the installed teleclaude plugin, read from Claude
 * Code's installed_plugins.json (under CLAUDE_CONFIG_DIR or ~/.claude); a user
 * install wins over a project one. Without one, the installation script's
 * current version. CommonJS for `node -e`, and no single
 * quotes, as the launcher quotes it in single quotes.
 */
export const RESOLVER = [
  'const fs = require("fs"), p = require("path"), os = require("os");',
  'const dir = process.env.CLAUDE_CONFIG_DIR || p.join(os.homedir(), ".claude");',
  "let found;",
  "try {",
  '  const list = JSON.parse(fs.readFileSync(p.join(dir, "plugins", "installed_plugins.json"), "utf8"));',
  "  for (const [key, value] of Object.entries(list.plugins || {})) {",
  '    if (!key.startsWith("teleclaude@")) continue;',
  "    for (const entry of [].concat(value)) {",
  "      const root = entry && entry.installPath;",
  '      if (typeof root !== "string" || !fs.existsSync(p.join(root, "dist", "teleclaude.mjs"))) continue;',
  '      if (found === undefined || entry.scope === "user") found = root;',
  "    }",
  "  }",
  "} catch {}",
  // Without the plugin: the installation script's current version.
  'const home = process.env.TELECLAUDE_HOME || p.join(os.homedir(), ".local", "share", "teleclaude");',
  'if (found === undefined && fs.existsSync(p.join(home, "current", "dist", "teleclaude.mjs"))) found = p.join(home, "current");',
  "if (found === undefined) {",
  '  console.error("teleclaude: no teleclaude installed with the teleclaude executable (looked in " + p.join(dir, "plugins", "installed_plugins.json") + " and " + p.join(home, "current") + ")");',
  "  process.exit(1);",
  "}",
  "console.log(found);",
].join("\n");

/** The launcher's text, with the node it was installed with first and node on PATH as a fallback. */
export function launcherScript(nodePath: string): string {
  if (RESOLVER.includes("'")) {
    throw new Error("the resolver must not contain single quotes");
  }
  return [
    "#!/bin/sh",
    LAUNCHER_MARKER,
    "# (/teleclaude install-cli remove deletes it). Runs the teleclaude executable of the",
    "# plugin version Claude Code has installed now, else of the installation script's.",
    `node=${shellQuote(nodePath)}`,
    '[ -x "$node" ] || node="$(command -v node)" || {',
    '  echo "teleclaude: node not found; install Node.js 24 or run /teleclaude install-cli again" >&2',
    "  exit 127",
    "}",
    `root="$("$node" -e '${RESOLVER}')" || exit 1`,
    'exec "$node" "$root/dist/teleclaude.mjs" "$@"',
    "",
  ].join("\n");
}

/**
 * Folders that live only as long as a login, a shell or a boot: fnm's per-shell
 * `fnm_multishells`, runtime and temporary folders, macOS's per-boot cryptex
 * mounts. A service must never keep one: it is gone by its next start.
 */
export function isTransientDir(dir: string): boolean {
  const normal = path.resolve(dir);
  const under = (root: string) => normal === root || normal.startsWith(`${root}/`);
  return (
    normal.split("/").includes("fnm_multishells") ||
    ["/run", "/var/run", "/private/var/run", "/tmp", "/private/tmp", "/var/folders"].some(under) ||
    ["/private/var/folders", "/System/Volumes/Preboot/Cryptexes"].some(under)
  );
}

/**
 * Folders where a node that follows upgrades usually is, besides PATH: fnm's default
 * alias, Homebrew's and /usr/local's links, ~/.local/bin. (nvm has no such folder.)
 */
export function wellKnownNodeDirs(home: string, env: NodeJS.ProcessEnv = {}): string[] {
  const fnm = [
    env.FNM_DIR,
    path.join(home, ".local", "share", "fnm"),
    path.join(home, "Library", "Application Support", "fnm"),
    path.join(home, ".fnm"),
  ].filter((dir): dir is string => dir !== undefined && dir !== "");
  return [
    ...fnm.map((dir) => path.join(dir, "aliases", "default", "bin")),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
    "/usr/bin",
  ];
}

/**
 * The path to write into a launcher or a service for the running node.
 * `process.execPath` is the resolved file, which for a package manager's node is
 * a versioned folder (Homebrew's /opt/homebrew/Cellar/node/25.2.0/bin/node) that
 * an upgrade removes. A `node` on PATH (as `command -v node` finds it, symlinks
 * not resolved), else in one of `extraDirs`, that resolves to the same file
 * follows upgrades, so it wins; per-shell and per-boot folders never do. Without
 * one the given path stays.
 */
export async function stableNodePath(
  execPath: string,
  pathList: string | undefined,
  resolve: (file: string) => Promise<string> = realpath,
  executable: (file: string) => Promise<void> = (file) => access(file, constants.X_OK),
  extraDirs: readonly string[] = [],
): Promise<string> {
  let target: string;
  try {
    target = await resolve(execPath);
  } catch {
    return execPath;
  }
  for (const dir of [...(pathList ?? "").split(":"), ...extraDirs]) {
    if (dir === "" || !path.isAbsolute(dir) || isTransientDir(dir)) {
      continue;
    }
    const candidate = path.join(dir, "node");
    if (candidate === target) {
      continue;
    }
    try {
      await executable(candidate);
      if ((await resolve(candidate)) === target) {
        return candidate;
      }
    } catch {
      // not there or not runnable: look further
    }
  }
  return execPath;
}

/**
 * The node to run the runner again with, after it updated itself. The running
 * node's own path (`execPath`) is the resolved file, which a package manager's
 * upgrade removes (Homebrew's Cellar), so a link that follows upgrades wins, as
 * for a launcher ({@link stableNodePath}). When even the running node's file is
 * gone, any `node` on PATH or in `extraDirs` serves, with `replaced` set so the
 * caller can say which it took; with none, `execPath` stays.
 */
export async function reexecNodePath(
  execPath: string,
  pathList: string | undefined,
  extraDirs: readonly string[] = [],
  resolve: (file: string) => Promise<string> = realpath,
  executable: (file: string) => Promise<void> = (file) => access(file, constants.X_OK),
): Promise<{ node: string; replaced: boolean }> {
  const stable = await stableNodePath(execPath, pathList, resolve, executable, extraDirs);
  try {
    await executable(stable);
    return { node: stable, replaced: false };
  } catch {
    // the running node's file is gone (an upgrade): take any node there is
  }
  for (const dir of [...(pathList ?? "").split(":"), ...extraDirs]) {
    if (dir === "" || !path.isAbsolute(dir) || isTransientDir(dir)) {
      continue;
    }
    const candidate = path.join(dir, "node");
    try {
      await executable(candidate);
      return { node: candidate, replaced: true };
    } catch {
      // not there or not runnable: look further
    }
  }
  return { node: execPath, replaced: false };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export type LauncherResult =
  | { ok: true; path: string; changed: boolean; onPath: boolean }
  | { ok: false; path: string; error: "foreign"; message: string };

/** The launcher's place: ~/.local/bin/teleclaude. */
export function launcherPath(home: string): string {
  return path.join(home, ".local", "bin", "teleclaude");
}

function isOnPath(dir: string, pathList: string | undefined): boolean {
  return (pathList ?? "")
    .split(":")
    .some((entry) => entry !== "" && path.resolve(entry) === path.resolve(dir));
}

async function readIfThere(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function foreign(file: string): LauncherResult {
  return {
    ok: false,
    path: file,
    error: "foreign",
    message: `${file} exists and was not written by /teleclaude install-cli; leaving it alone`,
  };
}

/** Writes (or refreshes) the launcher; a file there that isn't ours is left alone. */
export async function installLauncher(options: {
  home: string;
  nodePath: string;
  pathList: string | undefined;
}): Promise<LauncherResult> {
  const file = launcherPath(options.home);
  const text = launcherScript(options.nodePath);
  const existing = await readIfThere(file);
  if (existing !== undefined && !existing.includes(LAUNCHER_MARKER)) {
    return foreign(file);
  }
  const onPath = isOnPath(path.dirname(file), options.pathList);
  if (existing === text) {
    await chmod(file, 0o755);
    return { ok: true, path: file, changed: false, onPath };
  }
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text, { mode: 0o755 });
  await chmod(file, 0o755);
  return { ok: true, path: file, changed: true, onPath };
}

/** Deletes the launcher if it is ours. */
export async function removeLauncher(options: { home: string }): Promise<LauncherResult> {
  const file = launcherPath(options.home);
  const existing = await readIfThere(file);
  if (existing === undefined) {
    return { ok: true, path: file, changed: false, onPath: false };
  }
  if (!existing.includes(LAUNCHER_MARKER)) {
    return foreign(file);
  }
  await rm(file);
  return { ok: true, path: file, changed: true, onPath: false };
}
