import type { TextFormat } from "./format.js";
import type { RouteSpec } from "./routes.js";

/**
 * Group boosts (`boosts:` in a bot's settings): optional thanks to the person
 * who boosted a group, and an optional notice to the owner. Both are off by
 * default; the switchboard records boosts either way.
 */

/**
 * Routes a thanks may take. Only `deterministic` for now: a booster's name is
 * someone else's text, so thanks never reach the main session (`agent`), and
 * helper-written thanks (`triage`, `delegate`) are a later addition.
 */
export type BoostThanksRoute = "deterministic";
export const BOOST_THANKS_ROUTES: readonly BoostThanksRoute[] = ["deterministic"];

export type BoostVisibility = "public" | "ephemeral";

/** A thanks to post when someone boosts a group. */
export interface BoostThanks extends RouteSpec<BoostThanksRoute> {
  /** The text, with placeholders ({@link BOOST_PLACEHOLDERS}). */
  text: string;
  format?: TextFormat;
  /** Default `ephemeral`: only the booster sees it. */
  visibility: BoostVisibility;
  /** Forum topic to post in; absent: General. */
  topic?: number;
}

/** What happens on a boost in one group (or by default). */
export interface BoostRules {
  thanks?: BoostThanks;
  /** Send the owner a silent notice of each boost and removal. */
  notifyOwner: boolean;
}

export interface BoostConfig {
  /** Rules for every group without its own entry. */
  default?: BoostRules;
  groups: Map<number, BoostRules>;
}

/** The rules for one group, if any. */
export function boostRules(
  config: BoostConfig | undefined,
  chatId: number,
): BoostRules | undefined {
  return config?.groups.get(chatId) ?? config?.default;
}

/** The placeholders a thanks may use. */
export const BOOST_PLACEHOLDERS = ["name", "first_name", "username", "group", "count"] as const;
export type BoostPlaceholder = (typeof BOOST_PLACEHOLDERS)[number];
export type BoostValues = Record<BoostPlaceholder, string>;

/** Where a boost came from (Bot API ChatBoostSource). */
export type BoostSource = "premium" | "gift_code" | "giveaway" | "unknown";
export const BOOST_SOURCES: readonly BoostSource[] = ["premium", "gift_code", "giveaway"];
