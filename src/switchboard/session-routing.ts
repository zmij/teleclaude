/**
 * Which session a Telegram message or event goes to, when several are
 * attached to one bot (#225, step 4). One function, applied in order:
 *
 * 1. topic: the owner's message in a session's own topic of the owner's chat
 *    goes to that session (General and Status are the front desk's);
 * 2. reply: a reply to a message a session sent goes to that session;
 * 3. target: what a route names a session for (`session:` on a watched tag
 *    or topic, a command, a GitHub watch, a widget or app handler, a welcome
 *    or guard helper) goes to that session, by its name;
 * 4. origin: a press, vote or app event on something a session made goes to
 *    that session (in private chats only the owner's presses);
 * 5. watch: a message delivered for a watched tag or topic goes to the
 *    session that set the watch (one session per watch);
 * 6. the front desk, the oldest attached session.
 *
 * A private chat with anyone but the owner always goes to the front desk,
 * whatever it replies to or presses; the front desk is then told which
 * session the reply or press was meant for.
 *
 * The facts (who made what, whose topic a thread is, who watches what) are
 * looked up by the server; this only decides, so the order is tested apart.
 */

import type { MeantFor, OfflineRule } from "../shared/protocol.js";

export type RoutingRule = "topic" | "reply" | "target" | "origin" | "watch" | "front-desk";

/** A session a rule names: its identity and name, and whether it is attached now. */
export interface RouteTarget<S> {
  identity?: string;
  name: string;
  /** The attached session; undefined while it is away. */
  session?: S;
  /**
   * A role's route (`role:`): the role. With no holder attached (no
   * `session`, no `identity`), it follows the role's offline rule.
   */
  role?: string;
  /** `all`: the other holders that get a copy. */
  also?: S[];
}

export interface RoutingFacts<S> {
  /** The session whose own topic the message is in (the owner's messages only). */
  topic?: RouteTarget<S> | undefined;
  /** The session that sent the message it replies to. */
  reply?: RouteTarget<S> | undefined;
  /**
   * The session the route names (`session:`), found by its name. Away, it
   * follows the offline rule, for events too (a made thing's events wait for
   * the session that made it; a named session's are routed like its messages).
   */
  target?: RouteTarget<S> | undefined;
  /** The session that made what an event is about (a message, poll, widget, app). */
  origin?: RouteTarget<S> | undefined;
  /** The session that set the watch a message was delivered for. */
  watch?: RouteTarget<S> | undefined;
  /** A private chat with someone other than the owner, or the owner's press in someone else's. */
  notOwner?: boolean;
  /**
   * What happens to a message for a session that is away: held for it
   * (`hold`, the default) or given to the front desk, marked (`front-desk`).
   * Events (presses, votes, app events) for an absent origin session are always held.
   */
  offline?: OfflineRule | ((identity: string) => OfflineRule);
  /** What happens to a role's work when no holder is attached (its `offline:`, else the bot's). */
  roleOffline?: (role: string) => OfflineRule;
  /** Whether this is an event (a press, vote, app event), not a message. */
  event?: boolean;
}

export type RouteDecision<S> =
  /** To this session (the front desk when `rule` is `front-desk`), noted when meant for another. */
  | {
      action: "deliver";
      rule: RoutingRule;
      session?: S;
      meantFor?: MeantFor;
      also?: S[];
      /** The role it was dispatched through (#255): the route named a role. */
      role?: string;
    }
  /** Kept for the absent session under this identity until it attaches again. */
  | { action: "hold"; rule: RoutingRule; identity: string; name: string }
  /** Kept for the role until a session holding it attaches. */
  | { action: "hold-role"; rule: RoutingRule; role: string };

const ORDER: readonly Exclude<RoutingRule, "front-desk">[] = [
  "topic",
  "reply",
  "target",
  "origin",
  "watch",
];

/** Decides where a message or event goes. `session` absent on a front-desk delivery: the front desk. */
export function decideRoute<S>(facts: RoutingFacts<S>): RouteDecision<S> {
  if (facts.notOwner === true) {
    // Someone else's private chat: only the front desk answers it.
    const meant = facts.reply ?? facts.target ?? facts.origin;
    return {
      action: "deliver",
      rule: "front-desk",
      ...(meant !== undefined && { meantFor: { session: meant.name, reason: "not-owner" } }),
    };
  }
  for (const rule of ORDER) {
    const target = facts[rule];
    if (target === undefined) {
      continue;
    }
    if (target.session !== undefined) {
      return {
        action: "deliver",
        rule,
        session: target.session,
        ...(target.also !== undefined && target.also.length > 0 && { also: target.also }),
        ...(target.role !== undefined && { role: target.role }),
      };
    }
    if (target.role !== undefined && target.identity === undefined) {
      // No session holding the role is attached: the role's offline rule.
      if ((facts.roleOffline?.(target.role) ?? "hold") === "hold") {
        return { action: "hold-role", rule, role: target.role };
      }
      return {
        action: "deliver",
        rule: "front-desk",
        meantFor: { session: target.name, role: target.role, reason: "offline" },
      };
    }
    if (target.identity === undefined) {
      // Away and unknown to the store: nobody to hold it for.
      continue;
    }
    const offline =
      typeof facts.offline === "function" ? facts.offline(target.identity) : facts.offline;
    if ((facts.event === true && rule !== "target") || (offline ?? "hold") === "hold") {
      return { action: "hold", rule, identity: target.identity, name: target.name };
    }
    return {
      action: "deliver",
      rule: "front-desk",
      meantFor: { session: target.name, reason: "offline" },
    };
  }
  return { action: "deliver", rule: "front-desk" };
}

/** Reads a session's offline rule from its recorded settings (`offline`), if it set one. */
export function offlineSetting(settings: string | undefined): OfflineRule | undefined {
  if (settings === undefined) {
    return undefined;
  }
  try {
    const value = (JSON.parse(settings) as { offline?: unknown }).offline;
    return value === "hold" || value === "front-desk" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The sessions a session's own widget handlers (widget_handler, in its
 * recorded settings) name for a widget type (#225): the type's own choice,
 * and its default (`*`); either undefined when it names none.
 */
export function widgetTargetSetting(
  settings: string | undefined,
  type: string,
): { type?: string; default?: string } {
  if (settings === undefined) {
    return {};
  }
  try {
    const handlers = (JSON.parse(settings) as { widgetHandlers?: unknown }).widgetHandlers;
    if (handlers === null || typeof handlers !== "object" || Array.isArray(handlers)) {
      return {};
    }
    const sessionOf = (entry: unknown): string | undefined => {
      const session = (entry as { session?: unknown } | null | undefined)?.session;
      return typeof session === "string" && session !== "" ? session : undefined;
    };
    const record = handlers as Record<string, unknown>;
    const own = type === "*" ? undefined : sessionOf(record[type]);
    const fallback = sessionOf(record["*"]);
    return {
      ...(own !== undefined && { type: own }),
      ...(fallback !== undefined && { default: fallback }),
    };
  } catch {
    return {};
  }
}
