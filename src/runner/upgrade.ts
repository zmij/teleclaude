/**
 * Updating a running runner in place: when Claude Code has installed another
 * teleclaude version than the one this runner runs from, the runner restarts
 * itself on it at its sessions' edges, never cutting a turn (see
 * docs/design/headless-runner.md#restarts-and-stops). Files sit
 * behind {@link UpgradeFiles}, so the choice is tested without a real plugin
 * cache.
 */
import path from "node:path";

/** How often the runner looks for another installed version. */
export const UPGRADE_CHECK_MS = 60_000;

/** The environment variable that tells the restarted runner which version it came from. */
export const UPDATED_FROM_ENV = "TELECLAUDE_RUNNER_UPDATED_FROM";

/**
 * The runner's process id in its sessions' environment: a session (or the owner in a
 * shell) asks the runner to restart with `kill -USR2 "$TELECLAUDE_RUNNER_PID"`.
 */
export const RUNNER_PID_ENV = "TELECLAUDE_RUNNER_PID";

/** The signal that asks a runner to restart itself (SIGHUP would come with a closed terminal). */
export const RESTART_SIGNAL = "SIGUSR2";

export interface UpgradeFiles {
  read(file: string): string;
  exists(file: string): boolean;
}

/** The runner's entry point in a plugin version's folder. */
export function entryOf(root: string): string {
  return path.join(root, "dist", "teleclaude.mjs");
}

/**
 * The folder of the teleclaude plugin Claude Code has installed now, from its
 * installed_plugins.json, as the `install-cli` launcher picks it: an entry
 * with the runner's entry point; a user install wins over a project one.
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
 * Whether this runner can follow plugin updates: only when it runs from
 * Claude Code's plugin cache. A checkout (`--plugin-dir`) or a copy elsewhere
 * is left alone, or it would "update" to the installed release.
 */
export function followsUpdates(ownRoot: string, configDir: string): boolean {
  const cache = path.join(configDir, "plugins", "cache") + path.sep;
  return path.resolve(ownRoot).startsWith(cache);
}

/** The installed version's folder when it isn't the one this runner runs from. */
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

export interface RunnerRestartDeps {
  /** The folder of the runner it runs from. */
  ownRoot: string;
  /** Another installed version's folder to move to, when it follows updates. */
  installed(): string | undefined;
  /**
   * A restart is pending: every session (and every one started from now on) starts no new turn,
   * and its claude ends at its edge, the turn's end or its next tool call (held before it runs).
   * Called once, before {@link idle} is asked.
   */
  drain(): void;
  /** Whether every session is at its edge, its claude ended: the restart cuts nothing. */
  idle(): boolean;
  /** Stops every session, as on SIGTERM: claude finishes and exits. */
  stop(): void;
  /** Whether it is stopping already (a signal, or a restart). */
  stopping(): boolean;
  /**
   * Runs a restart asked for `now` a moment later: after the request's answer is on its way
   * (the asking session may be the runner's own). Default: at once.
   */
  defer?(run: () => void): void;
  log(line: string): void;
}

/**
 * When the runner restarts itself in its own place (#283): on a newly installed plugin
 * version, or on request (the owner's `/restart_runner`, {@link RESTART_SIGNAL}); either
 * way at its sessions' edges: once a restart is pending no turn starts, and each session's
 * claude ends at the end of its turn or at its next tool call, which is held and made again
 * after the restart. It then runs the installed version (else its own again), with the
 * same arguments, so its config is read again. {@link check} is called on each chance: a
 * timer, the end of a turn, a session's claude ending, the request itself.
 */
export class RunnerRestart {
  readonly #deps: RunnerRestartDeps;
  /** Who asked for a restart, until it happens. */
  #asked: string | undefined;
  /** The version announced as waiting for the sessions to be idle. */
  #announced: string | undefined;
  #root: string | undefined;
  /** The sessions were told to stop at their edges. */
  #draining = false;

  constructor(deps: RunnerRestartDeps) {
    this.#deps = deps;
  }

  /** The folder to run from once stopped; undefined when no restart is under way. */
  get root(): string | undefined {
    return this.#root;
  }

  /** Whether a restart is pending: its sessions start no turn and stop at their edges. */
  get pending(): boolean {
    return this.#draining;
  }

  /**
   * A restart asked for by `by`: at once when nothing runs, else at every session's edge (see
   * {@link RunnerRestart}); with `now`, at once either way: a running turn is cut (a session
   * whose tool calls the runner gates is ended with SIGTERM; another gets the stop timeout to
   * finish its turn), and a cut turn is offered once it is back.
   * What it did: `now`, `later` (waits for the sessions), or `stopping` (too late to ask).
   */
  ask(by: string, now = false): "now" | "later" | "stopping" {
    if (this.#root !== undefined || this.#deps.stopping()) {
      return "stopping";
    }
    if (now) {
      this.#asked ??= by;
      const target = this.#deps.installed();
      this.#root = target ?? this.#deps.ownRoot;
      this.#deps.log(
        `restarting now, as ${by} asked, cutting any running turn${target === undefined ? "" : `, on the installed plugin version (${target})`}`,
      );
      const stop = () => this.#deps.stop();
      if (this.#deps.defer === undefined) {
        stop();
      } else {
        this.#deps.defer(stop);
      }
      return "now";
    }
    if (this.#asked === undefined) {
      this.#asked = by;
    }
    this.check();
    if (this.#root !== undefined) {
      return "now";
    }
    this.#deps.log(
      `${by} asked for a restart: at every session's edge (its turn's end or its next tool call, once its background work ended)`,
    );
    return "later";
  }

  /** Restarts now if it is to and nothing runs. */
  check(): void {
    if (this.#root !== undefined || this.#deps.stopping()) {
      return;
    }
    const target = this.#deps.installed();
    // Once its sessions drain, it restarts even if the installed version went away meanwhile.
    if (target === undefined && this.#asked === undefined && !this.#draining) {
      return;
    }
    if (!this.#draining) {
      this.#draining = true;
      this.#deps.drain();
    }
    if (!this.#deps.idle()) {
      if (target !== undefined && this.#announced !== target) {
        this.#announced = target;
        this.#deps.log(
          `another plugin version is installed (${target}); restarting on it at every session's edge`,
        );
      }
      return;
    }
    this.#root = target ?? this.#deps.ownRoot;
    this.#deps.log(
      this.#asked === undefined
        ? target === undefined
          ? "restarting at every session's edge (the installed plugin version went away meanwhile)"
          : `restarting on the installed plugin version (${target})`
        : `restarting, as ${this.#asked} asked${target === undefined ? "" : `, on the installed plugin version (${target})`}`,
    );
    this.#deps.stop();
  }
}
