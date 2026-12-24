/**
 * A bot's switchboard run as a service of the user's service manager
 * (`teleclaude service install --switchboard --bot <bot>`): a systemd user unit
 * on Linux, a launchd agent on macOS, started at boot or login and kept running
 * whether or not a session is attached. The service's files are written by the
 * runner (`src/runner/service.ts`); this module holds what sessions need too:
 * the names, the markers that say a file is teleclaude's, and the command that
 * starts the service instead of a switchboard of the session's own.
 */
import path from "node:path";

/** The line that marks a unit or plist as written here: only such a file is replaced or removed. */
export const SERVICE_MARKER = "written by teleclaude service install";

/**
 * The plist key that marks a launchd agent as ours. Unlike the comment, it survives
 * an edit with PlistBuddy, plutil or Xcode (launchd ignores keys it doesn't know).
 */
export const PLIST_MARKER_KEY = "TeleclaudeService";

/** The same for a systemd unit: an X- key in [Unit], which systemd allows and keeps. */
export const UNIT_MARKER_KEY = "X-Teleclaude-Service";

/** Service names of switchboards start with this; no session's service may. */
export const SWITCHBOARD_SERVICE_PREFIX = "switchboard-";

/**
 * The service name of a bot's switchboard, from the bot's file key (`mybot`, or
 * `test.mybot` on Telegram's test server): `switchboard-mybot`, so the unit is
 * `teleclaude-switchboard-mybot.service` and the agent `com.teleclaude.switchboard-mybot`.
 */
export function switchboardServiceName(fileKey: string): string {
  return `${SWITCHBOARD_SERVICE_PREFIX}${fileKey}`;
}

export function systemdUnitName(name: string): string {
  return `teleclaude-${name}.service`;
}

export function systemdUnitPath(home: string, name: string): string {
  return path.join(home, ".config", "systemd", "user", systemdUnitName(name));
}

export function launchdLabel(name: string): string {
  return `com.teleclaude.${name}`;
}

export function launchdPlistPath(home: string, name: string): string {
  return path.join(home, "Library", "LaunchAgents", `${launchdLabel(name)}.plist`);
}

/** Whether a unit's or plist's text carries teleclaude's marker (comment or key). */
export function hasServiceMarker(text: string): boolean {
  return (
    text.includes(SERVICE_MARKER) ||
    new RegExp(`^\\s*${UNIT_MARKER_KEY}\\s*=`, "m").test(text) ||
    new RegExp(`<key>\\s*${PLIST_MARKER_KEY}\\s*</key>`).test(text)
  );
}

export interface ServiceHost {
  platform: NodeJS.Platform;
  home: string;
  uid: number;
  /** A file's text, or undefined when it can't be read. */
  readFile: (file: string) => string | undefined;
}

/**
 * The command that starts the bot's switchboard through its service, when one is
 * installed here: `systemctl --user start <unit>` or `launchctl kickstart <target>`.
 * A session then never starts a switchboard of its own build beside it (the
 * service's would wait for its lock); the service manager starts the one build
 * it runs, and keeps it. Undefined when there is no such service (or not ours).
 */
export function switchboardServiceStart(fileKey: string, host: ServiceHost): string[] | undefined {
  const name = switchboardServiceName(fileKey);
  if (host.platform === "linux") {
    const text = host.readFile(systemdUnitPath(host.home, name));
    return text !== undefined && hasServiceMarker(text)
      ? ["systemctl", "--user", "start", systemdUnitName(name)]
      : undefined;
  }
  if (host.platform === "darwin") {
    const text = host.readFile(launchdPlistPath(host.home, name));
    return text !== undefined && hasServiceMarker(text)
      ? ["launchctl", "kickstart", `gui/${host.uid}/${launchdLabel(name)}`]
      : undefined;
  }
  return undefined;
}
