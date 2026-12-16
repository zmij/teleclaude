import { clockText } from "../shared/clock.js";

export { clockText };

/**
 * Usage limits (#225, step 6): what a session reports about its subscription
 * windows, and the words the owner is told about them.
 *
 * A session reports the windows it knows (five hours, seven days, ...) with
 * how much of each is used, and whether it is limited now: a usage limit was
 * hit and lifts at a known time. A plain 429 is not a limit: the session
 * retries it and reports nothing.
 */

/** One rate-limit window as a session reports it. */
export interface UsageWindow {
  /** Which window: `five_hour`, `seven_day`, ... */
  kind: string;
  /** How much of it is used, 0 to 100 (past 100 on an exceeded spend limit). */
  percentUsed: number;
  /** When it resets, ms since epoch. */
  resetsAt?: number;
}

/** A session's latest usage reading, as the switchboard keeps it. */
export interface UsageReading {
  /** Whether the session is out of limits now. */
  limited: boolean;
  /** When the limit lifts, ms since epoch (with `limited`). */
  resetsAt?: number;
  /** The fullest window's use, 0 to 100; absent when no window was reported. */
  percentUsed?: number;
  windows: UsageWindow[];
}

/** The reading a report makes: the fullest window, and the limit state. */
export function readingOf(
  windows: readonly UsageWindow[],
  limited: boolean,
  resetsAt?: number,
): UsageReading {
  let percentUsed: number | undefined;
  for (const window of windows) {
    percentUsed = Math.max(percentUsed ?? 0, window.percentUsed);
  }
  return {
    limited,
    ...(limited && resetsAt !== undefined && { resetsAt }),
    ...(percentUsed !== undefined && { percentUsed }),
    windows: [...windows],
  };
}

/**
 * Whether a session with this reading can take messages: it reported no
 * limit, or the limit's reset time has passed.
 */
export function hasHeadroom(reading: UsageReading | undefined, now: number): boolean {
  if (reading === undefined || !reading.limited) {
    return true;
  }
  return reading.resetsAt !== undefined && reading.resetsAt <= now;
}

/** "until 14:05", or nothing when the reset time is unknown. */
export function untilText(resetsAt: number | undefined, now: number, timeZone?: string): string {
  return resetsAt === undefined ? "" : ` until ${clockText(resetsAt, now, timeZone)}`;
}
