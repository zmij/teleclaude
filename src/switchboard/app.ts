import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import {
  type EnvoySend,
  ensureEnvoy,
  envoyAsker,
  envoyRunning,
  tracedEnvoySend,
} from "../envoy/cli.js";
import type {
  AppInfo as ExtensionAppInfo,
  ExtensionButton,
  ObservedEvent,
  ObservedNote,
  PermissionCheck,
  PermissionVerdict,
  ScreenAnswer,
} from "../extension-sdk/index.js";
import { askCustodian, claudeCredentials, OAUTH_TOKEN_ENV } from "../runner/custody.js";
import { type AppsAction, type AppsConfig, followsTarget } from "../shared/apps.js";
import { approveLabel } from "../shared/buttons.js";
import {
  type CodeCommandSpec,
  type DialogEndReason,
  type Invocation,
  parseCodeButtonLabel,
} from "../shared/code-commands.js";
import {
  type BotConfig,
  botFileKey,
  type CommandConfig,
  ConfigError,
  commandUsableIn,
  configuredTargets,
  DEFAULT_PEER_LIMITS,
  DEFAULT_STRANGERS,
  defaultConfigPath,
  dmRoute,
  dmSession,
  ENVIRONMENT_SECTIONS,
  formatLazyBackfill,
  invalidBotError,
  isReservedCommand,
  isTenant,
  type LazyBackfill,
  loadConfig,
  managedBotsPath,
  parseLazyBackfill,
  Secret,
  type StrangersConfig,
  strangerRules,
} from "../shared/config.js";
import { envoyPaths, parseEnvoyFile } from "../shared/envoy.js";
import { excludedBy, messageKind } from "../shared/exclude.js";
import {
  FormatError,
  type Formatted,
  formatText,
  isEntityError,
  linkPreviewOptions,
  stripHtml,
  type TextFormat,
  type TgEntity,
} from "../shared/format.js";
import { formatJobsReport, type JobsReport } from "../shared/jobs.js";
import { describeJoinSource } from "../shared/join-source.js";
import { modelCallTokens } from "../shared/model-call-tokens.js";
import { DEFAULT_UPLOAD_MAX_BYTES, type OneShotLinkSpec } from "../shared/one-shot-links.js";
import { botPaths } from "../shared/paths.js";
import type {
  ButtonsOption,
  DeliveryOption,
  DownloadRequest,
  FormattingOption,
  HealthReport,
  OutgoingFile,
  OwnMessageOutcome,
  OwnMessageRef,
  SenderAccess,
  SendOutcome,
  StatusResult,
  TagDelivery,
  TranscribeRequest,
  TranscribeResult,
} from "../shared/protocol.js";
import {
  type InfoResult,
  MAX_HISTORY_MESSAGES,
  type PollingStopReason,
  RUNNER_COMMANDS,
  type RunnerCommand,
} from "../shared/protocol.js";
import { customEmojiIdOf, reactionText } from "../shared/reactions.js";
import { restartSwitchboard } from "../shared/restart.js";
import { DEFAULT_ROLES, FRONT_DESK_ROLE, type RoleDefinition, rolesText } from "../shared/roles.js";
import { type RouteNames, routeNames } from "../shared/routes.js";
import { type SandboxesConfig, sandboxSocketPath } from "../shared/sandboxes.js";
import { parseSchedule } from "../shared/schedule.js";
import { markSaysSpam, type ScreenMark, type ScreenPath } from "../shared/screen.js";
import { factLines } from "../shared/session-facts.js";
import { formatSettingsReport } from "../shared/settings.js";
import { fullSetName, parseStickersAction, type StickersAction } from "../shared/stickers.js";
import {
  type JobOwner,
  type JobProgram,
  type JobsAction,
  ownerKey,
  parseJobsAction,
  programLabel,
} from "../shared/store-jobs.js";
import { byPriority, type TagWatch } from "../shared/tags.js";
import { defaultTelemetryDir, logFilePath, logFiles } from "../shared/telemetry/files.js";
import { Logger } from "../shared/telemetry/logger.js";
import { queryLogs } from "../shared/telemetry/query.js";
import type { Span } from "../shared/telemetry/traces.js";
import { describeTimer } from "../shared/timers.js";
import { findTopicWatch, type TopicWatchSessionEvent } from "../shared/topic-watch.js";
import type { InstallDeps } from "../shared/transcription-env.js";
import {
  describeSharedUser,
  MAX_USERS_QUANTITY,
  type SharedUserRef,
  type UsersRequestSpec,
} from "../shared/user-requests.js";
import { type BuildInfo, buildLabel, readBuild } from "../shared/version.js";
import { applyGrant, handleAccessRequest } from "./access-requests.js";
import { AdminService } from "./admin.js";
import type { MemberEvent } from "./admin-store.js";
import {
  ALERT_CHECK_INTERVAL_MS,
  ALERT_ERROR_THRESHOLD,
  Alerts,
  pollingStopDetail,
} from "./alerts.js";
import { AppFiles } from "./app-files.js";
import type { AppRecord } from "./app-store.js";
import { appTokenKey } from "./app-tokens.js";
import { AppsHttp } from "./apps-http.js";
import { AppsService, type LinkDelivery } from "./apps-service.js";
import { withAttribution } from "./attribution.js";
import { backfillForm, CHOOSE_PEOPLE, PICK_AT_ONCE } from "./backfill-form.js";
import { BoostService } from "./boosts.js";
import { BotProfileService } from "./bot-profile.js";
import { type BusinessNote, parseEnvoyNoteFileId } from "./business-store.js";
import {
  ChatMigrations,
  configMentions,
  migrationOfMessage,
  migrationPort,
} from "./chat-migration.js";
import { cleanForm } from "./clean-form.js";
import { CodeCommands } from "./code-commands.js";
import { CommandTopics } from "./command-topics.js";
import {
  type AllowGrant,
  type AllowPickButton,
  allowPicker,
  answerCommand,
  grantPicked,
  HANDOFF_USAGE,
  parseHandoffArgs,
  RECENT_FORWARD_MS,
  ROLE_USAGE,
} from "./commands.js";
import { ConfigReloader, sameValue } from "./config-reload.js";
import { type Dialog, type DialogKey, Dialogs, dialogView } from "./dialogs.js";
import { DmThreads, DmTopics, dmTopicIntro, dmTopicPort, sessionRole } from "./dm-topics.js";
import { Drops, type LinkSent } from "./drops.js";
import { EditRelay } from "./edits.js";
import { EnvoyBackfills, parseBackfillArgs } from "./envoy-backfill.js";
import { type EnvoyLoginWatch, type EnvoySetupDeps, envoyForm } from "./envoy-form.js";
import { EnvoyPeerActions } from "./envoy-peer-actions.js";
import { EventRouter } from "./event-router.js";
import {
  type BundledManifest,
  bundledLoader,
  bundledManifests,
  EXTENSION_BUTTON_PREFIX,
  ExtensionHost,
  type ExtensionLoader,
  extensionKeyboard,
  withExtensionPaths,
  withPathManifests,
} from "./extensions.js";
import { parseFanOut } from "./fan-out.js";
import { botMutedText, FloodNotices } from "./flood-gate.js";
import {
  escapeHtml,
  FORM_PROMPT_MS,
  FormEngine,
  type FormMessage,
  type FormMessageButton,
  type FormPort,
  FormRegistry,
  RESTARTING_LINE,
} from "./form-engine.js";
import { GrantGate } from "./grants.js";
import { grantsForm } from "./grants-form.js";
import { GuardService } from "./guard.js";
import { evaluateHealth } from "./health.js";
import { HttpRoutes } from "./http-routes.js";
import { labelImageUsers } from "./image-usage-store.js";
import { checkInitData, webAppKey } from "./init-data.js";
import { type InlineApp, InlineService } from "./inline.js";
import { type ClockJob, JobClock, type TimerFire } from "./jobs.js";
import { KeptBoard } from "./kept-board.js";
import { manageBotForm, parseManageBotStart } from "./manage-bot.js";
import {
  applyManagedAction,
  handleBotsRequest,
  handleManagedBotUpdate,
  type ManagedBotsDeps,
} from "./managed-bots.js";
import { type MediaInfo, mediaOf, toDescription } from "./media.js";
import { downloadMedia, downloadRecordedMedia, sendMedia } from "./media-service.js";
import { MembershipLearner } from "./membership.js";
import { Moderation, secretaryModeration } from "./moderation.js";
import { noticeSilent } from "./notices.js";
import type { LinkPlace } from "./one-shot-links.js";
import { OwnerRequests } from "./owner-requests.js";
import { OwnerTopic } from "./owner-topic.js";
import { PeerGuard, type PeerVerdict, peerGuardNotice } from "./peers.js";
import { PermissionRelay } from "./permission-relay.js";
import { plansForm } from "./plans-form.js";
import { PollManager } from "./polls.js";
import { type ChatReactionList, QueueMarks } from "./queue-marks.js";
import { deliverRestartNotes, type RestartNotice, type RestartRequester } from "./restart-notes.js";
import {
  addressedCommand,
  BOT_COMMANDS,
  type IgnoreReason,
  isEphemeral,
  messageText,
  originName,
  REFUSAL,
  type Route,
  replyTarget,
  route,
  senderName,
  type TgMessage,
  type TgUser,
} from "./routing.js";
import { RuntimeSettings } from "./runtime-settings.js";
import { type HeldHandOver, markOf, parseHeldHandOver } from "./screening.js";
import { Secretary, secretaryCommand } from "./secretary.js";
import { SecretaryDrafts } from "./secretary-drafts.js";
import {
  type AttributionOption,
  type DraftRequest,
  type ForwardRequest,
  frontDeskLimitWarning,
  GoneTopicError,
  type HistoryLookup,
  type IncomingMessage,
  NO_SESSION_REPLY,
  type PreformattedOption,
  type ReplyOption,
  type SessionTopics,
  type ShareDeps,
  SwitchboardServer,
} from "./server.js";
import { sessionsForm, spawnVerbPointer } from "./sessions-form.js";
import { SettingsEditor } from "./settings-edit.js";
import { parseSpawnPrefill, spawnForm } from "./spawn-form.js";
import { StatusBoard } from "./status-message.js";
import { StickerService } from "./stickers.js";
import {
  type AppButtonTarget,
  dataDir,
  KEEP_FOREVER,
  type MessageStore,
  type StoredButton,
} from "./store.js";
import { type JobActor, StoreJobs } from "./store-jobs.js";
import { AccessRequests, StrangerGate } from "./strangers.js";
import { hashtagsOf, matchTags, type TagMatch, tagDelivery, tagRetention } from "./tags.js";
import {
  type CallbackPress,
  callApiAs,
  EPHEMERAL_REPLY_WINDOW_MS,
  type EphemeralSend,
  type InlineKeyboard,
  type InlineSender,
  isGoneTopic,
  type MenuCommand,
  type PollingEnd,
  type ReactionUpdate,
  type TelegramPort,
  type WebhookUpdate,
} from "./telegram.js";
import { TelegramLogin, telegramLoginCallback } from "./telegram-login.js";
import {
  isTelegramLoginCommand,
  onlyTelegramLoginChanged,
  receivedName,
  telegramLoginForm,
} from "./telegram-login-form.js";
import {
  newWebhookSecret,
  parseWebhookInfo,
  telegramWebhookRoute,
  telegramWebhookUrl,
} from "./telegram-webhook.js";
import { SwitchboardTelemetry } from "./telemetry.js";
import type { TimerRecord } from "./timer-store.js";
import { Timers, timerView } from "./timers.js";
import { asTopicDelivery, matchTopic, TopicQueue } from "./topic-watch.js";
import { type CommandRunner, TranscribeError, Transcriber } from "./transcriber.js";
import { Transcription } from "./transcription.js";
import { TypingIndicator } from "./typing.js";
import { OncePerKind, UNRECOGNISED_WINDOW_MS, unrecognisedMessage } from "./unrecognised.js";
import { UpdateLog, updateLogPath } from "./update-log.js";
import { labelRunners, labelUsers, userNamer } from "./usage-store.js";
import {
  defaultRequestText,
  parseUsersShared,
  REMOVE_KEYBOARD,
  type ReplyKeyboardMarkup,
  type ReplyKeyboardRemove,
  requestUsersButton,
  requestUsersKeyboard,
  UserRequests,
} from "./user-requests.js";
import { WebhookServer } from "./webhook-server.js";
import { joinSourceOf, type WelcomePost, WelcomeService } from "./welcome.js";
import { WidgetService } from "./widgets.js";

/**
 * A Claude plan's token from this OS user's custodian (docs/design/credential-custody.md),
 * for a sandbox profile's runner; the custodian runs from the runner's bundle beside this one.
 */
async function custodianPlan(plan: string): Promise<Secret> {
  const script = fileURLToPath(new URL("./teleclaude.mjs", import.meta.url));
  const credentials = await claudeCredentials(plan, (request) =>
    askCustodian(request, { script, start: true }),
  );
  const token = credentials[OAUTH_TOKEN_ENV];
  if (token === undefined) {
    throw new Error(`the custodian gave no token for plan ${plan}`);
  }
  return token;
}

/** How many of a group's latest joins `info` shows. */
const RECENT_JOINS = 5;

/** `info`'s lines for a group's latest joins: who, when, and how they came in. */
export function recentJoins(events: readonly MemberEvent[]): string[] {
  return events.flatMap((event) => {
    if (event.source === undefined) {
      return [];
    }
    const who =
      event.user.username !== undefined
        ? `@${event.user.username}`
        : (event.user.name ?? `user ${event.user.id}`);
    const when = new Date(event.at).toISOString().slice(0, 16).replace("T", " ");
    return [`${who} (id ${event.user.id}), ${when} UTC: ${describeJoinSource(event.source)}`];
  });
}

/** What someone without access is told when they press a button. */
export const BUTTON_NOT_ALLOWED = "Only people allowed to use this bot can press these buttons.";
/** What someone is told when they press an inline card's button that isn't theirs to press. */
export const INLINE_CARD_NOT_YOURS = "Only the person who posted this can press its buttons.";
/** What someone other than the owner is told when they press an owner-only button. */
export const BUTTON_OWNER_ONLY = "Only the bot's owner can do this.";
/** What a press on buttons already answered (sent with `once`) is told. */
export const BUTTON_ALREADY_ANSWERED = "This was already answered.";

/** The presser as the store and events keep them. */
function pressUser(from: CallbackPress["from"]): { id: number; name?: string; username?: string } {
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  return {
    id: from.id,
    ...(name !== "" && { name }),
    ...(from.username !== undefined && { username: from.username }),
  };
}

/**
 * The thread to answer in: set only for topic messages (forum topics and
 * private-chat threads), since Telegram rejects a thread id elsewhere.
 */
export function threadOf(message: TgMessage): number | undefined {
  return message.is_topic_message ? message.message_thread_id : undefined;
}

/**
 * A sandbox session's brief, flag or digest (#409) as the owner sees it, in the session's
 * topic of their DM: its name, then its own words (the sandbox's text, plain).
 */
export function sandboxBriefText(
  label: string,
  as: "brief" | "flag" | "digest",
  text: string,
): string {
  if (as === "digest") {
    return `🗞 Digest of ${label}: ${text}`;
  }
  return as === "brief" ? `📝 ${label}: ${text}` : `❗ ${label} needs you: ${text}`;
}

/** A person's display name for a code command's call, when they have one. */
function nameOf(user: TgUser): { name?: string } {
  const name = senderName(user);
  return name === undefined || name === "" ? {} : { name };
}

/** What linked runners add to the owner's menu (server.ts reports it). */
export interface RunnerMenu {
  /** A linked runner takes the harness commands ({@link RUNNER_COMMANDS}). */
  offered: boolean;
  /** The runner sessions' own commands and skills as `h_` commands (`runner-commands`). */
  session: readonly RunnerCommand[];
  /** The bot has sandboxes: the owner's commands for its sessions ({@link SANDBOX_COMMANDS}). */
  sandboxes?: boolean;
}

/**
 * The owner's commands for sandbox sessions, in a session's topic of their DM: the
 * switchboard's own, listed in the owner's menu when the bot has sandboxes.
 */
export const SANDBOX_COMMANDS: readonly { command: string; description: string }[] = [
  {
    command: "brief",
    description:
      "Briefs of the session's work in its topic: /brief [on|off] (in a session's topic)",
  },
  {
    command: "digest",
    description: "A sandbox session's digest of its work since the last one (in its topic)",
  },
];

/**
 * The clock's name for a sandbox profile's scheduled digest (#409): `sandbox-digest:<profile>`.
 * The colon keeps it apart from the config's job names.
 */
export const DIGEST_JOB_PREFIX = "sandbox-digest:";

/** Telegram's most commands in one menu. */
export const MAX_MENU_COMMANDS = 100;

/**
 * What the owner's menu lists after its own commands (`base`): the runner's
 * harness commands while one is linked, then the runner sessions' `h_`
 * commands, never in place of a command of the same name. Telegram takes at
 * most {@link MAX_MENU_COMMANDS}: what doesn't fit is cut from the end, so
 * the `h_` commands go first, last ones first (in the order Claude Code
 * lists them).
 */
/**
 * The owner's commands that are in no {@link BOT_COMMANDS} entry, because they aren't
 * routed as the switchboard's own: `/plans` opens the plans dialogue in the owner's
 * private chat, and in a session's topic stays the runner's; `/envoy` opens the dialogue of the
 * Telegram account the bot uses through the envoy, or its setup when the bot uses none yet;
 * `/telegram_login` sets up Log In with Telegram for the apps' pages.
 */
export const OWNER_MENU_COMMANDS: readonly MenuCommand[] = [
  { command: "plans", description: "The bot's plans: usage, log in, capabilities" },
  { command: "envoy", description: "Your Telegram account the envoy logs in to" },
  { command: "backfill", description: "Import your private chats' history into the record" },
  { command: "telegram_login", description: "Log In with Telegram for the apps: set up, status" },
];

/**
 * The owner's menu commands for this bot: `/backfill` only when it has an envoy account and
 * keeps secretary mode's record (it still answers without them, saying what is missing).
 */
export function ownerMenuCommands(bot: Pick<BotConfig, "envoy" | "secretary">): MenuCommand[] {
  return OWNER_MENU_COMMANDS.filter(
    ({ command }) =>
      command !== "backfill" || (bot.envoy?.account !== undefined && bot.secretary !== undefined),
  );
}

export function runnerMenu(base: readonly MenuCommand[], runner: RunnerMenu): MenuCommand[] {
  const taken = new Set(base.map(({ command }) => command));
  const extra: MenuCommand[] = [];
  const add = ({ command, description }: { command: string; description: string }) => {
    if (!taken.has(command) && base.length + extra.length < MAX_MENU_COMMANDS) {
      taken.add(command);
      extra.push({ command, description });
    }
  };
  if (runner.sandboxes === true) {
    SANDBOX_COMMANDS.forEach(add);
  }
  if (runner.offered) {
    RUNNER_COMMANDS.forEach(add);
    runner.session.forEach(add);
  }
  return extra;
}

/**
 * Command menus by target: everyone's private chats and groups list the
 * commands anyone with access may use; the owner's private chat lists all,
 * and the runner's harness commands while a runner that takes
 * them is linked, with the runner sessions' `h_` commands ({@link runnerMenu};
 * never in place of a command of the same name). Menus are only a display;
 * every command is checked when it runs.
 */
async function publishMenus(
  telegram: TelegramPort,
  bot: BotConfig,
  commands: ReadonlyMap<string, CommandConfig>,
  log: (line: string) => void,
  runner: RunnerMenu = { offered: false, session: [] },
): Promise<void> {
  // The bot's own commands (/start first), then teleclaude's. In groups,
  // teleclaude's commands and configured ones marked so are ephemeral: only
  // their sender and the bot see them, and the answer.
  const sorted = [...commands].sort(([a], [b]) => (a === "start" ? -1 : b === "start" ? 1 : 0));
  // Commands only the owner may run go in the owner's own menu alone; each
  // command in the menus of the kinds of chat it may be used in (`where`).
  const configured = (inGroups: boolean, owner = false): MenuCommand[] =>
    sorted
      .filter(([, spec]) => owner || spec.ownerOnly !== true)
      .filter(([, spec]) => commandUsableIn(spec.where, inGroups ? "group" : "private"))
      .map(([command, { description, ephemeral }]) => ({
        command,
        description,
        ...(inGroups && ephemeral === true && { ephemeral: true }),
      }));
  const entries = Object.entries(BOT_COMMANDS);
  const toMenu = (list: typeof entries, inGroups: boolean): MenuCommand[] =>
    list.map(([command, { description }]) => ({
      command,
      description,
      ...(inGroups && { ephemeral: true }),
    }));
  const forEveryone = entries.filter(([, spec]) => !spec.ownerOnly);
  // Commands the switchboard answers for the owner without routing them as its own
  // (in a session's topic they stay the runner's), listed in the owner's menu alone.
  const ownerBase = [
    ...configured(false, true),
    ...toMenu(entries, false),
    ...ownerMenuCommands(bot).filter(({ command }) => !commands.has(command)),
  ];
  const harness = runnerMenu(ownerBase, {
    ...runner,
    sandboxes: bot.sandboxes !== undefined && !bot.setupMode,
  });
  const menus = [
    {
      commands: [...configured(false), ...toMenu(forEveryone, false)],
      scope: { type: "all_private_chats" } as const,
    },
    {
      commands: [...configured(true), ...toMenu(forEveryone, true)],
      scope: { type: "all_group_chats" } as const,
    },
    // No owner yet in setup mode, so no owner's menu either.
    ...(bot.setupMode
      ? []
      : [
          {
            commands: [...ownerBase, ...harness],
            scope: { type: "chat", chat_id: bot.ownerId } as const,
            trimmable: harness.length,
          },
        ]),
  ];
  for (const menu of menus) {
    const { scope } = menu;
    // Telegram can refuse a menu under 100 commands as too much (its whole
    // size counts too): then the runner's entries are cut from the end, a
    // quarter at a time, until it takes the menu.
    let commands = menu.commands;
    let trimmable = "trimmable" in menu ? menu.trimmable : 0;
    for (;;) {
      try {
        await telegram.setCommands(commands, scope);
        if (commands.length < menu.commands.length) {
          log(
            `menu: Telegram took ${commands.length} of the owner's ${menu.commands.length} commands; the last runner ones are left out`,
          );
        }
        break;
      } catch (error) {
        const message = (error as Error).message;
        if (/BOT_COMMANDS_TOO_MUCH/.test(message) && trimmable > 0) {
          const cut = Math.max(1, Math.ceil(trimmable / 4));
          trimmable -= cut;
          commands = commands.slice(0, commands.length - cut);
          continue;
        }
        log(`publishing the ${scope.type} command menu failed: ${message}`);
        break;
      }
    }
  }
}

/**
 * The bot's commands: the configured ones, then those the attached session's
 * project adds (a project's command replaces a configured one of that name).
 */
export function mergeCommands(
  configured: ReadonlyMap<string, CommandConfig>,
  project: Record<string, CommandConfig>,
  apps: ReadonlyMap<string, { description: string; app: string }> = new Map(),
  extensions: readonly {
    name: string;
    extension: string;
    description: string;
    access?: "access" | "owner";
  }[] = [],
): ReadonlyMap<string, CommandConfig> {
  // Extensions' and apps' commands never replace a configured or project command.
  return new Map<string, CommandConfig>([
    ...extensions.map(
      (command) =>
        [
          command.name,
          {
            description: command.description,
            extension: command.extension,
            ...(command.access === "owner" && { ownerOnly: true }),
          },
        ] as const,
    ),
    ...apps,
    ...configured,
    ...Object.entries(project),
  ]);
}

/** The reaction a collected (forwarded, not delivered) message gets. */
export const COLLECTED_REACTION = "👀";
/** The reaction a forwarded message gets once the session has read it through history. */
export const READ_REACTION = "👌";
/** The reaction a message delivered to the session gets: seen, being handled. */
export const DELIVERED_REACTION = "👀";
/** What that reaction turns into once the session answers in the chat. */
export const ANSWERED_REACTION = "👌";

/**
 * A history request for what came after an instruction, made right after it,
 * waits for the forwards Telegram sends after a comment (one by one, some
 * 50-150 ms apart): until the chat has been quiet for `quietMs`, at most
 * `maxMs` after the instruction.
 */
export interface ForwardBurst {
  quietMs: number;
  maxMs: number;
}

export const FORWARD_BURST: ForwardBurst = { quietMs: 700, maxMs: 5000 };

/** How long a reaction event waits for its custom emoji to be looked up. */
export const CUSTOM_EMOJI_WAIT_MS = 3000;

/** The error a session gets when Telegram refuses a custom emoji reaction. */
export const CUSTOM_REACTION_REFUSED =
  "Telegram refused this custom emoji here: it must already be on the message or be allowed in the chat";

/**
 * Unaddressed group messages a watched tag may still deliver: not addressed
 * to the bot, addressed by someone without access, or forwarded (as data).
 */
/** Telegram's service message about a forum topic: created, edited, closed or reopened. */
function isTopicService(message: TgMessage): boolean {
  return (
    message.forum_topic_created !== undefined ||
    message.forum_topic_edited !== undefined ||
    message.forum_topic_closed !== undefined ||
    message.forum_topic_reopened !== undefined
  );
}

const TAG_DISPATCH_REASONS: ReadonlySet<IgnoreReason> = new Set<IgnoreReason>([
  "not-addressed",
  "not-allowed",
  "forwarded",
  // A peer bot's unaddressed message: its tags count, as data; the loop guards apply.
  "peer-not-addressed",
]);

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms).unref());

/** How long the bot's administrator status in a chat is remembered. */
export const ADMIN_STATUS_TTL_MS = 60_000;

/** Margin under Telegram's 15 s window for replying to an ephemeral message. */
const EPHEMERAL_REPLY_MARGIN_MS = 2_000;

/** How long the switchboard waits before trying again to turn on topics in private chats. */
const ENABLE_TOPICS_RETRY_MS = 10 * 60_000;

/** How long a backlog of late messages in a chat must be quiet before it is summarised. */
export const STALE_SETTLE_MS = 2_000;

/** Messages arriving later than this are delivered with their age. */
export const LATE_DELIVERY_MS = 60_000;

/** At most this many edited messages wait for their edit to be passed on (`deliver-edits`). */
const MAX_EDITS_WAITING = 500;

/** What a chat is told when messages arrived too late to act on. */
export function staleNotice(count: number): string {
  return `I was offline; ${count} earlier message${count === 1 ? " is" : "s are"} kept for the session, but not acted on automatically.`;
}

/** Telegram's limit for a photo caption; a longer response text follows the picture. */
export const PHOTO_CAPTION_CHARS = 1024;

/**
 * A t.me link that opens a topic: `t.me/c/<id>/<thread>` in a supergroup
 * (its id without the -100 prefix), `t.me/<bot>/<thread>` in the bot's
 * private chats (Bot API 10.5). None for basic groups, which have no topics.
 */
export function topicLink(
  chatId: number,
  threadId: number,
  botUsername: string,
): string | undefined {
  if (chatId > 0) {
    return `https://t.me/${botUsername}/${threadId}`;
  }
  const id = String(-chatId);
  return id.startsWith("100") && id.length > 3
    ? `https://t.me/c/${id.slice(3)}/${threadId}`
    : undefined;
}

/** How often the switchboard deletes messages past their retention. */
export const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

export interface SwitchboardDeps {
  bot: BotConfig;
  telegram: TelegramPort;
  store: MessageStore;
  socketPath: string;
  /** Called when a session or ctl asks the switchboard to stop (`/teleclaude restart`). */
  onShutdown?: (requestedBy: string, reason?: string) => void;
  log: (line: string) => void;
  /** Structured events (OpenTelemetry log records); without it they go to `log` as text. */
  logger?: Logger;
  /** Metrics and spans (main writes them to OTLP files; tests may leave it out). */
  telemetry?: SwitchboardTelemetry;
  /** How long "typing…" is shown without an answer; defaults to five minutes. */
  typingTimeoutMs?: number;
  /** How the managed transcription environment is installed (tests fake the programs). */
  transcriptionInstall?: InstallDeps;
  /** How long after-instruction history waits for forwards (tests shorten it). */
  forwardBurst?: Partial<ForwardBurst>;
  /** How often owner alerts re-check their conditions (tests shorten it). */
  alertCheckIntervalMs?: number;
  /**
   * Tells the owner through the bot named in `alerts.via` (its switchboard's `bot-alert`)
   * that Telegram's flood control mutes this bot; main wires it when `via` is set.
   */
  alertVia?: (alert: { bot: string; until: number; detail: string }) => Promise<void>;
  /** How long status-message updates are coalesced (ms); tests shorten it. */
  statusDebounceMs?: number;
  /** How long a backlog must be quiet before it is summarised (tests shorten it). */
  staleSettleMs?: number;
  /** How long admin actions wait for the owner's confirmation (tests use a short one). */
  confirmTimeoutMs?: number;
  /** Widget timing, for tests: when unanswered requests are answered, update spacing. */
  widgetTiming?: { autoAnswerMs?: number; updateIntervalMs?: number; inertAfterMs?: number };
  /** The running build (tests give one; otherwise read from the plugin folder). */
  build?: BuildInfo;
  /** The systemd scope the switchboard runs in, if the launcher gave it one. */
  scope?: string;
  /** Run by its service (`teleclaude service install --switchboard`). */
  service?: boolean;
  /** The clock for health and uptime (tests fake it). */
  now?: () => number;
  /** Runs the transcriber, and the command it runs (tests fake both). */
  transcribeRun?: CommandRunner;
  transcribeCommand?: readonly string[];
  /** Managed bots: the config file (managed-bots.yaml sits next to it); tests use a temp dir. */
  configFile?: string;
  /** Calls the Bot API as a managed bot, with its token (tests fake it). */
  callAs?: (token: Secret, method: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Stops a bot's switchboard so it starts again with a new token (tests fake it). */
  restartBot?: (canonicalName: string) => Promise<void>;
  /**
   * Reads the bot's config again for a reload (default: the config file and
   * its settings files, through the config parser; tests give their own).
   */
  reloadBotConfig?: () => Promise<BotConfig>;
  /** Loads extensions by name (tests load their own; default the bundled dist/extensions). */
  loadExtension?: ExtensionLoader;
  /** The bundled extensions' manifests (default: read from dist/extensions). */
  bundledExtensions?: ReadonlyMap<string, BundledManifest>;
  /** Where extensions keep their storage (tests use a temp dir; default the data dir). */
  extensionDataDir?: string;
  /** Where app snapshots are kept (tests use a temp dir; default the data dir's apps/<bot>). */
  appsDir?: string;
  /**
   * The update log of webhook deliveries (update-log.ts; default the data dir's
   * <bot>.updates.ndjson). Given, it is also read when polling, for what a
   * webhook run left undone.
   */
  updateLogFile?: string;
  /** Where model tools' results for apps are kept (default: the data dir's apps-files/<bot>). */
  appsFilesDir?: string;
  /** Where files that come through upload links land (default: the data dir's uploads/<bot>). */
  uploadsDir?: string;
  /** Where secrets that come through secret links are written (default: the data dir's secrets/<bot>). */
  secretsDir?: string;
  /** Where code commands keep their files (tests use a temp dir; default the data dir's commands/<bot>). */
  commandsDir?: string;
  /** Where files handed between sessions are kept (tests use a temp dir; default the data dir's hand-offs/<bot>). */
  handOffsDir?: string;
  /** The command SDK module handlers import (TELECLAUDE_SDK); main.ts finds it next to the bundle. */
  commandSdkPath?: string;
  /** How the shared socket checks its folder and peers (tests replace them). */
  shareDeps?: ShareDeps;
  /**
   * A custody plan's token for a sandbox profile's runner (docs/design/sandboxes.md);
   * default: asked of this OS user's custodian, started when none runs.
   */
  sandboxPlan?: (plan: string) => Promise<Secret>;
  /**
   * This OS user's envoy, as `/envoy`'s setup reaches it (docs/envoy.md#setting-it-up); default:
   * its socket, starting it (`dist/envoy.mjs` beside this bundle) when none runs, and
   * `envoy.yaml` in the user's config folder.
   */
  envoy?: { send: EnvoySend; running(): Promise<boolean>; file: string };
}

export interface Switchboard {
  server: SwitchboardServer;
  transcription: Transcription;
  stop(): Promise<void>;
}

/**
 * Wires Telegram, the routing rules, the message store and the IPC server
 * together. Every received message is stored; forwarded ones go to the
 * attached session, and private messages from strangers are refused.
 */
export async function startSwitchboard(deps: SwitchboardDeps): Promise<Switchboard> {
  const { bot, store, log } = deps;
  const now = deps.now ?? Date.now;
  // Creators have DM and group access because the config lists them
  // (docs/design/sandboxes.md); the store counts them in every access check.
  store.setConfiguredAccess(
    [...(bot.sandboxes?.creators.values() ?? [])].map(({ id, name }) => ({ id, name })),
    now(),
  );
  // In private chats with topics, messages that name no thread go to the topic
  // the owner last wrote in (owner-topic.ts) in the owner's chat, else to the
  // chat's General topic; the owner's chat also gets a Status topic for the
  // pinned status board (dm-topics.ts).
  const ownerTopic = new OwnerTopic(bot.ownerId, () =>
    store.lastThreadFrom(bot.ownerId, bot.ownerId),
  );
  const dmTopics = new DmTopics({
    ownerId: bot.ownerId,
    disabled: bot.dmTopics === false,
    noStatus: bot.dmTopics !== false && bot.dmTopics?.status === false,
    topicsEnabled: async () => (await deps.telegram.describeBot()).topicsEnabled,
    hasDmAccess: (userId) => {
      const access = store.accessOf(userId, bot.ownerId);
      return access === "owner" || access === "dm" || access === "both";
    },
    create: async (chatId, name) => {
      const topic = (await deps.telegram.callApi("createForumTopic", {
        chat_id: chatId,
        name,
      })) as { message_thread_id?: unknown } | undefined;
      if (typeof topic?.message_thread_id !== "number") {
        throw new Error("Telegram returned no topic");
      }
      return topic.message_thread_id;
    },
    // Telegram clients hide a topic with no message in it, so every topic the
    // switchboard creates gets a first message (#225).
    intro: async (chatId, threadId, role, name) => {
      const text = dmTopicIntro(
        role,
        name,
        chatId === bot.ownerId,
        server.attachedLabel,
        role.startsWith("session:") && server.ownerWalledOff(role.slice("session:".length)),
      );
      const [messageId] = await deps.telegram.send(chatId, text, { threadId, silent: true });
      if (role === "general" && chatId === bot.ownerId && messageId !== undefined) {
        // Edited to name the new front desk when it moves (#225, step 5).
        store.recordIntroMessage(chatId, messageId, text, threadId, now());
        await deps.telegram.callApi("pinChatMessage", {
          chat_id: chatId,
          message_id: messageId,
          disable_notification: true,
        });
      }
    },
    sessionName: (identity) => store.sessions.identity(identity)?.name,
    store: store.dmTopics,
    now,
    log,
  });
  const dmThreads = new DmThreads(bot.ownerId, ownerTopic, dmTopics);
  // Threaded DMs per session (#225, step 3): with a second session attached,
  // the switchboard turns the bot's private-chat topics on (unless `dm-topics` is
  // off), once; a failed try waits ENABLE_TOPICS_RETRY_MS.
  let enableFailedAt: number | undefined;
  const sessionTopics: SessionTopics = {
    enable: async () => {
      if (dmTopics.disabled) {
        return false;
      }
      if (await dmTopics.threaded(bot.ownerId)) {
        return true;
      }
      if (enableFailedAt !== undefined && now() - enableFailedAt < ENABLE_TOPICS_RETRY_MS) {
        return false;
      }
      try {
        await deps.telegram.setMySettings({ hasTopics: true });
      } catch (error) {
        enableFailedAt = now();
        log(`turning on topics in private chats failed: ${(error as Error).message}`);
        return false;
      }
      enableFailedAt = undefined;
      dmTopics.markEnabled();
      log("several sessions attached: topics in private chats turned on");
      return true;
    },
    ensure: (identity, name, adoptNamed) => dmTopics.sessionTopic(identity, name, adoptNamed),
    known: (identity) => dmTopics.known(bot.ownerId, sessionRole(identity)),
    identityOf: (threadId) => dmTopics.sessionOf(threadId),
    status: () => dmTopics.thread(bot.ownerId, "status"),
    adopt: (identity, threadId) => dmTopics.adopt(identity, threadId),
    named: (name) => dmTopics.namedKnown(name),
    forgetNamed: (threadId) => dmTopics.forgetNamed(threadId),
    recreate: (identity) => dmTopics.recreate(bot.ownerId, sessionRole(identity)),
    othersKnown: (identity) => dmTopics.hasOtherSession(identity),
  };
  // A group that became a supergroup (#438): its rows move to the new id and
  // the owner is told once; a send to the old id goes again to the new one.
  const migrations = new ChatMigrations({
    move: ({ from, to }) => store.moveChat(from, to),
    title: ({ from, to }) => store.chatTitle(to, from),
    configMentions: (id) => configMentions(bot, id),
    tellOwner: async (text) => {
      await sendText(bot.ownerId, text, undefined, "switchboard", {
        silent: noticeSilent("chat-migrated", bot.quietNotices),
      });
    },
    log,
  });
  const telegram = migrationPort(dmTopicPort(deps.telegram, dmThreads), async (migration) => {
    try {
      await migrations.handle(migration);
    } catch (error) {
      log(`moving chat ${migration.from} to ${migration.to} failed: ${(error as Error).message}`);
    }
  });
  /**
   * A message outside every topic of a private chat with topics is General's,
   * where the switchboard's own answers go and where Telegram reports the
   * person's replies there: it takes General's thread id, so one topic is never
   * two keys (a dialogue opened by a command outside the topics, answered by a
   * reply in General). Other messages are left as they are.
   */
  const withGeneralThread = async (message: TgMessage): Promise<TgMessage> => {
    if (message.chat.type !== "private" || message.is_topic_message === true) {
      return message;
    }
    const general = dmTopics.known(message.chat.id, "general");
    if (general === undefined || !(await dmTopics.threaded(message.chat.id))) {
      return message;
    }
    return { ...message, is_topic_message: true, message_thread_id: general };
  };
  // Metrics and spans; tests that don't care get an in-memory one that writes nothing.
  const telemetry = deps.telemetry ?? new SwitchboardTelemetry();
  /** Spans of admin actions waiting for the owner's confirmation, by action id. */
  const adminSpans = new Map<number, Span>();
  /** Records a sent message in the audit trail, and counts it. */
  /**
   * Tells the extensions that observe what the bot sees (`sdk.observe`); set
   * once they have started, and only when one of them asked.
   */
  let observe: ((event: ObservedEvent) => void) | undefined;
  /** The peer bots' loop guards (peers.ts); this bot's own group messages count as a bot speaking. */
  const peerGuard = new PeerGuard(bot.peers ?? DEFAULT_PEER_LIMITS, bot.alerts.cooldownMs, now);
  const recordSent = (given: Parameters<MessageStore["recordSent"]>[0]): void => {
    // A send to a group that became a supergroup went to its new id (chat-migration.ts).
    const movedTo = migrations.movedTo(given.chatId);
    const sent = movedTo === undefined ? given : { ...given, chatId: movedTo };
    if (sent.chatId < 0 && sent.messageIds.length > 0 && sent.ephemeralTo === undefined) {
      peerGuard.spoke(sent.chatId);
    }
    // The session it went out for, so the store (and the knowledge parties) can name it.
    const session = sent.by === "switchboard" ? undefined : server.requesterSession;
    store.recordSent({ ...sent, ...(session !== undefined && { session }) });
    telemetry.sent(sent.by === "switchboard" ? "switchboard" : "session", sent.messageIds.length);
    if (observe !== undefined && sent.ephemeralTo === undefined && sent.messageIds.length > 0) {
      observe({
        type: "sent",
        chatId: sent.chatId,
        kind: sent.media?.kind ?? "text",
        ...(sent.threadId !== undefined && { threadId: sent.threadId }),
        messageIds: sent.messageIds,
        ...(sent.replyTo !== undefined && { replyTo: sent.replyTo }),
        at: now(),
        text: sent.text,
        ...(session !== undefined && { session }),
      });
    }
  };
  const events =
    deps.logger ?? new Logger({ level: "debug", sinks: [(record) => log(record.body)] });
  const startedAt = now();
  const build = deps.build ?? readBuild();
  // Event-loop delay for health: sampled continuously, p99 since the last health check.
  const loopDelay = monitorEventLoopDelay({ resolution: 20 });
  loopDelay.enable();
  if (bot.telegram?.apiRoot !== undefined) {
    // The root is no secret (the config refuses credentials in it); the key never goes in a line.
    events.info(
      "telegram.api_root",
      isTenant(bot)
        ? "a tenant: Bot API calls go to its router, with the tenant's key"
        : "Bot API calls go to another Bot API server than Telegram's",
      { api_root: bot.telegram.apiRoot, tenant: isTenant(bot) },
    );
    if (isTenant(bot) && bot.apps !== undefined) {
      events.warn(
        "apps.tenant_launch_data",
        "a tenant checks Mini App launch data with its key, and Telegram signs it with the bot token: launches fail until its router signs them again for the tenant (docs/design/tenants.md#mini-apps)",
      );
    }
  }
  const identity = await telegram.identify();
  events.info("telegram.identity", "connected to Telegram", { bot_id: identity.id });
  // The bot the store last ran with: a config key given another bot's token keeps its store,
  // whose business connections are then the old bot's (Secretary.settleBots).
  const lastBotId = store.settings.lastBotId();
  if (lastBotId !== undefined && lastBotId !== identity.id) {
    events.warn(
      "telegram.bot_changed",
      "this bot's token now belongs to another bot than the store last ran with; the old bot's business connections are kept but not used",
      { bot_id: identity.id, previous_bot_id: lastBotId },
    );
  }
  store.settings.setLastBotId(identity.id, now());
  // Groups the bot was added to while the switchboard was not running have no
  // membership record; the first update from one asks Telegram.
  const membership = new MembershipLearner({
    lookup: (chatId) => telegram.describeGroup(chatId, identity.id),
    membership: (chatId) => store.admin.membership(chatId),
    setMembership: (m) => store.admin.setMembership(m),
    report: (outcome) => {
      if (outcome.kind === "learned") {
        events.info("membership.learned", "learned the bot's membership of a group", {
          chat_id: outcome.chatId,
          status: outcome.status,
        });
      } else {
        events.warn(
          "membership.lookup_failed",
          "looking up the bot's membership of a group failed",
          {
            chat_id: outcome.chatId,
            error: outcome.error,
          },
        );
      }
    },
    now,
  });

  // Stickers (#163): sticker files and the bot's sticker sets, for sessions (and code commands, #165).
  const stickers = new StickerService({
    telegram,
    store: store.stickers,
    botUsername: () => identity.username,
    ownerId: bot.ownerId,
    mediaFor: (chatId, messageId) => store.mediaFor(chatId, messageId),
    defaultChat: () => bot.ownerId,
    recordSent,
    // Code commands' stickers and photos for inline answers (inline.sticker-stash: where they go).
    stash: { store: store.stickerStash, via: () => bot.inline?.stickerStash ?? "owner" },
  });

  // Mini Apps (apps:), created with the webhook listener they are served on.
  let apps: AppsService | undefined;
  const commands = () =>
    mergeCommands(
      bot.commands,
      server.attachedCommands,
      apps?.commands(),
      extensions.telegramCommands(),
    );
  // Menu updates run one at a time, so the last change wins.
  let menus = Promise.resolve();
  // A linked runner takes the harness commands, and its session's h_ commands:
  // the owner's menu lists them (server.ts sets it).
  let runnerCommands: RunnerMenu = { offered: false, session: [] };
  const updateMenus = (): void => {
    menus = menus.then(() => publishMenus(telegram, bot, commands(), log, runnerCommands));
  };

  // The owner's latest forwarded message, so `/allow` can follow a forward.
  let recentForward: { message: TgMessage; at: number } | undefined;

  // "typing…" in a chat from the moment a message goes to the session until
  // the session answers there, or the time limit passes. A chat action the
  // session asks for (chat_action) uses the same indicator: one status per
  // chat and thread, the latest wins, and the bot's next message ends it.
  const transcription = new Transcription(bot.transcribe, log, deps.transcriptionInstall);
  const typing = new TypingIndicator(
    (chatId, threadId, action) => telegram.sendTyping(chatId, threadId, action),
    {
      ...(deps.typingTimeoutMs !== undefined && { timeoutMs: deps.typingTimeoutMs }),
      log,
    },
  );

  // "recording a voice message…" while a note is being transcribed.
  const recording = new TypingIndicator(
    (chatId, threadId, action) => telegram.sendTyping(chatId, threadId, action),
    { log },
  );
  // The owner's backfill through the envoy (docs/envoy.md#backfill): a run's progress is one
  // message in the owner's chat, sent, then edited as it goes (its notes' transcription may go on
  // while the next run reads: each run has its own).
  const backfillMessages = new Map<string, number>();
  let backfillQueue: Promise<unknown> = Promise.resolve();
  // The /backfill dialogues following the owner's run: told its closing line when it ends.
  const backfillEnded = new Set<(html: string) => void>();
  const envoyBackfills = new EnvoyBackfills({
    send: (account, event) => server.sendEnvoy(account, event),
    importHistory: (account, messages, at) => store.business.importHistory(account, messages, at),
    // The exclusions in force, the owner's runtime ones over the config's.
    secretary: () => secretary.inForce(),
    progress: (html, threadId, run) => {
      const next = backfillQueue.then(async () => {
        const backfillMessage = backfillMessages.get(run);
        if (backfillMessage === undefined) {
          const sent = (await telegram.callApi("sendMessage", {
            chat_id: bot.ownerId,
            ...(threadId !== undefined && { message_thread_id: threadId }),
            text: html,
            parse_mode: "HTML",
          })) as { message_id?: unknown };
          if (typeof sent.message_id === "number") {
            backfillMessages.set(run, sent.message_id);
          }
          return;
        }
        await telegram.callApi("editMessageText", {
          chat_id: bot.ownerId,
          message_id: backfillMessage,
          text: html,
          parse_mode: "HTML",
        });
      });
      backfillQueue = next.catch(() => undefined);
      return next;
    },
    progressDone: (html) => {
      for (const ended of [...backfillEnded]) {
        ended(html);
      }
    },
    progressClosed: (run) => {
      backfillQueue = backfillQueue.then(() => {
        backfillMessages.delete(run);
      });
    },
    log,
    tracer: telemetry.tracer,
    now,
    // The config's `envoy.lazy-backfill` wins over the owner's setting (`/backfill`); off until set.
    lazySetting: () => {
      const configured = reloader.current.envoy?.lazyBackfill;
      return configured ?? storedLazyBackfill();
    },
    backfilled: {
      since: (account, chatId) => store.business.backfilledSince(account, chatId),
      record: (account, chatId, since, at) =>
        store.business.recordBackfilled(account, chatId, since, at),
    },
    notify: async (html) => {
      await telegram.callApi("sendMessage", {
        chat_id: bot.ownerId,
        text: html,
        parse_mode: "HTML",
        disable_notification: noticeSilent("envoy", bot.quietNotices),
      });
    },
    includeUserIds: bot.telemetry.includeUserIds,
    // What a run imported goes on to the extensions (knowledge reads it for concerns).
    imported: (chats, since, until) =>
      observe?.({
        type: "secretary-imported",
        chats,
        ...(since !== undefined && { since }),
        until,
        at: now(),
      }),
    // The notes an owner's run imports, transcribed beside the reading when the owner asks
    // (docs/envoy.md#transcribing-the-notes): through the secretary role's path, so a stored
    // transcript is reused and a note the knowledge extension transcribes meanwhile runs once.
    ...(bot.transcribe !== undefined && {
      transcription: {
        wants: (chatId: number, messageId: number) => {
          const note = store.business.note(chatId, messageId);
          return (
            note !== undefined &&
            note.media.transcript === undefined &&
            (note.ownerId === undefined || note.ownerId === bot.ownerId) &&
            transcriber.accepts(note.media)
          );
        },
        transcribe: async (chatId: number, messageId: number) => {
          await secretaryNoteTranscript(chatId, messageId, false);
        },
      },
    }),
  });
  /** The owner's lazy backfill setting as `/backfill` stored it; off when never set or unreadable. */
  const storedLazyBackfill = (): LazyBackfill => {
    const stored = store.settings.lazyBackfill();
    if (stored === undefined) {
      return { on: false };
    }
    try {
      return parseLazyBackfill(stored, "the stored lazy backfill");
    } catch (error) {
      log(`the stored lazy backfill is unreadable (${(error as Error).message}): off`);
      return { on: false };
    }
  };
  const transcriber = new Transcriber({
    config: bot.transcribe,
    state: () => transcription.state(),
    // A backfilled note's file is the envoy's to download, not the Bot API's.
    download: (fileId, destination) => {
      const envoyNote = parseEnvoyNoteFileId(fileId);
      return envoyNote === undefined
        ? telegram.downloadFile(fileId, destination)
        : envoyBackfills.download(
            envoyNote.account,
            envoyNote.chatId,
            envoyNote.messageId,
            destination,
          );
    },
    ...(deps.transcribeRun !== undefined && { run: deps.transcribeRun }),
    ...(deps.transcribeCommand !== undefined && { command: deps.transcribeCommand }),
    log,
  });

  /**
   * The text of a stored voice or video note: the stored transcript when there
   * is one (a failed attempt is retried only when asked), else a new run,
   * with "recording…" shown in the chat meanwhile (unless `quiet`: a
   * backfill's, in the background). Failed runs are stored too.
   */
  const transcribeNote = async (
    chatId: number,
    messageId: number,
    retry: boolean,
    threadId: number | undefined = store.threadOf(chatId, messageId),
    quiet = false,
  ): Promise<TranscribeResult> => {
    if (messageId === 0) {
      // Ephemeral messages all have message id 0: there is no telling them apart.
      throw new TranscribeError("an ephemeral message's voice note cannot be transcribed");
    }
    const media = store.mediaFor(chatId, messageId);
    if (media === undefined) {
      throw new TranscribeError(`message ${messageId} in chat ${chatId} has no stored media`);
    }
    const result = (text: string, stored: boolean): TranscribeResult => ({
      chatId,
      messageId,
      kind: media.kind === "video_note" ? "video_note" : "voice",
      ...(media.duration !== undefined && { duration: media.duration }),
      text,
      stored,
    });
    if (media.transcript?.ok === true) {
      return result(media.transcript.text, true);
    }
    if (media.transcript?.ok === false && !retry) {
      throw new TranscribeError(
        `transcribing it failed before (${media.transcript.error}); ask again with retry to try once more`,
      );
    }
    if (!quiet) {
      recording.start(
        chatId,
        threadId,
        media.kind === "video_note" ? "record_video_note" : "record_voice",
      );
    }
    try {
      const text = await runTranscriber(chatId, messageId, media, (outcome) =>
        store.saveTranscript(chatId, messageId, outcome),
      );
      return result(text, false);
    } finally {
      if (!quiet) {
        recording.stop(chatId, threadId);
      }
    }
  };

  /**
   * Runs the transcriber on a note (its own checks and limits first) and
   * stores the outcome through `save`: the text, or the error of a run that
   * failed (a refusal before any run is not stored).
   */
  const runTranscriber = async (
    chatId: number,
    messageId: number,
    media: MediaInfo,
    save: (outcome: { ok: true; text: string } | { ok: false; error: string }) => void,
  ): Promise<string> => {
    const started = performance.now();
    try {
      const text = await telemetry.tracer.withSpan(
        "transcribe",
        { attributes: { chat_id: chatId, message_id: messageId, "media.kind": media.kind } },
        () => transcriber.transcribe(media),
      );
      telemetry.transcription("ok", (performance.now() - started) / 1000);
      save({ ok: true, text });
      return text;
    } catch (error) {
      if (error instanceof TranscribeError && error.ran) {
        telemetry.transcription("failed", (performance.now() - started) / 1000);
        save({ ok: false, error: error.message });
      }
      throw error;
    }
  };

  /**
   * The text of a voice or video note in the owner's secretary chats, as
   * secretary mode recorded it (docs/secretary.md): the stored transcript,
   * else one run of the transcriber, stored (a failed attempt is not tried
   * again). Never one the record keeps no file for, one the bot sent as the
   * owner, or one `secretary.exclude` now excludes. Nothing shows in the chat.
   */
  const transcribeSecretaryNote = async (chatId: number, messageId: number): Promise<string> =>
    (await secretaryNoteTranscript(chatId, messageId, false)).text;

  /** The secretary notes being transcribed now (`chat:message`), so a note runs once at a time. */
  const secretaryNoteRuns = new Map<string, Promise<string>>();

  /**
   * A secretary note's transcript as {@link transcribeSecretaryNote} gets it, for the secretary
   * role's request (the `secretary` tool's transcribe): with the note, and whether the record held
   * it already; `retry` runs the transcriber again after a failed attempt. A backfilled note's
   * file comes through the envoy (the transcriber's download).
   */
  const secretaryNoteTranscript = async (
    chatId: number,
    messageId: number,
    retry: boolean,
  ): Promise<{ note: BusinessNote; text: string; stored: boolean }> => {
    const note = store.business.note(chatId, messageId);
    if (note === undefined || (note.ownerId !== undefined && note.ownerId !== bot.ownerId)) {
      throw new TranscribeError(
        `message ${messageId} in secretary chat ${chatId} is not a recorded voice or video note with its file`,
      );
    }
    const config = secretary.inForce();
    if (
      config === undefined ||
      excludedBy(config.exclude, {
        chatId,
        chatUsername: note.chatUsername,
        fromBot: note.fromBot,
        kind: note.media.kind,
      }) !== undefined
    ) {
      throw new TranscribeError(
        `message ${messageId} in secretary chat ${chatId} is excluded from secretary mode's record`,
      );
    }
    const transcript = note.media.transcript;
    if (transcript?.ok === true) {
      return { note, text: transcript.text, stored: true };
    }
    // Asked again while it runs (a backfill's queue, the knowledge extension, the role): one run.
    const key = `${chatId}:${messageId}`;
    const running = secretaryNoteRuns.get(key);
    if (running !== undefined) {
      return { note, text: await running, stored: false };
    }
    if (transcript?.ok === false && !retry) {
      throw new TranscribeError(`transcribing it failed before (${transcript.error})`);
    }
    const run = runTranscriber(chatId, messageId, note.media, (outcome) =>
      store.business.saveTranscript(chatId, messageId, outcome),
    );
    secretaryNoteRuns.set(key, run);
    try {
      return { note, text: await run, stored: false };
    } finally {
      secretaryNoteRuns.delete(key);
    }
  };

  /**
   * The secretary role's download (the general download tool, widened by the role;
   * docs/secretary.md#files): the file of a message of the owner's recorded chats, live by the
   * Bot API or backfilled through the envoy, into the request's directory. Never a message the
   * bot sent as the owner, one of another account's connection, or one `secretary.exclude` now
   * excludes. Nothing shows in the chat.
   */
  const downloadSecretaryMedia = (request: DownloadRequest & { chatId: number }) =>
    telemetry.tracer.withSpan(
      "secretary download",
      { attributes: { chat_id: request.chatId, message_id: request.messageId } },
      async (span) => {
        const { chatId, messageId } = request;
        const media = store.business.mediaMessage(chatId, messageId);
        if (media === undefined || (media.ownerId !== undefined && media.ownerId !== bot.ownerId)) {
          throw new Error(
            `message ${messageId} in chat ${chatId} is not in secretary mode's record`,
          );
        }
        const config = secretary.inForce();
        if (
          config === undefined ||
          excludedBy(config.exclude, {
            chatId,
            chatUsername: media.chatUsername,
            fromBot: media.fromBot,
            kind: media.kind,
          }) !== undefined
        ) {
          throw new Error(
            `message ${messageId} in secretary chat ${chatId} is excluded from secretary mode's record`,
          );
        }
        const backfilled = media.account !== undefined;
        span.setAttributes({ "media.kind": media.kind, "secretary.backfilled": backfilled });
        const result = await downloadRecordedMedia(media, request, {
          telegram,
          envoy: (account, chat, message, file) =>
            envoyBackfills.downloadFile(account, chat, message, file),
        });
        span.setAttribute("media.size", result.size);
        events.info("secretary.downloaded", "the secretary role downloaded a recorded file", {
          chat_id: chatId,
          message_id: messageId,
          kind: result.kind,
          size: result.size,
          backfilled,
        });
        return result;
      },
    );

  /**
   * A delivered voice note within the `auto` limit is transcribed before it
   * goes to the session. Returns its media as the session should see it (with
   * the transcript, or the failure).
   */
  const autoTranscribe = async (
    chatId: number,
    messageId: number,
    threadId: number | undefined,
    media: MediaInfo,
  ): Promise<MediaInfo> => {
    const auto = bot.transcribe?.autoMaxMs;
    if (auto === undefined || !transcriber.accepts(media, auto)) {
      return media;
    }
    try {
      await transcribeNote(chatId, messageId, false, threadId);
    } catch (error) {
      log(`transcribing a delivered note failed: ${(error as Error).message}`);
    }
    return store.mediaFor(chatId, messageId) ?? media;
  };

  /** What the session sees of a delivered message's media, with whether it can be transcribed. */
  const describeDelivered = (media: MediaInfo) => {
    const summary = toDescription(media);
    return media.transcript === undefined && transcriber.accepts(media)
      ? { ...summary, transcribable: true }
      : summary;
  };

  /**
   * Who sends on behalf of the attached session, for the audit trail and
   * history: the session, after the helper that wrote it (`via`), if any.
   */
  const sessionBy = (via?: string): string => {
    const session = `session ${server.requesterLabel ?? "(unknown)"}`;
    return via === undefined ? session : `${via}, ${session}`;
  };

  /**
   * Open request-users keyboards (Telegram's user picker), by request_id: the
   * owner's /allow pickers, /backfill's people and sessions' requests (`request_user`).
   */
  type UsersRequestPurpose =
    | { kind: "allow"; grant: AllowGrant }
    | BackfillPicker
    | { kind: "session"; sessionId: string; threadId: number | undefined; messageId?: number };
  /** A /backfill picker: its prompt's messages, deleted once it is answered or closed. */
  interface BackfillPicker {
    kind: "backfill";
    requestId: number;
    threadId: number | undefined;
    take: (users: SharedUserRef[]) => void;
    prompt: number[];
  }
  const userRequests = new UserRequests<UsersRequestPurpose>();
  /** The /backfill pickers open (in the owner's private chat). */
  const backfillPickers = new Set<BackfillPicker>();

  /** Sends a text with a reply keyboard (or its removal) and records it in the audit trail. */
  const sendWithKeyboard = async (
    chatId: number,
    text: string,
    threadId: number | undefined,
    by: string,
    keyboard: ReplyKeyboardMarkup | ReplyKeyboardRemove,
  ): Promise<number[]> => {
    const thread = await dmThreads.resolve(chatId, threadId);
    const messageIds = await telegram.send(chatId, text, {
      threadId: thread,
      replyKeyboard: keyboard,
    });
    recordSent({ chatId, threadId: thread, messageIds, text, by });
    return messageIds;
  };

  /**
   * Clears a /backfill picker from the chat once it is answered or closed: the reply keyboard
   * goes (a removal sent, then deleted itself), and the given messages are deleted, the prompt and
   * the owner's shared-users message (a bot may delete them in a private chat, within 48 hours).
   * Each failure is logged; the rest goes on.
   */
  const clearPicker = async (
    chatId: number,
    threadId: number | undefined,
    messageIds: readonly number[],
  ): Promise<void> => {
    const ids = [...messageIds];
    try {
      ids.push(...(await sendWithKeyboard(chatId, "👥", threadId, "switchboard", REMOVE_KEYBOARD)));
    } catch (error) {
      log(`removing the /backfill picker's keyboard failed: ${(error as Error).message}`);
    }
    for (const id of ids) {
      try {
        await telegram.callApi("deleteMessage", { chat_id: chatId, message_id: id });
      } catch (error) {
        log(`deleting the /backfill picker's message ${id} failed: ${(error as Error).message}`);
      }
    }
  };

  /** Closes the /backfill pickers still open: a late pick is no longer taken. */
  const closeBackfillPickers = async (): Promise<void> => {
    for (const picker of [...backfillPickers]) {
      backfillPickers.delete(picker);
      userRequests.cancel([picker.requestId]);
      await clearPicker(bot.ownerId, picker.threadId, picker.prompt);
    }
  };

  /** /allow with no one named: the owner picks the person with Telegram's user picker. */
  const allowPick = async (
    message: TgMessage,
    pick: { text: string; buttons: AllowPickButton[] },
  ): Promise<void> => {
    const ids = userRequests.open(
      message.chat.id,
      pick.buttons.map((button) => ({ kind: "allow" as const, grant: button.grant })),
    );
    const buttons = pick.buttons.map((button, index) =>
      requestUsersButton(ids[index] as number, {
        button: button.text,
        bots: button.grant === "peer",
        quantity: MAX_USERS_QUANTITY,
      }),
    );
    try {
      await sendWithKeyboard(
        message.chat.id,
        pick.text,
        threadOf(message),
        "switchboard",
        requestUsersKeyboard(buttons),
      );
    } catch (error) {
      userRequests.cancel(ids);
      throw error;
    }
  };

  /** A session's request_user: the keyboard, sent to a private chat the server checked. */
  const requestUsersFor = async (request: {
    sessionId: string;
    chatId: number;
    threadId: number | undefined;
    spec: UsersRequestSpec;
  }): Promise<{ requestId: number; messageId: number }> => {
    const purpose: UsersRequestPurpose & { kind: "session" } = {
      kind: "session",
      sessionId: request.sessionId,
      threadId: request.threadId,
    };
    const [requestId] = userRequests.open(request.chatId, [purpose]);
    if (requestId === undefined) {
      throw new Error("no request id");
    }
    try {
      const ids = await sendWithKeyboard(
        request.chatId,
        request.spec.text ?? defaultRequestText(request.spec),
        request.threadId,
        sessionBy(),
        requestUsersKeyboard([requestUsersButton(requestId, request.spec)]),
      );
      const messageId = ids.at(-1) ?? 0;
      purpose.messageId = messageId;
      return { requestId, messageId };
    } catch (error) {
      userRequests.cancel([requestId]);
      throw error;
    }
  };

  /**
   * An answer to a request-users keyboard (a users_shared service message):
   * an /allow picker grants, a session's request goes to that session as
   * data; either way the keyboard goes. An answer to a request this
   * switchboard does not know (expired, or from before a restart) is told so.
   * True when the message was such an answer.
   */
  const onUsersShared = async (message: TgMessage): Promise<boolean> => {
    if (message.users_shared === undefined) {
      return false;
    }
    const shared = parseUsersShared(message.users_shared);
    const from = message.from;
    const chatId = message.chat.id;
    if (
      shared === undefined ||
      from === undefined ||
      message.chat.type !== "private" ||
      from.id !== chatId
    ) {
      log(`a users_shared message in chat ${chatId} could not be read; dropped`);
      return true;
    }
    const threadId = threadOf(message);
    const answer = async (text: string): Promise<void> => {
      try {
        await sendWithKeyboard(chatId, text, threadId, "switchboard", REMOVE_KEYBOARD);
      } catch (error) {
        log(`answering shared users in chat ${chatId} failed: ${(error as Error).message}`);
      }
    };
    const purpose = userRequests.take(chatId, shared.requestId);
    if (purpose === undefined) {
      log(`shared users for request ${shared.requestId}, which is not open, in chat ${chatId}`);
      await answer(
        "That request is no longer open, so nothing was passed on. Ask again if it is still needed.",
      );
      return true;
    }
    if (purpose.kind === "backfill") {
      // The /backfill form shows who was picked, in place; no lookup of anyone
      // (docs/envoy.md#backfill). No note: the prompt and the owner's message go.
      backfillPickers.delete(purpose);
      purpose.take(shared.users);
      await clearPicker(chatId, threadId ?? purpose.threadId, [
        ...purpose.prompt,
        message.message_id,
      ]);
      return true;
    }
    if (purpose.kind === "allow") {
      await answer(
        grantPicked(shared.users, purpose.grant, {
          ownerId: bot.ownerId,
          store,
          botId: identity.id,
        }),
      );
      return true;
    }
    const user = {
      id: from.id,
      ...nameOf(from),
      ...(from.username !== undefined && { username: from.username }),
    };
    const thread = threadId ?? purpose.threadId;
    server.usersShared({
      type: "users-shared",
      chatId,
      ...(thread !== undefined && { threadId: thread }),
      requestId: shared.requestId,
      messageId: purpose.messageId ?? 0,
      user: { ...user, access: accessOf(user.id) },
      users: shared.users,
    });
    await answer(
      shared.users.length === 0
        ? "Nothing was picked."
        : `Passed on: ${shared.users.map(describeSharedUser).join(", ")}.`,
    );
    return true;
  };

  /**
   * How app buttons go out in a chat (and topic: their links carry both), when
   * apps are set up (AppsService.appButton).
   */
  const appButtonsIn = (
    chatId: number,
    threadId: number | undefined,
  ): ((appId: string) => AppButtonTarget) | undefined => {
    const service = apps;
    return service === undefined
      ? undefined
      : (appId) => service.appButton(appId, chatId, threadId);
  };

  /**
   * Runs a send with buttons under its message, when there are any: stores
   * them first (Telegram only sees their ids), ties them to the last message
   * sent, and forgets them when the send fails. `threadId` is the topic it
   * goes to, for app buttons' links. `starter`: the person a code command's
   * run is for, kept with its buttons.
   */
  const withButtons = async (
    chatId: number,
    options: ButtonsOption | undefined,
    ephemeral: boolean,
    send: (keyboard: InlineKeyboard | undefined) => Promise<number[]>,
    threadId?: number,
    starter?: number,
  ): Promise<number[]> => {
    if (options?.buttons === undefined) {
      return send(undefined);
    }
    const { keyboard, ids } = store.createButtons(
      chatId,
      options.buttons,
      options.once === true,
      Date.now(),
      options.who,
      appButtonsIn(chatId, threadId),
      starter,
    );
    let messageIds: number[];
    try {
      messageIds = await send(keyboard);
    } catch (error) {
      store.discardButtons(ids);
      throw error;
    }
    const last = messageIds.at(-1);
    if (last === undefined) {
      store.discardButtons(ids);
    } else {
      store.attachButtons(ids, last, ephemeral);
    }
    return messageIds;
  };

  /** Sends a text and records it in the audit trail; returns the sent message ids. */
  const sendText = async (
    chatId: number,
    text: string,
    threadId: number | undefined,
    by: string,
    extras?: ButtonsOption & DeliveryOption & ReplyOption,
  ): Promise<number[]> => {
    threadId = await dmThreads.resolve(chatId, threadId);
    const messageIds = await withButtons(
      chatId,
      extras,
      false,
      (keyboard) =>
        telegram.send(chatId, text, {
          threadId,
          replyMarkup: keyboard,
          silent: extras?.silent,
          replyTo: extras?.replyTo,
          ...(extras?.replyStrict === true && { replyStrict: true }),
        }),
      threadId,
    );
    recordSent({ chatId, threadId, messageIds, text, by });
    return messageIds;
  };

  // Whether the bot is an administrator in a chat (it may then send ephemeral
  // messages at any time), remembered for a minute.
  // my_chat_member updates refresh it.
  const adminStatus = new Map<number, { admin: boolean; at: number }>();
  /** Whether the bot is an administrator in a chat; undefined when Telegram can't say. */
  const adminOrUnknown = async (chatId: number): Promise<boolean | undefined> => {
    const known = adminStatus.get(chatId);
    if (known !== undefined && Date.now() - known.at < ADMIN_STATUS_TTL_MS) {
      return known.admin;
    }
    try {
      const status = await telegram.memberStatus(chatId, identity.id);
      const admin = status === "administrator" || status === "creator";
      adminStatus.set(chatId, { admin, at: Date.now() });
      return admin;
    } catch (error) {
      log(`checking the bot's status in chat ${chatId} failed: ${(error as Error).message}`);
      return undefined;
    }
  };
  const isAdmin = async (chatId: number): Promise<boolean> => {
    const admin = await adminOrUnknown(chatId);
    if (admin === undefined) {
      adminStatus.set(chatId, { admin: false, at: Date.now() });
    }
    return admin ?? false;
  };

  /**
   * How an ephemeral send can go: as an ephemeral reply (within Telegram's
   * 15 s of the message it answers), as a plain ephemeral message (the bot is
   * an administrator), or not at all (the reason why).
   */
  const planEphemeral = async (
    chatId: number,
    target: { toUserId: number; replyToEphemeral?: number | undefined },
  ): Promise<{ ephemeral: EphemeralSend } | { fallback: string }> => {
    if (chatId > 0) {
      return { fallback: "a private chat is private already: sent there as an ordinary message" };
    }
    const receivedAt =
      target.replyToEphemeral === undefined
        ? undefined
        : store.ephemeralReceivedAt(chatId, target.replyToEphemeral);
    if (
      receivedAt !== undefined &&
      Date.now() - receivedAt < EPHEMERAL_REPLY_WINDOW_MS - EPHEMERAL_REPLY_MARGIN_MS
    ) {
      return { ephemeral: { receiverId: target.toUserId, replyTo: target.replyToEphemeral } };
    }
    if (await isAdmin(chatId)) {
      return { ephemeral: { receiverId: target.toUserId } };
    }
    return {
      fallback:
        "the bot is not an administrator in this chat, and Telegram allows an ephemeral answer " +
        "only within 15 seconds of the message it answers: sent publicly instead",
    };
  };

  /**
   * Sends a text ephemerally when Telegram allows it, else publicly with the
   * reason in `fallback` (the maintainer's choice: a public answer rather
   * than none).
   */
  const sendEphemeralText = async (
    chatId: number,
    text: string,
    threadId: number | undefined,
    target: { toUserId: number; replyToEphemeral?: number | undefined },
    by: string,
    extras?: ButtonsOption & DeliveryOption,
  ): Promise<SendOutcome> => {
    const plan = await planEphemeral(chatId, target);
    let fallback = "fallback" in plan ? plan.fallback : undefined;
    if ("ephemeral" in plan) {
      try {
        const ephemeralIds = await withButtons(
          chatId,
          extras,
          true,
          (keyboard) =>
            telegram.send(chatId, text, {
              threadId,
              ephemeral: plan.ephemeral,
              replyMarkup: keyboard,
              silent: extras?.silent,
            }),
          threadId,
        );
        recordSent({
          chatId,
          threadId,
          messageIds: ephemeralIds,
          text,
          by,
          ephemeralTo: target.toUserId,
        });
        return { messageIds: [], ephemeralIds };
      } catch (error) {
        fallback = `Telegram refused the ephemeral message (${(error as Error).message}): sent publicly instead`;
      }
    }
    const messageIds = await sendText(chatId, text, threadId, by, extras);
    return { messageIds, ...(fallback !== undefined && chatId < 0 && { fallback }) };
  };

  /** Formats a text as asked; plain, with the reason, when the formatting is not valid. */
  const formatFor = (
    text: string,
    format: TextFormat | undefined,
  ): { formatted: Formatted; fallback?: string } => {
    try {
      const formatted = formatText(text, format);
      if (formatted.dropped !== undefined && formatted.dropped.length > 0) {
        return {
          formatted: { text: formatted.text, entities: formatted.entities },
          fallback: `left out what Telegram does not support (${formatted.dropped.join(", ")}), keeping its text; the rest is formatted`,
        };
      }
      return { formatted };
    } catch (error) {
      if (error instanceof FormatError) {
        // Never show raw markup: broken HTML loses its tags, not its words.
        const plain = format === "html" ? stripHtml(text) : text;
        return {
          formatted: { text: plain, entities: [] },
          fallback: `the ${format} formatting is not valid (${error.message}): sent without formatting`,
        };
      }
      throw error;
    }
  };

  /** Runs a call with entities, and again without them when Telegram refuses them. */
  const withEntities = async <T>(
    entities: readonly TgEntity[],
    run: (entities: TgEntity[] | undefined) => Promise<T>,
    onFallback: (reason: string) => void,
  ): Promise<T> => {
    if (entities.length === 0) {
      return run(undefined);
    }
    try {
      return await run([...entities]);
    } catch (error) {
      if (!isEntityError(error)) {
        throw error;
      }
      onFallback(
        `Telegram refused the formatting (${(error as Error).message}): sent as plain text`,
      );
      return run(undefined);
    }
  };

  /**
   * A session's text: formatted and with a link preview as asked, with
   * buttons, ephemeral to one user when asked and allowed (else public, with
   * the reason), and pinned when asked.
   */
  const sendStyled = async (
    chatId: number,
    text: string,
    threadId: number | undefined,
    by: string,
    extras:
      | (ButtonsOption &
          FormattingOption &
          DeliveryOption &
          ReplyOption &
          AttributionOption &
          PreformattedOption)
      | undefined,
    target?: { toUserId: number; replyToEphemeral?: number | undefined },
  ): Promise<SendOutcome> => {
    // Text already parsed (a collected reply) goes as it is.
    const plain =
      extras?.formatted !== undefined
        ? { formatted: extras.formatted }
        : formatFor(text, extras?.format);
    // A session's post outside its own place starts with who wrote it (docs/design/fan-out.md).
    const styled = { ...plain, formatted: withAttribution(plain.formatted, extras?.attribution) };
    let formatFallback = styled.fallback;
    const replyFallbacks: string[] = [];
    let replyLinked = true;
    const linkPreview = linkPreviewOptions(extras?.linkPreview);
    const sendWith = (ephemeral: EphemeralSend | undefined): Promise<number[]> =>
      withButtons(
        chatId,
        extras,
        ephemeral !== undefined,
        (keyboard) =>
          withEntities(
            styled.formatted.entities,
            (entities) =>
              telegram.send(chatId, styled.formatted.text, {
                threadId,
                ephemeral,
                replyMarkup: keyboard,
                entities,
                linkPreview,
                silent: extras?.silent,
                ...(ephemeral === undefined &&
                  extras?.replyTo !== undefined && {
                    replyTo: extras.replyTo,
                    ...(extras.quote !== undefined && { quote: extras.quote }),
                    onReplyFallback: (reason: string, linked: boolean) => {
                      replyFallbacks.push(reason);
                      replyLinked &&= linked;
                    },
                  }),
              }),
            (reason) => {
              formatFallback = reason;
            },
          ),
        threadId,
      );
    let outcome: SendOutcome | undefined;
    let fallback: string | undefined;
    if (target !== undefined) {
      const plan = await planEphemeral(chatId, target);
      if ("ephemeral" in plan) {
        try {
          const ephemeralIds = await sendWith(plan.ephemeral);
          recordSent({
            chatId,
            threadId,
            messageIds: ephemeralIds,
            text: styled.formatted.text,
            by,
            ephemeralTo: target.toUserId,
          });
          outcome = { messageIds: [], ephemeralIds };
        } catch (error) {
          fallback = `Telegram refused the ephemeral message (${(error as Error).message}): sent publicly instead`;
        }
      } else {
        fallback = plan.fallback;
      }
    }
    if (outcome === undefined) {
      const messageIds = await sendWith(undefined);
      recordSent({ chatId, threadId, messageIds, text: styled.formatted.text, by });
      outcome = { messageIds, ...(fallback !== undefined && chatId < 0 && { fallback }) };
      if (extras?.replyTo !== undefined) {
        // A quote refused still leaves the reply; a gone message leaves none.
        if (replyLinked) {
          outcome.repliedTo = extras.replyTo;
        }
        if (replyFallbacks.length > 0) {
          outcome.replyFallback = replyFallbacks.join("; ");
        }
      }
    }
    if (formatFallback !== undefined) {
      outcome.formatFallback = formatFallback;
    }
    if (extras?.pin === true) {
      const first = outcome.messageIds[0];
      if (first === undefined) {
        outcome.pinFailed = "an ephemeral message cannot be pinned";
      } else {
        try {
          await telegram.callApi("pinChatMessage", {
            chat_id: chatId,
            message_id: first,
            disable_notification: true,
          });
          outcome.pinned = true;
          ownPin(chatId, first);
        } catch (error) {
          outcome.pinFailed = (error as Error).message;
        }
      }
    }
    return outcome;
  };

  /** One of the bot's own messages in a chat, or an error saying it is not one. */
  const ownOrFail = (chatId: number, ref: OwnMessageRef) => {
    const key =
      ref.messageId !== undefined
        ? { messageId: ref.messageId }
        : { ephemeralId: ref.ephemeralId as number };
    const own = store.ownMessage(chatId, key);
    const name = ref.messageId !== undefined ? `#${ref.messageId}` : `#e${ref.ephemeralId}`;
    if (own === undefined) {
      throw new Error(
        `${name} is not a message this bot sent in chat ${chatId}: only the bot's own messages can be changed`,
      );
    }
    if (own.deleted) {
      throw new Error(`${name} was deleted`);
    }
    return { own, name };
  };

  /**
   * Forwards (or copies) messages with Telegram's batch methods and records
   * what was sent in the audit trail, described from the stored originals.
   */
  /**
   * A draft of the session's working text in a private chat: ephemeral (about
   * 30 s unless refreshed), replaced by the session's next message there.
   * Nothing is stored: the reply that follows is the record.
   */
  const showDraft = async (request: DraftRequest): Promise<void> => {
    // Markdown never fails to parse (stray markers stay as they are), so a
    // half-written answer renders as far as it goes.
    const formatted =
      request.markdown === true
        ? formatText(request.text, "markdown")
        : { text: request.text, entities: [] };
    await telegram.callApi("sendMessageDraft", {
      chat_id: request.chatId,
      draft_id: request.draftId,
      text: formatted.text,
      ...(formatted.entities.length > 0 && { entities: formatted.entities }),
      ...(request.threadId !== undefined && { message_thread_id: request.threadId }),
      ...(request.canStop === true && { can_stop: true }),
    });
    events.debug("draft.sent", "a draft of the session's working text", {
      chat_id: request.chatId,
      draft_id: request.draftId,
      length: request.text.length,
    });
  };

  const forwardMessages = async (request: ForwardRequest): Promise<number[]> => {
    const result = await telegram.callApi(request.copy ? "copyMessages" : "forwardMessages", {
      chat_id: request.chatId,
      from_chat_id: request.fromChatId,
      message_ids: request.messageIds,
      ...(request.threadId !== undefined && { message_thread_id: request.threadId }),
      ...(request.silent && { disable_notification: true }),
      ...(request.protect && { protect_content: true }),
    });
    const messageIds = Array.isArray(result)
      ? result
          .map((entry) => (entry as { message_id?: unknown }).message_id)
          .filter((value): value is number => typeof value === "number")
      : [];
    const originals = store.history({
      chatId: request.fromChatId,
      range: { kind: "list", ids: request.messageIds },
      limit: request.messageIds.length,
    }).messages;
    const first = originals.find((message) => message.text !== undefined)?.text;
    const label = request.copy ? "copied" : "forwarded";
    const count = request.messageIds.length;
    const head =
      `[${label} ${count} message${count === 1 ? "" : "s"} from chat ${request.fromChatId}: ` +
      `${request.messageIds.map((value) => `#${value}`).join(", ")}]`;
    recordSent({
      chatId: request.chatId,
      threadId: request.threadId,
      messageIds,
      text: first === undefined ? head : `${head} ${first}`,
      by: sessionBy(),
    });
    await answered(request.chatId);
    return messageIds;
  };

  /** Edits one of the bot's own messages: its text or caption, and its buttons. */
  const editOwn = async (
    chatId: number,
    request: OwnMessageRef & {
      text?: string;
      caption?: string;
      removeButtons?: boolean;
      format?: TextFormat;
      linkPreview?: FormattingOption["linkPreview"];
      /** The person a code command's run is for, kept with its new buttons. */
      starter?: number;
    } & ButtonsOption &
      AttributionOption &
      PreformattedOption,
  ): Promise<OwnMessageOutcome> => {
    const { own, name } = ownOrFail(chatId, request);
    const ephemeral = own.ephemeralId !== undefined;
    const target = ephemeral
      ? {
          chat_id: chatId,
          receiver_user_id: own.receiverId,
          ephemeral_message_id: own.ephemeralId,
        }
      : { chat_id: chatId, message_id: own.messageId };
    const source = request.text ?? request.caption;
    const formatted =
      request.formatted !== undefined
        ? { formatted: request.formatted }
        : source === undefined
          ? undefined
          : formatFor(source, request.format);
    // An attributed post keeps its attribution line through an edit.
    const styled =
      formatted === undefined
        ? undefined
        : { ...formatted, formatted: withAttribution(formatted.formatted, request.attribution) };
    let formatFallback = styled?.fallback;
    if (request.text !== undefined && (styled?.formatted.text.length ?? 0) > 4096) {
      throw new Error("the new text is longer than one Telegram message (4096 characters)");
    }
    let created: { keyboard: InlineKeyboard; ids: number[] } | undefined;
    if (request.buttons !== undefined) {
      created = store.createButtons(
        chatId,
        request.buttons,
        false,
        Date.now(),
        request.who,
        appButtonsIn(chatId, own.threadId),
        request.starter,
      );
    }
    const markup =
      created !== undefined
        ? { reply_markup: created.keyboard }
        : request.removeButtons === true
          ? { reply_markup: { inline_keyboard: [] } }
          : {};
    const preview = linkPreviewOptions(request.linkPreview);
    const method = (kind: "Text" | "Caption" | "ReplyMarkup"): string =>
      ephemeral ? `editEphemeralMessage${kind}` : `editMessage${kind}`;
    try {
      await withEntities(
        styled?.formatted.entities ?? [],
        async (entities) => {
          try {
            if (request.text !== undefined) {
              await telegram.callApi(method("Text"), {
                ...target,
                text: styled?.formatted.text,
                ...(entities !== undefined && { entities }),
                ...(preview !== undefined && { link_preview_options: preview }),
                ...markup,
              });
            } else if (request.caption !== undefined) {
              await telegram.callApi(method("Caption"), {
                ...target,
                caption: styled?.formatted.text,
                ...(entities !== undefined && { caption_entities: entities }),
                ...markup,
              });
            } else {
              await telegram.callApi(method("ReplyMarkup"), {
                ...target,
                ...(created !== undefined
                  ? { reply_markup: created.keyboard }
                  : { reply_markup: { inline_keyboard: [] } }),
              });
            }
          } catch (error) {
            // Telegram refuses an edit that changes nothing; that is no failure.
            if (!/message is not modified/i.test((error as Error).message)) {
              throw error;
            }
          }
        },
        (reason) => {
          formatFallback = reason;
        },
      );
    } catch (error) {
      if (created !== undefined) {
        store.discardButtons(created.ids);
      }
      throw error;
    }
    const messageKey = ephemeral ? (own.ephemeralId as number) : own.messageId;
    if (created !== undefined || request.removeButtons === true) {
      store.markButtonsRemoved(chatId, messageKey, ephemeral);
    }
    if (created !== undefined) {
      store.attachButtons(created.ids, messageKey, ephemeral);
    }
    store.recordEdit(own, styled?.formatted.text, sessionBy());
    const changed = [
      request.text !== undefined && "text",
      request.caption !== undefined && "caption",
      created !== undefined && "buttons",
      request.removeButtons === true && "buttons removed",
    ].filter(Boolean);
    return {
      summary: `edited ${name} (${changed.join(", ")})`,
      ...(formatFallback !== undefined && { formatFallback }),
    };
  };

  /** Deletes some of the bot's own messages; the store keeps their text. */
  const deleteOwn = async (
    chatId: number,
    request: { messageIds?: number[]; ephemeralId?: number },
  ): Promise<OwnMessageOutcome> => {
    if (request.ephemeralId !== undefined) {
      const { own, name } = ownOrFail(chatId, { ephemeralId: request.ephemeralId });
      await telegram.callApi("deleteEphemeralMessage", {
        chat_id: chatId,
        receiver_user_id: own.receiverId,
        ephemeral_message_id: own.ephemeralId,
      });
      store.markDeleted([own.row]);
      return { summary: `deleted ${name}` };
    }
    const ids = request.messageIds ?? [];
    const owns = ids.map((messageId) => ownOrFail(chatId, { messageId }).own);
    if (bot.confirm === "always") {
      // The owner asked to confirm everything: the admin delete waits for their OK.
      const outcome = await admin.request(
        chatId,
        { kind: "delete-messages", messageIds: ids },
        sessionBy(),
      );
      return { summary: outcome.summary };
    }
    await telegram.callApi("deleteMessages", { chat_id: chatId, message_ids: ids });
    store.markDeleted(owns.map((own) => own.row));
    return { summary: `deleted ${ids.map((id) => `#${id}`).join(", ")}` };
  };

  /**
   * The switchboard's own answer to a message: ephemeral when the message was
   * (it arrived just now, well within Telegram's 15 s), else in the chat.
   */
  const answerIn = async (message: TgMessage, text: string): Promise<void> => {
    if (isEphemeral(message) && message.from !== undefined) {
      await sendEphemeralText(
        message.chat.id,
        text,
        threadOf(message),
        { toUserId: message.from.id, replyToEphemeral: message.ephemeral_message_id },
        "switchboard",
      );
      return;
    }
    await sendText(message.chat.id, text, threadOf(message), "switchboard");
  };

  // Telegram's file ids for configured pictures, by path, size and change
  // time: each picture is uploaded once, then resent by id.
  const photoIds = new Map<string, string>();

  /** Sends a configured picture, by its cached file id when there is one. */
  const sendConfiguredPhoto = async (
    chatId: number,
    file: string,
    key: string,
    options: {
      caption?: string | undefined;
      threadId?: number | undefined;
      ephemeral?: EphemeralSend | undefined;
    },
  ): Promise<number> => {
    const cached = photoIds.get(key);
    if (cached !== undefined) {
      try {
        return (await telegram.sendPhotoFile(chatId, { fileId: cached }, options)).messageId;
      } catch (error) {
        // An old or foreign file id: upload the file again.
        log(`resending a cached picture failed (${(error as Error).message}); uploading it again`);
        photoIds.delete(key);
      }
    }
    const sent = await telegram.sendPhotoFile(chatId, { path: file }, options);
    if (sent.fileId !== undefined) {
      photoIds.set(key, sent.fileId);
    }
    return sent.messageId;
  };

  /**
   * A configured response: its text, or its picture with the text as the
   * caption when that fits (else the text follows). A picture that cannot be
   * read leaves the text alone, logged; an ephemeral command gets the answer
   * ephemerally, like text answers.
   */
  const answerResponse = async (
    message: TgMessage,
    response: { text?: string | undefined; photo?: string | undefined },
  ): Promise<void> => {
    const { text, photo } = response;
    if (photo === undefined) {
      if (text !== undefined) {
        await answerIn(message, text);
      }
      return;
    }
    let key: string;
    try {
      const info = await stat(photo);
      if (!info.isFile()) {
        throw new Error("not a file");
      }
      key = `${photo}:${info.size}:${info.mtimeMs}`;
    } catch (error) {
      log(
        `the picture of a configured response is unavailable (${photo}: ${(error as Error).message}); answering with the text alone`,
      );
      if (text !== undefined) {
        await answerIn(message, text);
      }
      return;
    }
    const chatId = message.chat.id;
    const threadId = threadOf(message);
    const caption = text !== undefined && text.length <= PHOTO_CAPTION_CHARS ? text : undefined;
    let ephemeral: EphemeralSend | undefined;
    let ephemeralTo: number | undefined;
    if (isEphemeral(message) && message.from !== undefined) {
      const plan = await planEphemeral(chatId, {
        toUserId: message.from.id,
        replyToEphemeral: message.ephemeral_message_id,
      });
      if ("ephemeral" in plan) {
        ephemeral = plan.ephemeral;
        ephemeralTo = message.from.id;
      } else {
        log(`answering an ephemeral command publicly: ${plan.fallback}`);
      }
    }
    const describe = `[photo ${path.basename(photo)}]${caption !== undefined ? ` ${caption}` : ""}`;
    let sent: number;
    try {
      sent = await sendConfiguredPhoto(chatId, photo, key, { caption, threadId, ephemeral });
    } catch (error) {
      if (ephemeral === undefined) {
        log(`sending the picture of a configured response failed: ${(error as Error).message}`);
        if (text !== undefined) {
          await sendText(chatId, text, threadId, "switchboard");
        }
        return;
      }
      log(
        `Telegram refused an ephemeral picture (${(error as Error).message}); sending it publicly`,
      );
      ephemeral = undefined;
      ephemeralTo = undefined;
      sent = await sendConfiguredPhoto(chatId, photo, key, { caption, threadId });
    }
    recordSent({
      chatId,
      threadId,
      messageIds: [sent],
      text: describe,
      by: "switchboard",
      ...(ephemeralTo !== undefined && { ephemeralTo }),
    });
    if (text !== undefined && caption === undefined) {
      await answerIn(message, text);
    }
  };

  /**
   * Sets (or clears) the bot's reaction on a message and records it. `auto`
   * reactions are teleclaude's own: failures are logged, never thrown.
   */
  const setReaction = async (
    chatId: number,
    messageId: number,
    reaction: string | undefined,
    auto: boolean,
  ): Promise<void> => {
    try {
      await telegram.react(chatId, messageId, reaction);
      store.setBotReaction(chatId, messageId, reaction, auto);
    } catch (error) {
      if (!auto) {
        if (
          reaction !== undefined &&
          customEmojiIdOf(reaction) !== undefined &&
          /REACTION_INVALID/.test((error as Error).message)
        ) {
          throw new Error(CUSTOM_REACTION_REFUSED);
        }
        throw error;
      }
      log(`setting a reaction in chat ${chatId} failed: ${(error as Error).message}`);
    }
  };

  // Queued messages (#214, docs/design/queued-messages.md): the marks and buttons of
  // messages a session holds while in a turn.
  const queueMarks = new QueueMarks({
    ownerId: bot.ownerId,
    react: async (chatId, messageId, reaction) => {
      await telegram.react(chatId, messageId, reaction);
      store.setBotReaction(chatId, messageId, reaction, true);
    },
    chatReactions: async (chatId) => {
      const chat = (await telegram.callApi("getChat", { chat_id: chatId })) as {
        available_reactions?: ChatReactionList;
      };
      return chat.available_reactions;
    },
    describeCustomEmoji: (ids) => telegram.describeCustomEmoji(ids),
    // From what the switchboard stored of the message, not the session's ref.
    senderIsBot: (ref) => store.senderIsBot(ref.chatId, ref.messageId),
    postButtons: async (ref, text, keyboard, ephemeralTo) => {
      const replyMarkup = { inline_keyboard: keyboard };
      if (ephemeralTo !== undefined) {
        try {
          const [id] = await telegram.send(ref.chatId, text, {
            threadId: ref.threadId,
            silent: true,
            replyMarkup,
            ephemeral: { receiverId: ephemeralTo },
          });
          if (id !== undefined) {
            return { messageId: id, ephemeralTo };
          }
        } catch (error) {
          // A bot that is not an administrator may not (after 15 s): in the chat instead.
          log(`the queued buttons could not go ephemerally: ${(error as Error).message}`);
        }
      }
      const [id] = await telegram.send(ref.chatId, text, {
        threadId: ref.threadId,
        silent: true,
        replyTo: ref.messageId,
        replyMarkup,
      });
      if (id === undefined) {
        throw new Error("Telegram returned no message id");
      }
      // Not recorded (it goes once the message is delivered), but this bot spoke in the
      // chat: a peer bot answering it is an exchange for the loop guard.
      if (ref.chatId < 0) {
        peerGuard.spoke(ref.chatId);
      }
      return { messageId: id };
    },
    deleteButtons: async (chatId, message) => {
      await (message.ephemeralTo !== undefined
        ? telegram.callApi("deleteEphemeralMessage", {
            chat_id: chatId,
            receiver_user_id: message.ephemeralTo,
            ephemeral_message_id: message.messageId,
          })
        : telegram.callApi("deleteMessage", { chat_id: chatId, message_id: message.messageId }));
    },
    delivered: async (ref) => {
      typing.start(ref.chatId, ref.threadId);
      await setReaction(ref.chatId, ref.messageId, DELIVERED_REACTION, true);
    },
    tell: (holder, action, ref) => server.tellQueueAction(holder, action, ref),
    now,
    log,
  });

  /** A press on a queued message's Send now or Cancel; returns whether it was one. */
  const onQueuePress = (press: CallbackPress): Promise<boolean> =>
    queueMarks.onPress({
      data: press.data ?? "",
      from: press.from.id,
      answer: async (text) => {
        try {
          await telegram.answerCallback(press.id, text);
        } catch (error) {
          log(`answering a queued message's button failed: ${(error as Error).message}`);
        }
      },
    });

  // Custom emoji lookups in flight, so each id is asked for once at a time.
  const lookups = new Map<string, Promise<void>>();
  /** Looks up the custom emoji in these reactions that the store does not know yet. */
  const lookUpCustomEmoji = (reactions: readonly string[]): Promise<void> => {
    const ids = [
      ...new Set(reactions.map(customEmojiIdOf).filter((id): id is string => id !== undefined)),
    ];
    const known = store.customEmoji(ids);
    const pending: Promise<void>[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const inFlight = lookups.get(id);
      if (inFlight !== undefined) {
        pending.push(inFlight);
      } else if (!known.has(id)) {
        missing.push(id);
      }
    }
    if (missing.length > 0) {
      const lookup = telegram
        .describeCustomEmoji(missing)
        .then((entries) => store.saveCustomEmoji(entries))
        .catch((error: unknown) => {
          log(`looking up ${missing.length} custom emoji failed: ${(error as Error).message}`);
        })
        .finally(() => {
          for (const id of missing) {
            lookups.delete(id);
          }
        });
      for (const id of missing) {
        lookups.set(id, lookup);
      }
      pending.push(lookup);
    }
    return Promise.all(pending).then(() => undefined);
  };

  /**
   * The session answered in a chat: "typing…" ends, and its instructions
   * there that still carry teleclaude's 👀 get 👌 (a reaction the session set
   * itself is left alone).
   */
  const answered = async (chatId: number): Promise<void> => {
    typing.stop(chatId);
    for (const messageId of store.autoReacted(chatId, DELIVERED_REACTION)) {
      await setReaction(chatId, messageId, ANSWERED_REACTION, true);
    }
  };

  /**
   * `/frontdesk` offers to carry the old front desk's watches over: the
   * button's callback (`fd:<n>`) names one of these, kept in memory (a
   * restart forgets them, and the button then says so).
   */
  const frontDeskOffers = new Map<number, { from: string; to: string; name: string }>();
  let nextFrontDeskOffer = 1;

  /**
   * `/frontdesk` (#225, step 5), the owner's, in a session's own topic of
   * their private chat: makes that session the front desk. Handled here, it
   * never reaches a session.
   */
  const frontDeskCommand = async (message: TgMessage): Promise<void> => {
    const threadId = threadOf(message);
    const identity = threadId === undefined ? undefined : sessionTopics.identityOf(threadId);
    if (identity === undefined) {
      const front = server.attachedLabel;
      await answerIn(
        message,
        `Send /frontdesk in a session's own topic to make that session the front desk.${front === undefined ? "" : ` The front desk is ${front}.`}`,
      );
      return;
    }
    const choice = await server.makeFrontDesk(identity);
    if (choice.status === "not-attached") {
      await answerIn(message, `${choice.name} is not attached; the front desk stays where it is.`);
      return;
    }
    const given = choice.roleAdded === true ? " It was given the front-desk role." : "";
    if (choice.status === "already") {
      await answerIn(
        message,
        choice.roleAdded === true
          ? `${choice.name} is the front desk now.${given}${frontDeskLimitWarning(choice.name, choice.limited)}`
          : `${choice.name} is the front desk already.${frontDeskLimitWarning(choice.name, choice.limited)}`,
      );
      return;
    }
    const previous = choice.previous;
    const text = `${choice.name} is the front desk now.${given}${previous === undefined ? "" : ` ${previous.name} keeps its topic, its conversations and its watches.`}${frontDeskLimitWarning(choice.name, choice.limited)}`;
    if (previous === undefined || previous.watches === 0) {
      await answerIn(message, text);
      return;
    }
    const offer = nextFrontDeskOffer++;
    frontDeskOffers.set(offer, {
      from: previous.sessionId,
      to: choice.sessionId,
      name: previous.name,
    });
    while (frontDeskOffers.size > 16) {
      const oldest = frontDeskOffers.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      frontDeskOffers.delete(oldest);
    }
    const messageIds = await telegram.send(message.chat.id, text, {
      threadId,
      replyMarkup: {
        inline_keyboard: [
          [
            {
              text: `Carry over ${previous.name}'s watches (${previous.watches})`,
              callback_data: `fd:${offer}`,
            },
          ],
        ],
      },
    });
    recordSent({ chatId: message.chat.id, threadId, messageIds, text, by: "switchboard" });
  };

  /**
   * `/role`, `/role add|remove|lead <role>` (docs/design/roles.md), the
   * owner's, in a session's own topic of their private chat: shows or changes
   * that session's roles. `/role lead front-desk` is `/frontdesk`. Handled
   * here, it never reaches a session.
   */
  const roleCommand = async (message: TgMessage, args: string): Promise<void> => {
    const threadId = threadOf(message);
    const identity = threadId === undefined ? undefined : sessionTopics.identityOf(threadId);
    if (identity === undefined) {
      await answerIn(message, ROLE_USAGE);
      return;
    }
    const words = args
      .trim()
      .split(/\s+/)
      .filter((word) => word !== "");
    const [op, role, ...rest] = words;
    if (op === undefined) {
      const shown = server.rolesOf(identity);
      const others = shown.defined.filter((name) => !shown.held.includes(name));
      await answerIn(
        message,
        `${shown.name} holds ${rolesText(shown.held)}${
          shown.front ? " and is the front desk" : ""
        }${shown.attached ? "" : " (not attached)"}.${
          others.length === 0 ? "" : ` Roles it can be given: ${others.join(", ")}.`
        }`,
      );
      return;
    }
    if (
      (op !== "add" && op !== "remove" && op !== "lead") ||
      role === undefined ||
      rest.length > 0
    ) {
      await answerIn(
        message,
        "Use /role, /role add <role>, /role remove <role> or /role lead <role>.",
      );
      return;
    }
    const name = role.toLowerCase();
    if (op === "lead") {
      const problem = server.leadProblem(name);
      if (problem !== undefined) {
        await answerIn(message, problem);
        return;
      }
      if (name === FRONT_DESK_ROLE) {
        await frontDeskCommand(message);
        return;
      }
      const choice = await server.makeRoleLead(identity, name);
      if (choice.status === "not-attached") {
        await answerIn(message, `${choice.name} is not attached; ${name} stays where it is.`);
        return;
      }
      const given = choice.roleAdded === true ? ` It was given ${name}.` : "";
      const limit =
        choice.limited === undefined
          ? ""
          : ` ⚠️ ${choice.name} is out of its usage limits${choice.limited.until}: another holder takes the role's work until it has headroom again.`;
      if (choice.status === "already") {
        await answerIn(message, `${choice.name} leads ${name} already.${given}${limit}`);
        return;
      }
      await answerIn(
        message,
        `${choice.name} leads ${name} now: it takes the role's work.${given}${
          choice.previous === undefined ? "" : ` ${choice.previous.name} holds the role still.`
        }${limit}`,
      );
      return;
    }
    const change = await server.changeRoles(identity, op, name);
    switch (change.status) {
      case "not-attached":
        await answerIn(
          message,
          `${change.name} is not attached; its roles change when it is (its own copy wins when it attaches).`,
        );
        return;
      case "generic":
        await answerIn(
          message,
          "generic means no role: remove the session's roles to make it generic.",
        );
        return;
      case "undefined":
        await answerIn(
          message,
          `The bot config does not define ${change.role}. It defines ${change.defined.join(", ")}.`,
        );
        return;
      case "sandbox":
        await answerIn(
          message,
          `${change.name} is a sandbox session: it holds the roles its profile and creator give it in the config (roles:), now ${rolesText(change.held)}. Change them there, then /teleclaude reload.`,
        );
        return;
      case "already":
        await answerIn(message, `${change.name} holds ${name} already.`);
        return;
      case "not-held":
        await answerIn(
          message,
          `${change.name} does not hold ${name}; it holds ${rolesText(change.held)}.`,
        );
        return;
      case "changed":
        await answerIn(message, `${change.name} holds ${rolesText(change.held)} now.`);
        return;
      case "default":
        await answerIn(
          message,
          `${change.name} has no roles set now, so it holds the bot's default role, ${rolesText(change.held)}.`,
        );
        return;
    }
  };

  /**
   * `/info` in a session's own topic of the owner's private chat adds that
   * session's facts (docs/design/session-metadata.md), and `/status` there,
   * while that session is away, says it is offline; anywhere else they stay
   * as they are.
   */
  const withSessionFacts = (command: string, message: TgMessage, reply: string): string => {
    if ((command !== "info" && command !== "status") || message.chat.id !== bot.ownerId) {
      return reply;
    }
    const threadId = threadOf(message);
    const identity = threadId === undefined ? undefined : sessionTopics.identityOf(threadId);
    if (command === "status") {
      // In the topic of a session that is away, /status says so first (where its messages go).
      const offline = identity === undefined ? undefined : server.offlineTopicStatus(identity);
      return offline === undefined ? reply : `${offline}\n\n${reply}`;
    }
    const known = identity === undefined ? undefined : server.identityFacts(identity);
    if (known === undefined) {
      return reply;
    }
    const lines = factLines(known.facts, now());
    return `${reply}\n\nThis session (${known.name}):\n${lines.map((line) => `  ${line}`).join("\n")}`;
  };

  /**
   * The owner's bare `/plans` in their private chat, outside a session's topic: the plans
   * dialogue (docs/design/credential-custody.md#the-plans-dialogue). In a session's topic, and
   * with a plan's name (`/plans <name>`), it stays the runner's: the session's plan and a
   * switch. False when the message is no such command.
   */
  const plansCommand = async (message: TgMessage): Promise<boolean> => {
    if (
      message.chat.type !== "private" ||
      message.chat.id !== bot.ownerId ||
      message.from?.id !== bot.ownerId
    ) {
      return false;
    }
    const command = /^\/plans(?:@([A-Za-z0-9_]+))?\s*$/.exec(message.text ?? "");
    if (
      command === null ||
      (command[1] !== undefined &&
        command[1].toLowerCase() !== (identity.username ?? "").toLowerCase())
    ) {
      return false;
    }
    const threadId = threadOf(message);
    if (threadId !== undefined && sessionTopics.identityOf(threadId) !== undefined) {
      // A session's topic: its runner's /plans (the session's plan and a switch).
      return false;
    }
    // Not awaited: the runners may take seconds to answer.
    void plansForms
      .open({ chatId: message.chat.id, threadId, input: {} })
      .catch((error: unknown) => log(`/plans failed: ${(error as Error).message}`));
    return true;
  };

  /**
   * Telegram Business's "Manage bot" tap (docs/secretary.md#manage-bot): `/start bizChat<id>` in
   * the owner's private chat with the bot, from the owner. A recorded chat wakes the session
   * holding the secretary role with it (nothing kept when none holds it) and gets its card; a chat
   * the record doesn't know gets the card with its switches by id; the bot's own id (the tap above
   * the owner's chat with the bot) and a payload without an id are answered in words. The kind and
   * the id are logged, never a name. Anyone else's `/start bizChat…` is an ordinary `/start`:
   * false, as for a message that is no such start.
   */
  const manageBotStart = async (message: TgMessage): Promise<boolean> => {
    if (
      message.chat.type !== "private" ||
      message.chat.id !== bot.ownerId ||
      message.from?.id !== bot.ownerId
    ) {
      return false;
    }
    const start = parseManageBotStart(message.text, identity.username);
    if (start.kind === "none") {
      return false;
    }
    const threadId = threadOf(message);
    const answer = (text: string) =>
      telegram
        .send(message.chat.id, text, { threadId })
        .catch((error: unknown) => log(`Manage bot: ${(error as Error).message}`));
    if (start.kind === "malformed") {
      events.info("secretary.manage_bot", "the owner's Manage bot tap", { kind: "malformed" });
      await answer(
        "That “Manage bot” tap carried no chat id I can read (Telegram sends /start bizChat<id>), so there is nothing to show.",
      );
      return true;
    }
    const chatId = start.chatId;
    if (chatId === identity.id) {
      events.info("secretary.manage_bot", "the owner's Manage bot tap", {
        kind: "bot",
        chat_id: chatId,
      });
      await answer(
        "This is your chat with me, the bot itself: secretary mode never records it (what you write here reaches me the normal way), so there is nothing to manage for it.",
      );
      return true;
    }
    if (liveSecretary === undefined) {
      events.info("secretary.manage_bot", "the owner's Manage bot tap", {
        kind: "unconfigured",
        chat_id: chatId,
      });
      await answer(
        "Secretary mode isn't configured for this bot (secretary: in its config), so I keep no record of your chats and have nothing to manage (docs/secretary.md).",
      );
      return true;
    }
    const recorded = secretary.chatCard(chatId) !== undefined;
    let woke: "sent" | "no-holder" | undefined;
    if (recorded) {
      // The record's latest page, as the secretary tool's history gives it by default.
      const event = secretary.wakeEvent(chatId, MAX_HISTORY_MESSAGES);
      if (event !== undefined) {
        woke = server.wakeSecretary(event) ? "sent" : "no-holder";
      }
    }
    events.info("secretary.manage_bot", "the owner's Manage bot tap", {
      kind: recorded ? "recorded" : "unknown",
      chat_id: chatId,
      ...(woke !== undefined && { woke }),
    });
    void manageBotForms
      .open({
        chatId: message.chat.id,
        threadId,
        input: {
          chatId,
          ...(threadId !== undefined && { threadId }),
          ...(woke !== undefined && { woke }),
        },
      })
      .catch((error: unknown) => log(`Manage bot failed: ${(error as Error).message}`));
    return true;
  };

  /**
   * The owner's bare `/envoy` in their private chat: the dialogue of the Telegram account the bot
   * uses through the envoy (docs/envoy.md#logging-in-from-the-bot). False when the message is no
   * such command.
   */
  const envoyCommand = async (message: TgMessage): Promise<boolean> => {
    if (
      message.chat.type !== "private" ||
      message.chat.id !== bot.ownerId ||
      message.from?.id !== bot.ownerId
    ) {
      return false;
    }
    const command = /^\/envoy(?:@([A-Za-z0-9_]+))?\s*$/.exec(message.text ?? "");
    if (
      command === null ||
      (command[1] !== undefined &&
        command[1].toLowerCase() !== (identity.username ?? "").toLowerCase())
    ) {
      return false;
    }
    const threadId = threadOf(message);
    void envoyForms
      .open({
        chatId: message.chat.id,
        threadId,
        input: threadId === undefined ? {} : { threadId },
      })
      .catch((error: unknown) => log(`/envoy failed: ${(error as Error).message}`));
    return true;
  };

  /**
   * The owner's `/backfill` in their private chat (docs/envoy.md#backfill): bare, the dialogue;
   * with words (`/backfill 1y @someone`), a backfill of those chats at once. False when the
   * message is no such command.
   */
  const backfillCommand = async (message: TgMessage): Promise<boolean> => {
    if (
      message.chat.type !== "private" ||
      message.chat.id !== bot.ownerId ||
      message.from?.id !== bot.ownerId
    ) {
      return false;
    }
    const command = /^\/backfill(?:@([A-Za-z0-9_]+))?(?:\s+(.*))?\s*$/s.exec(message.text ?? "");
    if (
      command === null ||
      (command[1] !== undefined &&
        command[1].toLowerCase() !== (identity.username ?? "").toLowerCase())
    ) {
      return false;
    }
    const threadId = threadOf(message);
    const words = command[2]?.trim() ?? "";
    if (words === "") {
      void backfillForms
        .open({
          chatId: message.chat.id,
          threadId,
          input: threadId === undefined ? {} : { threadId },
        })
        .catch((error: unknown) => log(`/backfill failed: ${(error as Error).message}`));
      return true;
    }
    // `/backfill [span] [chat ...]`: the owner's word for a backfill, at once.
    const answer = (text: string) =>
      telegram
        .send(message.chat.id, text, { threadId })
        .catch((error: unknown) => log(`/backfill: ${(error as Error).message}`));
    const parsed = parseBackfillArgs(words, (username) => store.business.chatByUsername(username));
    if ("error" in parsed) {
      await answer(parsed.error);
      return true;
    }
    const account = await readBotEnvoy();
    if (account === undefined) {
      await answer("This bot uses no Telegram account through the envoy: set it up with /envoy.");
      return true;
    }
    if (parsed.chats.length === 0) {
      await answer(
        "Choose the people first: /backfill alone opens the form with Telegram's people picker, or name them: /backfill [span] <id or @username> ...",
      );
      return true;
    }
    const error = envoyBackfills.start(account, parsed.chats, {
      since: parsed.sinceMs === undefined ? undefined : now() - parsed.sinceMs,
      threadId,
    });
    if (error !== undefined) {
      await answer(`The backfill didn't start: ${error}`);
    }
    return true;
  };

  /**
   * The owner's `/brief [on|off]` and `/digest` in a sandbox session's topic of their DM
   * (#409): whether the session's briefs come there, and its digest now. The switchboard's,
   * whoever the topic's messages go to (the session with owner-terminal, else the front desk);
   * in a runner session's topic the runner answers `/brief`. False when the message is no
   * such command.
   */
  const sandboxBriefCommand = async (message: TgMessage): Promise<boolean> => {
    const threadId = threadOf(message);
    if (
      message.chat.type !== "private" ||
      message.chat.id !== bot.ownerId ||
      message.from?.id !== bot.ownerId ||
      threadId === undefined
    ) {
      return false;
    }
    const command = /^\/(brief|digest)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/.exec(
      message.text ?? "",
    );
    if (
      command === null ||
      (command[2] !== undefined &&
        command[2].toLowerCase() !== (identity.username ?? "").toLowerCase())
    ) {
      return false;
    }
    const topic = sessionTopics.identityOf(threadId);
    const slot = topic === undefined ? undefined : server.sandboxSlotOf(topic);
    if (topic === undefined || slot === undefined) {
      return false;
    }
    const name = server.sessionName(topic) ?? slot.profile;
    const word = (command[3] ?? "").trim().toLowerCase();
    if (command[1] === "digest") {
      if (word !== "") {
        await answerIn(message, "Use /digest alone, in a sandbox session's topic.");
        return true;
      }
      await answerIn(
        message,
        server.requestSandboxDigest(slot)
          ? `Asked ${name} for its digest: it comes here when the session is idle.`
          : `${name}'s runner isn't linked now: no digest.`,
      );
      return true;
    }
    if (word === "") {
      const on = server.sandboxBriefOn(slot.profile, slot.creator);
      await answerIn(
        message,
        on
          ? `Briefs of ${name} are on: when it goes idle after work, its /recap comes here. /brief off stops them.`
          : `Briefs of ${name} are off. /brief on: when it goes idle after work, its /recap comes here, paid from its plan.`,
      );
      return true;
    }
    if (word !== "on" && word !== "off") {
      await answerIn(message, "Use /brief, /brief on or /brief off.");
      return true;
    }
    const told = server.setSandboxBrief(slot, word === "on");
    await answerIn(
      message,
      `Briefs of ${name} ${word}.${told ? "" : " Its runner isn't linked now: it hears of it when it links."}`,
    );
    return true;
  };

  /**
   * `/rename [name]` (#231), the owner's, in a session's own topic of their
   * private chat: names that session (its topic follows); with no name, says
   * the current one. Handled here, it never reaches a session.
   */
  const renameCommand = async (message: TgMessage, args: string): Promise<void> => {
    const threadId = threadOf(message);
    const identity = threadId === undefined ? undefined : sessionTopics.identityOf(threadId);
    if (identity === undefined) {
      await answerIn(
        message,
        "Send /rename <name> in a session's own topic to rename that session.",
      );
      return;
    }
    const current = server.sessionName(identity);
    if (args.trim() === "") {
      await answerIn(
        message,
        `This session goes by ${current ?? "no name yet"}. Rename it: /rename <name>`,
      );
      return;
    }
    const result = server.renameSession(identity, args, { by: "owner" });
    await answerIn(
      message,
      result.ok
        ? result.previous === undefined || result.previous === result.name
          ? `This session goes by ${result.name}.`
          : `${result.previous} goes by ${result.name} now.`
        : `Not renamed: ${result.reason}.`,
    );
  };

  /**
   * /handoff (#225): the owner hands what is held for one session to
   * another. In a session's own topic `<to>` alone names the target; else
   * both are named.
   */
  const handoffCommand = async (message: TgMessage, args: string): Promise<void> => {
    const parsed = parseHandoffArgs(args);
    const threadId = threadOf(message);
    const here = threadId === undefined ? undefined : sessionTopics.identityOf(threadId);
    const from = parsed?.from ?? here;
    if (parsed === undefined || from === undefined) {
      await answerIn(message, HANDOFF_USAGE);
      return;
    }
    const result = server.handOffHeld(from, parsed.to);
    await answerIn(
      message,
      !result.ok
        ? `Not handed off: ${result.reason}.`
        : result.count === 0
          ? `Nothing is held for ${result.from}.`
          : result.delivered
            ? `${result.count} held item(s) of ${result.from} handed to ${result.to}.`
            : `${result.count} held item(s) of ${result.from} are now held for ${result.to}, who is away.`,
    );
  };

  /**
   * `/spawn [<name> [folder]]`, the owner's, in their private chat
   * (docs/design/spawning.md, docs/design/runner-extensions.md#spawn-with-arguments):
   * the pre-filled form, or with a clear request the lifetime's buttons and
   * then the spawn. In a session's own topic that session's runner is chosen.
   */
  const spawnCommand = async (message: TgMessage, args: string): Promise<void> => {
    const threadId = threadOf(message);
    const identity = threadId === undefined ? undefined : sessionTopics.identityOf(threadId);
    const here =
      threadId === undefined || identity === undefined ? undefined : { identity, threadId };
    const words = args.trim().split(/\s+/);
    if (words[0]?.toLowerCase() === "clean") {
      // The folders ended spawns left (docs/design/spawning.md#cleanup).
      if (words.length > 1) {
        await answerIn(
          message,
          "/spawn clean takes nothing more: it lists the folders to clean up.",
        );
        return;
      }
      await cleanForms.open({ chatId: message.chat.id, threadId, input: {} });
      return;
    }
    // `/spawn end fix-42` and the like: the sessions are managed in /sessions.
    const pointer = spawnVerbPointer(args);
    if (pointer !== undefined) {
      await answerIn(message, pointer);
      return;
    }
    const prefill = parseSpawnPrefill(args);
    await spawnForms.open({
      chatId: message.chat.id,
      threadId,
      input: { here, ...(prefill !== undefined && { prefill }) },
    });
  };

  /**
   * `/sessions`, the owner's, in their private chat (docs/design/spawning.md#the-owners-control):
   * the dialogue that manages the runners' sessions.
   */
  const sessionsCommand = async (message: TgMessage, args: string): Promise<void> => {
    if (args.trim() !== "") {
      await answerIn(message, "/sessions takes no arguments: it opens the dialogue.");
      return;
    }
    await sessionForms.open({ chatId: message.chat.id, threadId: threadOf(message), input: {} });
  };

  /** The most timers `/timers` lists (each with its button), to stay within a message. */
  const TIMERS_LISTED = 30;

  /** `/timers`' text and its Cancel buttons: every timer on the bot, the soonest first. */
  const timersBoard = (): {
    text: string;
    buttons: { text: string; callback_data: string }[][];
  } => {
    const all = timers.list().map(timerView);
    if (all.length === 0) {
      return { text: "No timers on this bot.", buttons: [] };
    }
    const shown = all.slice(0, TIMERS_LISTED);
    const lines = shown.map((view) => {
      const note =
        view.note === undefined
          ? ""
          : `\n   ${view.note.length > 80 ? `${view.note.slice(0, 79)}…` : view.note}`;
      return `• ${describeTimer(view, { setter: true })}${note}`;
    });
    const more = all.length - shown.length;
    return {
      text: [
        `Timers (${all.length}):`,
        ...lines,
        ...(more > 0 ? [`…and ${more} more, set later (cancel some to see them).`] : []),
      ].join("\n"),
      buttons: shown.map((view) => [
        { text: `Cancel ${view.name ?? view.id}`.slice(0, 60), callback_data: `tm:${view.id}` },
      ]),
    };
  };

  /**
   * `/jobs`, the owner's, in their private chat (docs/jobs.md#listing-jobs):
   * every scheduled job, its next run and how its last one went.
   */
  const jobsCommand = async (message: TgMessage, args: string): Promise<void> => {
    if (args.trim() !== "") {
      await answerIn(message, "/jobs takes no arguments: it lists every scheduled job.");
      return;
    }
    await answerIn(message, formatJobsReport(jobsReport()));
  };

  /**
   * `/timers`, the owner's, in their private chat (docs/timers.md): every
   * timer on the bot, with a button to cancel each.
   */
  const timersCommand = async (message: TgMessage, args: string): Promise<void> => {
    if (args.trim() !== "") {
      await answerIn(
        message,
        "/timers takes no arguments: it lists every timer, each with a Cancel button.",
      );
      return;
    }
    const board = timersBoard();
    const threadId = threadOf(message);
    const messageIds = await telegram.send(message.chat.id, board.text, {
      threadId,
      ...(board.buttons.length > 0 && { replyMarkup: { inline_keyboard: board.buttons } }),
    });
    recordSent({
      chatId: message.chat.id,
      threadId,
      messageIds,
      text: board.text,
      by: "switchboard",
    });
  };

  /** A press on `/timers`' Cancel buttons (`tm:<id>`); returns whether it was one. Owner only. */
  const onTimersPress = async (press: CallbackPress): Promise<boolean> => {
    const match = /^tm:(tm-[0-9a-f]{10})$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const answer = async (text: string): Promise<void> => {
      try {
        await telegram.answerCallback(press.id, text);
      } catch (error) {
        log(`answering a timers press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== bot.ownerId) {
      await answer("Only the bot's owner can do this.");
      return true;
    }
    const timer = timers.get(match[1] as string);
    if (timer === undefined) {
      await answer("That timer is gone already: it fired, or was cancelled.");
    } else {
      timers.cancel(timer, "the owner");
      await answer(`Cancelled ${timer.name ?? timer.id}.`);
    }
    const pressed = press.message;
    if (pressed !== undefined && pressed.message_id !== 0) {
      const board = timersBoard();
      try {
        await telegram.callApi("editMessageText", {
          chat_id: pressed.chat.id,
          message_id: pressed.message_id,
          text: board.text,
          reply_markup: { inline_keyboard: board.buttons },
        });
      } catch (error) {
        log(`updating the timers list failed: ${(error as Error).message}`);
      }
    }
    return true;
  };

  /**
   * `/settings`'s save confirmations waiting for the owner's press: the
   * button's callback (`ss:<n>:save|cancel`) names the fingerprint of the
   * runtime settings shown, kept in memory (a restart forgets them).
   */
  const settingsChoices = new Map<number, string>();
  let nextSettingsChoice = 1;

  /**
   * `/settings [save]`, the owner's, in their private chat
   * (docs/configuration.md#saving-runtime-settings): the runtime settings that
   * override the config, next to what it says; with save, a Save button that
   * writes them into the config and clears them here.
   */
  const settingsCommand = async (message: TgMessage, args: string): Promise<void> => {
    const word = args.trim().toLowerCase();
    if (word !== "" && word !== "save") {
      await answerIn(
        message,
        "Use /settings for the runtime settings that override the config, or /settings save to write them into it.",
      );
      return;
    }
    let report: Awaited<ReturnType<RuntimeSettings["report"]>>;
    try {
      report = await runtimeSettings.report();
    } catch (error) {
      log(`/settings failed: ${(error as Error).message}`);
      await answerIn(message, `Couldn't read the runtime settings: ${(error as Error).message}`);
      return;
    }
    if (word === "" || report.overrides.length === 0 || report.cannotSave !== undefined) {
      await answerIn(message, formatSettingsReport(report, "/settings save"));
      return;
    }
    const choice = nextSettingsChoice++;
    settingsChoices.set(choice, report.fingerprint);
    while (settingsChoices.size > 16) {
      const oldest = settingsChoices.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      settingsChoices.delete(oldest);
    }
    const threadId = threadOf(message);
    const text = formatSettingsReport(report);
    const messageIds = await telegram.send(message.chat.id, text, {
      threadId,
      replyMarkup: {
        inline_keyboard: [
          [
            { text: "Save", callback_data: `ss:${choice}:save` },
            { text: "Cancel", callback_data: `ss:${choice}:cancel` },
          ],
        ],
      },
    });
    recordSent({ chatId: message.chat.id, threadId, messageIds, text, by: "switchboard" });
  };

  /** A press on `/settings save`'s buttons; returns whether it was one. Owner only. */
  const onSettingsPress = async (press: CallbackPress): Promise<boolean> => {
    const match = /^ss:(\d+):(save|cancel)$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const answer = async (text: string): Promise<void> => {
      try {
        await telegram.answerCallback(press.id, text);
      } catch (error) {
        log(`answering a settings press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== bot.ownerId) {
      await answer("Only the bot's owner can do this.");
      return true;
    }
    const expected = settingsChoices.get(Number(match[1]));
    settingsChoices.delete(Number(match[1]));
    const pressed = press.message?.message_id;
    if (pressed !== undefined && pressed !== 0 && press.message !== undefined) {
      try {
        await telegram.callApi("editMessageReplyMarkup", {
          chat_id: press.message.chat.id,
          message_id: pressed,
          reply_markup: { inline_keyboard: [] },
        });
      } catch (error) {
        log(`removing the settings buttons failed: ${(error as Error).message}`);
      }
    }
    if (expected === undefined) {
      await answer("This choice expired: send /settings save again.");
      return true;
    }
    if (match[2] === "cancel") {
      await answer("Not saved.");
      return true;
    }
    await answer("Saving…");
    const chatId = press.message?.chat.id ?? bot.ownerId;
    const threadId = press.message?.is_topic_message ? press.message.message_thread_id : undefined;
    let text: string;
    try {
      text = formatSettingsReport(await runtimeSettings.save(expected));
    } catch (error) {
      log(`/settings save failed: ${(error as Error).message}`);
      text = `Not saved: ${(error as Error).message}`;
    }
    await sendText(chatId, text, threadId, "switchboard");
    return true;
  };

  /** A press on a form's buttons (`/spawn`, extensions' forms); returns whether it was one. */
  const onFormPress = async (press: CallbackPress): Promise<boolean> => {
    const pressed = forms.press(press.data, press.from.id);
    if (!pressed.handled) {
      return false;
    }
    try {
      await telegram.answerCallback(press.id, pressed.toast);
    } catch (error) {
      log(`answering a form press failed: ${(error as Error).message}`);
    }
    return true;
  };

  /**
   * The owner renamed a session's own topic in Telegram (#231): the session
   * takes the new name (without the status mark); a name that can't be taken
   * is answered in the topic, and the topic gets its name back.
   */
  const onSessionTopicRenamed = async (message: TgMessage, threadId: number): Promise<void> => {
    const title = message.forum_topic_edited?.name;
    const identity = sessionTopics.identityOf(threadId);
    if (title === undefined || identity === undefined) {
      return;
    }
    const result = server.renameSession(identity, title, { by: "owner", topicTitle: title });
    if (!result.ok) {
      await answerIn(message, `The session keeps its name: ${result.reason}.`);
    }
  };

  /** The owner's action messages for kept work, per role (#261, answer 3). */
  const keptBoard = new KeptBoard({
    telegram,
    server: () => server,
    ownerId: bot.ownerId,
    statusThread: () => sessionTopics.status(),
    recordSent: (sent) => recordSent({ ...sent, by: "switchboard" }),
    log,
  });

  /** A press on `/frontdesk`'s button; returns whether it was one. Owner only. */
  const onFrontDeskPress = async (press: CallbackPress): Promise<boolean> => {
    const match = /^fd:(\d+)$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const answer = async (text: string): Promise<void> => {
      try {
        await telegram.answerCallback(press.id, text);
      } catch (error) {
        log(`answering a front desk press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== bot.ownerId) {
      await answer("Only the bot's owner can do this.");
      return true;
    }
    const offer = frontDeskOffers.get(Number(match[1]));
    frontDeskOffers.delete(Number(match[1]));
    const moved = offer === undefined ? 0 : server.carryWatches(offer.from, offer.to);
    await answer(
      moved > 0
        ? `Carried over ${moved} watch(es).`
        : "Nothing to carry over: the watches are gone or this offer expired.",
    );
    const pressed = press.message?.message_id;
    if (pressed !== undefined && pressed !== 0 && press.message !== undefined) {
      try {
        await telegram.callApi("editMessageReplyMarkup", {
          chat_id: press.message.chat.id,
          message_id: pressed,
          reply_markup: { inline_keyboard: [] },
        });
      } catch (error) {
        log(`removing the front desk button failed: ${(error as Error).message}`);
      }
    }
    return true;
  };

  /**
   * General's pinned intro in the owner's chat names the front desk: edited
   * when the role moves (#225, step 5). Without a recorded intro (an older
   * chat, or no topics), nothing to do.
   */
  const updateGeneralIntro = async (): Promise<void> => {
    try {
      const intro = store.introMessage(bot.ownerId);
      const front = server.attachedLabel;
      if (intro === undefined || front === undefined) {
        return;
      }
      const text = dmTopicIntro("general", "General", true, front);
      if (text === intro.text) {
        return;
      }
      await deps.telegram.callApi("editMessageText", {
        chat_id: bot.ownerId,
        message_id: intro.messageId,
        text,
      });
      store.updateStatusText(intro.row, text, now());
    } catch (error) {
      const message = (error as Error).message;
      if (!/message is not modified/i.test(message)) {
        log(`updating General's intro failed: ${message}`);
      }
    }
  };

  /** Answers what the switchboard handles itself: its commands, configured responses, refusals. */
  const answerBySwitchboard = async (
    message: TgMessage,
    decision: Extract<Route, { action: "command" | "respond" | "refuse" }>,
  ): Promise<void> => {
    if (decision.action === "refuse") {
      events.info("message.refused", "refused a private message", {
        user_id: message.from?.id,
        username: message.from?.username,
        user_name: events.personName(senderName(message.from)),
      });
      await sendText(message.chat.id, REFUSAL, threadOf(message), "switchboard");
      return;
    }
    if (decision.action === "respond" && decision.app !== undefined) {
      if (apps === undefined || message.from === undefined) {
        await answerIn(message, "Apps are not set up for this bot.");
        return;
      }
      const threadId = threadOf(message);
      await apps.answerCommand(
        decision.app,
        {
          userId: message.from.id,
          chatId: message.chat.id,
          ...(threadId !== undefined && { threadId }),
          ...(message.ephemeral_message_id !== undefined && {
            replyToEphemeral: message.ephemeral_message_id,
          }),
          // Someone without access came in by the command's `access: any`: only an app open to anyone.
          ...(store.accessOf(message.from.id, bot.ownerId) === "none" && { anyOnly: true }),
        },
        (text) => answerIn(message, text),
      );
      return;
    }
    if (decision.action === "respond" && decision.extension !== undefined) {
      const name = decision.extension;
      const from = message.from;
      const owned = extensions.telegramCommands().find((command) => command.name === name);
      if (from === undefined || owned === undefined) {
        await answerIn(message, `/${name} is not available now.`);
        return;
      }
      if (owned.access === "owner" && from.id !== bot.ownerId) {
        await answerIn(message, `/${name} is for the bot's owner.`);
        return;
      }
      const threadId = threadOf(message);
      // In the background, like a code command: the extension may take a while.
      void extensions
        .runTelegramCommand(name, {
          chatId: message.chat.id,
          ...(threadId !== undefined && { threadId }),
          user: { id: from.id, ...(from.username !== undefined && { username: from.username }) },
          args: decision.args ?? "",
        })
        .then((ran) => (ran?.answer === undefined ? undefined : answerIn(message, ran.answer)))
        .catch((error: unknown) => log(`/${name} failed: ${(error as Error).message}`));
      return;
    }
    if (decision.action === "respond" && decision.code !== undefined) {
      // In the background: a run may take minutes, and updates keep coming meanwhile.
      void runCodeCommand(message, decision.code, decision.args ?? "").catch((error: unknown) =>
        log(`/${decision.code} failed: ${(error as Error).message}`),
      );
      return;
    }
    if (decision.action === "respond") {
      await answerResponse(message, decision);
      return;
    }
    if (
      decision.command === "frontdesk" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      await frontDeskCommand(message);
      return;
    }
    if (
      decision.command === "role" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      await roleCommand(message, decision.args);
      return;
    }
    if (
      decision.command === "rename" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      await renameCommand(message, decision.args);
      return;
    }
    if (
      decision.command === "handoff" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      await handoffCommand(message, decision.args);
      return;
    }
    if (
      decision.command === "settings" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      await settingsCommand(message, decision.args);
      return;
    }
    if (
      decision.command === "restart_switchboard" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      await restartSwitchboardCommand(message);
      return;
    }
    if (
      decision.command === "jobs" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      await jobsCommand(message, decision.args);
      return;
    }
    if (
      decision.command === "timers" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      await timersCommand(message, decision.args);
      return;
    }
    if (
      decision.command === "grants" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      // The per-user grants (docs/design/model-tools.md#grants): a dialogue on the form engine.
      if (decision.args.trim() !== "") {
        await answerIn(message, "/grants takes nothing more: it lists the grants and denials.");
        return;
      }
      await grantsForms.open({ chatId: message.chat.id, threadId: threadOf(message), input: {} });
      return;
    }
    if (
      decision.command === "spawn" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      // Not awaited: the runner may take seconds to answer, and the chat goes on meanwhile.
      void spawnCommand(message, decision.args).catch((error: unknown) =>
        log(`/spawn failed: ${(error as Error).message}`),
      );
      return;
    }
    if (
      decision.command === "sessions" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      // Not awaited: the runners may take seconds to answer.
      void sessionsCommand(message, decision.args).catch((error: unknown) =>
        log(`/sessions failed: ${(error as Error).message}`),
      );
      return;
    }
    const recent =
      recentForward !== undefined && Date.now() - recentForward.at <= RECENT_FORWARD_MS
        ? recentForward.message
        : undefined;
    if (
      decision.command === "allow" &&
      message.from?.id === bot.ownerId &&
      message.chat.id === bot.ownerId
    ) {
      const pick = allowPicker(decision.args, message, recent);
      if (pick !== undefined) {
        await allowPick(message, pick);
        return;
      }
    }
    const reply = await answerCommand(decision.command, decision.args, message, {
      ownerId: bot.ownerId,
      store,
      attachedLabel: server.attachedLabel,
      delegation: server.attachedDelegation,
      recentForward: recent,
      describe,
      transcription: await transcription.state(),
      build: { label: buildLabel(build), uptimeMs: now() - startedAt },
      botId: identity.id,
      budgetAlertConfigured: () => budgetAlertConfigured,
      secretary: (args) => secretaryCommand(secretary, args, liveSecretary !== undefined),
      reloadConfig: () => reloader.reload(),
      settings: {
        describe: () => deps.telegram.describeBot(),
        set: (settings) => deps.telegram.setMySettings(settings),
        ...(bot.inline !== undefined && {
          keywords: () => [...(bot.inline?.handlers.keys() ?? [])],
        }),
      },
    });
    await answerIn(message, withSessionFacts(decision.command, message, reply));
    if (decision.command === "status" && message.from?.id === bot.ownerId) {
      await statusBoard?.refresh();
    }
  };

  /**
   * Late messages held per chat until the backlog is quiet: the ones that
   * would have reached the session, and the newest of each thing the
   * switchboard answers itself (so a backlog of /status does not flood the chat).
   */
  interface Backlog {
    forwards: TgMessage[];
    answers: Map<
      string,
      { message: TgMessage; decision: Parameters<typeof answerBySwitchboard>[1] }
    >;
    timer?: NodeJS.Timeout;
  }
  const backlogs = new Map<number, Backlog>();
  const settleMs = deps.staleSettleMs ?? STALE_SETTLE_MS;

  const holdStale = (message: TgMessage, decision: Route): void => {
    const chatId = message.chat.id;
    let backlog = backlogs.get(chatId);
    if (backlog === undefined) {
      backlog = { forwards: [], answers: new Map() };
      backlogs.set(chatId, backlog);
    }
    if (decision.action === "forward") {
      backlog.forwards.push(message);
    } else if (
      decision.action === "command" ||
      decision.action === "respond" ||
      decision.action === "refuse"
    ) {
      const key =
        decision.action === "command"
          ? `command:${decision.command}`
          : decision.action === "respond"
            ? `respond:${decision.text ?? ""}:${decision.photo ?? ""}:${decision.app ?? ""}:${decision.code ?? ""} ${decision.args ?? ""}`
            : "refuse";
      backlog.answers.set(key, { message, decision });
    }
    clearTimeout(backlog.timer);
    backlog.timer = setTimeout(() => {
      backlogs.delete(chatId);
      flushStale(backlog).catch((error: unknown) =>
        log(`summarising a backlog in chat ${chatId} failed: ${(error as Error).message}`),
      );
    }, settleMs);
    backlog.timer.unref();
  };

  /** One summary to the session and one notice to the chat, instead of acting on each message. */
  const flushStale = async (backlog: Backlog): Promise<void> => {
    for (const { message, decision } of backlog.answers.values()) {
      await answerBySwitchboard(message, decision);
    }
    const { forwards } = backlog;
    const last = forwards.at(-1);
    if (last === undefined) {
      return;
    }
    const chatId = last.chat.id;
    const threadId = threadOf(last);
    events.info("backlog.held", "late messages kept, not delivered", {
      chat_id: chatId,
      count: forwards.length,
    });
    if (server.attachedLabel === undefined) {
      await sendText(chatId, NO_SESSION_REPLY, threadId, "switchboard");
      return;
    }
    const times = forwards.map((message) => message.date * 1000);
    const { chat } = last;
    const backlogTopic = store.topicName(chat.id, threadId);
    server.notifyAttached({
      type: "backlog",
      chat: {
        id: chat.id,
        type: chat.type === "channel" ? "supergroup" : chat.type,
        ...(chat.title !== undefined && { title: chat.title }),
        ...(threadId !== undefined && { threadId }),
        ...(backlogTopic !== undefined && { topic: backlogTopic }),
      },
      count: forwards.length,
      oldest: Math.min(...times),
      newest: Math.max(...times),
      ids: forwards.filter((message) => !isEphemeral(message)).map((m) => m.message_id),
    });
    await sendText(chatId, staleNotice(forwards.length), threadId, "switchboard", {
      silent: noticeSilent("offline-backlog", bot.quietNotices),
    });
  };

  /** Whether a pin by this user counts (`pins-from`). */
  const pinCounts = (userId: number | undefined): boolean => {
    if (bot.pinsFrom === "anyone") {
      return true;
    }
    if (userId === undefined) {
      return false;
    }
    return bot.pinsFrom === "owner" ? userId === bot.ownerId : isAllowed(userId);
  };

  /**
   * Records a pinned message: stored first if the bot hadn't seen it (from the
   * copy Telegram includes), then marked pinned. An inaccessible message
   * (date 0) can only be marked when already stored.
   */
  const storePin = (
    pinned: TgMessage,
    pin: { at: number; by?: TgUser | undefined; source: "service" | "chat" | "bot" },
  ): void => {
    const chatId = pinned.chat.id;
    if (!store.hasMessage(chatId, pinned.message_id) && pinned.date > 0) {
      store.record(pinned, { action: "ignore", reason: "pinned" });
    }
    const marked = store.markPinned({
      chatId,
      messageId: pinned.message_id,
      at: pin.at,
      ...(pin.by !== undefined && { by: pin.by.id }),
      ...(pin.by?.username !== undefined && { byUsername: pin.by.username }),
      source: pin.source,
    });
    if (marked) {
      telemetry.pinRecorded(pin.source);
      events.info("store.pinned", "a pinned message is kept by the pin retention", {
        chat_id: chatId,
        message_id: pinned.message_id,
        source: pin.source,
      });
    }
  };

  /** A pin service message: the pin counts if `pins-from` allows its author. */
  const onPinned = (service: TgMessage): void => {
    const pinned = service.pinned_message;
    if (pinned === undefined || !pinCounts(service.from?.id)) {
      return;
    }
    storePin(pinned, { at: service.date * 1000, by: service.from, source: "service" });
  };

  /** The bot pinned a message itself (send's pin option, or the admin pin action). */
  const ownPin = (chatId: number, messageId: number): void => {
    const marked = store.markPinned({
      chatId,
      messageId,
      at: Date.now(),
      by: identity.id,
      byUsername: identity.username,
      source: "bot",
    });
    if (marked) {
      telemetry.pinRecorded("bot");
    }
  };

  /**
   * The chat's current top pin (getChat returns only the latest one, even from
   * before the bot joined): stored and marked if new. Returns its message id.
   */
  const readTopPin = async (chatId: number): Promise<number | undefined> => {
    const chat = (await telegram.callApi("getChat", { chat_id: chatId })) as
      | { pinned_message?: TgMessage }
      | undefined;
    const pinned = chat?.pinned_message;
    if (pinned === undefined || pinned.message_id === 0) {
      return undefined;
    }
    // getChat doesn't say who pinned it: a group's top pin is a deliberate,
    // visible choice by its admins, so it is recorded whatever `pins-from` says.
    storePin(pinned, { at: Date.now(), source: "chat" });
    return pinned.message_id;
  };

  // Setup mode: when each person last got their id, so a chatty user gets it once a minute.
  const setupAnswered = new Map<number, number>();
  const handleSetup = async (message: TgMessage): Promise<void> => {
    const from = message.from;
    if (message.chat.type !== "private" || from === undefined || from.is_bot) {
      return;
    }
    events.info("setup.sender", "a message reached the bot in setup mode", { user_id: from.id });
    const last = setupAnswered.get(from.id);
    if (last !== undefined && now() - last < SETUP_REPLY_INTERVAL_MS) {
      return;
    }
    setupAnswered.set(from.id, now());
    await sendText(message.chat.id, setupReply(bot.name, from.id), undefined, "switchboard");
  };

  /**
   * What the session is told about a message: who sent it (with their access
   * now), where, what it replies to, unread forwards and its media.
   */
  const incoming = async (
    message: TgMessage,
    text: string,
    extra: { command?: IncomingMessage["command"]; tag?: TagDelivery | undefined },
  ): Promise<IncomingMessage> => {
    const { chat, from } = message;
    if (chat.type === "channel") {
      throw new Error("channel posts are never delivered");
    }
    const name = senderName(from);
    const threadId = threadOf(message);
    const unread = store.unreadCount(chat.id, threadId);
    // Ephemeral messages (only the sender and the bot see them) have message
    // id 0: they are named by their ephemeral id, take no reactions, get no
    // "typing…" (the whole chat would see it), and their media is described
    // only (it cannot be told apart by message id for download).
    const ephemeral = isEphemeral(message) ? message.ephemeral_message_id : undefined;
    // A forum topic's first message is not a reply target: every topic message "replies" to it.
    const target = replyTarget(message);
    const replyToEphemeral =
      target !== undefined && isEphemeral(target) ? target.ephemeral_message_id : undefined;
    const replyTo =
      target !== undefined && replyToEphemeral === undefined ? target.message_id : undefined;
    const replyToOption =
      replyTo !== undefined && message.reply_to_poll_option_id !== undefined
        ? store.optionReply(chat.id, replyTo, message.reply_to_poll_option_id)
        : undefined;
    const received = mediaOf(message);
    const media =
      received === undefined || ephemeral !== undefined
        ? received
        : await autoTranscribe(chat.id, message.message_id, threadId, received);
    const topic = store.topicName(chat.id, threadId);
    const lateBy = Date.now() - message.date * 1000;
    return {
      text,
      chat: {
        id: chat.id,
        type: chat.type,
        ...(chat.title !== undefined && { title: chat.title }),
        ...(threadId !== undefined && { threadId }),
        ...(topic !== undefined && { topic }),
      },
      from: {
        id: from?.id ?? 0,
        ...(name !== undefined && { name }),
        ...(from?.username !== undefined && { username: from.username }),
        ...(from !== undefined && { access: accessOf(from.id) }),
        ...(from?.is_bot === true && store.isPeer(from.id) && { peer: true as const }),
      },
      ...(extra.command !== undefined && { command: extra.command }),
      ...(unread > 0 && { unread }),
      ...(replyTo !== undefined && { replyTo }),
      ...(replyToOption !== undefined && { replyToOption }),
      ...(replyToEphemeral !== undefined && { replyToEphemeral }),
      ...(ephemeral === undefined
        ? { messageId: message.message_id }
        : { ephemeral: { id: ephemeral } }),
      ...(media !== undefined && {
        media: ephemeral === undefined ? describeDelivered(media) : toDescription(media),
      }),
      ...(media !== undefined &&
        message.media_group_id !== undefined && { mediaGroup: message.media_group_id }),
      ...(lateBy > LATE_DELIVERY_MS && { age: Math.round(lateBy / 1000) }),
      ...(extra.tag !== undefined && { tag: extra.tag }),
    };
  };

  /**
   * A message as `observe` reports it and the screener is told it (ObservedEvent `message`),
   * with what the update carries for the spam filter's signals: entities, the real sender chat,
   * an automatic forward, an inline bot, where a forward came from.
   */
  const observedMessage = (
    message: TgMessage,
    via: "addressed" | "watch" | "other",
    threadId: number | undefined,
  ): Extract<ObservedEvent, { type: "message" }> => {
    const text = messageText(message) ?? "";
    const noteFile = message.voice ?? message.video_note;
    const note: ObservedNote | undefined =
      noteFile === undefined
        ? undefined
        : {
            kind: message.voice !== undefined ? "voice" : "video_note",
            ...(noteFile.duration !== undefined && { duration: noteFile.duration }),
          };
    const from = message.from;
    const fromName = from === undefined ? undefined : senderName(from);
    const repliedTo = replyTarget(message);
    const entities = message.entities ?? message.caption_entities;
    const senderChat = message.sender_chat;
    const origin = message.forward_origin?.type;
    return {
      type: "message",
      chatId: message.chat.id,
      chatType: message.chat.type,
      ...(message.chat.username !== undefined && { chatUsername: message.chat.username }),
      ...("title" in message.chat &&
        message.chat.title !== undefined && { chatTitle: message.chat.title }),
      kind: messageKind(message as unknown as Record<string, unknown>),
      ...(threadId !== undefined && { threadId }),
      messageId: message.message_id,
      ...(repliedTo !== undefined && !isEphemeral(repliedTo) && { replyTo: repliedTo.message_id }),
      at: message.date * 1000,
      from: {
        id: from?.id ?? 0,
        ...(fromName !== undefined && { name: fromName }),
        ...(from?.is_bot === true && { bot: true }),
        ...(from?.username !== undefined && { username: from.username }),
        ...(from?.is_premium === true && { premium: true }),
      },
      ...(senderChat !== undefined && {
        senderChat: {
          id: senderChat.id,
          type: senderChat.type,
          ...(senderChat.title !== undefined && { title: senderChat.title }),
          ...(senderChat.username !== undefined && { username: senderChat.username }),
        },
      }),
      ...(message.is_automatic_forward === true && { automaticForward: true }),
      text,
      ...(entities !== undefined &&
        entities.length > 0 && {
          entities: entities.map((entity) => ({
            type: entity.type,
            offset: entity.offset,
            length: entity.length,
            ...(entity.url !== undefined && { url: entity.url }),
          })),
        }),
      ...(note !== undefined && { note }),
      via,
      ...(message.forward_origin !== undefined && { forwarded: true }),
      ...((origin === "user" ||
        origin === "hidden_user" ||
        origin === "chat" ||
        origin === "channel") && { forwardOrigin: origin }),
      ...(message.via_bot !== undefined && { viaBot: true }),
    };
  };

  /**
   * Asks the screener about a message of the bot's chats, when one screens its chat; with the
   * sender's standing in a group from the store. Undefined: not screened.
   */
  const screenMessage = (
    message: TgMessage,
    observed: Extract<ObservedEvent, { type: "message" }>,
    context: { stranger: boolean; access: boolean; handOver?: ScreenPath; edited?: boolean },
  ): ScreenAnswer | undefined => {
    if (
      !extensions.screening ||
      !extensions.screenCovers({
        path: "bot",
        chatId: message.chat.id,
        chatType: message.chat.type,
      })
    ) {
      return undefined;
    }
    // A post on behalf of a chat has a service bot as its `from`: its count would be everyone's.
    const standing =
      message.chat.type !== "private" &&
      message.from !== undefined &&
      message.sender_chat === undefined
        ? store.screenStanding(message.chat.id, message.from.id)
        : undefined;
    return extensions.screen({
      kind: "message",
      message: observed,
      ...(context.edited === true && { edited: true }),
      access: context.access,
      stranger: context.stranger,
      ...(context.handOver !== undefined && { handOver: context.handOver }),
      ...(standing !== undefined && {
        standing: {
          // The store holds the earlier ones; this one is not kept yet (or is the edited one).
          countInChat: standing.countInChat + (context.edited === true ? 0 : 1),
          ...(standing.joinedAt !== undefined && { joinedAt: standing.joinedAt }),
        },
      }),
    });
  };

  /**
   * A later mark for a stored message (`sdk.screen.mark`): stored, and a held message handed
   * over now when the mark no longer says spam.
   */
  const screenMark = (
    target: { chatId: number; messageId: number; secretary?: boolean },
    mark: ScreenMark,
  ): { found: boolean; released?: boolean } => {
    const found =
      target.secretary === true
        ? store.business.setScreenMark(target.chatId, target.messageId, mark)
        : store.setScreenMark(target.chatId, target.messageId, mark);
    if (!found || markSaysSpam(mark)) {
      return { found };
    }
    const raw =
      target.secretary === true
        ? store.business.takeScreenHeld(target.chatId, target.messageId)
        : store.takeScreenHeld(target.chatId, target.messageId);
    const held = raw === undefined ? undefined : parseHeldHandOver(raw);
    if (held === undefined) {
      return { found };
    }
    events.info("screen.released", "a held message goes to the model: a label says it isn't spam", {
      chat_id: target.chatId,
      message_id: target.messageId,
      path: held.path,
    });
    if (held.kind === "secretary") {
      const event = { ...held.event, message: { ...held.event.message, screen: mark } };
      server.deliverSecretary(event);
      store.business.markRouted(held.connectionId, target.chatId, target.messageId);
    } else {
      void server
        .deliverMessage({ ...held.delivery, screen: mark }, held.names ?? {})
        .catch((error: unknown) => {
          events.warn("screen.release_failed", "handing a released message over failed", {
            chat_id: target.chatId,
            message_id: target.messageId,
            error: (error as Error).message,
          });
        });
    }
    return { found, released: true };
  };

  /** The hashtags the bot watches: the config's, with the attached session's changes. */
  const tagWatches = (): readonly TagWatch[] => server.tagWatches;

  /**
   * Whether a code command open to anyone (`access: any`) takes people
   * without access in this kind of chat: where its `where` says, else private
   * chats with the bot only.
   */
  const openToAnyone = (name: string, chatType: string): boolean => {
    const command = commands().get(name);
    return command?.code?.access === "any" && commandUsableIn(command.where, chatType, "private");
  };

  /** Whether a user has access to the bot in this kind of chat (the owner everywhere). */
  const allowedIn = (chatType: string, userId: number): boolean => {
    const access = store.access(bot.ownerId);
    return (
      userId === bot.ownerId ||
      (chatType === "private" ? access.dmUsers : access.groupUsers).has(userId)
    );
  };

  /**
   * Keeps a message with watched tags as long as the longest of their
   * retentions, and counts and logs it (tag and target only, never text).
   */
  const keepTagged = (row: number, message: TgMessage, tagged: TagMatch): void => {
    if (tagged.matched.length === 0) {
      return;
    }
    const lead = tagged.dispatch ?? tagged.matched[0];
    const target = tagged.dispatch?.route ?? "none";
    if (lead !== undefined) {
      telemetry.tagged(lead.tag, target);
    }
    const retention = tagRetention(tagged.matched);
    if (retention !== undefined) {
      store.keepRow(
        row,
        retention.span === "forever" ? KEEP_FOREVER : Date.now() + retention.span,
        `tag:${retention.tag}`,
      );
    }
    events.info("tag.matched", "a message carries a watched hashtag", {
      chat_id: message.chat.id,
      message_id: message.message_id,
      tags: tagged.matched.map((watch) => watch.tag),
      target,
      ...(retention !== undefined && { kept_by: retention.tag }),
    });
  };

  /**
   * A peer bot's message on its way to the session (addressed, or for a
   * watched tag) passes the loop guards, or is held back: stored with the
   * guard's reason, and the owner hears of it once (quietly).
   */
  const guardPeer = (message: TgMessage, decision: Route, tagged: TagMatch): Route => {
    const bound =
      (decision.action === "forward" && decision.peer === true) ||
      (decision.action === "ignore" &&
        decision.reason === "peer-not-addressed" &&
        tagged.dispatch !== undefined);
    if (!bound) {
      return decision;
    }
    const { verdict, notify } = peerGuard.admit(message.chat.id, message.from?.id);
    telemetry.peer(verdict);
    const attributes = {
      chat_id: message.chat.id,
      message_id: message.message_id,
      peer_id: message.from?.id ?? 0,
      outcome: verdict,
    };
    if (verdict === "deliver") {
      events.info("peer.delivered", "a peer bot's message goes to the session", attributes);
      return decision;
    }
    events.warn(
      "peer.held",
      `a loop guard held a peer bot's message back (${verdict})`,
      attributes,
    );
    if (notify) {
      void noticePeerGuard(message, verdict);
    }
    return { action: "ignore", reason: verdict };
  };

  const noticePeerGuard = async (
    message: TgMessage,
    verdict: Exclude<PeerVerdict, "deliver">,
  ): Promise<void> => {
    const chat = message.chat.title !== undefined ? `"${message.chat.title}"` : "a group";
    try {
      await sendText(bot.ownerId, peerGuardNotice(verdict, chat), undefined, "switchboard", {
        silent: noticeSilent("peer-guard", bot.quietNotices),
      });
    } catch (error) {
      log(`telling the owner about a peer loop guard failed: ${(error as Error).message}`);
    }
  };

  // Secretary mode (docs/design/secretary.md): `secretary:` may change on a reload.
  let liveSecretary = bot.secretary;
  const secretary = new Secretary({
    botId: identity.id,
    ownerId: bot.ownerId,
    config: () => liveSecretary,
    // The owner's runtime changes of its chats (`/secretary`, the tool's `set`), over the config.
    chatSettings: {
      list: () => store.settings.secretaryChats(),
      set: (setting) => store.settings.setSecretaryChat(setting, now()),
      clear: (key) => store.settings.clearSecretaryChat(key),
      // And the default of the chats not listed (`*`), over `secretary.default`.
      getDefault: () => store.settings.secretaryDefault(),
      setDefault: (switches) => store.settings.setSecretaryDefault(switches, now()),
      clearDefault: () => store.settings.clearSecretaryDefault(),
      // And the chats excluded from the record (or let in) by the "Manage bot" card.
      excludes: () => store.settings.secretaryExcludes(),
      setExclude: (setting) => store.settings.setSecretaryExclude(setting, now()),
      clearExclude: (key) => store.settings.clearSecretaryExclude(key),
    },
    store: store.business,
    callApi: (method, params) => telegram.callApi(method, params),
    // A media reply uploads the session's files.
    callApiWithFiles: (method, params) => telegram.callApiWithFiles(method, params),
    // A media reply's copy: a file of the owner's private chat with the bot, by its file id.
    ownerMedia: (messageId) => store.mediaFor(bot.ownerId, messageId),
    tellOwner: async (text) => {
      await sendText(bot.ownerId, text, undefined, "switchboard", {
        silent: noticeSilent("secretary-connection", bot.quietNotices),
      });
    },
    deliver: (event) => server.deliverSecretary(event),
    observe: (event) => observe?.(event),
    screen: (input) => {
      if (
        !extensions.screening ||
        !extensions.screenCovers({ path: "secretary", chatId: input.message.chatId })
      ) {
        return undefined;
      }
      const facts = store.business.screenFacts(input.message.chatId, input.message.messageId);
      return extensions.screen({
        ...input,
        // A secretary chat's stranger (docs/design/spam-filter.md#who-is-a-stranger): unlisted,
        // without access, and the owner never wrote there.
        stranger: input.stranger && facts.ownerNeverWrote,
        secretary: facts,
      });
    },
    hasAccess: (userId) => isAllowed(userId),
    log: (event, text, attributes) => events.info(event, text, attributes),
    deliverEdits: () => bot.deliverEdits,
    // A person's message: with the lazy backfill on, a chat no backfill read yet is read back.
    personMessage: (chatId, messageId) => {
      const account = reloader.current.envoy?.account;
      if (account !== undefined) {
        envoyBackfills.lazy(account, chatId, messageId);
      }
    },
    now,
  });
  // Which bot the connections recorded without one belong to (they predate schema 83, or the
  // token changed): asked once here, never blocking the start.
  void secretary.settleBots(lastBotId).catch((error: unknown) => {
    events.warn("secretary.settle_failed", "settling the business connections' bot failed", {
      error: (error as Error).message,
    });
  });

  // Reply drafts the owner asks for with Compose reply (docs/secretary.md#compose-reply).
  const secretaryDrafts = new SecretaryDrafts({
    telegram,
    ownerId: bot.ownerId,
    chat: (chatId) => {
      const card = secretary.chatCard(chatId);
      return {
        id: chatId,
        ...(card?.name !== undefined && { name: card.name }),
        ...(card?.username !== undefined && { username: card.username }),
      };
    },
    cannotSend: (chatId) => secretary.cannotReply(chatId),
    reply: (chatId, text) => secretary.reply(chatId, text),
    log,
    now,
  });

  const strangerGate = new StrangerGate(now);
  const accessRequests = new AccessRequests({
    store,
    ownerId: bot.ownerId,
    sendToOwner: async (text, keyboard) => {
      const threadId = await dmThreads.resolve(bot.ownerId, undefined);
      const messageIds = await telegram.send(bot.ownerId, text, {
        replyMarkup: keyboard,
        threadId,
      });
      recordSent({ chatId: bot.ownerId, threadId, messageIds, text, by: "switchboard" });
      const [id] = messageIds;
      if (id === undefined) {
        throw new Error("Telegram returned no message for the request");
      }
      return id;
    },
    editOwnerMessage: async (messageId, text, keyboard) => {
      await telegram.callApi("editMessageText", {
        chat_id: bot.ownerId,
        message_id: messageId,
        text,
        ...(keyboard !== undefined && { reply_markup: keyboard }),
      });
    },
    answerPress: async (pressId, text) => {
      try {
        await telegram.answerCallback(pressId, text);
      } catch (error) {
        log(`answering an access request press failed: ${(error as Error).message}`);
      }
    },
    replyToUser: async (request, text) => {
      const messageIds = await telegram.send(request.lastChatId, text, {
        threadId: request.lastThreadId,
        replyTo: request.lastMessageId,
      });
      recordSent({
        chatId: request.lastChatId,
        threadId: request.lastThreadId,
        messageIds,
        text,
        by: "switchboard",
      });
    },
    // 🚫 Spam (docs/design/spam-filter.md#labels-on-these-paths): offered where the bot's
    // screener takes labels and screens the chat the request came from.
    spam: {
      state: (request) => {
        if (
          !extensions.screenTakesLabels ||
          !extensions.screenCovers({
            path: "bot",
            chatId: request.lastChatId,
            chatType: request.lastChatType,
          })
        ) {
          return undefined;
        }
        return store.strangerAttempts(request.userId).some((row) => row.screen?.label === "spam")
          ? "labelled"
          : "offer";
      },
      label: (request, label) => {
        let labelled = 0;
        for (const row of store.strangerAttempts(request.userId)) {
          const mark = extensions.screenLabel({
            input: {
              kind: "message",
              message: {
                type: "message",
                chatId: row.chatId,
                chatType: row.chatType,
                ...(row.chatUsername !== undefined && { chatUsername: row.chatUsername }),
                kind: row.kind,
                ...(row.threadId !== undefined && { threadId: row.threadId }),
                messageId: row.messageId,
                at: row.at,
                from: {
                  id: request.userId,
                  ...(row.senderName !== undefined && { name: row.senderName }),
                  ...(row.senderBot === true && { bot: true }),
                  ...(row.senderUsername !== undefined && { username: row.senderUsername }),
                },
                text: row.text,
                via: "other",
                ...(row.forwarded === true && { forwarded: true }),
              },
              access: false,
              stranger: true,
            },
            label,
            by: bot.ownerId,
            source: "owner",
            ...(row.screen !== undefined && { mark: row.screen }),
          });
          if (mark !== undefined) {
            screenMark({ chatId: row.chatId, messageId: row.messageId }, mark);
            labelled++;
          }
        }
        events.info("screen.labelled", "the owner labelled a stranger's messages", {
          user_id: request.userId,
          label,
          messages: labelled,
        });
        return labelled;
      },
    },
    log,
    now,
  });

  /**
   * A message from someone without access that addressed the bot: a fixed
   * refusal (ephemeral in groups, so nobody else sees it; none when Telegram
   * won't send one ephemerally) or nothing, at most rate-per-hour times per
   * person, and the owner's access request. Never the session, never a model.
   */
  const onStranger = async (message: TgMessage, config: StrangersConfig): Promise<void> => {
    const from = message.from;
    if (from === undefined) {
      return;
    }
    const { chat } = message;
    const rules = strangerRules(config, chat.id);
    const admitted = strangerGate.admit(from.id, rules.ratePerHour);
    const attributes = { chat_id: chat.id, chat_type: chat.type, user_id: from.id };
    if (!admitted) {
      events.debug("stranger.limited", "a stranger is over the rate limit: no answer", attributes);
    } else if (rules.route === "refuse") {
      const text = rules.refusal ?? REFUSAL;
      const threadId = threadOf(message);
      try {
        if (chat.type === "private") {
          await sendText(chat.id, text, threadId, "switchboard");
          events.info("message.refused", "refused a private message", attributes);
        } else {
          const plan = await planEphemeral(chat.id, {
            toUserId: from.id,
            replyToEphemeral: message.ephemeral_message_id,
          });
          if ("ephemeral" in plan) {
            const ephemeralIds = await telegram.send(chat.id, text, {
              threadId,
              ephemeral: plan.ephemeral,
            });
            recordSent({
              chatId: chat.id,
              threadId,
              messageIds: ephemeralIds,
              text,
              by: "switchboard",
              ephemeralTo: from.id,
            });
            events.info("stranger.refused", "refused a stranger ephemerally", attributes);
          } else {
            // Never a public refusal: the group would see it.
            events.info("stranger.unanswered", `no refusal: ${plan.fallback}`, attributes);
          }
        }
      } catch (error) {
        log(`refusing a stranger in chat ${chat.id} failed: ${(error as Error).message}`);
      }
    }
    if (config.askOwner) {
      await accessRequests.attempt(
        {
          user: {
            id: from.id,
            ...(senderName(from) !== undefined && { name: senderName(from) }),
            ...(from.username !== undefined && { username: from.username }),
          },
          chatId: chat.id,
          chatType: chat.type,
          chatTitle: chat.title,
          threadId: threadOf(message),
          messageId: isEphemeral(message) ? undefined : message.message_id,
          text: messageText(message),
        },
        admitted,
      );
    }
  };

  /** Groups where a tag's move is configured but the bot cannot delete; logged once each. */
  const moveWarned = new Set<number>();

  /** Why tag moves are off in a group, for info; undefined when none is configured or they work. */
  const tagMovesIn = (chatId: number): string | undefined => {
    const moving = tagWatches().filter(
      (watch) =>
        watch.actions !== undefined && (watch.chats === undefined || watch.chats.includes(chatId)),
    );
    if (moving.length === 0) {
      return undefined;
    }
    const tags = moving.map((watch) => `#${watch.tag} → topic ${watch.actions?.moveToTopic}`);
    return canDeleteIn(chatId)
      ? `active (${tags.join(", ")})`
      : `off: the bot is not an administrator with the delete messages right (${tags.join(", ")})`;
  };

  const canDeleteIn = (chatId: number): boolean => {
    const membership = store.admin.membership(chatId);
    return (
      membership !== undefined &&
      membership.status === "administrator" &&
      membership.rights.includes("can_delete_messages")
    );
  };

  /**
   * A tag's move action (`actions.move-to-topic`, granted by the owner in the
   * config, so no confirmation): a tagged message posted elsewhere in the
   * forum is forwarded into the topic, the original deleted, and its sender
   * told. Returns the message the switchboard goes on with: the forward, under the
   * original sender, in the topic; or the message itself when nothing moved.
   */
  const moveTagged = async (message: TgMessage): Promise<TgMessage> => {
    const { chat, from } = message;
    if (
      chat.type !== "supergroup" ||
      chat.is_forum !== true ||
      from === undefined ||
      from.is_bot === true ||
      isEphemeral(message) ||
      (bot.staleAfterMs > 0 && Date.now() - message.date * 1000 > bot.staleAfterMs)
    ) {
      return message;
    }
    const tags = hashtagsOf(message);
    if (tags.length === 0) {
      return message;
    }
    const watch = byPriority(tagWatches()).find(
      (candidate) =>
        candidate.actions !== undefined &&
        tags.includes(candidate.tag) &&
        (candidate.chats === undefined || candidate.chats.includes(chat.id)),
    );
    const actions = watch?.actions;
    if (watch === undefined || actions === undefined) {
      return message;
    }
    const target = actions.moveToTopic;
    const fromThread = message.is_topic_message === true ? message.message_thread_id : undefined;
    if (fromThread === target) {
      return message;
    }
    if (!canDeleteIn(chat.id)) {
      if (!moveWarned.has(chat.id)) {
        moveWarned.add(chat.id);
        log(
          `tags: not moving #${watch.tag} messages in chat ${chat.id}: the bot is not an administrator with the delete messages right there`,
        );
      }
      return message;
    }
    moveWarned.delete(chat.id);
    let newId: number;
    try {
      const result = (await telegram.callApi("forwardMessage", {
        chat_id: chat.id,
        from_chat_id: chat.id,
        message_id: message.message_id,
        message_thread_id: target,
        disable_notification: true,
      })) as { message_id?: unknown } | undefined;
      if (typeof result?.message_id !== "number") {
        throw new Error("Telegram returned no message id");
      }
      newId = result.message_id;
    } catch (error) {
      log(
        `tags: moving #${watch.tag} message ${message.message_id} in chat ${chat.id} failed: ${(error as Error).message}`,
      );
      return message;
    }
    try {
      await telegram.callApi("deleteMessage", { chat_id: chat.id, message_id: message.message_id });
    } catch (error) {
      log(
        `tags: forwarded #${watch.tag} message ${message.message_id} in chat ${chat.id}, but deleting the original failed: ${(error as Error).message}`,
      );
    }
    store.recordMove(chat.id, message.message_id, newId, target, watch.tag);
    events.info("tag.moved", "moved a tagged message into its topic", {
      chat_id: chat.id,
      message_id: message.message_id,
      moved_to: newId,
      thread_id: target,
      tag: watch.tag,
    });
    if (actions.movedNote !== "none") {
      const topic = store.topicName(chat.id, target) ?? "its topic";
      const link = topicLink(chat.id, target, identity.username);
      const text = `Your #${watch.tag} message was moved to ${topic}${link !== undefined ? `: ${link}/${newId}` : "."}`;
      const ephemeral = actions.movedNote === "ephemeral" ? { receiverId: from.id } : undefined;
      try {
        const ids = await telegram.send(chat.id, text, {
          ...(fromThread !== undefined && { threadId: fromThread }),
          ...(ephemeral !== undefined && { ephemeral }),
        });
        recordSent({
          chatId: chat.id,
          threadId: fromThread,
          messageIds: ids,
          text,
          by: "switchboard",
          ...(ephemeral !== undefined && { ephemeralTo: from.id }),
        });
      } catch (error) {
        log(
          `tags: telling ${from.id} about the moved #${watch.tag} message failed: ${(error as Error).message}`,
        );
      }
    }
    // The forward stands for the original: same sender and text, in the topic.
    const { reply_to_message: _reply, ...rest } = message;
    return { ...rest, message_id: newId, message_thread_id: target, is_topic_message: true };
  };

  /**
   * A reply to a message a tag's action moved (sent before the original was
   * deleted) replies to its forward instead, so reply chains carry over.
   */
  const withMovedReply = (message: TgMessage): TgMessage => {
    const reply = message.reply_to_message;
    const moved =
      reply === undefined ? undefined : store.movedTo(message.chat.id, reply.message_id);
    return reply === undefined || moved === undefined
      ? message
      : { ...message, reply_to_message: { ...reply, message_id: moved.newId } };
  };

  // Telegram input nothing here reads: logged once per kind per hour (field names only).
  const unrecognised = new OncePerKind(UNRECOGNISED_WINDOW_MS);
  const noteUnrecognised = (message: TgMessage): void => {
    const found = unrecognisedMessage(message);
    if (found === undefined) {
      return;
    }
    const held = unrecognised.admit(`message:${found.kind}`, now());
    if (held !== undefined) {
      events.info(
        "telegram.message.unrecognised",
        `a message with no content read: ${found.kind}`,
        {
          message_kind: found.kind,
          fields: found.fields.join(","),
          chat_id: message.chat.id,
          message_id: message.message_id,
          ...(held > 0 && { held_back: held }),
        },
      );
    }
  };
  const handle = async (update: TgMessage): Promise<void> => {
    if (bot.setupMode) {
      return handleSetup(update);
    }
    // The group became a supergroup: Telegram's service message, not anyone's words.
    const migration = migrationOfMessage(update);
    if (migration !== undefined) {
      try {
        await migrations.handle(migration, update.chat.title);
      } catch (error) {
        log(`moving chat ${migration.from} to ${migration.to} failed: ${(error as Error).message}`);
      }
      return;
    }
    const received = await withGeneralThread(update);
    if (received.chat.type === "private") {
      // Noted before a dialogue may take the message: the switchboard's messages
      // that name no thread follow the owner there (/cancel in a topic).
      ownerTopic.seen(received.chat.id, received.from?.id, threadOf(received));
    }
    // A document an extension waits for from the owner (a key): deleted from
    // Telegram, never stored, never routed to a session.
    if (await extensions.takeDocument(received)) {
      return;
    }
    membership.observe(received.chat.id);
    noteUnrecognised(received);
    // Someone's first message in their private chat: the bot can message them now (a
    // creator's sandbox terminal moves to them, docs/design/sandboxes.md).
    if (
      received.chat.type === "private" &&
      received.from !== undefined &&
      received.from.id === received.chat.id &&
      received.from.is_bot !== true &&
      store.privateChats.open(received.chat.id)
    ) {
      await server.privateChatOpened(received.chat.id);
    }
    // An answer to a request-users keyboard: the /allow picker's or a session's.
    if (await onUsersShared(received)) {
      return;
    }
    // An open dialog takes its person's plain text (and /cancel) before
    // anything else routes it: tags, the front desk, delegation, watches, sessions.
    const fresh = bot.staleAfterMs <= 0 || Date.now() - received.date * 1000 <= bot.staleAfterMs;
    if (fresh && takeByDialog(withMovedReply(received))) {
      return;
    }
    // The owner's /brief in a sandbox session's topic (#409): the switchboard's, never the session's.
    if (fresh && (await sandboxBriefCommand(received))) {
      return;
    }
    // The owner's /plans outside a session's topic: the plans dialogue (in one, the runner's).
    if (fresh && (await plansCommand(received))) {
      return;
    }
    // The owner's corrected reply draft: a reply to the draft or its Edit prompt.
    if (
      fresh &&
      received.chat.type === "private" &&
      (await secretaryDrafts.onMessage({
        chatId: received.chat.id,
        fromId: received.from?.id,
        replyTo: received.reply_to_message?.message_id,
        text: received.text,
      }))
    ) {
      return;
    }
    // The owner's "Manage bot" tap (`/start bizChat<id>`): the chat's card, and the secretary woken.
    if (fresh && (await manageBotStart(received))) {
      return;
    }
    // The owner's /envoy: the dialogue of the account the bot uses through the envoy.
    if (fresh && (await envoyCommand(received))) {
      return;
    }
    // The owner's /telegram_login: Log In with Telegram for the apps' pages.
    if (
      fresh &&
      isTelegramLoginCommand(
        {
          chatId: received.chat.id,
          chatType: received.chat.type,
          fromId: received.from?.id,
          ...(received.text !== undefined && { text: received.text }),
        },
        bot.ownerId,
        identity.username,
      )
    ) {
      void telegramLoginForms
        .open({ chatId: received.chat.id, threadId: threadOf(received), input: {} })
        .catch((error: unknown) => log(`/telegram_login failed: ${(error as Error).message}`));
      return;
    }
    // The owner's /backfill: the backfill through the envoy, and the lazy backfill's setting.
    if (fresh && (await backfillCommand(received))) {
      return;
    }
    const message = await moveTagged(withMovedReply(received));
    if (
      message.forward_origin !== undefined &&
      message.chat.type === "private" &&
      message.from?.id === bot.ownerId
    ) {
      recentForward = { message, at: Date.now() };
    }
    const access = store.access(bot.ownerId);
    const routed = route(
      message,
      identity,
      {
        ...access,
        // A reply to a message that reached the session continues the conversation.
        wasAddressed: (chatId, messageId) => store.wasAddressed(chatId, messageId),
        // ...but not one to the owner's @all: answers to it come from the sessions.
        ownerFanOut: (chatId, messageId) => store.fanOuts.fromOwner(chatId, messageId, bot.ownerId),
      },
      commands(),
    );
    // No access at all (and not a bot: peers are let in by the owner): never the session.
    const stranger =
      message.from !== undefined &&
      message.from.is_bot !== true &&
      message.from.id !== bot.ownerId &&
      !access.dmUsers.has(message.from.id) &&
      !access.groupUsers.has(message.from.id);
    // A message older than stale-after is a backlog Telegram kept while the
    // bot was offline: stored, but not acted on as if it were new.
    const lateBy = Date.now() - message.date * 1000;
    const stale = bot.staleAfterMs > 0 && lateBy > bot.staleAfterMs;
    const tags = hashtagsOf(message);
    const matchedTags = matchTags(
      tags,
      tagWatches(),
      message.chat.id,
      message.from !== undefined && allowedIn(message.chat.type, message.from.id),
      stranger,
    );
    // A stranger's tagged message goes to a helper at most as often as the
    // strangers' rate allows; past it, it is only kept.
    const { dispatch: _limited, ...undispatched } = matchedTags;
    const tagged: TagMatch =
      stranger &&
      matchedTags.dispatch !== undefined &&
      message.from !== undefined &&
      !strangerGate.admit(
        message.from.id,
        bot.strangers !== undefined
          ? strangerRules(bot.strangers, message.chat.id).ratePerHour
          : DEFAULT_STRANGERS.ratePerHour,
      )
        ? undispatched
        : matchedTags;
    // A watched forum topic (watch: topics:, topic_watch): its messages are
    // routed like a watched tag's, unless a watched tag already dispatches it.
    const threadId = threadOf(message);
    const topicWatch =
      message.chat.type === "supergroup" && tagged.dispatch === undefined
        ? findTopicWatch(server.topicWatches, message.chat.id, threadId)
        : undefined;
    let topicMatch: TagMatch | undefined;
    if (
      topicWatch !== undefined &&
      !store.topicClosed(topicWatch.chatId, topicWatch.threadId) &&
      !isTopicService(message)
    ) {
      const matched = matchTopic(
        topicWatch,
        message.from !== undefined && allowedIn(message.chat.type, message.from.id),
        stranger,
      );
      const { dispatch: _gated, ...gated } = matched;
      topicMatch =
        stranger &&
        matched.dispatch !== undefined &&
        message.from !== undefined &&
        !strangerGate.admit(
          message.from.id,
          bot.strangers !== undefined
            ? strangerRules(bot.strangers, message.chat.id).ratePerHour
            : DEFAULT_STRANGERS.ratePerHour,
        )
          ? gated
          : matched;
    }
    const forTopic = topicMatch?.dispatch !== undefined;
    // What dispatches the message when it did not address the bot.
    const watched = forTopic && topicMatch !== undefined ? topicMatch : tagged;
    if (message.from !== undefined && message.from.is_bot !== true) {
      // A person wrote: peer bots may talk in this chat again.
      peerGuard.human(message.chat.id);
    }
    const guarded = stale ? routed : guardPeer(message, routed, watched);
    // The owner's `@all` in a group whose group watch is on (docs/design/fan-out.md):
    // fanned out though it did not address the bot.
    const ownerAll =
      !stale &&
      guarded.action === "ignore" &&
      guarded.reason === "not-addressed" &&
      message.chat.type !== "private" &&
      message.chat.type !== "channel" &&
      message.from?.id === bot.ownerId &&
      message.from.is_bot !== true &&
      server.watchesAll(message.chat.id) &&
      parseFanOut(messageText(message) ?? "") !== undefined;
    const decision: Route = ownerAll
      ? { action: "forward", text: messageText(message) ?? "" }
      : guarded;
    // Not addressed to the bot, but it carries a watched tag (or is in a
    // watched topic): delivered for the watch.
    const forTag =
      decision.action === "ignore" &&
      TAG_DISPATCH_REASONS.has(decision.reason) &&
      message.chat.type !== "private" &&
      message.chat.type !== "channel" &&
      !stale &&
      watched.dispatch !== undefined;
    /** The delivery's tag: the watched tag's, else the topic watch's. */
    const deliveryTag = (addressed: boolean, forwardedFrom?: string): TagDelivery | undefined => {
      if (tagged.matched.length > 0 && (addressed || !forTopic)) {
        return tagDelivery(tagged, addressed, forwardedFrom);
      }
      if (topicMatch === undefined || topicWatch === undefined || !forTopic) {
        return undefined;
      }
      const delivery = tagDelivery(topicMatch, addressed, forwardedFrom);
      return delivery === undefined
        ? undefined
        : asTopicDelivery(
            delivery,
            topicWatch.threadId,
            store.topicName(topicWatch.chatId, topicWatch.threadId),
          );
    };
    const recorded: Route =
      stale && decision.action === "forward"
        ? { action: "stale" }
        : forTag
          ? { action: "tagged" }
          : decision;
    const via: "addressed" | "watch" | "other" = forTag
      ? "watch"
      : decision.action === "forward" || decision.action === "collect"
        ? "addressed"
        : "other";
    const observed =
      message.chat.type === "channel" || isEphemeral(message)
        ? undefined
        : observedMessage(message, via, threadId);
    // Screening (docs/design/spam-filter.md#the-screening-hook): after routing decided, before
    // the store keeps it and anything acts on it. Its mark goes on the row and everywhere after.
    const dmRouted =
      message.chat.type === "private" &&
      message.from !== undefined &&
      message.from.id !== bot.ownerId &&
      decision.action === "forward" &&
      decision.command === undefined
        ? dmRoute(bot.dms, message.from.id)?.route
        : undefined;
    // The path a model would read it on (the metrics' `path`): a `dms:` triage or delegate
    // helper's, else the bot's own hand-over; a deterministic answer reaches no model.
    const handOver: ScreenPath | undefined = stale
      ? undefined
      : forTag
        ? forTopic
          ? "topic-watches"
          : "tags"
        : decision.action === "forward" && dmRouted !== "deterministic"
          ? dmRouted === "triage" || dmRouted === "delegate"
            ? "helpers"
            : "addressed"
          : undefined;
    const screened =
      observed === undefined
        ? undefined
        : screenMessage(message, observed, {
            stranger,
            access:
              message.from !== undefined &&
              (message.from.is_bot === true
                ? store.isPeer(message.from.id)
                : message.from.id === bot.ownerId ||
                  access.dmUsers.has(message.from.id) ||
                  access.groupUsers.has(message.from.id)),
            ...(handOver !== undefined && { handOver }),
          });
    const mark = markOf(screened);
    const row = store.record(message, recorded, undefined, tags, mark);
    /** Keeps a held message's hand-over on its row instead of handing it over now. */
    const holdBack = (path: ScreenPath, delivery: IncomingMessage, names?: RouteNames): boolean => {
      if (screened?.drop === true) {
        // Dropped (`spam.routing: { spam: drop }`): stored and marked, never handed over.
        events.info("screen.dropped", "a message marked spam is dropped before the model", {
          chat_id: message.chat.id,
          message_id: message.message_id,
          path,
        });
        return true;
      }
      if (screened?.hold !== true) {
        return false;
      }
      const held: HeldHandOver = {
        kind: "message",
        path,
        delivery,
        ...(names !== undefined && { names }),
      };
      store.holdScreened(row, JSON.stringify(held));
      events.info("screen.held", "a message marked spam is held from the model", {
        chat_id: message.chat.id,
        message_id: message.message_id,
        path,
      });
      return true;
    };
    // Apps' whoami shows people's first names (display only).
    if (message.from !== undefined && !message.from.is_bot) {
      apps?.noteUser({
        id: message.from.id,
        ...(message.from.first_name !== undefined && { firstName: message.from.first_name }),
        ...(message.from.username !== undefined && { username: message.from.username }),
      });
    }
    if (message.chat.type === "private") {
      ownerTopic.seen(message.chat.id, message.from?.id, threadId);
      // A person's first message sets up their chat's standing topics (#149).
      void dmTopics.ensure(message.chat.id);
    }
    if (message.chat.type === "supergroup" && threadId !== undefined && isTopicService(message)) {
      onTopicService(message, threadId);
    }
    if (
      message.chat.type === "private" &&
      message.chat.id === bot.ownerId &&
      message.from?.id === bot.ownerId &&
      message.forum_topic_edited?.name !== undefined &&
      threadId !== undefined
    ) {
      // Only the owner's renames: the switchboard's own (status marks) come from the bot.
      await onSessionTopicRenamed(message, threadId);
    }
    telemetry.routed(recorded.action);
    keepTagged(row, message, tagged);
    if (
      observe !== undefined &&
      observed !== undefined &&
      !stranger &&
      // A voice or video note is observed with no caption too: its words are its transcript's.
      (observed.text.trim() !== "" || observed.note !== undefined)
    ) {
      observe(mark === undefined ? observed : { ...observed, screen: mark });
    }
    if (message.pinned_message !== undefined) {
      onPinned(message);
    }
    if (message.boost_added !== undefined) {
      boosts.onServiceMessage(message);
    }
    if (stale && decision.action === "forward" && decision.peer === true) {
      // A peer bot's backlog: stored only, never answered later.
      return;
    }
    if (
      bot.strangers !== undefined &&
      stranger &&
      !forTag &&
      (decision.action === "refuse" ||
        (decision.action === "ignore" && decision.reason === "not-allowed"))
    ) {
      // Addressed the bot without access: the switchboard's answer, and the owner's request.
      await onStranger(message, bot.strangers);
      return;
    }
    if (
      stale &&
      (decision.action === "forward" ||
        decision.action === "command" ||
        decision.action === "respond" ||
        decision.action === "refuse")
    ) {
      holdStale(message, decision);
      telemetry.backlogHeld(1);
      return;
    }
    if (decision.action === "ignore" && message.chat.type !== "private") {
      // Entity types only, never text: enough to see why a mention was not recognised.
      const entities = (message.entities ?? message.caption_entities ?? []).map((e) => e.type);
      events.debug("message.ignored", `ignored a ${message.chat.type} message`, {
        chat_id: message.chat.id,
        chat_type: message.chat.type,
        reason: decision.reason,
        entities,
      });
    }
    if (forTag) {
      // Delivered for the tag only, quietly (no reaction, no "typing…", no notice when no
      // session is attached).
      const forwardedFrom =
        message.forward_origin !== undefined ? originName(message.forward_origin) : undefined;
      const delivery = await incoming(message, messageText(message) ?? "", {
        tag: deliveryTag(false, forwardedFrom),
      });
      if (mark !== undefined) {
        delivery.screen = mark;
      }
      if (holdBack(forTopic ? "topic-watches" : "tags", delivery)) {
        return;
      }
      // (A message held for an away session is not queued again.)
      if (!(await server.deliverMessage(delivery)) && forTopic && !server.isAttached) {
        // Only the attached session can run a topic watch's route: kept for the next one.
        topicQueue.message(delivery, message.date * 1000);
      }
      return;
    }
    if (decision.action === "command" || decision.action === "respond") {
      await answerBySwitchboard(message, decision);
      return;
    }
    if (decision.action === "collect") {
      // Not delivered: the reaction tells the sender it is kept for the next instruction.
      await setReaction(message.chat.id, message.message_id, COLLECTED_REACTION, true);
      return;
    }
    if (decision.action === "refuse") {
      await answerBySwitchboard(message, decision);
      return;
    }
    const { chat } = message;
    if (decision.action !== "forward" || chat.type === "channel") {
      return;
    }
    // Someone else's private chat (not a command: commands keep their own
    // handling) takes the `dms:` route: the switchboard's own answer, or a handler.
    const dm =
      chat.type === "private" &&
      message.from !== undefined &&
      message.from.id !== bot.ownerId &&
      decision.command === undefined
        ? dmRoute(bot.dms, message.from.id)
        : undefined;
    if (dm?.route === "deterministic") {
      await answerResponse(message, { text: dm.response, photo: dm.photo });
      return;
    }
    const delivery = await incoming(message, decision.text, {
      ...(decision.command !== undefined && { command: decision.command }),
      ...(deliveryTag(true) !== undefined && { tag: deliveryTag(true) }),
    });
    if (dm !== undefined) {
      delivery.dm = {
        route: dm.route,
        ...(dm.instructions !== undefined && { instructions: dm.instructions }),
        ...(dm.model !== undefined && { model: dm.model }),
        key: dm.key,
      };
    }
    if (mark !== undefined) {
      delivery.screen = mark;
    }
    const ephemeral = delivery.ephemeral?.id;
    // The command's own `session:` or `role:` (#225, docs/design/roles.md).
    const names = routeNames(
      decision.command === undefined ? undefined : commands().get(decision.command.name),
    );
    if (holdBack(handOver ?? "addressed", delivery, names)) {
      return;
    }
    const delivered = await server.deliverMessage(delivery, names);
    if (delivered && ephemeral === undefined) {
      typing.start(chat.id, delivery.chat.threadId);
      await setReaction(chat.id, message.message_id, DELIVERED_REACTION, true);
    }
  };

  /** A user's access to the bot as of now, for what the session is shown. */
  const accessOf = (userId: number): SenderAccess => store.accessOf(userId, bot.ownerId);

  const isAllowed = (userId: number): boolean => {
    const access = store.access(bot.ownerId);
    return userId === bot.ownerId || access.dmUsers.has(userId) || access.groupUsers.has(userId);
  };

  /** Stores reaction updates; tells the session about the ones it subscribed to. */
  const onReaction = async (update: ReactionUpdate): Promise<void> => {
    membership.observe(update.chatId);
    const at = update.date * 1000;
    if (update.kind === "count") {
      const counts = update.counts.map((count) => ({
        reaction: reactionText(count.type),
        count: count.total,
      }));
      store.recordReactionCounts(update.chatId, update.messageId, counts, at);
      void lookUpCustomEmoji(counts.map((count) => count.reaction));
      return;
    }
    const old = update.old.map(reactionText);
    const now = update.new.map(reactionText);
    const lookup = lookUpCustomEmoji([...old, ...now]);
    store.recordReaction({
      chatId: update.chatId,
      messageId: update.messageId,
      user: update.user,
      actor: update.actor,
      old,
      new: now,
      at,
    });
    // The keep reaction (opt-in) from the owner or someone with access keeps the
    // message for ever; taking it back releases what that reaction set.
    const keepEmoji = bot.keepReaction;
    if (keepEmoji !== undefined && update.user !== undefined && isAllowed(update.user.id)) {
      const target = {
        chatId: update.chatId,
        range: { kind: "list" as const, ids: [update.messageId] },
      };
      if (now.includes(keepEmoji) && !old.includes(keepEmoji)) {
        telemetry.kept(store.setKeep(target, KEEP_FOREVER, "reaction"), "reaction");
      } else if (old.includes(keepEmoji) && !now.includes(keepEmoji)) {
        store.setKeep(target, null, "reaction");
      }
    }
    if (store.reactionsSubscribed(update.chatId, update.messageId)) {
      // Describe custom emoji if the lookup answers soon; else they show as ids.
      await Promise.race([lookup, sleep(CUSTOM_EMOJI_WAIT_MS)]);
      const reactedThread = store.threadOf(update.chatId, update.messageId);
      const reactedTopic = store.topicName(update.chatId, reactedThread);
      server.notifyAttached({
        type: "reaction",
        chatId: update.chatId,
        ...(reactedThread !== undefined && { threadId: reactedThread }),
        ...(reactedTopic !== undefined && { topic: reactedTopic }),
        messageId: update.messageId,
        onBotMessage: store.sentByBot(update.chatId, update.messageId),
        ...(update.user !== undefined && {
          user: {
            id: update.user.id,
            ...(update.user.name !== undefined && { name: update.user.name }),
            ...(update.user.username !== undefined && { username: update.user.username }),
            access: accessOf(update.user.id),
          },
        }),
        ...(update.actor !== undefined && { actor: update.actor }),
        allowed: update.user !== undefined && isAllowed(update.user.id),
        old: old.map((text) => store.describeReaction(text)),
        new: now.map((text) => store.describeReaction(text)),
      });
    }
  };

  /**
   * A press of an Approve button: its answer is a toast; a presser who isn't
   * signed in also gets, privately, a link to the app at that pull request.
   */
  /**
   * A press of an Approve button the core sent before GitHub moved into its
   * extension (a stored button with an approve label): handed to that
   * extension as its own press, which decides it. The press never reaches the
   * session.
   */
  const onLegacyApprovePress = async (
    press: CallbackPress,
    message: NonNullable<CallbackPress["message"]>,
    button: StoredButton,
    answer: (text?: string, alert?: boolean) => Promise<void>,
  ): Promise<void> => {
    if (button.approve === undefined || button.removed) {
      await answer(button.removed ? BUTTON_ALREADY_ANSWERED : undefined);
      return;
    }
    const handled = await onExtensionPress({
      ...press,
      message,
      data: `${EXTENSION_BUTTON_PREFIX}github:${approveLabel(button.approve)}`,
    });
    if (!handled) {
      await answer();
    }
    store.recordPress(button, pressUser(press.from), true);
  };

  /**
   * A button press: always answered at once (the person's spinner stops),
   * recorded, and passed to the session when the presser has access. Presses
   * on removed buttons, or on buttons the switchboard does not know, are only
   * answered.
   */
  /**
   * A press of an extension's button (`x:<extension>:<data>`): handed to that
   * extension, which decides what it means and who may press it.
   */
  const onExtensionPress = async (press: CallbackPress): Promise<boolean> => {
    const message = press.message;
    if (press.data === undefined || message === undefined) {
      return false;
    }
    const threadOfPress = message.is_topic_message === true ? message.message_thread_id : undefined;
    return extensions.onPress(
      press.data,
      {
        chatId: message.chat.id,
        messageId: message.message_id,
        ...(threadOfPress !== undefined && { threadId: threadOfPress }),
        user: {
          id: press.from.id,
          ...(press.from.username !== undefined && { username: press.from.username }),
        },
      },
      async (text, alert) => {
        try {
          await telegram.answerCallback(press.id, text, alert);
        } catch (error) {
          log(`answering a button press failed: ${(error as Error).message}`);
        }
      },
      async (text, keyboard) => {
        // Only the presser sees it (Bot API 10.4), sent before the press is answered.
        try {
          await telegram.callApi("sendMessage", {
            chat_id: message.chat.id,
            text,
            ...(threadOfPress !== undefined && { message_thread_id: threadOfPress }),
            ...(keyboard !== undefined && { reply_markup: keyboard }),
            ephemeral_message_parameters: { callback_query_id: press.id },
          });
        } catch (error) {
          log(`sending a message to a presser failed: ${(error as Error).message}`);
        }
      },
      // The pressed message itself, and no other: the press says which it is.
      async (change) => {
        if (message.ephemeral_message_id !== undefined) {
          throw new Error("a message only one person sees can't be edited here");
        }
        try {
          if (change.text === undefined) {
            await telegram.callApi("editMessageReplyMarkup", {
              chat_id: message.chat.id,
              message_id: message.message_id,
              reply_markup: change.keyboard,
            });
            return;
          }
          const formatted = formatText(change.text, change.format);
          await telegram.callApi("editMessageText", {
            chat_id: message.chat.id,
            message_id: message.message_id,
            text: formatted.text,
            ...(formatted.entities !== undefined &&
              formatted.entities.length > 0 && { entities: formatted.entities }),
            reply_markup: change.keyboard,
          });
          const own = store.ownMessage(message.chat.id, { messageId: message.message_id });
          if (own !== undefined) {
            store.recordEdit(own, formatted.text, "switchboard");
          }
        } catch (error) {
          // A second press on a message already edited: nothing left to change.
          if (!/message is not modified/i.test((error as Error).message)) {
            throw error;
          }
        }
      },
      // The core's record of the press (sdk.envoy.peerAction goes by it).
      press.id,
    );
  };

  /**
   * A press on an inline card (docs/inline.md#interactive-cards): a button
   * under a message a code command's inline result posted, in a chat the bot
   * may not be in. Only the token in the callback data says what it is; the
   * press runs that command as kind button, with no chat.
   */
  const onInlineCardPress = async (press: CallbackPress, inlineMessageId: string) => {
    const answer = async (text?: string): Promise<void> => {
      try {
        await telegram.answerCallback(press.id, text);
      } catch (error) {
        log(`answering a press on an inline card failed: ${(error as Error).message}`);
      }
    };
    const refuse = async (reason: string, text?: string): Promise<void> => {
      await answer(text);
      events.info("inline.press_refused", "a press on an inline card was refused", {
        user_id: press.from.id,
        reason,
      });
    };
    const button = store.inlineCards.button(press.data);
    if (button === undefined) {
      // Unknown, forgotten, or made up: nothing runs.
      await refuse("unknown");
      return;
    }
    if (press.from.is_bot === true) {
      await refuse("bot", BUTTON_NOT_ALLOWED);
      return;
    }
    const spec = commands().get(button.command)?.code;
    if (spec === undefined) {
      await refuse("no-command");
      return;
    }
    const card = store.inlineCards.card(inlineMessageId);
    if (card !== undefined && (card.command !== button.command || card.poster !== button.poster)) {
      // A token from another card (another command's, or another poster's): never this card's.
      await refuse("foreign");
      return;
    }
    const allowed =
      press.from.id === button.poster ||
      isAllowed(press.from.id) ||
      (spec.presses === "any" && spec.access === "any");
    if (!allowed) {
      await refuse("not-allowed", INLINE_CARD_NOT_YOURS);
      return;
    }
    await answer(button.toast);
    const bound = store.inlineCards.bind({
      inlineMessageId,
      command: button.command,
      poster: button.poster,
      ...(button.result !== undefined && { result: button.result }),
    });
    const running = codeCommands.run(
      button.command,
      spec,
      {
        kind: "button",
        args: "",
        user: {
          id: press.from.id,
          ...nameOf(press.from),
          ...(press.from.username !== undefined && { username: press.from.username }),
          access: accessOf(press.from.id),
        },
        button: { label: button.label, text: button.text },
        inline: {
          query: "",
          inlineMessageId,
          ...(bound.result !== undefined && { result: bound.result }),
        },
      },
      {
        chatId: 0,
        threadId: undefined,
        userId: press.from.id,
        replyToEphemeral: undefined,
        card: {
          inlineMessageId,
          poster: bound.poster,
          ...(bound.result !== undefined && { result: bound.result }),
        },
      },
      { by: `inline card /${button.command}` },
    );
    void running
      .then((outcome) => {
        if (!outcome.ok) {
          events.info("inline.press_refused", "a press on an inline card was refused", {
            command: button.command,
            user_id: press.from.id,
            reason: outcome.refused,
          });
        }
      })
      .catch((error: unknown) =>
        log(`a press on a /${button.command} inline card failed: ${(error as Error).message}`),
      );
  };

  const onCallback = async (press: CallbackPress): Promise<void> => {
    if (typeof press.inline_message_id === "string" && press.message === undefined) {
      await onInlineCardPress(press, press.inline_message_id);
      return;
    }
    const message = press.message;
    const ephemeral =
      message !== undefined &&
      message.message_id === 0 &&
      message.ephemeral_message_id !== undefined;
    const messageId = ephemeral ? message?.ephemeral_message_id : message?.message_id;
    const button =
      message === undefined || messageId === undefined
        ? undefined
        : store.pressedButton(press.data, message.chat.id, messageId, ephemeral);
    const answer = async (text?: string, alert?: boolean): Promise<void> => {
      try {
        await telegram.answerCallback(press.id, text, alert);
      } catch (error) {
        log(`answering a button press failed: ${(error as Error).message}`);
      }
    };
    if (button === undefined || message === undefined || messageId === undefined) {
      await answer();
      return;
    }
    if (button.approve !== undefined) {
      // Decided by the app's access, not the bot's: whoever may open the app may
      // approve as themselves. The press never reaches the session.
      await onLegacyApprovePress(press, message, button, answer);
      return;
    }
    // A button of a code command open to anyone, under a message of the
    // presser's own run (or in their own private chat with the bot, where
    // nobody else is): theirs to press, whatever their access. With
    // `presses: any` (group games), anyone's in a chat the command may be used
    // in, but an ephemeral message's buttons stay its receiver's.
    const pressedCode = parseCodeButtonLabel(button.label);
    const openCode =
      pressedCode !== undefined &&
      openToAnyone(pressedCode.command, message.chat.id > 0 ? "private" : "group");
    const ownRun =
      openCode && (button.starter === press.from.id || message.chat.id === press.from.id);
    const anyonesPress =
      openCode &&
      !ephemeral &&
      press.from.is_bot !== true &&
      commands().get(pressedCode.command)?.code?.presses === "any";
    const allowed = isAllowed(press.from.id) || ownRun || anyonesPress;
    if (!allowed) {
      await answer(BUTTON_NOT_ALLOWED);
      store.recordPress(button, pressUser(press.from), false);
      return;
    }
    if (button.ownerOnly && press.from.id !== bot.ownerId) {
      // Recorded for button_presses, never passed on, and it never uses up `once`.
      await answer(BUTTON_OWNER_ONLY);
      store.recordPress(button, pressUser(press.from), true, Date.now(), "owner-only");
      return;
    }
    if (button.removed) {
      await answer(BUTTON_ALREADY_ANSWERED);
      return;
    }
    const threadOfPress = message.is_topic_message === true ? message.message_thread_id : undefined;
    if (button.app !== undefined) {
      // An app button where the Mini App can't open from a button (a group):
      // the presser gets their own entry link, as with the app's command. The
      // press never reaches the session.
      let notice: string | undefined;
      if (apps === undefined) {
        notice = "Apps are not set up for this bot.";
      } else {
        await apps.answerCommand(
          button.app,
          {
            userId: press.from.id,
            chatId: message.chat.id,
            ...(threadOfPress !== undefined && { threadId: threadOfPress }),
          },
          async (text) => {
            notice = text;
          },
        );
      }
      await answer(notice);
      store.recordPress(button, pressUser(press.from), true);
      return;
    }
    if (button.privateReply !== undefined) {
      // Shown only to the person who pressed (Bot API 10.4), in any chat but
      // channel direct messages; sent before the press is answered, which
      // Telegram still requires.
      try {
        const sent = (await telegram.callApi("sendMessage", {
          chat_id: message.chat.id,
          text: button.privateReply,
          ...(threadOfPress !== undefined && { message_thread_id: threadOfPress }),
          ephemeral_message_parameters: { callback_query_id: press.id },
        })) as { ephemeral_message_id?: number } | undefined;
        if (typeof sent?.ephemeral_message_id === "number") {
          recordSent({
            chatId: message.chat.id,
            threadId: threadOfPress,
            messageIds: [sent.ephemeral_message_id],
            text: button.privateReply,
            by: "switchboard",
            ephemeralTo: press.from.id,
          });
        }
      } catch (error) {
        log(`a private reply to a button press failed: ${(error as Error).message}`);
      }
    }
    await answer(button.toast);
    store.recordPress(button, pressUser(press.from), true);
    let removed = false;
    if (button.once) {
      // Later presses are only answered, whether or not Telegram lets the buttons go.
      store.markButtonsRemoved(message.chat.id, messageId, ephemeral);
      try {
        if (ephemeral) {
          // Only the receiver sees an ephemeral message, so the presser is its receiver.
          await telegram.callApi("editEphemeralMessageReplyMarkup", {
            chat_id: message.chat.id,
            receiver_user_id: press.from.id,
            ephemeral_message_id: messageId,
            reply_markup: { inline_keyboard: [] },
          });
        } else {
          await telegram.removeButtons(message.chat.id, messageId);
        }
        removed = true;
      } catch (error) {
        log(`removing the buttons under message ${messageId} failed: ${(error as Error).message}`);
      }
    }
    const threadId = message.is_topic_message === true ? message.message_thread_id : undefined;
    const codeButton = parseCodeButtonLabel(button.label);
    if (codeButton !== undefined) {
      // A button a code command sent: its press runs that command again, never reaching the session.
      const spec = commands().get(codeButton.command)?.code;
      if (spec === undefined) {
        log(`a press on a button of /${codeButton.command}, which is no longer a code command`);
        return;
      }
      // A press is for the dialog whose run sent the message under it, else the
      // command's newest with the presser here; it restarts that one's idle clock.
      const pressKey = { chatId: message.chat.id, threadId, userId: press.from.id };
      const pressed =
        dialogs.forPress(codeButton.command, pressKey, messageId) ??
        dialogs.newestOf(codeButton.command, pressKey);
      const open = pressed === undefined ? undefined : dialogs.touch(pressed.id);
      const running = codeCommands.run(
        codeButton.command,
        spec,
        {
          kind: "button",
          args: "",
          chat: {
            id: message.chat.id,
            type: message.chat.id > 0 ? "private" : "group",
          },
          ...(threadId !== undefined && { thread: threadId }),
          message: messageId,
          user: {
            id: press.from.id,
            ...nameOf(press.from),
            ...(press.from.username !== undefined && { username: press.from.username }),
            access: accessOf(press.from.id),
          },
          button: { label: codeButton.label, text: button.text },
          ...(open !== undefined && { dialog: dialogView(open) }),
        },
        {
          chatId: message.chat.id,
          threadId,
          userId: press.from.id,
          replyToEphemeral: undefined,
          ...(open !== undefined && { dialog: open.id }),
        },
      );
      void running
        .then((outcome) => {
          if (!outcome.ok) {
            log(`a press on a /${codeButton.command} button was refused: ${outcome.refused}`);
          }
        })
        .catch((error: unknown) =>
          log(`a press on a /${codeButton.command} button failed: ${(error as Error).message}`),
        );
      return;
    }
    const topic = store.topicName(message.chat.id, threadId);
    const user = pressUser(press.from);
    // Under a runner's question or permission request: to that runner, the owner's press only.
    server.buttonPressed({
      type: "button-press",
      chatId: message.chat.id,
      ...(threadId !== undefined && { threadId }),
      ...(topic !== undefined && { topic }),
      messageId,
      ...(ephemeral && { ephemeral: true }),
      text: button.text,
      label: button.label,
      user: { ...user, access: accessOf(user.id) },
      ...(removed && { removed: true }),
    });
  };

  const onEnd = (end: PollingEnd): void => {
    if (end.kind === "stopped") {
      return;
    }
    const reason: PollingStopReason = end.kind;
    telemetry.pollingStopped(reason);
    events.warn("polling.stopped", "polling stopped", {
      reason,
      ...(end.kind === "error" && { error: end.message }),
    });
    server.notifyAttached({
      type: "polling-stopped",
      reason,
      ...(end.kind === "error" && { message: end.message }),
    });
    if (!bot.setupMode) {
      void alerts.raise("polling", pollingStopDetail(end));
    }
  };

  const describe = async (chatId?: number): Promise<InfoResult> => {
    if (chatId !== undefined) {
      const known = store.knownGroups().find((group) => group.id === chatId);
      try {
        const group = await telegram.describeGroup(chatId, identity.id);
        const welcoming = welcome.describe(chatId);
        const guarding = guard.describe(chatId);
        const moves = tagMovesIn(chatId);
        const boosted = boosts.describe(chatId);
        const joins = recentJoins(store.admin.memberEvents(chatId, RECENT_JOINS, true));
        return {
          kind: "group",
          group: {
            ...group,
            ...(welcoming !== undefined && { welcome: welcoming }),
            ...(guarding !== undefined && { guard: guarding }),
            ...(moves !== undefined && { tagMoves: moves }),
            ...(boosted !== undefined && { boosts: boosted }),
            ...(joins.length > 0 && { recentJoins: joins }),
          },
        };
      } catch (error) {
        return {
          kind: "group",
          group: known ?? { id: chatId, type: "unknown" },
          error: (error as Error).message,
        };
      }
    }
    const grants = store.grants();
    const connections = secretary.connections();
    const label = server.attachedLabel;
    return {
      kind: "bot",
      info: {
        bot: await telegram.describeBot(),
        polling: telegram.polling,
        ...(bot.setupMode && { setupMode: true }),
        ...(bot.environment === "test" && { environment: "test" as const }),
        ...(label !== undefined && { attachedLabel: label }),
        ...(server.attachedDelegation !== undefined && { delegation: server.attachedDelegation }),
        transcription: await transcription.state(),
        retentionMs: bot.retentionMs,
        ...(bot.pinnedRetentionMs !== undefined && { pinnedRetentionMs: bot.pinnedRetentionMs }),
        pinsFrom: bot.pinsFrom,
        ...(bot.keepReaction !== undefined && { keepReaction: bot.keepReaction }),
        ...store.retentionCounts(),
        grants: {
          dm: grants.filter((grant) => grant.dm).length,
          group: grants.filter((grant) => grant.group).length,
        },
        groups: store.knownGroups(),
        ...(connections.length > 0 && {
          business: { connections, configured: liveSecretary !== undefined },
        }),
      },
    };
  };

  const polls = new PollManager({
    optionReplies: (chatId, messageId) => store.optionReplies(chatId, messageId),
    topicName: (chatId, threadId) => store.topicName(chatId, threadId),
    telegram: {
      // A poll is the session asking in the chat: recorded, and an answer there.
      sendPoll: async (args) => {
        const sent = await telegram.sendPoll(args);
        recordSent({
          chatId: args.chat_id,
          threadId: args.message_thread_id,
          messageIds: [sent.messageId],
          text: `[poll] ${args.question}`,
          by: sessionBy(),
        });
        await answered(args.chat_id);
        return sent;
      },
      stopPoll: (chatId, messageId) => telegram.stopPoll(chatId, messageId),
    },
    store: store.polls,
    isAllowed,
    accessOf,
    notify: (event) => {
      if (event.type === "admin-result") {
        // An action that waited for the owner ends its span with the outcome.
        const span = adminSpans.get(event.actionId);
        if (span !== undefined) {
          adminSpans.delete(event.actionId);
          span.setAttribute("admin.outcome", event.outcome);
          if (event.outcome !== "done") {
            span.fail(event.outcome);
          }
          span.end();
        }
      }
      server.notifyAttached(event);
    },
    log,
  });

  const startPolling = (): void =>
    telegram.startPolling(
      handle,
      onEnd,
      async (update) => {
        try {
          await polls.onUpdate(update);
        } catch (error) {
          log(`handling a poll update failed: ${(error as Error).message}`);
        }
      },
      async (update) => {
        try {
          await onReaction(update);
        } catch (error) {
          log(`handling a reaction update failed: ${(error as Error).message}`);
        }
      },
      async (press) => {
        try {
          // Confirmation buttons of admin actions and permission prompts first;
          // every other press as usual.
          if (
            !(await admin.onPress(press)) &&
            !(await onQueuePress(press)) &&
            !(await onFrontDeskPress(press)) &&
            !(await onFormPress(press)) &&
            !(await secretaryDrafts.onPress(press)) &&
            !(await onSettingsPress(press)) &&
            !(await onTimersPress(press)) &&
            !(await keptBoard.onPress(press)) &&
            !(await permissions.onPress(press)) &&
            !(await grantGate.onPress(press)) &&
            !(await ownerRequests.onPress(press)) &&
            !(await accessRequests.onPress(press)) &&
            !(await guard.onPress(press)) &&
            !(await onExtensionPress(press))
          ) {
            await onCallback(press);
          }
        } catch (error) {
          log(`handling a button press failed: ${(error as Error).message}`);
        }
      },
      async (update) => {
        if (update.kind === "bot" && update.new.user.id === identity.id) {
          // The bot's own status changed: whether it is an administrator, and so
          // whether it reads a watched group's messages.
          const admin = update.new.status === "administrator" || update.new.status === "creator";
          adminStatus.set(update.chat.id, { admin, at: Date.now() });
          if (server.watchesAll(update.chat.id)) {
            server.allWatchReport().catch((error: unknown) => {
              log(`checking the group watch failed: ${(error as Error).message}`);
            });
          }
        }
        const source = joinSourceOf(update, bot.ownerId);
        if (source !== undefined && update.kind === "member") {
          const joiner = update.new.user;
          events.info(
            "member.join",
            `someone joined a group ${source.kind === "direct" ? "on their own" : `(${source.kind})`}`,
            {
              chat_id: update.chat.id,
              user_id: joiner.id,
              username: joiner.username,
              user_name: events.personName(senderName(joiner)),
              join_source: source.kind,
              owner_invited: source.ownerInvited,
              by_id: source.by?.id,
              by_username: source.by?.username,
              link_name: events.personName(source.link?.name),
              link_creator_id: source.link?.creator?.id,
              link_creator_username: source.link?.creator?.username,
            },
          );
        }
        const guarded = guard.claims(update);
        try {
          await admin.onMembership(update, guarded);
        } catch (error) {
          log(`handling a membership update failed: ${(error as Error).message}`);
        }
        try {
          // Join requests the guard answers (a guard query within 10 seconds).
          await guard.onJoinRequest(update);
          await guard.onMembership(update);
        } catch (error) {
          log(`answering a join request failed: ${(error as Error).message}`);
        }
        try {
          await welcome.onMembership(update);
        } catch (error) {
          log(`welcoming a member failed: ${(error as Error).message}`);
        }
      },
      async (query) => {
        try {
          await widgets.onQuery(query);
        } catch (error) {
          log(`handling a widget request failed: ${(error as Error).message}`);
        }
      },
      async (update) => {
        try {
          await handleManagedBotUpdate(managed, update);
        } catch (error) {
          log(`handling a managed bot update failed: ${(error as Error).message}`);
        }
      },
      async (update) => {
        try {
          await boosts.onBoost(update);
        } catch (error) {
          log(`handling a boost update failed: ${(error as Error).message}`);
        }
      },
      (update) => {
        const held = unrecognised.admit(`update:${update.type}`, now());
        if (held !== undefined) {
          events.info(
            "telegram.update.unrecognised",
            `an update no handler takes: ${update.type}`,
            {
              update_type: update.type,
              chat_id: update.chatId,
              ...(held > 0 && { held_back: held }),
            },
          );
        }
      },
      inline === undefined
        ? undefined
        : async (update) => {
            try {
              await inline.onUpdate(update);
            } catch (error) {
              log(`handling an inline query failed: ${(error as Error).message}`);
            }
          },
      async (stopped) => {
        // A Stop press under a runner's draft: only the owner's, only that runner's.
        if (!server.draftStopped(stopped.chatId, stopped.draftId)) {
          events.debug("draft.stop.ignored", "a Stop press under a draft no runner streams", {
            chat_id: stopped.chatId,
            draft_id: stopped.draftId,
          });
        }
      },
      async (edited) => {
        try {
          if (!bot.setupMode) {
            await onEdited(edited);
          }
        } catch (error) {
          log(`handling an edited message failed: ${(error as Error).message}`);
        }
      },
      async (update) => {
        // Secretary mode: connections are always discovered; chats per `secretary:`.
        try {
          if (!bot.setupMode) {
            await secretary.onUpdate(update);
          }
        } catch (error) {
          log(`handling a business update failed: ${(error as Error).message}`);
        }
      },
    );

  const widgets = new WidgetService({
    callApi: (method, params) => telegram.callApi(method, params),
    store: store.widgets,
    canSendTo: (chatId) => store.canReplyTo(chatId, bot.ownerId),
    accessOf: () => store.access(bot.ownerId),
    senderAccess: accessOf,
    notify: (event) => {
      if (server.attachedLabel === undefined) {
        return false;
      }
      server.notifyAttached(event);
      return true;
    },
    sessionOf: (widget) => server.widgetTarget(widget, bot.widgets),
    log,
    events: events.child("widgets"),
    metrics: {
      query: (route) => telemetry.widgetQuery(route),
      answer: (by, seconds) => telemetry.widgetAnswer(by, seconds),
    },
    ...(deps.widgetTiming !== undefined && deps.widgetTiming),
  });

  // The bot's own profile: its changes go through the admin service (recorded, confirmed when
  // asked for), which carries them out here.
  const botProfile = new BotProfileService({
    telegram,
    botId: identity.id,
    username: () => identity.username,
    request: (action, confirm) => admin.request(undefined, action, sessionBy(), confirm),
    changed: (field) => telemetry.botProfileChanged(field),
    log,
  });

  const admin = new AdminService({
    telegram,
    admin: store.admin,
    botId: identity.id,
    ownerId: bot.ownerId,
    policy: bot.confirm,
    canSendTo: (chatId) => store.canReplyTo(chatId, bot.ownerId),
    // A session's confirmation goes to its own topic of the owner's DM.
    ownerThread: () => server.ownerTopicFor(server.requesterSessionId),
    topics: {
      update: (chatId, threadId, change) => store.updateTopic(chatId, threadId, change),
      forget: (chatId, threadId) => store.forgetTopic(chatId, threadId),
    },
    accessOf,
    pinned: (chatId, messageId) => ownPin(chatId, messageId),
    joined: (chatId) => {
      readTopPin(chatId).catch((error: unknown) => {
        events.warn("store.top_pin_failed", "reading a group's pinned message failed", {
          chat_id: chatId,
          error: (error as Error).message,
        });
      });
    },
    grantAccess: (grant) => applyGrant(store, grant),
    managedBot: (action) => applyManagedAction(managed, action),
    botProfile: (action) => botProfile.apply(action),
    dropped: (action) => botProfile.drop(action),
    notify: (event) => server.notifyAttached(event),
    log,
    ...(deps.confirmTimeoutMs !== undefined && { confirmTimeoutMs: deps.confirmTimeoutMs }),
  });

  // Welcome messages when someone joins a group (welcome:), only where
  // Telegram lets the bot send them.
  const postWelcome = async (post: WelcomePost): Promise<number[]> => {
    const ephemeral = post.ephemeralTo !== undefined ? { receiverId: post.ephemeralTo } : undefined;
    const text = post.text;
    const ids: number[] = [];
    let textSent = false;
    if (post.photos.length > 0) {
      // A caption holds 1024 characters; a longer text goes after the pictures.
      const caption = text !== undefined && text.text.length <= 1024 ? text : undefined;
      ids.push(
        ...(await telegram.sendMedia(
          post.chatId,
          post.photos.map((file) => ({ path: file, kind: "photo" as const })),
          {
            ...(caption !== undefined && {
              caption: caption.text,
              captionEntities: caption.entities,
            }),
            threadId: post.threadId,
            ephemeral,
          },
        )),
      );
      textSent = caption !== undefined;
    }
    if (text !== undefined && !textSent) {
      ids.push(
        ...(await telegram.send(post.chatId, text.text, {
          threadId: post.threadId,
          entities: text.entities,
          ephemeral,
        })),
      );
    }
    recordSent({
      chatId: post.chatId,
      threadId: post.threadId,
      messageIds: ids,
      text: text?.text ?? "[welcome picture]",
      by: post.by === "switchboard" ? "switchboard" : `welcome (${post.by})`,
      ephemeralTo: post.ephemeralTo,
    });
    return ids;
  };
  // Group boosts (boosts:): recorded and logged always; thanks and the
  // owner's notice only where configured.
  const boosts = new BoostService({
    config: () => bot.boosts,
    store: store.boosts,
    events: events.child("boosts"),
    post: async (post) => {
      const messageIds = await telegram.send(post.chatId, post.text.text, {
        threadId: post.threadId,
        entities: post.text.entities,
        ephemeral: post.ephemeralTo !== undefined ? { receiverId: post.ephemeralTo } : undefined,
      });
      recordSent({
        chatId: post.chatId,
        threadId: post.threadId,
        messageIds,
        text: post.text.text,
        by: "switchboard",
        ephemeralTo: post.ephemeralTo,
      });
    },
    tellOwner: async (text) => {
      await sendText(bot.ownerId, text, undefined, "switchboard", {
        silent: noticeSilent("boost", bot.quietNotices),
      });
    },
    now,
  });
  // The core's watch routing: GitHub's watch and extensions' event sources go through it.
  const router = new EventRouter({
    store: store.watch,
    events: events.child("watch"),
    staleAfterMs: () => bot.staleAfterMs,
    toSession: (event) => {
      if (!server.isAttached) {
        return false;
      }
      server.notifyAttached(event);
      return true;
    },
    post: async (chatId, threadId, text, extra) => {
      if (Array.isArray(extra)) {
        // An extension's buttons, their callback data already its own.
        const messageIds = await telegram.send(chatId, text.text, {
          threadId,
          entities: text.entities,
          silent: true,
          replyMarkup: extensionKeyboard(extra as ExtensionButton[][]),
        });
        recordSent({ chatId, threadId, messageIds, text: text.text, by: "switchboard" });
        return;
      }
      const messageIds = await telegram.send(chatId, text.text, {
        threadId,
        entities: text.entities,
        silent: true,
      });
      recordSent({ chatId, threadId, messageIds, text: text.text, by: "switchboard" });
    },
    now,
  });
  /** An app as extensions see it (sdk.apps). */
  const extensionAppInfo = (app: AppRecord): ExtensionAppInfo => ({
    id: app.id,
    title: app.title,
    isolation: app.spec.isolation,
    ...(apps !== undefined && { url: apps.url(app) }),
    discarded: app.discardedAt !== undefined,
    routes: Object.entries(app.spec.routes).flatMap(([name, route]) =>
      route.handler.type === "extension"
        ? [{ name, type: route.handler.routeType, params: route.handler.params }]
        : [],
    ),
  });
  /** Stops this switchboard so it starts again, as `/teleclaude restart` does. */
  const restartOwnSwitchboard = async (_name: string, reason: string): Promise<void> => {
    await restartSwitchboard(botPaths(bot.fileKey), { sessionId: "the owner", reason });
  };
  /**
   * A restart that reports back (restart-notes.ts): the notice goes into the
   * store, then the switchboard stops as `/teleclaude restart` stops it; the
   * next one delivers the notice. A restart that can't start drops it.
   */
  const restartWithNotice = async (
    requester: RestartRequester,
    reason: string,
    notice: RestartNotice,
  ): Promise<void> => {
    const by =
      requester.kind === "owner"
        ? "the owner"
        : requester.kind === "command"
          ? `/${requester.name}`
          : requester.name;
    const id = store.restartNotes.add(requester, reason, notice, now());
    events.info("restart.noted", "a restart that reports back was asked for", {
      requester: by,
    });
    try {
      await (deps.restartBot ?? restartOwnSwitchboard)(bot.name, `${by}: ${reason}`);
    } catch (error) {
      store.restartNotes.drop(id);
      throw error;
    }
  };
  /**
   * `/restart_switchboard`, the owner's: "Restarting…" where it was sent, then
   * the restart that reports back, as a form's restart button does: that
   * message reads "Restarted ✓" once the new switchboard is up, or says why
   * the restart failed. The command is the owner's explicit ask, as the
   * button is: no second confirmation.
   */
  const restartSwitchboardCommand = async (message: TgMessage): Promise<void> => {
    const chatId = message.chat.id;
    const threadId = threadOf(message);
    const messageId = await formSend(chatId, threadId, { html: RESTARTING_LINE });
    // Not awaited: on success this switchboard stops while the update is still being handled.
    void restartWithNotice({ kind: "owner" }, "/restart_switchboard", {
      chatId,
      ...(threadId !== undefined && { threadId }),
      messageId,
    }).catch(async (error: unknown) => {
      log(`/restart_switchboard failed: ${(error as Error).message}`);
      await formPort
        .edit(chatId, messageId, {
          html: `❌ The restart failed: ${escapeHtml((error as Error).message)}`,
        })
        .catch(() => {});
    });
  };
  // The roles as the switchboard runs them: the start-up ones, or a live reload's.
  let liveRoles = bot.roles ?? DEFAULT_ROLES;
  // The config's grants as the switchboard runs them (read per check).
  let liveGrants = bot.grants;
  // Reloading the config (config-reload.ts): extensions' sections and the sandboxes go live.
  /** The bot's config as its files say now (a reload's, and the plan list's). */
  const loadOwnBot =
    deps.reloadBotConfig ??
    (async () => {
      const config = await loadConfig(deps.configFile ?? defaultConfigPath());
      const invalid = invalidBotError(config, bot.name);
      if (invalid !== undefined) {
        throw invalid;
      }
      const found = config.bots.get(bot.name);
      if (found === undefined) {
        throw new ConfigError(`the config has no bot ${bot.name} any more`);
      }
      return found;
    });
  const reloader = new ConfigReloader({
    current: bot,
    load: loadOwnBot,
    parts: [
      {
        // The bot's plan list: read from the files whenever asked (readBotPlans), so live.
        keys: ["custody"],
        apply: async () => ({ applied: ["custody"], restart: [] }),
      },
      {
        // The account an envoy link may name: read from the files at each link (readBotEnvoy).
        keys: ["envoy"],
        apply: async () => ({ applied: ["envoy"], restart: [] }),
      },
      {
        // apps.telegram-login (the /telegram_login dialogue writes it) and apps.access-log change
        // live; any other change of the apps' config, or one with the apps off, takes a restart.
        keys: ["apps"],
        apply: async (next, current) => {
          const withoutLog = (section: AppsConfig | undefined): AppsConfig | undefined => {
            if (section === undefined) {
              return undefined;
            }
            const { accessLog: _level, ...rest } = section;
            return rest;
          };
          if (
            apps === undefined ||
            next.apps === undefined ||
            !onlyTelegramLoginChanged(withoutLog(current.apps), withoutLog(next.apps))
          ) {
            return { applied: [], restart: ["apps"] };
          }
          const applied: string[] = [];
          if (!sameValue(current.apps?.telegramLogin, next.apps.telegramLogin)) {
            apps.setTelegramLogin(makeTelegramLogin(next.apps));
            applied.push("apps.telegram-login");
          }
          const level = next.apps.accessLog ?? "info";
          if (apps.access.level !== level) {
            apps.access.level = level;
            applied.push("apps.access-log");
          }
          return { applied, restart: [] };
        },
      },
      {
        // Read per check: live.
        keys: ["grants"],
        apply: async (next) => {
          liveGrants = next.grants;
          return { applied: ["grants"], restart: [] };
        },
      },
      {
        // Read per update and request: live.
        keys: ["secretary"],
        apply: async (next) => {
          liveSecretary = next.secretary;
          return { applied: ["secretary"], restart: [] };
        },
      },
      {
        keys: ["extensions"],
        check: (next) => extensions.checkSections(next.extensions ?? []),
        apply: (next) => extensions.applySections(next.extensions ?? []),
      },
      {
        keys: ["roles"],
        apply: async (next, current) => {
          // Live while no role goes and the others change only who may edit settings, their
          // App and whose messages they take as instructions (read per message).
          const before = current.roles ?? DEFAULT_ROLES;
          const after = next.roles ?? DEFAULT_ROLES;
          const core = (role: RoleDefinition | undefined) => {
            if (role === undefined) {
              return undefined;
            }
            const {
              settings: _settings,
              githubApp: _app,
              instructionsFrom: _instructionsFrom,
              ...rest
            } = role;
            return rest;
          };
          const live =
            before.default === after.default &&
            sameValue(before.instructions, after.instructions) &&
            [...before.defined].every(
              ([name, role]) =>
                after.defined.has(name) && sameValue(core(role), core(after.defined.get(name))),
            );
          if (!live) {
            return {
              applied: [],
              restart: [
                "roles (a role removed, or changed beyond its settings, github-app and instructions-from, or the default role or the bot-wide instructions)",
              ],
            };
          }
          server.setRoles(after);
          liveRoles = after;
          return { applied: ["roles"], restart: [] };
        },
      },
      {
        keys: ["sandboxes"],
        apply: async (next, current) => {
          // Live while the profiles (and their sockets) stay: what they allow is read per request.
          const sockets = (config: BotConfig) =>
            [...(config.sandboxes?.profiles.values() ?? [])]
              .map(
                (profile) =>
                  `${profile.name} ${sandboxSocketPath(bot.fileKey, profile, path.dirname(deps.socketPath))}`,
              )
              .sort()
              .join("\n");
          if (
            current.sandboxes === undefined ||
            next.sandboxes === undefined ||
            sockets(current) !== sockets(next)
          ) {
            return {
              applied: [],
              restart: [
                "sandboxes (profiles added, removed or moved, or sandboxes turned on or off)",
              ],
            };
          }
          server.setSandboxes(next.sandboxes);
          syncDigestJobs(next.sandboxes);
          store.setConfiguredAccess(
            [...next.sandboxes.creators.values()].map(({ id, name }) => ({ id, name })),
            now(),
          );
          return { applied: ["sandboxes"], restart: [] };
        },
      },
    ],
    log: (event, text, attributes) => events.info(event, text, attributes),
  });
  // Extensions (extensions:): loaded into this switchboard when the bot's config turns them on.
  const configSection = ENVIRONMENT_SECTIONS.find(([, env]) => env === bot.environment)?.[0];
  // Editing the bot's settings for extensions (sdk.settings.edit): its section, or its settings file.
  const settingsEditor =
    bot.managedBy === undefined && configSection !== undefined
      ? new SettingsEditor({
          configFile: deps.configFile ?? defaultConfigPath(),
          section: [configSection, bot.configName],
          bot: bot.name,
          log: (line) => events.info("settings.edited", line, {}),
        })
      : undefined;
  /**
   * The bot's plan list (`custody.plans`), as its files say now: an edit from /plans (this bot's,
   * or another bot's Delete) counts at once. The running config's when the files don't load.
   */
  const readBotPlans = async (): Promise<string[] | undefined> => {
    try {
      return (await loadOwnBot()).custody?.plans;
    } catch (error) {
      log(`reading the bot's plan list: ${(error as Error).message}; the running config's`);
      return reloader.current.custody?.plans;
    }
  };
  /**
   * The account the bot uses through the envoy (`envoy.account`), as its files say now; the
   * running config's when the files don't load.
   */
  const readBotEnvoy = async (): Promise<string | undefined> => {
    try {
      return (await loadOwnBot()).envoy?.account;
    } catch (error) {
      log(`reading the bot's envoy account: ${(error as Error).message}; the running config's`);
      return reloader.current.envoy?.account;
    }
  };
  /** Writes a bot's plan list into its section, or its settings file when it has one. */
  const editBotPlans = async (
    section: string | undefined,
    target: Pick<BotConfig, "name" | "configName" | "managedBy">,
    plans: string[],
  ): Promise<void> => {
    if (target.managedBy !== undefined || section === undefined) {
      throw new Error(`${target.name} has no section of its own in the config to write`);
    }
    const editor =
      target.name === bot.name && settingsEditor !== undefined
        ? settingsEditor
        : new SettingsEditor({
            configFile: deps.configFile ?? defaultConfigPath(),
            section: [section, target.configName],
            bot: target.name,
            log: (line) => events.info("settings.edited", line, {}),
          });
    await editor.edit([{ path: ["custody", "plans"], value: plans, preferSettings: true }]);
  };
  /** The bots whose config lists a plan by this name (this one among them). */
  const botsListingPlan = async (plan: string): Promise<BotConfig[]> => {
    const config = await loadConfig(deps.configFile ?? defaultConfigPath());
    return [...config.bots.values()].filter(
      (entry) => entry.custody?.plans.includes(plan) === true,
    );
  };
  const moderation = new Moderation({
    telegram,
    admin: store.admin,
    store: {
      senders: (chatId, messageIds) => store.sendersOf(chatId, messageIds),
      markDeleted: (chatId, messageIds, at) => store.markDeletedIn(chatId, messageIds, at),
    },
    botId: identity.id,
    ownerId: bot.ownerId,
    // What /revoke does: both kinds of access, or a peer bot's standing.
    revoke: async (userId) =>
      (
        await handleAccessRequest(
          {
            store,
            ownerId: bot.ownerId,
            botId: identity.id,
            askOwner: () => Promise.reject(new Error("a spam flag grants nothing")),
            tellOwner: async () => {}, // the owner pressed it: the flag says what changed
            requestedBy: () => "a spam flag",
          },
          { action: "revoke", who: String(userId), scope: "both" },
        )
      ).summary,
    // A secretary chat's delete (docs/design/spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode):
    // the owner's connection and secretary mode's record.
    secretary: secretaryModeration(store.business, bot.ownerId, identity.id),
    events: events.child("moderation"),
  });
  // A secretary chat's block and report through the owner's own login, on the owner's press
  // (docs/design/spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode).
  const envoyPeerActions = new EnvoyPeerActions({
    ownerId: bot.ownerId,
    botId: identity.id,
    account: readBotEnvoy,
    // The server is made later on: read when a press asks.
    link: (account) => server.envoyLink(account),
    send: (account, event) => server.sendEnvoy(account, event),
    secretary: {
      ...secretaryModeration(store.business, bot.ownerId, identity.id),
      username: (connectionId, chatId) => store.business.chatFacts(connectionId, chatId)?.username,
      wrote: (connectionId, chatId) =>
        store.business.lastIncoming(connectionId, chatId) !== undefined,
      latestIncomingId: (connectionId, chatId) =>
        store.business.latestIncomingId(connectionId, chatId),
    },
    admin: store.admin,
    hasAccess: (userId) => store.accessOf(userId, bot.ownerId) !== "none",
    events: events.child("envoy"),
    tracer: telemetry.tracer,
    now,
  });

  const extensions = new ExtensionHost({
    bot: {
      name: bot.name,
      displayName: identity.firstName ?? identity.username,
      ownerId: bot.ownerId,
      fileKey: bot.fileKey,
      ...(bot.webhooks !== undefined &&
        bot.apps !== undefined && { publicUrl: bot.apps.publicUrl }),
      // Where its section is written, for an extension that adds to it (a GitHub App it created).
      ...(bot.managedBy === undefined &&
        configSection !== undefined && {
          config: {
            file: deps.configFile ?? defaultConfigPath(),
            section: [configSection, bot.configName] as const,
          },
        }),
    },
    hasAccess: (userId) => store.accessOf(userId, bot.ownerId) !== "none",
    telemetry: { registry: telemetry.registry, tracer: telemetry.tracer },
    screenMark: (target, mark) => screenMark(target, mark),
    // A spam flag's actions, checked and recorded here (docs/design/spam-filter.md#part-2-acting-on-spam-in-the-bots-chats).
    moderation: {
      rights: (chatId, options) => moderation.rights(chatId, options),
      act: (extension, press, action) => moderation.act(extension, press, action),
    },
    // Block and report through the envoy, on the owner's press (docs/design/spam-filter.md#authorisation).
    envoy: {
      status: () => envoyPeerActions.status(),
      peerAction: (extension, press, action) => envoyPeerActions.act(extension, press, action),
      auto: (extension, action) => envoyPeerActions.auto(extension, action),
      session: (extension, session, action) => envoyPeerActions.session(extension, session, action),
    },
    now,
    storeFile: store.file,
    sections: bot.extensions ?? [],
    // The bundled extensions, and those the owner's config loads from folders of their own.
    load: withExtensionPaths(
      bot.extensionPaths,
      deps.loadExtension ?? bundledLoader(path.dirname(fileURLToPath(import.meta.url))),
    ),
    bundled: withPathManifests(
      bot.extensionPaths,
      deps.bundledExtensions ?? bundledManifests(path.dirname(fileURLToPath(import.meta.url))),
    ),
    apps: () =>
      apps === undefined
        ? undefined
        : {
            push: (appId, event) => {
              apps?.channels.push(appId, event);
            },
            notify: async (target, text) => {
              if (target === "owner") {
                await sendText(bot.ownerId, text, undefined, "switchboard", { silent: true });
                return;
              }
              if (!store.canReplyTo(target, bot.ownerId)) {
                throw new Error("the bot may not post in that chat");
              }
              await sendText(target, text, undefined, "switchboard", { silent: true });
            },
            get: (appId) => {
              const app = apps?.get(appId);
              return app === undefined ? undefined : extensionAppInfo(app);
            },
            canOpen: async (appId, userId) => {
              const app = apps?.get(appId);
              return (
                app !== undefined &&
                (await apps?.openerAccess(app.spec.access, userId)) !== undefined
              );
            },
            directLink: (appId, param) => apps?.directLink({ id: appId }, param),
            list: () => (apps?.live() ?? []).map(extensionAppInfo),
            // An extension's event, to the live apps whose manifest follows its source.
            follow: (source, target, event) => {
              for (const app of apps?.live() ?? []) {
                if (followsTarget(app.spec, source, target)) {
                  apps?.channels.push(app.id, { channel: "app", ...event });
                }
              }
            },
            // An extension's model call for an app's person, answered later (sdk.apps.requests).
            requests: {
              open: (call) => {
                const userId = call.person?.userId;
                if (apps === undefined || userId === undefined) {
                  throw new Error("an app's request needs the person who asked");
                }
                return apps.requests.openOwn(call.app.id, userId);
              },
              answer: (id, answer) => {
                apps?.requests.answer(id, answer);
              },
            },
            // Model files for apps (sdk.apps.files), served under the app's own mount.
            files: {
              write: async (appId, images, keepMs) => {
                const app = apps?.get(appId);
                const files = apps?.files;
                if (app === undefined || files === undefined) {
                  throw new Error(`no app ${appId}`);
                }
                const result = await files.write(appId, images, keepMs);
                const base = `${apps?.url(app) ?? ""}_tc/files/${result.id}/`;
                return {
                  id: result.id,
                  files: result.files.map((file) => ({
                    url: `${base}${file.name}`,
                    mime: file.mime,
                    ...(file.width !== undefined && { width: file.width }),
                    ...(file.height !== undefined && { height: file.height }),
                  })),
                  ...(result.expiresAt !== undefined && { expiresAt: result.expiresAt }),
                };
              },
              read: async (appId, resultId, index) => apps?.files?.read(appId, resultId, index),
            },
          },
    // Extensions' forms (sdk.forms), on the same engine and wiring as /spawn.
    forms: (extension, definition) => {
      const engine = forms.add(
        new FormEngine(definition, {
          ...formPort,
          // A form's restart reports back to its extension.
          restart: (reason, notice) =>
            restartWithNotice({ kind: "extension", name: extension }, reason, notice),
        }),
      );
      return {
        open: (params) =>
          engine.open({ chatId: params.chatId, threadId: params.threadId, input: params.input }),
      };
    },
    // The owner pressed an extension's restart button (a GitHub App it created, say).
    restart: (extension, reason, notice) =>
      restartWithNotice({ kind: "extension", name: extension }, reason, {
        ...notice,
        chatId: notice.chatId ?? bot.ownerId,
      }),
    reloadConfig: () => reloader.reload(),
    // An extension's secret link (the GitHub token, say): the bot's own links, made further
    // down; called only once the extensions run, after they are.
    secretLink: (spec, identity, received) => {
      if (drops === undefined) {
        return Promise.reject(
          new Error(
            "this bot has no one-shot links (they need apps.public-url: docs/one-shot-links.md)",
          ),
        );
      }
      return drops.mint(spec, identity, received);
    },
    roles: () =>
      [...liveRoles.defined].map(([name, role]) => ({
        name,
        settings: role.settings === true,
        ...(role.githubApp !== undefined && { githubApp: role.githubApp }),
      })),
    ...(settingsEditor !== undefined && {
      editSettings: (edits, check) => settingsEditor.edit(edits, check),
    }),
    events: events.child("extensions"),
    // The channel to runner parts and the helpers: there once the server and the commands are.
    runners: () => {
      try {
        return server.partChannel;
      } catch {
        return undefined; // asked while extensions start, before the server is made
      }
    },
    ask: (extension, request) => codeCommands.ask(extension, request),
    // Per-user grants (sdk.permissions.check): whom a call is for is the switchboard's own record.
    permissions: (extension, request) => checkGrant(extension, request),
    // Whom a call would be attributed to now, in words (sdk.permissions.whom).
    whom: (attribution) => {
      if ("session" in attribution) {
        const caller = server.grantCallerOf(attribution.session.identity);
        return caller === undefined || caller.unattributed !== undefined
          ? undefined
          : grantGate.attributionText(caller.attribution);
      }
      const userId = attribution.app.person?.userId;
      return userId === undefined
        ? undefined
        : grantGate.attributionText(server.personWork(userId));
    },
    // Model tools' results, to the session that called (docs/design/model-tools.md#the-session-tool).
    imageResult: async (to, event, images) => {
      const delivered = await server.deliverImageResult(to, event, images);
      events.info("images.result", "an image job's result was delivered", {
        job: delivered.job,
        outcome: delivered.outcome,
        files: delivered.files?.length ?? 0,
        hand_off: delivered.handOff !== undefined,
      });
    },
    // Model calls, given to the linked runners (docs/design/model-tools.md#where-model-calls-run).
    // Each in a span of its own (docs/observability.md#traces), with its tokens.
    callModel: (request, signal) =>
      telemetry.modelCall(request, () => server.callModel(request, signal)),
    modelServers: (capability) => server.modelServers(capability),
    // A request that carries a person's files is bound by the bot's upload limit.
    uploadMaxBytes: () => drops?.maxUploadBytes ?? DEFAULT_UPLOAD_MAX_BYTES,
    // Model tools' metering (docs/design/model-tools.md#metering).
    meterImages: (call) => {
      store.imageUsage.add(call);
      telemetry.imageCall(
        {
          provider: call.provider,
          model: call.model,
          caller: call.caller.kind,
          outcome: call.outcome,
        },
        call.outcome === "done" ? call.images : 0,
      );
      // Its tokens, as the provider reported them, with a session's in the token roll-up and
      // the GenAI counters: under its capability as the route, split by modality.
      const tokens = modelCallTokens(call.spent);
      if (tokens !== undefined) {
        const usage = {
          route: "images.generate",
          model: call.model,
          caller: call.caller,
          trigger: call.trigger,
          tokens,
        } as const;
        store.usage.addModelCall({
          ...usage,
          ...(call.source !== undefined && { source: call.source }),
        });
        telemetry.meteredModelCall({ ...usage, provider: call.provider });
      }
    },
    dataDir: deps.extensionDataDir ?? dataDir(),
    router,
    telegram: {
      send: async (chatId, text, options) => {
        const formatted = formatText(text, options.format);
        const messageIds = await telegram.send(chatId, formatted.text, {
          threadId: options.threadId,
          entities: formatted.entities,
          ...(options.silent === true && { silent: true }),
          ...(options.buttons !== undefined && {
            replyMarkup: extensionKeyboard(options.buttons),
          }),
        });
        recordSent({
          chatId,
          threadId: options.threadId,
          messageIds,
          text: formatted.text,
          by: "switchboard",
        });
        return messageIds;
      },
      sendFile: async (chatId, file, caption) => {
        const messageIds = await telegram.sendMedia(chatId, [{ path: file, kind: "document" }], {
          ...(caption !== undefined && { caption }),
          silent: true,
        });
        recordSent({
          chatId,
          threadId: undefined,
          messageIds,
          text: caption ?? "",
          by: "switchboard",
        });
        return messageIds;
      },
      // A claimed document (a key the owner hands over): read through a private
      // temporary folder, never into the store's media folder.
      download: async (fileId) => {
        const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-claim-"));
        try {
          const file = path.join(dir, "document");
          await telegram.downloadFile(fileId, file);
          return await readFile(file);
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      },
      deleteMessage: async (chatId, messageId) => {
        await telegram.callApi("deleteMessage", { chat_id: chatId, message_id: messageId });
      },
      // An extension's progress message, edited as it goes (knowledge's backfill).
      edit: async (chatId, messageId, text, options) => {
        const formatted = formatText(text, options.format);
        await telegram.callApi("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: formatted.text,
          ...(formatted.entities !== undefined &&
            formatted.entities.length > 0 && { entities: formatted.entities }),
          reply_markup: extensionKeyboard(options.buttons ?? []),
        });
      },
      // A presser's standing, asked at the press (docs/design/spam-filter.md#group-administrators).
      member: async (chatId, userId) => {
        const member = (await telegram.callApi("getChatMember", {
          chat_id: chatId,
          user_id: userId,
        })) as Record<string, unknown> | null;
        if (member === null || typeof member !== "object" || typeof member.status !== "string") {
          throw new Error("Telegram gave no member status");
        }
        return {
          status: member.status,
          rights: Object.entries(member)
            .filter(([key, on]) => key.startsWith("can_") && on === true)
            .map(([key]) => key),
        };
      },
    },
    history: (query) => store.storedMessages(query),
    sessionHistory: (query) => store.sessionMessages.stored(query),
    // Secretary mode's record: only what `secretary:` had recorded.
    secretaryHistory: (query) => store.business.stored(query),
    transcription: () => transcription.state(),
    // Only a note `sdk.history.messages` gives: the owner's, or from someone with access.
    transcribe: async (chatId, messageId) => {
      const sender = store.senderOf(chatId, messageId);
      if (
        sender === undefined ||
        (sender !== bot.ownerId && store.accessOf(sender, bot.ownerId) === "none")
      ) {
        throw new TranscribeError(
          `message ${messageId} in chat ${chatId} is not a stored message from someone with access`,
        );
      }
      return (await transcribeNote(chatId, messageId, false, undefined, true)).text;
    },
    // Only a note of secretary mode's record of the owner's chats.
    transcribeSecretary: (chatId, messageId) => transcribeSecretaryNote(chatId, messageId),
  });
  /**
   * The hand-over of what was queued while no session was attached: it runs
   * just after an attach, never once the switchboard stops (its store closes
   * right after), and a stop waits for one already running.
   */
  const queueFlush: {
    stopping: boolean;
    timer: NodeJS.Timeout | undefined;
    running: Set<Promise<void>>;
  } = { stopping: false, timer: undefined, running: new Set() };
  // Watched forum topics (watch: topics:, topic_watch): what came while no
  // session was attached waits for the next one.
  const topicQueue = new TopicQueue({
    store: store.watch,
    events: events.child("topic_watch"),
    watches: () => server.topicWatches,
    staleAfterMs: () => bot.staleAfterMs,
    deliver: (message) => server.deliverMessage(message),
    notify: (event) => {
      if (!server.isAttached) {
        return false;
      }
      server.notifyAttached(event);
      return true;
    },
    now,
  });
  /**
   * A watched topic was closed, reopened or renamed: a session's watch on a
   * closed topic ends (the session is told); the event goes to the main
   * session when the watch routes it, or waits for the next one.
   */
  const onTopicService = (message: TgMessage, threadId: number): void => {
    const chatId = message.chat.id;
    const watch = findTopicWatch(server.topicWatches, chatId, threadId);
    const event: TopicWatchSessionEvent["event"] | undefined =
      message.forum_topic_closed !== undefined
        ? "topic-closed"
        : message.forum_topic_reopened !== undefined
          ? "topic-reopened"
          : message.forum_topic_edited?.name !== undefined
            ? "topic-renamed"
            : undefined;
    if (event === undefined) {
      return;
    }
    const topic = store.topicName(chatId, threadId);
    if (event === "topic-closed") {
      observe?.({ type: "topic-closed", chatId, threadId, at: message.date * 1000 });
      // Each session that watched it is told its watch ended (#225).
      server.endSessionTopicWatch(chatId, threadId, {
        type: "topic-watch-ended",
        chatId,
        threadId,
        ...(topic !== undefined && { topic }),
        reason: "closed",
      });
    }
    if (watch === undefined || !watch.events.includes(event)) {
      return;
    }
    const by = message.from;
    if (by?.id === identity.id) {
      // The bot's own close, reopen or rename (a session asked for it): the
      // session already knows, so it is not told again.
      events.debug("topic_watch.own_event", "the bot changed a watched topic itself", {
        chat_id: chatId,
        thread_id: threadId,
        event,
      });
      return;
    }
    const name = senderName(by);
    const sessionEvent: TopicWatchSessionEvent = {
      type: "topic-watch-event",
      chatId,
      ...(message.chat.title !== undefined && { chatTitle: message.chat.title }),
      threadId,
      ...(topic !== undefined && { topic }),
      event,
      ...(by !== undefined && { by: { id: by.id, ...(name !== undefined && { name }) } }),
      at: message.date * 1000,
      ...routeNames(watch),
    };
    events.info("topic_watch.event", "a watched topic changed", {
      chat_id: chatId,
      thread_id: threadId,
      event,
    });
    if (server.isAttached) {
      server.notifyAttached(sessionEvent);
    } else {
      topicQueue.event(sessionEvent);
    }
  };
  /**
   * Sends an entry link to an app: a url button in the person's private
   * chat, or ephemerally in a group, never publicly (a group that can't take
   * an ephemeral message gets nothing; the link goes to the private chat).
   * The button is sent as is, not stored: the link never reaches history.
   * Says where it went, and which message carries the button.
   */
  const deliverLink = async (link: LinkDelivery): Promise<LinkSent> => {
    const replyMarkup: InlineKeyboard = {
      inline_keyboard: [[{ text: link.button, url: link.url }]],
    };
    if (link.chatId !== undefined && link.chatId < 0) {
      const plan = await planEphemeral(link.chatId, {
        toUserId: link.userId,
        replyToEphemeral: link.replyToEphemeral,
      });
      if ("ephemeral" in plan) {
        const messageIds = await telegram.send(link.chatId, link.text, {
          threadId: link.threadId,
          ephemeral: plan.ephemeral,
          replyMarkup,
        });
        recordSent({
          chatId: link.chatId,
          threadId: link.threadId,
          messageIds,
          text: link.text,
          by: "switchboard",
          ephemeralTo: link.userId,
        });
        const last = messageIds.at(-1);
        return {
          where: "ephemerally in the group",
          ...(last !== undefined && {
            place: { chatId: link.chatId, ephemeralId: last, receiverId: link.userId },
          }),
        };
      }
    }
    const threadId = await dmThreads.resolve(link.userId, undefined);
    // In the private chat the app can open as a Mini App, with the entry link
    // as the way into a browser.
    const text = link.webApp?.text ?? link.text;
    const privateMarkup: InlineKeyboard =
      link.webApp === undefined
        ? replyMarkup
        : {
            inline_keyboard: [
              [{ text: link.button, web_app: { url: link.webApp.url } }],
              [{ text: "Open in browser", url: link.url }],
            ],
          };
    const messageIds = await telegram.send(link.userId, text, {
      threadId,
      replyMarkup: privateMarkup,
    });
    recordSent({ chatId: link.userId, threadId, messageIds, text, by: "switchboard" });
    const last = messageIds.at(-1);
    return {
      where:
        link.chatId !== undefined && link.chatId < 0
          ? "in their private chat: the group can't take an ephemeral message now"
          : "in their private chat",
      ...(last !== undefined && { place: { chatId: link.userId, messageId: last } }),
    };
  };
  const sendAppLink = async (link: LinkDelivery): Promise<string> =>
    (await deliverLink(link)).where;
  /**
   * A one-shot link became useless (used or expired): its message says so
   * and loses its button (the button is the message's last part, where
   * Telegram puts it). An edit that changes nothing is done already.
   */
  const markLinkEnded = async (place: LinkPlace, text: string): Promise<void> => {
    const ephemeral = "ephemeralId" in place;
    const own = store.ownMessage(
      place.chatId,
      ephemeral ? { ephemeralId: place.ephemeralId } : { messageId: place.messageId },
    );
    if (own?.deleted === true) {
      return;
    }
    try {
      await telegram.callApi(ephemeral ? "editEphemeralMessageText" : "editMessageText", {
        chat_id: place.chatId,
        ...(ephemeral
          ? { receiver_user_id: place.receiverId, ephemeral_message_id: place.ephemeralId }
          : { message_id: place.messageId }),
        text,
        reply_markup: { inline_keyboard: [] },
      });
    } catch (error) {
      if (/message is not modified/i.test((error as Error).message)) {
        return;
      }
      throw error;
    }
    if (own !== undefined) {
      store.recordEdit(own, text, "switchboard");
    }
  };
  /**
   * "Log In with Telegram" (#289) for the apps' config, at start-up and on a reload: the bot's
   * id is the client id; the secret is read from its file when a sign-in needs it, never logged.
   * None without `apps.telegram-login`, and for a test-server bot: Telegram's login
   * (oauth.telegram.org) knows only the production server's bots.
   */
  const makeTelegramLogin = (config: AppsConfig | undefined): TelegramLogin | undefined => {
    const login = config?.telegramLogin;
    if (config === undefined || login === undefined) {
      return undefined;
    }
    if (bot.environment === "test") {
      events.warn(
        "apps.telegram_login_unsupported",
        "apps.telegram-login is set, but a test-server bot can't use Log In with Telegram",
      );
      return undefined;
    }
    const file = login.clientSecretFile;
    return new TelegramLogin({
      clientId: String(identity.id),
      clientSecret: async () => new Secret((await readFile(file, "utf8")).trim()),
      redirectUri: telegramLoginCallback(config.publicUrl),
      now,
    });
  };
  if (bot.apps !== undefined && bot.webhooks !== undefined) {
    // The Mini App signing key, derived once from the token; never logged.
    const appsKey = webAppKey(bot.token);
    apps = new AppsService({
      config: bot.apps,
      basePath: bot.webhooks.basePath,
      // Apps' server code runs as code commands do (docs/apps.md#server-code).
      code: { appRequest: (spec, call, context) => codeCommands.appRequest(spec, call, context) },
      tracer: telemetry.tracer,
      metrics: telemetry.registry,
      includeUserIds: bot.telemetry.includeUserIds,
      dir: deps.appsDir ?? path.join(dataDir(), "apps", bot.fileKey),
      files: new AppFiles(
        store.appFiles,
        deps.appsFilesDir ?? path.join(dataDir(), "apps-files", bot.fileKey),
      ),
      store: store.apps,
      ownerId: bot.ownerId,
      accessOf: (userId) => store.accessOf(userId, bot.ownerId),
      standingOf: (userId) => store.standingOf(userId, bot.ownerId),
      isMember: async (chatId, userId) =>
        ["creator", "administrator", "member", "restricted"].includes(
          await telegram.memberStatus(chatId, userId),
        ),
      sendLink: sendAppLink,
      postShared: async (post) => {
        if (!store.canReplyTo(post.chatId, bot.ownerId)) {
          throw new Error("the bot may not post in that chat");
        }
        const messageIds = await telegram.send(post.chatId, post.text, {
          threadId: post.threadId,
          replyMarkup: { inline_keyboard: [[{ text: post.button, url: post.url }]] },
        });
        recordSent({
          chatId: post.chatId,
          threadId: post.threadId,
          messageIds,
          text: post.text,
          by: "switchboard",
        });
      },
      botUsername: () => identity.username,
      setMenuButton: async (chatId, app) => {
        // Without a chat: the bot's default menu button.
        await telegram.callApi("setChatMenuButton", {
          ...(chatId !== undefined && { chat_id: chatId }),
          menu_button:
            app === undefined
              ? { type: "default" }
              : { type: "web_app", text: app.text, web_app: { url: app.url } },
        });
      },
      checkInitData: (raw, now) => checkInitData(raw, appsKey, now),
      ...(() => {
        const login = makeTelegramLogin(bot.apps);
        return login === undefined ? {} : { telegramLogin: login };
      })(),
      tokenKey: appTokenKey(bot.token),
      extensionRoutes: {
        types: () => extensions.knownRouteTypes(),
        handle: async (type, request) => {
          const definition = extensions.appRouteType(type);
          if (definition === undefined) {
            const off = extensions.knownRouteTypes().get(type)?.off;
            return {
              status: 503,
              json: {
                error: {
                  code: "unavailable",
                  message:
                    off === undefined
                      ? `${type} is off`
                      : `${type} routes need the ${off} extension, which is off on this bot`,
                },
              },
            };
          }
          return await definition.handle(request);
        },
        page: (extension, pagePath) => extensions.appPage(extension, pagePath),
      },
      notifyOwner: async (text) => {
        await sendText(bot.ownerId, text, undefined, "switchboard", { silent: true });
      },
      commandTaken: (name) =>
        Object.hasOwn(BOT_COMMANDS, name) || isReservedCommand(name)
          ? "one of teleclaude's own commands"
          : bot.commands.has(name)
            ? "a command of the bot's configuration"
            : Object.hasOwn(server.attachedCommands, name)
              ? "a command of the session's project"
              : undefined,
      onCommandsChange: () => updateMenus(),
      notifySession: (event) => {
        if (server.attachedLabel === undefined) {
          return false;
        }
        server.notifyAttached(event);
        return true;
      },
      events: events.child("apps"),
      now,
    });
  }
  const appsHttp = apps === undefined ? undefined : new AppsHttp(apps);
  // The listener's own routes (http-routes.ts): the one-shot links' pages, on the apps' public URL.
  const httpRoutes = new HttpRoutes();
  // Telegram's updates by webhook (telegram.updates: webhook): delivered to the listener at its
  // public URL, with a secret made for this start; the config made sure the URL is there.
  const webhookUrl = bot.webhooks?.publicUrl;
  const updatesByWebhook =
    bot.telegram?.updates === "webhook" && webhookUrl !== undefined
      ? { url: telegramWebhookUrl(webhookUrl), secret: newWebhookSecret() }
      : undefined;
  // Deliveries are written down before they are answered, and replayed at start when a stop
  // came before they were handled (update-log.ts). Polling, a log left by a webhook run is read.
  const updateLogFile =
    deps.updateLogFile ??
    (updatesByWebhook !== undefined ? updateLogPath(dataDir(), bot.fileKey) : undefined);
  const openedLog =
    updateLogFile !== undefined && (updatesByWebhook !== undefined || existsSync(updateLogFile))
      ? UpdateLog.open(updateLogFile, {
          warn: (text) => events.warn("telegram.update_log", text),
        })
      : undefined;
  const updateLog = openedLog?.log;
  /** Hands an update over, and marks it done in the log once handled. */
  const handOver = (log: UpdateLog, update: WebhookUpdate): boolean => {
    const handled = telegram.handleUpdate(update);
    if (handled === undefined) {
      return false;
    }
    void handled.then((ok) => {
      if (ok) {
        log.done(update.update_id);
      }
    });
    return true;
  };
  /** What a run before this one took and didn't handle: handed over first, in order. */
  const replayUpdates = (): void => {
    const undone = openedLog?.undone ?? [];
    if (updateLog === undefined || undone.length === 0) {
      return;
    }
    events.info("telegram.updates_replayed", "updates taken before the last stop are handled now", {
      count: undone.length,
    });
    for (const update of undone) {
      handOver(updateLog, update);
    }
  };
  if (updatesByWebhook !== undefined && updateLog !== undefined) {
    const log = updateLog;
    telegram.setUpdatesSource({ kind: "webhook", ...updatesByWebhook });
    httpRoutes.register(
      "core",
      telegramWebhookRoute({
        secret: updatesByWebhook.secret,
        take: (update) => {
          if (!telegram.polling) {
            return false;
          }
          if (log.holds(update.update_id)) {
            // Delivered again before it was handled: it is in hand already.
            return true;
          }
          try {
            log.take(update);
          } catch (error) {
            // Not written down, so not answered: Telegram delivers it again.
            events.warn("telegram.update_log_failed", "a delivery could not be written down", {
              error: (error as Error).message,
            });
            return false;
          }
          // Written down: answered even if not handed over now; the next start replays it.
          handOver(log, update);
          return true;
        },
        refused: (why) =>
          events.warn(
            "telegram.webhook_refused",
            why === "secret"
              ? "a request to the Telegram webhook without its secret was refused"
              : "a request to the Telegram webhook held no update",
            { why },
          ),
      }),
    );
  }
  /** The webhook subscription as Telegram has it (getWebhookInfo), for status and health. */
  const webhookState = async (): Promise<StatusResult["webhook"]> => {
    if (updatesByWebhook === undefined) {
      return undefined;
    }
    try {
      const info = parseWebhookInfo(
        await telegram.callApi("getWebhookInfo", {}),
        updatesByWebhook.url,
      );
      return info ?? { error: "Telegram's answer was not webhook info" };
    } catch (error) {
      return { error: (error as Error).message };
    }
  };
  /**
   * The envoy logins the owner runs from `/envoy` (docs/envoy.md#logging-in-from-the-bot), by id:
   * their account, and the dialogue's ears for their steps and their page's answer.
   */
  const envoyLogins = new Map<string, EnvoyLoginWatch & { account: string }>();
  /** The bot's secrets folder: secret links write there (and /telegram_login keeps its secret). */
  const secretsDir = deps.secretsDir ?? path.join(dataDir(), "secrets", bot.fileKey);
  const drops =
    apps === undefined || bot.apps === undefined
      ? undefined
      : new Drops({
          store: store.oneShotLinks,
          publicUrl: bot.apps.publicUrl,
          ...(bot.apps.links !== undefined && { config: bot.apps.links }),
          uploadsDir: deps.uploadsDir ?? path.join(dataDir(), "uploads", bot.fileKey),
          secretsDir,
          ownerId: bot.ownerId,
          // As an app whose access lists only this person would decide.
          mayUse: async (userId) =>
            (await (apps as AppsService).openerAccess(
              { users: [userId], dm: false, group: false, chats: [] },
              userId,
            )) !== undefined,
          sendLink: deliverLink,
          markEnded: markLinkEnded,
          sender: (userId) => {
            const known = (apps as AppsService).nameOf(userId);
            return {
              ...(known?.firstName !== undefined && { name: known.firstName }),
              ...(known?.username !== undefined && { username: known.username }),
              access: store.accessOf(userId, bot.ownerId),
            };
          },
          notify: (identity, event) => server.deliverToIdentity(event, identity),
          events: events.child("links"),
          now,
          // The envoy's login pages: Mini App pages, the owner's only; the answer goes on the
          // account's envoy link and nowhere else.
          checkInitData: (() => {
            const key = webAppKey(bot.token);
            return (raw: string, at: number) => checkInitData(raw, key, at);
          })(),
          envoyAnswer: (login, answer) => {
            const watch = envoyLogins.get(login);
            if (watch === undefined) {
              return false;
            }
            const sent = server.sendEnvoy(watch.account, {
              type: "envoy-login-answer",
              login,
              answer,
            });
            if (sent) {
              watch.answered();
            }
            return sent;
          },
        });
  if (drops !== undefined) {
    httpRoutes.register("core", drops.route());
  }
  // Inline mode (inline:): answers @bot queries from any chat, from the config alone.
  const inlineConfig = bot.inline;
  const inline =
    inlineConfig === undefined
      ? undefined
      : new InlineService({
          config: inlineConfig,
          ownerId: bot.ownerId,
          accessOf,
          botUsername: () => identity.username,
          answer: async (queryId, answer) => {
            await telegram.callApi("answerInlineQuery", {
              inline_query_id: queryId,
              results: answer.results,
              cache_time: answer.cacheTime,
              // Never served to someone else: results follow each person's access.
              is_personal: true,
              ...(answer.nextOffset !== undefined && { next_offset: answer.nextOffset }),
              ...(answer.button !== undefined && { button: answer.button }),
            });
          },
          apps: () =>
            apps === undefined
              ? undefined
              : {
                  launches: apps.launches,
                  launcherUrl: () => (apps as AppsService).launcherUrl(),
                  openable: async (userId) => {
                    const service = apps as AppsService;
                    const open: InlineApp[] = [];
                    for (const app of service.live()) {
                      if ((await service.openerAccess(app.spec.access, userId)) === undefined) {
                        continue;
                      }
                      const link = service.directLink(app);
                      open.push({
                        id: app.id,
                        title: app.title,
                        ...(link !== undefined && { link }),
                        anyone: app.spec.access === "any",
                      });
                    }
                    return open;
                  },
                },
          stickerSet: async (pack) => {
            const set = (await telegram.callApi("getStickerSet", {
              name: fullSetName(pack, identity.username),
            })) as { stickers?: { file_id?: unknown; emoji?: unknown }[] } | undefined;
            return (set?.stickers ?? []).flatMap((sticker) =>
              typeof sticker.file_id === "string"
                ? [
                    {
                      fileId: sticker.file_id,
                      ...(typeof sticker.emoji === "string" && { emoji: sticker.emoji }),
                    },
                  ]
                : [],
            );
          },
          // A `command` handler runs its code command: kind inline for each
          // query, kind inline-chosen for each posted result (feedback on).
          command: async (handler, query) => {
            const spec = commands().get(handler.command)?.code;
            if (spec === undefined) {
              throw new Error(`${handler.command} is not a command handled by code`);
            }
            return codeCommands.inline(handler.command, spec, {
              user: inlineUser(query.from),
              inline: {
                query: query.argument,
                offset: query.offset,
                ...(query.chatType !== undefined && { chatType: query.chatType }),
              },
            });
          },
          chosen: (handler, chosen) => {
            const spec = commands().get(handler.command)?.code;
            if (spec === undefined) {
              return;
            }
            // A posted result with buttons is a card: tied to this command and its
            // poster, and the run may edit it (tc.inline.editText / editMarkup).
            const card =
              chosen.inlineMessageId === undefined
                ? undefined
                : store.inlineCards.bind({
                    inlineMessageId: chosen.inlineMessageId,
                    command: handler.command,
                    poster: chosen.from.id,
                    result: chosen.result,
                  });
            void codeCommands
              .run(
                handler.command,
                spec,
                {
                  kind: "inline-chosen",
                  args: "",
                  user: inlineUser(chosen.from),
                  inline: {
                    query: chosen.argument,
                    result: chosen.result,
                    ...(chosen.inlineMessageId !== undefined && {
                      inlineMessageId: chosen.inlineMessageId,
                    }),
                  },
                },
                {
                  chatId: 0,
                  threadId: undefined,
                  userId: chosen.from.id,
                  replyToEphemeral: undefined,
                  // Only its own card, and only when the card is this command's.
                  ...(card !== undefined &&
                    card.command === handler.command &&
                    card.poster === chosen.from.id && {
                      card: {
                        inlineMessageId: card.inlineMessageId,
                        poster: card.poster,
                        ...(card.result !== undefined && { result: card.result }),
                      },
                    }),
                },
              )
              .then((outcome) => {
                if (!outcome.ok) {
                  events.info("inline.chosen_refused", "a posted result's run was refused", {
                    command: handler.command,
                    user_id: chosen.from.id,
                    reason: outcome.refused,
                  });
                }
              })
              .catch((error: unknown) =>
                events.warn("inline.chosen_failed", "a posted result's run failed", {
                  command: handler.command,
                  error: (error as Error).message,
                }),
              );
          },
          // discovery: triage: an attached session's plugin asks its small model, never the session.
          discover: (ask, timeoutMs) => server.inlineDiscover(ask, timeoutMs),
          events: events.child("inline"),
          now,
        });
  /** Who sent an inline query or posted a result, as a code command's invocation names them. */
  const inlineUser = (from: InlineSender): Invocation["user"] => {
    const name = [from.firstName, from.lastName].filter((part) => part !== undefined).join(" ");
    return {
      id: from.id,
      ...(name !== "" && { name }),
      ...(from.username !== undefined && { username: from.username }),
      access: accessOf(from.id),
    };
  };
  // Commands handled by code (#165): a process per call, scoped to its chat.
  // Topics by name for code commands: the owner's DM topics, forum topics in groups.
  const commandTopics = new CommandTopics({
    ownerId: bot.ownerId,
    dmTopics,
    describeGroup: async (chatId) => {
      const info = await telegram.describeGroup(chatId, identity.id);
      return {
        isForum: info.isForum,
        canCreate:
          info.status === "creator" ||
          (info.status === "administrator" && info.rights.includes("can_manage_topics")),
      };
    },
    seen: (chatId) => store.topics(chatId),
    create: async (chatId, name) => {
      const topic = (await telegram.callApi("createForumTopic", { chat_id: chatId, name })) as
        | { message_thread_id?: unknown }
        | undefined;
      if (typeof topic?.message_thread_id !== "number") {
        throw new Error("Telegram returned no topic");
      }
      return topic.message_thread_id;
    },
    remember: (chatId, threadId, name) => store.updateTopic(chatId, threadId, { name }, now()),
    log,
  });
  // Code commands' dialogs (docs/design/dialogs.md): an ending the
  // command did not ask for runs it once more (kind dialog-end).
  const dialogs = new Dialogs({
    store: store.dialogs,
    now,
    onEnd: (dialog, reason) => {
      const form = forms.forDialog(dialog.command);
      return form !== undefined
        ? void form.dialogEnded(dialog.id, reason)
        : runDialogEnd(dialog, reason);
    },
  });
  /** A form's rows as an inline keyboard: presses, links, Mini App pages and copies. */
  const formKeyboard = (rows: readonly FormMessageButton[][]): InlineKeyboard["inline_keyboard"] =>
    rows.map((row) =>
      row.map((button) =>
        button.url !== undefined
          ? { text: button.text, url: button.url }
          : button.webApp !== undefined
            ? { text: button.text, web_app: { url: button.webApp } }
            : button.copy !== undefined
              ? { text: button.text, copy_text: { text: button.copy } }
              : { text: button.text, callback_data: button.data ?? "" },
      ),
    );
  /** A built-in form's message: its HTML (or formatted text), and its buttons as callback data. */
  const formSend = async (
    chatId: number,
    threadId: number | undefined,
    message: FormMessage | { formatted: Formatted; rows?: undefined },
    forceReply?: { placeholder: string },
  ): Promise<number> => {
    const styled = "formatted" in message ? message : formatFor(message.html, "html");
    const thread = await dmThreads.resolve(chatId, threadId);
    const messageIds = await withEntities(
      styled.formatted.entities,
      (entities) =>
        telegram.send(chatId, styled.formatted.text, {
          threadId: thread,
          entities,
          ...(message.rows !== undefined && {
            replyMarkup: { inline_keyboard: formKeyboard(message.rows) },
          }),
          ...(forceReply !== undefined && { forceReply }),
        }),
      () => {},
    );
    recordSent({
      chatId,
      threadId: thread,
      messageIds,
      text: styled.formatted.text,
      by: "switchboard",
    });
    const last = messageIds.at(-1);
    if (last === undefined) {
      throw new Error("Telegram sent nothing");
    }
    return last;
  };
  // The built-in forms (src/switchboard/form-engine.ts): /spawn.
  const formPort: FormPort = {
    ownerId: bot.ownerId,
    send: (chatId, threadId, message) => formSend(chatId, threadId, message),
    edit: async (chatId, messageId, message) => {
      const styled = formatFor(message.html, "html");
      await withEntities(
        styled.formatted.entities,
        (entities) =>
          telegram.callApi("editMessageText", {
            chat_id: chatId,
            message_id: messageId,
            text: styled.formatted.text,
            ...(entities !== undefined && { entities }),
            reply_markup: { inline_keyboard: formKeyboard(message.rows ?? []) },
          }),
        () => {},
      );
    },
    removeButtons: (chatId, messageId) => telegram.removeButtons(chatId, messageId),
    sendsTo: (chatId, threadId) => dmThreads.resolve(chatId, threadId),
    // The prompt comes formatted (form-engine.ts promptText): its question is markdown.
    prompt: (chatId, threadId, text, placeholder) =>
      formSend(chatId, threadId, { formatted: text }, { placeholder }),
    delete: async (chatId, messageId) => {
      await telegram.callApi("deleteMessage", { chat_id: chatId, message_id: messageId });
    },
    dialog: (name, chatId, threadId, prompt, id) => {
      const open = id === undefined ? undefined : dialogs.byId(id);
      if (open !== undefined) {
        dialogs.prompt(open.id, prompt);
        dialogs.touch(open.id);
        return open.id;
      }
      return dialogs.start(
        name,
        { chatId, threadId, userId: bot.ownerId },
        { chatType: "private", user: {}, timeoutMs: FORM_PROMPT_MS, prompt },
      ).id;
    },
    endDialog: (id) => {
      dialogs.end(id);
    },
    log,
    restart: (reason, notice) => restartWithNotice({ kind: "owner" }, reason, notice),
  };
  // Every form's presses and dialogues go through here: /spawn's, and extensions' (sdk.forms).
  const forms = new FormRegistry();
  const spawnForms = new FormEngine(
    spawnForm({
      runners: (here) => server.spawnFormRunners(here),
      // The server is made later on: read when a form asks.
      get queries() {
        return server.spawnQueries;
      },
      spawn: (runner, spec) => server.spawnForOwnerOn(runner, spec),
      roles: () => server.spawnRoles(),
      get host() {
        return server.spawnHost;
      },
    }),
    formPort,
  );
  forms.add(spawnForms);
  const sessionForms = new FormEngine(
    sessionsForm({
      // The server is made later on: read when the dialogue asks.
      runners: () => server.spawnFormRunners(undefined).runners,
      get queries() {
        return server.spawnQueries;
      },
      control: (runner, control) => server.controlSessionOn(runner, control),
      topicUrl: (runner, name) => {
        const threadId = server.sessionTopicOn(runner, name);
        return threadId === undefined
          ? undefined
          : topicLink(bot.ownerId, threadId, identity.username);
      },
      get host() {
        return server.spawnHost;
      },
    }),
    formPort,
  );
  forms.add(sessionForms);
  const cleanForms = new FormEngine(
    cleanForm({
      // The server is made later on: read when the form asks.
      runners: () => server.spawnFormRunners(undefined).runners,
      get queries() {
        return server.spawnQueries;
      },
      control: (runner, control) => server.controlSessionOn(runner, control),
      get host() {
        return server.spawnHost;
      },
    }),
    formPort,
  );
  forms.add(cleanForms);
  // /grants: the per-user grants and denials (docs/design/model-tools.md#grants).
  const grantsForms = new FormEngine(
    grantsForm({
      store: store.permissionGrants,
      config: () => liveGrants,
      subjectText: (subject) => grantGate.subjectText(subject),
    }),
    formPort,
  );
  forms.add(grantsForms);
  // /plans: the bot's custody plans (docs/design/credential-custody.md#the-plans-dialogue).
  const plansForms = new FormEngine(
    plansForm({
      // The server is made later on: read when the dialogue asks.
      runners: () => server.spawnFormRunners(undefined).runners,
      get queries() {
        return server.spawnQueries;
      },
      botPlans: readBotPlans,
      setBotPlans: async (plans) => {
        await editBotPlans(configSection, bot, plans);
      },
      botsListing: async (plan) => (await botsListingPlan(plan)).map((entry) => entry.name),
      detachEverywhere: async (plan) => {
        const detached: string[] = [];
        const failed: string[] = [];
        for (const entry of await botsListingPlan(plan)) {
          const section = ENVIRONMENT_SECTIONS.find(([, env]) => env === entry.environment)?.[0];
          try {
            await editBotPlans(
              section,
              entry,
              (entry.custody?.plans ?? []).filter((name) => name !== plan),
            );
            detached.push(entry.name);
          } catch (error) {
            failed.push(`${entry.name}: ${(error as Error).message}`);
          }
        }
        return { detached, failed };
      },
      facts: (custodian, plan) => store.planFacts.get(custodian, plan),
      forgetFacts: (custodian, plan) => store.planFacts.forget(custodian, plan),
      now,
    }),
    formPort,
  );
  forms.add(plansForms);
  /**
   * The QR code of an envoy login, a photo of its own in the owner's private chat: sent once,
   * replaced in place as the token expires, deleted once the login moves on. Protected (no
   * forwarding or saving); its file is made in a private temporary folder and removed at once.
   * One change at a time.
   */
  let envoyQrMessage: number | undefined;
  let envoyQrQueue: Promise<unknown> = Promise.resolve();
  const envoyQrInTurn = (work: () => Promise<void>): Promise<void> => {
    const next = envoyQrQueue.then(work);
    envoyQrQueue = next.catch(() => undefined);
    return next;
  };
  const envoyQrCaption =
    "Scan this in Telegram on another device logged in to your account: Settings → Devices → Link Desktop Device.";
  const envoyQr = {
    show: (url: string, threadId: number | undefined) =>
      envoyQrInTurn(async () => {
        const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-qr-"));
        try {
          const file = path.join(dir, "login.png");
          await QRCode.toFile(file, url, { type: "png", width: 512, margin: 2 });
          if (envoyQrMessage === undefined) {
            const sent = (await telegram.callApiWithFiles("sendPhoto", {
              chat_id: bot.ownerId,
              ...(threadId !== undefined && { message_thread_id: threadId }),
              photo: { localFile: file },
              caption: envoyQrCaption,
              protect_content: true,
            })) as { message_id?: unknown };
            if (typeof sent.message_id === "number") {
              envoyQrMessage = sent.message_id;
            }
          } else {
            await telegram.callApiWithFiles("editMessageMedia", {
              chat_id: bot.ownerId,
              message_id: envoyQrMessage,
              media: { type: "photo", media: { localFile: file }, caption: envoyQrCaption },
            });
          }
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }),
    clear: () =>
      envoyQrInTurn(async () => {
        const messageId = envoyQrMessage;
        envoyQrMessage = undefined;
        if (messageId !== undefined) {
          await telegram
            .callApi("deleteMessage", { chat_id: bot.ownerId, message_id: messageId })
            .catch((error: unknown) =>
              log(`deleting the envoy's QR code failed: ${(error as Error).message}`),
            );
        }
      }),
  };
  /**
   * /envoy's setup walkthrough (docs/envoy.md#setting-it-up): the accounts envoy.yaml names (read
   * only), the bot's side written into its config as /plans writes its plan list, and the account
   * added by the envoy itself (its own file and folder), which this starts when none runs, and
   * restarts when it is another version (as a runner does).
   */
  const envoyClient = deps.envoy ?? {
    send: tracedEnvoySend(
      () => telemetry.tracer,
      envoyAsker(fileURLToPath(new URL("./envoy.mjs", import.meta.url))),
    ),
    running: envoyRunning,
    file: envoyPaths(homedir()).file,
  };
  let envoyRequestId = 1;
  /** The envoy started when none runs (or one of another version restarted); an error's text. */
  const startEnvoy = async (): Promise<string | undefined> => {
    try {
      await ensureEnvoy({
        send: envoyClient.send,
        running: envoyClient.running,
        version: build.version,
        err: (line) => log(`the envoy: ${line}`),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      });
      return undefined;
    } catch (error) {
      return `the envoy can't be started: ${(error as Error).message}`;
    }
  };
  const envoySetup: EnvoySetupDeps = {
    accounts: async () => {
      // The registry as the envoy holds it, with each entry's state and username, when it runs.
      if (await envoyClient.running().catch(() => false)) {
        try {
          const reply = await envoyClient.send({ id: envoyRequestId++, type: "status" }, false);
          if (reply.ok && reply.type === "status") {
            return reply.accounts.map((account) => ({
              name: account.name,
              apiId: account.apiId,
              bots: account.bots,
              state: account.state,
              ...(account.username !== undefined && { username: account.username }),
            }));
          }
        } catch (error) {
          log(`asking the envoy for its accounts: ${(error as Error).message}; reading the file`);
        }
      }
      let text: string;
      try {
        text = await readFile(envoyClient.file, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          log(`reading ${envoyClient.file}: ${(error as Error).message}`);
        }
        return [];
      }
      try {
        return [...parseEnvoyFile(text, envoyClient.file).accounts.values()].map((account) => ({
          name: account.name,
          apiId: account.apiId,
          bots: account.bots,
        }));
      } catch (error) {
        log(`reading ${envoyClient.file}: ${(error as Error).message}`);
        return [];
      }
    },
    recordBot: async (account) => {
      if (settingsEditor === undefined) {
        return "this bot has no section of its own in the config to write (a managed bot): name the account in its config by hand (envoy: { account })";
      }
      try {
        await telemetry.tracer.withSpan(
          "envoy setup bot",
          { attributes: { "teleclaude.envoy.setup.step": "bot" } },
          () =>
            settingsEditor.edit([
              { path: ["envoy", "account"], value: account, preferSettings: true },
            ]),
        );
        return undefined;
      } catch (error) {
        return (error as Error).message;
      }
    },
    removeAccount: async (account) => {
      const failed = await startEnvoy();
      if (failed !== undefined) {
        return failed;
      }
      try {
        const reply = await envoyClient.send(
          { id: envoyRequestId++, type: "account-remove", account, bot: bot.name },
          false,
        );
        if (!reply.ok) {
          return reply.error;
        }
        // Told on its link when it was up; written here too, in case it wasn't.
        if ((await readBotEnvoy()) === account && settingsEditor !== undefined) {
          await settingsEditor.edit([{ path: ["envoy"] }]);
        }
        log(`envoy account ${account}: removed by the owner from /envoy`);
        return undefined;
      } catch (error) {
        return (error as Error).message;
      }
    },
    addAccount: async (account, apiId) => {
      const failed = await startEnvoy();
      if (failed !== undefined) {
        return { error: failed };
      }
      try {
        const reply = await envoyClient.send(
          {
            id: envoyRequestId++,
            type: "account-add",
            account,
            bot: bot.name,
            ...(apiId !== undefined && { apiId }),
          },
          false,
        );
        if (!reply.ok) {
          return { error: reply.error };
        }
        return reply.type === "account-added"
          ? { created: reply.created, link: reply.link }
          : { error: "the envoy answered with something else than the account" };
      } catch (error) {
        return { error: (error as Error).message };
      }
    },
  };
  // /envoy: the Telegram account the bot uses through the envoy (docs/envoy.md).
  const envoyForms = new FormEngine(
    envoyForm({
      account: readBotEnvoy,
      // The server is made later on: read when the dialogue asks.
      link: (account) => server.envoyLink(account),
      send: (account, event) => server.sendEnvoy(account, event),
      ...(drops !== undefined && {
        pages: {
          mint: (spec) => drops.mintEnvoy(spec),
          end: (hash) => drops.endEnvoy(hash),
        },
      }),
      qr: envoyQr,
      watch: (login, account, watch) => {
        envoyLogins.set(login, { ...watch, account });
        return () => {
          envoyLogins.delete(login);
        };
      },
      ownerId: bot.ownerId,
      tracer: telemetry.tracer,
      now,
      setup: envoySetup,
      backfill: {
        running: () => envoyBackfills.running(),
        open: (threadId) => {
          void backfillForms
            .open({
              chatId: bot.ownerId,
              threadId,
              input: threadId === undefined ? {} : { threadId },
            })
            .catch((error: unknown) => log(`/backfill failed: ${(error as Error).message}`));
        },
      },
    }),
    formPort,
  );
  forms.add(envoyForms);
  // /telegram_login: Log In with Telegram for the apps' pages (docs/apps.md#log-in-with-telegram).
  const telegramLoginForms = new FormEngine(
    telegramLoginForm({
      testServer: bot.environment === "test",
      config: async () => {
        let section: AppsConfig | undefined;
        try {
          section = (await loadOwnBot()).apps;
        } catch (error) {
          log(`reading the bot's apps config: ${(error as Error).message}; the running config's`);
          section = reloader.current.apps;
        }
        return {
          ...(section?.publicUrl !== undefined && { publicUrl: section.publicUrl }),
          ...(section?.telegramLogin !== undefined && {
            clientSecretFile: section.telegramLogin.clientSecretFile,
          }),
        };
      },
      live: () => apps?.telegramLogin !== undefined,
      secretsDir,
      ...(drops !== undefined && {
        // A secret link of the bot's own, handed to a handler here: no session hears of it.
        secretLink: async (received) => {
          const made = await drops.mint(
            {
              kind: "secret",
              label: "Log In with Telegram: client secret",
              target: receivedName(),
              returnUrl: true,
            },
            undefined,
            received,
          );
          if (made.url === undefined) {
            throw new Error("the link came back without its URL");
          }
          return { url: made.url, expiresAt: made.expiresAt };
        },
      }),
      ...(settingsEditor !== undefined && {
        editSettings: (edits) => settingsEditor.edit(edits),
      }),
      reload: () => reloader.reload(),
      tell: async (html) => {
        await formSend(bot.ownerId, undefined, { html });
      },
      log: (line) => events.info("apps.telegram_login_setup", line),
      now,
    }),
    formPort,
  );
  forms.add(telegramLoginForms);
  // /backfill: the owner's backfill through the envoy, and the lazy backfill's setting.
  const backfillForms = new FormEngine(
    backfillForm({
      account: readBotEnvoy,
      secretary: () => liveSecretary !== undefined,
      // Telegram's own user picker: ids, names and usernames at no cost to the account.
      pickPeople: async (threadId, take) => {
        const picker: BackfillPicker = {
          kind: "backfill",
          requestId: 0,
          threadId,
          take,
          prompt: [],
        };
        const [requestId] = userRequests.open(bot.ownerId, [picker]);
        if (requestId === undefined) {
          throw new Error("no request id");
        }
        picker.requestId = requestId;
        backfillPickers.add(picker);
        try {
          picker.prompt = await sendWithKeyboard(
            bot.ownerId,
            `Pick the people whose private chats to backfill: up to ${PICK_AT_ONCE} at a time. For more, press ${CHOOSE_PEOPLE} in the /backfill form again.`,
            threadId,
            "switchboard",
            requestUsersKeyboard([
              requestUsersButton(requestId, {
                button: CHOOSE_PEOPLE,
                bots: false,
                quantity: PICK_AT_ONCE,
              }),
            ]),
          );
        } catch (error) {
          backfillPickers.delete(picker);
          userRequests.cancel([requestId]);
          throw error;
        }
      },
      closePickers: closeBackfillPickers,
      backfilled: (account) => {
        const read = new Map<number, number | null>();
        for (const chat of store.business.backfilledChats(account)) {
          read.set(chat, store.business.backfilledSince(account, chat) ?? null);
        }
        return read;
      },
      running: () => envoyBackfills.running(),
      ownRun: () => envoyBackfills.ownRun,
      start: (account, chats, since, threadId, transcribe) =>
        envoyBackfills.start(account, chats, { since, threadId, transcribe }),
      stop: () => envoyBackfills.stop(),
      transcriber: () =>
        envoyBackfills.canTranscribe
          ? undefined
          : "This bot has no transcriber: set transcribe: in its config (docs/transcription.md).",
      transcribing: () => envoyBackfills.transcribing,
      stopTranscribing: () => envoyBackfills.stopTranscribing(),
      whenEnded: (ended) => {
        backfillEnded.add(ended);
        return () => backfillEnded.delete(ended);
      },
      lazy: {
        configured: () => reloader.current.envoy?.lazyBackfill,
        stored: storedLazyBackfill,
        set: (value) => {
          store.settings.setLazyBackfill(formatLazyBackfill(value), now());
          log(`the lazy backfill set to ${formatLazyBackfill(value)} by the owner`);
        },
        waiting: () => envoyBackfills.waiting(),
      },
      followUps: () => extensions.importFollowUps(),
      now,
    }),
    formPort,
  );
  forms.add(backfillForms);
  // Telegram Business's "Manage bot": a chat's card (docs/secretary.md#manage-bot).
  const manageBotForms = new FormEngine(
    manageBotForm({
      card: (chatId) => secretary.chatCard(chatId),
      switches: (chat) => secretary.switchesOf(chat),
      setSwitch: (chatId, change) => {
        try {
          secretary.setChat(String(chatId), change);
          return undefined;
        } catch (error) {
          return (error as Error).message;
        }
      },
      setExcluded: (chat, excluded) => {
        try {
          secretary.setExcluded(chat, excluded);
          return undefined;
        } catch (error) {
          return (error as Error).message;
        }
      },
      backfillLocked: async () =>
        (await readBotEnvoy()) === undefined
          ? "A backfill reads through your own Telegram account, and this bot uses none yet: set it up with /envoy."
          : undefined,
      backfill: (person, threadId) => {
        void backfillForms
          .open({
            chatId: bot.ownerId,
            threadId,
            input: { ...(threadId !== undefined && { threadId }), picked: [person] },
          })
          .catch((error: unknown) => log(`/backfill failed: ${(error as Error).message}`));
      },
      compose: (chatId) => {
        const event = secretary.wakeEvent(chatId, MAX_HISTORY_MESSAGES);
        if (event === undefined) {
          return { refused: "the record holds nothing of this chat, or it is excluded" };
        }
        // Open before the role is told: its answer may come at once.
        secretaryDrafts.ask(chatId);
        if (!server.wakeSecretary({ ...event, draft: true })) {
          secretaryDrafts.cancel(chatId);
          return "no-holder";
        }
        events.info("secretary.compose", "the owner asked for a reply draft", { chat_id: chatId });
        return "sent";
      },
      now,
    }),
    formPort,
  );
  forms.add(manageBotForms);
  /**
   * A prompt that names its person (docs/design/dialogs.md): their name,
   * linked to them (text_mention, which needs no username), before the text,
   * so a `selective` ForceReply opens for them.
   */
  const withMention = (
    styled: { formatted: Formatted; fallback?: string },
    mention: { userId: number; name: string } | undefined,
  ): { formatted: Formatted; fallback?: string } => {
    if (mention === undefined) {
      return styled;
    }
    const prefix = `${mention.name}, `;
    return {
      ...styled,
      formatted: {
        text: `${prefix}${styled.formatted.text}`,
        entities: [
          {
            type: "text_mention",
            offset: 0,
            length: mention.name.length,
            user: { id: mention.userId },
          },
          ...styled.formatted.entities.map((entity) => ({
            ...entity,
            offset: entity.offset + prefix.length,
          })),
        ],
      },
    };
  };
  const codeCommands = new CodeCommands({
    dialogs,
    ownerId: bot.ownerId,
    stateRoot: deps.commandsDir ?? path.join(dataDir(), "commands", bot.fileKey),
    ...(deps.commandSdkPath !== undefined && { sdkPath: deps.commandSdkPath }),
    events: events.child("commands"),
    tracer: telemetry.tracer,
    now,
    // A program's lines (its calls, its answers) are bound as the bodies it is given are.
    uploadMaxBytes: () => bot.apps?.links?.uploadMaxBytes ?? DEFAULT_UPLOAD_MAX_BYTES,
    host: {
      restart: (command, reason, notice) =>
        restartWithNotice({ kind: "command", name: command }, reason, notice),
      reloadConfig: () => reloader.reload(),
      // A program's timers (docs/timers.md#timers-in-code), kept with the sessions'.
      timer: (setter, args) => server.codeTimer(setter, args),
      // The jobs that run a program, made by it at runtime (docs/jobs.md#jobs-made-at-runtime).
      jobs: (program, args) => programJobs(program, args),
      send: async (target, text, options) => {
        if (options.ephemeral === true && target.chatId < 0) {
          const sent = await sendStyled(target.chatId, text, target.threadId, target.by, options, {
            toUserId: target.userId,
            replyToEphemeral: target.replyToEphemeral,
          });
          return {
            messages: sent.messageIds,
            ...(sent.ephemeralIds !== undefined && { ephemeral: sent.ephemeralIds }),
            ...(sent.fallback !== undefined && { note: sent.fallback }),
          };
        }
        const styled = withMention(formatFor(text, options.format), options.mention);
        const threadId = await dmThreads.resolve(target.chatId, target.threadId);
        const messageIds = await withButtons(
          target.chatId,
          options,
          false,
          (keyboard) =>
            withEntities(
              styled.formatted.entities,
              (entities) =>
                telegram.send(target.chatId, styled.formatted.text, {
                  threadId,
                  replyMarkup: keyboard,
                  // A prompt (docs/design/dialogs.md): never with buttons, refused earlier.
                  forceReply: options.forceReply,
                  entities,
                  silent: options.silent,
                  replyTo: options.replyTo,
                }),
              () => {},
            ),
          threadId,
          target.userId,
        );
        recordSent({
          chatId: target.chatId,
          threadId,
          messageIds,
          text: styled.formatted.text,
          by: target.by,
        });
        return {
          messages: messageIds,
          ...(styled.fallback !== undefined && { note: styled.fallback }),
        };
      },
      edit: async (target, messageId, options) => {
        // A timer run's buttons (docs/commands.md#timers) go only under its
        // command's own message, and stay the person's whose run sent it.
        let starter: number | undefined;
        if (options.inheritFrom !== undefined && options.buttons !== undefined) {
          starter = store.codeButtonsStarter(target.chatId, messageId, options.inheritFrom);
          if (starter === undefined) {
            throw new Error(
              `#${messageId} has no buttons a run of /${options.inheritFrom} sent: a timer run puts buttons only under its command's own messages, for the person whose run sent them`,
            );
          }
        }
        return (
          await editOwn(target.chatId, {
            messageId,
            ...(options.text !== undefined && { text: options.text }),
            ...(options.format !== undefined && { format: options.format }),
            ...(options.buttons !== undefined && { buttons: options.buttons }),
            ...(options.removeButtons === true && { removeButtons: true }),
            ...(starter !== undefined && { starter }),
          })
        ).summary;
      },
      react: (target, messageId, emoji) => setReaction(target.chatId, messageId, emoji, false),
      media: async (target, files, options) => {
        const captioned =
          options.caption === undefined ? undefined : formatFor(options.caption, options.format);
        const request = {
          id: 0,
          type: "send-media" as const,
          sessionId: "",
          chatId: target.chatId,
          ...(target.threadId !== undefined && { threadId: target.threadId }),
          files: files as OutgoingFile[],
          ...(captioned !== undefined && { caption: captioned.formatted.text }),
          ...(options.silent === true && { silent: true }),
          ...(options.buttons !== undefined && { buttons: options.buttons }),
          ...(options.replyTo !== undefined && { replyTo: options.replyTo }),
        };
        const messageIds = await withButtons(
          target.chatId,
          request,
          false,
          (keyboard) =>
            withEntities(
              captioned?.formatted.entities ?? [],
              (entities) => sendMedia(telegram, request, undefined, keyboard, entities),
              () => {},
            ),
          target.threadId,
          target.userId,
        );
        recordSent({
          chatId: target.chatId,
          threadId: target.threadId,
          messageIds,
          text: `[${files.length === 1 ? "file" : `${files.length} files`}]${captioned === undefined ? "" : ` ${captioned.formatted.text}`}`,
          by: target.by,
        });
        return { messages: messageIds };
      },
      delete: async (target, messageIds) =>
        (await deleteOwn(target.chatId, { messageIds })).summary,
      history: async (target, last) =>
        store.history({
          chatId: target.chatId,
          ...(target.threadId !== undefined && { threadId: target.threadId }),
          range: { kind: "last", count: last },
          limit: last,
        }).messages,
      notifySession: (event) => {
        if (server.attachedLabel === undefined) {
          return false;
        }
        server.notifyAttached(event);
        return true;
      },
      attachedSession: () => server.attachedSessionId,
      sendAnswer: async (target, text) => {
        await sendText(target.chatId, text, target.threadId, target.by);
      },
      stickers: (action, actor) => stickers.run(parseStickersAction(action), actor),
      // Inline cards (docs/inline.md#interactive-cards): edits go by the inline
      // message id alone, which needs no membership of the chat it is in.
      inlineCards: {
        mint: (meaning) => store.inlineCards.mint(meaning),
        edit: async (inlineMessageId, edit) => {
          try {
            if (edit.text !== undefined) {
              await telegram.callApi("editMessageText", {
                inline_message_id: inlineMessageId,
                text: edit.text.text,
                ...(edit.text.entities.length > 0 && { entities: edit.text.entities }),
                ...(edit.markup !== undefined && { reply_markup: edit.markup }),
              });
            } else {
              await telegram.callApi("editMessageReplyMarkup", {
                inline_message_id: inlineMessageId,
                reply_markup: edit.markup ?? { inline_keyboard: [] },
              });
            }
          } catch (error) {
            // Telegram refuses an edit that changes nothing; that is no failure.
            if (!/message is not modified/i.test((error as Error).message)) {
              throw error;
            }
          }
          store.inlineCards.touch(inlineMessageId);
        },
      },
      stash: {
        add: (command, file, as) => stickers.stash(command, { path: file }, as),
        drop: (command, id) => stickers.unstash(command, id),
        list: (command) => stickers.stashed(command),
        file: (command, id) => stickers.stashedFile(command, id),
      },
      topic: (chatId, name, mayCreate) => commandTopics.choose(chatId, name, mayCreate),
      chatAction: (target, action, ms) => {
        if (action === undefined) {
          typing.stop(target.chatId, target.threadId);
        } else {
          typing.start(target.chatId, target.threadId, action, ms);
        }
      },
    },
  });

  /** Runs a command handled by code for a message (or tells the person why not). */
  const runCodeCommand = async (message: TgMessage, name: string, args: string): Promise<void> => {
    const spec = commands().get(name)?.code;
    if (spec === undefined || message.from === undefined) {
      await answerIn(message, `/${name} is not available now.`);
      return;
    }
    const threadId = threadOf(message);
    const reply = message.reply_to_message?.message_id;
    // The command itself restarts the idle clock of its (newest) dialog with the person here.
    const newest = dialogs.newestOf(name, {
      chatId: message.chat.id,
      threadId,
      userId: message.from.id,
    });
    const open = newest === undefined ? undefined : dialogs.touch(newest.id);
    const outcome = await codeCommands.run(
      name,
      spec,
      {
        kind: "command",
        args,
        chat: {
          id: message.chat.id,
          type: message.chat.type,
          ...(message.chat.title !== undefined && { title: message.chat.title }),
        },
        ...(threadId !== undefined && { thread: threadId }),
        ...(message.message_id > 0 && { message: message.message_id }),
        ...(message.ephemeral_message_id !== undefined && {
          ephemeral: message.ephemeral_message_id,
        }),
        user: {
          id: message.from.id,
          ...nameOf(message.from),
          ...(message.from.username !== undefined && { username: message.from.username }),
          access: accessOf(message.from.id),
        },
        ...(reply !== undefined && reply !== threadId && { replyTo: reply }),
        ...(open !== undefined && { dialog: dialogView(open) }),
      },
      {
        chatId: message.chat.id,
        threadId,
        userId: message.from.id,
        replyToEphemeral: message.ephemeral_message_id,
        ...(open !== undefined && { dialog: open.id }),
      },
    );
    if (!outcome.ok) {
      await answerIn(message, outcome.refused);
    } else if (outcome.error !== undefined && outcome.calls === 0) {
      await answerIn(message, `/${name} failed. The bot's owner can find why in the logs.`);
    }
  };

  /**
   * A dialog's runs (its messages and its end run) go one at a time, in
   * order, per chat, topic and person: a quick double answer is handled in turn.
   */
  const dialogTurns = new Map<string, Promise<void>>();
  const inTurn = (key: DialogKey, work: () => Promise<void>): void => {
    const id = `${key.chatId} ${key.threadId ?? 0} ${key.userId}`;
    const turn = (dialogTurns.get(id) ?? Promise.resolve())
      .then(work)
      .catch((error: unknown) => log(`a dialogue's run failed: ${(error as Error).message}`))
      .finally(() => {
        if (dialogTurns.get(id) === turn) {
          dialogTurns.delete(id);
        }
      });
    dialogTurns.set(id, turn);
  };

  /**
   * The switchboard is back after a restart a code command asked for: the
   * command runs again (kind restarted) with its data. False when it is no
   * longer a code command.
   */
  const runRestarted = async (
    command: string,
    restarted: {
      data?: unknown;
      version: string;
      reason: string;
      chatId: number;
      threadId?: number;
      messageId?: number;
    },
  ): Promise<boolean> => {
    const spec = commands().get(command)?.code;
    if (spec === undefined) {
      return false;
    }
    const outcome = await codeCommands.run(
      command,
      spec,
      {
        kind: "restarted",
        args: "",
        chat: { id: restarted.chatId, type: restarted.chatId > 0 ? "private" : "supergroup" },
        ...(restarted.threadId !== undefined && { thread: restarted.threadId }),
        user: { id: bot.ownerId, access: "owner" },
        restarted: {
          ...(restarted.data !== undefined && { data: restarted.data }),
          version: restarted.version,
          reason: restarted.reason,
          ...(restarted.messageId !== undefined && { message: restarted.messageId }),
        },
      },
      {
        chatId: restarted.chatId,
        threadId: restarted.threadId,
        userId: bot.ownerId,
        replyToEphemeral: undefined,
      },
      { system: true },
    );
    if (!outcome.ok) {
      throw new Error(`the restarted run of /${command} was refused: ${outcome.refused}`);
    }
    return true;
  };

  /** A dialog ended without the command asking: its end run, to tidy up. */
  const runDialogEnd = (dialog: Dialog, reason: DialogEndReason): void => {
    events.info("commands.dialog_ended", `a dialogue of /${dialog.command} ended`, {
      command: dialog.command,
      chat_id: dialog.chatId,
      reason,
    });
    const spec = commands().get(dialog.command)?.code;
    if (spec === undefined) {
      log(`a dialogue of /${dialog.command}, no longer a code command, ended (${reason})`);
      return;
    }
    inTurn(dialog, async () => {
      const outcome = await codeCommands.run(
        dialog.command,
        spec,
        {
          kind: "dialog-end",
          args: "",
          chat: { id: dialog.chatId, type: dialog.chatType },
          ...(dialog.threadId !== undefined && { thread: dialog.threadId }),
          user: {
            id: dialog.userId,
            ...dialog.user,
            access: accessOf(dialog.userId),
          },
          dialog: dialogView(dialog, reason),
        },
        {
          chatId: dialog.chatId,
          threadId: dialog.threadId,
          userId: dialog.userId,
          replyToEphemeral: undefined,
          dialog: dialog.id,
        },
        { system: true },
      );
      if (!outcome.ok) {
        log(`the end run of a /${dialog.command} dialogue was refused: ${outcome.refused}`);
      }
    });
  };

  /**
   * The person's text, as a dialog's `dialog-message` run (in turn, after its
   * earlier runs). `edited`: an edit of a message the dialog took.
   */
  const runDialogMessage = (
    message: TgMessage,
    open: Dialog,
    spec: CodeCommandSpec,
    edited: boolean,
  ): void => {
    const from = message.from;
    if (from === undefined) {
      return;
    }
    const threadId = threadOf(message);
    const touched = dialogs.touch(open.id) ?? open;
    const reply = message.reply_to_message?.message_id;
    inTurn(open, async () => {
      // The dialog may have changed (or ended) while an earlier message ran.
      const current = dialogs.byId(open.id) ?? touched;
      const outcome = await codeCommands.run(
        open.command,
        spec,
        {
          kind: "dialog-message",
          args: "",
          chat: {
            id: message.chat.id,
            type: message.chat.type,
            ...(message.chat.title !== undefined && { title: message.chat.title }),
          },
          ...(threadId !== undefined && { thread: threadId }),
          message: message.message_id,
          user: {
            id: from.id,
            ...nameOf(from),
            ...(from.username !== undefined && { username: from.username }),
            access: accessOf(from.id),
          },
          ...(reply !== undefined && reply !== threadId && { replyTo: reply }),
          text: message.text ?? "",
          ...(edited && { edited: true as const }),
          dialog: dialogView(current),
        },
        {
          chatId: message.chat.id,
          threadId,
          userId: from.id,
          replyToEphemeral: undefined,
          dialog: open.id,
        },
      );
      if (!outcome.ok) {
        await answerIn(message, outcome.refused);
      } else if (outcome.error !== undefined && outcome.calls === 0) {
        await answerIn(
          message,
          `/${open.command} failed. The bot's owner can find why in the logs.`,
        );
      }
    });
  };

  /**
   * The command of an open dialog, when the person may still run it
   * (the chat's rules, then its access; a command open to anyone takes
   * anyone where it may be used); else the dialog ends (refused).
   */
  const dialogSpec = (
    open: Dialog,
    message: TgMessage,
    userId: number,
  ): CodeCommandSpec | undefined => {
    const spec = commands().get(open.command)?.code;
    if (
      spec === undefined ||
      !(allowedIn(message.chat.type, userId) || openToAnyone(open.command, message.chat.type)) ||
      !codeCommands.allows(spec, userId)
    ) {
      dialogs.close(open.id, "refused");
      return undefined;
    }
    return spec;
  };

  /**
   * A message an open dialog takes (docs/design/dialogs.md): the
   * person's plain text, or their `/cancel`, in the chat and topic of their
   * dialog: the one whose prompt it replies to, else the newest. True
   * when it took the message: stored and handed to the command, never routed.
   * A person no longer allowed to run the command ends it (reason refused),
   * and the message goes where it would have gone.
   */
  const takeByDialog = (message: TgMessage): boolean => {
    const from = message.from;
    if (
      from === undefined ||
      from.is_bot === true ||
      message.chat.type === "channel" ||
      message.text === undefined ||
      message.forward_origin !== undefined ||
      message.message_id <= 0
    ) {
      return false;
    }
    const key: DialogKey = {
      chatId: message.chat.id,
      threadId: threadOf(message),
      userId: from.id,
    };
    const open = dialogs.forMessage(key, message.reply_to_message?.message_id);
    if (open === undefined) {
      return false;
    }
    const command = addressedCommand(message, identity);
    const startsWithCommand = message.entities?.some(
      (entity) => entity.offset === 0 && entity.type === "bot_command",
    );
    if (startsWithCommand === true && command?.name !== "cancel") {
      // Commands go where they go today.
      return false;
    }
    const form = forms.forDialog(open.command);
    if (form !== undefined) {
      // A form's typed answer: the owner's only, in their private chat.
      if (from.id !== bot.ownerId) {
        dialogs.close(open.id, "refused");
        return false;
      }
      if (command?.name !== "cancel" && form.awaitingSecret()) {
        // A secret (a login's one-time code): out of the chat at once, never stored or routed.
        void telegram
          .callApi("deleteMessage", { chat_id: message.chat.id, message_id: message.message_id })
          .catch((error: unknown) =>
            log(`deleting a secret answer failed: ${(error as Error).message}`),
          );
        telemetry.routed("dialog");
        dialogs.taken(open.id, message.message_id);
        void form.answer(message.text ?? "");
        return true;
      }
      store.record(
        message,
        { action: "dialog", command: form.name },
        undefined,
        hashtagsOf(message),
      );
      telemetry.routed("dialog");
      if (command?.name === "cancel") {
        dialogs.close(open.id, "cancelled");
        return true;
      }
      dialogs.taken(open.id, message.message_id);
      void form.answer(message.text ?? "");
      return true;
    }
    const spec = dialogSpec(open, message, from.id);
    if (spec === undefined) {
      return false;
    }
    store.record(
      message,
      { action: "dialog", command: open.command },
      undefined,
      hashtagsOf(message),
    );
    telemetry.routed("dialog");
    if (command?.name === "cancel") {
      dialogs.close(open.id, "cancelled");
      return true;
    }
    dialogs.taken(open.id, message.message_id);
    runDialogMessage(message, open, spec, false);
    return true;
  };

  /**
   * An edited message: an edit of one an open dialog took goes to it
   * (a `dialog-message` run with `edited`), by the same person; other edits are not
   * acted on, as before.
   */
  const onEdited = async (message: TgMessage): Promise<void> => {
    const from = message.from;
    const text = message.text ?? message.caption;
    if (from === undefined || text === undefined || message.message_id <= 0) {
      return;
    }
    const open = dialogs.takenBy(message.chat.id, message.message_id);
    if (open !== undefined) {
      if (
        message.text === undefined ||
        open.userId !== from.id ||
        forms.forDialog(open.command) !== undefined
      ) {
        // A form takes no edits: its answer was taken when it came.
        return;
      }
      const spec = dialogSpec(open, message, from.id);
      if (spec === undefined) {
        return;
      }
      store.recordDialogEdit(message.chat.id, message.message_id, message.text);
      runDialogMessage(message, open, spec, true);
      return;
    }
    // Any other kept message: its new text is stored (#214), and passed on by `deliver-edits`.
    const editedAt = (message.edit_date ?? Math.floor(now() / 1000)) * 1000;
    const previous = store.recordReceivedEdit(
      message.chat.id,
      message.message_id,
      text,
      `user:${from.id}`,
      editedAt,
    );
    // A screened message is screened again (a clean message edited into a link is a known
    // trick): the mark follows the latest version, and a held one's edit is not passed on.
    if (
      previous !== undefined &&
      extensions.screening &&
      store.screenMark(message.chat.id, message.message_id) !== undefined
    ) {
      const access = store.access(bot.ownerId);
      const screened = screenMessage(
        message,
        observedMessage(message, "other", threadOf(message)),
        {
          edited: true,
          // Its edit goes where the message went, if it went to a session.
          ...(server.handedTo(message.chat.id, message.message_id) !== undefined && {
            handOver: "addressed" as const,
          }),
          stranger:
            from.is_bot !== true &&
            from.id !== bot.ownerId &&
            !access.dmUsers.has(from.id) &&
            !access.groupUsers.has(from.id),
          access:
            from.is_bot === true
              ? store.isPeer(from.id)
              : from.id === bot.ownerId ||
                access.dmUsers.has(from.id) ||
                access.groupUsers.has(from.id),
        },
      );
      store.setScreenMark(message.chat.id, message.message_id, markOf(screened));
      if (screened?.hold === true || screened?.drop === true) {
        events.info("screen.edit_held", "an edit marked spam is not passed on", {
          chat_id: message.chat.id,
          message_id: message.message_id,
        });
        return;
      }
    }
    const key = `${message.chat.id}:${message.message_id}`;
    editedMessages.delete(key);
    editedMessages.set(key, message);
    while (editedMessages.size > MAX_EDITS_WAITING) {
      const oldest = editedMessages.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      editedMessages.delete(oldest);
    }
    const outcome = await edits.onEdit({
      chatId: message.chat.id,
      messageId: message.message_id,
      sentAt: message.date * 1000,
      fromId: from.id,
      forwarded: message.forward_origin !== undefined,
      text,
      previous,
    });
    if (outcome !== "debounced") {
      // Stored only, or handed to its holder already.
      editedMessages.delete(key);
    }
    events.debug("message.edited", "a message was edited", {
      chat_id: message.chat.id,
      outcome,
    });
  };

  /** The latest edited version of each message whose edit may still be passed on. */
  const editedMessages = new Map<string, TgMessage>();
  /** The message as it is now, built as for its delivery (without the original's lateness). */
  const editPayload = async (chatId: number, messageId: number, text: string) => {
    const key = `${chatId}:${messageId}`;
    const edited = editedMessages.get(key);
    editedMessages.delete(key);
    if (edited === undefined || edited.chat.type === "channel") {
      return undefined;
    }
    const { age: _age, ...payload } = await incoming(edited, text, {});
    return payload;
  };
  const edits = new EditRelay({
    config: () => bot.deliverEdits,
    allowed: isAllowed,
    queuedBy: (chatId, messageId) => queueMarks.holderOf(chatId, messageId),
    handedTo: (chatId, messageId) => server.handedTo(chatId, messageId),
    replaceQueued: async (holder, edit) => {
      const message = await editPayload(edit.chatId, edit.messageId, edit.text);
      return (
        message !== undefined &&
        server.deliverEdit({ holder }, { type: "message-edit", message, queued: true })
      );
    },
    deliver: async (sessionId, edit, previous, model) => {
      const message = await editPayload(edit.chatId, edit.messageId, edit.text);
      return (
        message !== undefined &&
        server.deliverEdit({ sessionId }, { type: "message-edit", message, previous, model })
      );
    },
    now,
    setTimer: (ms, run) => {
      const timer = setTimeout(run, ms);
      timer.unref?.();
      return { cancel: () => clearTimeout(timer) };
    },
    log,
  });

  // Webhooks (webhooks:): GitHub's deliveries for the watches with source: webhook, and the apps.
  const webhooks =
    bot.webhooks === undefined
      ? undefined
      : new WebhookServer({
          config: bot.webhooks,
          events: events.child("webhook"),
          endpoint: (sub) => extensions.endpoint(sub),
          routes: httpRoutes,
          ...(apps !== undefined && {
            appHolds: (sub: string) =>
              (apps as AppsService).live().some((app) => sub.startsWith(app.mount)),
          }),
          ...(appsHttp !== undefined && {
            apps: (req, res, sub) => appsHttp.handle(req, res, sub),
            upgrade: (req, socket, head, sub) => appsHttp.upgrade(req, socket, head, sub),
          }),
          now,
        });
  const welcome = new WelcomeService({
    config: () => bot.welcome,
    ownerId: bot.ownerId,
    access: () => store.access(bot.ownerId),
    membership: (chatId) => store.admin.membership(chatId),
    store: store.welcome,
    wasMemberBefore: (chatId, userId, before) =>
      store.admin.wasMemberBefore(chatId, userId, before),
    post: postWelcome,
    deleteMessage: async (chatId, messageId) => {
      await telegram.callApi("deleteMessage", { chat_id: chatId, message_id: messageId });
    },
    toHelpers: (event) => {
      if (!server.isAttached) {
        return false;
      }
      server.notifyAttached(event);
      return true;
    },
    log,
    now,
  });
  welcome.start();

  // The guard (guard:): answers join requests where the group made the bot its
  // guard, or where it may approve them as an administrator.
  const guard = new GuardService({
    config: () => bot.guard,
    ownerId: bot.ownerId,
    access: () => store.access(bot.ownerId),
    membership: (chatId) => store.admin.membership(chatId),
    store: store.guard,
    wasMemberBefore: (chatId, userId, before) =>
      store.admin.wasMemberBefore(chatId, userId, before),
    answerQuery: async (queryId, result) => {
      await telegram.callApi("answerChatJoinRequestQuery", { query_id: queryId, result });
    },
    approve: async (chatId, userId) => {
      await telegram.callApi("approveChatJoinRequest", { chat_id: chatId, user_id: userId });
    },
    decline: async (chatId, userId) => {
      await telegram.callApi("declineChatJoinRequest", { chat_id: chatId, user_id: userId });
    },
    toHelpers: (event) => {
      if (!server.isAttached) {
        return false;
      }
      server.notifyAttached(event);
      return true;
    },
    notifySession: (notice) => {
      server.notifyAttached({
        type: "join-request",
        chatId: notice.chatId,
        ...(notice.title !== undefined && { title: notice.title }),
        user: { ...notice.user, access: accessOf(notice.user.id) },
        ...(notice.bio !== undefined && { bio: notice.bio }),
        ...(notice.inviteLink !== undefined && { inviteLink: notice.inviteLink }),
        guard: notice.guard,
      });
    },
    tellOwner: async (text, keyboard, queued, sound) => {
      const threadId = await dmThreads.resolve(bot.ownerId, undefined);
      const messageIds = await telegram.send(bot.ownerId, text, {
        ...(keyboard !== undefined && { replyMarkup: keyboard }),
        threadId,
        silent: !sound && noticeSilent(queued ? "join-queued" : "join-decided", bot.quietNotices),
      });
      recordSent({ chatId: bot.ownerId, threadId, messageIds, text, by: "switchboard" });
      const [id] = messageIds;
      if (id === undefined) {
        throw new Error("Telegram returned no message for the notice");
      }
      return id;
    },
    editOwnerMessage: async (messageId, text, keyboard) => {
      await telegram.callApi("editMessageText", {
        chat_id: bot.ownerId,
        message_id: messageId,
        text,
        ...(keyboard !== undefined && { reply_markup: keyboard }),
      });
    },
    answerPress: async (pressId, text) => {
      try {
        await telegram.answerCallback(pressId, text);
      } catch (error) {
        log(`answering a join request press failed: ${(error as Error).message}`);
      }
    },
    events: events.child("guard"),
    now,
  });

  // Bots this bot manages (Bot Management Mode); their tokens go to managed-bots.yaml.
  const configFile = deps.configFile ?? defaultConfigPath();
  const managed: ManagedBotsDeps = {
    store,
    ownerId: bot.ownerId,
    manager: {
      name: bot.name,
      environment: bot.environment,
      username: identity.username,
      canManageBots: async () => (await telegram.describeBot()).canManageBots,
    },
    callApi: (method, params) => telegram.callApi(method, params),
    callAs:
      deps.callAs ?? ((token, method, params) => callApiAs(token, bot.environment, method, params)),
    askOwner: (action) => admin.request(undefined, action, sessionBy()),
    sendLink: async (text, button, url) => {
      // A session's request: in its own topic of the owner's DM.
      const threadId = await server.ownerTopicFor(server.requesterSessionId);
      await sendText(bot.ownerId, text, threadId, "switchboard", {
        buttons: [[{ text: button, url }]],
      });
    },
    tellOwner: async (text) => {
      await sendText(bot.ownerId, text, undefined, "switchboard", {
        silent: noticeSilent("managed-bot", bot.quietNotices),
      });
    },
    notify: (event) => server.notifyAttached(event),
    configFile,
    managedFile: managedBotsPath(configFile),
    restartBot:
      deps.restartBot ??
      (async (name) => {
        const environment = name.startsWith("test:") ? "test" : "production";
        const configName = name.replace(/^test:/, "");
        await restartSwitchboard(botPaths(botFileKey(environment, configName)), {
          sessionId: `manager ${bot.name}`,
          reason: "its token was replaced",
        });
      }),
    log,
  };

  // A sandbox's requests that need the owner (docs/design/sandboxes.md).
  const ownerRequests = new OwnerRequests({
    telegram,
    ownerId: bot.ownerId,
    log,
    ownerThread: (sessionId) => server.ownerTopicFor(sessionId),
  });

  const permissions = new PermissionRelay({
    // A sandbox's prompts show waiting in its creator's DM, too.
    terminal: (sessionId) => server.sandboxTerminal(sessionId),
    // In the session's own topic of the owner's DM (a subagent's, its parent's).
    ownerThread: (sessionId) => server.ownerTopicFor(sessionId),
    telegram,
    ownerId: bot.ownerId,
    enabled: bot.permissionRelay,
    timeoutMs: bot.permissionRelayTimeoutMs,
    log,
    events: events.child("permission"),
    metrics: {
      asked: () => telemetry.permissionAsked(),
      resolved: (outcome, seconds) => telemetry.permissionResolved(outcome, seconds),
    },
  });

  // Per-user grants of model tools (docs/design/model-tools.md#permission-per-user-grants).
  const grantGate = new GrantGate({
    telegram,
    ownerId: bot.ownerId,
    store: store.permissionGrants,
    config: () => liveGrants,
    person: (userId) => {
      const known = store.senderById(userId);
      return known === undefined
        ? undefined
        : {
            ...(known.name !== undefined && { name: known.name }),
            ...(known.username !== undefined && { username: known.username }),
          };
    },
    log,
    // Its prompts and their verdicts are the switchboard's messages in the owner's history.
    recordSent: (sent) => recordSent({ chatId: bot.ownerId, ...sent, by: "switchboard" }),
    recordEdit: (messageId, text) => {
      const own = store.ownMessage(bot.ownerId, { messageId });
      if (own !== undefined) {
        store.recordEdit(own, text, "switchboard");
      }
    },
    events: events.child("grants"),
  });
  /**
   * An extension's permission check (sdk.permissions.check): whom the call is
   * for comes from the switchboard's own records, the session's work or the
   * app's signed-in person, never from the extension's or the caller's word.
   */
  const checkGrant = async (
    _extension: string,
    request: PermissionCheck,
  ): Promise<PermissionVerdict> => {
    const base = {
      capability: request.capability,
      ask: request.ask,
      ...(request.timeoutMs !== undefined && { timeoutMs: request.timeoutMs }),
    };
    if ("session" in request.attribution) {
      const caller = server.grantCallerOf(request.attribution.session.identity);
      if (caller === undefined) {
        return {
          outcome: "denied",
          reason: "unattributed",
          text: "the calling session is not attached to the bot: nobody to attribute the call to",
          for: "nobody known",
        };
      }
      if (caller.unattributed !== undefined) {
        return {
          outcome: "denied",
          reason: "unattributed",
          text: caller.unattributed,
          for: "nobody known",
        };
      }
      const threadId = await server.ownerTopicFor(caller.sessionId);
      const verdict = await grantGate.check({
        ...base,
        attribution: caller.attribution,
        ...(caller.role !== undefined && { role: caller.role }),
        ...(caller.sandbox !== undefined && { sandbox: caller.sandbox }),
        ...(caller.sandboxCreator !== undefined && { sandboxCreator: caller.sandboxCreator }),
        source: { kind: "session", name: caller.name, roles: caller.roles },
        ...(threadId !== undefined && { threadId }),
      });
      return {
        ...verdict,
        call: {
          attribution: caller.attribution,
          ...(caller.role !== undefined && { role: caller.role }),
          trigger: caller.trigger,
        },
      };
    }
    const call = request.attribution.app;
    const userId = call.person?.userId;
    if (typeof userId !== "number" || !Number.isSafeInteger(userId)) {
      return {
        outcome: "denied",
        reason: "unattributed",
        text: "no person is signed in to the app: nobody to attribute the call to",
        for: "nobody known",
      };
    }
    // An app's prompt goes to the owner's active topic.
    const attribution = server.personWork(userId);
    const verdict = await grantGate.check({
      ...base,
      attribution,
      source: { kind: "app", id: call.app.id, title: call.app.title },
    });
    return {
      ...verdict,
      call: { attribution, trigger: { kind: "app", id: call.app.id, user: userId } },
    };
  };

  const prune = (): void => {
    const now = Date.now();
    const removed = store.pruneBefore(now - bot.retentionMs, {
      now,
      pinnedBefore: bot.pinnedRetentionMs === undefined ? undefined : now - bot.pinnedRetentionMs,
    });
    telemetry.pruned(removed);
    if (removed > 0) {
      events.info("store.pruned", "deleted messages past the retention period", { count: removed });
    }
    // Secretary mode's chats: their own retention, else the bot's.
    const business = store.business.pruneBefore(
      now - (liveSecretary?.retentionMs ?? bot.retentionMs),
    );
    if (business > 0) {
      events.info("store.business-pruned", "deleted business messages past their retention", {
        count: business,
      });
    }
    if (bot.usageRetentionMs !== undefined) {
      const rollups = store.usage.pruneBefore(now - bot.usageRetentionMs);
      if (rollups > 0) {
        events.info("store.usage-pruned", "deleted token roll-ups past their retention", {
          count: rollups,
        });
      }
      const images = store.imageUsage.pruneBefore(now - bot.usageRetentionMs);
      if (images > 0) {
        events.info("store.image-usage-pruned", "deleted image roll-ups past their retention", {
          count: images,
        });
      }
    }
  };
  prune();
  const pruneLinks = (): void => {
    drops?.prune().catch((error: unknown) => {
      events.warn("links.prune_failed", "cleaning up one-shot links failed", {
        error: (error as Error).message,
      });
    });
  };
  pruneLinks();
  const pruneTimer = setInterval(() => {
    prune();
    pruneLinks();
  }, PRUNE_INTERVAL_MS);
  pruneTimer.unref();

  // Scheduled jobs (docs/jobs.md): programs of the owner's, run by the clock. None in setup mode.
  const jobs = new Map(bot.setupMode ? [] : (bot.jobs ?? []));
  // The clock's jobs: the config's, and the sandbox profiles' scheduled digests (#409).
  // The jobs made at runtime are added to it by `storeJobs` below. Both kinds follow one model
  // (docs/jobs.md#owners-and-the-jail): a config job is the operator's; its `unjailed` is kept
  // and shown, with no effect on running until there is a jail.
  const OPERATOR: JobOwner = { kind: "operator" };
  const clockJobs = new Map<string, ClockJob>();
  for (const [name, job] of jobs) {
    clockJobs.set(name, { ...job, owner: ownerKey(OPERATOR) });
  }
  const syncDigestJobs = (sandboxes: SandboxesConfig | undefined): void => {
    for (const name of [...clockJobs.keys()]) {
      if (name.startsWith(DIGEST_JOB_PREFIX)) {
        clockJobs.delete(name);
      }
    }
    if (bot.setupMode || sandboxes === undefined) {
      return;
    }
    for (const profile of sandboxes.profiles.values()) {
      const at = profile.digest?.at;
      if (at !== undefined) {
        const [hour, minute] = at.split(":").map(Number);
        clockJobs.set(`${DIGEST_JOB_PREFIX}${profile.name}`, {
          schedule: parseSchedule(`${minute} ${hour} * * *`),
        });
      }
    }
  };
  syncDigestJobs(bot.sandboxes);
  const jobClock = new JobClock({
    jobs: clockJobs,
    runs: store.jobs,
    now,
    events: events.child("jobs"),
    // Timers sessions set (docs/timers.md): the same clock fires them; the server delivers them.
    ...(!bot.setupMode && {
      timers: {
        store: store.timers,
        fire: (timer: TimerRecord, fire: TimerFire) => server.fireTimer(timer, fire),
      },
    }),
    tellOwner: (text) => {
      sendText(bot.ownerId, text, undefined, "switchboard").catch((error: unknown) => {
        log(`telling the owner about a job failed: ${(error as Error).message}`);
      });
    },
    run: async (name, scheduled) => {
      if (name.startsWith(DIGEST_JOB_PREFIX)) {
        const asked = server.scheduledSandboxDigests(name.slice(DIGEST_JOB_PREFIX.length));
        events
          .child("jobs")
          .info("sandbox-digest.asked", `${asked} sandbox session(s) asked for a digest`, {
            job: name,
            sessions: asked,
          });
        return { ok: true, exitCode: 0, timedOut: false, calls: 0 };
      }
      const job = jobs.get(name);
      if (job === undefined) {
        // Made at runtime: its program and chat looked up, and checked, now.
        const made = storeJobs.resolve(name);
        if ("refused" in made) {
          return { ok: false, refused: made.refused };
        }
        if (made.owner.kind !== "operator") {
          // Its runs are its owner's, never the bot owner's: until runs can be attributed to
          // another principal (docs/design/program-isolation.md#accounting), none goes.
          return {
            ok: false,
            refused:
              "runs of a job owned by someone other than the bot's owner aren't possible yet",
          };
        }
        const chatId = made.chatId ?? bot.ownerId;
        return codeCommands.job(
          name,
          made.code,
          scheduled,
          {
            user: { id: bot.ownerId, access: "owner" },
            chat: { id: chatId, type: chatTypeOf(chatId) },
            ...(made.threadId !== undefined && { thread: made.threadId }),
          },
          made.program,
        );
      }
      const chatId = job.chatId ?? bot.ownerId;
      return codeCommands.job(name, job.code, scheduled, {
        user: { id: bot.ownerId, access: "owner" },
        chat: { id: chatId, type: chatTypeOf(chatId) },
        ...(job.threadId !== undefined && { thread: job.threadId }),
      });
    },
  });
  // Jobs made at runtime (docs/jobs.md#jobs-made-at-runtime): kept in the store, run by the same
  // clock; each runs a program the config has, by name. None in setup mode.
  const storeJobs = new StoreJobs({
    store: store.storeJobs,
    runs: store.jobs,
    configHas: (name) => jobs.has(name),
    programOf: (program) =>
      program.kind === "job" ? jobs.get(program.name)?.code : commands().get(program.name)?.code,
    canSendTo: (chatId) => store.canReplyTo(chatId, bot.ownerId),
    ownerChatId: bot.ownerId,
    clock: clockJobs,
    changed: () => jobClock.rescheduled(),
    removed: (name) => jobClock.forget(name),
    events: events.child("jobs"),
    now,
  });
  if (!bot.setupMode) {
    storeJobs.load();
  }
  /** The jobs as `jobs` lists them: the clock's, and the kept ones that don't run. */
  const jobsReport = (): JobsReport => ({
    jobs: [...jobClock.list(), ...storeJobs.idle()],
  });
  /**
   * A program's `tc.jobs`: only the jobs that run itself, owned by the program's owner (the
   * operator: every program is the config's for now), never unjailed by the program.
   */
  const programJobs = (program: JobProgram, args: Record<string, unknown>): JobsReport => {
    if (bot.setupMode) {
      throw new Error("no jobs in setup mode");
    }
    const { op, job, name } = args;
    const action = parseJobsAction({
      kind: op ?? "list",
      ...(job !== undefined && {
        job: { ...(job as Record<string, unknown>), program: programLabel(program) },
      }),
      ...(name !== undefined && { name }),
    });
    const changed = storeJobs.apply(action, {
      owner: OPERATOR,
      operator: false,
      by: { kind: "program", program },
      program,
    });
    const own = programLabel(program);
    return {
      jobs: jobsReport().jobs.filter((view) => view.program === own),
      ...(changed !== undefined && { changed }),
    };
  };
  // Timers sessions set, listed and cancelled (docs/timers.md); none in setup mode.
  const timers = new Timers({
    store: store.timers,
    now,
    events: events.child("jobs"),
    changed: () => jobClock.rescheduled(),
  });

  /**
   * A timer a program set fired (docs/timers.md#timers-in-code): the program,
   * found by its name in the config now, runs again (kind timer). One the
   * config no longer has loses its timer, and the owner is told.
   */
  const runCodeTimer = async (
    timer: TimerRecord,
    fire: TimerFire,
    refused?: string,
  ): Promise<void> => {
    const by = timer.spec.by;
    if (by.kind !== "code") {
      return;
    }
    const spec = by.program === "command" ? commands().get(by.name)?.code : jobs.get(by.name)?.code;
    const label = by.program === "command" ? `/${by.name}` : `job ${by.name}`;
    const named = timer.name ?? timer.id;
    if (spec === undefined) {
      timers.cancel(timer, "switchboard");
      events.child("jobs").warn("timer.orphaned", `timer ${timer.id}: ${label} is gone`, {
        timer: timer.id,
        setter: timer.setter,
      });
      sendText(
        bot.ownerId,
        `Timer ${named} of ${label} fired, but ${label} is no longer ${by.program === "command" ? "a code command" : "a job"} in the config: the timer is dropped.`,
        undefined,
        "switchboard",
      ).catch((error: unknown) => {
        log(`telling the owner about a timer failed: ${(error as Error).message}`);
      });
      return;
    }
    const card = by.card;
    if (card !== undefined) {
      // A card's timer (docs/inline.md#timers-on-a-card) edits its card only while the card is
      // still this command's and its poster's, as a press on it would be.
      const bound = store.inlineCards.card(card.inlineMessageId);
      if (bound !== undefined && (bound.command !== by.name || bound.poster !== card.poster)) {
        throw new Error(
          `the timer run of ${label} was refused: its card is no longer the command's`,
        );
      }
    }
    const iso = (at: number): string => new Date(at).toISOString();
    const { when } = timer.spec;
    const outcome = await codeCommands.timer(
      by,
      spec,
      {
        id: timer.id,
        ...(timer.name !== undefined && { name: timer.name }),
        ...(timer.spec.note !== undefined && { note: timer.spec.note }),
        ...(timer.spec.data !== undefined && { data: timer.spec.data }),
        scheduled: iso(fire.scheduledFor),
        fired: iso(fire.firedAt),
        ...(fire.late && { late: true }),
        ...("cron" in when && {
          recurring: {
            cron: when.cron,
            ...(when.timezone !== undefined && { timezone: when.timezone }),
            ...(fire.next !== undefined && { next: iso(fire.next) }),
          },
        }),
        ...(refused !== undefined && { refused }),
      },
      card === undefined ? chatTypeOf(by.chatId) : "",
    );
    if (!outcome.ok) {
      throw new Error(`the timer run of ${label} was refused: ${outcome.refused}`);
    }
  };

  const burst: ForwardBurst = { ...FORWARD_BURST, ...deps.forwardBurst };
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Waits for the forwards that may still follow the latest instruction in a chat. */
  const awaitBurst = async (chatId: number, threadId?: number): Promise<void> => {
    for (;;) {
      const { lastAt, instructionAt } = store.activity(chatId, threadId);
      const now = Date.now();
      if (instructionAt === undefined || lastAt === undefined) {
        return;
      }
      const deadline = instructionAt + burst.maxMs;
      const quietAt = lastAt + burst.quietMs;
      if (now >= deadline || now >= quietAt) {
        return;
      }
      await sleep(Math.min(quietAt, deadline) - now);
    }
  };

  /** History for the session: unread forwards it returns become read (👀 turns 👌). */
  const readHistory = async (query: HistoryLookup) => {
    if (query.range.kind === "after-instruction") {
      await awaitBurst(query.chatId, query.threadId);
    }
    const stored = store.history({ ...query, limit: MAX_HISTORY_MESSAGES });
    // Each sender's access as of now; the bot's own messages and unknown senders have none to show.
    const page = {
      ...stored,
      messages: stored.messages.map((message) =>
        message.fromBot !== undefined || message.from.id === 0
          ? message
          : { ...message, from: { ...message.from, access: accessOf(message.from.id) } },
      ),
    };
    if (query.peek === true) {
      // A look (triage's), not a reading: forwards stay unread for whoever reads them.
      return page;
    }
    const unread = page.messages.filter((message) => message.unread === true).map((m) => m.id);
    for (const messageId of store.markRead(query.chatId, unread)) {
      await setReaction(query.chatId, messageId, READ_REACTION, true);
    }
    return page;
  };

  /** Build, uptime, Telegram activity and queues, for status replies. */
  const statusExtras = async (): Promise<Partial<StatusResult>> => {
    const activity = telegram.activity;
    return {
      ...(bot.setupMode && { setupMode: true }),
      ...(bot.environment === "test" && { environment: "test" as const }),
      ...(bot.telegram?.apiRoot !== undefined && { apiRoot: bot.telegram.apiRoot }),
      ...(isTenant(bot) && { tenant: true }),
      version: build.version,
      ...(build.source !== undefined && { source: build.source }),
      startedAt,
      ...(activity?.lastUpdateAt !== undefined && { lastUpdateAt: activity.lastUpdateAt }),
      ...(activity?.lastPollOkAt !== undefined && { lastPollOkAt: activity.lastPollOkAt }),
      ...(activity?.lastError !== undefined && { lastError: activity.lastError }),
      ...(activity !== undefined && { recentErrors: activity.recentErrors }),
      ...(updatesByWebhook !== undefined && {
        updates: "webhook" as const,
        webhook: (await webhookState()) ?? { error: "not subscribed" },
      }),
      transcriptionQueue: transcriber.queued,
      openPolls: polls.list(true).length,
      pendingConfirmations: store.admin.pendingActions().length,
      ...(permissions.pending > 0 && { pendingPermissions: permissions.pending }),
      ...(bot.permissionRelay && { permissionRelay: true }),
      ...(deps.scope !== undefined && { scope: deps.scope }),
      ...(deps.service === true && { service: true as const }),
      ...(webhooks !== undefined && {
        watches: [
          ...(webhooks !== undefined ? [webhooks.describe()] : []),
          ...(apps !== undefined ? [apps.describe()] : []),
        ],
      }),
      ...((bot.extensions?.length ?? 0) > 0 && {
        extensions: extensions.describe(),
        extensionHealth: extensions.health(),
      }),
    };
  };

  const health = async (): Promise<HealthReport> => {
    const p99 = loopDelay.percentile(99) / 1e6;
    loopDelay.reset();
    const transcriptionState = await transcription.state();
    return evaluateHealth({
      now: now(),
      startedAt,
      polling: telegram.polling,
      activity: telegram.activity ?? { recentErrors: 0 },
      ...(updatesByWebhook !== undefined && {
        webhook: (await webhookState()) ?? { error: "not subscribed" },
      }),
      storeOk: store.ping(),
      ...(transcriptionState !== undefined && { transcription: transcriptionState }),
      ...(Number.isFinite(p99) && p99 > 0 && { eventLoopDelayMs: p99 }),
    });
  };

  // The status board is set up below; alerts note their starts and ends in it.
  let noteStatus: ((text: string) => void) | undefined;
  const alerts = new Alerts({
    config: bot.alerts,
    bot: bot.name,
    now,
    send: async (text, notice) => {
      const threadId = await dmThreads.resolve(bot.ownerId, undefined);
      const messageIds = await telegram.send(bot.ownerId, text, {
        threadId,
        silent: noticeSilent(notice, bot.quietNotices),
      });
      try {
        recordSent({ chatId: bot.ownerId, threadId, messageIds, text, by: "switchboard" });
      } catch (error) {
        // The store may be what the alert is about.
        log(`recording an alert failed: ${(error as Error).message}`);
      }
      return messageIds[0];
    },
    edit: async (messageId, text) => {
      await telegram.callApi("editMessageText", {
        chat_id: bot.ownerId,
        message_id: messageId,
        text,
      });
      try {
        const own = store.ownMessage(bot.ownerId, { messageId });
        if (own !== undefined) {
          store.recordEdit(own, text, "switchboard");
        }
      } catch (error) {
        log(`recording an alert's edit failed: ${(error as Error).message}`);
      }
    },
    note: (text) => noteStatus?.(text),
    notify: (event) => server.notifyAttached(event),
    log: (level, event, body, kind) => events[level](event, body, { kind }),
    count: (kind, phase) => telemetry.alert(kind, phase),
  });

  // Telegram's flood waits (flood-gate.ts): the calls into one are held by the Telegram
  // adapter; one longer than the alert cooldown is told to the attached sessions and, through
  // the bot named in alerts.via, to the owner, whom this bot can't reach until it lifts.
  const floodNotices = new FloodNotices(bot.alerts.cooldownMs, now);
  telegram.onFloodHold?.((hold) => {
    if (!floodNotices.shouldTell(hold)) {
      return;
    }
    const where =
      hold.chatId === undefined
        ? hold.method
        : hold.chatId === String(bot.ownerId)
          ? `${hold.method} in your chat`
          : `${hold.method} in chat ${hold.chatId}`;
    const detail = `${where}: retry after ${hold.retryAfterS} s`;
    const until = new Date(hold.until).toISOString();
    events.warn(
      "telegram.flood",
      `Telegram's flood control holds ${where} until ${until} (retry after ${hold.retryAfterS} s)`,
      { method: hold.method, retryAfter: hold.retryAfterS },
    );
    try {
      server.notifyAttached({
        type: "degraded",
        kind: "telegram-errors",
        detail: `Telegram's flood control mutes ${where} until ${until}; calls there are held until then`,
      });
    } catch (error) {
      // A wait asked for while starting up, before the socket serves: no session to tell yet.
      log(`telling the sessions of a flood wait failed: ${(error as Error).message}`);
    }
    const via = deps.alertVia;
    if (via === undefined) {
      return;
    }
    via({ bot: bot.name, until: hold.until, detail }).then(
      () =>
        events.info("alert.via", `told the owner through ${bot.alerts.via}: muted until ${until}`),
      (error: unknown) =>
        events.warn(
          "alert.via_failed",
          `telling the owner through ${bot.alerts.via} failed: ${(error as Error).message}`,
        ),
    );
  });

  /** Re-checks the conditions the switchboard doesn't hear about as they happen. */
  const checkAlerts = async (): Promise<void> => {
    if (telegram.polling) {
      await alerts.clear("polling");
    }
    const activity = telegram.activity;
    if (activity !== undefined) {
      if (activity.recentErrors >= ALERT_ERROR_THRESHOLD) {
        const last = activity.lastError?.message;
        await alerts.raise(
          "telegram-errors",
          `${activity.recentErrors} errors in 5 minutes${last === undefined ? "" : `, the last: ${last}`}`,
        );
      } else if (activity.recentErrors === 0) {
        await alerts.clear("telegram-errors");
      }
    }
    if (store.ping()) {
      await alerts.clear("store");
    } else {
      await alerts.raise("store", "the store does not answer");
    }
    const state = await transcription.state();
    if (state.startsWith("failed")) {
      await alerts.raise("transcription", state.replace(/^failed: /, ""));
    } else if (state === "ready" || state === "not-configured") {
      await alerts.clear("transcription");
    }
  };
  let alertTimer: NodeJS.Timeout | undefined;
  if (!bot.setupMode) {
    alertTimer = setInterval(() => {
      checkAlerts().catch((error: unknown) => {
        log(`checking alerts failed: ${(error as Error).message}`);
      });
    }, deps.alertCheckIntervalMs ?? ALERT_CHECK_INTERVAL_MS);
    alertTimer.unref();
  }

  // The owner's status message (#80), edited in place on lifecycle changes.
  const statusConfig = bot.statusMessage;
  const statusBoard =
    statusConfig?.enabled === true && !bot.setupMode
      ? new StatusBoard({
          send: async (text, threadId) => {
            const [messageId] = await deps.telegram.send(bot.ownerId, text, {
              silent: true,
              ...(threadId !== undefined && { threadId }),
            });
            if (messageId === undefined) {
              throw new Error("Telegram returned no message id");
            }
            telemetry.sent("switchboard", 1);
            return messageId;
          },
          // In a private chat with topics, the board lives in the owner's Status topic.
          thread: () => dmTopics.thread(bot.ownerId, "status"),
          edit: async (messageId, text) => {
            await telegram.callApi("editMessageText", {
              chat_id: bot.ownerId,
              message_id: messageId,
              text,
            });
          },
          ...(statusConfig.pin && {
            pin: async (messageId: number) => {
              await telegram.callApi("pinChatMessage", {
                chat_id: bot.ownerId,
                message_id: messageId,
                disable_notification: true,
              });
            },
            unpin: async (messageId: number) => {
              await telegram.callApi("unpinChatMessage", {
                chat_id: bot.ownerId,
                message_id: messageId,
              });
            },
          }),
          snapshot: async () => {
            const label = server.attachedLabel;
            const sessions = label === undefined ? [] : server.attachedSessions();
            const delegation = server.attachedDelegation;
            const voice = await transcription.state();
            return {
              username: identity.username,
              build: buildLabel(build),
              startedAt,
              polling: telegram.polling,
              ...(label !== undefined && {
                session: {
                  // The front desk, and how many others are attached beside it.
                  label: sessions.length > 1 ? `${label} (+${sessions.length - 1} more)` : label,
                  since: sessions[0]?.attachedAt,
                },
              }),
              ...(delegation !== undefined &&
                delegation.mode !== "off" && {
                  delegation: `${delegation.mode}${
                    delegation.model === undefined ? "" : ` (${delegation.model})`
                  }`,
                }),
              transcription: voice,
            };
          },
          store: {
            current: () => store.statusMessage(bot.ownerId),
            sent: (messageId, text, threadId) =>
              store.recordStatusMessage(bot.ownerId, messageId, text, now(), threadId),
            edited: (row, text) => store.updateStatusText(row, text),
            retired: (row) => store.retireStatusMessage(row),
            pinned: (messageId) => {
              store.markPinned({
                chatId: bot.ownerId,
                messageId,
                at: now(),
                by: identity.id,
                byUsername: identity.username,
                source: "bot",
              });
            },
          },
          sendLine: async (text) => {
            const threadId = await dmThreads.resolve(bot.ownerId, undefined);
            const messageIds = await telegram.send(bot.ownerId, text, { silent: true, threadId });
            recordSent({ chatId: bot.ownerId, threadId, messageIds, text, by: "switchboard" });
          },
          now,
          disconnectedAfterMs: statusConfig.disconnectedAfterMs,
          attached: () => server.isAttached,
          ...(deps.statusDebounceMs !== undefined && { debounceMs: deps.statusDebounceMs }),
          log: (level, event, body, attributes) => events[level](event, body, attributes),
        })
      : undefined;
  if (statusBoard !== undefined) {
    noteStatus = (text) => statusBoard.note(text);
  }
  /** The session attached when the previous switchboard stopped, if any: it may still come back. */
  const droppedAtStart = ((): string | undefined => {
    const latest = store.sessions.latest();
    return latest !== undefined && (latest.ended === undefined || latest.ended === "dropped")
      ? `${latest.label} disconnected (the switchboard restarted).`
      : undefined;
  })();

  // An attachment still open from a switchboard that died ended with it: it dropped,
  // so its session may resume once it comes back.
  store.sessions.dropOpen();
  // The config's budget-alert in force: settings save writes the owner's
  // /budget_alert into the config, and it becomes this.
  let budgetAlertConfigured = bot.budgetAlert === true;
  const server = new SwitchboardServer({
    reloadConfig: () => reloader.reload(),
    ...(bot.sandboxes !== undefined && {
      sandboxes: bot.sandboxes,
      botName: bot.name,
      sandboxPlan: deps.sandboxPlan ?? custodianPlan,
      // Briefs of sandbox sessions (#409): the owner's /brief, and posting them to the owner alone.
      briefChoices: {
        get: (slot: string) => store.settings.briefChoice(slot),
        set: (slot: string, on: boolean) => store.settings.setBriefChoice(slot, on),
      },
      postBrief: async (
        sessionId: string,
        label: string,
        as: "brief" | "flag" | "digest",
        text: string,
      ) => {
        const threadId = await server.ownerTopicFor(sessionId);
        await sendText(bot.ownerId, sandboxBriefText(label, as, text), threadId, "switchboard", {
          silent: as === "brief",
        });
      },
      sendersIn: (chatIds: readonly number[]) => store.sendersIn(chatIds),
      privateChatOpened: (userId: number) => store.privateChats.opened(userId),
      askOwner: (ask: Parameters<OwnerRequests["ask"]>[0]) => ownerRequests.ask(ask),
    }),
    ...(bot.offline !== undefined && { offlineRule: bot.offline }),
    ...(bot.roles !== undefined && { roles: bot.roles }),
    ...(bot.dms !== undefined && { dmSession: (userId: number) => dmSession(bot.dms, userId) }),
    configuredTargets: () => configuredTargets(bot),
    ...(drops !== undefined && {
      oneShotLinks: {
        mint: (spec: OneShotLinkSpec, identity: string | undefined) => drops.mint(spec, identity),
      },
    }),
    handOffsDir: deps.handOffsDir ?? path.join(dataDir(), "hand-offs", bot.fileKey),
    // Sessions of other OS users have no config of the owner's: they ask for these (#225, step 12).
    botSettings: () => ({
      ...(bot.delegate !== undefined && { delegate: bot.delegate }),
      ...(bot.widgets !== undefined && { widgets: bot.widgets }),
    }),
    ...(bot.setupMode && { setupMode: setupModeReason(bot.name) }),
    sessions: store.sessions,
    ...(!bot.setupMode && { timers }),
    // An action timer's unpin (docs/timers.md#action-timers).
    runCodeTimer,
    unpinMessage: async (chatId: number, messageId: number) => {
      await telegram.callApi("unpinChatMessage", { chat_id: chatId, message_id: messageId });
      store.markUnpinned(chatId, messageId);
    },
    statusExtras,
    health,
    messenger: {
      send: async (chatId, text, threadId, from, extras) => {
        if (from === "switchboard") {
          return sendText(chatId, text, threadId, "switchboard", extras);
        }
        // A session's answer ends "typing…" and marks the instructions answered.
        const messageIds = await sendText(chatId, text, threadId, sessionBy(extras?.via), extras);
        await answered(chatId);
        return messageIds;
      },
      sendStyled: async (chatId, text, threadId, extras, target) => {
        const sent = await sendStyled(
          chatId,
          text,
          threadId,
          sessionBy(extras.via),
          extras,
          target,
        );
        // A session's answer ends "typing…" and marks the instructions answered.
        await answered(chatId);
        return sent;
      },
      sendEphemeral: async (chatId, text, threadId, target, from = "session", extras) => {
        const sent = await sendEphemeralText(
          chatId,
          text,
          threadId,
          target,
          from === "switchboard" ? "switchboard" : sessionBy(extras?.via),
          extras,
        );
        if (from === "session") {
          await answered(chatId);
        }
        return sent;
      },
    },
    ownMessages: {
      edit: (chatId, request) => editOwn(chatId, request),
      delete: (chatId, request) => deleteOwn(chatId, request),
    },
    forward: (request) => forwardMessages(request),
    draft: (request: DraftRequest) => showDraft(request),
    ...(bot.streamDrafts === true && { streamDrafts: true }),
    buttonPresses: (chatId, messageId) => store.buttonPresses(chatId, messageId),
    meter: (sessionId, attachedLabel, meter, message, trigger, source) => {
      const label = attachedLabel ?? store.sessions.label(sessionId) ?? sessionId.slice(0, 8);
      store.usage.add(meter, { id: sessionId, label }, message, Date.now(), trigger, source);
      telemetry.metered(meter, label, message, trigger);
    },
    usage: (range, by) =>
      labelRunners(
        labelUsers(store.usage.report(range, by), userNamer(store.grants(), bot.ownerId)),
        (runner) => store.sessions.identity(runner)?.name,
      ),
    imageUsage: (range, by) =>
      labelRunners(
        labelImageUsers(store.imageUsage.report(range, by), userNamer(store.grants(), bot.ownerId)),
        (runner) => store.sessions.identity(runner)?.name,
      ),
    parts: { bot: bot.name, head: () => extensions.partsHead() },
    observe: (event) => observe?.(event),
    extensions: {
      list: () => ({
        tools: extensions.tools(),
        skill: extensions.skill(),
        extensions: (bot.extensions ?? []).map((section) => section.name),
      }),
      call: (tool, input, caller) => extensions.callTool(tool, input, caller),
      command: (extension, line, caller) => extensions.runSessionCommand(extension, line, caller),
      settingsTool: (tool) => extensions.settingsTool(tool),
      ownerTool: (tool) => extensions.ownerTool(tool),
      secretaryTool: (tool) => extensions.secretaryTool(tool),
      sandboxTool: (tool) => extensions.sandboxTool(tool),
    },
    bots: (ask) => handleBotsRequest(managed, ask),
    botProfile: async (ask) => {
      const span = telemetry.tracer.start(`bot-profile ${ask.action}`, {
        attributes: {
          "bot_profile.action": ask.action,
          ...(ask.languageCode !== undefined && { "bot_profile.language": ask.languageCode }),
          ...(ask.name !== undefined && { "bot_profile.name_length": ask.name.length }),
          ...(ask.description !== undefined && {
            "bot_profile.description_length": ask.description.length,
          }),
          ...(ask.shortDescription !== undefined && {
            "bot_profile.short_description_length": ask.shortDescription.length,
          }),
          ...(ask.photo !== undefined && { "bot_profile.photo": true }),
          ...(ask.removePhoto === true && { "bot_profile.remove_photo": true }),
          ...(ask.confirm === true && { "bot_profile.confirm": true }),
        },
      });
      try {
        const outcome = await telemetry.tracer.run(span, () => botProfile.handle(ask));
        if (outcome.status === "pending" && outcome.actionId !== undefined && span.recording) {
          // Waiting for the owner: the span ends when the confirmation does.
          span.setAttribute("admin.confirmation", true);
          adminSpans.set(outcome.actionId, span);
        } else {
          span.end();
        }
        return outcome;
      } catch (error) {
        span.fail((error as Error).message);
        span.end();
        throw error;
      }
    },
    inline: async (action, placeholder) => {
      if (action !== "status") {
        await deps.telegram.setMySettings({
          supportsInlineQueries: action === "on",
          ...(placeholder !== undefined && { inlineQueryPlaceholder: placeholder }),
        });
      }
      const me = await deps.telegram.describeBot();
      return {
        username: me.username,
        on: me.supportsInlineQueries === true,
        ...(me.inlineQueryPlaceholder !== undefined && { placeholder: me.inlineQueryPlaceholder }),
        ...(inline !== undefined && { configured: inline.summary() }),
      };
    },
    welcomePost: (post) => welcome.postFromHelper(post.welcomeId, post.text, post.by, post.photo),
    guardDecide: (d) => guard.decideFromHelper(d.requestId, d.decision, d.reason),
    commandAnswer: (answer, by) => codeCommands.answer(answer.request, answer, by),
    runPick: (spec, call) => codeCommands.pick(spec, call),
    ...(apps !== undefined && {
      apps: (action: AppsAction, publisher: { operator: boolean }) =>
        (apps as AppsService).run(action, sessionBy(), publisher),
    }),
    // The attached session acts for the owner; the server checked the chats it reaches.
    stickers: (action: StickersAction) =>
      stickers.run(action, { userId: bot.ownerId, owner: true, by: sessionBy() }),
    access: (ask) =>
      handleAccessRequest(
        {
          store,
          ownerId: bot.ownerId,
          botId: identity.id,
          askOwner: (grant) => admin.request(undefined, grant, sessionBy()),
          tellOwner: async (text) => {
            await sendText(bot.ownerId, text, undefined, "switchboard", {
              silent: noticeSilent("access-changed", bot.quietNotices),
            });
          },
          requestedBy: () => sessionBy(),
        },
        ask,
      ),
    admin: async (chatId, action) => {
      const span = telemetry.tracer.start(`admin ${action.kind}`, {
        attributes: { "admin.kind": action.kind, ...(chatId !== undefined && { chat_id: chatId }) },
      });
      try {
        const outcome = await telemetry.tracer.run(span, () =>
          admin.request(chatId, action, sessionBy()),
        );
        if (outcome.status === "pending" && outcome.actionId !== undefined && span.recording) {
          // Waiting for the owner: the span ends when the confirmation does.
          span.setAttribute("admin.confirmation", true);
          adminSpans.set(outcome.actionId, span);
        } else {
          span.end();
        }
        return outcome;
      } catch (error) {
        span.fail((error as Error).message);
        span.end();
        throw error;
      }
    },
    telemetry,
    metrics: () => telemetry.snapshot(),
    widgets: (chatId, action) => widgets.run(chatId, action, sessionBy()),
    permission: (sessionId, label, action, options) =>
      permissions.handle(sessionId, label, action, options),
    requestUsers: requestUsersFor,
    botAlert: async ({ bot: from, until, detail }) => {
      const text = botMutedText(from, until, detail, now());
      const threadId = await dmThreads.resolve(bot.ownerId, undefined);
      const messageIds = await telegram.send(bot.ownerId, text, {
        threadId,
        silent: noticeSilent("alert", bot.quietNotices),
      });
      recordSent({ chatId: bot.ownerId, threadId, messageIds, text, by: "switchboard" });
      events.info(
        "alert.passed_on",
        `passed on ${from}'s alert: muted until ${new Date(until).toISOString()}`,
      );
    },
    chatActions: {
      start: (chatId, threadId, action, ms) => typing.start(chatId, threadId, action, ms),
      stop: (chatId, threadId) => typing.stop(chatId, threadId),
    },
    reactions: {
      react: (chatId, messageId, emoji) => setReaction(chatId, messageId, emoji, false),
      subscribe: (chatId, messageId) => store.subscribeReactions(chatId, messageId),
      unsubscribe: (chatId, messageId) => store.unsubscribeReactions(chatId, messageId),
    },
    ownerChatId: bot.ownerId,
    accessOf,
    fanOuts: store.fanOuts,
    allWatch: { config: bot.watch?.all ?? [], keeper: store.allWatches },
    groupTitle: (chatId) => store.knownGroups().find((group) => group.id === chatId)?.title,
    jobs: jobsReport,
    ...(!bot.setupMode && {
      storeJobs: (action: JobsAction, actor: JobActor) => storeJobs.apply(action, actor),
    }),
    // Credential custody: the bot's plan list for its runners, and the plans' usage readings.
    botPlans: readBotPlans,
    planFact: (fact) => store.planFacts.record(fact),
    // The envoy: the account the bot uses, if any (docs/design/user-login.md#a-bot-opts-in).
    envoyAccount: readBotEnvoy,
    // The owner's logins from /envoy: their steps, and their link's end.
    envoyLogin: (account, login, step) => {
      const watch = envoyLogins.get(login);
      if (watch?.account === account) {
        watch.step(step);
      }
    },
    // The envoy renamed the bot's account (or merged it): the config, the record and the logins
    // under way follow (docs/envoy.md#the-accounts-name).
    envoyRenamed: async (from, to, merged) => {
      if (settingsEditor === undefined) {
        throw new Error(
          `this bot has no section of its own in the config to write: rename envoy.account from ${from} to ${to} by hand`,
        );
      }
      await telemetry.tracer.withSpan(
        "envoy account renamed",
        {
          attributes: {
            "teleclaude.envoy.account": from,
            "teleclaude.envoy.account.to": to,
            "teleclaude.envoy.merged": merged,
          },
        },
        async () => {
          await settingsEditor.edit([{ path: ["envoy", "account"], value: to }]);
          store.business.renameEnvoyAccount(from, to);
        },
      );
      for (const watch of envoyLogins.values()) {
        if (watch.account === from) {
          watch.account = to;
        }
      }
    },
    envoyRemoved: async () => {
      if (settingsEditor === undefined) {
        throw new Error(
          `this bot has no section of its own in the config to write: remove its envoy: by hand`,
        );
      }
      await settingsEditor.edit([{ path: ["envoy"] }]);
    },
    envoyLinkClosed: (account, why) => {
      for (const watch of [...envoyLogins.values()]) {
        if (watch.account === account) {
          watch.step({ kind: "failed", error: why ?? "the envoy's link to this bot closed" });
        }
      }
      envoyBackfills.linkClosed(account, why);
      envoyPeerActions.linkClosed(account, why);
    },
    // The owner's backfill: its pages imported into the secretary record, its notes' downloads.
    envoyHistory: (account, run, step) => envoyBackfills.step(account, run, step),
    envoyMedia: (account, request, ok, error, file) =>
      envoyBackfills.downloaded(account, request, ok, error, file),
    // A spam flag's block and report: the envoy's answer.
    envoyPeerAction: (account, request, results, error) =>
      envoyPeerActions.answered(account, request, results, error),
    runtimeSettings: {
      report: () => runtimeSettings.report(),
      save: (expect) => runtimeSettings.save(expect),
    },
    readsGroups: async (chatIds) => {
      // Privacy mode off: every group; else the groups where it is an administrator.
      const all = (await deps.telegram.describeBot()).canReadAllGroupMessages;
      const reads = new Map<number, boolean>();
      for (const chatId of chatIds) {
        const admin = all ? true : await adminOrUnknown(chatId);
        if (admin !== undefined) {
          reads.set(chatId, admin);
        }
      }
      return reads;
    },
    allWatchUnreadableTold: {
      get: () => store.settings.allWatchUnreadableTold(),
      set: (chatIds) => store.settings.setAllWatchUnreadableTold(chatIds),
    },
    runnerTopic: (name) => dmTopics.named(name),
    sessionTopics,
    renameRunnerTopic: async (threadId, name) => {
      try {
        await telegram.callApi("editForumTopic", {
          chat_id: bot.ownerId,
          message_thread_id: threadId,
          name,
        });
      } catch (error) {
        throw isGoneTopic(error) ? new GoneTopicError(threadId) : error;
      }
    },
    closeRunnerTopic: async (threadId) => {
      await telegram.callApi("closeForumTopic", {
        chat_id: bot.ownerId,
        message_thread_id: threadId,
      });
    },
    quietNotices: bot.quietNotices,
    budgetAlerts: () => {
      try {
        return store.settings.budgetAlert(budgetAlertConfigured);
      } catch (error) {
        log(`reading /budget_alert failed: ${(error as Error).message}`);
        return false;
      }
    },
    budgetAlertsSent: store.budgetAlerts,
    ...(statusBoard !== undefined && { statusBoard }),
    tagWatches: bot.tags,
    ...(bot.watch?.topics !== undefined && { topicWatches: bot.watch.topics }),
    topicClosed: (chatId, threadId) => store.topicClosed(chatId, threadId),
    canSendTo: (chatId) => store.canReplyTo(chatId, bot.ownerId),
    polling: {
      get active() {
        return telegram.polling;
      },
      async resume() {
        startPolling();
        events.info("polling.resumed", "polling resumed on request");
        server.notifyAttached({ type: "polling-resumed" });
        await alerts.clear("polling");
      },
    },
    describe,
    polls: {
      create: (spec, chatId, replyTo, origin) => polls.create(spec, chatId, replyTo, origin),
      close: (id) => polls.close(id, "session"),
      results: (id) => polls.results(id),
      list: (openOnly) => polls.list(openOnly),
    },
    secretary: {
      role: () => liveSecretary?.role,
      connections: () => secretary.connections(),
      chats: () => secretary.chats(),
      history: (chatId, page) =>
        telemetry.tracer.withSpan(
          "secretary history",
          {
            attributes: {
              chat_id: chatId,
              "secretary.page.limit": page.limit,
              "secretary.page.cursor":
                page.before !== undefined ? "before" : page.after !== undefined ? "after" : "none",
              "secretary.page.window": page.since !== undefined || page.until !== undefined,
            },
          },
          async (span) => {
            const result = secretary.history(chatId, page);
            span.setAttributes({
              "secretary.messages": result.messages.length,
              "secretary.messages.backfilled": result.messages.filter(
                (message) => message.backfilled === true,
              ).length,
              "secretary.more": result.more === true,
            });
            return result;
          },
        ),
      defaults: () => {
        const { route, reply } = secretary.defaultSwitches();
        return { route, reply };
      },
      reply: (chatId, text) => secretary.reply(chatId, text),
      // Files, or copies of the owner's chat's, by the text reply's rules; a formatted caption
      // goes as plain text plus entities (docs/secretary.md#replies-with-files).
      replyMedia: async (chatId, { caption, format, ...media }) => {
        const captioned = caption === undefined ? undefined : formatFor(caption, format);
        const messageIds = await secretary.replyMedia(chatId, {
          ...media,
          ...(captioned !== undefined && {
            caption: captioned.formatted.text,
            captionEntities: captioned.formatted.entities,
          }),
        });
        return {
          action: "reply-media",
          messageIds,
          ...(captioned?.fallback !== undefined && { formatFallback: captioned.fallback }),
        };
      },
      set: (chat, change) => secretary.setChat(chat, change),
      // A reply draft the owner asked for with Compose reply (docs/secretary.md#compose-reply).
      draft: async (chatId, text) => ({
        action: "draft",
        chatId,
        ...(await secretaryDrafts.take(chatId, text)),
      }),
      // The role's own request: a note of the record, live or backfilled; nothing shows in the chat.
      transcribe: async (chatId, messageId, retry) => {
        const { note, text, stored } = await secretaryNoteTranscript(chatId, messageId, retry);
        events.info("secretary.transcribed", "the secretary role had a recorded note transcribed", {
          chat_id: chatId,
          message_id: messageId,
          stored,
          backfilled: parseEnvoyNoteFileId(note.media.fileId) !== undefined,
        });
        return {
          action: "transcribe",
          chatId,
          messageId,
          kind: note.media.kind === "video_note" ? "video_note" : "voice",
          ...(note.media.duration !== undefined && { duration: note.media.duration }),
          outgoing: note.outgoing,
          text,
          stored,
        };
      },
      download: (request) => downloadSecretaryMedia(request),
    },
    topics: (chatId) => ({
      chatId,
      topics: store.topics(chatId).map((topic) => {
        const link = topicLink(chatId, topic.threadId, identity.username);
        return link === undefined ? topic : { ...topic, link };
      }),
    }),
    logs: (query) => {
      const telemetry = bot.telemetry;
      const file = logFilePath(telemetry.dir ?? defaultTelemetryDir(), bot.fileKey);
      return queryLogs(logFiles(file, telemetry.logFiles), query, { bot: bot.name });
    },
    contacts: (kind, limit) => store.contacts(bot.ownerId, kind, limit),
    newerMessage: (chatId, threadId, messageId) =>
      store.hasNewerMessage(chatId, threadId, messageId),
    history: readHistory,
    historyCount: (query) => store.historyCount(query),
    sessionMessages: {
      record: (message) => {
        store.sessionMessages.record(message);
      },
      read: (query) => store.sessionMessages.read(query),
    },
    retention: {
      keep: ({ until, ...query }) => {
        const keepUntil =
          until === "default" ? null : until === "forever" ? KEEP_FOREVER : Date.now() + until.ms;
        const changed = store.setKeep(query, keepUntil, "keep");
        telemetry.kept(changed);
        return {
          changed,
          until: keepUntil === null ? "default" : until === "forever" ? "forever" : keepUntil,
        };
      },
      pins: (chatId, limit, allowed) =>
        store.pins(chatId !== undefined ? [chatId] : store.pinnedChats().filter(allowed), limit),
      refreshPins: async (chatId) => {
        await readTopPin(chatId);
        return store.pins([chatId]);
      },
      prunePins: ({ chatIds, messageIds, before, action }) => {
        const changed = store.prunePins({ chatIds, messageIds, pinnedBefore: before, action });
        events.info("store.pins_pruned", `${action}d ${changed} pins in the store`, {
          action,
          count: changed,
        });
        return changed;
      },
      pinnedChats: () => store.pinnedChats(),
    },
    transcribe: (request: TranscribeRequest & { chatId: number }) =>
      transcribeNote(request.chatId, request.messageId, request.retry === true),
    media: {
      download: (request) => downloadMedia(store, telegram, request),
      stored: (chatId, messageId) => store.mediaFor(chatId, messageId) !== undefined,
      send: async (original) => {
        // A formatted caption goes out as plain text plus entities, after the
        // attribution line when the post gets one (docs/design/fan-out.md).
        const source =
          original.caption === undefined ? undefined : formatFor(original.caption, original.format);
        // A sticker takes no caption, so it goes without the line.
        const captioned =
          original.attribution === undefined ||
          original.files.some((file) => file.kind === "sticker")
            ? source
            : {
                ...source,
                formatted: withAttribution(
                  source?.formatted ?? { text: "", entities: [] },
                  original.attribution,
                ),
              };
        let formatFallback = captioned?.fallback;
        let replyFallback: string | undefined;
        const caption =
          captioned === undefined ? original : { ...original, caption: captioned.formatted.text };
        const request = {
          ...caption,
          onReplyFallback: (reason: string) => {
            replyFallback = reason;
          },
        };
        const entities = captioned?.formatted.entities ?? [];
        const send = (ephemeral: EphemeralSend | undefined, keyboard: InlineKeyboard | undefined) =>
          withEntities(
            entities,
            (captionEntities) => sendMedia(telegram, request, ephemeral, keyboard, captionEntities),
            (reason) => {
              formatFallback = reason;
            },
          );
        const count = request.files.length;
        const text = `[${count === 1 ? "file" : `${count} files`}]${request.caption ? ` ${request.caption}` : ""}`;
        let fallback: string | undefined;
        if (request.toUserId !== undefined) {
          if (count > 1) {
            throw new Error(
              "Telegram cannot send an album ephemerally: send the files one at a time, or publicly",
            );
          }
          const target = { toUserId: request.toUserId, replyToEphemeral: request.replyToEphemeral };
          const plan = await planEphemeral(request.chatId, target);
          if ("ephemeral" in plan) {
            try {
              const ephemeralIds = await withButtons(
                request.chatId,
                request,
                true,
                (keyboard) => send(plan.ephemeral, keyboard),
                request.threadId,
              );
              recordSent({
                chatId: request.chatId,
                threadId: request.threadId,
                messageIds: ephemeralIds,
                text,
                by: sessionBy(),
                ephemeralTo: request.toUserId,
              });
              await answered(request.chatId);
              return {
                messageIds: [],
                ephemeralIds,
                ...(formatFallback !== undefined && { formatFallback }),
              };
            } catch (error) {
              fallback = `Telegram refused the ephemeral message (${(error as Error).message}): sent publicly instead`;
            }
          } else {
            fallback = plan.fallback;
          }
        }
        const messageIds = await withButtons(
          request.chatId,
          request,
          false,
          (keyboard) => send(undefined, keyboard),
          request.threadId,
        );
        recordSent({
          chatId: request.chatId,
          threadId: request.threadId,
          messageIds,
          text,
          by: sessionBy(),
        });
        // Sending is an answer, like a text reply.
        await answered(request.chatId);
        return {
          messageIds,
          ...(fallback !== undefined && request.chatId < 0 && { fallback }),
          ...(formatFallback !== undefined && { formatFallback }),
          ...(request.replyTo !== undefined &&
            replyFallback === undefined && { repliedTo: request.replyTo }),
          ...(replyFallback !== undefined && { replyFallback }),
        };
      },
    },
    onKept: (role, count) => {
      void keptBoard.update(role, count);
    },
    onSessionsChange: (sessionIds) => {
      // A session that detached or ended no longer waits on its relayed prompts,
      // nor answers the extensions' asks it was handed.
      permissions.sessionsChanged(sessionIds);
      codeCommands.sessionsChanged(sessionIds);
    },
    onAttachedChange: (label, sessionId) => {
      widgets.setDriver(label === undefined ? undefined : `session ${label}`);
      void updateGeneralIntro();
      if (sessionId !== undefined && !queueFlush.stopping) {
        // Watch events queued while none was attached, once the attach is answered.
        clearTimeout(queueFlush.timer);
        queueFlush.timer = setTimeout(() => {
          queueFlush.timer = undefined;
          if (queueFlush.stopping) {
            return;
          }
          const watched = router.flushQueue().catch((error: unknown) => {
            events.warn("watch.flush_failed", "handing queued watch events over failed", {
              error: (error as Error).message,
            });
          });
          const topics = topicQueue.flush().catch((error: unknown) => {
            events.warn("topic_watch.flush_failed", "handing queued topic messages over failed", {
              error: (error as Error).message,
            });
          });
          const running = Promise.all([watched, topics]).then(() => undefined);
          queueFlush.running.add(running);
          void running.finally(() => queueFlush.running.delete(running));
        }, 0);
        queueFlush.timer.unref();
      }
    },
    onCommandsChange: (project) => {
      log(`menu: ${Object.keys(project).length} command(s) from the attached session's project`);
      updateMenus();
    },
    queueMarks,
    redactOwnerMessage: async (messageId, threadId) => {
      // The store first: once its text is blank, no history shows it, even if Telegram refuses.
      if (!store.eraseText(bot.ownerId, messageId, bot.ownerId, threadId)) {
        return false;
      }
      await telegram.callApi("deleteMessage", { chat_id: bot.ownerId, message_id: messageId });
      log(`deleted the owner's message ${messageId}: it held a secret for the runner`);
      return true;
    },
    onRunnerCommandsChange: (offered, session) => {
      if (offered !== runnerCommands.offered) {
        log(
          `menu: the runner's harness commands ${offered ? "added to" : "removed from"} the owner's`,
        );
      }
      if (JSON.stringify(session) !== JSON.stringify(runnerCommands.session)) {
        log(`menu: ${session.length} h_ command(s) from runner sessions`);
      }
      runnerCommands = { offered, session };
      updateMenus();
    },
    transcription: () => transcription.state(),
    ...(deps.onShutdown !== undefined && { onShutdown: deps.onShutdown }),
    log,
  });

  // The owner's runtime settings over the config, and saving them into it.
  const runtimeSettings = new RuntimeSettings({
    bot,
    configFile: deps.configFile ?? defaultConfigPath(),
    allWatch: server.allWatch,
    budgetAlert: {
      configured: () => budgetAlertConfigured,
      adoptConfig: (on) => {
        budgetAlertConfigured = on;
      },
      override: () => store.settings.budgetAlertOverride(),
      clear: () => store.settings.clearBudgetAlert(),
    },
    secretaryChats: {
      configured: () => liveSecretary,
      adoptConfig: (written) => {
        liveSecretary = written;
      },
      overrides: () => store.settings.secretaryChats(),
      defaultOverride: () => store.settings.secretaryDefault(),
      excludeOverrides: () => store.settings.secretaryExcludes(),
      clear: () => {
        store.settings.clearSecretaryChat();
        store.settings.clearSecretaryDefault();
        store.settings.clearSecretaryExclude();
      },
    },
    groupTitle: (chatId) => store.knownGroups().find((group) => group.id === chatId)?.title,
    now,
    log,
  });

  telemetry.observe({
    pollingActive: () => telegram.polling,
    lastPollOkAt: () => telegram.activity?.lastPollOkAt,
    lastUpdateAt: () => telegram.activity?.lastUpdateAt,
    ipcConnections: () => server.connectionCount,
    ipcSessions: () => server.sessions,
    ipcAttached: () => server.isAttached,
    transcriptionQueue: () => transcriber.queued,
    pollsOpen: () => polls.list(true).length,
    adminPending: () => store.admin.pendingActions().length,
    widgets: () => store.widgets.list().length,
    permissionsPending: () => permissions.pending,
    typingActive: () => typing.activeChats,
    budgetWaiting: () => telegram.budgetWaiting ?? 0,
  });
  await server.listen(deps.socketPath);
  if (bot.sandboxes !== undefined) {
    for (const profile of bot.sandboxes.profiles.values()) {
      const socket = sandboxSocketPath(bot.fileKey, profile, path.dirname(deps.socketPath));
      try {
        await server.listenSandbox(profile.name, socket);
        events.info("sandbox.listening", "a sandbox profile's links may connect", {
          profile: profile.name,
          socket,
        });
      } catch (error) {
        events.warn("sandbox.failed", "a sandbox profile's socket could not be opened", {
          profile: profile.name,
          socket,
          error: (error as Error).message,
        });
      }
    }
  }
  if (bot.share !== undefined) {
    const share = bot.share;
    // The owner's own sessions are unaffected by a failure; status and doctor
    // say why, and the switchboard keeps trying every minute.
    await server.startShared(share, deps.shareDeps ?? {}, {
      onListening: () =>
        events.info("share.listening", "sessions of other OS users may connect", {
          socket: share.socket,
          group: share.group,
        }),
      onFailure: (error) =>
        events.warn("share.failed", "the shared socket is not open; trying again every minute", {
          error,
        }),
    });
  }
  updateMenus();
  await menus;
  polls.restore();
  // Dialogs that expired while the switchboard was down get their end runs now.
  dialogs.sweep();
  if (updatesByWebhook === undefined) {
    startPolling();
    replayUpdates();
  }
  // A watched group whose messages the bot can't read (privacy mode on, not an administrator):
  // the owner is told once, until something changes.
  server.allWatchReport().catch((error: unknown) => {
    events.warn("all_watch.check_failed", "the group watch could not be checked", {
      error: (error as Error).message,
    });
  });
  if (inlineConfig !== undefined) {
    // The config's placeholder and feedback win over what /inline set; /inline on|off stays the switch.
    const settings = {
      ...(inlineConfig.placeholder !== undefined && {
        inlineQueryPlaceholder: inlineConfig.placeholder,
      }),
      ...(inlineConfig.feedback !== undefined && { inlineFeedback: inlineConfig.feedback }),
    };
    const handlers = inlineConfig.handlers.size;
    (Object.keys(settings).length === 0 ? Promise.resolve() : telegram.setMySettings(settings))
      .catch((error: unknown) => {
        events.warn("inline.settings_failed", "the inline settings could not be applied", {
          error: (error as Error).message,
        });
      })
      // Inline mode may be off on purpose: the state is recorded, not warned about.
      .then(() => telegram.describeBot())
      .then((me) => {
        const on = me.supportsInlineQueries === true;
        events.info(
          "inline.state",
          on
            ? "inline mode is on"
            : "inline mode is off; /inline on (or the inline tool) turns it on",
          { on, handlers },
        );
      })
      .catch((error: unknown) => {
        events.warn("inline.state_failed", "the inline mode could not be read", {
          error: (error as Error).message,
        });
      });
  }
  // Extensions before the listener and the polls: their endpoints and sources are ready first.
  await extensions.start();
  if (extensions.observed) {
    observe = (event) => extensions.observe(event);
  }
  if (extensions.telegramCommands().length > 0) {
    updateMenus();
  }
  try {
    await apps?.start();
  } catch (error) {
    events.warn("apps.start_failed", "the apps could not be prepared", {
      error: (error as Error).message,
    });
  }
  await webhooks?.start();
  if (updatesByWebhook !== undefined) {
    // Subscribed once the listener is up, so Telegram's first deliveries find it; what the
    // last run left undone goes first.
    startPolling();
    replayUpdates();
  }
  statusBoard?.start(`Switchboard started (teleclaude ${buildLabel(build)}).`, droppedAtStart);
  // Restarts asked for with a notice (restart-notes.ts): reported back now that extensions run.
  deliverRestartNotes({
    notes: store.restartNotes,
    version: buildLabel(build),
    now,
    edit: (chatId, messageId, html) => formPort.edit(chatId, messageId, { html }),
    send: async (chatId, threadId, html) => {
      await formSend(chatId, threadId, { html });
    },
    notify: async (requester, restarted) =>
      requester.kind === "extension"
        ? extensions.restarted(requester.name, restarted)
        : requester.kind === "command"
          ? runRestarted(requester.name, restarted)
          : false,
    log: (event, text, attributes) => events.info(event, text, attributes),
  }).catch((error: unknown) => {
    events.warn("restart.delivery_failed", "restart notes could not be delivered", {
      error: (error as Error).message,
    });
  });
  // Groups heard from before but never recorded: asked about one at a time, in the background.
  membership.backfill(store.groupsWithoutMembership()).catch((error: unknown) => {
    log(`learning group memberships failed: ${(error as Error).message}`);
  });
  // Started once the server is there to deliver timers: what came due while the switchboard
  // was down fires now, once each, marked late.
  jobClock.start();
  // Never blocks start-up: a missing environment installs in the background.
  transcription.start().catch((error: unknown) => {
    log(`transcription: ${(error as Error).message}`);
  });

  return {
    server,
    transcription,
    async stop() {
      queueFlush.stopping = true;
      clearTimeout(queueFlush.timer);
      queueFlush.timer = undefined;
      clearInterval(pruneTimer);
      jobClock.stop();
      clearInterval(alertTimer);
      loopDelay.disable();
      for (const span of adminSpans.values()) {
        span.fail("the switchboard stopped");
        span.end();
      }
      adminSpans.clear();
      for (const backlog of backlogs.values()) {
        clearTimeout(backlog.timer);
      }
      backlogs.clear();
      typing.stopAll();
      recording.stopAll();
      polls.stopAll();
      admin.stopAll();
      botProfile.stopAll();
      permissions.stopAll();
      grantGate.stopAll();
      widgets.stop();
      edits.stop();
      welcome.stop();
      guard.stop();
      // Open forms lose their buttons (a restart forgets them); a slow Telegram doesn't hold the stop.
      await boundedStop(forms.stop(), FORMS_STOP_MS, (error) =>
        log(`ending the open forms failed: ${error.message}`),
      );
      await extensions.stop();
      apps?.stop();
      dialogs.stop();
      codeCommands.stop();
      await webhooks?.close();
      await statusBoard?.close();
      await menus;
      await telegram.stopPolling();
      updateLog?.close();
      await server.close();
      // A hand-over under way ends while the store is still open; what it has
      // not handed over stays queued for the next switchboard.
      await Promise.all(queueFlush.running);
    },
  };
}

/** How long a stopping switchboard waits for its open forms' last edits. */
export const FORMS_STOP_MS = 5_000;

/** Waits for a step of the stop, at most `ms`; a failure is reported, never thrown. */
async function boundedStop(
  step: Promise<void>,
  ms: number,
  failed: (error: Error) => void,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([step.catch((error: unknown) => failed(error as Error)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** A chat's type by its id alone, for a job's run: no message says it. */
function chatTypeOf(chatId: number): string {
  return chatId > 0 ? "private" : String(chatId).startsWith("-100") ? "supergroup" : "group";
}

/** How often a person in setup mode gets their id again. */
export const SETUP_REPLY_INTERVAL_MS = 60 * 1000;

/** The setup-mode answer: the sender's own id, and where it goes. */
export function setupReply(botName: string, userId: number): string {
  return (
    `Setup mode: your Telegram id is ${userId}.\n` +
    `Set it as owner-id for the bot ${botName} in ~/.config/teleclaude/config.yaml ` +
    "(then restart its switchboard). Until then this bot only tells people their id."
  );
}

/** Why a session can't act on a bot in setup mode. */
export function setupModeReason(botName: string): string {
  return (
    `${botName} is in setup mode: it has no owner-id yet, so it only tells people their id. ` +
    "Message the bot privately to learn yours, set it as owner-id in the config, then restart the switchboard."
  );
}
