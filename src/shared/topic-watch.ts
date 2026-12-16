/**
 * Topic watches (`watch: topics:` in a bot's config, or added by the attached
 * session with the topic_watch tool): every message in a chosen forum topic is
 * routed as a watched hashtag routes a tagged message, without an @mention:
 * to the main session (`agent`), a helper agent (`delegate`) or a small model
 * (`triage`). The topic's own events (closed, reopened, renamed) go to the
 * main session.
 */

import type { TagFrom, TagRoute, TagStrangerRoute } from "./tags.js";

/** What a topic watch routes: its messages, and the topic's own events. */
export const TOPIC_EVENTS = ["message", "topic-closed", "topic-reopened", "topic-renamed"] as const;
export type TopicEventName = (typeof TOPIC_EVENTS)[number];

/** One watched forum topic. */
export interface TopicWatch {
  /** The group. */
  chatId: number;
  /** The topic's thread id. */
  threadId: number;
  /** Where its messages go (default agent: the main session). */
  route: TagRoute;
  /** For the triage and delegate routes: what the helper may handle. */
  instructions?: string;
  /** For the triage and delegate routes: the helper's model. */
  model?: string;
  /**
   * The session its messages and events go to, by name (#225); unset: the
   * session that set the watch, or the front desk for the config's.
   */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
  /** Whose messages are routed (default `all`: everyone's, as data unless they have access). */
  from: TagFrom;
  /** What is routed; all of TOPIC_EVENTS by default. */
  events: TopicEventName[];
  /**
   * Strangers' messages (config only): a triage model, or nowhere (the
   * default: kept, never routed). Never the main session.
   */
  stranger?: TagStrangerRoute;
}

/** The most topics one session may watch. */
export const MAX_SESSION_TOPIC_WATCHES = 20;

/**
 * Messages and events of watched topics that come while no session is
 * attached wait in the store, at most this many per topic; beyond it the
 * oldest are dropped (and counted).
 */
export const MAX_QUEUED_TOPIC_EVENTS = 100;

/** The store's key for a topic: `<chat>:<thread>`. */
export function topicKey(chatId: number, threadId: number): string {
  return `${chatId}:${threadId}`;
}

/**
 * The name a topic watch goes by where a tag would give its tag (helper
 * agents, notes): `topic_<chat without sign>_<thread>`, letters, digits and _.
 */
export function topicWatchName(chatId: number, threadId: number): string {
  return `topic_${Math.abs(chatId)}_${threadId}`;
}

/** The watch for a topic, if any. */
export function findTopicWatch(
  watches: readonly TopicWatch[],
  chatId: number,
  threadId: number | undefined,
): TopicWatch | undefined {
  return threadId === undefined
    ? undefined
    : watches.find((watch) => watch.chatId === chatId && watch.threadId === threadId);
}

/**
 * The watches in force: the config's, then the session's for topics the
 * config does not watch (a session adds watches; it does not change the
 * config's).
 */
export function applySessionTopicWatches(
  config: readonly TopicWatch[],
  session: readonly TopicWatch[],
): TopicWatch[] {
  const configured = new Set(config.map((watch) => topicKey(watch.chatId, watch.threadId)));
  return [
    ...config,
    ...session.filter((watch) => !configured.has(topicKey(watch.chatId, watch.threadId))),
  ];
}

/** What a topic-watches request reports: the config's, the session's, and the ones in force. */
export interface TopicWatchesResult {
  config: TopicWatch[];
  session: TopicWatch[];
  effective: TopicWatch[];
}

/** "topic 144 of -100123 → delegate (haiku), from allowed, events message": one line per watch. */
export function describeTopicWatch(watch: TopicWatch, name?: string): string {
  const all = TOPIC_EVENTS.every((event) => watch.events.includes(event));
  return [
    `topic ${watch.threadId}${name !== undefined ? ` "${name}"` : ""} of ${watch.chatId} → ${watch.route}${watch.model !== undefined ? ` (${watch.model})` : ""}`,
    ...(watch.session !== undefined ? [`session ${watch.session}`] : []),
    ...(watch.from === "allowed" ? ["only from people with access"] : []),
    ...(all ? [] : [`events ${watch.events.join(", ")}`]),
    ...(watch.stranger?.route !== undefined ? ["strangers → triage"] : []),
  ].join("; ");
}

/**
 * An event of a watched topic for the main session: it was closed, reopened
 * or renamed. The name is people's text: data.
 */
export interface TopicWatchSessionEvent {
  type: "topic-watch-event";
  chatId: number;
  chatTitle?: string;
  threadId: number;
  /** The topic's name (after a rename, the new one). */
  topic?: string;
  event: Exclude<TopicEventName, "message">;
  /** Who did it, when Telegram says. */
  by?: { id: number; name?: string };
  /** When it happened, ms. */
  at: number;
  /** The session its route names (`session:`), by name; the switchboard routes it there (#225). */
  session?: string;
  /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
  role?: string;
}

/** A session's topic watch ended on its own: the topic was closed. */
export interface TopicWatchEndedEvent {
  type: "topic-watch-ended";
  chatId: number;
  threadId: number;
  topic?: string;
  reason: "closed";
}
