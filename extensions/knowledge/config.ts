import { type ConfigPlace, MUTE_MAX_MS, MUTE_MIN_MS } from "../../src/extension-sdk/index.js";
import { formatDuration, parseDuration, parseShortDuration } from "../../src/shared/config.js";
import { type ExcludeFilter, parseExclude } from "../../src/shared/exclude.js";
import { ROLE_NAME } from "../../src/shared/roles.js";
import { ConcernError, KIND_NAME, MAX_TEXT } from "./core/model.js";
import {
  checkWatchQuery,
  DEFAULT_TRIGGERS,
  WATCH_TRIGGERS,
  type WatchQuery,
  type WatchTrigger,
} from "./core/watch.js";

/**
 * The knowledge extension's config section (docs/knowledge.md#configuration):
 *
 * ```yaml
 * extensions:
 *   knowledge:
 *     model: haiku
 *     debounce: 1m
 *     idle-after: 7d
 *     transcribe-live: true # voice notes transcribed as they come (when transcription is set up)
 *     watch-min-score: 0.75 # what a concern watch's text match needs (provisional)
 *     spam: # bot-wide (docs/design/spam-filter.md#where-the-opt-in-lives)
 *       routing: true # screen strangers' messages on every path that hands them to a model
 *     exclude: # never extracted, live or by a backfill (src/shared/exclude.ts)
 *       chats: [-1001234567890, "@someone"]
 *       senders: [bots]
 *       kinds: [sticker]
 *     projects:
 *       default:
 *         collect: [addressed, watch, agent] # secretary: the owner's secretary-mode chats
 *         max-kinds: 16
 *         exclude-categories: # the model's judgement: refused, or refused and flagged to the owner
 *           - "one-time codes and passwords"
 *           - { category: "travel plans", action: flag }
 *         watches: # concern watches held by roles (docs/knowledge.md#concern-watches)
 *           releases: { role: dev, text: "release process", kinds: [decision], on: [new, ended] }
 *         kinds:
 *           decision: { description: "A design choice made", lifetime: until-superseded }
 *           date: { description: "A meeting or deadline", lifetime: judged, max-age: 90d }
 *       family:
 *         chats: [-1001234567890]
 *         spam: # screen what it collects (docs/design/spam-filter.md); true takes the defaults
 *           thresholds: { spam: 0.9, clean: 0.2 }
 *           min-labels: 50
 *           hold: owner-confirmed
 *           ask-below: 0.5 # the model's confidence under which the owner is asked
 *           model-weight: 0.5 # a model label against an owner label's 1
 *           admin-weight: 0.75 # a group administrator's label
 *           trust-labelled-senders: true # the owner's ham on a sender: no more flags for them there
 *           flags: # where flags go: the owner's private chat unless a group names another
 *             groups:
 *               -1001234567890: { chat: -1009876543210, topic: 12 }
 *           actions: # the flag's buttons, each ask (two presses) or off; automatic only by sure-spam: auto
 *             delete: ask
 *             ban: ask # deletes the flagged messages with it
 *             mute: off # supergroups
 *             mute-for: forever # or a duration from 1m to 366d, such as 30m, 1d, 1w
 *             revoke: ask # the bot's private chats: as /revoke
 *             block-and-report: ask # secretary chats: through the owner's own login (the envoy)
 *             sure-spam: off # secretary chats, spam the filter and the model agree on: off, confirm (one press) or auto
 * ```
 */

/** How long a concern of a kind lives (docs/design/knowledge.md#lifetime). */
export type Lifetime =
  | { type: "judged" }
  | { type: "until-superseded" }
  | { type: "until-closed" }
  | { type: "age"; ms: number };

export interface KindConfig {
  description: string;
  lifetime: Lifetime;
  /**
   * `max-age`: a concern not seen for this long is ended too, whatever its
   * lifetime says (not with an age lifetime, where it means nothing).
   */
  maxAge?: MaxAge;
}

/** A kind's `max-age`: its length, and how the config wrote it (`90d`), for what shows it. */
export interface MaxAge {
  ms: number;
  text: string;
}

/**
 * What reaches the extractor (docs/design/knowledge.md#collection). `secretary`
 * is the owner's own private chats recorded in secretary mode
 * (docs/knowledge.md#secretary-chats): only where named, never part of `all`,
 * and in one project at most.
 */
export const COLLECT_POLICIES = ["all", "addressed", "watch", "agent", "secretary"] as const;
export type CollectPolicy = (typeof COLLECT_POLICIES)[number];

export interface ProjectConfig {
  name: string;
  /** The chats it holds; none for `default`, which holds every chat no other project names. */
  chats: number[];
  collect: ReadonlySet<CollectPolicy>;
  maxKinds: number;
  kinds: ReadonlyMap<string, KindConfig>;
  /**
   * Content categories, in the owner's words, whose concerns are never
   * registered: the extractor tags each concern with those it falls under, and
   * the checker refuses a tagged one. The model's judgement, unlike `exclude`.
   */
  excludeCategories: readonly string[];
  /**
   * The excluded categories marked `action: flag` (lower-cased): a concern in
   * one is refused all the same, and the owner gets a notice naming the
   * project, the category and the conversation, never the concern's text.
   */
  flagCategories: ReadonlySet<string>;
  /** Concern watches held by roles (`watches:`), by name. */
  watches: ReadonlyMap<string, RoleWatchConfig>;
  /**
   * Screening for spam (docs/design/spam-filter.md#config): the messages the project collects
   * are screened as they arrive. Absent: not screened.
   */
  spam?: SpamConfig;
}

/** A concern watch a role holds (docs/design/knowledge.md#concern-watches). */
export interface RoleWatchConfig {
  name: string;
  /** Whoever holds the role gets its events. */
  role: string;
  query: WatchQuery;
  on: ReadonlySet<WatchTrigger>;
}

/** A watch's name: what its holder calls it (lower-case words joined by - or _). */
export const WATCH_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** Parses a watch's `on:` (default `new` and `superseded`). */
export function parseTriggers(value: unknown, where: string): ReadonlySet<WatchTrigger> {
  if (value === undefined) {
    return new Set(DEFAULT_TRIGGERS);
  }
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((entry) => (WATCH_TRIGGERS as readonly unknown[]).includes(entry))
  ) {
    throw new Error(`${where} must be a list of ${WATCH_TRIGGERS.join(", ")}`);
  }
  return new Set(value as WatchTrigger[]);
}

const WATCH_KEYS = ["role", "text", "kinds", "references", "parties", "on"];

function parseRoleWatch(name: string, value: unknown, where: string): RoleWatchConfig {
  if (!WATCH_NAME.test(name)) {
    throw new Error(`${where}: ${name} is not a watch's name (a-z, 0-9, - and _)`);
  }
  if (!isMap(value)) {
    throw new Error(`${where}.${name} must be a map with role and a query`);
  }
  checkKeys(value, WATCH_KEYS, `${where}.${name}`);
  if (typeof value.role !== "string" || !ROLE_NAME.test(value.role)) {
    throw new Error(`${where}.${name}.role must be a role's name`);
  }
  let query: WatchQuery;
  try {
    query = checkWatchQuery(value);
  } catch (error) {
    if (error instanceof ConcernError) {
      throw new Error(`${where}.${name}: ${error.message}`);
    }
    throw error;
  }
  return {
    name,
    role: value.role,
    query,
    on: parseTriggers(value.on, `${where}.${name}.on`),
  };
}

/** A project's `spam:` (docs/design/spam-filter.md#config), as far as it is built. */
export interface SpamConfig {
  /** A score at or above `spam` is spam, at or below `clean` clean, between them unsure. */
  thresholds: { spam: number; clean: number };
  /** Weighted labels of each class the classifier holds before its verdicts count. */
  minLabels: number;
  /**
   * When spam is held from the sessions: `owner-confirmed`, once the owner has labelled spam
   * (decision 6), the one choice so far.
   */
  hold: "owner-confirmed";
  /**
   * The model's confidence under which its label counts as unsure, and the owner is asked
   * (decision 7); also how sure it must be for a disagreement with the classifier to be strong.
   */
  askBelow: number;
  /** What a model label adds, against an owner label's 1 (decision 5). */
  modelWeight: number;
  /** What a group administrator's label adds (decision 12). */
  adminWeight: number;
  /** The owner's ham label on a sender keeps their later messages in that chat unflagged (decision 10). */
  trustLabelledSenders: boolean;
  /** Where a group's flags go instead of the owner's private chat (decision 13). */
  flags: { groups: ReadonlyMap<number, FlagPlace> };
  /**
   * The actions a flag offers (docs/design/spam-filter.md#part-2-acting-on-spam-in-the-bots-chats):
   * `ask` (a button, two presses) or `off`; automatic only by `sure-spam: auto` (decision 34).
   */
  actions: SpamActions;
}

/** `actions:`: each a button on the flag (`ask`) or none (`off`). */
export interface SpamActions {
  /** 🗑 Delete the flagged messages (groups and the bot's private chats). */
  delete: "ask" | "off";
  /** ⛔ Ban, deleting the flagged messages with it (groups; decision 20). */
  ban: "ask" | "off";
  /** 🔇 Mute (supergroups): off unless the owner asks for it (decision 20). */
  mute: "ask" | "off";
  /**
   * `mute-for`: how long a mute lasts (ms), from {@link MUTE_MIN_MS} to {@link MUTE_MAX_MS};
   * none: forever (`forever`, the default). ↩️ Undo lifts it sooner either way.
   */
  muteForMs?: number;
  /** 🔒 Revoke access, as /revoke (the bot's private chats; someone with access). */
  revoke: "ask" | "off";
  /**
   * ⛔ Block and report (secretary chats): through the owner's own login, the envoy; offered
   * only while an envoy account bound to the bot is logged in.
   */
  blockAndReport: "ask" | "off";
  /**
   * `sure-spam`: what is done about a secretary chat's sender the filter and the model agree is
   * spam (docs/design/spam-filter.md#sure-spam-in-secretary-chats, decision 34): `off` (only
   * counted, the default), `confirm` (a flag whose one press reports and blocks) or `auto`
   * (reported and blocked through the envoy, the owner told after). Needs `block-and-report: ask`.
   */
  sureSpam: SureSpamMode;
}

/** `actions.sure-spam`'s modes. */
export const SURE_SPAM_MODES = ["off", "confirm", "auto"] as const;
export type SureSpamMode = (typeof SURE_SPAM_MODES)[number];

export const DEFAULT_SPAM_ACTIONS: Readonly<SpamActions> = {
  delete: "ask",
  ban: "ask",
  mute: "off",
  revoke: "ask",
  blockAndReport: "ask",
  sureSpam: "off",
};

/** A chat (and topic) a group's flags go to: its administrators' chat. */
export interface FlagPlace {
  chat: number;
  topic?: number;
}

/**
 * The design's starting values (decisions 5, 6, 9, 10 and 12). `ask-below` is a starting guess
 * until step 1's measurement of the share of unsure labels sets it (decision 7): a label the
 * model itself gives under even odds is taken as unsure.
 */
export const DEFAULT_SPAM: Readonly<SpamConfig> = {
  thresholds: { spam: 0.9, clean: 0.2 },
  minLabels: 50,
  hold: "owner-confirmed",
  askBelow: 0.5,
  modelWeight: 0.5,
  adminWeight: 0.75,
  trustLabelledSenders: true,
  flags: { groups: new Map() },
  actions: DEFAULT_SPAM_ACTIONS,
};

/** `spam:` keys the design names that later steps build: refused until then. */
const SPAM_LATER_KEYS = ["drift-sample", "signals"];
const SPAM_KEYS = [
  "thresholds",
  "min-labels",
  "hold",
  "ask-below",
  "model-weight",
  "admin-weight",
  "trust-labelled-senders",
  "flags",
  "actions",
];

/** The actions `actions:` turns on or off. */
type ActionToggle = Exclude<keyof SpamActions, "muteForMs" | "sureSpam">;

/** `actions:` keys as the config names them. */
const ACTION_KEYS: Record<ActionToggle, string> = {
  delete: "delete",
  ban: "ban",
  mute: "mute",
  revoke: "revoke",
  blockAndReport: "block-and-report",
};

/** `actions:` (docs/design/spam-filter.md#config): ask or off each; `automatic` only empty. */
function parseActions(value: unknown, where: string): SpamActions {
  if (value === undefined || value === null) {
    return { ...DEFAULT_SPAM_ACTIONS };
  }
  if (!isMap(value)) {
    throw new Error(`${where} must be a map of actions to ask or off`);
  }
  checkKeys(value, [...Object.values(ACTION_KEYS), "mute-for", "sure-spam", "automatic"], where);
  const automatic = value.automatic;
  if (
    automatic !== undefined &&
    automatic !== null &&
    !(Array.isArray(automatic) && automatic.length === 0)
  ) {
    throw new Error(
      `${where}.automatic must be empty: nothing is done without a press but what sure-spam: auto does (docs/design/spam-filter.md#decisions, decisions 19 and 34)`,
    );
  }
  const one = (key: ActionToggle): "ask" | "off" => {
    const v = value[ACTION_KEYS[key]] ?? DEFAULT_SPAM_ACTIONS[key];
    if (v !== "ask" && v !== "off") {
      throw new Error(`${where}.${ACTION_KEYS[key]} must be ask or off`);
    }
    return v;
  };
  const sureSpam = value["sure-spam"] ?? DEFAULT_SPAM_ACTIONS.sureSpam;
  if (!(SURE_SPAM_MODES as readonly unknown[]).includes(sureSpam)) {
    throw new Error(`${where}.sure-spam must be off, confirm or auto`);
  }
  const blockAndReport = one("blockAndReport");
  if (sureSpam !== "off" && blockAndReport !== "ask") {
    throw new Error(
      `${where}.sure-spam ${String(sureSpam)} needs block-and-report: ask (it reports and blocks through the envoy)`,
    );
  }
  return {
    delete: one("delete"),
    ban: one("ban"),
    mute: one("mute"),
    revoke: one("revoke"),
    blockAndReport,
    sureSpam: sureSpam as SureSpamMode,
    ...muteFor(value["mute-for"], `${where}.mute-for`),
  };
}

/**
 * `mute-for`: `forever` (the default) or a duration, `s`, `m` (minutes) and `h` as debounce
 * takes them, `d`, `w` and `y` as retention does; outside Telegram's range refused, not clamped.
 */
function muteFor(value: unknown, where: string): Pick<SpamActions, "muteForMs"> {
  if (value === undefined || value === null || value === "forever") {
    return {};
  }
  const usage = `${where} must be forever or a duration such as 30m (minutes), 12h, 1d or 1w`;
  let ms: number;
  try {
    ms =
      typeof value === "string" && /[smh]\s*$/i.test(value)
        ? parseShortDuration(value, where)
        : parseDuration(value, where);
  } catch {
    throw new Error(usage);
  }
  if (ms < MUTE_MIN_MS || ms > MUTE_MAX_MS) {
    throw new Error(
      `${where} must be from 1 minute to 366 days: Telegram treats a mute outside that as forever (write forever for that)`,
    );
  }
  return { muteForMs: ms };
}

const SPAN_WORDS: readonly [string, number][] = [
  ["week", 7 * 24 * 60 * 60 * 1000],
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
  ["second", 1000],
];

/** A span in words, in the largest unit that divides it exactly: `1 day`, `90 minutes`. */
export function spanWords(ms: number): string {
  for (const [unit, size] of SPAN_WORDS) {
    if (ms >= size && ms % size === 0) {
      const count = ms / size;
      return `${count} ${unit}${count === 1 ? "" : "s"}`;
    }
  }
  return `${Math.round(ms / 1000)} seconds`;
}

/** A number from 0 to 1 (`above0`: above 0). */
function fraction(value: unknown, where: string, above0 = false): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value > 1 ||
    (above0 ? value <= 0 : value < 0)
  ) {
    throw new Error(`${where} must be a number ${above0 ? "above 0, up to 1" : "from 0 to 1"}`);
  }
  return value;
}

/** A chat id as a config key or value (YAML map keys come as strings). */
function chatId(value: unknown, where: string): number {
  const id = typeof value === "string" && /^-?\d+$/.test(value.trim()) ? Number(value) : value;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id === 0) {
    throw new Error(`${where} must be a chat id`);
  }
  return id;
}

/** `flags:` (decision 13): `groups`, each group's flags to a chat and topic. */
function parseFlags(value: unknown, where: string): SpamConfig["flags"] {
  if (value === undefined || value === null) {
    return { groups: new Map() };
  }
  if (!isMap(value)) {
    throw new Error(`${where} must be a map with groups`);
  }
  checkKeys(value, ["groups"], where);
  const groups = new Map<number, FlagPlace>();
  const groupsValue = value.groups ?? {};
  if (!isMap(groupsValue)) {
    throw new Error(`${where}.groups must be a map of group ids to { chat, topic }`);
  }
  for (const [key, place] of Object.entries(groupsValue)) {
    const group = chatId(key, `${where}.groups key ${key}`);
    if (group > 0) {
      throw new Error(`${where}.groups key ${key} must be a group's id`);
    }
    if (!isMap(place)) {
      throw new Error(`${where}.groups.${key} must be a map with chat (and topic)`);
    }
    checkKeys(place, ["chat", "topic"], `${where}.groups.${key}`);
    const chat = chatId(place.chat, `${where}.groups.${key}.chat`);
    const topic = place.topic;
    if (
      topic !== undefined &&
      (typeof topic !== "number" || !Number.isSafeInteger(topic) || topic <= 0)
    ) {
      throw new Error(`${where}.groups.${key}.topic must be a topic id`);
    }
    groups.set(group, { chat, ...(topic !== undefined && { topic: topic as number }) });
  }
  return { groups };
}

/** A project's `spam:`: true (the defaults), false or absent (off), or a map. */
export function parseSpam(value: unknown, where: string): SpamConfig | undefined {
  if (value === undefined || value === null || value === false) {
    return undefined;
  }
  if (value === true) {
    return {
      ...DEFAULT_SPAM,
      thresholds: { ...DEFAULT_SPAM.thresholds },
      flags: { groups: new Map() },
      actions: { ...DEFAULT_SPAM_ACTIONS },
    };
  }
  if (!isMap(value)) {
    throw new Error(`${where} must be true, false or a map`);
  }
  for (const key of Object.keys(value)) {
    if (SPAM_LATER_KEYS.includes(key)) {
      throw new Error(`${where}.${key} is not built yet (docs/design/spam-filter.md#steps)`);
    }
  }
  checkKeys(value, SPAM_KEYS, where);
  const thresholdsValue = value.thresholds ?? {};
  if (!isMap(thresholdsValue)) {
    throw new Error(`${where}.thresholds must be a map with spam and clean`);
  }
  checkKeys(thresholdsValue, ["spam", "clean"], `${where}.thresholds`);
  const spam = thresholdsValue.spam ?? DEFAULT_SPAM.thresholds.spam;
  const clean = thresholdsValue.clean ?? DEFAULT_SPAM.thresholds.clean;
  for (const [key, number] of [
    ["spam", spam],
    ["clean", clean],
  ] as const) {
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > 1) {
      throw new Error(`${where}.thresholds.${key} must be a number from 0 to 1`);
    }
  }
  if ((clean as number) >= (spam as number)) {
    throw new Error(`${where}.thresholds.clean must be below thresholds.spam`);
  }
  const minLabels = value["min-labels"] ?? DEFAULT_SPAM.minLabels;
  if (typeof minLabels !== "number" || !Number.isFinite(minLabels) || minLabels <= 0) {
    throw new Error(`${where}.min-labels must be a number above 0`);
  }
  const hold = value.hold ?? DEFAULT_SPAM.hold;
  if (hold !== "owner-confirmed") {
    throw new Error(`${where}.hold must be owner-confirmed`);
  }
  const askBelow = fraction(value["ask-below"] ?? DEFAULT_SPAM.askBelow, `${where}.ask-below`);
  const modelWeight = fraction(
    value["model-weight"] ?? DEFAULT_SPAM.modelWeight,
    `${where}.model-weight`,
    true,
  );
  const adminWeight = fraction(
    value["admin-weight"] ?? DEFAULT_SPAM.adminWeight,
    `${where}.admin-weight`,
    true,
  );
  if (modelWeight > adminWeight) {
    throw new Error(`${where}.model-weight must not be above admin-weight`);
  }
  const trust = value["trust-labelled-senders"] ?? DEFAULT_SPAM.trustLabelledSenders;
  if (typeof trust !== "boolean") {
    throw new Error(`${where}.trust-labelled-senders must be true or false`);
  }
  return {
    thresholds: { spam: spam as number, clean: clean as number },
    minLabels,
    hold,
    askBelow,
    modelWeight,
    adminWeight,
    trustLabelledSenders: trust,
    flags: parseFlags(value.flags, `${where}.flags`),
    actions: parseActions(value.actions, `${where}.actions`),
  };
}

/**
 * The strangers' screen (docs/design/spam-filter.md#where-the-opt-in-lives): one flag per bot,
 * `spam.routing`, for every path that hands a stranger's message to a model outside knowledge.
 */
export interface RoutingSpamConfig {
  /** What a stranger's spam gets (decision 25): held, dropped, or handed over marked. */
  spam: "hold" | "drop" | "mark";
  /** The unsure band's labels (decision 28): `off`, the one choice built so far. */
  labelUnsure: "off";
  /** Access requests and refusals for strangers marked spam (decision 29): as usual. */
  accessRequests: "as-usual";
  /** People with access on watch paths (decision 33): marked, never held. */
  withAccess: "mark";
}

/** The routing flag's decided defaults (decisions 25, 28, 29 and 33). */
export const DEFAULT_ROUTING_SPAM: Readonly<RoutingSpamConfig> = {
  spam: "hold",
  labelUnsure: "off",
  accessRequests: "as-usual",
  withAccess: "mark",
};

/** `spam.routing`: true (the defaults), false or absent (off), or the long form. */
export function parseRoutingSpam(value: unknown, where: string): RoutingSpamConfig | undefined {
  if (value === undefined || value === null || value === false) {
    return undefined;
  }
  if (value === true) {
    return { ...DEFAULT_ROUTING_SPAM };
  }
  if (!isMap(value)) {
    throw new Error(`${where} must be true, false or a map`);
  }
  checkKeys(value, ["spam", "label-unsure", "access-requests", "with-access"], where);
  const spam = value.spam ?? DEFAULT_ROUTING_SPAM.spam;
  if (spam !== "hold" && spam !== "drop" && spam !== "mark") {
    throw new Error(`${where}.spam must be hold, drop or mark`);
  }
  const labelUnsure = value["label-unsure"] ?? DEFAULT_ROUTING_SPAM.labelUnsure;
  if (labelUnsure === "model") {
    throw new Error(
      `${where}.label-unsure: model is not built yet (docs/design/spam-filter.md#steps)`,
    );
  }
  if (labelUnsure !== "off") {
    throw new Error(`${where}.label-unsure must be off`);
  }
  const accessRequests = value["access-requests"] ?? DEFAULT_ROUTING_SPAM.accessRequests;
  if (accessRequests === "quiet") {
    throw new Error(
      `${where}.access-requests: quiet is not built yet (docs/design/spam-filter.md#steps)`,
    );
  }
  if (accessRequests !== "as-usual") {
    throw new Error(`${where}.access-requests must be as-usual`);
  }
  const withAccess = value["with-access"] ?? DEFAULT_ROUTING_SPAM.withAccess;
  if (withAccess !== "mark") {
    throw new Error(`${where}.with-access must be mark (people with access are never held)`);
  }
  return { spam, labelUnsure, accessRequests, withAccess };
}

/** The bot-wide `spam:` (the knowledge section's own, beside the projects'). */
export interface BotSpamConfig {
  /** The strangers' screen; absent: off. */
  routing?: RoutingSpamConfig;
}

function parseBotSpam(value: unknown, where: string): BotSpamConfig | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isMap(value)) {
    throw new Error(`${where} must be a map (routing: true)`);
  }
  checkKeys(value, ["routing"], where);
  const routing = parseRoutingSpam(value.routing, `${where}.routing`);
  return routing === undefined ? {} : { routing };
}

export interface KnowledgeConfig {
  model: string;
  /** A conversation is extracted once it has been quiet this long. */
  debounceMs: number;
  /** A conversation idle this long is closed, for `until-closed` kinds. */
  idleMs: number;
  projects: ReadonlyMap<string, ProjectConfig>;
  /** What is never extracted, in any project, live or by a backfill. */
  exclude?: ExcludeFilter;
  /**
   * Voice and video notes collected live are transcribed, one at a time, and
   * their transcripts extracted (docs/knowledge.md#voice-notes). Off by default.
   */
  transcribeLive: boolean;
  /** Bot-wide spam settings: the strangers' screen (`spam.routing`). */
  spam?: BotSpamConfig;
  /**
   * The score a concern watch's text match needs (docs/knowledge.md#concern-watches); a
   * shared reference matches on its own. Provisional, for dogfooding to set.
   */
  watchMinScore: number;
}

export const DEFAULT_PROJECT = "default";
export const DEFAULT_MODEL = "haiku";
/** The design's default cap on a project's kinds. */
export const DEFAULT_MAX_KINDS = 16;
export const DEFAULT_COLLECT: readonly CollectPolicy[] = ["addressed", "watch", "agent"];
/**
 * Chosen here, not in the design (to be confirmed): a conversation is
 * extracted once quiet for a minute, and closed when idle for a week.
 */
export const DEFAULT_DEBOUNCE_MS = 60_000;
export const DEFAULT_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Provisional (docs/design/knowledge.md#concern-watches: set from dogfooding,
 * not guessed). Measured on representative concerns with discovery's score
 * (match.ts; `core/watch.test.ts`): a text that shares every word of a
 * watch's text scores about 0.8 to 1.15 (and matches without the minimum, see
 * `watchMatch`), one that shares half of a two-word text about 0.5 to 0.65
 * (0.7 to 0.85 when the kind is the same), and one that shares only a short
 * common word about 0.5 (only a stemmed form: no shared word, never a match).
 * 0.75 keeps the partial matches out, but for those of the same kind on rare
 * words, which fall on both sides of it.
 */
export const DEFAULT_WATCH_MIN_SCORE = 0.75;

const SECTION_KEYS = [
  "model",
  "debounce",
  "idle-after",
  "transcribe-live",
  "exclude",
  "projects",
  "spam",
  "watch-min-score",
];
const PROJECT_KEYS = [
  "chats",
  "collect",
  "max-kinds",
  "kinds",
  "exclude-categories",
  "spam",
  "watches",
];
const KIND_KEYS = ["description", "lifetime", "max-age"];
const PROJECT_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
const MAX_DESCRIPTION = MAX_TEXT;

function isMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkKeys(map: Record<string, unknown>, known: readonly string[], where: string): void {
  for (const key of Object.keys(map)) {
    if (!known.includes(key)) {
      throw new Error(`${where}.${key} is not a key here (known: ${known.join(", ")})`);
    }
  }
}

/** A lifetime as written: judged, until-superseded, until-closed, or an age such as 30d. */
export function parseLifetime(value: unknown, where: string): Lifetime {
  if (value === undefined || value === "judged") {
    return { type: "judged" };
  }
  if (value === "until-superseded" || value === "until-closed") {
    return { type: value };
  }
  try {
    return { type: "age", ms: parseDuration(value, where) };
  } catch {
    throw new Error(
      `${where} must be judged, until-superseded, until-closed, or an age such as 30d`,
    );
  }
}

/** A lifetime as the config writes it. */
export function formatLifetime(lifetime: Lifetime): string {
  return lifetime.type === "age" ? formatDuration(lifetime.ms) : lifetime.type;
}

export function parseKind(name: string, value: unknown, where: string): KindConfig {
  if (!KIND_NAME.test(name)) {
    throw new Error(`${where}: ${name} is not a kind's name (a-z, 0-9, - and _)`);
  }
  if (!isMap(value)) {
    throw new Error(`${where}.${name} must be a map with description and lifetime`);
  }
  checkKeys(value, KIND_KEYS, `${where}.${name}`);
  const { description } = value;
  if (
    typeof description !== "string" ||
    description.trim() === "" ||
    description.length > MAX_DESCRIPTION
  ) {
    throw new Error(
      `${where}.${name}.description must be a text of 1 to ${MAX_DESCRIPTION} characters`,
    );
  }
  const lifetime = parseLifetime(value.lifetime, `${where}.${name}.lifetime`);
  const maxAge = parseMaxAge(value["max-age"], lifetime, `${where}.${name}.max-age`);
  return {
    description: description.trim(),
    lifetime,
    ...(maxAge !== undefined && { maxAge }),
  };
}

/**
 * A kind's `max-age`, if it has one: a duration such as 90d. Refused with an
 * age lifetime, which ends its concerns by time already.
 */
export function parseMaxAge(value: unknown, lifetime: Lifetime, where: string): MaxAge | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (lifetime.type === "age") {
    throw new Error(
      `${where} goes with a judged, until-superseded or until-closed lifetime, not an age (${formatLifetime(lifetime)})`,
    );
  }
  const ms = parseDuration(value, where);
  // As written (parseDuration took it, so it is a string), without spaces: 90d stays 90d.
  return { ms, text: (value as string).replace(/\s+/g, "").toLowerCase() };
}

/** A kind as the config writes it. */
export function formatKind(kind: KindConfig): Record<string, string> {
  return {
    description: kind.description,
    lifetime: formatLifetime(kind.lifetime),
    ...(kind.maxAge !== undefined && { "max-age": kind.maxAge.text }),
  };
}

function parseProject(name: string, value: unknown, where: string): ProjectConfig {
  if (!PROJECT_NAME.test(name)) {
    throw new Error(`${where}: ${name} is not a project's name (a-z, 0-9, - and _)`);
  }
  const map = value === null || value === undefined || value === true ? {} : value;
  if (!isMap(map)) {
    throw new Error(`${where}.${name} must be a map`);
  }
  checkKeys(map, PROJECT_KEYS, `${where}.${name}`);
  const chats = map.chats ?? [];
  if (!Array.isArray(chats) || !chats.every((chat) => Number.isSafeInteger(chat) && chat !== 0)) {
    throw new Error(`${where}.${name}.chats must be a list of chat ids`);
  }
  if (name === DEFAULT_PROJECT && chats.length > 0) {
    throw new Error(
      `${where}.${DEFAULT_PROJECT} takes no chats: it holds every chat no other project names`,
    );
  }
  const collect = map.collect ?? DEFAULT_COLLECT;
  // A project of the owner's secretary chats alone holds none of the bot's own chats.
  const secretaryOnly = Array.isArray(collect) && collect.includes("secretary");
  if (name !== DEFAULT_PROJECT && chats.length === 0 && !secretaryOnly) {
    throw new Error(`${where}.${name}.chats must name the chats the project holds`);
  }
  if (
    !Array.isArray(collect) ||
    !collect.every((entry) => (COLLECT_POLICIES as readonly unknown[]).includes(entry))
  ) {
    throw new Error(
      `${where}.${name}.collect must be a list of ${COLLECT_POLICIES.join(", ")} (explicit is not built yet)`,
    );
  }
  const maxKinds = map["max-kinds"] ?? DEFAULT_MAX_KINDS;
  if (
    typeof maxKinds !== "number" ||
    !Number.isSafeInteger(maxKinds) ||
    maxKinds < 1 ||
    maxKinds > 64
  ) {
    throw new Error(`${where}.${name}.max-kinds must be a whole number from 1 to 64`);
  }
  const kindsValue = map.kinds ?? {};
  if (!isMap(kindsValue)) {
    throw new Error(`${where}.${name}.kinds must be a map of kind names`);
  }
  const kinds = new Map<string, KindConfig>();
  for (const [kind, entry] of Object.entries(kindsValue)) {
    kinds.set(kind, parseKind(kind, entry, `${where}.${name}.kinds`));
  }
  if (kinds.size > maxKinds) {
    throw new Error(
      `${where}.${name} has ${kinds.size} kinds, more than its max-kinds (${maxKinds}): retire one first`,
    );
  }
  const { categories, flagged } = parseCategories(
    map["exclude-categories"],
    `${where}.${name}.exclude-categories`,
  );
  const watchesValue = map.watches ?? {};
  if (!isMap(watchesValue)) {
    throw new Error(`${where}.${name}.watches must be a map of watch names`);
  }
  const watches = new Map<string, RoleWatchConfig>();
  for (const [watch, entry] of Object.entries(watchesValue)) {
    watches.set(watch, parseRoleWatch(watch, entry, `${where}.${name}.watches`));
  }
  return {
    name,
    chats: chats as number[],
    collect: new Set(collect as CollectPolicy[]),
    maxKinds,
    kinds,
    excludeCategories: categories,
    flagCategories: flagged,
    watches,
    ...spamOf(map.spam, `${where}.${name}.spam`),
  };
}

/**
 * `exclude-categories`: each a text (refused), or `{category, action}` with
 * action `refuse` or `flag` (refused, and the owner told).
 */
function parseCategories(
  value: unknown,
  where: string,
): { categories: string[]; flagged: Set<string> } {
  const list = value ?? [];
  const bad = `${where} must be a list of texts of 1 to ${MAX_DESCRIPTION} characters, or of {category, action: flag}`;
  if (!Array.isArray(list)) {
    throw new Error(bad);
  }
  const categories: string[] = [];
  const flagged = new Set<string>();
  for (const entry of list) {
    let text: unknown = entry;
    let flag = false;
    if (isMap(entry)) {
      checkKeys(entry, ["category", "action"], where);
      if (entry.action !== undefined && entry.action !== "refuse" && entry.action !== "flag") {
        throw new Error(`${where}: a category's action must be refuse or flag`);
      }
      text = entry.category;
      flag = entry.action === "flag";
    }
    if (typeof text !== "string" || text.trim() === "" || text.length > MAX_DESCRIPTION) {
      throw new Error(bad);
    }
    const category = text.replace(/\s+/g, " ").trim();
    categories.push(category);
    if (flag) {
      flagged.add(category.toLowerCase());
    }
  }
  return { categories, flagged };
}

function spamOf(value: unknown, where: string): { spam?: SpamConfig } {
  const spam = parseSpam(value, where);
  return spam === undefined ? {} : { spam };
}

/** Parses the section; a throw names what is wrong and leaves the extension off. */
export function parseKnowledgeSection(section: unknown, place: ConfigPlace): KnowledgeConfig {
  const where = place.where;
  const value = section === null || section === undefined || section === true ? {} : section;
  if (!isMap(value)) {
    throw new Error(`${where} must be a map (or true)`);
  }
  checkKeys(value, SECTION_KEYS, where);
  const model = value.model ?? DEFAULT_MODEL;
  if (typeof model !== "string" || !/^[\w.:-]{1,64}$/.test(model)) {
    throw new Error(`${where}.model must be a model name, such as haiku`);
  }
  const debounceMs =
    value.debounce === undefined
      ? DEFAULT_DEBOUNCE_MS
      : parseShortDuration(value.debounce, `${where}.debounce`);
  const idleMs =
    value["idle-after"] === undefined
      ? DEFAULT_IDLE_MS
      : parseDuration(value["idle-after"], `${where}.idle-after`);
  const transcribeLive = value["transcribe-live"] ?? false;
  if (typeof transcribeLive !== "boolean") {
    throw new Error(`${where}.transcribe-live must be true or false`);
  }
  const projectsValue = value.projects ?? { [DEFAULT_PROJECT]: {} };
  if (!isMap(projectsValue) || Object.keys(projectsValue).length === 0) {
    throw new Error(`${where}.projects must be a map of projects`);
  }
  const projects = new Map<string, ProjectConfig>();
  const owners = new Map<number, string>();
  let secretary: string | undefined;
  for (const [name, entry] of Object.entries(projectsValue)) {
    const project = parseProject(name, entry, `${where}.projects`);
    if (project.collect.has("secretary")) {
      if (secretary !== undefined) {
        throw new Error(
          `${where}.projects: the owner's secretary chats go to one project, not both ${secretary} and ${name}`,
        );
      }
      secretary = name;
    }
    for (const chat of project.chats) {
      const other = owners.get(chat);
      if (other !== undefined) {
        throw new Error(`${where}.projects: chat ${chat} is in both ${other} and ${name}`);
      }
      owners.set(chat, name);
    }
    projects.set(name, project);
  }
  const exclude = parseExclude(value.exclude, `${where}.exclude`);
  const spam = parseBotSpam(value.spam, `${where}.spam`);
  const watchMinScore = value["watch-min-score"] ?? DEFAULT_WATCH_MIN_SCORE;
  if (
    typeof watchMinScore !== "number" ||
    !Number.isFinite(watchMinScore) ||
    watchMinScore <= 0 ||
    watchMinScore > 5
  ) {
    throw new Error(`${where}.watch-min-score must be a number above 0, up to 5`);
  }
  return {
    model,
    debounceMs,
    idleMs,
    projects,
    transcribeLive,
    watchMinScore,
    ...(exclude !== undefined && { exclude }),
    ...(spam !== undefined && { spam }),
  };
}
