import type { StatusResult } from "./protocol.js";
import { type BuildInfo, buildLabel } from "./version.js";

/**
 * Replacing a switchboard that runs an older build than the session connecting to
 * it. A switchboard keeps the build it started with, and with switchboard scopes it
 * outlives the session (and service) that started it, so a session on an old
 * build could leave an old switchboard running indefinitely. A bridge on a newer
 * build asks such a switchboard to restart, and the restarted one runs the
 * bridge's build.
 *
 * Only newer replaces older, never the reverse, so it converges: after one
 * upgrade every session sees an equal or newer switchboard. A session on an older
 * build keeps working with a newer switchboard (the protocol stays compatible).
 */

/**
 * Compares two plugin versions by semver precedence: positive when `a` is
 * newer, negative when older, 0 when equal; undefined when either isn't a
 * version (such as "unknown").
 */
export function compareVersions(a: string, b: string): number | undefined {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === undefined || right === undefined) {
    return undefined;
  }
  for (let i = 0; i < 3; i++) {
    const diff = (left.core[i] as number) - (right.core[i] as number);
    if (diff !== 0) {
      return Math.sign(diff);
    }
  }
  return comparePrerelease(left.pre, right.pre);
}

interface Version {
  core: [number, number, number];
  pre: string[];
}

function parseVersion(text: string): Version | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    text.trim(),
  );
  if (match === null) {
    return undefined;
  }
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] === undefined ? [] : match[4].split("."),
  };
}

/** Semver: a release outranks its prereleases; identifiers compare numerically, then as text. */
function comparePrerelease(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) {
    return Math.sign(b.length - a.length);
  }
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i] as string;
    const y = b[i] as string;
    if (x === y) {
      continue;
    }
    const xNum = /^\d+$/.test(x);
    const yNum = /^\d+$/.test(y);
    if (xNum && yNum) {
      return Math.sign(Number(x) - Number(y));
    }
    if (xNum !== yNum) {
      return xNum ? -1 : 1;
    }
    return x < y ? -1 : 1;
  }
  return Math.sign(a.length - b.length);
}

/**
 * Whether a session on build `own` should replace the switchboard `status`
 * describes: when its version is newer; or, with the same version, when the
 * builds differ (another source commit) and the switchboard started before this
 * build was installed (`ownInstalledAt`, ms). The second rule is what keeps
 * two builds of one version from replacing each other in turn: whichever was
 * installed last wins once, and a switchboard it starts is newer than both.
 */
export function shouldUpgrade(
  own: BuildInfo,
  status: Pick<StatusResult, "version" | "source" | "startedAt">,
  ownInstalledAt?: number,
): boolean {
  if (status.version === undefined) {
    // Switchboards have reported their build since long before this check existed.
    return false;
  }
  const order = compareVersions(own.version, status.version);
  if (order === undefined || order < 0) {
    return false;
  }
  if (order > 0) {
    return true;
  }
  return (
    own.source !== status.source &&
    ownInstalledAt !== undefined &&
    status.startedAt !== undefined &&
    status.startedAt < ownInstalledAt
  );
}

/**
 * Why restarting the switchboard now would interrupt something, if it would:
 * voice notes being transcribed and permission prompts waiting for the owner
 * live only in its memory. Everything else survives a restart (see
 * docs/troubleshooting.md).
 */
export function busyWith(
  status: Pick<StatusResult, "transcriptionQueue" | "pendingPermissions" | "transcription">,
): string | undefined {
  const busy: string[] = [];
  if ((status.transcriptionQueue ?? 0) > 0) {
    busy.push(`${status.transcriptionQueue} voice note(s) being transcribed`);
  }
  if ((status.pendingPermissions ?? 0) > 0) {
    busy.push(`${status.pendingPermissions} permission prompt(s) waiting`);
  }
  if (status.transcription?.startsWith("installing") === true) {
    busy.push("installing transcription");
  }
  return busy.length === 0 ? undefined : busy.join(", ");
}

/** Restarts in a row before giving up (an older session keeps starting its own build). */
const MAX_RESTARTS = 3;

/** What the upgrader did after a connect. */
export type UpgradeOutcome =
  /** The switchboard runs this build, a newer one, or one this session leaves alone. */
  | "current"
  /** It was older and has been asked to restart: connect again to start this build. */
  | "restarted"
  /** It is older but busy; the upgrader tries again later on its own. */
  | "deferred";

export interface UpgraderOptions {
  /** This session's build, and when it was installed (ms; the switchboard script's mtime). */
  own: BuildInfo;
  ownInstalledAt?: number;
  /** Asks a switchboard for its status, over a fresh connection. */
  status: () => Promise<StatusResult>;
  /** Restarts the switchboard gracefully (the shutdown request), with this reason. */
  restart: (reason: string) => Promise<void>;
  /**
   * Why a switchboard started now could not run, if it could not (this build refuses the bot's
   * config as it reads now): the running one is then left alone rather than stopped.
   */
  cannotStart?: () => Promise<string | undefined>;
  /** Reports what it does (the bridge passes it to the mod's log). */
  log?: (line: string) => void;
  /** How often to look again while the switchboard is busy, and how long to wait at most. */
  recheckMs?: number;
  maxDeferMs?: number;
  now?: () => number;
}

/**
 * Checks the switchboard's build after each connect, restarting an older one
 * (right away when idle, or once it is idle, waiting at most `maxDeferMs`).
 */
export class SwitchboardUpgrader {
  readonly #options: UpgraderOptions;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #deferredSince: number | undefined;
  /** Restarts in a row that still left an older switchboard running. */
  #restarts = 0;

  constructor(options: UpgraderOptions) {
    this.#options = options;
  }

  /** The reason the switchboard is given: "updating to 0.1.59 (464250dfac18)". */
  get reason(): string {
    return `updating to ${buildLabel(this.#options.own)}`;
  }

  /** Checks a freshly connected switchboard. A failed status check counts as current. */
  async check(): Promise<UpgradeOutcome> {
    let status: StatusResult;
    try {
      status = await this.#options.status();
    } catch (error) {
      this.#options.log?.(`could not check the switchboard's build: ${(error as Error).message}`);
      return "current";
    }
    if (!shouldUpgrade(this.#options.own, status, this.#options.ownInstalledAt)) {
      this.#clear();
      this.#restarts = 0;
      return "current";
    }
    const now = (this.#options.now ?? Date.now)();
    const busy = busyWith(status);
    const maxDefer = this.#options.maxDeferMs ?? 15 * 60_000;
    this.#deferredSince ??= now;
    if (busy !== undefined && now - this.#deferredSince < maxDefer) {
      this.#options.log?.(
        `switchboard runs ${statusLabel(status)}, older than ${buildLabel(this.#options.own)}; restarting it once it is idle (${busy})`,
      );
      this.#schedule();
      return "deferred";
    }
    this.#clear();
    if (this.#restarts >= MAX_RESTARTS) {
      // An older session's bridge keeps winning the race to start the switchboard:
      // leave it rather than restart it over and over.
      if (this.#restarts === MAX_RESTARTS) {
        this.#restarts++;
        this.#options.log?.(
          `switchboard still runs ${statusLabel(status)} after ${MAX_RESTARTS} restarts; leaving it`,
        );
      }
      return "current";
    }
    const cannot = await this.#options.cannotStart?.();
    if (cannot !== undefined) {
      this.#options.log?.(
        `switchboard runs ${statusLabel(status)}, older than ${buildLabel(this.#options.own)}, but is left running: a new one could not start (${cannot})`,
      );
      return "current";
    }
    this.#restarts++;
    this.#options.log?.(
      `switchboard runs ${statusLabel(status)}, older than ${buildLabel(this.#options.own)}; restarting it`,
    );
    await this.#options.restart(this.reason);
    return "restarted";
  }

  /** Stops looking again (the session ends). */
  stop(): void {
    this.#clear();
  }

  #schedule(): void {
    if (this.#timer !== undefined) {
      return;
    }
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      // A restart drops the bridge's connection; it reconnects and checks again.
      this.check().catch((error: unknown) => {
        this.#options.log?.(`upgrading the switchboard failed: ${(error as Error).message}`);
      });
    }, this.#options.recheckMs ?? 30_000);
    this.#timer.unref?.();
  }

  #clear(): void {
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    this.#deferredSince = undefined;
  }
}

function statusLabel(status: Pick<StatusResult, "version" | "source">): string {
  return buildLabel({
    version: status.version ?? "unknown",
    ...(status.source !== undefined && { source: status.source }),
  });
}
