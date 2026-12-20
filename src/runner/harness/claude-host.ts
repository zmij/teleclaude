/**
 * What the Claude adapter knows of the machine claude runs on: how it starts a Bash call's
 * command (so the stall checks can find and kill one), and where an account's limits are read
 * (the bridges' shared `/usage` cache, or Codex's CLI for a session on the Codex proxy).
 */

import { setTimeout as delay } from "node:timers/promises";
import { BudgetPoller, budgetAccountOf, budgetSourceOf } from "../../bridge/budget.js";
import type { BudgetFact, BudgetSource } from "../../shared/budget.js";
import { ensureRuntimeDir } from "../../shared/paths.js";
import { descendants, killTool, matchTool, systemProcessTable } from "../processes.js";
import type { HarnessLimits, HarnessProcesses } from "./events.js";

/**
 * The account's budget as the session's bridges read it (src/bridge/budget.ts),
 * sharing their cache: a usage-limit pause ends early on a reading that shows
 * usage available. None for a session without a subscription to read.
 */
export function budgetReader(
  env: Readonly<Record<string, string | undefined>>,
  everyMs: number,
  log: (line: string) => void,
): (() => Promise<BudgetFact | undefined>) | undefined {
  const source = budgetSourceOf(env);
  if (source === undefined) {
    return undefined;
  }
  let poller: Promise<BudgetPoller> | undefined;
  return async () => {
    poller ??= ensureRuntimeDir().then(
      (dir) =>
        new BudgetPoller({ source, dir, account: budgetAccountOf(source, env), everyMs, log }),
      (error: unknown) => {
        poller = undefined;
        throw error;
      },
    );
    return (await poller).read();
  };
}

/** What the Codex proxy's environment adds (proxy.ts codexEnv) that says "not a subscription". */
const CODEX_ONLY_ENV = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "TELECLAUDE_PROVIDER"];

/**
 * Fresh readings of an account's limits, for the runner's check of an API's refusal
 * (refusals.ts): a poller per source and account, sharing the bridges' cache and lock. The
 * source is the provider's at the refusal (a session can move between them): Codex's CLI, or
 * claude's `/usage` for the environment without the proxy's. None when that environment has no
 * subscription to read (an API key, a gateway, a custody plan).
 */
export function limitsReader(
  env: () => Readonly<Record<string, string | undefined>>,
  everyMs: number,
  log: (line: string) => void,
): (source: BudgetSource, maxAgeMs: number) => Promise<BudgetFact | undefined> {
  const pollers = new Map<string, BudgetPoller>();
  return async (source, maxAgeMs) => {
    const base = env();
    let sourceEnv: Record<string, string | undefined>;
    if (source === "codex") {
      sourceEnv = { ...base, TELECLAUDE_PROVIDER: "codex" };
    } else {
      sourceEnv = { ...base };
      if (base.TELECLAUDE_PROVIDER === "codex") {
        for (const key of CODEX_ONLY_ENV) {
          delete sourceEnv[key];
        }
      }
    }
    if (budgetSourceOf(sourceEnv) !== source) {
      return undefined;
    }
    const account = budgetAccountOf(source, sourceEnv);
    const key = `${source}\n${account}`;
    let poller = pollers.get(key);
    if (poller === undefined) {
      poller = new BudgetPoller({ source, dir: await ensureRuntimeDir(), account, everyMs, log });
      pollers.set(key, poller);
    }
    return poller.read({ maxAgeMs });
  };
}

/** claude's processes as the stall checks see them: finding and killing a Bash call's command. */
export function claudeProcesses(): HarnessProcesses {
  const table = systemProcessTable();
  return {
    find: async (claudePid: number, command: string) => {
      const procs = await table.list();
      const args = new Map<number, string>();
      for (const proc of descendants(procs, claudePid)) {
        const line = await table.args(proc.pid);
        if (line !== undefined) {
          args.set(proc.pid, line);
        }
      }
      return matchTool(procs, args, claudePid, command).kind;
    },
    kill: (claudePid: number, command: string) =>
      killTool(
        {
          table,
          signal: (pid, signal) => {
            process.kill(pid, signal);
          },
          sleep: (ms) => delay(ms),
        },
        claudePid,
        command,
      ),
  };
}

/** claude's readings of the account's limits, for an environment read when the session starts. */
export function claudeLimits(
  env: () => Readonly<Record<string, string | undefined>>,
  everyMs: number,
  log: (line: string) => void,
): HarnessLimits {
  const budget = budgetReader(env(), everyMs, log);
  return { ...(budget !== undefined && { budget }), limits: limitsReader(env, everyMs, log) };
}
