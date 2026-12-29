import { readFileSync, type Stats, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { inspect } from "node:util";
import { parse } from "yaml";
import {
  DAY_MS as APP_DAY_MS,
  type AppsConfig,
  checkAppId,
  checkFilePath,
  checkMount,
  DEFAULT_MAX_APP_BYTES,
  DEFAULT_MAX_APPS,
  DEFAULT_RELAY_LIMITS,
  DEFAULT_UNUSED_AFTER_MS,
  isDirectLink,
  mountsOverlap,
  type PermanentAppConfig,
  parseAccess,
  parseBytes,
  parseRate,
  type RelayLimits,
} from "./apps.js";
import {
  BOOST_PLACEHOLDERS,
  BOOST_THANKS_ROUTES,
  type BoostConfig,
  type BoostRules,
  type BoostThanks,
  type BoostThanksRoute,
} from "./boosts.js";
import {
  type CodeCommandAccess,
  type CodeCommandLimits,
  type CodeCommandSpec,
  checkEnvNames,
  DEFAULT_CODE_RATE,
  DEFAULT_CODE_TIMEOUT_MS,
  DIALOG_MODES,
  type DialogMode,
  type ProgramCapabilities,
  parseTimeout,
  WIRE_CALLS,
} from "./code-commands.js";
import { PLAN_NAME } from "./custody.js";
import { ACCOUNT_NAME } from "./envoy.js";
import { type ExcludeFilter, parseExclude } from "./exclude.js";
import { type GrantsConfig, parseGrants } from "./grants.js";
import {
  DEFAULT_GUARD_MAX_PER_MINUTE,
  GUARD_DECISIONS,
  GUARD_ROUTES,
  GUARD_SOURCE_KEYS,
  type GuardAnswer,
  type GuardConfig,
  type GuardDecision,
  type GuardNotify,
  type GuardRoute,
  type GuardRules,
  type GuardSourceKey,
} from "./guard.js";
import { checkInlineMenu, INLINE_KEYWORD, type InlineConfig, parseInlineConfig } from "./inline.js";
import { WELCOME_SOURCE_KEYS, type WelcomeSourceKey } from "./join-source.js";
import { MAX_UPLOAD_MAX_BYTES, type OneShotLinksConfig } from "./one-shot-links.js";
import { isReactionEmoji } from "./reactions.js";
import {
  DEFAULT_ROLES,
  FRONT_DESK_DEFINITION,
  FRONT_DESK_ROLE,
  GENERIC_ROLE,
  type InstructionsSource,
  PICK_DEADLINE_MS,
  ROLE_DISPATCHES,
  ROLE_NAME,
  ROLE_OFFLINES,
  ROLE_RESPONSES,
  type RoleDefinition,
  type RoleDispatch,
  type RoleOffline,
  type RolePick,
  type RolesConfig,
  type RoleTools,
} from "./roles.js";
import {
  type LooseRouteSpec,
  looseRouteDefinition,
  type PartialRouteDefinition,
  parseLooseRouteSpec,
  parseRouteRole,
  parseRouteSession,
  parseRouteSpec,
  ROUTE_SPEC_KEYS,
  ROUTES,
  type Route,
  type RouteDefinition,
  RouteError,
  type RouteNames,
  type RouteSpec,
  type RouteSpecOptions,
  routeNames,
} from "./routes.js";
import { parseSandboxes, type SandboxesConfig } from "./sandboxes.js";
import { parseSchedule, type Schedule } from "./schedule.js";
import {
  DEFAULT_SECRETARY_REFUSAL,
  DEFAULT_SECRETARY_ROLE,
  type SecretaryChat,
  type SecretaryConfig,
} from "./secretary.js";
import { parseFilter } from "./session-filter.js";
import { type InstructionsFromEntry, PEOPLE_ACCESS, TRIGGER_KINDS } from "./session-trust.js";
import {
  coveredByUsers,
  DEFAULT_RELAY_COMMAND,
  type RemoteConfig,
  SHARE_ENTRY,
  type ShareConfig,
  SSH_DESTINATION,
  type SshRemote,
} from "./share.js";
import {
  MOVED_NOTES,
  type MovedNote,
  normalizeTag,
  TAG_FROM,
  TAG_ROUTES,
  type TagActions,
  type TagFrom,
  type TagRoute,
  type TagStrangerRoute,
  type TagWatch,
} from "./tags.js";
import { TOPIC_EVENTS, type TopicEventName, type TopicWatch } from "./topic-watch.js";
import {
  checkUnknownKeys,
  collectUnknownKeys,
  noteWarning,
  setWarningScope,
} from "./unknown-keys.js";
import {
  DEFAULT_GITHUB_BUDGET_PER_HOUR,
  DEFAULT_GITHUB_EVENTS,
  DEFAULT_WATCH_INTERVAL_MS,
  DEFAULT_WATCH_TEXT,
  GITHUB_ANONYMOUS_LIMIT_PER_HOUR,
  GITHUB_EVENTS,
  type GithubEventName,
  type GithubWatchConfig,
  githubRequestsPerHour,
  isPolled,
  MIN_WATCH_INTERVAL_MS,
  type RepoWatch,
  WATCH_PLACEHOLDERS,
  type WatchConfig,
} from "./watch.js";
import { LOOPBACK_HOSTS, type WebhooksConfig } from "./webhooks.js";
import {
  DEFAULT_WELCOME_MAX_PER_MINUTE,
  MAX_WELCOME_RETENTION_MS,
  unknownPlaceholders,
  WELCOME_LEVELS,
  WELCOME_PLACEHOLDERS,
  WELCOME_ROUTES,
  type WelcomeAnswer,
  type WelcomeConfig,
  type WelcomeLevel,
  type WelcomeRoute,
  type WelcomeRules,
  type WelcomeVisibility,
} from "./welcome.js";
import { parseWidgetsConfig, WidgetError, type WidgetsConfig } from "./widgets.js";

/**
 * User-level configuration: `~/.config/teleclaude/config.yaml`.
 *
 * ```yaml
 * telegram:
 *   my_bot:                 # bot name: letters, digits, _ and -
 *     api-key: "123:ABC…"   # token from BotFather
 *     owner-id: 123456789   # numeric Telegram user ID of the only accepted sender
 *                           # (left out: setup mode, the bot only tells people their id)
 * telegram-test:            # optional; bots on Telegram's test server, named test:<name>
 *   my_bot: { api-key: "…", owner-id: 987654 }
 * default-bot: my_bot       # optional; needed only with several bots
 * retention: 1w             # optional; how long messages are kept (also per bot)
 * stale-after: 10m          # optional; older messages are kept, not acted on (also per bot)
 * confirm: destructive      # optional; which admin actions wait for the owner's OK (also per bot)
 *
 * A bot may also set defaults for delegating its messages (see `DelegateConfig`):
 *     delegation:
 *       mode: delegate+triage
 *       delegate: { instructions-file: ~/.config/teleclaude/agents/my_bot.md, model: haiku }
 *       triage: { instructions: Answer greetings and pings., model: haiku }
 * projects:                 # optional; which bot a project (and its worktrees) uses
 *   ~/src/some-project: my_bot
 * ```
 *
 * The file holds bot tokens, so it must be readable by its owner only.
 *
 * Bots a manager bot created (Bot Management Mode) are kept apart, in
 * `managed-bots.yaml` next to it, which teleclaude writes itself: the same
 * sections, with `api-key`, `owner-id` and `managed-by` per bot. A bot named in
 * config.yaml wins over a managed one of the same name.
 */

/** Allowed bot names; a name is also used in socket and lock file names. */
export const BOT_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Which Telegram a bot lives on: the real one, or Telegram's separate test
 * server (its own accounts, bots and BotFather; nothing shared).
 */
export type BotEnvironment = "production" | "test";

/** Config section per environment. */
export const ENVIRONMENT_SECTIONS: readonly [string, BotEnvironment][] = [
  ["telegram", "production"],
  ["telegram-test", "test"],
];

/**
 * A bot's identity as commands, tools, `projects:` and `default-bot` name it:
 * `name` on production, `test:name` on the test server. A plain name always
 * means production.
 */
export function canonicalBotName(environment: BotEnvironment, name: string): string {
  return environment === "test" ? `test:${name}` : name;
}

/**
 * The bot's part of file names (socket, lock, logs, store, telemetry):
 * production keeps its plain name, so nothing moves; test bots get
 * `test.<name>`. A dot never appears in a bot name, so the two can't collide,
 * and unlike `:` it is safe in file names on macOS too.
 */
export function botFileKey(environment: BotEnvironment, name: string): string {
  return environment === "test" ? `test.${name}` : name;
}

export const TOKEN = /^\d+:[A-Za-z0-9_-]{20,}$/;

/** Where a bot's Bot API calls go unless `telegram.api-root` names another root. */
export const DEFAULT_API_ROOT = "https://api.telegram.org";

/**
 * A tenant's key, given by its router (docs/design/tenants.md#keys): `t_<tenant>_<random>`,
 * the random part 256 bits in base64url. It goes where the bot token would.
 */
export const TENANT_KEY = /^t_[A-Za-z0-9-]{1,64}_[A-Za-z0-9_-]{43,}$/;

/** Where the bot's Bot API calls go: `telegram.api-root`, else Telegram's own. */
export function apiRootOf(bot: { telegram?: TelegramSettings }): string {
  return bot.telegram?.apiRoot ?? DEFAULT_API_ROOT;
}

/** Whether the bot is a tenant of a router: its api-key is a tenant's key, not a bot token. */
export function isTenant(bot: { token: Secret }): boolean {
  return TENANT_KEY.test(bot.token.reveal());
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How old an arriving message may be before it counts as backlog, when the config sets none. */
export const DEFAULT_STALE_AFTER_MS = 10 * 60 * 1000;

/** Message retention when the config sets none. */
export const DEFAULT_RETENTION_MS = 7 * DAY_MS;

const DURATION_UNITS: Record<string, number> = {
  h: 60 * 60 * 1000,
  d: DAY_MS,
  w: 7 * DAY_MS,
  m: 30 * DAY_MS, // months, approximated as 30 days
  y: 365 * DAY_MS,
};

/** Parses a duration such as `12h`, `1d`, `1w`, `2m` (months) or `1y` into milliseconds. */
export function parseDuration(value: unknown, where = "duration"): number {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([hdwmy])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const unit = DURATION_UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (unit === undefined || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ConfigError(`${where} must be a duration such as 12h, 1d, 1w, 2m (months) or 1y`);
  }
  return amount * unit;
}

/** Formats milliseconds in the largest config unit that divides them exactly (e.g. `1w`). */
export function formatDuration(ms: number): string {
  for (const unit of ["y", "m", "w", "d", "h"]) {
    const size = DURATION_UNITS[unit] as number;
    if (ms >= size && ms % size === 0) {
      return `${ms / size}${unit}`;
    }
  }
  return `${Math.round(ms / 1000)}s`;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

/** Holds a secret value so it is never printed, logged or serialised by accident. */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  /** The secret itself. Pass it straight to the API that needs it. */
  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return "[redacted]";
  }

  toJSON(): string {
    return "[redacted]";
  }

  [inspect.custom](): string {
    return "Secret([redacted])";
  }
}

export interface BotConfig {
  /** The canonical name: `name` on production, `test:name` on the test server. */
  name: string;
  /** Which Telegram the bot lives on. */
  environment: BotEnvironment;
  /** The name as written in its config section (without `test:`). */
  configName: string;
  /** The bot's part of file names; see {@link botFileKey}. */
  fileKey: string;
  token: Secret;
  /**
   * The owner's Telegram user id; 0 in setup mode (no `owner-id` configured),
   * where nobody is the owner and the bot only tells people their own id.
   */
  ownerId: number;
  /** No owner configured yet: the bot answers people with their own id and does nothing else. */
  setupMode: boolean;
  /** How long received messages are kept, in milliseconds. */
  retentionMs: number;
  /**
   * Messages older than this when they arrive (a backlog Telegram kept while
   * the bot was offline) are stored but not acted on; 0 turns that off.
   */
  staleAfterMs: number;
  /** Defaults for delegating the bot's messages (`delegation:`), if configured. */
  delegate?: DelegateConfig;
  /** Telegram commands for the bot's menu, by name (without the slash). */
  commands: ReadonlyMap<string, CommandConfig>;
  /** Voice note transcription, when set up (opt-in). */
  transcribe?: TranscribeConfig;
  /** Which admin actions a session asks for wait for the owner's confirmation in Telegram. */
  confirm: ConfirmPolicy;
  /** Where and how much the switchboard logs (OpenTelemetry files; never delivered anywhere). */
  telemetry: TelemetryConfig;
  /** Defaults for handling widget requests (who answers them). */
  widgets?: WidgetsConfig;
  /** How long pinned messages are kept in the store (ms); undefined = forever. */
  pinnedRetentionMs?: number;
  /** How long daily token roll-ups (metering) are kept (ms); undefined = forever. */
  usageRetentionMs?: number;
  /** Whose pins mark messages as pinned: the owner, people with access, or anyone. */
  pinsFrom: PinsFrom;
  /** A reaction emoji that marks a message to keep forever (opt-in; owner and allowed users only). */
  keepReaction?: string;
  /**
   * The switchboard's lifecycle notices (attached, detached, disconnected,
   * restarting, the offline backlog) go without a sound (`quiet-notices`, default true).
   */
  quietNotices: boolean;
  /**
   * In private chats with topics, keep a General topic (and a Status topic in
   * the owner's chat, for the status message) and send there what names no
   * topic (`dm-topics`, default true). `false` turns it off; `{ status: false }`
   * keeps General but no Status topic (what would go there goes to General).
   */
  dmTopics?: false | { status: false };
  /**
   * What happens to a message for a session that is away, with several
   * sessions attached (#225; `offline`): `hold` (the default) keeps it until
   * the session attaches again; `front-desk` gives it to the front desk,
   * marked as meant for that session. A session's own setting wins. Presses,
   * votes and app events for an away session are always held.
   */
  offline?: "front-desk";
  /**
   * Stream the attached session's working text into a Telegram draft in the
   * private chat it is answering (`stream-drafts`, default false), until its
   * reply replaces it. Private chats only: Telegram has no drafts elsewhere.
   */
  streamDrafts?: boolean;
  /** The runner (`teleclaude run`) of sessions on this bot (`runner:`). */
  runner?: RunnerConfig;
  /**
   * How often sessions measure their periodic facts (`facts:`,
   * docs/design/session-metadata.md); the defaults when unset.
   */
  facts?: FactsConfig;
  /**
   * The roles sessions may hold on this bot (`roles:`, docs/design/roles.md):
   * the default role and the defined ones. Unset: only the built-in front
   * desk, default generic (`DEFAULT_ROLES`).
   */
  roles?: RolesConfig;
  /**
   * Claude Code's permission prompts in the attached session are also put to
   * the owner in Telegram (`permission-relay`, default false); the first
   * answer, there or in the app, counts.
   */
  permissionRelay: boolean;
  /** How long a relayed prompt waits for the owner in Telegram (`permission-relay-timeout`). */
  permissionRelayTimeoutMs: number;
  /**
   * Whether the owner is told when a session's usage window reaches warning
   * and critical (`budget-alert`, default false); the owner's `/budget_alert`
   * wins over it until `settings save` writes it here.
   */
  budgetAlert?: boolean;
  /**
   * Start the switchboard in its own transient systemd scope where systemd runs
   * (`switchboard: { scope }`, default true), so restarting the service that
   * started it doesn't stop it; elsewhere it starts directly either way.
   */
  switchboardScope: boolean;
  /** Owner alerts in Telegram when the switchboard is in trouble (`alerts:`). */
  alerts: AlertsConfig;
  /** Hashtags the bot watches (`tags:`), in config order. */
  tags: readonly TagWatch[];
  /**
   * Loop guards for peer bots (`peers:`); which bots are peers is kept in the
   * store and managed with /allow and /revoke. Defaults when absent.
   */
  peers?: PeerLimits;
  /**
   * Secretary mode (`secretary:`, docs/secretary.md): the chats of the owner's
   * account connection that go to the secretary role. Absent: connections are
   * discovered and reported, their messages neither recorded nor routed.
   */
  secretary?: SecretaryConfig;
  /**
   * One status message in the owner's chat, edited in place, instead of a
   * message per lifecycle notice (`status-message`, default on). Absent means
   * off (bots built in code, such as tests); the config file always sets it.
   */
  statusMessage?: StatusMessageConfig;
  /**
   * Edits of messages a session got (`deliver-edits`, off by default; #214):
   * passed on to that session when a small model finds the meaning changed.
   */
  deliverEdits?: DeliverEditsConfig;
  /** The manager bot that created it, for bots that come from `managed-bots.yaml`. */
  managedBy?: string;
  /**
   * Messages from people without access that address the bot (`strangers:`):
   * a fixed refusal or silence, never the session, and a request to the owner.
   * Absent means as before (bots built in code, such as tests): a refusal in
   * private chats, silence in groups, no request; the config file always sets it.
   */
  strangers?: StrangersConfig;
  /**
   * Where private chats of people with access (not the owner's) go (`dms:`,
   * #225): a session by name for everyone, and per user; unset, the front desk.
   */
  dms?: DmsConfig;
  /**
   * Welcome messages when someone joins a group (`welcome:`). They take
   * effect only where Telegram lets the bot send welcome messages (an
   * administrator with `can_send_welcome_messages`).
   */
  welcome?: WelcomeConfig;
  /**
   * Group boosts (`boosts:`): optional thanks to the booster and notice to the
   * owner; both off by default. Boosts are recorded either way.
   */
  boosts?: BoostConfig;
  /**
   * How the bot answers requests to join a group (`guard:`): approve, decline
   * or queue, by standing, from settings or by a small model. Telegram's
   * setting is the king: it applies where the group made the bot its guard,
   * or where the bot is an administrator with the "invite users" right.
   */
  guard?: GuardConfig;
  /**
   * Watches (`watch:`): sources outside Telegram the switchboard follows, routed
   * like tags. Opt-in; the first source polls public GitHub repositories.
   */
  watch?: WatchConfig;
  /**
   * An HTTP listener for deliveries from outside (`webhooks:`, private config
   * file only): GitHub's, for `watch:` repositories with `source: webhook`.
   */
  webhooks?: WebhooksConfig;
  /**
   * Mini Apps (`apps:`): served on this bot's webhook listener, which it
   * needs; scratch apps sessions publish and permanent apps from the config.
   */
  apps?: AppsConfig;
  /**
   * The bot's Telegram connection (`telegram:`): how its updates come in
   * (`updates`: the long poll, or webhooks on the listener at its public
   * URL, `webhooks.public-url`). Left out: the long poll.
   */
  telegram?: TelegramSettings;
  /**
   * Extensions (`extensions:`, docs/design/extensions.md): each one named
   * there is on for the bot, with its section as written; the extension
   * validates it when the switchboard loads it.
   */
  extensions?: ExtensionSection[];
  /**
   * Where extensions load from instead of the bundled ones (`extension-paths:`,
   * docs/design/extensions.md): extension name to an absolute folder holding
   * its built module (`index.mjs`). Only in the private config file, never a
   * settings file: it names code the switchboard runs.
   */
  extensionPaths?: ReadonlyMap<string, string>;
  /** Inline mode (`inline:`): what `@bot <query>` answers in any chat (#184). */
  inline?: InlineConfig;
  /** `jobs`: programs run on a schedule (docs/jobs.md), by name; unset: none. */
  jobs?: ReadonlyMap<string, JobConfig>;
  /**
   * A second, shared socket for sessions of other OS users on this host
   * (`share:`, #225 step 12; see src/shared/share.ts). Off by default.
   */
  share?: ShareConfig;
  /**
   * The bot's switchboard is another OS user's (`remote:`): sessions connect to
   * its shared socket and never start, restart or stop it. Such a bot has no
   * token here (`token` is empty) and its settings come from the switchboard.
   */
  remote?: RemoteConfig;
  /**
   * Creators and sandbox profiles (`creators:`, `sandboxes:`;
   * docs/design/sandboxes.md): people whose messages are instructions in
   * their own sandbox, and what the sandbox sessions may reach.
   */
  sandboxes?: SandboxesConfig;
  /**
   * Grants given in advance (`grants:`, docs/design/model-tools.md#config):
   * by capability, the calls a model tool may make with no prompt to the owner.
   */
  grants?: GrantsConfig;
  /**
   * The bot's custody plans (`custody: { plans }`, docs/configuration.md#the-bots-plans): the
   * plans its runners' sessions may run on, by name, in order; each runner finds them in its own
   * user's custodian. Absent: each runner's own `custody.plans`, as before.
   */
  custody?: BotCustody;
  /**
   * The bot uses a Telegram account of its owner's through the envoy (`envoy: { account }`,
   * docs/envoy.md): the envoy's link for that account is taken only when this names it. Absent:
   * nothing of the account reaches the bot.
   */
  envoy?: BotEnvoy;
}

/** A bot's `envoy:`. */
export interface BotEnvoy {
  /** The account of the owner's `envoy.yaml` the bot uses. */
  account: string;
  /**
   * `lazy-backfill:` (docs/envoy.md#lazy-backfill): a chat's history backfilled when a person's
   * first message in it comes through secretary mode; it wins over the owner's `/backfill`
   * setting. Absent: the owner's setting (off until they turn it on).
   */
  lazyBackfill?: LazyBackfill;
}

/**
 * The lazy backfill's setting: off, or on reading back `spanMs` (none: the whole history). As
 * the config and the stored setting write it: `off`, `full`, or a duration (`1y`).
 */
export type LazyBackfill = { on: false } | { on: true; spanMs?: number };

/** `off`, `full` or a duration, read; throws a ConfigError naming `where` otherwise. */
export function parseLazyBackfill(value: unknown, where: string): LazyBackfill {
  if (value === false || value === "off") {
    return { on: false };
  }
  if (value === "full") {
    return { on: true };
  }
  if (typeof value === "string" && /^\s*\d+\s*[hdwmy]\s*$/i.test(value)) {
    return { on: true, spanMs: parseDuration(value, where) };
  }
  throw new ConfigError(`${where} must be off, full, or a span such as 3m or 1y`);
}

/** The lazy backfill's setting as the config and the stored setting write it. */
export function formatLazyBackfill(setting: LazyBackfill): string {
  return !setting.on
    ? "off"
    : setting.spanMs === undefined
      ? "full"
      : formatDuration(setting.spanMs);
}

/** `envoy: { account }` in a bot's section; undefined when absent. */
export function parseBotEnvoy(value: unknown, where: string): BotEnvoy | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping (account: <name>)`);
  }
  const entry = value as Record<string, unknown>;
  rejectUnknownKeys(entry, ["account", "lazy-backfill"], where);
  const account = entry.account;
  if (typeof account !== "string" || !ACCOUNT_NAME.test(account)) {
    throw new ConfigError(
      `${where}.account must name an account of envoy.yaml (letters, digits, _ and -, at most 64)`,
    );
  }
  const lazy = entry["lazy-backfill"];
  return {
    account,
    ...(lazy !== undefined &&
      lazy !== null && { lazyBackfill: parseLazyBackfill(lazy, `${where}.lazy-backfill`) }),
  };
}

/** What happens to a message from someone without access that addresses the bot. */
export type StrangerRoute = "refuse" | "ignore";
export const STRANGER_ROUTES: readonly StrangerRoute[] = ["refuse", "ignore"];

/** The settings of `strangers:` that a group may override. */
export interface StrangerRules {
  /** refuse (default): a fixed answer, ephemeral in groups; ignore: nothing. */
  route: StrangerRoute;
  /** The refusal; the switchboard's default text when absent. */
  refusal?: string;
  /** At most this many refusals per person per hour; after that, silence. */
  ratePerHour: number;
}

/** The `strangers:` section of a bot. */
export interface StrangersConfig extends StrangerRules {
  /** Ask the owner, once per person, whether to give them access (`ask-owner`, default true). */
  askOwner: boolean;
  /** Per-group overrides (`groups:`), by chat id. */
  groups: ReadonlyMap<number, StrangerRules>;
}

/**
 * How other people's private chats are handled (`dms:` `route:`): by the
 * session (`agent`), a triage model or a delegate with their instructions, or
 * by the switchboard alone (`deterministic`: `response` and/or `photo`, as a
 * command's).
 */
export interface DmRoute {
  route: Route;
  instructions?: string;
  model?: string;
  response?: string;
  photo?: string;
}

/** One level of `dms:`: everyone's private chats, or one user's. */
export interface DmsLevel {
  /** The session they go to, by name; unset: the front desk (or the level below). */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
  /** How they are handled; unset: as any message (the bot's delegation). */
  route?: DmRoute;
}

/** The `dms:` section: the session and route other people's private chats get. */
export interface DmsConfig extends DmsLevel {
  /** Per user id, over the section's own `session` and `route` (each on its own). */
  users: ReadonlyMap<number, DmsLevel>;
}

/**
 * The session or role a user's private chat goes to by the `dms:` config: the
 * user's own entry's, else the section's; empty when neither names one.
 */
export function dmSession(config: DmsConfig | undefined, userId: number): RouteNames {
  if (config === undefined) {
    return {};
  }
  const own = routeNames(config.users.get(userId));
  return own.session !== undefined || own.role !== undefined ? own : routeNames(config);
}

/**
 * The route a user's private chat takes by the `dms:` config, if it sets one,
 * with `key`: whose setting it is (`all`, or the user id), so helpers with
 * different instructions stay apart.
 */
export function dmRoute(
  config: DmsConfig | undefined,
  userId: number,
): (DmRoute & { key: string }) | undefined {
  if (config === undefined) {
    return undefined;
  }
  const own = config.users.get(userId)?.route;
  if (own !== undefined) {
    return { ...own, key: String(userId) };
  }
  return config.route === undefined ? undefined : { ...config.route, key: "all" };
}

export const DEFAULT_STRANGERS: StrangersConfig = {
  route: "refuse",
  ratePerHour: 3,
  askOwner: true,
  groups: new Map(),
};

/** The rules for strangers in one chat: the group's override, else the bot's. */
export function strangerRules(config: StrangersConfig, chatId: number): StrangerRules {
  return config.groups.get(chatId) ?? config;
}

/** The `status-message` setting of a bot. */
export interface StatusMessageConfig {
  /** false sends a message per lifecycle notice, as before. */
  enabled: boolean;
  /** Pin the status message (silently) when the bot can. */
  pin: boolean;
  /** A session disconnected this long gets one silent line of its own (ms); 0 = never. */
  disconnectedAfterMs: number;
}

export const DEFAULT_STATUS_MESSAGE: StatusMessageConfig = {
  enabled: true,
  pin: true,
  disconnectedAfterMs: 10 * 60 * 1000,
};

/** The `deliver-edits` setting of a bot (docs/messages.md#edited-messages). */
export interface DeliverEditsConfig {
  /** Edits of one message within this long of each other count as one: the last wins (ms). */
  debounceMs: number;
  /** The small model that decides whether an edit changes the meaning. */
  model: string;
}

export const DEFAULT_DELIVER_EDITS: DeliverEditsConfig = {
  debounceMs: 30 * 1000,
  model: "haiku",
};

/** The `peers:` section of a bot: how many peer-bot messages reach the session. */
export interface PeerLimits {
  /** At most this many peer messages delivered per chat per minute (`rate-per-minute`). */
  ratePerMinute: number;
  /** At most this many exchanges (bots answering each other) in a chat with no person writing (`max-chain`). */
  maxChain: number;
}

export const DEFAULT_PEER_LIMITS: PeerLimits = { ratePerMinute: 10, maxChain: 6 };

/** What the switchboard alerts the owner about. */
export type AlertKind = "polling" | "telegram-errors" | "transcription" | "store";

export const ALERT_KINDS: readonly AlertKind[] = [
  "polling",
  "telegram-errors",
  "transcription",
  "store",
];

/** The `alerts:` section of a bot: which kinds are on, and how often each may repeat. */
export interface AlertsConfig {
  kinds: Readonly<Record<AlertKind, boolean>>;
  /** After an alert, the same kind isn't sent again for this long. */
  cooldownMs: number;
  /**
   * Another configured bot (its name) that tells the owner what this bot can't: that
   * Telegram's flood control mutes it for longer than `cooldownMs` (`alerts.via`).
   */
  via?: string;
}

export const DEFAULT_ALERTS: AlertsConfig = {
  kinds: { polling: true, "telegram-errors": true, transcription: true, store: true },
  cooldownMs: 30 * 60 * 1000,
};

/** How long a relayed permission prompt waits for the owner by default. */
export const DEFAULT_PERMISSION_RELAY_TIMEOUT_MS = 10 * 60 * 1000;

/** Whose pins count (`pins-from`). */
export type PinsFrom = "owner" | "allowed" | "anyone";
export const PINS_FROM: readonly PinsFrom[] = ["owner", "allowed", "anyone"];

/** How long daily token roll-ups are kept by default (`usage-retention`). */
export const DEFAULT_USAGE_RETENTION_MS = 365 * DAY_MS;

/** `pinned-retention`: a duration, or `forever` (the default). */
function parsePinnedRetention(value: unknown, where: string): number | undefined {
  if (value === undefined || value === "forever") {
    return undefined;
  }
  return parseDuration(value, where);
}

function parsePinsFrom(value: unknown, where: string): PinsFrom {
  if (value === undefined) {
    return "allowed";
  }
  if (typeof value !== "string" || !(PINS_FROM as readonly string[]).includes(value)) {
    throw new ConfigError(`${where} must be one of ${PINS_FROM.join(", ")}`);
  }
  return value as PinsFrom;
}

/** The keep reaction when `keep-reaction: true`: Telegram has no 📌 among its reactions. */
export const DEFAULT_KEEP_REACTION = "✍";

/**
 * `keep-reaction`: one of Telegram's reaction emoji or `custom:<id>`; true for
 * the default (✍); false/off (the default) for none.
 */
function parseKeepReaction(value: unknown, where: string): string | undefined {
  if (value === undefined || value === false || value === "off") {
    return undefined;
  }
  if (value === true) {
    return DEFAULT_KEEP_REACTION;
  }
  // Telegram sends its emoji without the emoji variation selector.
  const emoji = typeof value === "string" ? value.trim().replaceAll("\uFE0F", "") : "";
  if (!isReactionEmoji(emoji) && !/^custom:\d+$/.test(emoji)) {
    throw new ConfigError(
      `${where} must be one of Telegram's reaction emoji (such as "${DEFAULT_KEEP_REACTION}"; ` +
        "📌 is not one), custom:<id> for a custom emoji, true or off",
    );
  }
  return emoji;
}

/** The `widgets:` section, with config errors reported as such. */
function parseWidgets(value: unknown, where: string, baseDir: string | undefined): WidgetsConfig {
  try {
    return parseWidgetsConfig(value, where, (file, at) => readInstructionsFile(file, at, baseDir));
  } catch (error) {
    if (error instanceof WidgetError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}

/**
 * Admin actions that wait for the owner's confirmation: `destructive` ones
 * (deleting, banning, restricting, promoting…), `always` every change, or
 * `never` (the bot acts on its own, for fully autonomous setups).
 */
export type ConfirmPolicy = "destructive" | "always" | "never";

export const CONFIRM_POLICIES: readonly ConfirmPolicy[] = ["destructive", "always", "never"];

/** The `telemetry:` section: where the switchboard writes its OpenTelemetry logs. */
export interface TelemetryConfig {
  /** The folder for the OTLP/JSON files; unset: the platform's state folder. */
  dir?: string;
  /** How much detail: debug logs more events, never more content. */
  logLevel: "debug" | "info" | "warn" | "error";
  /** Log people's display names (first and last name); usernames and group names are always logged. */
  includeNames: boolean;
  /**
   * Put people's Telegram ids, and the chats and topics work came from, on the
   * token metrics and the metered requests' spans (docs/metering.md#opentelemetry);
   * off by default.
   */
  includeUserIds: boolean;
  /** Rotate the log file past this many bytes. */
  logMaxBytes: number;
  /** How many rotated files to keep besides the current one. */
  logFiles: number;
  /** Write OpenTelemetry metrics snapshots (on by default). */
  metrics: boolean;
  /** How often a metrics snapshot is written, in milliseconds. */
  metricsIntervalMs: number;
  /** Write OpenTelemetry trace spans (off by default). */
  traces: boolean;
}

export const DEFAULT_TELEMETRY: TelemetryConfig = {
  logLevel: "info",
  includeNames: false,
  includeUserIds: false,
  logMaxBytes: 5 * 1024 * 1024,
  logFiles: 3,
  metrics: true,
  metricsIntervalMs: 30_000,
  traces: false,
};

/** Intervals such as 30s, 2min or 90 (seconds); 5 seconds to 1 hour. */
function parseInterval(value: unknown, where: string): number {
  let seconds: number | undefined;
  if (typeof value === "number" && Number.isFinite(value)) {
    seconds = value;
  } else if (typeof value === "string") {
    const match = /^\s*(\d+)\s*(s|sec|min)?\s*$/i.exec(value);
    if (match !== null) {
      seconds = Number(match[1]) * ((match[2] ?? "s").toLowerCase() === "min" ? 60 : 1);
    }
  }
  if (seconds === undefined || seconds < 5 || seconds > 3600) {
    throw new ConfigError(`${where} must be an interval from 5s to 60min, such as 30s or 2min`);
  }
  return Math.round(seconds * 1000);
}

const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

/** Sizes such as 5MiB, 512KiB, 1048576 (bytes). */
function parseSize(value: unknown, where: string): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 64 * 1024) {
    return value;
  }
  const match =
    typeof value === "string" ? /^\s*(\d+)\s*(KiB|MiB|GiB|K|M|G)?\s*$/i.exec(value) : null;
  if (match !== null) {
    const unit = (match[2] ?? "").toLowerCase().charAt(0);
    const factor = unit === "k" ? 1024 : unit === "m" ? 1024 ** 2 : unit === "g" ? 1024 ** 3 : 1;
    const bytes = Number(match[1]) * factor;
    if (bytes >= 64 * 1024) {
      return bytes;
    }
  }
  throw new ConfigError(`${where} must be a size of at least 64KiB, such as 5MiB`);
}

function parseTelemetry(value: unknown, base: TelemetryConfig, where: string): TelemetryConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(
    map,
    [
      "dir",
      "log-level",
      "include-names",
      "include-user-ids",
      "log-max-size",
      "log-files",
      "metrics",
      "metrics-interval",
      "traces",
    ],
    where,
  );
  const out: TelemetryConfig = { ...base };
  if (map.dir !== undefined) {
    if (typeof map.dir !== "string" || map.dir.trim() === "") {
      throw new ConfigError(`${where}.dir must be a folder path`);
    }
    const dir = expandHome(map.dir.trim());
    if (!path.isAbsolute(dir)) {
      throw new ConfigError(`${where}.dir must be absolute (or start with ~/)`);
    }
    out.dir = dir;
  }
  if (map["log-level"] !== undefined) {
    if (
      typeof map["log-level"] !== "string" ||
      !(LOG_LEVELS as readonly string[]).includes(map["log-level"])
    ) {
      throw new ConfigError(`${where}.log-level must be one of ${LOG_LEVELS.join(", ")}`);
    }
    out.logLevel = map["log-level"] as TelemetryConfig["logLevel"];
  }
  if (map["include-names"] !== undefined) {
    if (typeof map["include-names"] !== "boolean") {
      throw new ConfigError(`${where}.include-names must be true or false`);
    }
    out.includeNames = map["include-names"];
  }
  if (map["include-user-ids"] !== undefined) {
    if (typeof map["include-user-ids"] !== "boolean") {
      throw new ConfigError(`${where}.include-user-ids must be true or false`);
    }
    out.includeUserIds = map["include-user-ids"];
  }
  if (map["log-max-size"] !== undefined) {
    out.logMaxBytes = parseSize(map["log-max-size"], `${where}.log-max-size`);
  }
  if (map["log-files"] !== undefined) {
    const files = map["log-files"];
    if (typeof files !== "number" || !Number.isSafeInteger(files) || files < 0 || files > 20) {
      throw new ConfigError(`${where}.log-files must be a whole number from 0 to 20`);
    }
    out.logFiles = files;
  }
  for (const key of ["metrics", "traces"] as const) {
    if (map[key] !== undefined) {
      if (typeof map[key] !== "boolean") {
        throw new ConfigError(`${where}.${key} must be true or false`);
      }
      out[key] = map[key];
    }
  }
  if (map["metrics-interval"] !== undefined) {
    out.metricsIntervalMs = parseInterval(map["metrics-interval"], `${where}.metrics-interval`);
  }
  return out;
}

function parseConfirm(value: unknown, where: string): ConfirmPolicy {
  if (typeof value !== "string" || !(CONFIRM_POLICIES as readonly string[]).includes(value)) {
    throw new ConfigError(`${where} must be one of ${CONFIRM_POLICIES.join(", ")}`);
  }
  return value as ConfirmPolicy;
}

/** Where speech-to-text runs: a teleclaude-managed environment, or the user's own command. */
export type TranscribeConfig = (ManagedTranscribe | CommandTranscribe) & TranscribeBehaviour;

/** A complete managed transcription config. */
export type ManagedTranscribeConfig = ManagedTranscribe & TranscribeBehaviour;

/** A per-user Python environment teleclaude installs and removes itself. */
export interface ManagedTranscribe {
  kind: "managed";
  /** The environment's folder (absolute). */
  venv: string;
  model: string;
  device: TranscribeDevice;
  /** Install NVIDIA's CUDA libraries into the environment: always, never, or when a GPU is found. */
  gpuLibraries: "auto" | boolean;
  language?: string;
}

/**
 * A bot's `dm-topics`: true (the default), false, or a map turning off the
 * owner's Status topic (`status: false`).
 */
function parseDmTopics(value: unknown, where: string): boolean | { status: false } {
  if (value === undefined || value === true) {
    return true;
  }
  if (value === false) {
    return false;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const entries = Object.entries(value);
    for (const [key, item] of entries) {
      if (key !== "status") {
        throw new ConfigError(`${where}: dm-topics has an unknown key: ${key}`);
      }
      if (typeof item !== "boolean") {
        throw new ConfigError(`${where}: dm-topics.status must be true or false`);
      }
    }
    return (value as { status?: boolean }).status === false ? { status: false } : true;
  }
  throw new ConfigError(`${where}: dm-topics must be true, false or a map (status: false)`);
}

/** A command the user installed: an argument list, `{input}` standing for the audio file. */
export interface CommandTranscribe {
  kind: "command";
  command: readonly string[];
}

export type TranscribeDevice = "auto" | "cuda" | "cpu";

/** How transcription is used once it can run. */
export interface TranscribeBehaviour {
  /** Delivered notes up to this long are transcribed on arrival; unset: on request only. */
  autoMaxMs?: number;
  videoNotes: boolean;
  /** Longer notes are never transcribed. */
  maxDurationMs: number;
  /** The command is stopped after this long. */
  timeoutMs: number;
}

export const DEFAULT_TRANSCRIBE_VENV = "~/.local/share/teleclaude/whisper";
export const DEFAULT_TRANSCRIBE_MODEL = "large-v3-turbo";
const DEFAULT_TRANSCRIBE_MAX_DURATION_MS = 10 * 60 * 1000;
const DEFAULT_TRANSCRIBE_TIMEOUT_MS = 5 * 60 * 1000;

/** The kinds of chat a command may be used in: private chats, groups (and supergroups), or both. */
export type CommandWhere = "private" | "groups" | "all";

/**
 * Whether a command may be used in this kind of chat: by its `where`, else
 * by `fallback` (`all` for people with access, `private` for people reaching
 * an `any` command without it).
 */
export function commandUsableIn(
  where: CommandWhere | undefined,
  chatType: string,
  fallback: CommandWhere = "all",
): boolean {
  const usable = where ?? fallback;
  return usable === "all" || usable === (chatType === "private" ? "private" : "groups");
}

/** Parses `where:`: private, groups, all, or a list of private and groups. */
function parseCommandWhere(value: unknown, at: string): CommandWhere {
  const kinds = Array.isArray(value) ? value : [value];
  if (
    kinds.length === 0 ||
    !kinds.every((kind) => kind === "private" || kind === "groups" || kind === "all")
  ) {
    throw new ConfigError(
      `${at} must be private, groups, all, or a list of them (such as [private, groups])`,
    );
  }
  if (kinds.includes("all") || (kinds.includes("private") && kinds.includes("groups"))) {
    return "all";
  }
  return kinds[0] as CommandWhere;
}

/** A Telegram command of the bot (not a Claude Code command). */
export interface CommandConfig {
  /** Shown in Telegram's command menu. */
  description: string;
  /** If set, the switchboard answers with this text; otherwise the command goes to the session. */
  response?: string;
  /**
   * A picture the switchboard sends as the answer (with `response` as its caption
   * when that fits): an absolute path, already checked to be an image file.
   */
  photo?: string;
  /**
   * Marked ephemeral in group menus: Telegram then sends the command so only
   * its sender and the bot see it, and the answer goes back the same way.
   */
  ephemeral?: boolean;
  /** The switchboard answers with an entry link to this app (or a refusal); see docs/apps.md. */
  app?: string;
  /** An extension's command, answered by that extension (docs/design/extensions.md#commands). */
  extension?: string;
  /**
   * Only the owner may run it (an extension's `access: "owner"` command): it
   * is listed in the owner's private chat's menu only, never in other
   * private chats' or groups' menus.
   */
  ownerOnly?: boolean;
  /** Handled by a program the switchboard runs for each call (#165); see docs/commands.md. */
  code?: CodeCommandSpec;
  /**
   * `any`: anyone may run it where it may be used (`where`, default private
   * chats), people without access too (docs/commands.md#a-public-bot). Only
   * for commands answered without a session or a model: `response`, `photo`,
   * `app` (then only if the app is open to anyone) and code (`code.access` is
   * `any` as well).
   */
  access?: "any";
  /**
   * The kinds of chat it may be used in (`where:`), for commands the
   * switchboard answers; unset: wherever the chat's rules let people in
   * (for people without access to an `any` command: private chats).
   */
  where?: CommandWhere;
  /**
   * The inline keyword the command answers under (`@bot <keyword> ...`): its
   * handler then also runs for inline queries and posted results
   * (docs/inline.md). Bot config commands with a handler only.
   */
  inline?: string;
  /**
   * The session the command goes to, by name (`session:`), for one the
   * switchboard does not answer; unset: the front desk (#225).
   */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
}

/** A scheduled job (`jobs.<name>`, docs/jobs.md): when it runs, the program, and where it posts. */
export interface JobConfig {
  schedule: Schedule;
  /** The chat its program posts to; unset: your private chat. */
  chatId?: number;
  /** The forum topic (thread) in that chat. */
  threadId?: number;
  /**
   * Outside the jail once there is one (docs/jobs.md#owners-and-the-jail); no effect on
   * running until then.
   */
  unjailed?: boolean;
  code: CodeCommandSpec;
}

/** A job's name: lowercase letters, digits and dashes. */
export const JOB_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Telegram allows lowercase letters, digits and underscores, up to 32 characters. */
export const COMMAND_NAME = /^[a-z0-9_]{1,32}$/;

/** Names teleclaude's own commands use; the config cannot redefine them. */
export const RESERVED_COMMANDS = [
  "help",
  "status",
  "allow",
  "revoke",
  "users",
  "info",
  "usage",
  "inline",
  "frontdesk",
  "rename",
  "handoff",
  "role",
  "spawn",
  "sessions",
  "budget_alert",
  "settings",
  "reload_config",
  "restart_switchboard",
  "timers",
  "jobs",
  "secretary",
  "grants",
] as const;

/** A bot's own custody plans (`custody:`). */
export interface BotCustody {
  /** The plans its runners' sessions may run on, in order; each named once. */
  plans: string[];
}

/** `custody: { plans: [...] }` in a bot's section; undefined when absent. */
export function parseBotCustody(value: unknown, where: string): BotCustody | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping (plans: [...])`);
  }
  const entry = value as Record<string, unknown>;
  rejectUnknownKeys(entry, ["plans"], where);
  const plans = entry.plans ?? [];
  if (!Array.isArray(plans)) {
    throw new ConfigError(`${where}.plans must be a list of plan names`);
  }
  const names: string[] = [];
  for (const plan of plans) {
    if (typeof plan !== "string" || !PLAN_NAME.test(plan)) {
      throw new ConfigError(
        `${where}.plans: ${JSON.stringify(plan)} is not a plan name (letters, digits, _ and -, at most 64)`,
      );
    }
    if (!names.includes(plan)) {
      names.push(plan);
    }
  }
  return { plans: names };
}

/** A command the switchboard answers itself (its `BOT_COMMANDS` has exactly these). */
export type ReservedCommand = (typeof RESERVED_COMMANDS)[number];

/** Whether `name` is one of teleclaude's own commands. */
export function isReservedCommand(name: string): name is ReservedCommand {
  return (RESERVED_COMMANDS as readonly string[]).includes(name);
}

const DEFAULT_START_DESCRIPTION = "Start talking to the bot";

/**
 * How a session may hand a bot's routine messages to cheaper helpers, in the
 * shared route vocabulary: `triage` (a small model answers routine messages),
 * `delegate` (a helper sub-agent), `delegate+triage` (triage screens, the
 * delegate answers routine messages), or `off` (all to the main session).
 */
export type DelegateMode = "off" | "triage" | "delegate" | "delegate+triage";

export const DELEGATE_MODES: readonly DelegateMode[] = [
  "off",
  "triage",
  "delegate",
  "delegate+triage",
];

/** The old names of the modes, for the error that names the new one. */
const OLD_DELEGATE_MODES: Record<string, DelegateMode> = {
  agent: "delegate",
  "agent+triage": "delegate+triage",
};

/** A role the triage helper may hand messages to (`delegation.triage.handoff`), and what it takes. */
export interface TriageHandoff {
  role: string;
  description: string;
  /**
   * What happens when no holder is available (the long form's
   * `unavailable:`). Unset: the message goes on to the session that triaged
   * it. Set: it goes nowhere; the person gets `answer`, or, without one, a
   * refusal triage writes, and the owner is warned if set.
   */
  unavailable?: HandoffUnavailable;
}

/** A hand-off entry's `unavailable:`: a fixed answer to the person, and a warning to the owner. */
export interface HandoffUnavailable {
  answer?: string;
  warnOwner?: boolean;
}

/** The triage helper's definition: instructions and model, and the roles it may hand messages to. */
export interface TriageDefinition extends PartialRouteDefinition {
  /** The roles it may hand a message to, each with what it takes, in the config's order. */
  handoff?: readonly TriageHandoff[];
  /** How much of the recent conversation triage reads to judge a hand-off (`history:`). */
  history?: TriageHistory;
}

/**
 * The recent conversation triage reads to judge a hand-off: messages within
 * `withinMs`, and no more than `max` of them (the latest).
 */
export interface TriageHistory {
  withinMs: number;
  max: number;
}

export const DEFAULT_TRIAGE_HISTORY: TriageHistory = { withinMs: 5 * 60_000, max: 10 };

export interface DelegateConfig {
  /** Mode used when delegation is switched on without naming one. */
  mode: DelegateMode;
  /** The triage helper's definition (instructions, model, hand-offs); each part optional. */
  triage?: TriageDefinition;
  /** The delegate helper's definition (instructions, model); each part optional. */
  delegate?: PartialRouteDefinition;
}

export const DEFAULT_DELEGATE_MODEL = "haiku";

export interface Config {
  bots: ReadonlyMap<string, BotConfig>;
  defaultBot?: string;
  /** Absolute project directory → bot name. */
  projects: ReadonlyMap<string, string>;
  /**
   * The top-level `telemetry:` section, when the file has one (each bot's has it merged in), for
   * a process that serves no one bot: the custodian (docs/observability.md#traces).
   */
  telemetry?: TelemetryConfig;
  /**
   * Unknown keys the files had, ignored (their paths, never values): a file
   * written for a newer teleclaude still loads.
   */
  warnings?: readonly string[];
  /**
   * The {@link warnings} about one bot's own section, by its canonical name:
   * a bot's status shows the config's warnings except other bots' own.
   */
  botWarnings?: ReadonlyMap<string, readonly string[]>;
  /**
   * Bots whose own section is invalid (canonical name → the error, which
   * never includes secret values): set aside, so the other bots still load.
   */
  invalidBots?: ReadonlyMap<string, string>;
}

/** `$TELECLAUDE_CONFIG`, else `$XDG_CONFIG_HOME/teleclaude/config.yaml`, else `~/.config/…`. */
export function defaultConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TELECLAUDE_CONFIG) {
    return env.TELECLAUDE_CONFIG;
  }
  const base = env.XDG_CONFIG_HOME || path.join(homedir(), ".config");
  return path.join(base, "teleclaude", "config.yaml");
}

/** The file teleclaude writes for bots a manager bot created: next to the config file. */
export function managedBotsPath(configFile = defaultConfigPath()): string {
  return path.join(path.dirname(configFile), "managed-bots.yaml");
}

/** Reads a private file (owner-only), or undefined when it does not exist and may be missing. */
async function readPrivate(file: string, optional: boolean): Promise<string | undefined> {
  try {
    const info = await stat(file);
    if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
      throw new ConfigError(
        `${file} is accessible by other users; restrict it with: chmod 600 ${file}`,
      );
    }
    return await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof ConfigError) {
      throw error;
    }
    if (optional && (error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw new ConfigError(`cannot read ${file}: ${(error as Error).message}`);
  }
}

/** How parseConfig reads the files a config points to (tests pass their own). */
export interface ParseOptions {
  /** Reads a bot's settings file; defaults to reading it from disk. */
  readFile?: (file: string) => string;
}

/** How tag watches are read from the config or a bot's settings file. */
export interface TagWatchOptions {
  /** Folder that relative `instructions-file` paths resolve against. */
  baseDir?: string | undefined;
  /** Whether `instructions-file` is allowed: in the owner's files, never in a session's request. */
  files?: boolean;
}

/**
 * Reads and validates the config file, refusing one that others can read,
 * with the bots of `managed-bots.yaml` next to it, if there is one.
 */
export async function loadConfig(file = defaultConfigPath()): Promise<Config> {
  const text = (await readPrivate(file, false)) as string;
  const managedFile = managedBotsPath(file);
  const managed = await readPrivate(managedFile, true);
  return parseConfig(
    text,
    file,
    managed === undefined ? undefined : { text: managed, source: managedFile },
  );
}

/**
 * The config as the plugin side (bridge, ctl, runner) sees it: the file,
 * plus the remote bot `TELECLAUDE_SOCKET` names. With that variable set, a
 * user with no config file of their own needs none.
 */
export async function loadClientConfig(
  file = defaultConfigPath(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<Config> {
  if (env.TELECLAUDE_SOCKET || (env.TELECLAUDE_SANDBOX && env.TELECLAUDE_SSH)) {
    try {
      await stat(file);
    } catch {
      return withRemoteFromEnv(undefined, env);
    }
  }
  return withRemoteFromEnv(await loadConfig(file), env);
}

/**
 * Adds the bots of a managed-bots file to the config's sections, unless the
 * config names a bot of the same name; records which manager made each.
 * Error messages never include secret values (not even YAML excerpts).
 */
function mergeManaged(
  root: Record<string, unknown>,
  managed: { text: string; source: string },
  managedBy: Map<string, string>,
): void {
  let raw: unknown;
  try {
    raw = parse(managed.text);
  } catch (error) {
    const line = (error as { linePos?: { line: number }[] }).linePos?.[0]?.line;
    throw new ConfigError(
      `${managed.source}: invalid YAML${line === undefined ? "" : ` at line ${line}`}`,
    );
  }
  if (raw === null || raw === undefined) {
    return;
  }
  const file = expectMap(raw, managed.source);
  rejectUnknownKeys(
    file,
    ENVIRONMENT_SECTIONS.map(([section]) => section),
    managed.source,
  );
  for (const [section, environment] of ENVIRONMENT_SECTIONS) {
    if (file[section] === undefined || file[section] === null) {
      continue;
    }
    const entries = expectMap(file[section], `${managed.source}: ${section}`);
    const own =
      root[section] === undefined || root[section] === null
        ? {}
        : expectMap(root[section], `${section}`);
    for (const [name, value] of Object.entries(entries)) {
      const where = `${managed.source}: ${section}.${name}`;
      const entry = expectMap(value, where);
      rejectUnknownKeys(entry, ["api-key", "owner-id", "managed-by"], where);
      if (Object.hasOwn(own, name)) {
        continue; // the hand-written entry wins
      }
      const { "managed-by": by, ...bot } = entry;
      own[name] = bot;
      if (typeof by === "string") {
        managedBy.set(canonicalBotName(environment, name), by);
      }
    }
    root[section] = own;
  }
}

/**
 * The config's warnings that concern `botName`: all of them but the ones about
 * another bot's own section (each bot's status shows its own and the shared ones).
 * Without a name, all of them.
 */
export function warningsFor(config: Config, botName?: string): string[] {
  const all = config.warnings ?? [];
  if (botName === undefined || config.botWarnings === undefined) {
    return [...all];
  }
  const others = new Set<string>();
  for (const [name, list] of config.botWarnings) {
    if (name !== botName) {
      for (const warning of list) {
        others.add(warning);
      }
    }
  }
  return all.filter((warning) => !others.has(warning));
}

/**
 * Parses and validates config text, plus a managed-bots file's text if given.
 * Error messages never include secret values.
 */
export function parseConfig(
  text: string,
  source = "config",
  managed?: { text: string; source: string },
  options: ParseOptions = {},
): Config {
  const { value, warnings, scoped } = collectUnknownKeys(() =>
    parseConfigBody(text, source, managed, options),
  );
  return warnings.length === 0
    ? value
    : { ...value, warnings, ...(scoped.size > 0 && { botWarnings: scoped }) };
}

function parseConfigBody(
  text: string,
  source: string,
  managed: { text: string; source: string } | undefined,
  options: ParseOptions,
): Config {
  const readSettings = options.readFile ?? readSettingsFile;
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new ConfigError(`${source}: invalid YAML: ${(error as Error).message}`);
  }
  const root = expectMap(raw, source);
  const managedBy = new Map<string, string>();
  if (managed !== undefined) {
    mergeManaged(root, managed, managedBy);
  }
  if (root.github !== undefined) {
    // A bot's GitHub Apps are bound to it: extensions.github.apps in the bot's section.
    throw new ConfigError(
      `${source}: github: moved to each bot's extensions.github.apps (the bot's GitHub Apps; see docs/github-tokens.md)`,
    );
  }
  refuseRenamedKeys(root, ["sidecar"], source);
  rejectUnknownKeys(
    root,
    [
      "telegram",
      "telegram-test",
      "default-bot",
      "projects",
      "retention",
      "stale-after",
      "transcribe",
      "confirm",
      "telemetry",
      "switchboard",
    ],
    source,
  );
  const defaultSwitchboardScope =
    root.switchboard === undefined
      ? true
      : parseSwitchboard(root.switchboard, true, `${source}: switchboard`);
  const defaultTelemetry =
    root.telemetry === undefined
      ? DEFAULT_TELEMETRY
      : parseTelemetry(root.telemetry, DEFAULT_TELEMETRY, `${source}: telemetry`);
  const defaultConfirm =
    root.confirm === undefined ? "destructive" : parseConfirm(root.confirm, `${source}: confirm`);
  const defaultStaleAfterMs =
    root["stale-after"] === undefined
      ? DEFAULT_STALE_AFTER_MS
      : parseStaleAfter(root["stale-after"], `${source}: stale-after`);
  const defaultTranscribe =
    root.transcribe === undefined
      ? undefined
      : parseTranscribe(root.transcribe, `${source}: transcribe`);
  const defaultRetentionMs =
    root.retention === undefined
      ? DEFAULT_RETENTION_MS
      : parseDuration(root.retention, `${source}: retention`);

  if (root.telegram === undefined && root["telegram-test"] === undefined) {
    throw new ConfigError(`${source}: telegram must configure at least one bot`);
  }
  const bots = new Map<string, BotConfig>();
  const invalidBots = new Map<string, string>();
  for (const [section, environment] of ENVIRONMENT_SECTIONS) {
    if (root[section] === undefined) {
      continue;
    }
    const telegram = expectMap(root[section], `${source}: ${section}`);
    for (const [name, value] of Object.entries(telegram)) {
      const where = `${source}: ${section}.${name}`;
      const canonical = canonicalBotName(environment, name);
      // Warnings about this bot's own section show in its status only.
      const outerScope = setWarningScope(canonical);
      // A bot whose own section is invalid is set aside: the other bots still load.
      try {
        if (!BOT_NAME.test(name)) {
          throw new ConfigError(`${where}: bot names may contain only letters, digits, _ and -`);
        }
        const settings = withSettings(expectMap(value, where), where, source, readSettings);
        const bot = settings.bot;
        // Relative paths in a key from the settings file resolve against its folder.
        const baseOf = (key: string): string | undefined =>
          settings.keys.has(key) ? settings.dir : undefined;
        refuseRenamedKeys(bot, ["sidecar", "wrapper"], where);
        if (bot.delegate !== undefined) {
          throw new ConfigError(
            `${where}: delegate: is now delegation: (mode, and a delegate: and triage: definition each)`,
          );
        }
        if (bot.remote !== undefined) {
          // Another OS user's switchboard: only where it is, and this user's runner settings.
          if (bot["api-key"] !== undefined) {
            throw new ConfigError(
              `${where}: a remote bot has no api-key; its switchboard holds it`,
            );
          }
          rejectUnknownKeys(bot, ["remote", "runner", "facts"], where);
          const remoteFacts = parseFacts(bot.facts, `${where}.facts`);
          bots.set(
            canonical,
            remoteBot(environment, name, parseRemote(bot.remote, `${where}.remote`), {
              ...(bot.runner !== undefined &&
                bot.runner !== null && { runner: parseRunner(bot.runner, `${where}.runner`) }),
              ...(remoteFacts !== undefined && { facts: remoteFacts }),
            }),
          );
          continue;
        }
        rejectUnknownKeys(
          bot,
          [
            "api-key",
            "owner-id",
            "retention",
            "stale-after",
            "delegation",
            "commands",
            "transcribe",
            "confirm",
            "widgets",
            "telemetry",
            "pinned-retention",
            "usage-retention",
            "pins-from",
            "keep-reaction",
            "quiet-notices",
            "dm-topics",
            "offline",
            "stream-drafts",
            "permission-relay",
            "permission-relay-timeout",
            "budget-alert",
            "switchboard",
            "alerts",
            "tags",
            "peers",
            "secretary",
            "status-message",
            "deliver-edits",
            "strangers",
            "dms",
            "welcome",
            "boosts",
            "guard",
            "watch",
            "webhooks",
            "apps",
            "telegram",
            "github",
            "inline",
            "jobs",
            "runner",
            "share",
            "creators",
            "sandboxes",
            "grants",
            "custody",
            "envoy",
            "roles",
            "instructions",
            "instructions-file",
            "extensions",
            "extension-paths",
            "facts",
          ],
          where,
        );
        const share =
          bot.share === undefined || bot.share === null
            ? undefined
            : parseShare(bot.share, `${where}.share`);
        const strangers = parseStrangers(bot.strangers, `${where}.strangers`);
        const dms =
          bot.dms === undefined || bot.dms === null
            ? undefined
            : parseDms(bot.dms, `${where}.dms`, baseOf("dms"));
        const welcome =
          bot.welcome === undefined || bot.welcome === null
            ? undefined
            : parseWelcome(bot.welcome, `${where}.welcome`, baseOf("welcome"));
        const guard =
          bot.guard === undefined || bot.guard === null
            ? undefined
            : parseGuard(bot.guard, `${where}.guard`, baseOf("guard"));
        const webhooks =
          bot.webhooks === undefined || bot.webhooks === null
            ? undefined
            : parseWebhooks(bot.webhooks, `${where}.webhooks`);
        const watch =
          bot.watch === undefined || bot.watch === null
            ? undefined
            : parseWatch(bot.watch, `${where}.watch`, baseOf("watch"));
        const apps =
          bot.apps === undefined || bot.apps === null
            ? undefined
            : parseApps(bot.apps, `${where}.apps`, baseOf("apps"));
        const extensions =
          bot.extensions === undefined || bot.extensions === null
            ? undefined
            : parseExtensionSections(bot.extensions, `${where}.extensions`, (name) =>
                settings.fileExtensions?.has(name) === true ? settings.dir : baseOf("extensions"),
              );
        if (settings.keys.has("extension-paths")) {
          throw new ConfigError(
            `${where}.extension-paths may not be in a settings file; keep it in the private config file`,
          );
        }
        const extensionPaths =
          bot["extension-paths"] === undefined || bot["extension-paths"] === null
            ? undefined
            : parseExtensionPaths(bot["extension-paths"], `${where}.extension-paths`);
        const githubAccess = githubAccessOf(bot.github, extensions, where);
        // Approve buttons open an app; what they need of GitHub the extension checks.
        for (const repoWatch of (watch?.github?.repos ?? []).flatMap((entry) => [
          entry,
          ...Object.values(entry.byEvent ?? {}),
        ])) {
          if (repoWatch.approveButton !== undefined && apps === undefined) {
            throw new ConfigError(
              `${where}.watch.github.repos.${repoWatch.repo}.approve-button: Approve buttons need apps: configured for this bot`,
            );
          }
        }
        let inline: InlineConfig | undefined;
        if (bot.inline !== undefined && bot.inline !== null) {
          try {
            // Handlers may all come from commands' own inline keywords (checked below).
            inline = parseInlineConfig(bot.inline, `${where}.inline`, { allowEmpty: true });
          } catch (cause) {
            throw new ConfigError((cause as Error).message);
          }
        }
        const appsHandler =
          inline === undefined
            ? undefined
            : [...inline.handlers.values()].find((handler) => handler.type === "apps");
        if (appsHandler !== undefined && bot.apps === undefined) {
          throw new ConfigError(
            `${where}.inline.handlers.${appsHandler.keyword}: an apps handler needs apps: configured for this bot`,
          );
        }
        if (apps !== undefined && webhooks === undefined) {
          throw new ConfigError(
            `${where}.apps: apps are served on the webhook listener; configure webhooks: for this bot too`,
          );
        }
        const telegramSettings =
          bot.telegram === undefined || bot.telegram === null
            ? undefined
            : parseTelegramSettings(bot.telegram, `${where}.telegram`);
        if (telegramSettings?.updates === "webhook" && webhooks?.publicUrl === undefined) {
          throw new ConfigError(
            `${where}.telegram.updates: webhook takes Telegram's updates on the webhook listener: configure webhooks: with its public-url for this bot too`,
          );
        }
        const webhookRepo = watch?.github?.repos.find((repo) => !isPolled(repo));
        if (webhookRepo !== undefined && webhooks?.github === undefined) {
          throw new ConfigError(
            `${where}.watch.github.repos.${webhookRepo.repo}: source webhook needs webhooks.github with a secret for this bot`,
          );
        }
        const boosts =
          bot.boosts === undefined || bot.boosts === null
            ? undefined
            : parseBoosts(bot.boosts, `${where}.boosts`);
        const peers = parsePeerLimits(bot.peers, `${where}.peers`);
        const secretary =
          bot.secretary === undefined || bot.secretary === null
            ? undefined
            : parseSecretary(bot.secretary, `${where}.secretary`);
        const statusMessage = parseStatusMessage(bot["status-message"], `${where}.status-message`);
        const deliverEdits = parseDeliverEdits(bot["deliver-edits"], `${where}.deliver-edits`);
        const alerts = parseAlerts(bot.alerts, `${where}.alerts`);
        const tags = parseTags(bot.tags, `${where}.tags`, {
          baseDir: baseOf("tags"),
          files: true,
        });
        const quietNotices = bot["quiet-notices"] ?? true;
        if (typeof quietNotices !== "boolean") {
          throw new ConfigError(`${where}: quiet-notices must be true or false`);
        }
        const dmTopics = parseDmTopics(bot["dm-topics"], where);
        const offline = bot.offline ?? "hold";
        if (offline !== "hold" && offline !== "front-desk") {
          throw new ConfigError(`${where}: offline must be hold or front-desk`);
        }
        const streamDrafts = bot["stream-drafts"] ?? false;
        if (typeof streamDrafts !== "boolean") {
          throw new ConfigError(`${where}: stream-drafts must be true or false`);
        }
        const runner =
          bot.runner === undefined || bot.runner === null
            ? undefined
            : parseRunner(bot.runner, `${where}.runner`);
        const facts = parseFacts(bot.facts, `${where}.facts`);
        const sessionInstructions = parseInstructionsSource(
          { instructions: bot.instructions, "instructions-file": bot["instructions-file"] },
          where,
          baseOf("instructions-file"),
        );
        const parsedRoles =
          bot.roles === undefined || bot.roles === null
            ? undefined
            : parseRoles(bot.roles, `${where}.roles`, baseOf("roles"));
        const roles =
          sessionInstructions === undefined
            ? parsedRoles
            : { ...(parsedRoles ?? DEFAULT_ROLES), instructions: sessionInstructions };
        const permissionRelay = bot["permission-relay"] ?? false;
        if (typeof permissionRelay !== "boolean") {
          throw new ConfigError(`${where}: permission-relay must be true or false`);
        }
        const budgetAlert = bot["budget-alert"] ?? false;
        if (typeof budgetAlert !== "boolean") {
          throw new ConfigError(`${where}: budget-alert must be true or false`);
        }
        const permissionRelayTimeoutMs =
          bot["permission-relay-timeout"] === undefined
            ? DEFAULT_PERMISSION_RELAY_TIMEOUT_MS
            : parseShortDuration(
                bot["permission-relay-timeout"],
                `${where}: permission-relay-timeout`,
              );
        const token = bot["api-key"];
        if (typeof token !== "string") {
          throw new ConfigError(`${where}: api-key must be a bot token as issued by BotFather`);
        }
        if (TENANT_KEY.test(token.trim())) {
          // A tenant's key is good only at its router: never sent to Telegram itself.
          if (telegramSettings?.apiRoot === undefined) {
            throw new ConfigError(
              `${where}: api-key is a tenant's key; set telegram.api-root to its router's address`,
            );
          }
        } else if (!TOKEN.test(token.trim())) {
          throw new ConfigError(
            telegramSettings?.apiRoot === undefined
              ? `${where}: api-key must be a bot token as issued by BotFather`
              : `${where}: api-key must be a bot token as issued by BotFather, or a tenant's key from its router (t_<tenant>_<random>)`,
          );
        }
        // Without owner-id the bot starts in setup mode and tells people their id.
        const ownerId = bot["owner-id"] ?? 0;
        if (
          bot["owner-id"] !== undefined &&
          (typeof ownerId !== "number" || !Number.isSafeInteger(ownerId) || ownerId <= 0)
        ) {
          throw new ConfigError(`${where}: owner-id must be your numeric Telegram user ID`);
        }
        const retentionMs =
          bot.retention === undefined
            ? defaultRetentionMs
            : parseDuration(bot.retention, `${where}: retention`);
        const delegate =
          bot.delegation === undefined
            ? undefined
            : parseDelegate(bot.delegation, `${where}.delegation`, baseOf("delegation"));
        const pinnedRetentionMs = parsePinnedRetention(
          bot["pinned-retention"],
          `${where}: pinned-retention`,
        );
        const usageRetentionMs =
          bot["usage-retention"] === "forever"
            ? undefined
            : bot["usage-retention"] === undefined
              ? DEFAULT_USAGE_RETENTION_MS
              : parseDuration(bot["usage-retention"], `${where}: usage-retention`);
        const keepReaction = parseKeepReaction(bot["keep-reaction"], `${where}: keep-reaction`);
        const commands = parseCommands(bot.commands, `${where}.commands`, baseOf("commands"));
        const jobs =
          bot.jobs === undefined || bot.jobs === null
            ? undefined
            : parseJobs(bot.jobs, `${where}.jobs`, baseOf("jobs"));
        for (const handler of inline?.handlers.values() ?? []) {
          if (handler.type !== "command") {
            continue;
          }
          const code = commands.get(handler.command)?.code;
          if (code === undefined) {
            throw new ConfigError(
              `${where}.inline.handlers.${handler.keyword}: ${handler.command} is not a command handled by code in ${where}.commands`,
            );
          }
          // The command's own access applies after the handler's: open to
          // anyone inline only when the command is too.
          if (handler.access === "any" && code.access !== "any") {
            throw new ConfigError(
              `${where}.inline.handlers.${handler.keyword}: access any needs ${where}.commands.${handler.command}.access: any too`,
            );
          }
        }
        // Commands that declare a keyword (commands.<name>.inline) answer inline
        // under it, as a `command` handler would; inline: is then optional.
        for (const [name, command] of commands) {
          if (command.inline === undefined) {
            continue;
          }
          inline ??= parseInlineConfig({ handlers: {} }, `${where}.inline`, { allowEmpty: true });
          const taken = inline.handlers.get(command.inline);
          if (taken !== undefined && !(taken.type === "command" && taken.command === name)) {
            throw new ConfigError(
              `${where}.commands.${name}.inline: the keyword ${command.inline} is already a handler in ${where}.inline.handlers`,
            );
          }
          if (taken === undefined) {
            inline.handlers.set(command.inline, {
              keyword: command.inline,
              description: command.description,
              // The command's own access (handler.access) is checked when it
              // runs; a command open to anyone is open to anyone inline too.
              access: command.code?.access === "any" ? "any" : "access",
              type: "command",
              command: name,
            });
          }
        }
        if (inline !== undefined && inline.handlers.size === 0) {
          throw new ConfigError(
            `${where}.inline.handlers must name at least one handler (or a command its inline keyword)`,
          );
        }
        if (inline !== undefined) {
          try {
            checkInlineMenu(inline, `${where}.inline`);
          } catch (cause) {
            throw new ConfigError((cause as Error).message);
          }
        }
        const appCommand = [...commands].find(([, command]) => command.app !== undefined);
        if (appCommand !== undefined && apps === undefined) {
          throw new ConfigError(
            `${where}.commands.${appCommand[0]}: app commands need apps: configured for this bot`,
          );
        }
        // A bot's own transcribe section replaces the top-level one; `false` turns it off.
        const transcribe =
          bot.transcribe === false
            ? undefined
            : bot.transcribe === undefined
              ? defaultTranscribe
              : parseTranscribe(bot.transcribe, `${where}.transcribe`, baseOf("transcribe"));
        const sandboxes = parseSandboxes(bot.creators, bot.sandboxes, where, ownerId as number, {
          fail: (message) => {
            throw new ConfigError(message);
          },
          instructions: (entry, at) =>
            parseInstructionsSource(
              entry,
              at,
              baseOf(at.startsWith(`${where}.creators`) ? "creators" : "sandboxes"),
            ),
          size: parseSize,
          duration: parseDuration,
          socket: (value, at) => parseSocketPath(value, at),
          roleProblem: (role) =>
            parsedRoles?.defined.has(role) === true
              ? undefined
              : `${role} is not a role the bot defines (${where}.roles${
                  parsedRoles === undefined
                    ? " defines none"
                    : `: ${[...parsedRoles.defined.keys()].join(", ")}`
                })`,
        });
        checkCreatorDms(sandboxes, dms, where);
        const grants = parseGrants(bot.grants, `${where}.grants`, {
          fail: (message) => {
            throw new ConfigError(message);
          },
          roleProblem: (role) =>
            (parsedRoles ?? DEFAULT_ROLES).defined.has(role)
              ? undefined
              : `${role} is not a role the bot defines (${[
                  ...(parsedRoles ?? DEFAULT_ROLES).defined.keys(),
                ].join(", ")})`,
          sandboxProblem: (profile) =>
            sandboxes?.profiles.has(profile) === true
              ? undefined
              : `${profile} is not a sandbox profile of the bot (${where}.sandboxes${
                  sandboxes === undefined || sandboxes.profiles.size === 0
                    ? " defines none"
                    : `: ${[...sandboxes.profiles.keys()].join(", ")}`
                })`,
        });
        const custody = parseBotCustody(bot.custody, `${where}.custody`);
        const envoy = parseBotEnvoy(bot.envoy, `${where}.envoy`);
        const parsedBot: BotConfig = {
          name: canonical,
          environment,
          configName: name,
          fileKey: botFileKey(environment, name),
          token: new Secret(token.trim()),
          ownerId: ownerId as number,
          setupMode: bot["owner-id"] === undefined,
          retentionMs,
          staleAfterMs:
            bot["stale-after"] === undefined
              ? defaultStaleAfterMs
              : parseStaleAfter(bot["stale-after"], `${where}: stale-after`),
          ...(delegate !== undefined && { delegate }),
          commands,
          ...(transcribe !== undefined && { transcribe }),
          confirm:
            bot.confirm === undefined
              ? defaultConfirm
              : parseConfirm(bot.confirm, `${where}: confirm`),
          ...(bot.widgets !== undefined && {
            widgets: parseWidgets(bot.widgets, `${where}.widgets`, baseOf("widgets")),
          }),
          // A bot's own telemetry keys override the top-level ones, key by key.
          telemetry:
            bot.telemetry === undefined
              ? defaultTelemetry
              : parseTelemetry(bot.telemetry, defaultTelemetry, `${where}.telemetry`),
          ...(pinnedRetentionMs !== undefined && { pinnedRetentionMs }),
          ...(usageRetentionMs !== undefined && { usageRetentionMs }),
          pinsFrom: parsePinsFrom(bot["pins-from"], `${where}: pins-from`),
          ...(keepReaction !== undefined && { keepReaction }),
          quietNotices,
          ...(dmTopics !== true && { dmTopics }),
          ...(offline === "front-desk" && { offline }),
          ...(streamDrafts && { streamDrafts: true }),
          ...(runner !== undefined && { runner }),
          ...(facts !== undefined && { facts }),
          ...(roles !== undefined && { roles }),
          permissionRelay,
          permissionRelayTimeoutMs,
          ...(budgetAlert && { budgetAlert: true }),
          // A bot's own switchboard section overrides the top-level one.
          switchboardScope:
            bot.switchboard === undefined
              ? defaultSwitchboardScope
              : parseSwitchboard(bot.switchboard, defaultSwitchboardScope, `${where}.switchboard`),
          alerts,
          tags,
          peers,
          ...(secretary !== undefined && { secretary }),
          statusMessage,
          ...(deliverEdits !== undefined && { deliverEdits }),
          strangers,
          ...(dms !== undefined && { dms }),
          ...(welcome !== undefined && { welcome }),
          ...(boosts !== undefined && { boosts }),
          ...(guard !== undefined && { guard }),
          ...(watch !== undefined && { watch }),
          ...(webhooks !== undefined && { webhooks }),
          ...(apps !== undefined && { apps }),
          ...(telegramSettings !== undefined && { telegram: telegramSettings }),
          ...(() => {
            const all = withGithubSection(extensions, watch, webhooks, githubAccess, where);
            return all === undefined ? {} : { extensions: all };
          })(),
          ...(extensionPaths !== undefined && { extensionPaths }),
          ...(inline !== undefined && { inline }),
          ...(jobs !== undefined && { jobs }),
          ...(share !== undefined && { share }),
          ...(sandboxes !== undefined && { sandboxes }),
          ...(grants !== undefined && { grants }),
          ...(custody !== undefined && { custody }),
          ...(envoy !== undefined && { envoy }),
          ...(managedBy.has(canonical) && { managedBy: managedBy.get(canonical) as string }),
        };
        checkTriageHandoff(parsedBot, where);
        checkRouteRoles(parsedBot, where);
        bots.set(canonical, parsedBot);
      } catch (error) {
        if (!(error instanceof ConfigError)) {
          throw error;
        }
        invalidBots.set(canonical, error.message);
      } finally {
        setWarningScope(outerScope);
      }
    }
  }
  if (bots.size === 0) {
    // Every bot is invalid: so is the config, as a whole (the first bot's error says why).
    const first = invalidBots.values().next();
    throw new ConfigError(
      first.done === true ? `${source}: telegram must configure at least one bot` : first.value,
    );
  }
  checkGithubBudget(bots, source);
  checkWebhookListeners(bots, source);

  const defaultBot = root["default-bot"];
  if (defaultBot !== undefined) {
    expectBot(defaultBot, bots, invalidBots, `${source}: default-bot`);
  }

  const projects = new Map<string, string>();
  if (root.projects !== undefined) {
    for (const [dir, bot] of Object.entries(expectMap(root.projects, `${source}: projects`))) {
      const where = `${source}: projects.${dir}`;
      expectBot(bot, bots, invalidBots, where);
      projects.set(normaliseDir(dir, where), bot);
    }
  }

  return {
    bots,
    ...(typeof defaultBot === "string" && { defaultBot }),
    projects,
    ...(root.telemetry !== undefined && { telemetry: defaultTelemetry }),
    ...(invalidBots.size > 0 && { invalidBots }),
  };
}

/** A creator's DM is their sandbox's terminal: a `dms.users` entry of theirs would contradict it. */
function checkCreatorDms(
  sandboxes: SandboxesConfig | undefined,
  dms: DmsConfig | undefined,
  where: string,
): void {
  for (const userId of dms?.users.keys() ?? []) {
    const creator = sandboxes?.creators.get(userId);
    if (creator !== undefined) {
      throw new ConfigError(
        `${where}.dms.users.${userId}: ${creator.name} is a creator; their DM goes to their sandbox (${creator.sandbox})`,
      );
    }
  }
}

/**
 * The error for a bot whose own config section is invalid (set aside while
 * the other bots load), or undefined when the name is not such a bot.
 */
export function invalidBotError(config: Config, name: string): ConfigError | undefined {
  const reason = config.invalidBots?.get(name);
  return reason === undefined
    ? undefined
    : new ConfigError(`bot "${name}" is not usable: its configuration is invalid: ${reason}`);
}

/**
 * Picks the bot for a project: `TELECLAUDE_BOT`, else the most specific
 * `projects` entry containing the project directory, else `default-bot`, else
 * the only configured bot.
 */
export function resolveBot(
  config: Config,
  options: { projectDir?: string | undefined; env?: NodeJS.ProcessEnv } = {},
): BotConfig {
  const { projectDir, env = process.env } = options;
  const choose = (name: string, why: string): BotConfig => {
    const invalid = invalidBotError(config, name);
    if (invalid !== undefined) {
      throw invalid;
    }
    const bot = config.bots.get(name);
    if (bot === undefined) {
      throw new ConfigError(`${why} names unknown bot "${name}"; configured: ${botList(config)}`);
    }
    return bot;
  };

  if (env.TELECLAUDE_BOT) {
    return choose(env.TELECLAUDE_BOT, "TELECLAUDE_BOT");
  }
  if (projectDir !== undefined) {
    const dir = path.resolve(projectDir);
    let best: string | undefined;
    for (const candidate of config.projects.keys()) {
      const contains = dir === candidate || dir.startsWith(candidate + path.sep);
      if (contains && (best === undefined || candidate.length > best.length)) {
        best = candidate;
      }
    }
    if (best !== undefined) {
      return choose(config.projects.get(best) as string, `projects.${best}`);
    }
  }
  if (config.defaultBot !== undefined) {
    return choose(config.defaultBot, "default-bot");
  }
  if (config.bots.size === 1) {
    return config.bots.values().next().value as BotConfig;
  }
  throw new ConfigError(
    `several bots are configured (${botList(config)}); set default-bot, ` +
      "map this project under projects, or set TELECLAUDE_BOT",
  );
}

function parseCommands(
  value: unknown,
  where: string,
  baseDir: string | undefined,
): ReadonlyMap<string, CommandConfig> {
  const commands = parseCommandEntries(value, where, { baseDir, apps: true });
  // /start is always in the menu; without a response it goes to the session.
  if (!commands.has("start")) {
    commands.set("start", { description: DEFAULT_START_DESCRIPTION });
  }
  return commands;
}

/**
 * Telegram commands as the config and project files declare them: a map of
 * name to `{description, response?}` (`null` allowed for `start`).
 */
export function parseCommandEntries(
  value: unknown,
  where: string,
  options: { baseDir?: string | undefined; apps?: boolean; wire?: boolean } = {},
): Map<string, CommandConfig> {
  const commands = new Map<string, CommandConfig>();
  const entries = value === undefined ? {} : expectMap(value, where);
  for (const [name, spec] of Object.entries(entries)) {
    const at = `${where}.${name}`;
    if (!COMMAND_NAME.test(name)) {
      throw new ConfigError(
        `${at}: command names may contain only lowercase letters, digits and _ (up to 32)`,
      );
    }
    if (isReservedCommand(name)) {
      throw new ConfigError(
        `${at}: /${name} is one of teleclaude's own commands, which the switchboard answers itself (reserved: ${RESERVED_COMMANDS.map((c) => `/${c}`).join(" ")})`,
      );
    }
    const map = spec === null ? {} : expectMap(spec, at);
    rejectUnknownKeys(
      map,
      [
        "description",
        "response",
        "photo",
        "ephemeral",
        "session",
        "role",
        // A session's commands arrive parsed already (the project file was read by ctl).
        "access",
        "where",
        ...(options.wire === true
          ? ["code"]
          : ["handler", "limits", "inline", "dialog", "capabilities", "presses"]),
        ...(options.apps === true ? ["app"] : []),
      ],
      at,
    );
    const code =
      options.wire === true
        ? map.code === undefined
          ? undefined
          : checkCodeSpec(map.code, `${at}.code`)
        : map.handler === undefined
          ? undefined
          : parseCodeCommand(map, at, options.baseDir);
    if (options.wire !== true && map.presses !== undefined) {
      const presses = checkPresses(map.presses, code?.access, `${at}.presses`);
      if (code !== undefined && presses !== undefined) {
        code.presses = presses;
      }
    }
    if (
      code !== undefined &&
      (name === "start" || map.response !== undefined || map.photo !== undefined)
    ) {
      throw new ConfigError(
        `${at}: a command with a handler has no response or photo (and /start has none)`,
      );
    }
    if (
      code === undefined &&
      (map.limits !== undefined || map.inline !== undefined || map.dialog !== undefined)
    ) {
      throw new ConfigError(`${at}: limits, inline and dialog are for commands with a handler`);
    }
    // Open to anyone: only what is answered without a session or a model.
    const anyone = code !== undefined ? code.access === "any" : map.access === "any";
    if (code === undefined && map.access !== undefined) {
      if (map.access !== "any") {
        throw new ConfigError(
          `${at}.access: a command without a handler takes only access: any (access, owner and lists of ids are for commands with a handler)`,
        );
      }
      if (map.response === undefined && map.photo === undefined && map.app === undefined) {
        throw new ConfigError(
          `${at}.access: any is only for commands answered without a session or a model (response, photo, app or a handler); a session answers this one`,
        );
      }
    } else if (code !== undefined && options.wire === true && map.access !== undefined) {
      if (map.access !== "any" || !anyone) {
        throw new ConfigError(`${at}.access must be any, as its handler's, or left out`);
      }
    }
    let usableIn: CommandWhere | undefined;
    if (map.where !== undefined) {
      if (
        code === undefined &&
        map.response === undefined &&
        map.photo === undefined &&
        map.app === undefined
      ) {
        throw new ConfigError(
          `${at}.where is for commands the switchboard answers (response, photo, app or a handler); a session answers this one`,
        );
      }
      usableIn = parseCommandWhere(map.where, `${at}.where`);
    }
    const inlineKeyword = map.inline === true ? name : map.inline;
    if (
      inlineKeyword !== undefined &&
      (typeof inlineKeyword !== "string" || !INLINE_KEYWORD.test(inlineKeyword))
    ) {
      throw new ConfigError(
        `${at}.inline must be true (the command's name) or a keyword: 1-32 lower-case letters, digits, _ or -`,
      );
    }
    if (map.app !== undefined) {
      if (typeof map.app !== "string" || checkAppId(map.app) !== undefined) {
        throw new ConfigError(`${at}.app must be the id of an app`);
      }
      if (map.response !== undefined || map.photo !== undefined || name === "start") {
        throw new ConfigError(`${at}: a command that opens an app has no response or photo`);
      }
      if (code !== undefined) {
        throw new ConfigError(`${at}: a command either opens an app or has a handler`);
      }
    }
    const description =
      map.description ?? (name === "start" ? DEFAULT_START_DESCRIPTION : undefined);
    if (typeof description !== "string" || description.trim() === "" || description.length > 256) {
      throw new ConfigError(`${at}.description must be a text of up to 256 characters`);
    }
    if (
      map.response !== undefined &&
      (typeof map.response !== "string" || map.response.trim() === "")
    ) {
      throw new ConfigError(`${at}.response must be a non-empty text`);
    }
    if (map.ephemeral !== undefined && typeof map.ephemeral !== "boolean") {
      throw new ConfigError(`${at}.ephemeral must be true or false`);
    }
    const photo =
      map.photo === undefined ? undefined : checkPhoto(map.photo, `${at}.photo`, options.baseDir);
    const session = asConfigError(() => parseRouteSession(map.session, at));
    const role = asConfigError(() => parseRouteRole(map.role, at, map.session));
    commands.set(name, {
      description: description.trim(),
      ...(typeof map.response === "string" && { response: map.response }),
      ...(photo !== undefined && { photo }),
      ...(map.ephemeral === true && { ephemeral: true }),
      ...(typeof map.app === "string" && { app: map.app }),
      ...(code !== undefined && { code }),
      ...(anyone && { access: "any" as const }),
      ...(usableIn !== undefined && { where: usableIn }),
      ...(typeof inlineKeyword === "string" && { inline: inlineKeyword }),
      ...(session !== undefined && { session }),
      ...(role !== undefined && { role }),
    });
  }
  return commands;
}

/** A handler's folder and program: the folder must exist, the program be a file in it. */
function checkHandlerFiles(dir: string, run: unknown, at: string): string {
  let info: Stats;
  try {
    info = statSync(dir);
  } catch (error) {
    throw new ConfigError(`${at}.dir: cannot read ${dir}: ${(error as Error).message}`);
  }
  if (!info.isDirectory()) {
    throw new ConfigError(`${at}.dir: ${dir} is not a folder`);
  }
  if (
    typeof run !== "string" ||
    run.trim() === "" ||
    path.isAbsolute(run) ||
    run.split(/[\\/]/).includes("..")
  ) {
    throw new ConfigError(`${at}.run must be a file in the handler's folder`);
  }
  const file = path.join(dir, run.trim());
  let isFile = false;
  try {
    isFile = statSync(file).isFile();
  } catch (error) {
    throw new ConfigError(`${at}.run: cannot read ${file}: ${(error as Error).message}`);
  }
  if (!isFile) {
    throw new ConfigError(`${at}.run: ${file} is not a file`);
  }
  return run.trim();
}

function checkHandlerArgs(args: unknown, at: string): string[] {
  if (
    !Array.isArray(args) ||
    args.length > 32 ||
    !args.every((arg) => typeof arg === "string" && arg.length <= 1024)
  ) {
    throw new ConfigError(`${at}.args must be a list of up to 32 texts`);
  }
  return args as string[];
}

function checkCodeAccess(value: unknown, at: string): CodeCommandAccess {
  if (value === undefined || value === "access") {
    return "access";
  }
  if (value === "owner" || value === "any") {
    return value;
  }
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 200 &&
    value.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)
  ) {
    return value as number[];
  }
  throw new ConfigError(`${at} must be access, owner, any or a list of Telegram user ids`);
}

/**
 * A command's `presses:` (docs/commands.md#a-public-bot): `starter` (the default: the
 * person a run was for, and people with access) or `any` (anyone in a chat the command
 * may be used in, for group games). Only on a code command open to anyone.
 */
function checkPresses(
  value: unknown,
  access: CodeCommandAccess | undefined,
  at: string,
): "any" | undefined {
  if (value !== "any" && value !== "starter") {
    throw new ConfigError(`${at} must be starter or any`);
  }
  if (access !== "any") {
    throw new ConfigError(
      `${at} is only for commands with a handler (handler: {type: code}) and access: any`,
    );
  }
  return value === "any" ? "any" : undefined;
}

/**
 * A command's `handler: {type: code, dir, run, args?}` with its `access` and
 * `limits` (#165). `dir` is `~`-expanded, relative to `baseDir` when there is
 * one (the project file), and must be a folder; `run` is a file in it.
 */
function parseCodeCommand(
  map: Record<string, unknown>,
  at: string,
  baseDir: string | undefined,
): CodeCommandSpec {
  const handler = expectMap(map.handler, `${at}.handler`);
  rejectUnknownKeys(handler, ["type", "dir", "run", "args", "env"], `${at}.handler`);
  if (handler.type !== "code") {
    throw new ConfigError(`${at}.handler.type must be code`);
  }
  if (typeof handler.dir !== "string" || handler.dir.trim() === "") {
    throw new ConfigError(`${at}.handler.dir must be the path of a folder`);
  }
  const expanded = expandHome(handler.dir.trim());
  let dir: string;
  if (path.isAbsolute(expanded)) {
    dir = expanded;
  } else if (baseDir !== undefined) {
    dir = path.resolve(baseDir, expanded);
  } else {
    throw new ConfigError(`${at}.handler.dir must be an absolute path (or start with ~/)`);
  }
  const run = checkHandlerFiles(dir, handler.run, `${at}.handler`);
  const args = checkHandlerArgs(handler.args ?? [], `${at}.handler`);
  const env = checkHandlerEnv(handler.env, `${at}.handler`);
  const access = checkCodeAccess(map.access, `${at}.access`);
  const limits: CodeCommandLimits = {
    rate: DEFAULT_CODE_RATE,
    timeoutMs: DEFAULT_CODE_TIMEOUT_MS,
  };
  if (map.limits !== undefined) {
    const given = expectMap(map.limits, `${at}.limits`);
    dropStorageBytes(given, `${at}.limits`);
    rejectUnknownKeys(given, ["rate", "timeout"], `${at}.limits`);
    if (given.rate !== undefined) {
      const rate = parseRate(given.rate);
      if (rate === undefined) {
        throw new ConfigError(`${at}.limits.rate must be a rate such as 6/min or 1/s`);
      }
      limits.rate = rate;
    }
    if (given.timeout !== undefined) {
      const timeout = parseTimeout(given.timeout);
      if (timeout === undefined) {
        throw new ConfigError(`${at}.limits.timeout must be from 1s to 10m, such as 60s or 2m`);
      }
      limits.timeoutMs = timeout;
    }
  }
  const dialog = checkDialogMode(map.dialog, `${at}.dialog`);
  const capabilities =
    map.capabilities === undefined
      ? undefined
      : checkCapabilities(map.capabilities, `${at}.capabilities`);
  return {
    handler: { type: "code", dir, run, args, ...(env !== undefined && { env }) },
    access,
    limits,
    ...(dialog !== undefined && { dialog }),
    ...(capabilities !== undefined && { capabilities }),
  };
}

/**
 * A program's `capabilities: {calls, chats}` (docs/commands.md#declared-capabilities): the SDK
 * calls it makes, by their wire names, and the chats they may reach (ids, or `owner`).
 */
function checkCapabilities(value: unknown, at: string): ProgramCapabilities {
  const map = expectMap(value, at);
  rejectUnknownKeys(map, ["calls", "chats"], at);
  const calls = map.calls;
  if (
    !Array.isArray(calls) ||
    !calls.every(
      (call) => typeof call === "string" && (WIRE_CALLS as readonly string[]).includes(call),
    )
  ) {
    throw new ConfigError(
      `${at}.calls must list the SDK calls the program makes, of: ${WIRE_CALLS.filter((call) => call !== "log").join(", ")}`,
    );
  }
  const chats = map.chats;
  if (
    chats !== undefined &&
    (!Array.isArray(chats) ||
      !chats.every(
        (chat) => chat === "owner" || (Number.isSafeInteger(chat) && (chat as number) !== 0),
      ))
  ) {
    throw new ConfigError(`${at}.chats must list chat ids (or owner, your private chat)`);
  }
  return {
    calls: [...new Set(calls as string[])],
    ...(chats !== undefined && { chats: chats as (number | "owner")[] }),
  };
}

/**
 * `jobs:` (docs/jobs.md): each with a `schedule` (cron), an optional `timezone`,
 * the `chat` and `thread` it posts to, and a program (`handler`, `limits`) as a
 * code command's. A job runs by the clock, so it has no access or rate.
 */
function parseJobs(
  value: unknown,
  where: string,
  baseDir: string | undefined,
): ReadonlyMap<string, JobConfig> {
  const jobs = new Map<string, JobConfig>();
  for (const [name, entry] of Object.entries(expectMap(value, where))) {
    const at = `${where}.${name}`;
    if (!JOB_NAME.test(name)) {
      throw new ConfigError(
        `${at}: a job's name is 1 to 32 lowercase letters, digits and dashes, starting with a letter or digit`,
      );
    }
    const map = expectMap(entry, at);
    rejectUnknownKeys(
      map,
      ["schedule", "timezone", "chat", "thread", "handler", "limits", "capabilities", "unjailed"],
      at,
    );
    if (typeof map.schedule !== "string") {
      throw new ConfigError(`${at}.schedule is required: a cron expression such as "0 9 * * *"`);
    }
    if (map.timezone !== undefined && typeof map.timezone !== "string") {
      throw new ConfigError(`${at}.timezone must be a time zone such as Europe/Paris`);
    }
    let schedule: Schedule;
    try {
      schedule = parseSchedule(map.schedule, map.timezone);
    } catch (error) {
      throw new ConfigError(`${at}.schedule: ${(error as Error).message}`);
    }
    const { chat, thread } = map;
    if (chat !== undefined && (!Number.isSafeInteger(chat) || chat === 0)) {
      throw new ConfigError(`${at}.chat must be a chat's numeric id`);
    }
    if (thread !== undefined && (!Number.isSafeInteger(thread) || (thread as number) <= 0)) {
      throw new ConfigError(`${at}.thread must be a topic's numeric id`);
    }
    if (thread !== undefined && chat === undefined) {
      throw new ConfigError(`${at}.thread needs chat: the chat the topic is in`);
    }
    if (map.limits !== undefined && expectMap(map.limits, `${at}.limits`).rate !== undefined) {
      throw new ConfigError(`${at}.limits.rate: a job runs by its schedule; no rate`);
    }
    if (map.unjailed !== undefined && typeof map.unjailed !== "boolean") {
      throw new ConfigError(`${at}.unjailed must be true or false`);
    }
    const code = parseCodeCommand(
      { handler: map.handler, limits: map.limits, capabilities: map.capabilities },
      at,
      baseDir,
    );
    jobs.set(name, {
      schedule,
      ...(chat !== undefined && { chatId: chat as number }),
      ...(thread !== undefined && { threadId: thread as number }),
      ...(map.unjailed !== undefined && { unjailed: map.unjailed }),
      code: { ...code, access: "owner" },
    });
  }
  return jobs;
}

/**
 * A handler's `env:`: names of the switchboard's environment variables the
 * program also gets (docs/commands.md#its-environment); undefined when absent.
 */
function checkHandlerEnv(value: unknown, at: string): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  const error = checkEnvNames(value);
  if (error !== undefined) {
    throw new ConfigError(`${at}.env ${error}`);
  }
  return [...(value as string[])];
}

/** A code command's `dialog:` (docs/design/dialogs.md): restart or concurrent. */
function checkDialogMode(value: unknown, at: string): DialogMode | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === "shared") {
    throw new ConfigError(`${at}: shared dialogues are planned, not available yet`);
  }
  if (typeof value !== "string" || !(DIALOG_MODES as readonly string[]).includes(value)) {
    throw new ConfigError(`${at} must be restart (the default) or concurrent`);
  }
  return value as DialogMode;
}

/** A parsed handler spec from the wire (a session's project commands): checked again. */
function checkCodeSpec(value: unknown, at: string): CodeCommandSpec {
  const map = expectMap(value, at);
  rejectUnknownKeys(map, ["handler", "access", "limits", "dialog", "capabilities", "presses"], at);
  const handler = expectMap(map.handler, `${at}.handler`);
  rejectUnknownKeys(handler, ["type", "dir", "run", "args", "env"], `${at}.handler`);
  if (handler.type !== "code" || typeof handler.dir !== "string" || !path.isAbsolute(handler.dir)) {
    throw new ConfigError(`${at}.handler must be {type: code} with an absolute dir`);
  }
  const run = checkHandlerFiles(handler.dir, handler.run, `${at}.handler`);
  const args = checkHandlerArgs(handler.args ?? [], `${at}.handler`);
  const env = checkHandlerEnv(handler.env, `${at}.handler`);
  const access = checkCodeAccess(map.access, `${at}.access`);
  const limits = expectMap(map.limits, `${at}.limits`);
  const rate = limits.rate as { count?: unknown; windowMs?: unknown } | undefined;
  const positive = (n: unknown, max: number): n is number =>
    typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= max;
  if (
    rate === undefined ||
    typeof rate !== "object" ||
    !positive(rate.count, 1_000_000) ||
    !positive(rate.windowMs, 3_600_000) ||
    !positive(limits.timeoutMs, 600_000)
  ) {
    throw new ConfigError(`${at}.limits are not valid`);
  }
  const dialog = checkDialogMode(map.dialog, `${at}.dialog`);
  const capabilities =
    map.capabilities === undefined
      ? undefined
      : checkCapabilities(map.capabilities, `${at}.capabilities`);
  const presses =
    map.presses === undefined ? undefined : checkPresses(map.presses, access, `${at}.presses`);
  return {
    handler: { type: "code", dir: handler.dir, run, args, ...(env !== undefined && { env }) },
    access,
    limits: {
      rate: { count: rate.count, windowMs: rate.windowMs },
      timeoutMs: limits.timeoutMs,
    },
    ...(dialog !== undefined && { dialog }),
    ...(capabilities !== undefined && { capabilities }),
    ...(presses !== undefined && { presses }),
  };
}

/** Image types a command's `photo` may have, and the largest file Telegram takes as a photo. */
export const PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/**
 * A command's picture: `~` expanded, relative paths resolved against
 * `baseDir` (only the project file has one), and it must be an image file of
 * at most 10 MB. Returns the absolute path.
 */
function checkPhoto(value: unknown, where: string, baseDir: string | undefined): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where} must be the path of an image file`);
  }
  const expanded = expandHome(value.trim());
  let file: string;
  if (path.isAbsolute(expanded)) {
    file = expanded;
  } else if (baseDir !== undefined) {
    file = path.resolve(baseDir, expanded);
  } else {
    throw new ConfigError(`${where} must be an absolute path (or start with ~/)`);
  }
  if (!PHOTO_EXTENSIONS.includes(path.extname(file).toLowerCase())) {
    throw new ConfigError(`${where}: ${file} must be a ${PHOTO_EXTENSIONS.join(", ")} image`);
  }
  let info: Stats;
  try {
    info = statSync(file);
  } catch (error) {
    throw new ConfigError(`${where}: cannot read ${file}: ${(error as Error).message}`);
  }
  if (!info.isFile()) {
    throw new ConfigError(`${where}: ${file} is not a file`);
  }
  if (info.size > MAX_PHOTO_BYTES) {
    throw new ConfigError(`${where}: ${file} is larger than 10 MB`);
  }
  return file;
}

/**
 * A bot's `delegation:`: `mode`, and the `triage:` and `delegate:` helpers'
 * definitions (instructions or instructions-file, and model), each optional.
 */
function parseDelegate(value: unknown, where: string, baseDir: string | undefined): DelegateConfig {
  const map = expectMap(value, where);
  if (map.model !== undefined) {
    throw new ConfigError(
      `${where}.model is now a model per helper: ${where}.delegate.model and ${where}.triage.model`,
    );
  }
  if (map.instructions !== undefined) {
    throw new ConfigError(
      `${where}.instructions is now an instructions-file per helper: ${where}.delegate.instructions-file and ${where}.triage.instructions-file`,
    );
  }
  rejectUnknownKeys(map, ["mode", "triage", "delegate"], where);
  const mode = map.mode ?? "delegate";
  if (typeof mode === "string" && OLD_DELEGATE_MODES[mode] !== undefined) {
    throw new ConfigError(`${where}: mode: ${mode} is now mode: ${OLD_DELEGATE_MODES[mode]}`);
  }
  if (typeof mode !== "string" || !DELEGATE_MODES.includes(mode as DelegateMode)) {
    throw new ConfigError(`${where}.mode must be one of ${DELEGATE_MODES.join(", ")}`);
  }
  const definitions: { triage?: TriageDefinition; delegate?: PartialRouteDefinition } = {};
  for (const helper of ["triage", "delegate"] as const) {
    const given = map[helper];
    if (given === undefined || given === null) {
      continue;
    }
    const at = `${where}.${helper}`;
    const { handoff, history, ...definition } = expectMap(given, at);
    if (helper === "delegate" && handoff !== undefined) {
      throw new ConfigError(`${at}.handoff: only the triage helper hands messages to roles`);
    }
    if (helper === "delegate" && history !== undefined) {
      throw new ConfigError(`${at}.history: only the triage helper reads the conversation`);
    }
    rejectUnknownKeys(definition, ["instructions", "instructions-file", "model"], at);
    const spec = looseRouteSpecOf({ ...definition, route: helper }, at, {
      allowed: [helper],
      default: helper,
      readInstructions: (file, fileAt) => readInstructionsFile(file, fileAt, baseDir),
    });
    const parsed = spec[helper];
    const handoffs =
      helper === "triage" && handoff !== undefined && handoff !== null
        ? parseTriageHandoff(handoff, `${at}.handoff`)
        : undefined;
    const reads =
      helper === "triage" && history !== undefined && history !== null
        ? parseTriageHistory(history, `${at}.history`)
        : undefined;
    if (parsed !== undefined || handoffs !== undefined || reads !== undefined) {
      definitions[helper] = {
        ...parsed,
        ...(handoffs !== undefined && { handoff: handoffs }),
        ...(reads !== undefined && { history: reads }),
      };
    }
  }
  return { mode: mode as DelegateMode, ...definitions };
}

/** The triage helper's `history: { within, max }`; each defaults as {@link DEFAULT_TRIAGE_HISTORY}. */
function parseTriageHistory(value: unknown, where: string): TriageHistory {
  const map = expectMap(value, where);
  const unknown = Object.keys(map).filter((key) => key !== "within" && key !== "max");
  if (unknown.length > 0) {
    throw new ConfigError(`${where}: unknown key ${unknown[0]} (within, max)`);
  }
  const withinMs =
    map.within === undefined
      ? DEFAULT_TRIAGE_HISTORY.withinMs
      : parseShortDuration(map.within, `${where}.within`);
  const max = map.max ?? DEFAULT_TRIAGE_HISTORY.max;
  if (typeof max !== "number" || !Number.isSafeInteger(max) || max < 1 || max > 100) {
    throw new ConfigError(`${where}.max must be a whole number from 1 to 100`);
  }
  return { withinMs, max };
}

/**
 * The triage helper's `handoff:`: role name to what the role takes (a
 * description the triage model reads), or the long form `{ takes,
 * unavailable: { answer, warn-owner } }`. Whether each names a role the bot
 * defines is checked once the bot's `roles:` are read ({@link checkTriageHandoff}).
 */
function parseTriageHandoff(value: unknown, where: string): TriageHandoff[] {
  const map = expectMap(value, where);
  const handoffs: TriageHandoff[] = [];
  const text = (given: unknown, at: string, what: string): string => {
    if (typeof given !== "string" || given.trim() === "") {
      throw new ConfigError(`${at} must say ${what}`);
    }
    if (given.length > 1000) {
      throw new ConfigError(`${at} is longer than 1000 characters`);
    }
    return given.trim();
  };
  for (const [role, entry] of Object.entries(map)) {
    if (!ROLE_NAME.test(role)) {
      throw new ConfigError(`${where}: ${role} is not a role name`);
    }
    const at = `${where}.${role}`;
    const takes = 'what the role takes, such as "Requests to draw a picture."';
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      handoffs.push({ role, description: text(entry, at, takes) });
      continue;
    }
    const long = expectMap(entry, at);
    const unknown = Object.keys(long).filter((key) => key !== "takes" && key !== "unavailable");
    if (unknown.length > 0) {
      throw new ConfigError(`${at}: unknown key ${unknown[0]} (takes, unavailable)`);
    }
    if (long.takes === undefined) {
      throw new ConfigError(`${at}.takes is required: ${takes}`);
    }
    const description = text(long.takes, `${at}.takes`, takes);
    if (long.unavailable === undefined) {
      handoffs.push({ role, description });
      continue;
    }
    const unavailableAt = `${at}.unavailable`;
    // A bare `unavailable:` is `{}`: triage writes the refusal.
    const given = long.unavailable === null ? {} : expectMap(long.unavailable, unavailableAt);
    const extra = Object.keys(given).filter((key) => key !== "answer" && key !== "warn-owner");
    if (extra.length > 0) {
      throw new ConfigError(`${unavailableAt}: unknown key ${extra[0]} (answer, warn-owner)`);
    }
    const warnOwner = given["warn-owner"];
    if (warnOwner !== undefined && typeof warnOwner !== "boolean") {
      throw new ConfigError(`${unavailableAt}.warn-owner must be true or false`);
    }
    const answer =
      given.answer === undefined
        ? undefined
        : text(given.answer, `${unavailableAt}.answer`, "what the person is told");
    handoffs.push({
      role,
      description,
      unavailable: {
        ...(answer !== undefined && { answer }),
        ...(warnOwner === true && { warnOwner: true }),
      },
    });
  }
  if (handoffs.length === 0) {
    throw new ConfigError(`${where} must name at least one role`);
  }
  return handoffs;
}

/** Each role the triage helper may hand messages to must be one the bot's `roles:` defines. */
function checkTriageHandoff(bot: BotConfig, where: string): void {
  const defined = bot.roles?.defined ?? DEFAULT_ROLES.defined;
  for (const { role } of bot.delegate?.triage?.handoff ?? []) {
    if (!defined.has(role)) {
      const names = [...defined.keys()].filter((name) => name !== FRONT_DESK_ROLE);
      throw new ConfigError(
        `${where}.delegation.triage.handoff.${role}: ${role} is not a role the bot defines (${
          names.length === 0 ? "its roles: defines none" : `its roles: ${names.join(", ")}`
        })`,
      );
    }
  }
}

function expectMap(value: unknown, where: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping`);
  }
  return value as Record<string, unknown>;
}

/** The `switchboard:` section: how the switchboard process is started. */
/** OS user and group names, as `share.group` and `share.users` take them. */
const OS_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;

/** Unix socket paths are limited to about 104 bytes on macOS. */
const MAX_SHARED_SOCKET = 100;

function parseSocketPath(value: unknown, where: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where}: socket must be the socket's path`);
  }
  const socket = normaliseDir(value.trim(), `${where}.socket`);
  if (Buffer.byteLength(socket) > MAX_SHARED_SOCKET) {
    throw new ConfigError(`${where}: the socket path is longer than ${MAX_SHARED_SOCKET} bytes`);
  }
  return socket;
}

/** `share: { socket, group, users, trusted }`: a shared socket for other OS users' sessions. */
function parseShare(value: unknown, where: string): ShareConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["socket", "group", "users", "trusted"], where);
  const socket = parseSocketPath(map.socket, where);
  if (typeof map.group !== "string" || !OS_NAME.test(map.group)) {
    throw new ConfigError(`${where}: group must name an OS group`);
  }
  let users: string[] | undefined;
  if (map.users !== undefined) {
    if (
      !Array.isArray(map.users) ||
      map.users.length === 0 ||
      !map.users.every((user) => typeof user === "string" && SHARE_ENTRY.test(user))
    ) {
      throw new ConfigError(
        `${where}: users must list OS users: user, user@host, with * for any part (alice@*, *@laptop)`,
      );
    }
    users = map.users as string[];
  }
  let trusted: string[] | "*" | undefined;
  if (map.trusted === "*" || (Array.isArray(map.trusted) && map.trusted.includes("*"))) {
    // Everyone the share lets in; "*" among names would be ambiguous, so it stands alone.
    if (Array.isArray(map.trusted) && map.trusted.length > 1) {
      throw new ConfigError(`${where}: trusted is "*" or a list of OS user names, not both`);
    }
    trusted = "*";
  } else if (map.trusted !== undefined) {
    if (
      !Array.isArray(map.trusted) ||
      !map.trusted.every((user) => typeof user === "string" && SHARE_ENTRY.test(user))
    ) {
      throw new ConfigError(
        `${where}: trusted must list OS users (user, user@host, with * for any part), or be "*"`,
      );
    }
    trusted = map.trusted as string[];
    const outside =
      users === undefined
        ? []
        : trusted.filter((user) => !user.includes("*") && !coveredByUsers(user, users ?? []));
    if (outside.length > 0) {
      throw new ConfigError(
        `${where}: trusted users must be among users (${outside.join(", ")} is not)`,
      );
    }
  }
  return {
    socket,
    group: map.group,
    ...(users !== undefined && { users }),
    ...(trusted !== undefined && trusted.length > 0 && { trusted }),
  };
}

/**
 * `remote: { socket }`: another OS user's switchboard, reached on its shared
 * socket; `remote: { ssh, command }`: a switchboard on another host, reached over
 * SSH through `teleclaude relay` (#225, step 13).
 */
function parseRemote(value: unknown, where: string): RemoteConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["socket", "ssh", "command"], where);
  if (map.ssh !== undefined) {
    if (map.socket !== undefined) {
      throw new ConfigError(`${where}: give socket (this host) or ssh (another host), not both`);
    }
    return { ssh: parseSshRemote(map.ssh, map.command, where) };
  }
  if (map.command !== undefined) {
    throw new ConfigError(`${where}: command goes with ssh`);
  }
  return { socket: parseSocketPath(map.socket, where) };
}

function parseSshRemote(destination: unknown, command: unknown, where: string): SshRemote {
  if (typeof destination !== "string" || !SSH_DESTINATION.test(destination.trim())) {
    throw new ConfigError(`${where}.ssh: give ssh's destination, [user@]host`);
  }
  if (
    command !== undefined &&
    (typeof command !== "string" || command.trim() === "" || /[\n\r\0]/.test(command))
  ) {
    throw new ConfigError(`${where}.command: give how to run teleclaude there, on one line`);
  }
  return {
    destination: destination.trim(),
    command: typeof command === "string" ? command.trim() : DEFAULT_RELAY_COMMAND,
  };
}

/**
 * A bot whose switchboard another OS user runs: everything the switchboard decides is
 * left at its default here, since only the switchboard's own config counts.
 */
export function remoteBot(
  environment: BotEnvironment,
  name: string,
  remote: RemoteConfig,
  extra: { runner?: RunnerConfig; facts?: FactsConfig } = {},
): BotConfig {
  return {
    name: canonicalBotName(environment, name),
    environment,
    configName: name,
    fileKey: botFileKey(environment, name),
    // No token: the switchboard holds it, and nothing here talks to Telegram.
    token: new Secret(""),
    ownerId: 0,
    setupMode: false,
    retentionMs: DEFAULT_RETENTION_MS,
    staleAfterMs: DEFAULT_STALE_AFTER_MS,
    commands: new Map(),
    confirm: "destructive",
    telemetry: DEFAULT_TELEMETRY,
    pinsFrom: parsePinsFrom(undefined, name),
    quietNotices: true,
    permissionRelay: false,
    permissionRelayTimeoutMs: DEFAULT_PERMISSION_RELAY_TIMEOUT_MS,
    switchboardScope: false,
    alerts: DEFAULT_ALERTS,
    tags: [],
    remote,
    ...(extra.runner !== undefined && { runner: extra.runner }),
    ...(extra.facts !== undefined && { facts: extra.facts }),
  };
}

/** How often sessions measure their periodic facts (`facts:` in a bot's section). */
export interface FactsConfig {
  /** The load and the free disk (`every`). */
  everyMs: number;
  /** The session directory's size, the expensive one (`dir-size-every`). */
  dirSizeEveryMs: number;
  /** How long one count of the directory may take before it stops at a lower bound (`dir-size-budget`). */
  dirSizeBudgetMs: number;
  /**
   * The subscription budget (`budget-every`): read from the session's own CLI
   * (`claude -p /usage`, `codex app-server`), once per account and machine.
   */
  budgetEveryMs: number;
}

export const DEFAULT_FACTS: FactsConfig = {
  everyMs: 5 * 60 * 1000,
  dirSizeEveryMs: 30 * 60 * 1000,
  dirSizeBudgetMs: 60 * 1000,
  budgetEveryMs: 15 * 60 * 1000,
};

/**
 * `facts:`: `every`, `dir-size-every`, `dir-size-budget` and `budget-every`,
 * each a short duration (90s, 5m, 1h).
 */
function parseFacts(value: unknown, where: string): FactsConfig | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(
      `${where} must be a map: every, dir-size-every, dir-size-budget, budget-every`,
    );
  }
  const map = value as Record<string, unknown>;
  rejectUnknownKeys(map, ["every", "dir-size-every", "dir-size-budget", "budget-every"], where);
  const duration = (key: string, fallback: number): number =>
    map[key] === undefined ? fallback : parseShortDuration(map[key], `${where}.${key}`);
  return {
    everyMs: duration("every", DEFAULT_FACTS.everyMs),
    dirSizeEveryMs: duration("dir-size-every", DEFAULT_FACTS.dirSizeEveryMs),
    dirSizeBudgetMs: duration("dir-size-budget", DEFAULT_FACTS.dirSizeBudgetMs),
    budgetEveryMs: duration("budget-every", DEFAULT_FACTS.budgetEveryMs),
  };
}

/**
 * The bot `TELECLAUDE_SOCKET` and `TELECLAUDE_BOT` name, as a remote bot
 * (it replaces a configured one of that name), added to the config; the
 * config as it is without them. With `TELECLAUDE_SANDBOX` (a profile's name),
 * the socket is that sandbox profile's (docs/design/sandboxes.md): a client in
 * the profile's container, which proves nothing on it.
 */
export function withRemoteFromEnv(
  config: Config | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Config {
  const socket = env.TELECLAUDE_SOCKET;
  const sandbox = env.TELECLAUDE_SANDBOX;
  if (sandbox !== undefined && sandbox !== "" && !/^[a-z][a-z0-9-]{0,31}$/.test(sandbox)) {
    throw new ConfigError("TELECLAUDE_SANDBOX must name a sandbox profile");
  }
  // A sandbox profile's runner on another host: its sessions reach the profile over SSH.
  const ssh =
    sandbox === undefined || sandbox === "" || (socket !== undefined && socket !== "")
      ? undefined
      : env.TELECLAUDE_SSH;
  if ((socket === undefined || socket === "") && (ssh === undefined || ssh === "")) {
    if (config === undefined) {
      throw new ConfigError("no config file, and TELECLAUDE_SOCKET is not set");
    }
    return config;
  }
  const named = env.TELECLAUDE_BOT;
  if (named === undefined || named === "") {
    throw new ConfigError(
      `${ssh === undefined ? "TELECLAUDE_SOCKET" : "TELECLAUDE_SSH"} needs TELECLAUDE_BOT, the bot's name`,
    );
  }
  const environment: BotEnvironment = named.startsWith("test:") ? "test" : "production";
  const name = environment === "test" ? named.slice(5) : named;
  if (!BOT_NAME.test(name)) {
    throw new ConfigError("TELECLAUDE_BOT: bot names may contain only letters, digits, _ and -");
  }
  const remote: RemoteConfig =
    ssh !== undefined && ssh !== ""
      ? {
          ssh: parseSshRemote(ssh, env.TELECLAUDE_SSH_COMMAND || undefined, "TELECLAUDE_SSH"),
          sandbox: sandbox as string,
        }
      : {
          socket: parseSocketPath(socket, "TELECLAUDE_SOCKET"),
          ...(sandbox !== undefined && sandbox !== "" && { sandbox }),
        };
  const bot = remoteBot(environment, name, remote);
  const bots = new Map(config?.bots ?? []);
  bots.set(bot.name, bot);
  return {
    ...(config ?? { projects: new Map() }),
    bots,
  };
}

function parseSwitchboard(value: unknown, base: boolean, where: string): boolean {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["scope"], where);
  if (map.scope === undefined) {
    return base;
  }
  if (typeof map.scope !== "boolean") {
    throw new ConfigError(`${where}: scope must be true or false`);
  }
  return map.scope;
}

/** An extension's section of a bot's config (`extensions.<name>`), validated by the extension. */
export interface ExtensionSection {
  name: string;
  /** The section as written (`true` or an empty map: on with nothing to set). */
  value: unknown;
  /** Where it was read, for the extension's error messages. */
  where: string;
  /** The settings file's folder, when the section came from one (relative paths). */
  baseDir?: string;
}

/** The extension names `extensions:` may use (docs/design/extensions.md). */
export const EXTENSION_SECTION_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * `extensions:` — a map of extension name to its section. Only the names are
 * checked here: each extension validates its own section when it loads, and
 * reports what is wrong there. `false` turns one off.
 */
/**
 * The GitHub extension's access (the token's source, the repositories apps may
 * read, user-auth): `extensions.github`, or the old bot-level `github:`, still
 * read with a warning saying where it moved. The extension parses it; here it
 * is only found, with where it was written.
 */
interface GithubAccessOf {
  value?: unknown;
  at?: string;
}

function githubAccessOf(
  legacy: unknown,
  extensions: ExtensionSection[] | undefined,
  where: string,
): GithubAccessOf {
  const section = extensions?.find((entry) => entry.name === "github");
  const hasLegacy = legacy !== undefined && legacy !== null;
  if (section !== undefined && hasLegacy) {
    throw new ConfigError(
      `${where}: github is set both in github: and in extensions.github; keep it in extensions.github`,
    );
  }
  if (section?.baseDir !== undefined) {
    // Like github: before it, the token's source stays in the private config file.
    throw new ConfigError(
      `${section.where} may not be in a settings file; keep it in the private config file`,
    );
  }
  if (section !== undefined) {
    const map = section.value;
    if (typeof map !== "object" || map === null || Object.keys(map).length === 0) {
      return {};
    }
    warnOlderUserAuth(map, section.where);
    return { value: map, at: section.where };
  }
  if (hasLegacy) {
    noteWarning(`${where}.github has moved to ${where}.extensions.github (still read; move it)`);
    warnOlderUserAuth(legacy, `${where}.github`);
    return { value: legacy, at: `${where}.github` };
  }
  return {};
}

/**
 * The sign-in App's client id and secret written in `user-auth` (the older
 * form) are still read; an App is described once, in the section's `apps`.
 */
function warnOlderUserAuth(section: unknown, where: string): void {
  if (typeof section !== "object" || section === null) {
    return;
  }
  const userAuth = (section as Record<string, unknown>)["user-auth"];
  if (
    typeof userAuth === "object" &&
    userAuth !== null &&
    ("client-id" in userAuth || "client-secret-file" in userAuth)
  ) {
    noteWarning(
      `${where}.user-auth: client-id and client-secret-file have moved to the App's entry in ${where}.apps (still read; move them)`,
    );
  }
}

/**
 * The GitHub extension is on when the bot watches GitHub (`watch.github`),
 * takes its webhooks (`webhooks.github`) or has `extensions.github` (or the
 * old `github:`). The watch and webhook keys stay where they are, with no
 * migration; with the access they become its section
 * (extensions/github/README.md#config).
 */
function withGithubSection(
  extensions: ExtensionSection[] | undefined,
  watch: WatchConfig | undefined,
  webhooks: WebhooksConfig | undefined,
  github: GithubAccessOf,
  where: string,
): ExtensionSection[] | undefined {
  const section = extensions?.find((entry) => entry.name === "github");
  if (
    section === undefined &&
    watch?.github === undefined &&
    webhooks?.github === undefined &&
    github.value === undefined
  ) {
    return extensions;
  }
  const value = {
    ...(watch?.github !== undefined && { watch: watch.github }),
    ...(webhooks?.github !== undefined && { webhook: webhooks.github }),
    ...(github.value !== undefined && { access: github.value, accessAt: github.at }),
  };
  return [
    ...(extensions ?? []).filter((entry) => entry !== section),
    { name: "github", value, where: section?.where ?? `${where}.extensions.github` },
  ];
}

/**
 * `extension-paths:` — extension name to the folder it loads from instead of
 * the bundled extensions (docs/design/extensions.md): an absolute path (or one
 * starting with `~/`). The folder is checked when the switchboard loads it.
 */
export function parseExtensionPaths(value: unknown, where: string): Map<string, string> {
  const map = expectMap(value, where);
  const paths = new Map<string, string>();
  for (const [name, entry] of Object.entries(map)) {
    if (!EXTENSION_SECTION_NAME.test(name)) {
      throw new ConfigError(
        `${where}: ${name} is not an extension name (a-z, 0-9 and -, starting with a letter)`,
      );
    }
    paths.set(name, resolvePath(entry, `${where}.${name}`, undefined));
  }
  return paths;
}

export function parseExtensionSections(
  value: unknown,
  where: string,
  base?: string | ((name: string) => string | undefined),
): ExtensionSection[] {
  const map = expectMap(value, where);
  const sections: ExtensionSection[] = [];
  for (const [name, section] of Object.entries(map)) {
    if (!EXTENSION_SECTION_NAME.test(name)) {
      throw new ConfigError(
        `${where}: ${name} is not an extension name (a-z, 0-9 and -, starting with a letter)`,
      );
    }
    if (section === false) {
      continue;
    }
    const baseDir = typeof base === "function" ? base(name) : base;
    sections.push({
      name,
      value: section === true || section === null ? {} : section,
      where: `${where}.${name}`,
      ...(baseDir !== undefined && { baseDir }),
    });
  }
  return sections;
}

/**
 * `storage-bytes` (under `apps:` and a code command's `limits:`) capped the storage the
 * switchboard kept for apps and code commands; programs keep their own data now
 * (docs/apps.md#your-apps-data). Ignored with a warning, so an older config still loads.
 */
function dropStorageBytes(map: Record<string, unknown>, where: string): void {
  if (Object.hasOwn(map, "storage-bytes")) {
    delete map["storage-bytes"];
    noteWarning(
      `${where}.storage-bytes is no longer used (programs keep their own data: docs/apps.md#your-apps-data); remove it`,
    );
  }
}

function rejectUnknownKeys(map: Record<string, unknown>, known: string[], where: string): void {
  checkUnknownKeys(map, known, where, (message) => new ConfigError(message));
}

const SHORT_UNITS: Record<string, number> = { s: 1000, m: 60 * 1000, h: 60 * 60 * 1000 };

/** Parses a short duration such as `90s`, `2m` (minutes) or `1h` into milliseconds. */
export function parseShortDuration(value: unknown, where: string): number {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([smh])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const unit = SHORT_UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (unit === undefined || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ConfigError(`${where} must be a duration such as 90s, 2m (minutes) or 1h`);
  }
  return amount * unit;
}

const TAG_KEYS = [
  "route",
  "instructions",
  "model",
  "session",
  "role",
  "from",
  "chats",
  "retention",
  "priority",
];
/** Keys only the owner's files may set: never a session's tag_watch request. */
const TAG_FILE_KEYS = ["instructions-file", "triage", "delegate", "stranger", "actions"];

/** The old `to:` values, for the error that names their route. */
const OLD_TAG_TARGETS: Record<string, TagRoute> = {
  session: "agent",
  agent: "delegate",
  triage: "triage",
};

/**
 * A bot's `tags:`: hashtag (with or without `#`) → `{ route, instructions,
 * model, from, chats, retention, priority, stranger, actions }`, every key
 * optional. Kept in config order, which breaks ties between tags of the same priority.
 */
export function parseTags(
  value: unknown,
  where: string,
  options: TagWatchOptions = {},
): TagWatch[] {
  if (value === undefined || value === null) {
    return [];
  }
  const map = expectMap(value, where);
  const watches: TagWatch[] = [];
  const seen = new Set<string>();
  for (const [name, entry] of Object.entries(map)) {
    const tag = normalizeTag(name);
    const at = `${where}.${name}`;
    if (tag === undefined) {
      throw new ConfigError(`${at}: a tag may contain only letters, digits and _ (at most 64)`);
    }
    if (seen.has(tag)) {
      throw new ConfigError(`${at}: #${tag} is configured twice (tags are case-insensitive)`);
    }
    seen.add(tag);
    watches.push(parseTagWatch(tag, entry ?? {}, at, options));
  }
  return watches;
}

/**
 * One watch's settings, from the config or from a session's tag_watch request.
 *
 * Where tagged messages go is `route:` in the shared vocabulary (`agent`: the
 * main session, `delegate`: a helper sub-agent, `triage`: a small model);
 * without it they are only kept. A helper route may leave out its definition
 * (the plugin's default instructions apply). `stranger:` and `actions:` come
 * only from the owner's files.
 */
export function parseTagWatch(
  tag: string,
  value: unknown,
  where: string,
  options: TagWatchOptions = {},
): TagWatch {
  const map = expectMap(value, where);
  if (map.to !== undefined) {
    const route = typeof map.to === "string" ? OLD_TAG_TARGETS[map.to] : undefined;
    throw new ConfigError(
      route !== undefined
        ? `${where}: to: ${map.to} is now route: ${route}`
        : `${where}: to: is now route: (agent, delegate or triage)`,
    );
  }
  rejectUnknownKeys(
    map,
    options.files === true ? [...TAG_KEYS, ...TAG_FILE_KEYS] : TAG_KEYS,
    where,
  );
  const readInstructions = (file: unknown, at: string): string => {
    const resolved = resolvePath(file, at, options.baseDir);
    try {
      return readFileSync(resolved, "utf8");
    } catch (error) {
      throw new ConfigError(`${at}: cannot read ${resolved}: ${(error as Error).message}`);
    }
  };
  const watch: TagWatch = { tag, from: "all" };
  // `session:` alone routes the tag too, by the default route (agent).
  if (map.route !== undefined || map.session !== undefined || map.role !== undefined) {
    const spec = looseRouteSpecOf(map, where, {
      allowed: TAG_ROUTES,
      default: "agent",
      refused: {
        deterministic: "a tag has no fixed answer; leave route out to only keep tagged messages",
      },
      readInstructions,
    });
    watch.route = spec.route;
    const definition = looseRouteDefinition(spec);
    if (definition?.instructions !== undefined) {
      watch.instructions = definition.instructions;
    }
    if (definition?.model !== undefined) {
      watch.model = definition.model;
    }
    Object.assign(watch, routeNames(spec));
  } else {
    const given = ["instructions", "instructions-file", "model", "triage", "delegate"].find(
      (key) => map[key] !== undefined,
    );
    if (given !== undefined) {
      throw new ConfigError(`${where}.${given} needs route: triage or route: delegate`);
    }
  }
  if (map.from !== undefined) {
    if (typeof map.from !== "string" || !(TAG_FROM as readonly string[]).includes(map.from)) {
      throw new ConfigError(`${where}.from must be one of ${TAG_FROM.join(", ")}`);
    }
    watch.from = map.from as TagFrom;
  }
  if (map.chats !== undefined) {
    if (
      !Array.isArray(map.chats) ||
      map.chats.length === 0 ||
      !map.chats.every((chat) => typeof chat === "number" && Number.isSafeInteger(chat))
    ) {
      throw new ConfigError(`${where}.chats must be a non-empty list of numeric chat ids`);
    }
    watch.chats = [...new Set(map.chats as number[])];
  }
  if (map.retention !== undefined) {
    watch.retention =
      map.retention === "forever" ? "forever" : parseDuration(map.retention, `${where}.retention`);
  }
  if (map.priority !== undefined) {
    if (typeof map.priority !== "number" || !Number.isSafeInteger(map.priority)) {
      throw new ConfigError(`${where}.priority must be a whole number`);
    }
    watch.priority = map.priority;
  }
  if (map.stranger !== undefined) {
    watch.stranger = parseTagStranger(map.stranger, `${where}.stranger`, readInstructions);
  }
  if (map.actions !== undefined) {
    if (watch.chats === undefined) {
      throw new ConfigError(
        `${where}.actions needs chats: a topic id belongs to a group, so list the group`,
      );
    }
    watch.actions = parseTagActions(map.actions, `${where}.actions`);
  }
  return watch;
}

/** The route keys of a config map. */
function routeKeysOf(map: Record<string, unknown>): Record<string, unknown> {
  const spec: Record<string, unknown> = {};
  for (const key of ROUTE_SPEC_KEYS) {
    if (map[key] !== undefined) {
      spec[key] = map[key];
    }
  }
  return spec;
}

/** Runs a route parser, turning its RouteError into a ConfigError. */
function asConfigError<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}

/** The route keys of a config map, parsed with the shared vocabulary; helpers have default instructions (see parseLooseRouteSpec). */
function looseRouteSpecOf<R extends Route>(
  map: Record<string, unknown>,
  where: string,
  options: RouteSpecOptions<R>,
): LooseRouteSpec<R> {
  return asConfigError(() => parseLooseRouteSpec(routeKeysOf(map), where, options));
}

/** A tag's `stranger:`: `off` (only kept), or a route that may only be triage. */
function parseTagStranger(
  value: unknown,
  where: string,
  readInstructions: (file: unknown, at: string) => string,
): TagStrangerRoute {
  if (value === "off") {
    return {};
  }
  const map = expectMap(value, where);
  if (map.to !== undefined) {
    throw new ConfigError(`${where}: to: is now route: (only triage for strangers)`);
  }
  rejectUnknownKeys(map, [...ROUTE_SPEC_KEYS], where);
  const spec = looseRouteSpecOf(map, where, {
    allowed: ["triage"] as const,
    default: "triage",
    refused: {
      agent: "strangers never reach the main session",
      delegate:
        "not yet for strangers: their helper would need narrower tools than the delegate has",
      deterministic: "a tag has no fixed answer; use stranger: off to only keep the messages",
    },
    readInstructions,
  });
  const definition = looseRouteDefinition(spec);
  return {
    route: "triage",
    ...(definition?.instructions !== undefined && { instructions: definition.instructions }),
    ...(definition?.model !== undefined && { model: definition.model }),
    ...routeNames(spec),
  };
}

/** A tag's `actions:` (config only): `move-to-topic` and `moved-note`. */
function parseTagActions(value: unknown, where: string): TagActions {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["move-to-topic", "moved-note"], where);
  const topic = map["move-to-topic"];
  if (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0) {
    throw new ConfigError(`${where}.move-to-topic must be a forum topic's thread id`);
  }
  const note = map["moved-note"] ?? "ephemeral";
  if (typeof note !== "string" || !(MOVED_NOTES as readonly string[]).includes(note)) {
    throw new ConfigError(`${where}.moved-note must be one of ${MOVED_NOTES.join(", ")}`);
  }
  return { moveToTopic: topic, movedNote: note as MovedNote };
}

/**
 * A bot's `alerts:`: `false` turns every alert off; a map sets `cooldown` and
 * turns single kinds off (`telegram-errors: false`). Every kind is on by default.
 */
function parseAlerts(value: unknown, where: string): AlertsConfig {
  if (value === undefined || value === true) {
    return DEFAULT_ALERTS;
  }
  if (value === false) {
    return {
      ...DEFAULT_ALERTS,
      kinds: { polling: false, "telegram-errors": false, transcription: false, store: false },
    };
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["cooldown", "via", ...ALERT_KINDS], where);
  const via = map.via;
  if (via !== undefined && (typeof via !== "string" || via.trim() === "")) {
    throw new ConfigError(`${where}.via must be the name of another configured bot`);
  }
  const kinds = { ...DEFAULT_ALERTS.kinds };
  for (const kind of ALERT_KINDS) {
    const on = map[kind];
    if (on === undefined) {
      continue;
    }
    if (typeof on !== "boolean") {
      throw new ConfigError(`${where}.${kind} must be true or false`);
    }
    kinds[kind] = on;
  }
  return {
    kinds,
    cooldownMs:
      map.cooldown === undefined
        ? DEFAULT_ALERTS.cooldownMs
        : parseShortDuration(map.cooldown, `${where}.cooldown`),
    ...(typeof via === "string" && { via: via.trim().replace(/^@/, "") }),
  };
}

/**
 * A bot's `secretary:`: `role` (default `secretary`), `retention`, `deletions`
 * (`record` or `notify`), `refusal` (the text for others who connect the
 * bot), and `chats`: each a user id, an `@username`, or `{ chat, route, reply }`,
 * two independent switches. `route` (the role gets its messages as they come)
 * defaults to true, as a listed chat always was; `reply` (the role may answer
 * there as the owner) to false. `default: { route, reply }` (both false when
 * unset) is for every recorded chat `chats` doesn't list, new ones included;
 * a listed chat keeps its own entry, unset switches included. The owner
 * changes them at runtime too (`/secretary`, kept in the store over these;
 * `*` for the default). `exclude` (by chat, sender
 * type and message kind, src/shared/exclude.ts): never recorded.
 */
export function parseSecretary(value: unknown, where: string): SecretaryConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(
    map,
    ["role", "chats", "default", "retention", "deletions", "refusal", "exclude"],
    where,
  );
  const deletions = map.deletions ?? "record";
  if (deletions !== "record" && deletions !== "notify") {
    throw new ConfigError(`${where}.deletions must be record or notify`);
  }
  const refusal = map.refusal ?? DEFAULT_SECRETARY_REFUSAL;
  if (typeof refusal !== "string" || refusal.trim() === "") {
    throw new ConfigError(`${where}.refusal must be a non-empty text`);
  }
  const role = map.role ?? DEFAULT_SECRETARY_ROLE;
  if (typeof role !== "string" || !/^[a-z][a-z0-9-]*$/.test(role)) {
    throw new ConfigError(`${where}.role must be a role name (lowercase letters, digits and -)`);
  }
  const list = map.chats ?? [];
  if (!Array.isArray(list)) {
    throw new ConfigError(
      `${where}.chats must be a list of user ids, @usernames or { chat, route, reply }`,
    );
  }
  const chats: SecretaryChat[] = list.map((entry: unknown, index) => {
    const at = `${where}.chats[${index}]`;
    let chat: unknown = entry;
    let route = true;
    let reply = false;
    if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) {
      const item = entry as Record<string, unknown>;
      rejectUnknownKeys(item, ["chat", "route", "reply"], at);
      chat = item.chat;
      const switches = { route: item.route ?? true, reply: item.reply ?? false };
      for (const [key, value] of Object.entries(switches)) {
        if (typeof value !== "boolean") {
          throw new ConfigError(`${at}.${key} must be true or false`);
        }
      }
      route = switches.route as boolean;
      reply = switches.reply as boolean;
    }
    if (typeof chat === "number" && Number.isSafeInteger(chat) && chat > 0) {
      return { id: chat, route, reply };
    }
    if (typeof chat === "string" && /^@[A-Za-z0-9_]{3,64}$/.test(chat)) {
      return { username: chat.slice(1).toLowerCase(), route, reply };
    }
    throw new ConfigError(`${at}: a chat is a user id (a positive number) or an @username`);
  });
  let fallback: { route: boolean; reply: boolean } | undefined;
  if (map.default !== undefined) {
    const item = expectMap(map.default, `${where}.default`);
    rejectUnknownKeys(item, ["route", "reply"], `${where}.default`);
    const switches = { route: item.route ?? false, reply: item.reply ?? false };
    for (const [key, value] of Object.entries(switches)) {
      if (typeof value !== "boolean") {
        throw new ConfigError(`${where}.default.${key} must be true or false`);
      }
    }
    fallback = { route: switches.route as boolean, reply: switches.reply as boolean };
  }
  const retentionMs =
    map.retention === undefined ? undefined : parseDuration(map.retention, `${where}.retention`);
  let exclude: ExcludeFilter | undefined;
  try {
    exclude = parseExclude(map.exclude, `${where}.exclude`);
  } catch (error) {
    throw new ConfigError((error as Error).message);
  }
  return {
    role,
    chats,
    ...(fallback !== undefined && { default: fallback }),
    deletions,
    refusal,
    ...(retentionMs !== undefined && { retentionMs }),
    ...(exclude !== undefined && { exclude }),
  };
}

/** A bot's `peers:`: `rate-per-minute` and `max-chain`, positive whole numbers. */
function parsePeerLimits(value: unknown, where: string): PeerLimits {
  if (value === undefined || value === null) {
    return DEFAULT_PEER_LIMITS;
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["rate-per-minute", "max-chain"], where);
  const count = (key: string, fallback: number): number => {
    const n = map[key];
    if (n === undefined) {
      return fallback;
    }
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) {
      throw new ConfigError(`${where}.${key} must be a positive whole number`);
    }
    return n;
  };
  return {
    ratePerMinute: count("rate-per-minute", DEFAULT_PEER_LIMITS.ratePerMinute),
    maxChain: count("max-chain", DEFAULT_PEER_LIMITS.maxChain),
  };
}

/**
 * `strangers:`: route (refuse | ignore), refusal, rate-per-hour and ask-owner,
 * and `groups:` overriding route, refusal and rate-per-hour per chat id.
 */
const DMS_LEVEL_KEYS = [...ROUTE_SPEC_KEYS, "response", "photo"] as const;

/**
 * `dms:`: `session:` and `route:` (with its instructions, model, or a
 * deterministic `response` and `photo`) for everyone's private chats, and
 * `users: { <id>: { session, route, ... } }` over them.
 */
function parseDms(value: unknown, where: string, baseDir: string | undefined): DmsConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...DMS_LEVEL_KEYS, "users"], where);
  const base = parseDmsLevel(map, where, baseDir);
  const users = new Map<number, DmsLevel>();
  if (map.users !== undefined && map.users !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.users, `${where}.users`))) {
      const at = `${where}.users.${key}`;
      const id = Number(key);
      if (!Number.isSafeInteger(id) || id <= 0) {
        throw new ConfigError(`${at}: users are named by their numeric Telegram id`);
      }
      const spec = expectMap(entry, at);
      rejectUnknownKeys(spec, [...DMS_LEVEL_KEYS], at);
      users.set(id, parseDmsLevel(spec, at, baseDir));
    }
  }
  return { ...base, users };
}

/** One level of `dms:`: its `session:`, and its route when `route:` is given. */
function parseDmsLevel(
  map: Record<string, unknown>,
  where: string,
  baseDir: string | undefined,
): DmsLevel {
  const session = asConfigError(() => parseRouteSession(map.session, where));
  const role = asConfigError(() => parseRouteRole(map.role, where, map.session));
  const level: DmsLevel = routeNames({
    ...(session !== undefined && { session }),
    ...(role !== undefined && { role }),
  });
  if (map.route === undefined) {
    const given = [
      "instructions",
      "instructions-file",
      "model",
      "triage",
      "delegate",
      "response",
      "photo",
    ].find((key) => map[key] !== undefined);
    if (given !== undefined) {
      throw new ConfigError(`${where}.${given} needs a route`);
    }
    return level;
  }
  const spec = asConfigError(() =>
    parseRouteSpec(map, where, {
      allowed: ROUTES,
      default: "agent",
      readInstructions: (file, at) => readInstructionsFile(file, at, baseDir),
    }),
  );
  const route: DmRoute = { route: spec.route };
  const definition =
    spec.route === "triage" || spec.route === "delegate" ? spec[spec.route] : undefined;
  if (definition?.instructions !== undefined) {
    route.instructions = definition.instructions;
  }
  if (definition?.model !== undefined) {
    route.model = definition.model;
  }
  if (spec.route === "deterministic") {
    if (
      map.response !== undefined &&
      (typeof map.response !== "string" || map.response.trim() === "")
    ) {
      throw new ConfigError(`${where}.response must be a non-empty text`);
    }
    if (typeof map.response === "string") {
      route.response = map.response;
    }
    if (map.photo !== undefined) {
      route.photo = checkPhoto(map.photo, `${where}.photo`, baseDir);
    }
    if (route.response === undefined && route.photo === undefined) {
      throw new ConfigError(`${where}: a deterministic route needs a response or a photo`);
    }
  } else if (map.response !== undefined || map.photo !== undefined) {
    throw new ConfigError(`${where}: response and photo apply only to route deterministic`);
  }
  level.route = route;
  return level;
}

function parseStrangers(value: unknown, where: string): StrangersConfig {
  if (value === undefined || value === null) {
    return DEFAULT_STRANGERS;
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["route", "refusal", "rate-per-hour", "ask-owner", "groups"], where);
  const base = parseStrangerRules(map, DEFAULT_STRANGERS, where);
  const groups = new Map<number, StrangerRules>();
  if (map.groups !== undefined && map.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.groups, `${where}.groups`))) {
      const chatId = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId) || chatId >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap(entry, at);
      rejectUnknownKeys(rules, ["route", "refusal", "rate-per-hour"], at);
      groups.set(chatId, parseStrangerRules(rules, base, at));
    }
  }
  return {
    ...base,
    askOwner: optionalBoolean(map["ask-owner"], `${where}.ask-owner`) ?? DEFAULT_STRANGERS.askOwner,
    groups,
  };
}

function parseStrangerRules(
  map: Record<string, unknown>,
  fallback: StrangerRules,
  where: string,
): StrangerRules {
  const route = map.route ?? fallback.route;
  if (route === "agent") {
    throw new ConfigError(
      `${where}.route: agent is not allowed (strangers never reach the main session); use refuse or ignore`,
    );
  }
  if (route === "triage" || route === "delegate" || route === "deterministic") {
    throw new ConfigError(
      `${where}.route: ${route} is not supported here yet; use refuse (a fixed answer) or ignore, or a tag's stranger: route (triage)`,
    );
  }
  if (!STRANGER_ROUTES.includes(route as StrangerRoute)) {
    throw new ConfigError(`${where}.route must be refuse or ignore`);
  }
  const refusal = map.refusal ?? fallback.refusal;
  if (refusal !== undefined && (typeof refusal !== "string" || refusal.trim() === "")) {
    throw new ConfigError(`${where}.refusal must be a non-empty text`);
  }
  const rate = map["rate-per-hour"] ?? fallback.ratePerHour;
  if (typeof rate !== "number" || !Number.isSafeInteger(rate) || rate <= 0) {
    throw new ConfigError(`${where}.rate-per-hour must be a positive whole number`);
  }
  return {
    route: route as StrangerRoute,
    ...(refusal !== undefined && { refusal: (refusal as string).trim() }),
    ratePerHour: rate,
  };
}

const BOOST_RULE_KEYS = ["thanks", "notify-owner"];
const BOOST_THANKS_KEYS = ["text", "format", "visibility", "topic", ...ROUTE_SPEC_KEYS];

/**
 * `boosts:`: the default rules (`thanks`, `notify-owner` at the top) and
 * `groups:` by chat id. A group's entry takes each key from itself, else from
 * the default; `thanks: off` turns a default thanks off for that group.
 */
function parseBoosts(value: unknown, where: string): BoostConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...BOOST_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map).some((key) => key !== "groups");
  const base = parseBoostRules(map, undefined, where);
  const groups = new Map<number, BoostRules>();
  if (map.groups !== undefined && map.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.groups, `${where}.groups`))) {
      const chatId = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId) || chatId >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap(entry, at);
      rejectUnknownKeys(rules, BOOST_RULE_KEYS, at);
      groups.set(chatId, parseBoostRules(rules, hasDefault ? base : undefined, at));
    }
  }
  return { ...(hasDefault && { default: base }), groups };
}

function parseBoostRules(
  map: Record<string, unknown>,
  fallback: BoostRules | undefined,
  where: string,
): BoostRules {
  let thanks = fallback?.thanks;
  if ("thanks" in map) {
    const entry = map.thanks;
    thanks =
      entry === "off" || entry === false || entry === null
        ? undefined
        : parseBoostThanks(entry, `${where}.thanks`);
  }
  let notifyOwner = fallback?.notifyOwner ?? false;
  if (map["notify-owner"] !== undefined) {
    if (typeof map["notify-owner"] !== "boolean") {
      throw new ConfigError(`${where}.notify-owner must be true or false`);
    }
    notifyOwner = map["notify-owner"];
  }
  return { ...(thanks !== undefined && { thanks }), notifyOwner };
}

function parseBoostThanks(value: unknown, where: string): BoostThanks {
  const map = typeof value === "string" ? { text: value } : expectMap(value, where);
  rejectUnknownKeys(map, BOOST_THANKS_KEYS, where);
  const spec: RouteSpec<BoostThanksRoute> = asConfigError(() =>
    parseRouteSpec(map, where, {
      allowed: BOOST_THANKS_ROUTES,
      default: "deterministic",
      refused: {
        agent: "a booster's name is someone else's text; thanks never reach the main session",
        triage: "helper-written thanks are not supported yet",
        delegate: "helper-written thanks are not supported yet",
      },
      readInstructions: () => {
        throw new ConfigError(`${where}: thanks take no instructions`);
      },
    }),
  );
  if (typeof map.text !== "string" || map.text.trim() === "") {
    throw new ConfigError(`${where}.text must be a non-empty text`);
  }
  const unknown = unknownPlaceholders(map.text, BOOST_PLACEHOLDERS);
  if (unknown.length > 0) {
    const known = BOOST_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
    throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known}`);
  }
  const format = map.format;
  if (format !== undefined && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  // Only the booster sees the thanks by default; public is a choice.
  const visibility = map.visibility ?? "ephemeral";
  if (visibility !== "public" && visibility !== "ephemeral") {
    throw new ConfigError(`${where}.visibility must be public or ephemeral`);
  }
  if (
    map.topic !== undefined &&
    (typeof map.topic !== "number" || !Number.isSafeInteger(map.topic) || map.topic <= 0)
  ) {
    throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
  }
  return {
    ...spec,
    text: map.text.trim(),
    ...(format !== undefined && { format }),
    visibility,
    ...(typeof map.topic === "number" && { topic: map.topic }),
  };
}

const WELCOME_RULE_KEYS = ["topic", "visibility", "retention", "max-per-minute"];
const WELCOME_ANSWER_KEYS = [
  "route",
  "text",
  "format",
  "photo",
  "photos",
  "mode",
  "visibility",
  "sources",
  ...ROUTE_SPEC_KEYS,
];

/**
 * `welcome:`: the default rules (levels and group settings at the top) and
 * `groups:` by chat id. A group's entry takes each key from itself, else from
 * the default. Relative paths (pictures, instruction files) need a settings
 * file, and resolve against its folder.
 */
function parseWelcome(value: unknown, where: string, baseDir: string | undefined): WelcomeConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...WELCOME_LEVELS, ...WELCOME_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map).some((key) => key !== "groups");
  const base = parseWelcomeRules(map, undefined, where, baseDir);
  const groups = new Map<number, WelcomeRules>();
  if (map.groups !== undefined && map.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.groups, `${where}.groups`))) {
      const chatId = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId) || chatId >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap(entry, at);
      rejectUnknownKeys(rules, [...WELCOME_LEVELS, ...WELCOME_RULE_KEYS], at);
      groups.set(chatId, parseWelcomeRules(rules, hasDefault ? base : undefined, at, baseDir));
    }
  }
  return { ...(hasDefault && { default: base }), groups };
}

function parseWelcomeRules(
  map: Record<string, unknown>,
  fallback: WelcomeRules | undefined,
  where: string,
  baseDir: string | undefined,
): WelcomeRules {
  const levels = new Map<WelcomeLevel, WelcomeAnswer>(fallback?.levels ?? []);
  for (const level of WELCOME_LEVELS) {
    if (!(level in map)) {
      continue;
    }
    const entry = map[level];
    if (entry === "off" || entry === false || entry === null) {
      levels.delete(level);
      continue;
    }
    levels.set(level, parseWelcomeAnswer(entry, `${where}.${level}`, baseDir));
  }
  let topic = fallback?.topic;
  if (map.topic !== undefined) {
    if (typeof map.topic !== "number" || !Number.isSafeInteger(map.topic) || map.topic <= 0) {
      throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
    }
    topic = map.topic;
  }
  const visibility =
    parseWelcomeVisibility(map.visibility, `${where}.visibility`) ??
    fallback?.visibility ??
    "public";
  let retentionMs = fallback?.retentionMs;
  if (map.retention !== undefined) {
    retentionMs = parseWelcomeRetention(map.retention, `${where}.retention`);
  }
  let maxPerMinute = fallback?.maxPerMinute ?? DEFAULT_WELCOME_MAX_PER_MINUTE;
  if (map["max-per-minute"] !== undefined) {
    const max = map["max-per-minute"];
    if (typeof max !== "number" || !Number.isSafeInteger(max) || max <= 0) {
      throw new ConfigError(`${where}.max-per-minute must be a positive whole number`);
    }
    maxPerMinute = max;
  }
  return {
    levels,
    ...(topic !== undefined && { topic }),
    visibility,
    ...(retentionMs !== undefined && { retentionMs }),
    maxPerMinute,
  };
}

function parseWelcomeVisibility(value: unknown, where: string): WelcomeVisibility | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value !== "public" && value !== "ephemeral") {
    throw new ConfigError(`${where} must be public or ephemeral`);
  }
  return value;
}

/** A welcome's retention: 90s, 10m, 1h, 1d or `forever`; at most 48 hours (Telegram's limit). */
function parseWelcomeRetention(value: unknown, where: string): number | undefined {
  if (value === "forever") {
    return undefined;
  }
  let ms: number;
  try {
    ms = parseShortDuration(value, where);
  } catch {
    try {
      ms = parseDuration(value, where);
    } catch {
      throw new ConfigError(
        `${where} must be a duration such as 90s, 10m, 1h or 1d (at most 48h), or forever`,
      );
    }
  }
  if (ms > MAX_WELCOME_RETENTION_MS) {
    throw new ConfigError(`${where}: Telegram lets bots delete messages for 48 hours at most`);
  }
  return ms;
}

function parseWelcomePhotos(
  map: Record<string, unknown>,
  where: string,
  baseDir: string | undefined,
): string[] {
  if (map.photo !== undefined && map.photos !== undefined) {
    throw new ConfigError(`${where}: set photo or photos, not both`);
  }
  let list: unknown[] = [];
  if (map.photo !== undefined) {
    list = [map.photo];
  } else if (map.photos !== undefined) {
    if (!Array.isArray(map.photos) || map.photos.length === 0) {
      throw new ConfigError(`${where}.photos must be a list of paths`);
    }
    list = map.photos;
  }
  return list.map((photo, i) => {
    const at = map.photo !== undefined ? `${where}.photo` : `${where}.photos[${i}]`;
    const file = resolvePath(photo, at, baseDir);
    let ok = false;
    try {
      ok = statSync(file).isFile();
    } catch {
      ok = false;
    }
    if (!ok) {
      throw new ConfigError(`${at}: ${file} is not a readable file`);
    }
    return file;
  });
}

/** A welcome level's route: deterministic, triage, delegate or agent. */
function parseWelcomeRoute(
  map: Record<string, unknown>,
  where: string,
  baseDir: string | undefined,
): RouteSpec<WelcomeRoute> {
  try {
    return parseRouteSpec(map, where, {
      allowed: WELCOME_ROUTES,
      default: "deterministic",
      readInstructions: (value, at) => readInstructionsFile(value, at, baseDir),
    });
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
}

/** Reads an `instructions-file` (resolved like every other config path). */
function readInstructionsFile(value: unknown, where: string, baseDir: string | undefined): string {
  const file = resolvePath(value, where, baseDir);
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    throw new ConfigError(`${where}: cannot read ${file}: ${(error as Error).message}`);
  }
}

/**
 * A level's `sources:`: per way in (see WELCOME_SOURCE_KEYS), `off` or a map of
 * keys that replace the level's. A source that names any route key (route,
 * triage, delegate, instructions, model) brings its own route settings; other
 * keys it leaves out come from the level.
 */
function parseWelcomeSources(
  value: unknown,
  level: Record<string, unknown>,
  where: string,
  baseDir: string | undefined,
): Map<WelcomeSourceKey, WelcomeAnswer | "off"> {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...WELCOME_SOURCE_KEYS], where);
  const sources = new Map<WelcomeSourceKey, WelcomeAnswer | "off">();
  for (const key of WELCOME_SOURCE_KEYS) {
    if (!(key in map)) {
      continue;
    }
    const entry = map[key];
    const at = `${where}.${key}`;
    if (entry === "off" || entry === false || entry === null) {
      sources.set(key, "off");
      continue;
    }
    const own = expectMap(entry, at);
    if ("sources" in own) {
      throw new ConfigError(`${at}: sources cannot be nested`);
    }
    const ownRoute = (ROUTE_SPEC_KEYS as readonly string[]).some((k) => k in own);
    const inherited = Object.fromEntries(
      Object.entries(level).filter(
        ([k]) =>
          k !== "sources" && !(ownRoute && (ROUTE_SPEC_KEYS as readonly string[]).includes(k)),
      ),
    );
    sources.set(key, parseWelcomeAnswer({ ...inherited, ...own }, at, baseDir));
  }
  return sources;
}

function parseWelcomeAnswer(
  value: unknown,
  where: string,
  baseDir: string | undefined,
): WelcomeAnswer {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, WELCOME_ANSWER_KEYS, where);
  const sources =
    map.sources === undefined
      ? undefined
      : parseWelcomeSources(map.sources, map, `${where}.sources`, baseDir);
  const spec = parseWelcomeRoute(map, where, baseDir);
  let text: string | undefined;
  if (map.text !== undefined) {
    if (typeof map.text !== "string" || map.text.trim() === "") {
      throw new ConfigError(`${where}.text must be a non-empty text`);
    }
    const unknown = unknownPlaceholders(map.text);
    if (unknown.length > 0) {
      const known = WELCOME_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
      throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known}`);
    }
    text = map.text.trim();
  }
  const format = map.format;
  if (format !== undefined && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  const photos = parseWelcomePhotos(map, where, baseDir);
  const mode = map.mode ?? "alternate";
  if (mode !== "alternate" && mode !== "album") {
    throw new ConfigError(`${where}.mode must be alternate or album`);
  }
  if (mode === "album" && photos.length > 10) {
    throw new ConfigError(`${where}.photos: an album holds at most 10 pictures`);
  }
  if (spec.route === "deterministic" && text === undefined && photos.length === 0) {
    throw new ConfigError(`${where}: a deterministic welcome needs text or a photo`);
  }
  const visibility = parseWelcomeVisibility(map.visibility, `${where}.visibility`);
  return {
    ...spec,
    ...(text !== undefined && { text }),
    ...(format !== undefined && { format }),
    photos,
    photoMode: mode,
    ...(visibility !== undefined && { visibility }),
    ...(sources !== undefined && sources.size > 0 && { sources }),
  };
}

const GUARD_RULE_KEYS = ["notify-owner", "notify-sound", "max-per-minute"];
const GUARD_ANSWER_KEYS = ["decision", "sources", ...ROUTE_SPEC_KEYS];

/**
 * `guard:`: the default rules (standings and group settings at the top) and
 * `groups:` by chat id, as `welcome:`. A standing is a decision (`approve`,
 * `decline`, `queue`), or a map with `route` (deterministic or triage),
 * `decision`, the triage definition and `sources:`.
 */
function parseGuard(value: unknown, where: string, baseDir: string | undefined): GuardConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, [...WELCOME_LEVELS, ...GUARD_RULE_KEYS, "groups"], where);
  const hasDefault = Object.keys(map).some((key) => key !== "groups");
  const base = parseGuardRules(map, undefined, where, baseDir);
  const groups = new Map<number, GuardRules>();
  if (map.groups !== undefined && map.groups !== null) {
    for (const [key, entry] of Object.entries(expectMap(map.groups, `${where}.groups`))) {
      const chatId = Number(key);
      const at = `${where}.groups.${key}`;
      if (!Number.isSafeInteger(chatId) || chatId >= 0) {
        throw new ConfigError(`${at}: groups are keyed by their (negative) chat id`);
      }
      const rules = entry === null ? {} : expectMap(entry, at);
      rejectUnknownKeys(rules, [...WELCOME_LEVELS, ...GUARD_RULE_KEYS], at);
      groups.set(chatId, parseGuardRules(rules, hasDefault ? base : undefined, at, baseDir));
    }
  }
  return { ...(hasDefault && { default: base }), groups };
}

function parseGuardRules(
  map: Record<string, unknown>,
  fallback: GuardRules | undefined,
  where: string,
  baseDir: string | undefined,
): GuardRules {
  const levels = new Map<WelcomeLevel, GuardAnswer>(fallback?.levels ?? []);
  for (const level of WELCOME_LEVELS) {
    if (level in map) {
      levels.set(level, parseGuardAnswer(map[level], `${where}.${level}`, baseDir));
    }
  }
  let notifyOwner: GuardNotify = fallback?.notifyOwner ?? "queued";
  const notify = map["notify-owner"];
  if (notify !== undefined) {
    if (notify === false || notify === "off") {
      notifyOwner = "off";
    } else if (notify === true || notify === "queued" || notify === "all") {
      notifyOwner = notify === true ? "queued" : notify;
    } else {
      throw new ConfigError(`${where}.notify-owner must be queued, all or off`);
    }
  }
  let notifySound = fallback?.notifySound ?? false;
  if (map["notify-sound"] !== undefined) {
    if (typeof map["notify-sound"] !== "boolean") {
      throw new ConfigError(`${where}.notify-sound must be true or false`);
    }
    notifySound = map["notify-sound"];
  }
  let maxPerMinute = fallback?.maxPerMinute ?? DEFAULT_GUARD_MAX_PER_MINUTE;
  if (map["max-per-minute"] !== undefined) {
    const max = map["max-per-minute"];
    if (typeof max !== "number" || !Number.isSafeInteger(max) || max <= 0) {
      throw new ConfigError(`${where}.max-per-minute must be a positive whole number`);
    }
    maxPerMinute = max;
  }
  return { levels, notifyOwner, notifySound, maxPerMinute };
}

function parseGuardDecision(value: unknown, where: string): GuardDecision {
  if (typeof value !== "string" || !(GUARD_DECISIONS as readonly string[]).includes(value)) {
    throw new ConfigError(`${where} must be one of ${GUARD_DECISIONS.join(", ")}`);
  }
  return value as GuardDecision;
}

/**
 * A standing's answer: a decision, or a map with the route keys, `decision`
 * (deterministic: the decision; triage: the fallback, default queue) and
 * `sources:` (per way in, each a decision or a map of its own).
 */
function parseGuardAnswer(
  value: unknown,
  where: string,
  baseDir: string | undefined,
  nested = false,
): GuardAnswer {
  if (typeof value === "string") {
    return { route: "deterministic", decision: parseGuardDecision(value, where) };
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, GUARD_ANSWER_KEYS, where);
  let spec: RouteSpec<GuardRoute>;
  try {
    spec = parseRouteSpec(map, where, {
      allowed: GUARD_ROUTES,
      default: "deterministic",
      refused: {
        agent:
          "join requests are answered within seconds and never reach the main session; use triage",
        delegate: "a helper agent is too slow for Telegram's 10-second answer; use triage",
      },
      readInstructions: (v, at) => readInstructionsFile(v, at, baseDir),
    });
  } catch (error) {
    if (error instanceof RouteError) {
      throw new ConfigError(error.message);
    }
    throw error;
  }
  if (spec.route === "deterministic" && map.decision === undefined) {
    throw new ConfigError(
      `${where}: a deterministic guard needs a decision (approve, decline or queue)`,
    );
  }
  const decision =
    map.decision === undefined ? "queue" : parseGuardDecision(map.decision, `${where}.decision`);
  let sources: Map<GuardSourceKey, GuardAnswer> | undefined;
  if (map.sources !== undefined) {
    if (nested) {
      throw new ConfigError(`${where}: sources cannot be nested`);
    }
    const own = expectMap(map.sources, `${where}.sources`);
    rejectUnknownKeys(own, [...GUARD_SOURCE_KEYS], `${where}.sources`);
    sources = new Map();
    for (const key of GUARD_SOURCE_KEYS) {
      if (key in own) {
        sources.set(key, parseGuardAnswer(own[key], `${where}.sources.${key}`, baseDir, true));
      }
    }
  }
  return {
    ...spec,
    decision,
    ...(sources !== undefined && sources.size > 0 && { sources }),
  };
}

const WATCH_KEYS = ["github", "topics", "all"];
const GITHUB_WATCH_KEYS = ["interval", "budget", "repos"];
const REPO_WATCH_KEYS = [
  "source",
  "events",
  "chat",
  "topic",
  "text",
  "format",
  "approve-button",
  ...ROUTE_SPEC_KEYS,
];
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * `watch:`: sources the switchboard follows. `github:` polls public repositories
 * anonymously: `interval` (default 5m, at least 1m), `budget` (requests an
 * hour the polls may use, default 50, at most 60) and `repos:` keyed by
 * owner/name, each with a route (default agent), the `events` it routes, and
 * for a deterministic post its `chat`, `topic`, `text` and `format`.
 */
function parseWatch(value: unknown, where: string, baseDir: string | undefined): WatchConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, WATCH_KEYS, where);
  const topics =
    map.topics === undefined || map.topics === null
      ? []
      : parseTopicWatches(map.topics, `${where}.topics`, baseDir);
  const all =
    map.all === undefined || map.all === null ? [] : parseAllWatch(map.all, `${where}.all`);
  return {
    ...(map.github !== undefined &&
      map.github !== null && { github: parseGithubWatch(map.github, `${where}.github`, baseDir) }),
    ...(topics.length > 0 && { topics }),
    ...(all.length > 0 && { all }),
  };
}

/**
 * `watch: all:`: the group watch (docs/design/fan-out.md#the-group-watch),
 * group chat id → true where the owner's `@all` fans out (false, as absent,
 * leaves it off). The groups watched, in config order.
 */
function parseAllWatch(value: unknown, where: string): number[] {
  const groups: number[] = [];
  for (const [chatKey, on] of Object.entries(expectMap(value, where))) {
    const at = `${where}.${chatKey}`;
    const chatId = Number(chatKey);
    if (!Number.isSafeInteger(chatId) || chatId >= 0) {
      throw new ConfigError(`${at}: the group watch is keyed by a group's chat id (negative)`);
    }
    if (typeof on !== "boolean") {
      throw new ConfigError(`${at}: must be true (the owner's @all fans out here) or false`);
    }
    if (on) {
      groups.push(chatId);
    }
  }
  return groups;
}

/**
 * `watch: topics:`: group chat id → topic (thread) id → a topic watch (see
 * {@link parseTopicWatch}); an empty entry takes the defaults.
 */
function parseTopicWatches(
  value: unknown,
  where: string,
  baseDir: string | undefined,
): TopicWatch[] {
  const watches: TopicWatch[] = [];
  for (const [chatKey, topics] of Object.entries(expectMap(value, where))) {
    const at = `${where}.${chatKey}`;
    const chatId = Number(chatKey);
    if (!Number.isSafeInteger(chatId) || chatId >= 0) {
      throw new ConfigError(`${at}: topics are keyed by a group's chat id (negative)`);
    }
    for (const [threadKey, entry] of Object.entries(expectMap(topics, at))) {
      const entryAt = `${at}.${threadKey}`;
      const threadId = Number(threadKey);
      if (!Number.isSafeInteger(threadId) || threadId <= 0) {
        throw new ConfigError(`${entryAt}: a topic is keyed by its thread id`);
      }
      watches.push(
        parseTopicWatch(chatId, threadId, entry ?? {}, entryAt, { files: true, baseDir }),
      );
    }
  }
  return watches;
}

const TOPIC_WATCH_KEYS = ["route", "instructions", "model", "session", "role", "from", "events"];
/** Keys only the owner's files may set: never a session's topic_watch request. */
const TOPIC_WATCH_FILE_KEYS = ["instructions-file", "triage", "delegate", "stranger"];

/**
 * One topic watch, from the config or from a session's topic_watch request:
 * `route` (agent by default, delegate or triage; a topic's messages have no
 * fixed answer, so never deterministic), the helper's `instructions` and
 * `model`, `from` (all or allowed), the `events` it routes (TOPIC_EVENTS, all
 * by default), and, from the owner's files only, `stranger:` (triage, or off:
 * the default, strangers' messages are kept, never routed).
 */
export function parseTopicWatch(
  chatId: number,
  threadId: number,
  value: unknown,
  where: string,
  options: TagWatchOptions = {},
): TopicWatch {
  const map = expectMap(value, where);
  rejectUnknownKeys(
    map,
    options.files === true ? [...TOPIC_WATCH_KEYS, ...TOPIC_WATCH_FILE_KEYS] : TOPIC_WATCH_KEYS,
    where,
  );
  const readInstructions = (file: unknown, at: string): string =>
    readInstructionsFile(file, at, options.baseDir);
  const spec = looseRouteSpecOf(map, where, {
    allowed: TAG_ROUTES,
    default: "agent",
    refused: {
      deterministic:
        "a topic's messages have no fixed answer; route them to agent, delegate or triage",
    },
    readInstructions,
  });
  const definition = looseRouteDefinition(spec);
  const watch: TopicWatch = {
    chatId,
    threadId,
    route: spec.route,
    from: "all",
    events: [...TOPIC_EVENTS],
    ...(definition?.instructions !== undefined && { instructions: definition.instructions }),
    ...(definition?.model !== undefined && { model: definition.model }),
    ...routeNames(spec),
  };
  if (map.from !== undefined) {
    if (typeof map.from !== "string" || !(TAG_FROM as readonly string[]).includes(map.from)) {
      throw new ConfigError(`${where}.from must be one of ${TAG_FROM.join(", ")}`);
    }
    watch.from = map.from as TagFrom;
  }
  if (map.events !== undefined) {
    if (!Array.isArray(map.events) || map.events.length === 0) {
      throw new ConfigError(`${where}.events must list events: ${TOPIC_EVENTS.join(", ")}`);
    }
    const events: TopicEventName[] = [];
    for (const event of map.events) {
      if (!(TOPIC_EVENTS as readonly unknown[]).includes(event)) {
        throw new ConfigError(
          `${where}.events: unknown event ${String(event)}; known: ${TOPIC_EVENTS.join(", ")}`,
        );
      }
      if (!events.includes(event as TopicEventName)) {
        events.push(event as TopicEventName);
      }
    }
    watch.events = events;
  }
  if (map.stranger !== undefined) {
    watch.stranger = parseTagStranger(map.stranger, `${where}.stranger`, readInstructions);
  }
  return watch;
}

function parseGithubWatch(
  value: unknown,
  where: string,
  baseDir: string | undefined,
): GithubWatchConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, GITHUB_WATCH_KEYS, where);
  const intervalMs =
    map.interval === undefined
      ? DEFAULT_WATCH_INTERVAL_MS
      : parseShortDuration(map.interval, `${where}.interval`);
  if (intervalMs < MIN_WATCH_INTERVAL_MS) {
    throw new ConfigError(`${where}.interval must be at least 1m`);
  }
  const repos: RepoWatch[] = [];
  const entries = map.repos === undefined ? {} : expectMap(map.repos, `${where}.repos`);
  for (const [name, entry] of Object.entries(entries)) {
    const at = `${where}.repos.${name}`;
    if (!REPO_NAME.test(name)) {
      throw new ConfigError(`${at}: repositories are keyed by owner/name`);
    }
    const repo = name.toLowerCase();
    if (repos.some((watch) => watch.repo === repo)) {
      throw new ConfigError(`${at}: ${repo} is listed twice`);
    }
    repos.push(parseRepoWatch(repo, entry === null ? {} : expectMap(entry, at), at, baseDir));
  }
  if (repos.length === 0) {
    throw new ConfigError(`${where}.repos must list at least one owner/name`);
  }
  const budget = map.budget ?? DEFAULT_GITHUB_BUDGET_PER_HOUR;
  if (
    typeof budget !== "number" ||
    !Number.isSafeInteger(budget) ||
    budget <= 0 ||
    budget > GITHUB_ANONYMOUS_LIMIT_PER_HOUR
  ) {
    throw new ConfigError(
      `${where}.budget must be a number of requests an hour, 1 to ${GITHUB_ANONYMOUS_LIMIT_PER_HOUR} (GitHub's limit without a token)`,
    );
  }
  return { intervalMs, budgetPerHour: budget, repos };
}

function parseRepoWatch(
  repo: string,
  map: Record<string, unknown>,
  where: string,
  baseDir: string | undefined,
): RepoWatch {
  rejectUnknownKeys(map, REPO_WATCH_KEYS, where);
  const spec = asConfigError(() =>
    parseRouteSpec<Route>(map, where, {
      allowed: ["agent", "delegate", "triage", "deterministic"],
      default: "agent",
      readInstructions: (v, at) => readInstructionsFile(v, at, baseDir),
    }),
  );
  let events: GithubEventName[] = [...DEFAULT_GITHUB_EVENTS];
  let byEvent: Partial<Record<GithubEventName, RepoWatch>> | undefined;
  const isEventMap =
    map.events !== null && typeof map.events === "object" && !Array.isArray(map.events);
  if (map.events !== undefined) {
    const listed = isEventMap
      ? Object.keys(map.events as Record<string, unknown>)
      : (map.events as unknown[]);
    if ((!Array.isArray(map.events) && !isEventMap) || listed.length === 0) {
      throw new ConfigError(
        `${where}.events must list events (or map them to their own routes): ${GITHUB_EVENTS.join(", ")}`,
      );
    }
    events = [];
    for (const event of listed) {
      if (!(GITHUB_EVENTS as readonly unknown[]).includes(event)) {
        throw new ConfigError(
          `${where}.events: unknown event ${String(event)}; known: ${GITHUB_EVENTS.join(", ")}`,
        );
      }
      if (!events.includes(event as GithubEventName)) {
        events.push(event as GithubEventName);
      }
    }
  }
  if (isEventMap) {
    for (const [event, value] of Object.entries(map.events as Record<string, unknown>)) {
      const at = `${where}.events.${event}`;
      const own = value === null ? {} : expectMap(value, at);
      if (Object.keys(own).length === 0) {
        continue;
      }
      rejectUnknownKeys(own, EVENT_ROUTE_KEYS, at);
      byEvent ??= {};
      byEvent[event as GithubEventName] = parseRepoWatch(
        repo,
        { ...eventRouteBase(map, own), ...own, events: [event] },
        at,
        baseDir,
      );
    }
  }
  const chat = map.chat;
  if (chat !== undefined && (typeof chat !== "number" || !Number.isSafeInteger(chat))) {
    throw new ConfigError(`${where}.chat must be a chat id`);
  }
  const topic = map.topic;
  if (
    topic !== undefined &&
    (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0)
  ) {
    throw new ConfigError(`${where}.topic must be a forum topic's thread id`);
  }
  if (topic !== undefined && chat === undefined) {
    throw new ConfigError(`${where}.topic needs chat`);
  }
  if (spec.route === "deterministic" && chat === undefined) {
    throw new ConfigError(`${where}: a deterministic watch posts to a chat; set chat`);
  }
  if (spec.route !== "deterministic" && (map.text !== undefined || map.format !== undefined)) {
    throw new ConfigError(`${where}: text and format apply only to route deterministic`);
  }
  const text = map.text ?? DEFAULT_WATCH_TEXT;
  if (typeof text !== "string" || text.trim() === "") {
    throw new ConfigError(`${where}.text must be a non-empty text`);
  }
  const unknown = unknownPlaceholders(text, WATCH_PLACEHOLDERS);
  if (unknown.length > 0) {
    const known = WATCH_PLACEHOLDERS.map((p) => `{${p}}`).join(", ");
    throw new ConfigError(`${where}.text: unknown placeholder {${unknown[0]}}; known: ${known}`);
  }
  const format = map.format;
  if (format !== undefined && format !== "plain" && format !== "markdown" && format !== "html") {
    throw new ConfigError(`${where}.format must be plain, markdown or html`);
  }
  const source = map.source;
  if (source !== undefined && source !== "poll" && source !== "webhook") {
    throw new ConfigError(`${where}.source must be poll or webhook`);
  }
  let approveButton: { app: string } | undefined;
  if (map["approve-button"] !== undefined) {
    const at = `${where}.approve-button`;
    const button = expectMap(map["approve-button"], at);
    rejectUnknownKeys(button, ["app"], at);
    if (typeof button.app !== "string") {
      throw new ConfigError(`${at}.app must be the id of the app whose GitHub sign-in approves`);
    }
    const refused = checkAppId(button.app);
    if (refused !== undefined) {
      throw new ConfigError(`${at}.app: ${refused}`);
    }
    if (spec.route !== "deterministic") {
      throw new ConfigError(
        `${at}: the button goes under the watch's own post, so the route must be deterministic`,
      );
    }
    approveButton = { app: button.app };
  }
  return {
    ...spec,
    repo,
    ...(source === "webhook" && { source }),
    events,
    ...(typeof chat === "number" && { chat }),
    ...(typeof topic === "number" && { topic }),
    text: text.trim(),
    ...(format !== undefined && { format }),
    ...(approveButton !== undefined && { approveButton }),
    ...(byEvent !== undefined && { byEvent }),
  };
}

/** What an event's own route (`events: { <event>: {…} }`) may set: an entry's keys but `source` and `events`. */
const EVENT_ROUTE_KEYS = REPO_WATCH_KEYS.filter((key) => key !== "source" && key !== "events");
/** The keys that define a route's handling; an event that sets one sets them all. */
const ROUTE_DEFINITION_KEYS = [
  "route",
  "delegate",
  "triage",
  "instructions",
  "instructions-file",
  "model",
];

/**
 * The entry's keys an event's own route starts from: everything but `events`,
 * less what the event's keys replace as a whole. An event naming a `role` or
 * a `session` drops both of the entry's; one defining its route (`route`,
 * `instructions`, `triage:`, ...) drops the entry's definition; a `chat`
 * drops the entry's `topic`; and the entry's post (`text`, `format`,
 * `approve-button`) stays only while the route is still deterministic.
 */
function eventRouteBase(
  entry: Record<string, unknown>,
  own: Record<string, unknown>,
): Record<string, unknown> {
  const base: Record<string, unknown> = { ...entry };
  delete base.events;
  const drop = (keys: readonly string[]) => {
    for (const key of keys) {
      delete base[key];
    }
  };
  if ("role" in own || "session" in own) {
    drop(["role", "session"]);
  }
  if (ROUTE_DEFINITION_KEYS.some((key) => key in own)) {
    drop(ROUTE_DEFINITION_KEYS);
  }
  if ("chat" in own) {
    drop(["topic"]);
  }
  if ((own.route ?? base.route ?? "agent") !== "deterministic") {
    drop(["text", "format", "approve-button"]);
  }
  return base;
}

const WEBHOOKS_KEYS = ["listen", "base-path", "public", "public-url", "github"];
const GITHUB_WEBHOOK_KEYS = ["secret", "secret-file"];

/** A public URL: what a tunnel serves the listener's base path as (https, no trailing slash). */
function parsePublicUrl(value: unknown, where: string): string {
  if (
    typeof value !== "string" ||
    !/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~-]+)*$/.test(value.trim())
  ) {
    throw new ConfigError(
      `${where} must be the https URL the tunnel serves the base path as, such as https://example.com/tlc (no trailing slash)`,
    );
  }
  return value.trim();
}

/**
 * `webhooks:` (private config file only): `listen` (host:port, default
 * 127.0.0.1:8470), `base-path` (a prefix such as /tlc, default none),
 * `public: true` to allow a non-loopback address, `public-url` (what a
 * tunnel serves the base path as: Telegram's updates by webhook), and the secret GitHub
 * signs deliveries with: `github.secret`, or `github.secret-file`, a file
 * holding it (read when the listener starts; refused if group or others can
 * read it).
 */
function parseWebhooks(value: unknown, where: string): WebhooksConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, WEBHOOKS_KEYS, where);
  const listen = map.listen ?? "127.0.0.1:8470";
  if (typeof listen !== "string") {
    throw new ConfigError(`${where}.listen must be host:port, such as 127.0.0.1:8470`);
  }
  const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d{1,5})$/.exec(listen.trim());
  const port = match === null ? Number.NaN : Number(match[3]);
  if (match === null || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`${where}.listen must be host:port, such as 127.0.0.1:8470`);
  }
  const host = (match[1] ?? match[2]) as string;
  if (map.public !== undefined && typeof map.public !== "boolean") {
    throw new ConfigError(`${where}.public must be true or false`);
  }
  if (!LOOPBACK_HOSTS.includes(host) && map.public !== true) {
    throw new ConfigError(
      `${where}.listen: ${host} is not a loopback address; put a tunnel in front of 127.0.0.1, or set public: true to listen there anyway`,
    );
  }
  const basePath = map["base-path"] ?? "";
  if (
    typeof basePath !== "string" ||
    (basePath !== "" && !/^(\/[A-Za-z0-9._~-]+)+$/.test(basePath))
  ) {
    throw new ConfigError(`${where}.base-path must be a path such as /tlc (no trailing slash)`);
  }
  const publicUrl =
    map["public-url"] === undefined || map["public-url"] === null
      ? undefined
      : parsePublicUrl(map["public-url"], `${where}.public-url`);
  let github: WebhooksConfig["github"];
  if (map.github !== undefined && map.github !== null) {
    const entry = expectMap(map.github, `${where}.github`);
    rejectUnknownKeys(entry, GITHUB_WEBHOOK_KEYS, `${where}.github`);
    const secret = entry.secret;
    const file = entry["secret-file"];
    if ((secret === undefined) === (file === undefined)) {
      throw new ConfigError(`${where}.github needs secret or secret-file (one of them)`);
    }
    if (file !== undefined) {
      if (typeof file !== "string" || file.trim() === "") {
        throw new ConfigError(`${where}.github.secret-file must be the path of the secret's file`);
      }
      github = { secretFile: normaliseDir(file.trim(), `${where}.github.secret-file`) };
    } else {
      if (typeof secret !== "string" || secret.trim().length < 16) {
        // The value is never quoted back: it is a secret.
        throw new ConfigError(
          `${where}.github.secret must be the webhook secret set on GitHub, at least 16 characters`,
        );
      }
      github = { secret: new Secret(secret.trim()) };
    }
  }
  return {
    host,
    port,
    basePath,
    ...(publicUrl !== undefined && { publicUrl }),
    ...(github !== undefined && { github }),
  };
}

/** How a bot's switchboard takes Telegram's updates (`telegram.updates`). */
export type UpdatesMode = "poll" | "webhook";

/** A bot's `telegram:` section. */
export interface TelegramSettings {
  updates: UpdatesMode;
  /**
   * The Bot API's root URL (`api-root`), when it is not Telegram's own
   * ({@link DEFAULT_API_ROOT}): a router's for a tenant (docs/design/tenants.md).
   * No trailing slash.
   */
  apiRoot?: string;
  /**
   * The per-chat budget of Bot API calls (`budget`; docs/configuration.md#the-per-chat-budget):
   * left out, {@link DEFAULT_TELEGRAM_BUDGET}; false: `budget: off`.
   */
  budget?: TelegramBudget | false;
}

/** `telegram.budget`: calls a minute to one chat, sustained, and the burst after a quiet spell. */
export interface TelegramBudget {
  perMinute: number;
  burst: number;
}

/**
 * 20 calls a minute per chat, 5 at once: Telegram's published guidance (about one message a
 * second in a chat, 20 a minute in a group), not a measured threshold.
 */
export const DEFAULT_TELEGRAM_BUDGET: TelegramBudget = { perMinute: 20, burst: 5 };

/** `telegram.budget`: `off`, or `per-chat` (a rate such as 20/min) and `burst`. */
function parseTelegramBudget(value: unknown, where: string): TelegramBudget | false {
  if (value === false || value === "off") {
    return false;
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["per-chat", "burst"], where);
  let perMinute = DEFAULT_TELEGRAM_BUDGET.perMinute;
  if (map["per-chat"] !== undefined) {
    const rate = parseRate(map["per-chat"]);
    if (rate === undefined) {
      throw new ConfigError(`${where}.per-chat must be a rate such as 20/min or 1/s`);
    }
    perMinute = (rate.count * 60_000) / rate.windowMs;
  }
  const burst = map.burst ?? DEFAULT_TELEGRAM_BUDGET.burst;
  if (typeof burst !== "number" || !Number.isSafeInteger(burst) || burst < 1 || burst > 100) {
    throw new ConfigError(`${where}.burst must be a whole number from 1 to 100`);
  }
  return { perMinute, burst };
}

/** `telegram:` in a bot's section: `updates: poll | webhook`, `api-root`, `budget`. */
function parseTelegramSettings(value: unknown, where: string): TelegramSettings {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["updates", "api-root", "budget"], where);
  const updates = map.updates ?? "poll";
  if (updates !== "poll" && updates !== "webhook") {
    throw new ConfigError(
      `${where}.updates must be poll (the long poll, the default) or webhook (Telegram delivers to the webhook listener)`,
    );
  }
  const apiRoot =
    map["api-root"] === undefined || map["api-root"] === null
      ? undefined
      : parseApiRoot(map["api-root"], `${where}.api-root`);
  const budget =
    map.budget === undefined || map.budget === null
      ? undefined
      : parseTelegramBudget(map.budget, `${where}.budget`);
  return {
    updates,
    ...(apiRoot !== undefined && apiRoot !== DEFAULT_API_ROOT && { apiRoot }),
    ...(budget !== undefined && { budget }),
  };
}

/**
 * `telegram.api-root`: an https URL (http only to a loopback address, such as
 * an SSH tunnel's local end), with no credentials, query or fragment, no `.`
 * or `..` path segments and no trailing slash. The bot's key is sent there
 * with every call.
 */
export function parseApiRoot(value: unknown, where: string): string {
  const text = typeof value === "string" ? value.trim() : undefined;
  const match =
    text === undefined
      ? null
      : /^(https?):\/\/([A-Za-z0-9.-]+|\[::1\])(:\d{1,5})?((?:\/[A-Za-z0-9._~-]+)*)$/.exec(text);
  const segments = match?.[4]?.split("/").slice(1) ?? [];
  const port = match?.[3] === undefined ? undefined : Number(match[3].slice(1));
  if (
    text === undefined ||
    match === null ||
    segments.some((segment) => segment === "." || segment === "..") ||
    (port !== undefined && (port < 1 || port > 65535))
  ) {
    throw new ConfigError(
      `${where} must be the Bot API's root URL, such as https://router.example.com or http://127.0.0.1:8481 (https, or http to this machine only; no user, query or trailing slash)`,
    );
  }
  const host = (match[2] as string).toLowerCase();
  if (match[1] === "http" && !isLoopbackHost(host)) {
    throw new ConfigError(
      `${where}: http only to this machine (127.0.0.1, ::1 or localhost, such as an SSH tunnel's end); the bot's key is sent with every call, so use https anywhere else`,
    );
  }
  return text;
}

function isLoopbackHost(host: string): boolean {
  return (
    LOOPBACK_HOSTS.includes(host) ||
    host === "[::1]" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

const APPS_KEYS = [
  "public-url",
  "max-apps",
  "max-app-bytes",
  "unused-after",
  "direct-link",
  "permanent",
  "links",
  "relay",
  "telegram-login",
  "access-log",
];
const TELEGRAM_LOGIN_KEYS = ["client-secret-file"];
const RELAY_KEYS = [
  "max-message",
  "rate",
  "burst",
  "send-buffer",
  "connections-per-group",
  "sockets-per-person",
  "groups-per-socket",
  "ticket-ttl",
  "admit-timeout",
  "admissions-per-minute",
  "app-bytes-per-second",
  "bot-bytes-per-second",
];

/**
 * `apps.relay:`: the app rooms' relay's limits (docs/configuration.md,
 * docs/design/app-rooms.md#limits); each key not given keeps its default,
 * measured by the load test.
 */
function parseRelayLimits(value: unknown, where: string): RelayLimits {
  const limits: RelayLimits = { ...DEFAULT_RELAY_LIMITS };
  if (value === undefined || value === null) {
    return limits;
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, RELAY_KEYS, where);
  const size = (key: string, max: number): number | undefined => {
    if (map[key] === undefined) {
      return undefined;
    }
    const bytes = parseBytes(map[key]);
    if (bytes === undefined || bytes < 1 || bytes > max) {
      throw new ConfigError(`${where}.${key} must be a size such as 16KiB (at most ${max} bytes)`);
    }
    return bytes;
  };
  const count = (key: string, max: number): number | undefined => {
    const raw = map[key];
    if (raw === undefined) {
      return undefined;
    }
    if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1 || raw > max) {
      throw new ConfigError(`${where}.${key} must be a whole number from 1 to ${max}`);
    }
    return raw;
  };
  const time = (key: string): number | undefined =>
    map[key] === undefined ? undefined : parseShortDuration(map[key], `${where}.${key}`);
  const set = <K extends keyof RelayLimits>(key: K, read: number | undefined): void => {
    if (read !== undefined) {
      limits[key] = read;
    }
  };
  set("maxMessageBytes", size("max-message", 1024 * 1024));
  set("rate", count("rate", 10_000));
  set("burst", count("burst", 100_000));
  set("sendBufferBytes", size("send-buffer", 64 * 1024 * 1024));
  set("connectionsPerGroup", count("connections-per-group", 10_000));
  set("socketsPerPerson", count("sockets-per-person", 1000));
  set("groupsPerSocket", count("groups-per-socket", 1000));
  set("ticketTtlMs", time("ticket-ttl"));
  set("admitTimeoutMs", time("admit-timeout"));
  set("admissionsPerMinute", count("admissions-per-minute", 100_000));
  set("appBytesPerSecond", size("app-bytes-per-second", 1024 * 1024 * 1024));
  set("botBytesPerSecond", size("bot-bytes-per-second", 1024 * 1024 * 1024));
  if (limits.burst < 1 || limits.sendBufferBytes < limits.maxMessageBytes) {
    throw new ConfigError(`${where}.send-buffer must be at least max-message`);
  }
  return limits;
}

const LINKS_KEYS = ["upload-max-size", "keep-uploads", "secret-folders"];

/** `apps.links:`: the one-shot upload (and secret) links' settings (docs/one-shot-links.md). */
function parseLinksConfig(value: unknown, where: string): OneShotLinksConfig {
  if (value === undefined || value === null) {
    return {};
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, LINKS_KEYS, where);
  const config: OneShotLinksConfig = {};
  if (map["upload-max-size"] !== undefined) {
    const bytes = parseBytes(map["upload-max-size"]);
    if (bytes === undefined || bytes > MAX_UPLOAD_MAX_BYTES) {
      throw new ConfigError(`${where}.upload-max-size must be a size such as 2GiB (at most 20GiB)`);
    }
    config.uploadMaxBytes = bytes;
  }
  if (map["keep-uploads"] !== undefined) {
    config.keepUploadsMs = parseDuration(map["keep-uploads"], `${where}.keep-uploads`);
  }
  const folders = map["secret-folders"];
  if (folders !== undefined && folders !== null) {
    if (!Array.isArray(folders)) {
      throw new ConfigError(`${where}.secret-folders must be a list of folders`);
    }
    config.secretFolders = folders.map((entry, index) => {
      const resolved = resolvePath(entry, `${where}.secret-folders[${index}]`, undefined);
      if (resolved === "/") {
        throw new ConfigError(`${where}.secret-folders[${index}] can't be the root folder`);
      }
      return resolved;
    });
  }
  return config;
}
const PERMANENT_APP_KEYS = ["mount", "dir", "title", "access", "manifest", "files"];

/** Manifest fields a permanent app's own keys set: its `manifest:` patch may not. */
const PERMANENT_OWN_FIELDS = ["id", "title", "access"];

/**
 * A permanent app's `manifest:`: a merge patch over its folder's `app.json`.
 * Its id, title and access come from the app's own keys. The merged manifest
 * is validated like any app.json when the app is taken (an unknown field
 * refuses that app, not the bot).
 */
function parsePermanentManifest(value: unknown, at: string): Record<string, unknown> {
  const patch = expectMap(value, at);
  for (const key of Object.keys(patch)) {
    if (PERMANENT_OWN_FIELDS.includes(key)) {
      throw new ConfigError(`${at}.${key}: set it on the permanent app itself, not in manifest:`);
    }
  }
  return patch;
}

/**
 * A permanent app's `files:`: JSON files by name (such as `config.json`),
 * served over or next to the folder's; each value is written as JSON.
 */
function parsePermanentFiles(value: unknown, at: string): Record<string, string> {
  const map = expectMap(value, at);
  const files: Record<string, string> = {};
  for (const [name, content] of Object.entries(map)) {
    const why = checkFilePath(name);
    if (why !== undefined) {
      throw new ConfigError(`${at}: ${why}`);
    }
    if (!name.endsWith(".json")) {
      throw new ConfigError(`${at}: ${name}: the config supplies JSON files only (name.json)`);
    }
    if (name === "app.json") {
      throw new ConfigError(`${at}: app.json is the manifest; change it with manifest:`);
    }
    if (content === undefined || content === null) {
      throw new ConfigError(`${at}.${name} must be the file's JSON value`);
    }
    files[name] = `${JSON.stringify(content, null, 2)}\n`;
  }
  return files;
}

/**
 * `apps:`: `public-url` (what the tunnel serves the listener's base path
 * as), optional limits, and `permanent` apps: a map of id to `{mount, dir,
 * title?, access?, manifest?, files?}`, snapshotted at start-up and on reload.
 */
function parseApps(value: unknown, where: string, baseDir: string | undefined): AppsConfig {
  const map = expectMap(value, where);
  dropStorageBytes(map, where);
  rejectUnknownKeys(map, APPS_KEYS, where);
  const publicUrl = parsePublicUrl(map["public-url"], `${where}.public-url`);
  const maxApps = map["max-apps"] ?? DEFAULT_MAX_APPS;
  if (
    typeof maxApps !== "number" ||
    !Number.isSafeInteger(maxApps) ||
    maxApps < 1 ||
    maxApps > 500
  ) {
    throw new ConfigError(`${where}.max-apps must be a number from 1 to 500`);
  }
  const maxAppBytes =
    map["max-app-bytes"] === undefined ? DEFAULT_MAX_APP_BYTES : parseBytes(map["max-app-bytes"]);
  if (maxAppBytes === undefined || maxAppBytes > 512 * 1024 * 1024) {
    throw new ConfigError(`${where}.max-app-bytes must be a size such as 20MiB (at most 512MiB)`);
  }
  const unusedAfterMs =
    map["unused-after"] === undefined
      ? DEFAULT_UNUSED_AFTER_MS
      : parseDuration(map["unused-after"], `${where}.unused-after`);
  if (unusedAfterMs < 2 * APP_DAY_MS) {
    throw new ConfigError(`${where}.unused-after must be at least 2d`);
  }
  const directLink = map["direct-link"];
  if (
    directLink !== undefined &&
    directLink !== null &&
    (typeof directLink !== "string" || !isDirectLink(directLink))
  ) {
    throw new ConfigError(
      `${where}.direct-link must be main-app (the bot's main Mini App) or the short name of a Mini App from BotFather's /newapp (3-30 of A-Z, a-z, 0-9 and _)`,
    );
  }
  const accessLog = map["access-log"] ?? "info";
  if (accessLog !== "info" && accessLog !== "debug" && accessLog !== "off") {
    throw new ConfigError(`${where}.access-log must be info, debug or off`);
  }
  const permanent: PermanentAppConfig[] = [];
  if (map.permanent !== undefined && map.permanent !== null) {
    for (const [id, raw] of Object.entries(expectMap(map.permanent, `${where}.permanent`))) {
      const at = `${where}.permanent.${id}`;
      const why = checkAppId(id);
      if (why !== undefined) {
        throw new ConfigError(`${at}: ${why}`);
      }
      const entry = expectMap(raw, at);
      rejectUnknownKeys(entry, PERMANENT_APP_KEYS, at);
      const mount = entry.mount;
      if (typeof mount !== "string") {
        throw new ConfigError(`${at}.mount must be a path such as /board/`);
      }
      const bad = checkMount(mount);
      if (bad !== undefined) {
        throw new ConfigError(`${at}: ${bad}`);
      }
      const clash = permanent.find((other) => mountsOverlap(other.mount, mount));
      if (clash !== undefined) {
        throw new ConfigError(
          `${at}: mount ${mount} nests with ${clash.mount} of permanent app ${clash.id}`,
        );
      }
      if (typeof entry.dir !== "string" || entry.dir.trim() === "") {
        throw new ConfigError(`${at}.dir must be the app's folder`);
      }
      const title = entry.title;
      if (
        title !== undefined &&
        (typeof title !== "string" || title.trim() === "" || title.length > 64)
      ) {
        throw new ConfigError(`${at}.title must be 1-64 characters`);
      }
      const access = parseAccess(entry.access);
      if (typeof access === "object" && "error" in access) {
        throw new ConfigError(`${at}: ${access.error}`);
      }
      const manifest =
        entry.manifest === undefined || entry.manifest === null
          ? undefined
          : parsePermanentManifest(entry.manifest, `${at}.manifest`);
      const files =
        entry.files === undefined || entry.files === null
          ? undefined
          : parsePermanentFiles(entry.files, `${at}.files`);
      permanent.push({
        id,
        mount,
        dir: resolvePath(entry.dir, `${at}.dir`, baseDir),
        ...(typeof title === "string" && { title: title.trim() }),
        access,
        ...(manifest !== undefined && { manifest }),
        ...(files !== undefined && { files }),
      });
    }
  }
  return {
    publicUrl,
    maxApps,
    maxAppBytes,
    unusedAfterMs,
    ...(typeof directLink === "string" && { directLink }),
    permanent,
    ...(map.links !== undefined &&
      map.links !== null && { links: parseLinksConfig(map.links, `${where}.links`) }),
    relay: parseRelayLimits(map.relay, `${where}.relay`),
    ...(map["telegram-login"] !== undefined &&
      map["telegram-login"] !== null && {
        telegramLogin: parseTelegramLogin(
          map["telegram-login"],
          `${where}.telegram-login`,
          baseDir,
        ),
      }),
    accessLog,
  };
}

/**
 * `apps.telegram-login`: "Log In with Telegram" on the apps' pages (docs/apps.md#log-in-with-telegram):
 * the client secret BotFather's Login Widget gives, in a file of its own.
 */
function parseTelegramLogin(
  value: unknown,
  where: string,
  baseDir: string | undefined,
): { clientSecretFile: string } {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, TELEGRAM_LOGIN_KEYS, where);
  return {
    clientSecretFile: resolvePath(
      map["client-secret-file"],
      `${where}.client-secret-file`,
      baseDir,
    ),
  };
}

/** One process can bind an address: two bots may not listen on the same one. */
function checkWebhookListeners(bots: ReadonlyMap<string, BotConfig>, source: string): void {
  const seen = new Map<string, string>();
  for (const bot of bots.values()) {
    if (bot.webhooks === undefined) {
      continue;
    }
    const other = seen.get(String(bot.webhooks.port));
    if (other !== undefined) {
      throw new ConfigError(
        `${source}: webhooks of ${other} and ${bot.name} both listen on port ${bot.webhooks.port}; one bot hosts the listener`,
      );
    }
    seen.set(String(bot.webhooks.port), bot.name);
  }
}

/**
 * Anonymous GitHub requests are limited per IP address, so every bot's polls
 * count together: the config is refused when they would use more than the
 * budget (`budget`, default 50 of GitHub's 60 an hour; where bots set
 * different budgets, the lowest applies to all of them).
 */
function checkGithubBudget(bots: ReadonlyMap<string, BotConfig>, source: string): void {
  let total = 0;
  let budget = GITHUB_ANONYMOUS_LIMIT_PER_HOUR;
  const users: string[] = [];
  for (const bot of bots.values()) {
    const github = bot.watch?.github;
    if (github === undefined) {
      continue;
    }
    total += githubRequestsPerHour(github);
    budget = Math.min(budget, github.budgetPerHour);
    users.push(
      `${bot.name}: ${github.repos.length} repo(s) every ${github.intervalMs / 60_000} min`,
    );
  }
  if (total > budget) {
    throw new ConfigError(
      `${source}: watch.github would make ${Math.ceil(total)} requests an hour (${users.join("; ")}); ` +
        "GitHub allows 60 an hour without a token, shared by every bot on this machine, and the " +
        `budget is ${budget}: poll fewer repositories or less often, or raise watch.github.budget (at most 60)`,
    );
  }
}

/** `status-message`: true / false, or a map with `pin` and `disconnected-after` (on when given). */
function parseStatusMessage(value: unknown, where: string): StatusMessageConfig {
  if (value === undefined || value === null || value === true) {
    return DEFAULT_STATUS_MESSAGE;
  }
  if (value === false) {
    return { ...DEFAULT_STATUS_MESSAGE, enabled: false };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be true, false, or a map with pin and disconnected-after`);
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["enabled", "pin", "disconnected-after"], where);
  const after = map["disconnected-after"];
  return {
    enabled: optionalBoolean(map.enabled, `${where}.enabled`) ?? true,
    pin: optionalBoolean(map.pin, `${where}.pin`) ?? DEFAULT_STATUS_MESSAGE.pin,
    disconnectedAfterMs:
      after === undefined
        ? DEFAULT_STATUS_MESSAGE.disconnectedAfterMs
        : after === 0 || after === "0" || after === false || after === "off"
          ? 0
          : parseShortDuration(after, `${where}.disconnected-after`),
  };
}

/** `deliver-edits`: false (the default), true, or a map with debounce and model; undefined is off. */
export function parseDeliverEdits(value: unknown, where: string): DeliverEditsConfig | undefined {
  if (value === undefined || value === null || value === false) {
    return undefined;
  }
  if (value === true) {
    return DEFAULT_DELIVER_EDITS;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be true, false, or a map with debounce and model`);
  }
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["enabled", "debounce", "model"], where);
  if (optionalBoolean(map.enabled, `${where}.enabled`) === false) {
    return undefined;
  }
  const model = map.model;
  if (model !== undefined && (typeof model !== "string" || model.trim() === "")) {
    throw new ConfigError(`${where}.model must be a model name, such as haiku`);
  }
  return {
    debounceMs:
      map.debounce === undefined
        ? DEFAULT_DELIVER_EDITS.debounceMs
        : parseShortDuration(map.debounce, `${where}.debounce`),
    model: typeof model === "string" ? model.trim() : DEFAULT_DELIVER_EDITS.model,
  };
}

/** `stale-after`: a short duration, or `0` / `off` to act on every message however old. */
function parseStaleAfter(value: unknown, where: string): number {
  if (value === 0 || value === "0" || value === false || value === "off") {
    return 0;
  }
  return parseShortDuration(value, where);
}

const MANAGED_KEYS = ["venv", "model", "device", "gpu-libraries", "language"];
const BEHAVIOUR_KEYS = ["auto", "video-notes", "max-duration", "timeout"];

function parseTranscribe(
  value: unknown,
  where: string,
  baseDir?: string | undefined,
): TranscribeConfig {
  // `transcribe: {}` (or an empty section) means the managed environment with its defaults.
  const map = value === null ? {} : expectMap(value, where);
  rejectUnknownKeys(map, ["command", ...MANAGED_KEYS, ...BEHAVIOUR_KEYS], where);
  const behaviour: TranscribeBehaviour = {
    ...(map.auto !== undefined &&
      map.auto !== false && { autoMaxMs: parseShortDuration(map.auto, `${where}.auto`) }),
    videoNotes: optionalBoolean(map["video-notes"], `${where}.video-notes`) ?? false,
    maxDurationMs:
      map["max-duration"] === undefined
        ? DEFAULT_TRANSCRIBE_MAX_DURATION_MS
        : parseShortDuration(map["max-duration"], `${where}.max-duration`),
    timeoutMs:
      map.timeout === undefined
        ? DEFAULT_TRANSCRIBE_TIMEOUT_MS
        : parseShortDuration(map.timeout, `${where}.timeout`),
  };
  if (map.command !== undefined) {
    const managed = MANAGED_KEYS.filter((key) => map[key] !== undefined);
    if (managed.length > 0) {
      throw new ConfigError(
        `${where}: command replaces the managed environment; drop ${managed.join(", ")}`,
      );
    }
    const command = map.command;
    if (
      !Array.isArray(command) ||
      command.length === 0 ||
      !command.every((arg) => typeof arg === "string" && arg !== "")
    ) {
      throw new ConfigError(`${where}.command must be a list: the program, then its arguments`);
    }
    if (!command.some((arg) => arg.includes("{input}"))) {
      throw new ConfigError(`${where}.command must pass the audio file as {input}`);
    }
    const [program, ...args] = command as string[];
    return { kind: "command", command: [expandHome(program as string), ...args], ...behaviour };
  }
  const venv = map.venv ?? DEFAULT_TRANSCRIBE_VENV;
  if (typeof venv !== "string" || venv.trim() === "") {
    throw new ConfigError(`${where}.venv must be a folder`);
  }
  const model = map.model ?? DEFAULT_TRANSCRIBE_MODEL;
  if (typeof model !== "string" || !/^[\w./-]{1,200}$/.test(model)) {
    throw new ConfigError(`${where}.model must be a model name such as large-v3-turbo or small`);
  }
  const device = map.device ?? "auto";
  if (device !== "auto" && device !== "cuda" && device !== "cpu") {
    throw new ConfigError(`${where}.device must be auto, cuda or cpu`);
  }
  const gpu = map["gpu-libraries"] ?? "auto";
  if (gpu !== "auto" && typeof gpu !== "boolean") {
    throw new ConfigError(`${where}.gpu-libraries must be auto, true or false`);
  }
  const language = map.language;
  if (language !== undefined && (typeof language !== "string" || !/^[a-z]{2,3}$/.test(language))) {
    throw new ConfigError(`${where}.language must be a language code such as ru or en`);
  }
  return {
    kind: "managed",
    venv: resolvePath(venv, `${where}.venv`, baseDir),
    model,
    device,
    gpuLibraries: gpu,
    ...(typeof language === "string" && { language }),
    ...behaviour,
  };
}

function optionalBoolean(value: unknown, where: string): boolean | undefined {
  if (value !== undefined && typeof value !== "boolean") {
    throw new ConfigError(`${where} must be true or false`);
  }
  return value;
}

function expandHome(file: string): string {
  return file === "~" || file.startsWith("~/") ? path.join(homedir(), file.slice(1)) : file;
}

function expectBot(
  value: unknown,
  bots: ReadonlyMap<string, BotConfig>,
  invalidBots: ReadonlyMap<string, string>,
  where: string,
): asserts value is string {
  // A bot set aside as invalid is still named here: using it gives its own error.
  if (typeof value !== "string" || !(bots.has(value) || invalidBots.has(value))) {
    throw new ConfigError(`${where} must name a bot configured under telegram`);
  }
}

/**
 * A path from the config: `~` expanded; relative paths resolve against
 * `baseDir` (a settings file's folder), and are refused without one.
 */
function resolvePath(value: unknown, where: string, baseDir: string | undefined): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${where} must be a path`);
  }
  const expanded = expandHome(value.trim());
  if (path.isAbsolute(expanded)) {
    return path.resolve(expanded);
  }
  if (baseDir === undefined) {
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path.resolve(baseDir, expanded);
}

/**
 * The settings file a bot's config entry names (`settings:`), resolved as the
 * config reads it; undefined when it names none. Throws a ConfigError on a
 * path the config would refuse.
 */
export function botSettingsFile(entry: unknown, where: string, source: string): string | undefined {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    return undefined;
  }
  const settings = (entry as Record<string, unknown>).settings;
  if (settings === undefined || settings === null) {
    return undefined;
  }
  return resolvePath(
    settings,
    `${where}.settings`,
    path.isAbsolute(source) ? path.dirname(source) : undefined,
  );
}

/**
 * The keys renamed when the sidecar became the switchboard and the wrapper the
 * runner: refused, never read, with the command that rewrites them. Remove
 * together with `teleclaude migrate` (src/runner/migrate.ts).
 */
const RENAMED_KEYS: Readonly<Record<string, string>> = {
  sidecar: "switchboard",
  wrapper: "runner",
};

function refuseRenamedKeys(
  map: Record<string, unknown>,
  keys: readonly (keyof typeof RENAMED_KEYS)[],
  where: string,
): void {
  for (const key of keys) {
    if (Object.hasOwn(map, key)) {
      throw new ConfigError(
        `${where}: ${key}: is now ${RENAMED_KEYS[key]}:; run \`teleclaude migrate\` to rewrite the config files`,
      );
    }
  }
}

/** Keys a bot's settings file may not hold: secrets stay in the private config file. */
/**
 * How much of a runner session's tool activity the owner sees (`runner: progress:`): `none`,
 * `line` (live, the default), `throttled` (a line edited at most every `progress-interval`),
 * `summary` (one line when the turn ends) or `each`.
 */
export const RUNNER_PROGRESS = ["none", "line", "throttled", "summary", "each"] as const;

/** How often `progress: throttled` edits its line at most, by default. */
export const DEFAULT_PROGRESS_INTERVAL_MS = 15_000;

/**
 * How a runner installed on its own (the installation script's `current`, not the plugin) gets
 * new releases: `manual`, only when you run the script again; `ask`, it looks for one now and
 * then and asks the owner; `auto`, it installs one by itself.
 */
export const RELEASE_MODES = ["manual", "ask", "auto"] as const;
export type ReleaseMode = (typeof RELEASE_MODES)[number];
export type RunnerProgress = (typeof RUNNER_PROGRESS)[number];

export interface RunnerConfig {
  /**
   * none: only the answers; line (default): one progress line per turn, edited live;
   * throttled: that line edited at most every `progressIntervalMs`; summary: one line per turn
   * when it ends; each: a line per tool.
   */
  progress: RunnerProgress;
  /** `progress-interval`: how often a `throttled` progress line is edited at most. */
  progressIntervalMs?: number;
  /** `typing: false`: the runner's sessions never show "typing…" (default true). */
  typing?: false;
  /**
   * Answers stream as a live draft with a Stop button while they are written
   * (default true); false: "typing…" only.
   */
  drafts: boolean;
  /**
   * The runner restarts itself on a newly installed plugin version between
   * turns (default true); false: it keeps running the version it started with.
   */
  updates: boolean;
  /**
   * `updates: manual | ask | auto` (`true` is `manual`): how a runner installed on its own gets
   * new releases; restarting on them is {@link updates}. A plugin's runner follows the plugin.
   */
  releases: ReleaseMode;
  /**
   * Stall checks (`stall:`): how long a turn may wait on Claude's API with no
   * output, and a tool call go without a result, before the owner is told and
   * offered to stop the turn or kill the command; false: no stall checks.
   */
  stall: RunnerStall | false;
  /**
   * Briefs (`brief: true`, #409): when a runner session goes idle after work, its `/recap`
   * goes to its topic, paid from its plan. Off by default; the owner's `/brief on|off` in a
   * session's topic wins for that session.
   */
  brief?: true;
}

/** The stall checks' thresholds, in milliseconds (`runner: stall:`). */
export interface RunnerStall {
  /** No output while waiting on the model (default 2m). */
  model: number;
  /** A Bash (or other slow) tool call with no result (default 10m). */
  tool: number;
  /** A quick tool's call (reads, searches, edits) with no result (default 2m). */
  quick: number;
  /** A background command still running (default 30m). */
  background: number;
}

export const DEFAULT_RUNNER_STALL: RunnerStall = {
  model: 2 * 60_000,
  tool: 10 * 60_000,
  quick: 2 * 60_000,
  background: 30 * 60_000,
};

/**
 * `roles:` (docs/design/roles.md): `default:` names the role a session holds
 * when none is set (`generic` unless set); every other key defines a role,
 * with its `dispatch` (required, but on the built-in front desk) and
 * `offline`. `generic` is no role and cannot be defined.
 */
function parseRoles(value: unknown, where: string, baseDir: string | undefined): RolesConfig {
  const map = expectMap(value, where);
  const defined = new Map<string, RoleDefinition>([[FRONT_DESK_ROLE, FRONT_DESK_DEFINITION]]);
  for (const [name, entry] of Object.entries(map)) {
    if (name === "default") {
      continue;
    }
    const at = `${where}.${name}`;
    if (name === GENERIC_ROLE) {
      throw new ConfigError(`${at}: generic means no role; it cannot be defined`);
    }
    if (!ROLE_NAME.test(name)) {
      throw new ConfigError(
        `${at}: a role's name has lowercase letters, digits and dashes, starting with a letter (up to 32)`,
      );
    }
    const builtIn = name === FRONT_DESK_ROLE;
    const fields = entry === null ? {} : expectMap(entry, at);
    rejectUnknownKeys(
      fields,
      [
        "dispatch",
        "offline",
        "pick",
        "instructions",
        "instructions-file",
        "tools",
        "require",
        "prefer",
        "response",
        "claim-expiry",
        "settings",
        "github-app",
        "instructions-from",
      ],
      at,
    );
    const dispatch = fields.dispatch ?? (builtIn ? FRONT_DESK_DEFINITION.dispatch : undefined);
    if (dispatch === undefined) {
      throw new ConfigError(`${at}: dispatch is required (${ROLE_DISPATCHES.join(", ")})`);
    }
    if (
      typeof dispatch !== "string" ||
      !(ROLE_DISPATCHES as readonly string[]).includes(dispatch)
    ) {
      throw new ConfigError(`${at}: dispatch must be one of ${ROLE_DISPATCHES.join(", ")}`);
    }
    const response = fields.response;
    if (
      response !== undefined &&
      response !== null &&
      (typeof response !== "string" || !(ROLE_RESPONSES as readonly string[]).includes(response))
    ) {
      throw new ConfigError(`${at}: response must be ${ROLE_RESPONSES.join(", ")}`);
    }
    const claimExpiryValue = fields["claim-expiry"];
    if (claimExpiryValue !== undefined && claimExpiryValue !== null && response !== "one") {
      throw new ConfigError(`${at}.claim-expiry: only a role with response: one has one`);
    }
    const claimExpiry =
      claimExpiryValue === undefined || claimExpiryValue === null
        ? undefined
        : parseShortDuration(claimExpiryValue, `${at}.claim-expiry`);
    const offline = fields.offline;
    if (
      offline !== undefined &&
      (typeof offline !== "string" || !(ROLE_OFFLINES as readonly string[]).includes(offline))
    ) {
      throw new ConfigError(`${at}: offline must be ${ROLE_OFFLINES.join(" or ")}`);
    }
    const pick =
      fields.pick === undefined ? undefined : parseRolePick(fields.pick, `${at}.pick`, baseDir);
    if (pick !== undefined && dispatch !== "pick") {
      throw new ConfigError(`${at}.pick: only a role with dispatch: pick has one`);
    }
    const instructions = parseInstructionsSource(fields, at, baseDir);
    const tools =
      fields.tools === undefined || fields.tools === null
        ? undefined
        : parseRoleTools(fields.tools, `${at}.tools`);
    const conditions = (key: "require" | "prefer") => {
      const given = fields[key];
      if (given === undefined || given === null) {
        return undefined;
      }
      try {
        return parseFilter(given, `${at}.${key}`);
      } catch (error) {
        throw new ConfigError((error as Error).message);
      }
    };
    const require = conditions("require");
    const prefer = conditions("prefer");
    const settings = fields.settings;
    if (settings !== undefined && settings !== null && typeof settings !== "boolean") {
      throw new ConfigError(`${at}.settings must be true or false`);
    }
    const githubApp = fields["github-app"];
    if (
      githubApp !== undefined &&
      githubApp !== null &&
      (typeof githubApp !== "string" || !ROLE_GITHUB_APP.test(githubApp.trim()))
    ) {
      throw new ConfigError(
        `${at}.github-app must name one of the bot's GitHub Apps (extensions.github.apps)`,
      );
    }
    const instructionsFrom = parseInstructionsFrom(
      fields["instructions-from"],
      `${at}.instructions-from`,
    );
    defined.set(name, {
      dispatch: dispatch as RoleDispatch,
      ...(require !== undefined && { require }),
      ...(prefer !== undefined && { prefer }),
      ...(response === "collect" && { response: "collect" as const }),
      ...(response === "one" && { response: "one" as const }),
      ...(claimExpiry !== undefined && { claimExpiry }),
      ...(offline !== undefined && { offline: offline as RoleOffline }),
      ...(pick !== undefined && { pick }),
      ...(instructions !== undefined && { instructions }),
      ...(tools !== undefined && { tools }),
      ...(settings === true && { settings: true }),
      ...(typeof githubApp === "string" && { githubApp: githubApp.trim() }),
      ...(instructionsFrom !== undefined && { instructionsFrom }),
    });
  }
  // Each instructions-from entry names a role the bot defines (or generic: a sender holding none).
  for (const [name, role] of defined) {
    role.instructionsFrom?.forEach((entry, index) => {
      if (entry.role !== GENERIC_ROLE && !defined.has(entry.role)) {
        throw new ConfigError(
          `${where}.${name}.instructions-from[${index}].role: ${entry.role} is not a defined role (generic, ${[...defined.keys()].join(", ")})`,
        );
      }
    });
  }
  const fallback = map.default ?? GENERIC_ROLE;
  if (typeof fallback !== "string") {
    throw new ConfigError(`${where}.default must be a role's name`);
  }
  if (fallback !== GENERIC_ROLE && !defined.has(fallback)) {
    throw new ConfigError(
      `${where}.default: ${fallback} is not a defined role (generic, ${[...defined.keys()].join(", ")})`,
    );
  }
  return { default: fallback, defined };
}

/**
 * Instructions for sessions (#255) in a map: `instructions` (short text) or
 * `instructions-file` (a path, resolved like every other config path and
 * checked readable now; read again each time it is sent), never both.
 */
function parseInstructionsSource(
  map: Record<string, unknown>,
  where: string,
  baseDir: string | undefined,
): InstructionsSource | undefined {
  const text = map.instructions;
  const file = map["instructions-file"];
  if (text !== undefined && text !== null && file !== undefined && file !== null) {
    throw new ConfigError(`${where}: give instructions or instructions-file, not both`);
  }
  if (file !== undefined && file !== null) {
    const resolved = resolvePath(file, `${where}.instructions-file`, baseDir);
    readInstructionsFile(resolved, `${where}.instructions-file`, undefined);
    return { file: resolved };
  }
  if (text === undefined || text === null) {
    return undefined;
  }
  if (typeof text !== "string" || text.trim() === "") {
    throw new ConfigError(
      `${where}.instructions must be text (or use instructions-file for a path)`,
    );
  }
  return { text: text.trim() };
}

/**
 * A role's `instructions-from:` (docs/design/multi-session.md#trust-between-sessions):
 * a list of `{ role, people?, triggered-by? }`. `people` are access levels
 * (owner, creator, dm, group, stranger), `triggered-by` non-human trigger
 * kinds; the roles are checked once every role is read.
 */
function parseInstructionsFrom(value: unknown, where: string): InstructionsFromEntry[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new ConfigError(
      `${where} must be a list of { role, people, triggered-by } entries (whose messages its holders take as instructions)`,
    );
  }
  return value.map((item, index) => {
    const at = `${where}[${index}]`;
    const map = expectMap(item, at);
    // Refused even where unknown keys are only warned of: a misspelt `people` left out
    // would trust any person.
    const keys = ["role", "people", "triggered-by"];
    for (const key of Object.keys(map)) {
      if (!keys.includes(key)) {
        throw new ConfigError(`${at}: unknown key "${key}" (expected: ${keys.join(", ")})`);
      }
    }
    const role = map.role;
    if (typeof role !== "string" || !ROLE_NAME.test(role.trim())) {
      throw new ConfigError(`${at}.role is required: the role the sending session holds`);
    }
    const list = <T extends string>(
      key: string,
      known: readonly T[],
      what: string,
    ): T[] | undefined => {
      const given = map[key];
      if (given === undefined || given === null) {
        return undefined;
      }
      const items = Array.isArray(given) ? given : [given];
      if (items.length === 0) {
        throw new ConfigError(`${at}.${key} must list at least one ${what} (${known.join(", ")})`);
      }
      return items.map((entry, position) => {
        if (typeof entry !== "string" || !(known as readonly string[]).includes(entry.trim())) {
          throw new ConfigError(
            `${at}.${key}[${position}]: ${JSON.stringify(entry)} is not ${what === "access level" ? "an" : "a"} ${what} (${known.join(", ")})`,
          );
        }
        return entry.trim() as T;
      });
    };
    const people = list("people", PEOPLE_ACCESS, "access level");
    const triggeredBy = list("triggered-by", TRIGGER_KINDS, "trigger kind");
    return {
      role: role.trim(),
      ...(people !== undefined && { people }),
      ...(triggeredBy !== undefined && { triggeredBy }),
    };
  });
}

/** A role's `tools:` (#255): `allow` and `deny`, lists of permission rules. */
function parseRoleTools(value: unknown, where: string): RoleTools {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["allow", "deny"], where);
  const rules = (key: "allow" | "deny"): string[] => {
    const list = map[key];
    if (list === undefined || list === null) {
      return [];
    }
    if (!Array.isArray(list)) {
      throw new ConfigError(`${where}.${key} must be a list of tool rules`);
    }
    return list.map((rule, index) => {
      if (typeof rule !== "string" || !TOOL_RULE.test(rule.trim())) {
        throw new ConfigError(
          `${where}.${key}[${index}] must be a tool rule: a tool name (* matches any characters) with an optional (specifier), as Bash(git push:*)`,
        );
      }
      return rule.trim();
    });
  };
  return { allow: rules("allow"), deny: rules("deny") };
}

/** A role's `github-app`: an App's name as `extensions.github.apps` writes it. */
const ROLE_GITHUB_APP = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** A permission rule: a tool name (letters, digits, _, -, ., and * as a wildcard), with an optional `(specifier)`. */
const TOOL_RULE = /^[A-Za-z0-9_.*-]+(\(.+\))?$/;

/**
 * A `pick` role's `pick:`: the route that chooses its holder, in the shared
 * route vocabulary: `deterministic` (the owner's code: a `handler:` as a code
 * command's, with `limits.timeout`) or `triage` (a
 * model, with instructions and an optional model, as a triage route). A
 * deterministic pick without a handler parses: it is reported to the owner
 * and routed as `first-available`.
 */
function parseRolePick(value: unknown, where: string, baseDir: string | undefined): RolePick {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["route", "triage", "instructions", "model", "handler", "limits"], where);
  if (map.route === undefined) {
    throw new ConfigError(`${where}.route is required: deterministic or triage`);
  }
  const { handler, limits, ...routeFields } = map;
  if ((handler !== undefined || limits !== undefined) && map.route !== "deterministic") {
    throw new ConfigError(`${where}: handler and limits are for route deterministic`);
  }
  if (map.route === "deterministic" && handler === undefined && limits !== undefined) {
    throw new ConfigError(`${where}.limits: limits are for a handler`);
  }
  const spec = asConfigError(() =>
    parseRouteSpec(routeFields, where, {
      allowed: ["deterministic", "triage"],
      default: "deterministic",
      refused: {
        agent: "a session would have to be chosen first",
        delegate: "a pick needs one answer, not an agent's work",
      },
      readInstructions: () => {
        throw new ConfigError(`${where}: give the instructions as text`);
      },
    }),
  );
  if (spec.route === "deterministic") {
    if (handler === undefined) {
      return { route: "deterministic" };
    }
    if (limits !== undefined && expectMap(limits, `${where}.limits`).rate !== undefined) {
      throw new ConfigError(`${where}.limits.rate: a pick runs for each piece of work; no rate`);
    }
    const code = parseCodeCommand({ handler, limits }, where, baseDir);
    const timeout =
      limits !== undefined && expectMap(limits, `${where}.limits`).timeout !== undefined;
    return {
      route: "deterministic",
      handler: {
        ...code,
        access: "owner",
        limits: { ...code.limits, ...(timeout ? {} : { timeoutMs: PICK_DEADLINE_MS }) },
      },
    };
  }
  const definition = spec.triage as RouteDefinition;
  return {
    route: "triage",
    instructions: definition.instructions,
    ...(definition.model !== undefined && { model: definition.model }),
  };
}

function parseRunnerStall(value: unknown, where: string): RunnerStall | false {
  if (value === false) {
    return false;
  }
  if (value === true || value === undefined || value === null) {
    return { ...DEFAULT_RUNNER_STALL };
  }
  const map = expectMap(value, where);
  const keys = ["model", "tool", "quick", "background"] as const;
  rejectUnknownKeys(map, [...keys], where);
  const out = { ...DEFAULT_RUNNER_STALL };
  for (const key of keys) {
    if (map[key] !== undefined) {
      out[key] = parseShortDuration(map[key], `${where}.${key}`);
    }
  }
  return out;
}

function parseRunner(value: unknown, where: string): RunnerConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(
    map,
    ["progress", "progress-interval", "typing", "drafts", "updates", "stall", "brief"],
    where,
  );
  const progress = map.progress ?? "line";
  if (typeof progress !== "string" || !(RUNNER_PROGRESS as readonly string[]).includes(progress)) {
    throw new ConfigError(`${where}.progress must be one of ${RUNNER_PROGRESS.join(", ")}`);
  }
  const progressInterval =
    map["progress-interval"] === undefined
      ? undefined
      : parseShortDuration(map["progress-interval"], `${where}.progress-interval`);
  const typing = map.typing ?? true;
  if (typeof typing !== "boolean") {
    throw new ConfigError(`${where}.typing must be true or false`);
  }
  const drafts = map.drafts ?? true;
  if (typeof drafts !== "boolean") {
    throw new ConfigError(`${where}.drafts must be true or false`);
  }
  const given = map.updates ?? true;
  if (
    typeof given !== "boolean" &&
    !(typeof given === "string" && (RELEASE_MODES as readonly string[]).includes(given))
  ) {
    throw new ConfigError(`${where}.updates must be true, false, ${RELEASE_MODES.join(", ")}`);
  }
  const updates = given !== false;
  const releases: ReleaseMode = typeof given === "string" ? (given as ReleaseMode) : "manual";
  const stall = parseRunnerStall(map.stall, `${where}.stall`);
  const brief = map.brief ?? false;
  if (typeof brief !== "boolean") {
    throw new ConfigError(`${where}.brief must be true or false`);
  }
  return {
    progress: progress as RunnerProgress,
    ...(progressInterval !== undefined && { progressIntervalMs: progressInterval }),
    ...(!typing && { typing: false as const }),
    drafts,
    updates,
    releases,
    stall,
    ...(brief && { brief: true as const }),
  };
}

const SECRET_BOT_KEYS = ["api-key", "webhooks", "github"];

function readSettingsFile(file: string): string {
  return readFileSync(file, "utf8");
}

/**
 * Merges a bot's `settings:` file (its non-secret settings kept elsewhere,
 * such as in a git repository) into its config entry. A key may be set in only
 * one of the two; the file may not hold the token or point to another
 * settings file. Error messages never include the file's contents.
 */
function withSettings(
  entry: Record<string, unknown>,
  where: string,
  source: string,
  read: (file: string) => string,
): {
  bot: Record<string, unknown>;
  keys: ReadonlySet<string>;
  /** The extensions whose sections came from the settings file, when `extensions` is split. */
  fileExtensions?: ReadonlySet<string>;
  dir?: string;
} {
  const { settings, ...own } = entry;
  if (settings === undefined) {
    return { bot: own, keys: new Set() };
  }
  const at = `${where}.settings`;
  if (typeof settings !== "string" || settings.trim() === "") {
    throw new ConfigError(`${at} must be the path of a settings file`);
  }
  const file = resolvePath(
    settings,
    at,
    path.isAbsolute(source) ? path.dirname(source) : undefined,
  );
  let text: string;
  try {
    text = read(file);
  } catch (error) {
    throw new ConfigError(`${at}: cannot read ${file}: ${(error as Error).message}`);
  }
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    const line = (error as { linePos?: { line: number }[] }).linePos?.[0]?.line;
    throw new ConfigError(`${file}: invalid YAML${line === undefined ? "" : ` at line ${line}`}`);
  }
  const values = raw === null || raw === undefined ? {} : expectMap(raw, file);
  for (const key of Object.keys(values)) {
    if (SECRET_BOT_KEYS.includes(key)) {
      throw new ConfigError(`${file}: ${key} may not be in a settings file; keep it in ${source}`);
    }
    if (
      key === "telegram" &&
      values.telegram !== null &&
      typeof values.telegram === "object" &&
      Object.hasOwn(values.telegram, "api-root")
    ) {
      // The api root is where the bot's key goes: only the private config file names it.
      throw new ConfigError(
        `${file}: telegram.api-root may not be in a settings file (the bot's key is sent there); keep telegram: in ${source}`,
      );
    }
    if (key === "settings") {
      throw new ConfigError(`${file}: a settings file may not point to another settings file`);
    }
    if (Object.hasOwn(own, key) && key !== "extensions") {
      throw new ConfigError(
        `${where}: ${key} is set both in ${source} and in ${file}; keep it in one place`,
      );
    }
  }
  const fileExtensionsMap =
    values.extensions !== undefined && values.extensions !== null
      ? expectMap(values.extensions, `${file}: extensions`)
      : {};
  if (Object.hasOwn(fileExtensionsMap, "github")) {
    throw new ConfigError(
      `${file}: extensions.github may not be in a settings file (it holds the Apps' keys); keep it in ${source}`,
    );
  }
  // Extensions may be split: one extension's section in config.yaml (its
  // secrets, such as the github extension's Apps), another's in the settings
  // file. Only the same extension in both places is refused.
  if (Object.hasOwn(own, "extensions") && Object.hasOwn(values, "extensions")) {
    const inConfig = expectMap(own.extensions, `${where}.extensions`);
    const inFile = expectMap(values.extensions, `${file}: extensions`);
    for (const name of Object.keys(inFile)) {
      if (Object.hasOwn(inConfig, name)) {
        throw new ConfigError(
          `${where}: extensions.${name} is set both in ${source} and in ${file}; keep it in one place`,
        );
      }
    }
    const { extensions: _fileOnes, ...rest } = values;
    return {
      bot: { ...own, ...rest, extensions: { ...inConfig, ...inFile } },
      keys: new Set(Object.keys(rest)),
      fileExtensions: new Set(Object.keys(inFile)),
      dir: path.dirname(file),
    };
  }
  return {
    bot: { ...own, ...values },
    keys: new Set(Object.keys(values)),
    dir: path.dirname(file),
  };
}

function normaliseDir(dir: string, where: string): string {
  const expanded = dir === "~" || dir.startsWith("~/") ? path.join(homedir(), dir.slice(1)) : dir;
  if (!path.isAbsolute(expanded)) {
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path.resolve(expanded);
}

function botList(config: Config): string {
  return [...config.bots.keys()].join(", ");
}

/**
 * The role names a bot's config routes to (`role:` on any routable entry,
 * `dms:`), in order, each once.
 */
export function configuredRoles(bot: BotConfig): string[] {
  const names: string[] = [];
  const seen = new Set<unknown>();
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== "object" || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (value instanceof Secret) {
      return;
    }
    if (value instanceof Map || Array.isArray(value)) {
      for (const entry of value.values()) {
        visit(entry);
      }
      return;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.role === "string" && !names.includes(record.role)) {
      names.push(record.role);
    }
    for (const [key, entry] of Object.entries(record)) {
      // `roles:` itself defines the roles; it names none to route to.
      if (key !== "roles") {
        visit(entry);
      }
    }
  };
  visit(bot);
  return names;
}

/** Every role the bot's routes name (`role:`) must be one its `roles:` defines. */
function checkRouteRoles(bot: BotConfig, where: string): void {
  const defined = bot.roles?.defined ?? DEFAULT_ROLES.defined;
  const missing = configuredRoles(bot).filter((role) => !defined.has(role));
  if (missing.length > 0) {
    throw new ConfigError(
      `${where}: routes name ${missing.length === 1 ? "role" : "roles"} ${missing.join(", ")}, which roles: does not define`,
    );
  }
}

/**
 * The session names a bot's config routes to (`session:` on any routable
 * entry, `dms:`), in order, each once; deterministic routes left out (they
 * run on the switchboard). For status and doctor to name the ones no session
 * goes by (#225).
 */
export function configuredTargets(bot: BotConfig): string[] {
  const names = new Map<string, string>();
  const seen = new Set<unknown>();
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== "object" || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (value instanceof Secret) {
      return;
    }
    if (value instanceof Map) {
      for (const entry of value.values()) {
        visit(entry);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        visit(entry);
      }
      return;
    }
    const record = value as Record<string, unknown>;
    if (
      typeof record.session === "string" &&
      record.route !== "deterministic" &&
      // A `dms:` level whose route the switchboard answers.
      (record.route as { route?: unknown } | undefined)?.route !== "deterministic" &&
      !names.has(record.session.toLowerCase())
    ) {
      names.set(record.session.toLowerCase(), record.session);
    }
    for (const entry of Object.values(record)) {
      visit(entry);
    }
  };
  visit(bot);
  return [...names.values()];
}
