/**
 * `teleclaude envoy run`: the envoy process itself. Started on demand (by `teleclaude envoy login`
 * and by a runner whose bots use an account), detached in a systemd scope of its own where it can,
 * or run as a user service; one runs per OS user, which a lock in the runtime folder makes sure of.
 */
import { watch } from "node:fs";
import { appendFile, chmod, lstat, mkdir, readFile, rename, rm } from "node:fs/promises";
import { homedir, hostname, userInfo } from "node:os";
import { SwitchboardConnection } from "../shared/client.js";
import { defaultConfigPath, loadConfig } from "../shared/config.js";
import { replaceFile } from "../shared/config-edit.js";
import { envoyPaths, envoyRuntimePaths } from "../shared/envoy.js";
import { ensureRuntimeDir } from "../shared/paths.js";
import { targetPaths } from "../shared/switchboard.js";
import { configuredTracing } from "../shared/telemetry/configured.js";
import { envoyTracesFilePath, fileTracer, resourceAttributes } from "../shared/telemetry/files.js";
import { traceProcessRequests } from "../shared/telemetry/process.js";
import type { Tracer } from "../shared/telemetry/traces.js";
import { readBuild } from "../shared/version.js";
import { acquireLock, socketIsServing } from "../switchboard/lock.js";
import { Envoy, type EnvoyFiles, envoyServer, serveEnvoy } from "./envoy.js";
import { diskLibraryLoaderDeps, libraryLoader } from "./library.js";
import { type LinkConnection, Links } from "./links.js";
import { mtcuteLibrary } from "./mtcute.js";
import type { TelegramLibrary } from "./telegram.js";

/** The envoy's files as they are on disk. */
export const diskEnvoyFiles: EnvoyFiles = {
  read: async (file) => {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  },
  facts: async (file) => {
    try {
      const info = await lstat(file);
      return {
        kind: info.isSymbolicLink()
          ? "link"
          : info.isDirectory()
            ? "dir"
            : info.isFile()
              ? "file"
              : "other",
        mode: info.mode & 0o777,
        uid: info.uid,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  },
  write: (file, text) => replaceFile(file, text, 0o600),
  append: (file, text) => appendFile(file, text, { mode: 0o600 }),
  // Never follows a link: a link in its place goes, not what it points at.
  remove: (file) => rm(file, { force: true }),
  mkdir: async (dir) => {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  },
  // rename(2) would replace an empty folder in its place: refused instead.
  rename: async (from, to) => {
    if ((await lstat(to).catch(() => undefined)) !== undefined) {
      throw new Error(`${to} is there already`);
    }
    await rename(from, to);
  },
  removeTree: (dir) => rm(dir, { recursive: true, force: true }),
};

/**
 * The envoy's spans (docs/observability.md#traces), to `envoy.traces.jsonl` in the telemetry
 * folder: on when the config's top-level `telemetry:` or one of its bots' writes traces (the first
 * such section's folder and rotation), as the custodian's. A config that can't be read: none.
 */
async function envoyTracer(version: string, log: (line: string) => void): Promise<Tracer> {
  const telemetry = await configuredTracing(undefined, log);
  const host = hostname();
  const user = userInfo().username;
  return fileTracer({
    telemetry,
    file: envoyTracesFilePath,
    resource: resourceAttributes({
      "service.name": "teleclaude-envoy",
      "service.version": version,
      "service.instance.id": `${host}:${process.pid}`,
      "host.name": host,
      "process.owner": user,
      "process.pid": process.pid,
    }),
    scope: { name: "teleclaude.envoy", version },
    warn: log,
  });
}

/**
 * A bot's switchboard, as the envoy links to it: this user's own, on this host, on its private
 * socket; never started from here. The config is read at each link, so a new bot counts.
 */
async function connectBot(name: string): Promise<LinkConnection> {
  const config = await loadConfig(defaultConfigPath());
  const bot = config.bots.get(name);
  if (bot === undefined) {
    throw new Error(`there is no bot ${name} in the config`);
  }
  if (bot.remote !== undefined) {
    throw new Error(
      `${name}'s switchboard is another OS user's or on another host: the envoy links only to its own user's`,
    );
  }
  return SwitchboardConnection.connect(targetPaths(bot).socket);
}

/** Runs the envoy until it is stopped; the exit code. */
export async function runEnvoy(): Promise<number> {
  const log = (line: string): void => {
    process.stderr.write(`[envoy] ${new Date().toISOString()} ${line}\n`);
  };
  const uid = process.getuid?.();
  if (uid === undefined) {
    log("this platform has no user ids: the envoy can't check its files' owner");
    return 2;
  }
  // Whatever it or the library makes (the database, its journal, the audit log) is the user's alone.
  process.umask(0o077);
  const runtime = await ensureRuntimeDir();
  const paths = envoyRuntimePaths(runtime);
  const lock = await acquireLock(paths.lock, { isServing: () => socketIsServing(paths.socket) });
  if (lock === undefined) {
    log("another envoy runs for this user; exiting");
    return 0;
  }
  try {
    // We hold the lock, so whatever socket file is there is stale.
    await rm(paths.socket, { force: true });
    const version = readBuild().version;
    const tracer = await envoyTracer(version, log);
    // Its requests to switchboards in `ipc <type>` client spans.
    traceProcessRequests(() => tracer);
    let library: Promise<TelegramLibrary> | undefined;
    // Installs the library by itself, once per start, when it can't be loaded or doesn't match
    // this version and this Node (after an upgrade).
    const loadLibrary = libraryLoader(diskLibraryLoaderDeps(log));
    const links = new Links({
      connect: connectBot,
      version,
      log,
      // The switchboards' events (the owner's login from the bot) and links' ends, to the envoy.
      onEvent: (account, bot, event, trace) => envoy.linkEvent(account, bot, event, trace),
      onClose: (account, bot) => envoy.linkClosed(account, bot),
      // A switchboard took an account's rename: the journal drops it for that bot.
      onRenamed: (account, from, bot) => envoy.renameTold(account, from, bot),
    });
    const envoy: Envoy = new Envoy({
      paths: envoyPaths(homedir()),
      files: diskEnvoyFiles,
      uid,
      version,
      log,
      tracer,
      links,
      library: () => {
        library ??= loadLibrary()
          .then(mtcuteLibrary)
          .catch((error: unknown) => {
            // Not cached: `teleclaude envoy install` by hand counts at the next use.
            library = undefined;
            throw error;
          });
        return library;
      },
    });
    // A switchboard starting makes its socket anew: the links waiting for it try again then.
    const watcher = watch(runtime, (_event, file) => {
      if (typeof file === "string" && file.endsWith(".sock") && file !== "envoy.sock") {
        links.retry();
      }
    });
    watcher.on("error", (error) => log(`watching ${runtime} failed: ${error.message}`));
    const server = envoyServer();
    let stop: () => void = () => {};
    const stopped = new Promise<void>((resolve) => {
      stop = resolve;
    });
    serveEnvoy(server, envoy, { log, onStop: () => stop() });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(paths.socket, () => {
        server.off("error", reject);
        resolve();
      });
    });
    await chmod(paths.socket, 0o600);
    log(`${version}: serving ${paths.socket} (accounts in ${envoyPaths(homedir()).file})`);
    await envoy.sync();
    process.once("SIGTERM", () => stop());
    process.once("SIGINT", () => stop());
    await stopped;
    watcher.close();
    await envoy.stop();
    server.close();
    await rm(paths.socket, { force: true });
    log("stopped");
    return 0;
  } finally {
    await lock.release();
  }
}
