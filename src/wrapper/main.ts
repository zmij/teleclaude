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
import { connectOrStartSidecar, resolveTarget } from "../shared/sidecar.js";
import { readBuild } from "../shared/version.js";
import { findOnPath, parseArgs, projectKey, type RunArgs, USAGE } from "./args.js";
import { Conversation } from "./conversion.js";
import { SidecarLink } from "./link.js";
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

/**
 * What the session is told about running under the wrapper: the owner's
 * private messages arrive as plain user messages, and its reply text goes
 * back to them by itself.
 */
const WRAPPED_PROMPT =
  "You run headless under the teleclaude wrapper. The bot owner's messages in their private chat " +
  "with the bot arrive as plain user messages, and your reply text (with a short line of tool " +
  "progress) is sent back to that chat for you: answer them in your reply, never with the " +
  "teleclaude send tool. Other Telegram messages (groups, other people, topics) still arrive as " +
  "teleclaude events and are answered with the teleclaude tools, as usual. AskUserQuestion and " +
  "permission prompts reach the owner in that chat as buttons; an answer may take a while. " +
  "Telegram shows " +
  "Markdown bold, italics, code, code blocks, links and quotes, not headings or tables.";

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
  const target = await resolveTarget(cwd, run.bot);
  const progress = run.progress ?? target.bot.wrapper?.progress ?? "line";
  const drafts = run.drafts ?? target.bot.wrapper?.drafts ?? true;
  const name = run.name ?? (path.basename(cwd) || "session");
  const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
    delay(ms, undefined, { signal }).catch(() => undefined);
  const debug = run.debug ? log : () => {};

  // The owner's private chat as the session's terminal (#203).
  let conversation: Conversation | undefined;
  const link = new SidecarLink(
    { connect: () => connectOrStartSidecar(target), sleep, log, debug },
    {
      name,
      onMessage: (message) => void conversation?.onOwnerMessage(message),
      onDraftStopped: (draftId) => conversation?.onDraftStopped(draftId),
      onPress: (event) => conversation?.onButtonPress(event),
    },
  );
  conversation = new Conversation(
    {
      out: link,
      now: Date.now,
      setTimer: (ms, fn) => {
        const timer = setTimeout(fn, ms);
        return { cancel: () => clearTimeout(timer) };
      },
      log,
      debug,
    },
    { progress, drafts, onWaiting: (waiting) => link.setWaiting(waiting) },
  );
  const linking = link.run(controller.signal);
  log(
    `${readBuild().version}: running ${claude} in ${cwd}${run.bot === undefined ? "" : ` for ${run.bot}`}${shell === undefined ? "" : ` with SHELL=${shell}`}`,
  );
  const deps: SupervisorDeps = {
    spawn: spawnClaude,
    readState: () => readState(file),
    writeState: (state) => writeState(file, cwd, state),
    now: Date.now,
    sleep,
    log,
    debug,
    hooks: {
      started: (write, info) => conversation?.attach(write, info),
      output: (record) => conversation?.onOutput(record),
      session: (sessionId) => link.setSession(sessionId),
      exited: () => conversation?.detach(),
    },
  };
  await supervise(
    {
      claude,
      cwd,
      ...(run.bot !== undefined && { bot: run.bot }),
      name,
      ...(run.permissionMode !== undefined && { permissionMode: run.permissionMode }),
      ...(shell !== undefined && { shell }),
      extraArgs: run.extraArgs,
      ...(run.stopTimeoutMs !== undefined && { stopTimeoutMs: run.stopTimeoutMs }),
      appendSystemPrompt: WRAPPED_PROMPT,
      // The answer's text as it is written, for the draft.
      partialMessages: drafts,
      // Questions and permission requests come to the wrapper, which asks the owner.
      promptOnStdio: true,
      signal: controller.signal,
    },
    deps,
  );
  controller.abort();
  await conversation.settled();
  await linking;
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
