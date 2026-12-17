import type { TagDelivery } from "../shared/protocol.js";
import { routeNames } from "../shared/routes.js";
import { byPriority, normalizeTag, type TagStrangerRoute, type TagWatch } from "../shared/tags.js";
import type { TgMessage } from "./routing.js";

/**
 * The hashtags of a message, from Telegram's `hashtag` entities in its text or
 * caption: lowercase, without `#`, in order, each once. A `#tag@channel`
 * hashtag counts as `tag`.
 */
export function hashtagsOf(message: TgMessage): string[] {
  const text = message.text ?? message.caption ?? "";
  const entities = message.text !== undefined ? message.entities : message.caption_entities;
  const tags = new Set<string>();
  for (const entity of entities ?? []) {
    if (entity.type !== "hashtag") {
      continue;
    }
    // Entity offsets are in UTF-16 code units, as JavaScript strings are.
    const raw = text.slice(entity.offset, entity.offset + entity.length).split("@")[0] ?? "";
    const tag = normalizeTag(raw);
    if (tag !== undefined) {
      tags.add(tag);
    }
  }
  return [...tags];
}

/** What the watched tags of one message decide. */
export interface TagMatch {
  /**
   * Every watch the message matches in its chat, highest priority first; all
   * of them count for retention, whoever sent it.
   */
  matched: TagWatch[];
  /**
   * The watch that dispatches it: the first matched one with a target, unless
   * its `from: allowed` leaves out a sender without access.
   */
  dispatch?: TagWatch;
  /** The other watched tags the message carries, for the note. */
  others: string[];
  /** The sender is a stranger: a helper may answer, the session never sees it. */
  stranger?: boolean;
}

/**
 * Matches a message's hashtags against the watches: those scoped to other
 * chats are left out; of the rest, the highest priority wins, then config order.
 */
export function matchTags(
  tags: readonly string[],
  watches: readonly TagWatch[],
  chatId: number,
  /** Whether the sender has access to the bot in this chat. */
  allowed: boolean,
  /**
   * Whether the sender is a stranger (no access at all, and not a peer bot):
   * their tagged messages may go to a helper, never to the session itself.
   */
  stranger = false,
): TagMatch {
  if (tags.length === 0) {
    return { matched: [], others: [] };
  }
  const matched = byPriority(watches).filter(
    (watch) =>
      tags.includes(watch.tag) && (watch.chats === undefined || watch.chats.includes(chatId)),
  );
  const primary = matched.find(
    (watch) => watch.route !== undefined || (stranger && watch.stranger?.route !== undefined),
  );
  let dispatch: TagWatch | undefined;
  if (primary !== undefined && !(primary.from === "allowed" && !allowed)) {
    if (!stranger) {
      dispatch = primary.route !== undefined ? primary : undefined;
    } else if (primary.stranger !== undefined) {
      // The tag's own route for strangers: triage, or only kept.
      dispatch =
        primary.stranger.route === undefined ? undefined : strangerWatch(primary, primary.stranger);
    } else if (primary.route === "triage") {
      // Never the main session, and never a delegate that can pass it on to the session.
      dispatch = primary;
    }
  }
  const lead = dispatch ?? primary ?? matched[0];
  return {
    matched,
    ...(dispatch !== undefined && { dispatch }),
    others: matched.filter((watch) => watch !== lead).map((watch) => watch.tag),
    ...(stranger && { stranger: true }),
  };
}

/** A watch as it applies to a stranger: the tag's strangers' route in place of its own. */
function strangerWatch(watch: TagWatch, route: TagStrangerRoute): TagWatch {
  // The strangers' route keeps the tag's session or role unless it names its own.
  const { instructions: _instructions, model: _model, session, role, ...rest } = watch;
  const own = route.session !== undefined || route.role !== undefined;
  return {
    ...rest,
    ...routeNames(
      own
        ? route
        : { ...(session !== undefined && { session }), ...(role !== undefined && { role }) },
    ),
    ...(route.route !== undefined && { route: route.route }),
    ...(route.instructions !== undefined && { instructions: route.instructions }),
    ...(route.model !== undefined && { model: route.model }),
  };
}

/**
 * How long the matched watches keep a message: the longest of their
 * retentions (KEEP_FOREVER-style `forever` beats any span), with the tag that
 * set it; undefined when none sets one.
 */
export function tagRetention(
  matched: readonly TagWatch[],
): { span: number | "forever"; tag: string } | undefined {
  let best: { span: number | "forever"; tag: string } | undefined;
  for (const watch of matched) {
    const span = watch.retention;
    if (span === undefined) {
      continue;
    }
    if (
      best === undefined ||
      (best.span !== "forever" && (span === "forever" || span > best.span))
    ) {
      best = { span, tag: watch.tag };
    }
  }
  return best;
}

/** What the session is told about a message's watched tags. */
export function tagDelivery(
  match: TagMatch,
  addressed: boolean,
  forwardedFrom?: string,
): TagDelivery | undefined {
  const lead = match.dispatch ?? match.matched[0];
  if (lead === undefined) {
    return undefined;
  }
  const dispatch = match.dispatch;
  return {
    name: lead.tag,
    ...(dispatch?.route !== undefined && { route: dispatch.route }),
    ...(dispatch?.instructions !== undefined && { instructions: dispatch.instructions }),
    ...(dispatch?.model !== undefined && { model: dispatch.model }),
    ...routeNames(dispatch),
    ...(match.others.length > 0 && { others: match.others }),
    addressed,
    ...(forwardedFrom !== undefined && { forwardedFrom }),
    ...(match.stranger === true && { noSession: true }),
  };
}
