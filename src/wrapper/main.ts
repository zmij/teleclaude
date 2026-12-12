// `teleclaude`: the headless wrapper. `teleclaude run` runs Claude Code with
// JSON on stdin and stdout in the current folder, attached to a Telegram bot,
// and keeps it running (see docs/design/headless-wrapper.md).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { readBuild } from "../shared/version.js";
import { findOnPath, parseArgs, projectKey, type RunArgs, USAGE } from "./args.js";
import {
  type ClaudeProcess,
  type SpawnRequest,
  type SupervisorDeps,
  supervise,
  type WrapperState,
} from "./supervisor.js";

const isExecutable = (file: string): boolean => {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const log = (line: string): void => {
  process.stderr.write(`teleclaude: ${line}\n`);
};

function spawnClaude(request: SpawnRequest): ClaudeProcess {
  const [command, ...args] = request.argv as [string, ...string[]];
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [name, value] of Object.entries(request.env)) {
    if (value === undefined) {
      delete env[name];
    } else {
      env[name] = value;
    }
  }
  const child = spawn(command, args, { cwd: request.cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  const exited = new Promise<number | null>((resolve) => {
    child.once("error", (error) => {
      log(`could not start ${command}: ${error.message}`);
      resolve(127);
    });
    child.once("close", (code) => resolve(code));
  });
  // claude's own diagnostics: passed on as they are.
  child.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk));
  // A write after claude exited must not crash the wrapper.
  child.stdin.on("error", () => {});
  return {
    write: (line) => {
      child.stdin.write(`${line}\n`);
    },
    endInput: () => {
      child.stdin.end();
    },
    lines: createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY }),
    exited,
    kill: (signal) => {
      child.kill(signal);
    },
  };
}

function stateFile(cwd: string): string {
  const key = projectKey(cwd, (text) => createHash("sha256").update(text).digest("hex"));
  return path.join(homedir(), ".local", "state", "teleclaude", `wrapper-${key}.json`);
}

async function readState(file: string): Promise<WrapperState> {
  try {
    const value = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    return typeof value.sessionId === "string" ? { sessionId: value.sessionId } : {};
  } catch {
    return {};
  }
}

async function writeState(file: string, cwd: string, state: WrapperState): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(
    temp,
    `${JSON.stringify({ project: cwd, ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    { mode: 0o600 },
  );
  await rename(temp, file);
}

function resolveClaude(given: string | undefined): string {
  if (given !== undefined) {
    return given;
  }
  const local = path.join(homedir(), ".local", "bin", "claude");
  return (
    findOnPath("claude", process.env.PATH, isExecutable) ?? (isExecutable(local) ? local : "claude")
  );
}

function resolveShell(run: RunArgs): string | undefined {
  if (run.keepShell) {
    return undefined;
  }
  return run.shell ?? findOnPath("bash", process.env.PATH, isExecutable);
}

async function runWrapper(run: RunArgs): Promise<number> {
  const cwd = process.cwd();
  const file = stateFile(cwd);
  const controller = new AbortController();
  const onSignal = (name: string) => () => {
    if (controller.signal.aborted) {
      return;
    }
    log(`${name}: stopping`);
    controller.abort();
  };
  process.once("SIGTERM", onSignal("SIGTERM"));
  process.once("SIGINT", onSignal("SIGINT"));

  const shell = resolveShell(run);
  const claude = resolveClaude(run.claude);
  log(
    `${readBuild().version}: running ${claude} in ${cwd}${run.bot === undefined ? "" : ` for ${run.bot}`}${shell === undefined ? "" : ` with SHELL=${shell}`}`,
  );
  const deps: SupervisorDeps = {
    spawn: spawnClaude,
    readState: () => readState(file),
    writeState: (state) => writeState(file, cwd, state),
    now: Date.now,
    sleep: (ms, signal) => delay(ms, undefined, { signal }).catch(() => undefined),
    log,
    debug: run.debug ? log : () => {},
  };
  await supervise(
    {
      claude,
      cwd,
      ...(run.bot !== undefined && { bot: run.bot }),
      ...(run.permissionMode !== undefined && { permissionMode: run.permissionMode }),
      ...(shell !== undefined && { shell }),
      extraArgs: run.extraArgs,
      ...(run.stopTimeoutMs !== undefined && { stopTimeoutMs: run.stopTimeoutMs }),
      signal: controller.signal,
    },
    deps,
  );
  log("stopped");
  return 0;
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));
  switch (parsed.kind) {
    case "help":
      process.stdout.write(`${USAGE}\n`);
      return 0;
    case "version":
      process.stdout.write(`teleclaude ${readBuild().version}\n`);
      return 0;
    case "error":
      process.stderr.write(`teleclaude: ${parsed.message}\n\n${USAGE}\n`);
      return 2;
    case "run":
      return runWrapper(parsed.run);
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    log((error as Error).message);
    process.exit(1);
  },
);
