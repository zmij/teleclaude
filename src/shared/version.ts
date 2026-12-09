import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Which build of teleclaude is running: the plugin version, and the commit a release was built from. */
export interface BuildInfo {
  version: string;
  /** The source commit, from a release's RELEASE file; absent in a checkout. */
  source?: string;
}

/**
 * Reads the build of the plugin folder holding `fromFile`: the version in its
 * `.claude-plugin/plugin.json`, and the commit in its `RELEASE` file when it
 * is a release. Looks up a few folders, so it works from `dist/` and `src/`.
 */
export function readBuild(fromFile: string = fileURLToPath(import.meta.url)): BuildInfo {
  const root = pluginRoot(fromFile);
  return root === undefined
    ? { version: "unknown" }
    : buildIn(root, path.join(root, ".claude-plugin", "plugin.json"));
}

/** The plugin folder holding `fromFile` (the one with `.claude-plugin/plugin.json`), if any. */
export function pluginRoot(fromFile: string = fileURLToPath(import.meta.url)): string | undefined {
  let dir = path.dirname(fromFile);
  for (let level = 0; level < 5; level++) {
    if (existsSync(path.join(dir, ".claude-plugin", "plugin.json"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  return undefined;
}

function buildIn(root: string, manifest: string): BuildInfo {
  let version = "unknown";
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { version?: unknown };
    if (typeof parsed.version === "string") {
      version = parsed.version;
    }
  } catch {
    // An unreadable manifest leaves the version unknown.
  }
  try {
    const release = readFileSync(path.join(root, "RELEASE"), "utf8");
    const match = /built from ([0-9a-f]{7,})/.exec(release);
    if (match !== null) {
      return { version, source: (match[1] as string).slice(0, 12) };
    }
  } catch {
    // Not a release (a checkout): no source commit.
  }
  return { version };
}

/** A build as one label, such as `0.1.42 (2530315700ab)`. */
export function buildLabel(build: BuildInfo): string {
  return build.source === undefined ? build.version : `${build.version} (${build.source})`;
}
