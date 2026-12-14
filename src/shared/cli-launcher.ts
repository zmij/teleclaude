/**
 * `/teleclaude install-cli`: a `teleclaude` launcher in ~/.local/bin, written
 * only on request. It never points at a plugin version's folder (updates
 * replace those): each run asks Claude Code's list of installed plugins where
 * teleclaude is now, and runs that version's dist/teleclaude.mjs.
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
 * install wins over a project one. CommonJS for `node -e`, and no single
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
  "if (found === undefined) {",
  '  console.error("teleclaude: Claude Code has no teleclaude plugin installed with the teleclaude executable (looked in " + p.join(dir, "plugins", "installed_plugins.json") + ")");',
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
    "# plugin version Claude Code has installed now.",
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
 * The path to write into the launcher for the running node. `process.execPath`
 * is the resolved file, which for a package manager's node is a versioned
 * folder (Homebrew's /opt/homebrew/Cellar/node/25.2.0/bin/node) that an
 * upgrade removes. A `node` on PATH that resolves to the same file (Homebrew's
 * /opt/homebrew/bin/node link) follows upgrades, so it wins; without one the
 * given path stays.
 */
export async function stableNodePath(
  execPath: string,
  pathList: string | undefined,
  resolve: (file: string) => Promise<string> = realpath,
  executable: (file: string) => Promise<void> = (file) => access(file, constants.X_OK),
): Promise<string> {
  let target: string;
  try {
    target = await resolve(execPath);
  } catch {
    return execPath;
  }
  for (const dir of (pathList ?? "").split(":")) {
    if (dir === "" || !path.isAbsolute(dir)) {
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
