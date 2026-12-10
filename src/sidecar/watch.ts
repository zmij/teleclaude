import type { Formatted } from "../shared/format.js";
import type { Logger } from "../shared/telemetry/logger.js";
import {
  describeRepoWatch,
  type GithubWatchConfig,
  githubEventName,
  type RepoWatch,
  type WatchConfig,
  type WatchItemEvent,
  type WatchSessionEvent,
  watchValues,
} from "../shared/watch.js";
import { renderTemplate } from "../shared/welcome.js";
import { GITHUB_API, type HttpGet, pollGithubRepo } from "./watch-github.js";
import type { WatchStore } from "./watch-store.js";

/**
 * Watches (`watch:`): the sidecar polls sources outside Telegram and routes
 * what happens there like a tag routes a message: to the main session
 * (`agent`), a helper (`delegate`, `triage`), or a templated post
 * (`deterministic`). The one source so far is GitHub, polled anonymously.
 */

export interface WatchDeps {
  config: () => WatchConfig | undefined;
  store: WatchStore;
  http: HttpGet;
  events: Logger;
  /** Hands an event to the attached session; false when none is attached. */
  toSession: (event: WatchSessionEvent) => boolean;
  /** Posts a deterministic watch's text. */
  post: (chatId: number, threadId: number | undefined, text: Formatted) => Promise<void>;
  now?: () => number;
  /** The GitHub API's base URL (tests point it elsewhere; nothing reaches GitHub there). */
  api?: string;
  /** The first poll this long after start (default 10 s). */
  startDelayMs?: number;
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
  /** Events no session was attached to take. */
  #missed = 0;

  constructor(deps: WatchDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  get #github(): GithubWatchConfig | undefined {
    return this.#deps.config()?.github;
  }

  /** Starts polling, if anything is watched. */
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
    for (const watch of github.repos) {
      this.#runs.set(watch.repo, { nextAt: first, failures: 0 });
    }
    this.#deps.events.info("watch.started", "watching GitHub repositories", {
      repos: github.repos.length,
      interval_ms: github.intervalMs,
    });
    this.#schedule();
  }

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
    for (const watch of github.repos) {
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
    const name = githubEventName(event.kind, event.action);
    if (!watch.events.includes(name)) {
      return;
    }
    const log = this.#deps.events;
    // Titles and logins are people's text: the log keeps ids and names of events only.
    const attributes = { repo: event.repo, number: event.number, event: name, route: watch.route };
    if (watch.route === "deterministic") {
      if (watch.chat === undefined) {
        return;
      }
      const text = renderTemplate(watch.text, watch.format, watchValues(event));
      try {
        await this.#deps.post(watch.chat, watch.topic, text);
        log.info("watch.posted", "posted a watch event", attributes);
      } catch (error) {
        log.warn("watch.post_failed", "posting a watch event failed", {
          ...attributes,
          error: (error as Error).message,
        });
      }
      return;
    }
    const definition = watch.route === "agent" ? undefined : watch[watch.route];
    const delivered = this.#deps.toSession({
      type: "watch-event",
      watch: {
        source: "github",
        target: watch.repo,
        route: watch.route,
        ...(definition !== undefined && { instructions: definition.instructions }),
        ...(definition?.model !== undefined && { model: definition.model }),
        ...(watch.chat !== undefined && { chatId: watch.chat }),
        ...(watch.topic !== undefined && { threadId: watch.topic }),
      },
      event,
    });
    if (delivered) {
      log.info("watch.delivered", "handed a watch event to the session", attributes);
    } else {
      this.#missed += 1;
      log.info("watch.missed", "no session attached to take a watch event", attributes);
    }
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
    const lines = github.repos.map((watch) => {
      const run = this.#runs.get(watch.repo);
      const polled =
        run?.lastPolledAt !== undefined
          ? `last polled ${Math.max(0, Math.round((now - run.lastPolledAt) / 60_000))} min ago`
          : "not polled yet";
      return `${describeRepoWatch(watch, github.intervalMs)}; ${run?.note ?? polled}`;
    });
    if (this.#missed > 0) {
      lines.push(`${this.#missed} event(s) came while no session was attached (not kept)`);
    }
    return lines;
  }
}
