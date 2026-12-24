// The per-session bridge, spawned by the teleclaude mod for each Claude Code
// session. Writes one JSON value per line to stdout (see BridgeOutput).
//
//   node bridge.mjs --session <id> --label <label> [--project <dir>] [--bot <name>]
import { statSync } from "node:fs";
import { parseArgs } from "node:util";
import { SwitchboardConnection } from "../shared/client.js";
import { DEFAULT_FACTS } from "../shared/config.js";
import { exitFlushed } from "../shared/exit.js";
import { measureDirSize, measureDisk, measureLoad } from "../shared/measure-facts.js";
import { encode } from "../shared/ndjson.js";
import { ensureRuntimeDir } from "../shared/paths.js";
import { restartSwitchboard } from "../shared/restart.js";
import {
  connectOrStartSwitchboard,
  resolveTarget,
  switchboardScript,
} from "../shared/switchboard.js";
import { traceProcessRequests } from "../shared/telemetry/process.js";
import { SwitchboardUpgrader } from "../shared/upgrade.js";
import { readBuild } from "../shared/version.js";
import { type BridgeOutput, REMOTE_RETRY_DELAYS_MS, runBridge } from "./bridge.js";
import { BudgetPoller, budgetAccountOf, budgetSourceOf } from "./budget.js";
import { FactsReporter } from "./facts.js";
import { bridgeTracer, budgetTracing, tracedBridgeConnection } from "./traces.js";

/** When this build was installed: the switchboard script's mtime, if it can be read. */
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

  const log = (line: string): void => {
    process.stderr.write(`teleclaude bridge (${target.bot.name}): ${line}\n`);
  };
  // Its spans (docs/observability.md#traces), while its bot writes traces: every request to a
  // switchboard (the upgrader's too) in a client span, the events in consumer spans, the polls.
  const tracer = bridgeTracer({
    telemetry: target.bot.telemetry,
    bot: target.bot.fileKey,
    session: sessionId,
    version: readBuild().version,
    warn: log,
  });
  traceProcessRequests(() => tracer);

  // A switchboard on an older build than this bridge is replaced by this build.
  const upgrader = new SwitchboardUpgrader({
    own: readBuild(),
    ...installedAt(switchboardScript()),
    status: async () => {
      const connection = await SwitchboardConnection.connect(target.paths.socket);
      try {
        const reply = await connection.request({ type: "status", sessionId });
        if (reply.status === undefined) {
          throw new Error("the switchboard sent no status");
        }
        return reply.status;
      } finally {
        connection.close();
      }
    },
    restart: async (reason) => {
      await restartSwitchboard(target.paths, { sessionId, reason });
    },
    // The config as it reads now, which the switchboard started next reads.
    cannotStart: async () => {
      try {
        await resolveTarget(values.project, target.bot.name);
        return undefined;
      } catch (error) {
        return (error as Error).message;
      }
    },
    log: (line) => process.stderr.write(`teleclaude bridge (${target.bot.name}): ${line}\n`),
  });

  // The periodic facts of the session's host and directory (docs/design/session-metadata.md).
  const factsConfig = target.bot.facts ?? DEFAULT_FACTS;
  const directory = values.project || process.cwd();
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
          ...budgetTracing(() => tracer),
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
      const connection = await connectOrStartSwitchboard(target);
      if (target.bot.remote !== undefined) {
        // Another user's switchboard: its owner upgrades it, never a session of this user.
        return tracedBridgeConnection(() => tracer, connection);
      }
      const outcome = await upgrader.check().catch((error: unknown) => {
        connection.close();
        throw error;
      });
      if (outcome !== "restarted") {
        return tracedBridgeConnection(() => tracer, connection);
      }
      connection.close();
      return tracedBridgeConnection(() => tracer, await connectOrStartSwitchboard(target));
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
  (code) => exitFlushed(code),
  (error: unknown) => {
    emit({ type: "error", message: (error as Error).message });
    return exitFlushed(1);
  },
);
