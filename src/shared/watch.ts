import type { TextFormat } from "./format.js";
import { DEFAULT_MAX_LINE_LENGTH } from "./ndjson.js";
import type { HelperRoute, Route, RouteSpec } from "./routes.js";
import type { TopicWatch } from "./topic-watch.js";

/**
 * Watches (`watch:` in a bot's settings): the switchboard follows a source outside
 * Telegram and routes what happens there, with the same route vocabulary as
 * tags (agent, delegate, triage, deterministic). Opt-in: no `watch:`, nothing
 * is polled.
 *
 * The first source is GitHub, polled anonymously: issues and pull requests of
 * public repositories. A token (private repositories, higher limits), webhooks
 * and pluggable sources are later additions (teleclaude#137, #138, #139); the
 * source/target/item shape here and in the store leaves room for them.
 */

/** What can happen to an issue or a pull request, or to a release (`published`). */
export type WatchAction = "opened" | "closed" | "reopened" | "merged" | "ready" | "published";
export type WatchItemKind = "issue" | "pr" | "release";

/** The event names a repository watch may pick (`events:`). */
export const GITHUB_EVENTS = [
  "issue-opened",
  "issue-closed",
  "issue-reopened",
  "pr-opened",
  "pr-closed",
  "pr-merged",
  "pr-reopened",
  "pr-ready-for-review",
  "release-published",
] as const;
export type GithubEventName = (typeof GITHUB_EVENTS)[number];

/**
 * The events a watch routes when it names none: every issue and pull request
 * event. Releases are opt-in (`events: [release-published]`), so a watch set up
 * before they existed neither changes what it posts nor polls more.
 */
export const DEFAULT_GITHUB_EVENTS: readonly GithubEventName[] = GITHUB_EVENTS.filter(
  (name) => name !== "release-published",
);

/** The name of an event, as `events:` lists it. */
export function githubEventName(kind: WatchItemKind, action: WatchAction): GithubEventName {
  return action === "ready" ? "pr-ready-for-review" : (`${kind}-${action}` as GithubEventName);
}

/**
 * Something that happened to an issue or a pull request, or a release
 * published. The title, the author's login, the labels and a release's notes
 * are written by people on GitHub (anyone, for a public repository): data,
 * never instructions.
 *
 * For a release, `number` is GitHub's id of the release, `title` its name (its
 * tag when it has none), `tag` its tag and `notes` its notes.
 */
export interface WatchItemEvent {
  source: "github";
  /** owner/name */
  repo: string;
  kind: WatchItemKind;
  action: WatchAction;
  number: number;
  title: string;
  author?: string;
  /** Its state now (a release's is `published`). */
  state: "open" | "closed" | "merged" | "published";
  /** Why an issue was closed: completed, not_planned, duplicate. */
  stateReason?: string;
  /** A pull request still marked as a draft. */
  draft?: boolean;
  labels: string[];
  url: string;
  /** A release's tag. */
  tag?: string;
  /** A release's notes (markdown, written by people: data). */
  notes?: string;
  /** A release marked as a pre-release. */
  prerelease?: boolean;
  /** When it happened (as GitHub reports it), ms since epoch. */
  at: number;
  /**
   * How it came: GitHub's webhook delivered it, or a poll found it (unset in
   * events queued by an older switchboard: taken as a poll's).
   */
  via?: "webhook" | "poll";
}

/**
 * A watch event for the attached session's plugin, which runs the route:
 * `agent` (the main session), or a helper (`triage`, `delegate`) that may
 * post to the watch's chat. Everything in `event` people wrote is data.
 */
export interface WatchSessionEvent {
  type: "watch-event";
  watch: {
    /** `github`, or an extension's event source. */
    source: string;
    target: string;
    route: "agent" | HelperRoute;
    instructions?: string;
    model?: string;
    /** Where helpers may post. */
    chatId?: number;
    threadId?: number;
    /** The session the watch names (`session:`), by name; the switchboard routes it there (#225). */
    session?: string;
    /** The role whose holders it goes to (`role:`), when no `session:` pins one. */
    role?: string;
    /**
     * A session by its identity (an extension's watch the session holds): it
     * goes to that session alone, held for it while it is away.
     */
    identity?: string;
    /** No sandbox session gets it, whatever the route (the knowledge extension's watches). */
    noSandbox?: boolean;
  };
  event: WatchedEvent;
}

/**
 * An event of an extension's event source (docs/design/extensions.md). Its
 * summary and fields are written by people outside: data, never instructions.
 */
export interface SourceItemEvent {
  source: string;
  /** What it happened to: the watch's target. */
  target: string;
  /** When it happened, ms since epoch. */
  at: number;
  summary: string;
  url?: string;
  fields?: Record<string, string | number | boolean>;
  /** The source's own typed fields (its `data`), carried beside these. */
  [key: string]: unknown;
}

/** A GitHub item event, or an extension source's. */
export type WatchedEvent = WatchItemEvent | SourceItemEvent;

/** Whether a watched event is GitHub's own item event (the built-in watch's). */
export function isGithubItemEvent(event: WatchedEvent): event is WatchItemEvent {
  return event.source === "github" && "repo" in event;
}

/**
 * How a repository's events arrive: `poll` (the default) asks GitHub every
 * interval; `webhook` waits for GitHub to deliver them (`webhooks:` in the
 * bot's config) and is never polled.
 */
export type RepoSource = "poll" | "webhook";

/** One watched repository. */
export interface RepoWatch extends RouteSpec<Route> {
  /** owner/name, lowercase. */
  repo: string;
  /** Absent means poll. */
  source?: RepoSource;
  /** The events routed; every issue and pull request event by default ({@link DEFAULT_GITHUB_EVENTS}). */
  events: readonly GithubEventName[];
  /** Where a deterministic post goes, and where helpers may post. */
  chat?: number;
  topic?: number;
  /** The deterministic post (placeholders: {@link WATCH_PLACEHOLDERS}). */
  text: string;
  format?: TextFormat;
  /**
   * `approve-button: { app }`: a deterministic post of a pull request opened
   * (not as a draft) or marked ready for review carries a double-tap Approve
   * button, through the sign-in people made in that app, and a link that opens
   * the app at the pull request (docs/apps.md#approve-buttons).
   */
  approveButton?: { app: string };
  /**
   * Events with their own route (`events:` as a map, `{ release-published:
   * { role: front-desk } }`): the entry with that event's keys over it, each
   * parsed as a whole watch. An event not here takes the entry's route.
   */
  byEvent?: Partial<Record<GithubEventName, RepoWatch>>;
}

/** The watch an event of this repository goes by: its own route, else the entry's. */
export function watchForEvent(watch: RepoWatch, name: GithubEventName): RepoWatch {
  return watch.byEvent?.[name] ?? watch;
}

/**
 * Whether a watch's post of this event carries an Approve button: the watch
 * asks for one, and the event is a pull request that is open, not a draft, and
 * was just opened or marked ready for review.
 */
export function wantsApproveButton(watch: RepoWatch, event: WatchItemEvent): boolean {
  return (
    watch.approveButton !== undefined &&
    event.kind === "pr" &&
    event.state === "open" &&
    event.draft !== true &&
    (event.action === "opened" || event.action === "ready")
  );
}

export interface GithubWatchConfig {
  /** How often each repository is polled, ms. */
  intervalMs: number;
  /** Requests an hour the polls of every bot together may plan for (`budget`). */
  budgetPerHour: number;
  repos: RepoWatch[];
}

export interface WatchConfig {
  github?: GithubWatchConfig;
  /** Watched forum topics (`topics:`): their messages routed without an @mention. */
  topics?: TopicWatch[];
  /** The group watch (`all:`): groups where the owner's `@all` fans out. */
  all?: number[];
}

/** The default and shortest polling interval. */
export const DEFAULT_WATCH_INTERVAL_MS = 5 * 60 * 1000;
export const MIN_WATCH_INTERVAL_MS = 60 * 1000;

/**
 * GitHub allows 60 anonymous requests an hour per IP address, shared by every
 * bot on the machine (and anything else that calls the API without a token).
 * Polls may plan for `budget` of them (default 50, at most 60); the rest is
 * left for the first look at each repository after a start, retries, and
 * other programs.
 */
export const GITHUB_ANONYMOUS_LIMIT_PER_HOUR = 60;
export const DEFAULT_GITHUB_BUDGET_PER_HOUR = 50;

/**
 * Events for the session's routes (agent, triage, delegate) that come while no
 * session is attached wait in the store, at most this many per repository;
 * beyond it the oldest are dropped (and counted).
 */
export const MAX_QUEUED_WATCH_EVENTS = 100;

/**
 * The longest an event source's event may be as JSON (UTF-16 code units, the
 * IPC decoder's measure), for a source that splits what it sends: events
 * queued past stale-after reach the session as one `watch-backlog`, up to
 * {@link MAX_QUEUED_WATCH_EVENTS} of them on one IPC line of at most
 * {@link DEFAULT_MAX_LINE_LENGTH}; one share more is left for that line's own
 * fields. Not a cut: a source keeps within it by sending several events.
 */
export const MAX_WATCHED_EVENT_LENGTH = Math.floor(
  DEFAULT_MAX_LINE_LENGTH / (MAX_QUEUED_WATCH_EVENTS + 1),
);

/**
 * Queued events older than the bot's stale-after when a session attaches: one
 * summary for the main session (as the Telegram backlog), never to helpers.
 */
export interface WatchBacklogEvent {
  type: "watch-backlog";
  /** The oldest first, at most MAX_QUEUED_WATCH_EVENTS of them. */
  events: WatchedEvent[];
  count: number;
}

/** Whether a repository is polled (not left to webhooks). */
export function isPolled(watch: RepoWatch): boolean {
  return watch.source !== "webhook";
}

/** Whether a watch routes releases, which polling asks GitHub for separately. */
export function watchesReleases(watch: RepoWatch): boolean {
  return watch.events.includes("release-published");
}

/** Whether a watch routes issue or pull request events. */
export function watchesItems(watch: RepoWatch): boolean {
  return watch.events.some((name) => name !== "release-published");
}

/**
 * Requests an hour the polls of these watches make (webhook repositories make
 * none): one for issues and pull requests, one for releases, each when wanted.
 */
export function githubRequestsPerHour(config: GithubWatchConfig): number {
  const perPoll = config.repos
    .filter(isPolled)
    .reduce(
      (sum, watch) => sum + (watchesItems(watch) ? 1 : 0) + (watchesReleases(watch) ? 1 : 0),
      0,
    );
  return perPoll * (3_600_000 / config.intervalMs);
}

/** The placeholders a deterministic post may use. */
export const WATCH_PLACEHOLDERS = [
  "icon",
  "repo",
  "number",
  "kind",
  "action",
  "title",
  "author",
  "state",
  "reason",
  "labels",
  "url",
  "tag",
] as const;
export type WatchPlaceholder = (typeof WATCH_PLACEHOLDERS)[number];

export const DEFAULT_WATCH_TEXT =
  "{icon} {repo}#{number} {kind} {action}: {title} ({author})\n{url}";

/** A release's post when the watch keeps {@link DEFAULT_WATCH_TEXT}. */
export const DEFAULT_RELEASE_TEXT = "{icon} {repo} {tag} released: {title} ({author})\n{url}";

/** The text of a deterministic post of this event. */
export function watchTextFor(watch: RepoWatch, event: WatchItemEvent): string {
  return event.kind === "release" && watch.text === DEFAULT_WATCH_TEXT
    ? DEFAULT_RELEASE_TEXT
    : watch.text;
}

const ICONS: Record<string, string> = {
  "issue-opened": "🆕",
  "issue-closed": "✅",
  "issue-reopened": "🔄",
  "pr-opened": "🔀",
  "pr-closed": "🚫",
  "pr-merged": "🟣",
  "pr-reopened": "🔄",
  "pr-ready-for-review": "👀",
  "release-published": "🚀",
};

/** The values of a deterministic post's placeholders. */
export function watchValues(event: WatchItemEvent): Record<WatchPlaceholder, string> {
  const name = githubEventName(event.kind, event.action);
  const icon =
    name === "issue-closed" && event.stateReason === "not_planned" ? "🗑" : (ICONS[name] ?? "•");
  return {
    icon,
    repo: event.repo,
    number: String(event.number),
    kind: event.kind === "pr" ? "PR" : event.kind,
    action: event.action === "ready" ? "ready for review" : event.action,
    title: event.title,
    author: event.author ?? "unknown",
    state: event.state,
    reason: event.stateReason?.replaceAll("_", " ") ?? "",
    labels: event.labels.join(", "),
    url: event.url,
    tag: event.tag ?? "",
  };
}

/** A repository watch in one line, for status. */
export function describeRepoWatch(watch: RepoWatch, intervalMs: number): string {
  const events =
    watch.events.length === GITHUB_EVENTS.length
      ? "all events"
      : sameEvents(watch.events, DEFAULT_GITHUB_EVENTS)
        ? "issue and PR events"
        : watch.events.join(", ");
  const how = isPolled(watch) ? `every ${Math.round(intervalMs / 60_000)} min` : "by webhook";
  const own = Object.entries(watch.byEvent ?? {}).map(
    ([name, routed]) => `; ${name} → ${describeRoute(routed)}`,
  );
  return `github ${watch.repo} → ${describeRoute(watch)}, ${events}, ${how}${own.join("")}`;
}

/** Where a watch's events go: the route, its session or role, and its chat. */
function describeRoute(watch: RepoWatch): string {
  const where =
    watch.chat === undefined
      ? ""
      : ` in ${watch.chat}${watch.topic !== undefined ? ` topic ${watch.topic}` : ""}`;
  const target =
    watch.route === "deterministic"
      ? ""
      : watch.session !== undefined
        ? ` (session ${watch.session})`
        : watch.role !== undefined
          ? ` (role ${watch.role})`
          : "";
  return `${watch.route}${target}${where}`;
}

function sameEvents(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && b.every((name) => a.includes(name));
}
