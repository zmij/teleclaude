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
import { rm } from "node:fs/promises";
import { parseArgs } from "node:util";
import { defaultConfigPath, loadConfig } from "../shared/config.js";
import { detachFromParent } from "../shared/detach.js";
import { botPaths, ensureRuntimeDir } from "../shared/paths.js";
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
const log = (line: string): void => {
  process.stderr.write(`${new Date().toISOString()} sidecar[${botName}:${process.pid}] ${line}\n`);
};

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

  await ensureRuntimeDir();
  const paths = botPaths(bot.name);
  const lock = await acquireLock(paths.lock, { isServing: () => socketIsServing(paths.socket) });
  if (lock === undefined) {
    log("another sidecar serves this bot; exiting");
    return 0;
  }

  try {
    // We hold the lock, so whatever socket file is there is stale.
    await rm(paths.socket, { force: true });
    const store = MessageStore.open(storePath(bot.name));
    let shutdown: () => void = () => {};
    const stopped = new Promise<void>((resolve) => {
      shutdown = resolve;
    });

    const sidecar = await startSidecar({
      bot,
      telegram: new Telegram(bot.token, log),
      store,
      socketPath: paths.socket,
      idleTimeoutMs: idleTimeoutS * 1000,
      onIdle: () => {
        log("no sessions; exiting");
        shutdown();
      },
      onShutdown: (by) => {
        log(`restart requested by ${by}; exiting`);
        shutdown();
      },
      log,
    });
    log(`serving ${paths.socket}`);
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
    log(`fatal: ${describeError(error)}`);
    process.exit(1);
  },
);
