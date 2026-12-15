import { clockText } from "./clock.js";

/**
 * A session's subscription budget (the `budget` fact,
 * docs/design/session-metadata.md): how much of each usage window its account
 * has used, as the session's own CLI reports it. Read from three places:
 *
 * - the usage reports teleclaude already gets (the plugin's `ctl limits`, the
 *   wrapper's `rate_limit_event`): {@link budgetFromLimits};
 * - `claude -p /usage`, polled by the bridge: {@link budgetFromUsageOutput};
 * - `codex app-server`'s `account/rateLimits/read`, polled by the bridge for a
 *   session on Codex models: {@link budgetFromCodex}.
 *
 * Only the windows a source reports are kept, never zeros for missing ones.
 */
export interface BudgetFact {
  /** Whose CLI reported it. */
  source: BudgetSource;
  windows: BudgetWindow[];
  /** Whether the account is out of usage now. */
  limited: boolean;
  /** When the limit lifts, ms since epoch (with `limited`). */
  resetsAt?: number;
  /** Usage credits: Claude's extra usage this month, or Codex's credit balance. */
  credits?: BudgetCredits;
  /** When it was measured, ms since epoch. */
  at: number;
}

export type BudgetSource = "claude" | "codex";
export const BUDGET_SOURCES: readonly BudgetSource[] = ["claude", "codex"];

export type BudgetSeverity = "normal" | "warning" | "critical";
export const BUDGET_SEVERITIES: readonly BudgetSeverity[] = ["normal", "warning", "critical"];

export interface BudgetWindow {
  /** `five_hour`, `seven_day`, `seven_day:<model>`, `spend_limit`, ... */
  kind: string;
  /** How it is named when the kind alone doesn't say (a model's weekly window: `Opus`). */
  label?: string;
  /** How much of it is used, 0 to 100 (past 100 on an exceeded spend limit). */
  percent: number;
  /** When it resets, ms since epoch. */
  resetsAt?: number;
  /** The level the source gives it, when it gives one (Claude's `/usage` does). */
  severity?: BudgetSeverity;
}

export interface BudgetCredits {
  /** Claude: used this month, in minor units (cents). */
  usedMinor?: number;
  /** Claude: the monthly cap, in minor units; absent when there is none. */
  limitMinor?: number;
  /** Claude: the currency (`USD`). */
  currency?: string;
  /** Claude: whether extra usage is turned on. */
  enabled?: boolean;
  /** Codex: the credit balance, as reported. */
  balance?: string;
  /** Codex: credits without a limit. */
  unlimited?: boolean;
}

/** Without a severity from the source: warning from 75%, critical from 90% (Claude's own meter). */
export const WARNING_PERCENT = 75;
export const CRITICAL_PERCENT = 90;

/** At most this many windows are kept. */
const MAX_WINDOWS = 16;
/** A window's kind and label, and the credits' strings, are short. */
const MAX_TEXT = 40;

/** A window's level: the source's severity, else by its percentage. */
export function levelOf(window: BudgetWindow): BudgetSeverity {
  if (window.severity !== undefined) {
    return window.severity;
  }
  if (window.percent >= CRITICAL_PERCENT) {
    return "critical";
  }
  return window.percent >= WARNING_PERCENT ? "warning" : "normal";
}

/** The order of the levels: normal 0, warning 1, critical 2. */
export function levelRank(level: BudgetSeverity): number {
  return BUDGET_SEVERITIES.indexOf(level);
}

/** Validates a budget fact (from a request or the store). Throws with what is wrong. */
export function parseBudgetFact(value: unknown, where = "budget"): BudgetFact {
  const record = objectOf(value, where);
  const source = record.source;
  if (typeof source !== "string" || !(BUDGET_SOURCES as readonly string[]).includes(source)) {
    throw new Error(`${where}.source must be one of ${BUDGET_SOURCES.join(", ")}`);
  }
  if (!Array.isArray(record.windows) || record.windows.length > MAX_WINDOWS) {
    throw new Error(`${where}.windows must be a list of at most ${MAX_WINDOWS}`);
  }
  const windows = record.windows.map((item, index) =>
    parseWindow(item, `${where}.windows[${index}]`),
  );
  if (typeof record.limited !== "boolean") {
    throw new Error(`${where}.limited must be true or false`);
  }
  const fact: BudgetFact = {
    source: source as BudgetSource,
    windows,
    limited: record.limited,
    at: count(record.at, `${where}.at`),
  };
  if (record.resetsAt !== undefined) {
    fact.resetsAt = count(record.resetsAt, `${where}.resetsAt`);
  }
  if (record.credits !== undefined) {
    fact.credits = parseCredits(record.credits, `${where}.credits`);
  }
  return fact;
}

function parseWindow(value: unknown, where: string): BudgetWindow {
  const record = objectOf(value, where);
  const window: BudgetWindow = {
    kind: text(record.kind, `${where}.kind`),
    percent: percent(record.percent, `${where}.percent`),
  };
  if (record.label !== undefined) {
    window.label = text(record.label, `${where}.label`);
  }
  if (record.resetsAt !== undefined) {
    window.resetsAt = count(record.resetsAt, `${where}.resetsAt`);
  }
  if (record.severity !== undefined) {
    if (!(BUDGET_SEVERITIES as readonly unknown[]).includes(record.severity)) {
      throw new Error(`${where}.severity must be one of ${BUDGET_SEVERITIES.join(", ")}`);
    }
    window.severity = record.severity as BudgetSeverity;
  }
  return window;
}

function parseCredits(value: unknown, where: string): BudgetCredits {
  const record = objectOf(value, where);
  const credits: BudgetCredits = {};
  if (record.usedMinor !== undefined) {
    credits.usedMinor = count(record.usedMinor, `${where}.usedMinor`);
  }
  if (record.limitMinor !== undefined) {
    credits.limitMinor = count(record.limitMinor, `${where}.limitMinor`);
  }
  if (record.currency !== undefined) {
    credits.currency = text(record.currency, `${where}.currency`);
  }
  if (record.balance !== undefined) {
    credits.balance = text(record.balance, `${where}.balance`);
  }
  for (const key of ["enabled", "unlimited"] as const) {
    const flag = record[key];
    if (flag !== undefined) {
      if (typeof flag !== "boolean") {
        throw new Error(`${where}.${key} must be true or false`);
      }
      credits[key] = flag;
    }
  }
  return credits;
}

/** A usage report's window (the `limits` request), as {@link budgetFromLimits} takes it. */
export interface LimitsWindow {
  kind: string;
  percentUsed: number;
  resetsAt?: number;
}

/** A budget from a usage report teleclaude already gets (the plugin's or the wrapper's). */
export function budgetFromLimits(
  windows: readonly LimitsWindow[],
  limited: boolean,
  resetsAt: number | undefined,
  at: number,
): BudgetFact {
  return {
    source: "claude",
    windows: windows.slice(0, MAX_WINDOWS).map((window) => ({
      kind: window.kind.slice(0, MAX_TEXT),
      percent: clampPercent(window.percentUsed),
      ...(window.resetsAt !== undefined && { resetsAt: window.resetsAt }),
    })),
    limited,
    ...(limited && resetsAt !== undefined && { resetsAt }),
    at,
  };
}

/**
 * The budget in `claude -p --output-format stream-json --verbose "/usage"`'s
 * output: the `usage_report` its synthetic assistant message carries.
 * Undefined when there is none (an API key, or a token without the profile
 * scope, has no plan windows).
 */
export function budgetFromUsageOutput(output: string, at: number): BudgetFact | undefined {
  for (const line of output.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      continue;
    }
    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const report = usageReportOf(record);
    if (report !== undefined) {
      return budgetFromUsageReport(report, at);
    }
  }
  return undefined;
}

/** The `usage_report` of a stream-json record, wherever the message puts it. */
function usageReportOf(record: unknown): unknown {
  if (!isObject(record)) {
    return undefined;
  }
  if (isObject(record.usage_report)) {
    return record.usage_report;
  }
  if (isObject(record.message) && isObject(record.message.usage_report)) {
    return record.message.usage_report;
  }
  return undefined;
}

/**
 * A budget from Claude's `usage_report` (experimental, so read leniently):
 * `rate_limits.limits[]` rows (`session` is the 5-hour window, `weekly_all`
 * the week, `weekly_scoped` a model's week) and `extra_usage` (usage credits
 * this month, in cents).
 */
export function budgetFromUsageReport(report: unknown, at: number): BudgetFact | undefined {
  if (!isObject(report) || !isObject(report.rate_limits)) {
    return undefined;
  }
  const rateLimits = report.rate_limits;
  const rows = Array.isArray(rateLimits.limits) ? rateLimits.limits : [];
  const windows: BudgetWindow[] = [];
  for (const row of rows) {
    if (!isObject(row) || typeof row.percent !== "number" || !Number.isFinite(row.percent)) {
      continue;
    }
    const named = claudeWindowKind(row);
    if (named === undefined || windows.some((window) => window.kind === named.kind)) {
      continue;
    }
    const resetsAt = isoMs(row.resets_at);
    const severity = (BUDGET_SEVERITIES as readonly unknown[]).includes(row.severity)
      ? (row.severity as BudgetSeverity)
      : undefined;
    windows.push({
      ...named,
      percent: clampPercent(row.percent),
      ...(resetsAt !== undefined && { resetsAt }),
      ...(severity !== undefined && { severity }),
    });
    if (windows.length === MAX_WINDOWS) {
      break;
    }
  }
  const extra = isObject(rateLimits.extra_usage)
    ? rateLimits.extra_usage
    : isObject(report.extra_usage)
      ? report.extra_usage
      : undefined;
  const credits = extra === undefined ? undefined : claudeCredits(extra);
  if (windows.length === 0 && credits === undefined) {
    return undefined;
  }
  const full = windows.filter((window) => window.percent >= 100);
  const resetsAt = latest(full.map((window) => window.resetsAt));
  return {
    source: "claude",
    windows,
    limited: full.length > 0,
    ...(resetsAt !== undefined && { resetsAt }),
    ...(credits !== undefined && { credits }),
    at,
  };
}

function claudeWindowKind(
  row: Record<string, unknown>,
): { kind: string; label?: string } | undefined {
  switch (row.kind) {
    case "session":
      return { kind: "five_hour" };
    case "weekly_all":
      return { kind: "seven_day" };
    case "weekly_scoped": {
      const scope = isObject(row.scope) ? row.scope : {};
      const name =
        (isObject(scope.model) && typeof scope.model.display_name === "string"
          ? scope.model.display_name
          : undefined) ??
        (isObject(scope.surface) && typeof scope.surface.display_name === "string"
          ? scope.surface.display_name
          : undefined);
      if (name === undefined || name.trim() === "") {
        return undefined;
      }
      const label = name.trim().slice(0, MAX_TEXT);
      const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      return { kind: `seven_day:${slug}`.slice(0, MAX_TEXT), label };
    }
    default:
      return typeof row.kind === "string" && row.kind !== ""
        ? { kind: row.kind.slice(0, MAX_TEXT) }
        : undefined;
  }
}

function claudeCredits(extra: Record<string, unknown>): BudgetCredits | undefined {
  const used = extra.used_credits;
  if (typeof used !== "number" || !Number.isFinite(used)) {
    return undefined;
  }
  const limit = extra.monthly_limit;
  return {
    usedMinor: Math.max(0, Math.round(used)),
    ...(typeof limit === "number" &&
      Number.isFinite(limit) && { limitMinor: Math.max(0, Math.round(limit)) }),
    ...(typeof extra.currency === "string" &&
      extra.currency !== "" && { currency: extra.currency.slice(0, MAX_TEXT) }),
    ...(typeof extra.is_enabled === "boolean" && { enabled: extra.is_enabled }),
  };
}

/**
 * A budget from `codex app-server`'s `account/rateLimits/read` result:
 * `rateLimits.primary` and `.secondary` (`usedPercent`, `windowDurationMins`,
 * `resetsAt` in seconds), `credits`, and whether the account is limited
 * (`rateLimitReachedType`, `spendControlReached`, `ordinaryUsageAllowed`).
 */
export function budgetFromCodex(result: unknown, at: number): BudgetFact | undefined {
  if (!isObject(result) || !isObject(result.rateLimits)) {
    return undefined;
  }
  const limits = result.rateLimits;
  const windows: BudgetWindow[] = [];
  for (const slot of [limits.primary, limits.secondary]) {
    if (!isObject(slot) || typeof slot.usedPercent !== "number") {
      continue;
    }
    if (!Number.isFinite(slot.usedPercent)) {
      continue;
    }
    const kind = codexWindowKind(slot.windowDurationMins);
    if (windows.some((window) => window.kind === kind)) {
      continue;
    }
    const resetsAt = secondsMs(slot.resetsAt);
    windows.push({
      kind,
      percent: clampPercent(slot.usedPercent),
      ...(resetsAt !== undefined && { resetsAt }),
    });
  }
  let credits: BudgetCredits | undefined;
  if (isObject(limits.credits)) {
    const { balance, unlimited, hasCredits } = limits.credits;
    if (unlimited === true) {
      credits = { unlimited: true };
    } else if (typeof balance === "string" || typeof balance === "number") {
      credits = { balance: String(balance).slice(0, MAX_TEXT) };
    } else if (hasCredits === false) {
      credits = { balance: "0" };
    }
  }
  const reached =
    (typeof limits.rateLimitReachedType === "string" && limits.rateLimitReachedType !== "") ||
    limits.spendControlReached === true ||
    result.ordinaryUsageAllowed === false;
  const full = windows.filter((window) => window.percent >= 100);
  const limited = reached || full.length > 0;
  if (windows.length === 0 && credits === undefined && !limited) {
    return undefined;
  }
  const resetsAt = limited
    ? latest((full.length > 0 ? full : windows).map((window) => window.resetsAt))
    : undefined;
  return {
    source: "codex",
    windows,
    limited,
    ...(resetsAt !== undefined && { resetsAt }),
    ...(credits !== undefined && { credits }),
    at,
  };
}

function codexWindowKind(minutes: unknown): string {
  if (minutes === 300) {
    return "five_hour";
  }
  if (minutes === 10080) {
    return "seven_day";
  }
  return typeof minutes === "number" && Number.isSafeInteger(minutes) && minutes > 0
    ? `${minutes}_min`
    : "window";
}

/** A window's short name: `5h`, `week`, `week (Opus)`, `spend`. */
export function windowName(window: BudgetWindow): string {
  const scoped = /^seven_day[:_](.+)$/.exec(window.kind);
  switch (window.kind) {
    case "five_hour":
      return "5h";
    case "seven_day":
      return "week";
    case "spend_limit":
      return "spend";
  }
  if (scoped !== null) {
    return `week (${window.label ?? scoped[1]})`;
  }
  const minutes = /^(\d+)_min$/.exec(window.kind);
  if (minutes !== null) {
    const value = Number(minutes[1]);
    return value % 60 === 0 ? `${value / 60}h` : `${value}m`;
  }
  return window.label ?? window.kind;
}

/** The window closest to its limit. */
export function fullestWindow(fact: BudgetFact): BudgetWindow | undefined {
  let fullest: BudgetWindow | undefined;
  for (const window of fact.windows) {
    if (fullest === undefined || window.percent > fullest.percent) {
      fullest = window;
    }
  }
  return fullest;
}

/**
 * The budget on a line, for `/teleclaude status` and `/info`:
 * `5h 23% · week 41% (resets Mon 06:00) · credits $0/$100 this month`, the
 * fullest window with when it resets; `out of usage until 14:00 · ...` first
 * while limited.
 */
export function budgetText(fact: BudgetFact, now: number, timeZone?: string): string {
  const parts: string[] = [];
  if (fact.limited) {
    parts.push(`out of usage${untilText(fact.resetsAt, now, timeZone)}`);
  }
  const fullest = fullestWindow(fact);
  for (const window of fact.windows) {
    const resets =
      window === fullest && window.resetsAt !== undefined
        ? ` (resets ${clockText(window.resetsAt, now, timeZone)})`
        : "";
    parts.push(`${windowName(window)} ${percentText(window.percent)}${resets}`);
  }
  const credits = fact.credits === undefined ? undefined : creditsText(fact.credits);
  if (credits !== undefined) {
    parts.push(credits);
  }
  return parts.length === 0 ? "no windows reported" : parts.join(" · ");
}

/** The budget in a few words, for lists: the fullest window, or `out of usage until 14:00`. */
export function budgetSummary(
  fact: BudgetFact,
  now: number,
  timeZone?: string,
): string | undefined {
  if (fact.limited) {
    return `out of usage${untilText(fact.resetsAt, now, timeZone)}`;
  }
  const fullest = fullestWindow(fact);
  return fullest === undefined
    ? undefined
    : `${windowName(fullest)} ${percentText(fullest.percent)}`;
}

function untilText(resetsAt: number | undefined, now: number, timeZone?: string): string {
  return resetsAt === undefined ? "" : ` until ${clockText(resetsAt, now, timeZone)}`;
}

function percentText(percent: number): string {
  return `${Math.round(percent)}%`;
}

/** `credits $0/$100 this month`, `credits $12.50 this month (off)`, `credits 42`, `credits unlimited`. */
export function creditsText(credits: BudgetCredits): string | undefined {
  if (credits.unlimited === true) {
    return "credits unlimited";
  }
  if (credits.balance !== undefined) {
    return `credits ${credits.balance}`;
  }
  if (credits.usedMinor === undefined) {
    return undefined;
  }
  const money = (minor: number): string => {
    const units = minor / 100;
    const amount = Number.isInteger(units) ? String(units) : units.toFixed(2);
    const currency = credits.currency ?? "USD";
    return currency === "USD" ? `$${amount}` : `${amount} ${currency}`;
  };
  const limit = credits.limitMinor === undefined ? "" : `/${money(credits.limitMinor)}`;
  const off = credits.enabled === false ? " (off)" : "";
  return `credits ${money(credits.usedMinor)}${limit} this month${off}`;
}

function objectOf(value: unknown, where: string): Record<string, unknown> {
  if (!isObject(value)) {
    throw new Error(`${where} must be an object`);
  }
  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, where: string): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > MAX_TEXT) {
    throw new Error(`${where} must be 1-${MAX_TEXT} characters`);
  }
  return value;
}

function percent(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1000) {
    throw new Error(`${where} must be a number from 0 to 1000`);
  }
  return value;
}

function count(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${where} must be a whole number, 0 or more`);
  }
  return value;
}

function clampPercent(value: number): number {
  return Math.min(1000, Math.max(0, Math.round(value * 10) / 10));
}

function isoMs(value: unknown): number | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : undefined;
}

function secondsMs(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value * 1000)
    : undefined;
}

function latest(values: readonly (number | undefined)[]): number | undefined {
  let found: number | undefined;
  for (const value of values) {
    if (value !== undefined) {
      found = Math.max(found ?? 0, value);
    }
  }
  return found;
}
