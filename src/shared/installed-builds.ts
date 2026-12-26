import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { compareVersions } from "./upgrade.js";
import { type BuildInfo, buildLabel, readBuild } from "./version.js";

/**
 * Which build starts a bot's switchboard. A client (a bridge, a runner) starts the switchboard
 * when none answers, and used to start its own build; with sessions on several builds, an older
 * one could win that race after a restart and start a switchboard that refuses a config written
 * for a newer build, leaving the bot without one. A client installed the way teleclaude updates
 * (Claude Code's plugin cache, or a release of the installation script) starts the newest build
 * installed there instead, when it is newer than its own: the rule upgrade.ts keeps for running
 * switchboards (only newer replaces older) applied to starting one. A checkout (`--plugin-dir`)
 * or a copy elsewhere starts its own build, as the runner follows no updates from there.
 */

/** A build of teleclaude and its switchboard's script. */
export interface SwitchboardBuild {
  script: string;
  build: BuildInfo;
}

/** Where installed builds are looked for: Claude Code's config folder and the installation's. */
export interface InstallPlaces {
  /** Claude Code's config folder: `CLAUDE_CONFIG_DIR`, else `~/.claude`. */
  claudeConfigDir: string;
  /** The installation script's folder: `TELECLAUDE_HOME`, else `~/.local/share/teleclaude`. */
  installation: string;
}

export function installPlaces(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): InstallPlaces {
  return {
    claudeConfigDir: env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
    installation: env.TELECLAUDE_HOME || path.join(home, ".local", "share", "teleclaude"),
  };
}

/** The switchboard's script in a build's folder. */
export function switchboardScriptIn(root: string): string {
  return path.join(root, "dist", "switchboard.mjs");
}

/**
 * The folders of the builds installed where `ownRoot` came from: Claude Code's installed
 * teleclaude entries for a build in its plugin cache, the installation's `current` for one of its
 * releases; none for a build anywhere else.
 */
export function installedRoots(ownRoot: string, places: InstallPlaces): string[] {
  const root = path.resolve(ownRoot);
  const cache = path.join(path.resolve(places.claudeConfigDir), "plugins", "cache") + path.sep;
  if (root.startsWith(cache)) {
    return claudeCodeRoots(places.claudeConfigDir);
  }
  const releases = path.join(path.resolve(places.installation), "releases");
  if (path.dirname(root) === releases) {
    return [path.join(places.installation, "current")];
  }
  return [];
}

/** The install paths of Claude Code's installed teleclaude entries (installed_plugins.json). */
function claudeCodeRoots(configDir: string): string[] {
  let list: unknown;
  try {
    list = JSON.parse(
      readFileSync(path.join(configDir, "plugins", "installed_plugins.json"), "utf8"),
    );
  } catch {
    return [];
  }
  const plugins = (list as { plugins?: unknown } | null)?.plugins;
  if (plugins === null || typeof plugins !== "object") {
    return [];
  }
  const roots: string[] = [];
  for (const [key, value] of Object.entries(plugins as Record<string, unknown>)) {
    if (!key.startsWith("teleclaude@")) {
      continue;
    }
    for (const entry of ([] as unknown[]).concat(value)) {
      const installPath = (entry as { installPath?: unknown } | null)?.installPath;
      if (typeof installPath === "string") {
        roots.push(installPath);
      }
    }
  }
  return roots;
}

/**
 * The build to start a switchboard from: the newest of `roots` that holds a switchboard and is
 * newer than `own` by version, else `own`.
 */
export function newestSwitchboard(
  own: SwitchboardBuild,
  roots: readonly string[],
): SwitchboardBuild {
  let best = own;
  for (const root of roots) {
    const script = switchboardScriptIn(root);
    if (!existsSync(script)) {
      continue;
    }
    const build = readBuild(script);
    const order = compareVersions(build.version, best.build.version);
    if (order !== undefined && order > 0) {
      best = { script, build };
    }
  }
  return best;
}

/**
 * The newest build installed where this one came from, when it is newer than `own`: what a
 * config this build refuses may have been written for.
 */
export function newerInstalledBuild(
  own: SwitchboardBuild,
  ownRoot: string | undefined,
  places: InstallPlaces = installPlaces(),
): SwitchboardBuild | undefined {
  if (ownRoot === undefined) {
    return undefined;
  }
  const newest = newestSwitchboard(own, installedRoots(ownRoot, places));
  return newest === own ? undefined : newest;
}

/** "teleclaude 0.1.283 is installed, newer than this build (0.1.281): ..." for a refused config. */
export function newerBuildNote(own: BuildInfo, newer: BuildInfo): string {
  return (
    `teleclaude ${buildLabel(newer)} is installed, newer than this session's ${buildLabel(own)}, ` +
    "and the config may use what only the newer build reads: restart this session (or reload " +
    "its plugins) to run on it"
  );
}
