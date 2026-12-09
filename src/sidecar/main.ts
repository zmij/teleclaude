// The teleclaude sidecar: one process per bot, started on demand by a client.
//
//   node sidecar.mjs --bot <name> [--config <path>] [--idle-timeout <seconds>] [--foreground]
//
// Exits 0 without doing anything if another sidecar already serves the bot,
// and after the idle timeout once no session is connected.
//
// Unless --foreground is given, it first re-launches itself as an independent
// process and exits, so it leaves the process tree of whichever session started
// it: hosts kill a plugin's helper processes with all their descendants, and the
// sidecar is shared by every session using the bot.
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { defaultConfigPath, loadConfig } from "../shared/config.js";
import { detachFromParent } from "../shared/detach.js";
import { botPaths, ensureRuntimeDir } from "../shared/paths.js";
import {
  defaultTelemetryDir,
  logFilePath,
  otlpFileSink,
  RotatingFile,
  resourceAttributes,
} from "../shared/telemetry/files.js";
import { Logger, type LogSink, parseLevel, textSink } from "../shared/telemetry/logger.js";
import { startSidecar } from "./app.js";
import { acquireLock, socketIsServing } from "./lock.js";
import { MessageStore, storePath } from "./store.js";
import { describeError, Telegram } from "./telegram.js";

const DEFAULT_IDLE_TIMEOUT_S = 15 * 60;

const { values } = parseArgs({
  options: {
    bot: { type: "string" },
    config: { type: "string" },
    "idle-timeout": { type: "string" },
    foreground: { type: "boolean" },
  },
});

if (!values.foreground) {
  detachFromParent();
}

const botName = values.bot ?? "";
const prefix = `sidecar[${botName}:${process.pid}]`;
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

async function main(): Promise<number> {
  if (botName === "") {
    log("usage: sidecar --bot <name> [--config <path>] [--idle-timeout <seconds>]");
    return 2;
  }
  const idleTimeoutS = Number(values["idle-timeout"] ?? DEFAULT_IDLE_TIMEOUT_S);
  if (!Number.isFinite(idleTimeoutS) || idleTimeoutS <= 0) {
    log("--idle-timeout must be a positive number of seconds");
    return 2;
  }

  const config = await loadConfig(values.config ?? defaultConfigPath());
  const bot = config.bots.get(botName);
  if (bot === undefined) {
    log(`no bot "${botName}" in the configuration`);
    return 2;
  }

  // From here on: OpenTelemetry log records to a rotating file, and warnings
  // and errors also to stderr (the runtime log, for crashes).
  const telemetry = bot.telemetry;
  const sinks: LogSink[] = [textSink((line) => process.stderr.write(line), prefix, "warn")];
  const dir = telemetry.dir ?? defaultTelemetryDir();
  try {
    const file = new RotatingFile({
      file: logFilePath(dir, bot.fileKey),
      maxBytes: telemetry.logMaxBytes,
      keep: telemetry.logFiles,
    });
    const resource = resourceAttributes({
      "service.name": "teleclaude-sidecar",
      "service.version": pluginVersion(),
      "service.instance.id": `${hostname()}:${process.pid}`,
      "teleclaude.bot": bot.name,
      "telegram.environment": bot.environment,
      "process.pid": process.pid,
    });
    sinks.push(
      otlpFileSink(file, resource, { name: "teleclaude.sidecar", version: pluginVersion() }),
    );
  } catch (error) {
    process.stderr.write(
      `${new Date().toISOString()} ${prefix} warn: no telemetry file in ${dir}: ${(error as Error).message}\n`,
    );
  }
  logger = new Logger({
    level: parseLevel(process.env.TELECLAUDE_LOG_LEVEL) ?? telemetry.logLevel,
    includeNames: telemetry.includeNames,
    secrets: [bot.token.reveal()],
    sinks,
  }).child("sidecar");
  log = logger.line;
  logger.info("sidecar.start", "sidecar starting", { version: pluginVersion() });

  await ensureRuntimeDir();
  const paths = botPaths(bot.fileKey);
  const lock = await acquireLock(paths.lock, { isServing: () => socketIsServing(paths.socket) });
  if (lock === undefined) {
    logger.info("sidecar.duplicate", "another sidecar serves this bot; exiting");
    return 0;
  }

  try {
    // We hold the lock, so whatever socket file is there is stale.
    await rm(paths.socket, { force: true });
    const store = MessageStore.open(storePath(bot.fileKey));
    let shutdown: () => void = () => {};
    const stopped = new Promise<void>((resolve) => {
      shutdown = resolve;
    });

    const sidecar = await startSidecar({
      bot,
      telegram: new Telegram(bot.token, logger.child("telegram").line, {
        environment: bot.environment,
      }),
      store,
      socketPath: paths.socket,
      idleTimeoutMs: idleTimeoutS * 1000,
      onIdle: () => {
        logger.info("sidecar.idle", "no sessions; exiting");
        shutdown();
      },
      onShutdown: (by) => {
        logger.info("sidecar.shutdown", "restart requested; exiting", { by });
        shutdown();
      },
      log: logger.child("app").line,
      logger: logger.child("app"),
    });
    logger.info("sidecar.serving", "serving the socket", { socket: paths.socket });
    process.once("SIGTERM", () => shutdown());
    process.once("SIGINT", () => shutdown());

    await stopped;
    await sidecar.stop();
    store.close();
    await rm(paths.socket, { force: true });
    return 0;
  } finally {
    await lock.release();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    logger.error("sidecar.fatal", `fatal: ${describeError(error)}`);
    process.exit(1);
  },
);
