// The per-session bridge, spawned by the teleclaude mod for each Claude Code
// session. Writes one JSON value per line to stdout (see BridgeOutput).
//
//   node bridge.mjs --session <id> --label <label> [--project <dir>] [--bot <name>]
import { statSync } from "node:fs";
import { parseArgs } from "node:util";
import { SidecarConnection } from "../shared/client.js";
import { DEFAULT_FACTS } from "../shared/config.js";
import { measureDirSize, measureDisk, measureLoad } from "../shared/measure-facts.js";
import { encode } from "../shared/ndjson.js";
import { ensureRuntimeDir } from "../shared/paths.js";
import { restartSidecar } from "../shared/restart.js";
import { connectOrStartSidecar, resolveTarget, sidecarScript } from "../shared/sidecar.js";
import { SidecarUpgrader } from "../shared/upgrade.js";
import { readBuild } from "../shared/version.js";
import { type BridgeOutput, REMOTE_RETRY_DELAYS_MS, runBridge } from "./bridge.js";
import { BudgetPoller, budgetAccountOf, budgetSourceOf } from "./budget.js";
import { FactsReporter } from "./facts.js";

/** When this build was installed: the sidecar script's mtime, if it can be read. */
function installedAt(script: string): { ownInstalledAt?: number } {
  try {
    return { ownInstalledAt: statSync(script).mtimeMs };
  } catch {
    return {};
  }
}

const { values } = parseArgs({
  options: {
    session: { type: "string" },
    label: { type: "string" },
    project: { type: "string" },
    bot: { type: "string" },
  },
});

const emit = (output: BridgeOutput): void => {
  process.stdout.write(encode(output));
};

async function main(): Promise<number> {
  const sessionId = values.session;
  if (!sessionId) {
    emit({ type: "error", message: "bridge: --session is required" });
    return 2;
  }
  const target = await resolveTarget(values.project, values.bot);
  const remote = target.bot.remote !== undefined;
  emit({ type: "target", bot: target.bot.name, remote });
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort());
  process.once("SIGINT", () => controller.abort());

  // The mod ends the bridge with the session; if the session's process dies
  // without doing so, the bridge is re-parented and notices here.
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) {
      controller.abort();
    }
  }, 2000).unref();

  // A sidecar on an older build than this bridge is replaced by this build.
  const upgrader = new SidecarUpgrader({
    own: readBuild(),
    ...installedAt(sidecarScript()),
    status: async () => {
      const connection = await SidecarConnection.connect(target.paths.socket);
      try {
        const reply = await connection.request({ type: "status", sessionId });
        if (reply.status === undefined) {
          throw new Error("the sidecar sent no status");
        }
        return reply.status;
      } finally {
        connection.close();
      }
    },
    restart: async (reason) => {
      await restartSidecar(target.paths, { sessionId, reason });
    },
    log: (line) => process.stderr.write(`teleclaude bridge (${target.bot.name}): ${line}\n`),
  });

  // The periodic facts of the session's host and directory (docs/design/session-metadata.md).
  const factsConfig = target.bot.facts ?? DEFAULT_FACTS;
  const directory = values.project || process.cwd();
  const log = (line: string): void => {
    process.stderr.write(`teleclaude bridge (${target.bot.name}): ${line}\n`);
  };
  // The account's budget, from the session's own CLI: one poll per account on this machine.
  const budgetSource = budgetSourceOf(process.env);
  const budgetDir =
    budgetSource === undefined
      ? undefined
      : await ensureRuntimeDir().catch((error: unknown) => {
          log(`the budget is not polled: ${(error as Error).message}`);
          return undefined;
        });
  const budget =
    budgetSource === undefined || budgetDir === undefined
      ? undefined
      : new BudgetPoller({
          source: budgetSource,
          dir: budgetDir,
          account: budgetAccountOf(budgetSource, process.env),
          everyMs: factsConfig.budgetEveryMs,
          log,
        });
  const facts = new FactsReporter({
    everyMs: factsConfig.everyMs,
    dirSizeEveryMs: factsConfig.dirSizeEveryMs,
    budgetEveryMs: factsConfig.budgetEveryMs,
    measure: {
      load: measureLoad,
      disk: (now) => measureDisk(directory, now),
      dirSize: (signal) =>
        measureDirSize(directory, { budgetMs: factsConfig.dirSizeBudgetMs, signal }),
      ...(budget !== undefined && { budget: () => budget.read() }),
    },
    log,
  });
  facts.start();

  await runBridge({
    bot: target.bot.name,
    sessionId,
    label: values.label || sessionId,
    onRegistered: (connection) => {
      void facts.connected(async (measured) => {
        await connection.request({ type: "session-facts", sessionId, facts: measured });
      });
    },
    connect: async () => {
      const connection = await connectOrStartSidecar(target);
      if (target.bot.remote !== undefined) {
        // Another user's sidecar: its owner upgrades it, never a session of this user.
        return connection;
      }
      const outcome = await upgrader.check().catch((error: unknown) => {
        connection.close();
        throw error;
      });
      if (outcome !== "restarted") {
        return connection;
      }
      connection.close();
      return connectOrStartSidecar(target);
    },
    emit: (output) => {
      emit(output);
      if (output.type === "event" && output.event.type === "attached") {
        void facts.attached();
      }
    },
    ...(remote && { retryDelaysMs: REMOTE_RETRY_DELAYS_MS }),
    signal: controller.signal,
  });
  facts.stop();
  upgrader.stop();
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    emit({ type: "error", message: (error as Error).message });
    process.exit(1);
  },
);
