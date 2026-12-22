/**
 * The switchboard's own messages (notices it sends on its own, not a session's
 * text) and whether each makes a sound. One table, so the policy lives in one
 * place and call sites only name the kind.
 *
 * Silent (Telegram's `disable_notification`) still delivers the message, the
 * banner and the unread badge; it only drops the sound and vibration.
 */
import type { AccountStateName } from "../shared/envoy.js";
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
  | "secretary-connection"
  /** The envoy's account the bot uses changed state: logged in or out, its login ended elsewhere, frozen. */
  | "envoy";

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
  "secretary-connection": { quiet: true },
  // The owner's own Telegram account: a login ended elsewhere or a frozen account is theirs to act on.
  envoy: { quiet: false },
};

/**
 * What the owner is told when the envoy's account changes state (docs/envoy.md): `before` is the
 * last state this switchboard knew, none after it started. A flood wait goes unsaid (the status
 * shows it), and so does an account found logged in as it was.
 */
export function envoyStateNotice(
  account: string,
  state: AccountStateName,
  before: AccountStateName | undefined,
): string | undefined {
  if (state === before || state === "flood-wait") {
    return undefined;
  }
  switch (state) {
    case "logged-in":
      return before === undefined || before === "flood-wait"
        ? undefined
        : `🔑 The envoy is logged in to your Telegram account (${account}).`;
    case "logged-out":
      return before === undefined
        ? undefined
        : `🔑 The envoy logged out of your Telegram account (${account}).`;
    case "revoked":
      return `⚠️ The envoy's login to your Telegram account (${account}) was ended (from another device, or it expired). Log in again with /envoy, or on the host: teleclaude envoy login ${account}`;
    case "deactivated":
      return `⚠️ Telegram says your account (${account}) is deleted: the envoy stopped using it.`;
    case "frozen":
      return `⚠️ Telegram froze your account (${account}): it is read-only. See Telegram's notice in your apps.`;
    case "unavailable":
      return `⚠️ The envoy can't use your Telegram account (${account}): teleclaude envoy status on the host says why.`;
  }
}

/**
 * The owner's notice of an account the envoy renamed to its Telegram user's username, or merged
 * into that user's other account (docs/envoy.md#the-accounts-name).
 */
export function envoyRenameNotice(from: string, to: string, merged: boolean): string {
  return merged
    ? `🔑 Your Telegram account logged in as ${from} is the one the envoy holds as ${to} already: one account per Telegram user, so ${from} is merged into ${to} (its new session logged out, the bot uses ${to}).`
    : `🔑 The envoy renamed the account ${from} to ${to}, after your Telegram username: this bot uses ${to}.`;
}

/** The owner's notice of an account removed from the envoy's registry while the bot named it. */
export function envoyRemovedNotice(account: string): string {
  return `🔑 The account ${account} (never logged in) was removed from envoy.yaml: this bot uses no Telegram account now. /envoy sets one up.`;
}

/** Whether a notice goes out silently, given the bot's `quiet-notices` setting. */
export function noticeSilent(kind: NoticeKind, quietNotices: boolean): boolean {
  return quietNotices && NOTICE_POLICY[kind].quiet;
}
