import type { Formatted, TextFormat } from "../shared/format.js";
import { type Route, type RouteSpec, routeNames } from "../shared/routes.js";
import type { Logger } from "../shared/telemetry/logger.js";
import {
  MAX_QUEUED_WATCH_EVENTS,
  type WatchBacklogEvent,
  type WatchedEvent,
  type WatchSessionEvent,
} from "../shared/watch.js";
import { renderTemplate } from "../shared/welcome.js";
import type { WatchStore } from "./watch-store.js";

/**
 * The core's watch routing (docs/design/extensions.md#event-sources): an
 * event of a source (GitHub's built-in watch, or an extension's event source)
 * goes through its target's watch to the main session (`agent`), a helper
 * (`delegate`, `triage`), or a templated post (`deterministic`), and waits in
 * the store while no session is attached. The source knows its events; this
 * knows routing, the queue, stale-after and posts.
 */

/** A target's watch, as configured now. */
export interface RoutedWatch extends RouteSpec<Route> {
  target: string;
  chat?: number;
  topic?: number;
  /** The deterministic post. */
  text: string;
  format?: TextFormat;
  /** A session by its identity: its events go to it alone (an extension's session-held watch). */
  identity?: string;
  /** No sandbox session gets its events. */
  noSandbox?: boolean;
}

/** What a source tells the router about its events. */
export interface RoutedSource<W extends RoutedWatch, E extends WatchedEvent> {
  /** The source's name: its queue in the store and the session event's `watch.source`. */
  name: string;
  /** The watch an event of this target goes through now; none: not wanted. */
  watchFor: (target: string, event: E) => W | undefined;
  /** The values of a deterministic post's placeholders. */
  values: (event: E) => Readonly<Record<string, string>>;
  /** Ids and names for the log (never people's text). */
  attributes: (watch: W, event: E) => Record<string, string | number>;
  /** What goes under a deterministic post (buttons), handed to `post` as is. */
  extra?: (watch: W, event: E) => unknown;
  /** Reads a queued event back (it was stored as JSON); undefined drops it. */
  parse?: (value: unknown) => E | undefined;
}

export interface EventRouterDeps {
  store: WatchStore;
  events: Logger;
  /** Hands an event to the attached session; false when none is attached. */
  toSession: (event: WatchSessionEvent | WatchBacklogEvent) => boolean;
  /** The bot's stale-after (0: off): queued events older than this are summarised. */
  staleAfterMs?: () => number;
  /** Posts a deterministic watch's text, with the source's `extra` under it. */
  post: (
    chatId: number,
    threadId: number | undefined,
    text: Formatted,
    extra: unknown,
  ) => Promise<void>;
  now?: () => number;
}

export class EventRouter {
  readonly #deps: EventRouterDeps;
  readonly #now: () => number;
  // Each source's own watch and event types are its business; the router keeps them opaque.
  // biome-ignore lint/suspicious/noExplicitAny: a registry of differently typed sources.
  readonly #sources = new Map<string, RoutedSource<any, any>>();
  #flushing: Promise<void> | undefined;

  constructor(deps: EventRouterDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** Adds a source; a name taken already is refused. */
  register<W extends RoutedWatch, E extends WatchedEvent>(source: RoutedSource<W, E>): void {
    if (this.#sources.has(source.name)) {
      throw new Error(`an event source named ${source.name} is registered already`);
    }
    this.#sources.set(source.name, source);
  }

  /** Routes an event of a registered source through its target's watch. */
  async route<E extends WatchedEvent>(sourceName: string, target: string, event: E): Promise<void> {
    const source = this.#sources.get(sourceName);
    const watch = source?.watchFor(target, event);
    if (source === undefined || watch === undefined) {
      return;
    }
    if (watch.route === "deterministic") {
      await this.#post(source, watch, event);
      return;
    }
    const attributes = source.attributes(watch, event);
    const log = this.#deps.events;
    if (this.#deps.toSession(this.#sessionEvent(source.name, watch, event))) {
      log.info("watch.delivered", "handed a watch event to the session", attributes);
      return;
    }
    // Without a session no route but deterministic can run: kept for the next one.
    const dropped = this.#deps.store.enqueue(
      source.name,
      target,
      JSON.stringify(event),
      this.#now(),
      MAX_QUEUED_WATCH_EVENTS,
    );
    log.info("watch.queued", "no session attached: a watch event is queued for the next", {
      ...attributes,
      ...(dropped > 0 && { dropped }),
    });
  }

  async #post(
    // biome-ignore lint/suspicious/noExplicitAny: see #sources.
    source: RoutedSource<any, any>,
    watch: RoutedWatch,
    event: WatchedEvent,
  ): Promise<void> {
    if (watch.chat === undefined) {
      return;
    }
    const log = this.#deps.events;
    const attributes = source.attributes(watch, event);
    const text = renderTemplate(watch.text, watch.format, source.values(event));
    try {
      await this.#deps.post(watch.chat, watch.topic, text, source.extra?.(watch, event));
      log.info("watch.posted", "posted a watch event", attributes);
    } catch (error) {
      log.warn("watch.post_failed", "posting a watch event failed", {
        ...attributes,
        error: (error as Error).message,
      });
    }
  }

  #sessionEvent(source: string, watch: RoutedWatch, event: WatchedEvent): WatchSessionEvent {
    const route = watch.route === "deterministic" ? "agent" : watch.route;
    const definition = route === "agent" ? undefined : watch[route];
    return {
      type: "watch-event",
      watch: {
        source,
        target: watch.target,
        route,
        ...(definition !== undefined && { instructions: definition.instructions }),
        ...(definition?.model !== undefined && { model: definition.model }),
        ...(watch.chat !== undefined && { chatId: watch.chat }),
        ...(watch.topic !== undefined && { threadId: watch.topic }),
        ...routeNames(watch),
        ...(watch.identity !== undefined && { identity: watch.identity }),
        ...(watch.noSandbox === true && { noSandbox: true }),
      },
      event,
    };
  }

  /**
   * Hands the events queued while no session was attached to the one that
   * attached: each to its route as configured now, except those older than
   * the bot's stale-after, which go to the main session as one summary.
   */
  async flushQueue(): Promise<void> {
    if (this.#flushing !== undefined) {
      return this.#flushing;
    }
    this.#flushing = this.#flushAll().finally(() => {
      this.#flushing = undefined;
    });
    return this.#flushing;
  }

  async #flushAll(): Promise<void> {
    for (const source of this.#sources.values()) {
      if (!(await this.#flush(source))) {
        return;
      }
    }
  }

  /** False once no session takes more. */
  // biome-ignore lint/suspicious/noExplicitAny: see #sources.
  async #flush(source: RoutedSource<any, any>): Promise<boolean> {
    const store = this.#deps.store;
    const queued = store.queued(source.name);
    if (queued.length === 0) {
      return true;
    }
    const log = this.#deps.events;
    const staleAfterMs = this.#deps.staleAfterMs?.() ?? 0;
    const now = this.#now();
    const gone: number[] = [];
    const stale: { id: number; event: WatchedEvent }[] = [];
    const fresh: { id: number; watch: RoutedWatch; event: WatchedEvent }[] = [];
    for (const row of queued) {
      let event: WatchedEvent | undefined;
      try {
        const value: unknown = JSON.parse(row.event);
        event = source.parse === undefined ? (value as WatchedEvent) : source.parse(value);
      } catch {
        event = undefined;
      }
      const watch = event === undefined ? undefined : source.watchFor(row.target, event);
      // Unwatched or filtered out since it was queued: no longer wanted.
      if (event === undefined || watch === undefined) {
        gone.push(row.id);
      } else if (staleAfterMs > 0 && now - event.at > staleAfterMs) {
        stale.push({ id: row.id, event });
      } else {
        fresh.push({ id: row.id, watch, event });
      }
    }
    store.unqueue(gone);
    if (stale.length > 0) {
      const delivered = this.#deps.toSession({
        type: "watch-backlog",
        events: stale.slice(-MAX_QUEUED_WATCH_EVENTS).map(({ event }) => event),
        count: stale.length,
      });
      if (!delivered) {
        return false;
      }
      store.unqueue(stale.map(({ id }) => id));
      log.info("watch.backlog", "queued watch events past stale-after, summarised", {
        count: stale.length,
      });
    }
    for (const { id, watch, event } of fresh) {
      if (watch.route === "deterministic") {
        await this.#post(source, watch, event);
      } else if (this.#deps.toSession(this.#sessionEvent(source.name, watch, event))) {
        log.info("watch.delivered", "handed a queued watch event to the session", {
          ...source.attributes(watch, event),
          queued: "yes",
        });
      } else {
        // Detached again: the rest waits for the next session.
        return false;
      }
      store.unqueue([id]);
    }
    return true;
  }

  /** A source's queued and dropped counts per target, for status. */
  queueCounts(source: string): Map<string, { queued: number; dropped: number }> {
    return this.#deps.store.queueCounts(source);
  }
}
