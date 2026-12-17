import type {
  EventSource,
  ExtensionLog,
  ExtensionStorage,
  SourceEvent,
  SourceWatch,
} from "../../src/extension-sdk/index.js";
import {
  describeRepoWatch,
  type GithubWatchConfig,
  githubEventName,
  isPolled,
  type RepoWatch,
  type WatchItemEvent,
  watchesItems,
  watchesReleases,
  watchForEvent,
  watchTextFor,
} from "../../src/shared/watch.js";
import {
  GITHUB_API,
  type HttpGet,
  type PollOutcome,
  pollGithubReleases,
  pollGithubRepo,
  type ReleaseCursor,
  type ReleaseState,
  type RepoState,
  type WatchCursor,
  webhookEvent,
} from "./poll.js";

/**
 * GitHub's watch (`watch.github`): polls the watched repositories, takes the
 * webhook deliveries of those watched `source: webhook`, and emits their
 * issue, pull request and release events on the extension's `github` event source,
 * which the core routes like a tag routes a message.
 */

export interface GithubWatchDeps {
  config: () => GithubWatchConfig | undefined;
  storage: ExtensionStorage;
  /** Set once the source is registered (activate makes it after this). */
  source: () => EventSource | undefined;
  http: HttpGet;
  log: ExtensionLog;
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
/** Items kept per repository: the most recently updated ones; older ones are forgotten. */
export const MAX_WATCH_ITEMS = 5000;

interface RepoRun {
  nextAt: number;
  failures: number;
  /** The last outcome, for status. */
  note?: string;
  lastPolledAt?: number;
}

/** An item's state as kept: [state, updated at (ms)]. */
type KeptItems = Record<string, [string, number]>;

/** The event the source emits for a GitHub item event: its own fields go along as `data`. */
export function sourceEventOf(event: WatchItemEvent): SourceEvent {
  return {
    target: event.repo,
    at: event.at,
    summary:
      event.kind === "release"
        ? `release ${event.tag ?? event.title} published: ${event.title}`
        : `${event.kind === "pr" ? "pull request" : "issue"} #${event.number} ${event.action}: ${event.title}`,
    url: event.url,
    data: { ...event },
  };
}

/**
 * The GitHub item event a source event carries (undefined: not one). The core
 * hands a routed event back with its `url` beside `data`, not in it: it is put
 * back, so `{url}` fills in.
 */
export function itemOf(event: SourceEvent): WatchItemEvent | undefined {
  const data = event.data;
  return data !== undefined &&
    typeof data.repo === "string" &&
    typeof data.number === "number" &&
    (data.kind === "issue" || data.kind === "pr" || data.kind === "release") &&
    typeof data.action === "string"
    ? ({
        ...data,
        ...(typeof data.url !== "string" && { url: event.url ?? "" }),
        source: "github",
      } as WatchItemEvent)
    : undefined;
}

/** A repository's watch as the core routes it (for this event: a release has its own default text). */
export function sourceWatchOf(watch: RepoWatch, item?: WatchItemEvent): SourceWatch {
  return {
    route: watch.route,
    ...(watch.delegate !== undefined && { delegate: watch.delegate }),
    ...(watch.triage !== undefined && { triage: watch.triage }),
    ...(watch.session !== undefined && { session: watch.session }),
    ...(watch.role !== undefined && { role: watch.role }),
    ...(watch.chat !== undefined && { chat: watch.chat }),
    ...(watch.topic !== undefined && { topic: watch.topic }),
    text: item === undefined ? watch.text : watchTextFor(watch, item),
    ...(watch.format !== undefined && { format: watch.format }),
  };
}

export class GithubWatch {
  readonly #deps: GithubWatchDeps;
  readonly #now: () => number;
  readonly #runs = new Map<string, RepoRun>();
  readonly #delivered = new Map<string, number>();
  /** Repositories a delivery came for that no webhook watch takes, logged once each. */
  readonly #unwatched = new Set<string>();
  #timer: NodeJS.Timeout | undefined;
  #pausedUntil = 0;
  #running: Promise<void> | undefined;
  #stopped = false;

  constructor(deps: GithubWatchDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  get #github(): GithubWatchConfig | undefined {
    return this.#deps.config();
  }

  /** The watch of a repository, when it takes this event. */
  watchFor(repo: string, event: SourceEvent): RepoWatch | undefined {
    const item = itemOf(event);
    const watch = this.#github?.repos.find((candidate) => candidate.repo === repo);
    if (
      item === undefined ||
      watch === undefined ||
      !watch.events.includes(githubEventName(item.kind, item.action))
    ) {
      return undefined;
    }
    // An event with its own route (`events:` as a map) goes by it.
    return watchForEvent(watch, githubEventName(item.kind, item.action));
  }

  /** Starts polling, if anything is watched (webhook repositories wait for deliveries). */
  start(): void {
    const github = this.#github;
    if (github === undefined) {
      return;
    }
    this.#forgetOthers(github.repos.map((watch) => watch.repo));
    const first = this.#now() + (this.#deps.startDelayMs ?? 10_000);
    for (const watch of github.repos.filter(isPolled)) {
      this.#runs.set(watch.repo, { nextAt: first, failures: 0 });
    }
    this.#deps.log.info("watch.started", "watching GitHub repositories", {
      repos: github.repos.length,
      by_webhook: github.repos.filter((watch) => !isPolled(watch)).length,
      interval_ms: github.intervalMs,
    });
    this.#schedule();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /**
   * A verified GitHub webhook delivery (its X-GitHub-Event and parsed body):
   * routed when it is an issue, pull request or release event for a repository this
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
      // Once per repository at info, so a webhook on the wrong repository shows in the log.
      const first = !this.#unwatched.has(event.repo) && this.#unwatched.size < 100;
      if (first) {
        this.#unwatched.add(event.repo);
      }
      this.#deps.log[first ? "info" : "debug"](
        "watch.webhook_ignored",
        watch === undefined
          ? "a delivery for a repository no watch takes: ignored"
          : "a delivery for a polled repository: ignored (its polls report it)",
        { repo: event.repo },
      );
      return "ignored";
    }
    this.#delivered.set(watch.repo, this.#now());
    await this.#emit({ ...event, via: "webhook" });
    return "routed";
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

  /** A repository's cursor and item states, in the extension's storage. */
  repoState(repo: string): RepoState {
    const storage = this.#deps.storage;
    const items = (): KeptItems => (storage.get(`items:${repo}`) as KeptItems | undefined) ?? {};
    return {
      cursor: () => storage.get(`cursor:${repo}`) as WatchCursor | undefined,
      setCursor: (cursor) => storage.set(`cursor:${repo}`, cursor),
      states: (wanted) => {
        const kept = items();
        const states = new Map<string, string>();
        for (const item of wanted) {
          const entry = kept[item];
          if (entry !== undefined) {
            states.set(item, entry[0]);
          }
        }
        return states;
      },
      setStates: (changed) => {
        if (changed.length === 0) {
          return;
        }
        const kept = items();
        for (const { item, state, updatedAt } of changed) {
          kept[item] = [state, updatedAt];
        }
        const newest = Object.entries(kept)
          .sort((a, b) => b[1][1] - a[1][1])
          .slice(0, MAX_WATCH_ITEMS);
        storage.set(`items:${repo}`, Object.fromEntries(newest));
      },
    };
  }

  /** A repository's release cursor, in the extension's storage. */
  releaseState(repo: string): ReleaseState {
    const storage = this.#deps.storage;
    return {
      cursor: () => storage.get(`releases:${repo}`) as ReleaseCursor | undefined,
      setCursor: (cursor) => storage.set(`releases:${repo}`, cursor),
    };
  }

  /** Forgets the cursors, items and releases of repositories no longer watched. */
  #forgetOthers(repos: readonly string[]): void {
    const keep = new Set(repos);
    const storage = this.#deps.storage;
    for (const prefix of ["cursor:", "items:", "releases:"]) {
      for (const key of storage.keys(prefix)) {
        if (!keep.has(key.slice(prefix.length))) {
          storage.delete(key);
        }
      }
    }
  }

  /**
   * Polls a repository: its issues and pull requests, then its releases, each
   * when the watch routes them. A refusal stops the rest until the next poll.
   */
  async #pollRepo(watch: RepoWatch, intervalMs: number, run: RepoRun): Promise<void> {
    const repo = watch.repo;
    const api = this.#deps.api ?? GITHUB_API;
    const polls: { what: string; poll: () => Promise<PollOutcome> }[] = [];
    if (watchesItems(watch)) {
      polls.push({
        what: "a repository",
        poll: () => pollGithubRepo(repo, this.repoState(repo), this.#deps.http, this.#now(), api),
      });
    }
    if (watchesReleases(watch)) {
      polls.push({
        what: "a repository's releases",
        poll: () =>
          pollGithubReleases(repo, this.releaseState(repo), this.#deps.http, this.#now(), api),
      });
    }
    for (const { what, poll } of polls) {
      if (!(await this.#settle(repo, what, await poll(), intervalMs, run))) {
        return;
      }
    }
  }

  /** Acts on one poll's outcome; false when it failed (and the next try is set). */
  async #settle(
    repo: string,
    what: string,
    outcome: PollOutcome,
    intervalMs: number,
    run: RepoRun,
  ): Promise<boolean> {
    const now = this.#now();
    const log = this.#deps.log;
    switch (outcome.kind) {
      case "ok": {
        run.failures = 0;
        run.lastPolledAt = now;
        run.nextAt = now + intervalMs;
        delete run.note;
        if (outcome.baseline === true) {
          log.info("watch.baseline", `first look at ${what}: earlier changes are not news`, {
            repo,
          });
        }
        for (const event of outcome.events) {
          await this.#emit({ ...event, via: "poll" });
        }
        return true;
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
        return false;
      case "not-found":
        run.failures += 1;
        run.nextAt = now + Math.max(intervalMs, NOT_FOUND_RETRY_MS);
        run.note = "not found (only public repositories can be watched without a token)";
        log.warn("watch.not_found", "a watched repository is missing or private", { repo });
        return false;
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
        return false;
      }
    }
  }

  async #emit(event: WatchItemEvent): Promise<void> {
    await this.#deps.source()?.emit(sourceEventOf(event));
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
            this.#deps.log.warn("watch.poll_failed", "a watch poll failed", {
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
    return github.repos.map((watch) => {
      const run = this.#runs.get(watch.repo);
      const delivered = this.#delivered.get(watch.repo);
      const polled = !isPolled(watch)
        ? delivered !== undefined
          ? `last delivery ${Math.max(0, Math.round((now - delivered) / 60_000))} min ago`
          : "no delivery yet"
        : run?.lastPolledAt !== undefined
          ? `last polled ${Math.max(0, Math.round((now - run.lastPolledAt) / 60_000))} min ago`
          : "not polled yet";
      const count = this.#deps.source()?.queue(watch.repo);
      const parts = [describeRepoWatch(watch, github.intervalMs), run?.note ?? polled];
      if (count !== undefined && count.queued > 0) {
        parts.push(`${count.queued} queued for the next session`);
      }
      if (count !== undefined && count.dropped > 0) {
        parts.push(`${count.dropped} dropped (queue full)`);
      }
      return parts.join("; ");
    });
  }
}
