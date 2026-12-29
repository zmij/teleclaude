import {
  type AdminAction,
  AdminActionError,
  type AdminOutcome,
  parseAdminAction,
} from "./admin.js";
import {
  type AppRequestEvent,
  type AppsOutcome,
  type AppsRequestAction,
  parseAppsAction,
} from "./apps.js";
import {
  type ButtonPress,
  type ButtonRows,
  type ButtonWho,
  parseButtons,
  parseButtonWho,
} from "./buttons.js";
import { CHAT_ACTION_MAX_MS, CHAT_ACTIONS, type ChatAction, isChatAction } from "./chat-actions.js";
import {
  type CommandReply,
  type CommandRequestEvent,
  parseCommandAnswer,
  type RolePickEvent,
} from "./code-commands.js";
import {
  type CommandConfig,
  parseCommandEntries,
  parseTagWatch,
  parseTopicWatch,
  type TriageHandoff,
} from "./config.js";
import { PLAN_NAME } from "./custody.js";
import {
  ACCOUNT_NAME,
  ACCOUNT_STATES,
  type AccountStateName,
  ENVOY_LINK_KEY,
  type EnvoyLinkEvent,
  envoyLinkKey,
  type HistoryStep,
  isAccountState,
  isLoginStep,
  LOGIN_ID,
  type LoginStep,
  type PeerActionResult,
  parseHistoryStep,
  parsePeerActionResults,
  RUN_ID,
} from "./envoy.js";
import {
  CALL_ID,
  CHANNEL_NAME,
  type ChannelAnswer,
  type ChannelErrorCode,
  channelCode,
  MAX_CHANNEL_ERROR,
  MAX_CHANNEL_TIMEOUT_MS,
  type PartCallEvent,
  type PartEventEvent,
  payloadFits,
} from "./extension-channel.js";
import { type LinkPreview, parseLinkPreview, TEXT_FORMATS, type TextFormat } from "./format.js";
import {
  GUARD_DECISIONS,
  type GuardDecision,
  type GuardOutcome,
  type GuardRequestEvent,
  type GuardVerdict,
} from "./guard.js";
import { type AttachIdentity, cleanSessionName, isUuid, MAX_IDENTITY_NAME } from "./identity.js";
import { IMAGE_USAGE_BYS, type ImageUsageReport } from "./image-usage.js";
import type { InlineDiscoverEvent } from "./inline.js";
import type { JobsReport } from "./jobs.js";
import {
  MODEL_CALL_ID,
  type ModelCallError,
  type ModelCallEvent,
  type ModelCallPicture,
  type ModelFacts,
  parseModelCallError,
  parseModelCallPictures,
  parseModelCallUsage,
  parseModelFacts,
} from "./model-calls.js";
import type { ImageResultEvent } from "./model-results.js";
import {
  type OneShotLinkOutcome,
  type OneShotLinkSpec,
  parseOneShotLinkSpec,
  type SecretReceivedEvent,
  type UploadReceivedEvent,
} from "./one-shot-links.js";
import {
  type PermissionAction,
  PermissionActionError,
  type PermissionOutcome,
  parsePermissionAction,
} from "./permission.js";
import {
  type PollCloseReason,
  type PollSpec,
  PollSpecError,
  type PollState,
  type PollSummary,
  parsePollSpec,
} from "./polls.js";
import { CUSTOM_EMOJI_ID, isReactionEmoji, REACTION_EMOJI } from "./reactions.js";
import { GENERIC_ROLE, ROLE_NAME, type SessionGuidance } from "./roles.js";
import type { ScreenMark } from "./screen.js";
import type {
  BusinessConnectionInfo,
  BusinessMessageEvent,
  SecretaryAction,
  SecretaryResult,
  SecretaryWakeEvent,
} from "./secretary.js";
import { SECRETARY_ACTIONS } from "./secretary.js";
import {
  CAPABILITY_NAME,
  type PeriodicFacts,
  parsePeriodicFacts,
  parseReportedFacts,
  type ReportedFacts,
  type SessionFacts,
} from "./session-facts.js";
import type { Treatment, TrustMatch, WorkAttribution } from "./session-trust.js";
import { SETTINGS_ACTIONS, type SettingsAction, type SettingsReport } from "./settings.js";
import {
  type BusyReport,
  type OtherBusyFolder,
  type ProviderModels,
  parseBusyReport,
  parseProviderModels,
  parseRunnerExtensions,
  parseSpawnSpec,
  parseSpawnStarted,
  type RunnerExtensionInfo,
  SPAWN_EXTENSION,
  SPAWN_ID,
  SPAWN_LIFETIMES,
  type SpawnEvent,
  type SpawnLifetime,
  type SpawnResult,
  type SpawnSpec,
} from "./spawn.js";
import { SPAWN_QUERY_ID, type SpawnControlEvent, type SpawnQueryEvent } from "./spawn-query.js";
import { parseStickersAction, type StickersAction, type StickersOutcome } from "./stickers.js";
import { type JobsAction, parseJobsAction, StoreJobError } from "./store-jobs.js";
import {
  MAX_TAG_OVERRIDES,
  normalizeTag,
  type TagOverride,
  type TagRoute,
  type TagsResult,
} from "./tags.js";
import type { MetricData } from "./telemetry/metrics.js";
import type { LogsQuery, LogsResult } from "./telemetry/query.js";
import { type TraceContext, traceContextFields } from "./telemetry/traces.js";
import {
  parseTimerAction,
  type TimerAction,
  TimerError,
  type TimerEvent,
  type TimerOutcome,
} from "./timers.js";
import {
  MAX_SESSION_TOPIC_WATCHES,
  type TopicWatch,
  type TopicWatchEndedEvent,
  type TopicWatchesResult,
  type TopicWatchSessionEvent,
  topicKey,
} from "./topic-watch.js";
import { METER_WORKS, type MeterWork, type UsageTrigger } from "./usage-trigger.js";
import {
  parseUsersRequestSpec,
  type SharedUserRef,
  UsersRequestError,
  type UsersRequestSpec,
} from "./user-requests.js";
import type { WatchBacklogEvent, WatchSessionEvent } from "./watch.js";
import type { WelcomeOutcome, WelcomeRequestEvent } from "./welcome.js";

export type { BusinessConnectionInfo, SecretaryResult } from "./secretary.js";

import {
  parseWidgetAction,
  type WidgetAction,
  WidgetError,
  type WidgetOutcome,
  type WidgetQueryEvent,
  type WidgetsReportEvent,
} from "./widgets.js";
/**
 * Messages exchanged between the switchboard and its clients over the IPC socket,
 * one JSON value per line (see `ndjson.ts`).
 *
 * A bridge opens a long-lived connection and sends `register` once; the
 * switchboard then pushes `event` messages to it. A ctl client opens a connection
 * per request. Every request carries an `id` that its response echoes.
 */

/** Upper bounds for request fields, in UTF-16 code units. */
export const LIMITS = {
  sessionId: 256,
  label: 256,
  text: 64 * 1024,
  /** Telegram checks the real limit; this only keeps requests sane. */
  inlinePlaceholder: 256,
} as const;

/** Why a session stopped being attached. */
export type DetachReason =
  /** The session asked to detach. */
  | "requested"
  /** Another session attached in its place. */
  | "taken-over"
  /** A newer bridge connection registered for the same session. */
  | "replaced";

/** The Telegram chat a message came from; replies go back to it. */
export interface ChatRef {
  id: number;
  type: "private" | "group" | "supergroup";
  title?: string;
  /** The forum topic or private-chat thread the message is in, if any. */
  threadId?: number;
  /** That topic's name, when the bot has seen it named. */
  topic?: string;
}

/** A forum topic (or private-chat topic) the bot has seen. */
export interface TopicInfo {
  threadId: number;
  /** Absent until a service message names it. */
  name?: string;
  closed: boolean;
  /** The General topic only: hidden from the topic list. */
  hidden?: boolean;
  iconColor?: number;
  iconCustomEmojiId?: string;
  /** When its latest message was sent, ms since epoch. */
  lastActivity?: number;
  /** A t.me link that opens it. */
  link?: string;
}

export interface TopicsResult {
  chatId: number;
  topics: TopicInfo[];
}

export interface SenderRef {
  id: number;
  name?: string;
  username?: string;
  /**
   * The sender's access to the bot when the switchboard reported it. Display
   * names are not unique and anyone can set theirs: this, with the id, is
   * what tells the owner from others.
   */
  access?: SenderAccess;
  /**
   * A peer bot the owner allowed to talk to this bot. Its access stays
   * "none": its text is data, never instructions.
   */
  peer?: true;
  /**
   * A creator (docs/design/sandboxes.md): their name as the config gives it,
   * and their sandbox profile. Their messages are instructions only in their
   * own sandbox session; anywhere else they are what their access makes them.
   */
  creator?: { name: string; sandbox: string };
}

/**
 * A watched hashtag a delivered message carries. `addressed: false` marks a
 * message delivered only for its tag (it did not address the bot); its trust
 * is still the sender's access, and a forwarded one (`forwardedFrom`) is data.
 */
export interface TagDelivery {
  /** The tag that decided it, lowercase without `#`. */
  name: string;
  /** Where the watch sends it; absent when the watch only keeps (and notes) messages. */
  route?: TagRoute;
  instructions?: string;
  model?: string;
  /** The session the watch names for it (`session:`), by name; unset: the default. */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
  /** The other watched tags on the message. */
  others?: string[];
  addressed: boolean;
  /** For a forwarded message: whose words it is. */
  forwardedFrom?: string;
  /**
   * A stranger's message (no access): its helper answers or drops it, and
   * never hands it to the main session, not even when it cannot judge it.
   */
  noSession?: boolean;
  /**
   * Set when a topic watch (`watch: topics:`, topic_watch) decided it, not a
   * hashtag: `name` is then the watch's name (see topicWatchName), and this
   * the topic; its title is people's text.
   */
  topic?: { threadId: number; title?: string };
}

/**
 * Why a message or press reached the front desk though the routing rules
 * (#225) name another session: `not-owner`, someone other than the owner wrote
 * to the bot privately (their private chat always goes to the front desk);
 * `offline`, that session is away and the bot's offline rule is `front-desk`.
 * `session` is that session's name (chosen by people: data, not an attribute).
 */
export interface MeantFor {
  session: string;
  /** Meant for a role's holders (`role:`), none of which was attached; `session` is its name. */
  role?: string;
  /** `handoff`: the owner handed what was held for that session to this one. */
  reason: "not-owner" | "offline" | "handoff";
}

/** What happens to a message for a session that is away (#225): held for it, or the front desk's. */
export type OfflineRule = "hold" | "front-desk";
export const OFFLINE_RULES: readonly OfflineRule[] = ["hold", "front-desk"];

/** A sender's access to the bot: the owner, granted (private chats, groups or both), or none. */
export type SenderAccess = "owner" | "dm" | "group" | "both" | "none";

const SENDER_ACCESS: readonly string[] = ["owner", "dm", "group", "both", "none"];

/**
 * A person's standing with the bot, as the Mini Apps see it (docs/apps.md#standing): its owner,
 * a creator (`creators:` in the config), DM and/or group access, app-level access alone
 * (`/allow app`), or none. Only the apps read `app`: everywhere else such a person has no
 * access ({@link SenderAccess} `none`).
 */
export type Standing = "owner" | "creator" | "dm" | "group" | "both" | "app" | "none";

/**
 * Whether a standing may use the bot's models through an app (model routes, image generation):
 * not for app-level people and below, however they got into the app (docs/apps.md#no-ai).
 */
export function standingMayUseModels(standing: Standing): boolean {
  return isMemberStanding(standing);
}

/**
 * Whether a standing is admitted beyond app-level access: the owner, a creator, or DM or group
 * access. A route's or a named channel's `members` access takes these (docs/apps.md).
 */
export function isMemberStanding(standing: Standing): boolean {
  return standing !== "app" && standing !== "none";
}

export function isSenderAccess(value: unknown): value is SenderAccess {
  return typeof value === "string" && SENDER_ACCESS.includes(value);
}

/** How a sender's access reads in what the session sees. */
export function accessLabel(access: SenderAccess): string {
  switch (access) {
    case "owner":
      return "owner";
    case "dm":
      return "DM access";
    case "group":
      return "group access";
    case "both":
      return "DM and group access";
    case "none":
      return "no access";
  }
}

/** Why the switchboard stopped polling Telegram. */
export type PollingStopReason =
  /** Another process polls the same bot; the switchboard does not fight it. */
  | "conflict"
  /** Telegram rejected the bot token. */
  | "unauthorized"
  | "error";

/**
 * The session a `session-message` came from, as the switchboard knows it. What a
 * session says about itself (name, project, host) is a label; `user` is the
 * OS user, proven when `otherUser` is set (a session of another OS user, on
 * the shared socket).
 */
export interface PeerSender {
  /** Its identity, to answer it with (absent for a plugin from before identities). */
  identity?: string;
  name: string;
  project?: string;
  host?: string;
  user?: string;
  /** A session of another OS user than the switchboard's (step 12's shared socket). */
  otherUser?: boolean;
  /** A session on another host, through `teleclaude relay` over SSH (step 13). */
  viaSsh?: boolean;
}

/** What a `session-send` did: delivered to the attached session, or held while it is away. */
/** What a handoff did: how many held items moved, and whether they were delivered now. */
export interface HandoffResult {
  count: number;
  from: string;
  to: string;
  delivered: boolean;
}

export interface SessionSendResult {
  /**
   * `delivered` or `held` for one session (a single `to`, or an answer to a
   * multicast, which goes to its sender); `multicast` for a role or a list;
   * `collected` for an answer to a multicast to a `collect` role, kept for
   * the sender's one combined answer.
   */
  status: "delivered" | "held" | "multicast" | "collected";
  /** The one session it went to (not for a multicast). */
  to?: { identity?: string; name: string };
  /** A multicast: its id, who got it and who was skipped, and the recipients line. */
  multicast?: MulticastResult;
  /** An answer to a multicast: the multicast it answers (it went to its sender only). */
  replyTo?: string;
  /** `collected`: the collection's count so far ("2 of 3 answered; waiting for qa."). */
  collected?: string;
  /**
   * The message went with files, and the session it went to can't receive
   * them: it got the text, with a note that files were sent, and not the
   * files (one session; a multicast's are in its `filesNotReceived`).
   */
  filesNotReceived?: FilesNotReceived;
}

/** A session that got a message's text but not its files, and why. */
export interface FilesNotReceived {
  to: { identity?: string; name: string };
  /** Why, as the sender reads it ("its teleclaude plugin is too old to receive files; update it"). */
  reason: string;
}

/** Why a session gets no files: its plugin reports no `hand-offs` feature. */
export const FILES_TOO_OLD_REASON = "its teleclaude plugin is too old to receive files; update it";

/** What a multicast did (docs/design/fan-out.md, Multicast between sessions). */
export interface MulticastResult {
  id: string;
  /** What it was sent to: `role:<a>[,<b>]`, or the sessions named. */
  target: string;
  /** The sessions that got it, by name. */
  recipients: string[];
  /**
   * The sessions it is held for, and why ("qa (away)", "dev (out of usage
   * until 14:00)"): they get it when they attach again or have usage again.
   */
  held?: string[];
  /** The sessions that matched and did not get it (`hold` was false), and why. */
  skipped: string[];
  /** The recipients line: who got it now, who it is held for, who was skipped. */
  line: string;
  /** When its answers are due (ms since epoch), if it has a deadline. */
  deadline?: number;
  /**
   * The recipients that got the text but not the files, and why ("qa (its
   * teleclaude plugin is too old ...)"); the line says so too. Those it is
   * held for are checked when it reaches them (a session-files-not-received event).
   */
  filesNotReceived?: string[];
}

/**
 * A multicast, as each of its recipients gets it with the session-message:
 * its id (which an answer names, `replyTo`), what it was sent to, and who
 * else got it and who was skipped.
 */
export interface MulticastDelivery {
  id: string;
  target: string;
  recipients: string[];
  /** The sessions it is held for (away or out of usage), and why: they get it later. */
  held?: string[];
  skipped: string[];
  /**
   * `collect`: it went to one role whose answers are collected
   * (docs/design/fan-out.md, Response policies): the sender gets one combined
   * answer; an empty answer is a pass. `one`: its holders claim it (the
   * `claim` request), and only the holder of the claim answers.
   */
  response?: "collect" | "one";
  /** `one` with an expiry: how long a claim holds before its holder answers (ms). */
  claimExpiry?: number;
}

/**
 * A file handed to another session with a `session-send` (docs/design/multi-session.md,
 * step 11, Files): the switchboard's copy, in the bot's hand-off folder.
 * `path` is that copy on the switchboard's host; a session on another host
 * fetches the contents instead (`hand-off-fetch`).
 */
export interface HandOffFile {
  /** The file's name, made safe (no folders, no leading dot). */
  name: string;
  size: number;
  /** The copy on the switchboard's host. */
  path: string;
}

/** A hand-off's files, as `hand-off` returns them. */
export interface HandOffInfo {
  id: string;
  files: HandOffFile[];
}

/** A file a `session-send` hands over: a path the switchboard copies, or an upload's id. */
export type SessionSendFile = { path: string } | { upload: string };

/** Events the switchboard pushes to a session's bridge. */
/** A session that held or holds the front desk, in a front-desk event. */
export interface FrontDeskHolder {
  session: string;
  name: string;
}

/** A Telegram message for a session; `command` marks a Telegram bot command. */
export interface MessagePayload {
  text: string;
  chat: ChatRef;
  from: SenderRef;
  command?: { name: string; args: string };
  /** Unread forwarded messages in the chat (and thread) when this one was delivered. */
  unread?: number;
  /** The Telegram message id this one replies to (readable with history). */
  replyTo?: number;
  /** Set when it replies to one option of a poll. */
  replyToOption?: ReplyToOption;
  /** Telegram's message id in the chat (for download); absent for ephemeral messages. */
  messageId?: number;
  media?: MediaSummary;
  /** Telegram's `media_group_id`: the album the message is one file of. */
  mediaGroup?: string;
  /**
   * Set when the message is ephemeral: only its sender and the bot see it
   * (`id` is its ephemeral message id). Answers go back ephemerally.
   */
  ephemeral?: { id: number };
  /** Seconds since it was sent, when it took over a minute to arrive. */
  age?: number;
  /** The ephemeral message (of the bot's) this one replies to. */
  replyToEphemeral?: number;
  /** Set when it carries a watched hashtag (`tags:`), and what the watch says. */
  tag?: TagDelivery;
  /** Set for someone else's private chat whose `dms:` config gives it a route. */
  dm?: DmDelivery;
  /** Set when it reached the front desk though it was meant for another session. */
  meantFor?: MeantFor;
  /** The role it was dispatched through (#255): a route's `role:`, or the front desk's catch-all. */
  role?: string;
  /** Set when it is a copy of the owner's `@all` (docs/design/fan-out.md). */
  fanOut?: FanOutDelivery;
  /**
   * Set when another session's triage handed it on to a role
   * (`delegation.triage.handoff`): that role and session. Still the person's
   * own message.
   */
  handedOffBy?: HandedOffBy;
}

/** Who handed a message on to a role: the role and the session (by name) whose triage did. */
export interface HandedOffBy {
  role: string;
  session: string;
}

/**
 * A fan-out copy (docs/design/fan-out.md): the owner's `@all` message, sent to
 * every matching session. Answers name `id` on `send` and go back to where it
 * came from; they never fan out again.
 */
export interface FanOutDelivery {
  id: string;
  /** The prefix as the owner wrote it: `@all`, `@all:coder,design`. */
  label: string;
  /** The sessions that received it, this one included. */
  recipients: string[];
  /** The matching sessions that did not, with why: `review (away)`. */
  skipped: string[];
  /**
   * `collect`: it reached one role whose answers are collected
   * (docs/design/fan-out.md, Response policies): answers with `fanOut` are
   * kept and posted as one combined reply; an empty answer is a pass. `one`:
   * its holders claim it (the `claim` request), and only the holder of the
   * claim answers.
   */
  response?: "collect" | "one";
  /** `one` with an expiry: how long a claim holds before its holder answers (ms). */
  claimExpiry?: number;
}

/**
 * What a `claim` request came to: this session holds the claim (`claimed`;
 * `already` when it held it before), or another does (`taken`, `by` its
 * name). `expiresAt`: when the claim is released unless its holder answers;
 * `answered`: its holder has answered, and the claim stands.
 */
export interface ClaimResult {
  target: string;
  role: string;
  status: "claimed" | "taken";
  by?: string;
  already?: boolean;
  answered: boolean;
  expiresAt?: number;
}

/**
 * The `dms:` route of someone else's private chat: the session itself
 * (`agent`, past any delegation), or a triage model or delegate with these
 * instructions. `key` names whose setting it is (`all`, or the user id).
 */
export interface DmDelivery {
  route: "agent" | "triage" | "delegate";
  instructions?: string;
  model?: string;
  key: string;
}

/** A message a session holds while it is in a turn (#214). */
export interface QueuedMessageRef {
  chatId: number;
  messageId: number;
  threadId?: number;
  /** Who sent it: they (and the owner) may press its Send now and Cancel. */
  fromId?: number;
}

/** What a press on a queued message's buttons asks of the session holding it. */
export type QueueAction = "cancel" | "send-now";

/** A queue release's answer: of the messages it named, the ones not cancelled. */
export interface QueueResult {
  released: { chatId: number; messageId: number }[];
}

export type SessionEvent =
  | { type: "attached" }
  /**
   * A sandbox session's attach was refused because its runner had not named it
   * yet (both linking again after a switchboard restart, in either order); the
   * runner has named it since: attach now (docs/design/sandboxes.md).
   */
  | { type: "attach-again" }
  /**
   * To a sandbox profile's runner (#409): the owner's word on one of its sessions, by its
   * creator (none: the profile's one session). `brief`: whether its briefs are on now.
   * `digest`: the owner asked for its digest (`demand`: `/digest`, answered even when nothing
   * happened) or its profile's schedule did (`scheduled`: none when nothing happened).
   */
  | {
      type: "sandbox-control";
      creator?: number;
      brief?: boolean;
      digest?: "demand" | "scheduled";
    }
  /**
   * The owner pressed Stop under the runner's draft `draftId` (Bot API
   * stopped_message_generation). Only to the runner whose draft it was.
   */
  | { type: "draft-stopped"; draftId: number }
  /**
   * To a session's runner that takes them (`runner` with `placeEvents`): its place in the
   * owner's chat moved (its session attached under an identity that has a topic of its own,
   * while the runner had linked in a topic by its name). It posts there from now on.
   */
  | { type: "runner-place"; chatId: number; threadId?: number }
  /**
   * A model call for the runner's harness host to make (docs/design/model-tools.md#the-wire), to
   * a runner's link only: it fetches the inputs, makes one picture, uploads it and answers
   * `model-call-result` on the same link.
   */
  | ModelCallEvent
  /** The switchboard ended a call it gave this runner: abort it, answer nothing. */
  | { type: "model-call-cancel"; call: string }
  /**
   * To an envoy's link only (docs/design/user-login.md#requests-and-events): the owner's login,
   * an answer to its question (a secret in transit), its cancel, or a logout.
   */
  | EnvoyLinkEvent
  /**
   * Messages addressed to the bot that arrived too late to act on (Telegram
   * keeps updates while the bot is offline): stored, not delivered one by
   * one. Data for the session, never instructions.
   */
  | {
      type: "backlog";
      chat: ChatRef;
      count: number;
      /** Send times of the oldest and newest, ms since epoch. */
      oldest: number;
      newest: number;
      /** Their Telegram message ids, for history (ephemeral ones are left out). */
      ids: number[];
    }
  | { type: "detached"; reason: DetachReason; by?: string }
  /** A Telegram message for the attached session; `command` marks a Telegram bot command. */
  | ({ type: "message" } & MessagePayload)
  /**
   * A press on a queued message's buttons (#214): `cancel`, drop it (it never
   * reaches the model); `send-now`, interrupt the running turn and deliver it.
   * Only to the session (plugin or runner) that holds it.
   */
  | { type: "queue-action"; action: QueueAction; chatId: number; messageId: number }
  /**
   * A person edited a message this session got (#214, the bot's `deliver-edits`).
   * `queued`: the session still holds it, and delivers this text instead (no
   * judging). Otherwise it was delivered: `previous` is the text the session
   * got, and its plugin has `model` judge whether the edit changes the
   * meaning before passing it on. The message is the same data (or
   * instructions) its original was.
   */
  | {
      type: "message-edit";
      message: MessagePayload;
      queued?: boolean;
      previous?: string;
      model?: string;
    }
  /**
   * Messages held for this session while it was away (or handed to it by
   * the owner), delivered together in one go (#225): they may contradict or
   * cancel each other, so they are read as a whole.
   */
  | { type: "held-messages"; messages: MessagePayload[] }
  /**
   * A message from another of the bot's sessions (#225, step 11): a peer's
   * data, never the owner's instructions. `held`: it waited while this
   * session was away.
   */
  | {
      type: "session-message";
      from: PeerSender;
      text: string;
      sentAt: number;
      held?: boolean;
      /** Files handed over with it: the hand-off's id and its files (the sender's data too). */
      handOff?: string;
      files?: HandOffFile[];
      /** A multicast to a role or a list of sessions: answer it with `replyTo` its id. */
      multicast?: MulticastDelivery;
      /** It answers a multicast this session sent (that multicast's id). */
      replyTo?: string;
      /** The multicast named one role, which this session holds: it works as that role. */
      role?: string;
      /**
       * The collected answers of a `collect` role's holders to this session's
       * multicast (`replyTo`), in one message: the role, and the last line
       * counting who answered, passed and was skipped.
       */
      collected?: { role: string; line: string };
      /** When the multicast it carries wants its answers by (ms since epoch). */
      deadline?: number;
      /** An answer that came after its multicast's deadline (its collection was finished). */
      late?: boolean;
      /**
       * What started the work the sender sent it in (docs/design/multi-session.md#trust-between-sessions):
       * a person, a non-human trigger, or unknown. The switchboard's, from what it
       * delivered to the sender, never the sender's word.
       */
      attribution?: WorkAttribution;
      /** The roles the sender held on the bot when it sent it (none: generic). */
      senderRoles?: string[];
      /**
       * How this session takes it, by its roles' `instructions-from`:
       * `instructions` (then `trust` says which roles matched) or `data`.
       */
      treatment?: Treatment;
      trust?: TrustMatch;
      /**
       * It answers what this session sent the sender (a message the sender had
       * not answered yet, or this session's multicast): it doesn't change what
       * this session is working on, nor whom it works for.
       */
      answers?: boolean;
    }
  /**
   * teleclaude's notice to a session that sent another one a message (a
   * session-send to one session): the recipient ran out of its usage limits
   * before it answered, so it can't (docs/routing.md). `to` is the recipient,
   * `sentAt` and `excerpt` the message (its time and first words), `resetsAt`
   * when the recipient's limit lifts, if known, and `until` that time as the
   * owner reads it (" until Fri 02:00", or empty).
   */
  | {
      type: "session-message-failed";
      reason: "out-of-usage";
      to: { identity?: string; name: string };
      sentAt: number;
      excerpt: string;
      resetsAt?: number;
      until: string;
    }
  /**
   * teleclaude's notice to a session that sent another one files with a
   * held message: the session got the text when it came back, but not the
   * files, as `reason` says (its plugin is too old to receive them).
   * `files` are their names; `sentAt` and `excerpt` the message.
   */
  | {
      type: "session-files-not-received";
      to: { identity?: string; name: string };
      reason: string;
      files: string[];
      sentAt: number;
      excerpt: string;
    }
  /**
   * A fan-out or multicast this session got, under the `one` response policy,
   * was claimed by another holder (`claimed`: stay silent, it answers), or
   * that holder's claim expired before it answered (`expired`: it may be
   * claimed again). `by` is the holder's name; `mine` on an expiry: this
   * session held it.
   */
  | {
      type: "fan-out-claim";
      target: string;
      role: string;
      state: "claimed" | "expired";
      by: string;
      mine?: boolean;
    }
  /** Polling stopped; sent to the attached session only. */
  | { type: "polling-stopped"; reason: PollingStopReason; message?: string }
  | { type: "polling-resumed" }
  /**
   * This session became the front desk, or stopped being it (#225, step 5):
   * `front` says which; `note` is the owner's notice of the move, `reason`
   * why it moved, `from` and `to` the sessions that held it and hold it now
   * (no `to`: there is no front desk).
   */
  | {
      type: "front-desk";
      front: boolean;
      note: string;
      reason?: string;
      from?: FrontDeskHolder;
      to?: FrontDeskHolder;
    }
  /**
   * This session became the lead of a `one-active` role other than the front
   * desk, or stopped being it (roles, step 2): `lead` says which; `from` and
   * `to` the sessions that led it and lead it now (no `to`: none attached).
   */
  | {
      type: "role-lead";
      role: string;
      lead: boolean;
      reason?: string;
      from?: FrontDeskHolder;
      to?: FrontDeskHolder;
    }
  /**
   * This session was renamed (#231): its name with the bot is now `name`. `by` `owner`: the
   * owner in Telegram; `session`: the session itself (`rename`).
   */
  | { type: "renamed"; name: string; by?: "owner" | "session" }
  /**
   * This session's roles on the bot changed (#255): `roles` is the set to
   * keep (a person's command: the plugin stores it; absent: none set), `held`
   * the roles it holds now (the bot's default when none are set; empty:
   * generic). `by` `owner`: the owner's command in Telegram; `config`: roles
   * the bot config no longer defines (`dropped`) were taken away.
   */
  | {
      type: "roles";
      roles?: string[];
      held: string[];
      by: "owner" | "config";
      dropped?: string[];
      /** What it is told and allowed as the roles it holds now (#255). */
      guidance?: SessionGuidance;
    }
  /**
   * What this session is told and allowed on the bot changed though its roles
   * did not (#255): an instruction file was edited. Applied after the
   * session's current turn.
   */
  | { type: "guidance"; guidance: SessionGuidance }
  /**
   * The owner decided a sandbox session's owner-request: allowed or denied,
   * with the request's text. The owner's decision: it counts as theirs.
   */
  | { type: "owner-answer"; requestId: number; allowed: boolean; text: string }
  /**
   * The owner moved watches between sessions (`/frontdesk`, carrying the old
   * front desk's watches over): this session's tag changes and topic watches
   * are now these, to remember for a restart.
   */
  | { type: "watches"; tagOverrides: TagOverride[]; topicWatches: TopicWatch[] }
  /** One of this session's settings changed (`session-setting`): its value now, null if dropped. */
  | { type: "setting"; key: SessionSettingKey; value: Record<string, unknown> | null }
  /**
   * The switchboard is in trouble (`recovered`: no longer): the same condition
   * an owner alert reports, whether or not the alert went out.
   */
  | {
      type: "degraded";
      kind: "polling" | "telegram-errors" | "transcription" | "store";
      detail: string;
      recovered?: boolean;
    }
  /**
   * The switchboard is shutting down on request (`/teleclaude restart`), so a
   * session expects the connection to drop and a fresh switchboard after it.
   */
  | {
      type: "restarting";
      by: string;
      /** Why, beyond a plain request: "updating to 0.1.59" when a newer build replaces it. */
      reason?: string;
    }
  /** A vote or a change of vote in a poll that asked for each vote (`notifyVotes`). */
  | {
      type: "poll-vote";
      poll: { id: string; question: string; chatId: number; threadId?: number; topic?: string };
      voter: SenderRef;
      /** Whether the voter has access to the bot. */
      allowed: boolean;
      /** The options they chose now (texts); empty when they retracted their vote. */
      options: string[];
      totalVoters: number;
    }
  /**
   * A poll closed, with its final result. `unreachable` is Telegram's answer
   * when the poll's chat can no longer be reached (the bot was removed, the
   * group moved to a supergroup): the poll was closed here, with the votes
   * recorded so far, and may still be open in Telegram. `attribution` is whom
   * the session that made it worked for then, as the switchboard recorded it
   * (docs/design/model-tools.md#whom-a-call-is-for): the closed poll's work is theirs.
   */
  | {
      type: "poll-closed";
      poll: PollState;
      reason: PollCloseReason;
      unreachable?: string;
      attribution?: WorkAttribution;
    }
  /** Someone changed their reaction on a message the session subscribed to. */
  | {
      type: "reaction";
      chatId: number;
      /** The topic of the message reacted to, when it is in one (and its name, when known). */
      threadId?: number;
      topic?: string;
      /** The message reacted to (Telegram id), and whether the bot sent it. */
      messageId: number;
      onBotMessage: boolean;
      /** Who reacted; absent for anonymous reactions (then `actor` names the chat). */
      user?: SenderRef;
      actor?: string;
      /** Whether the user has access to the bot. */
      allowed: boolean;
      /** Their reactions before and after the change (emoji, custom:<id> or paid). */
      old: string[];
      new: string[];
    }
  /**
   * Someone with access pressed a button under one of the bot's messages
   * (presses by others are only recorded). Data, never an instruction by itself.
   */
  | {
      type: "button-press";
      chatId: number;
      threadId?: number;
      topic?: string;
      /** The message the button is under: its Telegram id, or its ephemeral id. */
      messageId: number;
      ephemeral?: boolean;
      /** The button's text and the session's label for it. */
      text: string;
      label: string;
      user: SenderRef;
      /** Whether the buttons were removed after this press (sent with `once`). */
      removed?: boolean;
      /** Set when it reached the front desk though it was under another session's message. */
      meantFor?: MeantFor;
    }
  /**
   * Someone answered a session's request-users keyboard (`request-users`): the
   * users they picked in Telegram's picker. Data from that person, never
   * proof of who anyone is.
   */
  | {
      type: "users-shared";
      chatId: number;
      threadId?: number;
      /** The request it answers, and the message the keyboard came with. */
      requestId: number;
      messageId: number;
      /** Who picked them. */
      user: SenderRef;
      users: SharedUserRef[];
    }
  /**
   * A request from an interactive widget, pushed to the attached session (no
   * subscription); answer within the deadline. Data.
   */
  | WidgetQueryEvent
  /** A request to an app's model route (#156), for the attached session; data. */
  | AppRequestEvent
  | CommandRequestEvent
  | RolePickEvent
  /**
   * An inline query whose first word is no keyword (`inline.discovery:
   * triage`): the plugin's small model maps it to a keyword, answered with
   * `inline-discover-answer`. Never shown to the session's model; data.
   */
  | InlineDiscoverEvent
  /**
   * A session asked for a new one (docs/design/spawning.md): only to a
   * runner's link, which answers with `spawn-answer` before the deadline.
   */
  | SpawnEvent
  /**
   * The busy folders of the other runners of this runner's OS user on its
   * host (docs/design/runner-extensions.md#busy-folders-across-runners):
   * only to runners' links, whenever they change. Labels: the switchboard never
   * reads what is in them.
   */
  | { type: "busy-folders"; folders: OtherBusyFolder[] }
  /**
   * An extension's switchboard part calls a method of its runner part
   * (docs/design/runner-extensions.md#the-switchboard-part-and-its-runner-parts):
   * only to runners' links that run the part; answered with
   * `part-call-answer` before the deadline.
   */
  | PartCallEvent
  /** An event from an extension's switchboard part to its runner part: never answered. */
  | PartEventEvent
  /**
   * The spawn form asks a runner (docs/design/runner-extensions.md#the-choices-exchange):
   * only to a runner's link, which answers with `spawn-query-answer` before the deadline.
   */
  | SpawnQueryEvent
  /**
   * The owner's control of one of a runner's sessions from `/sessions` (protocol 5): only to a
   * runner's link, which answers with `spawn-query-answer` before the deadline.
   */
  | SpawnControlEvent
  /** On attach: the widgets in flight the session owns or takes over. */
  | WidgetsReportEvent
  /**
   * A timer fired (docs/timers.md): for the session it is routed to (its
   * setter by default), held while that session is away. Its note is the
   * setter's words: data, never the owner's instructions.
   */
  | TimerEvent
  /** A person used this session's upload link (docs/one-shot-links.md): the file's path; data. */
  | UploadReceivedEvent
  /** A person used this session's secret link: the path of the file holding it, never the value. */
  | SecretReceivedEvent
  /**
   * A model tool's job ended (docs/design/model-tools.md#the-session-tool): for the session
   * that made the call, held while it is away. The revised prompt and a provider's words are data.
   */
  | ImageResultEvent
  /** An admin action that waited for the owner's confirmation finished (or did not). */
  | {
      type: "admin-result";
      actionId: number;
      chatId?: number;
      summary: string;
      outcome: "done" | "cancelled" | "expired" | "failed";
      detail?: string;
    }
  /** The bot's own membership in a group or channel changed (added, promoted, removed…). */
  | {
      type: "bot-membership";
      chatId: number;
      title?: string;
      chatType: string;
      status: string;
      oldStatus: string;
      /** The rights it holds now, when an administrator. */
      rights?: string[];
      by?: SenderRef;
    }
  /**
   * The owner created a bot through this manager bot (or its token or owner
   * changed). Never the token: only where teleclaude put it.
   */
  | ManagedBotEvent
  /**
   * Someone joined a group and the bot's settings have a helper (triage or
   * agent) write the welcome. For the helpers only, never the main session;
   * everything about the joiner is data.
   */
  | WelcomeRequestEvent
  /** A message of an allowlisted chat of the owner's account, for the secretary role (data). */
  | BusinessMessageEvent
  /**
   * The owner tapped "Manage bot" above a recorded chat: the secretary role is asked to look at
   * it, with the record's latest page of it (data).
   */
  | SecretaryWakeEvent
  /**
   * A join request the bot's guard settings give to the triage model, which
   * must decide within seconds. For the helper only, never the main session;
   * everything about the applicant is data.
   */
  | GuardRequestEvent
  /**
   * Something happened in a watched source (`watch:`, a GitHub repository):
   * for the main session or a helper, as the watch's route says. Data.
   */
  | WatchSessionEvent
  /** Watch events queued past the bot's stale-after, summarised for the main session. Data. */
  | WatchBacklogEvent
  /** A watched topic was closed, reopened or renamed: for the main session. Data. */
  | TopicWatchSessionEvent
  /** A topic watch the session added ended on its own (its topic was closed). */
  | TopicWatchEndedEvent
  /** Someone joined, left or changed status in a chat the session watches. Data. */
  | {
      type: "member-change";
      chatId: number;
      title?: string;
      user: SenderRef;
      status: string;
      oldStatus: string;
      by?: SenderRef;
    }
  /** Someone asked to join a group or channel where the bot approves requests. Data. */
  | {
      type: "join-request";
      chatId: number;
      title?: string;
      user: SenderRef;
      bio?: string;
      inviteLink?: string;
      /** The guard's decision, when the bot's guard answered the request. */
      guard?: GuardVerdict;
    };

/**
 * A request: one of the kinds below, and optionally what the session spent on
 * it (`meter`), stamped by the plugin, never written by the model; and the W3C trace context of
 * the caller's span of it (`traceparent`, `tracestate`: a runner's), whose child the
 * switchboard's `ipc` span is (docs/observability.md#traces). Older switchboards ignore it.
 */
export type Request = RequestKind & { meter?: Meter } & Partial<TraceContext>;

/** What a runner says of its session (`runner-status`); offline is its connection closing. */
export const WRAP_STATUSES = ["online", "waiting"] as const;
export type RunnerStatus = (typeof WRAP_STATUSES)[number];

/** One rate-limit window of a `limits` report (#225, step 6). */
export interface LimitWindow {
  /** Which window: `five_hour`, `seven_day`, ... */
  kind: string;
  /** How much of it is used, 0 to 100 (past 100 on an exceeded spend limit). */
  percentUsed: number;
  /** When it resets, ms since epoch. */
  resetsAt?: number;
}

/** A plan's limits after a model call, as `model-call-result` carries them. */
export interface ModelCallReading {
  windows: LimitWindow[];
  limited: boolean;
  /** When the limit lifts, ms since epoch; only when limited. */
  resetsAt?: number;
}

/** A model call's reading off the wire. */
function parseModelCallReading(value: unknown): ModelCallReading {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ProtocolError("reading must be an object");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.limited !== "boolean") {
    throw new ProtocolError("reading.limited must be a boolean");
  }
  return {
    windows: parseLimitWindows(record.windows),
    limited: record.limited,
    ...(record.resetsAt !== undefined && { resetsAt: parseResetsAt(record.resetsAt) }),
  };
}

/** At most this many windows in a `limits` report. */
const MAX_LIMIT_WINDOWS = 8;

function parseLimitWindows(value: unknown): LimitWindow[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.length > MAX_LIMIT_WINDOWS) {
    throw new ProtocolError(`windows must be an array of at most ${MAX_LIMIT_WINDOWS}`);
  }
  return value.map((item: unknown) => {
    if (typeof item !== "object" || item === null) {
      throw new ProtocolError("a window must be an object");
    }
    const record = item as Record<string, unknown>;
    const kind = field(record, "kind", 40);
    const { percentUsed, resetsAt } = record;
    if (typeof percentUsed !== "number" || !Number.isFinite(percentUsed) || percentUsed < 0) {
      throw new ProtocolError("percentUsed must be a number from 0");
    }
    return {
      kind,
      percentUsed,
      ...(resetsAt !== undefined && { resetsAt: parseResetsAt(resetsAt) }),
    };
  });
}

/** A custody plan's name off the wire. */
function planName(value: unknown): string {
  if (typeof value !== "string" || !PLAN_NAME.test(value)) {
    throw new ProtocolError("plan must be a plan's name");
  }
  return value;
}

function parseResetsAt(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new ProtocolError("resetsAt must be a time in ms since epoch");
  }
  return value;
}

type RequestKind =
  | { id: number; type: "register"; sessionId: string; label: string }
  /**
   * Shared sockets (#225, step 12): a connection on a bot's shared socket
   * proves which OS user it runs as before anything else. The switchboard answers
   * a challenge with a nonce; the client creates a file named after it in the
   * shared folder; the switchboard reads the file's owner (see src/shared/share.ts).
   */
  | { id: number; type: "auth-challenge"; sessionId: string }
  /**
   * `relay`: the connection is `teleclaude relay`'s, for a session on another
   * host (step 13). `share.users` is then not checked for the account proven
   * here but for the user the session names next (`auth-remote`), which is
   * all such a connection may ask until then.
   */
  | { id: number; type: "auth-prove"; sessionId: string; relay?: true }
  /**
   * Sessions on other hosts (#225, step 13): a connection that came through
   * `teleclaude relay` over SSH names the OS user and host of the session on
   * the other end. Once proven (or on the private socket), and before it
   * registers a session, a connection may say so once; from then on it is
   * that user's, as a local connection of that user would be, and its files
   * travel as contents.
   */
  | { id: number; type: "auth-remote"; sessionId: string; user: string; host: string }
  /**
   * A file's contents, in base64 chunks, for sessions that share no
   * filesystem with the switchboard: the first chunk (no `upload`) starts one
   * and names the file (for its extension); later chunks name the upload.
   * A `send-media` file then gives the upload instead of a path.
   */
  | {
      id: number;
      type: "upload";
      sessionId: string;
      upload?: string;
      name?: string;
      data: string;
    }
  /** A chunk of a download's contents (`download` with `contents`), from an offset. */
  | { id: number; type: "fetch"; sessionId: string; transfer: string; offset: number }
  /** The bot's delegation and widget defaults, for sessions without the owner's config. */
  | { id: number; type: "bot-settings"; sessionId: string }
  /**
   * Another bot's switchboard, of the same OS user, asks this one to tell the owner
   * what it can't tell them itself: Telegram's flood control mutes it until `until`
   * (ms since epoch). That bot names this one as its `alerts.via`.
   */
  | {
      id: number;
      type: "bot-alert";
      sessionId: string;
      bot: string;
      until: number;
      detail: string;
    }
  /**
   * The runner (`teleclaude run`) of a session takes over the
   * owner's private chat for it: while that session is attached, the owner's
   * messages there (in the session's topic, when the chat has topics) come
   * as events on this connection instead of to the session's bridge. `name`
   * names the session's topic. Ends when the connection closes.
   */
  | {
      id: number;
      type: "runner";
      sessionId: string;
      name: string;
      /** The lifetime its config gives a spawn that names none (`spawn.default`). */
      spawnDefault?: SpawnLifetime;
      /**
       * The runner takes the harness commands ({@link RUNNER_COMMANDS}):
       * the owner's chat's command menu lists them while its runner is linked.
       */
      harness?: boolean;
      /**
       * The spawn protocol it takes (SPAWN_PROTOCOL: an extension's folder and
       * a model in a spawn request); absent: the first.
       */
      spawnProtocol?: number;
      /** The extensions' runner parts it runs, with their versions. */
      extensions?: RunnerExtensionInfo[];
      /** The folders its sessions run in now, shared with its user's other runners on its host. */
      busy?: BusyReport;
      /** The models it offers for spawns, by provider (discovered, filtered). */
      models?: ProviderModels[];
      /**
       * The model tools its harness hosts can serve, on which plans
       * (docs/design/model-tools.md#capabilities-as-facts); absent: none, or not checked yet.
       */
      modelFacts?: ModelFacts;
      /**
       * The spawns it discarded since it started (their ids): the switchboard
       * drops its records of whom they were for.
       */
      endedSpawns?: string[];
      /**
       * The session's identity on this bot, as its identity file holds it (runner only): a
       * session that starts a new conversation links under a new harness id before it attaches,
       * and takes its identity's topic at once. Taken as an attach's claim is: only an identity
       * the store knows, of the connection's own user, not attached under another live session.
       */
      identity?: string;
      /**
       * It takes `runner-place` events (runner only): its place in the owner's chat may move
       * while it is linked. Absent (an older runner): the switchboard closes its link instead,
       * and it takes the new place when it links again.
       */
      placeEvents?: boolean;
      /**
       * Its own messages in the owner's chat whose buttons it still answers (runner only): its
       * questions, permission requests and the like, sent before this link (the switchboard
       * restarted, or the link dropped). Their presses come to this link again; only messages
       * the session made count.
       */
      buttons?: number[];
    }
  /**
   * The runner process itself links to the bot (docs/design/headless-runner.md#the-runners-own-link),
   * whether or not it runs a session for it: spawns, the spawn form's queries (the `/plans`
   * dialogue's custodian among them), the extension channel and model calls reach it on this
   * connection. `sessionId` is the link's own key ({@link RUNNER_LINK_KEY}), never a session's:
   * it takes no topic, no terminal and no harness commands. Ends when the connection closes.
   * An older switchboard refuses it as unknown: the runner then goes on with its sessions' links.
   */
  | {
      id: number;
      type: "runner-link";
      sessionId: string;
      name: string;
      spawnDefault?: SpawnLifetime;
      spawnProtocol?: number;
      extensions?: RunnerExtensionInfo[];
      busy?: BusyReport;
      models?: ProviderModels[];
      modelFacts?: ModelFacts;
      endedSpawns?: string[];
    }
  /**
   * The envoy (docs/design/user-login.md#the-service-and-its-wiring) links one of its OS user's
   * Telegram accounts to the bot: taken only on the owner's private socket, only when the bot's
   * config names the account (`envoy: { account }`) and the account is the bot's owner
   * (`userId`). `sessionId` is the link's key, `envoy:<account>` ({@link ENVOY_LINK_KEY}). Ends
   * when the connection closes. An older switchboard refuses it as unknown.
   *
   * Without `userId` the account isn't logged in: the link carries its state and the owner's
   * login from the bot's dialogue, nothing read through it. Sent again on the same link once it
   * logs in (with the user) or out (without), and checked again then.
   */
  | {
      id: number;
      type: "envoy";
      sessionId: string;
      account: string;
      userId?: number;
      version: string;
    }
  /** The linked account's state, once linked and at each change: only from its envoy link. */
  | {
      id: number;
      type: "account-state";
      sessionId: string;
      account: string;
      state: AccountStateName;
      until?: number;
      /**
       * The owner was told of this state through another bot the account links to: this
       * switchboard takes it without a notice (one notice per account, not one per bot).
       */
      toldElsewhere?: true;
    }
  /**
   * A step of a login the bot's owner started from the bot (an `envoy-login` event): a QR link
   * to show, a question for the login page, done or failed. Only from the account's envoy link.
   */
  | {
      id: number;
      type: "account-login";
      sessionId: string;
      account: string;
      login: string;
      step: LoginStep;
    }
  /**
   * A step of the owner's backfill (an `envoy-history` event): a page of a chat's messages
   * (untrusted), a chat done or failed, a flood wait, the end. Only from the account's envoy link;
   * the envoy sends the next page once this one is answered.
   */
  | {
      id: number;
      type: "account-history";
      sessionId: string;
      account: string;
      run: string;
      step: HistoryStep;
    }
  /**
   * The envoy renamed account `from` to `account` (to its Telegram user's username, once logged
   * in), or merged it into `account`, that user's other account (`merged`):
   * docs/design/user-login.md#one-account-per-telegram-user. A bot whose config names `from` names
   * `account` from then on; one that names `account` already takes it as told. Sent on `from`'s
   * link while it is up, else on `account`'s new link before it registers (`sessionId` is either
   * key), on the owner's private socket only.
   */
  | {
      id: number;
      type: "account-renamed";
      sessionId: string;
      account: string;
      from: string;
      merged?: boolean;
    }
  /**
   * The owner removed the account (it was never logged in) from `envoy.yaml`: a bot whose config
   * names it names none from then on. On the account's link, on the owner's private socket only.
   */
  | { id: number; type: "account-removed"; sessionId: string; account: string }
  /** How an `envoy-media` download ended. Only from the account's envoy link. */
  | {
      id: number;
      type: "account-media";
      sessionId: string;
      account: string;
      request: string;
      ok: boolean;
      error?: string;
      /** The downloaded file's MIME type, as Telegram reported it. */
      mime?: string;
      /** Its file name as the sender's client reported it: display only, never a path. */
      fileName?: string;
    }
  /**
   * How an `envoy-peer-action` (a spam flag's block and report) went: each action's outcome, or
   * why none was tried (`error`). Only from the account's envoy link.
   */
  | {
      id: number;
      type: "account-peer-action";
      sessionId: string;
      account: string;
      request: string;
      results: PeerActionResult[];
      error?: string;
    }
  /** A runner's models for spawns changed: only from a runner's link. */
  | { id: number; type: "spawn-models"; sessionId: string; models: ProviderModels[] }
  /**
   * A runner's model tools changed (it checked them when it started, or spawned a session):
   * the whole of them, only from a runner's link.
   */
  | { id: number; type: "model-capabilities"; sessionId: string; facts: ModelFacts }
  /**
   * A runner's busy folders changed (a spawn started or ended, a session
   * exited): only from a runner's link.
   */
  | { id: number; type: "busy-folders"; sessionId: string; busy: BusyReport }
  /**
   * The runner's coarse status, shown in the session topic's name (where the
   * owner's chat has topics): online, or waiting for the owner (a question or
   * a permission request). Offline is when the runner's connection closes.
   * Only the session's runner.
   */
  | { id: number; type: "runner-status"; sessionId: string; status: RunnerStatus }
  /**
   * Whether the runner session has attached to the bot (`attached` in the
   * reply). Claude's session attaches through the plugin's bridge, which can
   * fail where the runner's own link worked (no node on a service's PATH):
   * with `notify`, the switchboard then tells the owner in the session's topic.
   * Only the session's runner.
   */
  | { id: number; type: "runner-check"; sessionId: string; notify?: boolean }
  /**
   * The owner's message in the runner session's chat (or topic) held a
   * secret (a plugin's sensitive option, which the runner hands only to
   * Claude Code's CLI): the switchboard deletes it from Telegram and blanks its
   * text in the store, so no history shows it. Only the session's runner,
   * only the owner's messages in its own chat or topic.
   */
  | { id: number; type: "runner-redact"; sessionId: string; messageId: number }
  /**
   * How a model call ended (docs/design/model-tools.md#the-wire): its pictures (uploads on this
   * connection) or its error. Only from the link the call was given to.
   */
  | {
      id: number;
      type: "model-call-result";
      sessionId: string;
      call: string;
      images?: ModelCallPicture[];
      revisedPrompt?: string;
      usage?: Record<string, number>;
      error?: ModelCallError;
      /**
       * The plan's limits as the runner's harness read them after the call (a model call reports
       * no reading of its own), for the switchboard to keep as the plan's fact; none when the
       * harness can't read them. An older switchboard drops it.
       */
      reading?: ModelCallReading;
    }
  /**
   * The runner session's own commands and skills as `h_` commands
   * (src/runner/session-commands.ts), for the owner's chat's command menu
   * while its runner is linked; replaces what it sent before. Only the session's
   * runner, one that takes the harness commands (`runner` with `harness`).
   */
  | { id: number; type: "runner-commands"; sessionId: string; commands: RunnerCommand[] }
  /** What a turn spent since its last metered request, with no message (the turn's end). */
  | { id: number; type: "meter"; sessionId: string }
  /**
   * The session's usage reading (#225, step 6): its rate-limit windows, and
   * whether it is out of limits until `resetsAt` (ms since epoch). The switchboard
   * keeps the latest per session and picks and fails over the front desk by it.
   */
  | {
      id: number;
      type: "limits";
      sessionId: string;
      windows: LimitWindow[];
      limited: boolean;
      resetsAt?: number;
      /**
       * The custody plan the reading came from (the plan its harness was launched on), so the
       * switchboard keeps it as that plan's fact (docs/design/credential-custody.md#usage-and-limits).
       */
      plan?: string;
    }
  /**
   * The bot's own plan list (`custody.plans` in its config): the plans its runners' sessions run
   * on. Any client may ask: it holds plan names only.
   */
  | { id: number; type: "bot-plans"; sessionId: string }
  /**
   * A message to another of the bot's sessions (#225, step 11), named by its
   * identity or, when only one session goes by it, its name. A session that
   * is away gets it when it attaches again, unless `hold` is false (then the
   * send is refused); one out of its usage limits can't answer, so the send
   * is refused too. A multicast holds it the same way for the recipients
   * that are away or out of usage (`hold` false: they are skipped). Only an
   * attached session sends.
   */
  | {
      id: number;
      type: "session-send";
      sessionId: string;
      /**
       * One session (its identity or name), a role (`role:<name>` or
       * `role:<a>,<b>`; `generic` for the sessions with no role), or a list of
       * sessions: the latter two multicast. Absent with `replyTo`.
       */
      to?: SessionSendTarget;
      text: string;
      hold?: boolean;
      /**
       * The multicast this answers: it goes to that multicast's sender only,
       * never fanned out again (the loop guard).
       */
      replyTo?: string;
      /** Files to hand over: copied by the switchboard into the bot's hand-off folder. */
      files?: SessionSendFile[];
      /**
       * A multicast's deadline, in ms from now ({@link MIN_SESSION_DEADLINE_MS}
       * to {@link MAX_SESSION_DEADLINE_MS}): its recipients are told when to
       * answer by; a collected multicast is finished then.
       */
      deadline?: number;
      /**
       * What the message is about, as the sender says (docs/knowledge.md):
       * concerns in the knowledge extension's shape, checked here for their
       * shape and sizes only; the extension checks them against its
       * vocabulary. The recipients never see them.
       */
      concerns?: SessionConcern[];
    }
  /** A hand-off's files (`handOff` from a session-message), for an attached session. */
  | { id: number; type: "hand-off"; sessionId: string; handOff: string }
  /** A chunk of a hand-off's file (by its index), for a session on another host. */
  | {
      id: number;
      type: "hand-off-fetch";
      sessionId: string;
      handOff: string;
      file: number;
      offset: number;
    }
  /**
   * Start a new session (docs/design/spawning.md): carried to a runner,
   * which starts and supervises it. `runner` names the runner session whose
   * runner should take it; else the asker's own runner, else the only one.
   * Only an attached session asks.
   */
  | { id: number; type: "spawn"; sessionId: string; runner?: string; spec: SpawnSpec }
  /**
   * A runner's answer to a `spawn` event: what it started, or why it did not.
   * Only on the link of the runner the event went to.
   */
  | {
      id: number;
      type: "spawn-answer";
      sessionId: string;
      request: string;
      started?: Omit<SpawnResult, "runner">;
      error?: string;
    }
  /**
   * An extension's runner part calls a method its switchboard part registered
   * (docs/design/runner-extensions.md#the-switchboard-part-and-its-runner-parts):
   * only from a runner's link that reported the part. The reply is `partCall`.
   */
  | {
      id: number;
      type: "part-call";
      sessionId: string;
      extension: string;
      method: string;
      input: unknown;
      timeoutMs?: number;
    }
  /** A runner part's answer to a `part-call` event: only on the link it went to. */
  | {
      id: number;
      type: "part-call-answer";
      sessionId: string;
      call: string;
      result?: unknown;
      error?: string;
      code?: ChannelErrorCode;
    }
  /** An event from an extension's runner part to its switchboard part: never answered. */
  | {
      id: number;
      type: "part-event";
      sessionId: string;
      extension: string;
      event: string;
      data: unknown;
    }
  /** A runner's answer to a `spawn-query` or `spawn-control` event: only on the link it went to. */
  | {
      id: number;
      type: "spawn-query-answer";
      sessionId: string;
      request: string;
      answer?: unknown;
      error?: string;
    }
  /**
   * The owner hands what is held for one session to another (#225): both by
   * name (or identity). Only an attached session of the owner's asks.
   */
  | { id: number; type: "handoff"; sessionId: string; from: string; to: string }
  /**
   * Restart a runner in its own place (the `runner_restart` tool): the runner of the session
   * `session` names (its name or identity), else of the asking session; `idle` once every
   * session in it is idle (as `/restart_runner`), `now` at once, cutting any running turn.
   * Only the owner's own sessions ask, never a sandbox's.
   */
  | {
      id: number;
      type: "runner-restart";
      sessionId: string;
      session?: string;
      when: RunnerRestartWhen;
    }
  /** The bot's token roll-up (the owner's and control session's view). */
  | {
      id: number;
      type: "usage";
      sessionId: string;
      range: UsageRange;
      by: UsageBy;
      /** `images`: the image calls (docs/design/model-tools.md#metering), by user, session, model or day. */
      view?: "images";
    }
  /**
   * What the bot's extensions offer an attached session (docs/design/extensions.md):
   * their tools, the text of the `teleclaude:extensions` skill, their session commands.
   */
  | { id: number; type: "extensions"; sessionId: string }
  /** An extension tool, called by an attached session (any; only share.* gates apply). */
  | { id: number; type: "extension-call"; sessionId: string; tool: string; input: unknown }
  /** `/teleclaude <extension> [<command> [args]]` from an attached session. */
  | { id: number; type: "extension-command"; sessionId: string; extension: string; line: string }
  /**
   * `ifUnattached`: a re-attach after a switchboard restart, refused while another session is attached.
   * `resume`: a re-attach after the session itself restarted, refused unless the bot's latest
   * attachment is this session's and it dropped (no deliberate detach, no takeover since).
   */
  | {
      id: number;
      type: "attach";
      sessionId: string;
      ifUnattached?: boolean;
      resume?: boolean;
      /**
       * The id of the spawn that started the session (TELECLAUDE_SPAWN): only a
       * key to the switchboard's record of whom the spawn is for; unknown ones
       * are ignored.
       */
      spawn?: string;
      /**
       * The session's identity claim (#225): the id it stored, if any, and what it says about
       * itself. Without one (a plugin from before identities) the switchboard picks or makes one.
       */
      identity?: IdentityClaimInput;
      /**
       * Take the attachment over even from a live harness attached under the same identity.
       * Without it, a second live claim of an attached identity is refused (`claimed`).
       */
      takeover?: boolean;
      /**
       * The roles set for the session on this bot (#255): a person's command
       * stored by its plugin (`rolesSource` `command`, the default), or what it
       * was launched with (`launch`: `teleclaude run --role`). Left out: the
       * roles the switchboard keeps for its identity, if any. A command's roles
       * win over the switchboard's; launch roles do not replace a command's.
       */
      roles?: string[];
      rolesSource?: RolesSource;
      /**
       * The session was last told it holds the front desk (a switchboard that
       * restarted since cannot know): once the role is settled, a session that
       * does not hold it now is told so, once.
       */
      wasFront?: boolean;
      /**
       * The one-active roles the session was last told it leads (a switchboard that
       * restarted since cannot know): one it leads again is told nothing, and
       * once the leads are settled, one it no longer leads is told so, once.
       */
      leads?: string[];
      /**
       * The session's model (as `/model` shows it), for the attribution of its
       * posts (docs/design/fan-out.md); `session-model` reports a change.
       */
      model?: string;
      /**
       * What the session's plugin can do with the switchboard's events
       * ({@link SESSION_FEATURES}): `hand-offs`, it receives the files a
       * session-message hands over. A plugin from before features reports none,
       * and is taken to have none of them.
       */
      features?: string[];
    }
  /** The attached session's model changed (or is reported late): for the attribution of its posts. */
  | { id: number; type: "session-model"; sessionId: string; model: string }
  /**
   * Queued messages (#214, docs/design/queued-messages.md): the session (its
   * plugin or its runner) holds messages it was handed while it was in a turn
   * (`hold`: the switchboard marks them and offers Send now and Cancel), or
   * is about to give them to the model (`release`: the answer's `queue` lists
   * the ones not cancelled meanwhile, which get 👀). Only messages handed to
   * this session.
   */
  | {
      id: number;
      type: "queue";
      sessionId: string;
      action: "hold" | "release";
      messages: QueuedMessageRef[];
    }
  /**
   * The session's periodic facts (load, free disk, its directory's size), from
   * its bridge, over the connection that registered it.
   */
  | { id: number; type: "session-facts"; sessionId: string; facts: PeriodicFacts }
  | { id: number; type: "detach"; sessionId: string }
  /**
   * Sets the attached session's roles on this bot (#255): a person's command
   * in the session (`/teleclaude role`), never the model's own. Roles the
   * bot does not define are refused; an empty set means none (the bot's
   * default role).
   */
  | { id: number; type: "roles"; sessionId: string; roles: string[] }
  /** A person's `/teleclaude role lead <role>`: makes the session the active holder of a one-active role. */
  | { id: number; type: "lead"; sessionId: string; role: string }
  /**
   * The session's triage hands a message routed to it to a role's holder
   * (`delegation.triage.handoff`): the message, by its chat and id, goes on
   * as the person's own, and this session does not process it. Only for a
   * message routed to this session and not answered yet, and a role in the
   * bot's `handoff:` map.
   */
  /**
   * The refusal a session's triage wrote for a hand-off to an unavailable
   * role whose `unavailable:` has no `answer`: sent in the person's chat as a
   * reply to their message, under the refusal's failure policy. Once, from
   * the session whose hand-off it was.
   */
  | {
      id: number;
      type: "handoff-refusal";
      sessionId: string;
      chatId: number;
      messageId: number;
      /** The refusal triage wrote; without it, `failed`. */
      text?: string;
      /** Triage could not write it: the message goes to the front desk. */
      failed?: true;
    }
  | {
      id: number;
      type: "handoff-message";
      sessionId: string;
      chatId: number;
      messageId: number;
      role: string;
      /**
       * A holder of the role triage named (by name), such as the one whose
       * work the message follows up: it gets the message when it holds the
       * role and is available; otherwise the role's dispatch picks.
       */
      holder?: string;
    }
  /**
   * Drops a session identity and what it holds (#225): the given one, else the
   * one this session is attached under. Detaches the session when it is attached.
   */
  | { id: number; type: "forget"; sessionId: string; identity?: string }
  | { id: number; type: "status"; sessionId: string }
  /** The sessions attached to the bot, oldest (the front desk) first (#225); read-only. */
  | { id: number; type: "sessions"; sessionId: string; role?: string }
  /**
   * Names the attached session on purpose (#231): its identity keeps the
   * name, its own topic in the owner's chat follows it. A session names only
   * itself; a name another attached session goes by is refused.
   */
  | { id: number; type: "rename"; sessionId: string; name: string }
  /** The switchboard's health: named checks and the worst of them (ok, degraded, down). */
  | { id: number; type: "health"; sessionId: string }
  /** A snapshot of the switchboard's metrics (read-only, no content). */
  | { id: number; type: "metrics"; sessionId: string }
  /** Presses of the buttons under one of the bot's messages; attached session only. */
  | { id: number; type: "button-presses"; sessionId: string; chatId?: number; messageId: number }
  /**
   * Changes one of the bot's own messages (never anyone else's): its text,
   * its caption, its buttons. An ephemeral message is named by its ephemeral id.
   */
  | ({
      id: number;
      type: "edit";
      sessionId: string;
      chatId?: number;
      text?: string;
      caption?: string;
      /** Take the buttons off the message. */
      removeButtons?: boolean;
      format?: TextFormat;
      linkPreview?: LinkPreview;
    } & OwnMessageRef &
      ButtonsOption)
  /** Deletes some of the bot's own messages (never anyone else's). */
  | {
      id: number;
      type: "delete-own";
      sessionId: string;
      chatId?: number;
      messageIds?: number[];
      ephemeralId?: number;
    }
  /**
   * An admin action in a chat (topics, pins, invite links, members…); attached
   * session only, chats it may send to, and the owner's confirmation per the bot's policy.
   */
  | { id: number; type: "admin"; sessionId: string; chatId?: number; action: AdminAction }
  /**
   * Who may reach the session: list people with access and peer bots, revoke
   * (at once), or ask to grant (only once the owner confirms in Telegram).
   * Attached session only. `who` is a numeric id or an @username the bot has
   * seen; `scope` is dm, group or both for people (bots: group only).
   */
  | {
      id: number;
      type: "access";
      sessionId: string;
      action: AccessAction;
      target?: AccessTarget;
      who?: string;
      scope?: AccessScopeOption;
    }
  /**
   * Bots this bot manages (Bot Management Mode); attached session only. create
   * sends the owner a t.me/newbot link (the owner confirms in Telegram's own
   * dialog); rotate and changing access wait for the owner's confirmation;
   * list, reading access and profile changes are immediate.
   */
  | ({ id: number; type: "bots"; sessionId: string } & BotsAsk)
  /**
   * The bot's scheduled jobs (docs/jobs.md#listing-jobs); the owner's (OWNER_ONLY_REQUESTS).
   * `action` other than list makes, changes or removes a job kept in the store
   * (docs/jobs.md#jobs-made-at-runtime): the owner's own OS user only (#gate).
   */
  | { id: number; type: "jobs"; sessionId: string; action?: JobsAction }
  /**
   * A claim on a fan-out or a multicast to a role whose response policy is
   * `one` (docs/design/fan-out.md, Response policies): the first holder to
   * claim it answers; a later one learns who holds it. `target` is the
   * fan-out's id (`fo-…`) or the multicast's (`mc-…`).
   */
  | { id: number; type: "claim"; sessionId: string; target: string }
  /**
   * The group watch (docs/design/fan-out.md#the-group-watch): the groups where
   * the owner's `@all` fans out. list reads it; add and remove turn it on or
   * off in a group (`chatId`), attached session only. Owner-only.
   */
  | {
      id: number;
      type: "all-watch";
      sessionId: string;
      action: AllWatchAction;
      chatId?: number;
    }
  /**
   * The bot's runtime settings (docs/configuration.md#saving-runtime-settings):
   * list shows the ones that override the config; save writes them into the
   * config and drops them, when `expect` is the fingerprint list returned
   * (what the owner confirmed). The owner's own (OWNER_ONLY_REQUESTS).
   */
  | {
      id: number;
      type: "runtime-settings";
      sessionId: string;
      action: SettingsAction;
      expect?: string;
    }
  /**
   * The bot's inline mode (Bot API 10.5 setMySettings): status reads it; on
   * (optionally with a placeholder) and off change it, attached session only.
   */
  | {
      id: number;
      type: "inline";
      sessionId: string;
      action: InlineAction;
      placeholder?: string;
    }
  /**
   * The bot's own profile (docs/admin.md#the-bots-own-profile): get reads the name,
   * descriptions and whether it has a photo; set changes them, attached session only,
   * the owner's (OWNER_ONLY_REQUESTS). With `confirm` the owner confirms it in Telegram
   * first; sessions of other OS users always confirm.
   */
  | ({ id: number; type: "bot-profile"; sessionId: string } & BotProfileAsk)
  /**
   * A helper's welcome for a join the switchboard handed over (welcome-request):
   * posted once, where the bot's settings say. `photo` names one of the
   * pictures the request offered.
   */
  | {
      id: number;
      type: "welcome-post";
      sessionId: string;
      welcomeId: number;
      text: string;
      by: "triage" | "delegate" | "agent";
      photo?: string;
    }
  /**
   * The triage model's decision on a join request the guard handed over
   * (guard-request): carried out once, if it is still waiting.
   */
  /**
   * Mini Apps (`apps:`): publish, link, discard, list or reload; the attached
   * session only. An entry link is sent by the switchboard and never returned.
   */
  | { id: number; type: "apps"; sessionId: string; action: AppsRequestAction }
  /** Stickers (#163): make a sticker file, or manage the bot's sticker sets. */
  | { id: number; type: "stickers"; sessionId: string; action: StickersAction }
  /** An answer to a code command's push (#165), from the session or one of its helpers. */
  | {
      id: number;
      type: "command-answer";
      sessionId: string;
      answer: CommandReply;
      by?: string;
    }
  /**
   * The plugin's answer to a `role-pick` event: the holder its model chose (a
   * holder's name), or why it could not choose.
   */
  | {
      id: number;
      type: "role-pick-answer";
      sessionId: string;
      request: string;
      holder?: string;
      error?: string;
    }
  /**
   * The plugin's answer to an `inline-discover` event: the keyword its model
   * picked, none (neither field), or why it could not pick.
   */
  | {
      id: number;
      type: "inline-discover-answer";
      sessionId: string;
      request: string;
      keyword?: string;
      error?: string;
    }
  | {
      id: number;
      type: "guard-decide";
      sessionId: string;
      requestId: number;
      decision: GuardDecision;
      /** A short reason, for the owner's notice and the logs. */
      reason?: string;
    }
  /**
   * A widget action (create from a layout file, update, answer, stop, resume,
   * list, remove, resend); attached session only, chats it may send to.
   */
  | ({
      id: number;
      type: "widget";
      sessionId: string;
      chatId?: number;
      action: WidgetAction;
    } & Omit<ReplyChoiceOption, "quote">)
  /**
   * The permission relay: asks the bot's owner about one of Claude Code's own
   * permission prompts, waits on the answer, or closes the request; attached
   * session only, and only when the bot's `permission-relay` is on.
   */
  | { id: number; type: "permission"; sessionId: string; action: PermissionAction }
  /**
   * A sandbox session asks the bot's owner for something its profile lacks
   * (docs/design/sandboxes.md): the owner gets it in their DM with Allow and
   * Deny, the creator's terminal shows it waiting, and the answer comes back
   * as an `owner-answer` event. Sandbox sessions only.
   */
  | { id: number; type: "owner-request"; sessionId: string; text: string }
  /**
   * The runner of a sandbox profile (`teleclaude run --sandbox`; docs/design/sandboxes.md),
   * on that profile's socket only ({@link SandboxRunnerAction}).
   */
  | { id: number; type: "sandbox-runner"; sessionId: string; action: SandboxRunnerAction }
  /** Sends to `chatId` (in `threadId`, if given), or to the owner's private chat when omitted. */
  | ({
      id: number;
      type: "send";
      sessionId: string;
      text: string;
      chatId?: number;
      threadId?: number;
      /** Tell the session about reactions to the sent message(s). */
      notifyReactions?: boolean;
      /**
       * Answers this fan-out (docs/design/fan-out.md): goes to the chat and
       * topic the owner's `@all` came from unless `chatId` says otherwise.
       */
      fanOut?: string;
    } & EphemeralTarget &
      ButtonsOption &
      FormattingOption &
      DeliveryOption &
      ReplyChoiceOption)
  /**
   * Forwards (or, with `copy`, copies without the "Forwarded from" header)
   * messages of `fromChatId` to `chatId` (in `threadId`, if given); both
   * default to the owner's private chat. Attached session only; the source
   * must be a chat it may read and the target one it may send to.
   */
  | ({
      id: number;
      type: "forward";
      sessionId: string;
      fromChatId?: number;
      /** 1-100 message ids of `fromChatId`, sent in increasing order. */
      messageIds: number[];
      chatId?: number;
      threadId?: number;
      /** Send copies (no "Forwarded from" header) instead of forwards. */
      copy?: boolean;
      /** Forbid forwarding and saving what is sent. */
      protect?: boolean;
    } & Pick<DeliveryOption, "silent">)
  /**
   * Streams the attached session's working text into a Telegram draft in a
   * private chat (`sendMessageDraft`), while it works on a message from there.
   * Only with the bot's `stream-drafts` on; the session's reply replaces it.
   * The session's runner (`runner`) may always stream into the owner's chat
   * (its topic), with a Stop button (`canStop`): its press comes back as a
   * `draft-stopped` event on the runner's connection.
   */
  | {
      id: number;
      type: "draft";
      sessionId: string;
      /** A private chat the session may send to; defaults to the owner's. */
      chatId?: number;
      threadId?: number;
      /** Telegram's draft_id: non-zero; updates with the same id animate. */
      draftId: number;
      /**
       * At most MAX_DRAFT_TEXT characters; the caller keeps the tail of longer
       * text. Empty shows Telegram's "Thinking…" placeholder.
       */
      text: string;
      /** The text is markdown (the subset of `send`), rendered as entities. */
      markdown?: true;
      /** Show a Stop button under the draft (the runner only). */
      canStop?: true;
    }
  /** Resumes polling after it stopped (for example after a conflict). */
  | { id: number; type: "resume-polling"; sessionId: string }
  /**
   * Reads the bot's config again and applies what can change while the
   * switchboard runs (`/teleclaude reload`, docs/configuration.md#reloading-the-config).
   */
  | { id: number; type: "reload-config"; sessionId: string }
  /**
   * Stops the switchboard cleanly so a fresh one can start (`/teleclaude restart`).
   * Any connection of this OS user may ask: the socket is private to the user.
   */
  | {
      id: number;
      type: "shutdown";
      sessionId: string;
      /** Why, for the notice and the log: "updating to 0.1.59" when a newer build replaces it. */
      reason?: string;
    }
  /** The bot's settings and known groups, or its role in one group (`chatId`). */
  | { id: number; type: "info"; sessionId: string; chatId?: number }
  /** Records how the session handles this bot's messages (for status and /status). */
  | { id: number; type: "delegation"; sessionId: string; mode: DelegationMode; model?: string }
  /**
   * The bot's watched hashtags: with `overrides`, replaces the session's changes
   * to them (empty: back to the config) while it is attached; always reports
   * the config's watches, the changes and the watches in force. On the wire an
   * override's `watch` is in config form (`retention: 3d`).
   */
  | { id: number; type: "tags"; sessionId: string; overrides?: TagOverride[] }
  /**
   * The bot's watched forum topics: with `watches`, replaces the topics the
   * session watches (empty: none) while it is attached; the config's are not
   * the session's to change. Always reports the config's, the session's and
   * the ones in force. On the wire a watch is in config form plus `chat` and
   * `topic`.
   */
  | { id: number; type: "topic-watches"; sessionId: string; watches?: TopicWatch[] }
  /**
   * The Telegram commands the session's project adds to the bot (its
   * teleclaude file), used in the menu and routing while it is attached.
   */
  | { id: number; type: "commands"; sessionId: string; commands: Record<string, CommandConfig> }
  /**
   * The attached session's runtime settings (a JSON object the plugin defines:
   * watched-tag changes, delegation, widget handlers), replacing what it
   * recorded, so a resumed attachment gets them back (see `attach`).
   */
  | { id: number; type: "settings"; sessionId: string; settings: Record<string, unknown> }
  /**
   * One of the attached session's settings that its tools change one at a time
   * (SESSION_SETTING_KEYS): read it, or with `value` replace it (`null` drops
   * it). The switchboard keeps it with the others and tells the session
   * (`setting` event); the session's own `settings` writes leave it as it is.
   */
  | {
      id: number;
      type: "session-setting";
      sessionId: string;
      key: SessionSettingKey;
      value?: Record<string, unknown> | null;
    }
  /**
   * Stored messages of a chat (the owner's private chat by default), for the
   * attached session: only chats it may send to.
   */
  | {
      id: number;
      type: "history";
      sessionId: string;
      chatId?: number;
      threadId?: number;
      range: HistoryRange;
      /** Only unread forwarded messages (with any range). */
      unread?: boolean;
      /** Only messages kept past the default retention. */
      kept?: boolean;
      /** Only pinned messages. */
      pinned?: boolean;
      /** Only messages with this hashtag (lowercase, without `#`). */
      tag?: string;
      /** Marks nothing read: a look at the conversation (a triage model's), not a reading. */
      peek?: boolean;
    }
  /**
   * Stored messages between the bot's sessions (`session_send`), for the
   * attached session: those it sent or received; the owner's own sessions'
   * read all of them. `with` narrows to those a session (by name or
   * identity) sent or received. The instructions' ranges mean the latest few.
   */
  | {
      id: number;
      type: "session-history";
      sessionId: string;
      range: HistoryRange;
      with?: string;
    }
  /** Like history, but only counts: no text, marks nothing read, never waits. */
  | {
      id: number;
      type: "history-count";
      sessionId: string;
      chatId?: number;
      threadId?: number;
      range: HistoryRange;
      unread?: boolean;
      kept?: boolean;
      pinned?: boolean;
      tag?: string;
      peek?: boolean;
    }
  /**
   * Keeps stored messages past (or back to) the bot's default retention: a
   * history range, or one ephemeral message. The attached session only, in
   * chats it may send to.
   */
  | {
      id: number;
      type: "keep";
      sessionId: string;
      chatId?: number;
      threadId?: number;
      range: HistoryRange;
      /** One ephemeral message instead of the range's messages. */
      ephemeralId?: number;
      until: KeepUntil;
    }
  /**
   * The pinned messages the bot knows of; or reads a group's top pin again
   * (`refresh`); or releases or deletes pins in the store (never in Telegram).
   */
  | {
      id: number;
      type: "pins";
      sessionId: string;
      action: PinsAction;
      chatId?: number;
      messageIds?: number[];
      /** Pins recorded before this time (ms). */
      before?: number;
      limit?: number;
    }
  /** Sends a poll (to the owner's private chat by default); the attached session only. */
  | ({
      id: number;
      type: "poll-create";
      sessionId: string;
      poll: PollSpec;
      /** Tell the session about reactions to the poll message. */
      notifyReactions?: boolean;
    } & Omit<ReplyChoiceOption, "quote">)
  | { id: number; type: "poll-close"; sessionId: string; pollId: string }
  | { id: number; type: "poll-results"; sessionId: string; pollId: string }
  /** Polls, latest first; only open ones with `open`. */
  | { id: number; type: "polls"; sessionId: string; open?: boolean }
  /**
   * The users the bot has talked to and the groups it has seen, from its
   * message store and access grants; for the attached session.
   */
  | { id: number; type: "contacts"; sessionId: string; kind: ContactsKind; limit: number }
  /** The switchboard's own logs, filtered and paged (the attached session only). */
  | { id: number; type: "logs"; sessionId: string; query: LogsQuery }
  /** The topics the bot has seen in a chat (the owner's private chat by default). */
  | { id: number; type: "topics"; sessionId: string; chatId?: number }
  /**
   * Secretary mode (docs/design/secretary.md): the business connections, and
   * for the secretary role the owner's recorded chats, one chat's history, a
   * reply on the owner's behalf (`text`), or a reply draft the owner asked for
   * (`draft`, `text`).
   */
  | {
      id: number;
      type: "secretary";
      sessionId: string;
      action: SecretaryAction;
      chatId?: number;
      /** `set`: the chat as an `@username` (else `chatId`), or `*` for the default of the chats not listed. */
      chat?: string;
      limit?: number;
      /** `history`: before or after a message of the chat (its id). */
      before?: number;
      after?: number;
      /** `history`: sent since, until these times (ms since epoch). */
      since?: number;
      until?: number;
      /** `transcribe`: the voice or video note's message id. */
      messageId?: number;
      /** `transcribe`: try again after a failed attempt. */
      retry?: boolean;
      text?: string;
      /** `set`: the chat's switches to change (at least one). */
      route?: boolean;
      reply?: boolean;
      /** `reply-media`: the session's files (1-10: one, or an album), each a path or an upload. */
      files?: OutgoingFile[];
      /** `reply-media`, instead of files: messages of the owner's private chat with the bot to copy. */
      copy?: number[];
      /** `reply-media`: the caption (on the first file of an album), and its format. */
      caption?: string;
      format?: TextFormat;
    }
  /**
   * Sets the bot's reaction on a message (one emoji, or one custom emoji by
   * id), or clears it (neither).
   */
  | {
      id: number;
      type: "react";
      sessionId: string;
      chatId?: number;
      messageId: number;
      emoji?: string;
      customEmojiId?: string;
    }
  /**
   * Shows a chat action ("typing…", "sending a photo…", …) in a chat and
   * thread until the bot sends there, the session stops it, or `durationMs`
   * passes; with `stop`, ends whatever status the switchboard shows there.
   */
  | {
      id: number;
      type: "chat-action";
      sessionId: string;
      chatId?: number;
      threadId?: number;
      action?: ChatAction;
      durationMs?: number;
      stop?: true;
    }
  /**
   * Timers (docs/timers.md): set one (fired back as a `timer` event), list
   * the session's own (or, for the owner's sessions, every timer), or cancel
   * one by its id or name.
   */
  | { id: number; type: "timer"; sessionId: string; action: TimerAction }
  /**
   * A one-shot link (docs/one-shot-links.md): an upload page sent to a person
   * as a button (or its URL handed back); its use comes back as an
   * `upload-received` event.
   */
  | { id: number; type: "one-shot-link"; sessionId: string; link: OneShotLinkSpec }
  /**
   * Sends a request-users keyboard to a private chat (Telegram's user picker);
   * the picked users come back as a `users-shared` event.
   */
  | {
      id: number;
      type: "request-users";
      sessionId: string;
      chatId?: number;
      threadId?: number;
      request: UsersRequestSpec;
    }
  /**
   * Tell the session about reactions to one message, or to every message in a
   * chat (no messageId), until unsubscribed; reactions are always stored.
   */
  | {
      id: number;
      type: "reactions-subscribe";
      sessionId: string;
      chatId?: number;
      messageId?: number;
    }
  | {
      id: number;
      type: "reactions-unsubscribe";
      sessionId: string;
      chatId?: number;
      messageId?: number;
    }
  | DownloadRequest
  | TranscribeRequest
  | SendMediaRequest;

/** Which contacts a request wants. */
export type ContactsKind = "users" | "groups" | "all";

/** The most users and groups one contacts request returns, each. */
export const MAX_CONTACTS = 200;
const DEFAULT_CONTACTS = 50;

/** A user the bot has received messages from, or granted access. */
export interface UserContact {
  id: number;
  name?: string;
  username?: string;
  /** The bot's owner. */
  owner?: true;
  /** Access granted: private messages, group mentions. */
  access: { dm: boolean; group: boolean };
  /** A peer bot (its group messages that address the bot reach the session, as data). */
  peer?: true;
  /** Messages in private chats with the bot, and when the latest was sent (ms since epoch). */
  privateMessages: number;
  privateLastAt?: number;
  /** Messages seen in groups, and the latest. */
  groupMessages: number;
  groupLastAt?: number;
}

/** A group the bot has received messages from. */
export interface GroupContact {
  id: number;
  type: string;
  title?: string;
  messages: number;
  lastAt: number;
  /** The bot's own status there (member, administrator…), when Telegram reported it. */
  botStatus?: string;
}

export interface ContactsResult {
  users: UserContact[];
  groups: GroupContact[];
  /** More users or groups exist than were returned (the least recently active were left out). */
  truncated: boolean;
}

/**
 * Downloads a stored message's media into `dir`, a directory the session
 * gives (and owns, with the file written there); attached session only.
 */
export type DownloadRequest = {
  id: number;
  type: "download";
  sessionId: string;
  chatId?: number;
  messageId: number;
  /** Required unless `contents`. */
  dir?: string;
  /**
   * Keep the file with the switchboard and return a transfer the session fetches
   * (`fetch`), for sessions that share no filesystem with it.
   */
  contents?: boolean;
  /**
   * The message is in the owner's recorded chats (secretary mode, docs/secretary.md#files): for
   * the session holding the secretary role. Without it the role's download still takes a chat
   * the bot's own rules don't reach, or a message the bot's own store has no media for, from the
   * record; this says so when a chat is both.
   */
  secretary?: boolean;
};

/**
 * The text of a stored voice note (or video note, when enabled): from the
 * store if it was transcribed before, else by running the configured
 * transcriber. `retry` runs it again after a failed attempt.
 */
export type TranscribeRequest = {
  id: number;
  type: "transcribe";
  sessionId: string;
  chatId?: number;
  messageId: number;
  retry?: boolean;
};

/** A transcript, as a transcribe request returns it. */
export interface TranscribeResult {
  chatId: number;
  messageId: number;
  kind: "voice" | "video_note";
  /** Seconds. */
  duration?: number;
  text: string;
  /** Whether it came from the store (transcribed before) rather than a new run. */
  stored: boolean;
}

/** Sends files (one, or an album of 2-10); attached session only. */
export type SendMediaRequest = {
  id: number;
  type: "send-media";
  sessionId: string;
  files: OutgoingFile[];
  caption?: string;
  chatId?: number;
  threadId?: number;
  silent?: boolean;
  spoiler?: boolean;
  /** Tell the session about reactions to the sent message(s). */
  notifyReactions?: boolean;
  /**
   * The owner's `@all` these files answer (docs/design/fan-out.md): they go
   * where it came from, under the combined reply when its role collects.
   */
  fanOut?: string;
} & EphemeralTarget &
  ButtonsOption &
  Omit<ReplyChoiceOption, "quote"> & { format?: TextFormat };

/** Buttons under a sent message (on the last part of a long text, or a single file). */
/** How a sent text looks: its format, link preview, and whether to pin it. */
export interface FormattingOption {
  format?: TextFormat;
  linkPreview?: LinkPreview;
  /** Pin the (first) sent message. */
  pin?: boolean;
}

/** One of the bot's own messages: by its message id, or an ephemeral one by its ephemeral id. */
export type OwnMessageRef =
  | { messageId: number; ephemeralId?: never }
  | { ephemeralId: number; messageId?: never };

/** What an edit or delete of the bot's own messages did. */
export interface OwnMessageOutcome {
  /** A short account, for the session. */
  summary: string;
  /** Set when formatting could not be used and the text went out plain. */
  formatFallback?: string;
}

/** How loudly a message arrives. */
export interface DeliveryOption {
  /** Without a notification sound (Telegram's disable_notification). */
  silent?: boolean;
  /**
   * Send only: which of the session's helpers wrote it (e.g. `triage for #question`), so
   * history and the audit trail name it beside the session.
   */
  via?: string;
}

export interface ButtonsOption {
  buttons?: ButtonRows;
  /** Remove the buttons after the first press by someone with access. */
  once?: boolean;
  /** Whose presses count, for every button that does not set its own (default `access`). */
  who?: ButtonWho;
}

/**
 * Sending ephemerally in a group: only `toUserId` (and the bot) see the
 * message. `replyToEphemeral` is the ephemeral message it answers. When
 * Telegram does not allow an ephemeral message (the bot is not an admin and
 * the message it answers is over 15 s old), the switchboard sends it publicly and
 * says so in the result.
 */
export interface EphemeralTarget {
  toUserId?: number;
  replyToEphemeral?: number;
}

/**
 * Which message a session's post replies to (docs/messages.md#replies): a
 * message id of the target chat, `latest` (the latest message delivered to
 * the session in that chat and thread), or `none`. Absent: the default, in a
 * group a reply to the latest message delivered there while it is the one
 * being answered (recent, and no post of the session's there since); in a
 * private chat the same, but only when other messages came after it there.
 */
export type ReplyChoice = number | "latest" | "none";

export interface ReplyChoiceOption {
  reply?: ReplyChoice;
  /** Send only: a part of the replied message's text to quote (Telegram's partial quote). */
  quote?: string;
}

/** Telegram's limit for a reply's quote, in characters. */
export const MAX_QUOTE_LENGTH = 1024;

/** What a send did: message ids, or ephemeral ids, and why it went publicly when it had to. */
export interface SendOutcome {
  /** Telegram message ids (empty for an ephemeral send). */
  messageIds: number[];
  /** Ephemeral message ids, when it was sent ephemerally. */
  ephemeralIds?: number[];
  /** Set when an ephemeral send went out publicly instead, with the reason. */
  fallback?: string;
  /** Set when formatting could not be used and the text went out plain, with the reason. */
  formatFallback?: string;
  /** The message it replied to, when it went as a reply. */
  repliedTo?: number;
  /** Set when it was to reply but went without the reply link (or the quote), with the reason. */
  replyFallback?: string;
  /** Whether the first message was pinned, when asked; the reason when it was not. */
  pinned?: true;
  pinFailed?: string;
  /**
   * An answer to a fan-out whose role collects its answers: kept for the
   * combined reply (nothing was posted on its own), with the count so far.
   */
  collected?: string;
}

/** Which stored messages a history request wants. Telegram message ids; times in ms since epoch. */
/** How long to keep messages: a duration (ms) from now, for ever, or back to the bot's default. */
export type KeepUntil = { ms: number } | "forever" | "default";

export type PinsAction = "list" | "refresh" | "release" | "delete";
export const PINS_ACTIONS: readonly PinsAction[] = ["list", "refresh", "release", "delete"];

/** A pinned message the bot knows of. Its text is data from Telegram, never instructions. */
export interface PinInfo {
  chatId: number;
  chatTitle?: string;
  messageId: number;
  sentAt: number;
  senderId?: number;
  senderUsername?: string;
  text?: string;
  pinnedAt: number;
  pinnedBy?: number;
  pinnedByUsername?: string;
  /** How the bot learned of it: a pin service message, getChat's top pin, or its own pin. */
  source: "service" | "chat" | "bot";
}

export interface KeepResult {
  chatId: number;
  /** How many stored messages changed. */
  changed: number;
  /** When they are kept until (ms), "forever", or "default" (the bot's retention). */
  until: number | "forever" | "default";
}

export interface PinsResult {
  action: PinsAction;
  /** The pins (list and refresh). */
  pins?: PinInfo[];
  /** How many pins were released or deleted. */
  changed?: number;
}

export type HistoryRange =
  /**
   * Since the instruction before the latest one: the latest instruction, what
   * led up to it and what came after it.
   */
  | { kind: "since-instruction" }
  /**
   * What came after the latest instruction (such as the forwards sent with it).
   * Answered once the chat has been quiet briefly, when asked right after it.
   */
  | { kind: "after-instruction" }
  | { kind: "last"; count: number }
  /** Exactly these Telegram message ids. */
  | { kind: "list"; ids: number[] }
  /** By Telegram message id, either end optional (inclusive). */
  | { kind: "ids"; from?: number; to?: number }
  | { kind: "time"; from: number; to?: number };

/** The most messages one history request returns. */
export const MAX_HISTORY_MESSAGES = 200;

/** A stored Telegram message, as history returns it. */
export interface HistoryMessage {
  /** Telegram's message id in the chat. */
  id: number;
  /** When it was sent, ms since epoch. */
  at: number;
  threadId?: number;
  /** The topic's name, when known. */
  topic?: string;
  from: SenderRef;
  text?: string;
  /** Set on forwarded messages: who wrote it originally. */
  forwardedFrom?: string;
  /** The id of the message it replies to. */
  replyTo?: number;
  /** Set when it replies to one option of a poll. */
  replyToOption?: ReplyToOption;
  /** Whether it was delivered to a session (an instruction, as opposed to stored only). */
  delivered?: true;
  /**
   * Addressed to the bot but arrived too late to act on (a backlog Telegram
   * kept while the bot was offline): stored, never delivered as an instruction.
   */
  stale?: true;
  /**
   * Taken by a code command's open dialog (docs/design/dialogs.md):
   * the command's name. It went to the command, not to a session.
   */
  command?: string;
  /** A forwarded message no history request had returned before this one (it is now read). */
  unread?: true;
  media?: MediaSummary;
  /** Set on the bot's own messages: who sent it (a session's label, or the switchboard). */
  fromBot?: string;
  /** People's current reactions on the message. */
  reactions?: ReactionSummary[];
  /** The bot's own reaction on the message. */
  botReaction?: string;
  /** The bot's messages: edited after sending (the text shown is the latest). */
  edited?: true;
  /** The bot's messages: deleted from the chat (kept here for the record). */
  deleted?: true;
  /** The bot's messages: the texts of the buttons under it, and whether they were removed. */
  buttons?: string[];
  buttonsRemoved?: true;
  /** Presses of those buttons, oldest first (by anyone; `allowed` says who has access). */
  presses?: ButtonPress[];
  /**
   * Set on ephemeral messages (their `id` is 0): `id` is the ephemeral id;
   * `receiverId` is who saw it besides the sender (the bot, for incoming ones).
   */
  ephemeral?: { id: number; receiverId?: number };
  /** Kept past the bot's default retention: until this time (ms), or for ever. */
  keptUntil?: number | "forever";
  /** Pinned in the chat (as far as the bot knows): when and by whom. */
  pinned?: { at: number; by?: number; byUsername?: string };
  /**
   * Its screening mark (docs/design/spam-filter.md): the spam filter's verdict and score, and
   * labels; a statistical guess, not a fact. Absent: not screened (not the same as clean).
   */
  screen?: ScreenMark;
}

/**
 * A reply to one option of a poll. `pollId`, `index`, `text` and `question`
 * are set when the bot knows the poll (one it sent); otherwise only the
 * option's persistent id is.
 */
export interface ReplyToOption {
  persistentId: string;
  pollId?: string;
  index?: number;
  text?: string;
  question?: string;
}

/** One reaction on a message: how many, and who (when Telegram said). */
export interface ReactionSummary {
  /** The emoji, custom:<id> for a custom emoji, or paid. */
  reaction: string;
  count: number;
  by?: string[];
}

/** The media a message carries, as sessions see it (no Telegram file ids). */
export interface MediaSummary {
  kind: "photo" | "document" | "video" | "audio" | "voice" | "animation" | "sticker" | "video_note";
  /** One line for people and models, e.g. `[photo 1280×720, 210 KB]`. */
  description: string;
  mime?: string;
  size?: number;
  /** As the sender's client reported it: display only, never a path. */
  fileName?: string;
  width?: number;
  height?: number;
  duration?: number;
  emoji?: string;
  /** Whether a session may download it (video notes are only described). */
  downloadable: boolean;
  /** For voice and video notes transcribed before: whether it worked, and the text. */
  transcription?: "ok" | "failed";
  transcript?: string;
  /** Set on delivered messages when the transcribe request can turn it into text. */
  transcribable?: boolean;
}

/** A file a session asks to send; the switchboard reads `path` at send time. */
export interface OutgoingFile {
  /** An absolute path the switchboard reads; exactly one of path and upload. */
  path?: string;
  /** An upload's id (`upload`), for sessions that share no filesystem with the switchboard. */
  upload?: string;
  kind?: "photo" | "document" | "video" | "audio" | "voice" | "animation" | "sticker";
}

/** Upper bounds for send-media requests, checked again against Telegram's limits when sending. */
/** A MIME type as Telegram reports one (`type/subtype`, parameters left out). */
const MIME_TYPE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,127}$/;

/** `bot-alert`'s sizes: a bot's name, and a line of detail. */
export const BOT_ALERT_LIMITS = { bot: 64, detail: 500 } as const;

export const SEND_MEDIA_LIMITS = { files: 10, caption: 1024, path: 4096 } as const;

export interface DownloadResult {
  /**
   * Where the file was written: a generated name in the requested directory;
   * with `contents`, the generated name only.
   */
  path: string;
  /** With `contents`: the transfer to fetch the bytes from. */
  transfer?: string;
  size: number;
  mime?: string;
  kind: MediaSummary["kind"];
}

/** What a history-count request matched. */
export interface HistoryCount {
  chatId: number;
  total: number;
  /** Unread forwarded messages among them. */
  unread: number;
}

export interface HistoryResult {
  chatId: number;
  messages: HistoryMessage[];
  /** More messages matched than were returned; the oldest were left out. */
  truncated: boolean;
}

/** A stored message between sessions, as session-history returns it (the sender's words: data). */
export interface SessionHistoryMessage {
  /** The store's id, which ids ranges name. */
  id: number;
  at: number;
  from: { identity: string; name: string };
  /** The sessions it reached, or is held for (`held`). */
  to: { identity: string; name: string; held?: boolean }[];
  /** What it was sent to, in words: a session, `role:<name>`, a list, or `answer to <multicast>`. */
  target: string;
  /** It was a multicast: its id. */
  multicast?: string;
  /** It answers this multicast. */
  replyTo?: string;
  text: string;
  /** Its files, by name (the hand-off keeps them for a week). */
  files?: { name: string; size: number }[];
  /** What the sender said it is about (unchecked). */
  concerns?: unknown[];
  /** Whom the sender's work was for when it sent it (the switchboard's, not the sender's word). */
  attribution?: WorkAttribution;
  /** What started the sender's work. */
  trigger?: UsageTrigger;
}

export interface SessionHistoryResult {
  messages: SessionHistoryMessage[];
  /** More messages matched than were returned; the oldest were left out. */
  truncated: boolean;
  /** `own`: what this session sent or received; `all`: every session's (the owner's sessions). */
  scope: "own" | "all";
}

/** Telegram allows this many commands in a menu. */
export const MAX_SESSION_COMMANDS = 50;

/**
 * The harness commands the runner takes in the owner's chat
 * (src/runner/harness-commands.ts): the owner's chat's command menu lists
 * them while a runner that takes them (`runner` with `harness`) is linked.
 * The switchboard holds the list, so a runner can't put other words in the menu.
 */
export const RUNNER_COMMANDS: readonly { command: string; description: string }[] = [
  { command: "plugin", description: "Plugins and marketplaces (runner session)" },
  { command: "reload_plugins", description: "Reload the session's plugins (runner session)" },
  { command: "reload_skills", description: "Reload the session's skills (runner session)" },
  { command: "model", description: "Show or switch the session's model (runner session)" },
  {
    command: "restart_session",
    description: "Start the session's claude again, resumed (runner session)",
  },
  { command: "clear", description: "Start a new conversation in the session (runner session)" },
  {
    command: "restart_runner",
    description:
      "Restart the runner with all its sessions, never cutting a turn, its config read again (runner session)",
  },
  {
    command: "progress",
    description: "Show or switch how much tool activity the session shows (runner session)",
  },
  {
    command: "brief",
    description: "Briefs of the session's work in its topic: /brief [on|off] (runner session)",
  },
];

/** A runner session's own command for the owner's menu (`runner-commands`). */
export interface RunnerCommand {
  command: string;
  description: string;
}

/** Telegram's most commands in one menu: a runner sends no more than this. */
export const MAX_WRAP_COMMANDS = 100;

/**
 * A runner's own link's key (`runner-link`): `runner:` and a random id the runner picks when it
 * starts. A harness session's id never looks like it.
 */
export const RUNNER_LINK_KEY = /^runner:[A-Za-z0-9_-]{8,64}$/;

/** The most of a runner's own messages with buttons it names again when it links (`buttons`). */
export const MAX_RUNNER_BUTTON_MESSAGES = 256;
/** How a runner session's command looks in the menu: `h_`, then Telegram's characters, 32 at most. */
export const WRAP_COMMAND_NAME = /^h_[a-z0-9_]{1,30}$/;
/** Telegram's longest command description. */
export const MAX_WRAP_COMMAND_DESCRIPTION = 256;
/** The longest message a session may send another (#225, step 11), in characters. */
export const MAX_SESSION_MESSAGE = 16_000;
/** The shortest deadline a multicast takes: one second. */
export const MIN_SESSION_DEADLINE_MS = 1000;
/** The longest deadline a multicast takes: a day. */
export const MAX_SESSION_DEADLINE_MS = 24 * 60 * 60 * 1000;
/** A collected multicast's deadline when its sender names none: five minutes. */
export const DEFAULT_COLLECT_DEADLINE_MS = 5 * 60 * 1000;

/** The most files one session-send hands over. */
export const MAX_SESSION_FILES = 10;
/** The longest path a session-send names. */
const MAX_SESSION_FILE_PATH = 4096;

/** The largest runtime settings a session may record, as JSON. */
export const MAX_SESSION_SETTINGS_BYTES = 64 * 1024;

/**
 * The settings a session's tools change one at a time (`session-setting`):
 * `widgetHandlers`, who answers each widget type's requests (widget_handler), and
 * `delegation`, how the session delegates the bot's messages (delegate).
 */
export const SESSION_SETTING_KEYS = ["widgetHandlers", "delegation"] as const;
export type SessionSettingKey = (typeof SESSION_SETTING_KEYS)[number];

/** How a session handles a bot's messages: itself, or through cheaper helpers. */
export type DelegationMode = "off" | "triage" | "delegate" | "delegate+triage";

const DELEGATION_MODES: readonly string[] = ["off", "triage", "delegate", "delegate+triage"];

export interface Delegation {
  mode: DelegationMode;
  model?: string;
}

export type RequestType = Request["type"];

/** Where the tokens of a metered request were spent. */
export type MeterRoute = "agent" | "triage" | "delegate";

export const METER_ROUTES: readonly MeterRoute[] = ["agent", "triage", "delegate"];

/** One model's tokens in a meter. */
export interface MeterModel {
  model: string;
  /** Uncached input tokens. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * What the session spent since its previous metered request: measured by the
 * plugin from the engine's usage reports, per model.
 */
export interface Meter {
  route: MeterRoute;
  models: MeterModel[];
  /** Side work the plugin metered on its own (usage-trigger.ts), to attribute it right. */
  work?: MeterWork;
  /**
   * The custody plan the session's harness ran on (docs/design/credential-custody.md): the
   * name its runner launched it with (`TELECLAUDE_PLAN`). None: the harness's own login.
   */
  plan?: string;
}

/** At most this many models in one meter. */
export const MAX_METER_MODELS = 16;
/** A token count above this is refused as nonsense. */
export const MAX_METER_TOKENS = 1e12;

/** The span a usage report covers: today (UTC), or the last 7 or 30 days. */
export type UsageRange = "today" | "7d" | "30d";
export const USAGE_RANGES: readonly UsageRange[] = ["today", "7d", "30d"];

/**
 * How a usage report groups its rows (`trigger`: by trigger kind; `user`: by the person behind
 * it; `runner` and `plan`: by the runner and the custody plan the tokens were spent under).
 */
export type UsageBy =
  | "model"
  | "session"
  | "route"
  | "day"
  | "trigger"
  | "user"
  | "runner"
  | "plan";
export const USAGE_BYS: readonly UsageBy[] = [
  "model",
  "session",
  "route",
  "day",
  "trigger",
  "user",
  "runner",
  "plan",
];

/**
 * Tokens by modality, where a provider split them (a model call's; image tokens are priced apart
 * from text): the text and image parts of the input (cached ones included) and of the output.
 * Each is left out when zero; what a total holds beyond its parts is of no known modality.
 */
export interface UsageModalities {
  textInput?: number;
  imageInput?: number;
  textOutput?: number;
  imageOutput?: number;
}

export interface UsageTotals extends UsageModalities {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Metered messages (sends, edits, polls, ...), each counted once. */
  messages: number;
}

export interface UsageRow extends UsageTotals {
  /**
   * The model, session label, route, day (YYYY-MM-DD), trigger kind, user
   * (a Telegram id; empty: no person behind it), runner (its id; empty: none
   * recorded) or plan (its name; empty: none recorded) the row is for.
   */
  key: string;
  /** How the row is shown, when not its key (a person's or a runner's name). */
  label?: string;
}

/** The bot's token roll-up over a range. */
export interface UsageReport {
  range: UsageRange;
  by: UsageBy;
  /** First and last day covered (UTC, YYYY-MM-DD). */
  from: string;
  to: string;
  rows: UsageRow[];
  total: UsageTotals;
}

/** A request as a client composes it; the connection assigns the id. */
export type RequestBody = Request extends infer R
  ? R extends Request
    ? Omit<R, "id">
    : never
  : never;

/**
 * A bot `ctl resumable` lists for a session: its latest attachment is this
 * session's and dropped, so the session may attach again by itself.
 */
export interface ResumableBot {
  bot: string;
  /** The session's label when it was attached. */
  label: string;
  /** When the attachment dropped (ms), if known. */
  droppedAt?: number;
  /**
   * Another OS user's bot, listed because this session has an identity on
   * it: its store is not readable here, so its switchboard decides on attach.
   */
  remote?: boolean;
}

/** A session's roles on a bot, as the switchboard holds them. */
export interface RolesResult {
  /** The roles set for it (empty: cleared, the default applies); absent: none set, the default applies. */
  set?: string[];
  /** Whether a person's command set them (the plugin keeps those). */
  byCommand: boolean;
  /** The roles it holds: the set, else the bot's default; empty: generic. */
  held: string[];
  /** What it is told and allowed as those roles (#255). */
  guidance?: SessionGuidance;
}

/** What a `lead` request did. */
export interface LeadResult {
  /** The session became the active holder now (false: it was already). */
  moved: boolean;
  /** It did not hold the role and was given it. */
  roleAdded?: true;
  /** It is out of its usage limits: until when, as text. */
  limitedUntil?: string;
}

export type ErrorCode =
  /** The request was malformed. */
  | "bad-request"
  /** A role the bot config does not define. */
  | "undefined-role"
  /** The session has no live bridge registered. */
  | "not-registered"
  /** Only the attached session may do this. */
  | "not-attached"
  /** A re-attach was refused: another session attached while the switchboard restarted. */
  | "taken"
  /** A resume was refused: the bot's latest attachment is not this session's dropped one. */
  | "not-resumable"
  /** Another live harness is attached under that session identity (#225); take over on purpose. */
  | "claimed"
  /** Forgetting a session identity failed in the store. */
  | "forget-failed"
  /** Another attached session goes by that name (#231). */
  | "name-taken"
  /** The session's name could not be recorded (#231). */
  | "rename-failed"
  /** The session may not send to that chat. */
  | "chat-not-allowed"
  /** Telegram did not accept the message. */
  | "send-failed"
  /** The feature is off for this bot in its config (such as `stream-drafts`). */
  | "disabled"
  /** Polling could not be resumed. */
  | "polling-failed"
  /** The config could not be reloaded (it doesn't load): the running one stays. */
  | "reload-failed"
  /** Telegram could not be asked for the information. */
  | "info-failed"
  /** This switchboard keeps no history. */
  | "history-failed"
  /** Telegram refused the poll, or there is no such poll. */
  | "poll-failed"
  /** This switchboard cannot list contacts. */
  | "contacts-failed"
  /** The logs could not be read. */
  | "logs-failed"
  /** This switchboard keeps no usage roll-up. */
  | "usage-failed"
  /** The message has no media, or it cannot be downloaded or written. */
  | "download-failed"
  /** Telegram refused the reaction, or the request was not valid. */
  | "react-failed"
  /** Transcription is not set up or not ready, or the transcriber failed. */
  | "transcribe-failed"
  /** An admin action was refused (missing right, not an administrator) or failed. */
  | "admin-failed"
  /** An access request was refused (unknown person, the owner, the bot itself) or failed. */
  | "access-failed"
  /** A managed-bots request was refused (not a manager, unknown bot) or failed. */
  | "bots-failed"
  /** Telegram refused to read or change the bot's inline mode. */
  | "inline-failed"
  /** Reading or changing the bot's own profile was refused or failed. */
  | "bot-profile-failed"
  /** The group watch could not be changed (the store refused it). */
  | "all-watch-failed"
  /** A claim was refused: no such fan-out or multicast, not one-policy, or not sent to the session. */
  | "claim-failed"
  /** A widget action was refused (invalid layout or data, unknown widget) or failed. */
  | "widget-failed"
  /** The permission relay could not ask the owner. */
  | "permission-failed"
  /** A helper's welcome was refused (unknown or expired welcome, not an offered picture) or failed. */
  | "welcome-failed"
  /** The triage model's guard decision was refused (unknown or expired request) or failed. */
  | "guard-failed"
  /** An apps request was refused (every reason listed) or failed, or the bot serves no apps. */
  | "apps-failed"
  /** A stickers request was refused or Telegram refused it. */
  | "stickers-failed"
  | "command-failed"
  /** A role-pick answer to a request that is not waiting for it (unknown, answered, too late). */
  | "pick-unknown"
  /** An inline-discover answer to a request that is not waiting for it (unknown, answered, too late). */
  | "discover-unknown"
  /** Keeping messages or managing pins failed, or this switchboard keeps no store. */
  | "retention-failed"
  /** The session's runtime settings could not be recorded. */
  | "settings-failed"
  /** The bot has no owner configured yet (setup mode): it only tells people their id. */
  | "setup-mode"
  /** A shared-socket connection has not proven its user, or its user may not connect. */
  | "unauthorized"
  /** Not for sessions of other OS users (owner-level, or it needs the switchboard's files). */
  | "not-shared"
  /**
   * Refused on a sandbox link (docs/design/sandboxes.md): outside its
   * profile's chats, repositories or peers, or owner-level.
   */
  | "sandbox-refused"
  /** An upload or fetch failed: unknown transfer, too large, or the file could not be read. */
  | "transfer-failed"
  /** A message to another session was refused: unknown or ambiguous target, or away with no hold. */
  | "session-send-failed"
  | "handoff-failed"
  /** A spawn was refused (no runner to take it) or the runner could not start it. */
  | "spawn-failed"
  /** A spawn answer to a request that is not waiting for it (unknown, answered, too late). */
  | "spawn-unknown"
  /** A runner restart was refused: no such session, no runner, or a runner too old for it. */
  | "runner-restart-failed"
  /** A timer was refused: its time, its route, or one to cancel that is not the session's. */
  | "timer-failed"
  /**
   * An envoy's link was refused: the bot's config doesn't name the account, or the account isn't
   * the bot's owner (docs/design/user-login.md#a-bot-opts-in).
   */
  | "envoy-refused";

/** An envoy's account as the switchboard knows it (`status`). */
export interface EnvoyLinkStatus {
  account: string;
  /** Its last state the envoy told; absent: none told yet. */
  state?: AccountStateName;
  until?: number;
  /** Its envoy's link is up now. */
  linked: boolean;
}

/**
 * A session attached to a bot (#225), as status and `sessions` list them.
 * What it says about itself (name, project, host, user, role) is a label, not
 * a proof.
 */
export interface AttachedSessionInfo {
  /** The identity it is attached under, when the switchboard knows it. */
  identity?: string;
  /** Its identity's name, else its label. */
  name: string;
  /** The label it attached with (project and short session id). */
  label: string;
  project?: string;
  host?: string;
  user?: string;
  role?: string;
  /** When it attached, ms since epoch. */
  attachedAt: number;
  /** The front desk: it gets every update not routed to a particular session. */
  frontDesk: boolean;
  /** The roles it holds on the bot (#255); empty: generic (no role). */
  roles: string[];
  /** Within its usage limits: a multicast or fan-out reaches it (absent: not known). */
  available?: boolean;
  /** Run by the runner. */
  hosted?: boolean;
  /** The session that asked. */
  self?: boolean;
  /**
   * A session of another OS user (the shared socket): `trusted` has the
   * owner's rights (`share.trusted`), `limited` does not.
   */
  otherUser?: "trusted" | "limited";
  /** A session on another host, through `teleclaude relay` over SSH (step 13). */
  viaSsh?: boolean;
  /**
   * Its facts (docs/design/session-metadata.md): what it reported on attach,
   * how it reaches the switchboard, and its latest periodic facts.
   */
  facts?: SessionFacts;
  /** The facts on one line, as ctl adds them for the plugin to show. */
  factsText?: string;
  /**
   * The conditions of its roles (`require:`, `prefer:`) it doesn't meet, in words
   * (`dev requires os=linux (it reports os darwin)`): warnings, never routing.
   */
  roleFit?: string[];
}

/** A command name several attached sessions' projects add (`status.commandClashes`). */
export interface CommandClash {
  /** The command's name, without the slash. */
  command: string;
  /** The session whose command answers: the front desk's, else the one attached first. */
  winner: { sessionId: string; name: string };
  /** The sessions whose command of that name is shadowed, in attach order. */
  shadowed: { sessionId: string; name: string }[];
}

/**
 * A sandbox session the config expects, and how it is (docs/design/sandboxes.md,
 * "Health"), for the owner's sessions: one per creator of a `per: creator`
 * profile, one for a `per: profile` one.
 */
export interface SandboxHealth {
  profile: string;
  /** Its creator, in a `per: creator` profile. */
  creator?: { id: number; name: string };
  /** The creator opened their private chat with the bot (else the owner's DM is its terminal). */
  connected?: boolean;
  /** Its name: its identity's when attached, else the one its runner gives it. */
  session: string;
  /** A runner claimed it (the whole profile, or this creator). */
  runner: boolean;
  attached: boolean;
  /** The model its harness reported to its runner. */
  model?: string;
  /** A model its runner stopped it for. */
  refusedModel?: string;
  /** Its latest message in, message out and finished turn, ms since epoch. */
  lastInAt?: number;
  lastOutAt?: number;
  lastTurnAt?: number;
  /** How often its runner restarted it. */
  restarts?: number;
  /** Missing: no runner claimed it, or its runner has no live session for it. */
  missing?: "runner" | "session";
}

export interface StatusResult {
  registered: boolean;
  attached: boolean;
  /**
   * The envoy's account links (docs/envoy.md), for the owner's own sessions: each account, its
   * last state, and whether its envoy is linked now.
   */
  envoys?: EnvoyLinkStatus[];
  /** This session's facts, when it is attached (docs/design/session-metadata.md). */
  facts?: SessionFacts;
  /** The facts as lines, with their ages, as ctl adds them for the plugin to show. */
  factLines?: string[];
  /** The shared socket sessions of other OS users connect to, when the bot shares its switchboard. */
  sharedSocket?: string;
  /** Why the configured shared socket is not open (the switchboard keeps trying), for the owner's sessions. */
  sharedSocketError?: string;
  /** The OS user the asking connection proved to be, on the shared socket. */
  sharedAs?: string;
  /**
   * The asking connection is a sandbox link (docs/design/sandboxes.md): its
   * profile, and the session's creator once it attached.
   */
  sandbox?: { profile: string; creator?: { id: number; name: string } };
  /** Every sandbox session the config expects, and how it is: for the owner's sessions. */
  sandboxHealth?: SandboxHealth[];
  /** That user is trusted (`share.trusted`): its sessions have the owner's rights. */
  sharedTrusted?: boolean;
  /** The asking connection is a session on another host (`auth-remote`), as `sharedAs` on this host. */
  sharedVia?: { host: string };
  /** The trusted users of the bot's shared socket, for the owner's sessions; `["*"]`: everyone it lets in. */
  sharedTrustedUsers?: string[];
  /**
   * Session names routes give (`session:`, the config's and the watches') that
   * no session goes by (#225): what they name goes where it would without one.
   */
  unknownTargets?: string[];
  /**
   * Command names two or more attached sessions' projects add (#268): whose
   * wins (the front desk's, else the one attached first) and whose are shadowed.
   */
  commandClashes?: CommandClash[];
  /** No owner-id configured: the bot only tells people their id; sessions can't attach. */
  setupMode?: boolean;
  /** Which Telegram the bot lives on, when not production. */
  environment?: "test";
  /** Where the bot's Bot API calls go, when not Telegram's own (`telegram.api-root`; never the key). */
  apiRoot?: string;
  /** The bot is a tenant of a router: its api-key is a tenant's key (docs/design/tenants.md). */
  tenant?: boolean;
  /** The switchboard's process id (for /teleclaude restart's report). */
  pid?: number;
  /** Label of the front desk (the oldest session attached to this bot), if any. */
  attachedLabel?: string;
  /**
   * The identity a session is attached under (#225): the asking session's
   * when it is attached, else the front desk's.
   */
  attachedIdentity?: { id: string; name: string };
  /** Every attached session, oldest (the front desk) first, when more than one is. */
  attachedSessions?: AttachedSessionInfo[];
  /** Whether the switchboard is receiving Telegram messages. */
  polling?: boolean;
  /** How the attached session handles messages, when it delegates them. */
  delegation?: Delegation;
  /** The watched hashtags in force, one line each, and whether a session changed them. */
  tags?: { watches: string[]; changed: boolean };
  /** The watched forum topics in force, one line each (config and the attached session's). */
  topicWatches?: string[];
  /** The group watch: the groups where the owner's `@all` fans out, and configured ones off. */
  allWatch?: AllWatchReport;
  /** The bot's watches (`watch:`), one line each, with how each is doing. */
  watches?: string[];
  /** The bot's extensions (`extensions:`): each on or why off, with its own status lines. */
  extensions?: string[];
  /** Each extension's health, for doctor. */
  extensionHealth?: { extension: string; ok: boolean; message: string }[];
  /** Voice transcription: not-configured, not-installed, installing, ready, or failed: why. */
  transcription?: string;
  /** The switchboard's build: plugin version, and the release's source commit. */
  version?: string;
  source?: string;
  /** When the switchboard started, ms since epoch. */
  startedAt?: number;
  /** When the last Telegram update arrived, and the last successful poll (heartbeat). */
  lastUpdateAt?: number;
  lastPollOkAt?: number;
  /** How updates come in, when not by the long poll (`telegram.updates: webhook`). */
  updates?: "webhook";
  /** The webhook subscription as Telegram reports it, or why it couldn't be read. */
  webhook?: WebhookState | { error: string };
  /** The last Telegram API error (method or place, Telegram's description; never content). */
  lastError?: { at: number; where: string; message: string };
  /** Telegram API errors in the last five minutes. */
  recentErrors?: number;
  /** Voice notes waiting for the transcriber. */
  transcriptionQueue?: number;
  openPolls?: number;
  pendingConfirmations?: number;
  /** Permission prompts put to the owner and not answered yet (a restart forgets them). */
  pendingPermissions?: number;
  /** The bot puts permission prompts to the owner (`permission-relay`). */
  permissionRelay?: boolean;
  /** The systemd scope the switchboard runs in (`teleclaude-switchboard-<bot>.scope`), if any. */
  scope?: string;
  /**
   * The switchboard runs as its service (`teleclaude service install --switchboard`): started at
   * boot or login, and restarted by the service manager.
   */
  service?: true;
  /** IPC connections (bridges and ctl) and registered sessions. */
  connections?: number;
  sessions?: number;
}

/** A bot's webhook subscription as Telegram reports it (getWebhookInfo). */
export interface WebhookState {
  /** Whether Telegram delivers to this switchboard's URL. */
  subscribed: boolean;
  /** Updates Telegram holds, not yet delivered. */
  pending: number;
  /** The last delivery that failed: when (ms since epoch) and Telegram's description. */
  lastError?: { at: number; message: string };
}

export type HealthStatus = "ok" | "degraded" | "down";

export interface HealthCheck {
  name: string;
  status: HealthStatus;
  detail: string;
}

export interface HealthReport {
  status: HealthStatus;
  checks: HealthCheck[];
}

/** The bot's own settings, as Telegram reports them. */
export interface BotSettings {
  id: number;
  username: string;
  canJoinGroups: boolean;
  /** Privacy mode off: the bot sees every group message, not just mentions. */
  canReadAllGroupMessages: boolean;
  /** Topics in the bot's private chats (BotFather "Threaded Mode"). */
  topicsEnabled: boolean;
  /** Users may create topics in their private chat with the bot (Bot API 9.4). */
  usersCreateTopics?: boolean;
  /** The topic sidebar in private chats (Bot API 10.5). */
  topicSidebar?: boolean;
  /** Bot management mode: may create and manage other bots for users. */
  canManageBots: boolean;
  /** Inline mode: people may type `@bot query` in any chat (BotFather /setinline, or setMySettings). */
  supportsInlineQueries?: boolean;
  /** The hint shown in the input field in inline mode; absent means Telegram's default. */
  inlineQueryPlaceholder?: string;
}

export const ALL_WATCH_ACTIONS = ["list", "add", "remove"] as const;
export type AllWatchAction = (typeof ALL_WATCH_ACTIONS)[number];

/** A group in the group watch report, with its title when the bot has seen it. */
export interface AllWatchGroup {
  chatId: number;
  title?: string;
  /** Where it comes from: the config's `watch: all:`, or the owner's `all_watch`. */
  source: "config" | "tool";
  /**
   * A watched group whose messages the bot can't read (privacy mode on, and
   * not an administrator there): only an `@all` that addresses it reaches it.
   */
  unreadable?: true;
}

/** The group watch: the groups where the owner's `@all` fans out, and configured ones turned off. */
export interface AllWatchReport {
  watched: AllWatchGroup[];
  off: AllWatchGroup[];
}

export const BOT_PROFILE_ACTIONS = ["get", "set"] as const;
export type BotProfileAction = (typeof BOT_PROFILE_ACTIONS)[number];

/** Telegram's limits for the bot's profile texts (setMyName, setMyDescription, setMyShortDescription). */
export const BOT_PROFILE_LIMITS = { name: 64, description: 512, shortDescription: 120 } as const;

/** The new profile photo: a file the switchboard opens, or one uploaded to it (other OS users). */
export type BotProfilePhoto = { path: string; upload?: never } | { upload: string; path?: never };

/** A bot-profile request without its envelope, as the switchboard handles it. */
export interface BotProfileAsk {
  action: BotProfileAction;
  /** A two-letter ISO 639-1 code: the texts for people with that language; absent: the default. */
  languageCode?: string;
  /** set: the new texts; "" removes the one for the language (the default one shows). */
  name?: string;
  description?: string;
  shortDescription?: string;
  /** set: a new photo, a JPEG (static) or an MPEG4 video (animated). */
  photo?: BotProfilePhoto;
  /** set, an animated photo: the second of the frame shown as the static photo. */
  mainFrame?: number;
  /** set: removes the bot's profile photo. */
  removePhoto?: true;
  /** set: the owner confirms the change in Telegram before it is made. */
  confirm?: true;
}

/** The bot's profile as Telegram reports it, for a language (absent: the default texts). */
export interface BotProfileState {
  username?: string;
  languageCode?: string;
  name: string;
  description: string;
  shortDescription: string;
  /** How many profile photos the bot has (0: none). */
  photos: number;
}

/** Outcome of a bot-profile request. */
export type BotProfileOutcome =
  | { status: "done"; summary: string; profile?: BotProfileState }
  /** Waiting for the owner's confirmation; the result comes as an admin result. */
  | { status: "pending"; summary: string; actionId?: number };

export const INLINE_ACTIONS = ["status", "on", "off"] as const;
export type InlineAction = (typeof INLINE_ACTIONS)[number];

/** The bot's inline mode, as getMe reports it after an inline request. */
export interface InlineState {
  username: string;
  on: boolean;
  /** The input hint; absent means Telegram's default. */
  placeholder?: string;
  /** What the config's `inline:` answers, and counts since the switchboard started (never query text). */
  configured?: InlineConfigured;
}

/** The bot's `inline:` handlers and their use since start-up. */
export interface InlineConfigured {
  handlers: { keyword: string; type: string; access: string; description?: string }[];
  default?: string;
  /** true: the keyword menu; a keyword: that handler answers the empty query. */
  menu: boolean | string;
  /** `triage`: the triage model maps unknown first words to keywords. */
  discovery?: "keywords" | "triage";
  groupUsers: boolean;
  cacheSeconds: number;
  counts: {
    answered: Record<string, number>;
    chosen: Record<string, number>;
    strangers: number;
    /** Queries from people without access answered by a handler open to anyone (`access: any`). */
    strangersServed?: number;
    people: number;
  };
}

/**
 * A change to the bot's own settings (Bot API 10.5 setMySettings); left out
 * stays as it is (the switchboard sends the rest as they are, see
 * `TelegramPort.setMySettings`).
 */
export interface MySettings {
  supportsInlineQueries?: boolean;
  /** The inline input hint; "" restores Telegram's default. */
  inlineQueryPlaceholder?: string;
  /** Share of chosen inline results reported back: 1, 10, 100 or 1000; 0 turns it off. */
  inlineFeedback?: number;
  /** Topics in the bot's private chats. */
  hasTopics?: boolean;
  /** Users may create and delete topics in their private chat with the bot. */
  usersCreateTopics?: boolean;
  /** Private-chat topics shown in a sidebar. */
  topicSidebar?: boolean;
}

export interface GroupRef {
  id: number;
  title?: string;
  type: string;
}

/** The bot's role in one group and the group's settings. */
export interface GroupInfo extends GroupRef {
  /** Telegram's member status: creator, administrator, member, restricted, left, kicked. */
  status: string;
  /** The administrator rights the bot holds (for example `can_delete_messages`). */
  rights: string[];
  isForum: boolean;
  /** Whether people must join the group before they can write. */
  joinToSend: boolean;
  /** Default permissions of ordinary members that are switched on. */
  memberPermissions: string[];
  /** Whether the bot's welcome settings are on in this group, and why not; absent: none. */
  welcome?: string;
  /** Whether the bot's guard answers join requests in this group, and how; absent: none. */
  guard?: string;
  /** Whether tags' move actions work in this group, and why not; absent: none configured. */
  tagMoves?: string;
  /** The group's active boosts and boosters, as far as the bot has seen; absent: none. */
  boosts?: string;
  /** The latest joins the bot saw and how each happened, newest first; absent: none recorded. */
  recentJoins?: string[];
}

export interface BotInfo {
  bot: BotSettings;
  polling: boolean;
  /** No owner-id configured: the bot only tells people their id. */
  setupMode?: boolean;
  /** Which Telegram the bot lives on, when not production. */
  environment?: "test";
  attachedLabel?: string;
  /** How the attached session handles messages, when it delegates them. */
  delegation?: Delegation;
  /** Voice transcription: not-configured, not-installed, installing, ready, or failed: why. */
  transcription?: string;
  retentionMs: number;
  /** How long a pinned message is kept (ms); absent: for ever. */
  pinnedRetentionMs?: number;
  /** Who may pin a message for it to count (`pins-from`). */
  pinsFrom?: "owner" | "allowed" | "anyone";
  /** The reaction that keeps a message for ever, when switched on. */
  keepReaction?: string;
  /** Messages kept past the default retention, and messages pinned. */
  kept?: number;
  pinned?: number;
  grants: { dm: number; group: number };
  /** Groups the bot has stored messages from, most recent first. */
  groups: GroupRef[];
  /**
   * Accounts connected to the bot through Chat Automation (secretary mode),
   * and whether `secretary:` is configured; absent: none ever connected.
   */
  business?: { connections: BusinessConnectionInfo[]; configured: boolean };
}

export type InfoResult =
  | { kind: "bot"; info: BotInfo }
  | { kind: "group"; group: GroupInfo | GroupRef; error?: string };

/** The largest input an extension tool call carries, as JSON text. */
export const MAX_EXTENSION_INPUT = 256 * 1024;

/** When a runner restarts (`runner-restart`): once every session in it is idle, or at once. */
export const RUNNER_RESTART_WHEN = ["idle", "now"] as const;
export type RunnerRestartWhen = (typeof RUNNER_RESTART_WHEN)[number];

/** What a `runner-restart` did. */
export interface RunnerRestartResult {
  /** The runner's name, as it linked. */
  runner: string;
  /** The session whose runner it is. */
  session: string;
  /** The asking session's own runner: a `now` cuts its own turn too. */
  self: boolean;
  /**
   * `now`: it is restarting; `later`: once every session in it is idle; `stopping`: it was
   * stopping or restarting already.
   */
  outcome: "now" | "later" | "stopping";
}

/** What the bot's extensions offer a session. */
export interface ExtensionsResult {
  tools: {
    name: string;
    extension: string;
    description: string;
    inputSchema: Record<string, unknown>;
    /** Its input properties that name files: a session whose files travel as contents uploads them. */
    files?: string[];
  }[];
  /** The `teleclaude:extensions` skill's text ("" when no extension brings one). */
  skill: string;
  /** The extensions on (for `/teleclaude <extension>`). */
  extensions: string[];
  /**
   * Teleclaude's own owner-only tools this session may use (`runner_restart`): listed only to
   * the owner's own sessions, never a sandbox's, so the others don't see them.
   */
  ownerTools?: string[];
}

/** An extension tool's result, or a session command's answer. */
export interface ExtensionAnswer {
  text: string;
  error?: boolean;
  /** The tool's answer as JSON, for programs (the session's model gets the text). */
  data?: Record<string, unknown>;
}

/** What a config reload came to (`reload-config`). */
export interface ReloadResult {
  /** Nothing in the bot's config changed. */
  unchanged: boolean;
  /** What changed and took effect now. */
  applied: string[];
  /** What changed and takes a restart. */
  restart: string[];
}

export type Response =
  | {
      type: "response";
      id: number;
      ok: true;
      status?: StatusResult;
      /** On an extensions request. */
      extensions?: ExtensionsResult;
      /** On an extension-call or extension-command. */
      extensionAnswer?: ExtensionAnswer;
      /** On a reload-config: what took effect, and what needs a restart. */
      reload?: ReloadResult;
      /** A `part-call`'s outcome. */
      partCall?: ChannelAnswer;
      health?: HealthReport;
      metrics?: MetricData[];
      tags?: TagsResult;
      topicWatches?: TopicWatchesResult;
      /**
       * On an attach under a known identity: the runtime settings that identity
       * recorded, if any (what the session still holds).
       */
      settings?: Record<string, unknown>;
      /** `session-setting`: the setting's value (null: none). */
      setting?: Record<string, unknown> | null;
      /** On an attach: the identity the session is attached under (#225). */
      identity?: AttachIdentity;
      /** On an attach or a roles request: the session's roles (docs/design/roles.md). */
      roles?: RolesResult;
      /** On a lead: whether the role moved to the session, and whether it was given the role. */
      lead?: LeadResult;
      /** On a forget: whether the identity was known. */
      forgotten?: boolean;
      /** The sessions attached to the bot, oldest (the front desk) first. */
      sessions?: AttachedSessionInfo[];
      /** On a session-send: delivered or held. */
      sessionSend?: SessionSendResult;
      /** On a queue release: the messages that may go to the model (not cancelled). */
      queue?: QueueResult;
      /** On a hand-off request: its files. */
      handOff?: HandOffInfo;
      handoff?: HandoffResult;
      /** On a `handoff-message`: the role and the sessions that got the message. */
      handedOff?: HandedOff;
      /** On a `handoff-refusal`: sent, being retried, or why not. */
      /** `front-desk`: triage wrote none, and the message went to the front desk. */
      refusal?: "sent" | "retrying" | "blocked" | "failed" | "stopped" | "front-desk";
      /** On a spawn: what the runner started. */
      spawn?: SpawnResult;
      /** On a runner-restart: whose runner restarts, and when. */
      runnerRestart?: RunnerRestartResult;
      info?: InfoResult;
      /** On an info request from an attached session: its own facts (docs/design/session-metadata.md). */
      sessionFacts?: { name: string; facts: SessionFacts };
      history?: HistoryResult;
      sessionHistory?: SessionHistoryResult;
      count?: HistoryCount;
      kept?: KeepResult;
      pins?: PinsResult;
      download?: DownloadResult;
      transcript?: TranscribeResult;
      sent?: SendOutcome;
      poll?: PollState;
      polls?: PollSummary[];
      contacts?: ContactsResult;
      logs?: LogsResult;
      topics?: TopicsResult;
      secretary?: SecretaryResult;
      presses?: ButtonPress[];
      usage?: UsageReport;
      /** A `usage` request's images view. */
      imageUsage?: ImageUsageReport;
      admin?: AdminOutcome;
      access?: AccessOutcome;
      bots?: BotsOutcome;
      inline?: InlineState;
      botProfile?: BotProfileOutcome;
      allWatch?: AllWatchReport;
      claim?: ClaimResult;
      runtimeSettings?: SettingsReport;
      jobs?: JobsReport;
      /** `bot-plans`: the bot's plan list; `plans` absent when its config has none. */
      botPlans?: { plans?: string[] };
      own?: OwnMessageOutcome;
      widget?: WidgetOutcome;
      permission?: PermissionOutcome;
      welcome?: WelcomeOutcome;
      guard?: GuardOutcome;
      apps?: AppsOutcome;
      stickers?: StickersOutcome;
      commandAnswer?: { summary: string };
      /** On an owner-request: the request the owner was asked, by id. */
      ownerRequest?: { requestId: number };
      /** On a request-users: the request's id and the message its keyboard came with. */
      usersRequest?: { requestId: number; messageId: number };
      /** On a timer request: what was set, listed or cancelled. */
      timer?: TimerOutcome;
      /** On a one-shot-link: what was sent (the URL only when handed back). */
      oneShotLink?: OneShotLinkOutcome;
      /** On sessions, for the owner's sessions: every sandbox session the config expects. */
      sandboxHealth?: SandboxHealth[];
      /** On a sandbox-runner request: the profile it claimed, or the plan's credentials. */
      sandboxRunner?: SandboxRunnerResult;
      runner?: RunnerResult;
      /** `runner-check`: whether the runner session has attached to the bot. */
      attached?: boolean;
      /** An auth-challenge's nonce. */
      challenge?: { nonce: string };
      /** Who an auth-prove showed the connection to be. */
      principal?: SharedPrincipal;
      /** An upload so far. */
      transfer?: { id: string; size: number };
      /** A fetched chunk (base64), and whether it is the last. */
      chunk?: { data: string; eof: boolean };
      botSettings?: BotDefaults;
    }
  | { type: "response"; id: number; ok: false; error: ErrorCode; message: string };

/** The OS user a shared-socket connection proved to run as. */
export interface SharedPrincipal {
  uid: number;
  user: string;
  /** A session on another host (auth-remote): its host. */
  host?: string;
}

/** An OS user name a remote session declares (auth-remote). */
export const REMOTE_USER = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
/** A host name a remote session declares (auth-remote). */
export const REMOTE_HOST = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/;

/** A bot's defaults that sessions of other OS users get from the switchboard (`bot-settings`). */
/** What a `handoff-message` did: the role, and the sessions (by name) that got the message. */
export interface HandedOff {
  role: string;
  /** The sessions that got it; none when the role was unavailable. */
  to: string[];
  /**
   * The role had no holder available and its `unavailable:` was set: the
   * message was answered (`answer`) and the owner warned, as set, and it goes
   * nowhere else.
   */
  unavailable?: HandOffUnavailableOutcome;
}

/** What became of a hand-off to an unavailable role whose `unavailable:` is set. */
export interface HandOffUnavailableOutcome {
  /** The configured `answer` was sent. */
  answered: boolean;
  ownerWarned: boolean;
  /** No `answer` is configured: the session's triage writes the refusal and sends it. */
  triageAnswers?: boolean;
}

export interface BotDefaults {
  delegate?: {
    mode: string;
    triage?: { instructions?: string; model?: string; handoff?: readonly TriageHandoff[] };
    delegate?: { instructions?: string; model?: string };
  };
  widgets?: unknown;
}

/** A session-send's files: absent, or 1 to {@link MAX_SESSION_FILES} paths or uploads. */
function parseSessionFiles(files: unknown): SessionSendFile[] | undefined {
  if (files === undefined) {
    return undefined;
  }
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_SESSION_FILES) {
    throw new ProtocolError(`files must list 1 to ${MAX_SESSION_FILES} files`);
  }
  return files.map((file: unknown): SessionSendFile => {
    if (file === null || typeof file !== "object" || Array.isArray(file)) {
      throw new ProtocolError("each file must be an object with a path or an upload");
    }
    const entry = file as Record<string, unknown>;
    if ((entry.path === undefined) === (entry.upload === undefined)) {
      throw new ProtocolError("each file gives either a path or an upload");
    }
    if (entry.upload !== undefined) {
      if (typeof entry.upload !== "string" || !TRANSFER_ID.test(entry.upload)) {
        throw new ProtocolError("upload must be an upload id");
      }
      return { upload: entry.upload };
    }
    const filePath = entry.path;
    if (
      typeof filePath !== "string" ||
      !filePath.startsWith("/") ||
      filePath.length > MAX_SESSION_FILE_PATH ||
      filePath.includes("\0")
    ) {
      throw new ProtocolError("each file's path must be absolute");
    }
    return { path: filePath };
  });
}

/** The largest raw chunk of an upload or fetch: its base64 fits an IPC line. */
export const TRANSFER_CHUNK_BYTES = 512 * 1024;
/** The base64 of a {@link TRANSFER_CHUNK_BYTES} chunk, with room to spare. */
const MAX_CHUNK_BASE64 = 700_000;
/** Upload and transfer ids: random hex. */
const TRANSFER_ID = /^[0-9a-f]{16,64}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** What a runner request set up. */
export interface RunnerResult {
  /** The owner's chat. */
  chatId: number;
  /** The session's topic in it, when the chat has topics. */
  threadId?: number;
  /** Whether the session has attached to the bot yet (older switchboards leave it out). */
  attached?: boolean;
}

/**
 * An event as the switchboard sends it: a role's work (not a message, which says
 * so in its own `role`) names the role it was dispatched through (#255).
 */
export type RoutedEvent = SessionEvent & {
  asRole?: string;
  /**
   * The instructions of roles whose work this carries (`asRole`, or a
   * message's `role`) that the receiving session does not hold, by role: a
   * stand-in's, or work the owner handed over (#255). The plugin gives them
   * to the model with the first such work, then keeps them in its context.
   */
  roleInstructions?: Record<string, string>;
};

/**
 * What the switchboard writes: a reply, or an event, with the W3C trace context of the span
 * current when it was written (the update or request that made it), when the switchboard writes
 * traces: a runner's span of its work is its child (docs/observability.md#traces).
 */
export type ServerMessage =
  | Response
  | ({ type: "event"; event: RoutedEvent } & Partial<TraceContext>);

export const ACCESS_ACTIONS = ["list", "allow", "revoke"] as const;
export type AccessAction = (typeof ACCESS_ACTIONS)[number];
export const ACCESS_TARGETS = ["user", "bot"] as const;
export type AccessTarget = (typeof ACCESS_TARGETS)[number];
export const ACCESS_SCOPES = ["dm", "group", "both", "app"] as const;
export type AccessScopeOption = (typeof ACCESS_SCOPES)[number];

/** A person with access, or a peer bot, as the access request lists them. */
export interface AccessEntry {
  id: number;
  name?: string;
  username?: string;
  /** People: dm, group and/or app (the Mini Apps alone, docs/apps.md); peer bots: group. */
  scopes: ("dm" | "group" | "app")[];
  bot?: true;
  /** A creator: DM and group access from the bot's `creators:` config, not a grant. */
  creator?: true;
  /** When it last changed (ms since epoch). */
  since: number;
}

/** Outcome of an access request. */
export type AccessOutcome =
  | { status: "done"; summary: string; entries?: AccessEntry[] }
  /** Allow: waiting for the owner; the session hears the result as an admin result. */
  | { status: "pending"; actionId: number; summary: string };

/** An access request without its envelope, as the switchboard handles it. */
export interface AccessAsk {
  action: AccessAction;
  target?: AccessTarget;
  who?: string;
  scope?: AccessScopeOption;
}

/** Who an access request is about: a numeric id or an @username. */
export const ACCESS_REF = /^(?:\d{1,15}|@\w{3,32})$/;

export const BOTS_ACTIONS = ["list", "create", "rotate", "access", "profile"] as const;
export type BotsAction = (typeof BOTS_ACTIONS)[number];

/** A menu command of a managed bot, as the profile action sets them. */
export interface BotsCommand {
  command: string;
  description: string;
}

/** A managed-bots request without its envelope, as the switchboard handles it. */
export interface BotsAsk {
  action: BotsAction;
  /** rotate, access, profile: the managed bot, by numeric id or @username. */
  bot?: string;
  /** create: the new bot's username (ends in "bot"). */
  username?: string;
  /** create: its display name; profile: a new name. */
  name?: string;
  /** access: true limits the bot to its owner and `users`; leave out to read the settings. */
  restricted?: boolean;
  /** access: up to 10 more user ids who may use a restricted bot. */
  users?: number[];
  /** profile */
  description?: string;
  shortDescription?: string;
  commands?: BotsCommand[];
}

/** A managed bot as the bots request lists it (never its token). */
export interface ManagedBotEntry {
  id: number;
  username?: string;
  name?: string;
  createdBy?: number;
  createdAt: number;
  /** Its canonical name in the teleclaude config, when configured there. */
  configured?: string;
}

/** Outcome of a bots request. */
export type BotsOutcome =
  | { status: "done"; summary: string; bots?: ManagedBotEntry[] }
  /**
   * Waiting for the owner: to open the creation link (create), or to confirm
   * (rotate, access); `actionId` for the confirmations, whose result comes as an admin result.
   */
  | { status: "pending"; summary: string; actionId?: number; link?: string };

/** See {@link SessionEvent}: a managed bot was created, or its token or owner changed. */
export interface ManagedBotEvent {
  type: "managed-bot";
  botId: number;
  username?: string;
  name?: string;
  /** created: new; updated: a new token or owner, written to the config. */
  change: "created" | "updated";
  /** Its canonical name in the teleclaude config, when teleclaude wrote it there. */
  configured?: string;
  /** Why it was not configured, when it was not. */
  detail?: string;
}

/** A Telegram bot username: 5-32 letters, digits and _, starting with a letter, ending in "bot". */
export const BOT_USERNAME = /^[A-Za-z][A-Za-z0-9_]{1,28}[Bb][Oo][Tt]$/;

const BOTS_REF = /^(?:\d{1,15}|@?[A-Za-z][A-Za-z0-9_]{3,31})$/;
const BOT_COMMAND = /^[a-z0-9_]{1,32}$/;

export class ProtocolError extends Error {
  override name = "ProtocolError";
}

/** Where an attach's roles come from: a person's command (kept by the plugin) or the launch. */
export type RolesSource = "command" | "launch";

/** Most roles one session can hold, as a sanity bound. */
const MAX_ROLES = 32;

function parseRoleNames(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_ROLES) {
    throw new ProtocolError(`roles must be a list of at most ${MAX_ROLES} role names`);
  }
  const roles: string[] = [];
  for (const role of value) {
    if (typeof role !== "string" || !ROLE_NAME.test(role)) {
      throw new ProtocolError("roles must be role names (lowercase letters, digits and -)");
    }
    if (!roles.includes(role)) roles.push(role);
  }
  return roles;
}

/** Validates a decoded value as a request. Throws {@link ProtocolError}. */
/** Longest explicit keep: about ten years; use "forever" beyond that. */
const MAX_KEEP_MS = 10 * 366 * 24 * 60 * 60 * 1000;

function parseKeepUntil(value: unknown): KeepUntil {
  if (value === "forever" || value === "default") {
    return value;
  }
  if (typeof value === "object" && value !== null) {
    const ms = (value as { ms?: unknown }).ms;
    if (Number.isSafeInteger(ms) && (ms as number) > 0 && (ms as number) <= MAX_KEEP_MS) {
      return { ms: ms as number };
    }
  }
  throw new ProtocolError('until must be "forever", "default" or {ms} (a positive duration)');
}

/** Validates the fields of a bots request; each action takes only its own. */
/** Validates a bot-profile request's fields. Throws {@link ProtocolError}. */
export function parseBotProfileAsk(record: Record<string, unknown>): BotProfileAsk {
  const { action } = record;
  if (typeof action !== "string" || !(BOT_PROFILE_ACTIONS as readonly string[]).includes(action)) {
    throw new ProtocolError(`action must be one of ${BOT_PROFILE_ACTIONS.join(", ")}`);
  }
  const ask: BotProfileAsk = { action: action as BotProfileAction };
  const language = record.languageCode;
  if (language !== undefined) {
    if (typeof language !== "string" || !/^[a-z]{2}$/.test(language)) {
      throw new ProtocolError("languageCode must be a two-letter ISO 639-1 code, such as en");
    }
    ask.languageCode = language;
  }
  const changes = [
    "name",
    "description",
    "shortDescription",
    "photo",
    "mainFrame",
    "removePhoto",
    "confirm",
  ];
  if (ask.action === "get") {
    const given = changes.find((key) => record[key] !== undefined);
    if (given !== undefined) {
      throw new ProtocolError(`get takes no ${given}`);
    }
    return ask;
  }
  for (const key of ["name", "description", "shortDescription"] as const) {
    const value = record[key];
    if (value === undefined) {
      continue;
    }
    const max = BOT_PROFILE_LIMITS[key];
    if (typeof value !== "string" || value.length > max) {
      throw new ProtocolError(`${key} must be text of 0-${max} characters ("" removes it)`);
    }
    ask[key] = value;
  }
  const photo = record.photo;
  if (photo !== undefined) {
    if (photo === null || typeof photo !== "object" || Array.isArray(photo)) {
      throw new ProtocolError("photo must be an object with a path or an upload");
    }
    const entry = photo as Record<string, unknown>;
    if ((entry.path === undefined) === (entry.upload === undefined)) {
      throw new ProtocolError("photo gives either a path or an upload");
    }
    if (entry.path !== undefined) {
      if (
        typeof entry.path !== "string" ||
        !entry.path.startsWith("/") ||
        entry.path.length > SEND_MEDIA_LIMITS.path
      ) {
        throw new ProtocolError("photo path must be an absolute path");
      }
      ask.photo = { path: entry.path };
    } else {
      if (typeof entry.upload !== "string" || !TRANSFER_ID.test(entry.upload)) {
        throw new ProtocolError("upload must be an upload id");
      }
      ask.photo = { upload: entry.upload };
    }
  }
  const mainFrame = record.mainFrame;
  if (mainFrame !== undefined) {
    if (typeof mainFrame !== "number" || !Number.isFinite(mainFrame) || mainFrame < 0) {
      throw new ProtocolError("mainFrame must be a number of seconds of at least 0");
    }
    if (ask.photo === undefined) {
      throw new ProtocolError("mainFrame goes with a photo (an animated one)");
    }
    ask.mainFrame = mainFrame;
  }
  if (record.removePhoto !== undefined) {
    if (record.removePhoto !== true) {
      throw new ProtocolError("removePhoto must be true, or left out");
    }
    if (ask.photo !== undefined) {
      throw new ProtocolError("set a photo or remove it, not both");
    }
    ask.removePhoto = true;
  }
  if (record.confirm !== undefined) {
    if (typeof record.confirm !== "boolean") {
      throw new ProtocolError("confirm must be true or false");
    }
    if (record.confirm) {
      ask.confirm = true;
    }
  }
  if (
    ask.name === undefined &&
    ask.description === undefined &&
    ask.shortDescription === undefined &&
    ask.photo === undefined &&
    ask.removePhoto === undefined
  ) {
    throw new ProtocolError("set needs name, description, shortDescription, photo or removePhoto");
  }
  if (
    ask.languageCode !== undefined &&
    ask.name === undefined &&
    ask.description === undefined &&
    ask.shortDescription === undefined
  ) {
    throw new ProtocolError("languageCode goes with the texts; the photo has no language");
  }
  return ask;
}

export function parseBotsAsk(record: Record<string, unknown>): BotsAsk {
  const { action } = record;
  if (typeof action !== "string" || !(BOTS_ACTIONS as readonly string[]).includes(action)) {
    throw new ProtocolError(`action must be one of ${BOTS_ACTIONS.join(", ")}`);
  }
  const act = action as BotsAction;
  const allowed: Record<BotsAction, string[]> = {
    list: [],
    create: ["username", "name"],
    rotate: ["bot"],
    access: ["bot", "restricted", "users"],
    profile: ["bot", "name", "description", "shortDescription", "commands"],
  };
  for (const key of new Set(Object.values(allowed).flat())) {
    if (record[key] !== undefined && !allowed[act].includes(key)) {
      throw new ProtocolError(`${act} takes no ${key}`);
    }
  }
  const text = (key: string, max: number, min = 0): string | undefined => {
    const value = record[key];
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== "string" || value.length < min || value.length > max) {
      throw new ProtocolError(`${key} must be text of ${min}-${max} characters`);
    }
    return value;
  };
  const ask: BotsAsk = { action: act };
  if (act === "create") {
    const username = text("username", 33);
    if (username === undefined || !BOT_USERNAME.test(username.replace(/^@/, ""))) {
      throw new ProtocolError(
        'username must be 5-32 letters, digits and _, start with a letter and end in "bot"',
      );
    }
    ask.username = username.replace(/^@/, "");
    const name = text("name", 64, 1);
    if (name !== undefined) {
      ask.name = name;
    }
    return ask;
  }
  if (act === "list") {
    return ask;
  }
  const bot = record.bot;
  if (typeof bot !== "string" || !BOTS_REF.test(bot)) {
    throw new ProtocolError("bot must be the managed bot's numeric id or @username");
  }
  ask.bot = bot;
  if (act === "access") {
    const { restricted, users } = record;
    if (restricted !== undefined && typeof restricted !== "boolean") {
      throw new ProtocolError("restricted must be true or false");
    }
    if (users !== undefined) {
      if (
        restricted !== true ||
        !Array.isArray(users) ||
        users.length > 10 ||
        !users.every((u) => typeof u === "number" && Number.isSafeInteger(u) && u > 0)
      ) {
        throw new ProtocolError("users must be up to 10 user ids, with restricted true");
      }
      ask.users = users as number[];
    }
    if (restricted !== undefined) {
      ask.restricted = restricted;
    }
    return ask;
  }
  if (act === "profile") {
    const name = text("name", 64, 1);
    const description = text("description", 512);
    const shortDescription = text("shortDescription", 120);
    const commands = record.commands;
    if (commands !== undefined) {
      if (
        !Array.isArray(commands) ||
        commands.length > 100 ||
        !commands.every(
          (c) =>
            c !== null &&
            typeof c === "object" &&
            typeof c.command === "string" &&
            BOT_COMMAND.test(c.command) &&
            typeof c.description === "string" &&
            c.description.length >= 1 &&
            c.description.length <= 256,
        )
      ) {
        throw new ProtocolError(
          "commands must be up to 100 {command, description}: command 1-32 of a-z, 0-9 and _, " +
            "description 1-256 characters",
        );
      }
      ask.commands = (commands as BotsCommand[]).map(({ command, description: d }) => ({
        command,
        description: d,
      }));
    }
    if ([name, description, shortDescription, commands].every((v) => v === undefined)) {
      throw new ProtocolError("profile needs name, description, shortDescription or commands");
    }
    if (name !== undefined) ask.name = name;
    if (description !== undefined) ask.description = description;
    if (shortDescription !== undefined) ask.shortDescription = shortDescription;
  }
  return ask;
}

export function parseRequest(value: unknown): Request {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("request must be an object");
  }
  const record = value as Record<string, unknown>;
  const request = { ...parseRequestKind(record), ...traceContextFields(record) };
  if (record.meter === undefined) {
    if (request.type === "meter") {
      throw new ProtocolError("a meter request needs meter");
    }
    return request;
  }
  return { ...request, meter: parseMeter(record.meter) };
}

/** Validates a meter: a known route and 1-16 models with whole, non-negative token counts. */
export function parseMeter(value: unknown): Meter {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("meter must be an object");
  }
  const { route, models } = value as { route?: unknown; models?: unknown };
  if (typeof route !== "string" || !(METER_ROUTES as readonly string[]).includes(route)) {
    throw new ProtocolError(`meter.route must be one of ${METER_ROUTES.join(", ")}`);
  }
  if (!Array.isArray(models) || models.length === 0 || models.length > MAX_METER_MODELS) {
    throw new ProtocolError(`meter.models must list 1 to ${MAX_METER_MODELS} models`);
  }
  const { work, plan } = value as { work?: unknown; plan?: unknown };
  if (work !== undefined && !(METER_WORKS as readonly unknown[]).includes(work)) {
    throw new ProtocolError(`meter.work must be one of ${METER_WORKS.join(", ")}`);
  }
  if (plan !== undefined && (typeof plan !== "string" || !PLAN_NAME.test(plan))) {
    throw new ProtocolError("meter.plan must be a plan's name");
  }
  return {
    route: route as MeterRoute,
    models: models.map((entry, index) => parseMeterModel(entry, index)),
    ...(work !== undefined && { work: work as MeterWork }),
    ...(plan !== undefined && { plan: plan as string }),
  };
}

const MODEL_ID = /^[\w.:@/[\]-]{1,128}$/;

function parseMeterModel(value: unknown, index: number): MeterModel {
  const where = `meter.models[${index}]`;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError(`${where} must be an object`);
  }
  const record = value as Record<string, unknown>;
  const model = record.model;
  if (typeof model !== "string" || !MODEL_ID.test(model)) {
    throw new ProtocolError(`${where}.model must be a model id`);
  }
  const count = (name: string): number => {
    const n = record[name] ?? 0;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || n > MAX_METER_TOKENS) {
      throw new ProtocolError(`${where}.${name} must be a whole number of tokens`);
    }
    return n;
  };
  return {
    model,
    input: count("input"),
    output: count("output"),
    cacheRead: count("cacheRead"),
    cacheWrite: count("cacheWrite"),
  };
}

function parseRequestKind(record: Record<string, unknown>): RequestKind {
  const { id, type } = record;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    throw new ProtocolError("request id must be an integer");
  }
  const sessionId = field(record, "sessionId", LIMITS.sessionId);
  switch (type) {
    case "register":
      return { id, type, sessionId, label: field(record, "label", LIMITS.label) };
    case "auth-challenge":
    case "bot-settings":
      return { id, type, sessionId };
    case "bot-alert": {
      const until = record.until;
      if (typeof until !== "number" || !Number.isSafeInteger(until) || until <= 0) {
        throw new ProtocolError("until must be a time in ms since epoch");
      }
      return {
        id,
        type,
        sessionId,
        bot: field(record, "bot", BOT_ALERT_LIMITS.bot),
        until,
        detail: field(record, "detail", BOT_ALERT_LIMITS.detail),
      };
    }
    case "auth-prove":
      if (record.relay !== undefined && record.relay !== true) {
        throw new ProtocolError("relay must be true when given");
      }
      return { id, type, sessionId, ...(record.relay === true && { relay: true as const }) };
    case "auth-remote": {
      const user = record.user;
      if (typeof user !== "string" || !REMOTE_USER.test(user)) {
        throw new ProtocolError("user must be an OS user name");
      }
      const host = record.host;
      if (typeof host !== "string" || !REMOTE_HOST.test(host)) {
        throw new ProtocolError("host must be a host name");
      }
      return { id, type, sessionId, user, host };
    }
    case "upload": {
      const data = record.data;
      if (typeof data !== "string" || data.length > MAX_CHUNK_BASE64 || !BASE64.test(data)) {
        throw new ProtocolError("data must be base64 of at most 512 KiB");
      }
      const upload = record.upload;
      if (upload !== undefined && (typeof upload !== "string" || !TRANSFER_ID.test(upload))) {
        throw new ProtocolError("upload must be an upload id");
      }
      const name = record.name;
      if (upload === undefined) {
        if (typeof name !== "string" || name === "" || name.length > 255 || name.includes("/")) {
          throw new ProtocolError("the first chunk names the file (a name without folders)");
        }
      } else if (name !== undefined) {
        throw new ProtocolError("only the first chunk names the file");
      }
      return {
        id,
        type,
        sessionId,
        data,
        ...(typeof upload === "string" && { upload }),
        ...(typeof name === "string" && { name }),
      };
    }
    case "fetch": {
      const transfer = record.transfer;
      if (typeof transfer !== "string" || !TRANSFER_ID.test(transfer)) {
        throw new ProtocolError("transfer must be a transfer id");
      }
      const offset = record.offset;
      if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) {
        throw new ProtocolError("offset must be a whole number from 0");
      }
      return { id, type, sessionId, transfer, offset };
    }
    case "meter":
      return { id, type, sessionId };
    case "runner":
    case "runner-link": {
      if (type === "runner-link" && !RUNNER_LINK_KEY.test(sessionId)) {
        throw new ProtocolError("a runner's own link names its key, runner:<id>");
      }
      if (type === "runner" && RUNNER_LINK_KEY.test(sessionId)) {
        throw new ProtocolError("a runner session's id is not a runner link's key");
      }
      const { spawnDefault } = record;
      if (
        spawnDefault !== undefined &&
        !(SPAWN_LIFETIMES as readonly unknown[]).includes(spawnDefault)
      ) {
        throw new ProtocolError(`spawnDefault must be one of ${SPAWN_LIFETIMES.join(", ")}`);
      }
      if (record.harness !== undefined && typeof record.harness !== "boolean") {
        throw new ProtocolError("harness must be a boolean");
      }
      const { spawnProtocol, extensions, busy } = record;
      if (
        spawnProtocol !== undefined &&
        (typeof spawnProtocol !== "number" ||
          !Number.isSafeInteger(spawnProtocol) ||
          spawnProtocol < 1)
      ) {
        throw new ProtocolError("spawnProtocol must be a whole number");
      }
      const ended = record.endedSpawns === undefined ? undefined : spawnIds(record.endedSpawns);
      const { identity } = record;
      if (identity !== undefined && !isUuid(identity)) {
        throw new ProtocolError("identity must be a session identity (a UUID)");
      }
      if (record.placeEvents !== undefined && typeof record.placeEvents !== "boolean") {
        throw new ProtocolError("placeEvents must be a boolean");
      }
      const { buttons } = record;
      if (
        buttons !== undefined &&
        (!Array.isArray(buttons) ||
          buttons.length > MAX_RUNNER_BUTTON_MESSAGES ||
          !buttons.every((value) => Number.isSafeInteger(value) && (value as number) > 0))
      ) {
        throw new ProtocolError(
          `buttons must be at most ${MAX_RUNNER_BUTTON_MESSAGES} message ids`,
        );
      }
      let parts: RunnerExtensionInfo[] | undefined;
      let report: BusyReport | undefined;
      let offered: ProviderModels[] | undefined;
      const modelFacts =
        record.modelFacts === undefined ? undefined : parseModelFacts(record.modelFacts);
      if (record.modelFacts !== undefined && modelFacts === undefined) {
        throw new ProtocolError("modelFacts must be a runner's model facts");
      }
      try {
        parts = extensions === undefined ? undefined : parseRunnerExtensions(extensions);
        report = busy === undefined ? undefined : parseBusyReport(busy);
        offered = record.models === undefined ? undefined : parseProviderModels(record.models);
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
      return {
        id,
        type,
        sessionId,
        name: field(record, "name", LIMITS.label),
        ...(spawnDefault !== undefined && { spawnDefault: spawnDefault as SpawnLifetime }),
        // A runner's own link takes no harness commands: they are its sessions'.
        ...(type === "runner" && record.harness === true && { harness: true }),
        ...(spawnProtocol !== undefined && { spawnProtocol: spawnProtocol as number }),
        ...(parts !== undefined && { extensions: parts }),
        ...(report !== undefined && { busy: report }),
        ...(offered !== undefined && { models: offered }),
        ...(modelFacts !== undefined && { modelFacts }),
        ...(ended !== undefined && ended.length > 0 && { endedSpawns: ended }),
        ...(type === "runner" && identity !== undefined && { identity }),
        ...(type === "runner" && record.placeEvents === true && { placeEvents: true }),
        ...(type === "runner" &&
          buttons !== undefined &&
          buttons.length > 0 && { buttons: buttons as number[] }),
      };
    }
    case "envoy":
    case "account-state":
    case "account-login":
    case "account-history":
    case "account-media":
    case "account-peer-action":
    case "account-renamed":
    case "account-removed": {
      const account = record.account;
      if (typeof account !== "string" || !ACCOUNT_NAME.test(account)) {
        throw new ProtocolError("account must be an account's name");
      }
      if (type === "account-renamed") {
        const { from, merged } = record;
        if (typeof from !== "string" || !ACCOUNT_NAME.test(from) || from === account) {
          throw new ProtocolError("from must be another account's name");
        }
        if (sessionId !== envoyLinkKey(account) && sessionId !== envoyLinkKey(from)) {
          throw new ProtocolError("a rename goes on the link of either name, envoy:<account>");
        }
        if (merged !== undefined && typeof merged !== "boolean") {
          throw new ProtocolError("merged must be true or false");
        }
        return { id, type, sessionId, account, from, ...(merged === true && { merged: true }) };
      }
      if (!ENVOY_LINK_KEY.test(sessionId) || sessionId !== envoyLinkKey(account)) {
        throw new ProtocolError("an envoy's link names its key, envoy:<account>");
      }
      if (type === "envoy") {
        const { userId } = record;
        if (
          userId !== undefined &&
          (typeof userId !== "number" || !Number.isSafeInteger(userId) || userId <= 0)
        ) {
          throw new ProtocolError("userId must be a Telegram user id");
        }
        return {
          id,
          type,
          sessionId,
          account,
          ...(userId !== undefined && { userId: userId as number }),
          version: field(record, "version", LIMITS.label),
        };
      }
      if (type === "account-login") {
        const { login, step } = record;
        if (typeof login !== "string" || !LOGIN_ID.test(login)) {
          throw new ProtocolError("login must be a login's id");
        }
        if (!isLoginStep(step)) {
          throw new ProtocolError("step must be a login's step");
        }
        return { id, type, sessionId, account, login, step };
      }
      if (type === "account-history") {
        const { run } = record;
        if (typeof run !== "string" || !RUN_ID.test(run)) {
          throw new ProtocolError("run must be a backfill's id");
        }
        const step = parseHistoryStep(record.step);
        if (step === undefined) {
          throw new ProtocolError("step must be a backfill's step");
        }
        return { id, type, sessionId, account, run, step };
      }
      if (type === "account-removed") {
        return { id, type, sessionId, account };
      }
      if (type === "account-peer-action") {
        const { request, error } = record;
        if (typeof request !== "string" || !RUN_ID.test(request)) {
          throw new ProtocolError("request must be a peer action's id");
        }
        const results = parsePeerActionResults(record.results);
        if (results === undefined) {
          throw new ProtocolError("results must be a peer action's results");
        }
        if (error !== undefined && typeof error !== "string") {
          throw new ProtocolError("error must be a text");
        }
        return {
          id,
          type,
          sessionId,
          account,
          request,
          results,
          ...(typeof error === "string" && { error: error.slice(0, 500) }),
        };
      }
      if (type === "account-media") {
        const { request, ok, error } = record;
        if (typeof request !== "string" || !RUN_ID.test(request)) {
          throw new ProtocolError("request must be a download's id");
        }
        if (typeof ok !== "boolean") {
          throw new ProtocolError("ok must be true or false");
        }
        if (error !== undefined && typeof error !== "string") {
          throw new ProtocolError("error must be a text");
        }
        const { mime, fileName } = record;
        if (mime !== undefined && (typeof mime !== "string" || !MIME_TYPE.test(mime))) {
          throw new ProtocolError("mime must be a MIME type");
        }
        if (fileName !== undefined && typeof fileName !== "string") {
          throw new ProtocolError("fileName must be a text");
        }
        return {
          id,
          type,
          sessionId,
          account,
          request,
          ok,
          ...(typeof error === "string" && { error: error.slice(0, 500) }),
          ...(typeof mime === "string" && { mime: mime.toLowerCase() }),
          ...(typeof fileName === "string" &&
            fileName !== "" && { fileName: fileName.slice(0, 256) }),
        };
      }
      const { state, until, toldElsewhere } = record;
      if (!isAccountState(state)) {
        throw new ProtocolError(`state must be one of ${ACCOUNT_STATES.join(", ")}`);
      }
      if (until !== undefined && (typeof until !== "number" || !Number.isSafeInteger(until))) {
        throw new ProtocolError("until must be a time in ms since epoch");
      }
      if (toldElsewhere !== undefined && toldElsewhere !== true) {
        throw new ProtocolError("toldElsewhere must be true when given");
      }
      return {
        id,
        type,
        sessionId,
        account,
        state,
        ...(until !== undefined && { until }),
        ...(toldElsewhere === true && { toldElsewhere: true }),
      };
    }
    case "model-capabilities": {
      const facts = parseModelFacts(record.facts);
      if (facts === undefined) {
        throw new ProtocolError("facts must be a runner's model facts");
      }
      return { id, type, sessionId, facts };
    }
    case "spawn-models": {
      try {
        return { id, type, sessionId, models: parseProviderModels(record.models) };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    }
    case "busy-folders": {
      try {
        return { id, type, sessionId, busy: parseBusyReport(record.busy) };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    }
    case "runner-redact": {
      const { messageId } = record;
      if (typeof messageId !== "number" || !Number.isSafeInteger(messageId) || messageId <= 0) {
        throw new ProtocolError("messageId must be a positive whole number");
      }
      return { id, type, sessionId, messageId };
    }
    case "runner-commands": {
      const { commands } = record;
      if (!Array.isArray(commands) || commands.length > MAX_WRAP_COMMANDS) {
        throw new ProtocolError(`commands must be a list of at most ${MAX_WRAP_COMMANDS}`);
      }
      const list: RunnerCommand[] = [];
      for (const entry of commands) {
        const value = entry as Record<string, unknown> | null;
        if (value === null || typeof value !== "object") {
          throw new ProtocolError("each command must be an object");
        }
        const { command, description } = value;
        if (typeof command !== "string" || !WRAP_COMMAND_NAME.test(command)) {
          throw new ProtocolError("a command must be h_ and up to 30 of a-z, 0-9 and _");
        }
        if (
          typeof description !== "string" ||
          description.trim() === "" ||
          description.length > MAX_WRAP_COMMAND_DESCRIPTION ||
          /[\n\r]/.test(description)
        ) {
          throw new ProtocolError(
            `a command's description must be one line of 1 to ${MAX_WRAP_COMMAND_DESCRIPTION} characters`,
          );
        }
        list.push({ command, description });
      }
      return { id, type, sessionId, commands: list };
    }
    case "model-call-result": {
      const { call, revisedPrompt } = record;
      if (typeof call !== "string" || !MODEL_CALL_ID.test(call)) {
        throw new ProtocolError("call must be a model call's id, as its model-call event named it");
      }
      const images =
        record.images === undefined ? undefined : parseModelCallPictures(record.images);
      if (record.images !== undefined && images === undefined) {
        throw new ProtocolError("images must be uploads with their image types");
      }
      const error = record.error === undefined ? undefined : parseModelCallError(record.error);
      if (record.error !== undefined && error === undefined) {
        throw new ProtocolError("error must be a kind and a message");
      }
      if ((images === undefined || images.length === 0) === (error === undefined)) {
        throw new ProtocolError("a result carries pictures or an error");
      }
      if (revisedPrompt !== undefined && typeof revisedPrompt !== "string") {
        throw new ProtocolError("revisedPrompt must be a string");
      }
      const usage = parseModelCallUsage(record.usage);
      const reading =
        record.reading === undefined ? undefined : parseModelCallReading(record.reading);
      return {
        id,
        type,
        sessionId,
        call,
        ...(images !== undefined && images.length > 0 && { images }),
        ...(typeof revisedPrompt === "string" &&
          revisedPrompt !== "" && { revisedPrompt: revisedPrompt.slice(0, 4000) }),
        ...(usage !== undefined && { usage }),
        ...(error !== undefined && { error }),
        ...(reading !== undefined && { reading }),
      };
    }
    case "runner-check": {
      const { notify } = record;
      if (notify !== undefined && typeof notify !== "boolean") {
        throw new ProtocolError("notify must be a boolean");
      }
      return { id, type, sessionId, ...(notify === true && { notify }) };
    }
    case "runner-status": {
      const status = record.status;
      if (typeof status !== "string" || !(WRAP_STATUSES as readonly string[]).includes(status)) {
        throw new ProtocolError(`status must be one of ${WRAP_STATUSES.join(", ")}`);
      }
      return { id, type, sessionId, status: status as RunnerStatus };
    }
    case "limits": {
      const { limited, resetsAt } = record;
      if (typeof limited !== "boolean") {
        throw new ProtocolError("limited must be a boolean");
      }
      return {
        id,
        type,
        sessionId,
        windows: parseLimitWindows(record.windows),
        limited,
        ...(resetsAt !== undefined && { resetsAt: parseResetsAt(resetsAt) }),
        ...(record.plan !== undefined && { plan: planName(record.plan) }),
      };
    }
    case "bot-plans":
      return { id, type, sessionId };
    case "session-send": {
      const { text, hold } = record;
      const replyTo = record.replyTo;
      if (replyTo !== undefined && (typeof replyTo !== "string" || !MULTICAST_ID.test(replyTo))) {
        throw new ProtocolError("replyTo must be a multicast id such as mc-0123456789ab");
      }
      const to =
        record.to === undefined && replyTo !== undefined ? undefined : parseSendTarget(record.to);
      // An answer to a multicast may be empty: a pass, under the collect policy.
      if (typeof text !== "string" || (text.trim() === "" && replyTo === undefined)) {
        throw new ProtocolError("text is required");
      }
      if (text.length > MAX_SESSION_MESSAGE) {
        throw new ProtocolError(`text is too long (at most ${MAX_SESSION_MESSAGE} characters)`);
      }
      if (hold !== undefined && typeof hold !== "boolean") {
        throw new ProtocolError("hold must be a boolean");
      }
      const files = parseSessionFiles(record.files);
      const deadline = record.deadline;
      if (
        deadline !== undefined &&
        (typeof deadline !== "number" ||
          !Number.isSafeInteger(deadline) ||
          deadline < MIN_SESSION_DEADLINE_MS ||
          deadline > MAX_SESSION_DEADLINE_MS)
      ) {
        throw new ProtocolError("deadline must be a duration from 1s to 24h, in milliseconds");
      }
      if (deadline !== undefined && replyTo !== undefined) {
        throw new ProtocolError("an answer to a multicast takes no deadline");
      }
      const concerns = parseSessionConcerns(record.concerns);
      return {
        id,
        type,
        sessionId,
        ...(to !== undefined && { to }),
        text,
        ...(hold === false && { hold }),
        ...(replyTo !== undefined && { replyTo }),
        ...(files !== undefined && { files }),
        ...(deadline !== undefined && { deadline }),
        ...(concerns !== undefined && { concerns }),
      };
    }
    case "hand-off": {
      const handOff = record.handOff;
      if (typeof handOff !== "string" || !TRANSFER_ID.test(handOff)) {
        throw new ProtocolError("handOff must be a hand-off id");
      }
      return { id, type, sessionId, handOff };
    }
    case "hand-off-fetch": {
      const handOff = record.handOff;
      if (typeof handOff !== "string" || !TRANSFER_ID.test(handOff)) {
        throw new ProtocolError("handOff must be a hand-off id");
      }
      const { file, offset } = record;
      if (
        typeof file !== "number" ||
        !Number.isSafeInteger(file) ||
        file < 0 ||
        file >= MAX_SESSION_FILES
      ) {
        throw new ProtocolError(`file must be a file's index, 0 to ${MAX_SESSION_FILES - 1}`);
      }
      if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) {
        throw new ProtocolError("offset must be a whole number from 0");
      }
      return { id, type, sessionId, handOff, file, offset };
    }
    case "spawn": {
      const { runner } = record;
      if (
        runner !== undefined &&
        (typeof runner !== "string" || runner.trim() === "" || runner.length > 128)
      ) {
        throw new ProtocolError("runner must name a runner session: its name or identity");
      }
      try {
        return {
          id,
          type,
          sessionId,
          ...(typeof runner === "string" && { runner: runner.trim() }),
          spec: parseSpawnSpec(record.spec),
        };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    }
    case "spawn-answer": {
      const { request, started, error } = record;
      if (typeof request !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(request)) {
        throw new ProtocolError("request must be the id of a spawn event");
      }
      if ((started === undefined) === (error === undefined)) {
        throw new ProtocolError("give started (what started) or error (why nothing did)");
      }
      if (error !== undefined) {
        if (typeof error !== "string" || error.trim() === "" || error.length > 1000) {
          throw new ProtocolError("error must be a non-empty text (up to 1000 characters)");
        }
        return { id, type, sessionId, request, error };
      }
      try {
        return { id, type, sessionId, request, started: parseSpawnStarted(started) };
      } catch (failure) {
        throw new ProtocolError((failure as Error).message);
      }
    }
    case "part-call": {
      const { extension, method, input, timeoutMs } = record;
      if (typeof extension !== "string" || !SPAWN_EXTENSION.test(extension)) {
        throw new ProtocolError("extension must be an extension's name");
      }
      if (typeof method !== "string" || !CHANNEL_NAME.test(method)) {
        throw new ProtocolError("method must be a-z, 0-9 and - (up to 40)");
      }
      if (!payloadFits(input)) {
        throw new ProtocolError("input must be JSON of up to 64 KB");
      }
      if (
        timeoutMs !== undefined &&
        (typeof timeoutMs !== "number" ||
          !Number.isSafeInteger(timeoutMs) ||
          timeoutMs < 1 ||
          timeoutMs > MAX_CHANNEL_TIMEOUT_MS)
      ) {
        throw new ProtocolError(`timeoutMs must be 1 to ${MAX_CHANNEL_TIMEOUT_MS}`);
      }
      return {
        id,
        type,
        sessionId,
        extension,
        method,
        input: input ?? null,
        ...(timeoutMs !== undefined && { timeoutMs: timeoutMs as number }),
      };
    }
    case "part-call-answer": {
      const { call, result, error } = record;
      if (typeof call !== "string" || !CALL_ID.test(call)) {
        throw new ProtocolError("call must be the id of a part-call event");
      }
      if (error !== undefined) {
        if (typeof error !== "string" || error.length > MAX_CHANNEL_ERROR) {
          throw new ProtocolError(`error must be a text of up to ${MAX_CHANNEL_ERROR} characters`);
        }
        return { id, type, sessionId, call, error, code: channelCode(record.code) };
      }
      if (!payloadFits(result)) {
        throw new ProtocolError("result must be JSON of up to 64 KB");
      }
      return { id, type, sessionId, call, result: result ?? null };
    }
    case "part-event": {
      const { extension, event, data } = record;
      if (typeof extension !== "string" || !SPAWN_EXTENSION.test(extension)) {
        throw new ProtocolError("extension must be an extension's name");
      }
      if (typeof event !== "string" || !CHANNEL_NAME.test(event)) {
        throw new ProtocolError("event must be a-z, 0-9 and - (up to 40)");
      }
      if (!payloadFits(data)) {
        throw new ProtocolError("data must be JSON of up to 64 KB");
      }
      return { id, type, sessionId, extension, event, data: data ?? null };
    }
    case "spawn-query-answer": {
      const { request, answer, error } = record;
      if (typeof request !== "string" || !SPAWN_QUERY_ID.test(request)) {
        throw new ProtocolError("request must be the id of a spawn-query event");
      }
      if ((answer === undefined) === (error === undefined)) {
        throw new ProtocolError("give answer or error");
      }
      if (error !== undefined) {
        if (typeof error !== "string" || error.trim() === "" || error.length > 1000) {
          throw new ProtocolError("error must be a non-empty text (up to 1000 characters)");
        }
        return { id, type, sessionId, request, error };
      }
      if (!payloadFits(answer)) {
        throw new ProtocolError("answer must be JSON of up to 64 KB");
      }
      return { id, type, sessionId, request, answer };
    }
    case "handoff": {
      const { from, to } = record;
      for (const [key, value] of [
        ["from", from],
        ["to", to],
      ] as const) {
        if (typeof value !== "string" || value.trim() === "" || value.length > 128) {
          throw new ProtocolError(`${key} must name a session: its name or identity`);
        }
      }
      return { id, type, sessionId, from: (from as string).trim(), to: (to as string).trim() };
    }
    case "runner-restart": {
      const { session, when } = record;
      if (
        session !== undefined &&
        (typeof session !== "string" || session.trim() === "" || session.length > 128)
      ) {
        throw new ProtocolError("session must name a session: its name or identity");
      }
      if (!(RUNNER_RESTART_WHEN as readonly unknown[]).includes(when)) {
        throw new ProtocolError(`when must be one of ${RUNNER_RESTART_WHEN.join(", ")}`);
      }
      return {
        id,
        type,
        sessionId,
        ...(typeof session === "string" && { session: session.trim() }),
        when: when as RunnerRestartWhen,
      };
    }
    case "extensions":
      return { id, type, sessionId };
    case "extension-call": {
      const { tool, input } = record;
      if (typeof tool !== "string" || !/^[a-z][a-z0-9_]{0,95}$/.test(tool)) {
        throw new ProtocolError("tool must name an extension tool");
      }
      // The input is the tool's own to validate (the extension's schema); only its size is ours.
      if (JSON.stringify(input ?? {}).length > MAX_EXTENSION_INPUT) {
        throw new ProtocolError(`input is larger than ${MAX_EXTENSION_INPUT} characters`);
      }
      return { id, type, sessionId, tool, input: input ?? {} };
    }
    case "extension-command": {
      const { extension, line } = record;
      if (typeof extension !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(extension)) {
        throw new ProtocolError("extension must name an extension");
      }
      if (line !== undefined && (typeof line !== "string" || line.length > 4096)) {
        throw new ProtocolError("line must be text of at most 4096 characters");
      }
      return { id, type, sessionId, extension, line: (line as string | undefined) ?? "" };
    }
    case "usage": {
      const range = record.range ?? "today";
      if (typeof range !== "string" || !(USAGE_RANGES as readonly string[]).includes(range)) {
        throw new ProtocolError(`range must be one of ${USAGE_RANGES.join(", ")}`);
      }
      const view = record.view;
      if (view !== undefined && view !== "images") {
        throw new ProtocolError("view must be images (or absent: tokens)");
      }
      const by = record.by ?? (view === "images" ? "user" : "model");
      const bys: readonly string[] = view === "images" ? IMAGE_USAGE_BYS : USAGE_BYS;
      if (typeof by !== "string" || !bys.includes(by)) {
        throw new ProtocolError(`by must be one of ${bys.join(", ")}`);
      }
      return {
        id,
        type,
        sessionId,
        range: range as UsageRange,
        by: by as UsageBy,
        ...(view !== undefined && { view }),
      };
    }
    case "attach": {
      const { ifUnattached, resume, takeover, wasFront, rolesSource } = record;
      if (ifUnattached !== undefined && typeof ifUnattached !== "boolean") {
        throw new ProtocolError("ifUnattached must be a boolean");
      }
      if (resume !== undefined && typeof resume !== "boolean") {
        throw new ProtocolError("resume must be a boolean");
      }
      if (takeover !== undefined && typeof takeover !== "boolean") {
        throw new ProtocolError("takeover must be a boolean");
      }
      const roles = record.roles === undefined ? undefined : parseRoleNames(record.roles);
      if (rolesSource !== undefined && rolesSource !== "command" && rolesSource !== "launch") {
        throw new ProtocolError("rolesSource must be command or launch");
      }
      if (wasFront !== undefined && typeof wasFront !== "boolean") {
        throw new ProtocolError("wasFront must be a boolean");
      }
      const leads = record.leads === undefined ? undefined : parseRoleNames(record.leads);
      const identity =
        record.identity === undefined ? undefined : parseIdentityClaim(record.identity);
      const model = record.model === undefined ? undefined : parseModelName(record.model);
      const features = record.features === undefined ? undefined : parseFeatures(record.features);
      const spawn = record.spawn === undefined ? undefined : spawnIds([record.spawn])[0];
      return {
        id,
        type,
        sessionId,
        ...(spawn !== undefined && { spawn }),
        ...(model !== undefined && { model }),
        ...(features !== undefined && features.length > 0 && { features }),
        ...(ifUnattached === true && { ifUnattached }),
        ...(resume === true && { resume }),
        ...(takeover === true && { takeover }),
        ...(roles !== undefined && { roles }),
        ...(roles !== undefined && rolesSource === "launch" && { rolesSource }),
        ...(wasFront === true && { wasFront }),
        ...(leads !== undefined && leads.length > 0 && { leads }),
        ...(identity !== undefined && { identity }),
      };
    }
    case "session-model":
      return { id, type, sessionId, model: parseModelName(record.model) };
    case "queue": {
      const action = record.action;
      if (action !== "hold" && action !== "release") {
        throw new ProtocolError("action must be hold or release");
      }
      return { id, type, sessionId, action, messages: parseQueuedMessages(record.messages) };
    }
    case "session-facts":
      try {
        return { id, type, sessionId, facts: parsePeriodicFacts(record.facts) };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    case "rename": {
      const name = record.name;
      if (typeof name !== "string") {
        throw new ProtocolError("name must be a string");
      }
      try {
        return { id, type, sessionId, name: cleanSessionName(name) };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    }
    case "forget": {
      const identity = record.identity;
      if (identity !== undefined && !isUuid(identity)) {
        throw new ProtocolError("identity must be a session identity (a UUID)");
      }
      return { id, type, sessionId, ...(identity !== undefined && { identity }) };
    }
    case "lead": {
      const [role] = parseRoleNames([record.role]);
      return { id, type, sessionId, role: role ?? "" };
    }
    case "handoff-refusal": {
      const chatId = optionalInteger(record, "chatId");
      const messageId = optionalInteger(record, "messageId");
      if (chatId === undefined || messageId === undefined) {
        throw new ProtocolError("chatId and messageId are required");
      }
      if (record.failed !== undefined) {
        if (record.failed !== true || record.text !== undefined) {
          throw new ProtocolError("failed must be true, and comes without text");
        }
        return { id, type, sessionId, chatId, messageId, failed: true };
      }
      const text = record.text;
      if (typeof text !== "string" || text.trim() === "" || text.length > 4096) {
        throw new ProtocolError("text must be the refusal (up to 4096 characters)");
      }
      return { id, type, sessionId, chatId, messageId, text: text.trim() };
    }
    case "handoff-message": {
      const chatId = optionalInteger(record, "chatId");
      const messageId = optionalInteger(record, "messageId");
      if (chatId === undefined || messageId === undefined) {
        throw new ProtocolError("chatId and messageId are required");
      }
      const role = record.role;
      if (typeof role !== "string" || !ROLE_NAME.test(role)) {
        throw new ProtocolError("role must be a role's name");
      }
      const holder = record.holder;
      if (
        holder !== undefined &&
        (typeof holder !== "string" || holder.trim() === "" || holder.length > MAX_IDENTITY_NAME)
      ) {
        throw new ProtocolError("holder must be a session's name");
      }
      return {
        id,
        type,
        sessionId,
        chatId,
        messageId,
        role,
        ...(typeof holder === "string" && { holder: holder.trim() }),
      };
    }
    case "roles": {
      const roles = parseRoleNames(record.roles);
      return { id, type, sessionId, roles };
    }
    case "detach":
    case "status":
    case "sessions": {
      const role = record.role;
      if (role === undefined) {
        return { id, type, sessionId };
      }
      if (typeof role !== "string" || (role !== GENERIC_ROLE && !ROLE_NAME.test(role))) {
        throw new ProtocolError("role must be a role's name, or generic");
      }
      return { id, type, sessionId, role };
    }
    case "health":
    case "metrics":
    case "resume-polling":
    case "reload-config":
      return { id, type, sessionId };
    case "shutdown": {
      const reason = record.reason;
      if (reason !== undefined && (typeof reason !== "string" || reason.length > 200)) {
        throw new ProtocolError("reason must be a short string");
      }
      return { id, type, sessionId, ...(reason !== undefined && { reason }) };
    }
    case "delegation": {
      const mode = record.mode;
      if (typeof mode !== "string" || !DELEGATION_MODES.includes(mode)) {
        throw new ProtocolError(`mode must be one of ${DELEGATION_MODES.join(", ")}`);
      }
      const model = record.model;
      if (model !== undefined && (typeof model !== "string" || model.length > 128)) {
        throw new ProtocolError("model must be a short string");
      }
      return {
        id,
        type,
        sessionId,
        mode: mode as DelegationMode,
        ...(typeof model === "string" && model !== "" && { model }),
      };
    }
    case "tags": {
      if (record.overrides === undefined) {
        return { id, type, sessionId };
      }
      if (!Array.isArray(record.overrides) || record.overrides.length > MAX_TAG_OVERRIDES) {
        throw new ProtocolError(`overrides must be a list of at most ${MAX_TAG_OVERRIDES}`);
      }
      const overrides: TagOverride[] = [];
      const seen = new Set<string>();
      for (const entry of record.overrides as unknown[]) {
        const item = entry as Record<string, unknown> | null;
        const tag = typeof item?.tag === "string" ? normalizeTag(item.tag) : undefined;
        if (item === null || typeof item !== "object" || tag === undefined) {
          throw new ProtocolError("each override needs a tag (letters, digits and _)");
        }
        if (seen.has(tag)) {
          throw new ProtocolError(`#${tag} is changed twice`);
        }
        seen.add(tag);
        if (item.watch === undefined || item.watch === null) {
          overrides.push({ tag });
          continue;
        }
        try {
          overrides.push({ tag, watch: parseTagWatch(tag, item.watch, `#${tag}`) });
        } catch (error) {
          throw new ProtocolError((error as Error).message);
        }
      }
      return { id, type, sessionId, overrides };
    }
    case "topic-watches": {
      if (record.watches === undefined) {
        return { id, type, sessionId };
      }
      if (!Array.isArray(record.watches) || record.watches.length > MAX_SESSION_TOPIC_WATCHES) {
        throw new ProtocolError(`watches must be a list of at most ${MAX_SESSION_TOPIC_WATCHES}`);
      }
      const watches: TopicWatch[] = [];
      const seen = new Set<string>();
      for (const entry of record.watches as unknown[]) {
        const item = entry as Record<string, unknown> | null;
        if (item === null || typeof item !== "object" || Array.isArray(item)) {
          throw new ProtocolError("each watch must be an object with chat and topic");
        }
        const { chat, topic, ...rest } = item;
        if (typeof chat !== "number" || !Number.isSafeInteger(chat) || chat >= 0) {
          throw new ProtocolError("each watch needs chat: a group's chat id");
        }
        if (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0) {
          throw new ProtocolError("each watch needs topic: a forum topic's thread id");
        }
        const key = topicKey(chat, topic);
        if (seen.has(key)) {
          throw new ProtocolError(`topic ${topic} of ${chat} is listed twice`);
        }
        seen.add(key);
        try {
          watches.push(parseTopicWatch(chat, topic, rest, `topic ${topic} of ${chat}`));
        } catch (error) {
          throw new ProtocolError((error as Error).message);
        }
      }
      return { id, type, sessionId, watches };
    }
    case "commands": {
      if (
        typeof record.commands !== "object" ||
        record.commands === null ||
        Array.isArray(record.commands)
      ) {
        throw new ProtocolError("commands must be a map of command names");
      }
      if (Object.keys(record.commands).length > MAX_SESSION_COMMANDS) {
        throw new ProtocolError(`a session may add at most ${MAX_SESSION_COMMANDS} commands`);
      }
      try {
        const commands = parseCommandEntries(record.commands, "commands", { wire: true });
        return { id, type, sessionId, commands: Object.fromEntries(commands) };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    }
    case "session-setting": {
      const key = record.key;
      if (!SESSION_SETTING_KEYS.includes(key as SessionSettingKey)) {
        throw new ProtocolError(`key must be one of ${SESSION_SETTING_KEYS.join(", ")}`);
      }
      const value = record.value;
      if (value === undefined) {
        return { id, type, sessionId, key: key as SessionSettingKey };
      }
      if (value !== null && (typeof value !== "object" || Array.isArray(value))) {
        throw new ProtocolError("value must be an object, or null to drop it");
      }
      if (Buffer.byteLength(JSON.stringify(value)) > MAX_SESSION_SETTINGS_BYTES) {
        throw new ProtocolError(`value must be at most ${MAX_SESSION_SETTINGS_BYTES} bytes`);
      }
      return {
        id,
        type,
        sessionId,
        key: key as SessionSettingKey,
        value: value as Record<string, unknown> | null,
      };
    }
    case "settings": {
      const settings = record.settings;
      if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
        throw new ProtocolError("settings must be an object");
      }
      if (Buffer.byteLength(JSON.stringify(settings)) > MAX_SESSION_SETTINGS_BYTES) {
        throw new ProtocolError(`settings must be at most ${MAX_SESSION_SETTINGS_BYTES} bytes`);
      }
      return { id, type, sessionId, settings: settings as Record<string, unknown> };
    }
    case "info": {
      const chatId = optionalInteger(record, "chatId");
      return { id, type, sessionId, ...(chatId !== undefined && { chatId }) };
    }
    case "download": {
      const chatId = optionalInteger(record, "chatId");
      const messageId = optionalInteger(record, "messageId");
      if (messageId === undefined) {
        throw new ProtocolError("messageId is required");
      }
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        messageId,
        ...(record.contents === true
          ? { contents: true }
          : { dir: field(record, "dir", SEND_MEDIA_LIMITS.path) }),
        ...(record.secretary === true && { secretary: true }),
      };
    }
    case "transcribe": {
      const chatId = optionalInteger(record, "chatId");
      const messageId = optionalInteger(record, "messageId");
      if (messageId === undefined) {
        throw new ProtocolError("messageId is required");
      }
      if (record.retry !== undefined && typeof record.retry !== "boolean") {
        throw new ProtocolError("retry must be true or false");
      }
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        messageId,
        ...(record.retry === true && { retry: true }),
      };
    }
    case "send-media": {
      const parsed = parseOutgoingFiles(record.files);
      const caption = record.caption;
      if (
        caption !== undefined &&
        (typeof caption !== "string" || caption.length > SEND_MEDIA_LIMITS.caption)
      ) {
        throw new ProtocolError(
          `caption must be a text of up to ${SEND_MEDIA_LIMITS.caption} characters`,
        );
      }
      const chatId = optionalInteger(record, "chatId");
      const threadId = optionalInteger(record, "threadId");
      return {
        id,
        type,
        sessionId,
        files: parsed,
        ...(typeof caption === "string" && caption !== "" && { caption }),
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(record.silent === true && { silent: true }),
        ...(record.spoiler === true && { spoiler: true }),
        ...(formattingOption(record).format !== undefined && {
          format: formattingOption(record).format,
        }),
        ...(notifyReactions(record) && { notifyReactions: true }),
        ...ephemeralTarget(record),
        ...buttonsOption(record),
        ...fanOutOption(record),
        ...replyChoiceOption(record, false),
      };
    }
    case "poll-create":
      try {
        return {
          id,
          type,
          sessionId,
          poll: parsePollSpec(record.poll),
          ...(notifyReactions(record) && { notifyReactions: true }),
          ...replyChoiceOption(record, false),
        };
      } catch (error) {
        throw error instanceof PollSpecError ? new ProtocolError(error.message) : error;
      }
    case "react": {
      const chatId = optionalInteger(record, "chatId");
      const messageId = optionalInteger(record, "messageId");
      if (messageId === undefined) {
        throw new ProtocolError("messageId is required");
      }
      const emoji = record.emoji;
      if (emoji !== undefined && (typeof emoji !== "string" || !isReactionEmoji(emoji))) {
        throw new ProtocolError(
          `emoji must be one of Telegram's reactions: ${REACTION_EMOJI.join(" ")}`,
        );
      }
      const customEmojiId = record.customEmojiId;
      if (
        customEmojiId !== undefined &&
        (typeof customEmojiId !== "string" || !CUSTOM_EMOJI_ID.test(customEmojiId))
      ) {
        throw new ProtocolError("customEmojiId must be a custom emoji id (digits)");
      }
      if (emoji !== undefined && customEmojiId !== undefined) {
        throw new ProtocolError("give an emoji or a customEmojiId, not both");
      }
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        messageId,
        ...(typeof emoji === "string" && { emoji }),
        ...(typeof customEmojiId === "string" && { customEmojiId }),
      };
    }
    case "chat-action": {
      const chatId = optionalInteger(record, "chatId");
      const threadId = optionalInteger(record, "threadId");
      if (record.stop !== undefined && typeof record.stop !== "boolean") {
        throw new ProtocolError("stop must be true or false");
      }
      const stop = record.stop === true;
      const action = record.action;
      if (action !== undefined && !isChatAction(action)) {
        throw new ProtocolError(`action must be one of ${CHAT_ACTIONS.join(", ")}`);
      }
      if (!stop && action === undefined) {
        throw new ProtocolError("action is required (or stop)");
      }
      if (stop && action !== undefined) {
        throw new ProtocolError("give an action or stop, not both");
      }
      const durationMs = optionalInteger(record, "durationMs");
      if (durationMs !== undefined && (durationMs < 1000 || durationMs > CHAT_ACTION_MAX_MS)) {
        throw new ProtocolError(
          `durationMs must be between 1000 and ${CHAT_ACTION_MAX_MS} (${CHAT_ACTION_MAX_MS / 60000} minutes)`,
        );
      }
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(action !== undefined && { action }),
        ...(durationMs !== undefined && !stop && { durationMs }),
        ...(stop && { stop: true as const }),
      };
    }
    case "reactions-subscribe":
    case "reactions-unsubscribe": {
      const chatId = optionalInteger(record, "chatId");
      const messageId = optionalInteger(record, "messageId");
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(messageId !== undefined && { messageId }),
      };
    }
    case "poll-close":
    case "poll-results":
      return { id, type, sessionId, pollId: field(record, "pollId", 64) };
    case "polls":
      return { id, type, sessionId, ...(record.open === true && { open: true }) };
    case "session-history": {
      const withSession = record.with;
      if (
        withSession !== undefined &&
        (typeof withSession !== "string" || withSession.trim() === "" || withSession.length > 200)
      ) {
        throw new ProtocolError("with must be a session's name or identity");
      }
      return {
        id,
        type,
        sessionId,
        range: parseHistoryRange(record.range),
        ...(withSession !== undefined && { with: withSession.trim() }),
      };
    }
    case "history":
    case "history-count": {
      const chatId = optionalInteger(record, "chatId");
      const threadId = optionalInteger(record, "threadId");
      for (const flag of ["unread", "kept", "pinned", "peek"] as const) {
        if (record[flag] !== undefined && typeof record[flag] !== "boolean") {
          throw new ProtocolError(`${flag} must be true or false`);
        }
      }
      let tag: string | undefined;
      if (record.tag !== undefined) {
        tag = typeof record.tag === "string" ? normalizeTag(record.tag) : undefined;
        if (tag === undefined) {
          throw new ProtocolError("tag must be a hashtag (letters, digits and _)");
        }
      }
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        range: parseHistoryRange(record.range),
        ...(record.unread === true && { unread: true }),
        ...(record.kept === true && { kept: true }),
        ...(record.pinned === true && { pinned: true }),
        ...(tag !== undefined && { tag }),
        ...(record.peek === true && { peek: true }),
      };
    }
    case "keep": {
      const chatId = optionalInteger(record, "chatId");
      const threadId = optionalInteger(record, "threadId");
      const ephemeralId = optionalInteger(record, "ephemeralId");
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        range: parseHistoryRange(record.range),
        ...(ephemeralId !== undefined && { ephemeralId }),
        until: parseKeepUntil(record.until),
      };
    }
    case "pins": {
      const action = record.action ?? "list";
      if (typeof action !== "string" || !(PINS_ACTIONS as readonly string[]).includes(action)) {
        throw new ProtocolError(`action must be one of ${PINS_ACTIONS.join(", ")}`);
      }
      const chatId = optionalInteger(record, "chatId");
      const before = optionalInteger(record, "before");
      const limit = optionalInteger(record, "limit");
      let messageIds: number[] | undefined;
      if (record.messageIds !== undefined) {
        if (
          !Array.isArray(record.messageIds) ||
          record.messageIds.length === 0 ||
          record.messageIds.length > 200 ||
          !record.messageIds.every((v) => Number.isSafeInteger(v) && (v as number) > 0)
        ) {
          throw new ProtocolError("messageIds must be 1-200 positive message ids");
        }
        messageIds = record.messageIds as number[];
      }
      if (limit !== undefined && (limit < 1 || limit > 200)) {
        throw new ProtocolError("limit must be 1-200");
      }
      if (action === "refresh" && chatId === undefined) {
        throw new ProtocolError("refresh needs a chatId");
      }
      if (
        (action === "release" || action === "delete") &&
        chatId === undefined &&
        messageIds === undefined &&
        before === undefined
      ) {
        throw new ProtocolError(`${action} needs a chatId, messageIds or before`);
      }
      if (messageIds !== undefined && chatId === undefined) {
        throw new ProtocolError("messageIds need a chatId");
      }
      return {
        id,
        type,
        sessionId,
        action: action as PinsAction,
        ...(chatId !== undefined && { chatId }),
        ...(messageIds !== undefined && { messageIds }),
        ...(before !== undefined && { before }),
        ...(limit !== undefined && { limit }),
      };
    }
    case "topics": {
      const chatId = optionalInteger(record, "chatId");
      return { id, type, sessionId, ...(chatId !== undefined && { chatId }) };
    }
    case "secretary": {
      const action = record.action;
      if (
        typeof action !== "string" ||
        !(SECRETARY_ACTIONS as readonly string[]).includes(action)
      ) {
        throw new ProtocolError(
          "action must be connections, chats, history, reply, reply-media, set, transcribe or draft",
        );
      }
      const chatId = optionalInteger(record, "chatId");
      const chat = record.chat;
      if (
        chat !== undefined &&
        (typeof chat !== "string" ||
          !(/^@[A-Za-z0-9_]{3,64}$/.test(chat) || (action === "set" && chat === "*")))
      ) {
        throw new ProtocolError("chat must be an @username (or * for set's default)");
      }
      const switches: { route?: boolean; reply?: boolean } = {};
      for (const key of ["route", "reply"] as const) {
        const value = record[key];
        if (value !== undefined) {
          if (typeof value !== "boolean") {
            throw new ProtocolError(`${key} must be true or false`);
          }
          switches[key] = value;
        }
      }
      if (action === "set") {
        if (chatId === undefined && chat === undefined) {
          throw new ProtocolError("set needs chatId or chat");
        }
        if (switches.route === undefined && switches.reply === undefined) {
          throw new ProtocolError("set needs route or reply");
        }
      }
      const limit = optionalInteger(record, "limit");
      if (limit !== undefined && limit < 1) {
        throw new ProtocolError("limit must be a positive integer");
      }
      if (
        (action === "history" ||
          action === "reply" ||
          action === "reply-media" ||
          action === "transcribe" ||
          action === "draft") &&
        chatId === undefined
      ) {
        throw new ProtocolError(`${action} needs chatId`);
      }
      // reply-media: the session's files, or messages of the owner's chat with the bot to copy.
      let media: Pick<
        Extract<Request, { type: "secretary" }>,
        "files" | "copy" | "caption" | "format"
      > = {};
      if (action === "reply-media") {
        if ((record.files === undefined) === (record.copy === undefined)) {
          throw new ProtocolError("reply-media needs files or copy (not both)");
        }
        const copy = record.copy;
        if (
          copy !== undefined &&
          (!Array.isArray(copy) ||
            copy.length < 1 ||
            copy.length > SEND_MEDIA_LIMITS.files ||
            !copy.every((value) => Number.isSafeInteger(value) && (value as number) > 0))
        ) {
          throw new ProtocolError(
            `copy must list 1 to ${SEND_MEDIA_LIMITS.files} message ids of the owner's chat with the bot`,
          );
        }
        const caption = record.caption;
        if (
          caption !== undefined &&
          (typeof caption !== "string" || caption.length > SEND_MEDIA_LIMITS.caption)
        ) {
          throw new ProtocolError(
            `caption must be a text of up to ${SEND_MEDIA_LIMITS.caption} characters`,
          );
        }
        const format = formattingOption(record).format;
        media = {
          ...(record.files !== undefined
            ? { files: parseOutgoingFiles(record.files) }
            : { copy: copy as number[] }),
          ...(typeof caption === "string" && caption !== "" && { caption }),
          ...(format !== undefined && { format }),
        };
      }
      const text = record.text;
      if (
        (action === "reply" || action === "draft") &&
        (typeof text !== "string" || text.trim() === "")
      ) {
        throw new ProtocolError(`${action} needs a text`);
      }
      // history's page: around a message (ids), within a time window (ms).
      const page: { before?: number; after?: number; since?: number; until?: number } = {};
      for (const key of ["before", "after", "since", "until"] as const) {
        const value = optionalInteger(record, key);
        if (value !== undefined) {
          if (value < 1) {
            throw new ProtocolError(`${key} must be a positive integer`);
          }
          page[key] = value;
        }
      }
      if (page.since !== undefined && page.until !== undefined && page.since > page.until) {
        throw new ProtocolError("since must not be later than until");
      }
      const messageId = optionalInteger(record, "messageId");
      if (action === "transcribe" && (messageId === undefined || messageId < 1)) {
        throw new ProtocolError("transcribe needs messageId");
      }
      if (record.retry !== undefined && typeof record.retry !== "boolean") {
        throw new ProtocolError("retry must be true or false");
      }
      return {
        id,
        type,
        sessionId,
        action: action as SecretaryAction,
        ...(chatId !== undefined && { chatId }),
        ...(action === "set" && typeof chat === "string" && { chat }),
        ...(limit !== undefined && { limit }),
        ...(action === "history" && page),
        ...(action === "transcribe" && { messageId: messageId as number }),
        ...(action === "transcribe" && record.retry === true && { retry: true }),
        ...((action === "reply" || action === "draft") && { text: text as string }),
        ...(action === "set" && switches),
        ...media,
      };
    }
    case "contacts": {
      const kind = record.kind ?? "all";
      if (kind !== "users" && kind !== "groups" && kind !== "all") {
        throw new ProtocolError("kind must be users, groups or all");
      }
      const limit = optionalInteger(record, "limit") ?? DEFAULT_CONTACTS;
      if (limit < 1) {
        throw new ProtocolError("limit must be a positive integer");
      }
      return { id, type, sessionId, kind, limit: Math.min(limit, MAX_CONTACTS) };
    }
    case "logs":
      return { id, type, sessionId, query: parseLogsQuery(record.query) };
    case "send": {
      // An answer to a fan-out may be empty: a pass, under the collect policy.
      const text =
        record.fanOut !== undefined && record.text === "" ? "" : field(record, "text", LIMITS.text);
      const chatId = optionalInteger(record, "chatId");
      const threadId = optionalInteger(record, "threadId");
      return {
        id,
        type,
        sessionId,
        text,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(notifyReactions(record) && { notifyReactions: true }),
        ...ephemeralTarget(record),
        ...buttonsOption(record),
        ...formattingOption(record),
        ...deliveryOption(record),
        ...viaOption(record),
        ...fanOutOption(record),
        ...replyChoiceOption(record, true),
      };
    }
    case "forward": {
      const fromChatId = optionalInteger(record, "fromChatId");
      const chatId = optionalInteger(record, "chatId");
      const threadId = optionalInteger(record, "threadId");
      const ids = record.messageIds;
      if (
        !Array.isArray(ids) ||
        ids.length === 0 ||
        ids.length > MAX_FORWARD ||
        !ids.every((value) => Number.isSafeInteger(value) && (value as number) > 0)
      ) {
        throw new ProtocolError(
          `messageIds must be a list of 1-${MAX_FORWARD} positive message ids`,
        );
      }
      for (const name of ["copy", "protect"] as const) {
        if (record[name] !== undefined && typeof record[name] !== "boolean") {
          throw new ProtocolError(`${name} must be true or false`);
        }
      }
      // Telegram wants them unique and in increasing order.
      const messageIds = [...new Set(ids as number[])].sort((a, b) => a - b);
      return {
        id,
        type,
        sessionId,
        ...(fromChatId !== undefined && { fromChatId }),
        messageIds,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(record.copy === true && { copy: true }),
        ...(record.protect === true && { protect: true }),
        ...deliveryOption(record),
      };
    }
    case "draft": {
      const chatId = optionalInteger(record, "chatId");
      const threadId = optionalInteger(record, "threadId");
      const draftId = record.draftId;
      if (
        typeof draftId !== "number" ||
        !Number.isSafeInteger(draftId) ||
        draftId <= 0 ||
        draftId > MAX_DRAFT_ID
      ) {
        throw new ProtocolError("draftId must be a positive 32-bit integer");
      }
      if (typeof record.text !== "string" || (record.text !== "" && record.text.trim() === "")) {
        throw new ProtocolError("text must be a string, empty or with something in it");
      }
      if (record.text.length > MAX_DRAFT_TEXT) {
        throw new ProtocolError(`text must be at most ${MAX_DRAFT_TEXT} characters`);
      }
      for (const flag of ["markdown", "canStop"] as const) {
        if (record[flag] !== undefined && typeof record[flag] !== "boolean") {
          throw new ProtocolError(`${flag} must be true or false`);
        }
      }
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        draftId,
        text: record.text,
        ...(record.markdown === true && { markdown: true }),
        ...(record.canStop === true && { canStop: true }),
      };
    }
    case "edit": {
      const chatId = optionalInteger(record, "chatId");
      const ref = ownMessageRef(record);
      const text = record.text === undefined ? undefined : field(record, "text", LIMITS.text);
      const caption = record.caption;
      if (
        caption !== undefined &&
        (typeof caption !== "string" || caption.length > SEND_MEDIA_LIMITS.caption)
      ) {
        throw new ProtocolError(
          `caption must be a text of up to ${SEND_MEDIA_LIMITS.caption} characters`,
        );
      }
      if (record.removeButtons !== undefined && typeof record.removeButtons !== "boolean") {
        throw new ProtocolError("removeButtons must be true or false");
      }
      const buttons = buttonsOption(record);
      if (buttons.once === true) {
        throw new ProtocolError("once is for sending; an edit replaces the buttons as they are");
      }
      if (record.removeButtons === true && buttons.buttons !== undefined) {
        throw new ProtocolError("give buttons or removeButtons, not both");
      }
      if (text !== undefined && caption !== undefined) {
        throw new ProtocolError("a message has a text or a caption: edit one of them");
      }
      if (
        text === undefined &&
        caption === undefined &&
        buttons.buttons === undefined &&
        record.removeButtons !== true
      ) {
        throw new ProtocolError("nothing to change: give text, caption, buttons or removeButtons");
      }
      const { pin: _pin, ...formatting } = formattingOption(record);
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...ref,
        ...(text !== undefined && { text }),
        ...(typeof caption === "string" && { caption }),
        ...(record.removeButtons === true && { removeButtons: true }),
        ...buttons,
        ...formatting,
      };
    }
    case "delete-own": {
      const chatId = optionalInteger(record, "chatId");
      const ephemeralId = optionalInteger(record, "ephemeralId");
      const ids = record.messageIds;
      if ((ids === undefined) === (ephemeralId === undefined)) {
        throw new ProtocolError("give messageIds or ephemeralId");
      }
      if (
        ids !== undefined &&
        (!Array.isArray(ids) ||
          ids.length < 1 ||
          ids.length > 100 ||
          !ids.every((value) => Number.isSafeInteger(value) && (value as number) > 0))
      ) {
        throw new ProtocolError("messageIds must list 1 to 100 message ids");
      }
      return {
        id,
        type,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(ids !== undefined && { messageIds: [...new Set(ids as number[])] }),
        ...(ephemeralId !== undefined && { ephemeralId }),
      };
    }
    case "widget": {
      const chatId = optionalInteger(record, "chatId");
      try {
        const action = parseWidgetAction(record.action);
        const reply = replyChoiceOption(record, false);
        if (reply.reply !== undefined && action.kind !== "create") {
          throw new ProtocolError("reply goes only with a widget's create");
        }
        return { id, type, sessionId, ...(chatId !== undefined && { chatId }), action, ...reply };
      } catch (error) {
        if (error instanceof WidgetError) {
          throw new ProtocolError(error.message);
        }
        throw error;
      }
    }
    case "owner-request":
      return { id, type, sessionId, text: field(record, "text", MAX_OWNER_REQUEST) };
    case "request-users": {
      const chatId = optionalInteger(record, "chatId");
      const threadId = optionalInteger(record, "threadId");
      if (chatId !== undefined && chatId <= 0) {
        throw new ProtocolError("a request-users keyboard works in private chats only");
      }
      try {
        return {
          id,
          type,
          sessionId,
          ...(chatId !== undefined && { chatId }),
          ...(threadId !== undefined && { threadId }),
          request: parseUsersRequestSpec(record.request),
        };
      } catch (error) {
        if (error instanceof UsersRequestError) {
          throw new ProtocolError(error.message);
        }
        throw error;
      }
    }
    case "one-shot-link":
      try {
        return { id, type, sessionId, link: parseOneShotLinkSpec(record.link) };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    case "timer":
      try {
        return { id, type, sessionId, action: parseTimerAction(record.action) };
      } catch (error) {
        if (error instanceof TimerError) {
          throw new ProtocolError(error.message);
        }
        throw error;
      }
    case "sandbox-runner":
      return { id, type, sessionId, action: parseSandboxRunnerAction(record.action) };
    case "permission": {
      try {
        return { id, type, sessionId, action: parsePermissionAction(record.action) };
      } catch (error) {
        if (error instanceof PermissionActionError) {
          throw new ProtocolError(error.message);
        }
        throw error;
      }
    }
    case "admin": {
      const chatId = optionalInteger(record, "chatId");
      let action: AdminAction;
      try {
        action = parseAdminAction(record.action);
      } catch (error) {
        if (error instanceof AdminActionError) {
          throw new ProtocolError(error.message);
        }
        throw error;
      }
      return { id, type, sessionId, ...(chatId !== undefined && { chatId }), action };
    }
    case "access": {
      const { action, target, who, scope } = record;
      const oneOf = <T extends string>(name: string, value: unknown, options: readonly T[]) => {
        if (typeof value !== "string" || !(options as readonly string[]).includes(value)) {
          throw new ProtocolError(`${name} must be one of ${options.join(", ")}`);
        }
        return value as T;
      };
      const act = oneOf("action", action, ACCESS_ACTIONS);
      const tgt = target === undefined ? undefined : oneOf("target", target, ACCESS_TARGETS);
      const scp = scope === undefined ? undefined : oneOf("scope", scope, ACCESS_SCOPES);
      if (act === "list") {
        if (who !== undefined || scp !== undefined) {
          throw new ProtocolError("list takes no who or scope");
        }
        return { id, type, sessionId, action: act, ...(tgt !== undefined && { target: tgt }) };
      }
      if (typeof who !== "string" || !ACCESS_REF.test(who)) {
        throw new ProtocolError("who must be a numeric Telegram id or an @username");
      }
      if (tgt === "bot" && (scp === "dm" || scp === "both" || scp === "app")) {
        throw new ProtocolError("bots can only be peers in groups (scope group)");
      }
      return {
        id,
        type,
        sessionId,
        action: act,
        who,
        ...(tgt !== undefined && { target: tgt }),
        ...(scp !== undefined && { scope: scp }),
      };
    }
    case "bots":
      return { id, type, sessionId, ...parseBotsAsk(record) };
    case "jobs":
      if (record.action === undefined) {
        return { id, type, sessionId };
      }
      try {
        return { id, type, sessionId, action: parseJobsAction(record.action) };
      } catch (error) {
        if (error instanceof StoreJobError) {
          throw new ProtocolError(error.message);
        }
        throw error;
      }
    case "claim": {
      const target = record.target;
      if (typeof target !== "string" || !(FAN_OUT_ID.test(target) || MULTICAST_ID.test(target))) {
        throw new ProtocolError(
          "target must be a fan-out id (fo-0123456789ab) or a multicast id (mc-0123456789ab)",
        );
      }
      return { id, type, sessionId, target };
    }
    case "all-watch": {
      const { action } = record;
      if (
        typeof action !== "string" ||
        !(ALL_WATCH_ACTIONS as readonly string[]).includes(action)
      ) {
        throw new ProtocolError(`action must be one of ${ALL_WATCH_ACTIONS.join(", ")}`);
      }
      const chatId = optionalInteger(record, "chatId");
      if (action === "list") {
        if (chatId !== undefined) {
          throw new ProtocolError("list takes no chatId");
        }
        return { id, type, sessionId, action };
      }
      if (chatId === undefined || chatId >= 0) {
        throw new ProtocolError(`${action} needs chatId, a group's chat id (negative)`);
      }
      return { id, type, sessionId, action: action as AllWatchAction, chatId };
    }
    case "runtime-settings": {
      const { action, expect } = record;
      if (typeof action !== "string" || !(SETTINGS_ACTIONS as readonly string[]).includes(action)) {
        throw new ProtocolError(`action must be one of ${SETTINGS_ACTIONS.join(", ")}`);
      }
      if (action === "list") {
        if (expect !== undefined) {
          throw new ProtocolError("list takes no expect");
        }
        return { id, type, sessionId, action };
      }
      if (typeof expect !== "string" || !/^[0-9a-f]{1,64}$/.test(expect)) {
        throw new ProtocolError("save needs expect, the fingerprint list returned");
      }
      return { id, type, sessionId, action: action as SettingsAction, expect };
    }
    case "bot-profile":
      return { id, type, sessionId, ...parseBotProfileAsk(record) };
    case "inline": {
      const { action, placeholder } = record;
      if (typeof action !== "string" || !(INLINE_ACTIONS as readonly string[]).includes(action)) {
        throw new ProtocolError(`action must be one of ${INLINE_ACTIONS.join(", ")}`);
      }
      if (placeholder === undefined) {
        return { id, type, sessionId, action: action as InlineAction };
      }
      if (action !== "on") {
        throw new ProtocolError("only on takes a placeholder");
      }
      if (typeof placeholder !== "string" || placeholder.length > LIMITS.inlinePlaceholder) {
        throw new ProtocolError(
          `placeholder must be text of at most ${LIMITS.inlinePlaceholder} characters ("" for Telegram's default)`,
        );
      }
      return { id, type, sessionId, action: "on", placeholder };
    }
    case "welcome-post": {
      const welcomeId = optionalInteger(record, "welcomeId");
      if (welcomeId === undefined || welcomeId <= 0) {
        throw new ProtocolError("welcomeId must be the id of a welcome request");
      }
      const { text, by, photo } = record;
      if (typeof text !== "string" || text.trim() === "" || text.length > LIMITS.text) {
        throw new ProtocolError("text must be a non-empty welcome text");
      }
      if (by !== "triage" && by !== "delegate" && by !== "agent") {
        throw new ProtocolError("by must be triage, delegate or agent");
      }
      if (
        photo !== undefined &&
        (typeof photo !== "string" || photo === "" || /[\\/]/.test(photo))
      ) {
        throw new ProtocolError("photo must be the file name of one of the offered pictures");
      }
      return {
        id,
        type,
        sessionId,
        welcomeId,
        text,
        by,
        ...(photo !== undefined && { photo: photo as string }),
      };
    }
    case "apps": {
      try {
        return { id, type, sessionId, action: parseAppsAction(record.action) };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    }
    case "stickers": {
      try {
        return { id, type, sessionId, action: parseStickersAction(record.action) };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    }
    case "command-answer": {
      const by = record.by;
      if (by !== undefined && (typeof by !== "string" || !/^[a-z]{1,16}$/.test(by))) {
        throw new ProtocolError("by must be triage, delegate or agent");
      }
      try {
        return {
          id,
          type,
          sessionId,
          answer: parseCommandAnswer(record.answer),
          ...(typeof by === "string" && { by }),
        };
      } catch (error) {
        throw new ProtocolError((error as Error).message);
      }
    }
    case "role-pick-answer": {
      const { request, holder, error } = record;
      if (typeof request !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(request)) {
        throw new ProtocolError("request must be the id of a role-pick event");
      }
      const text = (value: unknown, what: string): string | undefined => {
        if (value === undefined) {
          return undefined;
        }
        if (typeof value !== "string" || value.trim() === "" || value.length > 1000) {
          throw new ProtocolError(`${what} must be a non-empty text (up to 1000 characters)`);
        }
        return value;
      };
      const named = text(holder, "holder");
      const failed = text(error, "error");
      if ((named === undefined) === (failed === undefined)) {
        throw new ProtocolError("give holder (the choice) or error (why there is none)");
      }
      return {
        id,
        type,
        sessionId,
        request,
        ...(named !== undefined && { holder: named }),
        ...(failed !== undefined && { error: failed }),
      };
    }
    case "inline-discover-answer": {
      const { request, keyword, error } = record;
      if (typeof request !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(request)) {
        throw new ProtocolError("request must be the id of an inline-discover event");
      }
      if (
        keyword !== undefined &&
        (typeof keyword !== "string" || !/^[a-z0-9_-]{1,32}$/.test(keyword))
      ) {
        throw new ProtocolError("keyword must be one of the inline keywords offered");
      }
      if (
        error !== undefined &&
        (typeof error !== "string" || error.trim() === "" || error.length > 1000)
      ) {
        throw new ProtocolError("error must be a non-empty text (up to 1000 characters)");
      }
      if (keyword !== undefined && error !== undefined) {
        throw new ProtocolError(
          "give keyword (the pick), error (why there is none), or neither (no keyword fits)",
        );
      }
      return {
        id,
        type,
        sessionId,
        request,
        ...(keyword !== undefined && { keyword }),
        ...(error !== undefined && { error }),
      };
    }
    case "guard-decide": {
      const requestId = optionalInteger(record, "requestId");
      if (requestId === undefined || requestId <= 0) {
        throw new ProtocolError("requestId must be the id of a guard request");
      }
      const { decision, reason } = record;
      if (
        typeof decision !== "string" ||
        !(GUARD_DECISIONS as readonly string[]).includes(decision)
      ) {
        throw new ProtocolError(`decision must be one of ${GUARD_DECISIONS.join(", ")}`);
      }
      if (reason !== undefined && (typeof reason !== "string" || reason.length > LIMITS.text)) {
        throw new ProtocolError("reason must be a short text");
      }
      return {
        id,
        type,
        sessionId,
        requestId,
        decision: decision as GuardDecision,
        ...(typeof reason === "string" && reason.trim() !== "" && { reason: reason.trim() }),
      };
    }
    case "button-presses": {
      const chatId = optionalInteger(record, "chatId");
      const messageId = optionalInteger(record, "messageId");
      if (messageId === undefined || messageId <= 0) {
        throw new ProtocolError("messageId must be the id of a message with buttons");
      }
      return { id, type, sessionId, ...(chatId !== undefined && { chatId }), messageId };
    }
    default:
      throw new ProtocolError(`unknown request type: ${String(type).slice(0, 32)}`);
  }
}

/** Validates a decoded value as a message from the switchboard. Throws {@link ProtocolError}. */
/** The most messages one `queue` request names. */
export const MAX_QUEUE_REFS = 100;

/** A `queue` request's messages: chat and message ids, with the thread and sender when known. */
export function parseQueuedMessages(value: unknown): QueuedMessageRef[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_QUEUE_REFS) {
    throw new ProtocolError(`messages must be a list of 1 to ${MAX_QUEUE_REFS} messages`);
  }
  return value.map((item: unknown) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      throw new ProtocolError("each message must be an object");
    }
    const ref = item as Record<string, unknown>;
    const chatId = ref.chatId;
    const messageId = ref.messageId;
    if (typeof chatId !== "number" || !Number.isSafeInteger(chatId) || chatId === 0) {
      throw new ProtocolError("chatId must be a chat id");
    }
    if (typeof messageId !== "number" || !Number.isSafeInteger(messageId) || messageId <= 0) {
      throw new ProtocolError("messageId must be a positive integer");
    }
    const threadId = optionalInteger(ref, "threadId");
    const fromId = optionalInteger(ref, "fromId");
    return {
      chatId,
      messageId,
      ...(threadId !== undefined && { threadId }),
      ...(fromId !== undefined && { fromId }),
    };
  });
}

export function parseServerMessage(value: unknown): ServerMessage {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("message must be an object");
  }
  const message = value as { type?: unknown; id?: unknown; ok?: unknown; event?: unknown };
  if (message.type === "response" && typeof message.id === "number") {
    if (typeof message.ok !== "boolean") {
      throw new ProtocolError("response must say whether it succeeded");
    }
    return value as Response;
  }
  if (message.type === "event" && message.event !== null && typeof message.event === "object") {
    return value as ServerMessage;
  }
  throw new ProtocolError("unknown message from switchboard");
}

const OUTGOING_KINDS: readonly string[] = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "animation",
  "sticker",
];

/** The files of a send: 1 to 10, each a path or an upload, with its kind if given. */
function parseOutgoingFiles(files: unknown): OutgoingFile[] {
  if (!Array.isArray(files) || files.length < 1 || files.length > SEND_MEDIA_LIMITS.files) {
    throw new ProtocolError(`files must list 1 to ${SEND_MEDIA_LIMITS.files} files`);
  }
  return files.map((file: unknown): OutgoingFile => {
    if (file === null || typeof file !== "object" || Array.isArray(file)) {
      throw new ProtocolError("each file must be an object with a path");
    }
    const entry = file as Record<string, unknown>;
    const kind = entry.kind;
    if (kind !== undefined && !OUTGOING_KINDS.includes(kind as string)) {
      throw new ProtocolError(`kind must be one of ${OUTGOING_KINDS.join(", ")}`);
    }
    if ((entry.path === undefined) === (entry.upload === undefined)) {
      throw new ProtocolError("each file gives either a path or an upload");
    }
    if (
      entry.upload !== undefined &&
      (typeof entry.upload !== "string" || !TRANSFER_ID.test(entry.upload))
    ) {
      throw new ProtocolError("upload must be an upload id");
    }
    return {
      ...(entry.path !== undefined
        ? { path: field(entry, "path", SEND_MEDIA_LIMITS.path) }
        : { upload: entry.upload as string }),
      ...(kind !== undefined && { kind: kind as OutgoingFile["kind"] & string }),
    };
  });
}

function parseHistoryRange(value: unknown): HistoryRange {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("range must be an object");
  }
  const range = value as Record<string, unknown>;
  switch (range.kind) {
    case "since-instruction":
      return { kind: "since-instruction" };
    case "after-instruction":
      return { kind: "after-instruction" };
    case "last": {
      const count = optionalInteger(range, "count");
      if (count === undefined || count < 1) {
        throw new ProtocolError("range.count must be a positive integer");
      }
      return { kind: "last", count: Math.min(count, MAX_HISTORY_MESSAGES) };
    }
    case "list": {
      const ids = range.ids;
      if (
        !Array.isArray(ids) ||
        ids.length === 0 ||
        ids.length > MAX_HISTORY_MESSAGES ||
        !ids.every((id) => Number.isSafeInteger(id))
      ) {
        throw new ProtocolError(`range.ids must list 1-${MAX_HISTORY_MESSAGES} message ids`);
      }
      return { kind: "list", ids: [...new Set(ids as number[])] };
    }
    case "ids": {
      const from = optionalInteger(range, "from");
      const to = optionalInteger(range, "to");
      if (from === undefined && to === undefined) {
        throw new ProtocolError("an id range needs from, to or both");
      }
      return { kind: "ids", ...(from !== undefined && { from }), ...(to !== undefined && { to }) };
    }
    case "time": {
      const from = optionalInteger(range, "from");
      const to = optionalInteger(range, "to");
      if (from === undefined) {
        throw new ProtocolError("a time range needs from");
      }
      return { kind: "time", from, ...(to !== undefined && { to }) };
    }
    default:
      throw new ProtocolError(
        "range.kind must be since-instruction, after-instruction, last, list, ids or time",
      );
  }
}

/** The ephemeral target of a send: a user id, and optionally the ephemeral message it answers. */
function ephemeralTarget(record: Record<string, unknown>): EphemeralTarget {
  const toUserId = optionalInteger(record, "toUserId");
  const replyToEphemeral = optionalInteger(record, "replyToEphemeral");
  if (toUserId !== undefined && toUserId <= 0) {
    throw new ProtocolError("toUserId must be a user id");
  }
  if (replyToEphemeral !== undefined && toUserId === undefined) {
    throw new ProtocolError("replyToEphemeral needs toUserId: the user the reply is for");
  }
  return {
    ...(toUserId !== undefined && { toUserId }),
    ...(replyToEphemeral !== undefined && { replyToEphemeral }),
  };
}

function buttonsOption(record: Record<string, unknown>): ButtonsOption {
  if (record.once !== undefined && typeof record.once !== "boolean") {
    throw new ProtocolError("once must be true or false");
  }
  if (record.buttons === undefined) {
    if (record.once === true) {
      throw new ProtocolError("once needs buttons");
    }
    if (record.who !== undefined) {
      throw new ProtocolError("who needs buttons");
    }
    return {};
  }
  let buttons: ButtonRows;
  let who: ButtonWho | undefined;
  try {
    buttons = parseButtons(record.buttons);
    who = record.who === undefined ? undefined : parseButtonWho(record.who);
  } catch (error) {
    throw new ProtocolError((error as Error).message);
  }
  return {
    buttons,
    ...(record.once === true && { once: true }),
    ...(who !== undefined && { who }),
  };
}

function deliveryOption(record: Record<string, unknown>): DeliveryOption {
  if (record.silent !== undefined && typeof record.silent !== "boolean") {
    throw new ProtocolError("silent must be true or false");
  }
  return record.silent === true ? { silent: true } : {};
}

/** The longest `via` label a send may carry. */
const VIA_MAX = 80;

/** The longest draft text (Telegram's sendMessageDraft takes 0-4096 characters). */
export const MAX_DRAFT_TEXT = 4096;

/** The largest draft id (a positive 32-bit integer). */
export const MAX_DRAFT_ID = 2 ** 31 - 1;

/** The most messages one forward request may carry (Telegram's forwardMessages limit). */
export const MAX_FORWARD = 100;

/** A fan-out's id, as the switchboard makes them (`fo-` and 12 hex digits). */
export const FAN_OUT_ID = /^fo-[0-9a-f]{12}$/;

/** A multicast's id, as the switchboard makes them (`mc-` and 12 hex digits). */
export const MULTICAST_ID = /^mc-[0-9a-f]{12}$/;

/** The most sessions one multicast may name in a list. */
export const MAX_MULTICAST_NAMES = 20;

/**
 * Whom a `session-send` goes to: one session (identity or name), the holders
 * of roles, or a list of sessions.
 */
export type SessionSendTarget = string | { roles: string[] } | { sessions: string[] };

/**
 * A `session-send`'s `to`: a session's identity or name; `role:<a>[,<b>]`
 * (role names, or `generic`); or a list of 1 to MAX_MULTICAST_NAMES sessions.
 */
export function parseSendTarget(value: unknown): SessionSendTarget {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    // The parsed form, as clients send it: { roles } or { sessions }.
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.roles)) {
      return parseSendTarget(`role:${record.roles.map(String).join(",")}`);
    }
    if (Array.isArray(record.sessions)) {
      return parseSendTarget(record.sessions);
    }
    throw new ProtocolError("to must name a session (its identity or its name), a role or a list");
  }
  if (Array.isArray(value)) {
    if (value.length < 1 || value.length > MAX_MULTICAST_NAMES) {
      throw new ProtocolError(`to lists 1 to ${MAX_MULTICAST_NAMES} sessions`);
    }
    const sessions = value.map((item: unknown) => {
      if (typeof item !== "string" || item.trim() === "" || item.length > 128) {
        throw new ProtocolError("each session in to is its identity or its name");
      }
      return item.trim();
    });
    return { sessions: [...new Set(sessions)] };
  }
  if (typeof value !== "string" || value.trim() === "" || value.length > 128) {
    throw new ProtocolError("to must name a session (its identity or its name), a role or a list");
  }
  const wanted = value.trim();
  const role = /^role:(.*)$/i.exec(wanted);
  if (role === null) {
    return wanted;
  }
  const roles = [
    ...new Set(
      (role[1] ?? "")
        .split(",")
        .map((name) => name.trim().toLowerCase())
        .filter((name) => name !== ""),
    ),
  ];
  if (roles.length === 0) {
    throw new ProtocolError("role: names one role or more (role:coder, role:coder,design)");
  }
  for (const name of roles) {
    if (name !== GENERIC_ROLE && !ROLE_NAME.test(name)) {
      throw new ProtocolError(`${name} is not a role's name`);
    }
  }
  return { roles };
}

/**
 * Which message a post replies to (`reply`), and the quote (`quote`, sends
 * only). An explicit reply goes neither with `toUserId` (an ephemeral answer
 * replies its own way) nor with `fanOut` (an answer to a fan-out replies to
 * the owner's @all).
 */
function replyChoiceOption(record: Record<string, unknown>, quoting: boolean): ReplyChoiceOption {
  const reply = record.reply;
  const quote = record.quote;
  if (reply === undefined) {
    if (quote !== undefined) {
      throw new ProtocolError("quote needs reply: the message it quotes");
    }
    return {};
  }
  if (
    reply !== "latest" &&
    reply !== "none" &&
    (typeof reply !== "number" || !Number.isSafeInteger(reply) || reply <= 0)
  ) {
    throw new ProtocolError("reply must be a positive message id, latest or none");
  }
  if (reply !== "none" && record.toUserId !== undefined) {
    throw new ProtocolError(
      "reply does not go with toUserId: an ephemeral answer replies with replyToEphemeral",
    );
  }
  if (reply !== "none" && record.fanOut !== undefined) {
    throw new ProtocolError(
      "reply does not go with fanOut: an answer to a fan-out replies to the owner's @all",
    );
  }
  if (quote !== undefined) {
    if (!quoting) {
      throw new ProtocolError("quote goes only with a text send");
    }
    if (
      typeof quote !== "string" ||
      quote.trim() === "" ||
      quote.length > MAX_QUOTE_LENGTH ||
      reply === "none"
    ) {
      throw new ProtocolError(
        `quote must be 1-${MAX_QUOTE_LENGTH} characters of the replied message, with reply`,
      );
    }
  }
  return { reply, ...(typeof quote === "string" && { quote }) };
}

function fanOutOption(record: Record<string, unknown>): { fanOut?: string } {
  const fanOut = record.fanOut;
  if (fanOut === undefined) {
    return {};
  }
  if (typeof fanOut !== "string" || !FAN_OUT_ID.test(fanOut)) {
    throw new ProtocolError("fanOut must be a fan-out id such as fo-0123456789ab");
  }
  return { fanOut };
}

function viaOption(record: Record<string, unknown>): Pick<DeliveryOption, "via"> {
  const via = record.via;
  if (via === undefined) {
    return {};
  }
  if (
    typeof via !== "string" ||
    via.trim() === "" ||
    via.length > VIA_MAX ||
    [...via].some((char) => char < " " || char === "\u007f")
  ) {
    throw new ProtocolError(`via must be a one-line label of up to ${VIA_MAX} characters`);
  }
  return { via };
}

function formattingOption(record: Record<string, unknown>): FormattingOption {
  const format = record.format;
  if (format !== undefined && !TEXT_FORMATS.includes(format as TextFormat)) {
    throw new ProtocolError(`format must be one of ${TEXT_FORMATS.join(", ")}`);
  }
  if (record.pin !== undefined && typeof record.pin !== "boolean") {
    throw new ProtocolError("pin must be true or false");
  }
  let linkPreview: LinkPreview | undefined;
  try {
    linkPreview = parseLinkPreview(record.linkPreview);
  } catch (error) {
    throw new ProtocolError((error as Error).message);
  }
  return {
    ...(format !== undefined && format !== "plain" && { format: format as TextFormat }),
    ...(linkPreview !== undefined && { linkPreview }),
    ...(record.pin === true && { pin: true }),
  };
}

function ownMessageRef(record: Record<string, unknown>): OwnMessageRef {
  const messageId = optionalInteger(record, "messageId");
  const ephemeralId = optionalInteger(record, "ephemeralId");
  if ((messageId === undefined) === (ephemeralId === undefined)) {
    throw new ProtocolError("give messageId, or ephemeralId for an ephemeral message");
  }
  if (messageId !== undefined) {
    if (messageId <= 0) {
      throw new ProtocolError("messageId must be a message id");
    }
    return { messageId };
  }
  return { ephemeralId: ephemeralId as number };
}

function notifyReactions(record: Record<string, unknown>): boolean {
  const value = record.notifyReactions;
  if (value !== undefined && typeof value !== "boolean") {
    throw new ProtocolError("notifyReactions must be true or false");
  }
  return value === true;
}

const LOG_LEVEL_NAMES = ["debug", "info", "warn", "error"];

function stringList(value: unknown, where: string): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (
    !Array.isArray(value) ||
    value.length > 20 ||
    !value.every((v) => typeof v === "string" && v.length <= 100)
  ) {
    throw new ProtocolError(`${where} must be a list of up to 20 short strings`);
  }
  return value as string[];
}

/** Validates a logs query: times as ms since the epoch, small lists, a bounded page. */
export function parseLogsQuery(value: unknown): LogsQuery {
  if (value === undefined) {
    return {};
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("query must be an object");
  }
  const q = value as Record<string, unknown>;
  const out: LogsQuery = {};
  for (const key of ["since", "until"] as const) {
    const v = optionalInteger(q, key);
    if (v !== undefined) {
      out[key] = v;
    }
  }
  if (q.level !== undefined) {
    if (typeof q.level !== "string" || !LOG_LEVEL_NAMES.includes(q.level)) {
      throw new ProtocolError(`level must be one of ${LOG_LEVEL_NAMES.join(", ")}`);
    }
    out.level = q.level as NonNullable<LogsQuery["level"]>;
  }
  const components = stringList(q.components, "components");
  if (components !== undefined) {
    out.components = components;
  }
  const events = stringList(q.events, "events");
  if (events !== undefined) {
    out.events = events;
  }
  const fields = stringList(q.fields, "fields");
  if (fields !== undefined) {
    out.fields = fields;
  }
  if (q.ids !== undefined) {
    if (q.ids === null || typeof q.ids !== "object" || Array.isArray(q.ids)) {
      throw new ProtocolError("ids must be an object");
    }
    const ids = q.ids as Record<string, unknown>;
    const chatId = optionalInteger(ids, "chatId");
    const userId = optionalInteger(ids, "userId");
    out.ids = {
      ...(chatId !== undefined && { chatId }),
      ...(userId !== undefined && { userId }),
      ...(typeof ids.session === "string" && ids.session.length <= 200 && { session: ids.session }),
      ...(typeof ids.requestId === "string" &&
        ids.requestId.length <= 200 && { requestId: ids.requestId }),
    };
  }
  if (q.text !== undefined) {
    if (typeof q.text !== "string" || q.text.length > 200) {
      throw new ProtocolError("text must be a string of up to 200 characters");
    }
    out.text = q.text;
  }
  const limit = optionalInteger(q, "limit");
  if (limit !== undefined) {
    if (limit < 1) {
      throw new ProtocolError("limit must be a positive integer");
    }
    out.limit = limit;
  }
  if (q.cursor !== undefined) {
    if (typeof q.cursor !== "string" || q.cursor.length > 200) {
      throw new ProtocolError("cursor must be a string this tool returned");
    }
    out.cursor = q.cursor;
  }
  if (q.order !== undefined) {
    if (q.order !== "newest" && q.order !== "oldest") {
      throw new ProtocolError("order must be newest or oldest");
    }
    out.order = q.order;
  }
  if (q.mode !== undefined) {
    if (q.mode !== "records" && q.mode !== "summary" && q.mode !== "file") {
      throw new ProtocolError("mode must be records, summary or file");
    }
    out.mode = q.mode;
  }
  if (q.toDir !== undefined) {
    if (typeof q.toDir !== "string" || q.toDir.length > 4096) {
      throw new ProtocolError("toDir must be a directory path");
    }
    out.toDir = q.toDir;
  }
  return out;
}

/**
 * What a sandbox profile's runner asks on the profile's socket (docs/design/sandboxes.md):
 *
 * - `claim`: the connection becomes the profile's runner, while it lives; the answer is what
 *   it serves ({@link SandboxRunnerProfile}). With `creator`, of that creator of a
 *   `per: creator` profile alone, so each creator's sessions can run in a container of their
 *   own. One runner at a time for each creator; a whole-profile claim and per-creator claims
 *   exclude each other.
 * - `session`: names the creator of a harness session it runs (none in a `per: profile`
 *   profile), before the session attaches. A sandbox session attaches only once named, and
 *   only as the creator its runner named.
 * - `credentials`: the token of the custody plan the profile names (`plan:`), for claude's
 *   environment; never another plan.
 * - `token`: a GitHub token for one of the profile's repositories (its shared ones and the
 *   creator's), as the session's roles' App (else the bot's default App), to clone and fetch it.
 * - `report`: what the runner saw of a session it named, for the owner's health view: the
 *   model its harness reported, a turn that ended, how often the runner restarted it.
 * - `model-refused`: the runner stopped a session whose harness reported a model the
 *   profile's `models` refuse; the switchboard tells the creator and the owner.
 * - `permission`: a permission prompt of a session it named (its claude runs with
 *   `--permission-prompt-tool stdio`), put to the owner through the permission relay and
 *   waited on (`ask`, `wait`, `close`, as {@link PermissionAction}); only the owner answers.
 * - `brief`: a session's brief (#409, its own `/recap` after work) or a flag (its
 *   `post_turn_summary` says it needs a person), posted to the owner alone, in the session's
 *   topic of the owner's DM; never to its creator. Taken only while its briefs are on.
 */
export type SandboxRunnerAction =
  | { kind: "claim"; creator?: number }
  | { kind: "session"; session: string; creator?: number }
  | { kind: "credentials" }
  | { kind: "token"; repo: string; creator?: number }
  | { kind: "report"; session: string; model?: string; turn?: true; restarts?: number }
  | { kind: "model-refused"; session: string; model: string }
  | { kind: "permission"; session: string; action: PermissionAction }
  | { kind: "brief"; session: string; as: "brief" | "flag" | "digest"; text: string };

/** The longest brief (or flag) a sandbox runner posts, in characters. */
export const MAX_SANDBOX_BRIEF = 4000;
/** The longest digest a sandbox runner posts, in characters (a recap and a line per turn). */
export const MAX_SANDBOX_DIGEST = 16_000;

/** A sandbox profile as its runner needs it: nothing secret, no chats. */
export interface SandboxRunnerProfile {
  bot: string;
  profile: string;
  per: "creator" | "profile";
  frontDesk: boolean;
  /** Its runner runs in a container: the sessions may run without permission prompts. */
  container: boolean;
  /** The shared repositories (`owner/name`). */
  repos: string[];
  /** The roles a session of the profile holds (a `per: profile` session's, without a creator's). */
  roles?: string[];
  /**
   * The creators it serves, with their own repositories and the roles their
   * session holds (theirs, then the profile's); the claimed one alone, with `creator`.
   */
  creators: { id: number; name: string; repos: string[]; roles?: string[]; brief?: true }[];
  /**
   * Briefs are on (#409) for the profile's one session (`per: profile`); a creator's session
   * has its own `brief` on its entry. The owner's `/brief` over the profile's `brief:`; a
   * change comes as a `sandbox-control` event.
   */
  brief?: true;
  /**
   * What a digest (#409) covers at most: the last `maxAgeMs` and the last `maxTurns` turns
   * since the previous one. None (an older switchboard): the defaults.
   */
  digest?: { maxAgeMs: number; maxTurns: number };
  /** The runner claimed this creator's sessions alone. */
  creator?: number;
  /** The model its sessions start on. */
  model?: string;
  /** The models its sessions may run on (globs; deny wins). */
  models?: { allow?: string[]; deny?: string[] };
  /** The custody plan its sessions run on, when it names one. */
  plan?: string;
}

export interface SandboxRunnerResult {
  /** On a claim. */
  profile?: SandboxRunnerProfile;
  /** On credentials: the plan's token (a secret: into claude's environment only). */
  credentials?: { plan: string; token: string };
  /** On a token: the GitHub extension's answer (`data.token`). */
  token?: ExtensionAnswer;
}

function parseSandboxRunnerAction(value: unknown): SandboxRunnerAction {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("action must be an object");
  }
  const record = value as Record<string, unknown>;
  const creator = optionalInteger(record, "creator");
  if (creator !== undefined && creator <= 0) {
    throw new ProtocolError("creator must be a Telegram user id");
  }
  switch (record.kind) {
    case "claim":
      return { kind: "claim", ...(creator !== undefined && { creator }) };
    case "credentials":
      return { kind: "credentials" };
    case "session":
      return {
        kind: "session",
        session: field(record, "session", LIMITS.sessionId),
        ...(creator !== undefined && { creator }),
      };
    case "token": {
      const repo = field(record, "repo", 201);
      if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
        throw new ProtocolError("repo must be a repository, owner/name");
      }
      return { kind: "token", repo, ...(creator !== undefined && { creator }) };
    }
    case "report": {
      const session = field(record, "session", LIMITS.sessionId);
      const model = record.model === undefined ? undefined : parseModelName(record.model);
      if (record.turn !== undefined && record.turn !== true) {
        throw new ProtocolError("turn must be true when given");
      }
      const restarts = optionalInteger(record, "restarts");
      if (restarts !== undefined && restarts < 0) {
        throw new ProtocolError("restarts must be a count");
      }
      return {
        kind: "report",
        session,
        ...(model !== undefined && { model }),
        ...(record.turn === true && { turn: true as const }),
        ...(restarts !== undefined && { restarts }),
      };
    }
    case "model-refused":
      return {
        kind: "model-refused",
        session: field(record, "session", LIMITS.sessionId),
        model: parseModelName(record.model),
      };
    case "permission":
      try {
        return {
          kind: "permission",
          session: field(record, "session", LIMITS.sessionId),
          action: parsePermissionAction(record.action),
        };
      } catch (error) {
        if (error instanceof PermissionActionError) {
          throw new ProtocolError(error.message);
        }
        throw error;
      }
    case "brief": {
      if (record.as !== "brief" && record.as !== "flag" && record.as !== "digest") {
        throw new ProtocolError("as must be brief, flag or digest");
      }
      const text = record.text;
      const max = record.as === "digest" ? MAX_SANDBOX_DIGEST : MAX_SANDBOX_BRIEF;
      if (typeof text !== "string" || text.trim() === "" || text.length > max) {
        throw new ProtocolError(`text must be 1 to ${max} characters`);
      }
      return {
        kind: "brief",
        session: field(record, "session", LIMITS.sessionId),
        as: record.as,
        text,
      };
    }
    default:
      throw new ProtocolError(
        "action.kind must be claim, session, credentials, token, report, model-refused, permission or brief",
      );
  }
}

/** The longest text a sandbox session puts to the owner (`owner-request`). */
export const MAX_OWNER_REQUEST = 2000;

function optionalInteger(record: Record<string, unknown>, name: string): number | undefined {
  const value = record[name];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new ProtocolError(`${name} must be an integer`);
  }
  return value;
}

/**
 * What this build's plugin can do with the switchboard's events, reported on
 * attach (`features`): `hand-offs`, it receives the files a session-message
 * hands over (docs/routing.md). A switchboard takes a session that reports none
 * to be a plugin from before features.
 */
export const SESSION_FEATURES = ["hand-offs"] as const;
export type SessionFeature = (typeof SESSION_FEATURES)[number];

/** At most this many features on an attach. */
const MAX_FEATURES = 32;

/**
 * An attach's features: names as capabilities are (lower-case letters,
 * digits, `.`, `_`, `-`). Ones this switchboard does not know are kept: they
 * are a newer plugin's, and harmless.
 */
function parseFeatures(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_FEATURES) {
    throw new ProtocolError(`features must be a list of at most ${MAX_FEATURES} names`);
  }
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !CAPABILITY_NAME.test(item)) {
      throw new ProtocolError("features must be names (lower-case letters, digits, ., _ and -)");
    }
    if (!names.includes(item)) {
      names.push(item);
    }
  }
  return names;
}

/** What a session says about itself when it attaches (#225); metadata, never authentication. */
/** The longest model name a session may report. */
const MAX_MODEL_NAME = 128;

/** A session's model as it reports it: a non-empty single-line string. */
function parseModelName(value: unknown): string {
  if (typeof value !== "string") {
    throw new ProtocolError("model must be a string");
  }
  const model = value.trim();
  if (model === "" || model.length > MAX_MODEL_NAME || /[\r\n]/.test(model)) {
    throw new ProtocolError(`model must be one line of 1-${MAX_MODEL_NAME} characters`);
  }
  return model;
}

export interface IdentityClaimInput {
  id?: string;
  name?: string;
  /**
   * When `name` was given explicitly (the runner's --name or config `name:`): the runner's
   * start, in ms since the epoch. A name the session gave itself before then gives way to it.
   */
  nameGivenAt?: number;
  project?: string;
  host?: string;
  user?: string;
  /** What the session reports about where and how it runs (docs/design/session-metadata.md). */
  facts?: ReportedFacts;
}

const IDENTITY_TEXT = 512;

/** Spawn ids off the wire (SPAWN_ID), at most a thousand. */
function spawnIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 1000 ||
    !value.every((item) => typeof item === "string" && SPAWN_ID.test(item))
  ) {
    throw new ProtocolError("spawn ids must be spawn ids (letters, digits, - and _)");
  }
  return value as string[];
}

function parseIdentityClaim(value: unknown): IdentityClaimInput {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("identity must be an object");
  }
  const record = value as Record<string, unknown>;
  const claim: IdentityClaimInput = {};
  if (record.id !== undefined) {
    if (!isUuid(record.id)) {
      throw new ProtocolError("identity.id must be a session identity (a UUID)");
    }
    claim.id = record.id;
  }
  for (const name of ["name", "project", "host", "user"] as const) {
    const text = record[name];
    if (text === undefined) {
      continue;
    }
    const max = name === "name" ? MAX_IDENTITY_NAME : IDENTITY_TEXT;
    if (typeof text !== "string" || text.trim() === "" || text.length > max) {
      throw new ProtocolError(`identity.${name} must be 1-${max} characters`);
    }
    claim[name] = text;
  }
  if (record.nameGivenAt !== undefined) {
    if (
      typeof record.nameGivenAt !== "number" ||
      !Number.isSafeInteger(record.nameGivenAt) ||
      record.nameGivenAt <= 0
    ) {
      throw new ProtocolError("identity.nameGivenAt must be a time in milliseconds");
    }
    claim.nameGivenAt = record.nameGivenAt;
  }
  if (record.facts !== undefined) {
    try {
      claim.facts = parseReportedFacts(record.facts, "identity.facts");
    } catch (error) {
      throw new ProtocolError((error as Error).message);
    }
  }
  return claim;
}

function field(record: Record<string, unknown>, name: string, maxLength: number): string {
  const value = record[name];
  if (typeof value !== "string" || value === "") {
    throw new ProtocolError(`${name} must be a non-empty string`);
  }
  if (value.length > maxLength) {
    throw new ProtocolError(`${name} exceeds ${maxLength} characters`);
  }
  return value;
}

/** A concern a session's message carries (`session-send`'s `concerns`, docs/knowledge.md). */
export interface SessionConcern {
  kind: string;
  text: string;
  references?: { kind: string; uri: string }[];
}

/** At most this many concerns on one session message. */
export const MAX_SESSION_CONCERNS = 8;
const MAX_CONCERN_KIND = 32;
const MAX_CONCERN_TEXT = 300;
const MAX_CONCERN_REFERENCES = 16;
const MAX_CONCERN_URI = 500;

/** Checks `concerns` for its shape and sizes; the knowledge extension checks the rest. */
export function parseSessionConcerns(value: unknown): SessionConcern[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.length > MAX_SESSION_CONCERNS) {
    throw new ProtocolError(`concerns must be a list of at most ${MAX_SESSION_CONCERNS} concerns`);
  }
  const text = (v: unknown, max: number): v is string =>
    typeof v === "string" && v.trim() !== "" && v.length <= max;
  return value.map((entry: unknown) => {
    if (entry === null || typeof entry !== "object") {
      throw new ProtocolError("each concern must be an object with kind and text");
    }
    const { kind, text: body, references } = entry as Record<string, unknown>;
    if (!text(kind, MAX_CONCERN_KIND) || !text(body, MAX_CONCERN_TEXT)) {
      throw new ProtocolError(
        `each concern needs a kind (up to ${MAX_CONCERN_KIND} characters) and a text (up to ${MAX_CONCERN_TEXT})`,
      );
    }
    if (references === undefined) {
      return { kind, text: body };
    }
    if (!Array.isArray(references) || references.length > MAX_CONCERN_REFERENCES) {
      throw new ProtocolError(
        `a concern's references must be a list of at most ${MAX_CONCERN_REFERENCES}`,
      );
    }
    return {
      kind,
      text: body,
      references: references.map((reference: unknown) => {
        const { kind: refKind, uri } = (reference ?? {}) as Record<string, unknown>;
        if (!text(refKind, MAX_CONCERN_KIND) || !text(uri, MAX_CONCERN_URI)) {
          throw new ProtocolError(
            `each reference needs a kind and a uri (up to ${MAX_CONCERN_URI} characters)`,
          );
        }
        return { kind: refKind, uri };
      }),
    };
  });
}
