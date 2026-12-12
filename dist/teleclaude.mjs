import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/wrapper/main.ts
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path2 from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

// src/shared/version.ts
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
function readBuild(fromFile = fileURLToPath(import.meta.url)) {
  const root = pluginRoot(fromFile);
  return root === void 0 ? { version: "unknown" } : buildIn(root, path.join(root, ".claude-plugin", "plugin.json"));
}
__name(readBuild, "readBuild");
function pluginRoot(fromFile = fileURLToPath(import.meta.url)) {
  let dir = path.dirname(fromFile);
  for (let level = 0; level < 5; level++) {
    if (existsSync(path.join(dir, ".claude-plugin", "plugin.json"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  return void 0;
}
__name(pluginRoot, "pluginRoot");
function buildIn(root, manifest) {
  let version = "unknown";
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf8"));
    if (typeof parsed.version === "string") {
      version = parsed.version;
    }
  } catch {
  }
  try {
    const release = readFileSync(path.join(root, "RELEASE"), "utf8");
    const match = /built from ([0-9a-f]{7,})/.exec(release);
    if (match !== null) {
      return { version, source: match[1].slice(0, 12) };
    }
  } catch {
  }
  return { version };
}
__name(buildIn, "buildIn");

// src/wrapper/args.ts
var USAGE = `Usage:
  teleclaude run [options] [-- <claude arguments>]
      Run Claude Code headless in the current folder, attached to a Telegram bot,
      and start it again (resuming the session) whenever it exits.
  teleclaude --version
  teleclaude --help

Options of run:
  --bot <name>              the bot to attach to (default: the project's bot)
  --permission-mode <mode>  claude's --permission-mode (default: claude's own)
  --claude <path>           the claude executable (default: claude on PATH, else ~/.local/bin/claude)
  --shell <path>            SHELL for the session (default: bash when it is installed)
  --keep-shell              keep this process's SHELL instead
  --stop-timeout <seconds>  on SIGTERM/SIGINT, how long the current turn may finish (default 60)
  --debug                   log each event type claude emits (never message text)

Arguments after -- go to claude as they are.`;
var VALUED = /* @__PURE__ */ new Set(["--bot", "--permission-mode", "--claude", "--shell", "--stop-timeout"]);
function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === void 0 || command === "--help" || command === "-h" || command === "help") {
    return { kind: "help" };
  }
  if (command === "--version" || command === "-v" || command === "version") {
    return { kind: "version" };
  }
  if (command !== "run") {
    return { kind: "error", message: `unknown command "${command}"` };
  }
  const run = { keepShell: false, debug: false, extraArgs: [] };
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index];
    if (arg === "--") {
      run.extraArgs = rest.slice(index + 1);
      break;
    }
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    if (arg === "--keep-shell") {
      run.keepShell = true;
      continue;
    }
    if (arg === "--debug") {
      run.debug = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (!VALUED.has(name)) {
      return { kind: "error", message: `unknown option "${arg}" (claude's own go after --)` };
    }
    let value;
    if (eq !== -1) {
      value = arg.slice(eq + 1);
    } else {
      value = rest[index + 1];
      index += 1;
    }
    if (value === void 0 || value === "") {
      return { kind: "error", message: `${name} needs a value` };
    }
    switch (name) {
      case "--bot":
        run.bot = value;
        break;
      case "--permission-mode":
        run.permissionMode = value;
        break;
      case "--claude":
        run.claude = value;
        break;
      case "--shell":
        run.shell = value;
        break;
      case "--stop-timeout": {
        const seconds = Number(value);
        if (!Number.isFinite(seconds) || seconds < 0) {
          return { kind: "error", message: "--stop-timeout takes a number of seconds" };
        }
        run.stopTimeoutMs = seconds * 1e3;
        break;
      }
    }
  }
  if (run.keepShell && run.shell !== void 0) {
    return { kind: "error", message: "--shell and --keep-shell exclude each other" };
  }
  return { kind: "run", run };
}
__name(parseArgs, "parseArgs");
function findOnPath(name, pathList, isExecutable2) {
  for (const dir of (pathList ?? "").split(":")) {
    if (dir === "") {
      continue;
    }
    const file = `${dir.replace(/\/+$/, "")}/${name}`;
    if (isExecutable2(file)) {
      return file;
    }
  }
  return void 0;
}
__name(findOnPath, "findOnPath");
function projectKey(dir, hash) {
  const name = dir.replace(/\/+$/, "").split("/").pop()?.replace(/[^A-Za-z0-9._-]+/g, "_") || "root";
  return `${name}-${hash(dir).slice(0, 10)}`;
}
__name(projectKey, "projectKey");

// src/wrapper/supervisor.ts
var FIRST_BACKOFF_MS = 5e3;
var MAX_BACKOFF_MS = 5 * 6e4;
var HEALTHY_RUN_MS = 6e4;
var MAX_FAILED_RESUMES = 3;
var DEFAULT_STOP_TIMEOUT_MS = 6e4;
var KILL_GRACE_MS = 1e4;
var TELECLAUDE_TOOLS = "mcp__teleclaude__*";
function claudeArgs(options, resume) {
  return [
    options.claude,
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--allowedTools",
    TELECLAUDE_TOOLS,
    "--verbose",
    ...options.permissionMode !== void 0 ? ["--permission-mode", options.permissionMode] : [],
    ...resume !== void 0 ? ["--resume", resume] : [],
    ...options.extraArgs ?? []
  ];
}
__name(claudeArgs, "claudeArgs");
function userMessage(text) {
  return JSON.stringify({ type: "user", message: { role: "user", content: text } });
}
__name(userMessage, "userMessage");
function connectCommand(bot) {
  return bot === void 0 ? "/teleclaude connect" : `/teleclaude connect ${bot}`;
}
__name(connectCommand, "connectCommand");
function parseOutputLine(line) {
  const trimmed = line.trim();
  if (trimmed === "") {
    return void 0;
  }
  let value;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { type: "unparsed" };
  }
  if (typeof value !== "object" || value === null) {
    return { type: "unparsed" };
  }
  const record = value;
  const type = typeof record.type === "string" ? record.type : "unknown";
  return {
    type,
    ...typeof record.subtype === "string" && { subtype: record.subtype },
    ...typeof record.session_id === "string" && { sessionId: record.session_id }
  };
}
__name(parseOutputLine, "parseOutputLine");
function nextBackoff(previous, ranMs) {
  if (previous === void 0 || ranMs >= HEALTHY_RUN_MS) {
    return FIRST_BACKOFF_MS;
  }
  return Math.min(previous * 2, MAX_BACKOFF_MS);
}
__name(nextBackoff, "nextBackoff");
async function supervise(options, deps) {
  let backoff;
  let failedResumes = 0;
  while (!options.signal.aborted) {
    const state = await deps.readState();
    const resume = state.sessionId;
    const run = await runOnce(options, deps, resume);
    if (options.signal.aborted) {
      return;
    }
    if (resume !== void 0 && run.sessionId === void 0) {
      failedResumes += 1;
      if (failedResumes >= MAX_FAILED_RESUMES) {
        deps.log(
          `session ${resume} did not resume ${failedResumes} times in a row; starting a new session`
        );
        await deps.writeState({});
        failedResumes = 0;
      }
    } else {
      failedResumes = 0;
    }
    backoff = nextBackoff(backoff, run.ranMs);
    deps.log(
      `claude exited (${run.code === null ? "by a signal" : `code ${run.code}`}) after ${Math.round(run.ranMs / 1e3)} s; starting it again in ${Math.round(backoff / 1e3)} s`
    );
    await deps.sleep(backoff, options.signal);
  }
}
__name(supervise, "supervise");
async function runOnce(options, deps, resume) {
  const startedAt = deps.now();
  const env = {};
  if (options.bot !== void 0) {
    env.TELECLAUDE_BOT = options.bot;
  }
  if (options.shell !== void 0) {
    env.SHELL = options.shell;
  }
  const child = deps.spawn({ argv: claudeArgs(options, resume), cwd: options.cwd, env });
  deps.log(resume === void 0 ? "started a new claude session" : `resuming session ${resume}`);
  if (resume === void 0) {
    child.write(userMessage(connectCommand(options.bot)));
  }
  let stopping = false;
  const stop = /* @__PURE__ */ __name(() => {
    if (stopping) {
      return;
    }
    stopping = true;
    deps.log("stopping: letting claude finish its turn");
    child.endInput();
    void stopAfterTimeout(child, options, deps);
  }, "stop");
  if (options.signal.aborted) {
    stop();
  } else {
    options.signal.addEventListener("abort", stop, { once: true });
  }
  let sessionId;
  const reading = (async () => {
    for await (const line of child.lines) {
      const event = parseOutputLine(line);
      if (event === void 0) {
        continue;
      }
      deps.debug(`event ${event.type}${event.subtype === void 0 ? "" : `/${event.subtype}`}`);
      if (event.type === "system" && event.subtype === "init" && event.sessionId !== void 0) {
        if (event.sessionId !== sessionId) {
          sessionId = event.sessionId;
          deps.log(`session ${sessionId}`);
          await deps.writeState({ sessionId });
        }
      }
    }
  })();
  const code = await child.exited;
  await reading.catch((error) => {
    deps.log(`reading claude's output failed: ${error.message}`);
  });
  options.signal.removeEventListener("abort", stop);
  return {
    code,
    ranMs: deps.now() - startedAt,
    ...sessionId !== void 0 && { sessionId }
  };
}
__name(runOnce, "runOnce");
async function stopAfterTimeout(child, options, deps) {
  const exited = child.exited.then(() => true);
  const timer = new AbortController();
  const ended = await Promise.race([
    exited,
    deps.sleep(options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS, timer.signal).then(() => false)
  ]);
  timer.abort();
  if (ended) {
    return;
  }
  deps.log("claude did not finish in time; ending it");
  child.kill("SIGTERM");
  const killTimer = new AbortController();
  const gone = await Promise.race([
    exited,
    deps.sleep(KILL_GRACE_MS, killTimer.signal).then(() => false)
  ]);
  killTimer.abort();
  if (!gone) {
    child.kill("SIGKILL");
  }
}
__name(stopAfterTimeout, "stopAfterTimeout");

// src/wrapper/main.ts
var isExecutable = /* @__PURE__ */ __name((file) => {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}, "isExecutable");
var log = /* @__PURE__ */ __name((line) => {
  process.stderr.write(`teleclaude: ${line}
`);
}, "log");
function spawnClaude(request) {
  const [command, ...args] = request.argv;
  const env = { ...process.env };
  for (const [name, value] of Object.entries(request.env)) {
    if (value === void 0) {
      delete env[name];
    } else {
      env[name] = value;
    }
  }
  const child = spawn(command, args, { cwd: request.cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  const exited = new Promise((resolve) => {
    child.once("error", (error) => {
      log(`could not start ${command}: ${error.message}`);
      resolve(127);
    });
    child.once("close", (code) => resolve(code));
  });
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.stdin.on("error", () => {
  });
  return {
    write: /* @__PURE__ */ __name((line) => {
      child.stdin.write(`${line}
`);
    }, "write"),
    endInput: /* @__PURE__ */ __name(() => {
      child.stdin.end();
    }, "endInput"),
    lines: createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY }),
    exited,
    kill: /* @__PURE__ */ __name((signal) => {
      child.kill(signal);
    }, "kill")
  };
}
__name(spawnClaude, "spawnClaude");
function stateFile(cwd) {
  const key = projectKey(cwd, (text) => createHash("sha256").update(text).digest("hex"));
  return path2.join(homedir(), ".local", "state", "teleclaude", `wrapper-${key}.json`);
}
__name(stateFile, "stateFile");
async function readState(file) {
  try {
    const value = JSON.parse(await readFile(file, "utf8"));
    return typeof value.sessionId === "string" ? { sessionId: value.sessionId } : {};
  } catch {
    return {};
  }
}
__name(readState, "readState");
async function writeState(file, cwd, state) {
  await mkdir(path2.dirname(file), { recursive: true, mode: 448 });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(
    temp,
    `${JSON.stringify({ project: cwd, ...state, updatedAt: (/* @__PURE__ */ new Date()).toISOString() }, null, 2)}
`,
    { mode: 384 }
  );
  await rename(temp, file);
}
__name(writeState, "writeState");
function resolveClaude(given) {
  if (given !== void 0) {
    return given;
  }
  const local = path2.join(homedir(), ".local", "bin", "claude");
  return findOnPath("claude", process.env.PATH, isExecutable) ?? (isExecutable(local) ? local : "claude");
}
__name(resolveClaude, "resolveClaude");
function resolveShell(run) {
  if (run.keepShell) {
    return void 0;
  }
  return run.shell ?? findOnPath("bash", process.env.PATH, isExecutable);
}
__name(resolveShell, "resolveShell");
async function runWrapper(run) {
  const cwd = process.cwd();
  const file = stateFile(cwd);
  const controller = new AbortController();
  const onSignal = /* @__PURE__ */ __name((name) => () => {
    if (controller.signal.aborted) {
      return;
    }
    log(`${name}: stopping`);
    controller.abort();
  }, "onSignal");
  process.once("SIGTERM", onSignal("SIGTERM"));
  process.once("SIGINT", onSignal("SIGINT"));
  const shell = resolveShell(run);
  const claude = resolveClaude(run.claude);
  log(
    `${readBuild().version}: running ${claude} in ${cwd}${run.bot === void 0 ? "" : ` for ${run.bot}`}${shell === void 0 ? "" : ` with SHELL=${shell}`}`
  );
  const deps = {
    spawn: spawnClaude,
    readState: /* @__PURE__ */ __name(() => readState(file), "readState"),
    writeState: /* @__PURE__ */ __name((state) => writeState(file, cwd, state), "writeState"),
    now: Date.now,
    sleep: /* @__PURE__ */ __name((ms, signal) => delay(ms, void 0, { signal }).catch(() => void 0), "sleep"),
    log,
    debug: run.debug ? log : () => {
    }
  };
  await supervise(
    {
      claude,
      cwd,
      ...run.bot !== void 0 && { bot: run.bot },
      ...run.permissionMode !== void 0 && { permissionMode: run.permissionMode },
      ...shell !== void 0 && { shell },
      extraArgs: run.extraArgs,
      ...run.stopTimeoutMs !== void 0 && { stopTimeoutMs: run.stopTimeoutMs },
      signal: controller.signal
    },
    deps
  );
  log("stopped");
  return 0;
}
__name(runWrapper, "runWrapper");
async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  switch (parsed.kind) {
    case "help":
      process.stdout.write(`${USAGE}
`);
      return 0;
    case "version":
      process.stdout.write(`teleclaude ${readBuild().version}
`);
      return 0;
    case "error":
      process.stderr.write(`teleclaude: ${parsed.message}

${USAGE}
`);
      return 2;
    case "run":
      return runWrapper(parsed.run);
  }
}
__name(main, "main");
main().then(
  (code) => process.exit(code),
  (error) => {
    log(error.message);
    process.exit(1);
  }
);
//# sourceMappingURL=teleclaude.mjs.map
