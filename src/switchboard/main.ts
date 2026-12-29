// The teleclaude switchboard: one process per bot, started on demand by a client.
//
//   node switchboard.mjs --bot <name> [--config <path>] [--foreground] [--service]
//
// Exits 0 without doing anything if another switchboard already serves the bot
// (with --service, it waits for that one to exit and takes over instead). It never
// exits on its own once serving: only when asked to (a restart, a newer build's
// handover) or stopped by a signal. Sessions with none attached is a normal state:
// commands, inline answers, Mini Apps and jobs need none.
//
// --service: run by its service (`teleclaude service install --switchboard`, through
// `teleclaude switchboard`); implies --foreground.
//
// Unless --foreground is given, it first re-launches itself as an independent
// process and exits, so it leaves the process tree of whichever session started
// it: hosts kill a plugin's helper processes with all their descendants, and the
// switchboard is shared by every session using the bot.
import { readFileSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { defaultConfigPath, invalidBotError, loadConfig, warningsFor } from "../shared/config.js";
import { detachFromParent } from "../shared/detach.js";
import { stopLegacySidecar } from "../shared/legacy-names.js";
import { botPaths, ensureRuntimeDir } from "../shared/paths.js";
import { ownScope } from "../shared/scope.js";
import {
  defaultTelemetryDir,
  fileTracer,
  logFilePath,
  metricsFilePath,
  otlpFileSink,
  RotatingFile,
  resourceAttributes,
  tracesFilePath,
} from "../shared/telemetry/files.js";
import { Logger, type LogSink, parseLevel, textSink } from "../shared/telemetry/logger.js";
import { alertVia } from "./alert-via.js";
import { startSwitchboard } from "./app.js";
import { acquireLock, socketIsServing } from "./lock.js";
import { dataDir, MessageStore, storePath } from "./store.js";
import { describeError, Telegram } from "./telegram.js";
import { SwitchboardTelemetry } from "./telemetry.js";
import { updateLogPath } from "./update-log.js";

/** With --service, how often to look whether another switchboard still holds the lock. */
const LOCK_RETRY_MS = 5_000;

const { values } = parseArgs({
  options: {
    bot: { type: "string" },
    config: { type: "string" },
    // Accepted and ignored: the switchboard no longer exits when idle.
    "idle-timeout": { type: "string" },
    foreground: { type: "boolean" },
    service: { type: "boolean" },
  },
});

const asService = values.service === true;

if (!values.foreground && !asService) {
  detachFromParent();
}

const botName = values.bot ?? "";
const prefix = `switchboard[${botName}:${process.pid}]`;
// Until the config is read: everything to stderr (the runtime log file).
let logger = new Logger({
  level: "info",
  sinks: [textSink((line) => process.stderr.write(line), prefix, "debug")],
});
let log = logger.line;

/** The plugin's version, from its manifest next to `dist/` ("unknown" when not found). */
function pluginVersion(): string {
  try {
    const manifest = fileURLToPath(new URL("../.claude-plugin/plugin.json", import.meta.url));
    const version = (JSON.parse(readFileSync(manifest, "utf8")) as { version?: unknown }).version;
    return typeof version === "string" ? version : "unknown";
  } catch {
    return "unknown";
  }
}

/** The command SDK bundle next to this one (dist/command-sdk.mjs), when the build has it. */
function commandSdk(): string | undefined {
  try {
    const file = fileURLToPath(new URL("./command-sdk.mjs", import.meta.url));
    return statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

async function main(): Promise<number> {
  if (botName === "") {
    log("usage: switchboard --bot <name> [--config <path>] [--foreground] [--service]");
    return 2;
  }

  const config = await loadConfig(values.config ?? defaultConfigPath());
  const invalid = invalidBotError(config, botName);
  if (invalid !== undefined) {
    log(invalid.message);
    return 2;
  }
  const bot = config.bots.get(botName);
  if (bot === undefined) {
    log(`no bot "${botName}" in the configuration`);
    return 2;
  }

  if (bot.remote !== undefined) {
    log(
      `${botName} is a remote bot: its switchboard is ${
        bot.remote.ssh !== undefined
          ? `on ${bot.remote.ssh.destination}, reached over ssh`
          : `another user's (${bot.remote.socket})`
      }`,
    );
    return 2;
  }

  // From here on: OpenTelemetry log records to a rotating file, and warnings
  // and errors also to stderr (the runtime log, for crashes).
  const telemetry = bot.telemetry;
  const sinks: LogSink[] = [textSink((line) => process.stderr.write(line), prefix, "warn")];
  const dir = telemetry.dir ?? defaultTelemetryDir();
  const resource = resourceAttributes({
    "service.name": "teleclaude-switchboard",
    "service.version": pluginVersion(),
    "service.instance.id": `${hostname()}:${process.pid}`,
    "teleclaude.bot": bot.name,
    "telegram.environment": bot.environment,
    "process.pid": process.pid,
  });
  const scope = { name: "teleclaude.switchboard", version: pluginVersion() };
  /** A rotating OTLP file in the telemetry folder, or nothing (with a warning) when it can't be made. */
  const otlpFile = (file: string): RotatingFile | undefined => {
    try {
      return new RotatingFile({ file, maxBytes: telemetry.logMaxBytes, keep: telemetry.logFiles });
    } catch (error) {
      process.stderr.write(
        `${new Date().toISOString()} ${prefix} warn: no telemetry file ${file}: ${(error as Error).message}\n`,
      );
      return undefined;
    }
  };
  const logFile = otlpFile(logFilePath(dir, bot.fileKey));
  if (logFile !== undefined) {
    sinks.push(otlpFileSink(logFile, resource, scope));
  }
  logger = new Logger({
    level: parseLevel(process.env.TELECLAUDE_LOG_LEVEL) ?? telemetry.logLevel,
    includeNames: telemetry.includeNames,
    secrets: [bot.token.reveal()],
    sinks,
  }).child("switchboard");
  log = logger.line;
  logger.info("switchboard.start", "switchboard starting", { version: pluginVersion() });
  if (values["idle-timeout"] !== undefined) {
    logger.warn(
      "switchboard.deprecated",
      "--idle-timeout is ignored: the switchboard no longer exits when no session is attached",
    );
  }
  for (const warning of warningsFor(config, bot.name)) {
    logger.warn("config.unknown-key", warning);
  }
  // Sibling bots set aside as invalid don't stop this one; they are noted.
  for (const [name, reason] of config.invalidBots ?? []) {
    logger.warn("config.invalid-bot", `bot "${name}" is set aside: ${reason}`);
  }
  // alerts.via: the other bot that tells the owner when Telegram's flood control mutes this one.
  const via = alertVia(bot, config.bots);
  if (via !== undefined && "problem" in via) {
    logger.warn("config.alerts-via", `${via.problem}; a long flood wait is only logged`);
  }

  // Metrics snapshots and (when enabled) spans, each to its own OTLP file.
  const redactor = logger;
  const metrics = new SwitchboardTelemetry({
    includeUserIds: telemetry.includeUserIds,
    tracer: fileTracer({
      telemetry: { ...telemetry, dir },
      file: (folder) => tracesFilePath(folder, bot.fileKey),
      resource,
      scope,
      redact: (text) => redactor.redact(text),
      warn: (line) => process.stderr.write(`${new Date().toISOString()} ${prefix} warn: ${line}\n`),
    }),
  });
  metrics.observe({
    storeBytes: () => {
      try {
        return statSync(storePath(bot.fileKey)).size;
      } catch {
        return undefined;
      }
    },
  });
  if (telemetry.metrics) {
    const metricsFile = otlpFile(metricsFilePath(dir, bot.fileKey));
    if (metricsFile !== undefined) {
      metrics.startWriting(
        (line) => metricsFile.append(line),
        resource,
        scope,
        telemetry.metricsIntervalMs,
      );
    }
  }

  await ensureRuntimeDir();
  const paths = botPaths(bot.fileKey);
  // A sidecar left from before the rename would keep the lock (and poll Telegram):
  // stopped before the lock is taken (legacy-names.ts).
  try {
    const replaced = await stopLegacySidecar(bot.name, paths);
    if (replaced !== undefined) {
      logger.info("switchboard.handover", replaced);
    }
  } catch (error) {
    logger.warn(
      "switchboard.handover",
      `could not stop the old sidecar: ${(error as Error).message}`,
    );
  }
  const takeLock = () =>
    acquireLock(paths.lock, { isServing: () => socketIsServing(paths.socket) });
  let lock = await takeLock();
  if (lock === undefined && !asService) {
    logger.info("switchboard.duplicate", "another switchboard serves this bot; exiting");
    return 0;
  }
  if (lock === undefined) {
    // Its service's: a switchboard started before the service was installed (or by an older
    // build) still serves the bot; take over once it exits, rather than exit and be restarted.
    logger.info(
      "switchboard.duplicate",
      "another switchboard serves this bot; taking over once it exits",
    );
    let stop = false;
    const giveUp = () => {
      stop = true;
    };
    process.once("SIGTERM", giveUp);
    process.once("SIGINT", giveUp);
    while (lock === undefined && !stop) {
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
      lock = stop ? undefined : await takeLock();
    }
    process.off("SIGTERM", giveUp);
    process.off("SIGINT", giveUp);
    if (lock === undefined) {
      return 0;
    }
    logger.info("switchboard.takeover", "the other switchboard exited; taking over");
  }
  const held = lock;

  try {
    // We hold the lock, so whatever socket file is there is stale.
    await rm(paths.socket, { force: true });
    const store = MessageStore.open(storePath(bot.fileKey));
    let shutdown: () => void = () => {};
    const stopped = new Promise<void>((resolve) => {
      shutdown = resolve;
    });

    // The systemd scope the launcher started us in, if any (Linux only).
    let scope: string | undefined;
    try {
      scope = ownScope(readFileSync("/proc/self/cgroup", "utf8"));
    } catch {
      scope = undefined;
    }
    logger.info(
      "switchboard.scope",
      asService
        ? "running as its service"
        : scope === undefined
          ? "running without a scope of its own"
          : `running in ${scope}`,
    );
    const switchboard = await startSwitchboard({
      ...(scope !== undefined && { scope }),
      ...(asService && { service: true }),
      bot,
      telegram: new Telegram(bot.token, logger.child("telegram").line, {
        environment: bot.environment,
        ...(bot.telegram?.apiRoot !== undefined && { apiRoot: bot.telegram.apiRoot }),
        ...(bot.telegram?.budget !== undefined && { budget: bot.telegram.budget }),
        telemetry: metrics,
        events: logger.child("telegram"),
      }),
      telemetry: metrics,
      store,
      socketPath: paths.socket,
      // Read in either mode, for what a webhook run left undone.
      updateLogFile: updateLogPath(dataDir(), bot.fileKey),
      onShutdown: (by, reason) => {
        logger.info("switchboard.shutdown", "restart requested; exiting", {
          by,
          ...(reason !== undefined && { reason }),
        });
        shutdown();
      },
      log: logger.child("app").line,
      logger: logger.child("app"),
      ...(via !== undefined && "send" in via && { alertVia: via.send }),
      ...(commandSdk() !== undefined && { commandSdkPath: commandSdk() as string }),
    });
    logger.info("switchboard.serving", "serving the socket", { socket: paths.socket });
    process.once("SIGTERM", () => shutdown());
    process.once("SIGINT", () => shutdown());

    await stopped;
    await switchboard.stop();
    metrics.close();
    store.close();
    await rm(paths.socket, { force: true });
    return 0;
  } finally {
    await held.release();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    logger.error("switchboard.fatal", `fatal: ${describeError(error)}`);
    process.exit(1);
  },
);
