import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import {
  type BudgetFact,
  type BudgetSource,
  budgetFromCodex,
  budgetFromUsageOutput,
  parseBudgetFact,
} from "../shared/budget.js";

/**
 * The bridge's own budget poll (docs/design/session-metadata.md): the
 * session's account's subscription windows, read from its CLI at attach and
 * every `budget-every`, at no cost in tokens.
 *
 * - Claude: `claude -p --safe-mode --no-session-persistence --output-format
 *   stream-json --verbose "/usage"` (a local command: no model turn).
 * - Codex (a session on Codex models, when the `codex` CLI is installed):
 *   `codex app-server`, `account/rateLimits/read` over JSON-RPC on stdio. Its
 *   reading is the Codex CLI's account: right only when the CLI is signed in
 *   to the same account as the proxy.
 *
 * One poll per account and machine: every bridge of the OS user shares a
 * cache file per source and account in the runtime directory, and a lock
 * file, so the sessions of one account don't each run the CLI.
 */

/** How long one run of the CLI may take. */
export const BUDGET_RUN_TIMEOUT_MS = 60_000;

/** A lock older than this is taken to be left by a bridge that died. */
const STALE_LOCK_MS = 2 * BUDGET_RUN_TIMEOUT_MS;

/** A fresh read waits this long between looks at another bridge's poll... */
const LOCK_WAIT_MS = 1_000;
/** ...at most this many times: about a run's time. */
const LOCK_WAITS = BUDGET_RUN_TIMEOUT_MS / LOCK_WAIT_MS;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Runs `claude` with these arguments; resolves to its stdout. */
export type ClaudeRunner = (args: string[], timeoutMs: number) => Promise<string>;

/** A running `codex app-server`: lines in and out. */
export interface CodexProcess {
  write(line: string): void;
  onLine(listener: (line: string) => void): void;
  /** Called once when it exits or can't start. */
  onExit(listener: (error?: Error) => void): void;
  kill(): void;
}

export interface BudgetPollerOptions {
  source: BudgetSource;
  /** The runtime directory shared by the OS user's bridges. */
  dir: string;
  /** Names the account within the OS user (the CLI's config directory), for the cache's name. */
  account?: string;
  /** How fresh a reading in the cache must be to be taken instead of polling. */
  everyMs: number;
  runClaude?: ClaudeRunner;
  spawnCodex?: () => CodexProcess;
  log: (line: string) => void;
  clock?: () => number;
  /** Waits between looks at another bridge's poll (a fresh read). */
  sleep?: (ms: number) => Promise<void>;
}

interface CacheEntry {
  at: number;
  fact?: BudgetFact;
}

export class BudgetPoller {
  readonly #options: BudgetPollerOptions;
  readonly #clock: () => number;
  readonly #cache: string;
  readonly #lock: string;
  /** Set when the CLI isn't installed: told once, then no more polls. */
  #missing = false;

  constructor(options: BudgetPollerOptions) {
    this.#options = options;
    this.#clock = options.clock ?? Date.now;
    const account = createHash("sha256")
      .update(options.account ?? "")
      .digest("hex")
      .slice(0, 12);
    const base = path.join(options.dir, `budget-${options.source}-${account}`);
    this.#cache = `${base}.json`;
    this.#lock = `${base}.lock`;
  }

  /**
   * The account's budget: the cached reading while it is fresh (another
   * bridge's, or this one's), else a new one. Undefined when the CLI has
   * none (or another bridge is polling and nothing is cached yet).
   *
   * `maxAgeMs`: a reading at most this old, or none (the runner's check of an API's refusal,
   * src/runner/refusals.ts). While another bridge polls, it waits for that poll (up to about a
   * run's time) rather than take an older reading.
   */
  async read(options: { maxAgeMs?: number } = {}): Promise<BudgetFact | undefined> {
    if (this.#missing) {
      return undefined;
    }
    const fresh = options.maxAgeMs !== undefined;
    // A little short of the interval, so the poll that set it doesn't make the next one wait a round.
    const maxAge = options.maxAgeMs ?? this.#options.everyMs * 0.9;
    for (let waited = 0; ; waited++) {
      const now = this.#clock();
      const cached = await this.#readCache();
      if (cached !== undefined && now - cached.at < maxAge) {
        return cached.fact;
      }
      if (await this.#takeLock(now)) {
        break;
      }
      if (!fresh) {
        return cached?.fact;
      }
      if (waited >= LOCK_WAITS) {
        this.#options.log(
          `no fresh ${this.#options.source} budget reading: another poll held the lock too long`,
        );
        return undefined;
      }
      await (this.#options.sleep ?? sleep)(LOCK_WAIT_MS);
    }
    try {
      let fact: BudgetFact | undefined;
      try {
        fact = await this.#poll();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          this.#missing = true;
          this.#options.log(`no ${this.#options.source} CLI on PATH: the budget is not polled`);
          return undefined;
        }
        this.#options.log(
          `reading the ${this.#options.source} budget failed: ${(error as Error).message}`,
        );
      }
      // A failure is cached too: the other sessions don't each try again this round.
      await this.#writeCache({ at: this.#clock(), ...(fact !== undefined && { fact }) });
      return fact;
    } finally {
      await unlink(this.#lock).catch(() => undefined);
    }
  }

  async #poll(): Promise<BudgetFact | undefined> {
    if (this.#options.source === "claude") {
      const run = this.#options.runClaude ?? runClaude;
      const output = await run(
        [
          "-p",
          "--safe-mode",
          "--no-session-persistence",
          "--output-format",
          "stream-json",
          "--verbose",
          "/usage",
        ],
        BUDGET_RUN_TIMEOUT_MS,
      );
      return budgetFromUsageOutput(output, this.#clock());
    }
    const result = await readCodexRateLimits(
      this.#options.spawnCodex ?? spawnCodex,
      BUDGET_RUN_TIMEOUT_MS,
    );
    return budgetFromCodex(result, this.#clock());
  }

  async #readCache(): Promise<CacheEntry | undefined> {
    let text: string;
    try {
      text = await readFile(this.#cache, "utf8");
    } catch {
      return undefined;
    }
    try {
      const value = JSON.parse(text) as Record<string, unknown>;
      if (typeof value.at !== "number" || !Number.isFinite(value.at)) {
        return undefined;
      }
      return {
        at: value.at,
        ...(value.fact !== undefined && { fact: parseBudgetFact(value.fact) }),
      };
    } catch {
      return undefined;
    }
  }

  async #writeCache(entry: CacheEntry): Promise<void> {
    const temporary = `${this.#cache}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(entry), { mode: 0o600 });
      await rename(temporary, this.#cache);
    } catch (error) {
      this.#options.log(`keeping the budget reading failed: ${(error as Error).message}`);
      await unlink(temporary).catch(() => undefined);
    }
  }

  /** Takes the lock, or says another bridge holds it (one left by a dead bridge goes). */
  async #takeLock(now: number): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const handle = await open(this.#lock, "wx", 0o600);
        await handle.close();
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          this.#options.log(`locking the budget poll failed: ${(error as Error).message}`);
          return false;
        }
      }
      const info = await stat(this.#lock).catch(() => undefined);
      if (info !== undefined && now - info.mtimeMs < STALE_LOCK_MS) {
        return false;
      }
      await unlink(this.#lock).catch(() => undefined);
    }
    return false;
  }
}

/** `claude` with these arguments, without a shell. */
export const runClaude: ClaudeRunner = (args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(
      "claude",
      args,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error !== null) {
          reject(
            Object.assign(new Error(`claude /usage: ${error.message.split("\n")[0]}`), {
              code: error.code,
            }),
          );
          return;
        }
        resolve(stdout);
      },
    );
  });

/** `codex app-server`, without a shell. */
export function spawnCodex(env?: NodeJS.ProcessEnv): CodexProcess {
  const child: ChildProcess = spawn("codex", ["app-server"], {
    stdio: ["pipe", "pipe", "ignore"],
    ...(env !== undefined && { env }),
    windowsHide: true,
  });
  let exited = false;
  const exitListeners: ((error?: Error) => void)[] = [];
  const exit = (error?: Error): void => {
    if (exited) {
      return;
    }
    exited = true;
    for (const listener of exitListeners) {
      listener(error);
    }
  };
  child.once("error", (error) => exit(error));
  child.once("exit", () => exit());
  child.stdin?.on("error", () => undefined);
  const lines = child.stdout === null ? undefined : createInterface({ input: child.stdout });
  return {
    write: (line) => {
      child.stdin?.write(`${line}\n`);
    },
    onLine: (listener) => {
      lines?.on("line", listener);
    },
    onExit: (listener) => {
      exitListeners.push(listener);
    },
    kill: () => {
      child.kill();
    },
  };
}

/**
 * Asks `codex app-server` for the account's rate limits: `initialize`, the
 * `initialized` notification, then `account/rateLimits/read`. Only that read:
 * never `account/rateLimitResetCredit/consume`, which spends a credit.
 */
export function readCodexRateLimits(
  start: () => CodexProcess,
  timeoutMs: number,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const codex = start();
    let done = false;
    const finish = (error: Error | undefined, result?: unknown): void => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      codex.kill();
      if (error !== undefined) {
        reject(error);
      } else {
        resolve(result);
      }
    };
    const timer = setTimeout(
      () => finish(new Error("codex app-server did not answer in time")),
      timeoutMs,
    );
    timer.unref?.();
    codex.onExit((error) =>
      finish(
        Object.assign(
          new Error(`codex app-server ended${error === undefined ? "" : `: ${error.message}`}`),
          { code: (error as NodeJS.ErrnoException | undefined)?.code },
        ),
      ),
    );
    codex.onLine((line) => {
      let message: Record<string, unknown>;
      try {
        const value: unknown = JSON.parse(line);
        if (value === null || typeof value !== "object" || Array.isArray(value)) {
          return;
        }
        message = value as Record<string, unknown>;
      } catch {
        return;
      }
      if (message.id === 0) {
        if (message.error !== undefined) {
          finish(new Error(`codex app-server refused initialize: ${errorText(message.error)}`));
          return;
        }
        codex.write(JSON.stringify({ method: "initialized" }));
        codex.write(JSON.stringify({ id: 1, method: "account/rateLimits/read" }));
      } else if (message.id === 1) {
        if (message.error !== undefined) {
          finish(new Error(`codex app-server: ${errorText(message.error)}`));
          return;
        }
        finish(undefined, message.result);
      }
    });
    codex.write(
      JSON.stringify({
        id: 0,
        method: "initialize",
        params: { clientInfo: { name: "teleclaude", version: "1" } },
      }),
    );
  });
}

function errorText(error: unknown): string {
  if (error !== null && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message).slice(0, 200);
  }
  return "an error";
}

/**
 * Which CLI reports the session's budget: `codex` for a session on Codex
 * models (the runner's `TELECLAUDE_PROVIDER=codex`), `claude` for one on its
 * own subscription; none for a session on an API key, another gateway or a
 * custody plan's `setup-token`.
 */
export function budgetSourceOf(
  env: Readonly<Record<string, string | undefined>>,
): BudgetSource | undefined {
  if (env.TELECLAUDE_PROVIDER === "codex") {
    return "codex";
  }
  if ((env.ANTHROPIC_API_KEY ?? "") !== "" || (env.ANTHROPIC_BASE_URL ?? "") !== "") {
    return undefined;
  }
  // On a custody plan (the runner's TELECLAUDE_PLAN) or any setup-token: `/usage` can't read
  // that token's usage (docs/design/credential-custody.md), and the poll's reading, cached by
  // config folder, would be the account-wide login's. The session's own turns report its usage.
  if ((env.TELECLAUDE_PLAN ?? "") !== "" || (env.CLAUDE_CODE_OAUTH_TOKEN ?? "") !== "") {
    return undefined;
  }
  return "claude";
}

/** The account within the OS user: the CLI's config directory. */
export function budgetAccountOf(
  source: BudgetSource,
  env: Readonly<Record<string, string | undefined>>,
): string {
  return (source === "codex" ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR) ?? "";
}
