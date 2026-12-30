import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { constants as fsConstants, readFileSync } from "node:fs";
import {
  chmod,
  chown,
  copyFile,
  mkdir,
  mkdtemp,
  readFile as readFileAsync,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { hostname, tmpdir, userInfo } from "node:os";
import path from "node:path";
import type { Caller, ObservedEvent, ObservedSession } from "../extension-sdk/index.js";
import type { AdminAction, AdminOutcome, TopicWatchSpec } from "../shared/admin.js";
import {
  type AppContents,
  type AppsAction,
  type AppsOutcome,
  type AppsRequestAction,
  isContentsPublish,
} from "../shared/apps.js";
import { type BudgetFact, budgetFromLimits } from "../shared/budget.js";
import type { ButtonPress } from "../shared/buttons.js";
import { CHAT_ACTION_DEFAULT_MS, type ChatAction } from "../shared/chat-actions.js";
import type {
  CodeCommandSpec,
  CommandReply,
  Invocation,
  PickHolder,
  PickInvocation,
  PickWork,
} from "../shared/code-commands.js";
import type { CommandConfig, HandoffUnavailable, Secret } from "../shared/config.js";
import type {
  AccountState,
  EnvoyLinkEvent,
  HistoryStep,
  LoginStep,
  PeerActionResult,
} from "../shared/envoy.js";
import type { Formatted, TextFormat } from "../shared/format.js";
import type { Capability } from "../shared/grants.js";
import type { GuardDecision, GuardOutcome } from "../shared/guard.js";
import { cleanSessionName, MAX_IDENTITY_NAME } from "../shared/identity.js";
import type { ImageUsageBy, ImageUsageReport } from "../shared/image-usage.js";
import type { JobsReport } from "../shared/jobs.js";
import type { ModelFacts } from "../shared/model-calls.js";
import { type ImageResultEvent, madeImages } from "../shared/model-results.js";
import { encode, NdjsonDecoder } from "../shared/ndjson.js";
import type {
  OneShotLinkEvent,
  OneShotLinkOutcome,
  OneShotLinkSpec,
} from "../shared/one-shot-links.js";
import type { PermissionAction, PermissionOutcome } from "../shared/permission.js";
import type { PollSpec, PollState, PollSummary } from "../shared/polls.js";
import {
  type AccessAsk,
  type AccessOutcome,
  type AllWatchReport,
  type AttachedSessionInfo,
  type BotDefaults,
  type BotProfileAsk,
  type BotProfileOutcome,
  type BotsAsk,
  type BotsOutcome,
  type ButtonsOption,
  type ChatRef,
  type ClaimResult,
  type CommandClash,
  type ContactsKind,
  type ContactsResult,
  DEFAULT_COLLECT_DEADLINE_MS,
  type Delegation,
  type DeliveryOption,
  type DmDelivery,
  type DownloadRequest,
  type DownloadResult,
  type ErrorCode,
  type ExtensionAnswer,
  type ExtensionsResult,
  type FanOutDelivery,
  FILES_TOO_OLD_REASON,
  type FilesNotReceived,
  type FormattingOption,
  type HandedOff,
  type HandedOffBy,
  type HandOffFile,
  type HandOffUnavailableOutcome,
  type HealthReport,
  type HistoryMessage,
  type HistoryRange,
  type InfoResult,
  type InlineAction,
  type InlineState,
  type KeepResult,
  type KeepUntil,
  MAX_HISTORY_MESSAGES,
  MAX_SESSION_SETTINGS_BYTES,
  type MeantFor,
  type MediaSummary,
  type Meter,
  type OfflineRule,
  type OutgoingFile,
  type OwnMessageOutcome,
  type PeerSender,
  type PinInfo,
  type PinsAction,
  parseRequest,
  type QueueAction,
  type QueuedMessageRef,
  type ReloadResult,
  type ReplyChoice,
  type ReplyToOption,
  type Request,
  type Response,
  type RolesSource,
  type RoutedEvent,
  type RunnerCommand,
  type RunnerStatus,
  type SandboxHealth,
  type SandboxRunnerAction,
  SESSION_SETTING_KEYS,
  type SenderAccess,
  type SenderRef,
  type SendMediaRequest,
  type SendOutcome,
  type ServerMessage,
  type SessionEvent,
  type SessionHistoryMessage,
  type SessionSendTarget,
  type StatusResult,
  type TagDelivery,
  type TopicsResult,
  type TranscribeRequest,
  type TranscribeResult,
  type UsageBy,
  type UsageRange,
  type UsageReport,
} from "../shared/protocol.js";
import { customReaction } from "../shared/reactions.js";
import {
  checkRoles,
  DEFAULT_ROLES,
  effectiveRoles,
  FRONT_DESK_ROLE,
  GENERIC_ROLE,
  guidanceFor,
  type InstructionsSource,
  instructionFiles,
  PICK_TRIAGE_DEADLINE_MS,
  type RoleDefinition,
  type RolesConfig,
  roleInstructions,
  rolesText,
  type SessionGuidance,
} from "../shared/roles.js";
import { type RouteNames, routeNames } from "../shared/routes.js";
import {
  type CreatorConfig,
  creatorsOf,
  type SandboxesConfig,
  type SandboxProfile,
  sandboxChats,
  sandboxRepos,
  sandboxRoles,
  sandboxSessionName,
} from "../shared/sandboxes.js";
import type { ScreenMark } from "../shared/screen.js";
import type {
  BusinessChatSummary,
  BusinessConnectionInfo,
  BusinessMessageEvent,
  SecretaryHistoryPage,
  SecretaryResult,
  SecretarySwitches,
  SecretaryWakeEvent,
} from "../shared/secretary.js";
import type { PeriodicFacts, SessionFacts, SessionVia } from "../shared/session-facts.js";
import {
  type RoleFitIssue,
  roleFitIssues,
  roleFitKey,
  roleFitText,
} from "../shared/session-filter.js";
import {
  type PersonAttribution,
  treatmentOf,
  type WorkAttribution,
} from "../shared/session-trust.js";
import type { SettingsReport } from "../shared/settings.js";
import {
  groupId,
  groupName,
  isTrustedUser,
  matchesShareList,
  newNonce,
  PROOF_TTL_MS,
  readProof,
  type ShareConfig,
  type ShareDirFacts,
  shareDirFacts,
  shareDirProblems,
  thisHostName,
  userName,
} from "../shared/share.js";
import {
  type BusyReport,
  needsSpawnProtocol,
  type ProviderModels,
  type RunnerExtensionInfo,
  SPAWN_ANSWER_MS,
  SPAWN_EXTENDED_PROTOCOL,
  SPAWN_EXTENSION_ANSWER_MS,
  SPAWN_RESUME_PROTOCOL,
  type SpawnLifetime,
  type SpawnResult,
  type SpawnSpec,
} from "../shared/spawn.js";
import type { SpawnControl, SpawnControlAnswer } from "../shared/spawn-query.js";
import type { StickerSource, StickersAction, StickersOutcome } from "../shared/stickers.js";
import {
  type JobMaker,
  type JobOwner,
  type JobsAction,
  ownerKey,
  StoreJobError,
} from "../shared/store-jobs.js";
import {
  applyTagOverrides,
  describeTagWatch,
  MAX_TAG_OVERRIDES,
  type TagOverride,
  type TagWatch,
} from "../shared/tags.js";
import type { MetricData } from "../shared/telemetry/metrics.js";
import type { LogsQuery, LogsResult } from "../shared/telemetry/query.js";
import { parseTraceContext, type SpanContext } from "../shared/telemetry/traces.js";
import {
  describeDo,
  describeTimer,
  parseCodeTimerSpec,
  parseTimerAction,
  routeAsSendTarget,
  type TimerAction,
  type TimerDo,
  TimerError,
  type TimerEvent,
  type TimerOutcome,
  type TimerRouteSpec,
} from "../shared/timers.js";
import {
  applySessionTopicWatches,
  describeTopicWatch,
  MAX_SESSION_TOPIC_WATCHES,
  type TopicWatch,
  topicKey,
} from "../shared/topic-watch.js";
import type { UsageTrigger } from "../shared/usage-trigger.js";
import type { UsersRequestSpec } from "../shared/user-requests.js";
import { isGithubItemEvent } from "../shared/watch.js";
import type { WelcomeOutcome } from "../shared/welcome.js";
import type { WidgetAction, WidgetOutcome, WidgetsConfig } from "../shared/widgets.js";
import {
  ALL_WATCH_UNREADABLE_FIX,
  AllWatch,
  type AllWatchKeeper,
  MemoryAllWatches,
} from "./all-watch.js";
import {
  Attachments,
  type ConnectionId,
  type Effect,
  type FrontDeskPicker,
  type Registration,
} from "./attachment.js";
import { attributionLine, withAttributionPlain } from "./attribution.js";
import type { BudgetAlertKeeper } from "./bot-settings-store.js";
import { type BudgetAlert, BudgetAlerts } from "./budget-alerts.js";
import { type BusyLink, othersBusy } from "./busy-folders.js";
import { Claim, type ClaimRecipient } from "./claims.js";
import { answerText, Collection, type CollectRecipient } from "./collect.js";
import {
  type FanOutCandidate,
  type FanOutPrefix,
  type FanOutSkip,
  FanOuts,
  fanOutRecipients,
  newFanOutId,
  parseFanOut,
  recipientsLine,
  skipText,
} from "./fan-out.js";
import type { FanOutKeeper } from "./fan-out-store.js";
import {
  HAND_OFF_SWEEP_MS,
  type HandOffFolder,
  type HandOffSource,
  HandOffs,
} from "./hand-offs.js";
import { ago } from "./health.js";
import type { TimerFire, TimerFireSkipped } from "./jobs.js";
import { clockText, readingOf, untilText } from "./limits.js";
import {
  type ModelCallOutcome,
  type ModelCallRequest,
  ModelDispatch,
  type ModelServer,
} from "./model-dispatch.js";
import { type LinkedFacts, type Servable, servable } from "./model-facts.js";
import {
  Multicasts,
  multicastLine,
  namedRole,
  newMulticastId,
  roleTargetLabel,
} from "./multicast.js";
import {
  envoyRemovedNotice,
  envoyRenameNotice,
  envoyStateNotice,
  type NoticeKind,
  noticeSilent,
} from "./notices.js";
import { cachedGroups, fileProblem, folderProblem, type PathUser } from "./peer-paths.js";
import type { PlanFact } from "./plan-facts.js";
import { type RefusalOutcome, sendRefusal } from "./refusal.js";
import { writeResultFiles } from "./result-files.js";
import { dispatchRole, type RoleHolder, type RoleState } from "./role-dispatch.js";
import { type ChannelLink, type HeadSide, peerLinks, RunnerChannel } from "./runner-channel.js";
import {
  GITHUB_TOKEN_TOOL,
  type SandboxContext,
  sandboxRunnerProfile,
  sandboxTimerDo,
  sandboxVerdict,
} from "./sandbox-policy.js";
import type {
  SessionMessageRecord,
  SessionMessageTarget,
  StoredSessionMessage,
  StoredSessionRecipient,
} from "./session-message-store.js";
import { describeCandidates, type PeerTarget, resolvePeer } from "./session-messages.js";
import {
  decideRoute,
  offlineSetting,
  type RouteDecision,
  type RouteTarget,
  widgetTargetSetting,
} from "./session-routing.js";
import {
  givenNameOver,
  type IdentityClaim,
  type IdentityDetails,
  type SessionEnd,
  type StoredRoles,
} from "./session-store.js";
import { type FormRunnerLink, linkKey, type QueryLink, SpawnQueries } from "./spawn-query.js";
import type { JobActor } from "./store-jobs.js";
import type { SwitchboardTelemetry } from "./telemetry.js";
import {
  type CodeTimerSetter,
  type SessionTimerSetter,
  setterKey,
  type TimerRecord,
  type TimerRoute,
  type TimerSetter,
} from "./timer-store.js";
import { setterRef, type Timers, timerView } from "./timers.js";
import { Transfers } from "./transfers.js";
import { excerptOf, UnansweredPeers } from "./unanswered-peers.js";
import type { MeterSource } from "./usage-store.js";
import { messageKey, triggerOf, UsageTriggers } from "./usage-triggers.js";
import { workRoleOf, workStartOf } from "./work-attribution.js";

/** The key of a session's settings under which the switchboard keeps its watches (#saveWatches). */
const WATCHES_SETTING = "watches";

/**
 * The keys of a session's settings the switchboard keeps itself: its watches,
 * and those the session's tools change one at a time (`session-setting`). A
 * session's `settings` write leaves them as they are.
 */
const KEPT_SETTINGS: readonly string[] = [WATCHES_SETTING, ...SESSION_SETTING_KEYS];

/** Which stored messages a history or history-count request asks for. */
export interface HistoryLookup {
  chatId: number;
  threadId?: number;
  range: HistoryRange;
  /** Only unread forwarded messages. */
  unread?: boolean;
  /** Only messages kept past the default retention. */
  kept?: boolean;
  /** Only pinned messages. */
  pinned?: boolean;
  /** Only messages with this hashtag. */
  tag?: string;
  /** Marks nothing read (a triage model's look at the conversation). */
  peek?: boolean;
}

/** Per-message retention and the pins the bot knows of. */
export interface RetentionHandlers {
  keep(query: {
    chatId: number;
    threadId?: number;
    range: HistoryRange;
    ephemeralId?: number;
    until: KeepUntil;
  }): Omit<KeepResult, "chatId">;
  /** Known pins, latest first, in the chats `allowed` lets through. */
  pins(chatId: number | undefined, limit: number, allowed: (chatId: number) => boolean): PinInfo[];
  /** Reads a group's top pin again (getChat); returns the chat's known pins. */
  refreshPins(chatId: number): Promise<PinInfo[]>;
  /** Releases or deletes pins in the store; never in Telegram. */
  prunePins(select: {
    chatIds: number[] | undefined;
    messageIds?: number[];
    before?: number;
    action: Extract<PinsAction, "release" | "delete">;
  }): number;
  /** Chats with known pins, for pruning across every chat the session may send to. */
  pinnedChats(): number[];
}

/** The message a send replies to (the switchboard's own replies, such as a fan-out's recipients line). */
export interface ReplyOption {
  replyTo?: number;
  /**
   * Fail when the replied message is gone, instead of sending without the
   * reply link (a hand-off's refusal resends it naming the person).
   */
  replyStrict?: boolean;
  /** A part of the replied message's text to quote (Telegram's partial quote). */
  quote?: string;
}

/** An attached session's call, as a per-user grant check needs it (grantCallerOf). */
export interface GrantCaller {
  sessionId: string;
  name: string;
  roles: string[];
  attribution: WorkAttribution;
  role?: string;
  /** Its sandbox profile (docs/design/sandboxes.md). */
  sandbox?: string;
  /** A sandbox session's creator, in a `per: creator` profile. */
  sandboxCreator?: number;
  /**
   * Why its call is for nobody, when it is: a sandbox session's work names no person it may
   * act for (never the owner). `attribution` is then `unknown`, and must not be used.
   */
  unattributed?: string;
  /** What started its current work, as metering names it. */
  trigger: UsageTrigger;
}

/** The attribution line a post starts with, in italics (docs/design/fan-out.md). */
export interface AttributionOption {
  attribution?: string;
}

/**
 * Text already parsed into plain text and entities (a collected reply put
 * together from its answers): sent or edited as it is, instead of parsing
 * the text in its format.
 */
export interface PreformattedOption {
  formatted?: Formatted;
}

/**
 * Sends Telegram messages: on behalf of the attached session, or the
 * switchboard's own notices. Returns the sent message ids.
 */
export interface Messenger {
  send(
    chatId: number,
    text: string,
    threadId: number | undefined,
    from: "session" | "switchboard",
    extras?: ButtonsOption & DeliveryOption & ReplyOption,
  ): Promise<number[]>;
  /**
   * A session's ephemeral send in a group: ephemeral when Telegram allows it,
   * else public with the reason in `fallback`.
   */
  sendEphemeral?(
    chatId: number,
    text: string,
    threadId: number | undefined,
    target: { toUserId: number; replyToEphemeral?: number | undefined },
    from?: "session" | "switchboard",
    extras?: ButtonsOption & DeliveryOption,
  ): Promise<SendOutcome>;
  /**
   * A session's send with everything it may ask for: formatting, a link
   * preview, buttons, pinning, ephemeral to one user. Used when present.
   */
  sendStyled?(
    chatId: number,
    text: string,
    threadId: number | undefined,
    extras: ButtonsOption &
      FormattingOption &
      DeliveryOption &
      ReplyOption &
      AttributionOption &
      PreformattedOption,
    target?: { toUserId: number; replyToEphemeral?: number | undefined },
  ): Promise<SendOutcome>;
}

/** A forward request with both chats resolved (defaults filled in). */
export interface ForwardRequest {
  fromChatId: number;
  messageIds: number[];
  chatId: number;
  threadId?: number | undefined;
  copy: boolean;
  protect: boolean;
  silent: boolean;
}

/** A draft update for a private chat the caller already checked. */
export interface DraftRequest {
  chatId: number;
  threadId?: number | undefined;
  draftId: number;
  text: string;
  /** The text is markdown, sent as entities. */
  markdown?: boolean;
  /** A Stop button under the draft (the runner's). */
  canStop?: boolean;
}

/** Edits and deletes of the bot's own messages (never anyone else's). */
export interface OwnMessages {
  edit(
    chatId: number,
    request: Extract<Request, { type: "edit" }> & AttributionOption & PreformattedOption,
  ): Promise<OwnMessageOutcome>;
  delete(
    chatId: number,
    request: Extract<Request, { type: "delete-own" }>,
  ): Promise<OwnMessageOutcome>;
}

/** Control over Telegram polling, for status and resume requests. */
export interface PollingControl {
  readonly active: boolean;
  resume(): Promise<void>;
}

/** A Telegram message the routing rules decided to forward. */
export interface IncomingMessage {
  text: string;
  chat: ChatRef;
  from: SenderRef;
  /** Set when the message is a Telegram bot command (not a Claude Code command). */
  command?: { name: string; args: string };
  /** Unread forwarded messages in the chat (and thread) when it was delivered. */
  unread?: number;
  /** The message id it replies to. */
  replyTo?: number;
  /** Set when it replies to one option of a poll. */
  replyToOption?: ReplyToOption;
  /** Telegram's message id in the chat (for download); absent for ephemeral messages. */
  messageId?: number;
  media?: MediaSummary;
  /** Telegram's `media_group_id`: the album the message is one file of. */
  mediaGroup?: string;
  /** Set on ephemeral messages: only the sender and the bot see them. */
  ephemeral?: { id: number };
  /** The bot's ephemeral message it replies to. */
  replyToEphemeral?: number;
  /** Seconds since it was sent, when it took over a minute to arrive. */
  age?: number;
  /** Set when it carries a watched hashtag. */
  tag?: TagDelivery;
  /** Set for someone else's private chat whose `dms:` config gives it a route. */
  dm?: DmDelivery;
  /** Set when it reached the front desk though it was meant for another session (#225). */
  meantFor?: MeantFor;
  /** The role it was dispatched through (#255). */
  role?: string;
  /** Set on a copy of the owner's `@all` (docs/design/fan-out.md). */
  fanOut?: FanOutDelivery;
  /** Set when another session's triage handed it on to a role: that role and session. */
  handedOffBy?: HandedOffBy;
  /**
   * Its screening mark (docs/design/spam-filter.md): a statistical guess, not a fact; absent:
   * not screened.
   */
  screen?: ScreenMark;
}

/** Requests a bot in setup mode still answers: bookkeeping and read-only views. */
const SETUP_MODE_REQUESTS: ReadonlySet<string> = new Set([
  "register",
  "detach",
  "status",
  "sessions",
  "health",
  "info",
  "logs",
  "shutdown",
  "commands",
]);

export interface SwitchboardServerOptions {
  /**
   * Reads the bot's config again and applies what can change live
   * (`/teleclaude reload`, config-reload.ts); none: refused.
   */
  reloadConfig?: () => Promise<ReloadResult>;
  /**
   * The bot's creators and sandbox profiles (docs/design/sandboxes.md): what
   * sandbox links may do, and where creators' DMs go.
   */
  sandboxes?: SandboxesConfig;
  /**
   * The token of the owner's custody plan `plan`, for a sandbox profile's
   * runner (docs/design/sandboxes.md): asked of the owner's custodian, and only
   * for the plan the profile names.
   */
  sandboxPlan?: (plan: string) => Promise<Secret>;
  /**
   * The owner's `/brief on|off` for sandbox sessions (#409), kept by the session's slot
   * (`sandboxHeldKey`); it wins over the profile's `brief:`.
   */
  briefChoices?: {
    get(slot: string): boolean | undefined;
    set(slot: string, on: boolean): void;
  };
  /**
   * Posts a sandbox session's brief or flag (#409) to the owner alone, in the session's topic
   * of the owner's DM; never to its creator. `label`: the session's name.
   */
  postBrief?: (
    sessionId: string,
    label: string,
    as: "brief" | "flag" | "digest",
    text: string,
  ) => Promise<void>;
  /** The bot's name, as a sandbox profile's runner is told it. */
  botName?: string;
  /**
   * A sandbox session asks the owner (`owner-request`): put to the owner in
   * their DM with Allow and Deny, shown waiting in `terminal` (the creator's
   * DM) when there is one; `answer` is called once the owner decided.
   */
  /**
   * Whether a person has opened their private chat with the bot, so the bot
   * can message them (docs/design/sandboxes.md, "Before a creator has
   * connected"). Unset: everyone has.
   */
  privateChatOpened?: (userId: number) => boolean;
  /** The people seen writing in these chats: whom a sandbox's contacts may list. */
  sendersIn?: (chatIds: readonly number[]) => ReadonlySet<number>;
  askOwner?: (ask: {
    sessionId: string;
    label: string;
    profile: string;
    creator?: { id: number; name: string };
    text: string;
    answer: (allowed: boolean) => void;
  }) => Promise<number>;
  /**
   * Setup mode (no owner configured): sessions can't attach, send or act; the
   * switchboard only tells people their id. The text says what to configure.
   */
  setupMode?: string;
  /** The bot's delegation and widget defaults (`bot-settings`), for sessions of other OS users. */
  botSettings?: () => BotDefaults;
  /** Where uploads and downloads that travel as contents are kept (tests give a temp dir). */
  transfersDir?: string;
  /**
   * Where files handed between sessions are kept while the bot is not shared
   * (private to the switchboard's user); a shared bot keeps them next to its
   * shared socket, readable by the group.
   */
  handOffsDir?: string;
  /** More for status replies: build, uptime, Telegram activity, queues (merged in). */
  statusExtras?: () => Promise<Partial<StatusResult>>;
  /** Answers health requests. */
  health?: () => Promise<HealthReport>;
  /** Presses of the buttons under one of the bot's messages. */
  buttonPresses?: (chatId: number, messageId: number) => ButtonPress[];
  /**
   * A request carried a meter (what its session spent since its previous
   * metered request): `label` is the session's when it is the attached one,
   * `message` whether the request makes a message (not a turn's end), `source`
   * the runner and the custody plan it was spent under (docs/metering.md).
   */
  meter?: (
    sessionId: string,
    label: string | undefined,
    meter: Meter,
    message: boolean,
    trigger: UsageTrigger,
    source: MeterSource,
  ) => void;
  /** The bot's token roll-up for `usage` requests. */
  usage?: (range: UsageRange, by: UsageBy) => UsageReport;
  /** The image calls' roll-up (docs/design/model-tools.md#metering). */
  imageUsage?: (range: UsageRange, by: ImageUsageBy) => ImageUsageReport;
  /**
   * The extensions' switchboard parts, for the channel to their runner parts
   * (docs/design/runner-extensions.md#the-switchboard-part-and-its-runner-parts),
   * and the bot's name they speak as.
   */
  parts?: { bot: string; head: () => HeadSide | undefined };
  /**
   * Tells the extensions that observe what the bot sees (`sdk.observe`):
   * deliveries to sessions and messages between them. None: nobody asked.
   */
  observe?: (event: ObservedEvent) => void;
  /** The bot's extensions (docs/design/extensions.md): what they offer sessions. */
  extensions?: {
    list: () => ExtensionsResult;
    call: (tool: string, input: unknown, caller: Caller) => Promise<ExtensionAnswer>;
    command: (extension: string, line: string, caller: Caller) => Promise<string>;
    /** Whether a tool (its full name) edits settings: only for sessions holding a settings role. */
    settingsTool?: (tool: string) => boolean;
    /** Whether a tool (its full name) acts for the owner: only for the owner's own sessions. */
    ownerTool?: (tool: string) => boolean;
    /** Whether a tool (its full name) is the secretary role's: only for sessions holding it. */
    secretaryTool?: (tool: string) => boolean;
    /** Whether a tool (its full name) is for sandbox sessions too (`sandbox: true`). */
    sandboxTool?: (tool: string) => boolean;
  };
  /** Carries out an admin action; rejects with the reason when refused or failed. */
  admin?: (chatId: number | undefined, action: AdminAction) => Promise<AdminOutcome>;
  /** Who may reach the session: list, revoke, or ask the owner to grant. Throws to refuse. */
  access?: (ask: AccessAsk) => Promise<AccessOutcome>;
  /** Reads or changes the bot's inline mode. Throws when Telegram refuses. */
  inline?: (action: InlineAction, placeholder?: string) => Promise<InlineState>;
  /**
   * Reads or changes the bot's own profile; a photo comes as a path the switchboard may open
   * (an upload resolved to its copy). Throws to refuse.
   */
  botProfile?: (ask: BotProfileAsk) => Promise<BotProfileOutcome>;
  /** Bots this bot manages: list, create, rotate, access, profile. Throws to refuse. */
  bots?: (ask: BotsAsk) => Promise<BotsOutcome>;
  /** Posts a helper's welcome for a pending join (welcome-request). Throws to refuse. */
  welcomePost?: (post: {
    welcomeId: number;
    text: string;
    by: "triage" | "delegate" | "agent";
    photo?: string;
  }) => Promise<WelcomeOutcome>;
  /** Carries out the triage model's decision on a pending join request. Throws to refuse. */
  guardDecide?: (decision: {
    requestId: number;
    decision: GuardDecision;
    reason?: string;
  }) => Promise<GuardOutcome>;
  /** Mini Apps (`apps:`): runs the attached session's request. Throws to refuse, with every reason. */
  /**
   * `publisher.operator`: the session is the switchboard's own OS user's
   * (a local principal, not a sandbox's nor another user's); only then may a
   * published app name environment variables.
   */
  apps?: (action: AppsAction, publisher: { operator: boolean }) => Promise<AppsOutcome>;
  /**
   * Stickers: runs the attached session's request (as the owner); the chats it
   * reaches are checked here first. Throws to refuse, with the reason.
   */
  stickers?: (action: StickersAction) => Promise<StickersOutcome>;
  /** Records an answer to a code command's push (#165); throws with why it can't be. */
  commandAnswer?: (answer: CommandReply, by?: string) => string;
  /**
   * Runs a `pick: { route: deterministic }` role's handler (the owner's code)
   * and resolves with the holder's name it gives; rejects with why it gave none.
   */
  runPick?: (
    spec: CodeCommandSpec,
    call: { user: Invocation["user"]; pick: PickInvocation },
  ) => Promise<string>;
  /** How long a triage pick waits for its answer (tests shorten it). */
  pickTriageMs?: number;
  /** How long a spawn waits for its runner's answer (tests shorten it). */
  spawnAnswerMs?: number;
  /** Metrics and spans for requests and session events (tests may leave it out). */
  telemetry?: SwitchboardTelemetry;
  /** The metrics snapshot for `metrics` requests. */
  metrics?: () => MetricData[];
  /** Widget actions; chatId is the chat for create (default: the owner's chat). */
  widgets?: (chatId: number, action: WidgetAction) => Promise<WidgetOutcome>;
  /** The permission relay: asks the owner about a permission prompt, waits on it, closes it. */
  permission?: (
    sessionId: string,
    label: string,
    action: PermissionAction,
    /** A sandbox session's prompt, from its runner: always the owner's, nobody else answers. */
    options?: { sandbox?: boolean },
  ) => Promise<PermissionOutcome>;
  messenger: Messenger;
  /** Edits and deletes of the bot's own messages. */
  ownMessages?: OwnMessages;
  /**
   * Forwards (or copies) messages between chats the caller already checked;
   * returns the ids of the messages sent to the target chat.
   */
  forward?: (request: ForwardRequest) => Promise<number[]>;
  /**
   * Shows a draft of the session's working text in a private chat
   * (`sendMessageDraft`). Sessions may stream only with `streamDrafts` (the
   * bot's `stream-drafts`); a session's runner may always, in the owner's chat.
   */
  draft?: (request: DraftRequest) => Promise<void>;
  /** The bot's `stream-drafts`: sessions may stream drafts. */
  streamDrafts?: boolean;
  /** The owner's private chat: attachment notices go here, and sends default to it. */
  ownerChatId: number;
  /**
   * A person's access to the bot now, for the attribution of a session's work
   * (docs/design/multi-session.md#trust-between-sessions); unset: what the
   * delivered event says.
   */
  accessOf?: (userId: number) => SenderAccess;
  /**
   * The owner's-chat topic a runner session (`runner`) talks in, named after
   * it: created on first use; undefined when the owner's chat has no topics.
   */
  runnerTopic?: (name: string) => Promise<number | undefined>;
  /** Where the owner's fan-outs are kept (the store); in memory when not given. */
  fanOuts?: FanOutKeeper;
  /**
   * The group watch (docs/design/fan-out.md#the-group-watch): the groups of the
   * config's `watch: all:`, and where the owner's changes (`all_watch`) are
   * kept (the store; in memory when not given).
   */
  allWatch?: { config?: readonly number[]; keeper?: AllWatchKeeper };
  /** A group's title, as the bot last saw it (for the group watch's list). */
  groupTitle?: (chatId: number) => string | undefined;
  /**
   * The bot's runtime settings that override the config, and saving them
   * into it (`runtime-settings`; runtime-settings.ts). Unset: not offered.
   */
  /** The bot's scheduled jobs (docs/jobs.md#listing-jobs); none: no clock. */
  jobs?: () => JobsReport;
  /**
   * Makes, changes or removes a job kept in the store (docs/jobs.md#jobs-made-at-runtime);
   * returns what it did, or throws a StoreJobError saying why not. None: not offered (setup mode).
   */
  storeJobs?: (action: JobsAction, actor: JobActor) => string | undefined;
  /** The bot's own plan list (`custody.plans`); undefined: its config has none. */
  botPlans?: () => Promise<string[] | undefined>;
  /** Keeps a session's usage reading as its plan's fact (docs/design/credential-custody.md#usage-and-limits). */
  planFact?: (fact: PlanFact) => void;
  /**
   * The account the bot uses through the envoy (`envoy.account`, read when a link comes); none:
   * the bot uses none, and envoy links are refused.
   */
  envoyAccount?: () => Promise<string | undefined>;
  /**
   * A step of a login the owner started from the bot (docs/envoy.md#logging-in-from-the-bot), as
   * the account's envoy link tells it; and the link's end (a login under way through it ends).
   */
  envoyLogin?: (account: string, login: string, step: LoginStep) => void;
  envoyLinkClosed?: (account: string, why?: string) => void;
  /**
   * The envoy renamed the account the bot's config names (`from`) to `to`, or merged it into
   * `to` (docs/design/user-login.md#one-account-per-telegram-user): the config names `to` from
   * then on, written as the setup writes it, and what the bot keeps under the old name follows.
   * Rejects when the config can't be written (the envoy tells it again on its next link).
   */
  envoyRenamed?: (from: string, to: string, merged: boolean) => Promise<void>;
  /** The envoy removed the account the bot's config names: the config names none from then on. */
  envoyRemoved?: (account: string) => Promise<void>;
  /**
   * A step of the owner's backfill (docs/envoy.md#backfill), as the account's envoy link tells
   * it: answered once it is taken (a page stored), so the envoy sends the next one after. A
   * rejection is the refusal the envoy gets (the run ends there).
   */
  envoyHistory?: (account: string, run: string, step: HistoryStep) => Promise<void>;
  /** How a download of a fetched note (an `envoy-media` event) ended. */
  envoyMedia?: (
    account: string,
    request: string,
    ok: boolean,
    error?: string,
    file?: { mime?: string; fileName?: string },
  ) => void;
  /** How a spam flag's block and report (an `envoy-peer-action` event) went. */
  envoyPeerAction?: (
    account: string,
    request: string,
    results: PeerActionResult[],
    error?: string,
  ) => void;
  runtimeSettings?: {
    report(): Promise<SettingsReport>;
    save(expect: string): Promise<SettingsReport>;
  };
  /**
   * Whether the bot reads each of these groups' messages (privacy mode off, or
   * an administrator there), for the group watch: a group left out is not
   * known. Rejects when it can't be told at all.
   */
  readsGroups?: (chatIds: readonly number[]) => Promise<ReadonlyMap<number, boolean>>;
  /**
   * The watched groups the owner was told the bot can't read, kept so a
   * restart doesn't tell them again (the store); in memory when not given.
   */
  allWatchUnreadableTold?: { get(): number[]; set(chatIds: readonly number[]): void };
  /**
   * Threaded DMs per session (#225, step 3): each attached session's own
   * topic in the owner's chat, by identity, and the standing topics there.
   * Without it, the owner's chat is not split by session.
   */
  sessionTopics?: SessionTopics;
  /**
   * Renames a runner session's topic in the owner's chat (its coarse status);
   * rejects with a {@link GoneTopicError} when Telegram says the topic is gone.
   */
  renameRunnerTopic?: (threadId: number, name: string) => Promise<void>;
  /** Closes a runner session's topic in the owner's chat (a spawn the owner ended). */
  closeRunnerTopic?: (threadId: number) => Promise<void>;
  /** How long a topic status change waits before the rename (default TOPIC_STATUS_DELAY_MS). */
  topicStatusDelayMs?: number;
  /**
   * What happens to a message for a session that is away (#225): `hold` (the
   * default) or `front-desk`; a session's own setting (`offline`) wins.
   */
  offlineRule?: OfflineRule;
  /**
   * The bot's roles (`roles:`, see docs/design/roles.md): the default role and
   * the defined ones. Without it, only the built-in front desk, and generic.
   */
  roles?: RolesConfig;
  /** Reads a role instruction file (#255); defaults to reading it from disk. */
  readInstructions?: (file: string) => string;
  /**
   * How often edited role instruction files are looked for (#255), in
   * milliseconds; 0: never (tests call `refreshGuidance`). Default 30 s.
   */
  guidanceCheckMs?: number;
  /**
   * The session a private chat of someone with access (not the owner) goes
   * to, by name (`dms:`, #225); undefined: the front desk.
   */
  dmSession?: (userId: number) => RouteNames;
  /**
   * The session names the config's routes give (`session:`), for status and
   * doctor to say which no session goes by (#225).
   */
  configuredTargets?: () => string[];
  /**
   * Picks the front desk among the attached, capable sessions (#225, step 5);
   * the default takes the oldest. The candidates come least used first, those
   * out of usage limits last (step 6).
   */
  pickFrontDesk?: FrontDeskPicker;
  /** The time zone reset times are told in (tests); the machine's by default. */
  timeZone?: string;
  /** The OS user the switchboard runs as, by name (tests); `os.userInfo()` by default. */
  ownUser?: string;
  /** This host's name, as local sessions are matched in `share:` (tests); `os.hostname()` by default. */
  ownHost?: string;
  /** An OS user's group ids (tests); `id -G`, cached, by default. */
  groupsOf?: (user: string) => Promise<number[]>;
  /** The watched hashtags of the bot's config (`tags:`). */
  tagWatches?: readonly TagWatch[];
  /** The watched forum topics of the bot's config (`watch: topics:`). */
  topicWatches?: readonly TopicWatch[];
  /** Whether a forum topic is known to be closed: a session's watch on one ends. */
  topicClosed?: (chatId: number, threadId: number) => boolean;
  /** Lifecycle notices go without a sound (the bot's `quiet-notices`; default true). */
  quietNotices?: boolean;
  /** Whether the owner asked to be told of budget windows filling up (`/budget_alert`). */
  budgetAlerts?: () => boolean;
  /** The budget alerts sent, kept so a restart doesn't send them again (else in memory). */
  budgetAlertsSent?: BudgetAlertKeeper;
  /**
   * The owner's status message (#80): lifecycle notices it handles update it
   * instead of being sent as messages of their own.
   */
  statusBoard?: {
    handles: (kind: NoticeKind) => boolean;
    event: (kind: NoticeKind, text: string) => Promise<void>;
  };
  /** Whether sessions may send to a chat. */
  canSendTo: (chatId: number) => boolean;
  polling?: PollingControl;
  /** The transcription state, for status requests. */
  transcription?: () => Promise<string>;
  /** Answers `info` requests: the bot overview, or one group when `chatId` is given. */
  describe?: (chatId?: number) => Promise<InfoResult>;
  /**
   * Called when a connection asks the switchboard to shut down (`/teleclaude
   * restart`), after the reply and notices went out; without it the request
   * is refused.
   */
  onShutdown?: (requestedBy: string, reason?: string) => void;
  /** Diagnostic log; never receives message contents or secrets. */
  log?: (line: string) => void;
  /** Downloads and sends media; requests are checked for attachment and chat first. */
  media?: {
    download(request: DownloadRequest & { chatId: number }): Promise<DownloadResult>;
    /** Whether the bot's own store holds media for the message (its own chats). */
    stored?(chatId: number, messageId: number): boolean;
    send(
      request: SendMediaRequest & { chatId: number; replyTo?: number } & AttributionOption,
    ): Promise<SendOutcome>;
  };
  /** Transcribes a stored voice note (or video note), or returns its stored transcript. */
  transcribe?: (request: TranscribeRequest & { chatId: number }) => Promise<TranscribeResult>;
  /** Sends, closes and reports polls. */
  polls?: {
    create(
      spec: PollSpec,
      chatId: number,
      replyTo?: number,
      origin?: WorkAttribution,
    ): Promise<PollState>;
    close(id: string): Promise<PollState>;
    results(id: string): PollState;
    list(openOnly: boolean): PollSummary[];
  };
  /**
   * Whether the store holds a message of the chat and thread newer than
   * `messageId`, from anyone: in a private chat the default reply goes only
   * then (docs/messages.md#replies). Without it, private chats get none.
   */
  newerMessage?: (chatId: number, threadId: number | undefined, messageId: number) => boolean;
  /** Answers history requests from the message store. */
  history?: (query: HistoryLookup) => Promise<{ messages: HistoryMessage[]; truncated: boolean }>;
  /** Counts what a history request would return, unread forwards apart; marks nothing read. */
  historyCount?: (query: HistoryLookup) => { total: number; unread: number };
  /**
   * The messages between sessions (docs/design/multi-session.md#messages-between-sessions):
   * each session_send is stored, and read back by session-history. None: not stored.
   */
  sessionMessages?: {
    record(message: SessionMessageRecord): void;
    read(query: { range: HistoryRange; party?: string; with?: string }): {
      messages: StoredSessionMessage[];
      truncated: boolean;
    };
  };
  /** Keeps messages and manages known pins. */
  retention?: RetentionHandlers;
  /** Answers contacts requests from the message store. */
  contacts?: (kind: ContactsKind, limit: number) => ContactsResult;
  /** Reads the switchboard's own logs for the attached session. */
  logs?: (query: LogsQuery) => Promise<LogsResult>;
  /** The topics the bot has seen in a chat, with links. */
  topics?: (chatId: number) => TopicsResult;
  /**
   * Secretary mode (docs/design/secretary.md): `role` is the configured
   * secretary role now (none: not configured); the rest answer its requests,
   * throwing to refuse.
   */
  secretary?: {
    role(): string | undefined;
    connections(): BusinessConnectionInfo[];
    chats(): BusinessChatSummary[];
    /** A page of one chat's record (both sources), oldest first. */
    history(chatId: number, page: SecretaryHistoryPage): SecretaryResult | Promise<SecretaryResult>;
    /** The switches of the chats not listed (`secretary.default`, or the owner's runtime one). */
    defaults?(): SecretarySwitches;
    reply(chatId: number, text: string): Promise<number>;
    /**
     * Sends files into a chat on the owner's behalf, by the text reply's rules: the session's
     * (paths the switchboard reads: uploads resolved to its own copies), or copies of messages
     * of the owner's chat with the bot; the caption in its format. None: no media replies.
     */
    replyMedia?(
      chatId: number,
      media: {
        files?: { path: string; kind?: OutgoingFile["kind"] }[];
        copy?: number[];
        caption?: string;
        format?: TextFormat;
      },
    ): Promise<SecretaryResult>;
    /**
     * Transcribes a recorded voice or video note (live or backfilled) with the bot's
     * transcriber, storing the transcript in the record; the stored one when there is one.
     */
    transcribe?(chatId: number, messageId: number, retry: boolean): Promise<SecretaryResult>;
    /**
     * Downloads the file of a message of the owner's recorded chats (live by the Bot API,
     * backfilled through the envoy) into the request's directory, as the general download does;
     * throws to refuse (not recorded, excluded, no file).
     */
    download?(request: DownloadRequest & { chatId: number }): Promise<DownloadResult>;
    /** Changes a chat's switches at runtime (kept in the store over the config). */
    set(chat: string, change: { route?: boolean; reply?: boolean }): SecretaryResult;
    /**
     * Shows the owner a reply draft they asked for (Compose reply); throws when no request for
     * the chat is open. None: this switchboard takes no drafts.
     */
    draft?(chatId: number, text: string): Promise<SecretaryResult>;
  };
  /** The bot's reactions, and which messages' reactions the session hears about. */
  reactions?: {
    /** `reaction`: an emoji, a custom emoji as `custom:<id>`, or `undefined` to clear. */
    react(chatId: number, messageId: number, reaction: string | undefined): Promise<void>;
    subscribe(chatId: number, messageId?: number): void;
    unsubscribe(chatId: number, messageId?: number): number;
  };
  /**
   * The chat status ("typing…", "sending a photo…") the session asks for. It
   * shares the switchboard's own "typing…": one status per chat and thread, the
   * latest wins, and the bot's next message there ends it.
   */
  chatActions?: {
    start(chatId: number, threadId: number | undefined, action: ChatAction, ms: number): void;
    stop(chatId: number, threadId: number | undefined): void;
  };
  /**
   * Tells the owner what another bot's switchboard can't (`bot-alert`: Telegram's flood
   * control mutes that bot); none: this switchboard passes on no other bot's alerts.
   */
  botAlert?: (alert: { bot: string; until: number; detail: string }) => Promise<void>;
  /** The timers sessions set (docs/timers.md); none: this switchboard keeps no timers. */
  timers?: Timers;
  /**
   * One-shot links (docs/one-shot-links.md): mints and sends one for a
   * session, by its identity; none: the bot has no apps public URL.
   */
  oneShotLinks?: {
    mint(spec: OneShotLinkSpec, identity: string | undefined): Promise<OneShotLinkOutcome>;
  };
  /** Unpins a message (an action timer's `unpin`); none: this switchboard can't. */
  unpinMessage?: (chatId: number, messageId: number) => Promise<void>;
  /**
   * Runs the program that set a timer again, with the timer (kind timer;
   * docs/timers.md#timers-in-code); `refused`: why its route was refused.
   */
  runCodeTimer?: (timer: TimerRecord, fire: TimerFire, refused?: string) => Promise<void>;
  /**
   * Sends a request-users keyboard (Telegram's user picker) to a private chat
   * for a session; the answer comes back through {@link SwitchboardServer.usersShared}.
   */
  requestUsers?: (request: {
    sessionId: string;
    chatId: number;
    threadId: number | undefined;
    spec: UsersRequestSpec;
  }) => Promise<{ requestId: number; messageId: number }>;
  /** Called when the attached session's project commands change (on attach, detach, update). */
  onCommandsChange?: (commands: Record<string, CommandConfig>) => void;
  /**
   * Called when whether a linked runner takes the harness commands changes
   * (the owner's chat's menu lists them only then), or the runner sessions'
   * own `h_` commands do (`runner-commands`: every such runner's, in the order
   * they linked, each name once).
   */
  onRunnerCommandsChange?: (offered: boolean, session: readonly RunnerCommand[]) => void;
  /**
   * Deletes the owner's message in their private chat (in a topic, when
   * `threadId`) from Telegram and blanks its text in the store: it held a
   * secret (`runner-redact`). Resolves false when it isn't such a message.
   */
  redactOwnerMessage?: (messageId: number, threadId: number | undefined) => Promise<boolean>;
  /**
   * Queued messages (#214): marks and buttons for the messages a session
   * holds while in a turn, and the check before it gives them to the model.
   * Holders are {@link queueHolder}'s.
   */
  queueMarks?: {
    hold(holder: string, refs: readonly QueuedMessageRef[]): Promise<void>;
    release(holder: string, refs: readonly QueuedMessageRef[]): Promise<QueuedMessageRef[]>;
  };
  /**
   * Called when the front desk (the oldest attached session) changes: its
   * label and session id, or undefined when none is attached.
   */
  onAttachedChange?: (label: string | undefined, sessionId: string | undefined) => void;
  /** Called when the set of attached sessions changes: their session ids, oldest first. */
  onSessionsChange?: (sessionIds: string[]) => void;
  /**
   * Called when the number of messages kept for a role changes (#261,
   * answer 3): the front desk's or another role's, kept while none of its
   * holders is available. The owner's action message shows the count.
   */
  onKept?: (role: string, count: number) => void;
  /**
   * Records attachments and how each ended (the store's sessions), so a session
   * whose connection dropped can resume after it restarts; resumes are refused
   * without it.
   */
  sessions?: SessionRecorder;
}

/** Where the server records attachments (see src/switchboard/session-store.ts). */
export interface SessionRecorder {
  /** The identity a harness attaches under: the one it presented, its session's, or a new one. */
  resolveIdentity(
    sessionId: string,
    claim: IdentityClaim,
  ): { identity: { id: string; name: string }; fresh: boolean };
  /** The identity a harness would attach under, if known (the presented one, else its session's). */
  knownIdentity(sessionId: string, presented?: string): { id: string; name: string } | undefined;
  /** Drops an identity and what it holds; false when it was unknown. */
  forgetIdentity(id: string): boolean;
  /** What a stored identity says about its session (for the sessions list). */
  identity?(
    id: string,
  ):
    | (IdentityDetails & { name?: string; named?: true; namedAt?: number; lastSeenAt?: number })
    | undefined;
  /** Names an identity on purpose (#231); false when it is unknown. */
  renameIdentity?(id: string, name: string): boolean;
  /** The stored identities going by a name (case-insensitive), most recently seen first. */
  identitiesNamed?(name: string): { id: string; name: string }[];
  /** Holds a message (JSON) for the detached session under an identity (#225). */
  hold?(identity: string, message: string): void;
  /** The messages held for an identity, oldest first; they are no longer held. */
  takeHeld?(identity: string): string[];
  /** The items held for an identity, oldest first, with their row ids; they stay held. */
  heldItems?(identity: string): { id: number; message: string }[];
  /** Rewrites a held item in place; whether it was there. */
  replaceHeld?(id: number, message: string): boolean;
  attached(
    sessionId: string,
    label: string,
    identity: string | undefined,
    takenOverFrom?: string,
  ): void;
  ended(sessionId: string, end: SessionEnd): void;
  resumable(sessionId: string, identity?: string): boolean;
  /** Records an identity's runtime settings (JSON), kept until it detaches on purpose. */
  saveSettings(identity: string, settings: string): void;
  /**
   * Records what the session under an identity made (`chat:message`, `poll:<id>`), for
   * routing; `repliesTo`: the identity of the session it was working for, where replies go.
   */
  noteMade?(identity: string, keys: readonly string[], at?: number, repliesTo?: string): void;
  /** The identity that made a message or poll, if recorded. */
  madeBy?(key: string): string | undefined;
  /** The identity a reply to a message goes to: the one it was made for, else its maker. */
  repliesTo?(key: string): string | undefined;
  /** Records whom a spawn is for, by its id (docs/design/multi-session.md#trust-between-sessions). */
  noteSpawn?(spawn: string, attribution: WorkAttribution): void;
  /** Whom a spawn is for, and the identity of the session it started once known. */
  spawnWork?(spawn: string): { attribution: WorkAttribution; identity?: string } | undefined;
  /** The identity of the session a spawn started, the first time one presents its id. */
  claimSpawn?(spawn: string, identity: string): void;
  /** Drops spawns' records. */
  forgetSpawns?(spawns: readonly string[]): void;
  settings(identity: string): string | undefined;
  /** The identity the owner last made the front desk (`/frontdesk`), while that choice stands. */
  frontDeskChoice?(): string | undefined;
  /** Records the owner's `/frontdesk` choice, replacing any earlier one. */
  setFrontDeskChoice?(identity: string): void;
  /** Forgets the owner's `/frontdesk` choice if it is this identity. */
  clearFrontDeskChoice?(identity: string): void;
  /** The roles stored for an identity (none: generic), and whether a person's command set them. */
  roles?(identity: string): StoredRoles | undefined;
  /** Stores an identity's roles; undefined forgets them. */
  setRoles?(identity: string, roles: readonly string[] | undefined, byCommand: boolean): void;
  /** Stores an identity's latest facts (docs/design/session-metadata.md), replacing the last. */
  setFacts?(identity: string, facts: SessionFacts, at: number): void;
  /** An identity's latest stored facts, if any. */
  facts?(identity: string): SessionFacts | undefined;
  /** The role conditions the owner was warned an identity doesn't meet (their keys). */
  roleWarnings?(identity: string): string[];
  /** Replaces the role conditions the owner was warned an identity doesn't meet. */
  setRoleWarnings?(identity: string, warnings: readonly string[]): void;
  /** Every identity with roles stored. */
  everyRoles?(): { id: string; stored: StoredRoles }[];
  /** The identity the owner chose to lead a `one-active` role (`/role lead`), if any. */
  roleLead?(role: string): string | undefined;
  /** Records the owner's lead choice for a role. */
  setRoleLead?(role: string, identity: string): void;
  /** Forgets the lead choice for a role if it is this identity. */
  clearRoleLead?(role: string, identity: string): void;
  /** Whether some attached session ever held a role (#261, answer 3). */
  roleEverHeld?(role: string): boolean;
  /** Records that an attached session holds a role. */
  markRoleHeld?(role: string): void;
  /** How many messages are held for an identity (or a role's key). */
  heldCount?(identity: string): number;
}

/**
 * The owner's chat split by session (#225, step 3; see src/switchboard/dm-topics.ts):
 * each session's own topic, by identity, and the standing General and Status topics.
 */
export interface SessionTopics {
  /** Turns the bot's private-chat topics on, if they are off; whether they are on. */
  enable(): Promise<boolean>;
  /**
   * An identity's own topic, made (named `name`) when it has none; with
   * `adoptNamed`, a runner session's topic of that name becomes it.
   * Undefined when the owner's chat has no topics.
   */
  ensure(identity: string, name: string, adoptNamed?: boolean): Promise<number | undefined>;
  /** An identity's own topic, if it has one, without creating anything. */
  known(identity: string): number | undefined;
  /** The identity whose own topic a thread of the owner's chat is. */
  identityOf(threadId: number): string | undefined;
  /** The Status topic, made when missing; undefined when the owner's chat has no topics. */
  status(): Promise<number | undefined>;
  /** Makes a thread (a runner session's) an identity's own topic. */
  adopt(identity: string, threadId: number): void;
  /** The topic made by this name (`runnerTopic`), if there is one, without creating anything. */
  named?(name: string): number | undefined;
  /** Forgets a thread as a topic by name: a later `runnerTopic` of that name makes a new one. */
  forgetNamed?(threadId: number): void;
  /**
   * An identity's own topic that Telegram says is gone (the owner deleted it):
   * made again, named after the session; undefined when it could not be.
   */
  recreate?(identity: string): Promise<number | undefined>;
  /**
   * Whether a session other than this identity has its own topic in the
   * owner's chat: several sessions were attached at some time.
   */
  othersKnown?(identity: string): boolean;
}

/** What `/role add|remove` did (see {@link SwitchboardServer.changeRoles}). */
export type RoleChange =
  | { status: "not-attached"; name: string }
  | { status: "generic"; name: string }
  | { status: "undefined"; name: string; role: string; defined: string[] }
  | { status: "sandbox"; name: string; held: string[] }
  | { status: "already" | "not-held" | "changed" | "default"; name: string; held: string[] };

/** What `/frontdesk` did (see {@link SwitchboardServer.makeFrontDesk}). */
export type FrontDeskChoice =
  | { status: "not-attached"; name: string }
  | { status: "already"; name: string; limited?: FrontDeskLimit; roleAdded?: true }
  | {
      status: "moved";
      name: string;
      sessionId: string;
      /** The session did not hold the front-desk role: it was given it. */
      roleAdded?: true;
      previous?: { sessionId: string; name: string; watches: number };
      limited?: FrontDeskLimit;
    };

/**
 * The chosen session is out of its usage limits (#225, step 6): it holds the
 * role all the same, and messages for the front desk are held until it has
 * headroom (or a failover moves the role on).
 */
export interface FrontDeskLimit {
  /** When the limit lifts, ms since epoch, if the session said. */
  resetsAt?: number;
  /** " until 14:05", or empty when the reset time is unknown. */
  until: string;
}

/**
 * What `/frontdesk`'s reply adds when the chosen session is out of its usage
 * limits: it takes the role all the same, and messages wait until the limit lifts.
 */
export function frontDeskLimitWarning(name: string, limited: FrontDeskLimit | undefined): string {
  if (limited === undefined) {
    return "";
  }
  return limited.until === ""
    ? ` ⚠️ ${name} is out of its usage limits (reset time unknown): messages for the front desk are held until it has headroom again.`
    : ` ⚠️ ${name} is out of its usage limits${limited.until}: messages for the front desk are held until then.`;
}

/** The reply to the owner's first message in a detached session's topic. */
export function offlineReply(name: string): string {
  return `${name} is offline. Your message is held and reaches it when it attaches again.`;
}

/** Messages held in memory per identity, when there is no store. */
const MAX_HELD_IN_MEMORY = 100;
/** Unanswered messages a front desk got as the role, kept per session to move on (#225, step 5). */
const ROLE_QUEUE_MAX = 50;
/** How long an unanswered message for the front desk still moves to the next one. */
export const ROLE_QUEUE_MAX_AGE_MS = 30 * 60_000;
/** Messages routed to a session that its triage may still hand to a role, kept per session. */
const MAX_HANDOFFABLE = 200;
/**
 * How long a message routed to a session may still be handed to a role: a
 * hand-off is decided as the message arrives, so this only covers the
 * triage model's latency (and a look at the recent conversation).
 */
export const HANDOFF_WINDOW_MS = 60_000;

/** Notices about sessions coming and going: in the owner's Status topic, when there is one. */
const LIFECYCLE_NOTICES: ReadonlySet<NoticeKind> = new Set([
  "attached",
  "reattached",
  "detached",
  "disconnected",
  "front-desk",
]);

/** Reply when nobody can receive a forwarded message. */
export const NO_SESSION_REPLY = "No Claude session is attached to this bot.";

/** Runner drafts with a Stop button remembered for routing a press. */
const MAX_RUNNER_DRAFTS = 64;
/** Runner messages with buttons remembered for routing a press. */
const MAX_RUNNER_BUTTONS = 256;
/** Messages, polls and the like remembered with the session that made them (origin routing). */
const MAX_CREATED = 1024;
/** The sessions whose current work is remembered (see #work); the oldest go first. */
const MAX_WORK = 1024;
/** Events every attached session hears of, not only the front desk. */
const BROADCAST_EVENTS: ReadonlySet<SessionEvent["type"]> = new Set([
  "polling-stopped",
  "polling-resumed",
  "degraded",
]);

/** The origin-routing key of an app a session published. */
/** Whether a held item (its stored JSON) is a watch's event that no sandbox session may get. */
function keepsOffSandbox(text: string): boolean {
  try {
    const item = JSON.parse(text) as { heldEvent?: RoutedEvent };
    return item.heldEvent?.type === "watch-event" && item.heldEvent.watch.noSandbox === true;
  } catch {
    return false;
  }
}

function appKey(appId: string): string {
  return `app:${appId}`;
}

/** The origin-routing key of a session's request-users keyboard. */
export function usersRequestKey(chatId: number, requestId: number): string {
  return `users:${chatId}:${requestId}`;
}

/** The origin-routing key of a message the bot sent. */
/** A t.me link to a message in a supergroup or channel; none elsewhere (private chats, basic groups). */
function messageLink(chatId: number, messageId: number | undefined): string | undefined {
  const id = String(-chatId);
  return messageId !== undefined && chatId < 0 && id.startsWith("100") && id.length > 3
    ? `https://t.me/c/${id.slice(3)}/${messageId}`
    : undefined;
}

function createdKey(chatId: number, messageId: number): string {
  return `${chatId}:${messageId}`;
}

/**
 * A runner session's coarse status, shown before its topic's name. Every
 * rename posts a service message in the chat, so there are only these, and a
 * change waits a moment (a reconnect or a quick answer renames nothing).
 */
export type TopicStatus = RunnerStatus | "offline";
export const TOPIC_STATUS_MARKS: Readonly<Record<TopicStatus, string>> = {
  online: "🟢",
  waiting: "⏳",
  offline: "🔴",
};
export const TOPIC_STATUS_DELAY_MS = 5_000;

/** Telegram refused to rename a topic of the owner's chat because the topic is gone (deleted). */
export class GoneTopicError extends Error {
  constructor(readonly threadId: number) {
    super(`topic ${threadId} of the owner's chat is gone`);
    this.name = "GoneTopicError";
  }
}
/** The longest topic name Telegram takes. */
const TOPIC_NAME_LIMIT = 128;

/**
 * A topic's name with its status mark after it, within Telegram's limit. The
 * mark goes last: a private chat's client draws a topic's icon from the first
 * emoji of its name, so a leading mark would show twice (#225).
 */
export function statusTopicName(status: TopicStatus, name: string): string {
  const mark = ` ${TOPIC_STATUS_MARKS[status]}`;
  const room = TOPIC_NAME_LIMIT - Array.from(mark).length;
  const chars = Array.from(name);
  return `${chars.length <= room ? name : chars.slice(0, room).join("")}${mark}`;
}

interface TopicStatusState {
  name: string;
  wanted: TopicStatus;
  /** The topic's title now (name and mark), as far as the switchboard knows. */
  shown?: string;
  timer?: NodeJS.Timeout | undefined;
}

/**
 * The switchboard's IPC endpoint: accepts bridge and ctl connections on a Unix
 * socket, applies their requests to the attachment registry and delivers the
 * resulting events. Telegram stays outside: forwarded messages come in through
 * {@link deliverMessage} and go out through the {@link Messenger}.
 */
/**
 * Who is on a connection (#225, step 12): the private socket's are the
 * switchboard's own user's; the shared socket's first prove their OS user.
 */
type Principal =
  | { kind: "local" }
  | { kind: "pending"; nonce?: string; issuedAt?: number }
  /**
   * Another OS user's: proven on the shared socket, or declared by a session
   * on another host through `teleclaude relay` (step 13): then `host` is its
   * host and `via` the account the relay runs as here.
   */
  | { kind: "shared"; uid: number; user: string; host?: string; via?: string }
  /**
   * `teleclaude relay` for a session on another host, proven as `via` but not
   * in `share.users` itself: it may only name its session's user next.
   */
  | { kind: "relay"; uid: number; via: string }
  /**
   * A sandbox link (docs/design/sandboxes.md): known by the profile socket it
   * connected to (or `teleclaude relay --sandbox` over SSH, which connects
   * there), never by what it claims.
   */
  | { kind: "sandbox"; profile: string };

/** The OS user another user's session proved, for its default name (`name@user`). */
/** A host's short name, as session names carry it: `zmijs-m4-max` for `zmijs-m4-max.local`. */
function shortHostName(host: string): string {
  return host.split(".")[0] || host;
}

/** Why a session could not be renamed. */
type RenameRefusal = "bad-request" | "name-taken" | "rename-failed" | "not-attached";

/** What renaming a session did (see {@link SwitchboardServer.renameSession}). */
export type RenameResult =
  | { ok: true; name: string; previous?: string }
  | { ok: false; code: RenameRefusal; reason: string };

/** How a shared socket checks its folder and its peers (tests replace them). */
export interface ShareDeps {
  groupId?: (name: string) => Promise<number | undefined>;
  /** A group's name by id, for naming the folder's group in a refusal. */
  groupName?: (gid: number) => Promise<string | undefined>;
  dirFacts?: (dir: string) => Promise<ShareDirFacts | undefined>;
  readProof?: (socket: string, nonce: string) => Promise<number>;
  userName?: (uid: number) => Promise<string | undefined>;
  /** The switchboard's own uid (default process.getuid()). */
  uid?: number;
  now?: () => number;
}

/** How often the switchboard tries again to open a shared socket it couldn't open. */
export const SHARE_RETRY_MS = 60_000;

/** A configured shared socket that is not open yet (see {@link SwitchboardServer.startShared}). */
interface ShareWanted {
  config: ShareConfig;
  /** Why the last try failed. */
  error?: string | undefined;
  /** The next try. */
  timer?: NodeJS.Timeout | undefined;
}

/** The OS user the switchboard runs as, by name; undefined when it can't be told. */
function ownUserName(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}

/**
 * Requests sessions of other OS users may not make, unless the user is
 * trusted (`share.trusted`): they act for the owner on the bot or the switchboard
 * itself, or read what only the owner should.
 */
const OWNER_ONLY_REQUESTS: ReadonlySet<string> = new Set([
  "shutdown",
  "reload-config",
  "resume-polling",
  "admin",
  "access",
  "bots",
  "logs",
  "guard-decide",
  "welcome-post",
  "inline",
  "bot-profile",
  "handoff",
  "all-watch",
  "runtime-settings",
  "runner-restart",
]);

/**
 * The plugin's tools a sandbox link can't use (docs/design/sandboxes.md):
 * refused to its sessions' models, so they aren't tempted. The switchboard
 * refuses the requests behind them either way.
 */
const SANDBOX_DENIED_TOOLS = [
  "access",
  "all_watch",
  "app_discard",
  "app_link",
  "app_push",
  "apps",
  "bots",
  "bot_profile",
  "command_answer",
  "info",
  "inline",
  "logs",
  "manage_group",
  "manage_members",
  "manage_topics",
  "restart",
  "runner_restart",
  "secret_link",
  "spawn",
  "sticker_create",
  "sticker_pack",
  "tag_watch",
  "upload_link",
  "usage",
  "welcome_post",
  "widget_answer",
  "widget_create",
  "widget_handler",
  "widget_update",
  "widgets",
  "github_app_create",
  "github_token_link",
  "github_app_use",
  "github_post_approve",
].map((tool) => `mcp__teleclaude__${tool}`);

/**
 * Teleclaude's own tools that only the owner's own sessions see and use (never a sandbox's, nor
 * an untrusted OS user's): listed with the extensions' tools (`extensions`), so the MCP server
 * offers them to those sessions alone.
 */
const OWNER_TOOLS: readonly string[] = ["runner_restart"];

/** What a creator is told once when their sandbox session is away. */
export const SANDBOX_OFFLINE_REPLY =
  "Your sandbox session is offline right now. Your messages are kept for it and reach it when it is back.";

/** Whose a sandbox link's sessions are (`#sessionOwners`). */
function sandboxOwner(profile: string): string {
  return `sandbox:${profile}`;
}

/**
 * The user a sandbox session's identity is recorded for: its profile and
 * creator, so an identity never moves to another sandbox or creator, and
 * never to or from the owner's own sessions.
 */
function sandboxUser(profile: string, creator: number | undefined): string {
  return creator === undefined ? `sandbox:${profile}` : `sandbox:${profile}:${creator}`;
}

/** The profile of a sandbox identity's recorded user; undefined for anyone else's. */
function profileOfSandboxUser(user: string): string | undefined {
  const match = /^sandbox:([a-z][a-z0-9-]*)(?::\d+)?$/.exec(user);
  return match?.[1];
}

/** Where a creator's DM is held while their sandbox session is away. */
function sandboxHeldKey(profile: string, creator: number | undefined): string {
  return creator === undefined ? `sandbox:${profile}` : `sandbox:${profile}:${creator}`;
}

/** What the switchboard saw of a sandbox session (`#sandboxActivity`). */
interface SandboxActivity {
  model?: string;
  /** A model the runner stopped it for (cleared by a later report of a model). */
  refusedModel?: string;
  lastInAt?: number;
  lastOutAt?: number;
  lastTurnAt?: number;
  restarts: number;
}

/** The requests that post for a sandbox session: its last message out, for the health view. */
const SANDBOX_POSTS: ReadonlySet<string> = new Set([
  "send",
  "send-media",
  "edit",
  "forward",
  "poll-create",
  "react",
  "session-send",
]);

/** A stored session message as session-history returns it: what it was sent to, in words. */
function sessionHistoryMessage(message: StoredSessionMessage): SessionHistoryMessage {
  const target = message.target;
  return {
    id: message.id,
    at: message.at,
    from: message.from,
    to: message.to,
    target:
      target.kind === "session"
        ? target.name
        : target.kind === "roles"
          ? `role:${target.roles.join(",")}`
          : target.kind === "sessions"
            ? target.names.join(", ")
            : `answer to ${target.multicast}`,
    ...(message.multicast !== undefined && { multicast: message.multicast }),
    ...(message.replyTo !== undefined && { replyTo: message.replyTo }),
    text: message.text,
    ...(message.files !== undefined && { files: message.files }),
    ...(message.concerns !== undefined && { concerns: message.concerns }),
    ...(message.attribution !== undefined && { attribution: message.attribution }),
    ...(message.trigger !== undefined && { trigger: message.trigger }),
  };
}

/** A sandbox runner's claim in words: the profile, and the creator it claimed alone. */
function claimLabel(claim: { profile: string; creator?: number }): string {
  return claim.creator === undefined
    ? claim.profile
    : `${claim.profile} (creator ${claim.creator})`;
}

/** What a sandbox link may ask before it registered a session (its connection's own business). */
const SANDBOX_BEFORE_REGISTER: ReadonlySet<string> = new Set([
  "register",
  // The profile's runner: it runs sessions, and is none itself.
  "sandbox-runner",
  "upload",
  "fetch",
  "bot-settings",
  "meter",
  "status",
  "health",
]);

/** Why a sandbox request may not name the files it names: a sandbox names none. */
function sandboxPathProblem(request: Request): string | undefined {
  const named =
    (request.type === "send-media" && request.files.some((file) => file.path !== undefined)) ||
    (request.type === "secretary" &&
      (request.files ?? []).some((file) => file.path !== undefined)) ||
    (request.type === "session-send" && (request.files ?? []).some((file) => "path" in file)) ||
    (request.type === "bot-profile" && request.photo?.path !== undefined) ||
    (request.type === "apps" &&
      request.action.kind === "publish" &&
      !isContentsPublish(request.action));
  return named
    ? "a sandbox session names no files on the switchboard's host: they travel as contents (upload them first; an app's folder goes as contents too)"
    : undefined;
}

/**
 * Unpacks an app sent as contents into `parent`, a private folder of the
 * switchboard's: a folder of the app's name, each file copied from its upload
 * (an empty file where it has none). Returns the app's folder.
 */
export async function unpackAppContents(
  contents: AppContents,
  parent: string,
  uploaded: (upload: string) => string,
): Promise<string> {
  const root = path.join(parent, contents.name);
  await mkdir(root, { mode: 0o700 });
  for (const file of contents.files) {
    const target = path.join(root, ...file.path.split("/"));
    // The parser refused absolute paths and `..`; checked again where it is written.
    if (!target.startsWith(`${root}${path.sep}`)) {
      throw new Error(`${file.path} is outside the app's folder`);
    }
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    if (file.upload === undefined) {
      await writeFile(target, "", { mode: 0o600, flag: "wx" });
    } else {
      await copyFile(uploaded(file.upload), target, fsConstants.COPYFILE_EXCL);
    }
  }
  return root;
}

/** A runner session a spawn can go to: its runner's link, topic and identity. */
interface SpawnRunner {
  hosted: string;
  connection: ConnectionId;
  threadId?: number;
  name: string;
  spawnDefault?: SpawnLifetime;
  spawnProtocol?: number;
  extensions?: readonly RunnerExtensionInfo[];
  models?: readonly ProviderModels[];
  identity: string | undefined;
}

/** How long a collection is kept, and the most kept at once (the oldest go first). */
const COLLECTION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_COLLECTIONS = 1000;

/**
 * A collection whose combined reply goes to a chat: where the message came
 * from, and the messages posted so far (edited in place as answers come).
 */
interface ChatCollection {
  collection: Collection;
  chatId: number;
  threadId?: number;
  /** The message it answers: the owner's `@all`, or the role's message. */
  replyTo?: number;
  /** The messages posted, each with what it shows (only what changed is edited). */
  posted: { messageId: number; text: string }[];
  /** Posts and edits, one at a time. */
  chain: Promise<void>;
  at: number;
}

/**
 * A claim between a `one` role's holders (docs/design/fan-out.md, Response
 * policies), by the fan-out's or multicast's id, with the timer that
 * releases it when the owner set an expiry.
 */
interface KeptClaim {
  claim: Claim;
  timer?: NodeJS.Timeout | undefined;
  at: number;
}

/** A collection of a multicast's answers, for its sender. */
interface MulticastCollection {
  collection: Collection;
  multicastId: string;
  to: { sessionId: string; identity?: string; name: string };
  /** When its answers are due (ms since epoch): then it is finished. */
  deadline?: number;
  timer?: NodeJS.Timeout | undefined;
  /** The answers' files, each answer's copied into a hand-off when it came. */
  handOffs: { sessionId: string; handOff: string }[];
  /** Its combined answer went: later answers go on their own. */
  finished: boolean;
  at: number;
}

export class SwitchboardServer {
  readonly #attachments: Attachments;
  readonly #connections = new Map<ConnectionId, Socket>();
  /** Who is on each connection (#225, step 12); absent means the switchboard's own user. */
  readonly #principals = new Map<ConnectionId, Principal>();
  /**
   * Whose each registered session is: `local`, or `user:<name>` for another
   * OS user's; a session of one user can't be named by another's requests.
   */
  readonly #sessionOwners = new Map<string, string>();
  /**
   * The sandbox sessions (docs/design/sandboxes.md), by harness session id:
   * their profile and creator, fixed by their first attach.
   */
  readonly #sandboxSessions = new Map<string, { profile: string; creator?: number }>();
  /**
   * The harness sessions sandbox profiles' runners named (`sandbox-runner`
   * `session`), by id: their profile and creator. A sandbox session attaches
   * only once named, and as the creator named.
   */
  readonly #sandboxNamed = new Map<string, { profile: string; creator?: number }>();
  /**
   * Registered sandbox sessions whose attach was refused because their profile's
   * runner had not named them yet, by id: the profile. Once the runner names
   * one, it is told to attach again (`attach-again`).
   */
  readonly #sandboxAwaitingName = new Map<string, string>();
  /**
   * The sandbox profiles' runners, by connection, while it lives: the profile it
   * claimed, and the creator when it claimed only that creator's sessions.
   */
  readonly #sandboxRunners = new Map<ConnectionId, { profile: string; creator?: number }>();
  /**
   * What the switchboard saw of each sandbox session, by its slot
   * (`sandboxHeldKey`): for the owner's health view.
   */
  readonly #sandboxActivity = new Map<string, SandboxActivity>();
  /**
   * The bot's creators and sandbox profiles after a config reload (the same
   * profiles and sockets; what they allow is read per request).
   */
  setSandboxes(sandboxes: SandboxesConfig): void {
    this.#options = { ...this.#options, sandboxes };
    this.#armGuidanceTimer();
    void this.#resyncRoles();
    // A profile's owner-terminal may have changed: its sessions' topics in the owner's DM follow now.
    this.#syncTopics();
    // A profile's brief: may have changed: its runner's sessions follow now.
    this.#resyncBriefs();
  }

  /**
   * The bot's roles after a config reload that changed only what can change
   * live (a role's `github-app` or `settings`, roles added): sessions get
   * their guidance again, and sandbox sessions the roles the config gives them.
   */
  setRoles(roles: RolesConfig): void {
    this.#options = { ...this.#options, roles };
    this.#armGuidanceTimer();
    void this.#resyncRoles();
  }

  /**
   * After a reload: each attached sandbox session whose roles (by the config)
   * changed is told its new ones, and every session with guidance sent gets it
   * again where it changed.
   */
  async #resyncRoles(): Promise<void> {
    for (const session of this.#attachments.attachedAll()) {
      const held = this.#sandboxHeld(session.sessionId);
      if (held === undefined) {
        continue;
      }
      const before = this.#roles.get(session.sessionId) ?? [];
      if (JSON.stringify(before) === JSON.stringify(held)) {
        continue;
      }
      this.#roles.set(session.sessionId, held);
      this.#write(session.connection, {
        type: "event",
        event: {
          type: "roles",
          roles: held,
          held,
          guidance: this.#guidance(session.sessionId),
          by: "config",
        },
      });
      await this.#apply(
        this.#attachments.setCapable(session.sessionId, held.includes(FRONT_DESK_ROLE)),
      );
      this.#checkCommands();
    }
    this.refreshGuidance();
  }

  /** The sandbox profiles' sockets, while listening. */
  readonly #sandboxServers = new Map<string, { server: Server; socket: string }>();
  /** The shared socket, when the bot shares its switchboard. */
  #shared: { server: Server; config: ShareConfig; deps: ShareDeps; gid: number } | undefined;
  /**
   * The configured shared socket while it is not open: why the last try
   * failed, and the retry timer (see {@link startShared}).
   */
  #shareWanted: ShareWanted | undefined;
  readonly #transfers: Transfers;
  /** Files handed between sessions with a session-send (see hand-offs.ts). */
  readonly #handOffs: HandOffs;
  readonly #handOffSweep: NodeJS.Timeout;
  /** An OS user's group ids, for the paths their sessions name (cached). */
  readonly #groupsOf: (user: string) => Promise<number[]>;
  /** The outcome of the request being handled, for metrics (ok, or the error code). */
  readonly #requestContext = new AsyncLocalStorage<{ outcome: string }>();
  /** The harness session whose request is being handled. */
  readonly #requester = new AsyncLocalStorage<string>();
  /** How each registered session handles messages, when it delegates them. */
  readonly #delegations = new Map<string, Delegation>();
  /** Each registered session's changes to the watched hashtags. */
  readonly #tagOverrides = new Map<string, TagOverride[]>();
  /** The forum topics each registered session watches (`topic_watch`). */
  readonly #topicWatches = new Map<string, TopicWatch[]>();
  /** The Telegram commands each registered session's project adds. */
  readonly #commands = new Map<string, Record<string, CommandConfig>>();
  /** The identity each attached harness session is attached under (#225), by harness session id. */
  readonly #identities = new Map<string, { id: string; name: string }>();
  /** Each session's model as its plugin last reported it, for attribution (docs/design/fan-out.md). */
  readonly #models = new Map<string, string>();
  /**
   * The facts each session reported on its last attach, with when
   * (docs/design/session-metadata.md), by harness session id.
   */
  readonly #reportedFacts = new Map<string, SessionFacts>();
  /**
   * What each attached session's plugin reported it can do on its last
   * attach (`features`; `hand-offs`), by harness session id. None: a plugin
   * from before features.
   */
  readonly #features = new Map<string, ReadonlySet<string>>();
  /**
   * The role `require:` conditions each session was last found not to meet, by its identity
   * (else its harness session id), when no store keeps them (tests, or a session without an
   * identity): the owner is told of each once, and again only after it was met in between.
   */
  readonly #fitWarned = new Map<string, Set<string>>();
  /** The periodic facts each registered session's bridge last measured, by harness session id. */
  readonly #periodicFacts = new Map<string, PeriodicFacts>();
  /** Made on first use, over the store's record of the alerts sent (`budgetAlertsSent`). */
  #budgetAlerts: BudgetAlerts | undefined;
  /**
   * Where each session was handed a message it has not posted in since
   * (`<chat>:<thread>`): a post there answers it (attribution's `reply`).
   */
  readonly #deliveredTo = new Map<string, Set<string>>();
  /**
   * Messages routed to each session that its triage may still hand to a role
   * (`handoff-message`, `delegation.triage.handoff`): not answered in their
   * chat yet. By session id, then `<chat>:<message id>`; bounded, oldest first.
   */
  readonly #handoffable = new Map<string, Map<string, { message: IncomingMessage; at: number }>>();
  /**
   * Hand-offs to an unavailable role whose `unavailable:` has no `answer`:
   * the session's triage writes the refusal and sends it (`handoff-refusal`),
   * once. By `<session id>:<chat>:<message id>`. When triage fails, or sends
   * nothing within {@link HANDOFF_WINDOW_MS} (the timer), the message goes to
   * the front desk.
   */
  readonly #pendingRefusals = new Map<
    string,
    { message: IncomingMessage; role: string; at: number; timer: ReturnType<typeof setTimeout> }
  >();
  /**
   * Which session each message (`chat:message`) was handed to, newest last,
   * bounded: a queued message's holder must be the session that got it (#214).
   */
  readonly #handedTo = new Map<string, string>();
  /**
   * The latest message handed to each session in each place (`<chat>:<thread>`),
   * for the default reply (docs/messages.md#replies): its id (none when it was
   * ephemeral), when it came, and whether the session posted there since.
   */
  readonly #latestDelivered = new Map<
    string,
    Map<string, { messageId: number | undefined; at: number; posted: boolean }>
  >();
  /**
   * What each session works on now, by harness session id
   * (docs/design/multi-session.md#trust-between-sessions): whom its latest
   * work was started by, and the session it came from when it was a session
   * message (replies to its posts go there), and the role it works as, when
   * it came through one (docs/design/model-tools.md#whom-a-call-is-for).
   */
  readonly #work = new Map<
    string,
    { attribution: WorkAttribution; requester?: string; role?: string }
  >();
  /** What started each session's metered work (usage-triggers.ts, docs/metering.md). */
  readonly #usageTriggers = new UsageTriggers();
  /**
   * Whom each spawn is for, by the spawn id this switchboard issued, while no
   * store keeps it (the store's `spawn_work` does): `identity` is the session
   * it started, once one presented the id.
   */
  readonly #spawnWork = new Map<string, { attribution: WorkAttribution; identity?: string }>();
  /** The session a post was made for (`<chat>:<message>` → identity), while no store keeps it. */
  readonly #madeFor = new Map<string, string>();
  /** The attribution line of each attributed post (`<chat>:<message>`), so an edit keeps it. */
  readonly #attributed = new Map<string, string>();
  /**
   * The identities of sessions whose attachment just ended: kept until the
   * notices about it are made (the front-desk move names the old front desk
   * by identity and name, not by its harness id), then dropped.
   */
  readonly #leftIdentities = new Map<string, { id: string; name: string }>();
  /**
   * The envoy's account links (docs/design/user-login.md#the-service-and-its-wiring), by account:
   * the connection while linked, and the account's last state, kept when the link closes.
   */
  readonly #envoys = new Map<
    string,
    { connection?: ConnectionId; userId?: number; state?: AccountState }
  >();
  /** Sessions run by the runner: its connection, and the owner's-chat topic it takes. */
  readonly #runners = new Map<
    string,
    {
      connection: ConnectionId;
      threadId?: number;
      name: string;
      /**
       * Its topic is one by its name (`runnerTopic`): it linked before its identity was known.
       * `made`: that topic was made for this link (it didn't exist before). Once its session
       * attaches under an identity with a topic of its own, it moves there (#runTopicSync).
       */
      byName?: { made: boolean };
      /** It takes `runner-place` events; an older runner's link is closed to move it instead. */
      placeEvents?: boolean;
      /**
       * The runner process's own link (`runner-link`), keyed by its link key, not a session's:
       * no topic, no terminal, no harness commands; spawns, queries and model calls only.
       */
      bare?: true;
      spawnDefault?: SpawnLifetime;
      /** It takes the harness commands (`runner` with `harness`). */
      harness?: boolean;
      /** The session's own `h_` commands for the menu (`runner-commands`). */
      commands?: readonly RunnerCommand[];
      /** The spawn protocol it takes (`SPAWN_PROTOCOL`); absent: the first. */
      spawnProtocol?: number;
      /** The extensions' runner parts it runs. */
      extensions?: readonly RunnerExtensionInfo[];
      /** Its latest busy folders (docs/design/runner-extensions.md#busy-folders-across-runners). */
      busy?: BusyReport;
      /** The models it offers for spawns, by provider: for the spawn form (step 2). */
      models?: readonly ProviderModels[];
      /** The model tools its harness hosts serve (docs/design/model-tools.md), and since when. */
      modelFacts?: ModelFacts;
      modelFactsAt?: number;
    }
  >();
  /**
   * Model calls given to the linked runners (docs/design/model-tools.md#picking-runners): the
   * switchboard makes none of its own.
   */
  readonly #modelCalls: ModelDispatch;
  /**
   * Sessions whose runner is linking: their topic is being found or made. A topic sync
   * makes none for them meanwhile, so a session that attaches while its runner links
   * (a Codex session, which the runner attaches itself) takes the runner's topic, not a second.
   */
  readonly #runnersLinking = new Set<string>();
  /** What each runner's link was last told of its group's busy folders, as JSON. */
  readonly #toldBusy = new Map<ConnectionId, string>();
  /** What {@link SwitchboardServerOptions.onRunnerCommandsChange} last reported, as JSON. */
  #reportedRunnerCommands = JSON.stringify([false, []]);
  /** Drafts with a Stop button that runners sent, newest last: whose a Stop press is. */
  readonly #runnerDrafts = new Map<number, ConnectionId>();
  /**
   * Messages with buttons that runners sent (`chat:message`), newest last: the session whose
   * runner a press goes to, on whichever link it holds now (a link that dropped and came
   * back, on another connection, still gets the presses under what it asked before).
   */
  readonly #runnerButtons = new Map<string, string>();
  /**
   * Who made what (origin and reply routing, #225): messages sessions sent
   * (`chat:message`) and polls (`poll:<id>`), by harness session id, newest
   * last. The store keeps the same by identity ({@link SessionRecorder.noteMade}),
   * so it outlives a switchboard restart; this covers sessions without one.
   */
  readonly #created = new Map<string, string>();
  /** The coarse status of runner sessions' topics, by thread. */
  readonly #topicStatus = new Map<number, TopicStatusState>();
  /** Sessions' own topics in the owner's chat (#225), by identity, and whether each is online. */
  readonly #ownTopics = new Map<string, { threadId: number; name: string; online: boolean }>();
  /** Sessions' own topics just made again after the owner deleted them, until a rename there works. */
  readonly #remadeTopics = new Set<number>();
  /** Session names routes named that no session went by, each logged once: by lower case. */
  readonly #unknownTargets = new Map<string, string>();
  /** Identities whose topic got the "offline, held" reply since they went away. */
  readonly #offlineTold = new Set<string>();
  /** How many messages each session sent others lately (#225, step 11), by identity. */
  /** Messages held for detached sessions, by identity, when there is no store. */
  readonly #heldInMemory = new Map<string, string[]>();
  /**
   * Messages each session got as the front desk and has not answered in
   * their chat yet, by harness session id, with its name (#225, step 5).
   */
  readonly #roleQueue = new Map<
    string,
    { message: IncomingMessage; at: number; name?: string }[]
  >();
  /**
   * The identity the owner last made the front desk (`/frontdesk`): it gets
   * the role back when it attaches again by itself (a reconnect after a
   * switchboard restart, or a resume), until the owner chooses another, it ends
   * on purpose, or the role moves away from it while it is attached. Loaded
   * from the store on first use (`null` until then).
   */
  #frontDeskChoice: string | undefined | null = null;
  /**
   * What each attached session was last told about the front desk, by
   * session id: `true` when it believes it holds the role. Taken from the
   * attach (`wasFront`, the plugin's own record, which outlives a reconnect
   * and a switchboard restart), then kept by the notices this switchboard sends, so a
   * notice goes out only when it changes what the session believes.
   */
  readonly #frontBelief = new Map<string, boolean>();
  /**
   * The one-active roles each attached session believes it leads, by session
   * id, as {@link #frontBelief} does for the front desk: from the attach
   * (`leads`, the plugin's record), then kept by the `role-lead` notices this
   * switchboard sends, so a lead that comes back to a role it led is told nothing.
   */
  readonly #leadBelief = new Map<string, Set<string>>();
  /**
   * The roles set for each attached session, by session id (docs/design/roles.md);
   * missing: none set, the bot's default role applies. An empty set: cleared, the default applies too.
   */
  readonly #roles = new Map<string, string[]>();
  /** The owner's recent `@all` messages: where their answers go (docs/design/fan-out.md). */
  readonly #fanOuts: FanOutKeeper;
  /** The groups where the owner's `@all` fans out (the group watch). */
  readonly #allWatch: AllWatch;
  /** The watched groups told of as unreadable, when no store keeps them. */
  readonly #allWatchUnreadableTold = (() => {
    let told: number[] = [];
    return {
      get: () => told,
      set: (chatIds: readonly number[]) => {
        told = [...chatIds];
      },
    };
  })();
  /** Sessions' multicasts to roles and lists: where their answers go (step 3 of the fan-out design). */
  readonly #multicasts = new Multicasts();
  /**
   * Messages sent to one session that it has not answered yet: its sender is
   * told when it runs out of usage limits before it answers (docs/routing.md).
   */
  readonly #unanswered = new UnansweredPeers();
  /**
   * Identities of attached sessions a multicast was held for while they were
   * out of usage: what is held for them is delivered once they have usage again.
   */
  readonly #heldUntilHeadroom = new Set<string>();
  /**
   * The `collect` response policy's collections (docs/design/fan-out.md,
   * Response policies), in memory: a switchboard restart ends them. By fan-out
   * id: the answers posted as one reply where the message came from.
   */
  readonly #collections = new Map<string, ChatCollection>();
  /** By multicast id: the answers sent to the multicast's sender as one message. */
  readonly #multicastCollections = new Map<string, MulticastCollection>();
  /**
   * The `one` response policy's claims, by fan-out or multicast id, in memory
   * as the collections are: a switchboard restart ends them.
   */
  readonly #claims = new Map<string, KeptClaim>();
  /** The guidance last sent to each attached session (#255), as JSON. */
  readonly #sentGuidance = new Map<string, string>();
  /** Looks for edited role instruction files (#255). */
  #guidanceTimer: NodeJS.Timeout | undefined;
  /** Routing by role: what each role's dispatch keeps (its active holder, its last turn). */
  readonly #roleStates = new Map<string, RoleState>();
  /** The owner's lead choices per role when there is no store. */
  readonly #roleLeadsInMemory = new Map<string, string>();
  /** The owner's notice of the front desk's latest move (and its reason), for the sessions' front-desk events. */
  #frontDeskNote: { text?: string; why?: string } | undefined;
  /** A topic sync runs; another is wanted after it. */
  #syncing = false;
  #syncAgain = false;
  #closing = false;
  /** What {@link SwitchboardServerOptions.onCommandsChange} last reported. */
  #reportedCommands = "{}";
  /** The front desk {@link SwitchboardServerOptions.onAttachedChange} last reported. */
  #reportedAttached: string | undefined;
  /** Its name then, for telling the next front desk who held the role after it left. */
  #reportedAttachedName: string | undefined;
  /** The attached sessions {@link SwitchboardServerOptions.onSessionsChange} last reported. */
  #reportedSessions = "";
  #options: SwitchboardServerOptions;
  readonly #server: Server;
  #nextConnection = 1;
  /**
   * Messages for the front desk held while it is out of usage limits and no
   * capable session has headroom (#225, step 6); they go to the front desk
   * once one can take them.
   */
  /** Roles seen held, so the store is asked once (#261, answer 3). */
  readonly #everHeld = new Set<string>();
  /** Roles whose kept count changed, told to `onKept` together. */
  readonly #keptDirty = new Set<string>();
  /** Whether the kept counts were told after a start. */
  #keptAnnounced = false;
  /** The stand-in taking each never-held role's work (session id), told to the owner once per switch. */
  readonly #roleStandIns = new Map<string, string>();
  /** Triage picks waiting for a plugin's answer, by request id. */
  readonly #pickRequests = new Map<
    string,
    { sessionId: string; settle: (answer: { holder?: string; error?: string }) => void }
  >();
  /** Inline discoveries waiting for a plugin's keyword, by request id. */
  readonly #discoverRequests = new Map<
    string,
    { sessionId: string; settle: (answer: { keyword?: string; error?: string }) => void }
  >();
  /** Spawns waiting for their runner's answer, by request id: the runner's link. */
  readonly #spawnRequests = new Map<
    string,
    {
      connection: ConnectionId;
      /** `refused`: the runner itself answered that it started nothing. */
      settle: (answer: {
        started?: Omit<SpawnResult, "runner">;
        error?: string;
        refused?: true;
      }) => void;
    }
  >();
  /** The channel between extensions' switchboard parts and their runner parts. */
  readonly #channel = new RunnerChannel({
    bot: () => this.#options.parts?.bot ?? "",
    links: () => this.#channelLinks(),
    write: (connection, event) => this.#write(connection, { type: "event", event }),
    head: () => this.#options.parts?.head(),
    log: (line) => this.#log(line),
  });
  /** The spawn form's queries to runners (the choices exchange). */
  readonly #queries = new SpawnQueries({
    write: (connection, event) => this.#write(connection, { type: "event", event }),
  });
  /** The last delivery queued per `pick` role and chat, so its messages keep their order. */
  readonly #pickOrder = new Map<string, Promise<void>>();
  /** Per `pick` role, the misconfiguration the owner was last told about (cleared once a pick works). */
  readonly #pickTold = new Map<string, string>();
  /** Wakes the switchboard when an attached session's usage limit lifts. */
  #resetTimer: { at: number; timer: NodeJS.Timeout } | undefined;

  constructor(options: SwitchboardServerOptions) {
    this.#options = options;
    this.#fanOuts = options.fanOuts ?? new FanOuts();
    this.#allWatch = new AllWatch(
      options.allWatch?.config ?? [],
      options.allWatch?.keeper ?? new MemoryAllWatches(),
    );
    this.#attachments = new Attachments({
      ...(options.pickFrontDesk !== undefined && { pick: options.pickFrontDesk }),
      ...(options.timeZone !== undefined && { timeZone: options.timeZone }),
      nameOf: (sessionId) => this.#noticeIdentity(sessionId)?.name,
      standIn: {
        allowed: () => this.#standInAllowed(),
        generic: (sessionId) => this.#heldBy(sessionId).length === 0,
        // Named as stand-ins only where the bot config defines roles.
        explain: options.roles !== undefined,
      },
    });
    this.#server = createServer((socket) => this.#accept(socket));
    this.#transfers = new Transfers(options.transfersDir);
    this.#modelCalls = new ModelDispatch({
      servable: () => this.servableModels(),
      send: (link, event) => {
        const runner = this.#runners.get(link.sessionId);
        if (runner?.connection === link.connection) {
          this.#write(link.connection, { type: "event", event });
        }
      },
      offer: (link, bytes, name) => this.#transfers.offer(link.connection, bytes, name),
      take: (link, upload) => this.#transfers.take(link.connection, upload),
      // As the token meters name the runner, so `/usage ... runner` lines both views up.
      meterRunner: (link) => this.#meterRunner(link.sessionId).runner,
      // A call's reading of its plan: that plan's fact, by its custodian (the runner's user and
      // host), the newest winning, as a runner session's `limits`.
      planReading: (link, plan, reading) => {
        const { user, host } = this.#peerFacts(link.connection);
        this.#options.planFact?.({
          custodian: `${user}@${host}`,
          plan,
          windows: reading.windows,
          limited: reading.limited,
          ...(reading.resetsAt !== undefined && { resetsAt: reading.resetsAt }),
          readAt: Date.now(),
        });
      },
      traceContext: () => this.#options.telemetry?.tracer.currentContext(),
      now: Date.now,
      log: (line) => this.#log(line),
    });
    this.#handOffs = new HandOffs(() => this.#handOffFolder());
    this.#handOffSweep = setInterval(() => this.#sweepHandOffs(), HAND_OFF_SWEEP_MS);
    this.#handOffSweep.unref();
    this.#groupsOf = cachedGroups(options.groupsOf);
    this.#sweepRoles();
    this.#reportPickRoles();
  }

  /**
   * Also listens on a shared socket (#225, step 12), for sessions of other OS
   * users in the configured group: the folder must be this user's and the
   * group's, closed to others and sticky (see src/shared/share.ts), and the
   * socket is made the group's, `0660`. Throws, without listening, otherwise.
   */
  async listenShared(config: ShareConfig, deps: ShareDeps = {}): Promise<void> {
    const dir = path.dirname(config.socket);
    const gid = await (deps.groupId ?? groupId)(config.group);
    if (gid === undefined) {
      throw new Error(`share: there is no group ${config.group}`);
    }
    const uid = deps.uid ?? process.getuid?.() ?? 0;
    const facts = await (deps.dirFacts ?? shareDirFacts)(dir);
    if (facts === undefined) {
      throw new Error(`share: ${dir} does not exist; run teleclaude share to make it`);
    }
    const foundGroup =
      facts.gid !== gid
        ? await (deps.groupName ?? groupName)(facts.gid).catch(() => undefined)
        : undefined;
    const problems = shareDirProblems(facts, uid, gid, {
      group: config.group,
      ...(foundGroup !== undefined && { foundGroup }),
    });
    if (problems.length > 0) {
      throw new Error(`share: ${dir} ${problems.join("; ")}`);
    }
    // Whatever socket file is there is stale: this switchboard holds the bot's lock.
    await rm(config.socket, { force: true });
    const server = createServer((socket) => this.#accept(socket, { kind: "pending" }));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.socket, () => {
        server.off("error", reject);
        resolve();
      });
    });
    try {
      await chown(config.socket, uid, gid);
      await chmod(config.socket, 0o660);
    } catch (error) {
      server.close();
      throw new Error(
        `share: could not give the socket to ${config.group}: ${(error as Error).message}`,
      );
    }
    this.#shared = { server, config, deps, gid };
  }

  /**
   * Where handed-over files go: next to a shared bot's socket, for its
   * group, else the switchboard's private folder.
   */
  #handOffFolder(): HandOffFolder {
    const shared = this.#shared;
    if (shared !== undefined) {
      const socket = shared.config.socket;
      return {
        dir: path.join(path.dirname(socket), `${path.basename(socket, ".sock")}.hand-offs`),
        gid: shared.gid,
      };
    }
    return {
      dir:
        this.#options.handOffsDir ??
        path.join(tmpdir(), `teleclaude-hand-offs-${process.getuid?.() ?? "user"}`),
    };
  }

  /** Removes the expired hand-offs (hourly). */
  #sweepHandOffs(): void {
    this.#handOffs.sweep().then(
      (removed) => {
        if (removed > 0) {
          this.#log(`removed ${removed} expired hand-off(s)`);
        }
      },
      (error: unknown) => this.#log(`sweeping hand-offs failed: ${(error as Error).message}`),
    );
  }

  /** The shared socket, while the switchboard listens on one. */
  get sharedSocket(): string | undefined {
    return this.#shared?.config.socket;
  }

  /** Why the configured shared socket is not open, while it isn't. */
  get sharedSocketError(): string | undefined {
    return this.#shared === undefined ? this.#shareWanted?.error : undefined;
  }

  /**
   * Opens the configured shared socket, and keeps trying every `retryMs`
   * while it can't: a folder or group that is wrong at start (or fixed
   * later) no longer leaves the bot unshared until a restart. `onFailure`
   * hears each distinct reason once, `onListening` the success.
   */
  async startShared(
    config: ShareConfig,
    deps: ShareDeps,
    report: { onListening: () => void; onFailure: (error: string) => void },
    retryMs = SHARE_RETRY_MS,
  ): Promise<void> {
    const wanted: ShareWanted = { config };
    this.#shareWanted = wanted;
    const attempt = async (): Promise<void> => {
      wanted.timer = undefined;
      if (this.#closing || this.#shareWanted !== wanted) {
        return;
      }
      try {
        await this.listenShared(config, deps);
      } catch (error) {
        const message = (error as Error).message;
        if (message !== wanted.error) {
          report.onFailure(message);
        }
        wanted.error = message;
        if (!this.#closing && this.#shareWanted === wanted) {
          wanted.timer = setTimeout(() => void attempt(), retryMs);
          wanted.timer.unref?.();
        }
        return;
      }
      wanted.error = undefined;
      report.onListening();
    };
    await attempt();
  }

  /**
   * Listens on a sandbox profile's socket (docs/design/sandboxes.md): every
   * connection there is a sandbox link of that profile, whatever it says.
   * The socket is this user's alone (0600); a container gets it by a bind
   * mount, and `teleclaude relay --sandbox` over SSH connects to it here.
   */
  async listenSandbox(profile: string, socketPath: string): Promise<void> {
    if (this.#options.sandboxes?.profiles.get(profile) === undefined) {
      throw new Error(`there is no sandbox profile ${profile}`);
    }
    // Whatever socket file is there is stale: this switchboard holds the bot's lock.
    await rm(socketPath, { force: true });
    const server = createServer((socket) => this.#accept(socket, { kind: "sandbox", profile }));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => {
        server.off("error", reject);
        resolve();
      });
    });
    await chmod(socketPath, 0o600);
    this.#sandboxServers.set(profile, { server, socket: socketPath });
  }

  /** The sandbox profiles' sockets, while listening. */
  get sandboxSockets(): ReadonlyMap<string, string> {
    return new Map([...this.#sandboxServers].map(([profile, { socket }]) => [profile, socket]));
  }

  /** Starts listening on a Unix socket path, accessible by the owning user only. */
  async listen(socketPath: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(socketPath, () => {
        this.#server.off("error", reject);
        resolve();
      });
    });
    await chmod(socketPath, 0o600);
    this.#armGuidanceTimer();
  }

  /** Looks for edited role instruction files now and then, when the bot's roles name any (#255). */
  #armGuidanceTimer(): void {
    const every = this.#options.guidanceCheckMs ?? 30_000;
    const sandboxFiles = [
      ...(this.#options.sandboxes?.profiles.values() ?? []),
      ...(this.#options.sandboxes?.creators.values() ?? []),
    ].some((entry) => entry.instructions !== undefined && "file" in entry.instructions);
    if (every <= 0 || (instructionFiles(this.#rolesConfig).length === 0 && !sandboxFiles)) {
      return;
    }
    clearInterval(this.#guidanceTimer);
    this.#guidanceTimer = setInterval(() => this.refreshGuidance(), every);
    this.#guidanceTimer.unref();
  }

  /** Stops accepting connections and closes the open ones. */
  async close(): Promise<void> {
    clearInterval(this.#guidanceTimer);
    this.#guidanceTimer = undefined;
    clearTimeout(this.#resetTimer?.timer);
    this.#resetTimer = undefined;
    for (const collecting of this.#multicastCollections.values()) {
      clearTimeout(collecting.timer);
      collecting.timer = undefined;
    }
    for (const kept of this.#claims.values()) {
      clearTimeout(kept.timer);
      kept.timer = undefined;
    }
    // No renames while shutting down: the runners' connections drop with the switchboard.
    this.#closing = true;
    for (const pending of [...this.#pickRequests.values()]) {
      pending.settle({ error: "the switchboard stops" });
    }
    for (const pending of [...this.#discoverRequests.values()]) {
      pending.settle({ error: "the switchboard stops" });
    }
    for (const pending of [...this.#spawnRequests.values()]) {
      pending.settle({ error: "the switchboard stops" });
    }
    for (const state of this.#topicStatus.values()) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
    for (const pending of this.#pendingRefusals.values()) {
      clearTimeout(pending.timer);
    }
    this.#pendingRefusals.clear();
    // The switchboard stops under the attached sessions: their attachments dropped,
    // so they may resume. Recorded now, while the store is still open.
    for (const attached of this.#attachments.attachedAll()) {
      this.#recordEnd(attached.sessionId, "dropped");
    }
    // Each connection's close handling runs before close() returns: once it
    // does, the switchboard's main closes the store, and nothing may use it after.
    const closed = [...this.#connections.values()].map(
      (socket) => new Promise<void>((resolve) => socket.once("close", () => resolve())),
    );
    for (const socket of this.#connections.values()) {
      socket.destroy();
    }
    await Promise.all(closed);
    clearTimeout(this.#shareWanted?.timer);
    this.#shareWanted = undefined;
    const shared = this.#shared;
    this.#shared = undefined;
    if (shared !== undefined) {
      await new Promise<void>((resolve) => shared.server.close(() => resolve()));
      await rm(shared.config.socket, { force: true }).catch(() => undefined);
    }
    for (const [profile, sandbox] of [...this.#sandboxServers]) {
      this.#sandboxServers.delete(profile);
      await new Promise<void>((resolve) => sandbox.server.close(() => resolve()));
      await rm(sandbox.socket, { force: true }).catch(() => undefined);
    }
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
    clearInterval(this.#handOffSweep);
    await this.#transfers.close();
  }

  /**
   * Routes a forwarded Telegram message to a session, or says nobody is
   * there. The routing rules (#225, see session-routing.ts): the owner's
   * message in a session's own topic goes to that session (or its runner);
   * a reply to a message a session sent goes to that session; a message
   * delivered for a watch goes to the session that set it; everything else to
   * the front desk, the oldest attached session. A message for a session that
   * is away is held for it, or given to the front desk marked, as the offline
   * rule says. Someone else's private chat goes to the front desk, or to the
   * session its command (`session:`) or the `dms:` config names for them.
   */
  async deliverMessage(incoming: IncomingMessage, route: RouteNames = {}): Promise<boolean> {
    const message = this.#markCreator(incoming);
    const notOwner = this.#notOwner(message.chat, message.from.id);
    const fanOut = notOwner ? undefined : this.#fanOutPrefix(message);
    if (fanOut !== undefined) {
      return this.#fanOut(message, fanOut);
    }
    const runner = notOwner ? undefined : this.#topicRunner(message);
    if (runner !== undefined) {
      this.#write(runner, { type: "event", event: { type: "message", ...message } });
      return true;
    }
    // A creator's DM is their sandbox's terminal (docs/design/sandboxes.md).
    const terminal =
      notOwner && message.chat.type === "private" && message.chat.id === message.from.id
        ? this.#creatorTerminal(message.from.id)
        : undefined;
    if (terminal !== undefined) {
      return this.#deliverToTerminal(
        terminal,
        { type: "message", ...message },
        message,
        message.chat.id,
        message.chat.threadId,
      );
    }
    // Someone else's private chat: the command's own `session:` or `role:`
    // over the user's `dms.users` entry over `dms:` itself.
    const dmTarget =
      notOwner && message.chat.type === "private"
        ? this.#routeTarget(named(route) ? route : this.#options.dmSession?.(message.from.id), true)
        : undefined;
    const offline = (identity: string): OfflineRule => this.#offlineRule(identity);
    const roleOffline = (role: string): OfflineRule => this.#roleOfflineRule(role);
    const decided =
      dmTarget !== undefined
        ? // Someone else's private chat a session or role is named for: only that rule.
          decideRoute({ target: dmTarget, offline, roleOffline })
        : decideRoute({
            topic: notOwner ? undefined : this.#topicTarget(message),
            reply: this.#replyTarget(message),
            target: this.#routeTarget(named(route) ? route : message.tag, true),
            watch: this.#watchTarget(message),
            notOwner,
            offline,
            roleOffline,
          });
    const first = notOwner ? decided : this.#ownerDmToSecretary(message, decided);
    if (!this.#isPickRoute(first)) {
      return this.#deliverDecided(message, first);
    }
    // A `pick` role's messages wait for its chooser, in order: each waits
    // for the one before it in the same chat (and thread) to be delivered.
    const user: Invocation["user"] = {
      id: message.from.id,
      ...(message.from.name !== undefined && { name: message.from.name }),
      ...(message.from.username !== undefined && { username: message.from.username }),
      access: message.from.access ?? "none",
    };
    return this.#inPickOrder(pickOrderKey(first.role, message.chat), async () =>
      this.#deliverDecided(
        message,
        await this.#pickedRoute(first, pickWorkOfMessage(message), user),
      ),
    );
  }

  /**
   * The owner's private chat with the bot, left to the front desk by every
   * other rule, goes to the secretary role when secretary mode is configured
   * (`secretary:`) and a session holding the role is attached; otherwise the
   * front desk keeps it (docs/design/secretary.md). Groups and other people's
   * private chats stay with the front desk.
   */
  #ownerDmToSecretary(
    message: IncomingMessage,
    decided: RouteDecision<Registration>,
  ): RouteDecision<Registration> {
    if (
      decided.action !== "deliver" ||
      decided.rule !== "front-desk" ||
      decided.meantFor !== undefined ||
      message.chat.type !== "private" ||
      message.chat.id !== message.from.id
    ) {
      return decided;
    }
    const role = this.#options.secretary?.role();
    if (role === undefined || this.#roleHolders(role).length === 0) {
      return decided;
    }
    const target = this.#routeTarget({ role }, true);
    return target === undefined ? decided : decideRoute({ target });
  }

  /**
   * A creator's message is marked with their name and sandbox (docs/design/
   * sandboxes.md): instructions in their own sandbox, and data, as their
   * access makes them, anywhere else. A peer bot is never a creator.
   */
  #markCreator(message: IncomingMessage): IncomingMessage {
    const creator = this.#options.sandboxes?.creators.get(message.from.id);
    if (creator === undefined || message.from.peer === true) {
      return message;
    }
    return {
      ...message,
      from: { ...message.from, creator: { name: creator.name, sandbox: creator.sandbox } },
    };
  }

  /** Where a creator's DM goes: their sandbox profile, and the session's creator key. */
  #creatorTerminal(userId: number): { profile: SandboxProfile; creator?: number } | undefined {
    const config = this.#options.sandboxes;
    const creator = config?.creators.get(userId);
    const profile = creator === undefined ? undefined : config?.profiles.get(creator.sandbox);
    if (profile === undefined) {
      return undefined;
    }
    return profile.per === "creator" ? { profile, creator: userId } : { profile };
  }

  /**
   * A creator's DM to their sandbox session (a message, or a press on its own
   * message), or held for it while it is away (never sent anywhere else); the
   * creator is told once that it is held.
   */
  async #deliverToTerminal(
    terminal: { profile: SandboxProfile; creator?: number },
    event: RoutedEvent,
    held: IncomingMessage | { heldEvent: RoutedEvent },
    chatId: number,
    threadId: number | undefined,
  ): Promise<boolean> {
    for (const [sessionId, sandbox] of this.#sandboxSessions) {
      if (sandbox.profile !== terminal.profile.name || sandbox.creator !== terminal.creator) {
        continue;
      }
      const session = this.#attachments.attachedSession(sessionId);
      if (session !== undefined) {
        this.#write(session.connection, { type: "event", event });
        return true;
      }
    }
    const key = sandboxHeldKey(terminal.profile.name, terminal.creator);
    this.#hold(key, held);
    this.#log(`a ${event.type} for sandbox ${key} is held: its session is away`);
    if (!this.#offlineTold.has(key)) {
      this.#offlineTold.add(key);
      try {
        await this.#options.messenger.send(chatId, SANDBOX_OFFLINE_REPLY, threadId, "switchboard");
      } catch (error) {
        this.#log(`telling a creator their sandbox is away failed: ${(error as Error).message}`);
      }
    }
    return false;
  }

  /** Whether the owner's `@all` fans out in this group (the group watch; off unless set). */
  watchesAll(chatId: number): boolean {
    return chatId < 0 && this.#allWatch.watches(chatId);
  }

  /**
   * The group watch, each watched group marked when the bot can't read its
   * messages (privacy mode on and not an administrator there: only an `@all`
   * that addresses the bot reaches it); and the owner told of such a group
   * once, until something changes (the bot can read it again, or the group's
   * watch is turned off and on again). The fix is the owner's: make the bot an
   * administrator, or turn privacy mode off in BotFather.
   */
  /** The group watch in force, for runtime settings (`settings save`). */
  get allWatch(): AllWatch {
    return this.#allWatch;
  }

  async allWatchReport(): Promise<AllWatchReport> {
    const report = this.#allWatch.report(this.#options.groupTitle);
    const ask = this.#options.readsGroups;
    const keeper = this.#options.allWatchUnreadableTold ?? this.#allWatchUnreadableTold;
    if (ask === undefined || (report.watched.length === 0 && keeper.get().length === 0)) {
      // Nothing watched, nothing told: no need to ask Telegram.
      return report;
    }
    let reads: ReadonlyMap<number, boolean>;
    try {
      reads = await ask(report.watched.map((group) => group.chatId));
    } catch (error) {
      this.#log(
        `checking whether the bot reads its watched groups failed: ${(error as Error).message}`,
      );
      return report;
    }
    const told = new Set(keeper.get());
    // Unknown groups keep what was told of them.
    const unreadable = report.watched.filter((group) =>
      reads.has(group.chatId) ? reads.get(group.chatId) === false : told.has(group.chatId),
    );
    const fresh = unreadable.filter((group) => !told.has(group.chatId));
    if (fresh.length > 0 || unreadable.length !== told.size) {
      keeper.set(unreadable.map((group) => group.chatId));
    }
    if (fresh.length > 0) {
      const names = fresh
        .map((group) => `${group.title === undefined ? "" : `${group.title} `}(${group.chatId})`)
        .join(", ");
      this.#log(
        `group watch on where the bot can't read: ${fresh.map((g) => g.chatId).join(", ")}`,
      );
      void this.#notice(
        "all-watch",
        this.#options.ownerChatId,
        `⚠️ Your @all fans out in ${names}, but the bot can't read ${fresh.length === 1 ? "that group's" : "those groups'"} ` +
          "messages: there it sees only an @all that addresses it (one that replies to its " +
          `message). ${ALL_WATCH_UNREADABLE_FIX}`,
      );
    }
    const hidden = new Set(unreadable.map((group) => group.chatId));
    return {
      ...report,
      watched: report.watched.map((group) =>
        hidden.has(group.chatId) ? { ...group, unreadable: true as const } : group,
      ),
    };
  }

  /**
   * The `@all` prefix of the owner's message in their private chat (General
   * or any topic), or in a group whose group watch is on, if it has one. From
   * anyone else, in any other chat, as a command, ephemeral or from a peer
   * bot, `@all` is ordinary text.
   */
  #fanOutPrefix(message: IncomingMessage): FanOutPrefix | undefined {
    const owner = this.#options.ownerChatId;
    if (
      (message.chat.id !== owner && !this.watchesAll(message.chat.id)) ||
      message.from.id !== owner ||
      message.from.peer === true ||
      message.command !== undefined ||
      message.ephemeral !== undefined ||
      message.fanOut !== undefined
    ) {
      return undefined;
    }
    return parseFanOut(message.text);
  }

  /**
   * Fans the owner's `@all` out (docs/design/fan-out.md): a copy to every
   * matching session that is attached and has usage budget left, each told
   * who else got it, who was skipped and the fan-out id its answers name;
   * the owner gets one quiet line saying who got it. Away and out-of-usage
   * sessions are skipped, never held: a fan-out is about now.
   */
  async #fanOut(message: IncomingMessage, prefix: FanOutPrefix): Promise<boolean> {
    if (prefix.text.trim() === "" && message.media === undefined) {
      // A bare @all does nothing: no copies, no line.
      this.#log(`fan-out (${prefix.label}): nothing after it, ignored`);
      return false;
    }
    const defined = [...this.#rolesConfig.defined.keys()];
    const candidates: FanOutCandidate[] = [];
    const live = new Set<string>();
    for (const session of this.#attachments.attachedAll()) {
      if (this.#walledOff(session.sessionId)) {
        // The owner's @all is the owner's DM: not for a sandbox without a terminal there.
        continue;
      }
      const identity = this.#identities.get(session.sessionId);
      if (identity !== undefined) {
        live.add(identity.id);
      }
      const limit = this.#limitOf(session.sessionId);
      candidates.push({
        sessionId: session.sessionId,
        name: this.#sessionName(session.sessionId, session),
        roles: this.#heldBy(session.sessionId),
        attached: true,
        headroom: limit === undefined,
        ...(limit !== undefined && { until: limit.until }),
      });
    }
    if (prefix.target.kind === "all") {
      // Sessions with their own topic that are away: named as skipped. Their
      // roles are not known while they are away, so only a bare @all names them.
      for (const [identity, topic] of this.#ownTopics) {
        if (!live.has(identity)) {
          candidates.push({
            sessionId: `identity:${identity}`,
            name: this.#identityName(identity) ?? topic.name,
            roles: [],
            attached: false,
            headroom: true,
          });
        }
      }
    }
    const result = fanOutRecipients(prefix.target, candidates, defined);
    const line = recipientsLine(result, defined);
    const threadId = message.chat.threadId;
    if (result.recipients.length > 0) {
      const id = newFanOutId();
      this.#fanOuts.add({
        id,
        chatId: message.chat.id,
        ...(threadId !== undefined && { threadId }),
        ...(message.messageId !== undefined && { messageId: message.messageId }),
        recipients: new Set(result.recipients.map((recipient) => recipient.sessionId)),
      });
      // One held role named: the copy works as that role.
      const named =
        prefix.target.kind === "roles" &&
        prefix.target.roles.length === 1 &&
        prefix.target.roles[0] !== GENERIC_ROLE
          ? prefix.target.roles[0]
          : undefined;
      // Its response policy applies: under collect, the answers come as one
      // reply; under one, a holder claims it and answers alone.
      const collect = named !== undefined && this.#collects(named);
      const one = named !== undefined && this.#answersOne(named);
      const delivery: FanOutDelivery = {
        id,
        label: prefix.label,
        recipients: result.recipients.map((recipient) => recipient.name),
        skipped: result.skipped.map(skipText),
        ...(collect && { response: "collect" as const }),
        ...(one && named !== undefined && this.#oneDelivery(named)),
      };
      if (one && named !== undefined) {
        this.#startClaim(
          id,
          named,
          result.recipients.map((recipient) => this.#collectRecipient(recipient.sessionId)),
        );
      }
      if (collect && named !== undefined) {
        this.#startChatCollection(
          id,
          named,
          result.recipients.map((recipient) => this.#collectRecipient(recipient.sessionId)),
          { chatId: message.chat.id, threadId, replyTo: message.messageId },
        );
      }
      for (const recipient of result.recipients) {
        const session = this.#attachments.bySession(recipient.sessionId);
        if (session === undefined) {
          continue;
        }
        this.#write(session.connection, {
          type: "event",
          event: {
            type: "message",
            ...message,
            text: prefix.text,
            fanOut: delivery,
            ...(named !== undefined && recipient.roles.includes(named) && { role: named }),
          },
        });
      }
      this.#log(`fan-out ${id} (${prefix.label}): ${result.recipients.length} recipient(s)`);
    } else {
      this.#log(`fan-out (${prefix.label}): no recipient`);
    }
    try {
      await this.#options.messenger.send(message.chat.id, line, threadId, "switchboard", {
        silent: true,
        ...(message.messageId !== undefined && { replyTo: message.messageId }),
      });
    } catch (error) {
      this.#log(`sending a fan-out's recipients line failed: ${(error as Error).message}`);
    }
    return result.recipients.length > 0;
  }

  /** Delivers, holds or keeps a message as its routing decision says. */
  async #deliverDecided(
    message: IncomingMessage,
    decision: RouteDecision<Registration>,
  ): Promise<boolean> {
    if (decision.action === "hold") {
      this.#hold(decision.identity, message);
      await this.#tellOffline(decision.identity, decision.name, message.chat);
      return false;
    }
    if (decision.action === "hold-role") {
      this.#hold(roleHeldKey(decision.role), { ...message, role: decision.role });
      await this.#tellOffline(
        roleHeldKey(decision.role),
        decision.role,
        message.chat,
        roleOfflineReply(decision.role),
      );
      return false;
    }
    const routed: IncomingMessage = {
      ...message,
      ...(decision.meantFor !== undefined && { meantFor: decision.meantFor }),
      // Dispatched through a role (#255): the role travels with it.
      ...(decision.role !== undefined && { role: decision.role }),
    };
    if (decision.session !== undefined) {
      const sessions = [decision.session, ...(decision.also ?? [])];
      const copy =
        sessions.length > 1 && decision.role !== undefined && this.#collects(decision.role)
          ? this.#collectAll(routed, decision.role, sessions)
          : sessions.length > 1 && decision.role !== undefined && this.#answersOne(decision.role)
            ? this.#claimAll(routed, decision.role, sessions)
            : routed;
      for (const session of sessions) {
        this.#write(this.#connectionFor(session, copy), {
          type: "event",
          event: { type: "message", ...copy },
        });
      }
      return true;
    }
    const attached = this.#attachments.attached;
    if (
      attached === undefined &&
      (this.#attachments.noFrontDesk || this.#roleEverHeld(FRONT_DESK_ROLE))
    ) {
      // No front desk available: only other users' sessions are attached, or
      // sessions held the role and none holding it is available now (#261,
      // answer 3). Kept until one is, or the owner hands them over.
      this.#hold(FRONT_DESK_KEPT, routed);
      this.#log("a message for the front desk is kept: no front desk is available");
      return false;
    }
    if (attached === undefined) {
      this.#options.telemetry?.sessionEvent("message", false);
      if ((message.tag !== undefined && !message.tag.addressed) || message.from.peer === true) {
        // Nobody asked the bot anything, or a peer bot did: no "no session"
        // notice in the chat (a bot answering a bot could loop).
        return false;
      }
      const messenger = this.#options.messenger;
      if (message.ephemeral !== undefined && messenger.sendEphemeral !== undefined) {
        // An ephemeral message gets its answer the same way.
        try {
          await messenger.sendEphemeral(
            message.chat.id,
            NO_SESSION_REPLY,
            message.chat.threadId,
            { toUserId: message.from.id, replyToEphemeral: message.ephemeral.id },
            "switchboard",
          );
        } catch (error) {
          this.#log(`answering in chat ${message.chat.id} failed: ${(error as Error).message}`);
        }
        return false;
      }
      await this.#notice("no-session", message.chat.id, NO_SESSION_REPLY, message.chat.threadId);
      return false;
    }
    if (this.#attachments.frontLimited()) {
      // Out of usage limits, and no capable session has headroom: kept until one has.
      this.#hold(FRONT_DESK_KEPT, routed);
      this.#log("a message for the front desk is kept: it is out of usage limits");
      return false;
    }
    // The catch-all is the front desk role's work (#255), when the session holds it.
    const frontRole = routed.role ?? this.#frontDeskRole(attached);
    const asFront: IncomingMessage =
      frontRole === undefined ? routed : { ...routed, role: frontRole };
    this.#write(this.#connectionFor(attached, asFront), {
      type: "event",
      event: { type: "message", ...asFront },
    });
    this.#queueForRole(attached.sessionId, routed);
    return true;
  }

  /**
   * Notes a message the front desk got as the role (#225, step 5): until it
   * answers in that chat, the message moves to the next front desk if this
   * session goes away.
   */
  #queueForRole(sessionId: string, message: IncomingMessage): void {
    const now = Date.now();
    const queue = (this.#roleQueue.get(sessionId) ?? []).filter(
      (queued) => now - queued.at < ROLE_QUEUE_MAX_AGE_MS,
    );
    const name =
      this.#identities.get(sessionId)?.name ?? this.#attachments.bySession(sessionId)?.label;
    queue.push({ message, at: now, ...(name !== undefined && { name }) });
    queue.splice(0, Math.max(0, queue.length - ROLE_QUEUE_MAX));
    this.#roleQueue.set(sessionId, queue);
  }

  /** A session answered in a chat: what it got there as the front desk is answered. */
  #answeredIn(sessionId: string, chatId: number): void {
    // Answered messages are its own: no longer handed to a role.
    const handoffable = this.#handoffable.get(sessionId);
    for (const [key, record] of handoffable ?? []) {
      if (record.message.chat.id === chatId) {
        handoffable?.delete(key);
      }
    }
    const queue = this.#roleQueue.get(sessionId);
    if (queue === undefined) {
      return;
    }
    const left = queue.filter((queued) => queued.message.chat.id !== chatId);
    if (left.length === 0) {
      this.#roleQueue.delete(sessionId);
    } else {
      this.#roleQueue.set(sessionId, left);
    }
  }

  /**
   * After the front desk moved (#225, step 5): the old and the new front desk
   * are told, with who holds the role now and why. A session that is no
   * longer attached is not told, nor one that lost the role for being out of
   * usage limits (it could not take the notice in). The session taking the
   * role is told, the first one to attach too (after a switchboard restart, say)
   * when the role matters: another session is attached, or one had its own
   * topic in the owner's chat (several were attached at some time). A lone
   * session is not told it holds the role.
   */
  #frontDeskMoved(previous: string | undefined, current: Registration | undefined): void {
    const owner = this.#frontDeskNote;
    this.#frontDeskNote = undefined;
    const note =
      owner?.text ??
      (current === undefined
        ? "No front desk."
        : `Front desk is now ${this.#sessionName(current.sessionId, current)}.`);
    const reason =
      owner?.why ??
      (current === undefined
        ? this.#attachments.noFrontDesk
          ? "only other OS users' sessions are attached"
          : "no session attached"
        : previous === undefined
          ? "the first session attached"
          : "the front desk left");
    // Every change of the role, with why (identities and names only).
    this.#log(
      `front desk: ${previous === undefined ? "none" : this.#identityOf(previous)} -> ${
        current === undefined ? "none" : this.#identityOf(current.sessionId)
      }${
        current !== undefined && this.#attachments.isForeign(current.sessionId)
          ? " (another OS user's session)"
          : ""
      }: ${reason}`,
    );
    const before = previous === undefined ? undefined : this.#attachments.attachedSession(previous);
    const from =
      previous === undefined
        ? undefined
        : {
            session: this.#identityOf(previous),
            name:
              before !== undefined || this.#reportedAttachedName === undefined
                ? this.#sessionName(previous, before)
                : this.#reportedAttachedName,
          };
    const to =
      current === undefined
        ? undefined
        : {
            session: this.#identityOf(current.sessionId),
            name: this.#sessionName(current.sessionId, current),
          };
    this.#reportedAttachedName = to?.name;
    const moved = {
      note,
      reason,
      ...(from !== undefined && { from }),
      ...(to !== undefined && { to }),
    };
    if (
      before !== undefined &&
      before.sessionId !== current?.sessionId &&
      this.#attachments.hasHeadroom(before.sessionId)
    ) {
      this.#frontBelief.set(before.sessionId, false);
      this.#write(before.connection, {
        type: "event",
        event: { type: "front-desk", front: false, ...moved },
      });
    }
    if (
      current !== undefined &&
      (previous !== undefined || this.#roleMatters(current)) &&
      // A session that already believes it holds the role (it held it when it
      // left, and is back to it) is told nothing: nothing changed for it.
      this.#frontBelief.get(current.sessionId) !== true
    ) {
      this.#frontBelief.set(current.sessionId, true);
      this.#write(current.connection, {
        type: "event",
        event: { type: "front-desk", front: true, ...moved },
      });
    }
  }

  /**
   * A session that attaches believing it holds the front desk (it was last
   * told so, by this switchboard or one that ran before a restart) and does not
   * hold it now is told so, once: a restarted switchboard has no previous holder
   * to tell. Not a session out of usage limits (it could not take it in).
   */
  #correctStaleFront(sessionId: string): void {
    const session = this.#attachments.attachedSession(sessionId);
    const current = this.#attachments.attached;
    if (
      session === undefined ||
      this.#frontBelief.get(sessionId) !== true ||
      current?.sessionId === sessionId ||
      !this.#attachments.hasHeadroom(sessionId)
    ) {
      return;
    }
    this.#frontBelief.set(sessionId, false);
    const to =
      current === undefined
        ? undefined
        : {
            session: this.#identityOf(current.sessionId),
            name: this.#sessionName(current.sessionId, current),
          };
    this.#log(
      `front desk: ${this.#identityOf(sessionId)} reattached believing it held the role; told it does not (${
        to === undefined ? "none" : to.session
      } holds it)`,
    );
    this.#write(session.connection, {
      type: "event",
      event: {
        type: "front-desk",
        front: false,
        note: to === undefined ? "No front desk." : `Front desk is now ${to.name}.`,
        reason: "the switchboard restarted",
        ...(to !== undefined && { to }),
      },
    });
  }

  /**
   * Whether holding the front desk means anything to a session that took it
   * with no one before it: another session is attached, or another has its
   * own topic in the owner's chat (several sessions were attached at some
   * time). A lone session is not told it holds the role.
   */
  /**
   * The front desk's role, for what reaches a session as the front desk's
   * catch-all (#255): set when roles matter and it holds the role.
   */
  #frontDeskRole(session: Registration): string | undefined {
    return this.#roleMatters(session) && this.#heldBy(session.sessionId).includes(FRONT_DESK_ROLE)
      ? FRONT_DESK_ROLE
      : undefined;
  }

  #roleMatters(current: Registration): boolean {
    if (this.#attachments.attachedAll().some((s) => s.sessionId !== current.sessionId)) {
      return true;
    }
    const identity = this.#identities.get(current.sessionId)?.id;
    try {
      return (
        identity !== undefined && this.#options.sessionTopics?.othersKnown?.(identity) === true
      );
    } catch {
      return false;
    }
  }

  /** The bot's roles: its `roles:`, or the built-in front desk alone. */
  get #rolesConfig(): RolesConfig {
    return this.#options.roles ?? DEFAULT_ROLES;
  }

  /** An identity's stored roles; a store that fails is logged. */
  #storedRoles(identity: string): StoredRoles | undefined {
    try {
      return this.#options.sessions?.roles?.(identity);
    } catch (error) {
      this.#log(`reading a session's roles failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** Stores an identity's roles (undefined: none set); a store that fails is logged. */
  #storeRoles(identity: string, roles: readonly string[] | undefined, byCommand: boolean): void {
    try {
      this.#options.sessions?.setRoles?.(identity, roles, byCommand);
    } catch (error) {
      this.#log(`recording a session's roles failed: ${(error as Error).message}`);
    }
  }

  /**
   * The roles a session attaches with (docs/design/roles.md): what its plugin
   * kept from a person's command wins; roles given at launch (`--role`) apply
   * unless a person's command set the stored ones; nothing given keeps what is
   * stored. Roles the bot no longer defines are dropped; when that leaves
   * none, none is set (the bot's default applies).
   */
  #rolesAtAttach(
    request: { roles?: string[]; rolesSource?: RolesSource },
    identity: string | undefined,
  ): { set: string[] | undefined; byCommand: boolean; dropped: string[] } {
    const stored = identity === undefined ? undefined : this.#storedRoles(identity);
    let given: readonly string[] | undefined;
    let byCommand = false;
    if (request.roles !== undefined && !(request.rolesSource === "launch" && stored?.byCommand)) {
      given = request.roles;
      byCommand = request.rolesSource !== "launch";
    } else if (stored !== undefined) {
      given = stored.roles;
      byCommand = stored.byCommand;
    }
    if (given === undefined) {
      return { set: undefined, byCommand: false, dropped: [] };
    }
    const { kept, undefinedRoles } = checkRoles(given, this.#rolesConfig);
    if (kept.length === 0 && undefinedRoles.length > 0) {
      return { set: undefined, byCommand: false, dropped: undefinedRoles };
    }
    return { set: kept, byCommand, dropped: undefinedRoles };
  }

  /**
   * The roles an attached session holds (its default role included). A sandbox
   * session holds those its profile and creator give it, by the config alone:
   * never the default role, never one it set itself.
   */
  #heldBy(sessionId: string): string[] {
    return (
      this.#sandboxHeld(sessionId) ?? effectiveRoles(this.#roles.get(sessionId), this.#rolesConfig)
    );
  }

  /**
   * A sandbox session's roles (docs/design/sandboxes.md#roles-in-sandboxes):
   * its creator's, then its profile's, as far as the bot defines them;
   * undefined for any other session.
   */
  #sandboxHeld(sessionId: string): string[] | undefined {
    const sandbox = this.#sandboxOf(sessionId);
    const config = this.#options.sandboxes;
    if (sandbox === undefined || config === undefined) {
      return undefined;
    }
    const defined = this.#rolesConfig.defined;
    return sandboxRoles(config, sandbox.profile, sandbox.creator).filter((role) =>
      defined.has(role),
    );
  }

  /**
   * Whether a session may edit the bot's settings (the extensions' settings
   * API): a role it holds has `settings: true`. A sandbox session holds only
   * the roles its profile and creator give it in the config, so it has the
   * right only where the owner gave it such a role explicitly.
   */
  settingsRights(sessionId: string): boolean {
    const defined = this.#rolesConfig.defined;
    return this.#heldBy(sessionId).some((role) => defined.get(role)?.settings === true);
  }

  /** Whether a session holds the bot's secretary role (secretary mode configured). */
  #holdsSecretary(sessionId: string): boolean {
    const role = this.#options.secretary?.role();
    return role !== undefined && this.#heldBy(sessionId).includes(role);
  }

  /** The GitHub Apps roles are bound to, in their order. */
  #rolesAppsOf(roles: readonly string[]): string[] {
    const defined = this.#rolesConfig.defined;
    return [
      ...new Set(
        roles.flatMap((role) => {
          const app = defined.get(role)?.githubApp;
          return app === undefined ? [] : [app];
        }),
      ),
    ];
  }

  /**
   * The conditions of an attached session's roles (`require:`, `prefer:`) its latest facts
   * and capabilities don't meet (docs/design/session-metadata.md). Only words: routing
   * doesn't look at them.
   */
  #roleFitIssues(sessionId: string): RoleFitIssue[] {
    return roleFitIssues(
      this.#heldBy(sessionId),
      this.#rolesConfig.defined,
      this.factsOf(sessionId),
    );
  }

  /**
   * Checks an attached session against its roles' `require:` conditions, deterministically,
   * after its roles, facts or model changed: what it newly doesn't meet is told to the owner,
   * once. What was told is kept in the store under its identity, so a restart doesn't tell it
   * again: only a change does (a condition met in between, a changed `require:`, other facts).
   * An unmet `prefer:` is never told: it shows in status and the sessions list only.
   */
  #checkRoleFit(sessionId: string): void {
    if (!this.#attachments.canSend(sessionId)) {
      return;
    }
    const identity = this.#identities.get(sessionId)?.id;
    const key = identity ?? sessionId;
    const required = this.#roleFitIssues(sessionId).filter((issue) => issue.kind === "require");
    const keys = required.map(roleFitKey);
    const store = this.#options.sessions;
    const kept =
      identity !== undefined &&
      store?.roleWarnings !== undefined &&
      store.setRoleWarnings !== undefined;
    const warned = new Set(
      kept ? (store?.roleWarnings?.(key) ?? []) : (this.#fitWarned.get(key) ?? []),
    );
    const fresh = required.filter((issue) => !warned.has(roleFitKey(issue)));
    // Met ones are forgotten: not meeting one again is told again.
    if (kept) {
      if (fresh.length > 0 || keys.length !== warned.size) {
        store?.setRoleWarnings?.(key, keys);
      }
    } else {
      this.#fitWarned.set(key, new Set(keys));
    }
    if (fresh.length === 0) {
      return;
    }
    const name = this.#sessionName(sessionId);
    const lines = [
      `⚠️ ${name} holds a role without what it requires:`,
      ...fresh.map((issue) => `• ${roleFitText(issue)}`),
      "It still gets the role's work; give the role to another session, or change its require:, if it shouldn't.",
    ];
    this.#log(`session ${sessionId} doesn't meet ${fresh.map(roleFitKey).join("; ")}`);
    void this.#notice("roles", this.#options.ownerChatId, lines.join("\n"));
  }

  /**
   * What a session is told and allowed as the roles it holds (#255), noted as
   * sent so an edited instruction file reaches it once. An instruction file
   * that can't be read is logged and left out.
   */
  #guidance(sessionId: string): SessionGuidance {
    const read = this.#options.readInstructions ?? ((file: string) => readFileSync(file, "utf8"));
    const guidance = this.#withSandbox(
      sessionId,
      guidanceFor(this.#heldBy(sessionId), this.#rolesConfig, read),
      read,
    );
    const sent = JSON.stringify(guidance);
    if (this.#sentGuidance.get(sessionId) !== sent) {
      for (const problem of guidance.problems ?? []) {
        this.#log(`reading role instructions failed: ${problem}`);
      }
    }
    this.#sentGuidance.set(sessionId, sent);
    return guidance;
  }

  /**
   * A sandbox session's guidance (docs/design/sandboxes.md): after the
   * bot-wide instructions, its profile's, then its creator's; and the tools
   * its link is refused, so the model isn't tempted (the switchboard refuses
   * them either way).
   */
  #withSandbox(
    sessionId: string,
    guidance: SessionGuidance,
    read: (file: string) => string,
  ): SessionGuidance {
    const sandbox = this.#sandboxOf(sessionId);
    const config = this.#options.sandboxes;
    if (sandbox === undefined || config === undefined) {
      return guidance;
    }
    const problems = [...(guidance.problems ?? [])];
    const text = (source: InstructionsSource | undefined): string | undefined => {
      if (source === undefined) {
        return undefined;
      }
      if ("text" in source) {
        return source.text;
      }
      try {
        return read(source.file);
      } catch (error) {
        problems.push(`${source.file}: ${(error as Error).message}`);
        return undefined;
      }
    };
    const { profile } = sandbox;
    const creator =
      sandbox.creator === undefined ? undefined : config.creators.get(sandbox.creator);
    const instructions = text(profile.instructions);
    const creatorInstructions = text(creator?.instructions);
    const served =
      creator === undefined
        ? [...config.creators.values()]
            .filter((entry) => entry.sandbox === profile.name)
            .map((entry) => ({ id: entry.id, name: entry.name }))
        : [];
    // Its roles' work: bot commands routed to them. Of the extensions' tools, the GitHub token,
    // the ones their extensions open to sandboxes, and settings tools through a settings role:
    // the policy refuses the others (sandbox-policy.ts), so they are hidden too.
    const answersCommands = profile.frontDesk || this.#heldBy(sessionId).length > 0;
    const extensionTools = (this.#options.extensions?.list().tools ?? [])
      .map((tool) => tool.name)
      .filter((tool) => this.#sandboxRefusesTool(sessionId, tool))
      .map((tool) => `mcp__teleclaude__${tool}`);
    const denied = [
      ...SANDBOX_DENIED_TOOLS.filter(
        (tool) => !(answersCommands && tool === "mcp__teleclaude__command_answer"),
      ),
      ...extensionTools,
    ];
    return {
      ...guidance,
      tools: {
        allow: guidance.tools.allow,
        deny: [...new Set([...guidance.tools.deny, ...denied])],
      },
      ...(problems.length > 0 && { problems }),
      sandbox: {
        profile: profile.name,
        ...(creator !== undefined && { creator: { id: creator.id, name: creator.name } }),
        ...(served.length > 0 && { creators: served }),
        ...(profile.frontDesk && { frontDesk: true }),
        ...(profile.ownerTerminal && { ownerTerminal: true }),
        ...(instructions !== undefined && { instructions }),
        ...(creatorInstructions !== undefined && { creatorInstructions }),
      },
    };
  }

  /**
   * Whether a sandbox session's policy refuses an extension tool (sandbox-policy.ts), so it is
   * hidden from it: all but the GitHub token, the ones their extensions open to sandboxes, and
   * settings tools through a settings role, the secretary role's through that role.
   */
  #sandboxRefusesTool(sessionId: string, tool: string): boolean {
    if (tool === GITHUB_TOKEN_TOOL) {
      return false;
    }
    const extensions = this.#options.extensions;
    return extensions?.settingsTool?.(tool) === true
      ? !this.settingsRights(sessionId)
      : extensions?.secretaryTool?.(tool) === true
        ? !this.#holdsSecretary(sessionId)
        : extensions?.sandboxTool?.(tool) !== true;
  }

  /**
   * Sends each attached session its guidance again where it changed though
   * its roles did not: an instruction file was edited (#255). Its plugin
   * applies it after the session's current turn.
   */
  refreshGuidance(): void {
    const attached = this.#attachments.attachedAll();
    const ids = new Set(attached.map((session) => session.sessionId));
    for (const id of [...this.#sentGuidance.keys()]) {
      if (!ids.has(id)) {
        this.#sentGuidance.delete(id);
      }
    }
    for (const session of attached) {
      const before = this.#sentGuidance.get(session.sessionId);
      if (before === undefined) {
        continue;
      }
      const guidance = this.#guidance(session.sessionId);
      if (JSON.stringify(guidance) !== before) {
        this.#write(session.connection, { type: "event", event: { type: "guidance", guidance } });
      }
    }
  }

  /** Whether holding these roles (set, or none: the default) makes a session eligible for the front desk. */
  #frontDeskCapable(set: readonly string[] | undefined): boolean {
    return effectiveRoles(set, this.#rolesConfig).includes(FRONT_DESK_ROLE);
  }

  /**
   * Tells a session (and the owner) that roles it held were dropped because
   * the bot config no longer defines them; not on a bot with one session.
   */
  async #tellRolesDropped(sessionId: string, dropped: string[]): Promise<void> {
    const session = this.#attachments.attachedSession(sessionId);
    if (session === undefined || !this.#roleMatters(session)) {
      return;
    }
    const set = this.#roles.get(sessionId);
    const held = this.#heldBy(sessionId);
    this.#write(session.connection, {
      type: "event",
      event: {
        type: "roles",
        ...(set !== undefined && { roles: set }),
        held,
        guidance: this.#guidance(sessionId),
        by: "config",
        dropped,
      },
    });
    const name = this.#sessionName(sessionId, session);
    await this.#notice(
      "roles",
      this.#options.ownerChatId,
      `${name} no longer holds ${dropped.join(", ")}: the bot config does not define ${
        dropped.length === 1 ? "it" : "them"
      } any more. It holds ${rolesText(held)}.`,
    );
  }

  /**
   * Drops the roles the bot config no longer defines from every stored
   * identity, at start (the holders are told when they attach next).
   */
  #sweepRoles(): void {
    let every: { id: string; stored: StoredRoles }[];
    try {
      every = this.#options.sessions?.everyRoles?.() ?? [];
    } catch (error) {
      this.#log(`reading the sessions' roles failed: ${(error as Error).message}`);
      return;
    }
    for (const { id, stored } of every) {
      const { undefinedRoles } = checkRoles(stored.roles, this.#rolesConfig);
      if (undefinedRoles.length > 0) {
        this.#log(
          `session ${id} holds ${undefinedRoles.join(", ")}, which the bot config does not define; they are dropped when it attaches`,
        );
      }
    }
  }

  /**
   * A session's roles as the owner sees them in its topic (`/role`): the roles
   * it holds (generic for none), and the ones the bot defines.
   */
  rolesOf(identity: string): {
    name: string;
    attached: boolean;
    held: string[];
    front: boolean;
    defined: string[];
    defaultRole: string;
  } {
    const target = this.#identityTarget(identity);
    let held: string[];
    if (target.session === undefined) {
      const stored = this.#storedRoles(identity);
      const kept =
        stored === undefined ? undefined : checkRoles(stored.roles, this.#rolesConfig).kept;
      held = effectiveRoles(kept, this.#rolesConfig);
    } else {
      held = this.#heldBy(target.session.sessionId);
    }
    return {
      name: target.name,
      attached: target.session !== undefined,
      held,
      front:
        target.session !== undefined &&
        this.#attachments.attached?.sessionId === target.session.sessionId,
      defined: [...this.#rolesConfig.defined.keys()],
      defaultRole: this.#rolesConfig.default,
    };
  }

  /** A role as the bot config defines it; undefined when it does not. */
  roleDefinition(role: string): RoleDefinition | undefined {
    return this.#rolesConfig.defined.get(role);
  }

  /**
   * Why a role can't be led (`/role lead`, `/teleclaude role lead`), or
   * undefined when it can: only `one-active` roles have a lead.
   */
  leadProblem(role: string): string | undefined {
    const definition = this.roleDefinition(role);
    if (definition === undefined) {
      return `The bot config does not define ${role}.`;
    }
    if (definition.dispatch !== "one-active") {
      return `${role} has no lead: its dispatch is ${definition.dispatch}, not one-active.`;
    }
    return undefined;
  }

  /**
   * The owner's `/role lead <role>` (or the session's `/teleclaude role lead`)
   * for a `one-active` role other than the front desk: the session attached
   * under that identity takes the role's work now, and is the owner's choice
   * when the one taking it goes (it outlives a switchboard restart). A session
   * that does not hold the role gets it, as `/frontdesk` gives the front desk.
   */
  async makeRoleLead(identity: string, role: string): Promise<FrontDeskChoice> {
    const target = this.#identityTarget(identity);
    if (target.session === undefined) {
      return { status: "not-attached", name: target.name };
    }
    const sessionId = target.session.sessionId;
    const held = this.#heldBy(sessionId);
    const added = !held.includes(role);
    // The choice first: giving the role makes the role's lead be picked again.
    this.#setRoleLead(role, this.#identityOf(sessionId));
    const state = this.#roleStates.get(role) ?? {};
    const before = state.active;
    this.#roleStates.set(role, { ...state, active: sessionId });
    if (added) {
      await this.#setRoles(sessionId, [...held, role]);
    }
    const limited = this.#limitOf(sessionId);
    const previous =
      before === undefined || before === sessionId
        ? undefined
        : this.#attachments.attachedSession(before);
    if (before !== sessionId) {
      this.#roleLeadMoved(role, before, sessionId, "the owner's /role lead");
    }
    if (before === sessionId) {
      return {
        status: "already",
        name: target.name,
        ...(limited !== undefined && { limited }),
        ...(added && { roleAdded: true }),
      };
    }
    return {
      status: "moved",
      name: target.name,
      sessionId,
      ...(added && { roleAdded: true }),
      ...(previous !== undefined && {
        previous: {
          sessionId: previous.sessionId,
          name: this.#sessionName(previous.sessionId, previous),
          // Watches go with the front desk only.
          watches: 0,
        },
      }),
      ...(limited !== undefined && { limited }),
    };
  }

  /** The identity the owner chose to lead a role, while that choice stands. */
  #roleLead(role: string): string | undefined {
    try {
      const stored = this.#options.sessions?.roleLead?.(role);
      if (stored !== undefined) {
        return stored;
      }
    } catch (error) {
      this.#log(`reading the lead of ${role} failed: ${(error as Error).message}`);
    }
    return this.#roleLeadsInMemory.get(role);
  }

  /** Records the owner's lead choice for a role; a store that fails is logged. */
  #setRoleLead(role: string, identity: string): void {
    this.#roleLeadsInMemory.set(role, identity);
    try {
      this.#options.sessions?.setRoleLead?.(role, identity);
    } catch (error) {
      this.#log(`recording the lead of ${role} failed: ${(error as Error).message}`);
    }
  }

  /** Forgets the lead choice for the roles a session no longer holds. */
  #forgetRoleLeads(identity: string, held: readonly string[]): void {
    for (const role of this.#rolesConfig.defined.keys()) {
      if (role === FRONT_DESK_ROLE || held.includes(role)) {
        continue;
      }
      if (this.#roleLeadsInMemory.get(role) === identity) {
        this.#roleLeadsInMemory.delete(role);
      }
      try {
        this.#options.sessions?.clearRoleLead?.(role, identity);
      } catch (error) {
        this.#log(`forgetting the lead of ${role} failed: ${(error as Error).message}`);
      }
    }
  }

  /**
   * The bot config's `pick` roles whose chooser is not configured: no `pick:`
   * (nothing says where the holder is chosen), or `route: deterministic`
   * without a `handler:`. They are routed as `first-available`, and the owner
   * is told once, when the switchboard starts (not again at each message).
   */
  #reportPickRoles(): void {
    const lines: string[] = [];
    for (const [role, definition] of this.#rolesConfig.defined) {
      const why = definition.dispatch === "pick" ? pickUnconfigured(definition) : undefined;
      if (why !== undefined) {
        this.#pickTold.set(role, why);
        lines.push(`${role} ${why}`);
      }
    }
    if (lines.length === 0) {
      return;
    }
    const text = `Routing misconfiguration: ${lines.join("; ")}. Routed as first-available.`;
    this.#log(text);
    void this.#notice("roles", this.#options.ownerChatId, text);
  }

  /**
   * A `pick` role's chooser names the holder that takes a piece of its work
   * (docs/design/roles.md): the owner's handler (`route: deterministic`), or a
   * small model in an available session's plugin (`route: triage`). Resolves
   * with the chosen session's id, or undefined when there is nothing to
   * choose (not a pick role, a lone session, one holder with headroom or none)
   * or the chooser is not configured or failed: the role is then routed as
   * `first-available`, and the owner is told what is wrong, once until it
   * changes or a pick works again.
   */
  async #choosePick(
    role: string,
    work: PickWork,
    user?: Invocation["user"],
  ): Promise<string | undefined> {
    if (role === FRONT_DESK_ROLE) {
      return undefined;
    }
    const definition = this.roleDefinition(role);
    if (definition?.dispatch !== "pick") {
      return undefined;
    }
    const all = this.#attachments.attachedAll();
    if (all.length === 1 && all[0] !== undefined && !this.#roleMatters(all[0])) {
      return undefined;
    }
    const ready = this.#roleHolders(role).filter((holder) => holder.headroom);
    if (ready.length < 2) {
      return undefined;
    }
    const unconfigured = pickUnconfigured(definition);
    if (unconfigured !== undefined) {
      this.#pickFailed(role, unconfigured);
      return undefined;
    }
    const holders: PickHolder[] = ready.map((holder) => ({
      name: this.#sessionName(holder.id, holder.session),
      roles: this.#heldBy(holder.id),
    }));
    const pick: PickInvocation = { role, holders, work };
    const chooser = definition.pick;
    let answer: string;
    try {
      if (chooser?.route === "triage") {
        answer = await this.#triagePick(pick, chooser.instructions, chooser.model);
      } else {
        const run = this.#options.runPick;
        if (chooser?.handler === undefined || run === undefined) {
          throw new Error("this switchboard runs no pick handlers");
        }
        answer = await run(chooser.handler, {
          user: user ?? { id: 0, access: "none" },
          pick,
        });
      }
    } catch (error) {
      this.#pickFailed(
        role,
        `could not pick its holder by ${chooser?.route ?? "its pick"}: ${(error as Error).message}`,
      );
      return undefined;
    }
    const at = holders.findIndex((holder) => holder.name === answer.trim());
    const chosen = at < 0 ? undefined : ready[at];
    if (chosen === undefined) {
      this.#pickFailed(
        role,
        `could not pick its holder by ${chooser?.route ?? "its pick"}: it named "${answer.slice(0, 60)}", not one of ${holders.map((h) => h.name).join(", ")}`,
      );
      return undefined;
    }
    if (this.#pickTold.delete(role)) {
      this.#log(`role ${role}: its pick works again`);
    }
    return chosen.id;
  }

  /**
   * A routing decision with a `pick` role's choice in it: work its route sent
   * to a `pick` role (not a topic's, a reply's or a watch's) goes to the holder
   * the role's chooser names. Other decisions come back as they are.
   */
  async #pickedRoute(
    decision: RouteDecision<Registration>,
    work: PickWork,
    user?: Invocation["user"],
  ): Promise<RouteDecision<Registration>> {
    if (!this.#isPickRoute(decision)) {
      return decision;
    }
    const chosen = await this.#choosePick(decision.role, work, user);
    const target =
      chosen === undefined ? undefined : this.#roleTarget(decision.role, false, chosen);
    return target?.session === undefined ? decision : { ...decision, session: target.session };
  }

  /** Whether a decision sends work to a `pick` role's holder by its route: its chooser names which. */
  #isPickRoute(decision: RouteDecision<Registration>): decision is Extract<
    RouteDecision<Registration>,
    { action: "deliver" }
  > & {
    role: string;
    session: Registration;
  } {
    return (
      decision.action === "deliver" &&
      decision.rule === "target" &&
      decision.role !== undefined &&
      decision.session !== undefined &&
      this.roleDefinition(decision.role)?.dispatch === "pick"
    );
  }

  /**
   * Runs a `pick` role's message delivery after the ones queued before it
   * under the same key (the role and the chat), so a message never overtakes
   * an earlier one waiting for its chooser. The queue is dropped once empty.
   */
  #inPickOrder<T>(key: string, task: () => Promise<T>): Promise<T> {
    const before = this.#pickOrder.get(key) ?? Promise.resolve();
    const run = before.then(task);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.#pickOrder.set(key, settled);
    void settled.then(() => {
      if (this.#pickOrder.get(key) === settled) {
        this.#pickOrder.delete(key);
      }
    });
    return run;
  }

  /** A `pick` role fell back to first-available: logged, and the owner told once per reason. */
  #pickFailed(role: string, why: string): void {
    this.#log(`role ${role} ${why}; routed as first-available`);
    if (this.#pickTold.get(role) === why) {
      return;
    }
    this.#pickTold.set(role, why);
    void this.#notice(
      "roles",
      this.#options.ownerChatId,
      `Routing misconfiguration: ${role} ${why}. Its work goes to the first available holder until its pick works.`,
    );
  }

  /**
   * Asks an available session's plugin (attached, within usage limits; a
   * holder of the role first) to choose by a small model, as tag triage runs:
   * it may run while that session is mid-turn. Resolves with the holder's
   * name; rejects when no session can run it, or no answer comes in time.
   */
  #triagePick(pick: PickInvocation, instructions: string, model?: string): Promise<string> {
    const available = this.#attachments
      .attachedInOrder()
      .filter((session) => this.#attachments.hasHeadroom(session.sessionId))
      // A sandbox session picks only for a role it holds: others' work isn't shown to it.
      .filter(
        (session) =>
          this.#sandboxOf(session.sessionId) === undefined ||
          this.#heldBy(session.sessionId).includes(pick.role),
      );
    const runner =
      available.find((session) => this.#heldBy(session.sessionId).includes(pick.role)) ??
      available[0];
    if (runner === undefined) {
      return Promise.reject(new Error("no available session to run the triage"));
    }
    const waitMs = this.#options.pickTriageMs ?? PICK_TRIAGE_DEADLINE_MS;
    const request = `p${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#pickRequests.delete(request)) {
          reject(
            new Error(
              `no answer from ${this.#sessionName(runner.sessionId, runner)} within ${Math.ceil(waitMs / 1000)} s`,
            ),
          );
        }
      }, waitMs);
      timer.unref();
      this.#pickRequests.set(request, {
        sessionId: runner.sessionId,
        settle: (answer) => {
          clearTimeout(timer);
          this.#pickRequests.delete(request);
          if (answer.holder !== undefined) {
            resolve(answer.holder);
          } else {
            reject(new Error(answer.error ?? "no choice"));
          }
        },
      });
      this.#write(runner.connection, {
        type: "event",
        event: {
          type: "role-pick",
          request,
          ...pick,
          instructions,
          ...(model !== undefined && { model }),
          deadline: Date.now() + waitMs,
        },
      });
    });
  }

  /**
   * `inline.discovery: triage` (docs/design/inline-mode.md, section 3.1): asks
   * an attached session's plugin (within usage limits; the owner's own
   * sessions only, never a sandbox's or an untrusted OS user's: inline
   * queries come from chats no session sees) to map an inline
   * query to one of `keywords` with its small model. The session's own model
   * never sees it. Resolves with the keyword, or undefined when none fits;
   * rejects when no session can run it or no answer came within `waitMs`.
   */
  inlineDiscover(
    ask: { query: string; keywords: { keyword: string; description?: string }[] },
    waitMs: number,
  ): Promise<string | undefined> {
    const runner = this.#attachments
      .attachedInOrder()
      .find(
        (session) =>
          this.#attachments.hasHeadroom(session.sessionId) &&
          this.#sandboxOf(session.sessionId) === undefined &&
          this.#ownerLevel(session.connection),
      );
    if (runner === undefined) {
      return Promise.reject(new Error("no available session to run the triage"));
    }
    const request = `d${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    return new Promise<string | undefined>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#discoverRequests.delete(request)) {
          reject(new Error(`no answer within ${waitMs} ms`));
        }
      }, waitMs);
      timer.unref();
      this.#discoverRequests.set(request, {
        sessionId: runner.sessionId,
        settle: (answer) => {
          clearTimeout(timer);
          this.#discoverRequests.delete(request);
          if (answer.error !== undefined) {
            reject(new Error(answer.error));
          } else {
            resolve(answer.keyword);
          }
        },
      });
      this.#write(runner.connection, {
        type: "event",
        event: {
          type: "inline-discover",
          request,
          query: ask.query,
          keywords: ask.keywords,
          deadline: Date.now() + waitMs,
        },
      });
    });
  }

  /** The attached sessions holding a role, in attach order, with whether each has headroom. */
  #roleHolders(role: string): RoleHolder<Registration>[] {
    return (
      this.#attachments
        // In attach order: which session is the front desk does not change a role's dispatch.
        .attachedInOrder()
        .filter((session) => this.#heldBy(session.sessionId).includes(role))
        .map((session) => {
          const identity = this.#identities.get(session.sessionId)?.id;
          return {
            id: session.sessionId,
            ...(identity !== undefined && { identity }),
            session,
            headroom: this.#attachments.hasHeadroom(session.sessionId),
          };
        })
    );
  }

  /**
   * Where a route's names (`session:` or `role:`, never both) send its work:
   * the session it names, or the role's holder as its dispatch picks.
   * `fanOut`: `all` gives every holder a copy (messages and watch events; a
   * request that needs one answer goes to the first holder only).
   */
  #routeTarget(
    names: RouteNames | undefined,
    fanOut: boolean,
    chosen?: string,
    /** Work no sandbox session may take (a watch's `noSandbox`): its holders are left out. */
    noSandbox = false,
  ): RouteTarget<Registration> | undefined {
    if (names?.role !== undefined && names.session === undefined) {
      return this.#roleTarget(names.role, fanOut, chosen, noSandbox);
    }
    return this.#namedTarget(names?.session);
  }

  /**
   * A role's holder as its dispatch picks (with the others for `all`), or,
   * with none attached, the role alone (its offline rule applies). The front
   * desk role is the front desk. A bot with one session ignores roles: the
   * lone session takes it. `chosen`: the session a `pick` role's chooser named.
   */
  #roleTarget(
    role: string,
    fanOut: boolean,
    chosen?: string,
    noSandbox = false,
  ): RouteTarget<Registration> | undefined {
    const all = this.#attachments.attachedAll();
    const [lone] = all;
    if (
      all.length === 1 &&
      lone !== undefined &&
      !this.#roleMatters(lone) &&
      this.#sandboxOf(lone.sessionId) === undefined &&
      // The owner's own chats go to a secretary role holder only, lone or not.
      (role !== this.#options.secretary?.role() || this.#heldBy(lone.sessionId).includes(role))
    ) {
      // It takes everything; work routed to a role it holds still says so (#255).
      return this.#heldBy(lone.sessionId).includes(role)
        ? { ...this.#sessionTarget(lone), role }
        : this.#sessionTarget(lone);
    }
    if (role === FRONT_DESK_ROLE) {
      const front = this.#attachments.attached;
      if (noSandbox && front !== undefined && this.#sandboxOf(front.sessionId) !== undefined) {
        return { name: role, role };
      }
      return front === undefined ? undefined : { ...this.#sessionTarget(front), role };
    }
    const holders = this.#roleHolders(role).filter(
      (holder) => !noSandbox || this.#sandboxOf(holder.session.sessionId) === undefined,
    );
    if (holders.length === 0) {
      // Nobody holds it: a role nobody ever held has a stand-in take its work
      // (#261, answer 3); one that had holders keeps it (its offline rule).
      // The secretary role's work (the owner's own chats) waits for a holder: no stand-in.
      const standIn =
        this.#roleEverHeld(role) ||
        this.#roleOfflineRule(role) !== "hold" ||
        role === this.#options.secretary?.role()
          ? undefined
          : this.#roleStandIn(role);
      return standIn === undefined
        ? { name: role, role }
        : { ...this.#sessionTarget(standIn), role };
    }
    this.#roleStandIns.delete(role);
    if (holders.every((holder) => !holder.headroom) && this.#roleOfflineRule(role) === "hold") {
      // Every holder is out of limits: the work is kept for the owner to
      // hand over or discard, or until one has headroom (#261, answer 3).
      return { name: role, role };
    }
    const dispatch = this.roleDefinition(role)?.dispatch ?? "first-available";
    const before = this.#roleStates.get(role) ?? {};
    const lead = dispatch === "one-active" ? this.#roleLead(role) : undefined;
    const result = dispatchRole(dispatch, holders, before, lead, chosen);
    this.#roleStates.set(role, result.state);
    if (dispatch === "one-active" && result.state.active !== before.active) {
      this.#roleLeadMoved(
        role,
        before.active,
        result.state.active,
        this.#leadLeftWhy(before.active),
      );
    }
    const [first, ...rest] = result.to;
    if (first === undefined) {
      return { name: role, role };
    }
    return {
      ...this.#sessionTarget(first.session),
      role,
      ...(fanOut && rest.length > 0 && { also: rest.map((holder) => holder.session) }),
    };
  }

  /**
   * The session standing in for a role nobody ever held (#261, answer 3): a
   * generic session with headroom, else any with headroom; the oldest among
   * them. The owner is told once per switch.
   */
  #roleStandIn(role: string): Registration | undefined {
    const available = this.#attachments
      .attachedInOrder()
      .filter((session) => this.#attachments.hasHeadroom(session.sessionId))
      // A sandbox session takes only its own roles' work: it stands in for none.
      .filter((session) => this.#sandboxOf(session.sessionId) === undefined);
    const chosen =
      available.find((session) => this.#heldBy(session.sessionId).length === 0) ?? available[0];
    if (chosen === undefined) {
      this.#roleStandIns.delete(role);
      return undefined;
    }
    if (this.#roleStandIns.get(role) !== chosen.sessionId) {
      this.#roleStandIns.set(role, chosen.sessionId);
      const name = this.#sessionName(chosen.sessionId, chosen);
      void this.#notice(
        "roles",
        this.#options.ownerChatId,
        `${name} stands in for ${role}: no session ever held it.`,
      );
    }
    return chosen;
  }

  /** Why a one-active role's lead moved on from `previous` by itself. */
  #leadLeftWhy(previous: string | undefined): string {
    if (previous === undefined) {
      return "the first session holding the role";
    }
    if (this.#attachments.attachedSession(previous) === undefined) {
      return "the lead left";
    }
    if (!this.#attachments.hasHeadroom(previous)) {
      return "the lead is out of usage limits";
    }
    return "the lead no longer holds the role";
  }

  /**
   * A one-active role's lead moved (roles, step 2), as the front desk's does:
   * logged, and the old and the new lead are told, each only while attached
   * and able to take it in (not out of usage limits). A lone session is not
   * told it leads.
   */
  #roleLeadMoved(
    role: string,
    previous: string | undefined,
    current: string | undefined,
    reason: string,
  ): void {
    this.#log(
      `role ${role}: ${previous === undefined ? "none" : this.#identityOf(previous)} -> ${
        current === undefined ? "none" : this.#identityOf(current)
      }: ${reason}`,
    );
    const holder = (sessionId: string | undefined) =>
      sessionId === undefined
        ? undefined
        : { session: this.#identityOf(sessionId), name: this.#sessionName(sessionId) };
    const from = holder(previous);
    const to = holder(current);
    const moved = {
      role,
      reason,
      ...(from !== undefined && { from }),
      ...(to !== undefined && { to }),
    };
    const before = previous === undefined ? undefined : this.#attachments.attachedSession(previous);
    if (before !== undefined && this.#attachments.hasHeadroom(before.sessionId)) {
      this.#leadBelief.get(before.sessionId)?.delete(role);
      this.#write(before.connection, {
        type: "event",
        event: { type: "role-lead", lead: false, ...moved },
      });
    }
    const now = current === undefined ? undefined : this.#attachments.attachedSession(current);
    if (
      now !== undefined &&
      this.#attachments.hasHeadroom(now.sessionId) &&
      (previous !== undefined || this.#roleMatters(now)) &&
      // A session that already believes it leads the role (it led it when it
      // left, or before the switchboard restarted) is told nothing: nothing changed for it.
      this.#leadBelief.get(now.sessionId)?.has(role) !== true
    ) {
      this.#believesLead(now.sessionId, role);
      this.#write(now.connection, {
        type: "event",
        event: { type: "role-lead", lead: true, ...moved },
      });
    }
  }

  /** Records that a session was told it leads a role. */
  #believesLead(sessionId: string, role: string): void {
    const believed = this.#leadBelief.get(sessionId);
    if (believed === undefined) {
      this.#leadBelief.set(sessionId, new Set([role]));
    } else {
      believed.add(role);
    }
  }

  /**
   * A session that attaches believing it leads one-active roles (it was last
   * told so, by this switchboard or one that ran before a restart) and does not
   * lead one now is told so, once per role, with who leads it: a restarted
   * switchboard has no previous lead to tell. Not a session out of usage limits
   * (it could not take it in).
   */
  #correctStaleLeads(sessionId: string): void {
    const session = this.#attachments.attachedSession(sessionId);
    const believed = this.#leadBelief.get(sessionId);
    if (
      session === undefined ||
      believed === undefined ||
      believed.size === 0 ||
      !this.#attachments.hasHeadroom(sessionId)
    ) {
      return;
    }
    for (const role of [...believed]) {
      const active = this.#roleStates.get(role)?.active;
      if (active === sessionId) {
        continue;
      }
      believed.delete(role);
      const lead = active === undefined ? undefined : this.#attachments.attachedSession(active);
      const to =
        lead === undefined
          ? undefined
          : { session: this.#identityOf(lead.sessionId), name: this.#sessionName(lead.sessionId) };
      this.#log(
        `role ${role}: ${this.#identityOf(sessionId)} reattached believing it led the role; told it does not (${
          to === undefined ? "none" : to.session
        } leads it)`,
      );
      this.#write(session.connection, {
        type: "event",
        event: {
          type: "role-lead",
          lead: false,
          role,
          reason: "the switchboard restarted",
          ...(to !== undefined && { to }),
        },
      });
    }
  }

  /**
   * After sessions came, went or changed roles: each one-active role (but the
   * front desk, which moves by itself) picks its lead again, so a lead that
   * left is replaced and both are told at once, not at the role's next message.
   */
  #reviewRoleLeads(): void {
    for (const [role, definition] of this.#rolesConfig.defined) {
      if (role !== FRONT_DESK_ROLE && definition.dispatch === "one-active") {
        this.#roleTarget(role, false);
      }
    }
  }

  /**
   * Why roles a session's watch names (tag_watch, topic_watch, manage_topics
   * create) can't be routed to: the bot config does not define them, as a
   * config route naming them is refused. Undefined when all are defined.
   */
  #undefinedRole(roles: readonly (string | undefined)[] | undefined): string | undefined {
    const defined = this.#rolesConfig.defined;
    const missing = [...new Set(roles ?? [])].filter(
      (role): role is string => role !== undefined && !defined.has(role),
    );
    if (missing.length === 0) {
      return undefined;
    }
    return `the bot config does not define ${missing.join(", ")}; it defines ${[
      ...defined.keys(),
    ].join(", ")}`;
  }

  /** What happens to a role's work with no holder attached: its `offline:`, else the bot's, else hold. */
  #roleOfflineRule(role: string): OfflineRule {
    return this.roleDefinition(role)?.offline ?? this.#options.offlineRule ?? "hold";
  }

  /**
   * What was held for the roles a session holds (none of their holders was
   * attached) goes to it now, together, as a session's own held messages do.
   */
  #deliverRoleHeld(session: Registration): void {
    for (const role of this.#heldBy(session.sessionId)) {
      if (role === FRONT_DESK_ROLE || !this.#attachments.hasHeadroom(session.sessionId)) {
        // The front desk's kept messages go to the front desk; a session out
        // of limits takes none (they stay kept).
        continue;
      }
      const held = this.#takeHeld(roleHeldKey(role));
      if (held.length === 0) {
        continue;
      }
      this.#offlineTold.delete(roleHeldKey(role));
      this.#deliverHeldItems(held, session, `role ${role}`, undefined, role);
      this.#log(
        `role ${role}: ${held.length} held message(s) delivered to ${this.#identityOf(session.sessionId)}`,
      );
    }
  }

  /**
   * The owner's `/role add|remove <role>` in a session's topic: changes the
   * roles of the session attached under that identity, tells it (its plugin
   * stores them) and moves the front desk if eligibility changed. A detached
   * session is not changed: its plugin's copy would win when it attaches.
   */
  async changeRoles(identity: string, op: "add" | "remove", role: string): Promise<RoleChange> {
    const target = this.#identityTarget(identity);
    if (target.session === undefined) {
      return { status: "not-attached", name: target.name };
    }
    const config = this.#rolesConfig;
    if (role === GENERIC_ROLE) {
      return { status: "generic", name: target.name };
    }
    if (op === "add" && !config.defined.has(role)) {
      return { status: "undefined", name: target.name, role, defined: [...config.defined.keys()] };
    }
    const sessionId = target.session.sessionId;
    const sandboxHeld = this.#sandboxHeld(sessionId);
    if (sandboxHeld !== undefined) {
      // A sandbox session's roles are its profile's and creator's, in the config.
      return { status: "sandbox", name: target.name, held: sandboxHeld };
    }
    // Changing roles starts from what the session holds, its default role included.
    const current = this.#heldBy(sessionId);
    if (op === "add" ? current.includes(role) : !current.includes(role)) {
      return { status: op === "add" ? "already" : "not-held", name: target.name, held: current };
    }
    const next = op === "add" ? [...current, role] : current.filter((held) => held !== role);
    await this.#setRoles(sessionId, next);
    const held = this.#heldBy(sessionId);
    // Clearing a session's roles gives it the bot's default role.
    return {
      status: held.includes(role) && op === "remove" ? "default" : "changed",
      name: target.name,
      held,
    };
  }

  /**
   * Sets an attached session's roles by a person's command: stored, sent to
   * the session (by the owner) unless it set them itself, and the front desk
   * follows its eligibility.
   */
  async #setRoles(sessionId: string, roles: string[], tell = true): Promise<void> {
    this.#roles.set(sessionId, roles);
    const identity = this.#identities.get(sessionId)?.id;
    if (identity !== undefined) {
      this.#storeRoles(identity, roles, true);
    }
    const session = this.#attachments.attachedSession(sessionId);
    if (tell && session !== undefined) {
      this.#write(session.connection, {
        type: "event",
        event: {
          type: "roles",
          roles,
          held: effectiveRoles(roles, this.#rolesConfig),
          guidance: this.#guidance(sessionId),
          by: "owner",
        },
      });
    }
    await this.#apply(
      this.#attachments.setCapable(sessionId, this.#heldBy(sessionId).includes(FRONT_DESK_ROLE)),
    );
    this.#checkCommands();
    if (identity !== undefined) {
      this.#forgetRoleLeads(identity, effectiveRoles(roles, this.#rolesConfig));
    }
    if (session !== undefined) {
      this.#deliverRoleHeld(session);
    }
    this.#checkRoleFit(sessionId);
  }

  /**
   * A session's identity, as `sessions` shows it and `session_send` takes it;
   * the harness's session id only for a session that has none yet.
   */
  #identityOf(sessionId: string): string {
    return this.#noticeIdentity(sessionId)?.id ?? sessionId;
  }

  /** A session's identity, also while the notices about its leaving are made. */
  #noticeIdentity(sessionId: string): { id: string; name: string } | undefined {
    return this.#identities.get(sessionId) ?? this.#leftIdentities.get(sessionId);
  }

  /** A session's name: its identity's, else the label it attached with. */
  #sessionName(sessionId: string, registration?: Registration): string {
    return (
      this.#noticeIdentity(sessionId)?.name ??
      registration?.label ??
      this.#attachments.bySession(sessionId)?.label ??
      sessionId
    );
  }

  /**
   * The messages a session that went away got as the front desk and did not
   * answer go to the front desk now, marked as meant for it (#225, step 5). A
   * session still attached keeps its own: it answers them itself, unless it
   * lost the role for being out of usage limits (step 6).
   */
  #moveRoleQueues(): void {
    const now = Date.now();
    const front = this.#attachments.attached;
    for (const [sessionId, queue] of this.#roleQueue) {
      if (
        this.#attachments.canSend(sessionId) &&
        (sessionId === front?.sessionId || this.#attachments.hasHeadroom(sessionId))
      ) {
        continue;
      }
      this.#roleQueue.delete(sessionId);
      const fresh = queue.filter((queued) => now - queued.at < ROLE_QUEUE_MAX_AGE_MS);
      if (front === undefined || fresh.length === 0) {
        continue;
      }
      for (const { message, name } of fresh) {
        const role = message.role ?? this.#frontDeskRole(front);
        const moved: IncomingMessage = {
          ...message,
          meantFor: message.meantFor ?? {
            session: name ?? "the previous front desk",
            reason: "offline",
          },
          ...(role !== undefined && { role }),
        };
        if (this.#attachments.frontLimited()) {
          this.#hold(FRONT_DESK_KEPT, moved);
          continue;
        }
        this.#write(this.#connectionFor(front, moved), {
          type: "event",
          event: { type: "message", ...moved },
        });
        this.#queueForRole(front.sessionId, moved);
      }
      this.#log(`${fresh.length} unanswered message(s) moved to the front desk`);
    }
  }

  /**
   * Delivers the messages kept for the front desk (none was available, or it
   * was out of limits), once one can take them.
   */
  #releaseLimitHeld(): void {
    const front = this.#attachments.attached;
    if (
      front === undefined ||
      this.#attachments.frontLimited() ||
      this.#keptCount(FRONT_DESK_ROLE) === 0
    ) {
      return;
    }
    const held = this.#takeHeld(FRONT_DESK_KEPT);
    // Together, as any held messages (#225).
    this.#deliverHeldItems(held, front, "the front desk", undefined, this.#frontDeskRole(front));
    for (const text of held) {
      const message = parseHeldMessage(text);
      if (message !== undefined) {
        this.#queueForRole(front.sessionId, message);
      }
    }
    this.#log(`${held.length} message(s) kept for the front desk delivered`);
  }

  /**
   * What multicasts held for attached sessions out of usage goes to them once
   * they have usage again; one that detached gets it when it attaches again,
   * as anything held for it.
   */
  #releaseHeadroomHeld(): void {
    for (const identity of this.#heldUntilHeadroom) {
      const session = this.#attachments
        .attachedAll()
        .find((attached) => this.#identities.get(attached.sessionId)?.id === identity);
      if (session === undefined) {
        this.#heldUntilHeadroom.delete(identity);
        continue;
      }
      if (this.#attachments.hasHeadroom(session.sessionId)) {
        this.#heldUntilHeadroom.delete(identity);
        this.#deliverHeld(identity, session);
      }
    }
  }

  /**
   * The work kept for other roles (none of their holders was available)
   * goes to a holder once one is (#261, answer 3): attached, within limits.
   */
  #releaseRoleKept(): void {
    for (const role of this.#rolesConfig.defined.keys()) {
      if (role === FRONT_DESK_ROLE || this.#keptCount(role) === 0) {
        continue;
      }
      const all = this.#takeHeld(roleHeldKey(role));
      // A watch's events that keep off sandboxes go to a holder outside one.
      const offSandbox = all.filter((text) => keepsOffSandbox(text));
      const held = all.filter((text) => !keepsOffSandbox(text));
      const batches = [
        { items: held, target: held.length === 0 ? undefined : this.#roleTarget(role, true) },
        {
          items: offSandbox,
          target:
            offSandbox.length === 0 ? undefined : this.#roleTarget(role, true, undefined, true),
        },
      ];
      let delivered = 0;
      for (const { items, target } of batches) {
        if (items.length === 0) {
          continue;
        }
        if (target?.session === undefined) {
          for (const text of items) {
            this.#holdText(roleHeldKey(role), text);
          }
          continue;
        }
        for (const session of [target.session, ...(target.also ?? [])]) {
          this.#deliverHeldItems(items, session, `role ${role}`, undefined, role);
        }
        delivered += items.length;
      }
      if (delivered === 0) {
        continue;
      }
      this.#offlineTold.delete(roleHeldKey(role));
      this.#log(`role ${role}: ${delivered} kept message(s) delivered`);
    }
  }

  /** Whether some attached session ever held a role: in memory, else the store's record. */
  #roleEverHeld(role: string): boolean {
    if (this.#everHeld.has(role)) {
      return true;
    }
    let held = false;
    try {
      held = this.#options.sessions?.roleEverHeld?.(role) ?? false;
    } catch (error) {
      this.#log(`reading whether ${role} was held failed: ${(error as Error).message}`);
    }
    if (held) {
      this.#everHeld.add(role);
    }
    return held;
  }

  /**
   * Records the roles the attached sessions hold, the front desk's included:
   * the evidence that a role had holders (#261, answer 3). Not on a bot with
   * one session, which ignores roles.
   */
  #markRolesHeld(): void {
    for (const session of this.#attachments.attachedAll()) {
      if (!this.#roleMatters(session)) {
        continue;
      }
      for (const role of this.#heldBy(session.sessionId)) {
        if (
          this.#everHeld.has(role) ||
          // The front desk counts as held once a session holding it is the
          // front desk (other users' sessions never take it by themselves).
          (role === FRONT_DESK_ROLE && this.#attachments.attached?.sessionId !== session.sessionId)
        ) {
          continue;
        }
        this.#everHeld.add(role);
        try {
          this.#options.sessions?.markRoleHeld?.(role);
        } catch (error) {
          this.#log(`recording that ${role} is held failed: ${(error as Error).message}`);
        }
      }
    }
  }

  /**
   * Whether a session that does not hold the front desk role may stand in
   * for it: no session ever held it, or the bot has one session (roles are
   * ignored then).
   */
  #standInAllowed(): boolean {
    if (!this.#roleEverHeld(FRONT_DESK_ROLE)) {
      return true;
    }
    const all = this.#attachments.attachedAll();
    const [lone] = all;
    return all.length === 1 && lone !== undefined && !this.#roleMatters(lone);
  }

  /** How many messages are kept for a role (the front desk's included). */
  #keptCount(role: string): number {
    const key = roleHeldKey(role);
    let count = 0;
    try {
      count = this.#options.sessions?.heldCount?.(key) ?? 0;
    } catch (error) {
      this.#log(`counting the messages kept for ${role} failed: ${(error as Error).message}`);
    }
    return count + (this.#heldInMemory.get(key)?.length ?? 0);
  }

  /** Notes that what is held under a key changed: a role's kept count is told to `onKept`. */
  #noteKept(identity: string): void {
    if (!identity.startsWith(ROLE_HELD_PREFIX) || this.#options.onKept === undefined) {
      return;
    }
    if (this.#keptDirty.size === 0) {
      queueMicrotask(() => this.#tellKept());
    }
    this.#keptDirty.add(identity.slice(ROLE_HELD_PREFIX.length));
  }

  /** Tells `onKept` the kept counts that changed. */
  #tellKept(): void {
    const roles = [...this.#keptDirty];
    this.#keptDirty.clear();
    for (const role of roles) {
      try {
        this.#options.onKept?.(role, this.#keptCount(role));
      } catch (error) {
        this.#log(`telling the kept count of ${role} failed: ${(error as Error).message}`);
      }
    }
  }

  /** After a start: the roles with kept messages (from the store) get their action messages. */
  #announceKept(): void {
    if (this.#keptAnnounced || this.#options.onKept === undefined) {
      return;
    }
    this.#keptAnnounced = true;
    for (const { role, count } of this.keptRoles()) {
      if (count > 0) {
        this.#noteKept(roleHeldKey(role));
      }
    }
  }

  /** The roles with kept messages and how many (#261, answer 3). */
  keptRoles(): { role: string; count: number }[] {
    const roles = new Set([FRONT_DESK_ROLE, ...this.#rolesConfig.defined.keys()]);
    return [...roles]
      .map((role) => ({ role, count: this.#keptCount(role) }))
      .filter((kept) => kept.count > 0);
  }

  /**
   * The owner hands what is kept for a role to an attached session (#261,
   * answer 3): it gets them together, marked as meant for the role.
   */
  handOverKept(
    role: string,
    sessionId: string,
  ): { ok: true; count: number; name: string } | { ok: false; reason: string } {
    const session = this.#attachments.attachedSession(sessionId);
    if (session === undefined) {
      return { ok: false, reason: "that session is not attached any more" };
    }
    const name = this.#sessionName(sessionId, session);
    const held = this.#takeHeld(roleHeldKey(role));
    this.#offlineTold.delete(roleHeldKey(role));
    if (held.length === 0) {
      return { ok: true, count: 0, name };
    }
    this.#deliverHeldItems(
      held,
      session,
      `role ${role}`,
      { session: role, role, reason: "handoff" },
      role,
    );
    this.#log(`${held.length} message(s) kept for ${role} handed to ${name}`);
    return { ok: true, count: held.length, name };
  }

  /** The owner discards what is kept for a role; returns how many. */
  discardKept(role: string): number {
    const held = this.#takeHeld(roleHeldKey(role));
    this.#offlineTold.delete(roleHeldKey(role));
    if (held.length > 0) {
      this.#log(`${held.length} message(s) kept for ${role} discarded by the owner`);
    }
    return held.length;
  }

  /** The sessions the owner may hand kept messages to: every attached one, by name. */
  handOverTargets(): { sessionId: string; name: string }[] {
    return this.#attachments.attachedAll().map((session) => ({
      sessionId: session.sessionId,
      name: this.#sessionName(session.sessionId, session),
    }));
  }

  /**
   * Keeps a timer for the earliest time an attached session's usage limit
   * lifts: then the front desk fails over (or takes its messages again).
   */
  #armResetTimer(): void {
    const at = this.#attachments.nextReset();
    if (at === this.#resetTimer?.at || this.#closing) {
      return;
    }
    clearTimeout(this.#resetTimer?.timer);
    this.#resetTimer = undefined;
    if (at === undefined) {
      return;
    }
    // A second late: the reading counts as lifted only once its time has passed.
    const delay = Math.min(Math.max(0, at - Date.now()) + 1000, 2 ** 31 - 1);
    const timer = setTimeout(() => {
      this.#resetTimer = undefined;
      void this.#apply(this.#attachments.failOver()).finally(() => this.#checkCommands());
    }, delay);
    timer.unref();
    this.#resetTimer = { at, timer };
  }

  /**
   * Whether a message or press comes from someone other than the owner in a
   * private chat: it always goes to the front desk (#225).
   */
  #notOwner(chat: { id: number; type?: string }, fromId: number): boolean {
    const owner = this.#options.ownerChatId;
    const isPrivate = chat.type === undefined ? chat.id > 0 : chat.type === "private";
    return isPrivate && (chat.id !== owner || fromId !== owner);
  }

  /** The session whose own topic the owner's message is in (rule 1). */
  #topicTarget(message: IncomingMessage): RouteTarget<Registration> | undefined {
    const topics = this.#options.sessionTopics;
    const threadId = message.chat.threadId;
    if (topics === undefined || threadId === undefined || !this.#forRunner(message, threadId)) {
      return undefined;
    }
    const identity = topics.identityOf(threadId);
    return identity === undefined || this.#walledOffIdentity(identity)
      ? undefined
      : this.#identityTarget(identity);
  }

  /** A session by identity, attached or away. */
  #identityTarget(identity: string): RouteTarget<Registration> {
    const session = this.#attachedUnder(identity, "");
    const name =
      (session === undefined ? undefined : this.#identities.get(session.sessionId)?.name) ??
      this.#ownTopics.get(identity)?.name ??
      this.#identityName(identity) ??
      "This session";
    return { identity, name, ...(session !== undefined && { session }) };
  }

  /**
   * The session a route names (`session:`, #225), by its name: an attached
   * session going by it, else one away that does (its own topic's name, then
   * the store's identities, the most recently seen first). Undefined when no
   * session goes by it: the route then goes where it would without a name.
   */
  #namedTarget(name: string | undefined): RouteTarget<Registration> | undefined {
    if (name === undefined) {
      return undefined;
    }
    const found = this.#findNamed(name);
    const key = name.toLowerCase();
    if (found !== undefined) {
      this.#unknownTargets.delete(key);
      return found;
    }
    if (!this.#unknownTargets.has(key)) {
      this.#unknownTargets.set(key, name);
      this.#log(
        `a route names session ${JSON.stringify(name)}, but no session goes by that name: it goes where it would without one`,
      );
    }
    return undefined;
  }

  /**
   * The session names routes give (the config's, the watches', and those
   * met while routing) that no session goes by now (#225), for status and
   * doctor.
   */
  unknownTargets(): string[] {
    const names = new Map<string, string>();
    const add = (name: string | undefined): void => {
      if (name !== undefined && !names.has(name.toLowerCase())) {
        names.set(name.toLowerCase(), name);
      }
    };
    for (const name of this.#options.configuredTargets?.() ?? []) {
      add(name);
    }
    for (const watch of this.tagWatches) {
      add(watch.session);
      add(watch.stranger?.session);
    }
    for (const watch of this.topicWatches) {
      add(watch.session);
      add(watch.stranger?.session);
    }
    for (const name of this.#unknownTargets.values()) {
      add(name);
    }
    return [...names.values()].filter((name) => this.#findNamed(name) === undefined);
  }

  /** The session going by a name, attached or away; no log. */
  #findNamed(name: string): RouteTarget<Registration> | undefined {
    const key = name.toLowerCase();
    for (const session of this.#attachments.attachedAll()) {
      const own = this.#identities.get(session.sessionId)?.name ?? session.label;
      if (own.toLowerCase() === key) {
        return this.#sessionTarget(session);
      }
    }
    for (const [identity, topic] of this.#ownTopics) {
      if ((this.#identityName(identity) ?? topic.name).toLowerCase() === key) {
        return this.#identityTarget(identity);
      }
    }
    let stored: { id: string; name: string } | undefined;
    try {
      stored = this.#options.sessions?.identitiesNamed?.(name)[0];
    } catch (error) {
      this.#log(`looking up session ${JSON.stringify(name)} failed: ${(error as Error).message}`);
    }
    return stored === undefined ? undefined : this.#identityTarget(stored.id);
  }

  /** An attached session as a routing target. */
  #sessionTarget(session: Registration): RouteTarget<Registration> {
    const identity = this.#identities.get(session.sessionId);
    return {
      ...(identity !== undefined && { identity: identity.id }),
      name: identity?.name ?? session.label,
      session,
    };
  }

  /**
   * The session that made something (a message, poll, widget, app), attached
   * or away: by the identity the store recorded (which outlives a switchboard
   * restart and a harness's new session id), else by the harness session
   * this switchboard remembers, while it is attached.
   */
  #madeByTarget(key: string): RouteTarget<Registration> | undefined {
    let identity: string | undefined;
    try {
      identity = this.#options.sessions?.madeBy?.(key);
    } catch (error) {
      this.#log(`reading who made ${key} failed: ${(error as Error).message}`);
    }
    if (identity !== undefined) {
      return this.#identityTarget(identity);
    }
    const sessionId = this.#created.get(key);
    const session =
      sessionId === undefined ? undefined : this.#attachments.attachedSession(sessionId);
    return session === undefined ? undefined : this.#sessionTarget(session);
  }

  /**
   * The session a widget's requests go to (`session:`, #225), as its maker
   * and the config name it: the maker's widget_handler choice for the type,
   * else the config's for the type, else the maker's default choice, else the
   * config's default; the same order as the handler itself is picked in.
   */
  widgetTarget(
    widget: { type: string; chatId: number; messageId: number },
    config: WidgetsConfig | undefined,
  ): RouteNames {
    let identity: string | undefined;
    try {
      identity = this.#options.sessions?.madeBy?.(createdKey(widget.chatId, widget.messageId));
    } catch {
      identity = undefined;
    }
    if (identity === undefined) {
      const sessionId = this.#created.get(createdKey(widget.chatId, widget.messageId));
      identity = sessionId === undefined ? undefined : this.#identities.get(sessionId)?.id;
    }
    let own: { type?: string; default?: string } = {};
    if (identity !== undefined) {
      try {
        own = widgetTargetSetting(this.#options.sessions?.settings(identity), widget.type);
      } catch {
        own = {};
      }
    }
    const forType = config?.types[widget.type];
    if (own.type !== undefined) {
      return { session: own.type };
    }
    if (named(forType)) {
      return routeNames(forType);
    }
    if (own.default !== undefined) {
      return { session: own.default };
    }
    return routeNames(config?.default);
  }

  /** The offline rule for a session: its own setting, else the bot's, else hold. */
  #offlineRule(identity: string): OfflineRule {
    let own: OfflineRule | undefined;
    try {
      own = offlineSetting(this.#options.sessions?.settings(identity));
    } catch {
      own = undefined;
    }
    return own ?? this.#options.offlineRule ?? "hold";
  }

  /**
   * The first message held for an away session gets one short reply, in the
   * owner's chat only (the topic or thread it was written in).
   */
  async #tellOffline(identity: string, name: string, chat: ChatRef, text?: string): Promise<void> {
    if (chat.id !== this.#options.ownerChatId || this.#offlineTold.has(identity)) {
      return;
    }
    this.#offlineTold.add(identity);
    try {
      await this.#options.messenger.send(
        chat.id,
        text ?? offlineReply(name),
        chat.threadId,
        "switchboard",
      );
    } catch (error) {
      this.#log(
        `telling the owner session ${identity} is away failed: ${(error as Error).message}`,
      );
    }
  }

  /** An identity's stored name, if the store knows it. */
  #identityName(identity: string): string | undefined {
    try {
      return this.#options.sessions?.identity?.(identity)?.name;
    } catch {
      return undefined;
    }
  }

  /**
   * Holds a message (or, wrapped as `{ heldEvent }`, an event) for the away
   * session under an identity, in the store when there is one.
   */
  #hold(identity: string, item: IncomingMessage | { heldEvent: RoutedEvent }): void {
    this.#holdText(identity, JSON.stringify(item));
  }

  /** Holds an item already in its stored form (JSON). */
  #holdText(identity: string, text: string): void {
    this.#noteKept(identity);
    const hold = this.#options.sessions?.hold;
    if (hold !== undefined) {
      try {
        hold.call(this.#options.sessions, identity, text);
        return;
      } catch (error) {
        this.#log(`holding a message for session ${identity} failed: ${(error as Error).message}`);
      }
    }
    const held = this.#heldInMemory.get(identity) ?? [];
    held.push(text);
    held.splice(0, Math.max(0, held.length - MAX_HELD_IN_MEMORY));
    this.#heldInMemory.set(identity, held);
  }

  /** Takes what was held for an identity (the store's, then memory's), oldest first. */
  #takeHeld(identity: string): string[] {
    let held: string[] = [];
    try {
      held = this.#options.sessions?.takeHeld?.(identity) ?? [];
    } catch (error) {
      this.#log(
        `reading the messages held for session ${identity} failed: ${(error as Error).message}`,
      );
    }
    held.push(...(this.#heldInMemory.get(identity) ?? []));
    this.#heldInMemory.delete(identity);
    if (held.length > 0) {
      this.#noteKept(identity);
    }
    return held;
  }

  /** Delivers what was held for an identity to the session now attached under it. */
  #deliverHeld(identity: string, session: Registration): void {
    const held = this.#takeHeld(identity);
    this.#deliverHeldItems(held, session, identity);
    if (held.length > 0) {
      this.#log(`session ${identity}: ${held.length} held message(s) delivered`);
    }
  }

  /**
   * Delivers held items to a session (#225): events one by one, as they
   * came; messages for its runner one by one too (the owner's own turns);
   * the rest together, as one `held-messages` event when there are several,
   * so the session reads them as a whole (they may contradict or cancel each
   * other). `meantFor` marks messages handed over from another session;
   * `role`, work kept for a role, which says so where it does not yet (#255).
   */
  #deliverHeldItems(
    held: string[],
    session: Registration,
    from: string,
    meantFor?: MeantFor,
    role?: string,
  ): void {
    const batch: IncomingMessage[] = [];
    for (const text of held) {
      let parsed: IncomingMessage | { heldEvent: RoutedEvent };
      try {
        parsed = JSON.parse(text) as IncomingMessage | { heldEvent: RoutedEvent };
      } catch {
        this.#log(`a message held for session ${from} is unreadable; dropped`);
        continue;
      }
      if ("heldEvent" in parsed) {
        let event = parsed.heldEvent;
        if (
          event.type === "watch-event" &&
          event.watch.noSandbox === true &&
          this.#sandboxOf(session.sessionId) !== undefined
        ) {
          // Never a sandbox's: a role's stays kept for a holder outside one.
          if (role !== undefined) {
            this.#holdText(roleHeldKey(role), text);
          } else {
            this.#log(
              `a ${event.watch.source} watch event held for ${from} was kept from a sandbox`,
            );
          }
          continue;
        }
        if (event.type === "session-message") {
          // Its files, if any, only for a session that can receive them; the sender is told.
          const original = event;
          const given = this.#filesFor(session.sessionId, original);
          event = given.event;
          if (given.withheld !== undefined) {
            this.#tellFilesNotReceived(original, session, given.withheld);
          }
        }
        this.#write(session.connection, {
          type: "event",
          event:
            role === undefined || event.asRole !== undefined ? event : { ...event, asRole: role },
        });
        continue;
      }
      const message: IncomingMessage = {
        ...parsed,
        ...(meantFor !== undefined && { meantFor }),
        ...(role !== undefined && parsed.role === undefined && { role }),
      };
      const connection = this.#connectionFor(session, message);
      if (connection !== session.connection) {
        this.#write(connection, { type: "event", event: { type: "message", ...message } });
        continue;
      }
      batch.push(message);
    }
    const [only] = batch;
    if (batch.length === 1 && only !== undefined) {
      this.#write(session.connection, { type: "event", event: { type: "message", ...only } });
    } else if (batch.length > 1) {
      this.#write(session.connection, {
        type: "event",
        event: { type: "held-messages", messages: batch },
      });
    }
  }

  /**
   * The owner hands what is held for one session to another (#225): both
   * named by name (or identity). An attached target gets it now, as one
   * batch; one that is away has it held for it instead. Returns how many.
   */
  handOffHeld(
    from: string,
    to: string,
  ):
    | { ok: true; count: number; from: string; to: string; delivered: boolean }
    | {
        ok: false;
        reason: string;
      } {
    const source = this.#findNamed(from) ?? this.#identityByIdOrUndefined(from);
    if (source?.identity === undefined) {
      return { ok: false, reason: `no session goes by ${JSON.stringify(from)}` };
    }
    const target = this.#findNamed(to) ?? this.#identityByIdOrUndefined(to);
    if (target === undefined) {
      return { ok: false, reason: `no session goes by ${JSON.stringify(to)}` };
    }
    if (target.identity === source.identity) {
      return { ok: false, reason: "that is the same session" };
    }
    const held = this.#takeHeld(source.identity);
    const meantFor: MeantFor = { session: source.name, reason: "handoff" };
    const counted = { count: held.length, from: source.name, to: target.name };
    if (held.length === 0) {
      return { ok: true, ...counted, delivered: false };
    }
    if (target.session !== undefined) {
      this.#deliverHeldItems(held, target.session, source.identity, meantFor);
      this.#log(`${held.length} held message(s) of ${source.name} handed to ${target.name}`);
      return { ok: true, ...counted, delivered: true };
    }
    if (target.identity === undefined) {
      // Not attached and no identity to hold for: they stay with the source.
      for (const text of held) {
        this.#holdText(source.identity, text);
      }
      return {
        ok: false,
        reason: `${target.name} is not attached and has no identity to hold for`,
      };
    }
    for (const text of held) {
      let item: unknown;
      try {
        item = JSON.parse(text);
      } catch {
        continue;
      }
      const marked =
        item !== null && typeof item === "object" && !("heldEvent" in item)
          ? { ...(item as IncomingMessage), meantFor }
          : item;
      this.#holdText(target.identity, JSON.stringify(marked));
    }
    this.#log(`${held.length} held message(s) of ${source.name} now held for ${target.name}`);
    return { ok: true, ...counted, delivered: false };
  }

  /** An identity by its id, as a target, when the store or a topic knows it. */
  #identityByIdOrUndefined(id: string): RouteTarget<Registration> | undefined {
    const known =
      this.#ownTopics.has(id) ||
      [...this.#identities.values()].some((identity) => identity.id === id) ||
      this.#identityName(id) !== undefined;
    return known ? this.#identityTarget(id) : undefined;
  }

  /**
   * A sandbox session's topic name while its creator has not connected yet:
   * its name, marked; undefined for any other session.
   */
  #notConnectedLabel(sessionId: string, name: string): string | undefined {
    const sandbox = this.#sandboxOf(sessionId);
    if (sandbox === undefined || this.#creatorConnected(sandbox.profile, sandbox.creator)) {
      return undefined;
    }
    const creator =
      sandbox.creator === undefined
        ? undefined
        : this.#options.sandboxes?.creators.get(sandbox.creator);
    return `${name} · ${creator?.name ?? "its creator"} not connected yet`;
  }

  /** Brings the sessions' own topics up to date; runs one at a time, again when asked meanwhile. */
  #syncTopics(): void {
    const topics = this.#options.sessionTopics;
    if (topics === undefined || this.#closing) {
      return;
    }
    if (this.#syncing) {
      this.#syncAgain = true;
      return;
    }
    this.#syncing = true;
    void this.#runTopicSync(topics).finally(() => {
      this.#syncing = false;
      if (this.#syncAgain) {
        this.#syncAgain = false;
        this.#syncTopics();
      }
    });
  }

  /**
   * Threaded DMs per session (#225, step 3). With two sessions attached or
   * more, the bot's private-chat topics are turned on and each attached
   * session gets its own topic, named after its identity (a hosted
   * session's topic becomes its identity's). A session that comes back gets
   * 🟢 on its topic and what was held for it; one that went away gets 🔴. A
   * single session makes no topics: threaded DMs stay opt-in.
   */
  async #runTopicSync(topics: SessionTopics): Promise<void> {
    try {
      const attached = this.#attachments.attachedAll();
      const live = new Map<string, { name: string; session: Registration; label?: string }>();
      let waiting = false;
      for (const session of attached) {
        const identity = this.#identities.get(session.sessionId);
        // A sandbox gets a topic in the owner's DM only where the owner opted in (owner-terminal),
        // or while its creator has not connected yet: until then that topic is its terminal.
        if (identity !== undefined && !this.#walledOff(session.sessionId)) {
          const label = this.#notConnectedLabel(session.sessionId, identity.name);
          waiting ||= label !== undefined;
          live.set(identity.id, {
            name: identity.name,
            session,
            ...(label !== undefined && { label }),
          });
        }
      }
      const threaded = (live.size >= 2 || waiting) && (await topics.enable());
      for (const [identity, { name, session, label: waitingLabel }] of live) {
        const runner = this.#runners.get(session.sessionId);
        let threadId = topics.known(identity);
        if (threadId === undefined && this.#runnersLinking.has(session.sessionId)) {
          // Its runner is linking: the topic it finds or makes is this session's (synced again then).
          continue;
        }
        if (threadId === undefined && runner?.threadId !== undefined) {
          topics.adopt(identity, runner.threadId);
          threadId = runner.threadId;
          // Its topic by name is its identity's own now: nothing to move.
          delete runner.byName;
        } else if (threadId === undefined && threaded) {
          threadId = await topics.ensure(identity, waitingLabel ?? name);
        }
        if (threadId === undefined) {
          continue;
        }
        if (
          runner?.byName !== undefined &&
          runner.threadId !== undefined &&
          runner.threadId !== threadId
        ) {
          // Its runner linked in a topic by its name before the identity was known (an older
          // runner after a new conversation): it moves to the identity's own topic.
          this.#moveRunner(session.sessionId, runner, threadId);
        }
        const label = waitingLabel ?? runner?.name ?? name;
        const state = this.#ownTopics.get(identity);
        if (state?.online === true && state.threadId === threadId && state.name === label) {
          continue;
        }
        this.#ownTopics.set(identity, { threadId, name: label, online: true });
        this.#offlineTold.delete(identity);
        this.#setTopicStatus(threadId, label, "online");
        // Only while it is still attached under that identity.
        if (this.#identities.get(session.sessionId)?.id === identity) {
          this.#deliverHeld(identity, session);
        }
      }
      for (const [identity, state] of this.#ownTopics) {
        if (state.online && !live.has(identity)) {
          state.online = false;
          this.#setTopicStatus(state.threadId, state.name, "offline");
        }
      }
    } catch (error) {
      this.#log(`updating the sessions' topics failed: ${(error as Error).message}`);
    }
  }

  /**
   * The thread a session's message to the owner's chat goes to when it names
   * none (#225, step 3): its own topic, when it has one.
   */
  /**
   * The attribution line a session's post starts with, if it gets one
   * (docs/design/fan-out.md, "Attribution"):
   *
   * - in the owner's private chat, every post outside the session's own
   *   topic (General, another session's topic, Status); none in its own
   *   topic, nor while it has no topic there (one session: no topics);
   * - in groups, only answers to the owner's `@all`;
   * - never in other people's private chats, nor ephemeral posts.
   *
   * `reply` for a post that answers a message: a fan-out answer, or one
   * where the session was handed a message since it last posted there.
   */
  #attributionFor(
    sessionId: string,
    chatId: number,
    threadId: number | undefined,
    post: { answersFanOut: boolean; ephemeral: boolean },
  ): string | undefined {
    const answered = this.#takeDelivered(sessionId, chatId, threadId);
    if (post.ephemeral) {
      return undefined;
    }
    if (chatId === this.#options.ownerChatId) {
      const identity = this.#identities.get(sessionId)?.id;
      const own = identity === undefined ? undefined : this.#options.sessionTopics?.known(identity);
      if (own === undefined || threadId === own) {
        return undefined;
      }
    } else if (!(chatId < 0 && post.answersFanOut)) {
      return undefined;
    }
    return attributionLine(
      this.#sessionName(sessionId),
      this.#models.get(sessionId),
      post.answersFanOut || answered,
    );
  }

  /** The session an event goes to over a connection: its bridge's or its runner's. */
  #sessionOfConnection(connection: ConnectionId): string | undefined {
    return this.#attachments.registration(connection)?.sessionId ?? this.#runnerSession(connection);
  }

  /**
   * Notes what an event delivered to a session does to its work (see #work):
   * the latest event that starts work says whom it works for
   * (docs/design/multi-session.md#trust-between-sessions).
   */
  #noteWork(connection: ConnectionId, event: RoutedEvent): void {
    let start: ReturnType<typeof workStartOf>;
    try {
      start = workStartOf(event, {
        ownerId: this.#options.ownerChatId,
        ...(this.#options.accessOf !== undefined && { accessOf: this.#options.accessOf }),
        isCreator: (userId) => this.#options.sandboxes?.creators.has(userId) === true,
      });
    } catch (error) {
      // Whom it works for is unknown now (never an earlier person's): delivered all the same.
      this.#log(`attributing a ${event.type} event failed: ${(error as Error).message}`);
      start = { start: { kind: "unknown" } };
    }
    if (start === undefined) {
      return;
    }
    const sessionId = this.#sessionOfConnection(connection);
    if (sessionId === undefined) {
      return;
    }
    // An answer to the session's own message leaves where replies to its posts go.
    const requester =
      start.keepRequester === true ? this.#work.get(sessionId)?.requester : start.requester;
    this.#setWork(sessionId, start.start, requester, workRoleOf(event));
  }

  /** Notes what an event delivered to a session starts of its metered work (see #usageTriggers). */
  #noteTrigger(connection: ConnectionId, event: RoutedEvent): void {
    const sessionId = this.#sessionOfConnection(connection);
    if (sessionId === undefined) {
      return;
    }
    try {
      this.#usageTriggers.delivered(
        sessionId,
        triggerOf(event, {
          ownerId: this.#options.ownerChatId,
          isCreator: (userId) => this.#options.sandboxes?.creators.has(userId) === true,
        }),
      );
    } catch (error) {
      // Its work stays put down to what came before: metered all the same.
      this.#log(`attributing a ${event.type} event's usage failed: ${(error as Error).message}`);
    }
  }

  /** Records whom a session's current work is for (see #work). */
  #setWork(
    sessionId: string,
    attribution: WorkAttribution,
    requester?: string,
    role?: string,
  ): void {
    this.#work.delete(sessionId);
    this.#work.set(sessionId, {
      attribution,
      ...(requester !== undefined && { requester }),
      ...(role !== undefined && { role }),
    });
    while (this.#work.size > MAX_WORK) {
      const oldest = this.#work.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#work.delete(oldest);
    }
  }

  /**
   * Records whom a spawn is for (docs/design/multi-session.md#trust-between-sessions),
   * under the id issued for it: the spawned session presents the id when it
   * attaches, and its work starts with this.
   */
  #noteSpawnWork(spawnId: string, attribution: WorkAttribution): void {
    const store = this.#options.sessions;
    if (store?.noteSpawn !== undefined) {
      try {
        store.noteSpawn(spawnId, attribution);
        return;
      } catch (error) {
        this.#log(`recording whom a spawn is for failed: ${(error as Error).message}`);
      }
    }
    this.#spawnWork.set(spawnId, { attribution });
  }

  /** Drops spawns' records: discarded by their runner, or never started. */
  #forgetSpawnWork(spawnIds: readonly string[]): void {
    for (const spawnId of spawnIds) {
      this.#spawnWork.delete(spawnId);
    }
    try {
      this.#options.sessions?.forgetSpawns?.(spawnIds);
    } catch (error) {
      this.#log(`dropping spawns' records failed: ${(error as Error).message}`);
    }
  }

  /**
   * A session presenting a spawn id on attach: when the id is one this
   * switchboard issued and nothing has started the session's work yet, its
   * work starts with whom the spawn is for. The id is only a key: an unknown
   * one changes nothing.
   */
  #takeSpawnWork(sessionId: string, spawnId: string, identity: string | undefined): void {
    let found: { attribution: WorkAttribution; identity?: string } | undefined;
    try {
      found = this.#options.sessions?.spawnWork?.(spawnId);
      if (found !== undefined && identity !== undefined && found.identity === undefined) {
        this.#options.sessions?.claimSpawn?.(spawnId, identity);
      }
    } catch (error) {
      this.#log(`reading whom a spawn is for failed: ${(error as Error).message}`);
    }
    if (found === undefined) {
      found = this.#spawnWork.get(spawnId);
      if (found !== undefined && identity !== undefined && found.identity === undefined) {
        found.identity = identity;
      }
    }
    if (found === undefined || this.#work.has(sessionId)) {
      return;
    }
    this.#setWork(sessionId, found.attribution);
  }

  /**
   * What a session message a session sends carries about it: whom its
   * current work is for (unknown when nothing delivered started it) and the
   * roles it holds now. Never the sending session's own word.
   */
  #senderStamp(sessionId: string): { attribution: WorkAttribution; senderRoles: string[] } {
    return {
      attribution: this.#work.get(sessionId)?.attribution ?? { kind: "unknown" },
      senderRoles: this.#heldBy(sessionId),
    };
  }

  /**
   * A session message as its recipient takes it: instructions or data, by
   * the recipient's roles' `instructions-from` and the sender's roles and
   * attribution it carries. One from before attributions (held over an
   * upgrade) is left as it is: data.
   */
  #treated(
    connection: ConnectionId,
    event: Extract<RoutedEvent, { type: "session-message" }>,
  ): Extract<RoutedEvent, { type: "session-message" }> {
    const { treatment: _treatment, trust: _trust, ...rest } = event;
    if (event.attribution === undefined) {
      return rest;
    }
    const sessionId = this.#sessionOfConnection(connection);
    const recipientRoles = sessionId === undefined ? [] : this.#heldBy(sessionId);
    const treated = treatmentOf(
      recipientRoles,
      event.senderRoles ?? [],
      event.attribution,
      this.#rolesConfig,
    );
    return treated.treatment === "instructions"
      ? { ...rest, treatment: "instructions", trust: treated.trust }
      : { ...rest, treatment: "data" };
  }

  /** Notes which session a message was handed to (see #handedTo). */
  #noteHanded(chatId: number, messageId: number, sessionId: string): void {
    const key = `${chatId}:${messageId}`;
    this.#handedTo.delete(key);
    this.#handedTo.set(key, sessionId);
    while (this.#handedTo.size > MAX_HANDED_MESSAGES) {
      const oldest = this.#handedTo.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#handedTo.delete(oldest);
    }
  }

  /** The session a message was handed to, while it is remembered. */
  handedTo(chatId: number, messageId: number): string | undefined {
    return this.#handedTo.get(`${chatId}:${messageId}`);
  }

  /**
   * Tells the session holding a queued message of a press on its buttons
   * (#214): its runner when it holds it, else its bridge. False when neither
   * is connected.
   */
  tellQueueAction(
    holder: string,
    action: QueueAction,
    ref: { chatId: number; messageId: number },
  ): boolean {
    return this.#toHolder(holder, {
      type: "queue-action",
      action,
      chatId: ref.chatId,
      messageId: ref.messageId,
    });
  }

  /**
   * An edit of a message a session got (#214): to the holder while it is
   * queued (`holder`, {@link queueHolder}'s), else to the session's plugin.
   * False when it can't be reached.
   */
  deliverEdit(
    to: { holder: string } | { sessionId: string },
    event: Extract<SessionEvent, { type: "message-edit" }>,
  ): boolean {
    return this.#toHolder("holder" in to ? to.holder : queueHolder(to.sessionId, "plugin"), event);
  }

  #toHolder(holder: string, event: SessionEvent): boolean {
    const [sessionId, via] = splitQueueHolder(holder);
    const runner = this.#runners.get(sessionId);
    const connection =
      via === "runner" ? runner?.connection : this.#attachments.bySession(sessionId)?.connection;
    if (connection === undefined || !this.#connections.has(connection)) {
      return false;
    }
    this.#write(connection, { type: "event", event });
    return true;
  }

  /** Notes where a message was handed to a session (see #deliveredTo). */
  #noteDelivered(connection: ConnectionId, event: RoutedEvent): void {
    const messages =
      event.type === "message" ? [event] : event.type === "held-messages" ? event.messages : [];
    if (messages.length === 0) {
      return;
    }
    const sessionId =
      this.#attachments.registration(connection)?.sessionId ?? this.#runnerSession(connection);
    if (sessionId === undefined) {
      return;
    }
    this.#sandboxActive(sessionId, "lastInAt");
    let places = this.#deliveredTo.get(sessionId);
    if (places === undefined) {
      places = new Set();
      this.#deliveredTo.set(sessionId, places);
    }
    let latest = this.#latestDelivered.get(sessionId);
    if (latest === undefined) {
      latest = new Map();
      this.#latestDelivered.set(sessionId, latest);
    }
    for (const message of messages) {
      this.#noteHandoffable(sessionId, message);
      const place = placeKey(message.chat.id, message.chat.threadId);
      places.add(place);
      // Moved to the end, so the oldest places go first.
      latest.delete(place);
      latest.set(place, {
        messageId: message.ephemeral === undefined ? message.messageId : undefined,
        at: Date.now(),
        posted: false,
      });
      if (message.messageId !== undefined && message.ephemeral === undefined) {
        this.#noteHanded(message.chat.id, message.messageId, sessionId);
        this.#options.observe?.({
          type: "delivered",
          chatId: message.chat.id,
          ...(message.chat.threadId !== undefined && { threadId: message.chat.threadId }),
          messageId: message.messageId,
          session: this.#observedSession(sessionId),
        });
      }
    }
    while (latest.size > MAX_DELIVERED_PLACES) {
      const oldest = latest.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      latest.delete(oldest);
    }
    // Bounded: the oldest places go first.
    while (places.size > MAX_DELIVERED_PLACES) {
      const oldest = places.values().next().value;
      if (oldest === undefined) {
        break;
      }
      places.delete(oldest);
    }
  }

  /**
   * The message a session's post in a place replies to (docs/messages.md#replies):
   * the one it names, the latest handed to the session there (`latest`, or by
   * default while that one is being answered: within REPLY_WINDOW_MS and no
   * post of the session's there since; in a private chat only when the
   * conversation went on after it), or none. An error when `latest` has
   * nothing to reply to.
   */
  #replyFor(
    sessionId: string,
    chatId: number,
    threadId: number | undefined,
    choice: ReplyChoice | undefined,
  ): { replyTo?: number } | { error: string } {
    if (choice === "none") {
      return {};
    }
    if (typeof choice === "number") {
      return { replyTo: choice };
    }
    const latest = this.#latestDelivered.get(sessionId)?.get(placeKey(chatId, threadId));
    if (choice === "latest") {
      const where = `chat ${chatId}${threadId === undefined ? "" : ` (thread ${threadId})`}`;
      if (latest === undefined) {
        return {
          error: `no message was handed to this session in ${where}: give reply_to a message id, or leave it out`,
        };
      }
      if (latest.messageId === undefined) {
        return {
          error: `the latest message in ${where} was ephemeral: answer it without reply_to (it goes back ephemerally)`,
        };
      }
      return { replyTo: latest.messageId };
    }
    if (
      latest === undefined ||
      latest.messageId === undefined ||
      latest.posted ||
      Date.now() - latest.at > REPLY_WINDOW_MS
    ) {
      return {};
    }
    // In a private chat (a session's topic there too) an answer that follows
    // its message needs no reply; one after other messages (the person's, the
    // bot's, another session's) does, or it reads as answering the wrong one.
    if (chatId > 0 && this.#options.newerMessage?.(chatId, threadId, latest.messageId) !== true) {
      return {};
    }
    return { replyTo: latest.messageId };
  }

  /** Notes a public post of a session's in a place: the default reply there is used up. */
  #notePosted(sessionId: string, chatId: number, threadId: number | undefined): void {
    const latest = this.#latestDelivered.get(sessionId)?.get(placeKey(chatId, threadId));
    if (latest !== undefined) {
      latest.posted = true;
    }
  }

  /** Whether the session was handed a message in a place since it last posted there; forgets it. */
  /**
   * Keeps a message routed to a session, so its triage can hand it to a role
   * until the session answers in that chat. Not a copy of the owner's `@all`,
   * nor a message with no id.
   */
  #noteHandoffable(sessionId: string, delivered: IncomingMessage): void {
    if (delivered.messageId === undefined || delivered.fanOut !== undefined) {
      return;
    }
    const { type: _type, ...message } = delivered as IncomingMessage & { type?: string };
    let kept = this.#handoffable.get(sessionId);
    if (kept === undefined) {
      kept = new Map();
      this.#handoffable.set(sessionId, kept);
    }
    const key = createdKey(message.chat.id, delivered.messageId);
    kept.delete(key);
    kept.set(key, { message, at: Date.now() });
    while (kept.size > MAX_HANDOFFABLE) {
      const oldest = kept.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      kept.delete(oldest);
    }
  }

  /**
   * The session's triage hands a message routed to it to a role's holder
   * (`delegation.triage.handoff`): the message goes on as the person's own,
   * to the holder the role's dispatch picks, as if routed there from the
   * chat, marked with who handed it on. Refused (a reason) for a role not
   * in the bot's `handoff:` map, a message not routed to this session or
   * answered already (or past {@link HANDOFF_WINDOW_MS}), a session that holds
   * the role itself, or a role with no holder available: the message then
   * stays with this session. A role with no holder available and an
   * `unavailable:` entry takes the message instead: its answer is sent and
   * the owner warned, as set, and it goes nowhere.
   */
  async #handOffMessage(
    sessionId: string,
    chatId: number,
    messageId: number,
    role: string,
    holder?: string,
  ): Promise<HandedOff | string> {
    const allowed = this.#options.botSettings?.().delegate?.triage?.handoff ?? [];
    const entry = allowed.find((candidate) => candidate.role === role);
    if (entry === undefined) {
      return `${role} is not a role the bot's delegation.triage.handoff names`;
    }
    const kept = this.#handoffable.get(sessionId);
    const key = createdKey(chatId, messageId);
    const record = kept?.get(key);
    if (record === undefined || Date.now() - record.at > HANDOFF_WINDOW_MS) {
      kept?.delete(key);
      return `message ${messageId} in chat ${chatId} was not routed to this session, or it was answered already`;
    }
    const from = this.#sessionName(sessionId, this.#attachments.bySession(sessionId));
    if (this.#heldBy(sessionId).includes(role)) {
      return `${from} holds ${role} itself`;
    }
    const { role: _role, meantFor: _meantFor, ...message } = record.message;
    const taken = () => {
      // From now on it is not this session's: it neither answers nor moves it on.
      kept?.delete(key);
      const queue = this.#roleQueue.get(sessionId);
      if (queue !== undefined) {
        this.#roleQueue.set(
          sessionId,
          queue.filter(
            (queued) => queued.message.chat.id !== chatId || queued.message.messageId !== messageId,
          ),
        );
      }
    };
    const unavailable = async (why: string): Promise<HandedOff | string> => {
      if (entry.unavailable === undefined) {
        this.#log(
          `a hand-off from ${from} to ${role} found no available holder (${why}); the message stays with ${from}`,
        );
        return `no holder of ${role} is available`;
      }
      taken();
      const outcome = await this.#handOffUnavailable(message, role, from, why, entry.unavailable);
      this.#log(
        `a hand-off from ${from} to ${role} found no available holder (${why}); message ${messageId} in chat ${chatId} went nowhere` +
          `${outcome.answered ? ", answered" : ""}${outcome.ownerWarned ? ", the owner warned" : ""}`,
      );
      if (outcome.triageAnswers === true) {
        // Its triage writes the refusal: it sends it with handoff-refusal.
        const pendingKey = `${sessionId}:${key}`;
        clearTimeout(this.#pendingRefusals.get(pendingKey)?.timer);
        const timer = setTimeout(() => {
          if (this.#pendingRefusals.get(pendingKey)?.timer === timer) {
            this.#pendingRefusals.delete(pendingKey);
            this.#refusalToFrontDesk(message, role, `${from}'s triage sent no refusal in time`);
          }
        }, HANDOFF_WINDOW_MS);
        timer.unref?.();
        this.#pendingRefusals.set(pendingKey, { message, role, at: Date.now(), timer });
      }
      return { role, to: [], unavailable: outcome };
    };
    const holders = this.#roleHolders(role);
    if (!holders.some((holder) => holder.headroom)) {
      return unavailable(
        holders.length === 0 ? "none is attached" : "its holders are out of usage limits",
      );
    }
    const user: Invocation["user"] = {
      id: message.from.id,
      ...(message.from.name !== undefined && { name: message.from.name }),
      ...(message.from.username !== undefined && { username: message.from.username }),
      access: message.from.access ?? "none",
    };
    // The holder triage named (a follow-up to its work), when it holds the
    // role and is available; otherwise the role's dispatch picks.
    // By its name, or the label its posts carry in history.
    const wanted = holder?.trim().toLowerCase();
    const sticky =
      wanted === undefined
        ? undefined
        : holders.find(
            (candidate) =>
              candidate.headroom &&
              candidate.id !== sessionId &&
              [this.#sessionName(candidate.id, candidate.session), candidate.session.label].some(
                (name) => name?.toLowerCase() === wanted,
              ),
          )?.session;
    if (holder !== undefined && sticky === undefined) {
      this.#log(
        `a hand-off from ${from} to ${role} named ${JSON.stringify(holder)}, which is no available holder of ${role}: its dispatch picks`,
      );
    }
    const decision: RouteDecision<Registration> =
      sticky !== undefined
        ? { action: "deliver", rule: "target", session: sticky, role }
        : await this.#pickedRoute(
            decideRoute({
              target: this.#routeTarget({ role }, true),
              offline: (identity: string): OfflineRule => this.#offlineRule(identity),
              roleOffline: (name: string): OfflineRule => this.#roleOfflineRule(name),
            }),
            pickWorkOfMessage(message),
            user,
          );
    if (
      decision.action !== "deliver" ||
      decision.session === undefined ||
      decision.meantFor !== undefined ||
      decision.session.sessionId === sessionId ||
      !this.#heldBy(decision.session.sessionId).includes(role)
    ) {
      return unavailable("none could take it");
    }
    taken();
    const also = (decision.also ?? []).filter((session) => session.sessionId !== sessionId);
    // Still the person's own message; who handed it on travels with it.
    await this.#deliverDecided(
      { ...message, handedOffBy: { role, session: from } },
      { ...decision, also },
    );
    const to = [decision.session, ...also].map((session) =>
      this.#sessionName(session.sessionId, session),
    );
    this.#log(`${from} handed message ${messageId} in chat ${chatId} to ${role}: ${to.join(", ")}`);
    return { role, to };
  }

  /**
   * A hand-off to a role with no holder available, whose `unavailable:` is
   * set: the fixed answer in the person's chat (a reply to their message),
   * and a warning in the owner's private chat, each as set.
   */
  async #handOffUnavailable(
    message: IncomingMessage,
    role: string,
    from: string,
    why: string,
    settings: HandoffUnavailable,
  ): Promise<HandOffUnavailableOutcome> {
    const sending =
      settings.answer === undefined
        ? undefined
        : await this.#sendRefusal(message, settings.answer, role);
    const answered = sending === "sent";
    let ownerWarned = false;
    if (settings.warnOwner === true) {
      const sender = [
        message.from.name,
        message.from.username === undefined ? undefined : `@${message.from.username}`,
        `id ${message.from.id}`,
      ]
        .filter(Boolean)
        .join(", ");
      const link = messageLink(message.chat.id, message.messageId);
      const where =
        message.chat.id === this.#options.ownerChatId
          ? "your private chat"
          : message.chat.type === "private"
            ? `their private chat (${message.chat.id})`
            : `${message.chat.title ?? "a group"} (${message.chat.id})`;
      await this.#notice(
        "handoff-unavailable",
        this.#options.ownerChatId,
        `⚠️ ${from}'s triage handed a message to ${role}, but no holder of ${role} is available: ${why}. ` +
          `From ${sender} in ${where}${message.messageId === undefined ? "" : `, message ${message.messageId}`}` +
          `${link === undefined ? "" : ` (${link})`}. ` +
          `It went to no session${
            settings.answer === undefined
              ? `; ${from}'s triage answers them`
              : answered
                ? "; they got the configured answer"
                : sending === "retrying"
                  ? "; sending them the configured answer is being retried"
                  : "; sending them the configured answer failed"
          }.`,
      );
      ownerWarned = true;
    }
    return { answered, ownerWarned, ...(settings.answer === undefined && { triageAnswers: true }) };
  }

  /**
   * Sends a hand-off's refusal in the person's chat, as a reply to their
   * message, under the owner's policy for failures (src/switchboard/refusal.ts):
   * blocked, dropped; their message gone, again without the reply and naming
   * them; rate limit or network, again with backoff, in the background.
   * Resolves with the first outcome: `retrying` once it waits to try again.
   */
  #sendRefusal(
    message: IncomingMessage,
    text: string,
    role: string,
  ): Promise<RefusalOutcome | "retrying"> {
    const messenger = this.#options.messenger;
    const ephemeral = message.ephemeral !== undefined && messenger.sendEphemeral !== undefined;
    const mention =
      message.from.username !== undefined ? `@${message.from.username}` : (message.from.name ?? "");
    return new Promise((resolve) => {
      void sendRefusal({
        ...(!ephemeral && message.messageId !== undefined && { replyTo: message.messageId }),
        send: async (attempt) => {
          const body = attempt.instead ?? text;
          if (
            ephemeral &&
            message.ephemeral !== undefined &&
            messenger.sendEphemeral !== undefined
          ) {
            await messenger.sendEphemeral(
              message.chat.id,
              body,
              message.chat.threadId,
              { toUserId: message.from.id, replyToEphemeral: message.ephemeral.id },
              "switchboard",
            );
            return;
          }
          await messenger.send(
            message.chat.id,
            attempt.mention && mention !== "" ? `${mention} ${body}` : body,
            message.chat.threadId,
            "switchboard",
            attempt.replyTo === undefined ? {} : { replyTo: attempt.replyTo, replyStrict: true },
          );
        },
        onRetry: () => resolve("retrying"),
        log: (line) => this.#log(`${line} (role ${role}, chat ${message.chat.id})`),
        stopped: () => this.#closing,
      }).then((outcome) => {
        if (outcome !== "sent") {
          this.#log(`a hand-off refusal for ${role} in chat ${message.chat.id}: ${outcome}`);
        }
        resolve(outcome);
      });
    });
  }

  /**
   * A hand-off refusal triage did not write (it failed, or sent none in
   * time): the message goes to the front desk, as a message to it; kept
   * for it when none can take it now.
   */
  #refusalToFrontDesk(message: IncomingMessage, role: string, why: string): void {
    if (this.#closing) {
      return;
    }
    const front = this.#attachments.attached;
    const frontRole = front === undefined ? undefined : this.#frontDeskRole(front);
    const moved: IncomingMessage = {
      ...message,
      ...(frontRole !== undefined && { role: frontRole }),
    };
    this.#log(
      `${why} for ${role} (message ${message.messageId} in chat ${message.chat.id}): it goes to the front desk`,
    );
    if (front === undefined || this.#attachments.frontLimited()) {
      this.#hold(FRONT_DESK_KEPT, moved);
      return;
    }
    this.#write(this.#connectionFor(front, moved), {
      type: "event",
      event: { type: "message", ...moved },
    });
    this.#queueForRole(front.sessionId, moved);
  }

  #takeDelivered(sessionId: string, chatId: number, threadId: number | undefined): boolean {
    return this.#deliveredTo.get(sessionId)?.delete(placeKey(chatId, threadId)) ?? false;
  }

  /** The session whose runner a connection is, if it is one. */
  #runnerSession(connection: ConnectionId): string | undefined {
    for (const [sessionId, runner] of this.#runners) {
      if (runner.connection === connection) {
        return sessionId;
      }
    }
    return undefined;
  }

  /** Remembers the attribution of sent posts, so an edit keeps it. */
  #noteAttributed(chatId: number, messageIds: number[], attribution: string | undefined): void {
    if (attribution === undefined) {
      return;
    }
    for (const messageId of messageIds) {
      this.#attributed.set(createdKey(chatId, messageId), attribution);
    }
    while (this.#attributed.size > MAX_ATTRIBUTED) {
      const oldest = this.#attributed.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#attributed.delete(oldest);
    }
  }

  #ownThread(
    sessionId: string,
    chatId: number,
    request: { threadId?: number; toUserId?: number },
  ): number | undefined {
    if (request.threadId !== undefined || request.toUserId !== undefined) {
      return request.threadId;
    }
    const identity = this.#identities.get(sessionId)?.id;
    if (chatId !== this.#options.ownerChatId || identity === undefined) {
      return undefined;
    }
    return this.#options.sessionTopics?.known(identity);
  }

  /** Where a message for a session goes: its runner, when the message is for it, else its bridge. */
  #connectionFor(session: Registration, message: IncomingMessage): ConnectionId {
    const runner = this.#runners.get(session.sessionId);
    return runner !== undefined && this.#forRunner(message, runner.threadId)
      ? runner.connection
      : session.connection;
  }

  /**
   * The session a reply goes to (rule 2 of the routing design, #225): the one
   * that sent the message it replies to. In someone else's private chat it
   * only names the session the front desk is told of.
   */
  #replyTarget(message: IncomingMessage): RouteTarget<Registration> | undefined {
    if (message.replyTo === undefined || message.ephemeral !== undefined) {
      return undefined;
    }
    const key = createdKey(message.chat.id, message.replyTo);
    // Posted while working on another session's message: the reply goes to that session.
    let madeFor: string | undefined;
    try {
      madeFor = this.#options.sessions?.repliesTo?.(key);
    } catch (error) {
      this.#log(`reading where replies to ${key} go failed: ${(error as Error).message}`);
    }
    madeFor ??= this.#madeFor.get(key);
    return madeFor !== undefined ? this.#identityTarget(madeFor) : this.#madeByTarget(key);
  }

  /**
   * The session that set the watch a message was delivered for (rule 4): a
   * watched topic's, else a watched tag's; the config's watches are the
   * front desk's. Only attached sessions hold watches.
   */
  #watchTarget(message: IncomingMessage): RouteTarget<Registration> | undefined {
    const tag = message.tag;
    if (tag === undefined) {
      return undefined;
    }
    const owner =
      tag.topic !== undefined
        ? this.#topicWatchOwner(message.chat.id, tag.topic.threadId)
        : this.#tagWatchOwner(tag.name);
    return owner === undefined ? undefined : this.#sessionTarget(owner);
  }

  /**
   * The runner whose own topic in the owner's chat a message is in, when its
   * session is attached: the owner's message there goes to it, whichever
   * session is the front desk.
   */
  #topicRunner(message: IncomingMessage): ConnectionId | undefined {
    const threadId = message.chat.threadId;
    if (threadId === undefined) {
      return undefined;
    }
    for (const [sessionId, runner] of this.#runners) {
      if (
        runner.threadId === threadId &&
        this.#attachments.canSend(sessionId) &&
        this.#forRunner(message, threadId)
      ) {
        return runner.connection;
      }
    }
    return undefined;
  }

  /**
   * Whether a message goes to the attached session's runner: the owner's own,
   * in the owner's private chat, in the runner's topic when it has one.
   */
  #forRunner(message: IncomingMessage, threadId: number | undefined): boolean {
    const owner = this.#options.ownerChatId;
    return (
      message.chat.type === "private" &&
      message.chat.id === owner &&
      message.from.id === owner &&
      message.ephemeral === undefined &&
      (threadId === undefined || message.chat.threadId === threadId)
    );
  }

  /**
   * The owner pressed Stop under a draft (Bot API stopped_message_generation):
   * the runner that sent it hears of it. Anyone else's chat, or a draft no
   * runner sent, is ignored. Returns whether a runner was told.
   */
  draftStopped(chatId: number, draftId: number): boolean {
    if (chatId !== this.#options.ownerChatId) {
      return false;
    }
    const connection = this.#runnerDrafts.get(draftId);
    if (connection === undefined || !this.#connections.has(connection)) {
      return false;
    }
    this.#runnerDrafts.delete(draftId);
    this.#write(connection, { type: "event", event: { type: "draft-stopped", draftId } });
    return true;
  }

  /**
   * Someone with access pressed a button. A press under one of a runner's
   * messages (its questions and permission requests) goes to that runner
   * only, and only when the owner pressed; anyone else's press there, or one
   * after the runner went away, goes nowhere. Other presses go to the
   * attached session, as before.
   */
  buttonPressed(event: Extract<SessionEvent, { type: "button-press" }>): void {
    const sessionId =
      event.ephemeral === true
        ? undefined
        : this.#runnerButtons.get(`${event.chatId}:${event.messageId}`);
    if (sessionId === undefined) {
      this.notifyAttached(event);
      return;
    }
    const connection = this.#runners.get(sessionId)?.connection;
    if (
      event.user.id !== this.#options.ownerChatId ||
      connection === undefined ||
      !this.#connections.has(connection)
    ) {
      this.#log(`a press under runner message ${event.messageId} was not passed on`);
      return;
    }
    this.#write(connection, { type: "event", event });
  }

  /**
   * Someone answered a session's request-users keyboard: to the session that
   * asked (by the request's origin key), else where its events go.
   */
  usersShared(event: Extract<SessionEvent, { type: "users-shared" }>): void {
    this.notifyAttached(event);
  }

  /** Whether a session (by its id, or its identity in the store) made a message. */
  #sessionMade(
    sessionId: string,
    identity: string | undefined,
    chatId: number,
    messageId: number,
  ): boolean {
    const key = createdKey(chatId, messageId);
    if (this.#created.get(key) === sessionId) {
      return true;
    }
    if (identity === undefined) {
      return false;
    }
    try {
      return this.#options.sessions?.madeBy?.(key) === identity;
    } catch (error) {
      this.#log(`reading who made ${key} failed: ${(error as Error).message}`);
      return false;
    }
  }

  #noteRunnerButtons(chatId: number, messageIds: number[], sessionId: string): void {
    for (const messageId of messageIds) {
      const key = `${chatId}:${messageId}`;
      this.#runnerButtons.delete(key);
      this.#runnerButtons.set(key, sessionId);
    }
    while (this.#runnerButtons.size > MAX_RUNNER_BUTTONS) {
      const oldest = this.#runnerButtons.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#runnerButtons.delete(oldest);
    }
  }

  /** Shows a runner session's status in its topic's name, after a moment, on a change only. */
  #setTopicStatus(threadId: number, name: string, status: TopicStatus): void {
    const rename = this.#options.renameRunnerTopic;
    if (rename === undefined || this.#closing) {
      return;
    }
    let state = this.#topicStatus.get(threadId);
    if (state === undefined) {
      state = { name, wanted: status };
      this.#topicStatus.set(threadId, state);
    }
    state.name = name;
    state.wanted = status;
    if (state.timer !== undefined) {
      return;
    }
    const current = state;
    current.timer = setTimeout(() => {
      current.timer = undefined;
      const title = statusTopicName(current.wanted, current.name);
      if (title === current.shown || this.#closing) {
        return;
      }
      rename(threadId, title).then(
        () => {
          current.shown = title;
          this.#remadeTopics.delete(threadId);
        },
        (error: unknown) => {
          if (error instanceof GoneTopicError) {
            void this.#remakeTopic(threadId);
            return;
          }
          this.#log(`renaming the runner session's topic failed: ${(error as Error).message}`);
        },
      );
    }, this.#options.topicStatusDelayMs ?? TOPIC_STATUS_DELAY_MS);
    current.timer.unref?.();
  }

  /**
   * Moves a runner linked in a topic by its name to its identity's own topic, `to`: the
   * switchboard's record at once, the runner by a `runner-place` event, or (an older runner,
   * which takes none) by closing its link, so it links again and takes the identity's topic.
   * The topic by name, when it was made for this link and no other runner talks there, is
   * stray: forgotten (nothing goes there by that name again) and closed, as an ended spawn's
   * is, keeping what was posted there; it is not deleted.
   */
  #moveRunner(
    sessionId: string,
    runner: {
      connection: ConnectionId;
      threadId?: number;
      byName?: { made: boolean };
      placeEvents?: boolean;
    },
    to: number,
  ): void {
    const from = runner.threadId;
    const made = runner.byName?.made === true;
    delete runner.byName;
    runner.threadId = to;
    this.#log(
      `session ${sessionId}: its runner moves from the topic ${from} by its name to its identity's topic ${to}`,
    );
    if (from !== undefined) {
      const status = this.#topicStatus.get(from);
      if (status?.timer !== undefined) {
        clearTimeout(status.timer);
      }
      this.#topicStatus.delete(from);
      const shared = [...this.#runners.values()].some(
        (other) => other !== runner && other.threadId === from,
      );
      if (made && !shared) {
        this.#options.sessionTopics?.forgetNamed?.(from);
        void this.#closeTopic(from, `session ${sessionId}'s runner, moved to its identity's topic`);
      }
    }
    if (runner.placeEvents === true) {
      this.#write(runner.connection, {
        type: "event",
        event: { type: "runner-place", chatId: this.#options.ownerChatId, threadId: to },
      });
    } else {
      this.#connections.get(runner.connection)?.destroy();
    }
  }

  /**
   * A session's own topic the owner deleted, found gone by a rename: made again
   * and its state moved there, while the session is online and the topic is
   * still its own (a sandbox's topic that moved to its creator is not). A
   * remade topic found gone before any rename there worked is only logged.
   */
  async #remakeTopic(threadId: number): Promise<void> {
    const topics = this.#options.sessionTopics;
    const identity = topics?.identityOf(threadId);
    const own = identity === undefined ? undefined : this.#ownTopics.get(identity);
    if (
      topics?.recreate === undefined ||
      identity === undefined ||
      own === undefined ||
      !own.online ||
      own.threadId !== threadId ||
      topics.known(identity) !== threadId ||
      this.#remadeTopics.has(threadId) ||
      this.#closing
    ) {
      this.#log(`the topic ${threadId} of the owner's chat is gone; not made again`);
      return;
    }
    let next: number | undefined;
    try {
      next = await topics.recreate(identity);
    } catch (error) {
      this.#log(`making the gone topic of ${identity} again failed: ${(error as Error).message}`);
      return;
    }
    if (next === undefined || next === threadId || this.#ownTopics.get(identity) !== own) {
      return;
    }
    this.#remadeTopics.add(next);
    own.threadId = next;
    const previous = this.#topicStatus.get(threadId);
    if (previous?.timer !== undefined) {
      clearTimeout(previous.timer);
    }
    this.#topicStatus.delete(threadId);
    for (const [sessionId, runner] of this.#runners) {
      if (runner.threadId === threadId && this.#identities.get(sessionId)?.id === identity) {
        runner.threadId = next;
      }
    }
    this.#log(`the topic of ${identity} in the owner's chat was gone; made again as ${next}`);
    this.#setTopicStatus(next, own.name, previous?.wanted ?? "online");
  }

  #noteRunnerDraft(draftId: number, connection: ConnectionId): void {
    this.#runnerDrafts.delete(draftId);
    this.#runnerDrafts.set(draftId, connection);
    while (this.#runnerDrafts.size > MAX_RUNNER_DRAFTS) {
      const oldest = this.#runnerDrafts.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#runnerDrafts.delete(oldest);
    }
  }

  /**
   * The owner's "Manage bot" tap on a recorded chat (docs/secretary.md#manage-bot) goes to a
   * session holding the secretary role, as its routed messages do; with none attached nothing is
   * kept (the tap is for now, and the card says so). Whether a holder got it.
   */
  wakeSecretary(event: SecretaryWakeEvent): boolean {
    if (this.#roleHolders(event.role).length === 0) {
      return false;
    }
    this.notifyAttached(event);
    return true;
  }

  /**
   * A message of the owner's own chats (secretary mode) goes only to a session
   * holding the secretary role: with none attached it is kept for the role,
   * never handed to the front desk or a lone session without the role.
   */
  deliverSecretary(event: BusinessMessageEvent): void {
    if (this.#roleHolders(event.role).length === 0) {
      this.#hold(roleHeldKey(event.role), { heldEvent: { ...event, asRole: event.role } });
      return;
    }
    this.notifyAttached(event);
  }

  /**
   * Hands an event to a session. Polling and health changes go to every
   * attached session. A button press, vote or reaction on something a session
   * made (a message it sent, a poll it created) goes to that session while it
   * is attached; anything else, or when it is gone, to the front desk.
   */
  notifyAttached(event: SessionEvent): void {
    if (event.type === "watch-event" && event.watch.identity !== undefined) {
      // A watch a session holds itself: to that session alone, held for it while away.
      this.#toIdentity(event.watch.identity, event);
      return;
    }
    if (BROADCAST_EVENTS.has(event.type)) {
      const all = this.#attachments.attachedAll();
      for (const attached of all) {
        this.#write(attached.connection, { type: "event", event });
      }
      if (all.length === 0) {
        this.#options.telemetry?.sessionEvent(event.type, false);
      }
      return;
    }
    const key = this.#originOf(event);
    let origin = key === undefined ? undefined : this.#madeByTarget(key);
    let target = this.#routeTarget(
      routedNamesOf(event),
      FAN_OUT_EVENTS.has(event.type),
      undefined,
      event.type === "watch-event" && event.watch.noSandbox === true,
    );
    if (event.type === "button-press") {
      // A creator's press on their own sandbox's message, in their DM (its
      // terminal), goes to that sandbox as their messages there do.
      const terminal = this.#creatorPressTerminal(event, origin);
      if (terminal !== undefined) {
        void this.#deliverToTerminal(
          terminal,
          event,
          { heldEvent: event },
          event.chatId,
          event.threadId,
        );
        return;
      }
    }
    if (event.type === "widget-query" && origin?.session === undefined) {
      // A widget's request waits only moments: with its origin away, the
      // front desk answers it rather than nobody.
      origin = undefined;
    }
    if (
      SHORT_LIVED_EVENTS.has(event.type) &&
      target !== undefined &&
      target.session === undefined
    ) {
      // A widget's request, a join request or a welcome waits only moments:
      // with the session its route names away, the front desk takes it at once.
      target = undefined;
    }
    const decision = decideRoute({
      target,
      origin,
      notOwner:
        event.type === "button-press" && this.#notOwner({ id: event.chatId }, event.user.id),
      offline: (identity) => this.#offlineRule(identity),
      roleOffline: (role) => this.#roleOfflineRule(role),
      event: true,
    });
    if (decision.action === "hold") {
      this.#hold(decision.identity, { heldEvent: event });
      return;
    }
    if (decision.action === "hold-role") {
      this.#hold(roleHeldKey(decision.role), {
        heldEvent: { ...event, asRole: decision.role },
      });
      return;
    }
    const work = pickWorkOfEvent(event);
    if (
      work !== undefined &&
      decision.rule === "target" &&
      decision.role !== undefined &&
      this.roleDefinition(decision.role)?.dispatch === "pick"
    ) {
      // A watch's event for a `pick` role: its chooser names the holder first.
      void this.#pickedRoute(decision, work).then((picked) => {
        if (picked.action === "deliver") {
          this.#sendRoutedEvent(event, picked);
        }
      });
      return;
    }
    this.#sendRoutedEvent(event, decision);
  }

  /**
   * The creator's sandbox terminal a press goes to, or undefined: pressed by
   * a creator in their own private chat with the bot, under a message their
   * sandbox session made (attached or away). Any other press in someone
   * else's private chat goes to the front desk (#225).
   */
  #creatorPressTerminal(
    event: SessionEvent & { type: "button-press" },
    origin: RouteTarget<Registration> | undefined,
  ): { profile: SandboxProfile; creator?: number } | undefined {
    if (
      origin === undefined ||
      event.user.peer === true ||
      event.chatId !== event.user.id ||
      !this.#notOwner({ id: event.chatId }, event.user.id)
    ) {
      return undefined;
    }
    const terminal = this.#creatorTerminal(event.user.id);
    if (terminal === undefined) {
      return undefined;
    }
    const attached =
      origin.session === undefined
        ? undefined
        : this.#sandboxSessions.get(origin.session.sessionId);
    if (attached !== undefined) {
      return attached.profile === terminal.profile.name && attached.creator === terminal.creator
        ? terminal
        : undefined;
    }
    if (origin.identity === undefined) {
      return undefined;
    }
    let user: string | undefined;
    try {
      user = this.#options.sessions?.identity?.(origin.identity)?.user;
    } catch (error) {
      this.#log(`reading identity ${origin.identity} failed: ${(error as Error).message}`);
    }
    return user === sandboxUser(terminal.profile.name, terminal.creator) ? terminal : undefined;
  }

  /** Writes a routed event to the session (and the others of an `all` role) its decision names. */
  #sendRoutedEvent(
    event: SessionEvent,
    decision: Extract<RouteDecision<Registration>, { action: "deliver" }>,
  ): void {
    // A role's work names the role (#255): its route's, or the front desk's catch-all.
    const routed: RoutedEvent =
      decision.role === undefined ? event : { ...event, asRole: decision.role };
    for (const also of decision.also ?? []) {
      this.#write(also.connection, { type: "event", event: routed });
    }
    const attached = decision.session ?? this.#attachments.attached;
    if (attached === undefined) {
      this.#options.telemetry?.sessionEvent(event.type, false);
      return;
    }
    const frontRole =
      decision.session === undefined && decision.role === undefined
        ? this.#frontDeskRole(attached)
        : undefined;
    const roled: RoutedEvent = frontRole === undefined ? routed : { ...routed, asRole: frontRole };
    const noted: RoutedEvent =
      decision.meantFor !== undefined && roled.type === "button-press"
        ? { ...roled, meantFor: decision.meantFor }
        : roled;
    this.#write(attached.connection, { type: "event", event: noted });
  }

  /** The origin-routing key of what an event is about, if it has one. */
  #originOf(event: SessionEvent): string | undefined {
    switch (event.type) {
      case "button-press":
        return event.ephemeral === true ? undefined : createdKey(event.chatId, event.messageId);
      case "reaction":
        return createdKey(event.chatId, event.messageId);
      case "poll-vote":
      case "poll-closed":
        return `poll:${event.poll.id}`;
      case "widget-query":
        return createdKey(event.chatId, event.messageId);
      case "app-request":
        return appKey(event.app.id);
      case "users-shared":
        return usersRequestKey(event.chatId, event.requestId);
      default:
        return undefined;
    }
  }

  /**
   * Remembers which session made a message or poll, for origin and reply
   * routing, and the session it was working for when that was a session
   * message's sender: replies to it go there
   * (docs/design/multi-session.md#trust-between-sessions).
   */
  #noteCreated(sessionId: string, keys: string[]): void {
    const identity = this.#identities.get(sessionId)?.id;
    const requester = this.#work.get(sessionId)?.requester;
    const madeFor = requester !== undefined && requester !== identity ? requester : undefined;
    if (identity !== undefined && keys.length > 0) {
      try {
        this.#options.sessions?.noteMade?.(identity, keys, undefined, madeFor);
      } catch (error) {
        this.#log(`recording what session ${sessionId} made failed: ${(error as Error).message}`);
      }
    }
    for (const key of keys) {
      this.#created.delete(key);
      this.#created.set(key, sessionId);
      this.#madeFor.delete(key);
      if (madeFor !== undefined) {
        this.#madeFor.set(key, madeFor);
      }
    }
    while (this.#madeFor.size > MAX_CREATED) {
      const oldest = this.#madeFor.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#madeFor.delete(oldest);
    }
    while (this.#created.size > MAX_CREATED) {
      const oldest = this.#created.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#created.delete(oldest);
    }
  }

  /** Open IPC connections (bridges and ctl), for metrics. */
  get connectionCount(): number {
    return this.#connections.size;
  }

  /** Whether a session is attached, for metrics. */
  get isAttached(): boolean {
    return this.#attachments.attached !== undefined;
  }

  /** Label of the attached session, if any. */
  get attachedLabel(): string | undefined {
    return this.#attachments.attached?.label;
  }

  /** Session id of the front desk (where events with no route go), if any is attached. */
  get attachedSessionId(): string | undefined {
    return this.#attachments.attached?.sessionId;
  }

  /**
   * The owner's `/frontdesk` in a session's own topic (#225, step 5): makes
   * the session attached under that identity the front desk. Nothing changes
   * when it is not attached. `previous` is the session that had the role, with
   * how many watches it holds (the owner may carry them over).
   */
  async makeFrontDesk(identity: string): Promise<FrontDeskChoice> {
    const target = this.#identityTarget(identity);
    if (target.session === undefined) {
      return { status: "not-attached", name: target.name };
    }
    // `/frontdesk` is `/role lead front-desk`: a session that does not hold the role gets it.
    // Moved first: holding the role at the head of the queue moves nothing more.
    const held = this.#heldBy(target.session.sessionId);
    const added = !held.includes(FRONT_DESK_ROLE);
    const result = this.#attachments.makeFront(target.session.sessionId);
    if (!result.ok) {
      return { status: "not-attached", name: target.name };
    }
    // The owner's choice outlives a reconnect (a switchboard restart, a resume).
    this.#chooseFrontDesk(this.#identityOf(target.session.sessionId));
    const limited = this.#limitOf(target.session.sessionId);
    if (!result.changed) {
      if (added) {
        await this.#setRoles(target.session.sessionId, [...held, FRONT_DESK_ROLE]);
      }
      return {
        status: "already",
        name: target.name,
        ...(limited !== undefined && { limited }),
        ...(added && { roleAdded: true }),
      };
    }
    const previous = result.previous;
    await this.#apply(result.effects);
    if (added) {
      await this.#setRoles(target.session.sessionId, [...held, FRONT_DESK_ROLE]);
    }
    this.#checkCommands();
    return {
      status: "moved",
      name: target.name,
      sessionId: target.session.sessionId,
      ...(added && { roleAdded: true }),
      ...(previous !== undefined && {
        previous: {
          sessionId: previous.sessionId,
          name: this.#identities.get(previous.sessionId)?.name ?? previous.label,
          watches: this.#watchCount(previous.sessionId),
        },
      }),
      ...(limited !== undefined && { limited }),
    };
  }

  /** A session's usage limit, while it is out of limits; undefined while it has headroom. */
  #limitOf(sessionId: string): FrontDeskLimit | undefined {
    if (this.#attachments.hasHeadroom(sessionId)) {
      return undefined;
    }
    const resetsAt = this.#attachments.usage(sessionId)?.resetsAt;
    return {
      ...(resetsAt !== undefined && { resetsAt }),
      until: untilText(resetsAt, Date.now(), this.#options.timeZone),
    };
  }

  /** How many tag changes and topic watches a session holds. */
  #watchCount(sessionId: string): number {
    return (
      (this.#tagOverrides.get(sessionId)?.length ?? 0) +
      (this.#topicWatches.get(sessionId)?.length ?? 0)
    );
  }

  /**
   * Carries one session's watches (tag changes and topic watches) over to
   * another (`/frontdesk`'s button): the receiver's own win where both watch
   * the same tag or topic. Both are told what they hold now. Returns how many
   * moved; none when the giver holds none any more or the receiver is gone.
   */
  carryWatches(from: string, to: string): number {
    const receiver = this.#attachments.attachedSession(to);
    if (receiver === undefined || from === to) {
      return 0;
    }
    const tags = this.#tagOverrides.get(from) ?? [];
    const topics = this.#topicWatches.get(from) ?? [];
    if (tags.length === 0 && topics.length === 0) {
      return 0;
    }
    const ownTags = this.#tagOverrides.get(to) ?? [];
    const mergedTags = [
      ...tags.filter((override) => !ownTags.some((own) => own.tag === override.tag)),
      ...ownTags,
    ].slice(-MAX_TAG_OVERRIDES);
    const ownTopics = this.#topicWatches.get(to) ?? [];
    const ownKeys = new Set(ownTopics.map((watch) => topicKey(watch.chatId, watch.threadId)));
    const mergedTopics = [
      ...topics.filter((watch) => !ownKeys.has(topicKey(watch.chatId, watch.threadId))),
      ...ownTopics,
    ].slice(-MAX_SESSION_TOPIC_WATCHES);
    this.#tagOverrides.delete(from);
    this.#topicWatches.delete(from);
    this.#setOrDelete(this.#tagOverrides, to, mergedTags);
    this.#setOrDelete(this.#topicWatches, to, mergedTopics);
    this.#saveWatches(from);
    this.#saveWatches(to);
    const giver = this.#attachments.attachedSession(from);
    if (giver !== undefined) {
      this.#write(giver.connection, {
        type: "event",
        event: { type: "watches", tagOverrides: [], topicWatches: [] },
      });
    }
    this.#write(receiver.connection, {
      type: "event",
      event: { type: "watches", tagOverrides: mergedTags, topicWatches: mergedTopics },
    });
    this.#log(`watches carried over between sessions: ${tags.length + topics.length}`);
    return tags.length + topics.length;
  }

  /**
   * Keeps a session's watches (tag changes and topic watches) with its identity's settings in the
   * store, so that it has them back when it attaches again: after a restart of the switchboard or
   * of the session, whichever part of it asks (docs/design/harness-adapters.md).
   */
  #saveWatches(sessionId: string): void {
    const identity = this.#identities.get(sessionId);
    if (identity === undefined) {
      return;
    }
    const tags = this.#tagOverrides.get(sessionId) ?? [];
    const topics = this.#topicWatches.get(sessionId) ?? [];
    const { [WATCHES_SETTING]: _old, ...rest } = this.#recordedSettings(identity.id) ?? {};
    const settings =
      tags.length === 0 && topics.length === 0
        ? rest
        : { ...rest, [WATCHES_SETTING]: { tags, topics } };
    try {
      this.#options.sessions?.saveSettings(identity.id, JSON.stringify(settings));
    } catch (error) {
      this.#log(`recording a session's watches failed: ${(error as Error).message}`);
    }
  }

  /** Gives a session that attached again the watches kept for it, unless it holds some now. */
  #restoreWatches(sessionId: string, kept: unknown): void {
    if (kept === null || typeof kept !== "object" || Array.isArray(kept)) {
      return;
    }
    const { tags, topics } = kept as { tags?: unknown; topics?: unknown };
    if (Array.isArray(tags) && tags.length > 0 && !this.#tagOverrides.has(sessionId)) {
      this.#tagOverrides.set(sessionId, (tags as TagOverride[]).slice(-MAX_TAG_OVERRIDES));
    }
    if (Array.isArray(topics) && topics.length > 0 && !this.#topicWatches.has(sessionId)) {
      // A topic closed meanwhile has nothing to watch.
      const closed = this.#options.topicClosed;
      const open = (topics as TopicWatch[]).filter(
        (watch) => closed === undefined || !closed(watch.chatId, watch.threadId),
      );
      if (open.length > 0) {
        this.#topicWatches.set(sessionId, open.slice(-MAX_SESSION_TOPIC_WATCHES));
      }
    }
  }

  #setOrDelete<T>(map: Map<string, T[]>, key: string, value: T[]): void {
    if (value.length === 0) {
      map.delete(key);
    } else {
      map.set(key, value);
    }
  }

  /** How the attached session handles messages, when it delegates them. */
  get attachedDelegation(): Delegation | undefined {
    const attached = this.#attachments.attached;
    return attached === undefined ? undefined : this.#delegations.get(attached.sessionId);
  }

  /** The front desk's changes to the watched hashtags (none: the config's). */
  get attachedTagOverrides(): readonly TagOverride[] {
    const attached = this.#attachments.attached;
    return (attached === undefined ? undefined : this.#tagOverrides.get(attached.sessionId)) ?? [];
  }

  /** Every attached session's tag changes, front desk first, each with its session. */
  #allTagOverrides(): { session: Registration; override: TagOverride }[] {
    return this.#attachments.attachedAll().flatMap((session) =>
      (this.#tagOverrides.get(session.sessionId) ?? []).map((override) => ({
        session,
        override,
      })),
    );
  }

  /**
   * The watched hashtags in force: the config's, with every attached
   * session's changes (front desk first; a later session's change of the
   * same tag wins).
   */
  get tagWatches(): TagWatch[] {
    return applyTagOverrides(
      this.#options.tagWatches ?? [],
      this.#allTagOverrides().map(({ override }) => override),
    );
  }

  /**
   * The session a watched tag's messages go to (#225, rule 4): the one whose
   * change of that tag is in force, else (the config's) the front desk.
   */
  #tagWatchOwner(tag: string): Registration | undefined {
    const last = this.#allTagOverrides()
      .filter(({ override }) => override.tag === tag)
      .at(-1);
    return last?.override.watch !== undefined ? last.session : undefined;
  }

  /** The forum topics the front desk watches (none when no session is attached). */
  get attachedTopicWatches(): readonly TopicWatch[] {
    const attached = this.#attachments.attached;
    return (attached === undefined ? undefined : this.#topicWatches.get(attached.sessionId)) ?? [];
  }

  /** Every attached session's topic watches, each with its session; a later one wins a topic. */
  #sessionTopicWatches(): Map<string, { session: Registration; watch: TopicWatch }> {
    const watches = new Map<string, { session: Registration; watch: TopicWatch }>();
    for (const session of this.#attachments.attachedAll()) {
      for (const watch of this.#topicWatches.get(session.sessionId) ?? []) {
        const key = topicKey(watch.chatId, watch.threadId);
        watches.delete(key);
        watches.set(key, { session, watch });
      }
    }
    return watches;
  }

  /**
   * The watched forum topics in force: the config's, then every attached
   * session's. A session's watch ends when its topic is closed or the
   * session detaches.
   */
  get topicWatches(): TopicWatch[] {
    return applySessionTopicWatches(
      this.#options.topicWatches ?? [],
      [...this.#sessionTopicWatches().values()].map(({ watch }) => watch),
    );
  }

  /**
   * The session a watched topic's messages go to (#225, rule 4): the one that
   * watches it, unless the config does (then the front desk).
   */
  #topicWatchOwner(chatId: number, threadId: number): Registration | undefined {
    const key = topicKey(chatId, threadId);
    if ((this.#options.topicWatches ?? []).some((w) => topicKey(w.chatId, w.threadId) === key)) {
      return undefined;
    }
    return this.#sessionTopicWatches().get(key)?.session;
  }

  /**
   * Ends every session's watch on a topic (it was closed) and tells each
   * attached session that had one; returns whether any was told.
   */
  endSessionTopicWatch(chatId: number, threadId: number, event?: SessionEvent): boolean {
    const key = topicKey(chatId, threadId);
    const told: Registration[] = [];
    for (const [sessionId, watches] of this.#topicWatches) {
      const kept = watches.filter((watch) => topicKey(watch.chatId, watch.threadId) !== key);
      if (kept.length === watches.length) {
        continue;
      }
      const attached = this.#attachments.attachedSession(sessionId);
      if (attached !== undefined) {
        told.push(attached);
      }
      if (kept.length === 0) {
        this.#topicWatches.delete(sessionId);
      } else {
        this.#topicWatches.set(sessionId, kept);
      }
      this.#saveWatches(sessionId);
    }
    if (event !== undefined) {
      for (const session of told) {
        this.#write(session.connection, { type: "event", event });
      }
    }
    return told.length > 0;
  }

  /**
   * manage_topics create with a route: the session that created the topic
   * watches it (in place of a watch it had on that topic). The outcome then
   * carries the watch; one that waits for the owner's confirmation has no
   * topic yet, so nothing is watched.
   */
  #watchCreatedTopic(sessionId: string, outcome: AdminOutcome, spec: TopicWatchSpec): AdminOutcome {
    if (outcome.status !== "done") {
      return outcome;
    }
    const result = outcome.result as { chatId?: unknown; threadId?: unknown } | undefined;
    if (typeof result?.chatId !== "number" || typeof result.threadId !== "number") {
      return outcome;
    }
    if (result.chatId > 0) {
      return { ...outcome, summary: `${outcome.summary}; not watched: only group topics are` };
    }
    const watch: TopicWatch = { chatId: result.chatId, threadId: result.threadId, ...spec };
    const key = topicKey(watch.chatId, watch.threadId);
    const current = (this.#topicWatches.get(sessionId) ?? []).filter(
      (other) => topicKey(other.chatId, other.threadId) !== key,
    );
    if (current.length >= MAX_SESSION_TOPIC_WATCHES) {
      return {
        ...outcome,
        summary: `${outcome.summary}; not watched: this session already watches ${MAX_SESSION_TOPIC_WATCHES} topics`,
      };
    }
    this.#topicWatches.set(sessionId, [...current, watch]);
    this.#saveWatches(sessionId);
    return {
      ...outcome,
      summary: `${outcome.summary}, watched (${describeTopicWatch(watch)})`,
      result: { ...(outcome.result as object), watch },
    };
  }

  /**
   * The Telegram commands the attached sessions' projects add, for the menu:
   * every session's, the front desk's winning a name two of them add.
   */
  get attachedCommands(): Record<string, CommandConfig> {
    const merged: Record<string, CommandConfig> = {};
    for (const session of [...this.#attachments.attachedAll()].reverse()) {
      Object.assign(merged, this.#commands.get(session.sessionId) ?? {});
    }
    return merged;
  }

  /**
   * Telegram command names two or more attached sessions' projects add: the
   * session whose command wins (the front desk's, else the one attached first,
   * as {@link attachedCommands} merges) and the sessions whose are shadowed.
   */
  get commandClashes(): CommandClash[] {
    const holders = new Map<string, { sessionId: string; name: string }[]>();
    for (const session of this.#attachments.attachedAll()) {
      for (const command of Object.keys(this.#commands.get(session.sessionId) ?? {})) {
        const list = holders.get(command) ?? [];
        list.push({
          sessionId: session.sessionId,
          name: this.#sessionName(session.sessionId, session),
        });
        holders.set(command, list);
      }
    }
    const clashes: CommandClash[] = [];
    for (const [command, [winner, ...shadowed]] of holders) {
      if (winner !== undefined && shadowed.length > 0) {
        clashes.push({ command, winner, shadowed });
      }
    }
    return clashes.sort((a, b) => a.command.localeCompare(b.command));
  }

  /**
   * Passes on busy folders (docs/design/runner-extensions.md#busy-folders-across-runners):
   * each runner's link hears of the folders of the other runners of its OS
   * user on its host, when they changed. Never across users or hosts.
   */
  #shareBusy(): void {
    const links: BusyLink[] = [];
    for (const runner of this.#runners.values()) {
      const group = this.#busyGroup(runner.connection);
      if (group !== undefined) {
        links.push({
          link: String(runner.connection),
          group,
          ...(runner.busy !== undefined && { report: runner.busy }),
        });
      }
    }
    const told = othersBusy(links);
    for (const runner of this.#runners.values()) {
      const folders = told.get(String(runner.connection));
      // Only runners that report take part: an older one would not know the event.
      if (folders === undefined || runner.busy === undefined) {
        continue;
      }
      const text = JSON.stringify(folders);
      if (this.#toldBusy.get(runner.connection) === text) {
        continue;
      }
      this.#toldBusy.set(runner.connection, text);
      this.#write(runner.connection, { type: "event", event: { type: "busy-folders", folders } });
    }
  }

  /** A runner's group for busy folders: its proven OS user and host. */
  #busyGroup(connection: ConnectionId): string | undefined {
    const principal = this.#principalOf(connection);
    if (principal.kind === "local") {
      return `${this.#ownUser() ?? ""}@${this.#ownHost()}`;
    }
    if (principal.kind === "shared") {
      return `${principal.user}@${principal.host ?? this.#ownHost()}`;
    }
    return undefined;
  }

  /** Whether a linked runner takes the harness commands (the owner's chat's menu lists them). */
  get runnerCommandsOffered(): boolean {
    return [...this.#runners.values()].some((runner) => runner.harness === true);
  }

  /**
   * The runner sessions' own `h_` commands for the owner's menu: those of
   * every linked runner that takes the harness commands, in the order they
   * linked, each name once (the first runner's description).
   */
  get runnerSessionCommands(): readonly RunnerCommand[] {
    const seen = new Set<string>();
    const list: RunnerCommand[] = [];
    for (const runner of this.#runners.values()) {
      if (runner.harness !== true) {
        continue;
      }
      for (const entry of runner.commands ?? []) {
        if (!seen.has(entry.command)) {
          seen.add(entry.command);
          list.push(entry);
        }
      }
    }
    return list;
  }

  /** Reports a change of {@link runnerCommandsOffered} or {@link runnerSessionCommands}. */
  #checkRunnerCommands(): void {
    const offered = this.runnerCommandsOffered;
    const session = this.runnerSessionCommands;
    const key = JSON.stringify([offered, session]);
    if (key !== this.#reportedRunnerCommands) {
      this.#reportedRunnerCommands = key;
      this.#options.onRunnerCommandsChange?.(offered, session);
    }
  }

  /** Reports a change of {@link attachedCommands}: a new session, or new commands. */
  #checkCommands(): void {
    if (this.#closing) {
      this.#checkFrontWhileClosing();
      return;
    }
    this.#markRolesHeld();
    const standIn = this.#attachments.reviewStandIn();
    if (standIn.length > 0) {
      void this.#apply(standIn);
    }
    const all = this.#attachments.attachedAll().map((attached) => attached.sessionId);
    const allKey = all.join(" ");
    if (allKey !== this.#reportedSessions) {
      this.#reportedSessions = allKey;
      this.#options.onSessionsChange?.(all);
    }
    this.#syncTopics();
    const front = this.#attachments.attached;
    const attached = front?.sessionId;
    if (attached !== this.#reportedAttached) {
      const previous = this.#reportedAttached;
      this.#reportedAttached = attached;
      if (previous !== undefined && this.#attachments.canSend(previous)) {
        // The role moved away from the owner's choice while it is attached: that choice is spent.
        this.#forgetFrontDeskChoice(this.#identityOf(previous));
      }
      this.#frontDeskMoved(previous, front);
      this.#options.onAttachedChange?.(this.attachedLabel, attached);
    }
    this.#moveRoleQueues();
    this.#releaseLimitHeld();
    this.#releaseRoleKept();
    this.#releaseHeadroomHeld();
    this.#sweepCollections();
    this.#announceKept();
    this.#reviewRoleLeads();
    this.#armResetTimer();
    const commands = this.attachedCommands;
    const key = JSON.stringify(commands);
    if (key !== this.#reportedCommands) {
      this.#reportedCommands = key;
      this.#options.onCommandsChange?.(commands);
    }
    // The notices about sessions that left are made: forget their identities.
    // Not while closing: every attachment ended at once, and the notices come
    // one connection at a time, so the later ones still need theirs.
    if (!this.#closing) {
      this.#leftIdentities.clear();
    }
  }

  /**
   * {@link #checkCommands} while the switchboard stops: every attachment ends
   * with it, which changes nothing for the owner or the app. The front desk's
   * move is logged and the sessions still connected are told, as ever; no
   * notices, roles, menus or hand-overs follow from the switchboard's own stop.
   */
  #checkFrontWhileClosing(): void {
    const front = this.#attachments.attached;
    const attached = front?.sessionId;
    if (attached !== this.#reportedAttached) {
      const previous = this.#reportedAttached;
      this.#reportedAttached = attached;
      this.#frontDeskMoved(previous, front);
    }
  }

  /** Number of registered sessions. */
  get sessions(): number {
    return this.#attachments.size;
  }

  #accept(socket: Socket, principal?: Principal): void {
    const connection = this.#nextConnection++;
    this.#connections.set(connection, socket);
    if (principal !== undefined) {
      this.#principals.set(connection, principal);
    }
    socket.setEncoding("utf8");
    const decoder = new NdjsonDecoder();
    // Requests on one connection are handled strictly in order.
    let queue = Promise.resolve();

    socket.on("data", (chunk: string) => {
      let values: unknown[];
      try {
        values = decoder.push(chunk);
      } catch (error) {
        this.#log(`connection ${connection}: ${(error as Error).message}; closing`);
        socket.destroy();
        return;
      }
      for (const value of values) {
        queue = queue.then(() => this.#handle(connection, value));
      }
    });
    socket.on("error", (error) => this.#log(`connection ${connection}: ${error.message}`));
    socket.on("close", () => {
      this.#connections.delete(connection);
      this.#principals.delete(connection);
      this.#transfers.closed(connection);
      // The calls given to a runner on it fail alone: none is given to another (owner's decision).
      this.#modelCalls.linkClosed(connection);
      const sessionId = this.#attachments.registration(connection)?.sessionId;
      if (
        sessionId !== undefined &&
        this.#attachments.attachedSession(sessionId)?.connection === connection
      ) {
        this.#recordEnd(sessionId, "dropped");
      }
      if (
        sessionId !== undefined &&
        this.#attachments.bySession(sessionId)?.connection === connection
      ) {
        this.#periodicFacts.delete(sessionId);
        this.#reportedFacts.delete(sessionId);
        this.#features.delete(sessionId);
      }
      void this.#apply(this.#attachments.unregister(connection));
      for (const pending of [...this.#spawnRequests.values()]) {
        if (pending.connection === connection) {
          pending.settle({ error: "the runner disconnected before it answered" });
        }
      }
      this.#channel.closed(connection);
      this.#queries.closed(connection);
      for (const [hosted, runner] of this.#runners) {
        if (runner.connection === connection) {
          this.#runners.delete(hosted);
          this.#log(
            runner.bare === true
              ? `runner ${runner.name} (${hosted}): its own link closed`
              : `session ${hosted}: its runner disconnected`,
          );
          if (runner.threadId !== undefined) {
            this.#setTopicStatus(runner.threadId, runner.name, "offline");
          }
        }
      }
      for (const [account, link] of this.#envoys) {
        if (link.connection === connection) {
          // Its last state stays, for the status and the next link's notices.
          delete link.connection;
          this.#log(`envoy link for account ${account} closed`);
          this.#options.envoyLinkClosed?.(account);
        }
      }
      const sandboxClaim = this.#sandboxRunners.get(connection);
      if (sandboxClaim !== undefined) {
        this.#sandboxRunners.delete(connection);
        this.#log(`sandbox ${claimLabel(sandboxClaim)}: its runner disconnected`);
      }
      this.#toldBusy.delete(connection);
      this.#shareBusy();
      this.#checkRunnerCommands();
      if (sessionId !== undefined && !this.#attachments.status(sessionId).registered) {
        this.#sessionOwners.delete(sessionId);
        this.#sandboxSessions.delete(sessionId);
        this.#sandboxAwaitingName.delete(sessionId);
        this.#delegations.delete(sessionId);
        this.#tagOverrides.delete(sessionId);
        this.#topicWatches.delete(sessionId);
        this.#commands.delete(sessionId);
        this.#unanswered.forget(sessionId);
      }
      this.#checkCommands();
    });
  }

  async #handle(connection: ConnectionId, value: unknown): Promise<void> {
    const telemetry = this.#options.telemetry;
    if (telemetry === undefined) {
      await this.#handleRequest(connection, value);
      this.#checkCommands();
      return;
    }
    // A bounded label: the request's type only once it parses, else "invalid".
    let type = "invalid";
    let usage: Record<string, string | number> = {};
    // The caller's span (a runner's client span of the request), when it passed one: the
    // request's span is its child (docs/observability.md#traces); else it starts a trace.
    let parent: SpanContext | null = null;
    try {
      const parsed = parseRequest(value);
      type = parsed.type;
      usage = meterSpanAttributes(parsed.meter);
      parent = parseTraceContext(parsed.traceparent, parsed.tracestate) ?? null;
    } catch {
      // Counted as invalid; #handleRequest answers it.
    }
    const context = { outcome: "ok" };
    const started = performance.now();
    await telemetry.tracer.withSpan(
      `ipc ${type}`,
      { kind: "server", parent, attributes: { "ipc.request.type": type, ...usage } },
      (span) =>
        this.#requestContext.run(context, async () => {
          await this.#handleRequest(connection, value);
          if (context.outcome !== "ok") {
            span.fail(context.outcome);
          }
        }),
    );
    telemetry.ipcRequest(type, context.outcome, (performance.now() - started) / 1000);
    this.#checkCommands();
  }

  async #handleRequest(connection: ConnectionId, value: unknown): Promise<void> {
    let request: Request;
    try {
      request = parseRequest(value);
    } catch (error) {
      const id = (value as { id?: unknown } | null)?.id;
      this.#respond(connection, typeof id === "number" ? id : 0, "bad-request", error as Error);
      return;
    }
    const allowed = await this.#gate(connection, request);
    if (allowed === undefined) {
      return;
    }
    // Whatever runs for the request knows whose it is (see requesterLabel).
    await this.#requester.run(allowed.sessionId, () => this.#serve(connection, allowed));
  }

  /**
   * What a connection may ask (#225, step 12). The switchboard's own user's may
   * ask anything, as before. A shared-socket connection first proves its OS
   * user; then it may not make owner-level requests, name files (they travel
   * as contents), act for another user's sessions, or claim another user's
   * identity. Returns the request to serve (an attach's claim made to fit),
   * or undefined once refused.
   */
  async #gate(connection: ConnectionId, request: Request): Promise<Request | undefined> {
    const { id, sessionId } = request;
    const principal = this.#principals.get(connection) ?? { kind: "local" };
    if (request.type === "auth-challenge" || request.type === "auth-prove") {
      await this.#authenticate(connection, request, principal);
      return undefined;
    }
    if (request.type === "auth-remote") {
      this.#authenticateRemote(connection, request, principal);
      return undefined;
    }
    if (principal.kind === "pending") {
      this.#respond(
        connection,
        id,
        "unauthorized",
        "on the shared socket, prove your OS user first (auth-challenge, auth-prove)",
      );
      return undefined;
    }
    if (principal.kind === "relay") {
      this.#respond(
        connection,
        id,
        "unauthorized",
        "a relay's connection names its session's user first (auth-remote)",
      );
      return undefined;
    }
    if (principal.kind === "sandbox") {
      return this.#gateSandbox(connection, request, principal.profile);
    }
    if (request.type === "bot-alert" && principal.kind !== "local") {
      // Another bot's switchboard runs as the owner, and links on the owner's private socket.
      this.#respond(
        connection,
        id,
        "unauthorized",
        "another bot's alerts come over the owner's private socket only",
      );
      return undefined;
    }
    if (
      (request.type === "envoy" ||
        request.type === "account-state" ||
        request.type === "account-login" ||
        request.type === "account-history" ||
        request.type === "account-media" ||
        request.type === "account-peer-action" ||
        request.type === "account-renamed" ||
        request.type === "account-removed") &&
      principal.kind !== "local"
    ) {
      // The account is the owner's, and the switchboard runs as the owner: trusted or not, no
      // other OS user's (nor another host's) connection links one.
      this.#respond(
        connection,
        id,
        "unauthorized",
        "an envoy links on the owner's private socket only, not another OS user's",
      );
      return undefined;
    }
    const owner = principal.kind === "local" ? "local" : `user:${principal.user}`;
    const holder = this.#sessionOwners.get(sessionId);
    if (principal.kind === "local") {
      if (request.type === "register" && holder === undefined) {
        this.#sessionOwners.set(sessionId, owner);
      }
      return request;
    }
    const refuse = (message: string, code: ErrorCode = "not-shared"): undefined => {
      this.#respond(connection, id, code, message);
      return undefined;
    };
    if (holder !== undefined && holder !== owner) {
      return refuse("that session belongs to another user", "unauthorized");
    }
    if (OWNER_ONLY_REQUESTS.has(request.type) && !this.#isTrusted(principal)) {
      return refuse(`${request.type} is for the owner's own sessions, not other OS users'`);
    }
    if (request.type === "usage" && request.by === "user" && !this.#isTrusted(principal)) {
      // Who the bot's people are, and what their work cost, is the owner's to read.
      return refuse("usage by user is for the owner's own sessions, not other OS users'");
    }
    // Trusted or not, the switchboard runs as the owner: it writes nothing into
    // another user's folders (downloads come back as contents), and opens a
    // path only when that user could read it themselves; a session on
    // another host has no files here at all.
    if (request.type === "download" && request.contents !== true) {
      return refuse(
        "files travel as contents for sessions of other OS users: download with contents",
      );
    }
    if (request.type === "one-shot-link") {
      // What comes lands in the owner's folders, which other users can't read.
      return refuse("one-shot links are for the owner's own sessions, not other OS users'");
    }
    const pathProblem = await this.#pathProblem(principal, request);
    if (pathProblem !== undefined) {
      return refuse(pathProblem);
    }
    if (request.type === "bot-profile" && request.action === "set" && request.confirm !== true) {
      // The bot's face to everyone: a session of another OS user (or host) changes it only on
      // the owner's press in Telegram, trusted or not.
      return { ...request, confirm: true };
    }
    if (request.type === "forget" && request.identity !== undefined) {
      if (!this.#identityIsUsers(request.identity, principal.user)) {
        return refuse("that identity belongs to another user", "unauthorized");
      }
    }
    if (request.type === "register" && holder === undefined) {
      this.#sessionOwners.set(sessionId, owner);
    }
    if (
      request.type === "runner" &&
      request.identity !== undefined &&
      !this.#identityIsUsers(request.identity, principal.user)
    ) {
      // As an attach's claim: another user's identity (and its topic) is not taken.
      this.#log(
        `runner of session ${sessionId} of ${principal.user}: another user's identity, not taken`,
      );
      const { identity: _dropped, ...rest } = request;
      return rest;
    }
    if (request.type === "attach") {
      // The user is the proven one; another user's identity is not presented.
      const claim = request.identity;
      const presented =
        claim?.id !== undefined && this.#identityIsUsers(claim.id, principal.user)
          ? claim.id
          : undefined;
      if (claim?.id !== undefined && presented === undefined) {
        this.#log(`session ${sessionId} of ${principal.user}: another user's identity, not taken`);
      }
      const { id: _dropped, ...rest } = claim ?? {};
      return {
        ...request,
        identity: {
          ...rest,
          ...(presented !== undefined && { id: presented }),
          user: principal.user,
          // A session on another host: the host it named when its connection came in.
          ...(principal.host !== undefined && { host: principal.host }),
        },
      };
    }
    return request;
  }

  /**
   * What a sandbox link may ask (docs/design/sandboxes.md): only for sessions
   * registered on a link of its profile; an attach names the session's
   * creator, who must belong to the profile, can't change later, and (in a
   * `per: creator` profile) holds no other live session; files travel as
   * contents; and every request passes the profile's policy
   * (sandbox-policy.ts), which may refuse it or fill it in. Returns the
   * request to serve, or undefined once refused.
   */
  #gateSandbox(connection: ConnectionId, request: Request, name: string): Request | undefined {
    const { id, sessionId } = request;
    const refuse = (message: string, code: ErrorCode = "sandbox-refused"): undefined => {
      this.#log(`sandbox ${name}: ${request.type} of session ${sessionId} refused: ${message}`);
      this.#respond(connection, id, code, message);
      return undefined;
    };
    const config = this.#options.sandboxes;
    const profile = config?.profiles.get(name);
    if (config === undefined || profile === undefined) {
      return refuse(`sandbox profile ${name} is no longer configured`);
    }
    const owner = sandboxOwner(name);
    const holder = this.#sessionOwners.get(sessionId);
    if (holder !== undefined && holder !== owner) {
      return refuse("that session is not one of this sandbox's", "unauthorized");
    }
    if (holder === undefined && !SANDBOX_BEFORE_REGISTER.has(request.type)) {
      return refuse("register the session on this link first", "not-registered");
    }
    let creator = this.#sandboxSessions.get(sessionId)?.creator;
    if (request.type === "attach") {
      // The creator is the one the profile's runner named, never the session's word.
      const named = this.#sandboxNamed.get(sessionId);
      if (named === undefined || named.profile !== name) {
        // Its runner may be linking again (it and the session both come back after a
        // switchboard restart, in either order): once it names the session, it attaches.
        const waits = holder === owner && this.#attachments.status(sessionId).registered;
        if (waits) {
          this.#sandboxAwaitingName.set(sessionId, name);
        }
        return refuse(
          `session ${sessionId} was not named by sandbox ${name}'s runner: sandbox sessions are run by teleclaude run --sandbox ${name}${waits ? " (it is told to attach again once its runner names it)" : ""}`,
        );
      }
      this.#sandboxAwaitingName.delete(sessionId);
      const why = this.#sandboxCreatorProblem(sessionId, profile, named.creator);
      if (why !== undefined) {
        return refuse(why);
      }
      creator = named.creator;
    }
    // A sandbox names no paths, wherever it runs: its files travel as contents.
    if (request.type === "download" && request.contents !== true) {
      return refuse("files travel as contents for sandbox sessions: download with contents");
    }
    const paths = sandboxPathProblem(request);
    if (paths !== undefined) {
      return refuse(paths);
    }
    const context = this.#sandboxContext(
      config,
      profile,
      creator,
      (pollId) => this.#created.get(`poll:${pollId}`) === sessionId,
    );
    const verdict = sandboxVerdict(request, context);
    if (!verdict.ok) {
      return refuse(verdict.reason);
    }
    const allowed = verdict.request;
    if (allowed.type === "register" && holder === undefined) {
      this.#sessionOwners.set(sessionId, owner);
    }
    if (SANDBOX_POSTS.has(allowed.type)) {
      this.#sandboxActive(sessionId, "lastOutAt");
    }
    if (allowed.type !== "attach") {
      return allowed;
    }
    this.#sandboxSessions.set(sessionId, {
      profile: name,
      ...(creator !== undefined && { creator }),
    });
    // Its identity is its sandbox's: an identity recorded for anyone else (the
    // owner's sessions, another creator's) is not presented; a new one is made.
    const user = sandboxUser(name, creator);
    const claim = allowed.identity;
    const presented =
      claim?.id !== undefined && this.#identityIsUsers(claim.id, user) ? claim.id : undefined;
    if (claim?.id !== undefined && presented === undefined) {
      this.#log(`sandbox ${name}: session ${sessionId} claimed another's identity, not taken`);
    }
    const { id: _dropped, ...rest } = claim ?? {};
    // Its roles are the config's (its creator's and its profile's), whatever its plugin says.
    const { roles: _roles, rolesSource: _source, ...withoutRoles } = allowed;
    return {
      ...withoutRoles,
      roles: sandboxRoles(config, profile, creator).filter((role) =>
        this.#rolesConfig.defined.has(role),
      ),
      identity: { ...rest, ...(presented !== undefined && { id: presented }), user },
    };
  }

  /** What a sandbox session's requests are decided by (sandbox-policy.ts), as things are now. */
  #sandboxContext(
    config: SandboxesConfig,
    profile: SandboxProfile,
    creator: number | undefined,
    madePoll: (pollId: string) => boolean,
  ): SandboxContext {
    const connected = this.#creatorConnected(profile, creator);
    return {
      config,
      profile,
      creator,
      creatorConnected: connected,
      ownerTerminal: profile.ownerTerminal || !connected,
      ownerId: this.#options.ownerChatId,
      sendTarget: (to) => this.#sandboxSendProblem(profile, to),
      madePoll,
      roleApps: this.#rolesAppsOf(sandboxRoles(config, profile, creator)),
      settings: sandboxRoles(config, profile, creator).some(
        (role) => this.#rolesConfig.defined.get(role)?.settings === true,
      ),
      settingsTool: (tool) => this.#options.extensions?.settingsTool?.(tool) === true,
      secretary: (() => {
        const role = this.#options.secretary?.role();
        return role !== undefined && sandboxRoles(config, profile, creator).includes(role);
      })(),
      secretaryTool: (tool) => this.#options.extensions?.secretaryTool?.(tool) === true,
      sandboxTool: (tool) => this.#options.extensions?.sandboxTool?.(tool) === true,
    };
  }

  /**
   * Why a sandbox session may not be for this creator, or undefined: in a
   * `per: creator` profile it names one of the profile's creators, whom no
   * other live session of the profile holds; in a `per: profile` one it names
   * none. A session's creator never changes.
   */
  #sandboxCreatorProblem(
    sessionId: string,
    profile: SandboxProfile,
    creator: number | undefined,
  ): string | undefined {
    const known = this.#sandboxSessions.get(sessionId);
    if (known !== undefined && known.creator !== creator) {
      return "a sandbox session's creator can't change";
    }
    if (profile.per === "profile") {
      return creator === undefined
        ? undefined
        : `sandbox ${profile.name} has one session for everyone it serves: it names no creator`;
    }
    if (creator === undefined) {
      return `sandbox ${profile.name} has a session per creator: its runner names the creator`;
    }
    const entry = this.#options.sandboxes?.creators.get(creator);
    if (entry === undefined || entry.sandbox !== profile.name) {
      return `${creator} is not a creator of sandbox ${profile.name}`;
    }
    for (const [other, sandbox] of this.#sandboxSessions) {
      if (
        other !== sessionId &&
        sandbox.profile === profile.name &&
        sandbox.creator === creator &&
        this.#attachments.bySession(other) !== undefined
      ) {
        return `${entry.name}'s sandbox session is live already`;
      }
    }
    return undefined;
  }

  /**
   * Why a sandbox session may not `session_send` to a target, or undefined:
   * it reaches the front desk, and the sessions of the profiles it `talks-to`;
   * the owner's own sessions only through the owner (an owner-request).
   */
  #sandboxSendProblem(profile: SandboxProfile, to: SessionSendTarget): string | undefined {
    const reach = `a sandbox session reaches only the front desk and sandboxes ${profile.talksTo.join(", ")}`;
    if (typeof to === "object" && "roles" in to) {
      return to.roles.every((role) => role === FRONT_DESK_ROLE) ? undefined : reach;
    }
    const names = typeof to === "string" ? [to] : to.sessions;
    for (const name of names) {
      const target = this.#sandboxOfTarget(name);
      if (target === "front-desk") {
        continue;
      }
      if (target === undefined || !profile.talksTo.includes(target)) {
        return `${reach}; ${name} is none of them`;
      }
    }
    return undefined;
  }

  /**
   * What a session-send target (an identity or a name) is to a sandbox: the
   * front desk, a sandbox session of a profile, or neither (undefined).
   */
  #sandboxOfTarget(name: string): string | undefined {
    const key = name.toLowerCase();
    for (const session of this.#attachments.attachedAll()) {
      const identity = this.#identities.get(session.sessionId);
      if (identity?.id !== name && (identity?.name ?? session.label).toLowerCase() !== key) {
        continue;
      }
      if (this.#attachments.attached?.sessionId === session.sessionId) {
        return "front-desk";
      }
      return this.#sandboxSessions.get(session.sessionId)?.profile;
    }
    // Away: its recorded identity says whose it is.
    try {
      const user = this.#options.sessions?.identity?.(name)?.user;
      return user === undefined ? undefined : profileOfSandboxUser(user);
    } catch {
      return undefined;
    }
  }

  /**
   * A sandbox profile's runner (docs/design/sandboxes.md), on the profile's
   * socket only: it claims the profile (one connection at a time), names the
   * creator of each session it runs before the session attaches, and asks for
   * the profile's plan and for GitHub tokens to clone the profile's
   * repositories. Everything but the claim comes from the claiming connection.
   */
  async #sandboxRunner(
    connection: ConnectionId,
    id: number,
    action: SandboxRunnerAction,
  ): Promise<void> {
    const principal = this.#principalOf(connection);
    if (principal.kind !== "sandbox") {
      this.#respond(
        connection,
        id,
        "bad-request",
        "sandbox-runner is for a sandbox profile's runner, on the profile's socket",
      );
      return;
    }
    const name = principal.profile;
    const config = this.#options.sandboxes;
    const profile = config?.profiles.get(name);
    const refuse = (message: string, code: ErrorCode = "sandbox-refused"): void => {
      this.#log(`sandbox ${name}: its runner's ${action.kind} refused: ${message}`);
      this.#respond(connection, id, code, message);
    };
    if (config === undefined || profile === undefined) {
      refuse(`sandbox profile ${name} is no longer configured`);
      return;
    }
    if (action.kind === "claim") {
      const why = this.#sandboxClaimProblem(connection, config, profile, action.creator);
      if (why !== undefined) {
        refuse(why);
        return;
      }
      const claim = {
        profile: name,
        ...(action.creator !== undefined && { creator: action.creator }),
      };
      this.#sandboxRunners.set(connection, claim);
      this.#log(`sandbox ${claimLabel(claim)}: its runner linked`);
      this.#write(connection, {
        type: "response",
        id,
        ok: true,
        sandboxRunner: {
          profile: sandboxRunnerProfile(
            this.#options.botName ?? "",
            config,
            profile,
            action.creator,
            (creator) => this.sandboxBriefOn(name, creator),
          ),
        },
      });
      return;
    }
    const claim = this.#sandboxRunners.get(connection);
    if (claim === undefined || claim.profile !== name) {
      refuse(`only sandbox ${name}'s runner asks this: claim the profile first`, "unauthorized");
      return;
    }
    if (action.kind === "report" || action.kind === "model-refused") {
      this.#sandboxReport(connection, id, claim, action);
      return;
    }
    if (action.kind === "permission") {
      await this.#sandboxPermission(connection, id, claim, action);
      return;
    }
    if (action.kind === "brief") {
      await this.#sandboxBrief(connection, id, claim, action);
      return;
    }
    const creator = action.kind === "credentials" ? undefined : action.creator;
    if (
      claim.creator !== undefined &&
      (action.kind === "session" || action.kind === "token") &&
      creator !== claim.creator
    ) {
      refuse(`this runner claimed creator ${claim.creator} of sandbox ${name} alone`);
      return;
    }
    if (action.kind === "session" || action.kind === "token") {
      if (profile.per === "profile" && creator !== undefined) {
        refuse(`sandbox ${name} has one session for everyone it serves: it names no creator`);
        return;
      }
      if (profile.per === "creator") {
        const entry = creator === undefined ? undefined : config.creators.get(creator);
        if (entry === undefined || entry.sandbox !== name) {
          refuse(
            creator === undefined
              ? `sandbox ${name} has a session per creator: name one`
              : `${creator} is not a creator of sandbox ${name}`,
          );
          return;
        }
      }
    }
    switch (action.kind) {
      case "session": {
        const known = this.#sandboxNamed.get(action.session);
        if (
          (known !== undefined && (known.profile !== name || known.creator !== creator)) ||
          (this.#sessionOwners.get(action.session) ?? sandboxOwner(name)) !== sandboxOwner(name)
        ) {
          refuse(`session ${action.session} is another's: a session's creator never changes`);
          return;
        }
        // The creator's earlier sessions that are gone: no longer named.
        for (const [other, named] of [...this.#sandboxNamed]) {
          if (
            other !== action.session &&
            named.profile === name &&
            named.creator === creator &&
            !this.#attachments.status(other).registered
          ) {
            this.#sandboxNamed.delete(other);
          }
        }
        this.#sandboxNamed.set(action.session, {
          profile: name,
          ...(creator !== undefined && { creator }),
        });
        this.#write(connection, { type: "response", id, ok: true });
        this.#attachAgainOnceNamed(action.session, name);
        return;
      }
      case "credentials": {
        const plan = profile.plan;
        const ask = this.#options.sandboxPlan;
        if (plan === undefined) {
          refuse(`sandbox ${name} names no plan (plan:)`);
          return;
        }
        if (ask === undefined) {
          refuse("this switchboard can't reach the owner's custodian", "bad-request");
          return;
        }
        let token: Secret;
        try {
          token = await ask(plan);
        } catch (error) {
          refuse(`plan ${plan}: ${(error as Error).message}`, "bad-request");
          return;
        }
        this.#log(`sandbox ${name}: its runner got plan ${plan}'s credentials`);
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          // Revealed here, onto the profile's own socket: for claude's environment only.
          sandboxRunner: { credentials: { plan, token: token.reveal() } },
        });
        return;
      }
      case "token": {
        const repos = sandboxRepos(config, profile, creator);
        if (!repos.some((repo) => repo.toLowerCase() === action.repo.toLowerCase())) {
          refuse(
            repos.length === 0
              ? `sandbox ${name} has no repositories`
              : `a token only for the sandbox's repositories (${repos.join(", ")})`,
          );
          return;
        }
        // As the session's roles' App (its creator's, then its profile's), never another.
        const hosted = this.#options.extensions;
        const user = sandboxUser(name, creator);
        const roles = sandboxRoles(config, profile, creator).filter((role) =>
          this.#rolesConfig.defined.has(role),
        );
        const answer =
          hosted === undefined
            ? { text: "this bot has no extensions", error: true }
            : await hosted.call(
                GITHUB_TOKEN_TOOL,
                { repo: action.repo },
                {
                  identity: user,
                  name: user,
                  roles,
                  owner: false,
                  sandbox: true,
                  maySendTo: () => false,
                },
              );
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          sandboxRunner: { token: answer },
        });
        return;
      }
    }
  }

  /**
   * A session its runner just named: if its attach was refused for want of that
   * name (the session came back before its runner did) and it is still registered
   * and unattached, it is told to attach again.
   */
  #attachAgainOnceNamed(sessionId: string, profile: string): void {
    if (this.#sandboxAwaitingName.get(sessionId) !== profile) {
      return;
    }
    this.#sandboxAwaitingName.delete(sessionId);
    const registration = this.#attachments.bySession(sessionId);
    if (registration === undefined || this.#attachments.status(sessionId).attached) {
      return;
    }
    this.#log(`sandbox ${profile}: session ${sessionId} named by its runner: told to attach again`);
    this.#write(registration.connection, { type: "event", event: { type: "attach-again" } });
  }

  /**
   * Why a connection may not claim a sandbox profile (or one creator of it), or
   * undefined: a creator is claimed alone only in a `per: creator` profile, and
   * only one of the profile's; a live claim of the whole profile excludes any
   * other claim, and a live claim of a creator excludes the whole profile and
   * that creator.
   */
  #sandboxClaimProblem(
    connection: ConnectionId,
    config: SandboxesConfig,
    profile: SandboxProfile,
    creator: number | undefined,
  ): string | undefined {
    const name = profile.name;
    if (creator !== undefined) {
      if (profile.per !== "creator") {
        return `sandbox ${name} has one session for everyone it serves: its runner claims the whole profile`;
      }
      const entry = config.creators.get(creator);
      if (entry === undefined || entry.sandbox !== name) {
        return `${creator} is not a creator of sandbox ${name}`;
      }
    }
    for (const [other, claim] of this.#sandboxRunners) {
      if (other === connection || claim.profile !== name || !this.#connections.has(other)) {
        continue;
      }
      if (claim.creator === undefined) {
        return `sandbox ${name} has a runner for the whole profile already`;
      }
      if (creator === undefined) {
        return `sandbox ${name} has a runner for creator ${claim.creator} already: a whole-profile runner and per-creator runners exclude each other`;
      }
      if (claim.creator === creator) {
        return `sandbox ${name} has a runner for creator ${creator} already`;
      }
    }
    return undefined;
  }

  /**
   * Runs an apps action; a publish that carries contents is unpacked from the
   * connection's uploads into a private temporary folder first, published from
   * there (the apps keep a copy) and the folder removed.
   */
  async #runApps(
    connection: ConnectionId,
    action: AppsRequestAction,
    run: (action: AppsAction) => Promise<AppsOutcome>,
  ): Promise<AppsOutcome> {
    if (!isContentsPublish(action)) {
      return run(action);
    }
    const { contents, ...rest } = action;
    const parent = await mkdtemp(path.join(await this.#transfers.dir(), "app-"));
    try {
      const dir = await unpackAppContents(contents, parent, (upload) =>
        this.#transfers.uploaded(connection, upload),
      );
      return await run({ ...rest, dir });
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  }

  /** A sandbox session's profile and creator, or undefined for any other session. */
  #sandboxOf(sessionId: string): { profile: SandboxProfile; creator?: number } | undefined {
    const known = this.#sandboxSessions.get(sessionId);
    const profile =
      known === undefined ? undefined : this.#options.sandboxes?.profiles.get(known.profile);
    return profile === undefined
      ? undefined
      : { profile, ...(known?.creator !== undefined && { creator: known.creator }) };
  }

  /** A sandbox session's chats (sandboxChats); undefined for any other session. */
  #sandboxChats(sessionId: string): Set<number> | undefined {
    const sandbox = this.#sandboxOf(sessionId);
    const config = this.#options.sandboxes;
    return sandbox === undefined || config === undefined
      ? undefined
      : sandboxChats(config, sandbox.profile, sandbox.creator);
  }

  /** Contacts as a sandbox session sees them: its chats, and the people seen there. */
  #sandboxContacts(sessionId: string, contacts: ContactsResult): ContactsResult {
    const chats = this.#sandboxChats(sessionId);
    if (chats === undefined) {
      return contacts;
    }
    const groups = [...chats].filter((chatId) => chatId < 0);
    const seen = this.#options.sendersIn?.(groups) ?? new Set<number>();
    return {
      users: contacts.users.filter((user) => chats.has(user.id) || seen.has(user.id)),
      groups: contacts.groups.filter((group) => chats.has(group.id)),
      truncated: contacts.truncated,
    };
  }

  /**
   * Whether a session in the sessions list is shown to the asking one: any
   * to the owner's own sessions; to a sandbox, the front desk and the
   * sessions of the profiles it talks to.
   */
  #sandboxMaySee(asking: string, session: AttachedSessionInfo): boolean {
    const sandbox = this.#sandboxOf(asking);
    if (sandbox === undefined || session.self === true || session.frontDesk) {
      return true;
    }
    const target =
      session.identity === undefined ? undefined : this.#sandboxOfTarget(session.identity);
    return target !== undefined && sandbox.profile.talksTo.includes(target);
  }

  /**
   * A person's work as the switchboard attributes it now: their access to
   * the bot (the owner, DM, group, both, or none: a stranger) and whether
   * they are one of its creators. For an app's call (docs/design/model-tools.md#whom-a-call-is-for).
   */
  personWork(userId: number): PersonAttribution {
    if (userId === this.#options.ownerChatId) {
      return { kind: "person", id: userId, access: "owner" };
    }
    const given = this.#options.accessOf?.(userId);
    const access =
      given === "owner" || given === "dm" || given === "group" || given === "both"
        ? given
        : "stranger";
    return {
      kind: "person",
      id: userId,
      access,
      ...(this.#options.sandboxes?.creators.has(userId) === true && { creator: true as const }),
    };
  }

  /**
   * What a per-user grant check needs of an attached session's call, by the
   * session's identity (docs/design/model-tools.md#whom-a-call-is-for): whom
   * its current work is for (unknown when nothing delivered started it: its
   * own terminal), the role that work is for, its name and the roles it
   * holds, and its sandbox profile. Undefined when no attached session has
   * that identity.
   */
  grantCallerOf(identity: string): GrantCaller | undefined {
    if (identity === "") {
      return undefined;
    }
    for (const [sessionId, known] of this.#identities) {
      if (known.id !== identity || !this.#attachments.canSend(sessionId)) {
        continue;
      }
      const work = this.#work.get(sessionId);
      const sandbox = this.#sandboxSessions.get(sessionId);
      const attribution =
        sandbox === undefined
          ? (work?.attribution ?? { kind: "unknown" })
          : this.#sandboxAttribution(sandbox.creator, work?.attribution);
      return {
        sessionId,
        name: known.name,
        roles: this.#heldBy(sessionId),
        attribution: attribution ?? { kind: "unknown" },
        ...(work?.role !== undefined && { role: work.role }),
        ...(sandbox !== undefined && { sandbox: sandbox.profile }),
        ...(sandbox?.creator !== undefined && { sandboxCreator: sandbox.creator }),
        ...(attribution === undefined && {
          unattributed:
            "a sandbox session's call is for the person its work is for, never the owner: its current work came from none (its terminal, the owner, a watch or nothing yet)",
        }),
        trigger: this.#usageTriggers.of(sessionId),
      };
    }
    return undefined;
  }

  /**
   * Whom a sandbox session's call is for (docs/design/sandboxes.md#model-tools): in a
   * `per: creator` profile always its creator, whatever its work came from, so it never acts
   * for the owner or anyone else; in a `per: profile` one the person its work is for, from the
   * switchboard's own record, unless that is the owner or nobody (undefined: the call is for
   * nobody it may act for). A timer that person's work set stays named.
   */
  #sandboxAttribution(
    creator: number | undefined,
    work: WorkAttribution | undefined,
  ): WorkAttribution | undefined {
    if (creator !== undefined) {
      return this.personWork(creator);
    }
    if (work?.kind === "person" && work.id !== this.#options.ownerChatId) {
      return work;
    }
    return undefined;
  }

  /**
   * Delivers a model tool's result to the session that made the call, by its identity
   * (docs/design/model-tools.md#the-session-tool): an attached one now, one that is away when it
   * attaches again. With `files: "paths"` (the switchboard's own user's session) the images are
   * written into `dir`; otherwise they go into a hand-off the session's side fetches into `dir`,
   * since the switchboard never writes into another user's folders. A failure to write them
   * turns the result into `failed`, with the reason.
   */
  async deliverImageResult(
    to: { identity: string; files: "paths" | "contents" },
    event: ImageResultEvent,
    images: readonly { bytes: Uint8Array; name: string }[] = [],
  ): Promise<ImageResultEvent> {
    let delivered = event;
    if (madeImages(event.outcome) && images.length > 0) {
      try {
        delivered =
          to.files === "paths"
            ? { ...event, files: await writeResultFiles(event.dir, images) }
            : { ...event, handOff: await this.#handOffImages(images) };
      } catch (error) {
        const { revisedPrompt: _revised, ...rest } = event;
        delivered = {
          ...rest,
          outcome: "failed",
          reason: `the images were made, but could not be handed over: ${(error as Error).message}`,
        };
      }
    }
    const live = this.#attachedUnder(to.identity, "");
    if (live !== undefined) {
      this.#write(live.connection, { type: "event", event: delivered });
    } else {
      this.#hold(to.identity, { heldEvent: { ...delivered, held: true } });
    }
    return delivered;
  }

  /**
   * An event for one session by its identity (an extension's watch it holds itself): written
   * to it while attached, else held for it, whatever its offline rule says, so no other
   * session gets what was meant for it.
   */
  #toIdentity(identity: string, event: SessionEvent): void {
    const live = this.#attachedUnder(identity, "");
    if (live !== undefined) {
      this.#write(live.connection, { type: "event", event });
    } else {
      this.#hold(identity, { heldEvent: event });
    }
  }

  /**
   * Makes one model call on a capable runner (docs/design/model-tools.md#picking-runners): the
   * switchboard makes none of its own. Never rejects.
   */
  callModel(request: ModelCallRequest, signal: AbortSignal): Promise<ModelCallOutcome> {
    return this.#modelCalls.call(request, signal);
  }

  /** The runners that serve a capability now, ready or not, for status lines. */
  modelServers(capability: Capability): ModelServer[] {
    return this.#modelCalls.servers(capability);
  }

  /**
   * What the linked runners' harness hosts can serve now, by their facts
   * (docs/design/model-tools.md#capabilities-as-facts): each runner once, with a link to send a
   * call on, and each capability its user's runners found through a harness it can run.
   */
  servableModels(): Servable<{ connection: ConnectionId; sessionId: string }>[] {
    const links: LinkedFacts<{ connection: ConnectionId; sessionId: string }>[] = [];
    for (const [sessionId, runner] of this.#runners) {
      if (runner.modelFacts === undefined) {
        continue;
      }
      links.push({
        link: { connection: runner.connection, sessionId },
        name: runner.name,
        user: this.#userKey(runner.connection),
        facts: runner.modelFacts,
        at: runner.modelFactsAt ?? 0,
      });
    }
    return servable(links);
  }

  /** The OS user (and host) a connection proved to be, as one key: plans are per user and host. */
  #userKey(connection: ConnectionId): string {
    const principal = this.#principals.get(connection) ?? { kind: "local" };
    if (principal.kind === "shared") {
      return `${principal.user}@${principal.host ?? ""}`;
    }
    return principal.kind;
  }

  /** The images of a result for another user's session, in a hand-off: its id. */
  async #handOffImages(images: readonly { bytes: Uint8Array; name: string }[]): Promise<string> {
    const folder = await mkdtemp(path.join(await this.#transfers.dir(), "images-"));
    try {
      const sources: HandOffSource[] = [];
      for (const image of images) {
        const name = path.basename(image.name);
        const file = path.join(folder, name);
        await writeFile(file, image.bytes, { flag: "wx", mode: 0o600 });
        sources.push({ file, name });
      }
      return (await this.#handOffs.create(sources)).id;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  /**
   * The chat a sandbox session's requests waiting for the owner show in: its
   * creator's DM (the sandbox's terminal); none for any other session.
   */
  sandboxTerminal(sessionId: string): number | undefined {
    const sandbox = this.#sandboxOf(sessionId);
    return sandbox !== undefined && this.#creatorConnected(sandbox.profile, sandbox.creator)
      ? sandbox.creator
      : undefined;
  }

  /** Whether a session is a sandbox's that has no terminal in the owner's DM. */
  #walledOff(sessionId: string): boolean {
    const sandbox = this.#sandboxOf(sessionId);
    return (
      sandbox !== undefined &&
      !sandbox.profile.ownerTerminal &&
      this.#creatorConnected(sandbox.profile, sandbox.creator)
    );
  }

  /**
   * Whether a sandbox session's creator can be messaged by the bot: they
   * opened their private chat with it. Until then the session's terminal is
   * the owner's (docs/design/sandboxes.md, "Before a creator has connected").
   * A session for everyone a profile serves has no one creator: connected.
   */
  #creatorConnected(profile: SandboxProfile, creator: number | undefined): boolean {
    if (creator === undefined || profile.per !== "creator") {
      return true;
    }
    return this.#options.privateChatOpened?.(creator) ?? true;
  }

  /**
   * Whether an identity is a sandbox session's that has no terminal in the
   * owner's DM: its topic there, if any, no longer takes the owner's messages.
   */
  #walledOffIdentity(identity: string): boolean {
    const attached = this.#attachedUnder(identity, "");
    if (attached !== undefined) {
      return this.#walledOff(attached.sessionId);
    }
    let user: string | undefined;
    try {
      user = this.#options.sessions?.identity?.(identity)?.user;
    } catch {
      return false;
    }
    const match = user === undefined ? null : /^sandbox:([a-z][a-z0-9-]*)(?::(\d+))?$/.exec(user);
    if (match === null) {
      return false;
    }
    const profile = this.#options.sandboxes?.profiles.get(match[1] as string);
    if (profile === undefined) {
      return true;
    }
    const creator = match[2] === undefined ? undefined : Number(match[2]);
    return !profile.ownerTerminal && this.#creatorConnected(profile, creator);
  }

  /** Stamps a sandbox session's latest message in or out, for the health view. */
  #sandboxActive(sessionId: string, field: "lastInAt" | "lastOutAt"): void {
    const known = this.#sandboxSessions.get(sessionId);
    if (known === undefined) {
      return;
    }
    const activity = this.#activityOf(known.profile, known.creator);
    activity[field] = Date.now();
  }

  #activityOf(profile: string, creator: number | undefined): SandboxActivity {
    const key = sandboxHeldKey(profile, creator);
    let activity = this.#sandboxActivity.get(key);
    if (activity === undefined) {
      activity = { restarts: 0 };
      this.#sandboxActivity.set(key, activity);
    }
    return activity;
  }

  /**
   * A creator opened their private chat with the bot (the store recorded it for
   * the first time): their sandbox session's terminal moves from the owner's DM
   * to them. The owner is told once, and keeps the session's topic only where
   * the profile says so (`owner-terminal`).
   */
  async privateChatOpened(userId: number): Promise<void> {
    const config = this.#options.sandboxes;
    const creator = config?.creators.get(userId);
    const profile = creator === undefined ? undefined : config?.profiles.get(creator.sandbox);
    if (creator === undefined || profile === undefined || profile.per !== "creator") {
      return;
    }
    let sessionName = sandboxSessionName(profile.name, creator);
    for (const [sessionId, sandbox] of this.#sandboxSessions) {
      if (sandbox.profile !== profile.name || sandbox.creator !== userId) {
        continue;
      }
      const identity = this.#identities.get(sessionId);
      if (identity === undefined) {
        continue;
      }
      sessionName = identity.name;
      const topic = this.#ownTopics.get(identity.id);
      if (topic !== undefined && !profile.ownerTerminal) {
        // Its topic here is closed to it: no longer its terminal, nor the owner's way in.
        this.#ownTopics.delete(identity.id);
        this.#setTopicStatus(
          topic.threadId,
          `${identity.name} · moved to ${creator.name}`,
          "offline",
        );
      }
    }
    this.#log(`sandbox ${profile.name}: ${creator.name} opened their private chat with the bot`);
    const text =
      `${creator.name} opened their private chat with the bot: sandbox session ${sessionName} ` +
      `answers them there now.` +
      (profile.ownerTerminal
        ? " Its topic here stays yours (owner-terminal)."
        : " Its topic here is closed; set owner-terminal: true on the profile to keep one.");
    try {
      await this.#options.messenger.send(this.#options.ownerChatId, text, undefined, "switchboard");
    } catch (error) {
      this.#log(`telling the owner a creator connected failed: ${(error as Error).message}`);
    }
    this.#syncTopics();
  }

  /**
   * Every sandbox session the config expects, and how it is (docs/design/
   * sandboxes.md, "Health"): one per creator of a `per: creator` profile,
   * one for a `per: profile` one; a slot without a runner or without a live
   * session is missing. For the owner's sessions.
   */
  sandboxHealth(): SandboxHealth[] {
    const config = this.#options.sandboxes;
    if (config === undefined) {
      return [];
    }
    const claims = [...this.#sandboxRunners]
      .filter(([connection]) => this.#connections.has(connection))
      .map(([, claim]) => claim);
    const entries: SandboxHealth[] = [];
    for (const profile of config.profiles.values()) {
      const slots: (CreatorConfig | undefined)[] =
        profile.per === "creator" ? creatorsOf(config, profile.name) : [undefined];
      for (const creator of slots) {
        const id = creator?.id;
        const runner = claims.some(
          (claim) =>
            claim.profile === profile.name && (claim.creator === undefined || claim.creator === id),
        );
        let attached: string | undefined;
        for (const [sessionId, sandbox] of this.#sandboxSessions) {
          if (
            sandbox.profile === profile.name &&
            sandbox.creator === id &&
            this.#attachments.attachedSession(sessionId) !== undefined
          ) {
            attached = sessionId;
          }
        }
        const activity = this.#sandboxActivity.get(sandboxHeldKey(profile.name, id));
        const name =
          attached === undefined
            ? sandboxSessionName(profile.name, creator)
            : (this.#identities.get(attached)?.name ?? sandboxSessionName(profile.name, creator));
        entries.push({
          profile: profile.name,
          ...(creator !== undefined && {
            creator: { id: creator.id, name: creator.name },
            connected: this.#creatorConnected(profile, creator.id),
          }),
          session: name,
          runner,
          attached: attached !== undefined,
          ...(activity?.model !== undefined && { model: activity.model }),
          ...(activity?.lastInAt !== undefined && { lastInAt: activity.lastInAt }),
          ...(activity?.lastOutAt !== undefined && { lastOutAt: activity.lastOutAt }),
          ...(activity?.lastTurnAt !== undefined && { lastTurnAt: activity.lastTurnAt }),
          ...(activity !== undefined && activity.restarts > 0 && { restarts: activity.restarts }),
          ...(activity?.refusedModel !== undefined && { refusedModel: activity.refusedModel }),
          ...(!runner
            ? { missing: "runner" as const }
            : attached === undefined
              ? { missing: "session" as const }
              : {}),
        });
      }
    }
    return entries;
  }

  /**
   * A permission prompt of a session the sandbox runner named (its claude asks on
   * stdio), put to the owner through the permission relay: in the session's own
   * topic of the owner's DM, its creator's DM showing it waiting. Only the owner's
   * press decides; the runner only asks, waits and closes its own requests, and
   * only for an attached session it named.
   */
  async #sandboxPermission(
    connection: ConnectionId,
    id: number,
    claim: { profile: string; creator?: number },
    action: Extract<SandboxRunnerAction, { kind: "permission" }>,
  ): Promise<void> {
    const named = this.#sandboxNamed.get(action.session);
    if (
      named === undefined ||
      named.profile !== claim.profile ||
      (claim.creator !== undefined && named.creator !== claim.creator)
    ) {
      this.#respond(
        connection,
        id,
        "sandbox-refused",
        `session ${action.session} is not one this runner named`,
      );
      return;
    }
    const attached = this.#attachments.attachedSession(action.session);
    if (attached === undefined) {
      this.#respond(connection, id, "not-attached", `session ${action.session} is not attached`);
      return;
    }
    const run = this.#options.permission;
    if (run === undefined) {
      this.#respond(
        connection,
        id,
        "permission-failed",
        "this switchboard has no permission relay",
      );
      return;
    }
    try {
      const permission = await run(action.session, attached.label, action.action, {
        sandbox: true,
      });
      this.#write(connection, { type: "response", id, ok: true, permission });
    } catch (error) {
      this.#respond(connection, id, "permission-failed", error as Error);
    }
  }

  /**
   * Whether a sandbox session's briefs are on (#409): the owner's `/brief`, else its
   * profile's `brief:`.
   */
  sandboxBriefOn(profile: string, creator: number | undefined): boolean {
    let chosen: boolean | undefined;
    try {
      chosen = this.#options.briefChoices?.get(sandboxHeldKey(profile, creator));
    } catch (error) {
      this.#log(`reading the owner's /brief failed: ${(error as Error).message}`);
    }
    return chosen ?? this.#options.sandboxes?.profiles.get(profile)?.brief === true;
  }

  /**
   * The sandbox session an identity is: its profile and creator, from the user its identity
   * is recorded for (`sandboxUser`). Undefined for the owner's own sessions.
   */
  sandboxSlotOf(identity: string): { profile: string; creator?: number } | undefined {
    let user: string | undefined;
    try {
      user = this.#options.sessions?.identity?.(identity)?.user;
    } catch {
      return undefined;
    }
    const match = /^sandbox:([a-z][a-z0-9-]*)(?::(\d+))?$/.exec(user ?? "");
    if (match === null || this.#options.sandboxes?.profiles.has(match[1] ?? "") !== true) {
      return undefined;
    }
    return {
      profile: match[1] ?? "",
      ...(match[2] !== undefined && { creator: Number(match[2]) }),
    };
  }

  /**
   * The owner's `/brief on|off` for a sandbox session (#409): kept, and told to the runner
   * of its profile (or its creator) when one is linked. Whether a runner was told.
   */
  setSandboxBrief(slot: { profile: string; creator?: number }, on: boolean): boolean {
    this.#options.briefChoices?.set(sandboxHeldKey(slot.profile, slot.creator), on);
    return this.#tellSandboxRunner(slot, {
      type: "sandbox-control",
      ...(slot.creator !== undefined && { creator: slot.creator }),
      brief: on,
    });
  }

  /** Sends an event to the runner holding a sandbox session's slot; whether one was linked. */
  #tellSandboxRunner(
    slot: { profile: string; creator?: number },
    event: Extract<SessionEvent, { type: "sandbox-control" }>,
  ): boolean {
    let told = false;
    for (const [connection, claim] of this.#sandboxRunners) {
      if (
        claim.profile === slot.profile &&
        (claim.creator === undefined || claim.creator === slot.creator)
      ) {
        this.#write(connection, { type: "event", event });
        told = true;
      }
    }
    return told;
  }

  /**
   * After a reload: each linked sandbox runner is told whether its sessions' briefs are on,
   * since a profile's `brief:` may have changed.
   */
  #resyncBriefs(): void {
    for (const [connection, claim] of this.#sandboxRunners) {
      for (const creator of this.#claimedCreators(claim)) {
        this.#write(connection, {
          type: "event",
          event: {
            type: "sandbox-control",
            ...(creator !== undefined && { creator }),
            brief: this.sandboxBriefOn(claim.profile, creator),
          },
        });
      }
    }
  }

  /**
   * The sessions a runner's claim covers, by creator (undefined: a `per: profile` profile's
   * one session); none when its profile is gone from the config.
   */
  #claimedCreators(claim: { profile: string; creator?: number }): (number | undefined)[] {
    const config = this.#options.sandboxes;
    const profile = config?.profiles.get(claim.profile);
    if (config === undefined || profile === undefined) {
      return [];
    }
    return profile.per === "profile"
      ? [undefined]
      : [...config.creators.values()]
          .filter(
            (entry) =>
              entry.sandbox === profile.name &&
              (claim.creator === undefined || entry.id === claim.creator),
          )
          .map((entry) => entry.id);
  }

  /**
   * The owner's `/digest` for a sandbox session (#409): its runner makes it when the session
   * is idle and sends it back as a `brief` action. Whether a runner was told.
   */
  requestSandboxDigest(slot: { profile: string; creator?: number }): boolean {
    return this.#tellSandboxRunner(slot, {
      type: "sandbox-control",
      ...(slot.creator !== undefined && { creator: slot.creator }),
      digest: "demand",
    });
  }

  /**
   * A profile's scheduled digest (`digest.at`, #409): each of its sessions a linked runner
   * holds makes one, when it has something to tell. How many sessions were asked.
   */
  scheduledSandboxDigests(profile: string): number {
    let asked = 0;
    for (const [connection, claim] of this.#sandboxRunners) {
      if (claim.profile !== profile) {
        continue;
      }
      for (const creator of this.#claimedCreators(claim)) {
        this.#write(connection, {
          type: "event",
          event: {
            type: "sandbox-control",
            ...(creator !== undefined && { creator }),
            digest: "scheduled",
          },
        });
        asked += 1;
      }
    }
    return asked;
  }

  /**
   * A sandbox session's brief, flag or digest (#409), from its runner: posted to the owner
   * alone, in the session's topic of the owner's DM; never to its creator. Briefs and flags
   * only while its briefs are on; a digest is one the owner or the profile's schedule asked for.
   */
  async #sandboxBrief(
    connection: ConnectionId,
    id: number,
    claim: { profile: string; creator?: number },
    action: Extract<SandboxRunnerAction, { kind: "brief" }>,
  ): Promise<void> {
    const named = this.#sandboxNamed.get(action.session);
    if (
      named === undefined ||
      named.profile !== claim.profile ||
      (claim.creator !== undefined && named.creator !== claim.creator)
    ) {
      this.#respond(
        connection,
        id,
        "sandbox-refused",
        `session ${action.session} is not one this runner named`,
      );
      return;
    }
    if (action.as !== "digest" && !this.sandboxBriefOn(named.profile, named.creator)) {
      this.#respond(connection, id, "sandbox-refused", "briefs are off for this session");
      return;
    }
    const post = this.#options.postBrief;
    if (post === undefined) {
      this.#respond(connection, id, "sandbox-refused", "this switchboard posts no briefs");
      return;
    }
    const creator =
      named.creator === undefined
        ? undefined
        : this.#options.sandboxes?.creators.get(named.creator);
    const label =
      this.#attachments.attachedSession(action.session)?.label ??
      sandboxSessionName(named.profile, creator);
    try {
      await post(action.session, label, action.as, action.text);
      this.#write(connection, { type: "response", id, ok: true });
    } catch (error) {
      this.#respond(connection, id, "sandbox-refused", error as Error);
    }
  }

  /**
   * What a sandbox runner saw of a session it named: its model, a turn that
   * ended, its restarts; or that it stopped the session for a model the
   * profile refuses, which the creator and the owner are told of, in words.
   */
  #sandboxReport(
    connection: ConnectionId,
    id: number,
    claim: { profile: string; creator?: number },
    action: Extract<SandboxRunnerAction, { kind: "report" | "model-refused" }>,
  ): void {
    const named = this.#sandboxNamed.get(action.session);
    if (
      named === undefined ||
      named.profile !== claim.profile ||
      (claim.creator !== undefined && named.creator !== claim.creator)
    ) {
      this.#respond(
        connection,
        id,
        "sandbox-refused",
        `session ${action.session} is not one this runner named`,
      );
      return;
    }
    const activity = this.#activityOf(named.profile, named.creator);
    if (action.kind === "report") {
      if (action.model !== undefined) {
        activity.model = action.model;
        delete activity.refusedModel;
      }
      if (action.turn === true) {
        activity.lastTurnAt = Date.now();
      }
      if (action.restarts !== undefined) {
        activity.restarts = action.restarts;
      }
      this.#write(connection, { type: "response", id, ok: true });
      return;
    }
    activity.model = action.model;
    activity.refusedModel = action.model;
    this.#write(connection, { type: "response", id, ok: true });
    void this.#tellModelRefused(named.profile, named.creator, action.model);
  }

  async #tellModelRefused(
    name: string,
    creatorId: number | undefined,
    model: string,
  ): Promise<void> {
    const config = this.#options.sandboxes;
    const profile = config?.profiles.get(name);
    if (config === undefined || profile === undefined) {
      return;
    }
    const creator = creatorId === undefined ? undefined : config.creators.get(creatorId);
    this.#log(
      `sandbox ${name}: its runner stopped ${creator?.name ?? "its"} session on model ${model}`,
    );
    const allowedModels = [
      ...(profile.models?.allow ?? []).map((pattern) => `allow ${pattern}`),
      ...(profile.models?.deny ?? []).map((pattern) => `deny ${pattern}`),
    ].join(", ");
    const tell = async (chatId: number, text: string): Promise<void> => {
      try {
        await this.#options.messenger.send(chatId, text, undefined, "switchboard");
      } catch (error) {
        this.#log(`telling ${chatId} of a refused model failed: ${(error as Error).message}`);
      }
    };
    if (creator !== undefined && this.#creatorConnected(profile, creator.id)) {
      await tell(
        creator.id,
        `Your sandbox session has stopped: it started on the model ${model}, which this sandbox ` +
          "doesn't allow. The bot's owner sets which models it may use, and has been told.",
      );
    }
    await tell(
      this.#options.ownerChatId,
      `Sandbox ${name}: the runner stopped ${creator === undefined ? "its session" : `${creator.name}'s session`}, ` +
        `as it started on the model ${model}, outside the profile's models (${allowedModels}). ` +
        "Fix the profile's model or models, then restart its runner.",
    );
  }

  /**
   * A file a session gave an extension's tool (a tool's `files` input): `upload:<id>`, a file
   * its ctl uploaded on this connection, or an absolute path. A path is read for the
   * switchboard's own user's sessions, and for another OS user's on this host when that user
   * could read it by its own mode bits (peer-paths.ts); never for a sandbox's or another host's,
   * whose files travel as contents.
   */
  async #readSessionFile(
    connection: ConnectionId,
    principal: Principal,
    ref: string,
  ): Promise<{ bytes: Buffer; name: string }> {
    if (ref.startsWith("upload:")) {
      const { file, name } = this.#transfers.uploadedFile(connection, ref.slice("upload:".length));
      return { bytes: await readFileAsync(file), name: path.basename(name) };
    }
    if (!path.isAbsolute(ref)) {
      throw new Error(`${ref}: paths must be absolute`);
    }
    if (principal.kind === "shared" && principal.host === undefined) {
      const why = await fileProblem(ref, {
        uid: principal.uid,
        user: principal.user,
        groups: await this.#groupsOf(principal.user).catch(() => []),
      });
      if (why !== undefined) {
        throw new Error(why);
      }
    } else if (principal.kind !== "local") {
      throw new Error("files travel as contents for this session: its ctl uploads them");
    }
    const info = await stat(ref).catch(() => undefined);
    if (info === undefined || !info.isFile()) {
      throw new Error(`${ref} is not a readable file`);
    }
    return { bytes: await readFileAsync(ref), name: path.basename(ref) };
  }

  /**
   * Why another OS user's request may not name the files it names, or
   * undefined. On this host a path is taken when that user could read it by
   * its own mode bits (see peer-paths.ts); from another host never.
   */
  async #pathProblem(
    principal: { uid: number; user: string; host?: string },
    request: Request,
  ): Promise<string | undefined> {
    const remote = principal.host !== undefined;
    const files: string[] = [];
    const folders: string[] = [];
    if (request.type === "send-media" || request.type === "secretary") {
      for (const file of request.files ?? []) {
        if (file.path !== undefined) {
          files.push(file.path);
        }
      }
    } else if (request.type === "session-send") {
      for (const file of request.files ?? []) {
        if ("path" in file) {
          files.push(file.path);
        }
      }
    } else if (request.type === "stickers") {
      const { action } = request;
      if (action.kind === "create") {
        return "sticker_create writes its file as the switchboard's user, into a folder of yours: it is for the owner's own sessions";
      }
      const sources = [
        ...("stickers" in action ? action.stickers.map((sticker) => sticker.source) : []),
        ...("sticker" in action ? [action.sticker.source] : []),
        ...("source" in action && action.source !== undefined ? [action.source] : []),
      ];
      for (const source of sources) {
        if ("path" in source) {
          files.push(source.path);
        }
      }
    } else if (request.type === "apps") {
      if (request.action.kind === "publish" && !isContentsPublish(request.action)) {
        folders.push(request.action.dir);
      }
    } else if (request.type === "bot-profile" && request.photo?.path !== undefined) {
      files.push(request.photo.path);
    }
    if (files.length === 0 && folders.length === 0) {
      return undefined;
    }
    if (remote) {
      return "files travel as contents for sessions on other hosts: upload them first (app folders and sticker files from another host are not available)";
    }
    const who: PathUser = {
      uid: principal.uid,
      user: principal.user,
      groups: await this.#groupsOf(principal.user).catch((error: unknown) => {
        this.#log(`groups of ${principal.user}: ${(error as Error).message}`);
        return [];
      }),
    };
    for (const file of files) {
      const why = await fileProblem(file, who);
      if (why !== undefined) {
        return why;
      }
    }
    for (const folder of folders) {
      const why = await folderProblem(folder, who);
      if (why !== undefined) {
        return why;
      }
    }
    return undefined;
  }

  #principalOf(connection: ConnectionId): Principal {
    return this.#principals.get(connection) ?? { kind: "local" };
  }

  /**
   * Whether an OS user's sessions have the owner's rights (`share.trusted`).
   * The switchboard's own user has them: a session of the owner's on another
   * host is the owner's, as it is here.
   */
  #isTrusted(principal: { user: string; host?: string }): boolean {
    const { user } = principal;
    return (
      isTrustedUser(this.#shared?.config.trusted, user, principal.host ?? this.#ownHost()) ||
      user === this.#ownUser()
    );
  }

  #ownUser(): string | undefined {
    return this.#options.ownUser ?? ownUserName();
  }

  /** This host, as local sessions are matched in `share.users` and `share.trusted`. */
  #ownHost(): string {
    return thisHostName(this.#options.ownHost ?? hostname());
  }

  /** Whether `share.users` lets `user` on `host` in (everyone when it is not set). */
  #isListed(user: string, host: string): boolean {
    const allowed = this.#shared?.config.users;
    return allowed === undefined || matchesShareList(allowed, user, host);
  }

  /**
   * A session on another host names itself (#225, step 13): the connection
   * came through `teleclaude relay`, which proved the account it runs as
   * here; from now on it is the named user's, as a local connection of that
   * user would be (`share.users` and `share.trusted` apply to that name), and
   * its files travel as contents.
   */
  #authenticateRemote(
    connection: ConnectionId,
    request: Request & { type: "auth-remote" },
    principal: Principal,
  ): void {
    const { id, user, host } = request;
    if (principal.kind === "pending") {
      this.#respond(
        connection,
        id,
        "unauthorized",
        "on the shared socket, prove your OS user first (auth-challenge, auth-prove)",
      );
      return;
    }
    if (principal.kind === "sandbox") {
      this.#respond(
        connection,
        id,
        "sandbox-refused",
        "a sandbox link is known by its socket; it names no user or host",
      );
      return;
    }
    if (principal.kind === "shared" && principal.host !== undefined) {
      this.#respond(connection, id, "bad-request", "this connection already named its session");
      return;
    }
    if (this.#attachments.registration(connection) !== undefined) {
      this.#respond(
        connection,
        id,
        "bad-request",
        "a connection names its session before it registers one",
      );
      return;
    }
    if (!this.#isListed(user, host) && user !== this.#ownUser()) {
      this.#log(`relay: ${user}@${host} is not in share.users; refused`);
      this.#respond(
        connection,
        id,
        "unauthorized",
        `${user}@${host} is not one of the bot's share.users`,
      );
      return;
    }
    const via =
      principal.kind === "relay"
        ? principal.via
        : principal.kind === "shared"
          ? principal.user
          : (this.#ownUser() ?? "the switchboard's user");
    const uid =
      principal.kind === "local" ? (this.#shared?.deps.uid ?? process.getuid?.()) : principal.uid;
    this.#principals.set(connection, { kind: "shared", uid: uid ?? -1, user, host, via });
    this.#log(`relay: connection ${connection} is ${user}@${host} via ssh (as ${via})`);
    this.#write(connection, {
      type: "response",
      id,
      ok: true,
      principal: { uid: uid ?? -1, user, host },
    });
  }

  /** How another OS user's session stands, from whose it is; undefined for the owner's own. */
  #otherUser(sessionId: string): "trusted" | "limited" | undefined {
    const owner = this.#sessionOwners.get(sessionId);
    if (owner === undefined || !owner.startsWith("user:")) {
      return undefined;
    }
    const user = owner.slice("user:".length);
    if (user === this.#ownUser()) {
      // The owner's own session, on another host.
      return undefined;
    }
    const connection = this.#attachments.attachedSession(sessionId)?.connection;
    const principal = connection === undefined ? undefined : this.#principals.get(connection);
    const host = principal?.kind === "shared" ? principal.host : undefined;
    return this.#isTrusted({ user, ...(host !== undefined && { host }) }) ? "trusted" : "limited";
  }

  /** Whether an attached session is on another host (through `teleclaude relay`, step 13). */
  #viaSsh(sessionId: string): boolean {
    const connection = this.#attachments.attachedSession(sessionId)?.connection;
    if (connection === undefined) {
      return false;
    }
    const principal = this.#principalOf(connection);
    return principal.kind === "shared" && principal.host !== undefined;
  }

  /**
   * An attached session's facts (docs/design/session-metadata.md): what it
   * reported on attach, its model as attribution knows it, how it reaches this
   * switchboard, and its bridge's latest periodic facts. Undefined when it isn't
   * attached.
   */
  factsOf(sessionId: string): SessionFacts | undefined {
    if (!this.#attachments.canSend(sessionId)) {
      return undefined;
    }
    const model = this.#models.get(sessionId);
    const via: SessionVia = this.#viaSsh(sessionId)
      ? "ssh"
      : this.#otherUser(sessionId) !== undefined
        ? "shared-socket"
        : "local";
    return {
      ...this.#reportedFacts.get(sessionId),
      ...(model !== undefined && { model }),
      via,
      ...this.#periodicFacts.get(sessionId),
    };
  }

  /**
   * The facts of the session attached under an identity, else the ones its
   * last attach stored; with its name (for `/info` in its topic).
   */
  identityFacts(identity: string): { name: string; facts: SessionFacts } | undefined {
    for (const [sessionId, known] of this.#identities) {
      if (known.id !== identity) {
        continue;
      }
      const facts = this.factsOf(sessionId);
      if (facts !== undefined) {
        return { name: known.name, facts };
      }
    }
    try {
      const facts = this.#options.sessions?.facts?.(identity);
      const name = this.sessionName(identity);
      return facts === undefined || name === undefined ? undefined : { name, facts };
    } catch (error) {
      this.#log(`reading a session's facts failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /**
   * A session's budget reading (its usage report, or its bridge's poll): kept
   * when it is newer than the one held, stored, and checked for the owner's
   * budget alerts. Whether it was taken (and the facts stored).
   */
  #takeBudget(sessionId: string, budget: BudgetFact): boolean {
    const held = this.#periodicFacts.get(sessionId);
    if (held?.budget !== undefined && held.budget.at > budget.at) {
      return false;
    }
    this.#periodicFacts.set(sessionId, { ...held, budget });
    if (!this.#attachments.canSend(sessionId)) {
      return true;
    }
    this.#storeFacts(sessionId);
    if (this.#options.budgetAlerts?.() !== true) {
      return true;
    }
    // One account per OS user (and host) and CLI: its sessions report the same windows.
    const registration = this.#attachments.attachedSession(sessionId);
    const principal =
      registration === undefined ? undefined : this.#principals.get(registration.connection);
    const host = principal?.kind === "shared" ? (principal.host ?? "") : "";
    const account = `${this.#sessionOwners.get(sessionId) ?? "local"}@${host}:${budget.source}`;
    const who = this.#identities.get(sessionId)?.name ?? registration?.label ?? sessionId;
    this.#budgetAlerts ??= new BudgetAlerts(this.#options.budgetAlertsSent);
    let alerts: BudgetAlert[];
    try {
      alerts = this.#budgetAlerts.check(account, who, budget, Date.now());
    } catch (error) {
      this.#log(`checking the budget alerts failed: ${(error as Error).message}`);
      return true;
    }
    for (const alert of alerts) {
      void this.#notice("budget", this.#options.ownerChatId, alert.text);
    }
    return true;
  }

  /** Stores an attached session's facts under its identity; a store that fails is logged. */
  #storeFacts(sessionId: string): void {
    const identity = this.#identities.get(sessionId)?.id;
    const facts = this.factsOf(sessionId);
    if (identity === undefined || facts === undefined) {
      return;
    }
    try {
      this.#options.sessions?.setFacts?.(identity, facts, Date.now());
    } catch (error) {
      this.#log(`recording a session's facts failed: ${(error as Error).message}`);
    }
  }

  /** Whether an identity is unknown (a new one) or recorded for this OS user. */
  #identityIsUsers(identity: string, user: string): boolean {
    try {
      const details = this.#options.sessions?.identity?.(identity);
      return details === undefined || details.user === user;
    } catch {
      return false;
    }
  }

  /** The challenge and proof of a shared-socket connection's OS user. */
  async #authenticate(
    connection: ConnectionId,
    request: Request & { type: "auth-challenge" | "auth-prove" },
    principal: Principal,
  ): Promise<void> {
    const { id } = request;
    const shared = this.#shared;
    if (principal.kind !== "pending" || shared === undefined) {
      this.#respond(
        connection,
        id,
        "bad-request",
        "only a new connection on the shared socket proves its user",
      );
      return;
    }
    const now = shared.deps.now ?? Date.now;
    if (request.type === "auth-challenge") {
      const nonce = newNonce();
      this.#principals.set(connection, { kind: "pending", nonce, issuedAt: now() });
      this.#write(connection, { type: "response", id, ok: true, challenge: { nonce } });
      return;
    }
    const { nonce, issuedAt } = principal;
    // A nonce is good once.
    this.#principals.set(connection, { kind: "pending" });
    if (nonce === undefined || issuedAt === undefined || now() - issuedAt > PROOF_TTL_MS) {
      this.#respond(connection, id, "unauthorized", "ask for a challenge first (auth-challenge)");
      return;
    }
    let uid: number;
    try {
      uid = await (shared.deps.readProof ?? readProof)(shared.config.socket, nonce);
    } catch (error) {
      this.#respond(connection, id, "unauthorized", error as Error);
      return;
    }
    const own = shared.deps.uid ?? process.getuid?.();
    if (uid === own) {
      this.#principals.set(connection, { kind: "local" });
      this.#write(connection, {
        type: "response",
        id,
        ok: true,
        principal: { uid, user: (await (shared.deps.userName ?? userName)(uid)) ?? `uid ${uid}` },
      });
      return;
    }
    const user = await (shared.deps.userName ?? userName)(uid);
    if (user === undefined) {
      this.#respond(connection, id, "unauthorized", `uid ${uid} has no user name`);
      return;
    }
    if (request.relay === true) {
      // `teleclaude relay`: share.users applies to the session's user, named next.
      this.#principals.set(connection, { kind: "relay", uid, via: user });
      this.#log(`shared socket: connection ${connection} is a relay as ${user} (uid ${uid})`);
      this.#write(connection, { type: "response", id, ok: true, principal: { uid, user } });
      return;
    }
    if (!this.#isListed(user, this.#ownHost())) {
      this.#log(`shared socket: ${user} is not in share.users; refused`);
      this.#respond(connection, id, "unauthorized", `${user} is not one of the bot's share.users`);
      return;
    }
    this.#principals.set(connection, { kind: "shared", uid, user });
    this.#log(`shared socket: connection ${connection} is ${user} (uid ${uid})`);
    this.#write(connection, { type: "response", id, ok: true, principal: { uid, user } });
  }

  async #serve(connection: ConnectionId, request: Request): Promise<void> {
    const { id, sessionId } = request;
    if (request.meter !== undefined) {
      // Spent whatever becomes of the request: recorded before it is handled.
      this.#options.meter?.(
        sessionId,
        this.#attachments.attachedSession(sessionId)?.label,
        request.meter,
        request.type !== "meter",
        this.#usageTriggers.of(sessionId, request.meter.work),
        {
          ...this.#meterRunner(sessionId),
          ...(request.meter.plan !== undefined && { plan: request.meter.plan }),
        },
      );
    }
    if (this.#options.setupMode !== undefined && !SETUP_MODE_REQUESTS.has(request.type)) {
      this.#respond(connection, id, "setup-mode", this.#options.setupMode);
      return;
    }
    switch (request.type) {
      case "meter":
        this.#write(connection, { type: "response", id, ok: true });
        return;
      case "auth-challenge":
      case "auth-prove":
      case "auth-remote":
        // Answered by #gate.
        return;
      case "bot-alert": {
        const botAlert = this.#options.botAlert;
        if (botAlert === undefined) {
          this.#respond(connection, id, "send-failed", "this switchboard passes on no alerts");
          return;
        }
        try {
          await botAlert({ bot: request.bot, until: request.until, detail: request.detail });
          this.#write(connection, { type: "response", id, ok: true });
        } catch (error) {
          this.#respond(connection, id, "send-failed", error as Error);
        }
        return;
      }
      case "bot-settings": {
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          botSettings: this.#options.botSettings?.() ?? {},
        });
        return;
      }
      case "upload": {
        try {
          const transfer = await this.#transfers.upload(connection, request);
          this.#write(connection, { type: "response", id, ok: true, transfer });
        } catch (error) {
          this.#respond(connection, id, "transfer-failed", error as Error);
        }
        return;
      }
      case "fetch": {
        try {
          const chunk = await this.#transfers.fetch(connection, request.transfer, request.offset);
          this.#write(connection, { type: "response", id, ok: true, chunk });
        } catch (error) {
          this.#respond(connection, id, "transfer-failed", error as Error);
        }
        return;
      }
      case "extensions":
      case "extension-call":
      case "extension-command": {
        const principal = this.#principalOf(connection);
        // The owner's own connections (this OS user's, or a trusted one's): owner-only tools ask.
        const ownerLevel =
          principal.kind === "local" || (principal.kind === "shared" && this.#isTrusted(principal));
        const hosted = this.#options.extensions;
        // Any attached session may use what the extensions offer: no other gate (#258).
        if (!this.#attachments.canSend(sessionId)) {
          // Outside any session (a shell): a GitHub token only, naming its App, for the owner.
          const input = request.type === "extension-call" ? request.input : undefined;
          const named =
            typeof input === "object" &&
            input !== null &&
            typeof (input as { app?: unknown }).app === "string";
          if (
            request.type === "extension-call" &&
            request.tool === GITHUB_TOKEN_TOOL &&
            ownerLevel &&
            named &&
            hosted !== undefined
          ) {
            const extensionAnswer = await hosted.call(request.tool, request.input, {
              identity: "",
              roles: [],
              owner: true,
              outside: true,
              maySendTo: () => false,
            });
            this.#write(connection, { type: "response", id, ok: true, extensionAnswer });
            return;
          }
          this.#respond(
            connection,
            id,
            "not-attached",
            request.type === "extension-call" && request.tool === GITHUB_TOKEN_TOOL
              ? "this session is not attached to the bot: outside a session, a GitHub token names its App (--app), from the owner's own account"
              : "this session is not attached to the bot",
          );
          return;
        }
        if (request.type === "extensions") {
          const listed = hosted?.list() ?? { tools: [], skill: "", extensions: [] };
          // A sandbox session is not offered what its policy refuses (its guidance denies it too);
          // no session is offered the settings tools without a role with settings: true, nor the
          // owner-only tools (owner: true) unless it is the owner's own, nor the secretary
          // role's (secretary: true) without that role, which callTool refuses them anyway.
          const sandboxed =
            this.#sandboxOf(sessionId) !== undefined && this.#options.sandboxes !== undefined;
          const settings = this.settingsRights(sessionId);
          const secretary = this.#holdsSecretary(sessionId);
          // Teleclaude's own owner-only tools: the owner's own sessions only, no sandbox's.
          const ownerTools =
            ownerLevel && this.#sandboxOf(sessionId) === undefined ? [...OWNER_TOOLS] : [];
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            extensions: {
              ...listed,
              ...(ownerTools.length > 0 && { ownerTools }),
              tools: listed.tools.filter(
                (tool) =>
                  (ownerLevel || hosted?.ownerTool?.(tool.name) !== true) &&
                  (secretary || hosted?.secretaryTool?.(tool.name) !== true) &&
                  (sandboxed
                    ? !this.#sandboxRefusesTool(sessionId, tool.name)
                    : settings || hosted?.settingsTool?.(tool.name) !== true),
              ),
            },
          });
          return;
        }
        const identity = this.#identityOf(sessionId);
        const sandbox = this.#sandboxOf(sessionId) !== undefined;
        const caller: Caller = {
          identity,
          ...(this.#identities.get(sessionId)?.name !== undefined && {
            name: this.#identities.get(sessionId)?.name as string,
          }),
          roles: this.#heldBy(sessionId),
          owner: ownerLevel,
          ...(sandbox && { sandbox: true }),
          ...(this.settingsRights(sessionId) && { settings: true }),
          ...(this.#holdsSecretary(sessionId) && { secretary: true }),
          maySendTo: (chatId) => this.#options.canSendTo(chatId),
          // The switchboard writes into the folders of its own user's sessions only; the
          // others' files travel as contents (docs/design/multi-session.md#sessions-of-other-os-users).
          files: principal.kind === "local" && !sandbox ? "paths" : "contents",
          readFile: (ref) => this.#readSessionFile(connection, principal, ref),
        };
        const extensionAnswer =
          hosted === undefined
            ? { text: "this bot has no extensions", error: true }
            : request.type === "extension-call"
              ? await hosted.call(request.tool, request.input, caller)
              : { text: await hosted.command(request.extension, request.line, caller) };
        this.#write(connection, { type: "response", id, ok: true, extensionAnswer });
        return;
      }
      case "usage": {
        if (request.view === "images") {
          const images = this.#options.imageUsage?.(request.range, request.by as ImageUsageBy);
          if (images === undefined) {
            this.#respond(connection, id, "usage-failed", "this switchboard keeps no image usage");
            return;
          }
          this.#write(connection, { type: "response", id, ok: true, imageUsage: images });
          return;
        }
        const report = this.#options.usage?.(request.range, request.by);
        if (report === undefined) {
          this.#respond(connection, id, "usage-failed", "this switchboard keeps no usage");
          return;
        }
        this.#write(connection, { type: "response", id, ok: true, usage: report });
        return;
      }
      case "register": {
        let effects: Effect[];
        try {
          const wasAttached = this.#attachments.canSend(sessionId);
          effects = this.#attachments.register(connection, sessionId, request.label, {
            // Other users' sessions don't take the front desk by themselves, unless trusted.
            foreign: (() => {
              const principal = this.#principalOf(connection);
              if (principal.kind === "sandbox") {
                // Only a profile that hosts the front desk may take it.
                return this.#options.sandboxes?.profiles.get(principal.profile)?.frontDesk !== true;
              }
              return principal.kind === "shared" && !this.#isTrusted(principal);
            })(),
          });
          if (wasAttached) {
            // A new bridge replaced the attached one: that attachment dropped.
            this.#recordEnd(sessionId, "dropped");
          }
        } catch (error) {
          this.#respond(connection, id, "bad-request", error as Error);
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        await this.#apply(effects);
        return;
      }
      case "attach": {
        if (request.model !== undefined) {
          this.#models.set(sessionId, request.model);
        }
        const resume = request.resume === true;
        const already = this.#attachments.canSend(sessionId);
        // The identity it would attach under, if the store knows it (nothing written yet).
        const known = this.#knownIdentity(sessionId, request.identity?.id);
        // Another live harness attached under that identity, if any.
        const holder = known === undefined ? undefined : this.#attachedUnder(known.id, sessionId);
        // An attach by itself (if unattached, or a resume) never replaces anyone.
        const deliberate = request.ifUnattached !== true && !resume;
        if (holder !== undefined && !deliberate) {
          if (resume) {
            this.#log(`resume refused for session ${sessionId}: its identity is attached`);
          }
          this.#respond(
            connection,
            id,
            "taken",
            `${holder.label} is attached under this session's identity`,
          );
          return;
        }
        if (holder !== undefined && request.takeover !== true) {
          // Two live harnesses claiming one identity: only on purpose (#225).
          this.#respond(
            connection,
            id,
            "claimed",
            `${holder.label} is attached under this session's identity (${known?.name}); take it over on purpose to replace it`,
          );
          return;
        }
        if (
          resume &&
          !already &&
          this.#options.sessions?.resumable(sessionId, known?.id) !== true
        ) {
          this.#log(`resume refused for session ${sessionId}: not its dropped attachment`);
          this.#respond(
            connection,
            id,
            "not-resumable",
            "this session's latest attachment to this bot did not drop, or it ended on purpose",
          );
          return;
        }
        // Several sessions attach side by side (#225): attaching adds this one.
        // A takeover on purpose replaces the session under the same identity,
        // or, when there is none, makes this one the front desk.
        const takeover = deliberate && request.takeover === true;
        if (this.#attachments.bySession(sessionId) === undefined) {
          this.#respond(connection, id, "not-registered", "session has no bridge connected");
          return;
        }
        if (known !== undefined) {
          // A name given to the runner explicitly (--name, its config's name:) wins over one the
          // session gave itself before the runner started; one it gives itself later stays
          // until the next start.
          this.#applyGivenName(known.id, request.identity);
        }
        // The identity first, so the attach's notices name the session as `sessions` does.
        const identity = this.#resolveIdentity(
          sessionId,
          this.#uniqueClaim(sessionId, request.identity, known, this.#principalOf(connection)),
        );
        if (identity !== undefined) {
          this.#keepNamedUnique(sessionId, identity, this.#principalOf(connection));
          this.#identities.set(sessionId, { id: identity.id, name: identity.name });
          // Its runner, linked before it attached, goes by the identity's name too.
          const runner = this.#runners.get(sessionId);
          if (runner !== undefined) {
            runner.name = identity.name;
          }
        }
        if (request.spawn !== undefined) {
          // A session a spawn started: its work is for whom the spawn is, until something else starts it.
          this.#takeSpawnWork(sessionId, request.spawn, identity?.id);
        }
        // Its roles (docs/design/roles.md): the plugin's copy wins over the stored one.
        const roles = this.#rolesAtAttach(request, identity?.id);
        if (roles.set === undefined) {
          this.#roles.delete(sessionId);
        } else {
          this.#roles.set(sessionId, roles.set);
        }
        if (identity !== undefined) {
          this.#storeRoles(identity.id, roles.set, roles.byCommand);
        }
        // Its facts (docs/design/session-metadata.md): this report replaces the last.
        this.#reportedFacts.set(sessionId, {
          ...(request.identity?.facts ?? {}),
          reportedAt: Date.now(),
        });
        // What its plugin can do (hand-offs): this report replaces the last.
        this.#features.set(sessionId, new Set(request.features ?? []));
        // What it believes about the front desk and the roles it leads, as its plugin
        // last recorded them; a session already attached keeps what this switchboard last told it.
        if (!already) {
          this.#frontBelief.set(sessionId, request.wasFront === true);
          this.#leadBelief.set(sessionId, new Set(request.leads ?? []));
        }
        // Front-desk capable (#225, step 5): holding the front-desk role.
        const capable =
          this.#sandboxHeld(sessionId)?.includes(FRONT_DESK_ROLE) ??
          this.#frontDeskCapable(roles.set);
        const result = this.#attachments.attach(sessionId, {
          ...(!deliberate && { ifUnattached: true }),
          ...(takeover && holder !== undefined && { replacing: holder.sessionId }),
          ...(takeover && holder === undefined && { front: true }),
          capable,
        });
        if (!result.ok) {
          this.#respond(connection, id, "not-registered", "session has no bridge connected");
          return;
        }
        if (holder !== undefined && takeover) {
          // The replaced harness's attachment ended: it was taken over.
          this.#identities.delete(holder.sessionId);
        }
        // Attached now: its facts are stored under its identity, and checked against its roles.
        this.#storeFacts(sessionId);
        this.#checkRoleFit(sessionId);
        if (!already && result.effects.length > 0) {
          const label = this.#attachments.bySession(sessionId)?.label ?? sessionId;
          this.#recordAttached(sessionId, label, identity?.id, holder?.sessionId);
          if (resume) {
            this.#log(`session ${sessionId} resumed its attachment`);
          }
        }
        // A session attaching under a known identity gets back what it held.
        const settings =
          identity !== undefined && !identity.fresh
            ? this.#recordedSettings(identity.id)
            : undefined;
        if (settings !== undefined) {
          this.#restoreWatches(sessionId, settings[WATCHES_SETTING]);
        }
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          ...(settings !== undefined && { settings }),
          ...(identity !== undefined && { identity }),
          roles: {
            ...(roles.set !== undefined && { set: roles.set }),
            byCommand: roles.byCommand,
            held: this.#heldBy(sessionId),
            guidance: this.#guidance(sessionId),
          },
        });
        await this.#apply(result.effects);
        if (roles.dropped.length > 0) {
          this.#log(
            `session ${sessionId} held ${roles.dropped.join(", ")}, which the bot config does not define: dropped`,
          );
          await this.#tellRolesDropped(sessionId, roles.dropped);
        }
        if (
          !deliberate &&
          identity !== undefined &&
          identity.id === this.#ownerFrontDesk() &&
          this.#attachments.attached?.sessionId !== sessionId
        ) {
          // The owner's /frontdesk outlives a reconnect: the chosen session gets the role back.
          const restored = this.#attachments.makeFront(
            sessionId,
            "the owner's /frontdesk, restored",
          );
          await this.#apply(restored.effects);
        }
        this.#correctStaleFront(sessionId);
        // The leads settled with this session among the holders (as after any
        // request), then a lead it believed it had and has not is corrected.
        this.#reviewRoleLeads();
        this.#correctStaleLeads(sessionId);
        if (
          identity !== undefined &&
          this.#options.sessionTopics?.known(identity.id) === undefined
        ) {
          // A session with no topic of its own gets what was held for it now
          // (other sessions' messages, events); the topic sync covers the rest.
          const session = this.#attachments.attachedSession(sessionId);
          if (session !== undefined && this.#identities.get(sessionId)?.id === identity.id) {
            this.#deliverHeld(identity.id, session);
          }
        }
        {
          // What was held for its roles (no holder was attached) comes to it now.
          const session = this.#attachments.attachedSession(sessionId);
          if (session !== undefined) {
            this.#deliverRoleHeld(session);
          }
        }
        {
          // A sandbox's: what its creators wrote in their DMs while it was away.
          const sandbox = this.#sandboxSessions.get(sessionId);
          const session = this.#attachments.attachedSession(sessionId);
          if (sandbox !== undefined && session !== undefined) {
            const key = sandboxHeldKey(sandbox.profile, sandbox.creator);
            this.#offlineTold.delete(key);
            this.#deliverHeld(key, session);
          }
        }
        return;
      }
      case "runner": {
        let threadId: number | undefined;
        // A runner session's topic is its identity's own topic (#225), when it has an identity:
        // the attached one's, else the one its runner names (a new conversation, under a new
        // harness id, before its session attached), else the one its harness id last had.
        const identity = this.#runnerIdentity(sessionId, request.identity);
        const topics = this.#options.sessionTopics;
        let byName: { made: boolean } | undefined;
        this.#runnersLinking.add(sessionId);
        try {
          if (identity !== undefined && topics !== undefined) {
            threadId = await topics.ensure(identity.id, request.name, true);
          } else {
            const before = topics?.named?.(request.name);
            threadId = await this.#options.runnerTopic?.(request.name);
            if (threadId !== undefined) {
              byName = { made: before === undefined };
            }
          }
        } catch (error) {
          this.#log(`the topic for runner session ${sessionId}: ${(error as Error).message}`);
        } finally {
          this.#runnersLinking.delete(sessionId);
        }
        // Its topic shows the identity's name, which may differ from --name since a rename (#231).
        const wrapName = identity?.name ?? request.name;
        this.#runners.set(sessionId, {
          connection,
          name: wrapName,
          ...(threadId !== undefined && { threadId }),
          ...(byName !== undefined && { byName }),
          ...(request.placeEvents === true && { placeEvents: true }),
          ...(request.spawnDefault !== undefined && { spawnDefault: request.spawnDefault }),
          ...(request.harness === true && { harness: true }),
          ...(request.spawnProtocol !== undefined && { spawnProtocol: request.spawnProtocol }),
          ...(request.extensions !== undefined && { extensions: request.extensions }),
          ...(request.busy !== undefined && { busy: request.busy }),
          ...(request.models !== undefined && { models: request.models }),
          ...(request.modelFacts !== undefined && {
            modelFacts: request.modelFacts,
            modelFactsAt: Date.now(),
          }),
        });
        this.#checkRunnerCommands();
        if (request.buttons !== undefined) {
          // What it asked before this link (the switchboard restarted): its presses come here.
          this.#noteRunnerButtons(
            this.#options.ownerChatId,
            request.buttons.filter((messageId) =>
              this.#sessionMade(sessionId, identity?.id, this.#options.ownerChatId, messageId),
            ),
            sessionId,
          );
        }
        if (request.endedSpawns !== undefined) {
          // Spawns its runner discarded: whom they were for goes with them.
          this.#forgetSpawnWork(request.endedSpawns);
        }
        if (threadId !== undefined) {
          this.#setTopicStatus(threadId, wrapName, "online");
        }
        if (this.#identities.has(sessionId)) {
          // Attached (perhaps while its runner linked, when the sync passed it by): its topic now.
          this.#syncTopics();
        }
        this.#log(
          `session ${sessionId} is a runner session${threadId === undefined ? "" : ` (topic ${threadId})`}`,
        );
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          runner: {
            chatId: this.#options.ownerChatId,
            ...(threadId !== undefined && { threadId }),
            attached: this.#attachments.canSend(sessionId),
          },
        });
        this.#shareBusy();
        return;
      }
      case "runner-link": {
        // The runner process itself, sessions or none (docs/design/headless-runner.md#the-runners-own-link).
        const held = this.#runners.get(sessionId);
        if (held !== undefined && held.connection !== connection) {
          this.#respond(connection, id, "bad-request", "another link holds that runner link key");
          return;
        }
        this.#runners.set(sessionId, {
          connection,
          name: request.name,
          bare: true,
          ...(request.spawnDefault !== undefined && { spawnDefault: request.spawnDefault }),
          ...(request.spawnProtocol !== undefined && { spawnProtocol: request.spawnProtocol }),
          ...(request.extensions !== undefined && { extensions: request.extensions }),
          ...(request.busy !== undefined && { busy: request.busy }),
          ...(request.models !== undefined && { models: request.models }),
          ...(request.modelFacts !== undefined && {
            modelFacts: request.modelFacts,
            modelFactsAt: Date.now(),
          }),
        });
        if (request.endedSpawns !== undefined) {
          this.#forgetSpawnWork(request.endedSpawns);
        }
        this.#log(`runner ${request.name} linked (${sessionId})`);
        this.#write(connection, { type: "response", id, ok: true });
        this.#shareBusy();
        return;
      }
      case "envoy": {
        // Only on the owner's private socket (#gate); the bot opts in by naming the account, and
        // the account must be the bot's owner (docs/design/user-login.md#a-bot-opts-in).
        const named = await this.#options.envoyAccount?.();
        if (named !== request.account) {
          this.#log(`envoy link for account ${request.account} refused: the bot doesn't use it`);
          this.#respond(
            connection,
            id,
            "envoy-refused",
            named === undefined
              ? "this bot uses no envoy account (envoy: in its config)"
              : `this bot uses account ${named}, not ${request.account} (envoy: in its config)`,
          );
          return;
        }
        const held = this.#envoys.get(request.account);
        // Not logged in (no user): taken, for the account's state and the owner's login from the
        // bot; logged in: only as the bot's owner, checked again at each login.
        if (request.userId !== undefined && request.userId !== this.#options.ownerChatId) {
          this.#log(`envoy link for account ${request.account} refused: not the bot's owner`);
          if (held?.connection === connection) {
            // Linked before the login: nothing more goes through it.
            delete held.connection;
            delete held.userId;
            this.#options.envoyLinkClosed?.(
              request.account,
              `it logged in as Telegram user ${request.userId}, not as this bot's owner: the bot doesn't use it (log it out on the host: teleclaude envoy logout ${request.account})`,
            );
          }
          this.#respond(
            connection,
            id,
            "envoy-refused",
            `account ${request.account} is not this bot's owner (owner-id)`,
          );
          return;
        }
        if (
          held?.connection !== undefined &&
          held.connection !== connection &&
          this.#connections.has(held.connection)
        ) {
          this.#respond(connection, id, "bad-request", "another envoy links that account");
          return;
        }
        const { userId: _old, ...kept } = held ?? {};
        this.#envoys.set(request.account, {
          ...kept,
          connection,
          ...(request.userId !== undefined && { userId: request.userId }),
        });
        this.#log(
          held?.connection === connection
            ? `envoy account ${request.account}: ${request.userId === undefined ? "not logged in" : "logged in as the owner"}`
            : `envoy ${request.version} linked account ${request.account}${request.userId === undefined ? " (not logged in)" : ""}`,
        );
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "account-login": {
        const link = this.#envoys.get(request.account);
        if (link?.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the account's envoy link tells it");
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        this.#options.envoyLogin?.(request.account, request.login, request.step);
        return;
      }
      case "account-history": {
        const link = this.#envoys.get(request.account);
        if (link?.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the account's envoy link tells it");
          return;
        }
        const take = this.#options.envoyHistory;
        if (take === undefined) {
          this.#respond(connection, id, "disabled", "this bot takes no backfill");
          return;
        }
        try {
          await take(request.account, request.run, request.step);
          this.#write(connection, { type: "response", id, ok: true });
        } catch (error) {
          this.#respond(connection, id, "history-failed", (error as Error).message);
        }
        return;
      }
      case "account-media": {
        const link = this.#envoys.get(request.account);
        if (link?.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the account's envoy link tells it");
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        this.#options.envoyMedia?.(request.account, request.request, request.ok, request.error, {
          ...(request.mime !== undefined && { mime: request.mime }),
          ...(request.fileName !== undefined && { fileName: request.fileName }),
        });
        return;
      }
      case "account-peer-action": {
        const link = this.#envoys.get(request.account);
        if (link?.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the account's envoy link tells it");
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        this.#options.envoyPeerAction?.(
          request.account,
          request.request,
          request.results,
          request.error,
        );
        return;
      }
      case "account-renamed": {
        // Only on the owner's private socket (#gate): from the envoy, on the old name's link or
        // before the new name's link registers.
        const { from, account: to } = request;
        const merged = request.merged === true;
        const named = await this.#options.envoyAccount?.();
        if (named === from) {
          try {
            await this.#options.envoyRenamed?.(from, to, merged);
          } catch (error) {
            this.#log(
              `envoy account ${from} renamed to ${to}: the config: ${(error as Error).message}`,
            );
            this.#respond(connection, id, "envoy-refused", (error as Error).message);
            return;
          }
          this.#log(`envoy account ${from} ${merged ? "merged into" : "renamed to"} ${to}`);
          void this.#notice(
            "envoy",
            this.#options.ownerChatId,
            envoyRenameNotice(from, to, merged),
          );
        }
        // The old name's link and state move to the new name: its closing ends nothing.
        const held = this.#envoys.get(from);
        if (held !== undefined) {
          this.#envoys.delete(from);
          const { connection: _old, ...kept } = held;
          if (!this.#envoys.has(to) && (named === from || named === to)) {
            this.#envoys.set(to, kept);
          }
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "account-removed": {
        const link = this.#envoys.get(request.account);
        if (link?.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the account's envoy link tells it");
          return;
        }
        if ((await this.#options.envoyAccount?.()) === request.account) {
          try {
            await this.#options.envoyRemoved?.(request.account);
          } catch (error) {
            this.#respond(connection, id, "envoy-refused", (error as Error).message);
            return;
          }
          void this.#notice(
            "envoy",
            this.#options.ownerChatId,
            envoyRemovedNotice(request.account),
          );
        }
        this.#envoys.delete(request.account);
        this.#log(`envoy account ${request.account}: removed`);
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "account-state": {
        const link = this.#envoys.get(request.account);
        if (link?.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the account's envoy link tells it");
          return;
        }
        const state: AccountState = {
          state: request.state,
          ...(request.until !== undefined && { until: request.until }),
        };
        const before = link.state;
        link.state = state;
        this.#write(connection, { type: "response", id, ok: true });
        if (before?.state !== state.state) {
          this.#log(`envoy account ${request.account}: ${state.state}`);
          // One notice per account: the envoy marks the states another of its bots told.
          const text =
            request.toldElsewhere === true
              ? undefined
              : envoyStateNotice(request.account, state.state, before?.state);
          if (text !== undefined) {
            void this.#notice("envoy", this.#options.ownerChatId, text);
          }
        }
        return;
      }
      case "model-call-result": {
        const runner = this.#runners.get(sessionId);
        if (runner === undefined || runner.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only a runner answers model calls");
          return;
        }
        const refused = await this.#modelCalls.result({ connection, sessionId }, request);
        if (refused !== undefined) {
          this.#respond(connection, id, "bad-request", refused);
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "spawn-models": {
        const runner = this.#runners.get(sessionId);
        if (runner === undefined || runner.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the session's runner reports these");
          return;
        }
        runner.models = request.models;
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "model-capabilities": {
        // Any linked runner's, whoever's: a plan's user opted it in (owner's decision).
        const runner = this.#runners.get(sessionId);
        if (runner === undefined || runner.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the session's runner reports these");
          return;
        }
        runner.modelFacts = request.facts;
        runner.modelFactsAt = Date.now();
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "busy-folders": {
        const runner = this.#runners.get(sessionId);
        if (runner === undefined || runner.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the session's runner reports these");
          return;
        }
        runner.busy = request.busy;
        this.#write(connection, { type: "response", id, ok: true });
        this.#shareBusy();
        return;
      }
      case "runner-redact": {
        const runner = this.#runners.get(sessionId);
        if (runner === undefined || runner.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the session's runner redacts");
          return;
        }
        const redact = this.#options.redactOwnerMessage;
        if (redact === undefined) {
          this.#respond(connection, id, "bad-request", "this switchboard can't redact messages");
          return;
        }
        try {
          if (!(await redact(request.messageId, runner.threadId))) {
            this.#respond(
              connection,
              id,
              "bad-request",
              "not one of the owner's messages in this session's chat",
            );
            return;
          }
        } catch (error) {
          this.#respond(connection, id, "send-failed", (error as Error).message);
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "runner-commands": {
        const runner = this.#runners.get(sessionId);
        if (runner === undefined || runner.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the session's runner sets these");
          return;
        }
        if (runner.harness !== true) {
          this.#respond(
            connection,
            id,
            "bad-request",
            "only a runner that takes the harness commands sets these",
          );
          return;
        }
        runner.commands = request.commands;
        this.#checkRunnerCommands();
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "runner-check": {
        const runner = this.#runners.get(sessionId);
        if (runner === undefined || runner.connection !== connection) {
          this.#respond(connection, id, "not-attached", "only the session's runner checks it");
          return;
        }
        const attached = this.#attachments.canSend(sessionId);
        if (!attached && request.notify === true) {
          this.#log(`runner session ${sessionId} has not attached to the bot`);
          try {
            await this.#options.messenger.send(
              this.#options.ownerChatId,
              `${runner.name} runs, but its session has not attached to the bot: the plugin's bridge did not come up. Check the session's log; under a service, node must be on its PATH.`,
              runner.threadId,
              "switchboard",
            );
          } catch (error) {
            this.#log(`telling the owner about ${sessionId}: ${(error as Error).message}`);
          }
        }
        this.#write(connection, { type: "response", id, ok: true, attached });
        return;
      }
      case "runner-status": {
        const runner = this.#runners.get(sessionId);
        if (runner === undefined || runner.connection !== connection) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only the session's runner sets its status",
          );
          return;
        }
        if (runner.threadId !== undefined) {
          this.#setTopicStatus(runner.threadId, runner.name, request.status);
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "limits": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
          return;
        }
        const effects = this.#attachments.setUsage(
          sessionId,
          readingOf(request.windows, request.limited, request.resetsAt),
        );
        this.#write(connection, { type: "response", id, ok: true });
        if (request.plan !== undefined && this.#runners.get(sessionId)?.connection === connection) {
          // A runner session's reading on a custody plan: that plan's fact, by its custodian
          // (the runner's user and host), the newest winning.
          const { user, host } = this.#peerFacts(connection);
          this.#options.planFact?.({
            custodian: `${user}@${host}`,
            plan: request.plan,
            windows: request.windows,
            limited: request.limited,
            ...(request.resetsAt !== undefined && { resetsAt: request.resetsAt }),
            readAt: Date.now(),
          });
        }
        this.#takeBudget(
          sessionId,
          budgetFromLimits(request.windows, request.limited, request.resetsAt, Date.now()),
        );
        this.#failUnanswered(sessionId);
        await this.#apply(effects);
        return;
      }
      case "session-send":
        await this.#sessionSend(connection, request);
        return;
      case "timer":
        this.#timer(connection, request);
        return;
      case "one-shot-link":
        await this.#oneShotLink(connection, request);
        return;
      case "hand-off":
      case "hand-off-fetch":
        await this.#handOffRequest(connection, request);
        return;
      case "spawn":
        await this.#spawn(connection, request);
        return;
      case "runner-restart":
        await this.#runnerRestart(connection, request);
        return;
      case "part-call": {
        // Answered when the switchboard part has: the link's other requests go on meanwhile
        // (the part may call this runner back, and its answer comes on this connection).
        void this.#channel
          .fromRunner(connection, sessionId, request)
          .then((partCall) =>
            this.#write(connection, { type: "response", id, ok: true, partCall }),
          );
        return;
      }
      case "part-call-answer": {
        const answered = this.#channel.answer(
          connection,
          request.call,
          request.error !== undefined
            ? { error: request.error, code: request.code ?? "failed" }
            : { result: request.result },
        );
        if (!answered) {
          this.#respond(
            connection,
            id,
            "bad-request",
            `call ${request.call} is not waiting for this runner's answer: unknown, answered, or too late`,
          );
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "part-event": {
        this.#channel.eventFromRunner(connection, sessionId, request);
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "spawn-query-answer": {
        const answered = this.#queries.answer(connection, request.request, {
          ...(request.answer !== undefined && { answer: request.answer }),
          ...(request.error !== undefined && { error: request.error }),
        });
        if (!answered) {
          this.#respond(
            connection,
            id,
            "spawn-unknown",
            `query ${request.request} is not waiting for this runner's answer: unknown, answered, or too late`,
          );
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "spawn-answer": {
        const pending = this.#spawnRequests.get(request.request);
        if (pending === undefined || pending.connection !== connection) {
          this.#respond(
            connection,
            id,
            "spawn-unknown",
            `request ${request.request} is not waiting for this runner's answer: unknown, answered, or too late`,
          );
          return;
        }
        pending.settle({
          ...(request.started !== undefined && { started: request.started }),
          ...(request.error !== undefined && { error: request.error }),
          ...(request.started === undefined && { refused: true }),
        });
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "handoff": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
          return;
        }
        const result = this.handOffHeld(request.from, request.to);
        if (!result.ok) {
          this.#respond(connection, id, "handoff-failed", result.reason);
          return;
        }
        const { ok: _ok, ...handoff } = result;
        this.#write(connection, { type: "response", id, ok: true, handoff });
        return;
      }
      case "session-model": {
        // A session reports only its own model; it only labels its posts.
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
          return;
        }
        this.#models.set(sessionId, request.model);
        this.#storeFacts(sessionId);
        this.#checkRoleFit(sessionId);
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "queue": {
        // The session's runner over its link, or its plugin (through ctl) while attached.
        const viaRunner = this.#runners.get(sessionId)?.connection === connection;
        if (!viaRunner && !this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
          return;
        }
        const marks = this.#options.queueMarks;
        // Only messages handed to this session: another's are not its to mark.
        const own = request.messages.filter(
          (ref) => this.handedTo(ref.chatId, ref.messageId) === sessionId,
        );
        const holder = queueHolder(sessionId, viaRunner ? "runner" : "plugin");
        if (request.action === "hold") {
          // Held messages start no work until released (docs/metering.md#what-started-it).
          this.#usageTriggers.held(
            sessionId,
            request.messages.map((ref) => messageKey(ref.chatId, ref.messageId)),
          );
          if (marks !== undefined && own.length > 0) {
            await marks.hold(holder, own);
          }
          this.#write(connection, { type: "response", id, ok: true });
          return;
        }
        // A message the switchboard knows nothing of (it restarted) goes through,
        // unmarked: holding back a message is worse than a missed mark.
        const others = request.messages.filter((ref) => !own.includes(ref));
        const released = [
          ...(marks === undefined ? own : await marks.release(holder, own)),
          ...others,
        ];
        this.#usageTriggers.released(
          sessionId,
          released.map((ref) => messageKey(ref.chatId, ref.messageId)),
        );
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          queue: {
            released: released.map((ref) => ({ chatId: ref.chatId, messageId: ref.messageId })),
          },
        });
        return;
      }
      case "session-facts": {
        // Only the session's own bridge, over the connection that registered it.
        if (this.#attachments.registration(connection)?.sessionId !== sessionId) {
          this.#respond(
            connection,
            id,
            "not-registered",
            "only the session's bridge reports its facts",
          );
          return;
        }
        const { budget, ...measured } = request.facts;
        this.#periodicFacts.set(sessionId, { ...this.#periodicFacts.get(sessionId), ...measured });
        if (budget === undefined || !this.#takeBudget(sessionId, budget)) {
          if (this.#attachments.canSend(sessionId)) {
            this.#storeFacts(sessionId);
          }
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "rename": {
        // A session names only itself (#231), whoever runs it: not an owner-level action.
        const identity = this.#identities.get(sessionId);
        if (identity === undefined || !this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
          return;
        }
        const result = this.renameSession(identity.id, request.name);
        if (!result.ok) {
          this.#respond(connection, id, result.code, result.reason);
          return;
        }
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          identity: { id: identity.id, name: result.name, fresh: false },
        });
        return;
      }
      case "forget": {
        const target = request.identity ?? this.#identities.get(sessionId)?.id;
        const holder = target === undefined ? undefined : this.#attachedUnder(target, sessionId);
        if (holder !== undefined) {
          this.#respond(
            connection,
            id,
            "claimed",
            `${holder.label} is attached under that identity; it can forget it itself`,
          );
          return;
        }
        // Forgetting ends this session's attachment first, as a deliberate detach.
        const effects = this.#attachments.detach(sessionId);
        if (effects.length > 0) {
          this.#recordEnd(sessionId, "disconnected");
        }
        let forgotten = false;
        if (target !== undefined) {
          try {
            forgotten = this.#options.sessions?.forgetIdentity(target) ?? false;
            // Whom the spawn that started it was for goes with it (the store's went above).
            for (const [spawnId, spawn] of this.#spawnWork) {
              if (spawn.identity === target) {
                this.#spawnWork.delete(spawnId);
              }
            }
          } catch (error) {
            this.#log(`forgetting a session identity failed: ${(error as Error).message}`);
            this.#respond(connection, id, "forget-failed", "could not forget the identity");
            await this.#apply(effects);
            return;
          }
          this.#log(`session identity ${target} forgotten`);
        }
        this.#write(connection, { type: "response", id, ok: true, forgotten });
        await this.#apply(effects);
        return;
      }
      case "detach": {
        const effects = this.#attachments.detach(sessionId);
        if (effects.length > 0) {
          this.#recordEnd(sessionId, "disconnected");
        }
        this.#write(connection, { type: "response", id, ok: true });
        await this.#apply(effects);
        return;
      }
      case "sessions": {
        const { role } = request;
        const holders = this.#attachments.attachedAll();
        // Whether each is available: within its usage limits, so a multicast or fan-out reaches it.
        const sessions = this.attachedSessions(sessionId)
          .map((session, index) => {
            const attached = holders[index];
            return attached === undefined
              ? session
              : { ...session, available: this.#attachments.hasHeadroom(attached.sessionId) };
          })
          .filter(
            (session) =>
              role === undefined ||
              (role === GENERIC_ROLE ? session.roles.length === 0 : session.roles.includes(role)),
          )
          .filter((session) => this.#sandboxMaySee(sessionId, session));
        const health = this.#principalOf(connection).kind === "sandbox" ? [] : this.sandboxHealth();
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          sessions,
          ...(health.length > 0 && { sandboxHealth: health }),
        });
        return;
      }
      case "status": {
        const principal = this.#principalOf(connection);
        if (principal.kind === "sandbox") {
          // A sandbox learns of itself only: not the owner's sessions, watches or settings.
          const sandbox = this.#sandboxOf(sessionId);
          const creator =
            sandbox?.creator === undefined
              ? undefined
              : this.#options.sandboxes?.creators.get(sandbox.creator);
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            status: {
              ...this.#attachments.status(sessionId),
              ...(() => {
                const identity = this.#identities.get(sessionId);
                return identity === undefined ? {} : { attachedIdentity: identity };
              })(),
              pid: process.pid,
              sandbox: {
                profile: principal.profile,
                ...(creator !== undefined && { creator: { id: creator.id, name: creator.name } }),
              },
            },
          });
          return;
        }
        const polling = this.#options.polling;
        const unknownTargets = this.unknownTargets();
        const transcription = await this.#options.transcription?.();
        const extras = (await this.#options.statusExtras?.()) ?? {};
        const allWatch = await this.allWatchReport();
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          status: {
            ...extras,
            ...this.#attachments.status(sessionId),
            ...this.#attachedIdentityStatus(sessionId),
            ...(() => {
              const facts = this.factsOf(sessionId);
              return facts === undefined ? {} : { facts };
            })(),
            ...(this.#attachments.attachedAll().length > 1 && {
              attachedSessions: this.attachedSessions(sessionId),
            }),
            pid: process.pid,
            ...(() => {
              const health = this.sandboxHealth();
              return health.length > 0 ? { sandboxHealth: health } : {};
            })(),
            ...(this.#shared !== undefined && { sharedSocket: this.#shared.config.socket }),
            ...(this.sharedSocketError !== undefined &&
              this.#principalOf(connection).kind === "local" && {
                sharedSocketError: this.sharedSocketError,
              }),
            ...(() => {
              const principal = this.#principalOf(connection);
              if (principal.kind !== "shared") {
                return {};
              }
              return {
                sharedAs: principal.user,
                ...(this.#isTrusted(principal) && { sharedTrusted: true }),
                ...(principal.host !== undefined && { sharedVia: { host: principal.host } }),
              };
            })(),
            ...(this.#principalOf(connection).kind === "local" &&
              this.#shared?.config.trusted !== undefined && {
                sharedTrustedUsers:
                  this.#shared.config.trusted === "*" ? ["*"] : [...this.#shared.config.trusted],
              }),
            ...(polling !== undefined && { polling: polling.active }),
            ...(unknownTargets.length > 0 && { unknownTargets }),
            ...(() => {
              const commandClashes = this.commandClashes;
              return commandClashes.length > 0 ? { commandClashes } : {};
            })(),
            ...(this.attachedDelegation !== undefined && { delegation: this.attachedDelegation }),
            ...(this.tagWatches.length > 0 && {
              tags: {
                watches: this.tagWatches.map(describeTagWatch),
                changed: this.attachedTagOverrides.length > 0,
              },
            }),
            ...(this.topicWatches.length > 0 && {
              topicWatches: this.topicWatches.map((watch) => describeTopicWatch(watch)),
            }),
            ...(allWatch.watched.length + allWatch.off.length > 0 && { allWatch }),
            ...(transcription !== undefined && { transcription }),
            ...(this.#principalOf(connection).kind === "local" &&
              this.#envoys.size > 0 && {
                envoys: [...this.#envoys].map(([account, link]) => ({
                  account,
                  ...(link.state !== undefined && { state: link.state.state }),
                  ...(link.state?.until !== undefined && { until: link.state.until }),
                  linked: link.connection !== undefined,
                })),
              }),
            connections: this.#connections.size,
            sessions: this.#attachments.size,
          },
        });
        return;
      }
      case "health": {
        const health = this.#options.health;
        if (health === undefined) {
          this.#respond(
            connection,
            id,
            "bad-request",
            "this switchboard does not report its health",
          );
          return;
        }
        this.#write(connection, { type: "response", id, ok: true, health: await health() });
        return;
      }
      case "metrics": {
        const metrics = this.#options.metrics;
        if (metrics === undefined) {
          this.#respond(connection, id, "bad-request", "this switchboard does not report metrics");
          return;
        }
        this.#write(connection, { type: "response", id, ok: true, metrics: metrics() });
        return;
      }
      case "delegation": {
        if (!this.#attachments.status(sessionId).registered) {
          this.#respond(connection, id, "not-registered", "session has no bridge connected");
          return;
        }
        if (request.mode === "off") {
          this.#delegations.delete(sessionId);
        } else {
          this.#delegations.set(sessionId, {
            mode: request.mode,
            ...(request.model !== undefined && { model: request.model }),
          });
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "tags": {
        if (!this.#attachments.status(sessionId).registered) {
          this.#respond(connection, id, "not-registered", "session has no bridge connected");
          return;
        }
        const badTagRole = this.#undefinedRole(request.overrides?.map((o) => o.watch?.role));
        if (badTagRole !== undefined) {
          this.#respond(connection, id, "undefined-role", badTagRole);
          return;
        }
        if (request.overrides !== undefined) {
          if (request.overrides.length === 0) {
            this.#tagOverrides.delete(sessionId);
          } else {
            this.#tagOverrides.set(sessionId, request.overrides);
          }
          this.#saveWatches(sessionId);
        }
        const overrides = this.#tagOverrides.get(sessionId) ?? [];
        const config = [...(this.#options.tagWatches ?? [])];
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          tags: { config, overrides, effective: applyTagOverrides(config, overrides) },
        });
        return;
      }
      case "topic-watches": {
        if (!this.#attachments.status(sessionId).registered) {
          this.#respond(connection, id, "not-registered", "session has no bridge connected");
          return;
        }
        const badTopicRole = this.#undefinedRole(request.watches?.map((watch) => watch.role));
        if (badTopicRole !== undefined) {
          this.#respond(connection, id, "undefined-role", badTopicRole);
          return;
        }
        if (request.watches !== undefined) {
          // A closed topic has nothing to watch: such a watch (say, restored
          // after a restart) is left out.
          const closed = this.#options.topicClosed;
          const watches = request.watches.filter(
            (watch) => closed === undefined || !closed(watch.chatId, watch.threadId),
          );
          if (watches.length === 0) {
            this.#topicWatches.delete(sessionId);
          } else {
            this.#topicWatches.set(sessionId, watches);
          }
          this.#saveWatches(sessionId);
        }
        const session = this.#topicWatches.get(sessionId) ?? [];
        const config = [...(this.#options.topicWatches ?? [])];
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          topicWatches: {
            config,
            session,
            effective: applySessionTopicWatches(config, session),
          },
        });
        return;
      }
      case "settings": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only an attached session records settings",
          );
          return;
        }
        try {
          const identity = this.#identities.get(sessionId);
          if (identity !== undefined) {
            // What the switchboard keeps itself (KEPT_SETTINGS) stays as it is.
            const stored = this.#recordedSettings(identity.id) ?? {};
            const settings = Object.fromEntries(
              Object.entries(request.settings).filter(([key]) => !KEPT_SETTINGS.includes(key)),
            );
            for (const key of KEPT_SETTINGS) {
              if (stored[key] !== undefined) {
                settings[key] = stored[key];
              }
            }
            this.#options.sessions?.saveSettings(identity.id, JSON.stringify(settings));
          }
        } catch (error) {
          this.#log(`recording a session's settings failed: ${(error as Error).message}`);
          this.#respond(connection, id, "settings-failed", "could not record the settings");
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "session-setting": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only an attached session has settings");
          return;
        }
        const identity = this.#identities.get(sessionId);
        if (identity === undefined) {
          this.#respond(connection, id, "settings-failed", "the session has no identity yet");
          return;
        }
        const { [request.key]: current, ...rest } = this.#recordedSettings(identity.id) ?? {};
        if (request.value === undefined) {
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            setting: (current as Record<string, unknown> | undefined) ?? null,
          });
          return;
        }
        const settings = request.value === null ? rest : { ...rest, [request.key]: request.value };
        const text = JSON.stringify(settings);
        if (Buffer.byteLength(text) > MAX_SESSION_SETTINGS_BYTES) {
          this.#respond(
            connection,
            id,
            "settings-failed",
            `a session's settings must be at most ${MAX_SESSION_SETTINGS_BYTES} bytes`,
          );
          return;
        }
        try {
          this.#options.sessions?.saveSettings(identity.id, text);
        } catch (error) {
          this.#log(`recording a session's setting failed: ${(error as Error).message}`);
          this.#respond(connection, id, "settings-failed", "could not record the setting");
          return;
        }
        const attached = this.#attachments.attachedSession(sessionId);
        if (attached !== undefined) {
          this.#write(attached.connection, {
            type: "event",
            event: { type: "setting", key: request.key, value: request.value },
          });
        }
        this.#write(connection, { type: "response", id, ok: true, setting: request.value });
        return;
      }
      case "handoff-refusal": {
        // The refusal its triage wrote for a hand-off to an unavailable role.
        const key = `${sessionId}:${createdKey(request.chatId, request.messageId)}`;
        const pending = this.#pendingRefusals.get(key);
        this.#pendingRefusals.delete(key);
        clearTimeout(pending?.timer);
        if (pending === undefined || Date.now() - pending.at > HANDOFF_WINDOW_MS) {
          this.#respond(
            connection,
            id,
            "handoff-failed",
            `no refusal is due from this session for message ${request.messageId} in chat ${request.chatId}`,
          );
          return;
        }
        if (request.text === undefined) {
          const from = this.#sessionName(sessionId, this.#attachments.bySession(sessionId));
          this.#refusalToFrontDesk(
            pending.message,
            pending.role,
            `${from}'s triage could not write the refusal`,
          );
          this.#write(connection, { type: "response", id, ok: true, refusal: "front-desk" });
          return;
        }
        const refusal = await this.#sendRefusal(pending.message, request.text, pending.role);
        this.#write(connection, { type: "response", id, ok: true, refusal });
        return;
      }
      case "handoff-message": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only an attached session hands messages on",
          );
          return;
        }
        const handed = await this.#handOffMessage(
          sessionId,
          request.chatId,
          request.messageId,
          request.role,
          request.holder,
        );
        if (typeof handed === "string") {
          this.#respond(connection, id, "handoff-failed", handed);
          return;
        }
        this.#write(connection, { type: "response", id, ok: true, handedOff: handed });
        return;
      }
      case "lead": {
        // A person's `/teleclaude role lead <role>`: as the owner's `/role lead` in Telegram.
        const identity = this.#identities.get(sessionId)?.id;
        if (!this.#attachments.canSend(sessionId) || identity === undefined) {
          this.#respond(connection, id, "not-attached", "only an attached session takes a lead");
          return;
        }
        const problem = this.leadProblem(request.role);
        if (problem !== undefined) {
          this.#respond(
            connection,
            id,
            this.roleDefinition(request.role) === undefined ? "undefined-role" : "bad-request",
            problem,
          );
          return;
        }
        const choice =
          request.role === FRONT_DESK_ROLE
            ? await this.makeFrontDesk(identity)
            : await this.makeRoleLead(identity, request.role);
        if (choice.status === "not-attached") {
          this.#respond(connection, id, "not-attached", "only an attached session takes a lead");
          return;
        }
        const set = this.#roles.get(sessionId);
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          lead: {
            moved: choice.status === "moved",
            ...(choice.roleAdded === true && { roleAdded: true }),
            ...(choice.limited !== undefined && { limitedUntil: choice.limited.until }),
          },
          roles: {
            ...(set !== undefined && { set }),
            byCommand: set !== undefined,
            held: this.#heldBy(sessionId),
            guidance: this.#guidance(sessionId),
          },
        });
        return;
      }
      case "roles": {
        // A person's `/teleclaude role` in the session: its plugin stores the set and sends it.
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only an attached session sets its roles");
          return;
        }
        const { kept, undefinedRoles } = checkRoles(request.roles, this.#rolesConfig);
        if (undefinedRoles.length > 0) {
          this.#respond(
            connection,
            id,
            "undefined-role",
            `the bot config does not define ${undefinedRoles.join(", ")}; it defines ${[
              ...this.#rolesConfig.defined.keys(),
            ].join(", ")}`,
          );
          return;
        }
        // A sandbox session's roles are the config's: what it asked for (a part of them) changes nothing.
        const set = this.#sandboxHeld(sessionId) ?? kept;
        await this.#setRoles(sessionId, set, false);
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          roles: {
            set,
            byCommand: true,
            held: this.#heldBy(sessionId),
            guidance: this.#guidance(sessionId),
          },
        });
        return;
      }
      case "commands": {
        if (!this.#attachments.status(sessionId).registered) {
          this.#respond(connection, id, "not-registered", "session has no bridge connected");
          return;
        }
        this.#commands.set(sessionId, request.commands);
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "info": {
        const describe = this.#options.describe;
        if (describe === undefined) {
          this.#respond(connection, id, "info-failed", "this switchboard cannot describe its bot");
          return;
        }
        try {
          const info = await describe(request.chatId);
          // Asked by an attached session: its own facts too.
          const name = this.#identities.get(sessionId)?.name;
          const facts = this.factsOf(sessionId);
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            info,
            ...(name !== undefined && facts !== undefined && { sessionFacts: { name, facts } }),
          });
        } catch (error) {
          this.#respond(connection, id, "info-failed", error as Error);
        }
        return;
      }
      case "shutdown": {
        const onShutdown = this.#options.onShutdown;
        if (onShutdown === undefined) {
          this.#respond(
            connection,
            id,
            "bad-request",
            "this switchboard cannot be shut down remotely",
          );
          return;
        }
        const by = this.#attachments.bySession(sessionId)?.label ?? "teleclaude ctl";
        const reason = request.reason;
        this.#log(`shutting down, requested by ${by}${reason === undefined ? "" : `: ${reason}`}`);
        this.#write(connection, { type: "response", id, ok: true });
        // Sessions expect the drop and a fresh switchboard, rather than a crash.
        for (const registration of this.#attachments.registrations()) {
          this.#write(registration.connection, {
            type: "event",
            event: { type: "restarting", by, ...(reason !== undefined && { reason }) },
          });
        }
        await this.#notice(
          "restarting",
          this.#options.ownerChatId,
          reason === undefined
            ? `Restarting (requested by ${by}).`
            : `Restarting: ${reason} (requested by ${by}).`,
        );
        onShutdown(by, reason);
        return;
      }
      case "reload-config": {
        const reload = this.#options.reloadConfig;
        if (reload === undefined) {
          this.#respond(connection, id, "bad-request", "this switchboard can't reload its config");
          return;
        }
        try {
          const outcome = await reload();
          this.#write(connection, { type: "response", id, ok: true, reload: outcome });
        } catch (error) {
          this.#respond(connection, id, "reload-failed", error as Error);
        }
        return;
      }
      case "resume-polling": {
        const polling = this.#options.polling;
        if (polling === undefined) {
          this.#respond(connection, id, "polling-failed", "this switchboard does not poll");
          return;
        }
        try {
          if (!polling.active) {
            await polling.resume();
          }
        } catch (error) {
          this.#respond(connection, id, "polling-failed", error as Error);
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "poll-create":
      case "poll-close":
      case "poll-results":
      case "polls": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can use polls");
          return;
        }
        const polls = this.#options.polls;
        if (polls === undefined) {
          this.#respond(connection, id, "poll-failed", "this switchboard does not run polls");
          return;
        }
        try {
          if (request.type === "poll-create") {
            const chatId = request.poll.chatId ?? this.#options.ownerChatId;
            if (!this.#options.canSendTo(chatId)) {
              this.#respond(
                connection,
                id,
                "chat-not-allowed",
                "polls go only to the owner and to chats where an allowed user addressed the bot, and groups the bot is in",
              );
              return;
            }
            const reply = this.#replyFor(sessionId, chatId, request.poll.threadId, request.reply);
            if ("error" in reply) {
              this.#respond(connection, id, "poll-failed", reply.error);
              return;
            }
            // Whom the session works for now: the closed poll's work is theirs.
            const poll = await polls.create(
              request.poll,
              chatId,
              reply.replyTo,
              this.#work.get(sessionId)?.attribution ?? { kind: "unknown" },
            );
            this.#notePosted(sessionId, chatId, request.poll.threadId);
            this.#noteCreated(sessionId, [
              `poll:${poll.id}`,
              createdKey(poll.chatId, poll.messageId),
            ]);
            if (request.notifyReactions === true) {
              this.#options.reactions?.subscribe(chatId, poll.messageId);
            }
            this.#write(connection, { type: "response", id, ok: true, poll });
          } else if (request.type === "poll-close") {
            const poll = await polls.close(request.pollId);
            this.#write(connection, { type: "response", id, ok: true, poll });
          } else if (request.type === "poll-results") {
            const poll = polls.results(request.pollId);
            this.#write(connection, { type: "response", id, ok: true, poll });
          } else {
            const sandbox = this.#sandboxChats(sessionId);
            const list = polls
              .list(request.open === true)
              .filter((poll) => sandbox === undefined || sandbox.has(poll.chatId));
            this.#write(connection, { type: "response", id, ok: true, polls: list });
          }
        } catch (error) {
          this.#respond(connection, id, "poll-failed", error as Error);
        }
        return;
      }
      case "session-history":
        this.#sessionHistory(connection, request);
        return;
      case "history":
      case "history-count": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only the attached session can read history",
          );
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "history covers only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const { history, historyCount } = this.#options;
        if (history === undefined || historyCount === undefined) {
          this.#respond(connection, id, "history-failed", "this switchboard keeps no history");
          return;
        }
        const lookup: HistoryLookup = {
          chatId,
          ...(request.threadId !== undefined && { threadId: request.threadId }),
          range: request.range,
          ...(request.unread === true && { unread: true }),
          ...(request.kept === true && { kept: true }),
          ...(request.pinned === true && { pinned: true }),
          ...(request.tag !== undefined && { tag: request.tag }),
          ...(request.peek === true && { peek: true }),
        };
        try {
          if (request.type === "history-count") {
            const count = historyCount(lookup);
            this.#write(connection, {
              type: "response",
              id,
              ok: true,
              count: { chatId, ...count },
            });
          } else {
            const page = await history(lookup);
            this.#write(connection, {
              type: "response",
              id,
              ok: true,
              history: { chatId, ...page },
            });
          }
        } catch (error) {
          this.#respond(connection, id, "history-failed", error as Error);
        }
        return;
      }
      case "keep": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only the attached session can keep messages",
          );
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "keep covers only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const retention = this.#options.retention;
        if (retention === undefined) {
          this.#respond(connection, id, "retention-failed", "this switchboard keeps no messages");
          return;
        }
        try {
          const result = retention.keep({
            chatId,
            ...(request.threadId !== undefined && { threadId: request.threadId }),
            range: request.range,
            ...(request.ephemeralId !== undefined && { ephemeralId: request.ephemeralId }),
            until: request.until,
          });
          this.#write(connection, { type: "response", id, ok: true, kept: { chatId, ...result } });
        } catch (error) {
          this.#respond(connection, id, "retention-failed", error as Error);
        }
        return;
      }
      case "pins": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only the attached session can manage pins",
          );
          return;
        }
        const allowed = (chatId: number) => this.#options.canSendTo(chatId);
        if (request.chatId !== undefined && !allowed(request.chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "pins cover only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const retention = this.#options.retention;
        if (retention === undefined) {
          this.#respond(connection, id, "retention-failed", "this switchboard keeps no pins");
          return;
        }
        try {
          const action = request.action;
          if (action === "list") {
            const pins = retention.pins(request.chatId, request.limit ?? 50, allowed);
            this.#write(connection, { type: "response", id, ok: true, pins: { action, pins } });
          } else if (action === "refresh") {
            // parseRequest makes sure refresh has a chat.
            const pins = await retention.refreshPins(request.chatId ?? this.#options.ownerChatId);
            this.#write(connection, { type: "response", id, ok: true, pins: { action, pins } });
          } else {
            const chatIds =
              request.chatId !== undefined
                ? [request.chatId]
                : retention.pinnedChats().filter(allowed);
            const changed = retention.prunePins({
              chatIds,
              ...(request.messageIds !== undefined && { messageIds: request.messageIds }),
              ...(request.before !== undefined && { before: request.before }),
              action,
            });
            this.#write(connection, { type: "response", id, ok: true, pins: { action, changed } });
          }
        } catch (error) {
          this.#respond(connection, id, "retention-failed", error as Error);
        }
        return;
      }
      case "topics": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only the attached session can list topics",
          );
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "topics cover only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const topics = this.#options.topics;
        if (topics === undefined) {
          this.#respond(connection, id, "history-failed", "this switchboard keeps no topics");
          return;
        }
        try {
          this.#write(connection, { type: "response", id, ok: true, topics: topics(chatId) });
        } catch (error) {
          this.#respond(connection, id, "history-failed", error as Error);
        }
        return;
      }
      case "secretary":
        await this.#secretaryRequest(connection, id, sessionId, request);
        return;
      case "contacts": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only the attached session can list contacts",
          );
          return;
        }
        const contacts = this.#options.contacts;
        if (contacts === undefined) {
          this.#respond(connection, id, "contacts-failed", "this switchboard keeps no contacts");
          return;
        }
        try {
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            contacts: this.#sandboxContacts(sessionId, contacts(request.kind, request.limit)),
          });
        } catch (error) {
          this.#respond(connection, id, "contacts-failed", error as Error);
        }
        return;
      }
      case "logs": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(
            connection,
            id,
            "not-attached",
            "only the attached session can read the logs",
          );
          return;
        }
        const logs = this.#options.logs;
        if (logs === undefined) {
          this.#respond(connection, id, "logs-failed", "this switchboard keeps no log file");
          return;
        }
        try {
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            logs: await logs(request.query),
          });
        } catch (error) {
          this.#respond(connection, id, "logs-failed", error as Error);
        }
        return;
      }
      case "transcribe": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const transcribe = this.#options.transcribe;
        if (transcribe === undefined) {
          this.#respond(
            connection,
            id,
            "transcribe-failed",
            "this switchboard does not transcribe",
          );
          return;
        }
        try {
          const transcript = await transcribe({ ...request, chatId });
          this.#write(connection, { type: "response", id, ok: true, transcript });
        } catch (error) {
          this.#respond(connection, id, "transcribe-failed", error as Error);
        }
        return;
      }
      case "download":
      case "send-media": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        // Files answering a fan-out go where the owner's @all came from
        // (docs/design/fan-out.md), as a text answer does.
        const fanOutId = request.type === "send-media" ? request.fanOut : undefined;
        const fanOut = fanOutId === undefined ? undefined : this.#fanOuts.get(fanOutId);
        if (fanOutId !== undefined) {
          if (fanOut === undefined) {
            this.#respond(
              connection,
              id,
              "send-failed",
              `no fan-out ${fanOutId} is known (they go with the bot's retention); send to the chat itself`,
            );
            return;
          }
          if (!fanOut.recipients.has(sessionId)) {
            this.#respond(
              connection,
              id,
              "send-failed",
              `fan-out ${fanOutId} was not sent to this session`,
            );
            return;
          }
          // Under the one policy only the holder of the claim answers.
          const refusal = this.#claimRefusal(fanOutId, sessionId);
          if (refusal !== undefined) {
            this.#respond(connection, id, "send-failed", refusal);
            return;
          }
        }
        const toOrigin =
          fanOut !== undefined &&
          (request.chatId === undefined || request.chatId === fanOut.chatId);
        const chatId = toOrigin ? fanOut.chatId : (request.chatId ?? this.#options.ownerChatId);
        // The secretary role's download also reaches the owner's recorded chats (secretary mode).
        const fromRecord =
          request.type === "download" ? this.#secretaryDownload(sessionId, request, chatId) : false;
        if (typeof fromRecord === "string") {
          this.#respond(connection, id, "not-attached", fromRecord);
          return;
        }
        if (!fromRecord && !this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const media = this.#options.media;
        if (media === undefined) {
          this.#respond(connection, id, "bad-request", "this switchboard does not handle media");
          return;
        }
        if (request.type === "download") {
          const fromSecretary = fromRecord ? this.#options.secretary?.download : undefined;
          const download = (target: DownloadRequest & { chatId: number }) =>
            fromSecretary !== undefined ? fromSecretary(target) : media.download(target);
          try {
            if (request.contents === true) {
              // Kept with the switchboard; the session fetches the bytes (#225, step 12).
              const kept = await download({
                ...request,
                chatId,
                dir: await this.#transfers.dir(),
              });
              const transfer = await this.#transfers.downloaded(connection, kept.path);
              const fetched = { ...kept, path: path.basename(kept.path), transfer };
              this.#write(connection, { type: "response", id, ok: true, download: fetched });
              return;
            }
            const written = await download({ ...request, chatId });
            this.#write(connection, { type: "response", id, ok: true, download: written });
          } catch (error) {
            this.#respond(connection, id, "download-failed", error as Error);
          }
          return;
        }
        try {
          this.#answeredIn(sessionId, chatId);
          // Under the collect policy files answering the fan-out where it came
          // from count as an answer: listed under the session's entry in the
          // combined reply, and sent as a reply to it.
          const collecting =
            toOrigin && request.toUserId === undefined
              ? this.#collections.get(fanOut.id)
              : undefined;
          let collected: string | undefined;
          let replyTo: number | undefined;
          if (collecting !== undefined) {
            const outcome = collecting.collection.answer(this.#collectAnswerer(sessionId), {
              formatted: answerText(request.caption ?? "", request.format),
              files: request.files.map((file) =>
                file.path !== undefined ? path.basename(file.path) : `upload ${file.upload ?? ""}`,
              ),
            });
            if (outcome === "not-a-recipient") {
              this.#respond(
                connection,
                id,
                "send-failed",
                `fan-out ${fanOut?.id ?? ""} was not sent to this session`,
              );
              return;
            }
            this.#takeDelivered(sessionId, collecting.chatId, collecting.threadId);
            await this.#postCollection(collecting);
            collected = collecting.collection.progressLine();
            replyTo = collecting.posted[0]?.messageId;
          } else if (toOrigin && request.toUserId === undefined) {
            // An answer in the chat a fan-out came from replies to the owner's @all.
            replyTo = fanOut.messageId;
          }
          const threadId = toOrigin
            ? (request.threadId ?? fanOut.threadId)
            : this.#ownThread(sessionId, chatId, request);
          // Uploads (sessions of other OS users) are sent from the switchboard's own copies.
          const files = request.files.map((file) =>
            file.upload === undefined
              ? file
              : {
                  path: this.#transfers.uploaded(connection, file.upload),
                  ...(file.kind !== undefined && { kind: file.kind }),
                },
          );
          if (fanOut === undefined && request.toUserId === undefined) {
            // As asked, or by default the message being answered here.
            const reply = this.#replyFor(sessionId, chatId, threadId, request.reply);
            if ("error" in reply) {
              this.#respond(connection, id, "send-failed", reply.error);
              return;
            }
            replyTo = reply.replyTo;
          }
          const attribution = this.#attributionFor(sessionId, chatId, threadId, {
            answersFanOut: toOrigin,
            ephemeral: request.toUserId !== undefined,
          });
          const { caption: _inCombined, fanOut: _answered, reply: _reply, ...rest } = request;
          const { reply: _choice, ...plain } = request;
          const sent = await media.send({
            ...(collecting === undefined ? plain : rest),
            files,
            chatId,
            ...(threadId !== undefined && { threadId }),
            ...(replyTo !== undefined && { replyTo }),
            ...(attribution !== undefined && { attribution }),
          });
          if (collected !== undefined) {
            sent.collected = collected;
          }
          this.#noteAttributed(chatId, sent.messageIds, attribution);
          if (sent.messageIds.length > 0) {
            this.#notePosted(sessionId, chatId, threadId);
          }
          if (request.notifyReactions === true) {
            for (const messageId of sent.messageIds) {
              this.#options.reactions?.subscribe(chatId, messageId);
            }
          }
          if (request.toUserId === undefined) {
            this.#noteCreated(
              sessionId,
              sent.messageIds.map((messageId) => createdKey(chatId, messageId)),
            );
          }
          if (fanOut !== undefined) {
            this.#claimAnswered(fanOut.id, sessionId);
          }
          this.#write(connection, { type: "response", id, ok: true, sent });
        } catch (error) {
          this.#respond(connection, id, "send-failed", error as Error);
        }
        return;
      }
      case "admin": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.admin;
        if (run === undefined) {
          this.#respond(connection, id, "admin-failed", "this switchboard cannot do admin actions");
          return;
        }
        const badCreateRole =
          request.action.kind === "topic-create"
            ? this.#undefinedRole([request.action.watch?.role])
            : undefined;
        if (badCreateRole !== undefined) {
          this.#respond(connection, id, "undefined-role", badCreateRole);
          return;
        }
        try {
          const admin = await run(request.chatId, request.action);
          if (request.action.kind === "topic-create" && request.action.watch !== undefined) {
            const watched = this.#watchCreatedTopic(sessionId, admin, request.action.watch);
            this.#write(connection, { type: "response", id, ok: true, admin: watched });
            return;
          }
          this.#write(connection, { type: "response", id, ok: true, admin });
        } catch (error) {
          this.#respond(connection, id, "admin-failed", error as Error);
        }
        return;
      }
      case "access": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.access;
        if (run === undefined) {
          this.#respond(connection, id, "access-failed", "this switchboard cannot manage access");
          return;
        }
        try {
          const access = await run({
            action: request.action,
            ...(request.target !== undefined && { target: request.target }),
            ...(request.who !== undefined && { who: request.who }),
            ...(request.scope !== undefined && { scope: request.scope }),
          });
          this.#write(connection, { type: "response", id, ok: true, access });
        } catch (error) {
          this.#respond(connection, id, "access-failed", error as Error);
        }
        return;
      }
      case "welcome-post": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.welcomePost;
        if (run === undefined) {
          this.#respond(connection, id, "welcome-failed", "this switchboard posts no welcomes");
          return;
        }
        try {
          const welcome = await run({
            welcomeId: request.welcomeId,
            text: request.text,
            by: request.by,
            ...(request.photo !== undefined && { photo: request.photo }),
          });
          this.#write(connection, { type: "response", id, ok: true, welcome });
        } catch (error) {
          this.#respond(connection, id, "welcome-failed", error as Error);
        }
        return;
      }
      case "apps": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.apps;
        if (run === undefined) {
          this.#respond(
            connection,
            id,
            "apps-failed",
            "this bot serves no apps: configure apps: (and webhooks:) for it",
          );
          return;
        }
        try {
          // The operator's own: a session of the switchboard's OS user on its private socket,
          // not a sandbox's, nor another OS user's (shared socket or a relay), trusted or not.
          const local =
            (this.#principals.get(connection) ?? { kind: "local" }).kind === "local" &&
            this.#sandboxOf(sessionId) === undefined;
          const apps = await this.#runApps(connection, request.action, (action) =>
            run(action, { operator: local }),
          );
          if (request.action.kind === "publish" && apps.app !== undefined) {
            // Its requests go to the session that published it (origin routing, #225).
            this.#noteCreated(sessionId, [appKey(apps.app.id)]);
          }
          this.#write(connection, { type: "response", id, ok: true, apps });
        } catch (error) {
          this.#respond(connection, id, "apps-failed", error as Error);
        }
        return;
      }
      case "stickers": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.stickers;
        if (run === undefined) {
          this.#respond(
            connection,
            id,
            "stickers-failed",
            "this switchboard does not handle stickers",
          );
          return;
        }
        // The chats the action reaches (a send's, a source message's), the owner's by default.
        const action = withDefaultChat(request.action, this.#options.ownerChatId);
        if (chatsOf(action).some((chat) => !this.#options.canSendTo(chat))) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        try {
          const stickers = await run(action);
          this.#write(connection, { type: "response", id, ok: true, stickers });
        } catch (error) {
          this.#respond(connection, id, "stickers-failed", error as Error);
        }
        return;
      }
      case "command-answer": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.commandAnswer;
        if (run === undefined) {
          this.#respond(connection, id, "command-failed", "this switchboard runs no code commands");
          return;
        }
        try {
          const summary = run(request.answer, request.by);
          this.#write(connection, { type: "response", id, ok: true, commandAnswer: { summary } });
        } catch (error) {
          this.#respond(connection, id, "command-failed", error as Error);
        }
        return;
      }
      case "role-pick-answer": {
        const pending = this.#pickRequests.get(request.request);
        if (pending === undefined || pending.sessionId !== sessionId) {
          this.#respond(
            connection,
            id,
            "pick-unknown",
            `request ${request.request} is not waiting for this session's choice: unknown, answered, or too late`,
          );
          return;
        }
        pending.settle({
          ...(request.holder !== undefined && { holder: request.holder }),
          ...(request.error !== undefined && { error: request.error }),
        });
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "inline-discover-answer": {
        const pending = this.#discoverRequests.get(request.request);
        if (pending === undefined || pending.sessionId !== sessionId) {
          this.#respond(
            connection,
            id,
            "discover-unknown",
            `request ${request.request} is not waiting for this session's keyword: unknown, answered, or too late`,
          );
          return;
        }
        pending.settle({
          ...(request.keyword !== undefined && { keyword: request.keyword }),
          ...(request.error !== undefined && { error: request.error }),
        });
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "guard-decide": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.guardDecide;
        if (run === undefined) {
          this.#respond(
            connection,
            id,
            "guard-failed",
            "this switchboard answers no join requests",
          );
          return;
        }
        try {
          const guard = await run({
            requestId: request.requestId,
            decision: request.decision,
            ...(request.reason !== undefined && { reason: request.reason }),
          });
          this.#write(connection, { type: "response", id, ok: true, guard });
        } catch (error) {
          this.#respond(connection, id, "guard-failed", error as Error);
        }
        return;
      }
      case "claim": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can claim");
          return;
        }
        this.#claimRequest(connection, request);
        return;
      }
      case "all-watch": {
        if (request.action !== "list" && !this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        if (request.chatId !== undefined) {
          try {
            this.#allWatch.set(request.chatId, request.action === "add");
          } catch (error) {
            this.#log(`changing the group watch failed: ${(error as Error).message}`);
            this.#respond(connection, id, "all-watch-failed", "could not change the group watch");
            return;
          }
          this.#log(`group watch ${request.action === "add" ? "on" : "off"} in ${request.chatId}`);
        }
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          allWatch: await this.allWatchReport(),
        });
        return;
      }
      case "jobs": {
        // Anyone with a principal (docs/jobs.md#owners-and-the-jail): a session or a terminal
        // (teleclaude jobs), attached or not. A job made is its maker's principal's, as this
        // connection proved it (never the request's word); the operator (this OS user) sees and
        // changes every job, and alone sets `unjailed`; a trusted user sees every job; anyone
        // else sees and changes only their own.
        const jobs = this.#options.jobs;
        const principal = this.#principalOf(connection);
        const owner: JobOwner =
          principal.kind === "shared"
            ? {
                kind: "os-user",
                user: principal.user,
                ...(principal.host !== undefined && { host: principal.host }),
              }
            : principal.kind === "sandbox"
              ? (() => {
                  const creator = this.#sandboxSessions.get(sessionId)?.creator;
                  return {
                    kind: "sandbox" as const,
                    profile: principal.profile,
                    ...(creator !== undefined && { creator }),
                  };
                })()
              : { kind: "operator" };
        const operator = principal.kind === "local";
        const seesAll = operator || (principal.kind === "shared" && this.#isTrusted(principal));
        let changed: string | undefined;
        if (request.action !== undefined && request.action.kind !== "list") {
          const make = this.#options.storeJobs;
          if (make === undefined) {
            this.#respond(
              connection,
              id,
              "bad-request",
              "this switchboard keeps no jobs made at runtime",
            );
            return;
          }
          const identity = this.#identities.get(sessionId);
          const by: JobMaker =
            identity === undefined
              ? { kind: "terminal" }
              : { kind: "session", identity: identity.id, name: identity.name };
          try {
            changed = make(request.action, { owner, operator, by });
          } catch (error) {
            if (!(error instanceof StoreJobError)) {
              throw error;
            }
            this.#respond(connection, id, "bad-request", error.message);
            return;
          }
        }
        const all = jobs === undefined ? [] : jobs().jobs;
        const mine = ownerKey(owner);
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          jobs: {
            jobs: seesAll ? all : all.filter((job) => (job.owner ?? "operator") === mine),
            ...(changed !== undefined && { changed }),
          },
        });
        return;
      }
      case "bot-plans": {
        // Any client: plan names only. A runner asks when it starts and when it spawns.
        let plans: string[] | undefined;
        try {
          plans = await this.#options.botPlans?.();
        } catch (error) {
          // Never "no list" when it couldn't be read: the runner keeps what it has.
          this.#respond(connection, id, "bad-request", (error as Error).message);
          return;
        }
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          botPlans: plans === undefined ? {} : { plans },
        });
        return;
      }
      case "runtime-settings": {
        // The owner's OS user (or a trusted one, #gate): a session or a terminal
        // (teleclaude settings), attached or not; the save is what they confirmed.
        const settings = this.#options.runtimeSettings;
        if (settings === undefined) {
          this.#respond(
            connection,
            id,
            "settings-failed",
            "this switchboard cannot save runtime settings",
          );
          return;
        }
        try {
          const runtimeSettings =
            request.action === "save"
              ? await settings.save(request.expect ?? "")
              : await settings.report();
          this.#write(connection, { type: "response", id, ok: true, runtimeSettings });
        } catch (error) {
          this.#log(`runtime settings ${request.action} failed: ${(error as Error).message}`);
          this.#respond(connection, id, "settings-failed", error as Error);
        }
        return;
      }
      case "inline": {
        if (request.action !== "status" && !this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.inline;
        if (run === undefined) {
          this.#respond(
            connection,
            id,
            "inline-failed",
            "this switchboard cannot change inline mode",
          );
          return;
        }
        try {
          const inline = await run(request.action, request.placeholder);
          this.#write(connection, { type: "response", id, ok: true, inline });
        } catch (error) {
          this.#respond(connection, id, "inline-failed", error as Error);
        }
        return;
      }
      case "bot-profile": {
        if (request.action !== "get" && !this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.botProfile;
        if (run === undefined) {
          this.#respond(
            connection,
            id,
            "bot-profile-failed",
            "this switchboard cannot change the bot's profile",
          );
          return;
        }
        try {
          const { id: _id, type: _type, sessionId: _session, photo, ...ask } = request;
          // An upload (sessions of other OS users) is read from the switchboard's own copy.
          const file =
            photo === undefined
              ? undefined
              : photo.upload !== undefined
                ? this.#transfers.uploaded(connection, photo.upload)
                : photo.path;
          const botProfile = await run({
            ...ask,
            ...(file !== undefined && { photo: { path: file } }),
          });
          this.#write(connection, { type: "response", id, ok: true, botProfile });
        } catch (error) {
          this.#respond(connection, id, "bot-profile-failed", error as Error);
        }
        return;
      }
      case "bots": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.bots;
        if (run === undefined) {
          this.#respond(connection, id, "bots-failed", "this switchboard cannot manage bots");
          return;
        }
        try {
          const { id: _id, type: _type, sessionId: _session, ...ask } = request;
          const bots = await run(ask);
          this.#write(connection, { type: "response", id, ok: true, bots });
        } catch (error) {
          this.#respond(connection, id, "bots-failed", error as Error);
        }
        return;
      }
      case "widget": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const run = this.#options.widgets;
        if (run === undefined) {
          this.#respond(connection, id, "widget-failed", "this switchboard cannot send widgets");
          return;
        }
        const widgetChat = request.chatId ?? this.#options.ownerChatId;
        let action = request.action;
        if (action.kind === "create") {
          // As asked, or by default the message being answered here.
          const reply = this.#replyFor(sessionId, widgetChat, action.threadId, request.reply);
          if ("error" in reply) {
            this.#respond(connection, id, "widget-failed", reply.error);
            return;
          }
          action = { ...action, ...(reply.replyTo !== undefined && { replyTo: reply.replyTo }) };
        }
        try {
          const widget = await run(widgetChat, action);
          if (action.kind === "create") {
            this.#notePosted(sessionId, widgetChat, action.threadId);
          }
          if (request.action.kind === "create" && widget.widget !== undefined) {
            // Its requests go to the session that made it (origin routing, #225).
            this.#noteCreated(sessionId, [
              createdKey(widget.widget.chatId, widget.widget.messageId),
            ]);
          }
          this.#write(connection, { type: "response", id, ok: true, widget });
        } catch (error) {
          this.#respond(connection, id, "widget-failed", error as Error);
        }
        return;
      }
      case "sandbox-runner": {
        await this.#sandboxRunner(connection, id, request.action);
        return;
      }
      case "owner-request": {
        const sandbox = this.#sandboxOf(sessionId);
        if (sandbox === undefined) {
          this.#respond(
            connection,
            id,
            "bad-request",
            "only sandbox sessions put requests to the owner this way",
          );
          return;
        }
        const attached = this.#attachments.attachedSession(sessionId);
        if (attached === undefined) {
          this.#respond(connection, id, "not-attached", "only an attached session can do this");
          return;
        }
        const ask = this.#options.askOwner;
        if (ask === undefined) {
          this.#respond(
            connection,
            id,
            "permission-failed",
            "this switchboard can't ask the owner",
          );
          return;
        }
        const creator =
          sandbox.creator === undefined
            ? undefined
            : this.#options.sandboxes?.creators.get(sandbox.creator);
        try {
          const requestId = await ask({
            sessionId,
            label: this.#identities.get(sessionId)?.name ?? attached.label,
            profile: sandbox.profile.name,
            ...(creator !== undefined && { creator: { id: creator.id, name: creator.name } }),
            text: request.text,
            answer: (allowed) => {
              const session = this.#attachments.bySession(sessionId);
              if (session === undefined) {
                this.#log(`the owner answered session ${sessionId}'s request after it left`);
                return;
              }
              this.#write(session.connection, {
                type: "event",
                event: { type: "owner-answer", requestId, allowed, text: request.text },
              });
            },
          });
          this.#write(connection, { type: "response", id, ok: true, ownerRequest: { requestId } });
        } catch (error) {
          this.#respond(connection, id, "permission-failed", error as Error);
        }
        return;
      }
      case "permission": {
        const attached = this.#attachments.attachedSession(sessionId);
        if (attached === undefined) {
          this.#respond(connection, id, "not-attached", "only an attached session can do this");
          return;
        }
        const run = this.#options.permission;
        if (run === undefined) {
          this.#respond(
            connection,
            id,
            "permission-failed",
            "this switchboard has no permission relay",
          );
          return;
        }
        try {
          const permission = await run(sessionId, attached.label, request.action);
          this.#write(connection, { type: "response", id, ok: true, permission });
        } catch (error) {
          this.#respond(connection, id, "permission-failed", error as Error);
        }
        return;
      }
      case "button-presses": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const presses = this.#options.buttonPresses?.(chatId, request.messageId) ?? [];
        this.#write(connection, { type: "response", id, ok: true, presses });
        return;
      }
      case "send": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can send");
          return;
        }
        // An answer to a fan-out goes where the owner's @all came from
        // (docs/design/fan-out.md); it is a plain send, never fanned out again.
        const fanOut = request.fanOut === undefined ? undefined : this.#fanOuts.get(request.fanOut);
        if (request.fanOut !== undefined) {
          if (fanOut === undefined) {
            this.#respond(
              connection,
              id,
              "send-failed",
              `no fan-out ${request.fanOut} is known (they go with the bot's retention); send to the chat itself`,
            );
            return;
          }
          if (!fanOut.recipients.has(sessionId)) {
            this.#respond(
              connection,
              id,
              "send-failed",
              `fan-out ${request.fanOut} was not sent to this session`,
            );
            return;
          }
          // Under the one policy only the holder of the claim answers.
          const refusal = this.#claimRefusal(request.fanOut, sessionId);
          if (refusal !== undefined) {
            this.#respond(connection, id, "send-failed", refusal);
            return;
          }
        }
        const toOrigin =
          fanOut !== undefined &&
          (request.chatId === undefined || request.chatId === fanOut.chatId);
        // Under the collect policy an answer to the fan-out where it came from
        // is kept for the combined reply (an empty one is a pass).
        const collecting =
          fanOut !== undefined && toOrigin && request.toUserId === undefined
            ? this.#collections.get(fanOut.id)
            : undefined;
        if (collecting !== undefined) {
          // Kept as it would be posted: its own formatting, as text and entities.
          const outcome = collecting.collection.answer(this.#collectAnswerer(sessionId), {
            formatted: answerText(request.text, request.format),
          });
          if (outcome === "not-a-recipient") {
            this.#respond(
              connection,
              id,
              "send-failed",
              `fan-out ${request.fanOut} was not sent to this session`,
            );
            return;
          }
          this.#answeredIn(sessionId, collecting.chatId);
          this.#takeDelivered(sessionId, collecting.chatId, collecting.threadId);
          this.#postCollection(collecting);
          const sent: SendOutcome = {
            messageIds: [],
            collected: collecting.collection.progressLine(),
          };
          this.#write(connection, { type: "response", id, ok: true, sent });
          return;
        }
        if (request.text.trim() === "") {
          this.#respond(
            connection,
            id,
            "send-failed",
            fanOut === undefined || !toOrigin
              ? "text must not be empty"
              : `an empty answer is a pass, only while the answers to fan-out ${fanOut.id} are collected; send text`,
          );
          return;
        }
        const chatId = toOrigin ? fanOut.chatId : (request.chatId ?? this.#options.ownerChatId);
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "sessions may send only to the owner and to chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        this.#answeredIn(sessionId, chatId);
        const threadId = toOrigin
          ? (request.threadId ?? fanOut.threadId)
          : this.#ownThread(sessionId, chatId, request);
        // An answer in the chat a fan-out came from replies to the owner's @all;
        // an ephemeral one replies its own way; any other one as asked, or by
        // default. The runner's own notices are no answers: never a reply by
        // default, and they leave the session's default reply as it was.
        const fromRunner = this.#runners.get(sessionId)?.connection === connection;
        const reply =
          fanOut !== undefined || request.toUserId !== undefined
            ? {}
            : this.#replyFor(
                sessionId,
                chatId,
                threadId,
                request.reply ?? (fromRunner ? "none" : undefined),
              );
        if ("error" in reply) {
          this.#respond(connection, id, "send-failed", reply.error);
          return;
        }
        let sent: SendOutcome;
        let attribution: string | undefined;
        try {
          const messenger = this.#options.messenger;
          const replyTo =
            toOrigin && request.toUserId === undefined ? fanOut.messageId : reply.replyTo;
          attribution = this.#attributionFor(sessionId, chatId, threadId, {
            answersFanOut: toOrigin,
            ephemeral: request.toUserId !== undefined,
          });
          const extras = {
            ...buttonsOf(request),
            ...(request.silent === true && { silent: true }),
            ...(request.via !== undefined && { via: request.via }),
            ...(replyTo !== undefined && { replyTo }),
            ...(reply.replyTo !== undefined &&
              request.quote !== undefined && { quote: request.quote }),
          };
          if (messenger.sendStyled !== undefined) {
            sent = await messenger.sendStyled(
              chatId,
              request.text,
              threadId,
              {
                ...extras,
                ...(request.format !== undefined && { format: request.format }),
                ...(request.linkPreview !== undefined && { linkPreview: request.linkPreview }),
                ...(request.pin === true && { pin: true }),
                ...(attribution !== undefined && { attribution }),
              },
              request.toUserId === undefined
                ? undefined
                : { toUserId: request.toUserId, replyToEphemeral: request.replyToEphemeral },
            );
          } else if (request.toUserId !== undefined && messenger.sendEphemeral !== undefined) {
            sent = await messenger.sendEphemeral(
              chatId,
              request.text,
              threadId,
              { toUserId: request.toUserId, replyToEphemeral: request.replyToEphemeral },
              "session",
              extras,
            );
          } else {
            sent = {
              messageIds: await messenger.send(
                chatId,
                withAttributionPlain(request.text, attribution),
                threadId,
                "session",
                extras,
              ),
            };
          }
        } catch (error) {
          this.#respond(connection, id, "send-failed", error as Error);
          return;
        }
        this.#noteAttributed(chatId, sent.messageIds, attribution);
        if (sent.messageIds.length > 0 && !fromRunner) {
          this.#notePosted(sessionId, chatId, threadId);
        }
        // Reactions are only on public messages (ephemeral ones take none).
        if (request.notifyReactions === true) {
          for (const messageId of sent.messageIds) {
            this.#options.reactions?.subscribe(chatId, messageId);
          }
        }
        if (request.toUserId === undefined) {
          // Replies, presses and reactions come back to this session (origin and reply routing).
          this.#noteCreated(
            sessionId,
            sent.messageIds.map((messageId) => createdKey(chatId, messageId)),
          );
        }
        if (
          request.buttons !== undefined &&
          request.toUserId === undefined &&
          this.#runners.get(sessionId)?.connection === connection
        ) {
          // The runner's question or permission request: its presses come back here.
          this.#noteRunnerButtons(chatId, sent.messageIds, sessionId);
        }
        if (fanOut !== undefined) {
          this.#claimAnswered(fanOut.id, sessionId);
        }
        this.#write(connection, { type: "response", id, ok: true, sent });
        return;
      }
      case "forward": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can forward");
          return;
        }
        const fromChatId = request.fromChatId ?? this.#options.ownerChatId;
        const chatId = request.chatId ?? this.#options.ownerChatId;
        // The source is read (as history is), the target written to (as send is).
        if (!this.#options.canSendTo(fromChatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "messages can be forwarded only from the owner's chat, chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "sessions may send only to the owner and to chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const forward = this.#options.forward;
        if (forward === undefined) {
          this.#respond(connection, id, "send-failed", "this switchboard cannot forward messages");
          return;
        }
        let messageIds: number[];
        try {
          messageIds = await forward({
            fromChatId,
            messageIds: request.messageIds,
            chatId,
            threadId: request.threadId,
            copy: request.copy === true,
            protect: request.protect === true,
            silent: request.silent === true,
          });
        } catch (error) {
          this.#respond(connection, id, "send-failed", error as Error);
          return;
        }
        // Replies to what it forwarded come back to this session (reply routing).
        this.#noteCreated(
          sessionId,
          messageIds.map((messageId) => createdKey(chatId, messageId)),
        );
        this.#write(connection, { type: "response", id, ok: true, sent: { messageIds } });
        return;
      }
      case "draft": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can stream");
          return;
        }
        const runner = this.#runners.get(sessionId);
        const byRunner = runner !== undefined && runner.connection === connection;
        const draft = this.#options.draft;
        if (draft === undefined || (!byRunner && this.#options.streamDrafts !== true)) {
          this.#respond(
            connection,
            id,
            "disabled",
            "draft streaming is off for this bot (stream-drafts in its config)",
          );
          return;
        }
        if (request.canStop === true && !byRunner) {
          this.#respond(
            connection,
            id,
            "bad-request",
            "only the session's runner shows a Stop button under a draft",
          );
          return;
        }
        if (
          byRunner &&
          ((request.chatId !== undefined && request.chatId !== this.#options.ownerChatId) ||
            (request.threadId !== undefined && request.threadId !== runner.threadId))
        ) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "a runner's drafts go to the owner's chat (its topic) only",
          );
          return;
        }
        if (byRunner && request.canStop === true) {
          this.#noteRunnerDraft(request.draftId, connection);
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        // Telegram has drafts in private chats only (positive ids).
        if (chatId <= 0) {
          this.#respond(connection, id, "chat-not-allowed", "drafts work in private chats only");
          return;
        }
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "sessions may send only to the owner and to chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        try {
          await draft({
            chatId,
            threadId: request.threadId ?? (byRunner ? runner.threadId : undefined),
            draftId: request.draftId,
            text: request.text,
            ...(request.markdown === true && { markdown: true }),
            ...(request.canStop === true && { canStop: true }),
          });
        } catch (error) {
          this.#respond(connection, id, "send-failed", error as Error);
          return;
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "edit":
      case "delete-own": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const own = this.#options.ownMessages;
        if (own === undefined) {
          this.#respond(
            connection,
            id,
            "send-failed",
            "this switchboard cannot change its messages",
          );
          return;
        }
        try {
          const attribution =
            request.type === "edit" && request.messageId !== undefined
              ? this.#attributed.get(createdKey(chatId, request.messageId))
              : undefined;
          const outcome =
            request.type === "edit"
              ? await own.edit(chatId, {
                  ...request,
                  ...(attribution !== undefined && { attribution }),
                })
              : await own.delete(chatId, request);
          this.#write(connection, { type: "response", id, ok: true, own: outcome });
        } catch (error) {
          this.#respond(connection, id, "send-failed", error as Error);
        }
        return;
      }
      case "chat-action": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const chatActions = this.#options.chatActions;
        if (chatActions === undefined) {
          this.#respond(connection, id, "send-failed", "this switchboard cannot show chat actions");
          return;
        }
        const threadId = this.#ownThread(sessionId, chatId, request);
        if (request.stop === true || request.action === undefined) {
          chatActions.stop(chatId, threadId);
        } else {
          chatActions.start(
            chatId,
            threadId,
            request.action,
            request.durationMs ?? CHAT_ACTION_DEFAULT_MS,
          );
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
      case "request-users": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (chatId <= 0) {
          this.#respond(
            connection,
            id,
            "bad-request",
            "a request-users keyboard works in private chats only",
          );
          return;
        }
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "only the owner's chat and chats where an allowed user addressed the bot",
          );
          return;
        }
        const requestUsers = this.#options.requestUsers;
        if (requestUsers === undefined) {
          this.#respond(connection, id, "send-failed", "this switchboard cannot ask for users");
          return;
        }
        try {
          const asked = await requestUsers({
            sessionId,
            chatId,
            threadId: this.#ownThread(sessionId, chatId, request),
            spec: request.request,
          });
          this.#noteCreated(sessionId, [
            usersRequestKey(chatId, asked.requestId),
            createdKey(chatId, asked.messageId),
          ]);
          this.#write(connection, { type: "response", id, ok: true, usersRequest: asked });
        } catch (error) {
          this.#respond(connection, id, "send-failed", error as Error);
        }
        return;
      }
      case "react":
      case "reactions-subscribe":
      case "reactions-unsubscribe": {
        if (!this.#attachments.canSend(sessionId)) {
          this.#respond(connection, id, "not-attached", "only the attached session can do this");
          return;
        }
        const chatId = request.chatId ?? this.#options.ownerChatId;
        if (!this.#options.canSendTo(chatId)) {
          this.#respond(
            connection,
            id,
            "chat-not-allowed",
            "only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
          );
          return;
        }
        const reactions = this.#options.reactions;
        if (reactions === undefined) {
          this.#respond(
            connection,
            id,
            "react-failed",
            "this switchboard does not handle reactions",
          );
          return;
        }
        if (request.type === "react") {
          try {
            await reactions.react(
              chatId,
              request.messageId,
              request.customEmojiId !== undefined
                ? customReaction(request.customEmojiId)
                : request.emoji,
            );
          } catch (error) {
            this.#respond(connection, id, "react-failed", error as Error);
            return;
          }
        } else if (request.type === "reactions-subscribe") {
          reactions.subscribe(chatId, request.messageId);
          if (request.messageId !== undefined) {
            this.#noteCreated(sessionId, [createdKey(chatId, request.messageId)]);
          }
        } else {
          reactions.unsubscribe(chatId, request.messageId);
        }
        this.#write(connection, { type: "response", id, ok: true });
        return;
      }
    }
  }

  /**
   * A session's spawn, for the user who asked it for a new session
   * (docs/design/spawning.md): the runner named, else the asker's own, else the
   * only one; with several and none named it is refused. The first message is
   * the user's request, delivered as theirs.
   */
  async #spawn(
    connection: ConnectionId,
    request: Extract<Request, { type: "spawn" }>,
  ): Promise<void> {
    const { id, sessionId } = request;
    if (!this.#attachments.canSend(sessionId)) {
      this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
      return;
    }
    const runners = this.#spawnRunners();
    const describe = (): string =>
      runners.length === 0 ? "none" : runners.map((runner) => runner.name).join(", ");
    let chosen: (typeof runners)[number] | undefined;
    let refusal: string | undefined;
    if (request.runner !== undefined) {
      const named = request.runner;
      const matches = runners.filter(
        (runner) => runner.identity === named || runner.name === named,
      );
      if (matches.length === 1) {
        chosen = matches[0];
      } else {
        refusal =
          matches.length === 0
            ? `no runner session ${JSON.stringify(named)}; runner sessions: ${describe()}`
            : `more than one runner session is called ${JSON.stringify(named)}; name it by identity`;
      }
    } else {
      chosen =
        runners.find((runner) => runner.hosted === sessionId) ??
        (runners.length === 1 ? runners[0] : undefined);
      if (chosen === undefined) {
        refusal =
          runners.length === 0
            ? "no runner runs on this bot: only a runner (teleclaude) spawns sessions"
            : `more than one runner runs; name one with runner: ${describe()}`;
      }
    }
    if (chosen === undefined) {
      this.#respond(connection, id, "spawn-failed", refusal ?? "no runner to start it");
      return;
    }
    const self = this.#identities.get(sessionId);
    const via = `${self?.name ?? this.#sessionName(sessionId, this.#attachments.attachedSession(sessionId))}, for the owner,`;
    // The spawned session works for whom the asking session works for now.
    const result = await this.#carrySpawn(
      chosen,
      request.spec,
      via,
      this.#senderStamp(sessionId).attribution,
    );
    if (!result.ok) {
      this.#respond(connection, id, "spawn-failed", result.reason);
      return;
    }
    this.#write(connection, { type: "response", id, ok: true, spawn: result.spawn });
  }

  /**
   * A session asks a runner to restart in its own place (the `runner_restart` tool): the runner
   * of the session it names, else its own; `idle` as `/restart_runner`, `now` at once. Owner's
   * own sessions only (#gate refuses untrusted OS users; the sandbox policy, sandboxes); carried
   * over the runner's link as a `spawn-control` `restart-runner` (spawn protocol 9).
   */
  async #runnerRestart(
    connection: ConnectionId,
    request: Extract<Request, { type: "runner-restart" }>,
  ): Promise<void> {
    const { id, sessionId, when } = request;
    const refuse = (message: string): void =>
      this.#respond(connection, id, "runner-restart-failed", message);
    if (!this.#attachments.canSend(sessionId)) {
      this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
      return;
    }
    if (!this.#ownerLevel(connection) || this.#sandboxOf(sessionId) !== undefined) {
      this.#respond(
        connection,
        id,
        "unauthorized",
        "restarting a runner is for the owner's own sessions",
      );
      return;
    }
    let target: { sessionId: string; name: string };
    if (request.session === undefined) {
      target = { sessionId, name: this.#sessionName(sessionId) };
    } else {
      const found = this.#findPeer(request.session);
      if (found.kind === "unknown") {
        refuse(
          `no session ${JSON.stringify(request.session)} on this bot; known: ${describeCandidates(found.candidates)}`,
        );
        return;
      }
      if (found.kind === "ambiguous") {
        refuse(
          `more than one session is called ${JSON.stringify(request.session)}; name it by identity: ${describeCandidates(found.candidates)}`,
        );
        return;
      }
      if (found.kind === "away") {
        refuse(`${found.target.name} is not attached now: its runner, if it has one, is not known`);
        return;
      }
      target = { sessionId: found.target.sessionId, name: found.target.name };
    }
    if (this.#sandboxSessions.has(target.sessionId)) {
      refuse(
        `${target.name} is a sandbox session: its runner (teleclaude run --sandbox) restarts on SIGUSR2, not through this tool`,
      );
      return;
    }
    const link = this.#runnerQueryLink(target.sessionId);
    if (link === undefined) {
      refuse(
        `${target.name} is not run by a runner (teleclaude run), so there is no runner to restart`,
      );
      return;
    }
    const self = this.#runnerQueryLink(sessionId)?.connection === link.connection;
    const asker = this.#sessionName(sessionId);
    let answer: SpawnControlAnswer;
    try {
      answer = await this.#queries.control(link, {
        name: target.name,
        action: "restart-runner",
        when,
        by: `session ${asker}`,
      });
    } catch (error) {
      refuse((error as Error).message.slice(0, 300));
      return;
    }
    if (!answer.ok || answer.restart === undefined) {
      refuse(answer.reason ?? `${link.name}'s runner did not restart`);
      return;
    }
    this.#log(
      `session ${sessionId} asked runner ${link.name} to restart (when ${when}): ${answer.restart}`,
    );
    this.#write(connection, {
      type: "response",
      id,
      ok: true,
      runnerRestart: { runner: link.name, session: target.name, self, outcome: answer.restart },
    });
  }

  /**
   * The link a runner's queries and controls go to for a session it runs: the one that speaks
   * for its runner process (its own session's link, else its own link); none when no runner
   * runs the session.
   */
  #runnerQueryLink(sessionId: string): QueryLink | undefined {
    if (!this.#runners.has(sessionId)) {
      return undefined;
    }
    const links = this.#channelLinks();
    const instance = links.find((link) => link.hosted === sessionId)?.instance;
    return this.spawnQueryLinks().find(
      (link) =>
        link.hosted === sessionId ||
        (instance !== undefined &&
          links.find((candidate) => candidate.hosted === link.hosted)?.instance === instance),
    );
  }

  /**
   * The owner's spawn (docs/design/spawning.md): carries it to the runner of
   * the topic `here`, else the only one, and waits for its answer.
   */
  async spawnForOwner(
    here: { identity: string; threadId: number } | undefined,
    spec: SpawnSpec,
  ): Promise<{ ok: true; spawn: SpawnResult } | { ok: false; reason: string }> {
    const chosen = this.#ownerSpawnRunner(here);
    if (!chosen.ok) {
      return chosen;
    }
    return this.#carrySpawn(chosen.runner, spec, "the owner", this.#ownerWork());
  }

  #ownerSpawnRunner(
    here: { identity: string; threadId: number } | undefined,
  ): { ok: true; runner: SpawnRunner } | { ok: false; reason: string } {
    const runners = this.#spawnRunners();
    if (here !== undefined) {
      const chosen = runners.find(
        (runner) => runner.identity === here.identity || runner.threadId === here.threadId,
      );
      return chosen === undefined
        ? {
            ok: false,
            reason: "this session is not run by a runner (teleclaude), and only a runner spawns",
          }
        : { ok: true, runner: chosen };
    }
    const [only] = runners;
    if (runners.length === 1 && only !== undefined) {
      return { ok: true, runner: only };
    }
    return {
      ok: false,
      reason:
        runners.length === 0
          ? "no runner runs on this bot: only a runner (teleclaude) spawns sessions"
          : `more than one runner runs (${runners.map((runner) => runner.name).join(", ")}); send /spawn in the topic of the session whose runner should start it`,
    };
  }

  /** The owner's own work: /spawn and the spawn form are theirs only. */
  #ownerWork(): WorkAttribution {
    return { kind: "person", id: this.#options.ownerChatId, access: "owner" };
  }

  /** Who a connection is, for the channel's peers: its proven user and host, and owner or not. */
  #peerFacts(connection: ConnectionId): { user: string; host: string; owner: boolean } {
    const principal = this.#principalOf(connection);
    if (principal.kind === "shared") {
      return {
        user: principal.user,
        host: principal.host ?? this.#ownHost(),
        owner: this.#isTrusted(principal),
      };
    }
    return { user: this.#ownUser() ?? "", host: this.#ownHost(), owner: true };
  }

  /**
   * The runner a session's meter is put down to (docs/metering.md#where-it-goes), as the
   * switchboard knows it: a sandbox session's by its runner's claim (`sandbox:<profile>`, with
   * `:<creator>` for a claim of one creator's sessions); a runner session's by its runner's link,
   * as the channel names the runner (the identity of the runner's own session, else of the link
   * that speaks for it). None: no runner claims or links the session now.
   */
  #meterRunner(sessionId: string): { runner?: string } {
    const sandbox = this.#sandboxSessions.get(sessionId);
    if (sandbox !== undefined) {
      for (const claim of this.#sandboxRunners.values()) {
        if (
          claim.profile === sandbox.profile &&
          (claim.creator === undefined || claim.creator === sandbox.creator)
        ) {
          return { runner: sandboxHeldKey(claim.profile, claim.creator) };
        }
      }
      return {};
    }
    if (!this.#runners.has(sessionId)) {
      return {};
    }
    const links = this.#channelLinks();
    const own = links.find((link) => link.hosted === sessionId);
    // Named by a session's link as before; a runner's own link only when none of its sessions is linked.
    const speaks =
      peerLinks(links.filter((link) => link.bare !== true)).find((link) =>
        own?.instance === undefined ? link.hosted === sessionId : link.instance === own.instance,
      ) ?? (own?.bare === true ? own : undefined);
    return speaks === undefined ? {} : { runner: speaks.identity ?? speaks.hosted };
  }

  /** The runners' links, in the order they linked, for the channel. */
  #channelLinks(): ChannelLink[] {
    return [...this.#runners].map(([hosted, runner]) => ({
      connection: runner.connection,
      hosted,
      ...(this.#identities.get(hosted)?.id !== undefined && {
        identity: this.#identities.get(hosted)?.id as string,
      }),
      name: runner.name,
      ...this.#peerFacts(runner.connection),
      extensions: runner.extensions ?? [],
      ...(runner.busy !== undefined && {
        instance: runner.busy.instance,
        own: runner.bare !== true && runner.busy.runner === runner.name,
      }),
      ...(runner.bare === true && { bare: true }),
    }));
  }

  /**
   * The channel to extensions' runner parts (docs/design/runner-extensions.md):
   * what the extension host hands its switchboard parts as `runners`.
   */
  get partChannel(): RunnerChannel {
    return this.#channel;
  }

  /**
   * An envoy account's link as the switchboard knows it (docs/design/user-login.md): up or not,
   * its last state, and the Telegram user it is logged in as (only ever the owner); none: no
   * envoy ever linked it.
   */
  envoyLink(
    account: string,
  ): { linked: boolean; state?: AccountState; userId?: number } | undefined {
    const link = this.#envoys.get(account);
    if (link === undefined) {
      return undefined;
    }
    const linked = link.connection !== undefined && this.#connections.has(link.connection);
    return {
      linked,
      ...(link.state !== undefined && { state: link.state }),
      ...(link.userId !== undefined && { userId: link.userId }),
    };
  }

  /**
   * Pushes an event to an account's envoy link (the owner's login and logout from the bot);
   * false when it isn't linked. An answer in it is a secret: written to the link, nowhere else.
   */
  sendEnvoy(account: string, event: EnvoyLinkEvent): boolean {
    const connection = this.#envoys.get(account)?.connection;
    if (connection === undefined || !this.#connections.has(connection)) {
      return false;
    }
    this.#write(connection, { type: "event", event });
    return true;
  }

  /** The spawn form's queries to runners (docs/design/runner-extensions.md#the-choices-exchange). */
  get spawnQueries(): SpawnQueries {
    return this.#queries;
  }

  /**
   * The runners a spawn query can go to, once per runner process (its own
   * session's link when linked), in the order they linked.
   */
  spawnQueryLinks(): QueryLink[] {
    const links = this.#channelLinks();
    return peerLinks(links).map((link) => ({
      connection: link.connection,
      hosted: link.hosted,
      ...(link.identity !== undefined && { identity: link.identity }),
      name: link.name,
      host: link.host,
      user: link.user,
      ...(this.#runners.get(link.hosted)?.spawnProtocol !== undefined && {
        spawnProtocol: this.#runners.get(link.hosted)?.spawnProtocol as number,
      }),
    }));
  }

  /**
   * The runners the spawn form offers (docs/design/runner-extensions.md), once
   * per runner process, in the order they linked, with what each told the
   * switchboard; and the one `here` names: the runner of the session whose
   * topic the owner asked in. `refusal` says why `here` has none.
   */
  spawnFormRunners(here: { identity: string; threadId: number } | undefined): {
    runners: FormRunnerLink[];
    here?: string;
    refusal?: string;
  } {
    const links = this.#channelLinks();
    const runners = this.spawnQueryLinks().map((link): FormRunnerLink => {
      const runner = this.#runners.get(link.hosted);
      const channel = links.find((candidate) => candidate.hosted === link.hosted);
      return {
        ...link,
        owner: channel?.owner ?? true,
        ...(runner?.spawnDefault !== undefined && { spawnDefault: runner.spawnDefault }),
        ...(runner?.models !== undefined && { models: runner.models }),
        sessions: runner?.busy?.folders.map((folder) => folder.name) ?? [runner?.name ?? link.name],
        extensions: (runner?.extensions ?? []).map((part) => part.name),
      };
    });
    if (here === undefined) {
      return { runners };
    }
    const chosen = this.#ownerSpawnRunner(here);
    if (!chosen.ok) {
      return { runners, refusal: chosen.reason };
    }
    // A spawned session's topic: its runner process speaks through its own session's link.
    const instance = links.find((link) => link.hosted === chosen.runner.hosted)?.instance;
    const peer =
      runners.find((runner) => runner.hosted === chosen.runner.hosted) ??
      runners.find(
        (runner) =>
          instance !== undefined &&
          links.find((link) => link.hosted === runner.hosted)?.instance === instance,
      );
    return peer === undefined
      ? { runners, refusal: "this session's runner is not attached" }
      : { runners, here: linkKey(peer) };
  }

  /**
   * The owner's spawn from the form: carried to the runner it names (by
   * identity, else its link's session) and waited for.
   */
  async spawnForOwnerOn(
    runner: string,
    spec: SpawnSpec,
  ): Promise<{ ok: true; spawn: SpawnResult } | { ok: false; reason: string; gone?: true }> {
    const chosen = this.#spawnRunners(true).find(
      (candidate) => candidate.identity === runner || candidate.hosted === runner,
    );
    if (chosen === undefined) {
      return { ok: false, reason: "that runner is not attached any more", gone: true };
    }
    return this.#carrySpawn(chosen, spec, "the owner", this.#ownerWork());
  }

  /**
   * The owner's control of one of a runner's sessions (docs/design/spawning.md#the-owners-control),
   * carried to the runner `runner` names (linkKey) and waited for. A spawn it ended is dropped
   * here too: whom it was for (`spawn_work`), and its topic, which is closed.
   */
  async controlSessionOn(runner: string, control: SpawnControl): Promise<SpawnControlAnswer> {
    const link = this.spawnQueryLinks().find((candidate) => linkKey(candidate) === runner);
    if (link === undefined) {
      return { ok: false, reason: "that runner is not attached any more" };
    }
    let answer: SpawnControlAnswer;
    try {
      answer = await this.#queries.control(link, control);
    } catch (error) {
      return { ok: false, reason: (error as Error).message.slice(0, 200) };
    }
    if (answer.ended !== undefined) {
      const threadId = this.#spawnTopic(answer.ended);
      this.#forgetSpawnWork([answer.ended]);
      if (threadId !== undefined) {
        await this.#closeTopic(threadId, `ended spawn ${control.name}`);
      }
    }
    return answer;
  }

  /**
   * The owner's-chat topic of one of a runner's sessions (by its name), for the `/sessions`
   * dialogue's link to it: a link of the same runner process (`runner`: linkKey) under that name.
   */
  sessionTopicOn(runner: string, name: string): number | undefined {
    const links = this.#channelLinks();
    const chosen = links.find((link) => (link.identity ?? link.hosted) === runner);
    if (chosen === undefined) {
      return undefined;
    }
    const match = links.find(
      (link) =>
        link.name === name &&
        (link.hosted === chosen.hosted ||
          (chosen.instance !== undefined && link.instance === chosen.instance)),
    );
    if (match === undefined) {
      return undefined;
    }
    return (
      this.#runners.get(match.hosted)?.threadId ??
      (match.identity === undefined
        ? undefined
        : this.#options.sessionTopics?.known(match.identity))
    );
  }

  /** The owner's-chat topic of the session a spawn id started, if it attached and has one. */
  #spawnTopic(spawnId: string): number | undefined {
    let identity: string | undefined;
    try {
      identity = this.#options.sessions?.spawnWork?.(spawnId)?.identity;
    } catch (error) {
      this.#log(`reading whom a spawn is for failed: ${(error as Error).message}`);
    }
    identity ??= this.#spawnWork.get(spawnId)?.identity;
    if (identity === undefined) {
      return undefined;
    }
    return (
      this.#options.sessionTopics?.known(identity) ??
      this.#spawnRunners().find((runner) => runner.identity === identity)?.threadId
    );
  }

  /**
   * Closes a topic of the owner's chat no session talks in any more: an ended spawn's, or the
   * one a runner was moved out of (`what` names it in the log). A failure is logged, nothing more.
   */
  async #closeTopic(threadId: number, what: string): Promise<void> {
    const close = this.#options.closeRunnerTopic;
    if (close === undefined) {
      return;
    }
    try {
      await close(threadId);
      this.#log(`closed the topic of ${what}`);
    } catch (error) {
      this.#log(`closing the topic of ${what} failed: ${(error as Error).message}`);
    }
  }

  /** This host's name: runners on it are on "this machine" in the spawn form. */
  get spawnHost(): string {
    return this.#ownHost();
  }

  /** The roles the bot defines, with the attached sessions that hold each: for the spawn form. */
  spawnRoles(): { name: string; holders: string[] }[] {
    const attached = this.attachedSessions();
    return [...this.#rolesConfig.defined.keys()].map((role) => ({
      name: role,
      holders: attached.filter((session) => session.roles.includes(role)).map((s) => s.name),
    }));
  }

  /** The runner sessions, with their runners and identities: where a spawn can go. */
  #spawnRunners(withOwnLinks = false): SpawnRunner[] {
    // A runner's own link counts only while none of its sessions is linked, unless asked for
    // (a form that picked it by its key): a runner is counted once.
    const sessions = new Set<string>();
    for (const runner of this.#runners.values()) {
      if (runner.bare !== true && runner.busy !== undefined) {
        sessions.add(runner.busy.instance);
      }
    }
    return [...this.#runners]
      .filter(
        ([, runner]) =>
          withOwnLinks ||
          runner.bare !== true ||
          runner.busy === undefined ||
          !sessions.has(runner.busy.instance),
      )
      .map(([hosted, runner]) => ({
        hosted,
        ...runner,
        identity: this.#identities.get(hosted)?.id,
      }));
  }

  /**
   * Carries a spawn to the runner chosen for it and waits for its answer. A
   * spawn is the owner's act (docs/design/spawning.md), whether they asked
   * with /spawn or a session asked for them: `via` only names who carried it,
   * for the log. `attribution` is whom the spawned session's work is for.
   */
  async #carrySpawn(
    target: {
      connection: ConnectionId;
      name: string;
      spawnProtocol?: number;
      extensions?: readonly RunnerExtensionInfo[];
    },
    spec: SpawnSpec,
    via: string,
    attribution: WorkAttribution,
  ): Promise<{ ok: true; spawn: SpawnResult } | { ok: false; reason: string }> {
    // An older runner's parser drops a model and refuses an extension's folder: neither goes to it.
    if (needsSpawnProtocol(spec) && (target.spawnProtocol ?? 1) < SPAWN_EXTENDED_PROTOCOL) {
      return {
        ok: false,
        reason: `${target.name}'s runner is older and takes no ${spec.folder.kind === "extension" ? "extension's folder" : "model"} in a spawn; update teleclaude there`,
      };
    }
    if (spec.resume !== undefined && (target.spawnProtocol ?? 1) < SPAWN_RESUME_PROTOCOL) {
      return {
        ok: false,
        reason: `${target.name}'s runner is older and can't continue a conversation; update teleclaude there`,
      };
    }
    const folder = spec.folder;
    if (
      folder.kind === "extension" &&
      !(target.extensions ?? []).some((part) => part.name === folder.extension)
    ) {
      return {
        ok: false,
        reason: `${target.name}'s runner has no ${folder.extension} extension (extensions.${folder.extension} in its runner config)`,
      };
    }
    // Trust gating goes here later (#258; the owner's decision on #266): which spawns go
    // through which runner, and where. Nothing is gated yet: the owner asks, or an attached
    // session asks for them (other OS users' sessions too: share.users and share.trusted are
    // the only gates). The runner runs as its own user and makes folders under its own
    // root; the switchboard writes nothing into anyone's folders.
    const waitMs =
      this.#options.spawnAnswerMs ??
      (folder.kind === "extension" ? SPAWN_EXTENSION_ANSWER_MS : SPAWN_ANSWER_MS);
    const spawnId = `s${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    // The spawn's own id, the key to whom it is for: recorded before the runner can start it.
    const workId = `w${randomUUID().replaceAll("-", "")}`;
    this.#noteSpawnWork(workId, attribution);
    const answer = await new Promise<{
      started?: Omit<SpawnResult, "runner">;
      error?: string;
      refused?: true;
    }>((resolve) => {
      const timer = setTimeout(() => {
        if (this.#spawnRequests.delete(spawnId)) {
          resolve({
            error: `no answer from ${target.name}'s runner within ${Math.ceil(waitMs / 1000)} s`,
          });
        }
      }, waitMs);
      timer.unref();
      this.#spawnRequests.set(spawnId, {
        connection: target.connection,
        settle: (result) => {
          clearTimeout(timer);
          this.#spawnRequests.delete(spawnId);
          resolve(result);
        },
      });
      this.#write(target.connection, {
        type: "event",
        event: {
          type: "spawn",
          request: spawnId,
          spec,
          deadline: Date.now() + waitMs,
          spawnId: workId,
          // The span that asked for it (an IPC request's, an update's): the runner's span of
          // the spawn is its child (docs/observability.md#traces).
          ...this.#options.telemetry?.tracer.currentContext(),
        },
      });
    });
    if (answer.started === undefined && answer.refused === true) {
      // The runner started nothing: no session will present its id. (One that didn't answer in
      // time may still start it: its record stays until the runner says it discarded it.)
      this.#forgetSpawnWork([workId]);
    }
    if (answer.started === undefined) {
      return { ok: false, reason: answer.error ?? "the runner started nothing" };
    }
    this.#log(`${via} spawned ${answer.started.name} through ${target.name}'s runner`);
    return { ok: true, spawn: { ...answer.started, runner: target.name } };
  }

  /**
   * A message from one of the bot's sessions to another (#225, step 11). The
   * sender must be attached; the target is named by identity or name. An
   * attached target gets it as an event now; one that is away gets it when it
   * attaches again (held like the owner's messages), unless the sender asked
   * for no hold. A role or a list of sessions multicasts (#multicast); an
   * answer to a multicast goes to its sender only (#multicastAnswer).
   */
  async #sessionSend(
    connection: ConnectionId,
    request: Extract<Request, { type: "session-send" }>,
  ): Promise<void> {
    const { id, sessionId } = request;
    if (!this.#attachments.canSend(sessionId)) {
      this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
      return;
    }
    const fail = (message: string): void =>
      this.#respond(connection, id, "session-send-failed", message);
    if (request.replyTo !== undefined) {
      await this.#multicastAnswer(connection, request, request.replyTo, fail);
      return;
    }
    const to = request.to;
    if (to === undefined) {
      fail("to is required: a session, a role (role:<name>) or a list of sessions");
      return;
    }
    if (typeof to !== "string") {
      await this.#multicast(connection, request, to, fail);
      return;
    }
    if (request.deadline !== undefined) {
      fail("a deadline is for a multicast (a role or a list of sessions), not one session");
      return;
    }
    const found = this.#findPeer(to);
    if (found.kind === "unknown") {
      fail(
        `no session ${JSON.stringify(to)} on this bot; known: ${describeCandidates(found.candidates.filter((c) => c.sessionId !== sessionId))}`,
      );
      return;
    }
    if (found.kind === "ambiguous") {
      fail(
        `more than one session is called ${JSON.stringify(to)}; name it by identity: ${describeCandidates(found.candidates)}`,
      );
      return;
    }
    if (this.#isSelf(sessionId, found.target)) {
      fail("that is this session itself");
      return;
    }
    if (found.kind === "away" && request.hold === false) {
      fail(`${found.target.name} is away, and the message was not to be held`);
      return;
    }
    // Out of usage limits: it could not answer, so the sender is told now
    // instead of waiting for an answer that will not come. Not held either.
    const limit = found.kind === "attached" ? this.#limitOf(found.target.sessionId) : undefined;
    if (limit !== undefined) {
      fail(
        `${found.target.name} is out of usage limits${limit.until === "" ? " (reset time unknown)" : limit.until}; it can't answer. The message was not delivered: try another session, or again later`,
      );
      return;
    }
    const handOff = await this.#handOffFor(connection, request, 1, fail);
    if (handOff === null) {
      return;
    }
    // It answers the target when the target waits for this session's answer: then it
    // doesn't change what the target works on (docs/design/multi-session.md#trust-between-sessions).
    const answers = this.#unanswered.waiting(sessionId, found.target);
    const event: SessionEvent = {
      type: "session-message",
      from: this.#peerSender(sessionId, connection),
      text: request.text,
      sentAt: Date.now(),
      ...handOff,
      ...this.#senderStamp(sessionId),
      ...(answers && { answers: true }),
    };
    const outcome = this.#deliverToPeer(connection, id, found.target, event, request.hold, fail);
    if (outcome === undefined) {
      return;
    }
    const recipient = {
      identity: found.target.identity ?? found.target.sessionId ?? found.target.name,
      name: found.target.name,
    };
    this.#storeSessionMessage(sessionId, request, event, {
      to: [{ ...recipient, ...(outcome.delivered === undefined && { held: true }) }],
      target: { kind: "session", name: found.target.name },
    });
    this.#options.observe?.({
      type: "session-message",
      at: event.sentAt,
      from: this.#observedSession(sessionId),
      to: [recipient],
      text: request.text,
      ...(request.concerns !== undefined && { concerns: request.concerns }),
    });
    // Whatever this session sends the other answers what the other sent it.
    this.#unanswered.answered(sessionId, found.target);
    if (outcome.delivered !== undefined) {
      const self = this.#identities.get(sessionId)?.id;
      this.#unanswered.delivered(outcome.delivered, {
        sender: { sessionId, ...(self !== undefined && { identity: self }) },
        recipient: {
          ...(found.target.identity !== undefined && { identity: found.target.identity }),
          name: found.target.name,
        },
        sentAt: event.sentAt,
        excerpt: excerptOf(event.text),
      });
    }
  }

  /**
   * A session ran out of its usage limits (a `limits` report): the sessions
   * whose messages it had not answered yet are told it can't
   * (`session-message-failed`). Each message is told about once; a sender
   * that is no longer attached is not told.
   */
  #failUnanswered(recipientSessionId: string): void {
    const limit = this.#limitOf(recipientSessionId);
    if (limit === undefined) {
      return;
    }
    for (const message of this.#unanswered.take(recipientSessionId, Date.now())) {
      const sender =
        this.#attachments.attachedSession(message.sender.sessionId) ??
        (message.sender.identity === undefined
          ? undefined
          : this.#attachments
              .attachedAll()
              .find(
                (session) =>
                  this.#identities.get(session.sessionId)?.id === message.sender.identity,
              ));
      if (sender === undefined) {
        this.#log(
          `${message.recipient.name} ran out of usage limits; the sender of an unanswered message is no longer attached`,
        );
        continue;
      }
      this.#write(sender.connection, {
        type: "event",
        event: {
          type: "session-message-failed",
          reason: "out-of-usage",
          to: message.recipient,
          sentAt: message.sentAt,
          excerpt: message.excerpt,
          ...(limit.resetsAt !== undefined && { resetsAt: limit.resetsAt }),
          until: limit.until,
        },
      });
    }
  }

  /**
   * Timers (docs/timers.md): an attached session sets them, lists and
   * cancels its own; the owner's sessions (local, or of a trusted OS user)
   * list and cancel any. A route is checked here (it names a role the bot
   * defines, or a session it knows); a sandbox's, by its policy first.
   */
  /** A one-shot link for the attached session (docs/one-shot-links.md); its use comes back to it. */
  async #oneShotLink(
    connection: ConnectionId,
    request: Extract<Request, { type: "one-shot-link" }>,
  ): Promise<void> {
    const { id, sessionId, link } = request;
    if (!this.#attachments.canSend(sessionId)) {
      this.#respond(connection, id, "not-attached", "only the attached session can do this");
      return;
    }
    const links = this.#options.oneShotLinks;
    if (links === undefined) {
      this.#respond(
        connection,
        id,
        "bad-request",
        "one-shot links need the bot's apps: public-url (and webhooks: listen); see docs/one-shot-links.md",
      );
      return;
    }
    const identity = this.#identities.get(sessionId);
    if (identity === undefined) {
      this.#respond(
        connection,
        id,
        "bad-request",
        "this session has no identity with the bot (its plugin is too old): it can't be told when a link is used",
      );
      return;
    }
    if (link.chatId !== undefined && !this.#options.canSendTo(link.chatId)) {
      this.#respond(
        connection,
        id,
        "chat-not-allowed",
        "only the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
      );
      return;
    }
    try {
      const oneShotLink = await links.mint(link, identity.id);
      this.#write(connection, { type: "response", id, ok: true, oneShotLink });
    } catch (error) {
      this.#respond(connection, id, "send-failed", error as Error);
    }
  }

  /**
   * An event for the session under an identity, by itself (a one-shot link's
   * use): now while attached, else held for it until it comes back.
   */
  deliverToIdentity(event: OneShotLinkEvent, identity: string | undefined): void {
    if (identity === undefined) {
      this.notifyAttached(event);
      return;
    }
    const live = this.#attachedUnder(identity, "");
    if (live !== undefined) {
      this.#write(live.connection, { type: "event", event });
      return;
    }
    this.#hold(identity, { heldEvent: { ...event, held: true } });
  }

  #timer(connection: ConnectionId, request: Extract<Request, { type: "timer" }>): void {
    const { id, sessionId, action } = request;
    const fail = (message: string): void => this.#respond(connection, id, "timer-failed", message);
    const timers = this.#options.timers;
    if (timers === undefined) {
      fail("this switchboard keeps no timers");
      return;
    }
    if (!this.#attachments.canSend(sessionId)) {
      this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
      return;
    }
    const identity = this.#identities.get(sessionId);
    if (identity === undefined) {
      fail("this session has no identity with the bot (its plugin is too old): it keeps no timers");
      return;
    }
    const sandbox = this.#sandboxSessions.get(sessionId);
    const setter: TimerSetter = {
      kind: "session",
      identity: identity.id,
      name: identity.name,
      ...(sandbox !== undefined && {
        sandbox: {
          profile: sandbox.profile,
          ...(sandbox.creator !== undefined && { creator: sandbox.creator }),
        },
      }),
    };
    const own = setterKey(setter);
    const answer = (timer: TimerOutcome): void =>
      this.#write(connection, { type: "response", id, ok: true, timer });
    switch (action.kind) {
      case "set": {
        const route = this.#timerRoute(sessionId, action.spec.route);
        if (typeof route === "string") {
          fail(route);
          return;
        }
        const todo = action.spec.do === undefined ? undefined : this.#timerDo(action.spec.do);
        if (typeof todo === "string") {
          fail(todo);
          return;
        }
        try {
          // Whom the session works for now: the timer's fires work for them
          // (docs/design/model-tools.md#whom-a-call-is-for).
          const set = timers.set(
            setter,
            action.spec,
            route ?? undefined,
            todo,
            undefined,
            this.#work.get(sessionId)?.attribution ?? { kind: "unknown" },
          );
          const view = timerView(set.timer);
          answer({
            summary: `Timer set: ${describeTimer(view)}.${set.replaced === undefined ? "" : ` It replaced the timer of that name (${set.replaced.id}).`}`,
            timer: view,
            ...(set.replaced !== undefined && { replaced: timerView(set.replaced) }),
          });
        } catch (error) {
          if (error instanceof TimerError) {
            fail(error.message);
            return;
          }
          throw error;
        }
        return;
      }
      case "list": {
        if (action.all === true && !this.#ownerLevel(connection)) {
          fail("only the owner's sessions list every timer; this session lists its own");
          return;
        }
        const list = timers.list(action.all === true ? undefined : own).map(timerView);
        answer({
          summary:
            list.length === 0
              ? action.all === true
                ? "No timers on this bot."
                : "This session has no timers."
              : list.map((view) => describeTimer(view, { setter: action.all === true })).join("\n"),
          timers: list,
        });
        return;
      }
      case "cancel": {
        const found =
          action.id !== undefined
            ? timers.get(action.id)
            : timers.named(own, action.name as string);
        const mine = found !== undefined && found.setter === own;
        if (found === undefined || (!mine && !this.#ownerLevel(connection))) {
          fail(
            action.id !== undefined
              ? `this session has no timer ${action.id}`
              : `this session has no timer called ${JSON.stringify(action.name)}`,
          );
          return;
        }
        timers.cancel(found, identity.name);
        const view = timerView(found);
        answer({
          summary: `Cancelled: ${describeTimer(view, { setter: !mine })}.`,
          cancelled: view,
        });
        return;
      }
    }
  }

  /**
   * Where a timer of this session's goes, as it named it: undefined for the
   * session itself, a role the bot defines (or the front desk), or a session
   * it names (attached or away, by identity or name); a string says why not.
   */
  #timerRoute(
    sessionId: string | undefined,
    route: TimerRouteSpec | undefined,
  ): TimerRoute | null | string {
    if (route === undefined || route.kind === "self") {
      return null;
    }
    if (route.kind === "role") {
      if (route.role !== FRONT_DESK_ROLE && this.roleDefinition(route.role) === undefined) {
        return `no role ${route.role} on this bot`;
      }
      return { kind: "role", role: route.role };
    }
    const found = this.#findPeer(route.to);
    if (found.kind === "unknown") {
      return `no session ${JSON.stringify(route.to)} on this bot; known: ${describeCandidates(found.candidates)}`;
    }
    if (found.kind === "ambiguous") {
      return `more than one session is called ${JSON.stringify(route.to)}; name it by identity: ${describeCandidates(found.candidates)}`;
    }
    if (sessionId !== undefined && this.#isSelf(sessionId, found.target)) {
      return null;
    }
    if (found.target.identity === undefined) {
      return `${found.target.name} has no identity with the bot (its plugin is too old): a timer can't be kept for it`;
    }
    return { kind: "session", identity: found.target.identity, name: found.target.name };
  }

  /** Whether a connection's sessions have the owner's rights: local, or a trusted OS user's. */
  #ownerLevel(connection: ConnectionId): boolean {
    const principal = this.#principalOf(connection);
    return (
      principal.kind === "local" || (principal.kind === "shared" && this.#isTrusted(principal))
    );
  }

  /**
   * A timer fired (docs/timers.md): its event goes where its setter routed
   * it, checked again with the setter's rights now (a sandbox's profile, a
   * role the bot still defines); refused, it comes back to the setter, saying
   * why. A session away has it held until it attaches again. An action
   * timer's action is done here instead (#doTimer).
   */
  fireTimer(timer: TimerRecord, fire: TimerFire): TimerFireSkipped | undefined | Promise<void> {
    const { spec } = timer;
    const by = spec.by;
    if (spec.do !== undefined && by.kind === "session") {
      return this.#doTimer(timer, fire, spec.do, by);
    }
    let route = spec.route;
    const refused = route === undefined ? undefined : this.#timerRouteProblem(by, route);
    if (refused !== undefined) {
      this.#log(`timer ${timer.id}: its route is refused now (${refused}); it goes to its setter`);
      route = undefined;
    }
    if (route === undefined && by.kind === "code") {
      // A program's own timer: the program runs again, with no session.
      const run = this.#options.runCodeTimer;
      if (run === undefined) {
        this.#log(`timer ${timer.id}: this switchboard runs no programs; dropped`);
        return undefined;
      }
      return run(timer, fire, refused);
    }
    const event: TimerEvent = {
      ...this.#timerEventOf(timer, fire),
      ...(refused !== undefined && { refused }),
    };
    if (route?.kind === "role") {
      return this.#deliverToRole(event, route.role);
    }
    if (route?.kind === "session") {
      return this.#deliverToIdentity(event, route.identity, true);
    }
    if (by.kind === "session") {
      return this.#deliverToIdentity(event, by.identity, true);
    }
    return undefined;
  }

  /**
   * A program's timers (the command SDK's `tc.timers`;
   * docs/timers.md#timers-in-code): `op` set, list or cancel, its own only.
   * Programs are the owner's code: a route may name any role the bot defines
   * or any session it knows. Throws a TimerError saying why not.
   */
  codeTimer(setter: CodeTimerSetter, args: Record<string, unknown>): TimerOutcome {
    const timers = this.#options.timers;
    if (timers === undefined) {
      throw new TimerError("this switchboard keeps no timers");
    }
    const own = setterKey(setter);
    const label = setter.program === "command" ? `/${setter.name}` : `job ${setter.name}`;
    switch (args.op) {
      case "set": {
        const { spec, data } = parseCodeTimerSpec(args.timer);
        if (setter.card !== undefined) {
          // A card's timer runs the program again for that card
          // (docs/inline.md#timers-on-a-card): once, at its time.
          if (spec.cron !== undefined) {
            throw new TimerError(
              "a timer set from an inline card's run fires once (in or at), not on a cron schedule: set the next one from its run",
            );
          }
          if (spec.route !== undefined) {
            throw new TimerError(
              "a timer set from an inline card's run takes no route: it runs the program again for the card",
            );
          }
        }
        const route = this.#timerRoute(undefined, spec.route);
        if (typeof route === "string") {
          throw new TimerError(route);
        }
        const set = timers.set(setter, spec, route ?? undefined, undefined, data);
        const view = timerView(set.timer);
        return {
          summary: `Timer set: ${describeTimer(view)}.${set.replaced === undefined ? "" : ` It replaced the timer of that name (${set.replaced.id}).`}`,
          timer: view,
          ...(set.replaced !== undefined && { replaced: timerView(set.replaced) }),
        };
      }
      case "list": {
        const list = timers.list(own).map(timerView);
        return {
          summary:
            list.length === 0
              ? `${label} has no timers.`
              : list.map((view) => describeTimer(view)).join("\n"),
          timers: list,
        };
      }
      case "cancel": {
        const action = parseTimerAction({
          kind: "cancel",
          id: args.id,
          name: args.name,
        }) as Extract<TimerAction, { kind: "cancel" }>;
        const found =
          action.id !== undefined
            ? timers.get(action.id)
            : timers.named(own, action.name as string);
        if (found === undefined || found.setter !== own) {
          throw new TimerError(
            args.id !== undefined
              ? `${label} has no timer ${String(args.id)}`
              : `${label} has no timer called ${JSON.stringify(args.name)}`,
          );
        }
        timers.cancel(found, label);
        const view = timerView(found);
        return { summary: `Cancelled: ${describeTimer(view)}.`, cancelled: view };
      }
      default:
        throw new TimerError("op must be set, list or cancel");
    }
  }

  /** A timer's event as it fired, routed nowhere yet. */
  #timerEventOf(timer: TimerRecord, fire: TimerFire): TimerEvent {
    const { spec } = timer;
    return {
      type: "timer",
      id: timer.id,
      ...(timer.name !== undefined && { name: timer.name }),
      ...(spec.note !== undefined && { note: spec.note }),
      setBy: setterRef(spec.by),
      setAt: timer.setAt,
      scheduledFor: fire.scheduledFor,
      firedAt: fire.firedAt,
      ...(fire.late && { late: true }),
      ...("cron" in spec.when && {
        recurring: {
          cron: spec.when.cron,
          ...(spec.when.timezone !== undefined && { timezone: spec.when.timezone }),
          ...(fire.next !== undefined && { next: fire.next }),
        },
      }),
      ...(spec.data !== undefined && { data: spec.data }),
      ...(spec.for !== undefined && { attribution: spec.for }),
    };
  }

  /**
   * An event for the session under an identity: now while attached, else
   * held for it. `once`: a timer's fire, skipped while an earlier fire of the
   * same timer still waits for it (#holdTimerOnce).
   */
  #deliverToIdentity(
    event: TimerEvent,
    identity: string,
    once = false,
  ): TimerFireSkipped | undefined {
    const live = this.#attachedUnder(identity, "");
    if (live !== undefined) {
      this.#write(live.connection, { type: "event", event });
      return undefined;
    }
    if (once) {
      return this.#holdTimerOnce(identity, { ...event, held: true }, `session ${identity} is away`);
    }
    this.#hold(identity, { heldEvent: { ...event, held: true } });
    return undefined;
  }

  /**
   * Holds a timer's event under a key, unless an earlier fire of the same
   * timer is held there still: a timer waits for an away target once, not
   * once per fire. The waiting event then counts this fire as skipped (and
   * takes its next fire time), and the skip is returned, saying why.
   * Waiting is read from the held items themselves, so it survives a
   * restart, follows them where they move, and ends when they are taken.
   */
  #holdTimerOnce(
    key: string,
    event: TimerEvent & { asRole?: string },
    why: string,
  ): TimerFireSkipped | undefined {
    if (this.#amendWaitingTimer(key, event)) {
      return { skipped: `an earlier fire still waits (${why})` };
    }
    this.#hold(key, { heldEvent: event });
    return undefined;
  }

  /** Counts a skipped fire on a timer's event held under a key; whether one was there. */
  #amendWaitingTimer(key: string, event: TimerEvent): boolean {
    const amend = (text: string): string | undefined => {
      let item: unknown;
      try {
        item = JSON.parse(text);
      } catch {
        return undefined;
      }
      if (item === null || typeof item !== "object" || !("heldEvent" in item)) {
        return undefined;
      }
      const waiting = (item as { heldEvent: RoutedEvent }).heldEvent;
      if (waiting.type !== "timer" || waiting.id !== event.id) {
        return undefined;
      }
      const amended: TimerEvent = {
        ...waiting,
        skipped: (waiting.skipped ?? 0) + 1,
        lastSkipped: event.scheduledFor,
        ...(event.recurring !== undefined && { recurring: event.recurring }),
      };
      return JSON.stringify({ ...item, heldEvent: amended });
    };
    const sessions = this.#options.sessions;
    if (sessions?.heldItems !== undefined && sessions.replaceHeld !== undefined) {
      try {
        for (const row of sessions.heldItems(key).reverse()) {
          const amended = amend(row.message);
          if (amended !== undefined && sessions.replaceHeld(row.id, amended)) {
            return true;
          }
        }
      } catch (error) {
        this.#log(
          `reading what is held for ${key} (timer ${event.id}) failed: ${(error as Error).message}`,
        );
      }
    }
    const inMemory = this.#heldInMemory.get(key) ?? [];
    for (let index = inMemory.length - 1; index >= 0; index--) {
      const amended = amend(inMemory[index] as string);
      if (amended !== undefined) {
        inMemory[index] = amended;
        return true;
      }
    }
    return false;
  }

  /**
   * An action timer's action, as its session asks it: allowed with this
   * session's rights (a sandbox's were checked by its policy first, which
   * filled in its chat), its chat filled in (the owner's by default); a
   * string says why not.
   */
  #timerDo(action: TimerDo): TimerDo | string {
    if (action.kind === "close-poll") {
      const polls = this.#options.polls;
      if (polls === undefined) {
        return "this switchboard does not run polls";
      }
      let poll: PollState;
      try {
        poll = polls.results(action.pollId);
      } catch {
        return `no poll ${action.pollId} on this bot`;
      }
      return poll.closedAt === undefined ? action : `poll ${action.pollId} is closed already`;
    }
    const chatId = action.chatId ?? this.#options.ownerChatId;
    const problem = this.#timerChatProblem(action.kind, chatId);
    return problem ?? { ...action, chatId };
  }

  /** Why an action timer may not post (or unpin) in a chat now; undefined when it may. */
  #timerChatProblem(kind: "send" | "unpin", chatId: number): string | undefined {
    if (!this.#options.canSendTo(chatId)) {
      return `the bot may not post in chat ${chatId}: only the owner's chat, chats where an allowed user addressed it, and groups it is in`;
    }
    if (kind === "unpin" && this.#options.unpinMessage === undefined) {
      return "this switchboard can't unpin messages";
    }
    return undefined;
  }

  /**
   * Why an action timer's action is refused now, with its setter's rights
   * now (docs/timers.md#action-timers); undefined when it is not.
   */
  #timerDoProblem(by: SessionTimerSetter, action: TimerDo): string | undefined {
    if (action.kind !== "close-poll") {
      const problem = this.#timerChatProblem(
        action.kind,
        action.chatId ?? this.#options.ownerChatId,
      );
      if (problem !== undefined) {
        return problem;
      }
    }
    if (by.sandbox === undefined) {
      return undefined;
    }
    const config = this.#options.sandboxes;
    const profile = config?.profiles.get(by.sandbox.profile);
    if (config === undefined || profile === undefined) {
      return `sandbox profile ${by.sandbox.profile} is no longer configured`;
    }
    const context = this.#sandboxContext(config, profile, by.sandbox.creator, (pollId) => {
      try {
        return this.#options.sessions?.madeBy?.(`poll:${pollId}`) === by.identity;
      } catch {
        return false;
      }
    });
    const verdict = sandboxTimerDo(action, context);
    return verdict.ok ? undefined : verdict.reason;
  }

  /**
   * An action timer fired: the switchboard does its action, with its
   * setter's rights now. Done, nothing goes to any session (a closed poll
   * still reports to the session that made it); refused or failed, the setter
   * gets the timer's event, saying what was not done and why.
   */
  async #doTimer(
    timer: TimerRecord,
    fire: TimerFire,
    action: TimerDo,
    by: SessionTimerSetter,
  ): Promise<void> {
    let failed = this.#timerDoProblem(by, action);
    if (failed === undefined) {
      try {
        await this.#runTimerDo(action, by.identity);
        this.#log(`timer ${timer.id}: ${describeDo(action)}: done`);
        return;
      } catch (error) {
        failed = (error as Error).message;
      }
    }
    this.#log(`timer ${timer.id}: ${describeDo(action)}: not done (${failed}); its setter is told`);
    this.#deliverToIdentity(
      { ...this.#timerEventOf(timer, fire), do: action, failed },
      by.identity,
    );
  }

  /** Does an action timer's action; throws what went wrong. */
  async #runTimerDo(action: TimerDo, identity: string): Promise<void> {
    switch (action.kind) {
      case "close-poll": {
        const polls = this.#options.polls;
        if (polls === undefined) {
          throw new Error("this switchboard does not run polls");
        }
        await polls.close(action.pollId);
        return;
      }
      case "send": {
        const chatId = action.chatId ?? this.#options.ownerChatId;
        const messageIds = await this.#options.messenger.send(
          chatId,
          action.text,
          action.threadId,
          "switchboard",
          action.silent === true ? { silent: true } : undefined,
        );
        // A reply to it goes to the session that prepared it.
        try {
          this.#options.sessions?.noteMade?.(
            identity,
            messageIds.map((messageId) => createdKey(chatId, messageId)),
          );
        } catch (error) {
          this.#log(`recording a timer's message failed: ${(error as Error).message}`);
        }
        return;
      }
      case "unpin": {
        const unpin = this.#options.unpinMessage;
        if (unpin === undefined) {
          throw new Error("this switchboard can't unpin messages");
        }
        await unpin(action.chatId ?? this.#options.ownerChatId, action.messageId);
        return;
      }
    }
  }

  /** Why a timer's route is refused now, with its setter's rights now; undefined when it is not. */
  #timerRouteProblem(by: TimerSetter, route: TimerRoute): string | undefined {
    if (route.kind === "role" && route.role !== FRONT_DESK_ROLE) {
      if (this.roleDefinition(route.role) === undefined) {
        return `the bot no longer defines role ${route.role}`;
      }
    }
    if (by.kind !== "session" || by.sandbox === undefined) {
      return undefined;
    }
    const profile = this.#options.sandboxes?.profiles.get(by.sandbox.profile);
    if (profile === undefined) {
      return `sandbox profile ${by.sandbox.profile} is no longer configured`;
    }
    return this.#sandboxSendProblem(
      profile,
      routeAsSendTarget(
        route.kind === "role"
          ? { kind: "role", role: route.role }
          : { kind: "session", to: route.identity },
      ),
    );
  }

  /**
   * An event routed to a role (a timer's): to the holder its dispatch picks
   * (every holder for `all`), else kept for the role, by its offline rule;
   * the front desk's, kept for the front desk while none is attached.
   */
  #deliverToRole(event: TimerEvent, role: string): TimerFireSkipped | undefined {
    const target = this.#roleTarget(role, true);
    const decision = decideRoute({
      target,
      roleOffline: (name) => this.#roleOfflineRule(name),
      event: true,
    });
    if (decision.action === "hold") {
      return this.#holdTimerOnce(
        decision.identity,
        { ...event, held: true },
        `role ${role}: session ${decision.identity} is away`,
      );
    }
    if (decision.action === "hold-role") {
      return this.#holdTimerOnce(
        roleHeldKey(decision.role),
        { ...event, held: true, asRole: decision.role },
        `role ${decision.role} has no holder attached`,
      );
    }
    if (decision.session === undefined && this.#attachments.attached === undefined) {
      return this.#holdTimerOnce(
        FRONT_DESK_KEPT,
        { ...event, held: true },
        "no front desk is attached",
      );
    }
    this.#sendRoutedEvent(event, decision);
    return undefined;
  }

  /** The session `to` names among the attached ones and those away (see resolvePeer). */
  #findPeer(to: string): PeerTarget {
    const live = this.#peerCandidates();
    const liveIdentities = new Set(live.flatMap((session) => session.identity ?? []));
    const away = [...this.#ownTopics.entries()]
      .filter(([identity]) => !liveIdentities.has(identity))
      .map(([identity, topic]) => ({ identity, name: this.#identityName(identity) ?? topic.name }));
    return resolvePeer(to, live, away, (identity) => this.#identityName(identity));
  }

  /** The attached sessions as peers: their identity, name and harness session. */
  #peerCandidates(): { identity?: string; name: string; sessionId: string }[] {
    return this.#attachments.attachedAll().map((session) => {
      const known = this.#identities.get(session.sessionId);
      return {
        ...(known !== undefined && { identity: known.id }),
        name: known?.name ?? session.label,
        sessionId: session.sessionId,
      };
    });
  }

  /** Whether a peer is the asking session itself (the same harness session or identity). */
  #isSelf(sessionId: string, peer: { sessionId?: string; identity?: string }): boolean {
    const self = this.#identities.get(sessionId);
    return (
      (peer.sessionId !== undefined && peer.sessionId === sessionId) ||
      (peer.identity !== undefined && peer.identity === self?.id)
    );
  }

  /** Whether a session's plugin receives the files a session-message hands over. */
  #takesFiles(sessionId: string): boolean {
    return this.#features.get(sessionId)?.has("hand-offs") === true;
  }

  /**
   * A session-message as a session gets it: as it is, or, when it hands over
   * files and the session's plugin can't receive them (it reports no
   * `hand-offs`), without them, with a note in its text that files were sent
   * (the only part such a plugin shows). Its share of the hand-off is let go.
   * `withheld`: the files' names, when they were left out.
   */
  #filesFor(
    sessionId: string,
    event: Extract<SessionEvent, { type: "session-message" }>,
  ): { event: Extract<SessionEvent, { type: "session-message" }>; withheld?: string[] } {
    if (event.handOff === undefined || this.#takesFiles(sessionId)) {
      return { event };
    }
    const { handOff, files, ...rest } = event;
    const names = (files ?? []).map((file) => file.name);
    const by = this.#identities.get(sessionId)?.id ?? sessionId;
    this.#handOffs.release(handOff, by).catch((error: unknown) => {
      this.#log(`letting go of hand-off ${handOff} failed: ${(error as Error).message}`);
    });
    this.#log(
      `session ${sessionId} got a message without its ${names.length} file(s): its plugin reports no hand-offs`,
    );
    return {
      event: { ...rest, text: `${event.text}${filesNote(names)}` },
      withheld: names,
    };
  }

  /**
   * A held session-message reached a session that can't receive its files
   * (#filesFor): its sender, when attached, is told so
   * (`session-files-not-received`).
   */
  #tellFilesNotReceived(
    event: Extract<SessionEvent, { type: "session-message" }>,
    session: Registration,
    files: string[],
  ): void {
    const identity = this.#identities.get(session.sessionId)?.id;
    const to = {
      ...(identity !== undefined && { identity }),
      name: this.#sessionName(session.sessionId, session),
    };
    const senderIdentity = event.from.identity;
    const sender =
      senderIdentity === undefined
        ? undefined
        : this.#attachments
            .attachedAll()
            .find((attached) => this.#identities.get(attached.sessionId)?.id === senderIdentity);
    if (sender === undefined) {
      this.#log(
        `${to.name} got a held message without its files; its sender is not attached to be told`,
      );
      return;
    }
    this.#write(sender.connection, {
      type: "event",
      event: {
        type: "session-files-not-received",
        to,
        reason: FILES_TOO_OLD_REASON,
        files,
        sentAt: event.sentAt,
        excerpt: excerptOf(event.text),
      },
    });
  }

  /**
   * Copies a session-send's files into a hand-off for `recipients` sessions:
   * the hand-off's id and files to put on the event, nothing without files,
   * or null when it failed (the sender was told).
   */
  async #handOffFor(
    connection: ConnectionId,
    request: Extract<Request, { type: "session-send" }>,
    recipients: number,
    fail: (message: string) => void,
  ): Promise<{ handOff?: string; files?: HandOffFile[] } | null> {
    if (request.files === undefined) {
      return {};
    }
    try {
      // Copied now: the sender may change or delete its files once this returns.
      const sources: HandOffSource[] = request.files.map((file) => {
        if ("upload" in file) {
          return this.#transfers.uploadedFile(connection, file.upload);
        }
        return { file: file.path, name: path.basename(file.path) };
      });
      const made = await this.#handOffs.create(sources, recipients);
      return { handOff: made.id, files: made.files };
    } catch (error) {
      fail(`the files were not handed over: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * Gives one session a session-message: an attached one now, one that is
   * away when it attaches again (unless `hold` is false); answers the sender.
   * Returns the attached session it was delivered to (`delivered`), nothing
   * there when it was held, or undefined when it failed (the sender was told).
   */
  #deliverToPeer(
    connection: ConnectionId,
    id: number,
    target: { identity?: string; name: string; sessionId?: string },
    event: Extract<SessionEvent, { type: "session-message" }>,
    hold: boolean | undefined,
    fail: (message: string) => void,
    replyTo?: string,
  ): { delivered?: string } | undefined {
    const to = {
      ...(target.identity !== undefined && { identity: target.identity }),
      name: target.name,
    };
    const live =
      (target.sessionId === undefined
        ? undefined
        : this.#attachments.attachedSession(target.sessionId)) ??
      (target.identity === undefined
        ? undefined
        : this.#attachments
            .attachedAll()
            .find((session) => this.#identities.get(session.sessionId)?.id === target.identity));
    if (live !== undefined) {
      const given = this.#filesFor(live.sessionId, event);
      this.#write(live.connection, { type: "event", event: given.event });
      const filesNotReceived: FilesNotReceived | undefined =
        given.withheld === undefined ? undefined : { to, reason: FILES_TOO_OLD_REASON };
      this.#write(connection, {
        type: "response",
        id,
        ok: true,
        sessionSend: {
          status: "delivered",
          to,
          ...(replyTo !== undefined && { replyTo }),
          ...(filesNotReceived !== undefined && { filesNotReceived }),
        },
      });
      return { delivered: live.sessionId };
    }
    const identity = target.identity;
    if (identity === undefined) {
      fail(`${target.name} is no longer attached`);
      return undefined;
    }
    if (hold === false) {
      fail(`${target.name} is away, and the message was not to be held`);
      return undefined;
    }
    this.#hold(identity, { heldEvent: { ...event, held: true } });
    this.#write(connection, {
      type: "response",
      id,
      ok: true,
      sessionSend: { status: "held", to, ...(replyTo !== undefined && { replyTo }) },
    });
    return {};
  }

  /**
   * A multicast (docs/design/fan-out.md, step 3): one message to a role's
   * holders, or to a list of sessions, the sender excluded. The recipients are
   * chosen as a fan-out's are: attached sessions within their usage limits get
   * it; away and out-of-usage ones are skipped, never held (a multicast is
   * about now). One hand-off carries its files to every recipient. The sender
   * gets the recipients line; each recipient the multicast's id, which its
   * answer names, what it was sent to and who else got it.
   */
  async #multicast(
    connection: ConnectionId,
    request: Extract<Request, { type: "session-send" }>,
    to: { roles: string[] } | { sessions: string[] },
    fail: (message: string) => void,
  ): Promise<void> {
    const { id, sessionId } = request;
    const defined = [...this.#rolesConfig.defined.keys()];
    const candidates: FanOutCandidate[] = [];
    const candidate = (session: Registration): FanOutCandidate => {
      const limit = this.#limitOf(session.sessionId);
      return {
        sessionId: session.sessionId,
        name: this.#sessionName(session.sessionId, session),
        roles: this.#heldBy(session.sessionId),
        attached: true,
        headroom: limit === undefined,
        ...(limit !== undefined && { until: limit.until }),
      };
    };
    /** The identity each candidate is held under, by its candidate session id. */
    const identities = new Map<string, string>();
    let target: string;
    if ("roles" in to) {
      target = roleTargetLabel(to.roles);
      const live = new Set<string>();
      for (const session of this.#attachments.attachedAll()) {
        const identity = this.#identities.get(session.sessionId)?.id;
        if (identity !== undefined) {
          live.add(identity);
          identities.set(session.sessionId, identity);
        }
        if (!this.#isSelf(sessionId, { sessionId: session.sessionId })) {
          candidates.push(candidate(session));
        }
      }
      // Sessions with their own topic that are away: their stored roles say
      // whether the role is theirs (the message is held for them).
      for (const [identity, topic] of this.#ownTopics) {
        if (live.has(identity) || this.#isSelf(sessionId, { identity })) {
          continue;
        }
        const away = `identity:${identity}`;
        identities.set(away, identity);
        candidates.push({
          sessionId: away,
          name: this.#identityName(identity) ?? topic.name,
          roles: effectiveRoles(this.#storedRoles(identity)?.roles, this.#rolesConfig),
          attached: false,
          headroom: true,
        });
      }
    } else {
      const names: string[] = [];
      for (const wanted of to.sessions) {
        const found = this.#findPeer(wanted);
        if (found.kind === "unknown") {
          fail(
            `no session ${JSON.stringify(wanted)} on this bot; known: ${describeCandidates(found.candidates.filter((c) => c.sessionId !== sessionId))}`,
          );
          return;
        }
        if (found.kind === "ambiguous") {
          fail(
            `more than one session is called ${JSON.stringify(wanted)}; name it by identity: ${describeCandidates(found.candidates)}`,
          );
          return;
        }
        names.push(found.target.name);
        if (this.#isSelf(sessionId, found.target)) {
          continue;
        }
        const live =
          found.kind === "attached"
            ? this.#attachments.attachedSession(found.target.sessionId)
            : undefined;
        const identity = found.target.identity;
        if (identity !== undefined) {
          identities.set(live !== undefined ? live.sessionId : `identity:${identity}`, identity);
        }
        candidates.push(
          live !== undefined
            ? candidate(live)
            : {
                sessionId: `identity:${found.target.identity ?? found.target.name}`,
                name: found.target.name,
                roles: [],
                attached: false,
                headroom: true,
              },
        );
      }
      target = names.join(", ");
    }
    const chosen = fanOutRecipients(
      "roles" in to ? { kind: "roles", roles: to.roles } : { kind: "all" },
      candidates,
      defined,
    );
    if (chosen.unknownRoles.length > 0) {
      fail(recipientsLine(chosen, defined));
      return;
    }
    // Away and out-of-usage recipients: the message is held for them, as a
    // direct session_send holds it, unless `hold` is false (then skipped).
    // One without an identity cannot be held: it is skipped.
    const hold = request.hold !== false;
    const heldFor: { candidate: FanOutCandidate; identity: string; skip: FanOutSkip }[] = [];
    const skipped: FanOutSkip[] = [];
    chosen.skipped.forEach((skip, index) => {
      const unavailable = chosen.unavailable[index];
      const identity =
        unavailable === undefined ? undefined : identities.get(unavailable.sessionId);
      if (hold && unavailable !== undefined && identity !== undefined) {
        heldFor.push({ candidate: unavailable, identity, skip });
      } else {
        skipped.push(skip);
      }
    });
    const multicastId = newMulticastId();
    const sent = chosen.recipients.map((recipient) => recipient.name);
    // Recipients whose plugin can't receive files get the text only (#filesFor).
    const noFiles =
      request.files === undefined
        ? []
        : chosen.recipients
            .filter((recipient) => !this.#takesFiles(recipient.sessionId))
            .map((recipient) => `${recipient.name} (${FILES_TOO_OLD_REASON})`);
    const result = {
      id: multicastId,
      target,
      recipients: sent,
      ...(heldFor.length > 0 && { held: heldFor.map((held) => skipText(held.skip)) }),
      skipped: skipped.map(skipText),
      line:
        multicastLine(
          sent,
          heldFor.map((held) => held.skip),
          skipped,
        ) + (noFiles.length === 0 ? "" : ` Got the text without the files: ${noFiles.join("; ")}.`),
      ...(noFiles.length > 0 && { filesNotReceived: noFiles }),
    };
    const reached = chosen.recipients.length + heldFor.length;
    if (reached === 0) {
      this.#log(`multicast (${target}): no recipient`);
      this.#write(connection, {
        type: "response",
        id,
        ok: true,
        sessionSend: { status: "multicast", multicast: result },
      });
      return;
    }
    // One hand-off for all of them: kept until each (the held ones too) has
    // fetched every file, or it expires.
    const handOff = await this.#handOffFor(connection, request, reached, fail);
    if (handOff === null) {
      return;
    }
    const received = new Set<string>();
    for (const recipient of chosen.recipients) {
      received.add(recipient.sessionId);
      const identity = this.#identities.get(recipient.sessionId)?.id;
      if (identity !== undefined) {
        received.add(identity);
      }
    }
    for (const held of heldFor) {
      received.add(held.identity);
      if (held.candidate.attached) {
        received.add(held.candidate.sessionId);
      }
    }
    const sender = this.#peerSender(sessionId, connection);
    this.#multicasts.add({
      id: multicastId,
      from: {
        sessionId,
        ...(sender.identity !== undefined && { identity: sender.identity }),
        name: sender.name,
      },
      recipients: received,
      target,
      ...("roles" in to && { roles: to.roles }),
    });
    const reachedNow = chosen.recipients.map((recipient) =>
      this.#observedSession(recipient.sessionId),
    );
    const heldParties = heldFor.map((held) => ({
      identity: held.identity,
      name: held.candidate.name,
    }));
    const multicastAt = Date.now();
    this.#storeSessionMessage(
      sessionId,
      request,
      { sentAt: multicastAt, ...handOff },
      {
        to: [
          ...reachedNow.map((party) => ({
            identity: party.identity,
            name: party.name ?? party.identity,
          })),
          ...heldParties.map((party) => ({ ...party, held: true })),
        ],
        target:
          "roles" in to
            ? { kind: "roles", roles: [...to.roles] }
            : { kind: "sessions", names: target.split(", ") },
        multicast: multicastId,
      },
    );
    this.#options.observe?.({
      type: "session-message",
      at: multicastAt,
      from: this.#observedSession(sessionId),
      to: [...reachedNow, ...heldParties],
      ...("roles" in to && { roles: [...to.roles] }),
      text: request.text,
      ...(request.concerns !== undefined && { concerns: request.concerns }),
    });
    const role = "roles" in to ? namedRole(to.roles) : undefined;
    // One role named whose answers are collected, and someone to answer now:
    // the sender gets one combined answer. Those it is held for count as
    // skipped (an answer of theirs still counts while the others are awaited).
    const collect = role !== undefined && this.#collects(role) && chosen.recipients.length > 0;
    // Under the one policy its holders claim it, and the holder of the claim
    // answers (those it is held for may claim it when it reaches them).
    const one = role !== undefined && this.#answersOne(role);
    if (one && role !== undefined) {
      this.#startClaim(multicastId, role, [
        ...chosen.recipients.map((recipient) => this.#collectRecipient(recipient.sessionId)),
        ...heldFor.map((held) => ({
          sessionId: held.candidate.sessionId,
          identity: held.identity,
          name: held.candidate.name,
        })),
      ]);
      result.line += ` The ${role} role answers with one holder: the one that claims it answers you.`;
    }
    const sentAt = Date.now();
    // When the answers are due: the sender's deadline, or five minutes for a
    // collected multicast (then its collection is finished).
    const deadlineMs = request.deadline ?? (collect ? DEFAULT_COLLECT_DEADLINE_MS : undefined);
    const deadline = deadlineMs === undefined ? undefined : sentAt + deadlineMs;
    if (deadline !== undefined) {
      Object.assign(result, { deadline });
      result.line += ` Answers are due by ${clockText(deadline, sentAt, this.#options.timeZone)}.`;
    }
    if (collect) {
      this.#startMulticastCollection(
        multicastId,
        role,
        [
          ...chosen.recipients.map((recipient) => this.#collectRecipient(recipient.sessionId)),
          ...heldFor.map((held) => ({
            sessionId: held.candidate.sessionId,
            identity: held.identity,
            name: held.candidate.name,
          })),
        ],
        heldFor.map((held) => ({
          sessionId: held.candidate.sessionId,
          reason: held.skip.reason === "away" ? "away" : "out of usage",
        })),
        {
          sessionId,
          ...(sender.identity !== undefined && { identity: sender.identity }),
          name: sender.name,
        },
        deadline,
      );
      result.line += ` The ${role} role collects its answers: you get them as one message${deadline === undefined ? "" : ", at the deadline at the latest"}.`;
    }
    const stamp = this.#senderStamp(sessionId);
    const eventFor = (
      recipient: FanOutCandidate,
    ): Extract<SessionEvent, { type: "session-message" }> => ({
      type: "session-message",
      from: sender,
      text: request.text,
      sentAt,
      ...handOff,
      ...stamp,
      multicast: {
        id: multicastId,
        target,
        recipients: result.recipients,
        ...(result.held !== undefined && { held: result.held }),
        skipped: result.skipped,
        ...(collect && { response: "collect" as const }),
        ...(one && role !== undefined && this.#oneDelivery(role)),
      },
      ...(role !== undefined && recipient.roles.includes(role) && { role }),
      ...(deadline !== undefined && { deadline }),
    });
    for (const recipient of chosen.recipients) {
      const session = this.#attachments.attachedSession(recipient.sessionId);
      if (session === undefined) {
        continue;
      }
      this.#write(session.connection, {
        type: "event",
        event: this.#filesFor(recipient.sessionId, eventFor(recipient)).event,
      });
      // Reaching a session answers what it had sent this one.
      const answerer = this.#identities.get(recipient.sessionId)?.id;
      this.#unanswered.answered(sessionId, {
        sessionId: recipient.sessionId,
        ...(answerer !== undefined && { identity: answerer }),
      });
    }
    for (const held of heldFor) {
      this.#hold(held.identity, { heldEvent: { ...eventFor(held.candidate), held: true } });
      if (held.candidate.attached) {
        // Attached but out of usage: it gets the message once it has usage again.
        this.#heldUntilHeadroom.add(held.identity);
      }
    }
    this.#log(
      `multicast ${multicastId} (${target}): ${chosen.recipients.length} recipient(s), held for ${heldFor.length}`,
    );
    this.#write(connection, {
      type: "response",
      id,
      ok: true,
      sessionSend: { status: "multicast", multicast: result },
    });
  }

  /**
   * An answer to a multicast (the loop guard): it goes to the multicast's
   * sender only, whatever `to` says, and is never fanned out again. Only a
   * session the multicast went to answers it.
   */
  async #multicastAnswer(
    connection: ConnectionId,
    request: Extract<Request, { type: "session-send" }>,
    replyTo: string,
    fail: (message: string) => void,
  ): Promise<void> {
    const { id, sessionId } = request;
    const record = this.#multicasts.get(replyTo);
    if (record === undefined) {
      fail(
        `no multicast ${replyTo} is known (they are kept for a week, and a switchboard restart forgets them); send to its sender by name`,
      );
      return;
    }
    const self = this.#identities.get(sessionId)?.id;
    if (!record.recipients.has(sessionId) && (self === undefined || !record.recipients.has(self))) {
      fail(`multicast ${replyTo} was not sent to this session`);
      return;
    }
    // Under the one policy only the holder of the claim answers.
    const refusal = this.#claimRefusal(replyTo, sessionId);
    if (refusal !== undefined) {
      fail(refusal);
      return;
    }
    // An answer to the multicast's sender answers what that sender sent this session too.
    this.#unanswered.answered(sessionId, record.from);
    const collecting = this.#multicastCollections.get(replyTo);
    let copied: { handOff?: string; files?: HandOffFile[] } | null | undefined;
    if (
      collecting !== undefined &&
      !collecting.finished &&
      collecting.collection.recipientOf(sessionId, self) !== undefined
    ) {
      // Kept for the sender's one combined answer (an empty one is a pass).
      // Its files are copied now, and go with the combined answer.
      if (request.files !== undefined) {
        copied = await this.#handOffFor(connection, request, 1, fail);
        if (copied === null) {
          return;
        }
      }
      // Its deadline may have passed while the files were copied: then it goes on its own.
      if (!collecting.finished) {
        let names: string[] | undefined;
        if (copied?.handOff !== undefined) {
          collecting.handOffs.push({ sessionId, handOff: copied.handOff });
          names = (copied.files ?? []).map((file) => file.name);
        }
        collecting.collection.answer(this.#collectAnswerer(sessionId), {
          formatted: { text: request.text, entities: [] },
          ...(names !== undefined && { files: names }),
        });
        this.#storeSessionMessage(
          sessionId,
          request,
          { sentAt: Date.now(), ...copied },
          {
            to: [this.#multicastSenderParty(record.from)],
            target: { kind: "answer", multicast: replyTo },
          },
        );
        const collected = collecting.collection.progressLine();
        this.#write(connection, {
          type: "response",
          id,
          ok: true,
          sessionSend: { status: "collected", replyTo, collected },
        });
        if (collecting.collection.complete) {
          await this.#finishMulticastCollection(collecting);
        }
        return;
      }
    }
    // Past the deadline of a collection, or with no deadline kept: on its own.
    const late =
      collecting?.deadline !== undefined &&
      collecting.finished &&
      Date.now() >= collecting.deadline;
    if (request.text.trim() === "" && copied === undefined && request.files === undefined) {
      fail(
        `an empty answer is a pass, only while the answers to ${replyTo} are collected; send text`,
      );
      return;
    }
    const handOff = copied ?? (await this.#handOffFor(connection, request, 1, fail));
    if (handOff === null) {
      return;
    }
    const event: SessionEvent = {
      type: "session-message",
      from: this.#peerSender(sessionId, connection),
      text: request.text,
      sentAt: Date.now(),
      ...handOff,
      ...this.#senderStamp(sessionId),
      replyTo,
      answers: true,
      ...(late && { late: true }),
    };
    const outcome = this.#deliverToPeer(
      connection,
      id,
      {
        ...(record.from.identity !== undefined && { identity: record.from.identity }),
        name: record.from.name,
        sessionId: record.from.sessionId,
      },
      event,
      request.hold,
      fail,
      replyTo,
    );
    if (outcome !== undefined) {
      this.#claimAnswered(replyTo, sessionId);
      this.#storeSessionMessage(sessionId, request, event, {
        to: [
          {
            ...this.#multicastSenderParty(record.from),
            ...(outcome.delivered === undefined && { held: true }),
          },
        ],
        target: { kind: "answer", multicast: replyTo },
      });
    }
  }

  /** A multicast's sender, as a stored session message names its recipient. */
  #multicastSenderParty(from: { sessionId: string; identity?: string; name: string }): {
    identity: string;
    name: string;
  } {
    return { identity: from.identity ?? from.sessionId, name: from.name };
  }

  /**
   * Stores a session message (docs/design/multi-session.md#messages-between-sessions):
   * the sender (as observed events name it), the sessions it reached or is
   * held for, what it was addressed to, its text, its files by name, its
   * `concerns`, and whom and what the sender's work was for. A failure is
   * logged: the message went all the same.
   */
  #storeSessionMessage(
    sessionId: string,
    request: Extract<Request, { type: "session-send" }>,
    sent: { sentAt: number; handOff?: string | undefined; files?: HandOffFile[] | undefined },
    how: {
      to: StoredSessionRecipient[];
      target: SessionMessageTarget;
      multicast?: string;
    },
  ): void {
    const store = this.#options.sessionMessages;
    if (store === undefined) {
      return;
    }
    try {
      const from = this.#observedSession(sessionId);
      store.record({
        at: sent.sentAt,
        from: { identity: from.identity, name: from.name ?? from.identity },
        to: how.to,
        target: how.target,
        ...(how.multicast !== undefined && { multicast: how.multicast }),
        ...(request.replyTo !== undefined && { replyTo: request.replyTo }),
        text: request.text,
        ...(sent.files !== undefined &&
          sent.files.length > 0 && {
            files: sent.files.map((file) => ({ name: file.name, size: file.size })),
          }),
        ...(sent.handOff !== undefined && { handOff: sent.handOff }),
        ...(request.concerns !== undefined && { concerns: request.concerns }),
        attribution: this.#senderStamp(sessionId).attribution,
        trigger: this.#usageTriggers.of(sessionId),
      });
    } catch (error) {
      this.#log(`storing a session message failed: ${(error as Error).message}`);
    }
  }

  /**
   * Reads stored session messages back (session-history): an attached
   * session reads what it sent or received; the owner's own sessions (local
   * ones) read every session's. Sessions of other OS users and sandboxes read
   * their own only.
   */
  #sessionHistory(
    connection: ConnectionId,
    request: Extract<Request, { type: "session-history" }>,
  ): void {
    const { id, sessionId } = request;
    if (!this.#attachments.canSend(sessionId)) {
      this.#respond(
        connection,
        id,
        "not-attached",
        "only the attached session can read the messages between sessions",
      );
      return;
    }
    const store = this.#options.sessionMessages;
    if (store === undefined) {
      this.#respond(
        connection,
        id,
        "history-failed",
        "this switchboard keeps no messages between sessions",
      );
      return;
    }
    const all = this.#principalOf(connection).kind === "local";
    try {
      const page = store.read({
        range: request.range,
        ...(!all && { party: this.#observedSession(sessionId).identity }),
        ...(request.with !== undefined && { with: request.with }),
      });
      this.#write(connection, {
        type: "response",
        id,
        ok: true,
        sessionHistory: {
          messages: page.messages.map(sessionHistoryMessage),
          truncated: page.truncated,
          scope: all ? "all" : "own",
        },
      });
    } catch (error) {
      this.#respond(connection, id, "history-failed", error as Error);
    }
  }

  /** Whether a role's holders' answers are collected (its `response: collect`). */
  #collects(role: string): boolean {
    return this.roleDefinition(role)?.response === "collect";
  }

  /** Whether one of a role's holders claims what reaches them all and answers (`response: one`). */
  #answersOne(role: string): boolean {
    return this.roleDefinition(role)?.response === "one";
  }

  /** The `one` policy as a delivery carries it: the policy, and the claim's expiry if set. */
  #oneDelivery(role: string): { response: "one"; claimExpiry?: number } {
    const expiry = this.roleDefinition(role)?.claimExpiry;
    return { response: "one", ...(expiry !== undefined && { claimExpiry: expiry }) };
  }

  /** Starts a claim between a `one` role's holders on what reached them all. */
  #startClaim(id: string, role: string, recipients: ClaimRecipient[]): void {
    const claim = new Claim(id, role, recipients, this.roleDefinition(role)?.claimExpiry);
    this.#keepCollection(this.#claims, id, { claim, at: Date.now() });
    this.#log(`claims of role ${role} on ${id}: ${recipients.length} holder(s)`);
  }

  /**
   * A message an `all` role's dispatch gives every holder, under the one
   * policy: made a fan-out (kept like the owner's `@all`, so its answers name
   * it), answered by the holder that claims it.
   */
  #claimAll(message: IncomingMessage, role: string, sessions: Registration[]): IncomingMessage {
    const id = newFanOutId();
    const threadId = message.chat.threadId;
    this.#fanOuts.add({
      id,
      chatId: message.chat.id,
      ...(threadId !== undefined && { threadId }),
      ...(message.messageId !== undefined && { messageId: message.messageId }),
      recipients: new Set(sessions.map((session) => session.sessionId)),
    });
    const recipients = sessions.map((session) => this.#collectRecipient(session.sessionId));
    this.#startClaim(id, role, recipients);
    return {
      ...message,
      fanOut: {
        id,
        label: `role:${role}`,
        recipients: recipients.map((recipient) => recipient.name),
        skipped: [],
        ...this.#oneDelivery(role),
      },
    };
  }

  /** Tells those of a claim's recipients that are attached what became of it. */
  #tellClaim(
    claim: Claim,
    state: "claimed" | "expired",
    holder: ClaimRecipient,
    recipients: readonly ClaimRecipient[],
  ): void {
    for (const recipient of recipients) {
      const session =
        this.#attachments.attachedSession(recipient.sessionId) ??
        (recipient.identity === undefined
          ? undefined
          : this.#attachedUnder(recipient.identity, ""));
      if (session === undefined) {
        continue;
      }
      this.#write(session.connection, {
        type: "event",
        event: {
          type: "fan-out-claim",
          target: claim.id,
          role: claim.role,
          state,
          by: holder.name,
          ...(state === "expired" && recipient.sessionId === holder.sessionId && { mine: true }),
        },
      });
    }
  }

  /** The `claim` request: the first holder of a `one` role to claim it answers. */
  #claimRequest(connection: ConnectionId, request: Extract<Request, { type: "claim" }>): void {
    const { id, sessionId, target } = request;
    const kept = this.#claims.get(target);
    if (kept === undefined) {
      this.#respond(
        connection,
        id,
        "claim-failed",
        this.#fanOuts.get(target) !== undefined || this.#multicasts.get(target) !== undefined
          ? `${target} is not answered by one holder (its role's response is not one): answer it as its message says`
          : `no claim on ${target} is known (a switchboard restart forgets them)`,
      );
      return;
    }
    const { claim } = kept;
    const identity = this.#identities.get(sessionId)?.id;
    const outcome = claim.claim(
      { sessionId, ...(identity !== undefined && { identity }) },
      Date.now(),
    );
    if (outcome.status === "not-a-recipient") {
      this.#respond(connection, id, "claim-failed", `${target} was not sent to this session`);
      return;
    }
    const holder = claim.holder;
    if (outcome.status === "claimed" && !outcome.already && holder !== undefined) {
      this.#log(`${target} claimed by ${holder.name}`);
      this.#tellClaim(claim, "claimed", holder, claim.others(holder));
      this.#armClaim(kept);
    }
    const result: ClaimResult = {
      target,
      role: claim.role,
      status: outcome.status,
      ...(outcome.status === "taken" && { by: outcome.by }),
      ...(outcome.status === "claimed" && outcome.already && { already: true }),
      answered: outcome.answered,
      ...(outcome.expiresAt !== undefined && { expiresAt: outcome.expiresAt }),
    };
    this.#write(connection, { type: "response", id, ok: true, claim: result });
  }

  /** Releases a claim at its expiry, unless its holder answered by then. */
  #armClaim(kept: KeptClaim): void {
    clearTimeout(kept.timer);
    kept.timer = undefined;
    const expiresAt = kept.claim.expiresAt;
    if (expiresAt === undefined) {
      return;
    }
    kept.timer = setTimeout(
      () => {
        kept.timer = undefined;
        const holder = kept.claim.expire(Date.now());
        if (holder !== undefined) {
          this.#log(`the claim of ${holder.name} on ${kept.claim.id} expired unanswered`);
          this.#tellClaim(kept.claim, "expired", holder, [holder, ...kept.claim.others(holder)]);
        }
      },
      Math.max(0, expiresAt - Date.now()),
    );
    kept.timer.unref?.();
  }

  /**
   * Why a session may not answer what it got under the `one` policy (only the
   * holder of the claim answers); undefined: it may, or there is no claim on it.
   */
  #claimRefusal(target: string, sessionId: string): string | undefined {
    const kept = this.#claims.get(target);
    if (kept === undefined) {
      return undefined;
    }
    const identity = this.#identities.get(sessionId)?.id;
    const check = kept.claim.check({ sessionId, ...(identity !== undefined && { identity }) });
    return check.ok ? undefined : check.reason;
  }

  /** The holder of a claim answered: the claim stands, and is never released. */
  #claimAnswered(target: string, sessionId: string): void {
    const kept = this.#claims.get(target);
    if (kept === undefined) {
      return;
    }
    const identity = this.#identities.get(sessionId)?.id;
    kept.claim.answer({ sessionId, ...(identity !== undefined && { identity }) });
    if (kept.claim.answered) {
      clearTimeout(kept.timer);
      kept.timer = undefined;
    }
  }

  /** An attached session as a collection waits on it: its session, identity and name. */
  #collectRecipient(sessionId: string): CollectRecipient {
    const identity = this.#identities.get(sessionId)?.id;
    return {
      sessionId,
      ...(identity !== undefined && { identity }),
      name: this.#sessionName(sessionId),
    };
  }

  /** A session answering a collection: its session, identity and model (for its attribution). */
  #collectAnswerer(sessionId: string): { sessionId: string; identity?: string; model?: string } {
    const identity = this.#identities.get(sessionId)?.id;
    const model = this.#models.get(sessionId);
    return {
      sessionId,
      ...(identity !== undefined && { identity }),
      ...(model !== undefined && { model }),
    };
  }

  /** Keeps a collection, dropping the expired ones and the oldest past the most kept. */
  #keepCollection<T extends { at: number }>(map: Map<string, T>, id: string, value: T): void {
    const now = Date.now();
    for (const [key, kept] of map) {
      if (now - kept.at >= COLLECTION_TTL_MS) {
        map.delete(key);
      }
    }
    map.set(id, value);
    while (map.size > MAX_COLLECTIONS) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      map.delete(oldest);
    }
  }

  /** Starts collecting the answers to a fan-out, for one reply where it came from. */
  #startChatCollection(
    id: string,
    role: string,
    recipients: CollectRecipient[],
    origin: { chatId: number; threadId: number | undefined; replyTo: number | undefined },
  ): void {
    this.#keepCollection(this.#collections, id, {
      collection: new Collection(id, role, recipients),
      chatId: origin.chatId,
      ...(origin.threadId !== undefined && { threadId: origin.threadId }),
      ...(origin.replyTo !== undefined && { replyTo: origin.replyTo }),
      posted: [],
      chain: Promise.resolve(),
      at: Date.now(),
    });
    this.#log(`collecting the answers of role ${role} to ${id}: ${recipients.length} holder(s)`);
  }

  /**
   * A message an `all` role's dispatch gives every holder, under the collect
   * policy: made a fan-out (kept like the owner's `@all`, so its answers name
   * it), its answers collected into one reply where it came from.
   */
  #collectAll(message: IncomingMessage, role: string, sessions: Registration[]): IncomingMessage {
    const id = newFanOutId();
    const threadId = message.chat.threadId;
    this.#fanOuts.add({
      id,
      chatId: message.chat.id,
      ...(threadId !== undefined && { threadId }),
      ...(message.messageId !== undefined && { messageId: message.messageId }),
      recipients: new Set(sessions.map((session) => session.sessionId)),
    });
    const recipients = sessions.map((session) => this.#collectRecipient(session.sessionId));
    this.#startChatCollection(id, role, recipients, {
      chatId: message.chat.id,
      threadId,
      replyTo: message.messageId,
    });
    return {
      ...message,
      fanOut: {
        id,
        label: `role:${role}`,
        recipients: recipients.map((recipient) => recipient.name),
        skipped: [],
        response: "collect",
      },
    };
  }

  /**
   * Posts or edits a chat collection's combined reply, after what is already
   * under way; the promise settles once this post is done (it never rejects).
   */
  #postCollection(collecting: ChatCollection): Promise<void> {
    collecting.chain = collecting.chain
      .then(() => this.#renderChatCollection(collecting))
      .catch((error: unknown) => {
        this.#log(
          `posting the collected answers to ${collecting.collection.id} failed: ${(error as Error).message}`,
        );
      });
    return collecting.chain;
  }

  /**
   * The combined reply as it stands: nothing before the first answer (unless
   * every holder passed or was skipped); then one message, edited in place,
   * continued in another past Telegram's length. Each answer keeps its own
   * formatting: the reply goes as text and entities, put together by
   * {@link Collection.render}, never parsed again.
   */
  async #renderChatCollection(collecting: ChatCollection): Promise<void> {
    const { collection, chatId, threadId } = collecting;
    if (!collection.answered && !collection.complete) {
      return;
    }
    const messenger = this.#options.messenger;
    const chunks = collection.render();
    for (const [index, chunk] of chunks.entries()) {
      const shown = JSON.stringify(chunk);
      const posted = collecting.posted[index];
      if (posted === undefined) {
        const extras = {
          ...(collecting.replyTo !== undefined && { replyTo: collecting.replyTo }),
        };
        const messageIds =
          messenger.sendStyled !== undefined
            ? (
                await messenger.sendStyled(chatId, chunk.text, threadId, {
                  ...extras,
                  formatted: chunk,
                })
              ).messageIds
            : await messenger.send(chatId, chunk.text, threadId, "switchboard", extras);
        const [messageId] = messageIds;
        if (messageId === undefined) {
          return;
        }
        collecting.posted.push({ messageId, text: shown });
        continue;
      }
      if (posted.text === shown) {
        continue;
      }
      const own = this.#options.ownMessages;
      if (own === undefined) {
        // No edits here: what was posted stays as it was.
        continue;
      }
      await own.edit(chatId, {
        id: 0,
        type: "edit",
        sessionId: "switchboard",
        chatId,
        messageId: posted.messageId,
        text: chunk.text,
        formatted: chunk,
      });
      posted.text = shown;
    }
  }

  /**
   * Starts collecting a multicast's answers for its sender. Those it was
   * held for start out skipped (an answer of theirs still counts while the
   * collection is open). At its deadline the collection is finished, the
   * holders still awaited named as not answering in time.
   */
  #startMulticastCollection(
    multicastId: string,
    role: string,
    recipients: CollectRecipient[],
    held: { sessionId: string; reason: string }[],
    to: MulticastCollection["to"],
    deadline: number | undefined,
  ): void {
    const collection = new Collection(multicastId, role, recipients);
    for (const skipped of held) {
      collection.skip(skipped.sessionId, skipped.reason);
    }
    const collecting: MulticastCollection = {
      collection,
      multicastId,
      to,
      handOffs: [],
      finished: false,
      ...(deadline !== undefined && { deadline }),
      at: Date.now(),
    };
    if (deadline !== undefined) {
      collecting.timer = setTimeout(
        () => {
          collecting.timer = undefined;
          if (!collecting.finished) {
            const late = collection.expire();
            this.#log(
              `the deadline of ${multicastId} passed${late.length > 0 ? `: no answer from ${late.join(", ")}` : ""}`,
            );
            void this.#finishMulticastCollection(collecting);
          }
        },
        Math.max(0, deadline - Date.now()),
      );
      collecting.timer.unref?.();
    }
    this.#keepCollection(this.#multicastCollections, multicastId, collecting);
  }

  /**
   * Sends a multicast's collected answers to its sender as one message (held
   * while it is away), once every holder answered, passed or was skipped, or
   * its deadline passed. The answers' files go with it, as one hand-off, named
   * under each session's entry. Answers that come later go to the sender on
   * their own (marked late past the deadline).
   */
  async #finishMulticastCollection(collecting: MulticastCollection): Promise<void> {
    if (collecting.finished) {
      return;
    }
    collecting.finished = true;
    clearTimeout(collecting.timer);
    collecting.timer = undefined;
    const { collection, to } = collecting;
    let handOff: { handOff?: string; files?: HandOffFile[] } = {};
    if (collecting.handOffs.length > 0) {
      try {
        // The answers' files, copied when they came, in one hand-off for the sender.
        const listed = await Promise.all(
          collecting.handOffs.map(async (kept) => ({
            sessionId: kept.sessionId,
            files: (await this.#handOffs.list(kept.handOff)).files,
          })),
        );
        const made = await this.#handOffs.create(
          listed.flatMap((kept) =>
            kept.files.map((file) => ({ file: file.path, name: file.name })),
          ),
          1,
        );
        let index = 0;
        for (const kept of listed) {
          const names = made.files.slice(index, index + kept.files.length).map((file) => file.name);
          index += kept.files.length;
          collection.renameFiles(kept.sessionId, names);
        }
        handOff = { handOff: made.id, files: made.files };
        for (const kept of collecting.handOffs) {
          await this.#handOffs.discard(kept.handOff);
        }
      } catch (error) {
        this.#log(
          `the files of the answers to ${collecting.multicastId} were not handed over: ${(error as Error).message}`,
        );
      }
    }
    const event: Extract<SessionEvent, { type: "session-message" }> = {
      type: "session-message",
      from: { name: `role:${collection.role}` },
      text: collection.text(),
      sentAt: Date.now(),
      ...handOff,
      replyTo: collecting.multicastId,
      collected: { role: collection.role, line: collection.progressLine() },
    };
    if (this.#deliverToSender(collecting.to, event)) {
      this.#log(`the collected answers to ${collecting.multicastId} went to ${to.name}`);
    } else {
      this.#log(
        `the collected answers to ${collecting.multicastId} were dropped: ${to.name} is gone`,
      );
    }
  }

  /** Gives a multicast's sender a session-message: now, or held while it is away. */
  #deliverToSender(
    to: MulticastCollection["to"],
    event: Extract<SessionEvent, { type: "session-message" }>,
  ): boolean {
    const live =
      this.#attachments.attachedSession(to.sessionId) ??
      (to.identity === undefined
        ? undefined
        : this.#attachments
            .attachedAll()
            .find((session) => this.#identities.get(session.sessionId)?.id === to.identity));
    if (live !== undefined) {
      this.#write(live.connection, {
        type: "event",
        event: this.#filesFor(live.sessionId, event).event,
      });
      return true;
    }
    if (to.identity !== undefined) {
      this.#hold(to.identity, { heldEvent: { ...event, held: true } });
      return true;
    }
    return false;
  }

  /**
   * Counts the holders a collection still waits on that detached or ran out
   * of their usage limits as skipped; posts or sends what that changed.
   */
  #sweepCollections(): void {
    const skipGone = (collection: Collection): boolean => {
      let changed = false;
      for (const recipient of collection.waiting) {
        const live =
          this.#attachments.attachedSession(recipient.sessionId) ??
          (recipient.identity === undefined
            ? undefined
            : this.#attachments
                .attachedAll()
                .find(
                  (session) => this.#identities.get(session.sessionId)?.id === recipient.identity,
                ));
        if (live === undefined) {
          changed = collection.skip(recipient.sessionId, "detached") || changed;
        } else if (!this.#attachments.hasHeadroom(live.sessionId)) {
          changed = collection.skip(recipient.sessionId, "out of usage") || changed;
        }
      }
      return changed;
    };
    for (const collecting of this.#collections.values()) {
      if (skipGone(collecting.collection)) {
        this.#postCollection(collecting);
      }
    }
    for (const collecting of [...this.#multicastCollections.values()]) {
      if (
        !collecting.finished &&
        skipGone(collecting.collection) &&
        collecting.collection.complete
      ) {
        void this.#finishMulticastCollection(collecting);
      }
    }
  }

  /**
   * A hand-off's files, or a chunk of one, for an attached session. The id
   * is the capability: it reaches only the session the files were sent to
   * (or the one its held messages were handed to).
   */
  async #handOffRequest(
    connection: ConnectionId,
    request: Extract<Request, { type: "hand-off" | "hand-off-fetch" }>,
  ): Promise<void> {
    const { id, sessionId } = request;
    if (!this.#attachments.canSend(sessionId)) {
      this.#respond(connection, id, "not-attached", "this session is not attached to the bot");
      return;
    }
    try {
      if (request.type === "hand-off") {
        const handOff = await this.#handOffs.list(request.handOff);
        this.#write(connection, { type: "response", id, ok: true, handOff });
        return;
      }
      // A multicast's hand-off goes once every recipient fetched it: each counted by its identity.
      const by = this.#identities.get(sessionId)?.id ?? sessionId;
      const chunk = await this.#handOffs.fetch(request.handOff, request.file, request.offset, by);
      this.#write(connection, { type: "response", id, ok: true, chunk });
    } catch (error) {
      this.#respond(connection, id, "transfer-failed", error as Error);
    }
  }

  /** Who a session-send comes from: the sending session's identity and what it says of itself. */
  #peerSender(sessionId: string, connection: ConnectionId): PeerSender {
    const known = this.#identities.get(sessionId);
    let details: IdentityDetails | undefined;
    if (known !== undefined) {
      try {
        details = this.#options.sessions?.identity?.(known.id);
      } catch (error) {
        this.#log(`reading a session identity failed: ${(error as Error).message}`);
      }
    }
    const principal = this.#principalOf(connection);
    const user = principal.kind === "shared" ? principal.user : details?.user;
    if (principal.kind === "sandbox") {
      // A sandbox's word is data to every other session; it runs as nobody of the owner's.
      return {
        ...(known !== undefined && { identity: known.id }),
        name: known?.name ?? this.#attachments.bySession(sessionId)?.label ?? sessionId,
        user: details?.user ?? `sandbox:${principal.profile}`,
        otherUser: true,
      };
    }
    return {
      ...(known !== undefined && { identity: known.id }),
      name: known?.name ?? this.#attachments.bySession(sessionId)?.label ?? sessionId,
      ...(details?.project !== undefined && { project: details.project }),
      ...(details?.host !== undefined && { host: details.host }),
      ...(user !== undefined && { user }),
      ...(principal.kind === "shared" && principal.user !== this.#ownUser() && { otherUser: true }),
      ...(principal.kind === "shared" && principal.host !== undefined && { viaSsh: true }),
    };
  }

  /**
   * The identity a session is attached under, for status: the asking
   * session's when it is attached, else the front desk's (nothing when none).
   */
  #attachedIdentityStatus(sessionId: string): { attachedIdentity?: { id: string; name: string } } {
    const attached = this.#attachments.attachedSession(sessionId) ?? this.#attachments.attached;
    const identity = attached === undefined ? undefined : this.#identities.get(attached.sessionId);
    return identity === undefined ? {} : { attachedIdentity: identity };
  }

  /** Another harness session attached under an identity, other than `except`. */
  #attachedUnder(identity: string, except: string): Registration | undefined {
    return this.#attachments
      .attachedAll()
      .find(
        (attached) =>
          attached.sessionId !== except &&
          this.#identities.get(attached.sessionId)?.id === identity,
      );
  }

  /**
   * Every attached session, oldest first (the first is the front desk), with
   * what its identity says about it; `self` marks the asking session.
   */
  attachedSessions(asking?: string): AttachedSessionInfo[] {
    const all = this.#attachments.attachedAll();
    const front = this.#attachments.attached?.sessionId;
    return all.map((attached) => {
      const otherUser = this.#otherUser(attached.sessionId);
      const known = this.#identities.get(attached.sessionId);
      let details: IdentityDetails | undefined;
      if (known !== undefined) {
        try {
          details = this.#options.sessions?.identity?.(known.id);
        } catch (error) {
          this.#log(`reading a session identity failed: ${(error as Error).message}`);
        }
      }
      return {
        ...(known !== undefined && { identity: known.id }),
        name: known?.name ?? attached.label,
        label: attached.label,
        ...(details?.project !== undefined && { project: details.project }),
        ...(details?.host !== undefined && { host: details.host }),
        ...(details?.user !== undefined && { user: details.user }),
        ...(details?.role !== undefined && { role: details.role }),
        attachedAt: attached.attachedAt,
        frontDesk: attached.sessionId === front,
        roles: this.#heldBy(attached.sessionId),
        ...(otherUser !== undefined && { otherUser }),
        ...(this.#viaSsh(attached.sessionId) && { viaSsh: true }),
        ...(this.#runners.has(attached.sessionId) && { hosted: true }),
        ...(() => {
          const facts = this.factsOf(attached.sessionId);
          return facts === undefined ? {} : { facts };
        })(),
        ...(() => {
          const issues = this.#roleFitIssues(attached.sessionId);
          return issues.length === 0 ? {} : { roleFit: issues.map(roleFitText) };
        })(),
        ...(asking !== undefined && attached.sessionId === asking && { self: true }),
      };
    });
  }

  /**
   * The label of the attached session whose request is being handled, else
   * the front desk's: whose name a message the request sends goes out under.
   */
  get requesterLabel(): string | undefined {
    const asking = this.#requester.getStore();
    return (
      (asking === undefined ? undefined : this.#attachments.attachedSession(asking)?.label) ??
      this.#attachments.attached?.label
    );
  }

  /** The session whose request is being handled, as observed events name it. */
  get requesterSession(): ObservedSession | undefined {
    const asking = this.#requester.getStore();
    return asking === undefined ? undefined : this.#observedSession(asking);
  }

  /** A session as observed events name it: its identity and name. */
  #observedSession(sessionId: string): ObservedSession {
    const known = this.#noticeIdentity(sessionId);
    return {
      identity: known?.id ?? sessionId,
      name: known?.name ?? this.#sessionName(sessionId),
    };
  }

  /** The harness session whose request is being handled, if any. */
  get requesterSessionId(): string | undefined {
    return this.#requester.getStore();
  }

  /**
   * Where a request from a session that needs the owner goes in the owner's
   * DM (a permission prompt, a sandbox's request, an admin confirmation): the
   * session's own topic, made under its name when it has none, a sandbox's
   * whose terminal moved to its creator too. Undefined when the owner's DM has
   * no topics or making it failed (logged): the owner's active topic or
   * General, as for other messages.
   */
  async ownerTopicFor(sessionId: string | undefined): Promise<number | undefined> {
    const topics = this.#options.sessionTopics;
    const identity = sessionId === undefined ? undefined : this.#identities.get(sessionId);
    if (topics === undefined || sessionId === undefined || identity === undefined) {
      return undefined;
    }
    try {
      const runner = this.#runners.get(sessionId);
      if (topics.known(identity.id) === undefined && runner?.threadId !== undefined) {
        topics.adopt(identity.id, runner.threadId);
        delete runner.byName;
      }
      return await topics.ensure(identity.id, identity.name);
    } catch (error) {
      this.#log(
        `the topic of session ${identity.name} for the owner failed: ${(error as Error).message}`,
      );
      return undefined;
    }
  }

  /**
   * Whether a session's own topic in the owner's DM takes no messages from the
   * owner: a sandbox's whose terminal moved to its creator.
   */
  ownerWalledOff(identity: string): boolean {
    return this.#walledOffIdentity(identity);
  }

  /**
   * The identity a harness would attach under, when the store knows it: the
   * presented one, else the one its session last attached under. Writes nothing.
   */
  /**
   * Names a session's identity on purpose (#231): the session itself (the
   * `rename` request) or the owner in Telegram (its topic renamed, or
   * `/rename`). The name is kept with the identity, the session's own topic
   * in the owner's chat follows it (with its status mark), and an attached
   * session renamed by the owner is told. A name another attached session
   * goes by (whatever its case) is refused.
   */
  renameSession(
    identity: string,
    raw: string,
    options: { by?: "session" | "owner"; topicTitle?: string } = {},
  ): RenameResult {
    const refused = (code: RenameRefusal, reason: string): RenameResult => {
      if (options.topicTitle !== undefined) {
        // The owner's new title stays only with a new name: the topic gets its name back.
        this.#retitle(identity, options.topicTitle);
      }
      return { ok: false, code, reason };
    };
    let name: string;
    try {
      name = cleanSessionName(raw);
    } catch (error) {
      return refused("bad-request", (error as Error).message);
    }
    const holder = [...this.#identities.values()].find(
      (other) => other.id !== identity && other.name.toLowerCase() === name.toLowerCase(),
    );
    if (holder !== undefined) {
      return refused("name-taken", `another attached session goes by ${holder.name}`);
    }
    const store = this.#options.sessions;
    if (store?.renameIdentity === undefined) {
      return refused("rename-failed", "this switchboard keeps no session names");
    }
    const previous = this.#currentName(identity);
    if (previous === name) {
      // Nothing to rename; a title the owner changed (its mark dropped, say) is put back.
      if (options.topicTitle !== undefined) {
        this.#retitle(identity, options.topicTitle);
      }
      return { ok: true, name, previous };
    }
    try {
      if (!store.renameIdentity(identity, name)) {
        return refused("not-attached", "no session has that identity");
      }
    } catch (error) {
      this.#log(`renaming session ${identity} failed: ${(error as Error).message}`);
      return refused("rename-failed", "could not record the name");
    }
    let session: Registration | undefined;
    for (const [sessionId, known] of this.#identities) {
      if (known.id === identity) {
        known.name = name;
        session = this.#attachments.attachedSession(sessionId) ?? session;
        const runner = this.#runners.get(sessionId);
        if (runner !== undefined) {
          runner.name = name;
        }
      }
    }
    const own = this.#ownTopics.get(identity);
    if (own !== undefined) {
      own.name = name;
    }
    const threadId = own?.threadId ?? this.#options.sessionTopics?.known(identity);
    if (threadId !== undefined) {
      const state = this.#topicStatus.get(threadId);
      if (state !== undefined && options.topicTitle !== undefined) {
        // The owner renamed the topic in Telegram: that is its title now.
        state.shown = options.topicTitle;
      }
      const status = state?.wanted ?? (session !== undefined ? "online" : "offline");
      this.#setTopicStatus(threadId, name, status);
    }
    this.#log(`session ${identity} is named ${JSON.stringify(name)} now`);
    if (session !== undefined) {
      // The session hears its new name, whoever gave it (a session names itself through its MCP server).
      const by = options.by ?? "session";
      this.#write(session.connection, { type: "event", event: { type: "renamed", name, by } });
    }
    return { ok: true, name, ...(previous !== undefined && { previous }) };
  }

  /** A session's own topic that now has `title`: renamed back to its name and status mark. */
  #retitle(identity: string, title: string): void {
    const own = this.#ownTopics.get(identity);
    const threadId = own?.threadId ?? this.#options.sessionTopics?.known(identity);
    const name = this.#currentName(identity);
    if (threadId === undefined || name === undefined) {
      return;
    }
    const state = this.#topicStatus.get(threadId);
    if (state !== undefined) {
      state.shown = title;
    }
    this.#setTopicStatus(threadId, name, state?.wanted ?? (own?.online ? "online" : "offline"));
  }

  /**
   * What `/status` says in the owner's chat, in the own topic of a session
   * that is away: that it is offline, when it was last seen, and where a
   * message written there goes (its offline rule). Undefined while attached.
   */
  offlineTopicStatus(identity: string, now = Date.now()): string | undefined {
    for (const [sessionId, known] of this.#identities) {
      if (known.id === identity && this.#attachments.attachedSession(sessionId) !== undefined) {
        return undefined;
      }
    }
    const name = this.#currentName(identity) ?? "This session";
    let seen: number | undefined;
    try {
      seen = this.#options.sessions?.identity?.(identity)?.lastSeenAt;
    } catch (error) {
      this.#log(
        `reading when session ${identity} was last seen failed: ${(error as Error).message}`,
      );
    }
    let held = 0;
    try {
      held = this.#options.sessions?.heldCount?.(identity) ?? 0;
    } catch (error) {
      this.#log(`counting the messages held for ${identity} failed: ${(error as Error).message}`);
    }
    const when = seen === undefined ? "" : `, last seen ${ago(now - seen)} ago`;
    const where =
      this.#offlineRule(identity) === "front-desk"
        ? "Messages written here go to the front desk, marked as meant for it."
        : `Messages written here are held and reach it when it attaches again${
            held > 0 ? ` (${held} held now)` : ""
          }.`;
    return `${name} is offline${when}. ${where}`;
  }

  /** The name a session goes by, by its identity (#231). */
  sessionName(identity: string): string | undefined {
    return this.#currentName(identity);
  }

  /** An identity's name: an attached session's, its topic's, else the stored one. */
  #currentName(identity: string): string | undefined {
    for (const known of this.#identities.values()) {
      if (known.id === identity) {
        return known.name;
      }
    }
    return this.#ownTopics.get(identity)?.name ?? this.#identityName(identity);
  }

  /**
   * What an attaching harness says about itself, with a name no other attached
   * session goes by (#231): its own, else one it had before that is free
   * again, else one that says where it runs ({@link #nameSuffixes}), else
   * `name-2`, `name-3`... A name given on purpose is left to {@link #keepNamedUnique}.
   */
  #uniqueClaim(
    sessionId: string,
    claim: IdentityClaim | undefined,
    known: { id: string; name: string } | undefined,
    principal: Principal,
  ): IdentityClaim {
    const base = claim?.name ?? known?.name ?? "session";
    if (known !== undefined && this.#isNamed(known.id)) {
      return claim ?? {};
    }
    const name = this.#uniqueName(
      base,
      sessionId,
      known?.id,
      this.#nameSuffixes(principal),
      known?.name,
    );
    return { ...(claim ?? {}), name };
  }

  /** A name given on purpose that another attached session took meanwhile: made unique. */
  #keepNamedUnique(
    sessionId: string,
    identity: { id: string; name: string },
    principal: Principal,
  ): void {
    if (!this.#isNamed(identity.id)) {
      return;
    }
    const unique = this.#uniqueName(
      identity.name,
      sessionId,
      identity.id,
      this.#nameSuffixes(principal),
    );
    if (unique === identity.name) {
      return;
    }
    try {
      if (this.#options.sessions?.renameIdentity?.(identity.id, unique) === true) {
        this.#log(`session ${identity.id}: ${identity.name} is taken; named ${unique}`);
        identity.name = unique;
      }
    } catch (error) {
      this.#log(`renaming session ${identity.id} failed: ${(error as Error).message}`);
    }
  }

  /**
   * Renames an identity named on purpose to the name its runner was given explicitly, when
   * that runner started after the naming (see givenNameOver). A name another attached session
   * goes by is left alone (logged).
   */
  #applyGivenName(identity: string, claim: IdentityClaim | undefined): void {
    let stored: { name?: string; namedAt?: number } | undefined;
    try {
      stored = this.#options.sessions?.identity?.(identity);
    } catch {
      return;
    }
    const given = givenNameOver(
      stored?.name === undefined
        ? undefined
        : { name: stored.name, ...(stored.namedAt !== undefined && { namedAt: stored.namedAt }) },
      claim,
    );
    if (given === undefined) {
      return;
    }
    // The runner config is the owner's: an attached session hears it as the owner's naming.
    const result = this.renameSession(identity, given, { by: "owner" });
    this.#log(
      result.ok
        ? `session ${identity}: its runner's name ${JSON.stringify(given)} replaces ${JSON.stringify(stored?.name)}`
        : `session ${identity}: its runner's name ${JSON.stringify(given)} not taken: ${result.reason}`,
    );
  }

  #isNamed(identity: string): boolean {
    try {
      return this.#options.sessions?.identity?.(identity)?.named === true;
    } catch {
      return false;
    }
  }

  /**
   * The suffixes that tell a session's name apart by where it runs, tried in
   * order before `-2`, `-3`...: none for the owner's sessions on this host;
   * `@host` (the short host name) for the owner's OS user on another host;
   * `@user` for another OS user, then `@user@host` when it is on another host.
   */
  #nameSuffixes(principal: Principal): string[] {
    if (principal.kind !== "shared") {
      return [];
    }
    const host = principal.host === undefined ? undefined : shortHostName(principal.host);
    if (host !== undefined && principal.user === this.#ownUser()) {
      return [`@${host}`];
    }
    return host === undefined
      ? [`@${principal.user}`]
      : [`@${principal.user}`, `@${principal.user}@${host}`];
  }

  /** `base`, or the first free variant of it, among the other attached sessions' names. */
  #uniqueName(
    base: string,
    sessionId: string,
    identity: string | undefined,
    suffixes: readonly string[],
    previous?: string,
  ): string {
    const taken = new Set<string>();
    for (const [other, known] of this.#identities) {
      if (other !== sessionId && known.id !== identity) {
        taken.add(known.name.toLowerCase());
      }
    }
    const free = (name: string): boolean => !taken.has(name.toLowerCase());
    // A variant it went by before stays, while free: its topic keeps its name.
    if (
      previous?.toLowerCase().startsWith(base.toLowerCase()) === true &&
      /^(@\S+|-\d+)$/.test(previous.slice(base.length)) &&
      free(previous)
    ) {
      return previous;
    }
    if (free(base)) {
      return base;
    }
    const withSuffix = (suffix: string): string => {
      const room = MAX_IDENTITY_NAME - suffix.length;
      return `${base.length <= room ? base : base.slice(0, room).trimEnd()}${suffix}`;
    };
    for (const suffix of suffixes) {
      const where = withSuffix(suffix);
      if (free(where)) {
        return where;
      }
    }
    for (let n = 2; n < 1000; n++) {
      const numbered = withSuffix(`-${n}`);
      if (free(numbered)) {
        return numbered;
      }
    }
    return base;
  }

  /**
   * The identity whose topic a linking runner takes: the one its session is attached under;
   * else the one the runner names, when the store knows it and no other live session is
   * attached under it (the checks of an attach; another OS user's was dropped in #gate); else
   * the one its harness session last attached under.
   */
  #runnerIdentity(sessionId: string, presented?: string): { id: string; name: string } | undefined {
    const live = this.#identities.get(sessionId);
    if (live !== undefined || presented === undefined) {
      return live ?? this.#knownIdentity(sessionId);
    }
    const known = this.#knownIdentity(sessionId, presented);
    if (known?.id !== presented) {
      this.#log(`runner of session ${sessionId}: identity ${presented} is not known, not taken`);
      return known;
    }
    const holder = this.#attachedUnder(presented, sessionId);
    if (holder !== undefined) {
      this.#log(
        `runner of session ${sessionId}: identity ${presented} is attached under ${holder.label}, not taken`,
      );
      return this.#knownIdentity(sessionId);
    }
    return known;
  }

  #knownIdentity(sessionId: string, presented?: string): { id: string; name: string } | undefined {
    const live = this.#identities.get(sessionId);
    if (presented === undefined && live !== undefined) {
      return live;
    }
    const store = this.#options.sessions;
    if (store === undefined) {
      return undefined;
    }
    try {
      return store.knownIdentity(sessionId, presented);
    } catch (error) {
      this.#log(`reading a session identity failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** Resolves (and records) the identity an attaching harness gets; undefined without a store. */
  #resolveIdentity(
    sessionId: string,
    claim: IdentityClaim | undefined,
  ): { id: string; name: string; fresh: boolean } | undefined {
    try {
      const resolved = this.#options.sessions?.resolveIdentity(sessionId, claim ?? {});
      return resolved === undefined
        ? undefined
        : { id: resolved.identity.id, name: resolved.identity.name, fresh: resolved.fresh };
    } catch (error) {
      this.#log(`recording a session identity failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** Records an attachment; a store that fails is logged, never fails the attach. */
  #recordAttached(
    sessionId: string,
    label: string,
    identity: string | undefined,
    takenOverFrom?: string,
  ): void {
    try {
      this.#options.sessions?.attached(sessionId, label, identity, takenOverFrom);
    } catch (error) {
      this.#log(`recording an attachment failed: ${(error as Error).message}`);
    }
  }

  /** An identity's recorded settings, if any and readable; a store that fails is logged. */
  #recordedSettings(identity: string): Record<string, unknown> | undefined {
    try {
      const text = this.#options.sessions?.settings(identity);
      if (text === undefined) {
        return undefined;
      }
      const value: unknown = JSON.parse(text);
      return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
    } catch (error) {
      this.#log(`reading a session's settings failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** The identity the owner last made the front desk, while that choice stands. */
  #ownerFrontDesk(): string | undefined {
    if (this.#frontDeskChoice === null) {
      try {
        this.#frontDeskChoice = this.#options.sessions?.frontDeskChoice?.();
      } catch (error) {
        this.#frontDeskChoice = undefined;
        this.#log(`reading the owner's /frontdesk choice failed: ${(error as Error).message}`);
      }
    }
    return this.#frontDeskChoice;
  }

  /** Records the owner's /frontdesk choice; a store that fails is logged. */
  #chooseFrontDesk(identity: string): void {
    if (this.#ownerFrontDesk() === identity) {
      return;
    }
    this.#frontDeskChoice = identity;
    try {
      this.#options.sessions?.setFrontDeskChoice?.(identity);
    } catch (error) {
      this.#log(`recording the owner's /frontdesk choice failed: ${(error as Error).message}`);
    }
  }

  /** Forgets the owner's /frontdesk choice if it is this identity. */
  #forgetFrontDeskChoice(identity: string): void {
    if (this.#ownerFrontDesk() !== identity) {
      return;
    }
    this.#frontDeskChoice = undefined;
    this.#log(`the owner's /frontdesk choice of ${identity} is forgotten`);
    try {
      this.#options.sessions?.clearFrontDeskChoice?.(identity);
    } catch (error) {
      this.#log(`forgetting the owner's /frontdesk choice failed: ${(error as Error).message}`);
    }
  }

  /** Records how an attachment ended; a store that fails is logged. */
  #recordEnd(sessionId: string, end: SessionEnd): void {
    if (end === "disconnected") {
      // Ended on purpose: it no longer holds the owner's /frontdesk.
      this.#forgetFrontDeskChoice(this.#identityOf(sessionId));
    }
    const identity = this.#identities.get(sessionId);
    if (identity !== undefined) {
      // Named by it until the notices about the end are made (#checkCommands).
      this.#leftIdentities.set(sessionId, identity);
    }
    this.#identities.delete(sessionId);
    try {
      this.#options.sessions?.ended(sessionId, end);
    } catch (error) {
      this.#log(`recording the end of an attachment failed: ${(error as Error).message}`);
    }
  }

  async #apply(effects: Effect[]): Promise<void> {
    for (const effect of effects) {
      if (effect.kind === "session") {
        this.#write(effect.connection, { type: "event", event: effect.event });
      } else {
        if (effect.why !== undefined || effect.text.startsWith("Front desk is now ")) {
          this.#frontDeskNote = {
            ...(effect.text.startsWith("Front desk is now ") && { text: effect.text }),
            ...(effect.why !== undefined && { why: effect.why }),
          };
        }
        if (this.#closing) {
          // The owner hears nothing of the sessions the switchboard's own stop ends.
          continue;
        }
        await this.#notice(effect.notice, this.#options.ownerChatId, effect.text);
      }
    }
  }

  /** Sends one of the switchboard's own notices, as loudly as NOTICE_POLICY and `quiet-notices` say. */
  async #notice(kind: NoticeKind, chatId: number, text: string, threadId?: number): Promise<void> {
    const board = this.#options.statusBoard;
    if (board !== undefined && chatId === this.#options.ownerChatId && board.handles(kind)) {
      try {
        await board.event(kind, text);
      } catch (error) {
        this.#log(`updating the status message failed: ${(error as Error).message}`);
      }
      return;
    }
    const silent = noticeSilent(kind, this.#options.quietNotices ?? true);
    let thread = threadId;
    const topics = this.#options.sessionTopics;
    if (
      thread === undefined &&
      topics !== undefined &&
      chatId === this.#options.ownerChatId &&
      LIFECYCLE_NOTICES.has(kind)
    ) {
      // Sessions coming and going are told in the Status topic, never in General (#225);
      // a second session turns the topics on first.
      try {
        if (this.#attachments.attachedAll().length >= 2) {
          await topics.enable();
        }
        thread = await topics.status();
      } catch (error) {
        this.#log(`finding the Status topic failed: ${(error as Error).message}`);
      }
    }
    try {
      await this.#options.messenger.send(
        chatId,
        text,
        thread,
        "switchboard",
        silent ? { silent: true } : undefined,
      );
    } catch (error) {
      this.#log(`sending a notice to chat ${chatId} failed: ${(error as Error).message}`);
    }
  }

  /**
   * Whether a download is the secretary role's, from the owner's recorded chats (secretary mode,
   * docs/secretary.md#files): for a session holding the role, a message of a chat the bot's own
   * rules don't reach, or of one they do that the bot's own store holds no media for (a person
   * who also wrote to the bot: the same chat id), or any when the request says `secretary`. A
   * text: the refusal of a `secretary` request from a session without the role.
   */
  #secretaryDownload(
    sessionId: string,
    request: DownloadRequest,
    chatId: number,
  ): boolean | string {
    const secretary = this.#options.secretary;
    const role = secretary?.role();
    const holds =
      secretary?.download !== undefined &&
      role !== undefined &&
      this.#heldBy(sessionId).includes(role);
    if (request.secretary === true) {
      if (holds) {
        return true;
      }
      return role === undefined || secretary?.download === undefined
        ? "secretary mode is not configured for this bot (secretary:), so nothing is recorded"
        : `the owner's chats are for the ${role} role only; this session does not hold it`;
    }
    if (!holds || request.chatId === undefined) {
      return false;
    }
    return (
      !this.#options.canSendTo(chatId) ||
      this.#options.media?.stored?.(chatId, request.messageId) === false
    );
  }

  /**
   * Secretary mode's requests (docs/design/secretary.md): the connections for
   * any attached session; the owner's recorded chats, their history and
   * replies on the owner's behalf only for a session holding the secretary role.
   */
  async #secretaryRequest(
    connection: ConnectionId,
    id: number,
    sessionId: string,
    request: Extract<Request, { type: "secretary" }>,
  ): Promise<void> {
    const secretary = this.#options.secretary;
    if (!this.#attachments.canSend(sessionId)) {
      this.#respond(
        connection,
        id,
        "not-attached",
        "only an attached session can use secretary mode",
      );
      return;
    }
    if (secretary === undefined) {
      this.#respond(connection, id, "disabled", "this switchboard has no secretary mode");
      return;
    }
    if (request.action === "connections") {
      this.#write(connection, {
        type: "response",
        id,
        ok: true,
        secretary: {
          action: "connections",
          connections: secretary.connections(),
          configured: secretary.role() !== undefined,
        },
      });
      return;
    }
    const role = secretary.role();
    if (role === undefined) {
      this.#respond(
        connection,
        id,
        "disabled",
        "secretary mode is not configured for this bot (secretary:), so nothing is recorded",
      );
      return;
    }
    if (!this.#heldBy(sessionId).includes(role)) {
      this.#respond(
        connection,
        id,
        "not-attached",
        `the owner's chats are for the ${role} role only; this session does not hold it`,
      );
      return;
    }
    try {
      switch (request.action) {
        case "chats":
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            secretary: {
              action: "chats",
              chats: secretary.chats(),
              ...(secretary.defaults !== undefined && {
                default: secretary.defaults(),
              }),
            },
          });
          return;
        case "history":
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            secretary: await secretary.history(request.chatId as number, {
              limit: Math.min(request.limit ?? MAX_HISTORY_MESSAGES, MAX_HISTORY_MESSAGES),
              ...(request.before !== undefined && { before: request.before }),
              ...(request.after !== undefined && { after: request.after }),
              ...(request.since !== undefined && { since: request.since }),
              ...(request.until !== undefined && { until: request.until }),
            }),
          });
          return;
        case "transcribe": {
          if (secretary.transcribe === undefined) {
            this.#respond(
              connection,
              id,
              "transcribe-failed",
              "this switchboard does not transcribe",
            );
            return;
          }
          try {
            this.#write(connection, {
              type: "response",
              id,
              ok: true,
              secretary: await secretary.transcribe(
                request.chatId as number,
                request.messageId as number,
                request.retry === true,
              ),
            });
          } catch (error) {
            this.#respond(connection, id, "transcribe-failed", error as Error);
          }
          return;
        }
        case "reply": {
          const messageId = await secretary.reply(request.chatId as number, request.text ?? "");
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            secretary: { action: "reply", messageId },
          });
          return;
        }
        case "reply-media": {
          if (secretary.replyMedia === undefined) {
            this.#respond(connection, id, "disabled", "this switchboard sends no media replies");
            return;
          }
          // Uploads (sessions of other OS users) are sent from the switchboard's own copies.
          const files = request.files?.map((file) => ({
            path:
              file.upload === undefined
                ? (file.path as string)
                : this.#transfers.uploaded(connection, file.upload),
            ...(file.kind !== undefined && { kind: file.kind }),
          }));
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            secretary: await secretary.replyMedia(request.chatId as number, {
              ...(files !== undefined && { files }),
              ...(request.copy !== undefined && { copy: request.copy }),
              ...(request.caption !== undefined && { caption: request.caption }),
              ...(request.format !== undefined && { format: request.format }),
            }),
          });
          return;
        }
        case "draft":
          if (secretary.draft === undefined) {
            this.#respond(connection, id, "disabled", "this switchboard takes no reply drafts");
            return;
          }
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            secretary: await secretary.draft(request.chatId as number, request.text ?? ""),
          });
          return;
        case "set":
          this.#write(connection, {
            type: "response",
            id,
            ok: true,
            secretary: secretary.set(request.chat ?? String(request.chatId), {
              ...(request.route !== undefined && { route: request.route }),
              ...(request.reply !== undefined && { reply: request.reply }),
            }),
          });
          return;
      }
    } catch (error) {
      this.#respond(
        connection,
        id,
        request.action === "reply" || request.action === "reply-media"
          ? "send-failed"
          : request.action === "set" || request.action === "draft"
            ? "bad-request"
            : "history-failed",
        error as Error,
      );
    }
  }

  #respond(connection: ConnectionId, id: number, error: ErrorCode, cause: Error | string): void {
    const context = this.#requestContext.getStore();
    if (context !== undefined) {
      context.outcome = error;
    }
    const message = typeof cause === "string" ? cause : cause.message;
    const response: Response = { type: "response", id, ok: false, error, message };
    this.#write(connection, response);
  }

  #write(connection: ConnectionId, message: ServerMessage): void {
    if (
      message.type === "event" &&
      message.event.type === "watch-event" &&
      message.event.watch.noSandbox === true
    ) {
      // A watch whose events no sandbox session may see (the knowledge extension's): whatever
      // route led here (a role's dispatch, a pick, held work handed over), it stops at one.
      const sessionId = this.#sessionOfConnection(connection);
      if (sessionId !== undefined && this.#sandboxOf(sessionId) !== undefined) {
        this.#log(
          `a ${message.event.watch.source} watch event was kept from sandbox session ${sessionId}`,
        );
        return;
      }
    }
    if (message.type === "event") {
      // The span it was written in (an update's, a request's): the receiver's span of its work
      // is that span's child (docs/observability.md#traces).
      const trace = this.#options.telemetry?.tracer.currentContext();
      if (trace !== undefined && message.traceparent === undefined) {
        message = { ...message, ...trace };
      }
      if (message.event.type === "session-message") {
        message = { ...message, event: this.#treated(connection, message.event) };
      }
      this.#noteWork(connection, message.event);
      this.#noteTrigger(connection, message.event);
      this.#noteDelivered(connection, message.event);
      this.#options.telemetry?.sessionEvent(message.event.type, true);
      message = { ...message, event: this.#withRoleInstructions(connection, message.event) };
    }
    const socket = this.#connections.get(connection);
    if (socket !== undefined && !socket.destroyed) {
      socket.write(encode(message));
    }
  }

  /**
   * Adds the instructions of the roles whose work an event carries that the
   * receiving session does not hold (#255): a stand-in's, or work the owner
   * handed over. The role's tool rules stay its holders' own.
   */
  #withRoleInstructions(connection: ConnectionId, event: RoutedEvent): RoutedEvent {
    const roles = new Set<string>();
    if (event.asRole !== undefined) {
      roles.add(event.asRole);
    }
    if (event.type === "message" && event.role !== undefined) {
      roles.add(event.role);
    }
    if (event.type === "held-messages") {
      for (const message of event.messages) {
        if (message.role !== undefined) {
          roles.add(message.role);
        }
      }
    }
    if (roles.size === 0) {
      return event;
    }
    const sessionId =
      this.#attachments.registration(connection)?.sessionId ??
      [...this.#runners].find(([, runner]) => runner.connection === connection)?.[0];
    if (sessionId === undefined) {
      return event;
    }
    const held = this.#heldBy(sessionId);
    const read = this.#options.readInstructions ?? ((file: string) => readFileSync(file, "utf8"));
    const given: Record<string, string> = {};
    for (const role of roles) {
      if (held.includes(role)) {
        continue;
      }
      const text = roleInstructions(role, this.#rolesConfig, read, (problem) =>
        this.#log(`reading role instructions failed: ${problem}`),
      );
      if (text !== undefined) {
        given[role] = text;
      }
    }
    return Object.keys(given).length === 0 ? event : { ...event, roleInstructions: given };
  }

  #log(line: string): void {
    this.#options.log?.(line);
  }
}

/**
 * A meter's totals as GenAI span attributes (OpenTelemetry GenAI semantic
 * conventions v0.1.0): input counts cached tokens too, as the conventions do.
 */
function meterSpanAttributes(meter: Meter | undefined): Record<string, string | number> {
  if (meter === undefined) {
    return {};
  }
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  for (const model of meter.models) {
    input += model.input + model.cacheRead + model.cacheWrite;
    output += model.output;
    cacheRead += model.cacheRead;
    cacheWrite += model.cacheWrite;
  }
  return {
    "gen_ai.provider.name": "anthropic",
    "gen_ai.response.model": meter.models.map((model) => model.model).join(","),
    "gen_ai.usage.input_tokens": input,
    "gen_ai.usage.output_tokens": output,
    "gen_ai.usage.cache_read.input_tokens": cacheRead,
    "gen_ai.usage.cache_write.input_tokens": cacheWrite,
    "teleclaude.route": meter.route,
  };
}

/** The buttons a send request asks for, if any. */
function buttonsOf(request: ButtonsOption): ButtonsOption | undefined {
  return request.buttons === undefined
    ? undefined
    : {
        buttons: request.buttons,
        ...(request.once === true && { once: true }),
        ...(request.who !== undefined && { who: request.who }),
      };
}

/** The chats a stickers action reaches: a send's, and its source messages'. */
function chatsOf(action: StickersAction): number[] {
  const chats: number[] = [];
  const source = (entry: StickerSource | undefined) => {
    if (entry !== undefined && "messageId" in entry && entry.chatId !== undefined) {
      chats.push(entry.chatId);
    }
  };
  if (action.kind === "create") {
    source(action.source);
    return chats;
  }
  switch (action.op) {
    case "create":
      for (const sticker of action.stickers) {
        source(sticker.source);
      }
      break;
    case "add":
    case "replace":
      source(action.sticker.source);
      break;
    case "thumbnail":
      source(action.source);
      break;
    case "send":
      if (action.chatId !== undefined) {
        chats.push(action.chatId);
      }
      break;
    default:
      break;
  }
  return chats;
}

/** The action with `chatId` filled in wherever it names a message or a send without a chat. */
function withDefaultChat(action: StickersAction, chatId: number): StickersAction {
  const fill = (source: StickerSource): StickerSource =>
    "messageId" in source ? { ...source, chatId: source.chatId ?? chatId } : source;
  if (action.kind === "create") {
    return { ...action, source: fill(action.source) };
  }
  switch (action.op) {
    case "create":
      return {
        ...action,
        stickers: action.stickers.map((sticker) => ({ ...sticker, source: fill(sticker.source) })),
      };
    case "add":
    case "replace":
      return { ...action, sticker: { ...action.sticker, source: fill(action.sticker.source) } };
    case "thumbnail":
      return action.source === undefined ? action : { ...action, source: fill(action.source) };
    case "send":
      return { ...action, chatId: action.chatId ?? chatId };
    default:
      return action;
  }
}

/**
/** The places a session was handed messages in that it keeps (see #deliveredTo). */
const MAX_DELIVERED_PLACES = 64;

/** How many messages the switchboard remembers the receiving session of (see #handedTo). */
const MAX_HANDED_MESSAGES = 2000;

/** A queued message's holder (#214): the session, and whether its runner or its plugin holds it. */
export function queueHolder(sessionId: string, via: "runner" | "plugin"): string {
  return `${via}:${sessionId}`;
}

function splitQueueHolder(holder: string): [string, "runner" | "plugin"] {
  const at = holder.indexOf(":");
  const via = holder.slice(0, at) === "runner" ? "runner" : "plugin";
  return [holder.slice(at + 1), via];
}

/**
 * How long after a message was handed to a session its answers there reply
 * to it by default (docs/messages.md#replies); later, they go as plain messages.
 */
export const REPLY_WINDOW_MS = 10 * 60_000;

/** The attributed posts whose line an edit keeps (see #attributed). */
const MAX_ATTRIBUTED = 2000;

/** A chat and thread, as one key. */
function placeKey(chatId: number, threadId: number | undefined): string {
  return `${chatId}:${threadId ?? ""}`;
}

/** Events that wait only moments: never held for an away target (#225). */
const SHORT_LIVED_EVENTS: ReadonlySet<SessionEvent["type"]> = new Set([
  "widget-query",
  "guard-request",
  "welcome-request",
]);

/** Events a role's `all` dispatch gives every holder a copy of (they need no single answer). */
const FAN_OUT_EVENTS: ReadonlySet<SessionEvent["type"]> = new Set([
  "watch-event",
  "topic-watch-event",
]);

/** Why a `pick` role's chooser is not configured, if it is not: the owner is told. */
function pickUnconfigured(definition: RoleDefinition): string | undefined {
  if (definition.pick === undefined) {
    return "has dispatch pick but no pick: saying where its holder is chosen";
  }
  if (definition.pick.route === "deterministic" && definition.pick.handler === undefined) {
    return "picks its holder by route deterministic but has no handler: to run";
  }
  return undefined;
}

/**
 * What a `pick` role's messages keep their order by: the role and the
 * conversation (the chat, and its thread). Messages in other chats are other
 * conversations: they don't wait for each other's picks.
 */
function pickOrderKey(role: string, chat: ChatRef): string {
  return `${role}\u0000${chat.id}\u0000${chat.threadId ?? ""}`;
}

/** A message as a `pick` role's chooser gets it: people's words, data. */
function pickWorkOfMessage(message: IncomingMessage): PickWork {
  return {
    kind: "message",
    text: message.text,
    from: {
      id: message.from.id,
      ...(message.from.name !== undefined && { name: message.from.name }),
      ...(message.from.username !== undefined && { username: message.from.username }),
    },
    chat: {
      id: message.chat.id,
      type: message.chat.type,
      ...(message.chat.title !== undefined && { title: message.chat.title }),
    },
    ...(message.chat.threadId !== undefined && { thread: message.chat.threadId }),
    ...(message.command !== undefined && { command: message.command.name }),
  };
}

/** A watch's event as a `pick` role's chooser gets it (written by people outside: data); only watch events are picked for. */
function pickWorkOfEvent(event: SessionEvent): PickWork | undefined {
  if (event.type !== "watch-event") {
    return undefined;
  }
  const watched = event.event;
  if (isGithubItemEvent(watched)) {
    const labels = watched.labels.length > 0 ? ` [${watched.labels.join(", ")}]` : "";
    return {
      kind: "event",
      source: "github",
      summary:
        watched.kind === "release"
          ? `${watched.repo} release ${watched.tag ?? ""} published: ${watched.title}${labels}`
          : `${watched.repo} ${watched.kind} #${watched.number} ${watched.action} (${watched.state}): ${watched.title}${labels}`,
      url: watched.url,
    };
  }
  return {
    kind: "event",
    source: watched.source,
    summary: `${watched.target}: ${watched.summary}`,
    ...(watched.url !== undefined && { url: watched.url }),
  };
}

function routedNamesOf(event: SessionEvent): RouteNames | undefined {
  switch (event.type) {
    case "watch-event":
      return routeNames(event.watch);
    case "topic-watch-event":
    case "app-request":
    case "widget-query":
    case "welcome-request":
    case "guard-request":
    case "business-message":
    case "secretary-wake":
      return routeNames(event);
    default:
      return undefined;
  }
}

/** Whether something names a session or a role to route to. */
function named(names: RouteNames | undefined): names is RouteNames {
  return names?.session !== undefined || names?.role !== undefined;
}

/** What is held for a role with no holder attached is kept under this key (never an identity). */
function roleHeldKey(role: string): string {
  return `${ROLE_HELD_PREFIX}${role}`;
}

const ROLE_HELD_PREFIX = "role:";
/** What is kept for the front desk while none is available (#261, answer 3). */
const FRONT_DESK_KEPT = roleHeldKey(FRONT_DESK_ROLE);

/** A held item's message, if it is one (not an event) and readable. */
function parseHeldMessage(text: string): IncomingMessage | undefined {
  try {
    const parsed = JSON.parse(text) as IncomingMessage | { heldEvent: SessionEvent };
    return "heldEvent" in parsed ? undefined : parsed;
  } catch {
    return undefined;
  }
}

/**
 * The note added to a session-message's text for a session whose plugin
 * can't receive the files it hands over: that plugin shows the text only.
 */
export function filesNote(names: readonly string[]): string {
  const listed = names.length === 0 ? "" : ` (${names.join(", ")})`;
  return (
    `\n\n[teleclaude: ${names.length} file(s) came with this message${listed}, but this ` +
    "session's teleclaude plugin is too old to receive files, so they were not handed over. " +
    "Ask the owner to update the plugin, then ask the sender to send them again.]"
  );
}

/** The reply to the owner when a message for a role is held: no holder is attached. */
export function roleOfflineReply(role: string): string {
  return `No session holding ${role} is attached. Your message is held and reaches one when it attaches.`;
}
