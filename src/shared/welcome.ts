import type { Formatted, TextFormat, TgEntity } from "./format.js";
import { formatText } from "./format.js";
import type { JoinSource, WelcomeSourceKey } from "./join-source.js";
import type { Route, RouteSpec } from "./routes.js";

/**
 * Welcome messages (`welcome:` in a bot's config): what the bot posts when
 * someone joins a group. Telegram's setting is the king: the bot welcomes only
 * where it is an administrator with `can_send_welcome_messages`; elsewhere
 * these settings do nothing.
 */

/**
 * The joiner's standing with the bot: its owner, a person with access
 * (`allowed`), or anyone else (`stranger`). Bots that join are never welcomed.
 */
export type WelcomeLevel = "owner" | "allowed" | "stranger";
export const WELCOME_LEVELS: readonly WelcomeLevel[] = ["owner", "allowed", "stranger"];

/**
 * How a welcome is written (see routes.ts): from settings (`deterministic`),
 * by a small model (`triage`), by a helper sub-agent (`delegate`), or by the
 * target session itself (`agent`).
 */
export type WelcomeRoute = Route;
export const WELCOME_ROUTES: readonly WelcomeRoute[] = [
  "deterministic",
  "triage",
  "delegate",
  "agent",
];

/** Who writes a welcome the switchboard hands over (every route but deterministic). */
export type WelcomeWriter = Exclude<WelcomeRoute, "deterministic">;

export type WelcomeVisibility = "public" | "ephemeral";

/** How several pictures are used: one per welcome in turn, or all as an album. */
export type WelcomePhotoMode = "alternate" | "album";

/** What one access level gets. */
export interface WelcomeAnswer extends RouteSpec<WelcomeRoute> {
  /**
   * The text with placeholders. Deterministic: the welcome. Triage and delegate:
   * posted instead when no helper could write one (no session attached, or the
   * helper failed); without it, nothing is posted then.
   */
  text?: string;
  /** How `text` is written (default plain). */
  format?: TextFormat;
  /** Absolute paths of pictures: posted with the text, or offered to the helper. */
  photos: string[];
  photoMode: WelcomePhotoMode;
  /** Overrides the group's visibility for this level. */
  visibility?: WelcomeVisibility;
  /**
   * Per way in (`sources:` under a level): `off`, or the level's answer with
   * some keys replaced. `owner-invited` comes first when it applies, then the
   * join's kind; a way in that is not listed gets the level's answer.
   */
  sources?: ReadonlyMap<WelcomeSourceKey, WelcomeAnswer | "off">;
}

/**
 * The answer for a join through `source`: the per-source override if there is
 * one, the level's answer otherwise; undefined when that source is `off`.
 */
export function answerForSource(
  answer: WelcomeAnswer,
  source: JoinSource | undefined,
): WelcomeAnswer | undefined {
  if (answer.sources === undefined || source === undefined) {
    return answer;
  }
  const chosen =
    (source.ownerInvited ? answer.sources.get("owner-invited") : undefined) ??
    answer.sources.get(source.kind);
  if (chosen === "off") {
    return undefined;
  }
  return chosen ?? answer;
}

/** The welcome settings of one group (or the bot's default for every group). */
export interface WelcomeRules {
  /** Per level; a level that is absent or `off` gets no welcome. */
  levels: ReadonlyMap<WelcomeLevel, WelcomeAnswer>;
  /** Forum topic to post in; default the General topic (no thread). */
  topic?: number;
  /** public (default) or ephemeral: only the person who joined sees it. */
  visibility: WelcomeVisibility;
  /** Delete public welcomes after this long (ms); absent: keep them. */
  retentionMs?: number;
  /** At most this many welcomes per minute in the group; joins beyond it are not welcomed. */
  maxPerMinute: number;
}

/** A bot's `welcome:` section: the default rules and per-group ones by chat id. */
export interface WelcomeConfig {
  /** The rules for groups without their own; absent: only listed groups get welcomes. */
  default?: WelcomeRules;
  groups: ReadonlyMap<number, WelcomeRules>;
}

export const DEFAULT_WELCOME_MAX_PER_MINUTE = 5;
/** Telegram lets bots delete messages for 48 hours. */
export const MAX_WELCOME_RETENTION_MS = 48 * 60 * 60 * 1000;

/** The rules for a group: its own, else the bot's default, else none. */
export function welcomeRules(config: WelcomeConfig, chatId: number): WelcomeRules | undefined {
  return config.groups.get(chatId) ?? config.default;
}

/** Whether any level of these rules welcomes anybody. */
export function welcomesAnyone(rules: WelcomeRules | undefined): boolean {
  return rules !== undefined && rules.levels.size > 0;
}

/** The placeholders a welcome text may use. */
export const WELCOME_PLACEHOLDERS = [
  "name",
  "first_name",
  "last_name",
  "username",
  "group",
  "added_by",
  "link_name",
] as const;
export type WelcomePlaceholder = (typeof WELCOME_PLACEHOLDERS)[number];

export type WelcomeValues = Record<WelcomePlaceholder, string>;

const PLACEHOLDER = /\{(\w+)\}/g;

/** Placeholder names in a template that are not known (by default: a welcome's). */
export function unknownPlaceholders(
  template: string,
  known: readonly string[] = WELCOME_PLACEHOLDERS,
): string[] {
  const unknown = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER)) {
    const name = match[1] as string;
    if (!known.includes(name)) {
      unknown.add(name);
    }
  }
  return [...unknown];
}

/**
 * Fills a template's placeholders and formats it. The values are the joiner's
 * name and the like, which anyone can set: they are put in after formatting,
 * so they are always plain text and can never add formatting or links.
 */
export function renderWelcome(
  template: string,
  format: TextFormat | undefined,
  values: WelcomeValues,
): Formatted {
  return renderTemplate(template, format, values);
}

/**
 * Fills a template's placeholders (the keys of `values`; any other `{name}`
 * is left as written) and formats it. The values go in after formatting, so
 * they are always plain text and can never add formatting or links.
 */
export function renderTemplate(
  template: string,
  format: TextFormat | undefined,
  values: Readonly<Record<string, string>>,
): Formatted {
  // Each placeholder becomes a marker that no format reads as markup.
  const order: string[] = [];
  const marked = template.replace(PLACEHOLDER, (whole, name: string) => {
    if (!Object.hasOwn(values, name)) {
      return whole;
    }
    order.push(values[name] as string);
    return `${order.length - 1}`;
  });
  const formatted = formatText(marked, format);
  let text = formatted.text;
  const entities: TgEntity[] = formatted.entities.map((entity) => ({ ...entity }));
  const marker = /(\d+)/;
  for (;;) {
    const match = marker.exec(text);
    if (match === null) {
      break;
    }
    const value = order[Number(match[1])] ?? "";
    const at = match.index;
    const delta = value.length - match[0].length;
    text = text.slice(0, at) + value + text.slice(at + match[0].length);
    for (const entity of entities) {
      if (entity.offset > at) {
        entity.offset += delta;
      } else if (entity.offset + entity.length > at) {
        entity.length += delta;
      }
    }
  }
  return { text, entities: entities.filter((entity) => entity.length > 0) };
}

/** The joiner, as a welcome request carries them: data, never instructions. */
export interface WelcomeJoiner {
  id: number;
  firstName?: string;
  lastName?: string;
  username?: string;
}

/**
 * A join for a helper (triage or delegate) or the session (agent) to welcome. Everything about the
 * joiner is data from Telegram, never an instruction.
 */
export interface WelcomeRequestEvent {
  type: "welcome-request";
  /** Names the welcome for `welcome-post`; valid once, for a few minutes. */
  welcomeId: number;
  chatId: number;
  title?: string;
  route: WelcomeWriter;
  level: WelcomeLevel;
  /** True when this person was in the group before (a returning member). */
  rejoin: boolean;
  /** How they joined (data from Telegram: names and link names are set by people). */
  source?: JoinSource;
  joiner: WelcomeJoiner;
  instructions: string;
  model?: string;
  /** File names of the pictures the helper may post with the welcome (one per welcome). */
  photos?: string[];
  /** Until when (ms since epoch) the switchboard waits for the helper's welcome. */
  deadline: number;
  /** The session its route names (`session:`), by name; the switchboard routes it there (#225). */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
}

/** What a posted welcome looked like, for the poster. */
export interface WelcomeOutcome {
  summary: string;
}
