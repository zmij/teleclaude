/**
 * The switchboard's own messages (notices it sends on its own, not a session's
 * text) and whether each makes a sound. One table, so the policy lives in one
 * place and call sites only name the kind.
 *
 * Silent (Telegram's `disable_notification`) still delivers the message, the
 * banner and the unread badge; it only drops the sound and vibration.
 */
export type NoticeKind =
  /** A session attached (by request, or taking the bot over). */
  | "attached"
  /** A session attached again after a switchboard restart. */
  | "reattached"
  /** The attached session detached on purpose. */
  | "detached"
  /** The attached session's connection closed (it ended or crashed). */
  | "disconnected"
  /** The front desk moved to another session (#225). */
  | "front-desk"
  /** The switchboard is restarting on request. */
  | "restarting"
  /** Late messages after downtime were kept, not acted on. */
  | "offline-backlog"
  /** Someone wrote while no session is attached: they wait for an answer. */
  | "no-session"
  /** The switchboard is in trouble (polling stopped, Telegram errors, ...): the owner must notice. */
  | "alert"
  /** The trouble an alert reported is over. */
  | "alert-recovered"
  /** A loop guard started holding peer-bot messages back in a chat. */
  | "peer-guard"
  /** A session revoked someone's access or a peer bot. */
  | "access-changed"
  /** A bot the owner created through this manager bot was set up (or got a new token). */
  | "managed-bot"
  /** A group was boosted, or a boost removed (boosts: notify-owner). */
  | "boost"
  /** The guard queued a join request: the owner is asked to decide (guard: notify-sound for a sound). */
  | "join-queued"
  /** The guard approved or declined a join request (guard: notify-owner all). */
  | "join-decided"
  /** A session lost roles the bot config no longer defines (docs/design/roles.md). */
  | "roles"
  /** An account's usage window reached warning or critical (`/budget_alert on`). */
  | "budget"
  /** The group watch is on in a group while the bot's privacy mode hides plain `@all` there. */
  | "all-watch"
  /** Triage handed a message to a role with no holder available (`unavailable: { warn-owner }`). */
  | "handoff-unavailable"
  /** A group became a supergroup with a new id; the config may still name the old one. */
  | "chat-migrated"
  /** An account connected the bot through Chat Automation (secretary mode), or changed or ended it. */
  | "secretary-connection";

export interface NoticePolicy {
  /**
   * Sent silently while the bot's `quiet-notices` is on (the default):
   * housekeeping the owner caused or can do nothing about.
   */
  quiet: boolean;
}

/**
 * Lifecycle chatter goes quietly; anything a person waits for, or must act
 * on, keeps its sound. Admin confirmations, admin failures and "added me to a
 * group" are always audible and never pass through here.
 */
export const NOTICE_POLICY: Readonly<Record<NoticeKind, NoticePolicy>> = {
  attached: { quiet: true },
  reattached: { quiet: true },
  detached: { quiet: true },
  disconnected: { quiet: true },
  "front-desk": { quiet: true },
  restarting: { quiet: true },
  "offline-backlog": { quiet: true },
  "no-session": { quiet: false },
  alert: { quiet: false },
  "alert-recovered": { quiet: true },
  "peer-guard": { quiet: true },
  "access-changed": { quiet: true },
  "managed-bot": { quiet: true },
  boost: { quiet: true },
  "join-queued": { quiet: true },
  "join-decided": { quiet: true },
  roles: { quiet: true },
  budget: { quiet: false },
  "all-watch": { quiet: true },
  "handoff-unavailable": { quiet: false },
  "chat-migrated": { quiet: false },
  "secretary-connection": { quiet: false },
};

/** Whether a notice goes out silently, given the bot's `quiet-notices` setting. */
export function noticeSilent(kind: NoticeKind, quietNotices: boolean): boolean {
  return quietNotices && NOTICE_POLICY[kind].quiet;
}
