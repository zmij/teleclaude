/**
 * Usage limits (#225, step 6): the session's reading as the plugin reports it
 * to the switchboard, made from the engine's `session.measure` windows and its
 * `StopFailure` hook. Pure; the plugin sends the result with `ctl limits`.
 */

/** A rate-limit window as `session.measure` gives it (SessionRateLimit). */
export interface EngineRateLimit {
  kind: string;
  percentUsed: number;
  /** ISO 8601. */
  resetsAt?: string;
}

/** One window of the protocol's `limits` request. */
export interface LimitWindow {
  kind: string;
  percentUsed: number;
  /** ms since epoch. */
  resetsAt?: number;
}

/** What `ctl limits` reads on stdin. */
export interface LimitsReport {
  windows: LimitWindow[];
  limited: boolean;
  /** ms since epoch. */
  resetsAt?: number;
}

/** The engine's windows as the protocol takes them (at most 8, sane values only). */
export function limitWindows(rateLimits: readonly EngineRateLimit[]): LimitWindow[] {
  const windows: LimitWindow[] = [];
  for (const limit of rateLimits.slice(0, 8)) {
    if (typeof limit.kind !== "string" || limit.kind === "") {
      continue;
    }
    if (typeof limit.percentUsed !== "number" || !Number.isFinite(limit.percentUsed)) {
      continue;
    }
    const at = limit.resetsAt === undefined ? Number.NaN : Date.parse(limit.resetsAt);
    windows.push({
      kind: limit.kind.slice(0, 40),
      percentUsed: Math.max(0, limit.percentUsed),
      ...(Number.isFinite(at) && at > 0 && { resetsAt: at }),
    });
  }
  return windows;
}

/**
 * The reading to report. A window at 100% is a usage limit until its reset
 * (the latest of the full ones); so is a `rate_limit` stop failure while one
 * is full (`limitedUntil`, kept by the plugin). A `rate_limit` failure with no
 * full window is a plain 429, which the engine retries: no limit.
 */
export function limitsReport(
  windows: readonly LimitWindow[],
  now: number,
  limitedUntil?: number,
): LimitsReport {
  let resetsAt: number | undefined;
  let full = false;
  for (const window of windows) {
    if (window.percentUsed >= 100) {
      full = true;
      if (window.resetsAt !== undefined && window.resetsAt > now) {
        resetsAt = Math.max(resetsAt ?? 0, window.resetsAt);
      }
    }
  }
  if (limitedUntil !== undefined && limitedUntil > now) {
    resetsAt = Math.max(resetsAt ?? 0, limitedUntil);
    full = true;
  }
  return {
    windows: [...windows],
    limited: full,
    ...(full && resetsAt !== undefined && { resetsAt }),
  };
}

/** When a `rate_limit` stop failure is a usage limit: the reset of its full window, if any. */
export function usageLimitReset(windows: readonly LimitWindow[], now: number): number | undefined {
  let resetsAt: number | undefined;
  for (const window of windows) {
    if (window.percentUsed >= 100 && window.resetsAt !== undefined && window.resetsAt > now) {
      resetsAt = Math.max(resetsAt ?? 0, window.resetsAt);
    }
  }
  return resetsAt;
}
