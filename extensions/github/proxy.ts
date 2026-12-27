/**
 * The read-only GitHub proxy behind apps' `github` routes (#186). A page asks
 * `<mount>_tc/api/<route>/<path>?<query>`; the path and query are checked
 * against a fixed set of GitHub REST reads for the route's repository, and the
 * switchboard asks api.github.com with the bot's token, which never leaves it.
 * Answers are cached briefly and revalidated with ETags, so many viewers share
 * one rate budget (GitHub doesn't count 304s against it).
 */

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { Secret } from "../../src/shared/config.js";
import {
  type GithubAccessConfig,
  type GithubTokenSource,
  hasGithubAccess,
  NO_GITHUB_ACCESS,
} from "./access.js";

/** The GitHub API's origin: the only host the proxy ever asks. */
export const GITHUB_API = "https://api.github.com";
/** An answer younger than this is served without asking GitHub. */
export const FRESH_MS = 30_000;
/** At most this many answers are cached (the oldest go first). */
const MAX_CACHED = 200;
/** A GitHub answer bigger than this is refused. */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;
/** How long a request to GitHub, or a token command, may take. */
const TIMEOUT_MS = 15_000;
/** A token file or variable is read again after this long. */
const REREAD_MS = 60_000;

/** GitHub's headers passed back to the page. */
const PASSED_HEADERS = [
  "etag",
  "link",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-ratelimit-used",
  "x-ratelimit-resource",
];

/** Query parameters a page may pass, and the values each takes. */
const QUERY_RULES: Record<string, RegExp> = {
  state: /^(open|closed|all)$/,
  sort: /^(created|updated|comments|popularity|long-running)$/,
  direction: /^(asc|desc)$/,
  per_page: /^(100|[1-9][0-9]?)$/,
  page: /^(100|[1-9][0-9]?)$/,
  // Label names: printable text without control characters, comma-separated.
  labels: /^\P{Cc}{1,200}$/u,
  since: /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d{1,3})?(Z|[+-]\d{2}:\d{2}))?$/,
};

const NUMBER = /^[1-9][0-9]{0,9}$/;
const SHA = /^[0-9a-fA-F]{7,64}$/;

/**
 * The reads a route allows, as path segments after /repos/<owner>/<name>:
 * the repository itself, issues and pulls (lists, items, their comments),
 * a pull's commits, labels, and commits (list, item).
 */
export function allowedPath(segments: readonly string[]): boolean {
  const [a, b, c, ...more] = segments;
  if (more.length > 0) {
    return false;
  }
  if (a === undefined) {
    return true;
  }
  switch (a) {
    case "issues":
      return (
        b === undefined ||
        (NUMBER.test(b) && (c === undefined || c === "comments")) ||
        (b === "comments" && c === undefined)
      );
    case "pulls":
      return (
        b === undefined ||
        (NUMBER.test(b) && (c === undefined || c === "comments" || c === "commits"))
      );
    case "labels":
      return b === undefined;
    case "commits":
      return b === undefined || (SHA.test(b) && c === undefined);
    default:
      return false;
  }
}

/** The checked query, or why not. */
export function checkQuery(query: URLSearchParams): { ok: true } | { ok: false; reason: string } {
  const seen = new Set<string>();
  for (const [key, value] of query) {
    const rule = QUERY_RULES[key];
    if (rule === undefined) {
      return { ok: false, reason: `${key} isn't a query parameter github routes pass` };
    }
    if (seen.has(key)) {
      return { ok: false, reason: `${key} is given twice` };
    }
    seen.add(key);
    if (!rule.test(value)) {
      return { ok: false, reason: `${key} has a value github routes don't pass` };
    }
  }
  return { ok: true };
}

export type GithubAnswer =
  | { status: 200; body: Buffer; headers: Record<string, string> }
  | { status: 304; headers: Record<string, string> }
  | {
      status: 400 | 403 | 404 | 429 | 502 | 503;
      code: string;
      message: string;
      headers: Record<string, string>;
    };

export interface GithubProxyDeps {
  config: GithubAccessConfig | undefined;
  /** Replaced in tests; never the real network there. */
  fetch?: typeof fetch;
  /** Runs a token command (tests replace it): resolves with its stdout. */
  runCommand?: (argv: string[]) => Promise<string>;
  readFile?: (path: string) => Promise<string>;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  /** Logged: the repository, path and status; never the token or a body. */
  log?: (event: string, text: string, attributes: Record<string, string | number>) => void;
  /** With no token source (only Apps): a token of the bot's App installed on the repository. */
  appToken?: (repo: string) => Promise<Secret | undefined>;
}

interface Cached {
  status: 200;
  body: Buffer;
  headers: Record<string, string>;
  etag: string | undefined;
  at: number;
}

export class GithubProxy {
  #deps: GithubProxyDeps;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #cache = new Map<string, Cached>();
  #token: { value: Secret; until: number } | undefined;
  #pending: Promise<Secret | undefined> | undefined;

  constructor(deps: GithubProxyDeps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }

  /** Whether the bot has a token source configured. */
  get configured(): boolean {
    return this.#deps.config !== undefined;
  }

  /** Whether apps may read this repository (lower-case owner/name). */
  allows(repo: string): boolean {
    return this.#deps.config?.repos.includes(repo.toLowerCase()) ?? false;
  }

  /**
   * One read for a route: `repo` is the route's, `segments` the raw path after
   * the route's name, `query` the page's. `ifNoneMatch` is the page's own
   * validator, answered 304 when it still holds.
   */
  async get(
    repo: string,
    segments: readonly string[],
    query: URLSearchParams,
    ifNoneMatch?: string,
  ): Promise<GithubAnswer> {
    const config = this.#deps.config;
    if (!hasGithubAccess(config)) {
      return fail(503, "unavailable", NO_GITHUB_ACCESS);
    }
    if (config === undefined || !this.allows(repo)) {
      return fail(403, "forbidden", "the bot doesn't let apps read that repository");
    }
    if (!allowedPath(segments)) {
      return fail(
        404,
        "not_found",
        "github routes read only the repository, issues, pulls, labels and commits",
      );
    }
    const checked = checkQuery(query);
    if (!checked.ok) {
      return fail(400, "bad_request", checked.reason);
    }
    const [owner, name] = repo.toLowerCase().split("/") as [string, string];
    const sorted = new URLSearchParams([...query].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const search = sorted.toString();
    // Built from checked parts only, on a fixed origin.
    const url = new URL(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}${segments.map((part) => `/${part}`).join("")}`,
      GITHUB_API,
    );
    url.search = search;
    if (url.origin !== GITHUB_API) {
      return fail(404, "not_found", "not a GitHub read");
    }
    const key = url.pathname + url.search;
    const cached = this.#cache.get(key);
    const now = this.#now();
    if (cached !== undefined && now - cached.at < FRESH_MS) {
      return this.#answer(cached, ifNoneMatch);
    }
    const token =
      config.token !== undefined
        ? await this.#currentToken()
        : await this.#deps.appToken?.(repo.toLowerCase()).catch(() => undefined);
    if (token === undefined) {
      return fail(503, "unavailable", "the bot's GitHub token couldn't be read");
    }
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "teleclaude",
          authorization: `Bearer ${token.reveal()}`,
          ...(cached?.etag !== undefined && { "if-none-match": cached.etag }),
        },
      });
    } catch (cause) {
      this.#log("github.proxy.failed", `GitHub didn't answer: ${(cause as Error).name}`, repo, key);
      if (cached !== undefined) {
        return this.#answer(cached, ifNoneMatch);
      }
      return fail(502, "unavailable", "GitHub didn't answer");
    }
    const headers = passed(response.headers);
    if (response.status === 304 && cached !== undefined) {
      cached.at = now;
      Object.assign(cached.headers, rateHeaders(headers));
      this.#log("github.proxy", "revalidated", repo, key, 304);
      return this.#answer(cached, ifNoneMatch);
    }
    if (response.status === 200) {
      const body = await readCapped(response);
      if (body === undefined) {
        return fail(502, "unavailable", "GitHub's answer is too big", headers);
      }
      const entry: Cached = {
        status: 200,
        body,
        headers,
        etag: response.headers.get("etag") ?? undefined,
        at: now,
      };
      this.#remember(key, entry);
      this.#log("github.proxy", "fetched", repo, key, 200);
      return this.#answer(entry, ifNoneMatch);
    }
    await response.body?.cancel().catch(() => undefined);
    this.#log("github.proxy", "refused", repo, key, response.status);
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (response.status === 429 || (response.status === 403 && remaining === "0")) {
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      const retry =
        response.headers.get("retry-after") ??
        (Number.isFinite(reset) && reset > 0
          ? String(Math.max(1, Math.ceil(reset - now / 1000)))
          : "60");
      return fail(429, "rate_limited", "GitHub's rate limit for the bot's token is used up", {
        ...headers,
        "retry-after": retry,
      });
    }
    if (response.status === 401) {
      // A wrong or expired token: read it again next time.
      this.#token = undefined;
      return fail(502, "unavailable", "GitHub refused the bot's token", headers);
    }
    if (response.status === 404 || response.status === 403) {
      // GitHub answers 404 for private repositories the token can't see.
      return fail(404, "not_found", "GitHub has nothing there the bot's token may read", headers);
    }
    if (response.status === 422) {
      return fail(400, "bad_request", "GitHub refused the query", headers);
    }
    return fail(502, "unavailable", `GitHub answered ${response.status}`, headers);
  }

  #answer(entry: Cached, ifNoneMatch: string | undefined): GithubAnswer {
    if (entry.etag !== undefined && ifNoneMatch !== undefined && ifNoneMatch === entry.etag) {
      return { status: 304, headers: { ...entry.headers } };
    }
    return { status: 200, body: entry.body, headers: { ...entry.headers } };
  }

  #remember(key: string, entry: Cached): void {
    this.#cache.delete(key);
    this.#cache.set(key, entry);
    while (this.#cache.size > MAX_CACHED) {
      const oldest = this.#cache.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#cache.delete(oldest);
    }
  }

  /** Takes a reloaded access (its repositories and token source); what it read before is forgotten. */
  update(config: GithubAccessConfig): void {
    this.#deps = { ...this.#deps, config };
    this.#token = undefined;
    this.#cache.clear();
  }

  /** The bot's own token, from its token source (none without one). */
  async ownToken(): Promise<Secret | undefined> {
    return this.#deps.config?.token === undefined ? undefined : this.#currentToken();
  }

  async #currentToken(): Promise<Secret | undefined> {
    if (this.#token !== undefined && this.#now() < this.#token.until) {
      return this.#token.value;
    }
    this.#pending ??= this.#readToken().finally(() => {
      this.#pending = undefined;
    });
    return this.#pending;
  }

  async #readToken(): Promise<Secret | undefined> {
    const source = this.#deps.config?.token as GithubTokenSource;
    let raw: string | undefined;
    try {
      if (source.kind === "env") {
        raw = (this.#deps.env ?? process.env)[source.name];
      } else if (source.kind === "file") {
        raw = await (this.#deps.readFile ?? ((file) => readFile(file, "utf8")))(source.path);
      } else {
        raw = await (this.#deps.runCommand ?? runTokenCommand)(source.argv);
      }
    } catch (cause) {
      // Only the error's kind: a command's output or a file's contents may be the token.
      this.#deps.log?.(
        "github.token.failed",
        `the GitHub token couldn't be read (${source.kind}: ${(cause as Error).name})`,
        { source: source.kind },
      );
      return undefined;
    }
    const value = raw?.trim();
    if (value === undefined || value === "" || /\s/.test(value)) {
      this.#deps.log?.(
        "github.token.failed",
        `the GitHub token's ${source.kind} gave no usable token`,
        { source: source.kind },
      );
      return undefined;
    }
    const secret = new Secret(value);
    this.#token = {
      value: secret,
      until: this.#now() + (source.kind === "command" ? source.ttlMs : REREAD_MS),
    };
    return secret;
  }

  #log(event: string, text: string, repo: string, path: string, status?: number): void {
    this.#deps.log?.(event, text, { repo, path, ...(status !== undefined && { status }) });
  }
}

function fail(
  status: 400 | 403 | 404 | 429 | 502 | 503,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): GithubAnswer {
  return { status, code, message, headers: rateHeaders(headers) };
}

function passed(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of PASSED_HEADERS) {
    const value = headers.get(name);
    if (value !== null) {
      out[name] = value;
    }
  }
  return out;
}

function rateHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (name.startsWith("x-ratelimit-") || name === "retry-after") {
      out[name] = value;
    }
  }
  return out;
}

async function readCapped(response: Response): Promise<Buffer | undefined> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return Buffer.alloc(0);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** Runs a token command without a shell; its stdout is the token, stderr is dropped. */
function runTokenCommand(argv: string[]): Promise<string> {
  const [program, ...args] = argv as [string, ...string[]];
  return new Promise((resolve, reject) => {
    execFile(
      program,
      args,
      { timeout: TIMEOUT_MS, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error !== null) {
          // Not the error's message: it may quote the command's output.
          const failure = new Error("the token command failed");
          failure.name = error.name === "Error" ? "CommandFailed" : error.name;
          reject(failure);
          return;
        }
        resolve(stdout);
      },
    );
  });
}
