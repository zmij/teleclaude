/**
 * `teleclaude custodian run`: the custodian process itself. The runner starts it on demand,
 * detached (in a systemd scope of its own where it can), as a client starts the switchboard; one
 * runs per OS user, which a lock in the runtime folder makes sure of.
 */
import { existsSync } from "node:fs";
import { chmod, lstat, mkdir, readFile, rm } from "node:fs/promises";
import { homedir, hostname, userInfo } from "node:os";
import { HARNESS_ADAPTERS } from "../runner/harness/adapters.js";
import { type Config, defaultConfigPath, loadConfig } from "../shared/config.js";
import { replaceFile } from "../shared/config-edit.js";
import { custodianPaths, custodyPaths } from "../shared/custody.js";
import { ensureRuntimeDir } from "../shared/paths.js";
import {
  custodianTracesFilePath,
  fileTracer,
  resourceAttributes,
  tracingSection,
} from "../shared/telemetry/files.js";
import { Tracer } from "../shared/telemetry/traces.js";
import { readBuild } from "../shared/version.js";
import { acquireLock, socketIsServing } from "../switchboard/lock.js";
import { Custodian, type CustodyFiles, custodianServer, serveCustodian } from "./custodian.js";
import { processLoginHost } from "./login-host.js";

/** The custody files as they are on disk. */
export const diskCustodyFiles: CustodyFiles = {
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
  // Never follows a link: a link in its place goes, not what it points at.
  remove: (dir) => rm(dir, { recursive: true, force: true }),
  mkdir: async (dir) => {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  },
};

/**
 * The custodian's spans (docs/observability.md#traces), to `custodian.traces.jsonl` in the
 * telemetry folder: on when the config's top-level `telemetry:` or one of its bots' writes traces
 * (the first such section's folder and rotation). A config that can't be read: none.
 */
async function custodianTracer(version: string, log: (line: string) => void): Promise<Tracer> {
  let config: Config;
  try {
    const file = defaultConfigPath();
    if (!existsSync(file)) {
      // A user whose runners reach another user's switchboard may have no config of their own.
      return new Tracer({ enabled: false });
    }
    config = await loadConfig(file);
  } catch (error) {
    log(`no traces: the config can't be read (${(error as Error).message})`);
    return new Tracer({ enabled: false });
  }
  const host = hostname();
  const user = userInfo().username;
  return fileTracer({
    telemetry: tracingSection([
      config.telemetry,
      ...[...config.bots.values()].map((bot) => bot.telemetry),
    ]),
    file: custodianTracesFilePath,
    resource: resourceAttributes({
      "service.name": "teleclaude-custodian",
      "service.version": version,
      "service.instance.id": `${host}:${process.pid}`,
      "host.name": host,
      "process.owner": user,
      "process.pid": process.pid,
    }),
    scope: { name: "teleclaude.custodian", version },
    warn: log,
  });
}

/** Runs the custodian until it is stopped; the exit code. */
export async function runCustodian(): Promise<number> {
  const log = (line: string): void => {
    process.stderr.write(`[custodian] ${new Date().toISOString()} ${line}\n`);
  };
  const uid = process.getuid?.();
  if (uid === undefined) {
    log("this platform has no user ids: the custodian can't check its files' owner");
    return 2;
  }
  const runtime = await ensureRuntimeDir();
  const paths = custodianPaths(runtime);
  const lock = await acquireLock(paths.lock, { isServing: () => socketIsServing(paths.socket) });
  if (lock === undefined) {
    log("another custodian runs for this user; exiting");
    return 0;
  }
  try {
    // We hold the lock, so whatever socket file is there is stale.
    await rm(paths.socket, { force: true });
    const custody = custodyPaths(homedir());
    const version = readBuild().version;
    const custodian = new Custodian({
      tracer: await custodianTracer(version, log),
      paths: custody,
      files: diskCustodyFiles,
      uid,
      version,
      log,
      login: processLoginHost,
      // A plan's limits are read by its harness's custody adapter (Codex's: `codex app-server`).
      limitReaders: Object.values(HARNESS_ADAPTERS).flatMap((adapter) =>
        adapter.custody === undefined ? [] : [adapter.custody],
      ),
    });
    const server = custodianServer();
    let stop: () => void = () => {};
    const stopped = new Promise<void>((resolve) => {
      stop = resolve;
    });
    serveCustodian(server, custodian, { log, onStop: () => stop() });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(paths.socket, () => {
        server.off("error", reject);
        resolve();
      });
    });
    await chmod(paths.socket, 0o600);
    log(`${version}: serving ${paths.socket} (plans in ${custody.file})`);
    process.once("SIGTERM", () => stop());
    process.once("SIGINT", () => stop());
    await stopped;
    server.close();
    await rm(paths.socket, { force: true });
    log("stopped");
    return 0;
  } finally {
    await lock.release();
  }
}
