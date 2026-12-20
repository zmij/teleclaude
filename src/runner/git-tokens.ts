/**
 * Git tokens for sandboxed sessions, through a file (docs/design/sandboxes.md, "Git in a
 * harness-sandboxed session"). The harness's sandbox on Linux refuses every Unix socket to the
 * commands it runs, so `teleclaude git-credential` there can't ask the switchboard. Instead the
 * runner, outside the sandbox, keeps a file with the session's own tokens for its repositories
 * (the ones the switchboard mints for the session's roles' App), each refreshed before GitHub's
 * expiry, and the helper reads that file when the session's environment names it
 * ({@link GIT_TOKENS_ENV}).
 *
 * The files live under one folder per OS user ({@link gitTokensRoot}), a folder per session; the
 * harness's sandbox of each session is told to read none of it but its own folder.
 */
import path from "node:path";
import { Secret } from "../shared/config.js";
import type { ExtensionAnswer } from "../shared/protocol.js";

/** The session's environment variable naming its token file. */
export const GIT_TOKENS_ENV = "TELECLAUDE_GIT_TOKENS";

/** The token file's name in a session's folder. */
export const TOKEN_FILE = "tokens.json";

/**
 * How long before its expiry a token is replaced. The switchboard hands a token out until five
 * minutes before it expires (the GitHub extension's `EXPIRY_MARGIN_MS`) and mints a new one
 * after; asking a minute after that gets the new one, and the file never holds a token with
 * less than this left while the switchboard answers.
 */
export const REFRESH_BEFORE_MS = 4 * 60_000;

/**
 * A token without an expiry (GitHub didn't say) is asked for again this often: the switchboard
 * replaces such a token 50 minutes after minting it, and GitHub's last an hour, so one handed
 * out has at least ten minutes left; asking every five keeps at least five.
 */
export const NO_EXPIRY_REFRESH_MS = 5 * 60_000;

/** Back-off between attempts after a refused or failed refresh (the link's, as the runner's). */
export const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;

/** The folder of every sandboxed session's token folder of this OS user: in its runtime folder. */
export function gitTokensRoot(runtime: string): string {
  return path.join(runtime, "sandbox-tokens");
}

/** A session's token folder: by profile, then the slot's key (a creator's id, or `profile`). */
export function gitTokensDir(root: string, profile: string, key: string): string {
  return path.join(root, profile, key);
}

/** One repository's entry in the file: a token with its expiry, and why the last refresh failed. */
export interface TokenEntry {
  token?: string;
  /** When it expires (ISO), as GitHub said. */
  expiresAt?: string;
  /** Why the runner has no newer token (a refused or failed refresh). */
  error?: string;
}

/** The token file: entries by repository (`owner/name`, lower case). */
export interface TokenFile {
  repos: Record<string, TokenEntry>;
}

/** The token for `repo` from the file's text; a problem says why there is none. */
export function tokenFromFile(
  text: string | undefined,
  file: string,
  repo: string | undefined,
  now: number,
): { token: string } | { problem: string } {
  if (text === undefined) {
    return {
      problem: `no token file ${file}: the sandbox runner writes it while the session runs (see its log)`,
    };
  }
  let parsed: TokenFile;
  try {
    parsed = JSON.parse(text) as TokenFile;
  } catch {
    return { problem: `the token file ${file} isn't JSON` };
  }
  const repos =
    parsed !== null && typeof parsed === "object" && typeof parsed.repos === "object"
      ? (parsed.repos ?? {})
      : {};
  const known = Object.keys(repos);
  if (repo === undefined) {
    return {
      problem: `name the repository: the session's tokens are per repository (${known.join(", ") || "none"})`,
    };
  }
  const entry = repos[repo.toLowerCase()];
  if (entry === undefined) {
    return {
      problem: `no token for ${repo}: the session has tokens only for its repositories (${known.join(", ") || "none"})`,
    };
  }
  const why = entry.error === undefined ? "" : `: ${entry.error}`;
  if (typeof entry.token !== "string" || entry.token === "") {
    return { problem: `the runner got no token for ${repo}${why}` };
  }
  const expires = entry.expiresAt === undefined ? Number.NaN : Date.parse(entry.expiresAt);
  if (Number.isFinite(expires) && expires <= now) {
    return {
      problem: `the token for ${repo} expired at ${entry.expiresAt} and the runner couldn't refresh it${why} (see the runner's log)`,
    };
  }
  return { token: entry.token };
}

export interface GitTokenKeeperDeps {
  /** Asks the switchboard for the session's token for `repo` (`sandbox-runner` `token`). */
  ask(repo: string, signal: AbortSignal): Promise<ExtensionAnswer | undefined>;
  /** Creates the folder (and its parents), closed to others. */
  mkdir(dir: string): Promise<void>;
  /** Writes the file whole (mode 0600, replaced in one step). */
  writeSecret(file: string, text: Secret): Promise<void>;
  /** Removes the folder and what is in it. */
  remove(dir: string): Promise<void>;
  now(): number;
  /** Runs `run` after `ms`. */
  setTimer(ms: number, run: () => void): { cancel(): void };
  log(line: string): void;
}

interface Held {
  token?: Secret;
  expiresAt?: string;
  error?: string;
  /** When to ask again. */
  next: number;
  /** Failed attempts in a row. */
  failures: number;
}

/**
 * Keeps one session's token file: asks for each repository's token at {@link start}, writes the
 * file, and asks again before each expires (or after a back-off when an attempt failed) until
 * {@link stop}, which removes the folder.
 */
export class GitTokenKeeper {
  readonly #deps: GitTokenKeeperDeps;
  readonly #dir: string;
  readonly #repos: readonly string[];
  readonly #held = new Map<string, Held>();
  readonly #stop = new AbortController();
  #timer: { cancel(): void } | undefined;
  #round: Promise<void> = Promise.resolve();

  constructor(deps: GitTokenKeeperDeps, dir: string, repos: readonly string[]) {
    this.#deps = deps;
    this.#dir = dir;
    this.#repos = [...new Set(repos.map((repo) => repo.toLowerCase()))];
  }

  /** The file git's helper reads. */
  get file(): string {
    return path.join(this.#dir, TOKEN_FILE);
  }

  /** The token held for `repo` now, if any (the runner's own clone and fetch). */
  token(repo: string): string | undefined {
    return this.#held.get(repo.toLowerCase())?.token?.reveal();
  }

  /** Asks for every repository's token and writes the file; then keeps it fresh. */
  async start(signal: AbortSignal): Promise<void> {
    signal.addEventListener("abort", () => this.#stop.abort(), { once: true });
    await this.#deps.mkdir(this.#dir);
    this.#round = this.#refresh(this.#repos);
    await this.#round;
  }

  /** Stops refreshing and removes the session's folder. */
  async stop(): Promise<void> {
    this.#stop.abort();
    this.#timer?.cancel();
    this.#timer = undefined;
    await this.#round.catch(() => undefined);
    try {
      await this.#deps.remove(this.#dir);
    } catch (error) {
      this.#deps.log(`removing the token folder ${this.#dir} failed: ${(error as Error).message}`);
    }
  }

  async #refresh(repos: readonly string[]): Promise<void> {
    const signal = this.#stop.signal;
    for (const repo of repos) {
      if (signal.aborted) {
        return;
      }
      await this.#ask(repo, signal);
    }
    if (signal.aborted) {
      return;
    }
    await this.#write();
    this.#schedule();
  }

  async #ask(repo: string, signal: AbortSignal): Promise<void> {
    const held = this.#held.get(repo) ?? { next: 0, failures: 0 };
    this.#held.set(repo, held);
    let problem: string;
    try {
      const answer = await this.#deps.ask(repo, signal);
      const token = answer?.data?.token;
      if (
        answer === undefined ||
        answer.error === true ||
        typeof token !== "string" ||
        token === "" ||
        /\s/.test(token)
      ) {
        problem = answer?.text ?? "the switchboard gave none";
      } else {
        const given = answer.data?.expiresAt;
        const expiresAt = typeof given === "string" ? given : undefined;
        const expires = expiresAt === undefined ? Number.NaN : Date.parse(expiresAt);
        const now = this.#deps.now();
        const next = Number.isFinite(expires)
          ? expires - REFRESH_BEFORE_MS
          : now + NO_EXPIRY_REFRESH_MS;
        if (next > now) {
          if (held.failures > 0 || held.error !== undefined) {
            this.#deps.log(`got a token for ${repo} again`);
          }
          held.token = new Secret(token);
          if (expiresAt === undefined) {
            delete held.expiresAt;
          } else {
            held.expiresAt = expiresAt;
          }
          delete held.error;
          held.failures = 0;
          held.next = next;
          return;
        }
        // The one it has, again (the switchboard's clock is behind): asked again shortly.
        problem = `the switchboard gave a token for ${repo} that expires at ${expiresAt}, too soon`;
      }
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      problem = (error as Error).message;
    }
    if (held.error !== problem) {
      this.#deps.log(`no token for ${repo}: ${problem}`);
    }
    held.error = problem;
    held.next = this.#deps.now() + (RETRY_MS[Math.min(held.failures, RETRY_MS.length - 1)] ?? 0);
    held.failures += 1;
  }

  async #write(): Promise<void> {
    const repos: Record<string, TokenEntry> = {};
    for (const [repo, held] of this.#held) {
      repos[repo] = {
        ...(held.token !== undefined && { token: held.token.reveal() }),
        ...(held.expiresAt !== undefined && { expiresAt: held.expiresAt }),
        ...(held.error !== undefined && { error: held.error }),
      };
    }
    try {
      await this.#deps.writeSecret(
        this.file,
        new Secret(`${JSON.stringify({ repos } satisfies TokenFile)}\n`),
      );
    } catch (error) {
      this.#deps.log(`writing the token file ${this.file} failed: ${(error as Error).message}`);
    }
  }

  #schedule(): void {
    if (this.#stop.signal.aborted || this.#held.size === 0) {
      return;
    }
    const next = Math.min(...[...this.#held.values()].map((held) => held.next));
    const wait = Math.max(0, next - this.#deps.now());
    this.#timer = this.#deps.setTimer(wait, () => {
      this.#timer = undefined;
      const now = this.#deps.now();
      const due = [...this.#held].filter(([, held]) => held.next <= now).map(([repo]) => repo);
      this.#round = this.#refresh(due);
    });
  }
}
