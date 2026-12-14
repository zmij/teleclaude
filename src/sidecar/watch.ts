import type { Formatted } from "../shared/format.js";
import type { Logger } from "../shared/telemetry/logger.js";
import {
  describeRepoWatch,
  type GithubWatchConfig,
  githubEventName,
  isPolled,
  type RepoWatch,
  type WatchBacklogEvent,
  type WatchConfig,
  type WatchItemEvent,
  type WatchSessionEvent,
  wantsApproveButton,
  watchValues,
} from "../shared/watch.js";
import { EventRouter } from "./event-router.js";
import { GITHUB_API, type HttpGet, pollGithubRepo, webhookEvent } from "./watch-github.js";
import type { WatchStore } from "./watch-store.js";

/**
 * Watches (`watch:`): the sidecar polls sources outside Telegram and routes
 * what happens there like a tag routes a message: to the main session
 * (`agent`), a helper (`delegate`, `triage`), or a templated post
 * (`deterministic`). This is the GitHub source; the routing itself is the
 * core's (event-router.ts), which extensions' event sources share.
 */

export interface WatchDeps {
  config: () => WatchConfig | undefined;
  store: WatchStore;
  http: HttpGet;
  events: Logger;
  /**
   * The router GitHub's events go through (the app's, shared with
   * extensions' sources). Without it the service makes one of its own from
   * `toSession`, `post` and `staleAfterMs`.
   */
  router?: EventRouter;
  /** Hands an event to the attached session; false when none is attached. */
  toSession?: (event: WatchSessionEvent | WatchBacklogEvent) => boolean;
  /** The bot's stale-after (0: off): queued events older than this are summarised. */
  staleAfterMs?: () => number;
  /**
   * Posts a deterministic watch's text; with `approve`, under it a double-tap
   * Approve button for that pull request (through the app's sign-in) and a
   * link opening the app at it.
   */
  post?: (
    chatId: number,
    threadId: number | undefined,
    text: Formatted,
    approve?: WatchApprove,
  ) => Promise<void>;
  now?: () => number;
  /** The GitHub API's base URL (tests point it elsewhere; nothing reaches GitHub there). */
  api?: string;
  /** The first poll this long after start (default 10 s). */
  startDelayMs?: number;
}

/** The pull request a watch's post offers to approve, and the app whose sign-in does it. */
export interface WatchApprove {
  repo: string;
  pr: number;
  app: string;
}

/** The longest wait after repeated failures. */
export const MAX_WATCH_BACKOFF_MS = 60 * 60 * 1000;
/** How long a missing (or private) repository is left alone before the next try. */
export const NOT_FOUND_RETRY_MS = 60 * 60 * 1000;

interface RepoRun {
  nextAt: number;
  failures: number;
  /** The last outcome, for status. */
  note?: string;
  lastPolledAt?: number;
}

export class WatchService {
  readonly #deps: WatchDeps;
  readonly #now: () => number;
  readonly #runs = new Map<string, RepoRun>();
  #timer: NodeJS.Timeout | undefined;
  #pausedUntil = 0;
  #running: Promise<void> | undefined;
  #stopped = false;
  readonly #router: EventRouter;

  constructor(deps: WatchDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#router =
      deps.router ??
      new EventRouter({
        store: deps.store,
        events: deps.events,
        toSession: deps.toSession ?? (() => false),
        ...(deps.staleAfterMs !== undefined && { staleAfterMs: deps.staleAfterMs }),
        post: async (chatId, threadId, text, extra) => {
          await deps.post?.(chatId, threadId, text, extra as WatchApprove | undefined);
        },
        now: this.#now,
      });
    this.#router.register<RepoWatch & { target: string }, WatchItemEvent>({
      name: "github",
      watchFor: (target, event) => this.#watchFor(target, event),
      values: watchValues,
      attributes: (watch, event) => this.#attributes(watch, event),
      extra: (watch, event) => this.#approve(watch, event),
    });
  }

  get #github(): GithubWatchConfig | undefined {
    return this.#deps.config()?.github;
  }

  /** Starts polling, if anything is watched (webhook repositories wait for deliveries). */
  start(): void {
    const github = this.#github;
    if (github === undefined) {
      return;
    }
    this.#deps.store.forgetOthers(
      "github",
      github.repos.map((watch) => watch.repo),
    );
    const first = this.#now() + (this.#deps.startDelayMs ?? 10_000);
    for (const watch of github.repos.filter(isPolled)) {
      this.#runs.set(watch.repo, { nextAt: first, failures: 0 });
    }
    this.#deps.events.info("watch.started", "watching GitHub repositories", {
      repos: github.repos.length,
      by_webhook: github.repos.filter((watch) => !isPolled(watch)).length,
      interval_ms: github.intervalMs,
    });
    this.#schedule();
  }

  /**
   * A verified GitHub webhook delivery (its X-GitHub-Event and parsed body):
   * routed when it is an issue or pull request event for a repository this
   * bot watches with `source: webhook`, ignored otherwise (a polled
   * repository's events come from its polls, so none arrives twice).
   */
  async handleWebhook(name: string, payload: unknown): Promise<"routed" | "ignored"> {
    const event = webhookEvent(name, payload);
    if (event === undefined) {
      return "ignored";
    }
    const watch = this.#github?.repos.find((repo) => repo.repo === event.repo);
    if (watch === undefined || isPolled(watch)) {
      this.#deps.events.debug(
        "watch.webhook_ignored",
        "a delivery for a repository not watched by webhook",
        {
          repo: event.repo,
        },
      );
      return "ignored";
    }
    this.#delivered.set(watch.repo, this.#now());
    await this.#route(watch, event);
    return "routed";
  }

  readonly #delivered = new Map<string, number>();

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** Polls every repository that is due (all of them with `force`); tests call it directly. */
  async pollDue(force = false): Promise<void> {
    if (this.#running !== undefined) {
      return this.#running;
    }
    this.#running = this.#pollDue(force).finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  async #pollDue(force: boolean): Promise<void> {
    const github = this.#github;
    if (github === undefined) {
      return;
    }
    for (const watch of github.repos.filter(isPolled)) {
      const now = this.#now();
      if (now < this.#pausedUntil) {
        return;
      }
      const run = this.#runs.get(watch.repo) ?? { nextAt: now, failures: 0 };
      this.#runs.set(watch.repo, run);
      if (!force && run.nextAt > now) {
        continue;
      }
      await this.#pollRepo(watch, github.intervalMs, run);
    }
  }

  async #pollRepo(watch: RepoWatch, intervalMs: number, run: RepoRun): Promise<void> {
    const store = this.#deps.store;
    const repo = watch.repo;
    const outcome = await pollGithubRepo(
      repo,
      {
        cursor: () => store.cursor("github", repo),
        setCursor: (cursor) => store.setCursor("github", repo, cursor),
        states: (items) => store.states("github", repo, items),
        setStates: (items) => store.setStates("github", repo, items),
      },
      this.#deps.http,
      this.#now(),
      this.#deps.api ?? GITHUB_API,
    );
    const now = this.#now();
    const log = this.#deps.events;
    switch (outcome.kind) {
      case "ok": {
        run.failures = 0;
        run.lastPolledAt = now;
        run.nextAt = now + intervalMs;
        delete run.note;
        if (outcome.baseline === true) {
          log.info("watch.baseline", "first look at a repository: earlier changes are not news", {
            repo,
          });
        }
        for (const event of outcome.events) {
          await this.#route(watch, event);
        }
        return;
      }
      case "limited":
        // The limit is per address: every repository waits.
        this.#pausedUntil = outcome.retryAt;
        run.nextAt = outcome.retryAt;
        run.note = `rate-limited by GitHub until ${new Date(outcome.retryAt).toISOString()}`;
        log.warn("watch.rate_limited", "GitHub refused for the rate limit; polls wait", {
          repo,
          retry_at: outcome.retryAt,
        });
        return;
      case "not-found":
        run.failures += 1;
        run.nextAt = now + Math.max(intervalMs, NOT_FOUND_RETRY_MS);
        run.note = "not found (only public repositories can be watched without a token)";
        log.warn("watch.not_found", "a watched repository is missing or private", { repo });
        return;
      case "error": {
        run.failures += 1;
        const wait = Math.min(intervalMs * 2 ** run.failures, MAX_WATCH_BACKOFF_MS);
        run.nextAt = now + wait;
        run.note = `failing: ${outcome.message}`;
        log.warn("watch.poll_failed", "polling a repository failed; trying again later", {
          repo,
          error: outcome.message,
          retry_in_ms: wait,
        });
        return;
      }
    }
  }

  async #route(watch: RepoWatch, event: WatchItemEvent): Promise<void> {
    await this.#router.route("github", watch.repo, event);
  }

  /** The watch an event goes through now: its repository's, if it wants the event. */
  #watchFor(repo: string, event: WatchItemEvent): (RepoWatch & { target: string }) | undefined {
    const watch = this.#github?.repos.find((candidate) => candidate.repo === repo);
    if (watch === undefined || !watch.events.includes(githubEventName(event.kind, event.action))) {
      return undefined;
    }
    return { ...watch, target: watch.repo };
  }

  /** Titles and logins are people's text: the log keeps ids and names of events only. */
  #attributes(watch: RepoWatch, event: WatchItemEvent): Record<string, string | number> {
    return {
      repo: event.repo,
      number: event.number,
      event: githubEventName(event.kind, event.action),
      route: watch.route,
    };
  }

  /** The Approve button under a deterministic post, when the watch asks for one. */
  #approve(watch: RepoWatch, event: WatchItemEvent): WatchApprove | undefined {
    return watch.approveButton !== undefined && wantsApproveButton(watch, event)
      ? { repo: event.repo, pr: event.number, app: watch.approveButton.app }
      : undefined;
  }

  /**
   * Hands the events queued while no session was attached to the one that
   * attached (the router's; with a router of the app's, the app flushes it).
   */
  async flushQueue(): Promise<void> {
    await this.#router.flushQueue();
  }

  #schedule(): void {
    if (this.#stopped) {
      return;
    }
    clearTimeout(this.#timer);
    const due = Math.min(...[...this.#runs.values()].map((run) => run.nextAt));
    if (!Number.isFinite(due)) {
      return;
    }
    const at = Math.max(due, this.#pausedUntil);
    this.#timer = setTimeout(
      () => {
        this.pollDue()
          .catch((error: unknown) => {
            this.#deps.events.warn("watch.poll_failed", "a watch poll failed", {
              error: (error as Error).message,
            });
          })
          .finally(() => this.#schedule());
      },
      // Every poll sets the next at least an interval (1 min) ahead, so this never spins.
      Math.max(0, at - this.#now()),
    );
    this.#timer.unref?.();
  }

  /** The watches, one line each, with how each is doing (for status). */
  describe(): string[] {
    const github = this.#github;
    if (github === undefined) {
      return [];
    }
    const now = this.#now();
    const counts = this.#deps.store.queueCounts("github");
    const lines = github.repos.map((watch) => {
      const run = this.#runs.get(watch.repo);
      const delivered = this.#delivered.get(watch.repo);
      const polled = !isPolled(watch)
        ? delivered !== undefined
          ? `last delivery ${Math.max(0, Math.round((now - delivered) / 60_000))} min ago`
          : "no delivery yet"
        : run?.lastPolledAt !== undefined
          ? `last polled ${Math.max(0, Math.round((now - run.lastPolledAt) / 60_000))} min ago`
          : "not polled yet";
      const count = counts.get(watch.repo);
      const parts = [describeRepoWatch(watch, github.intervalMs), run?.note ?? polled];
      if (count !== undefined && count.queued > 0) {
        parts.push(`${count.queued} queued for the next session`);
      }
      if (count !== undefined && count.dropped > 0) {
        parts.push(`${count.dropped} dropped (queue full)`);
      }
      return parts.join("; ");
    });
    return lines;
  }
}
