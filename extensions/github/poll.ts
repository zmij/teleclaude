import type { WatchItemEvent } from "../../src/shared/watch.js";

/** What a repository's poll last saw, so a restart neither floods old events nor misses any. */
export interface WatchCursor {
  /** GitHub's own cursor: an updated_at time. */
  since?: string;
  /** The last request, and its ETag for a conditional repeat. */
  url?: string;
  etag?: string;
  /** ms since epoch: the first look; older items are not news. */
  baselineAt: number;
  /** The last successful poll. */
  polledAt?: number;
}

/**
 * The GitHub watch source: polls a public repository's issues and pull
 * requests anonymously, one request per poll, and turns what changed into
 * events (opened, closed, reopened, merged).
 *
 * `GET /repos/{owner}/{name}/issues?state=all&sort=updated&direction=asc&since=…`
 * covers pull requests too (their `pull_request` field, with `merged_at`). The
 * cursor is the latest `updated_at` seen; a repeat of the same request sends
 * its ETag, so an unchanged repository answers 304. Every response is
 * external input, validated field by field; titles, logins and labels are
 * data written by people on GitHub.
 */

export const GITHUB_API = "https://api.github.com";

/** A response, as far as polling needs it. */
export interface HttpResponse {
  status: number;
  header(name: string): string | undefined;
  json(): Promise<unknown>;
}

/** An HTTP GET; tests fake it, so they never reach GitHub. */
export type HttpGet = (url: string, headers: Record<string, string>) => Promise<HttpResponse>;

/** How long one request may take. */
export const HTTP_TIMEOUT_MS = 30_000;

/** HTTP GET with the platform's fetch, with a timeout. */
export function fetchGet(timeoutMs = HTTP_TIMEOUT_MS): HttpGet {
  return async (url, headers) => {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    return {
      status: response.status,
      header: (name) => response.headers.get(name) ?? undefined,
      json: () => response.json() as Promise<unknown>,
    };
  };
}

/** What GitHub returns per issue, checked; anything else in the response is ignored. */
interface GithubItem {
  number: number;
  title: string;
  author?: string;
  state: "open" | "closed" | "merged";
  stateReason?: string;
  kind: "issue" | "pr";
  labels: string[];
  url: string;
  createdAt: number;
  updatedAt: number;
  /** The raw updated_at, for the cursor. */
  updated: string;
  closedAt?: number;
  mergedAt?: number;
  /** A pull request still marked as a draft. */
  draft?: boolean;
}

const MAX_TITLE = 300;

function isoTime(value: unknown): number | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** One entry of the issues list, or undefined when it doesn't look like one. */
export function parseGithubItem(value: unknown): GithubItem | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const number = raw.number;
  const createdAt = isoTime(raw.created_at);
  const updatedAt = isoTime(raw.updated_at);
  if (
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number <= 0 ||
    createdAt === undefined ||
    updatedAt === undefined ||
    (raw.state !== "open" && raw.state !== "closed") ||
    typeof raw.html_url !== "string" ||
    !raw.html_url.startsWith("https://github.com/")
  ) {
    return undefined;
  }
  const pull =
    raw.pull_request !== null && typeof raw.pull_request === "object"
      ? (raw.pull_request as Record<string, unknown>)
      : undefined;
  const mergedAt = pull !== undefined ? isoTime(pull.merged_at) : undefined;
  const user =
    raw.user !== null && typeof raw.user === "object"
      ? (raw.user as Record<string, unknown>)
      : undefined;
  const labels = Array.isArray(raw.labels)
    ? raw.labels
        .map((label) =>
          label !== null && typeof label === "object"
            ? (label as Record<string, unknown>).name
            : label,
        )
        .filter((name): name is string => typeof name === "string")
        .slice(0, 20)
    : [];
  const closedAt = isoTime(raw.closed_at);
  const state = raw.state === "open" ? "open" : mergedAt !== undefined ? "merged" : "closed";
  return {
    number,
    title: typeof raw.title === "string" ? raw.title.slice(0, MAX_TITLE) : "",
    ...(typeof user?.login === "string" && { author: user.login }),
    state,
    ...(typeof raw.state_reason === "string" && { stateReason: raw.state_reason }),
    kind: pull !== undefined ? "pr" : "issue",
    labels,
    url: raw.html_url,
    createdAt,
    updatedAt,
    updated: raw.updated_at as string,
    ...(closedAt !== undefined && { closedAt }),
    ...(mergedAt !== undefined && { mergedAt }),
    ...(pull !== undefined && raw.draft === true && { draft: true }),
  };
}

/**
 * The state the store keeps per item: its state, except that an open draft
 * pull request is `draft`, so marking it ready for review is a change.
 */
export function stateKey(item: Pick<GithubItem, "state" | "draft">): string {
  return item.state === "open" && item.draft === true ? "draft" : item.state;
}

/** The state of the repository, as the store keeps it. */
export interface RepoState {
  cursor(): WatchCursor | undefined;
  setCursor(cursor: WatchCursor): void;
  states(items: readonly string[]): Map<string, string>;
  setStates(items: readonly { item: string; state: string; updatedAt: number }[]): void;
}

export type PollOutcome =
  /** Polled: what happened since the last poll (none on the first look or a 304). */
  | { kind: "ok"; events: WatchItemEvent[]; baseline?: boolean; notModified?: boolean }
  /** GitHub refused for the rate limit: try again no earlier than `retryAt`. */
  | { kind: "limited"; retryAt: number }
  /** The repository is missing or private (anonymous polls see public ones only). */
  | { kind: "not-found" }
  | { kind: "error"; message: string };

export const HEADERS = {
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  // GitHub refuses requests without a User-Agent; a generic one, nothing about the user.
  "user-agent": "teleclaude",
};

/**
 * Polls one repository once. The first poll (no cursor) only looks: it
 * records the states of the most recently updated items and starts the
 * cursor at GitHub's clock, so nothing that happened before is news.
 */
export async function pollGithubRepo(
  repo: string,
  state: RepoState,
  http: HttpGet,
  now: number,
  api = GITHUB_API,
): Promise<PollOutcome> {
  const cursor = state.cursor();
  const base = `${api}/repos/${repo}/issues?state=all&sort=updated&per_page=100`;
  const url =
    cursor?.since === undefined
      ? `${base}&direction=desc`
      : `${base}&direction=asc&since=${encodeURIComponent(cursor.since)}`;
  const answer = await getList(
    http,
    url,
    cursor?.url === url ? cursor.etag : undefined,
    now,
    "issues",
  );
  if (answer.kind === "not-modified") {
    if (cursor !== undefined) {
      state.setCursor({ ...cursor, polledAt: now });
    }
    return { kind: "ok", events: [], notModified: true };
  }
  if (answer.kind !== "list") {
    return answer;
  }
  const items = answer.body.map(parseGithubItem).filter((item) => item !== undefined);
  const etag = answer.etag;
  if (cursor?.since === undefined) {
    // The first look: GitHub's clock (its Date header) starts the cursor.
    const serverNow = answer.serverNow;
    const since = new Date(serverNow).toISOString().replace(/\.\d{3}Z$/, "Z");
    state.setStates(
      items.map((item) => ({
        item: String(item.number),
        state: stateKey(item),
        updatedAt: item.updatedAt,
      })),
    );
    state.setCursor({ since, baselineAt: cursor?.baselineAt ?? serverNow, polledAt: now });
    return { kind: "ok", events: [], baseline: true };
  }
  const previous = state.states(items.map((item) => String(item.number)));
  const sinceMs = isoTime(cursor.since) ?? cursor.baselineAt;
  const events: WatchItemEvent[] = [];
  let latest = cursor.since;
  let latestMs = sinceMs;
  for (const item of items) {
    events.push(
      ...changesOf(repo, item, previous.get(String(item.number)), cursor.baselineAt, sinceMs),
    );
    if (item.updatedAt > latestMs) {
      latestMs = item.updatedAt;
      latest = item.updated;
    }
  }
  state.setStates(
    items.map((item) => ({
      item: String(item.number),
      state: stateKey(item),
      updatedAt: item.updatedAt,
    })),
  );
  state.setCursor({
    since: latest,
    // The ETag answers this URL; the next poll asks again with the same cursor only when nothing moved.
    ...(etag !== undefined && latest === cursor.since && { url, etag }),
    baselineAt: cursor.baselineAt,
    polledAt: now,
  });
  return { kind: "ok", events };
}

/** A list GitHub answered, or why it didn't. */
export type ListAnswer =
  | { kind: "list"; body: unknown[]; etag?: string; serverNow: number }
  | { kind: "not-modified" }
  | Exclude<PollOutcome, { kind: "ok" }>;

/**
 * One anonymous GET of a list (issues, releases), conditional on `etag` when
 * given: a 304 is `not-modified`; refusals for the rate limit, missing
 * repositories and failures come back as a poll's outcome. `serverNow` is
 * GitHub's clock (its Date header), or `now` without one.
 */
export async function getList(
  http: HttpGet,
  url: string,
  etag: string | undefined,
  now: number,
  what: string,
): Promise<ListAnswer> {
  const headers: Record<string, string> = { ...HEADERS };
  if (etag !== undefined) {
    headers["if-none-match"] = etag;
  }
  let response: HttpResponse;
  try {
    response = await http(url, headers);
  } catch (error) {
    return { kind: "error", message: (error as Error).message };
  }
  if (response.status === 304 && etag !== undefined) {
    return { kind: "not-modified" };
  }
  if (response.status === 403 || response.status === 429) {
    const limited = retryAt(response, now);
    if (limited !== undefined) {
      return { kind: "limited", retryAt: limited };
    }
    return { kind: "error", message: `GitHub answered ${response.status}` };
  }
  if (response.status === 404 || response.status === 410 || response.status === 451) {
    return { kind: "not-found" };
  }
  if (response.status !== 200) {
    return { kind: "error", message: `GitHub answered ${response.status}` };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    return {
      kind: "error",
      message: `GitHub sent an unreadable answer: ${(error as Error).message}`,
    };
  }
  if (!Array.isArray(body)) {
    return { kind: "error", message: `GitHub sent something other than a list of ${what}` };
  }
  const date = Date.parse(response.header("date") ?? "");
  const responseEtag = response.header("etag");
  return {
    kind: "list",
    body,
    ...(responseEtag !== undefined && { etag: responseEtag }),
    serverNow: Number.isFinite(date) ? date : now,
  };
}

/**
 * What changed for one item. An item seen before changed when its state did
 * (a draft pull request marked ready is `ready`; one turned back into a draft
 * is not news). An item never seen: opened when created after the first look
 * (and closed or merged too when it already is); an older one closed since the
 * last poll counts as closed; an older open one is not news (it was only
 * updated).
 */
export function changesOf(
  repo: string,
  item: GithubItem,
  before: string | undefined,
  baselineAt: number,
  sinceMs: number,
): WatchItemEvent[] {
  const event = (action: WatchItemEvent["action"], at: number): WatchItemEvent => ({
    source: "github",
    repo,
    kind: item.kind,
    action,
    number: item.number,
    title: item.title,
    ...(item.author !== undefined && { author: item.author }),
    state: item.state,
    ...(item.state === "closed" &&
      item.stateReason !== undefined && { stateReason: item.stateReason }),
    ...(item.draft === true && { draft: true }),
    labels: item.labels,
    url: item.url,
    at,
  });
  const ended = (): WatchItemEvent =>
    item.state === "merged"
      ? event("merged", item.mergedAt ?? item.updatedAt)
      : event("closed", item.closedAt ?? item.updatedAt);
  if (before === undefined) {
    if (item.createdAt >= baselineAt) {
      return item.state === "open"
        ? [event("opened", item.createdAt)]
        : [event("opened", item.createdAt), ended()];
    }
    const endedAt = item.mergedAt ?? item.closedAt;
    return item.state !== "open" && endedAt !== undefined && endedAt >= sinceMs ? [ended()] : [];
  }
  const now = stateKey(item);
  if (before === now) {
    return [];
  }
  if (item.state === "open") {
    if (before === "draft") {
      return [event("ready", item.updatedAt)];
    }
    // Turned back into a draft: not news. Anything else was closed or merged before.
    return before === "open" ? [] : [event("reopened", item.updatedAt)];
  }
  return [ended()];
}

/**
 * When a refused request may be tried again: `Retry-After` (seconds), else the
 * rate limit's reset (`X-RateLimit-Reset`, epoch seconds) when none are left;
 * undefined when the refusal is not about the rate limit.
 */
export function retryAt(response: HttpResponse, now: number): number | undefined {
  const after = Number(response.header("retry-after"));
  if (Number.isFinite(after) && after > 0) {
    return now + after * 1000;
  }
  if (response.header("x-ratelimit-remaining") === "0") {
    const reset = Number(response.header("x-ratelimit-reset"));
    // A second past the reset, so the window has surely rolled over.
    return Number.isFinite(reset) && reset > 0
      ? Math.max(now, reset * 1000 + 1000)
      : now + 3_600_000;
  }
  return undefined;
}

/** The GitHub webhook events a watch takes; everything else is ignored. */
export const GITHUB_WEBHOOK_EVENTS: readonly string[] = ["issues", "pull_request", "release"];

const WEBHOOK_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * A webhook delivery (`X-GitHub-Event` and its JSON body) as a watch event,
 * or undefined when it isn't one a watch routes: issues and pull requests
 * opened, closed (merged, for a pull request that was) and reopened, and pull
 * requests marked ready for review. The
 * body is external input, checked field by field like a poll's answer.
 */
export function webhookEvent(name: string, payload: unknown): WatchItemEvent | undefined {
  if (payload === null || typeof payload !== "object") {
    return undefined;
  }
  const body = payload as Record<string, unknown>;
  if (name === "release") {
    return releaseWebhookEvent(body);
  }
  const action =
    name === "pull_request" && body.action === "ready_for_review" ? "ready" : body.action;
  if (action !== "opened" && action !== "closed" && action !== "reopened" && action !== "ready") {
    return undefined;
  }
  const fullName = webhookRepo(body);
  if (fullName === undefined) {
    return undefined;
  }
  let raw: unknown;
  if (name === "issues") {
    const issue = body.issue;
    // Issue events never come for pull requests; one claiming to is not trusted.
    if (issue === null || typeof issue !== "object" || "pull_request" in issue) {
      return undefined;
    }
    raw = issue;
  } else if (name === "pull_request") {
    const pull = body.pull_request;
    if (pull === null || typeof pull !== "object") {
      return undefined;
    }
    const merged = (pull as Record<string, unknown>).merged_at;
    // A pull request's own object has no pull_request field: give it the one the issues list has.
    raw = { ...pull, pull_request: { merged_at: merged ?? null } };
  } else {
    return undefined;
  }
  const item = parseGithubItem(raw);
  if (item === undefined) {
    return undefined;
  }
  const happened: WatchItemEvent["action"] =
    action === "closed" && item.state === "merged" ? "merged" : action;
  const at =
    happened === "opened"
      ? item.createdAt
      : happened === "merged"
        ? (item.mergedAt ?? item.updatedAt)
        : happened === "closed"
          ? (item.closedAt ?? item.updatedAt)
          : item.updatedAt;
  return {
    source: "github",
    repo: fullName.toLowerCase(),
    kind: item.kind,
    action: happened,
    number: item.number,
    title: item.title,
    ...(item.author !== undefined && { author: item.author }),
    state: item.state,
    ...(item.state === "closed" &&
      item.stateReason !== undefined && { stateReason: item.stateReason }),
    ...(item.draft === true && { draft: true }),
    labels: item.labels,
    url: item.url,
    at,
  };
}

/** The repository a delivery names (owner/name as GitHub spells it), when it looks like one. */
function webhookRepo(body: Record<string, unknown>): string | undefined {
  const repository =
    body.repository !== null && typeof body.repository === "object"
      ? (body.repository as Record<string, unknown>)
      : undefined;
  const fullName = repository?.full_name;
  return typeof fullName === "string" && WEBHOOK_REPO.test(fullName) ? fullName : undefined;
}

/** A `release` delivery: only `published` (a release or a pre-release made public) is an event. */
function releaseWebhookEvent(body: Record<string, unknown>): WatchItemEvent | undefined {
  if (body.action !== "published") {
    return undefined;
  }
  const fullName = webhookRepo(body);
  const release = parseGithubRelease(body.release);
  if (
    fullName === undefined ||
    release === undefined ||
    release.draft ||
    release.publishedAt === undefined
  ) {
    return undefined;
  }
  return releaseEvent(fullName.toLowerCase(), release, release.publishedAt);
}

/** A release as GitHub lists it, checked; anything else in the answer is ignored. */
export interface GithubRelease {
  id: number;
  tag: string;
  /** Its name, or its tag when it has none. */
  name: string;
  notes: string;
  author?: string;
  url: string;
  draft: boolean;
  prerelease: boolean;
  /** When it was published (drafts have no such time). */
  publishedAt?: number;
}

/** Release notes kept per event: GitHub allows 125,000 characters; a post needs far fewer. */
export const MAX_RELEASE_NOTES = 20_000;

/** One entry of the releases list (or a delivery's `release`), or undefined when it doesn't look like one. */
export function parseGithubRelease(value: unknown): GithubRelease | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const id = raw.id;
  if (
    typeof id !== "number" ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof raw.tag_name !== "string" ||
    raw.tag_name === "" ||
    typeof raw.html_url !== "string" ||
    !raw.html_url.startsWith("https://github.com/")
  ) {
    return undefined;
  }
  const tag = raw.tag_name.slice(0, MAX_TITLE);
  const author =
    raw.author !== null && typeof raw.author === "object"
      ? (raw.author as Record<string, unknown>).login
      : undefined;
  const publishedAt = isoTime(raw.published_at);
  return {
    id,
    tag,
    name: typeof raw.name === "string" && raw.name !== "" ? raw.name.slice(0, MAX_TITLE) : tag,
    notes: typeof raw.body === "string" ? raw.body.slice(0, MAX_RELEASE_NOTES) : "",
    ...(typeof author === "string" && { author }),
    url: raw.html_url,
    draft: raw.draft === true,
    prerelease: raw.prerelease === true,
    ...(publishedAt !== undefined && { publishedAt }),
  };
}

/** A release published, as a watch event. */
export function releaseEvent(repo: string, release: GithubRelease, at: number): WatchItemEvent {
  return {
    source: "github",
    repo,
    kind: "release",
    action: "published",
    number: release.id,
    title: release.name,
    ...(release.author !== undefined && { author: release.author }),
    state: "published",
    labels: release.prerelease ? ["pre-release"] : [],
    url: release.url,
    tag: release.tag,
    notes: release.notes,
    ...(release.prerelease && { prerelease: true }),
    at,
  };
}

/** What a repository's release polls last saw. */
export interface ReleaseCursor {
  /** ms since epoch: the first look; releases published before it are not news. */
  baselineAt: number;
  /** Ids of the releases seen, newest first (published ones only, so a draft made public is news). */
  seen: number[];
  /** The last answer's ETag, for a conditional repeat. */
  etag?: string;
  polledAt?: number;
}

/** The releases' state, as the store keeps it. */
export interface ReleaseState {
  cursor(): ReleaseCursor | undefined;
  setCursor(cursor: ReleaseCursor): void;
}

/** Release ids remembered per repository. */
export const MAX_SEEN_RELEASES = 200;

/**
 * Polls one repository's releases once: one request,
 * `GET /repos/{owner}/{name}/releases?per_page=30`, conditional on the last
 * ETag. The first look only records what is there; later, a published
 * release not seen before (and published after the first look) is an event,
 * the oldest first. Notes, names and logins are data written by people.
 */
export async function pollGithubReleases(
  repo: string,
  state: ReleaseState,
  http: HttpGet,
  now: number,
  api = GITHUB_API,
): Promise<PollOutcome> {
  const cursor = state.cursor();
  const url = `${api}/repos/${repo}/releases?per_page=30`;
  const answer = await getList(http, url, cursor?.etag, now, "releases");
  if (answer.kind === "not-modified") {
    if (cursor !== undefined) {
      state.setCursor({ ...cursor, polledAt: now });
    }
    return { kind: "ok", events: [], notModified: true };
  }
  if (answer.kind !== "list") {
    return answer;
  }
  const published = answer.body
    .map(parseGithubRelease)
    .filter((release) => release !== undefined && !release.draft) as GithubRelease[];
  const ids = published.map((release) => release.id);
  if (cursor === undefined) {
    state.setCursor({
      baselineAt: answer.serverNow,
      seen: ids.slice(0, MAX_SEEN_RELEASES),
      ...(answer.etag !== undefined && { etag: answer.etag }),
      polledAt: now,
    });
    return { kind: "ok", events: [], baseline: true };
  }
  const seen = new Set(cursor.seen);
  const events = published
    .filter(
      (release) =>
        !seen.has(release.id) && (release.publishedAt ?? cursor.baselineAt) >= cursor.baselineAt,
    )
    .map((release) => releaseEvent(repo, release, release.publishedAt ?? answer.serverNow))
    .sort((a, b) => a.at - b.at);
  state.setCursor({
    baselineAt: cursor.baselineAt,
    seen: [...new Set([...ids, ...cursor.seen])].slice(0, MAX_SEEN_RELEASES),
    ...(answer.etag !== undefined && { etag: answer.etag }),
    polledAt: now,
  });
  return { kind: "ok", events };
}
