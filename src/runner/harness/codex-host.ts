/**
 * What the Codex adapter knows of the machine Codex runs on: how it starts a command (so the
 * stall checks can find and kill one; src/runner/processes.ts), and where the account's limits
 * are read: `codex app-server`'s `account/rateLimits/read`, through the bridges' shared cache
 * (src/bridge/budget.ts).
 */

import { BudgetPoller } from "../../bridge/budget.js";
import { ensureRuntimeDir } from "../../shared/paths.js";
import type { Tracer } from "../../shared/telemetry/traces.js";
import { harnessProcesses } from "../processes.js";
import { budgetTracing } from "../traces.js";
import type { HarnessLimits, HarnessProcesses } from "./events.js";

/** Codex's processes as the stall checks see them: finding and killing a command. */
export function codexProcesses(): HarnessProcesses {
  return harnessProcesses();
}

/**
 * Codex's readings of the account's limits, for the session's environment (`CODEX_HOME` names
 * the account): its budget, which ends a usage-limit pause early, and a fresh reading for the
 * check of a refusal. Only Codex's own: a session in Codex is on Codex's account. None on a
 * custody plan (`TELECLAUDE_PLAN`): the read would be of the sign-in in `CODEX_HOME`, not the
 * plan's; the session's own turns report its limits.
 */
export function codexLimits(
  env: () => Readonly<Record<string, string | undefined>>,
  everyMs: number,
  log: (line: string) => void,
  tracer?: () => Tracer,
): HarnessLimits {
  let poller: Promise<BudgetPoller> | undefined;
  const read = async (maxAgeMs?: number) => {
    if ((env().TELECLAUDE_PLAN ?? "") !== "") {
      return undefined;
    }
    poller ??= ensureRuntimeDir().then(
      (dir) =>
        new BudgetPoller({
          source: "codex",
          dir,
          account: env().CODEX_HOME ?? "",
          everyMs,
          log,
          ...budgetTracing(tracer),
        }),
      (error: unknown) => {
        poller = undefined;
        throw error;
      },
    );
    return (await poller).read(maxAgeMs === undefined ? {} : { maxAgeMs });
  };
  return {
    budget: () => read(),
    limits: async (source, maxAgeMs) => (source === "codex" ? read(maxAgeMs) : undefined),
  };
}
