/**
 * Updating a running wrapper in place: when Claude Code has installed another
 * teleclaude version than the one this wrapper runs from, the wrapper restarts
 * itself on it between turns (see docs/design/headless-wrapper.md). Files sit
 * behind {@link UpgradeFiles}, so the choice is tested without a real plugin
 * cache.
 */
import path from "node:path";

/** How often the wrapper looks for another installed version. */
export const UPGRADE_CHECK_MS = 60_000;

/** The environment variable that tells the restarted wrapper which version it came from. */
export const UPDATED_FROM_ENV = "TELECLAUDE_WRAPPER_UPDATED_FROM";

export interface UpgradeFiles {
  read(file: string): string;
  exists(file: string): boolean;
}

/** The wrapper's entry point in a plugin version's folder. */
export function entryOf(root: string): string {
  return path.join(root, "dist", "teleclaude.mjs");
}

/**
 * The folder of the teleclaude plugin Claude Code has installed now, from its
 * installed_plugins.json, as the `install-cli` launcher picks it: an entry
 * with the wrapper's entry point; a user install wins over a project one.
 * Undefined when there is none or the list can't be read.
 */
export function installedRoot(configDir: string, files: UpgradeFiles): string | undefined {
  let list: unknown;
  try {
    list = JSON.parse(files.read(path.join(configDir, "plugins", "installed_plugins.json")));
  } catch {
    return undefined;
  }
  const plugins = (list as { plugins?: unknown } | null)?.plugins;
  if (plugins === null || typeof plugins !== "object") {
    return undefined;
  }
  let found: string | undefined;
  for (const [key, value] of Object.entries(plugins as Record<string, unknown>)) {
    if (!key.startsWith("teleclaude@")) {
      continue;
    }
    for (const entry of ([] as unknown[]).concat(value)) {
      const root = (entry as { installPath?: unknown } | null)?.installPath;
      if (typeof root !== "string" || !files.exists(entryOf(root))) {
        continue;
      }
      if (found === undefined || (entry as { scope?: unknown }).scope === "user") {
        found = root;
      }
    }
  }
  return found;
}

/**
 * Whether this wrapper can follow plugin updates: only when it runs from
 * Claude Code's plugin cache. A checkout (`--plugin-dir`) or a copy elsewhere
 * is left alone, or it would "update" to the installed release.
 */
export function followsUpdates(ownRoot: string, configDir: string): boolean {
  const cache = path.join(configDir, "plugins", "cache") + path.sep;
  return path.resolve(ownRoot).startsWith(cache);
}

/** The installed version's folder when it isn't the one this wrapper runs from. */
export function upgradeTarget(
  ownRoot: string,
  configDir: string,
  files: UpgradeFiles,
): string | undefined {
  if (!followsUpdates(ownRoot, configDir)) {
    return undefined;
  }
  const installed = installedRoot(configDir, files);
  if (installed === undefined || path.resolve(installed) === path.resolve(ownRoot)) {
    return undefined;
  }
  return installed;
}
