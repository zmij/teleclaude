/**
 * Hashtag watches (`tags:` in a bot's config): which hashtags the bot acts on,
 * where a tagged message goes, and how long it is kept.
 */

/** Where a tagged message goes: the attached session, a triage model or a background agent. */
export type TagTarget = "session" | "triage" | "agent";
export const TAG_TARGETS: readonly TagTarget[] = ["session", "triage", "agent"];

/** Whose tagged messages are dispatched: anyone's, or only people with access. */
export type TagFrom = "allowed" | "all";
export const TAG_FROM: readonly TagFrom[] = ["allowed", "all"];

export interface TagWatch {
  /** The tag, lowercase and without `#`. */
  tag: string;
  /** Where tagged messages go; without it they are only kept (and noted). */
  to?: TagTarget;
  /** For triage and agent targets: what the helper may handle. */
  instructions?: string;
  /** For triage and agent targets: the helper's model. */
  model?: string;
  /** Whose messages are dispatched (default `all`: everyone's, as data unless they have access). */
  from: TagFrom;
  /** Only messages in these chats (default: every chat the bot is in). */
  chats?: number[];
  /** How long tagged messages are kept: ms, or `forever`; default: the bot's retention. */
  retention?: number | "forever";
  /** When a message carries several watched tags, the highest priority wins (default 0). */
  priority?: number;
}

/** Hashtags are letters, digits and underscores; Telegram ends one at any other character. */
const TAG = /^[\p{L}\p{N}_]{1,64}$/u;

/**
 * A tag as stored and compared: without `#`, lowercase, or undefined when it
 * is not a valid hashtag.
 */
export function normalizeTag(value: string): string | undefined {
  const tag = (value.startsWith("#") ? value.slice(1) : value).toLowerCase();
  return TAG.test(tag) ? tag : undefined;
}

/** The hashtags in plain text (for stored messages without entities), lowercase, deduplicated. */
export function hashtagsInText(text: string): string[] {
  const tags = new Set<string>();
  for (const match of text.matchAll(/(?:^|[^\p{L}\p{N}_&#])#([\p{L}\p{N}_]{1,64})/gu)) {
    const tag = match[1]?.toLowerCase();
    // Telegram doesn't take digits alone for a hashtag.
    if (tag !== undefined && !/^\d+$/.test(tag)) {
      tags.add(tag);
    }
  }
  return [...tags];
}

/** The stored form of a message's tags (` bug feature `), so one tag is found with instr. */
export function tagsColumn(tags: readonly string[]): string | null {
  return tags.length === 0 ? null : ` ${tags.join(" ")} `;
}

/** Orders watches for matching: the highest priority first, then config order. */
export function byPriority(watches: readonly TagWatch[]): TagWatch[] {
  return watches
    .map((watch, index) => ({ watch, index }))
    .sort((a, b) => (b.watch.priority ?? 0) - (a.watch.priority ?? 0) || a.index - b.index)
    .map(({ watch }) => watch);
}

/** A session's change to one watched tag: new settings, or no `watch` to stop watching it. */
export interface TagOverride {
  tag: string;
  watch?: TagWatch;
}

/** What a tags request reports: the config's watches, the session's changes, and the result. */
export interface TagsResult {
  config: TagWatch[];
  overrides: TagOverride[];
  effective: TagWatch[];
}

/** The most tags a session may change. */
export const MAX_TAG_OVERRIDES = 50;

/**
 * The watches in force: the config's, with a session's changes applied (a
 * changed tag keeps its config position; new ones follow, in order).
 */
export function applyTagOverrides(
  config: readonly TagWatch[],
  overrides: readonly TagOverride[],
): TagWatch[] {
  const changes = new Map(overrides.map((override) => [override.tag, override]));
  const watches: TagWatch[] = [];
  for (const watch of config) {
    const change = changes.get(watch.tag);
    if (change === undefined) {
      watches.push(watch);
    } else if (change.watch !== undefined) {
      watches.push(change.watch);
    }
  }
  const configured = new Set(config.map((watch) => watch.tag));
  for (const override of overrides) {
    if (override.watch !== undefined && !configured.has(override.tag)) {
      watches.push(override.watch);
    }
  }
  return watches;
}

/** "#bug → agent (haiku), from allowed, 2 chats, kept 90d, priority 2": one line per watch. */
export function describeTagWatch(watch: TagWatch): string {
  const day = 24 * 60 * 60 * 1000;
  const parts = [
    watch.to === undefined
      ? `#${watch.tag} (kept only)`
      : `#${watch.tag} → ${watch.to}${watch.model !== undefined ? ` (${watch.model})` : ""}`,
    ...(watch.from === "allowed" ? ["from allowed"] : []),
    ...(watch.chats !== undefined
      ? [`${watch.chats.length} chat${watch.chats.length === 1 ? "" : "s"}`]
      : []),
    ...(watch.retention !== undefined
      ? [
          watch.retention === "forever"
            ? "kept for ever"
            : `kept ${Math.max(1, Math.round(watch.retention / day))}d`,
        ]
      : []),
    ...(watch.priority !== undefined ? [`priority ${watch.priority}`] : []),
    // A helper with nothing to answer from passes nearly every message on.
    ...((watch.to === "triage" || watch.to === "agent") && watch.instructions === undefined
      ? ["no instructions: passes nearly everything on"]
      : []),
  ];
  return parts.join(", ");
}
