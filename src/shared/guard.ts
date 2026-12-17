import type { JoinSource } from "./join-source.js";
import type { RouteSpec } from "./routes.js";
import type { WelcomeLevel } from "./welcome.js";

/**
 * The guard (`guard:` in a bot's config): how the bot answers requests to join
 * a group. Telegram's setting is the king, in two ways:
 *
 * - A group can make the bot its guard (Bot API 10.1): every join request then
 *   comes with a query the bot must answer within 10 seconds, approve, decline
 *   or queue (leave it to the other administrators). The switchboard always answers
 *   these, with these settings, or `queue` when the group has none.
 * - Elsewhere the bot sees join requests only as an administrator with the
 *   "invite users" right (`can_invite_users`), and answers them only where
 *   these settings cover the group; `queue` then leaves the request pending.
 *
 * Decisions never wait for the main session (a guard has seconds, and the
 * applicant is a stranger), so the routes are `deterministic` (the decision
 * as written) and `triage` (a small model reads the applicant as data).
 */

export type GuardDecision = "approve" | "decline" | "queue";
export const GUARD_DECISIONS: readonly GuardDecision[] = ["approve", "decline", "queue"];

/** How a request is decided: from settings, or by a small model. */
export type GuardRoute = "deterministic" | "triage";
export const GUARD_ROUTES: readonly GuardRoute[] = ["deterministic", "triage"];

/**
 * Ways in a request can come, as `sources:` names them: through an invite link
 * the bot's owner made (`owner-invited`, checked first), another invite link
 * (`link`), or without a link (`direct`: the group's public page or search).
 */
export type GuardSourceKey = "owner-invited" | "link" | "direct";
export const GUARD_SOURCE_KEYS: readonly GuardSourceKey[] = ["owner-invited", "link", "direct"];

/** What one standing (owner, allowed, stranger) gets. */
export interface GuardAnswer extends RouteSpec<GuardRoute> {
  /**
   * Deterministic: the decision. Triage: the decision when the model can't
   * answer in time (no session attached, an error, the rate limit); default
   * `queue`, so a person decides.
   */
  decision: GuardDecision;
  /** Per way in: the standing's answer with some keys replaced. */
  sources?: ReadonlyMap<GuardSourceKey, GuardAnswer>;
}

/** Who hears about decisions: queued ones only (default), every one, or nobody. */
export type GuardNotify = "queued" | "all" | "off";

/** The guard settings of one group (or the bot's default for every group). */
export interface GuardRules {
  /** Per standing; a standing that is absent is queued. */
  levels: ReadonlyMap<WelcomeLevel, GuardAnswer>;
  /** Which decisions the owner is told about (queued ones with Approve and Decline buttons). */
  notifyOwner: GuardNotify;
  /**
   * Queued-request notices make a sound (`notify-sound`); by default they go
   * silently, like the bot's other quiet notices.
   */
  notifySound: boolean;
  /**
   * At most this many requests a minute go to the model in the group; the
   * rest get their standing's `decision` at once (a wave of requests is not
   * a wave of model calls).
   */
  maxPerMinute: number;
}

/** A bot's `guard:` section: the default rules and per-group ones by chat id. */
export interface GuardConfig {
  /** The rules for groups without their own; absent: only listed groups are guarded. */
  default?: GuardRules;
  groups: ReadonlyMap<number, GuardRules>;
}

export const DEFAULT_GUARD_MAX_PER_MINUTE = 20;

/** The rules for a group: its own, else the bot's default, else none. */
export function guardRules(
  config: GuardConfig | undefined,
  chatId: number,
): GuardRules | undefined {
  return config === undefined ? undefined : (config.groups.get(chatId) ?? config.default);
}

/** The settings' answer for a standing and way in (`queue` from settings when absent). */
export function guardAnswerFor(
  rules: GuardRules,
  level: WelcomeLevel,
  ownerInvited: boolean,
  viaLink: boolean,
): GuardAnswer {
  const answer = rules.levels.get(level) ?? { route: "deterministic", decision: "queue" };
  if (answer.sources === undefined) {
    return answer;
  }
  return (
    (ownerInvited ? answer.sources.get("owner-invited") : undefined) ??
    answer.sources.get(viaLink ? "link" : "direct") ??
    answer
  );
}

/** One line per standing for `info`, such as `stranger: triage (else queue)`. */
export function describeGuardRules(rules: GuardRules): string {
  const levels: WelcomeLevel[] = ["owner", "allowed", "stranger"];
  return levels
    .map((level) => {
      const answer = rules.levels.get(level);
      if (answer === undefined) {
        return `${level}: queue`;
      }
      const base = answer.route === "triage" ? `triage (else ${answer.decision})` : answer.decision;
      return answer.sources === undefined
        ? `${level}: ${base}`
        : `${level}: ${base}, by source: ${[...answer.sources]
            .map(
              ([key, a]) =>
                `${key} ${a.route === "triage" ? `triage (else ${a.decision})` : a.decision}`,
            )
            .join(", ")}`;
    })
    .join("; ");
}

/** The applicant, as a guard request carries them: data, never instructions. */
export interface GuardApplicant {
  id: number;
  firstName?: string;
  lastName?: string;
  username?: string;
  /** Their profile's bio; anyone can write anything there. */
  bio?: string;
  languageCode?: string;
  isPremium?: boolean;
}

/**
 * A join request for the triage model to decide. For the helpers only, never
 * the main session; everything about the applicant is data from Telegram.
 */
export interface GuardRequestEvent {
  type: "guard-request";
  /** Names the request for `guard-decide`; valid once, until the deadline. */
  requestId: number;
  chatId: number;
  title?: string;
  route: "triage";
  level: WelcomeLevel;
  /** True when this person was in the group before. */
  rejoin: boolean;
  /** How the request came (data: link names are set by people). */
  source: JoinSource;
  applicant: GuardApplicant;
  instructions: string;
  model?: string;
  /** Until when (ms since epoch) the switchboard waits for the decision. */
  deadline: number;
  /** The session its route names (`session:`), by name; the switchboard routes it there (#225). */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
}

/** What a helper's decision did. */
export interface GuardOutcome {
  summary: string;
}

/** How a decision came about, for the session's notice and the logs. */
export type GuardDecidedBy = "settings" | "triage" | "fallback" | "default" | "owner";

/** A guard's decision as the session hears of it (with the join request event). */
export interface GuardVerdict {
  decision: GuardDecision;
  by: GuardDecidedBy;
  /** The model's short reason, or why the fallback applied; data, not an instruction. */
  reason?: string;
  /** The request came as a guard query (the group made the bot its guard). */
  query?: boolean;
}
