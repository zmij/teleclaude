/**
 * Whether an API's refusal is believed: a usage limit, or a limit that lifts too far off to
 * retry inside, is checked against a fresh reading of the account's limits (the CLI's, as the
 * bridges poll it: src/bridge/budget.ts) before the session pauses for it.
 *
 * A provider's refusal can be stale or false: the Codex proxy (CLIProxyAPI) used to remember a
 * quota refusal and answer every request with it until the reset it read, long after the plan
 * had usage again (proxy.ts turns that off; restarting the proxy is the belt to it). A reading
 * that shows the account limited (or a window full) confirms the refusal; one that shows every
 * window short of full contradicts it, and the runner tries again soon instead of pausing for
 * hours, a few times at most (see {@link MAX_SUSPECT_RETRIES}).
 */
import type { BudgetFact, BudgetSource, BudgetWindow } from "../shared/budget.js";
import { windowName } from "../shared/budget.js";

/** The oldest reading that may confirm or contradict a refusal. */
export const FRESH_LIMITS_MS = 2 * 60_000;
/** The wait before trying again after a refusal the limits contradict. */
export const SUSPECT_RETRY_MS = 30_000;
/**
 * Refusals in a row that a fresh reading contradicts, each tried again after
 * {@link SUSPECT_RETRY_MS}, before the next one is believed (and the mismatch named).
 */
export const MAX_SUSPECT_RETRIES = 2;
/** A reading's reset further than this from the error's disagrees with it. */
export const RESET_AGREE_MS = 5 * 60_000;

/** Whose limits answer for a provider: the Codex CLI's for Codex, else claude's `/usage`. */
export function limitsSourceOf(provider: string | undefined): BudgetSource {
  return provider === "codex" ? "codex" : "claude";
}

/** What a reading says of a refusal. */
export type RefusalCheck =
  /** No reading to go by: the refusal is believed. */
  | { verdict: "none"; why: string }
  /** The account is limited, or a window is full: the refusal is right. */
  | { verdict: "confirms"; fact: BudgetFact; shows: string }
  /** Every window is short of full and the account isn't limited: the refusal is suspect. */
  | { verdict: "contradicts"; fact: BudgetFact; shows: string };

/** What a reading says of a refusal, for the provider's `source`, at `now`. */
export function checkRefusal(
  fact: BudgetFact | undefined,
  source: BudgetSource,
  now: number,
): RefusalCheck {
  if (fact === undefined) {
    return { verdict: "none", why: "no reading of the limits" };
  }
  if (fact.source !== source) {
    return { verdict: "none", why: `the reading is ${fact.source}'s, not ${source}'s` };
  }
  if (now - fact.at > FRESH_LIMITS_MS) {
    return { verdict: "none", why: "the reading is not fresh" };
  }
  const shows = limitsShown(fact);
  if (fact.limited || fact.windows.some((window) => window.percent >= 100)) {
    return { verdict: "confirms", fact, shows };
  }
  if (fact.windows.length === 0) {
    return { verdict: "none", why: "the reading has no windows" };
  }
  return { verdict: "contradicts", fact, shows };
}

/** A window as the owner reads it: "the 5-hour window", "the weekly window", "the 2h window". */
function windowTitle(window: BudgetWindow): string {
  switch (window.kind) {
    case "five_hour":
      return "the 5-hour window";
    case "seven_day":
      return "the weekly window";
    case "spend_limit":
      return "the spend limit";
  }
  return `the ${windowName(window)} window`;
}

/** "the 5-hour window at 27% used, the weekly window at 41%"; "the account limited" first. */
export function limitsShown(fact: BudgetFact): string {
  const parts = fact.windows.map(
    (window, i) =>
      `${windowTitle(window)} at ${Math.round(window.percent)}%${i === 0 ? " used" : ""}`,
  );
  if (fact.limited) {
    parts.unshift("the account limited");
  }
  return parts.length === 0 ? "nothing" : parts.join(", ");
}

/** When the limit lifts, between the error's word and a reading's, and whose it is. */
export interface ChosenReset {
  at?: number;
  from: "error" | "limits" | "none";
  /** The error said another time (further than {@link RESET_AGREE_MS} off). */
  disagree?: boolean;
}

/**
 * The reset to wait for: the reading's when the error gives none or disagrees with it (the
 * reading is the account's own), else the error's.
 */
export function chooseReset(
  errorAt: number | undefined,
  limitsAt: number | undefined,
): ChosenReset {
  if (limitsAt === undefined) {
    return errorAt === undefined ? { from: "none" } : { at: errorAt, from: "error" };
  }
  if (errorAt === undefined) {
    return { at: limitsAt, from: "limits" };
  }
  if (Math.abs(errorAt - limitsAt) > RESET_AGREE_MS) {
    return { at: limitsAt, from: "limits", disagree: true };
  }
  return { at: errorAt, from: "error" };
}

/** When the account's limits lift, by the reading: its own reset, else its full windows'. */
export function limitsResetOf(fact: BudgetFact): number | undefined {
  if (fact.resetsAt !== undefined) {
    return fact.resetsAt;
  }
  let latest: number | undefined;
  for (const window of fact.windows) {
    if (window.percent >= 100 && window.resetsAt !== undefined) {
      latest = latest === undefined ? window.resetsAt : Math.max(latest, window.resetsAt);
    }
  }
  return latest;
}

/**
 * Said of a Codex reading: it is the Codex CLI's sign-in, which may be another account than
 * the proxy's.
 */
export const CODEX_READING_NOTE =
  "the Codex CLI's sign-in, which can be another account than the proxy's";
