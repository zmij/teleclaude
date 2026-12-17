/**
 * The GitHub switchboard part's methods for its runner parts
 * (docs/design/runner-extensions.md#how-the-github-extension-uses-it):
 * `open-items`, a page of a repository's open issues or pull requests, from a
 * cache this switchboard part keeps for every runner of the bot; and
 * `issue-branch`, the type and slug of an issue's branch, the slug suggested
 * by the triage helper.
 *
 * The tokens stay here. Titles, branch names and logins are written by people
 * on GitHub: checked and clipped here, shown to the owner by the form, and a
 * title reaches a model only as data for its slug.
 */
import type {
  ExtensionLog,
  ExtensionStorage,
  HelperAnswer,
  HelperAsk,
} from "../../src/extension-sdk/index.js";
import { slugOf } from "../../src/shared/spawn.js";
import { GITHUB_REPO } from "./access.js";
import { GITHUB_API, HEADERS, type HttpGet, type HttpResponse } from "./poll.js";

/** How long a list is fresh, how many of each it keeps, and GitHub's page size. */
export const OPEN_ITEMS_FRESH_MS = 60_000;
export const OPEN_ITEMS_MAX = 300;
const PER_PAGE = 100;
/** The longest title a page carries. */
const MAX_TITLE = 200;
/** How long the slug's helper may take. */
export const SLUG_ASK_MS = 8000;
/** A slug the helper may suggest. */
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+){0,4}$/;
const MAX_SLUG = 30;
/** The most a page of `open-items` gives. */
const MAX_PAGE = 20;

/** Conventional Commits types a title's prefix may name. */
const TYPES = ["feat", "fix", "docs", "refactor", "test", "chore", "ci", "build", "perf", "style"];

/** An open issue or pull request, as a page carries it. */
export interface OpenItem {
  number: number;
  title: string;
  /** A pull request's head branch (its fork's, when `fork`). */
  branch?: string;
  fork?: boolean;
  draft?: boolean;
  author?: string;
}

/** A page of `open-items`. */
export interface OpenItemsPage {
  items: OpenItem[];
  total: number;
  /** When the list is the cache of an earlier fetch that later failed (ISO time). */
  asOf?: string;
  /** Why there is no list ("GitHub is not answering"). */
  note?: string;
}

interface Listed {
  /** When it was last fetched or confirmed (ms). */
  okAt: number;
  items: OpenItem[];
}

interface UrlCache {
  etag?: string;
  body: unknown[];
}

export interface OpenItemsDeps {
  http: HttpGet;
  /** A token for a repository, when there is one (an App's, or the bot's). */
  token: (repo: string) => Promise<string | undefined>;
  log: ExtensionLog;
  now?: () => number;
  api?: string;
}

/** The title's type: its Conventional Commits prefix, `feat` without one. */
export function typeOf(title: string): string {
  const match = /^\s*([a-z]+)(?:\([^)]*\))?!?:/i.exec(title);
  const type = match?.[1]?.toLowerCase();
  return type !== undefined && TYPES.includes(type) ? type : "feat";
}

/** The title without its Conventional Commits prefix. */
export function bareTitle(title: string): string {
  return title.replace(/^\s*[a-z]+(?:\([^)]*\))?!?:\s*/i, "");
}

function itemOf(value: unknown, kind: "issue" | "pr"): OpenItem | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const number = raw.number;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0) {
    return undefined;
  }
  // The issues endpoint mixes pull requests in: those are the pull requests' list's.
  if (kind === "issue" && raw.pull_request !== undefined && raw.pull_request !== null) {
    return undefined;
  }
  const user =
    raw.user !== null && typeof raw.user === "object"
      ? (raw.user as Record<string, unknown>)
      : undefined;
  const item: OpenItem = {
    number,
    title: typeof raw.title === "string" ? raw.title.slice(0, MAX_TITLE) : "",
    ...(typeof user?.login === "string" && { author: user.login.slice(0, 64) }),
  };
  if (kind === "pr") {
    const head =
      raw.head !== null && typeof raw.head === "object"
        ? (raw.head as Record<string, unknown>)
        : undefined;
    const base =
      raw.base !== null && typeof raw.base === "object"
        ? (raw.base as Record<string, unknown>)
        : undefined;
    const repoName = (side: Record<string, unknown> | undefined): string | undefined => {
      const repo = side?.repo;
      return repo !== null && typeof repo === "object"
        ? ((repo as Record<string, unknown>).full_name as string | undefined)
        : undefined;
    };
    if (typeof head?.ref === "string" && head.ref.length <= 255) {
      item.branch = head.ref;
    }
    const headRepo = repoName(head);
    if (headRepo === undefined || headRepo.toLowerCase() !== repoName(base)?.toLowerCase()) {
      item.fork = true;
    }
    if (raw.draft === true) {
      item.draft = true;
    }
  }
  return item;
}

export class OpenItems {
  readonly #deps: OpenItemsDeps;
  readonly #lists = new Map<string, Listed>();
  readonly #urls = new Map<string, UrlCache>();
  /** One refresh per list at a time. */
  readonly #refreshing = new Map<string, Promise<void>>();
  /** Why the latest refresh of a list failed. */
  readonly #failed = new Map<string, string>();

  constructor(deps: OpenItemsDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  async #get(url: string, token: string | undefined, etag?: string): Promise<HttpResponse> {
    const headers: Record<string, string> = { ...HEADERS };
    if (token !== undefined) {
      headers.authorization = `Bearer ${token}`;
    }
    if (etag !== undefined) {
      headers["if-none-match"] = etag;
    }
    return this.#deps.http(url, headers);
  }

  /** Fetches a list again, page by page, each conditional on its ETag; throws with why not. */
  async #refresh(repo: string, kind: "issue" | "pr"): Promise<void> {
    const api = this.#deps.api ?? GITHUB_API;
    const token = await this.#deps.token(repo).catch(() => undefined);
    const items: OpenItem[] = [];
    for (let page = 1; page <= OPEN_ITEMS_MAX / PER_PAGE; page++) {
      const path = kind === "issue" ? "issues" : "pulls";
      const url = `${api}/repos/${repo}/${path}?state=open&sort=updated&direction=desc&per_page=${PER_PAGE}&page=${page}`;
      const cached = this.#urls.get(url);
      const response = await this.#get(url, token, cached?.etag);
      let body: unknown[];
      if (response.status === 304 && cached !== undefined) {
        body = cached.body;
      } else if (response.status === 200) {
        const json = await response.json();
        if (!Array.isArray(json)) {
          throw new Error("GitHub sent something other than a list");
        }
        body = json;
        const etag = response.header("etag");
        this.#urls.set(url, { ...(etag !== undefined && { etag }), body });
      } else if (response.status === 403 || response.status === 429) {
        throw new Error("GitHub's rate limit is reached");
      } else if (response.status === 404) {
        throw new Error(`GitHub does not show ${repo} to the bot`);
      } else {
        throw new Error(`GitHub answered ${response.status}`);
      }
      for (const value of body) {
        const item = itemOf(value, kind);
        if (item !== undefined) {
          items.push(item);
        }
      }
      if (body.length < PER_PAGE) {
        break;
      }
    }
    this.#lists.set(`${repo}\u0000${kind}`, { okAt: this.#now(), items });
  }

  /** A list, fetched again when older than a minute; the old one with its age when that fails. */
  async #list(
    repo: string,
    kind: "issue" | "pr",
  ): Promise<{ items: OpenItem[]; asOf?: string; note?: string }> {
    const key = `${repo}\u0000${kind}`;
    const held = this.#lists.get(key);
    if (held === undefined || this.#now() - held.okAt >= OPEN_ITEMS_FRESH_MS) {
      let refresh = this.#refreshing.get(key);
      if (refresh === undefined) {
        refresh = this.#refresh(repo, kind)
          .then(() => void this.#failed.delete(key))
          .catch((error: unknown) => {
            const reason = (error as Error).message.slice(0, 160);
            this.#failed.set(key, reason);
            this.#deps.log.warn("open_items.failed", "listing a repository's open items failed", {
              repo,
              kind,
              error: reason,
            });
          })
          .finally(() => this.#refreshing.delete(key));
        this.#refreshing.set(key, refresh);
      }
      await refresh;
    }
    const now = this.#lists.get(key);
    const failed = this.#failed.get(key);
    if (now === undefined) {
      return {
        items: [],
        note: `GitHub is not answering (${failed ?? "no list"}): type the number`,
      };
    }
    return {
      items: now.items,
      ...(failed !== undefined && { asOf: new Date(now.okAt).toISOString() }),
    };
  }

  /** A page of a repository's open issues or pull requests. */
  async page(
    repo: string,
    kind: "issue" | "pr",
    offset: number,
    limit: number,
  ): Promise<OpenItemsPage> {
    const list = await this.#list(repo, kind);
    return {
      items: list.items.slice(offset, offset + limit),
      total: list.items.length,
      ...(list.asOf !== undefined && { asOf: list.asOf }),
      ...(list.note !== undefined && { note: list.note }),
    };
  }

  /** An issue's title: from the cache, else looked up on its own; undefined when there is none. */
  async issueTitle(repo: string, number: number): Promise<string | undefined> {
    const listed = this.#lists
      .get(`${repo}\u0000issue`)
      ?.items.find((item) => item.number === number);
    if (listed !== undefined) {
      return listed.title;
    }
    const api = this.#deps.api ?? GITHUB_API;
    const token = await this.#deps.token(repo).catch(() => undefined);
    const response = await this.#get(`${api}/repos/${repo}/issues/${number}`, token);
    if (response.status === 404 || response.status === 410) {
      return undefined;
    }
    if (response.status !== 200) {
      throw new Error(`GitHub answered ${response.status}`);
    }
    const raw = (await response.json()) as Record<string, unknown> | null;
    return raw !== null && typeof raw === "object" && typeof raw.title === "string"
      ? raw.title.slice(0, MAX_TITLE)
      : undefined;
  }
}

/** How a slug is suggested: by the helper (with its model, if set), or not at all. */
export type SlugSetting = { off: true } | { model?: string };

export interface IssueBranchDeps {
  items: OpenItems;
  storage: ExtensionStorage;
  slug: SlugSetting;
  ask: (request: HelperAsk) => Promise<HelperAnswer>;
  log: ExtensionLog;
}

/** What `issue-branch` answers: the branch's type and slug, and the title they came from. */
export interface IssueBranch {
  type: string;
  slug?: string;
  title?: string;
}

/** The slug the helper suggested, when it is one. */
export function slugAnswer(answer: HelperAnswer): string | undefined {
  const text = (typeof answer.text === "string" ? answer.text : "").trim().toLowerCase();
  return text.length <= MAX_SLUG && SLUG.test(text) ? text : undefined;
}

/**
 * The type and slug of an issue's branch (docs/design/runner-extensions.md#the-branchs-slug):
 * the type from the title's prefix, the slug from the triage helper (cached
 * per issue with the title it was made from), else the deterministic one.
 */
export async function issueBranchOf(
  deps: IssueBranchDeps,
  repo: string,
  number: number,
): Promise<IssueBranch> {
  const title = await deps.items.issueTitle(repo, number);
  if (title === undefined) {
    throw new Error(`${repo} has no issue #${number}`);
  }
  const type = typeOf(title);
  const fallback = slugOf(bareTitle(title));
  const key = `slug:${repo}#${number}`;
  const cached = deps.storage.get(key) as { title?: unknown; slug?: unknown } | undefined;
  if (cached?.title === title && typeof cached.slug === "string" && SLUG.test(cached.slug)) {
    return { type, slug: cached.slug, title };
  }
  let slug = fallback;
  if (!("off" in deps.slug)) {
    try {
      const answer = await deps.ask({
        task: "Suggest a kebab-case slug of at most five words for this GitHub issue's title, for a git branch name: lowercase ASCII letters and digits joined by dashes, at most 30 characters. Answer with the slug alone, as text.",
        data: { title },
        ...(deps.slug.model !== undefined && { model: deps.slug.model }),
        timeoutMs: SLUG_ASK_MS,
      });
      const suggested = slugAnswer(answer);
      if (suggested !== undefined) {
        slug = suggested;
        deps.storage.set(key, { title, slug });
      }
    } catch (error) {
      deps.log.debug("issue_branch.slug_fallback", "the slug's helper gave none", {
        repo,
        number,
        error: (error as Error).message.slice(0, 160),
      });
    }
  }
  return { type, ...(slug !== undefined && { slug }), title };
}

/** `open-items`' input, checked; throws with why it is not one. */
export function parseOpenItemsInput(input: unknown): {
  repo: string;
  kind: "issue" | "pr";
  offset: number;
  limit: number;
} {
  const value = (input ?? {}) as Record<string, unknown>;
  if (typeof value.repo !== "string" || !GITHUB_REPO.test(value.repo)) {
    throw new Error("repo must be owner/name");
  }
  if (value.kind !== "issue" && value.kind !== "pr") {
    throw new Error("kind must be issue or pr");
  }
  const offset = value.offset ?? 0;
  const limit = value.limit ?? 8;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("offset must be a whole number from 0");
  }
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    throw new Error(`limit must be 1 to ${MAX_PAGE}`);
  }
  return { repo: value.repo.toLowerCase(), kind: value.kind, offset, limit };
}

/** `issue-branch`'s input, checked. */
export function parseIssueBranchInput(input: unknown): { repo: string; number: number } {
  const value = (input ?? {}) as Record<string, unknown>;
  if (typeof value.repo !== "string" || !GITHUB_REPO.test(value.repo)) {
    throw new Error("repo must be owner/name");
  }
  const number = value.number;
  if (
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number < 1 ||
    number > 999_999_999
  ) {
    throw new Error("number must be an issue's number");
  }
  return { repo: value.repo.toLowerCase(), number };
}
