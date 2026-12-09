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
