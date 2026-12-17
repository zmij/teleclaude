import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Starting the switchboard in its own transient systemd scope. A switchboard started
 * from inside a service (a `claude remote-control` unit, say) otherwise stays
 * in that service's cgroup, and restarting the service kills it with
 * everything else there, whichever project's bot it serves. A scope created
 * with `systemd-run --user --scope` moves only the cgroup: the process keeps
 * its environment, output and working directory, needs no unit file, and the
 * scope goes away when the switchboard exits.
 */

/** Prefix of every switchboard scope's unit name. */
export const SCOPE_PREFIX = "teleclaude-switchboard-";

/**
 * Escapes a string for use in a unit name the way `systemd-escape` does:
 * letters, digits, `:` and `_` stay, `.` stays except first, `/` becomes `-`,
 * and every other byte becomes `\xNN`.
 */
export function escapeUnitName(text: string): string {
  let out = "";
  const bytes = Buffer.from(text, "utf8");
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] as number;
    const char = String.fromCharCode(byte);
    if (/[A-Za-z0-9:_]/.test(char) || (char === "." && i > 0)) {
      out += char;
    } else if (char === "/") {
      out += "-";
    } else {
      out += `\\x${byte.toString(16).padStart(2, "0")}`;
    }
  }
  return out;
}

/** The scope unit a bot's switchboard runs in, e.g. `teleclaude-switchboard-test:mybot.scope`. */
export function switchboardScopeUnit(bot: string): string {
  return `${SCOPE_PREFIX}${escapeUnitName(bot)}.scope`;
}

export interface ScopeHost {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  exists: (file: string) => boolean;
}

const realHost = (): ScopeHost => ({
  platform: process.platform,
  env: process.env,
  exists: existsSync,
});

/**
 * Whether a user scope can be created here: Linux booted with systemd and a
 * reachable user bus (its address, or the bus socket in the runtime dir).
 */
export function canUseScope(host: ScopeHost = realHost()): boolean {
  if (host.platform !== "linux" || !host.exists("/run/systemd/system")) {
    return false;
  }
  if (host.env.DBUS_SESSION_BUS_ADDRESS) {
    return true;
  }
  const runtime = host.env.XDG_RUNTIME_DIR;
  return runtime !== undefined && runtime !== "" && host.exists(path.join(runtime, "bus"));
}

/** The command line that runs `command` in the given scope. */
export function scopeCommand(unit: string, command: readonly string[]): string[] {
  return [
    "systemd-run",
    "--user",
    "--scope",
    `--unit=${unit}`,
    "--collect",
    "--quiet",
    "--",
    ...command,
  ];
}

/** What systemd-run's own output (as appended to the log) says about a failed start. */
export type ScopeFailure = "exists" | "systemd-run" | undefined;

/**
 * Classifies the output of a scoped start that exited with an error: the
 * scope already exists (a switchboard for the bot runs or is starting), systemd-run
 * itself failed (fall back to a direct start), or neither (the switchboard failed).
 */
export function classifyScopeFailure(output: string): ScopeFailure {
  // systemd 259 says "was already loaded or has a fragment file"; older ones "already exists".
  if (/Unit \S+\.scope (already exists|was already loaded)/.test(output)) {
    return "exists";
  }
  if (
    /^(Failed to (start transient scope unit|connect to (user scope )?bus|create bus connection|find executable)|systemd-run: )/m.test(
      output,
    )
  ) {
    return "systemd-run";
  }
  return undefined;
}

/**
 * The switchboard scope this process runs in, from `/proc/self/cgroup`'s text
 * (`0::/user.slice/…/app.slice/teleclaude-switchboard-bot.scope`), if any.
 */
export function ownScope(cgroup: string): string | undefined {
  for (const line of cgroup.split("\n")) {
    const unit = line.trim().split("/").pop();
    if (unit?.startsWith(SCOPE_PREFIX) && unit.endsWith(".scope")) {
      return unit;
    }
  }
  return undefined;
}
