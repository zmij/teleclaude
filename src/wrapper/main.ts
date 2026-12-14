// `teleclaude`: the headless wrapper. `teleclaude run` runs Claude Code with
// JSON on stdin and stdout in the current folder, attached to a Telegram bot,
// and keeps it running (see docs/design/headless-wrapper.md).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir, hostname, userInfo } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { SidecarConnection } from "../shared/client.js";
import {
  DEFAULT_WRAPPER_STALL,
  defaultConfigPath,
  loadConfig,
  type WrapperStall,
} from "../shared/config.js";
import { groupId, ownGroups } from "../shared/share.js";
import {
  connectOrStartSidecar,
  connectToBot,
  proveUser,
  resolveTarget,
} from "../shared/sidecar.js";
import { readBuild } from "../shared/version.js";
import { findOnPath, parseArgs, projectKey, type RunArgs, USAGE } from "./args.js";
import { Conversation, type ConversationState, conversationStateOf } from "./conversion.js";
import { SidecarLink } from "./link.js";
import { descendants, killTool, matchTool, systemProcessTable } from "./processes.js";
import { relay } from "./relay.js";
import { join, type ShareDeps, share } from "./share.js";
import {
  type ClaudeProcess,
  type SpawnRequest,
  type SupervisorDeps,
  supervise,
  type WrapperState,
} from "./supervisor.js";
import {
  entryOf,
  followsUpdates,
  UPDATED_FROM_ENV,
  UPGRADE_CHECK_MS,
  upgradeTarget,
} from "./upgrade.js";
import {
  type EffectiveRun,
  effectiveRun,
  findWrapperConfig,
  WrapperConfigError,
} from "./wrapper-config.js";

/** A file's text, or undefined when there is no such file. */
const readIfFile = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw new WrapperConfigError(`${file}: can't be read: ${(error as Error).message}`);
  }
};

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
    pid: child.pid,
  };
}

/** claude's processes as the stall checks see them: finding and killing a Bash call's command. */
function claudeProcesses() {
  const table = systemProcessTable();
  return {
    find: async (claudePid: number, command: string) => {
      const procs = await table.list();
      const args = new Map<number, string>();
      for (const proc of descendants(procs, claudePid)) {
        const line = await table.args(proc.pid);
        if (line !== undefined) {
          args.set(proc.pid, line);
        }
      }
      return matchTool(procs, args, claudePid, command).kind;
    },
    kill: (claudePid: number, command: string) =>
      killTool(
        {
          table,
          signal: (pid, signal) => {
            process.kill(pid, signal);
          },
          sleep: (ms) => delay(ms),
        },
        claudePid,
        command,
      ),
  };
}

/** The stall checks' thresholds: the command line's over the bot's config; undefined when off. */
function stallSettings(
  run: RunArgs,
  configured: WrapperStall | false | undefined,
): WrapperStall | undefined {
  if (run.stallChecks === false || configured === false) {
    return undefined;
  }
  return {
    ...(configured ?? DEFAULT_WRAPPER_STALL),
    ...(run.stallModelMs !== undefined && { model: run.stallModelMs }),
    ...(run.stallToolMs !== undefined && { tool: run.stallToolMs }),
  };
}

function stateFile(cwd: string): string {
  const key = projectKey(cwd, (text) => createHash("sha256").update(text).digest("hex"));
  return path.join(homedir(), ".local", "state", "teleclaude", `wrapper-${key}.json`);
}

/**
 * The wrapper's state file: the session id, and the conversation's turn and
 * waiting messages (`conversation`). Each part is set on its own and the whole
 * file written, one write at a time; fields it doesn't know are kept.
 */
class StateFile {
  readonly #file: string;
  readonly #cwd: string;
  #data: Record<string, unknown> = {};
  #writing: Promise<void> = Promise.resolve();

  constructor(file: string, cwd: string) {
    this.#file = file;
    this.#cwd = cwd;
  }

  /** Reads the file once, at start; missing or unreadable: empty. */
  async load(): Promise<Record<string, unknown>> {
    try {
      const value = JSON.parse(await readFile(this.#file, "utf8")) as unknown;
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        this.#data = value as Record<string, unknown>;
      }
    } catch {
      this.#data = {};
    }
    return this.#data;
  }

  get data(): Readonly<Record<string, unknown>> {
    return this.#data;
  }

  /** Sets (or, with undefined, removes) fields and writes the file. */
  update(patch: Record<string, unknown>): Promise<void> {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) {
        delete this.#data[key];
      } else {
        this.#data[key] = value;
      }
    }
    const text = `${JSON.stringify(
      { ...this.#data, project: this.#cwd, updatedAt: new Date().toISOString() },
      null,
      2,
    )}\n`;
    this.#writing = this.#writing
      .then(() => this.#write(text))
      .catch((error: unknown) => {
        log(`writing ${this.#file} failed: ${(error as Error).message}`);
      });
    return this.#writing;
  }

  /** Resolves once every write so far is done. */
  flushed(): Promise<void> {
    return this.#writing;
  }

  async #write(text: string): Promise<void> {
    await mkdir(path.dirname(this.#file), { recursive: true, mode: 0o700 });
    const temp = `${this.#file}.${process.pid}.tmp`;
    await writeFile(temp, text, { mode: 0o600 });
    await rename(temp, this.#file);
  }
}

/** The conversation's part of the state file; nothing when there is nothing to keep. */
function conversationField(state: ConversationState): ConversationState | undefined {
  return state.turn === undefined && state.queue.length === 0 && state.background.length === 0
    ? undefined
    : state;
}

/** Claude Code's configuration folder, where its list of installed plugins lives. */
function claudeConfigDir(): string {
  const given = process.env.CLAUDE_CONFIG_DIR;
  return given !== undefined && given !== "" ? given : path.join(homedir(), ".claude");
}

/**
 * Runs the wrapper of the plugin version at `root` in this process's place,
 * with the same arguments; when this Node can't (no process.execve), as a
 * child, passing signals on. Resolves with the exit code it should end with.
 */
async function restartOn(root: string): Promise<number> {
  const entry = entryOf(root);
  const args = [entry, ...process.argv.slice(2)];
  const env = { ...process.env, [UPDATED_FROM_ENV]: readBuild().version };
  if (typeof process.execve === "function") {
    try {
      process.execve(process.execPath, [process.execPath, ...args], env);
    } catch (error) {
      log(`could not run ${entry} in place: ${(error as Error).message}; running it as a child`);
    }
  }
  const child = spawn(process.execPath, args, { env, stdio: "inherit" });
  const pass = (signal: NodeJS.Signals) => () => child.kill(signal);
  process.on("SIGTERM", pass("SIGTERM"));
  process.on("SIGINT", pass("SIGINT"));
  return new Promise((resolve) => {
    child.once("error", (error) => {
      log(`could not start ${entry}: ${error.message}`);
      resolve(1);
    });
    child.once("close", (code) => resolve(code ?? 1));
  });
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
  let effective: EffectiveRun;
  let configFile: string | undefined;
  try {
    const config = findWrapperConfig(run.config, process.cwd(), homedir(), readIfFile);
    configFile = config?.file;
    effective = effectiveRun(run, config, process.cwd());
  } catch (error) {
    if (error instanceof WrapperConfigError) {
      process.stderr.write(`teleclaude: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
  const { cwd, bot, roles, others } = effective;
  const state = new StateFile(stateFile(cwd), cwd);
  const saved = await state.load();
  const updatedFrom = process.env[UPDATED_FROM_ENV];
  // Not passed on to claude, nor to the next update.
  delete process.env[UPDATED_FROM_ENV];
  const controller = new AbortController();
  // The link outlives the supervisor: what the last turn left still reaches the owner.
  const linkController = new AbortController();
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
  const claude = resolveClaude(effective.claude);
  const target = await resolveTarget(cwd, bot);
  const progress = run.progress ?? target.bot.wrapper?.progress ?? "line";
  const drafts = run.drafts ?? target.bot.wrapper?.drafts ?? true;
  const updates = run.updates ?? target.bot.wrapper?.updates ?? true;
  const stall = stallSettings(run, target.bot.wrapper?.stall);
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
      persist: (value) => void state.update({ conversation: conversationField(value) }),
      processes: claudeProcesses(),
    },
    {
      progress,
      drafts,
      ...(stall !== undefined && { stall }),
      onWaiting: (waiting) => link.setWaiting(waiting),
      onLimits: (reading) => link.reportLimits(reading),
    },
  );
  // What the previous run left: messages for claude, a turn it was cut off in.
  conversation.restore(conversationStateOf(saved.conversation));
  const linking = link.run(linkController.signal);
  const version = readBuild().version;
  log(
    `${version}: running ${claude} in ${cwd}${bot === undefined ? "" : ` for ${bot}`}${others.length === 0 ? "" : ` (also attached to ${others.map((other) => other.bot).join(", ")})`}${shell === undefined ? "" : ` with SHELL=${shell}`}`,
  );
  if (configFile !== undefined) {
    log(`wrapper config: ${configFile}`);
  }
  if (updatedFrom !== undefined && updatedFrom !== version) {
    log(`updated from ${updatedFrom}`);
    void link.send(`↻ The wrapper updated itself: ${updatedFrom} → ${version}.`, { silent: true });
  }

  // A newly installed plugin version: once nothing runs, stop and start again on it.
  const ownRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const configDir = claudeConfigDir();
  let upgradeTo: string | undefined;
  let checking: NodeJS.Timeout | undefined;
  if (!updates) {
    debug("plugin updates: off");
  } else if (!followsUpdates(ownRoot, configDir)) {
    log(`running from ${ownRoot}, not Claude Code's plugin cache: no automatic updates`);
  } else {
    const files = {
      read: (name: string) => readFileSync(name, "utf8"),
      exists: (name: string) => existsSync(name),
    };
    let announced: string | undefined;
    checking = setInterval(() => {
      if (upgradeTo !== undefined || controller.signal.aborted) {
        return;
      }
      const target = upgradeTarget(ownRoot, configDir, files);
      if (target === undefined) {
        return;
      }
      if (!conversation.idle) {
        if (announced !== target) {
          announced = target;
          log(`another plugin version is installed (${target}); restarting on it once idle`);
        }
        return;
      }
      upgradeTo = target;
      log(`restarting on the installed plugin version (${target})`);
      controller.abort();
    }, UPGRADE_CHECK_MS);
    checking.unref();
  }

  const deps: SupervisorDeps = {
    spawn: spawnClaude,
    readState: async (): Promise<WrapperState> => {
      await state.flushed();
      const sessionId = state.data.sessionId;
      return typeof sessionId === "string" ? { sessionId } : {};
    },
    writeState: (value) => state.update({ sessionId: value.sessionId }),
    now: Date.now,
    sleep,
    log,
    debug,
    hooks: {
      started: (write, info) => conversation?.attach(write, info),
      output: (record) => conversation?.onOutput(record),
      session: (sessionId) => link.setSession(sessionId),
      exited: () => conversation?.detach(),
      stopping: () => conversation?.hold(),
    },
  };
  await supervise(
    {
      claude,
      cwd,
      ...(bot !== undefined && { bot }),
      name,
      ...(others.length > 0 && { others: others.map((other) => other.bot) }),
      // Keyed by the bot's name: the project's bot when the wrapper's own is not named.
      roles: new Map([
        [target.bot.name, roles],
        ...others.map((other): [string, string[]] => [other.bot, other.roles]),
      ]),
      ...(run.permissionMode !== undefined && { permissionMode: run.permissionMode }),
      ...(shell !== undefined && { shell }),
      configArgs: effective.configArgs,
      extraArgs: run.extraArgs,
      ...(run.stopTimeoutMs !== undefined && { stopTimeoutMs: run.stopTimeoutMs }),
      appendSystemPrompt: WRAPPED_PROMPT,
      // The answer's text as it is written: for the draft, and to tell a stall from a long answer.
      partialMessages: true,
      // Questions and permission requests come to the wrapper, which asks the owner.
      promptOnStdio: true,
      signal: controller.signal,
    },
    deps,
  );
  controller.abort();
  if (checking !== undefined) {
    clearInterval(checking);
  }
  // What the last turn left goes out (or not, once the sidecar can't be reached for a while).
  await Promise.race([conversation.settled(), delay(SETTLE_MS)]);
  linkController.abort();
  await linking;
  await state.flushed();
  if (upgradeTo !== undefined) {
    log(`stopped; starting ${entryOf(upgradeTo)}`);
    return restartOn(upgradeTo);
  }
  log("stopped");
  return 0;
}

/** On the way out, how long what the last turn left may take to reach Telegram. */
const SETTLE_MS = 15_000;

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
    case "share":
      return share(parsed.share, await shareDeps());
    case "relay":
      return relay(parsed.bot, {
        resolve: (bot) => resolveTarget(undefined, bot),
        // Another user's sidecar: proven as a relay, so share.users applies to
        // the user the session names, not to this account.
        connect: (target) =>
          target.bot.remote !== undefined
            ? connectToBot(target.bot, { relay: true })
            : connectOrStartSidecar(target),
        stdin: process.stdin,
        stdout: process.stdout,
        err: (line) => process.stderr.write(`${line}\n`),
      });
    case "join": {
      const deps = await shareDeps();
      return join(parsed.join, {
        ...deps,
        whoAmI: async (bot) => {
          if (bot.remote?.ssh !== undefined) {
            // Errors (ssh's, the relay's, the sidecar's refusal) are join's to tell.
            const connection = await connectToBot(bot);
            try {
              const { status } = await connection.request({ type: "status", sessionId: "ctl" });
              const host = status?.sharedVia?.host;
              return `${status?.sharedAs ?? "?"}${host === undefined ? "" : `@${host}`} via ssh`;
            } finally {
              connection.close();
            }
          }
          let connection: SidecarConnection;
          try {
            connection = await SidecarConnection.connect(bot.remote?.socket ?? "");
          } catch {
            return undefined;
          }
          try {
            return await proveUser(connection, bot.remote?.socket ?? "");
          } finally {
            connection.close();
          }
        },
      });
    }
  }
}

/** The system as share and join see it. */
async function shareDeps(): Promise<ShareDeps> {
  const configFile = defaultConfigPath();
  return {
    configFile,
    loadConfig: async () => {
      try {
        await stat(configFile);
      } catch {
        return undefined;
      }
      return loadConfig(configFile);
    },
    uid: process.getuid?.() ?? 0,
    userName: userInfo().username,
    hostName: hostname(),
    groupId,
    ownGroups,
    status: async (bot) => {
      let connection: SidecarConnection;
      try {
        connection = await connectToBot(bot);
      } catch {
        return undefined;
      }
      try {
        return (await connection.request({ type: "status", sessionId: "ctl" })).status;
      } finally {
        connection.close();
      }
    },
    out: (line) => process.stdout.write(`${line}\n`),
  };
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    log((error as Error).message);
    process.exit(1);
  },
);
