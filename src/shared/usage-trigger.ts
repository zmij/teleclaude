/**
 * What started a piece of metered work (docs/metering.md#what-started-it): the
 * trigger's kind, its identity where it has one, the person behind it where
 * there is one, and the chat or topic it came from. The switchboard works it
 * out from what it delivered to the session (src/switchboard/usage-triggers.ts),
 * never from the session's word; no message text.
 */

/**
 * The kinds of trigger:
 *
 * - `owner`, `user`, `creator`: a person's message (or press, vote, edit,
 *   request): the bot's owner, someone with access, one of the bot's creators;
 * - `peer-bot`: a message from a peer bot the owner allowed;
 * - `role`: a session's multicast to one role this session holds, or a role's
 *   work to route (a role pick);
 * - `multicast`: another session's multicast to several sessions;
 * - `session`: another session's message to this one;
 * - `timer`: a timer that fired;
 * - `watch`: a watch's event (GitHub, an extension's event source) or their backlog;
 * - `app`: a Mini App's request to a model route;
 * - `command`: a command program's (or a job's) request to the session;
 * - `inline`: picking an inline keyword for what someone typed (inline discovery);
 * - `runner`: the runner's own turn (`/recap` for a brief);
 * - `telegram`: something Telegram reported with no person named (an
 *   anonymous reaction, a closed poll, a membership change);
 * - `unknown`: nothing the switchboard delivered (the session's terminal), or
 *   usage recorded before attribution.
 */
export const USAGE_TRIGGER_KINDS = [
  "owner",
  "user",
  "creator",
  "peer-bot",
  "role",
  "multicast",
  "session",
  "timer",
  "watch",
  "app",
  "command",
  "inline",
  "runner",
  "telegram",
  "unknown",
] as const;
export type UsageTriggerKind = (typeof USAGE_TRIGGER_KINDS)[number];

/** What started a piece of work. */
export interface UsageTrigger {
  kind: UsageTriggerKind;
  /**
   * The trigger's identity, where it has one: a timer's id, a watch
   * (`github:owner/repo`), an app's id, a command's name, a role, a
   * multicast's target, the sending session's name, a peer bot's id, the
   * runner's work (`recap`). Never a person's id: that is `user`.
   */
  id?: string;
  /** The Telegram id of the person behind it, where there is one. */
  user?: number;
  /** The chat it came from, and the topic in it. */
  chatId?: number;
  threadId?: number;
}

/** Nothing known started the work. */
export const UNKNOWN_TRIGGER: UsageTrigger = { kind: "unknown" };

/**
 * Side work the plugin meters on its own, which the switchboard cannot tell
 * from the session's other work by the order of what it delivered: the
 * runner's recap turn, an inline keyword pick, a role pick, an edit judged,
 * an extension's side task (`helpers.ask` with `side`).
 * The plugin names which; the switchboard says what started it.
 */
export const METER_WORKS = [
  "recap",
  "inline-discover",
  "role-pick",
  "message-edit",
  "extension",
] as const;
export type MeterWork = (typeof METER_WORKS)[number];

/** The longest trigger id kept; longer ones are cut. */
export const MAX_TRIGGER_ID = 128;
