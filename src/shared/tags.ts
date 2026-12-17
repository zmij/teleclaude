/**
 * Hashtag watches (`tags:` in a bot's config): which hashtags the bot acts on,
 * where a tagged message goes, and how long it is kept.
 */

/** Where a tagged message goes, in the shared route vocabulary: the main session (agent), a helper sub-agent (delegate) or a small model (triage). */
export type TagRoute = "agent" | "delegate" | "triage";
export const TAG_ROUTES: readonly TagRoute[] = ["agent", "delegate", "triage"];

/** Whose tagged messages are dispatched: anyone's, or only people with access. */
export type TagFrom = "allowed" | "all";
export const TAG_FROM: readonly TagFrom[] = ["allowed", "all"];

export interface TagWatch {
  /** The tag, lowercase and without `#`. */
  tag: string;
  /** Where tagged messages go; without it they are only kept (and noted). */
  route?: TagRoute;
  /** For the triage and delegate routes: what the helper may handle. */
  instructions?: string;
  /** For the triage and delegate routes: the helper's model. */
  model?: string;
  /**
   * The session its messages go to, by name (#225); unset: the session that
   * set the watch, or the front desk for the config's.
   */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
  /** Whose messages are dispatched (default `all`: everyone's, as data unless they have access). */
  from: TagFrom;
  /** Only messages in these chats (default: every chat the bot is in). */
  chats?: number[];
  /** How long tagged messages are kept: ms, or `forever`; default: the bot's retention. */
  retention?: number | "forever";
  /** When a message carries several watched tags, the highest priority wins (default 0). */
  priority?: number;
  /**
   * Where strangers' tagged messages go instead (config only): a triage model,
   * or nowhere (`route` unset: only kept). Never the main session.
   */
  stranger?: TagStrangerRoute;
  /** What the switchboard itself does with a tagged message (config only; see TagActions). */
  actions?: TagActions;
}

/** A tag's route for strangers: triage, or none (kept only). */
export interface TagStrangerRoute {
  route?: "triage";
  instructions?: string;
  model?: string;
  /** The session whose triage helper answers them, by name; unset: the front desk. */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
}

/** How the sender of a moved message is told where it went. */
export type MovedNote = "ephemeral" | "public" | "none";
export const MOVED_NOTES: readonly MovedNote[] = ["ephemeral", "public", "none"];

/**
 * Actions the owner grants a tag in the config: the switchboard runs them itself,
 * without a model and without the admin confirmation, on messages carrying the tag.
 */
export interface TagActions {
  /** Forward a tagged message posted elsewhere in the group into this forum topic, and delete the original. */
  moveToTopic: number;
  /** How the sender is told (default ephemeral: only they see it). */
  movedNote: MovedNote;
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
      // A session changes where tagged messages go, never what only the
      // config grants: the strangers' route and the switchboard's actions stay.
      watches.push({
        ...change.watch,
        ...(watch.stranger !== undefined && { stranger: watch.stranger }),
        ...(watch.actions !== undefined && { actions: watch.actions }),
      });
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

/** "#bug → delegate (haiku), from allowed, 2 chats, kept 90d, priority 2": one line per watch. */
export function describeTagWatch(watch: TagWatch): string {
  const day = 24 * 60 * 60 * 1000;
  const parts = [
    watch.route === undefined
      ? `#${watch.tag} (kept only)`
      : `#${watch.tag} → ${watch.route}${watch.model !== undefined ? ` (${watch.model})` : ""}`,
    ...(watch.session !== undefined ? [`session ${watch.session}`] : []),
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
    ...(watch.stranger !== undefined ? [`strangers → ${watch.stranger.route ?? "kept only"}`] : []),
    ...(watch.actions !== undefined
      ? [
          `moved to topic ${watch.actions.moveToTopic}${watch.actions.movedNote === "none" ? "" : ` (${watch.actions.movedNote} note)`}`,
        ]
      : []),
    // A helper with nothing to answer from passes nearly every message on.
    ...((watch.route === "triage" || watch.route === "delegate") && watch.instructions === undefined
      ? ["no instructions: passes nearly everything on"]
      : []),
  ];
  return parts.join(", ");
}
