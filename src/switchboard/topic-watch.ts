import type { SessionEvent, TagDelivery } from "../shared/protocol.js";
import { routeNames } from "../shared/routes.js";
import type { TagWatch } from "../shared/tags.js";
import type { Logger } from "../shared/telemetry/logger.js";
import {
  MAX_QUEUED_TOPIC_EVENTS,
  type TopicWatch,
  type TopicWatchSessionEvent,
  topicKey,
  topicWatchName,
} from "../shared/topic-watch.js";
import type { IncomingMessage } from "./server.js";
import type { TagMatch } from "./tags.js";
import type { WatchStore } from "./watch-store.js";

/**
 * Topic watches (`watch: topics:`, topic_watch): a message in a watched forum
 * topic is routed as a watched hashtag routes a tagged message, without an
 * @mention. A message that addresses the bot comes once, as a normal message
 * with the watch noted; a watched hashtag that dispatches the message wins
 * over the topic watch.
 */

/** The store's source name for queued topic messages and events. */
export const TOPIC_SOURCE = "topic";

/**
 * Which way a message of a watched topic goes, as a tag match: the watch as
 * a tag named {@link topicWatchName}. A sender outside `from: allowed` is not
 * routed; a stranger only when the watch's `stranger:` names triage (by
 * default their messages are kept, never routed).
 */
export function matchTopic(watch: TopicWatch, allowed: boolean, stranger: boolean): TagMatch {
  const asTag: TagWatch = {
    tag: topicWatchName(watch.chatId, watch.threadId),
    route: watch.route,
    from: watch.from,
    ...(watch.instructions !== undefined && { instructions: watch.instructions }),
    ...(watch.model !== undefined && { model: watch.model }),
    ...routeNames(watch),
  };
  const match: TagMatch = { matched: [asTag], others: [], ...(stranger && { stranger: true }) };
  if (!watch.events.includes("message") || (watch.from === "allowed" && !allowed)) {
    return match;
  }
  if (!stranger) {
    return { ...match, dispatch: asTag };
  }
  const route = watch.stranger;
  if (route?.route === undefined) {
    return match;
  }
  return {
    ...match,
    dispatch: {
      tag: asTag.tag,
      from: asTag.from,
      route: route.route,
      ...(route.instructions !== undefined && { instructions: route.instructions }),
      ...(route.model !== undefined && { model: route.model }),
      // The strangers' route keeps the watch's session or role unless it names its own.
      ...routeNames(route.session !== undefined || route.role !== undefined ? route : watch),
    },
  };
}

/** Marks a tag delivery as a topic watch's: the topic, and its title (people's text). */
export function asTopicDelivery(
  delivery: TagDelivery,
  threadId: number,
  title: string | undefined,
): TagDelivery {
  return { ...delivery, topic: { threadId, ...(title !== undefined && { title }) } };
}

/** What waits in the store for the next session: a routed message, or a topic event. */
type Queued =
  | { kind: "message"; message: IncomingMessage; at: number }
  | { kind: "event"; event: TopicWatchSessionEvent };

export interface TopicQueueDeps {
  store: WatchStore;
  events: Logger;
  /** The watches in force now. */
  watches: () => readonly TopicWatch[];
  /** The bot's stale-after (0: off): queued messages older than this are summarised. */
  staleAfterMs: () => number;
  /** Hands a message to the attached session; false when none is attached. */
  deliver: (message: IncomingMessage) => Promise<boolean>;
  /** Tells the attached session about an event; false when none is attached. */
  notify: (event: TopicWatchSessionEvent | TopicBacklogEvent) => boolean;
  now: () => number;
}

/** The Telegram backlog event, for a topic's messages queued past stale-after. */
export type TopicBacklogEvent = Extract<SessionEvent, { type: "backlog" }>;

/**
 * Messages and events of watched topics that came while no session was
 * attached (only the attached session can run a route), kept in the store,
 * at most MAX_QUEUED_TOPIC_EVENTS per topic, and handed over on attach.
 */
export class TopicQueue {
  readonly #deps: TopicQueueDeps;
  #flushing: Promise<void> | undefined;
  /**
   * Whether the store may hold some: unknown at start (an earlier switchboard
   * may have left some), none once a hand-over took them all, until the next.
   */
  #mayHold = true;
  /** Counts what was kept, so a hand-over sees what came while it ran. */
  #kept = 0;

  constructor(deps: TopicQueueDeps) {
    this.#deps = deps;
  }

  /** Keeps a routed message for the next session. */
  message(message: IncomingMessage, at: number): void {
    this.#enqueue(message.chat.id, message.chat.threadId ?? 0, { kind: "message", message, at });
  }

  /** Keeps a topic event for the next session. */
  event(event: TopicWatchSessionEvent): void {
    this.#enqueue(event.chatId, event.threadId, { kind: "event", event });
  }

  #enqueue(chatId: number, threadId: number, item: Queued): void {
    this.#mayHold = true;
    this.#kept += 1;
    const dropped = this.#deps.store.enqueue(
      TOPIC_SOURCE,
      topicKey(chatId, threadId),
      JSON.stringify(item),
      this.#deps.now(),
      MAX_QUEUED_TOPIC_EVENTS,
    );
    this.#deps.events.info("topic_watch.queued", "no session attached: kept for the next one", {
      chat_id: chatId,
      thread_id: threadId,
      kind: item.kind,
      ...(dropped > 0 && { dropped }),
    });
  }

  /** How many are queued, and dropped, per topic key. */
  counts(): Map<string, { queued: number; dropped: number }> {
    return this.#deps.store.queueCounts(TOPIC_SOURCE);
  }

  /**
   * Hands what was queued to the session that attached: each message to its
   * route as the watch is now, except those older than stale-after, which
   * the main session gets as one backlog per topic; a topic no longer watched
   * drops its queue. With nothing queued it doesn't touch the store.
   */
  async flush(): Promise<void> {
    if (this.#flushing !== undefined) {
      return this.#flushing;
    }
    if (!this.#mayHold) {
      return;
    }
    this.#flushing = this.#flush().finally(() => {
      this.#flushing = undefined;
    });
    return this.#flushing;
  }

  async #flush(): Promise<void> {
    const kept = this.#kept;
    if (await this.#handOver()) {
      // All handed over (or dropped): none left, unless more came meanwhile.
      this.#mayHold = this.#kept !== kept;
    }
  }

  /** True when it took all that was queued; false when the session went first. */
  async #handOver(): Promise<boolean> {
    const deps = this.#deps;
    const queued = deps.store.queued(TOPIC_SOURCE);
    if (queued.length === 0) {
      return true;
    }
    const watches = new Map(
      deps.watches().map((watch) => [topicKey(watch.chatId, watch.threadId), watch]),
    );
    const staleAfterMs = deps.staleAfterMs();
    const now = deps.now();
    const gone: number[] = [];
    const stale = new Map<string, { ids: number[]; messages: IncomingMessage[]; at: number[] }>();
    const fresh: { id: number; item: Queued }[] = [];
    for (const row of queued) {
      let item: Queued;
      try {
        item = JSON.parse(row.event) as Queued;
      } catch {
        gone.push(row.id);
        continue;
      }
      const watch = watches.get(row.target);
      const wanted =
        watch !== undefined &&
        (item.kind === "message"
          ? watch.events.includes("message")
          : watch.events.includes(item.event.event));
      if (!wanted) {
        gone.push(row.id);
      } else if (item.kind === "message" && staleAfterMs > 0 && now - item.at > staleAfterMs) {
        const group = stale.get(row.target) ?? { ids: [], messages: [], at: [] };
        group.ids.push(row.id);
        group.messages.push(item.message);
        group.at.push(item.at);
        stale.set(row.target, group);
      } else {
        fresh.push({ id: row.id, item });
      }
    }
    deps.store.unqueue(gone);
    for (const group of stale.values()) {
      const last = group.messages.at(-1);
      if (last === undefined) {
        continue;
      }
      const chat = last.chat;
      const told = deps.notify({
        type: "backlog",
        chat,
        count: group.messages.length,
        oldest: Math.min(...group.at),
        newest: Math.max(...group.at),
        ids: group.messages.flatMap((m) => (m.messageId !== undefined ? [m.messageId] : [])),
      });
      if (!told) {
        return false;
      }
      deps.store.unqueue(group.ids);
      deps.events.info(
        "topic_watch.backlog",
        "queued topic messages past stale-after, summarised",
        {
          chat_id: chat.id,
          count: group.messages.length,
        },
      );
    }
    for (const { id, item } of fresh) {
      let delivered: boolean;
      if (item.kind === "message") {
        const age = Math.round((now - item.at) / 1000);
        delivered = await deps.deliver({
          ...item.message,
          ...(age >= 60 && { age }),
        });
      } else {
        delivered = deps.notify(item.event);
      }
      if (!delivered) {
        // Detached again: the rest waits for the next session.
        return false;
      }
      deps.store.unqueue([id]);
    }
    return true;
  }
}
