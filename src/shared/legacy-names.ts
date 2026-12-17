/**
 * The handover from the names of earlier releases: the sidecar (now the
 * switchboard) and the wrapper (now the runner).
 *
 * TO BE REMOVED about 50 releases after the rename (with `teleclaude migrate`,
 * src/runner/migrate.ts, and the config's refusal of the old keys): by then no
 * sidecar is left running anywhere. Nothing else depends on this module but
 * its callers (connectOrStartSwitchboard, the switchboard's start, the
 * runner's start and migrate), so removing it is deleting the file and those
 * calls.
 *
 * The runner's state files (`~/.local/state/teleclaude/wrapper-<key>.json`,
 * now `runner-<key>.json`) are taken over under the new name, and a runner
 * that updated itself from an older release finds the version it came from
 * under the old variable.
 *
 * A sidecar and a switchboard of the same bot share its socket and lock
 * (`<bot>.sock`, `<bot>.lock`): the lock already keeps them from polling at
 * once. But after an upgrade a sidecar still running keeps the lock and the
 * socket, and it speaks the old protocol, which the new sessions' requests
 * fail on; the build check (upgrade.ts) would replace it only once it is idle.
 * So whoever starts the switchboard, and the switchboard itself before it
 * takes the lock, stops a sidecar that holds the bot's lock at once: asked
 * over its socket (the `shutdown` request, which it knows), else SIGTERM to
 * the process its lock names, and then its systemd scope
 * (`teleclaude-sidecar-<bot>.scope`) if that is still there.
 */

import { execFile } from "node:child_process";
import { lstat, readFile, rename } from "node:fs/promises";
import path from "node:path";
import { lockPid, ownProcessAlive, type RestartOutcome, restartSwitchboard } from "./restart.js";
import { escapeUnitName } from "./scope.js";

/** Prefix of a sidecar's scope unit, before the rename. */
export const LEGACY_SCOPE_PREFIX = "teleclaude-sidecar-";

/** The sidecar's bundle, before the rename. */
const LEGACY_SCRIPT = /(^|[/\\])sidecar\.mjs$/;

/** The scope unit a bot's sidecar ran in, e.g. `teleclaude-sidecar-test:mybot.scope`. */
export function legacyScopeUnit(bot: string): string {
  return `${LEGACY_SCOPE_PREFIX}${escapeUnitName(bot)}.scope`;
}

/** What the handover asks of the machine (fakes in tests). */
export interface LegacyHost {
  /** The process's arguments, if it exists and can be read. */
  commandLine: (pid: number) => Promise<string[] | undefined>;
  /** The process's `/proc/<pid>/cgroup` text (Linux), if any. */
  cgroup: (pid: number) => Promise<string | undefined>;
  /** Whether a process of this user exists. */
  alive: (pid: number) => boolean;
  /** Stops a user scope unit; resolves false when systemd isn't there or it failed. */
  stopScope: (unit: string) => Promise<boolean>;
  /** The user's scope units whose names start with the old prefix (empty without systemd). */
  legacyScopes: () => Promise<string[]>;
  /** Stops the switchboard (or sidecar) on the socket and lock: restart.ts. */
  stop: (target: { socket: string; lock: string }) => Promise<RestartOutcome>;
}

export interface LegacyFinding {
  pid: number;
  /** The old scope it runs in, if it does. */
  scope?: string;
}

/**
 * Whether the process that holds a bot's lock is a sidecar: its command line
 * runs `sidecar.mjs`, or it runs in a `teleclaude-sidecar-` scope.
 */
export async function findLegacySidecar(
  lock: string,
  host: LegacyHost,
): Promise<LegacyFinding | undefined> {
  const pid = await lockPid(lock);
  if (pid === undefined || pid === process.pid || !host.alive(pid)) {
    return undefined;
  }
  const scope = scopeOf(await host.cgroup(pid));
  const args = await host.commandLine(pid);
  const runsSidecar = args?.some((arg) => LEGACY_SCRIPT.test(arg)) === true;
  if (!runsSidecar && scope === undefined) {
    return undefined;
  }
  return { pid, ...(scope !== undefined && { scope }) };
}

function scopeOf(cgroup: string | undefined): string | undefined {
  for (const line of (cgroup ?? "").split("\n")) {
    const unit = line.trim().split("/").pop();
    if (unit?.startsWith(LEGACY_SCOPE_PREFIX) && unit.endsWith(".scope")) {
      return unit;
    }
  }
  return undefined;
}

/**
 * Stops the bot's sidecar if one holds its lock, and its old scope if that
 * is still there. Resolves what it stopped, in words for the log, or
 * undefined when there was no sidecar. Throws when it would not stop.
 */
export async function stopLegacySidecar(
  bot: string,
  paths: { socket: string; lock: string },
  host: LegacyHost = realLegacyHost(),
): Promise<string | undefined> {
  const found = await findLegacySidecar(paths.lock, host);
  if (found === undefined) {
    return undefined;
  }
  const outcome = await host.stop(paths);
  const how =
    outcome.stopped === "signalled"
      ? `with SIGTERM (${outcome.reason})`
      : outcome.stopped === "requested"
        ? "on request"
        : "(it had exited)";
  const unit = found.scope ?? legacyScopeUnit(bot);
  const scopeStopped =
    (await host.legacyScopes()).includes(unit) && (await host.stopScope(unit))
      ? `; stopped ${unit}`
      : "";
  return `stopped the old sidecar of ${bot} (pid ${found.pid}${found.scope === undefined ? "" : `, ${found.scope}`}) ${how}${scopeStopped}`;
}

function run(command: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 10_000, encoding: "utf8" }, (error, stdout) =>
      resolve(error === null ? stdout : undefined),
    );
  });
}

/** The real machine: /proc on Linux, ps elsewhere, systemctl for scopes. */
export function realLegacyHost(): LegacyHost {
  return {
    commandLine: async (pid) => {
      if (process.platform === "linux") {
        const raw = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => undefined);
        return raw?.split("\0").filter((arg) => arg !== "");
      }
      const out = await run("ps", ["-o", "command=", "-p", String(pid)]);
      return out?.trim().split(/\s+/);
    },
    cgroup: (pid) =>
      process.platform === "linux"
        ? readFile(`/proc/${pid}/cgroup`, "utf8").catch(() => undefined)
        : Promise.resolve(undefined),
    alive: ownProcessAlive,
    stopScope: async (unit) =>
      process.platform === "linux" &&
      (await run("systemctl", ["--user", "stop", "--", unit])) !== undefined,
    legacyScopes: async () => {
      if (process.platform !== "linux") {
        return [];
      }
      const out = await run("systemctl", [
        "--user",
        "list-units",
        "--type=scope",
        "--all",
        "--plain",
        "--no-legend",
        "--",
        `${LEGACY_SCOPE_PREFIX}*`,
      ]);
      return (out ?? "")
        .split("\n")
        .map((line) => line.trim().split(/\s+/)[0] ?? "")
        .filter((unit) => unit.startsWith(LEGACY_SCOPE_PREFIX) && unit.endsWith(".scope"));
    },
    stop: (target) =>
      restartSwitchboard(target, {
        sessionId: "switchboard",
        reason: "replaced by the switchboard (the sidecar's new name)",
      }),
  };
}

/** The variable an older runner set when it restarted into a newer plugin version. */
export const LEGACY_UPDATED_FROM_ENV = "TELECLAUDE_WRAPPER_UPDATED_FROM";

/** A runner state file's old name: `runner-<key>.json` was `wrapper-<key>.json`. */
export function legacyStateFile(file: string): string | undefined {
  const base = path.basename(file);
  return base.startsWith("runner-")
    ? path.join(path.dirname(file), `wrapper-${base.slice(7)}`)
    : undefined;
}

/**
 * Moves a runner state file from its old name to `file` when only the old one
 * is there. Resolves whether it moved one.
 */
export async function adoptLegacyStateFile(file: string): Promise<boolean> {
  const old = legacyStateFile(file);
  if (old === undefined || (await lstat(file).catch(() => undefined)) !== undefined) {
    return false;
  }
  if ((await lstat(old).catch(() => undefined))?.isFile() !== true) {
    return false;
  }
  await rename(old, file);
  return true;
}
