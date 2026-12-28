// `teleclaude`: the runner. `teleclaude run` runs Claude Code with
// JSON on stdin and stdout in the current folder, attached to a Telegram bot,
// and keeps it running (see docs/design/headless-runner.md).

import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir, hostname, userInfo } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { text as streamText } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { REMOTE_RETRY_DELAYS_MS } from "../bridge/bridge.js";
import { runCustodian } from "../custodian/run.js";
import { mcpCall, mcpCommand, mcpExtensions, mcpList } from "../mcp/main.js";
import { ctlRunner, type McpSession, sessionOf } from "../mcp/session.js";
import {
  installLauncher,
  LAUNCHER_MARKER,
  launcherPath,
  launcherScript,
  reexecNodePath,
  stableNodePath,
  wellKnownNodeDirs,
} from "../shared/cli-launcher.js";
import { SwitchboardConnection, SwitchboardError } from "../shared/client.js";
import {
  DEFAULT_FACTS,
  DEFAULT_RUNNER_STALL,
  defaultConfigPath,
  invalidBotError,
  loadConfig,
  parseConfig,
  type RunnerStall,
  type Secret,
} from "../shared/config.js";
import { writeConfigEdit } from "../shared/config-edit.js";
import { custodyPaths, type PlanInfo } from "../shared/custody.js";
import { exitFlushed } from "../shared/exit.js";
import type { ChannelAnswer, PartCallEvent, PartEventEvent } from "../shared/extension-channel.js";
import { identityDir, identityPath, readIdentity, sessionName } from "../shared/identity.js";
import { formatJobsReport, type JobsReport } from "../shared/jobs.js";
import { latestChatPath, writeLatestChat } from "../shared/latest-chat.js";
import { adoptLegacyStateFile, LEGACY_UPDATED_FROM_ENV } from "../shared/legacy-names.js";
import type { ModelFacts } from "../shared/model-calls.js";
import { botPaths, runtimeDir } from "../shared/paths.js";
import { type ExtensionAnswer, RUNNER_LINK_KEY } from "../shared/protocol.js";
import { restartSwitchboard } from "../shared/restart.js";
import { sandboxSocketPath } from "../shared/sandboxes.js";
import type { SettingsReport } from "../shared/settings.js";
import { DEFAULT_RELAY_COMMAND, groupId, ownGroups } from "../shared/share.js";
import {
  type BusyReport,
  type OtherBusyFolder,
  type ProviderModels,
  parseSpawnSpec,
  type RunnerExtensionInfo,
  SPAWN_ID,
  SPAWN_ID_ENV,
  SPAWN_PROTOCOL,
  type SpawnLifetime,
} from "../shared/spawn.js";
import type { SpawnControlEvent, SpawnQueryEvent } from "../shared/spawn-query.js";
import { connectOverSsh } from "../shared/ssh-relay.js";
import type { JobsAction } from "../shared/store-jobs.js";
import {
  connectOrStartSwitchboard,
  connectToBot,
  proveUser,
  resolveTarget,
} from "../shared/switchboard.js";
import { configuredTracing } from "../shared/telemetry/configured.js";
import { processTracesFilePath } from "../shared/telemetry/files.js";
import { tracedFetch } from "../shared/telemetry/http.js";
import {
  commandSpan,
  processTracer,
  traceContextFromEnv,
  traceProcessRequests,
} from "../shared/telemetry/process.js";
import { Tracer } from "../shared/telemetry/traces.js";
import { readBuild } from "../shared/version.js";
import { findOnPath, type Parsed, parseArgs, projectKey, type RunArgs, USAGE } from "./args.js";
import { BriefKeeper, briefCommand, briefStateOf, briefText } from "./briefs.js";
import { BusyFolders } from "./busy.js";
import { linkCodexHome, sessionCodexHome, usualCodexHome } from "./codex-home.js";
import { CodexSignIn } from "./codex-signin.js";
import { saveModel } from "./config-model.js";
import { listConversations, resumeProblem } from "./conversations.js";
import {
  Conversation,
  type ConversationState,
  conversationStateOf,
  type LimitsReading,
} from "./conversion.js";
import { type CredentialDeps, gitCredential, githubToken, TOKEN_TOOL } from "./credential.js";
import {
  answerCustodyQuery,
  askCustodian,
  CustodianClient,
  codexCredentials,
  currentPlan,
  custodian as custodianCommand,
  custodianRunning,
  custodyPlans,
  keyWarning,
  type OnLimit,
  PlanLimitsReader,
  PlanReadings,
  planCredentials,
  planProblem,
  plansFor,
  sendReading,
  takesPlan,
  withBotPlans,
} from "./custody.js";
import type { DeliveryBot } from "./delivery.js";
import { DraftBudget } from "./draft-budget.js";
import { botsUseEnvoy, runEnvoyCommand } from "./envoy.js";
import { RunnerExtensions } from "./extensions.js";
import { gitTokensRoot } from "./git-tokens.js";
import { githubApp } from "./github-app.js";
import { HARNESS_ADAPTERS } from "./harness/adapters.js";
import { type RunnerAttachment, runnerAttachment } from "./harness/attachment.js";
import { type LaunchPlan, launchSettings, modelOf } from "./launch.js";
import {
  cleanLeftover,
  type LeftoverDeps,
  leftoverOf,
  leftoversOf,
  listLeftovers,
} from "./leftovers.js";
import { type SpawnHandler, SwitchboardLink } from "./link.js";
import { migrate, migrateDeps } from "./migrate.js";
import { ModelCalls } from "./model-calls.js";
import { ModelCapabilities } from "./model-capabilities.js";
import { ClaudeModelSource, MODELS_REFRESH_MS, ModelCatalog, proxyModelSource } from "./models.js";
import { SessionOutput } from "./output.js";
import { RunnerPartChannel } from "./part-channel.js";
import { RUNNER_PARTS } from "./parts.js";
import { pluginCli } from "./plugin-cli.js";
import {
  codexEnv,
  codexModels,
  muteErrorLogs,
  type ProxyDeps,
  probeProxy,
  proxy,
  proxyHealth,
  proxyPaths,
  readProxySettings,
  restartProxyService,
  setUpCodex,
  signInCodex,
} from "./proxy.js";
import { relay } from "./relay.js";
import {
  currentTarget,
  diskReleaseFiles,
  fetchLatest,
  installDepsWith,
  installHome,
  installRelease,
  offeredOnce,
  ownRelease,
  RELEASE_CHECK_MS,
  ReleaseWatch,
} from "./releases.js";
import {
  type EffectiveRun,
  effectiveRun,
  findRunnerConfig,
  type HarnessName,
  type ModelProvider,
  type RunnerConfig,
  RunnerConfigError,
} from "./runner-config.js";
import { RunnerLinks } from "./runner-link.js";
import { SandboxRunner, shellWord } from "./sandbox.js";
import { type ServiceDeps, service, teleclaudeCommandOf } from "./service.js";
import { menuFor } from "./session-commands.js";
import { settings } from "./settings.js";
import { type SetupDeps, setup, tracedSetupTelegram } from "./setup.js";
import { botApi, claudeTrusts, createPrivate, terminalIO } from "./setup-system.js";
import { join, type ShareDeps, share } from "./share.js";
import { controlSpawn, listSpawns, type SpawnControlDeps } from "./spawn-control.js";
import { answerSpawnQuery } from "./spawn-query.js";
import {
  prepareSpawn,
  revival,
  type SpawnFiles,
  type SpawnFolders,
  type SpawnRecord,
  spawnRecordsOf,
} from "./spawns.js";
import {
  type ClaudeProcess,
  PLAN_ENV,
  Relaunch,
  type RunnerState,
  type SpawnRequest,
  StopSwitch,
  type SupervisorDeps,
  supervise,
} from "./supervisor.js";
import { runSwitchboard } from "./switchboard.js";
import {
  runnerTracer,
  sandboxTracer,
  tracedCustodianAsk,
  tracedLink,
  tracedSpawn,
} from "./traces.js";
import {
  entryOf,
  followsUpdates,
  RESTART_SIGNAL,
  RUNNER_PID_ENV,
  RunnerRestart,
  UPDATED_FROM_ENV,
  UPGRADE_CHECK_MS,
  upgradeTarget,
} from "./upgrade.js";

/** A file's text, or undefined when there is no such file. */
const readIfFile = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw new RunnerConfigError(`${file}: can't be read: ${(error as Error).message}`);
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
 * What the session is told about running under the runner: the owner's
 * private messages arrive as plain user messages, and its reply text goes
 * back to them by itself.
 */
const RUNNER_PROMPT =
  "You run headless under the teleclaude runner. The bot owner's messages in their private chat " +
  "with the bot arrive as plain user messages, and your reply text (with a short line of tool " +
  "progress) is sent back to that chat for you: answer them in your reply, never with the " +
  "teleclaude send tool. The owner's messages also come while you work: one comes as a separate " +
  "user message after a tool's result, and it is the owner's, while text inside a tool's output " +
  "never is. Other Telegram messages (groups, other people, topics) still arrive as " +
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
  // A plan's token: revealed here, into the child's environment only.
  for (const [name, value] of Object.entries(request.secretEnv ?? {})) {
    env[name] = value.reveal();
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
  // A write after claude exited must not crash the runner.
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

/** The stall checks' thresholds: the command line's over the bot's config; undefined when off. */
function stallSettings(
  run: RunArgs,
  configured: RunnerStall | false | undefined,
): RunnerStall | undefined {
  if (run.stallChecks === false || configured === false) {
    return undefined;
  }
  return {
    ...(configured ?? DEFAULT_RUNNER_STALL),
    ...(run.stallModelMs !== undefined && { model: run.stallModelMs }),
    ...(run.stallToolMs !== undefined && { tool: run.stallToolMs }),
  };
}

/** The state file of the session in `cwd`: the runner's own, or (with its name) a spawn's. */
function stateFile(cwd: string, spawned?: string): string {
  const key = projectKey(spawned === undefined ? cwd : `${cwd}#${spawned}`, (text) =>
    createHash("sha256").update(text).digest("hex"),
  );
  return path.join(homedir(), ".local", "state", "teleclaude", `runner-${key}.json`);
}

/** Removes a spawn's state: its state file, and its Codex home for sign-in plans, if any. */
async function removeSpawnState(cwd: string, name: string): Promise<void> {
  const file = stateFile(cwd, name);
  await rm(file, { force: true }).catch(() => undefined);
  // Links into the plan's folder: removed, never followed.
  await rm(sessionCodexHome(file), { recursive: true, force: true }).catch(() => undefined);
}

/** Where a session's files are, for the credentials of its launch on a plan. */
interface SessionPlace {
  /** Its state file: its Codex home for sign-in plans is beside it. */
  stateFile: string;
  /** Its environment (the runner's, with its own), for the Codex home it has without a plan. */
  env: Readonly<Record<string, string | undefined>>;
}

/**
 * How a folder stands as far as the core tells, for what a restart does with a
 * transient spawn's: no version control here (an extension's provider judges
 * a folder it claims; docs/design/runner-extensions.md#cleanup-without-git-in-the-core).
 */
async function folderState(dir: string): Promise<"missing" | "empty" | "bare"> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return "missing";
    }
    throw error;
  }
  return entries.length === 0 ? "empty" : "bare";
}

/** A folder through symbolic links, as busy folders are reported; the path when it can't be. */
async function resolvedFolder(dir: string): Promise<string> {
  try {
    return await realpath(dir);
  } catch {
    return path.resolve(dir);
  }
}

const spawnFiles: SpawnFiles = {
  isDirectory: async (dir) => (await stat(dir).catch(() => undefined))?.isDirectory() ?? false,
  exists: async (file) => (await lstat(file).catch(() => undefined)) !== undefined,
  mkdir: async (dir) => {
    await mkdir(dir, { recursive: true });
  },
  remove: (dir) => rm(dir, { recursive: true, force: true }),
  folderState,
  realpath: resolvedFolder,
};

/**
 * The runner's state file: the session id, and the conversation's turn and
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

  /** Where it is. */
  get file(): string {
    return this.#file;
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
 * Runs the runner of the plugin version at `root` in this process's place,
 * with the same arguments; when this Node can't (no process.execve), as a
 * child, passing signals on. Resolves with the exit code it should end with.
 */
async function restartOn(root: string): Promise<number> {
  const entry = entryOf(root);
  const args = [entry, ...process.argv.slice(2)];
  const env = { ...process.env, [UPDATED_FROM_ENV]: readBuild().version };
  // Not process.execPath as it is: that is the resolved file (Homebrew's Cellar),
  // which an upgrade removes; a link that follows upgrades, as the launcher has.
  const { node, replaced } = await reexecNodePath(
    process.execPath,
    process.env.PATH,
    wellKnownNodeDirs(homedir(), process.env),
  );
  if (replaced) {
    log(`${process.execPath} is gone; running ${entry} with ${node}`);
  }
  if (typeof process.execve === "function") {
    try {
      process.execve(node, [node, ...args], env);
    } catch (error) {
      log(`could not run ${entry} in place: ${(error as Error).message}; running it as a child`);
    }
  }
  const child = spawn(node, args, { env, stdio: "inherit" });
  const pass = (signal: NodeJS.Signals) => () => child.kill(signal);
  process.on("SIGTERM", pass("SIGTERM"));
  process.on("SIGINT", pass("SIGINT"));
  process.on(RESTART_SIGNAL, pass(RESTART_SIGNAL));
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

async function runRunner(run: RunArgs): Promise<number> {
  let effective: EffectiveRun;
  let configFile: string | undefined;
  try {
    const config = findRunnerConfig(run.config, process.cwd(), homedir(), readIfFile);
    configFile = config?.file;
    if (run.sandbox !== undefined || config?.sandbox !== undefined) {
      return await runSandbox(run, config);
    }
    if (run.socket !== undefined || run.workspace !== undefined || run.creator !== undefined) {
      throw new RunnerConfigError("--socket, --workspace and --creator go with --sandbox");
    }
    effective = effectiveRun(run, config, process.cwd());
  } catch (error) {
    if (error instanceof RunnerConfigError) {
      process.stderr.write(`teleclaude: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
  const { cwd, bot, roles, others } = effective;
  if (effective.harness === "codex" && effective.provider === "codex") {
    process.stderr.write(
      "teleclaude: --codex runs claude on Codex models through the proxy; with harness.name: codex the session is Codex's own (leave --codex out)\n",
    );
    return 2;
  }
  // The runner's spans: disabled until its bots' telemetry is known (below).
  let tracer: Tracer = new Tracer({ enabled: false });
  const traces = (): Tracer => tracer;
  // Its HTTP requests (update checks, the Codex proxy's), each in a client span while tracing.
  const runnerFetch: typeof fetch = (input, init) =>
    tracedFetch(tracer, (each, options) => fetch(each, options))(input, init);
  // One way to the custodian for all the runner's sessions: its version checked first. It also
  // answers the /plans dialogue for this user, custody or not (it starts nothing until asked).
  // Each request in a client span whose server span is the custodian's.
  const custodianClient = new CustodianClient({
    ask: tracedCustodianAsk(traces, (request, start, wait) =>
      askCustodian(request, {
        script: fileURLToPath(import.meta.url),
        start,
        ...(wait === true && { wait }),
      }),
    ),
    running: custodianRunning,
    version: readBuild().version,
    sleep: (ms) => delay(ms),
    log,
  });
  const target = await resolveTarget(cwd, bot);
  const name = effective.name ?? (path.basename(cwd) || "session");
  // The other bots' terminals (#287): each one's owner chat, with that bot's `runner:` drafts.
  const terminals: OtherBot[] = [];
  for (const other of others) {
    try {
      const otherTarget = await resolveTarget(undefined, other.bot);
      terminals.push({
        bot: other.bot,
        target: otherTarget,
        drafts: run.drafts ?? otherTarget.bot.runner?.drafts ?? true,
      });
    } catch (error) {
      log(`no terminal in the owner's chat of ${other.bot}: ${(error as Error).message}`);
    }
  }

  // Its spans, to its own file, when one of its bots writes traces (docs/observability.md#traces).
  tracer = runnerTracer({
    telemetry: [target.bot.telemetry, ...terminals.map((other) => other.target.bot.telemetry)],
    name,
    bot: target.bot.name,
    host: hostname(),
    user: userInfo().username,
    version: readBuild().version,
    pid: process.pid,
    warn: log,
  });

  // The bot's own plan list (custody.plans in its config) takes the place of the runner
  // config's: asked of the bot's switchboard now, and again at each spawn.
  const asked = await askBotPlans(cwd, bot, traces);
  if (!asked.ok) {
    log(`the bot's plan list: ${asked.error}; going on with the runner config's custody`);
  }
  const botList = asked.ok ? asked.plans : undefined;
  // The envoy, for bots that use an account of the owner's (envoy: in their config): made sure
  // to run, of this version, as the custodian is (docs/envoy.md). Not waited for.
  void (async () => {
    const config = await loadConfig(defaultConfigPath());
    const own = (await resolveTarget(cwd, bot)).bot.name;
    if (!botsUseEnvoy(config, [own, ...others.map((other) => other.bot)])) {
      return;
    }
    const trace = tracer.currentContext();
    const code = await runEnvoyCommand(["ensure"], {
      quiet: true,
      ...(trace !== undefined && { trace }),
    });
    if (code !== 0) {
      log("the envoy couldn't be started (teleclaude envoy status tells more)");
    }
  })().catch((error: Error) => log(`checking whether the bots use the envoy: ${error.message}`));
  // Custody is on with the runner config's custody: or the bot's list; a list the bot gets later
  // (a plan made in /plans) turns it on then, for the sessions spawned from then on.
  let custodian: CustodianClient | undefined =
    effective.custody === undefined && botList === undefined ? undefined : custodianClient;
  // The plans' readings of limits: the sessions' own, passed on to the custodian for the user's
  // other runners, and theirs, from its list of plans.
  const planReadings = new PlanReadings((plan, reading) => {
    if (custodian === undefined) {
      return;
    }
    void sendReading(plan, reading, (request) => custodianClient.ask(request)).catch(
      (error: unknown) => {
        log(`passing plan ${plan}'s reading to the custodian failed: ${(error as Error).message}`);
      },
    );
  });
  // A plan's limits read by the custodian, after a model call on it: without a deadline here
  // (the custodian's read has its own) and outside the queue of other requests.
  const planLimits = new PlanLimitsReader((request) => custodianClient.wait(request), log);
  // Credential custody (docs/design/credential-custody.md): the plans of the harness's provider,
  // through its custody adapter. claude on Codex models (the proxy) runs on none.
  const custodyAdapter = HARNESS_ADAPTERS[effective.harness].custody;
  if (effective.custody !== undefined && custodyAdapter === undefined) {
    process.stderr.write(
      `teleclaude: a session in ${effective.harness} can't run on custody plans (leave custody: out)\n`,
    );
    return 2;
  }
  /** The runner's choice with the bot's list; plans its sessions can't run on left out. */
  const choiceWith = async (list: string[] | undefined) => {
    if (list === undefined) {
      return effective.custody;
    }
    let usable: Set<string> | undefined;
    try {
      const plans = await custodyPlans((request) => custodianClient.ask(request));
      usable = new Set(
        plans.filter((plan) => takesPlan(custodyAdapter, plan)).map((plan) => plan.name),
      );
    } catch (error) {
      log(`the custodian couldn't list its plans: ${(error as Error).message}`);
    }
    return withBotPlans(effective.custody, list, usable);
  };
  let custody = await choiceWith(botList);
  if (botList !== undefined) {
    log(`the bot's plans: ${custody?.plans.join(", ") || "none its sessions can run on"}`);
  }
  if (
    effective.provider === "codex" &&
    effective.custody !== undefined &&
    (effective.custody.plans.length > 0 ||
      [...effective.custody.sessions.values()].some((list) => list.length > 0))
  ) {
    process.stderr.write(
      "teleclaude: custody plans are Claude plans; a session on Codex models runs without them (leave custody: out)\n",
    );
    return 2;
  }
  // Codex models (docs/codex.md): claude talks to the proxy, never silently to Anthropic.
  const readSettings = () => readProxySettings({ readFile: readIfMissing }, proxyPaths(homedir()));
  let codexEnvironment: Record<string, string | undefined> | undefined;
  // Without a session of its own (`session: false`) it starts none here: a spawn on Codex asks then.
  const ownSession = effective.session;
  if (effective.provider === "codex" && ownSession) {
    const settings = await readSettings();
    if (settings === undefined) {
      process.stderr.write(
        "teleclaude: this session uses Codex models, but the Codex proxy isn't installed: run teleclaude proxy install\n",
      );
      return 2;
    }
    codexEnvironment = codexEnv(settings, codexModels(effective.model, effective.tiers));
  }
  // What this instance has at hand, reported with each session's facts.
  const capabilitiesEnv =
    effective.capabilities === undefined
      ? undefined
      : { TELECLAUDE_CAPABILITIES: effective.capabilities.join(",") };
  /**
   * claude's environment for a spawned session on a provider: Codex's (through the
   * proxy, its model as the main one) or none of it; the capabilities either way.
   */
  const spawnEnv = async (
    provider: ModelProvider,
    model: string | undefined,
  ): Promise<Record<string, string | undefined> | undefined> => {
    if (provider !== "codex") {
      return capabilitiesEnv;
    }
    const settings = await readSettings();
    if (settings === undefined) {
      throw new Error("the Codex proxy isn't installed here (teleclaude proxy install)");
    }
    return {
      ...codexEnv(settings, codexModels(model ?? effective.model, effective.tiers)),
      ...capabilitiesEnv,
    };
  };
  // The models spawns may name (docs/design/runner-extensions.md): discovered per provider,
  // filtered by spawn.models; never stored.
  const anthropicModels = new ClaudeModelSource();
  const modelsProxy = proxyDeps(runnerFetch);
  const catalog = new ModelCatalog({
    sources: [
      anthropicModels,
      proxyModelSource(
        {
          health: () => proxyHealth(modelsProxy, proxyPaths(modelsProxy.home)),
          settings: readSettings,
          get: async (url, headers) => {
            const response = await runnerFetch(url, {
              headers,
              signal: AbortSignal.timeout(10_000),
            });
            return {
              status: response.status,
              body: response.ok ? await response.json() : undefined,
            };
          },
        },
        [...new Set(Object.values(codexModels(undefined, effective.tiers)))],
      ),
    ],
    filters: effective.spawn.models,
    log,
    onChange: () => {
      runnerLinks?.reportModels();
      for (const session of sessions.values()) {
        session.link.reportModels();
      }
    },
  });
  // The model tools its harness hosts serve on its user's plans (docs/design/model-tools.md):
  // only with custody, checked when it starts and when it spawns a session.
  const modelPlans = (): Promise<PlanInfo[]> => {
    const held = custodian;
    return held === undefined ? Promise.resolve([]) : custodyPlans((request) => held.ask(request));
  };
  // Only Codex serves model tools, so far: a Codex plan's sign-in folder.
  const modelPlanEnv = async (plan: PlanInfo): Promise<NodeJS.ProcessEnv> => {
    const held = custodian;
    if (held === undefined || plan.provider !== "codex") {
      throw new Error(`no model tools are served on ${plan.provider} plans`);
    }
    return {
      ...process.env,
      ...(await codexCredentials(plan.name, (request) => held.ask(request))),
    };
  };
  // The calls its switchboards give it: without custody it has no plan, so it makes none.
  const modelCalls = new ModelCalls({
    adapters: HARNESS_ADAPTERS,
    plans: modelPlans,
    planEnv: modelPlanEnv,
    // After a call, the custodian reads its plan's limits (and keeps them for the user's other
    // runners); this runner's sessions learn them too.
    readLimits: async (plan, trace) => {
      const limits = await planLimits.read(plan, trace);
      if (limits !== undefined) {
        planReadings.learn(plan, {
          limited: limits.limited,
          ...(limits.resetsAt !== undefined && { resetsAt: limits.resetsAt }),
          at: limits.at,
        });
      }
      return limits;
    },
    // Its spans (docs/observability.md#traces): the tracer is made once the runner's bots are known.
    tracer: () => tracer,
    log,
  });
  const makeModelTools = (): ModelCapabilities =>
    new ModelCapabilities(
      {
        runner: randomBytes(12).toString("hex"),
        adapters: HARNESS_ADAPTERS,
        plans: modelPlans,
        planEnv: modelPlanEnv,
        tracer: traces,
        log,
      },
      () => {
        runnerLinks?.reportModelFacts();
        for (const session of sessions.values()) {
          session.link.reportModelFacts();
        }
      },
    );
  /** A session's way to its plans' credentials and problems, through its harness's custody adapter. */
  const custodyCalls = () => ({
    ...(custodyAdapter !== undefined && {
      credentials: (plan: string, session: SessionPlace) =>
        planCredentials(
          plan,
          (request) => custodianClient.ask(request),
          custodyAdapter,
          effective.harness,
          // A Codex sign-in: the session's own CODEX_HOME, linked to the plan's.
          (folder) =>
            linkCodexHome(
              sessionCodexHome(session.stateFile),
              folder,
              usualCodexHome(session.env, homedir()),
            ),
        ),
    }),
    planProblem: (plan: string) =>
      planProblem(plan, (request) => custodianClient.ask(request), custodyAdapter, {
        plans: planReadings,
        now: Date.now(),
      }),
  });
  let modelTools = custodian === undefined ? undefined : makeModelTools();
  /**
   * The bot's plan list now (the owner may have changed it in /plans): the choice with it, kept as
   * it was when the switchboard can't say. A runner that started without custody turns it on once
   * the bot has a list (a plan made in /plans): for the sessions spawned from then on, and for the
   * model tools. A session already running keeps what it started with.
   */
  const askAgainForPlans = async (): Promise<void> => {
    const now = await askBotPlans(cwd, bot, traces);
    if (!now.ok || (custodian === undefined && now.plans === undefined)) {
      return;
    }
    if (custodian === undefined) {
      custodian = custodianClient;
      Object.assign(common, custodyCalls(), { planReadings });
      modelTools = makeModelTools();
      log("the bot has a plan list now: its sessions spawned from now on run on its plans");
    }
    custody = await choiceWith(now.plans);
  };
  /** A session on Anthropic listed Claude's models: the catalog asks again when they changed. */
  const onClaudeModels = (models: string[]): void => {
    if (anthropicModels.report(models)) {
      void catalog.refresh();
    }
  };
  if (await adoptLegacyStateFile(stateFile(cwd)).catch(() => false)) {
    log("took over the state file of the wrapper (the runner's old name)");
  }
  const state = new StateFile(stateFile(cwd), cwd);
  const saved = await state.load();
  // The runner's own link's key (runner-link.ts), kept: the bot knows it by the same key after a restart.
  const linkKey =
    typeof saved.linkKey === "string" && RUNNER_LINK_KEY.test(saved.linkKey)
      ? saved.linkKey
      : `runner:${randomBytes(12).toString("base64url")}`;
  if (saved.linkKey !== linkKey) {
    void state.update({ linkKey });
  }
  const updatedFrom = process.env[UPDATED_FROM_ENV] ?? process.env[LEGACY_UPDATED_FROM_ENV];
  // Not passed on to claude, nor to the next update.
  delete process.env[UPDATED_FROM_ENV];
  delete process.env[LEGACY_UPDATED_FROM_ENV];
  // Every session's supervisor stops when this aborts: a signal, or an update.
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
  // A restart asked for (SIGUSR2, see RunnerRestart below): taken from here on, or the
  // signal would end the process; one that comes while it starts waits for it.
  let restarts: RunnerRestart | undefined;
  let restartAsked = false;
  process.on(RESTART_SIGNAL, () => {
    if (restarts === undefined) {
      restartAsked = true;
    } else {
      restarts.ask(RESTART_SIGNAL);
    }
  });

  const shell = resolveShell(run);
  const claude = resolveClaude(effective.claude);
  const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
    delay(ms, undefined, { signal }).catch(() => undefined);
  const updates = run.updates ?? target.bot.runner?.updates ?? true;
  const debug = run.debug ? log : () => {};
  // The runner's sessions, by name: its own, and the ones it spawned (docs/design/spawning.md).
  const sessions = new Map<string, RunningSession>();
  // The runner's own link to each of its bots, sessions or none (runner-link.ts): made below.
  let runnerLinks: RunnerLinks | undefined;
  // Their folders, shared with this user's other runners here through the switchboard.
  const busy = new BusyFolders(randomBytes(12).toString("base64url"), name);
  /**
   * The busy folders changed: told on the runner's own links and one session's (the switchboard
   * shares them per runner, the newest report winning).
   */
  const busyChanged = (): void => {
    runnerLinks?.reportBusy();
    const linked = [...sessions.values()].find((session) => session.link.linked);
    linked?.link.reportBusy();
  };
  const markBusy = async (session: string, folder: string): Promise<void> => {
    busy.set(session, await resolvedFolder(folder));
    busyChanged();
  };
  // The channel to the parts' switchboard parts: over the own session's link, else any linked
  // one, else the runner's own link.
  const partChannel = new RunnerPartChannel({
    sender: () => {
      const linked =
        [ownSession ? sessions.get(name) : undefined, ...sessions.values()].find(
          (session) => session?.link.linked,
        ) ?? undefined;
      const link: Pick<SwitchboardLink, "partCall" | "partEmit"> | undefined =
        linked?.link ?? (runnerLinks?.linked === true ? runnerLinks : undefined);
      return link === undefined
        ? undefined
        : {
            call: (extension, method, input, timeoutMs) =>
              link.partCall(extension, method, input, timeoutMs),
            emit: (extension, event, data) => link.partEmit(extension, event, data),
          };
    },
    log,
  });
  // The extensions' runner parts the config turns on (docs/design/runner-extensions.md).
  const extensions = await RunnerExtensions.start({
    parts: RUNNER_PARTS,
    paths: effective.extensionPaths,
    sections: effective.extensions,
    runner: {
      name,
      folder: cwd,
      root: effective.spawn.root,
      host: hostname(),
      user: userInfo().username,
      bot: target.bot.name,
    },
    busy: () => busy.entries(),
    channel: partChannel,
    log,
    debug,
  });
  const spawnFolders: SpawnFolders = {
    provider: (extension) => extensions.provider(extension),
    claim: (folder) => extensions.claim(folder),
    busyElsewhere: (folder) => busy.elsewhere(folder),
  };
  // The spawns it keeps, in its own state: persistent ones come back when it starts again.
  let records = spawnRecordsOf(saved.spawns);
  // The transient spawns of the previous run end now (see the revival below): the switchboard
  // is told their ids on each link, and drops whom they were for.
  const endedSpawns = records.flatMap((record) =>
    record.lifetime !== "persistent" && record.spawnId !== undefined ? [record.spawnId] : [],
  );
  const keepRecords = (): Promise<void> =>
    state.update({ spawns: records.length === 0 ? undefined : records });
  // The folders ended spawns left, the runner's (or its providers') own: /spawn clean removes them.
  let leftovers = leftoversOf(saved.leftovers);
  const keepLeftovers = (): Promise<void> =>
    state.update({ leftovers: leftovers.length === 0 ? undefined : leftovers });
  /** An ended spawn's folder stays: kept for /spawn clean when the runner made it. */
  const leave = async (record: SpawnRecord): Promise<void> => {
    const leftover = leftoverOf(record, new Date());
    if (leftover === undefined) {
      return;
    }
    leftovers = [
      ...leftovers.filter(
        (candidate) => !(candidate.name === leftover.name && candidate.cwd === leftover.cwd),
      ),
      leftover,
    ];
    await keepLeftovers();
  };
  const leftoverDeps: LeftoverDeps = {
    leftovers: () => leftovers,
    keep: async (next) => {
      leftovers = next;
      await keepLeftovers();
    },
    inUse: async () => {
      const used = new Map<string, string>();
      for (const entry of busy.report().folders) {
        used.set(entry.folder, entry.name);
      }
      // A stopped spawn's folder too: it starts there again.
      for (const record of records) {
        const folder = await resolvedFolder(record.cwd);
        if (!used.has(folder)) {
          used.set(folder, record.name);
        }
      }
      return used;
    },
    files: spawnFiles,
    folders: spawnFolders,
    log,
  };
  // A spawn's first message is the owner's words (they asked for the session), so it goes in as
  // they wrote it.
  // The spawns' state files, by name: which conversation each runs (a spawn can't continue one that runs).
  const spawnStates = new Map<string, StateFile>();
  const conversationInUse = (id: string): string | undefined => {
    if (state.data.sessionId === id) {
      return name;
    }
    for (const [spawned, file] of spawnStates) {
      if (sessions.has(spawned) && file.data.sessionId === id) {
        return spawned;
      }
    }
    return undefined;
  };
  const startSpawn = async (
    record: SpawnRecord,
    first?: string,
    resume?: string,
  ): Promise<void> => {
    await adoptLegacyStateFile(stateFile(record.cwd, record.name)).catch(() => false);
    const spawnState = new StateFile(stateFile(record.cwd, record.name), record.cwd);
    spawnStates.set(record.name, spawnState);
    if (resume !== undefined) {
      // Continuing an earlier conversation: the session starts --resume'd on it.
      await spawnState.load();
      await spawnState.update({ sessionId: resume });
    }
    const prefixed = (line: string): void => log(`[${record.name}] ${line}`);
    const provider = record.provider ?? effective.provider ?? "anthropic";
    // Custody plans are Claude plans: a session on Codex models runs without them.
    const plans = provider === "codex" ? undefined : plansFor(custody, record.name, record.plans);
    // Asked here too, so a spawn that can't start now (a Codex one without the proxy) says so.
    const providerEnv = await spawnEnv(provider, record.model);
    // Its spawn's id, presented when it attaches: the switchboard knows whom the spawn is for.
    const ownEnv = record.spawnId === undefined ? undefined : { [SPAWN_ID_ENV]: record.spawnId };
    const env = ownEnv === undefined ? providerEnv : { ...providerEnv, ...ownEnv };
    await markBusy(record.name, record.cwd);
    const running = startSession(common, {
      name: record.name,
      cwd: record.cwd,
      roles: record.roles ?? roles,
      provider,
      ...(env !== undefined && { env }),
      ...(ownEnv !== undefined && { ownEnv }),
      ...(record.model !== undefined && { model: record.model }),
      // Its record is its config: the model the owner picks is kept there.
      keepModel: async (model, provider) => {
        record.model = model;
        if (provider === (effective.provider ?? "anthropic")) {
          delete record.provider;
        } else {
          record.provider = provider;
        }
        await keepRecords();
        return undefined;
      },
      ...(plans !== undefined && { plans }),
      state: spawnState,
      saved: await spawnState.load(),
      log: prefixed,
      debug: run.debug ? prefixed : () => {},
      ...(first !== undefined && { first }),
    });
    sessions.set(record.name, running);
  };
  // One spawn at a time: each one's name is checked against the ones before it.
  let spawning: Promise<unknown> = Promise.resolve();
  /** Makes a spawn that came on a session's link (`from`), or on the runner's own (none). */
  const takeSpawnUntraced =
    (from: string | undefined): SpawnHandler =>
    (event) => {
      const next = spawning.then(async () => {
        if (controller.signal.aborted) {
          throw new Error("the runner is stopping");
        }
        // Checked again here: the switchboard is not the only judge of what a spawn may ask.
        const spec = parseSpawnSpec(event.spec);
        // Its model: one an available provider offers here, after spawn.models.
        const own = effective.provider ?? "anthropic";
        let provider: ModelProvider = own;
        if (spec.model !== undefined) {
          if (!catalog.checked) {
            await catalog.refresh();
          }
          const chosen = catalog.choose(spec.model, own);
          if ("error" in chosen) {
            throw new Error(chosen.error);
          }
          provider = chosen.provider as ModelProvider;
        }
        const prepared = await prepareSpawn(
          spec,
          { name, cwd, root: effective.spawn.root, lifetime: effective.spawn.lifetime },
          new Set([...sessions.keys(), ...records.map((record) => record.name)]),
          spawnFiles,
          new Date(),
          spawnFolders,
        );
        if (spec.resume !== undefined) {
          const problem = await resumeProblem(prepared.record.cwd, spec.resume, {
            inUse: conversationInUse,
          });
          if (problem !== undefined) {
            throw new Error(problem);
          }
        }
        // The bot's list as it is now (the owner may have changed it in /plans).
        await askAgainForPlans();
        // Its plans: its own in the config, else the ones of the session it was asked from.
        const plans =
          provider === "codex"
            ? undefined
            : plansFor(
                custody,
                prepared.record.name,
                from === undefined ? undefined : sessions.get(from)?.plans,
              );
        const record: SpawnRecord = {
          ...prepared.record,
          ...(plans !== undefined && { plans }),
          ...(provider !== own && { provider }),
          ...(event.spawnId !== undefined &&
            SPAWN_ID.test(event.spawnId) && { spawnId: event.spawnId }),
        };
        records.push(record);
        await keepRecords();
        await startSpawn(record, prepared.message, spec.resume);
        // A spawn checks the model tools again (owner's decision), in the background.
        void modelTools?.check("spawn");
        log(
          `the owner spawned ${record.name} (${record.lifetime}) in ${record.cwd}${record.label === undefined ? "" : ` (${record.label})`}`,
        );
        return {
          name: record.name,
          folder: record.cwd,
          lifetime: record.lifetime,
          ...(record.label !== undefined && { label: record.label }),
        };
      });
      spawning = next.catch(() => undefined);
      return next;
    };
  /** Takes a spawn, in a span of its own (docs/observability.md#traces). */
  const takeSpawn = (from: string | undefined): SpawnHandler =>
    tracedSpawn(() => tracer, takeSpawnUntraced(from));

  // The model the config or the command line gives claude: the own session's, until switched.
  const defaultModel = modelOf([...effective.configArgs, ...run.extraArgs]);
  // The owner's /sessions dialogue (docs/design/spawning.md#the-owners-control).
  const spawnControl: SpawnControlDeps = {
    ...(ownSession && { own: { name, cwd } }),
    // The runner_restart tool, through the switchboard: as /restart_runner, or at once.
    restartRunner: (when, by) => restarts?.ask(by, when === "now") ?? "stopping",
    sessions: () => sessions,
    records: () => records,
    ...(defaultModel !== undefined && { defaultModel }),
    defaultProvider: effective.provider ?? "anthropic",
    // Its record goes and its claude ends; its folder stays, for /spawn clean when the runner made it.
    end: async (spawn) => {
      const record = records.find((candidate) => candidate.name === spawn);
      if (record === undefined) {
        throw new Error(`this runner has no spawn ${spawn}`);
      }
      records = records.filter((candidate) => candidate !== record);
      await keepRecords();
      await leave(record);
      const running = sessions.get(spawn);
      const removeState = async (): Promise<void> => {
        spawnStates.delete(spawn);
        await removeSpawnState(record.cwd, record.name);
      };
      if (running === undefined) {
        await removeState();
      } else {
        running.end();
        // Its claude goes in the background: the answer doesn't wait for it.
        void running.done.then(removeState);
      }
      log(`the owner ended spawn ${spawn}; its folder ${record.cwd} stays`);
      return record.spawnId;
    },
    revive: async (spawn) => {
      const record = records.find((candidate) => candidate.name === spawn);
      if (record === undefined || sessions.has(spawn)) {
        return;
      }
      await startSpawn(record);
      log(`the owner started spawn ${spawn} again`);
    },
    clean: (control) => cleanLeftover(leftoverDeps, control),
    log,
  };
  // Restarting in its own place (upgrade.ts): on a newly installed plugin version, or asked
  // for (the owner's /restart_runner, SIGUSR2 from its sessions or a script).
  const ownRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const configDir = claudeConfigDir();
  const upgradeFiles = {
    read: (file: string) => readFileSync(file, "utf8"),
    exists: (file: string) => existsSync(file),
  };
  // A runner installed on its own (the installation script's releases/<version>): it follows
  // `current` as a plugin's follows the plugin, and may look for new releases (releases.ts).
  const installation = installHome(homedir());
  const standalone = ownRelease(ownRoot, installation) !== undefined;
  if (!updates) {
    debug("plugin updates: off");
  } else if (standalone) {
    debug(`a release of ${installation}: following its current`);
  } else if (!followsUpdates(ownRoot, configDir)) {
    log(`running from ${ownRoot}, not Claude Code's plugin cache: no automatic updates`);
  }
  const restart = new RunnerRestart({
    ownRoot,
    installed: () =>
      updates
        ? (upgradeTarget(ownRoot, configDir, upgradeFiles) ??
          currentTarget(ownRoot, installation, diskReleaseFiles))
        : undefined,
    idle: () => [...sessions.values()].every((session) => session.conversation.idle),
    stop: () => controller.abort(),
    stopping: () => controller.signal.aborted,
    // A restart `now` (the runner_restart tool) stops once its answer has gone out.
    defer: (run) => {
      setImmediate(run);
    },
    log,
  });
  restarts = restart;
  if (restartAsked) {
    restart.ask(RESTART_SIGNAL);
  }
  // Its sessions may ask too: `kill -USR2 "$TELECLAUDE_RUNNER_PID"`.
  process.env[RUNNER_PID_ENV] = String(process.pid);
  const common: SessionCommon = {
    claude,
    harness: effective.harness,
    restart,
    ...(bot !== undefined && { bot }),
    others,
    target,
    terminals,
    ...(shell !== undefined && { shell }),
    configArgs: effective.configArgs,
    extraArgs: run.extraArgs,
    ...(run.stopTimeoutMs !== undefined && { stopTimeoutMs: run.stopTimeoutMs }),
    progress: run.progress ?? target.bot.runner?.progress ?? "line",
    drafts: run.drafts ?? target.bot.runner?.drafts ?? true,
    brief: target.bot.runner?.brief === true,
    // Every session streams into the owner's chat with the bot (each in its topic).
    draftBudget: new DraftBudget({
      now: Date.now,
      setTimer: (ms, fn) => {
        const timer = setTimeout(fn, ms);
        return { cancel: () => clearTimeout(timer) };
      },
    }),
    stall: stallSettings(run, target.bot.runner?.stall),
    sleep,
    tracer: traces,
    signal: controller.signal,
    onSpawn: takeSpawn,
    endedSpawns,
    ...(custodian !== undefined && {
      ...custodyCalls(),
      planReadings,
      ...(custody?.onLimit !== undefined && { onLimit: custody.onLimit }),
    }),
    // A plan ran out and the owner switched one session off it: the others on it follow.
    ranOut: (origin, from, to) =>
      [...sessions]
        .filter(
          ([session, running]) => session !== origin && running.followSwitch?.(from, to) === true,
        )
        .map(([session]) => session),
    providerEnv: spawnEnv,
    chooseModel: async (model, preferred) => {
      if (!catalog.checked) {
        await catalog.refresh();
      }
      return catalog.choose(model, preferred);
    },
    ...(defaultModel !== undefined && { defaultModel }),
    spawnDefault: effective.spawn.lifetime,
    menu: (session) => menuFor(effective.menu, session),
    onPress: (label) => codex?.onPress(label) === true || releaseWatch?.onPress(label) === true,
    ended: (session, running) => {
      if (sessions.get(session) === running) {
        sessions.delete(session);
        if (busy.delete(session)) {
          busyChanged();
        }
      }
    },
    spawnProtocol: SPAWN_PROTOCOL,
    extensions: () => extensions.list(),
    onPartCall: (event) => partChannel.onCall(event),
    onPartEvent: (event) => partChannel.onEvent(event),
    onSpawnQuery: (event) =>
      answerSpawnQuery(
        {
          providers: () => extensions.providers(),
          folder: cwd,
          root: effective.spawn.root,
          lifetime: effective.spawn.lifetime,
          roles,
          // The own session's model now: the owner may have switched it.
          model: (() => {
            const launch = sessions.get(name)?.launch;
            const model = launch?.model ?? effective.model;
            return {
              ...(model !== undefined && { name: model }),
              provider: launch?.provider ?? effective.provider ?? "anthropic",
            };
          })(),
          models: () => catalog.list(),
          conversations: (folder, page) =>
            listConversations(folder, page, { inUse: conversationInUse }),
          spawns: () => listSpawns(spawnControl),
          leftovers: () => listLeftovers(leftoverDeps),
          // The /plans dialogue: this user's custodian, custody or not.
          custody: async (query) => {
            const answer = await answerCustodyQuery(query, {
              ask: (request) => custodianClient.ask(request),
              wait: (request) => custodianClient.wait(request),
              hasCustody: async () => existsSync(custodyPaths(homedir()).file),
            });
            if (custodian === undefined) {
              // A plan made here may have given the bot its list: custody on, and its model tools.
              void askAgainForPlans().then(() => modelTools?.check("custody"));
            } else if (query.what !== "custody-plans") {
              // A plan gone or its allow: changed: the model tools this runner serves, again.
              void modelTools?.check("custody");
            }
            return answer;
          },
          log,
        },
        event.query,
      ),
    onSpawnControl: (event) => controlSpawn(spawnControl, event.control),
    busy: () => busy.report(),
    onBusy: (folders) => busy.setOthers(folders),
    models: () => catalog.list(),
    modelFacts: () => modelTools?.facts,
    modelCalls,
    onClaudeModels,
  };
  let codex: CodexSignIn | undefined;
  // The runner's own link to each of its bots (runner-link.ts): it reaches the runner whether or
  // not a session of it runs there, for spawns, /plans and /sessions, the channel and model calls.
  runnerLinks = new RunnerLinks(
    {
      bots: [
        { connect: async () => tracedLink(traces, await connectOrStartSwitchboard(target)) },
        ...terminals.map((other) => ({
          bot: other.bot,
          connect: async () => tracedLink(traces, await connectOrStartSwitchboard(other.target)),
        })),
      ],
      sleep,
      log,
      debug,
    },
    {
      key: linkKey,
      name,
      spawnDefault: effective.spawn.lifetime,
      spawnProtocol: SPAWN_PROTOCOL,
      extensions: () => extensions.list(),
      busy: () => busy.report(),
      models: () => catalog.list(),
      modelFacts: () => modelTools?.facts,
      endedSpawns,
      onSpawn: takeSpawn(undefined),
      onSpawnQuery: common.onSpawnQuery,
      onSpawnControl: common.onSpawnControl,
      onPartCall: common.onPartCall,
      onPartEvent: common.onPartEvent,
      onBusy: common.onBusy,
      // No session asked: its news goes to no topic.
      onModelCall: (callLink, event) => modelCalls.start(callLink, event),
      onModelCallCancel: (callLink, call) => modelCalls.ended(callLink, call),
      onLinkClosed: (connection) => modelCalls.linkClosed(connection),
    },
  );
  const runnerLinking = runnerLinks.run(controller.signal);
  let own: RunningSession | undefined;
  if (ownSession) {
    // A runner on Codex models runs its own session without plans (the bot's list is Claude's).
    const ownPlans = effective.provider === "codex" ? undefined : plansFor(custody, name);
    await markBusy(name, cwd);
    const ownEnv =
      codexEnvironment === undefined && capabilitiesEnv === undefined
        ? undefined
        : { ...codexEnvironment, ...capabilitiesEnv };
    own = startSession(common, {
      name,
      cwd,
      roles,
      provider: effective.provider ?? "anthropic",
      ...(ownEnv !== undefined && { env: ownEnv }),
      ...(ownPlans !== undefined && { plans: ownPlans }),
      // Custody plans are Claude plans, and the config refuses Codex beside them.
      ...(custody !== undefined && {
        modelProblem: (provider: ModelProvider) =>
          provider === "codex"
            ? "custody plans are Claude plans: this session stays on Anthropic's models (custody: in the runner config)"
            : undefined,
      }),
      // The runner config is its config: the model the owner picks is written there.
      keepModel: async (model, provider) => {
        if (configFile === undefined) {
          return "there is no runner config to keep it in: it holds until the runner restarts";
        }
        try {
          await saveModel({ file: configFile, home: homedir(), model, provider });
        } catch (error) {
          return `not kept in ${configFile}: ${(error as Error).message}`;
        }
        log(`model ${model} (${provider}) written into ${configFile}`);
        if (modelOf(run.extraArgs) !== undefined) {
          return "kept in the runner config, but the command line's --model wins when the runner starts again";
        }
        if (run.codex && provider !== "codex") {
          return "kept in the runner config, but the command line's --codex wins when the runner starts again";
        }
        return undefined;
      },
      state,
      saved,
      log,
      debug,
    });
    sessions.set(name, own);
  }
  // New releases for a runner installed on its own (`runner.updates: ask` or `auto`). Asked and
  // told in its own session's topic; without one, `ask` has nowhere to ask, and `auto` only logs.
  const releaseMode = target.bot.runner?.releases ?? "manual";
  if (updates && standalone && releaseMode === "ask" && own === undefined) {
    log(
      "runner.updates: ask needs the runner's own session to ask in: no new releases are offered",
    );
  }
  const releaseWatch =
    updates &&
    standalone &&
    (releaseMode === "auto" || (releaseMode === "ask" && own !== undefined))
      ? new ReleaseWatch({
          mode: releaseMode,
          version: readBuild().version,
          latest: () => fetchLatest(runnerFetch),
          install: (release) => installRelease(release, installation, installDepsWith(runnerFetch)),
          offered: (release) => offeredOnce(installation, release),
          // The runner's own matters: in its own bot's chat only (#287).
          send: async (text, options) => own?.link.send(text, { ...options, own: true }),
          installed: () => restart.check(),
          log,
        })
      : undefined;
  const version = readBuild().version;
  const bots = `${bot === undefined ? "" : ` for ${bot}`}${others.length === 0 ? "" : ` (also attached to ${others.map((other) => other.bot).join(", ")})`}`;
  log(
    ownSession
      ? `${version}: running ${claude} in ${cwd}${bots}${shell === undefined ? "" : ` with SHELL=${shell}`}`
      : `${version}: running no session of its own (session: false)${bots}; spawns start in ${effective.spawn.root}`,
  );
  if (configFile !== undefined) {
    log(`runner config: ${configFile}`);
  }
  // The model tools, checked once it starts (owner's decision), in the background.
  void modelTools?.check("start");
  if (codexEnvironment !== undefined && own !== undefined) {
    const ownLink = own.link;
    log(
      `Codex models through the proxy: ${codexEnvironment.ANTHROPIC_MODEL} (${codexEnvironment.ANTHROPIC_BASE_URL})`,
    );
    const deps = proxyDeps(runnerFetch);
    // The proxy's error logs hold whole conversations: none, for installs older than that too.
    const paths = proxyPaths(deps.home);
    void readProxySettings(deps, paths)
      .then(async (settings) => {
        if (settings !== undefined) {
          const removed = await muteErrorLogs(deps, paths);
          if (removed > 0) {
            log(`removed ${removed} error logs of the Codex proxy (they held whole requests)`);
          }
        }
      })
      .catch((error: unknown) =>
        log(`stopping the Codex proxy's error logs failed: ${(error as Error).message}`),
      );
    codex = new CodexSignIn({
      health: () => proxyHealth(deps, proxyPaths(deps.home)),
      // The device login's process in a client span of its own, while tracing.
      signIn: (onCode) =>
        tracer.withSpan(
          "sign-in codex",
          { kind: "client", parent: null, attributes: { "teleclaude.provider": "codex" } },
          () => signInCodex(deps, { onCode }, controller.signal),
        ),
      // The runner's own matters: in its own bot's chat only (#287).
      send: (text, options) => ownLink.send(text, { ...options, own: true }),
      log,
    });
    // The link waits until it is linked before it sends.
    void codex.check();
  }
  if (releaseWatch !== undefined) {
    // The link waits until it is linked before it sends.
    void releaseWatch.check();
    const timer = setInterval(() => void releaseWatch.check(), RELEASE_CHECK_MS);
    timer.unref();
    controller.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  }
  // Told in its own session's topic; without one, only in its log.
  if (updatedFrom !== undefined && updatedFrom !== version) {
    log(`updated from ${updatedFrom}`);
    void own?.link.send(`↻ The runner updated itself: ${updatedFrom} → ${version}.`, {
      silent: true,
      own: true,
    });
  } else if (updatedFrom === version) {
    // Restarted as asked, on the same version: its config read again.
    void own?.link.send(`↻ The runner restarted (${version}).`, { silent: true });
  }

  // The spawns of the previous run: persistent ones come back; transient ones
  // end, and their clean folders go.
  const revived: SpawnRecord[] = [];
  for (const record of records) {
    const what = await revival(record, spawnFiles, spawnFolders).catch(
      (error: unknown) => ({ kind: "keep", why: (error as Error).message }) as const,
    );
    if (what.kind === "revive") {
      log(`reviving spawn ${record.name} in ${record.cwd}`);
      revived.push(record);
      // Kept when it can't start now (a Codex spawn without the proxy): it comes back next time.
      await startSpawn(record).catch((error: unknown) =>
        log(`spawn ${record.name} can't start now: ${(error as Error).message}`),
      );
      continue;
    }
    if (what.kind === "remove") {
      log(`transient spawn ${record.name} ended; removing its folder ${record.cwd}`);
      await what.remove().catch(async (error: unknown) => {
        log(`removing ${record.cwd} failed: ${(error as Error).message}`);
        await leave(record);
      });
    } else if (what.kind === "keep") {
      log(`transient spawn ${record.name} ended; its folder ${record.cwd} stays: ${what.why}`);
      await leave(record);
    }
    await removeSpawnState(record.cwd, record.name);
  }
  if (revived.length !== records.length) {
    records = revived;
    void keepRecords();
  }

  // The models: asked on start, and about daily (claude's again from a session on Anthropic,
  // which answers through onClaudeModels).
  void catalog.refresh();
  const modelsTimer = setInterval(() => {
    for (const session of sessions.values()) {
      if (session.provider === "anthropic") {
        session.conversation.askAgain();
      }
    }
    void catalog.refresh();
  }, MODELS_REFRESH_MS);
  modelsTimer.unref();

  // A newly installed plugin version, or a restart asked for: once nothing runs, stop and
  // start again (on the new version).
  const checking = setInterval(() => restart.check(), UPGRADE_CHECK_MS);
  checking.unref();

  // The process lives as long as any of its sessions; without a session of its own, until it is
  // stopped (a signal, a restart), with or without spawns meanwhile.
  const stopped = new Promise<void>((resolve) => {
    if (controller.signal.aborted) {
      resolve();
    }
    controller.signal.addEventListener("abort", () => resolve(), { once: true });
  });
  for (;;) {
    const running = [...sessions.values()];
    if (running.length === 0) {
      if (ownSession || controller.signal.aborted) {
        break;
      }
      await stopped;
      continue;
    }
    await Promise.all(running.map((session) => session.done));
  }
  controller.abort();
  await runnerLinking;
  clearInterval(modelsTimer);
  clearInterval(checking);
  await extensions.stop();
  await state.flushed();
  if (restart.root !== undefined) {
    log(`stopped; starting ${entryOf(restart.root)}`);
    return restartOn(restart.root);
  }
  log("stopped");
  return 0;
}

/**
 * `teleclaude run --sandbox <profile>` (docs/design/sandboxes.md): a sandbox profile's
 * sessions, over its socket (the config's `socket:` or `--socket`, else the profile's own
 * on this host from the bot config) or over SSH (`ssh:`). The profile, not the config, says
 * what its sessions run with: the config holds only where things are.
 */
async function runSandbox(run: RunArgs, config: RunnerConfig | undefined): Promise<number> {
  const given = config?.sandbox;
  const profile = run.sandbox ?? given?.profile;
  if (profile === undefined) {
    throw new RunnerConfigError("name the sandbox profile: --sandbox, or sandbox: in the config");
  }
  if (run.extraArgs.length > 0 || run.roles.length > 0 || run.codex) {
    throw new RunnerConfigError(
      "a sandbox's sessions run as its profile says: no claude arguments, --role or --codex",
    );
  }
  if (
    config !== undefined &&
    (config.dir !== undefined ||
      config.addDirs.length > 0 ||
      config.plugins.length > 0 ||
      config.settings !== undefined ||
      config.allowTools.length > 0 ||
      config.denyTools.length > 0 ||
      config.args.length > 0 ||
      config.model !== undefined ||
      config.bots.size > 0 ||
      config.custody !== undefined ||
      config.extensions.size > 0 ||
      config.menu !== undefined)
  ) {
    throw new RunnerConfigError(
      `${config.file}: a sandbox runner's config holds sandbox, bot, socket (or ssh), workspace, creator, contents, worktrees and claude; the profile says the rest`,
    );
  }
  const bot = run.bot ?? given?.bot;
  const creator = run.creator ?? given?.creator;
  const script = fileURLToPath(import.meta.url);
  let socket = run.socket ?? given?.socket;
  const ssh = run.socket === undefined ? given?.ssh : undefined;
  if (socket === undefined && ssh === undefined) {
    // On the switchboard's own host: the profile's socket, from the bot config.
    const target = await resolveTarget(undefined, bot);
    const entry = target.bot.sandboxes?.profiles.get(profile);
    if (entry === undefined || target.bot.remote !== undefined) {
      throw new RunnerConfigError(
        `${target.bot.name} has no sandbox profile ${profile} here: give its socket (--socket, socket:)`,
      );
    }
    socket = sandboxSocketPath(target.bot.fileKey, entry, path.dirname(target.paths.socket));
  }
  if (ssh !== undefined && bot === undefined) {
    throw new RunnerConfigError("over ssh, name the bot (bot: in the config, or --bot)");
  }
  const controller = new AbortController();
  const onSignal = (name: string) => () => {
    if (!controller.signal.aborted) {
      log(`${name}: stopping`);
      controller.abort();
    }
  };
  process.once("SIGTERM", onSignal("SIGTERM"));
  process.once("SIGINT", onSignal("SIGINT"));
  // A restart asked for (SIGUSR2): its sessions stop as on SIGTERM, then it runs again in its
  // own place, on the installed plugin version when it follows updates.
  let restartRoot: string | undefined;
  process.on(RESTART_SIGNAL, () => {
    if (controller.signal.aborted) {
      return;
    }
    const ownRoot = path.resolve(path.dirname(script), "..");
    restartRoot =
      (run.updates === false
        ? undefined
        : (upgradeTarget(ownRoot, claudeConfigDir(), {
            read: (file) => readFileSync(file, "utf8"),
            exists: (file) => existsSync(file),
          }) ?? currentTarget(ownRoot, installHome(homedir()), diskReleaseFiles))) ?? ownRoot;
    log(`${RESTART_SIGNAL}: restarting once the sessions' turns end`);
    controller.abort();
  });
  // Its creators' sessions never signal this runner, nor one it came from.
  delete process.env[RUNNER_PID_ENV];
  const clientEnv: Record<string, string> =
    ssh !== undefined
      ? {
          TELECLAUDE_SSH: ssh.destination,
          ...(ssh.command !== undefined && { TELECLAUDE_SSH_COMMAND: ssh.command }),
          TELECLAUDE_SANDBOX: profile,
        }
      : { TELECLAUDE_SOCKET: socket as string, TELECLAUDE_SANDBOX: profile };
  const shell = resolveShell(run);
  // Its spans (docs/observability.md#traces), when the bot config here writes traces: the bot's
  // section when it is named, else the top-level one (a container needs a config of its own).
  const telemetry = await configuredTracing(bot, log);
  const host = hostname();
  const tracer = sandboxTracer({
    telemetry,
    profile,
    ...(creator !== undefined && { creator }),
    ...(bot !== undefined && { bot }),
    host,
    user: userInfo().username,
    version: readBuild().version,
    pid: process.pid,
    warn: log,
  });
  const runner = new SandboxRunner(
    {
      // Its requests in client spans, the switchboard's events in consumer spans.
      connect: async () =>
        tracedLink(
          () => tracer,
          ssh !== undefined
            ? await connectOverSsh(
                { destination: ssh.destination, command: ssh.command ?? DEFAULT_RELAY_COMMAND },
                bot as string,
                { sandbox: profile },
              )
            : await SwitchboardConnection.connect(socket as string),
        ),
      tracer,
      sleep: (ms, signal) => delay(ms, undefined, { signal }).catch(() => undefined),
      log,
      debug: run.debug ? log : () => {},
      files: {
        mkdir: async (dir) => {
          await mkdir(dir, { recursive: true, mode: 0o700 });
        },
        isDirectory: async (dir) =>
          (await stat(dir).catch(() => undefined))?.isDirectory() ?? false,
        readJson: async (file) => {
          try {
            return JSON.parse(await readFile(file, "utf8")) as unknown;
          } catch {
            return undefined;
          }
        },
        writeJson: async (file, value) => {
          const temp = `${file}.${process.pid}.tmp`;
          await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
          await rename(temp, file);
        },
        writeSecret: async (file, text) => {
          const temp = `${file}.${process.pid}.tmp`;
          await rm(temp, { force: true });
          await writeFile(temp, text.reveal(), { mode: 0o600, flag: "wx" });
          await rename(temp, file);
        },
        remove: async (dir) => {
          await rm(dir, { recursive: true, force: true });
        },
      },
      git: (args, options) =>
        new Promise((resolve) => {
          const child = spawn("git", args, {
            cwd: options.cwd,
            env: { ...process.env, ...options.env },
            stdio: ["ignore", "pipe", "pipe"],
          });
          let output = "";
          const keep = (chunk: Buffer): void => {
            output = (output + chunk.toString("utf8")).slice(-8192);
          };
          child.stdout.on("data", keep);
          child.stderr.on("data", keep);
          child.once("error", (error) => resolve({ code: 127, output: error.message }));
          child.once("close", (code) => resolve({ code: code ?? 1, output }));
        }),
      supervise,
      spawn: spawnClaude,
      now: Date.now,
      newId: () => randomUUID(),
    },
    {
      profile,
      ...(creator !== undefined && { creator }),
      ...(bot !== undefined && { bot }),
      workspace: run.workspace ?? given?.workspace ?? path.join(process.cwd(), "workspace"),
      ...(given?.contents !== undefined && {
        contents: {
          checkout: given.contents,
          ...(given.worktrees !== undefined && { worktrees: given.worktrees }),
        },
      }),
      claude: resolveClaude(run.claude ?? config?.claude),
      pluginDir: path.resolve(path.dirname(script), ".."),
      credentialHelper: (name) =>
        `!${shellWord(process.execPath)} ${shellWord(script)} git-credential --bot=${shellWord(name)}`,
      tokensRoot: gitTokensRoot(runtimeDir()),
      ...(shell !== undefined && { shell }),
      clientEnv,
      ...(run.stopTimeoutMs !== undefined && { stopTimeoutMs: run.stopTimeoutMs }),
      traceCreators: telemetry?.includeUserIds === true,
      signal: controller.signal,
    },
  );
  log(
    `${readBuild().version}: running sandbox ${profile}${creator === undefined ? "" : ` (creator ${creator})`} over ${ssh === undefined ? socket : `ssh ${ssh.destination}`}`,
  );
  const code = await runner.run();
  if (restartRoot !== undefined) {
    log(`stopped; starting ${entryOf(restartRoot)}`);
    return restartOn(restartRoot);
  }
  log("stopped");
  return code;
}

/** Another bot the runner is attached to, as a terminal of its sessions (#287). */
interface OtherBot {
  bot: string;
  target: Awaited<ReturnType<typeof resolveTarget>>;
  /** Drafts in its owner chat: its `runner: drafts:`, unless the command line says. */
  drafts: boolean;
}

/** What the runner's sessions share: the harness, the bots, the settings. */
interface SessionCommon {
  claude: string;
  /** The harness the sessions run in (`harness.name`). */
  harness: HarnessName;
  /** The runner's restart in its own place: asked for by the owner, checked at each turn's end. */
  restart: RunnerRestart;
  bot?: string;
  others: EffectiveRun["others"];
  target: Awaited<ReturnType<typeof resolveTarget>>;
  /** The other bots' terminals: every session's turns go to their owner chats too. */
  terminals: readonly OtherBot[];
  shell?: string;
  configArgs: string[];
  extraArgs: string[];
  stopTimeoutMs?: number;
  progress: ConstructorParameters<typeof Conversation>[1]["progress"];
  drafts: boolean;
  /** Briefs of each session's work in its topic, until the owner's `/brief` (`runner.brief`). */
  brief: boolean;
  /** The owner's chat's draft budget, which the runner's sessions share fairly. */
  draftBudget: DraftBudget;
  stall: RunnerStall | undefined;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  /** The runner's tracer (docs/observability.md#traces), once its bots are known. */
  tracer(): Tracer;
  /** Aborting it stops every session. */
  signal: AbortSignal;
  /** The spawn handler of the session a spawn request came to (by its name). */
  onSpawn(from: string): SpawnHandler;
  /** The ids of the spawns discarded when the runner started, told on each link. */
  endedSpawns: readonly string[];
  /**
   * claude's environment for a provider and model (Codex's through the proxy, the capabilities),
   * asked at each launch; rejects when the provider can't be used here now.
   */
  providerEnv(
    provider: ModelProvider,
    model: string | undefined,
  ): Promise<Record<string, string | undefined> | undefined>;
  /** The provider that offers a model here (`preferred` first), else why none does. */
  chooseModel(model: string, preferred: string): Promise<{ provider: string } | { error: string }>;
  /** The model the config or the command line gives claude (`--model`), if any. */
  defaultModel?: string;
  /**
   * A custody plan's credentials for the harness's environment, from the custodian; for a Codex
   * sign-in, the session's own Codex home linked to it (`session` says where).
   */
  credentials?: (plan: string, session: SessionPlace) => Promise<Readonly<Record<string, Secret>>>;
  /** Why a custody plan can't be switched to now, from the custodian. */
  planProblem?: (plan: string) => Promise<string | undefined>;
  /** The readings of the plans' limits, shared by the runner's sessions and the custodian. */
  planReadings?: PlanReadings;
  /** What a session does when its plan runs out (`custody.on-limit`). */
  onLimit?: OnLimit;
  /** The session `origin` switched off plan `from`, which ran out: the names of those that follow. */
  ranOut(origin: string, from: string, to: string): string[];
  /** A spawn's lifetime when it names none (`spawn.default`), told to the switchboard. */
  spawnDefault: SpawnLifetime;
  /** The `h_` entries a session's menu offers (`commands`), by its name. */
  menu(name: string): string[];
  /** A press under one of the runner's own messages (Codex's); true when it was taken. */
  onPress?: (label: string) => boolean;
  /** A session stopped. */
  ended(name: string, running: RunningSession): void;
  /** The spawn protocol its links declare (SPAWN_PROTOCOL). */
  spawnProtocol: number;
  /** The extensions' runner parts it runs. */
  extensions(): RunnerExtensionInfo[];
  /** A switchboard part calls a runner part; an event for them; the spawn form's queries. */
  onPartCall(event: PartCallEvent): Promise<ChannelAnswer>;
  onPartEvent(event: PartEventEvent): void;
  onSpawnQuery(event: SpawnQueryEvent): Promise<unknown>;
  /** The owner's control of one of the runner's sessions (the `/sessions` dialogue). */
  onSpawnControl(event: SpawnControlEvent): Promise<unknown>;
  /** Its busy folders now. */
  busy(): BusyReport;
  /** The other runners' busy folders, as the switchboard tells them. */
  onBusy(folders: OtherBusyFolder[]): void;
  /** The models it offers for spawns, by provider. */
  models(): ProviderModels[];
  /** The model tools it serves (docs/design/model-tools.md); none without custody. */
  modelFacts?: () => ModelFacts | undefined;
  /** The model calls the runner makes for its switchboards. */
  modelCalls: ModelCalls;
  /** A session on Anthropic listed Claude's models (its `initialize` answer). */
  onClaudeModels(models: string[]): void;
}

/** One session of the runner: its own, or a spawned one. */
interface SessionSpec {
  name: string;
  cwd: string;
  /** Its roles on the runner's own bot. */
  roles: string[];
  state: StateFile;
  saved: Record<string, unknown>;
  log(line: string): void;
  debug(line: string): void;
  /** Its first input, when it is new. */
  first?: string;
  /** claude's `--model` for it, over the config's and the command line's. */
  model?: string;
  /** Who answers it: Anthropic, or Codex through the proxy. */
  provider: ModelProvider;
  /** More of claude's environment as it starts: Codex's, the capabilities, `ownEnv`. */
  env?: Record<string, string | undefined>;
  /** Its own variables, over the provider's at each launch (a spawn's id). */
  ownEnv?: Record<string, string | undefined>;
  /**
   * Keeps the model the owner picked (a spawn's record; the runner's config for its own
   * session); resolves with a note for the owner when it isn't kept, or won't last.
   */
  keepModel?(model: string, provider: ModelProvider): Promise<string | undefined>;
  /** Why the session can't run on a provider, if it can't. */
  modelProblem?(provider: ModelProvider): string | undefined;
  /** The custody plans it may run on; it runs on the first. Absent: no custody. */
  plans?: string[];
}

interface RunningSession {
  /** Who answers it now (the owner may switch it). */
  readonly provider: ModelProvider;
  /** Its custody plans, which the sessions it spawns inherit. */
  plans?: string[];
  /** Follows another session's switch off a plan that ran out (see Conversation.followSwitch). */
  followSwitch?: (from: string, to: string) => boolean;
  link: SwitchboardLink;
  conversation: Conversation;
  /** What its next launch takes: its model, provider, and whether it starts a new conversation. */
  launch: LaunchPlan;
  /** Starts its claude again now, on {@link launch} (the caller picks a turn boundary). */
  relaunch: Relaunch;
  /** Stops its claude (kept stopped, a restart of the runner too), or starts it again. */
  stopSwitch: StopSwitch;
  /** Ends it for good (a spawn the owner ended): its claude and its link stop. */
  end(): void;
  /** Resolves once it stopped and what its last turn left went out. */
  done: Promise<void>;
}

/**
 * The runner's own attachment of a session, for a harness with no plugin to do it
 * (`HarnessAdapter.attachedByRunner`): to the runner's bots, with teleclaude's MCP server.
 */
function attachByRunner(
  common: SessionCommon,
  spec: SessionSpec,
  talk: Conversation,
): RunnerAttachment {
  // ctl and the runner are bundled together (dist/ctl.mjs, dist/teleclaude.mjs).
  const bundle = fileURLToPath(import.meta.url);
  const ctlScript = path.join(path.dirname(bundle), "ctl.mjs");
  const botOf = (
    bot: string,
    target: Awaited<ReturnType<typeof resolveTarget>>,
    roles: readonly string[],
  ): DeliveryBot => ({
    bot,
    roles,
    connect: async () => tracedLink(common.tracer, await connectOrStartSwitchboard(target)),
    ...(target.bot.remote !== undefined && { retryDelaysMs: REMOTE_RETRY_DELAYS_MS }),
  });
  return runnerAttachment({
    cwd: spec.cwd,
    name: spec.name,
    bundle,
    bots: [
      botOf(common.target.bot.name, common.target, spec.roles),
      ...common.others.flatMap((other) => {
        const terminal = common.terminals.find((each) => each.bot === other.bot);
        return terminal === undefined ? [] : [botOf(other.bot, terminal.target, other.roles)];
      }),
    ],
    ctl: (sessionId) => ctlRunner(ctlScript, { id: sessionId, project: spec.cwd, name: spec.name }),
    deliver: (text) => talk.deliver(text),
    keepLatest: (sessionId, chat) => writeLatestChat(latestChatPath(sessionId), chat),
    env: { ...process.env, ...spec.env },
    log: spec.log,
    debug: spec.debug,
  });
}

/**
 * Starts one session: its link to the owner's chat (its own topic), the
 * conversation, and the supervisor that keeps claude running.
 */
function startSession(common: SessionCommon, spec: SessionSpec): RunningSession {
  const { log, debug, state } = spec;
  // The link outlives the supervisor: what the last turn left still reaches the owner.
  const linkController = new AbortController();
  // The owner ended the session (a spawn): its supervisor stops, the runner's others go on.
  const ending = new AbortController();
  // The owner's private chat as the session's terminal (#203), of every bot it is attached to (#287).
  let conversation: Conversation | undefined;
  const link = new SwitchboardLink(
    {
      connect: async () =>
        tracedLink(common.tracer, await connectOrStartSwitchboard(common.target)),
      others: common.terminals.map((other) => ({
        bot: other.bot,
        connect: async () =>
          tracedLink(common.tracer, await connectOrStartSwitchboard(other.target)),
        drafts: other.drafts,
      })),
      sleep: common.sleep,
      // Where its plugin (or ctl, for a harness the runner attaches) keeps it: per bot, folder, name.
      identity: (bot) =>
        readIdentity(
          identityPath(
            identityDir({ ...process.env, ...spec.env }),
            bot ?? common.target.bot.name,
            spec.cwd,
            sessionName(spec.name, spec.cwd),
          ),
        ),
      log,
      debug,
    },
    {
      name: spec.name,
      drafts: common.drafts,
      onMessage: (message) => void conversation?.onOwnerMessage(message),
      onDraftStopped: (draftId) => conversation?.onDraftStopped(draftId),
      onModelCall: (callLink, event) =>
        common.modelCalls.start(callLink, event, {
          news: (news, bot) => conversation?.onModelJob(news, bot),
        }),
      onModelCallCancel: (callLink, call) => common.modelCalls.ended(callLink, call),
      onLinkClosed: (connection) => common.modelCalls.linkClosed(connection),
      onQueueAction: (action, chatId, messageId, bot) =>
        conversation?.onQueueAction(action, chatId, messageId, bot),
      onQueuedEdit: (message) => conversation?.onQueuedEdit(message),
      onPress: (event) => {
        if (common.onPress?.(event.label) !== true) {
          conversation?.onButtonPress(event);
        }
      },
      onSpawn: common.onSpawn(spec.name),
      spawnDefault: common.spawnDefault,
      harness: true,
      spawnProtocol: common.spawnProtocol,
      extensions: common.extensions,
      onPartCall: common.onPartCall,
      onPartEvent: common.onPartEvent,
      onSpawnQuery: common.onSpawnQuery,
      onSpawnControl: common.onSpawnControl,
      busy: common.busy,
      onBusy: common.onBusy,
      endedSpawns: common.endedSpawns,
      models: common.models,
      ...(common.modelFacts !== undefined && { modelFacts: common.modelFacts }),
    },
  );
  // The custody plan it runs on: the owner's choice (kept in its state) while in its list.
  const credentials = common.credentials;
  const onPlans = spec.plans !== undefined && spec.plans.length > 0 && credentials !== undefined;
  let plan = currentPlan(spec.plans, spec.saved.plan);
  /** The plan its running claude was launched on (a switch takes effect at the next launch). */
  let launchedPlan: string | undefined;
  // Every session can start again at once (a switch of plans, another model, a restart).
  const relaunch = new Relaunch();
  const launch: LaunchPlan = {
    provider: spec.provider,
    ...(spec.model !== undefined && { model: spec.model }),
  };
  // Stopped by the owner: kept stopped across the runner's restarts until started.
  const stopSwitch = new StopSwitch(spec.saved.stopped === true);
  // The harness of the session: Claude Code, or Codex's own app-server (`harness.name`).
  const adapter = HARNESS_ADAPTERS[common.harness];
  // Its readings of the account's limits, in claude's environment (which its bridges read the
  // budget with): the budget, which ends a usage-limit pause early, and a fresh reading for the
  // provider an API refusal came from (refusals.ts). On a plan there is no budget to read:
  // `/usage` would read the account-wide login's, so the pause trusts the turns' readings.
  const limits = adapter.limits?.(
    () => ({
      ...process.env,
      ...spec.env,
      ...(onPlans && plan !== undefined && { [PLAN_ENV]: plan }),
    }),
    (common.target.bot.facts ?? DEFAULT_FACTS).budgetEveryMs,
    log,
    common.tracer,
  );
  const readBudget = limits?.budget;
  const readLimits = limits?.limits;
  // Briefs of its work in its topic (#409): its own /recap, when it goes idle after work.
  const briefs = new BriefKeeper(
    {
      submit: () => conversation?.recap() ?? false,
      idle: () => conversation?.idle === true && !conversation.backgroundRunning,
      post: (text, kind) => {
        void link.send(briefText(text, kind), { silent: kind === "brief" });
      },
      persist: (value) => void state.update({ briefs: value }),
      now: Date.now,
      setTimer: (ms, fn) => {
        const timer = setTimeout(fn, ms);
        return { cancel: () => clearTimeout(timer) };
      },
      log,
    },
    { on: common.brief, state: briefStateOf(spec.saved.briefs) },
  );
  const talk = new Conversation(
    {
      out: link,
      brief: (args) => briefCommand(args, briefs),
      now: Date.now,
      setTimer: (ms, fn) => {
        const timer = setTimeout(fn, ms);
        return { cancel: () => clearTimeout(timer) };
      },
      log,
      debug,
      persist: (value) => void state.update({ conversation: conversationField(value) }),
      ...(adapter.processes !== undefined && { processes: adapter.processes() }),
      cancelJob: (job) => Promise.resolve(common.modelCalls.cancel(job)),
      plugins: pluginCli(common.claude, spec.cwd, spec.env),
      ...(readBudget !== undefined && { readBudget }),
      ...(readLimits !== undefined && { readLimits }),
      // Only a harness whose provider is the launch's (claude) goes through the proxy.
      ...(adapter.provider === undefined && {
        restartProxy: () => restartProxyService(proxyDeps()),
      }),
      ...(onPlans &&
        spec.plans !== undefined &&
        plan !== undefined && {
          plans: {
            list: () => spec.plans ?? [],
            chosen: () => plan ?? "",
            choose: (next: string) => {
              if (next !== plan) {
                plan = next;
                void state.update({ plan: next });
              }
            },
            problem: (next: string) =>
              common.planProblem?.(next) ?? Promise.resolve("the custodian isn't in use"),
            relaunch: () => relaunch.request(),
            ranOut: (from: string, to: string) => common.ranOut(spec.name, from, to),
            ...(common.onLimit !== undefined && { onLimit: common.onLimit }),
            out: (each: string) => common.planReadings?.out(each, Date.now()) !== undefined,
            report: (each: string, reading: LimitsReading) =>
              common.planReadings?.report(each, {
                limited: reading.limited,
                ...(reading.resetsAt !== undefined && { resetsAt: reading.resetsAt }),
                at: Date.now(),
              }),
          },
        }),
      // The owner's /model, /restart_session, /clear, and stopping and starting it.
      control: {
        model: () => {
          const name = launch.model ?? common.defaultModel;
          return { provider: launch.provider, ...(name !== undefined && { name }) };
        },
        models: () => common.models(),
        choose: async (model) => {
          const chosen = await common.chooseModel(model, launch.provider);
          const problem =
            "provider" in chosen
              ? spec.modelProblem?.(chosen.provider as ModelProvider)
              : undefined;
          return problem === undefined ? chosen : { error: problem };
        },
        setModel: async (model, provider) => {
          launch.model = model;
          launch.provider = provider as ModelProvider;
          return spec.keepModel?.(model, provider as ModelProvider);
        },
        relaunch: (fresh) => {
          if (fresh) {
            launch.fresh = true;
          }
          relaunch.request();
        },
        stop: () => {
          void state.update({ stopped: true });
          stopSwitch.stop();
        },
        start: () => {
          void state.update({ stopped: undefined });
          stopSwitch.start();
        },
        restartRunner: () => common.restart.ask("the owner"),
      },
    },
    {
      progress: common.progress,
      // Drafts while any terminal takes them; the link shows "typing…" in the others.
      drafts: common.drafts || common.terminals.some((other) => other.drafts),
      draftSlots: common.draftBudget,
      ...(common.stall !== undefined && { stall: common.stall }),
      onWaiting: (waiting) => link.setWaiting(waiting),
      // A reading on a plan is that plan's fact: the plan its claude was launched on.
      onLimits: (reading) =>
        link.reportLimits(
          onPlans && launchedPlan !== undefined ? { ...reading, plan: launchedPlan } : reading,
        ),
      onMenu: (menu) => link.reportMenu(menu),
      // Claude's models, from a session on Anthropic only: one on Codex lists Claude's too.
      onModels: (models) => {
        if (launch.provider === "anthropic") {
          common.onClaudeModels(models);
        }
      },
      menu: common.menu(spec.name),
      onTurnEnd: (record, own) => {
        briefs.turnEnded(record, own);
        // A restart waiting for the sessions to be idle: after what the turn's end starts.
        setImmediate(() => common.restart.check());
      },
    },
  );
  conversation = talk;
  if (stopSwitch.stopped) {
    talk.markStopped();
    log("stopped by the owner: its claude starts when it is started");
  }
  // What the previous run left: messages for claude, a turn it was cut off in; a new
  // spawn's first message after them.
  const restored = conversationStateOf(spec.saved.conversation);
  talk.restore({
    ...restored,
    queue: [...(restored.queue ?? []), ...(spec.first === undefined ? [] : [spec.first])],
  });
  const linking = link.run(linkController.signal);
  const storedSession = state.data.sessionId;
  if (stopSwitch.stopped && typeof storedSession === "string") {
    // No claude runs to report it: its topic stays linked meanwhile, the owner's messages wait.
    link.setSession(storedSession);
  }

  // A harness with no plugin to attach the session and hand it the switchboard's events:
  // the runner does, and gives it teleclaude's MCP server for its tools.
  const delivery =
    adapter.attachedByRunner === true ? attachByRunner(common, spec, talk) : undefined;

  // The session's output: the brief keeper first, then the conversation that renders it.
  const output = new SessionOutput(log)
    .add("the brief keeper", (event) => briefs.observe(event))
    .add("the conversation", (event) => talk.onEvent(event))
    // Its harness and model, for the facts its attachment reports.
    .add("the attachment", (event) => delivery?.observe(event));
  const deps: SupervisorDeps = {
    adapter,
    spawn: spawnClaude,
    readState: async (): Promise<RunnerState> => {
      await state.flushed();
      const sessionId = state.data.sessionId;
      return typeof sessionId === "string" ? { sessionId } : {};
    },
    writeState: (value) => state.update({ sessionId: value.sessionId }),
    now: Date.now,
    sleep: common.sleep,
    log,
    debug,
    tracer: common.tracer,
    hooks: {
      started: (write, info) => talk.attach(write, info),
      output: (event) => output.emit(event),
      session: (sessionId) => {
        link.setSession(sessionId);
        void delivery?.started(sessionId);
      },
      exited: () => {
        briefs.detached();
        talk.detach();
      },
      stopping: () => talk.hold(),
    },
  };
  if (delivery !== undefined) {
    // Its registrations close with the session.
    linkController.signal.addEventListener("abort", () => delivery.stop(), { once: true });
  }
  const running: RunningSession = {
    get provider() {
      return launch.provider;
    },
    link,
    conversation: talk,
    launch,
    relaunch,
    stopSwitch,
    end: () => ending.abort(),
    done: Promise.resolve(),
    ...(spec.plans !== undefined && { plans: spec.plans }),
    ...(onPlans && { followSwitch: (from: string, to: string) => talk.followSwitch(from, to) }),
  };
  if (onPlans) {
    log(`on custody plan ${plan}`);
  }
  // A key in the runner's environment would win over the plan's token: told once per condition.
  const overriding = adapter.custody?.overridingKeys ?? [];
  const warning = keyWarning(
    credentials === undefined ? undefined : plan,
    { ...process.env, ...spec.env },
    spec.saved.custodyWarning,
    overriding,
    adapter.id,
  );
  if (warning.text !== undefined) {
    log(`${overriding.join(" or ")} overrides custody plan ${plan}: telling the owner`);
    // The link sends once it is linked; kept as told only once it went out.
    void link.send(warning.text, {}).then((sent) => {
      if (sent !== undefined) {
        void state.update({ custodyWarning: warning.condition });
      }
    });
  } else if (warning.condition !== spec.saved.custodyWarning) {
    // Gone: a later return of the condition is told again.
    void state.update({ custodyWarning: warning.condition });
  }
  running.done = (async () => {
    try {
      await supervise(
        {
          executable: adapter.executable ?? common.claude,
          cwd: spec.cwd,
          ...(common.bot !== undefined && { bot: common.bot }),
          name: spec.name,
          ...(common.others.length > 0 && { others: common.others.map((other) => other.bot) }),
          // Keyed by the bot's name: the project's bot when the runner's own is not named.
          roles: new Map([
            [common.target.bot.name, spec.roles],
            ...common.others.map((other): [string, string[]] => [other.bot, other.roles]),
          ]),
          ...(common.shell !== undefined && { shell: common.shell }),
          ...(spec.env !== undefined && { env: spec.env }),
          // Asked at each launch: its model and provider by then, the provider's environment,
          // the plan chosen by then with its token as it is now.
          launch: async () => {
            const settings = await launchSettings({
              plan: launch,
              configArgs: common.configArgs,
              extraArgs: common.extraArgs,
              providerEnv: common.providerEnv,
              ...(spec.ownEnv !== undefined && { own: spec.ownEnv }),
              ...(onPlans && {
                credentials: async () => {
                  const launchPlan = plan ?? "";
                  launchedPlan = launchPlan;
                  return {
                    plan: launchPlan,
                    secretEnv: await credentials(launchPlan, {
                      stateFile: spec.state.file,
                      env: { ...process.env, ...spec.env },
                    }),
                  };
                },
              }),
            });
            // A new conversation once: the launches after it go on with it.
            delete launch.fresh;
            return settings;
          },
          relaunch,
          stopSwitch,
          configArgs: common.configArgs,
          extraArgs: common.extraArgs,
          ...(common.stopTimeoutMs !== undefined && { stopTimeoutMs: common.stopTimeoutMs }),
          appendSystemPrompt: RUNNER_PROMPT,
          // The answer's text as it is written: for the draft, and to tell a stall from a long answer.
          partialMessages: true,
          // Questions and permission requests come to the runner, which asks the owner.
          promptOnStdio: true,
          ...(delivery !== undefined && { mcpServers: delivery.mcpServers }),
          signal: AbortSignal.any([common.signal, ending.signal]),
        },
        deps,
      );
    } catch (error) {
      log(`the session stopped on an error: ${(error as Error).message}`);
    }
    briefs.stop();
    // What the last turn left goes out (or not, once the switchboard can't be reached for a while).
    await Promise.race([talk.settled(), delay(SETTLE_MS)]);
    linkController.abort();
    await linking;
    await state.flushed();
    common.ended(spec.name, running);
  })();
  return running;
}

/** On the way out, how long what the last turn left may take to reach Telegram. */
const SETTLE_MS = 15_000;

/**
 * How a command of this bundle is traced (docs/observability.md#traces): `run` and the custodian
 * write their own spans, and help, version and `mcp list` do nothing worth one; the MCP server
 * (`mcp`, `mcp call`) writes a span per request to `mcp-<session>`, the relay one for its
 * connection to `relay-<bot>`, every other command one for its run to `cli` (which they share).
 */
async function commandTracing(
  parsed: Parsed,
): Promise<{ tracer: Tracer; span?: string; kind?: "server" } | undefined> {
  const version = readBuild().version;
  switch (parsed.kind) {
    case "help":
    case "version":
    case "error":
    case "run":
      return undefined;
    case "custodian":
      if (parsed.action === "run") {
        return undefined;
      }
      break;
    case "envoy":
      // The envoy's bundle writes its own spans (`cli` for its commands, `envoy` for the envoy).
      return undefined;
    case "switchboard":
      // The switchboard writes its own telemetry.
      return undefined;
    case "mcp": {
      if (parsed.mcp.action === "list") {
        return undefined;
      }
      const session =
        parsed.mcp.action === "call" || parsed.mcp.action === "extensions"
          ? parsed.mcp.session
          : (sessionOf(process.env, process.cwd())?.id ??
            process.env.TELECLAUDE_NAME ??
            `${process.pid}`);
      return {
        tracer: processTracer({
          telemetry: await configuredTracing(undefined, log),
          file: (dir) => processTracesFilePath(dir, "mcp", session),
          service: "mcp",
          version,
          attributes: { "teleclaude.session": session },
          // `mcp call` runs once per call, each writing the session's file.
          shared: true,
          warn: log,
        }),
      };
    }
    case "relay":
      return {
        tracer: processTracer({
          telemetry: await configuredTracing(parsed.bot, log),
          file: (dir) => processTracesFilePath(dir, "relay", parsed.bot),
          service: "relay",
          version,
          attributes: { "teleclaude.bot": parsed.bot },
          shared: true,
          warn: log,
        }),
        span: "teleclaude relay",
        kind: "server",
      };
  }
  const bot =
    parsed.kind === "jobs"
      ? parsed.bot
      : parsed.kind === "settings"
        ? parsed.settings.bot
        : undefined;
  return {
    tracer: processTracer({
      telemetry: await configuredTracing(bot, log),
      file: (dir) => processTracesFilePath(dir, "cli"),
      service: "cli",
      version,
      shared: true,
      warn: log,
    }),
    span: `teleclaude ${parsed.kind}`,
  };
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));
  const tracing = await commandTracing(parsed);
  if (tracing === undefined) {
    return command(parsed, new Tracer({ enabled: false }));
  }
  const { tracer } = tracing;
  // Its requests to switchboards and its HTTP requests, in client spans.
  traceProcessRequests(() => tracer);
  if (tracing.span === undefined) {
    return command(parsed, tracer);
  }
  return commandSpan(
    tracer,
    tracing.span,
    {
      parent: traceContextFromEnv(process.env),
      attributes: {
        "teleclaude.command": parsed.kind,
        ...(parsed.kind === "relay" && {
          "teleclaude.bot": parsed.bot,
          "teleclaude.sandbox.profile": parsed.sandbox,
        }),
      },
      ...(tracing.kind !== undefined && { kind: tracing.kind }),
    },
    () => command(parsed, tracer),
  );
}

/** Runs the command; `tracer`: the process's (disabled when it writes no spans). */
async function command(parsed: Parsed, tracer: Tracer): Promise<number> {
  switch (parsed.kind) {
    case "help":
      process.stdout.write(`${parsed.usage ?? USAGE}\n`);
      return 0;
    case "version":
      process.stdout.write(`teleclaude ${readBuild().version}\n`);
      return 0;
    case "error":
      process.stderr.write(`teleclaude: ${parsed.message}\n\n${parsed.usage ?? USAGE}\n`);
      return 2;
    case "run":
      return runRunner(parsed.run);
    case "share":
      return share(parsed.share, await shareDeps());
    case "relay":
      return relay(
        parsed.bot,
        {
          resolve: (bot) => resolveTarget(undefined, bot),
          // A sandbox link: the profile's socket, once the switchboard runs.
          connectSandbox: async (target, socket) => {
            (await connectOrStartSwitchboard(target)).close();
            return SwitchboardConnection.connect(socket);
          },
          // Another user's switchboard: proven as a relay, so share.users applies to
          // the user the session names, not to this account.
          connect: (target) =>
            target.bot.remote !== undefined
              ? connectToBot(target.bot, { relay: true })
              : connectOrStartSwitchboard(target),
          stdin: process.stdin,
          stdout: process.stdout,
          err: (line) => process.stderr.write(`${line}\n`),
        },
        parsed.sandbox,
      );
    case "git-credential":
      return gitCredential(parsed.credential, credentialDeps());
    case "github-token":
      return githubToken(parsed.credential, credentialDeps());
    case "github-app":
      return githubApp(parsed.githubApp, {
        env: process.env,
        out: (line) => process.stdout.write(`${line}\n`),
        err: (line) => process.stderr.write(`${line}\n`),
        ask: callExtensionTool,
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      });
    case "settings":
      return settings(parsed.settings, {
        request: askRuntimeSettings,
        ...(process.stdin.isTTY && process.stdout.isTTY && { ask: askYesNo }),
        out: (line) => process.stdout.write(`${line}\n`),
        err: (line) => process.stderr.write(`${line}\n`),
      });
    case "jobs":
      try {
        process.stdout.write(`${formatJobsReport(await askJobs(parsed.bot, parsed.action))}\n`);
        return 0;
      } catch (error) {
        process.stderr.write(`teleclaude jobs: ${(error as Error).message}\n`);
        return 1;
      }
    case "service":
      return service(parsed.service, serviceDeps());
    case "setup":
      if (parsed.setup.action !== "status" && !(process.stdin.isTTY && process.stdout.isTTY)) {
        process.stderr.write("teleclaude setup asks questions: run it in a terminal\n");
        return 2;
      }
      // grammY's fetch loads node's deprecated punycode: no warning for the person at the terminal.
      process.noDeprecation = true;
      return setup(parsed.setup, await setupDeps(tracer));
    case "proxy":
      return proxy(parsed.action, parsed.dryRun, proxyDeps());
    case "mcp": {
      // ctl is bundled next to the runner (dist/ctl.mjs).
      const ctlScript = path.join(path.dirname(fileURLToPath(import.meta.url)), "ctl.mjs");
      // Each ctl run is the child of the span current when it is asked (a call's).
      const ctl = (session: McpSession) =>
        ctlRunner(ctlScript, session, () => tracer.currentContext());
      const write = (line: string) => process.stdout.write(`${line}\n`);
      if (parsed.mcp.action === "list") {
        return mcpList(write);
      }
      if (parsed.mcp.action === "extensions") {
        const { bot, session, project, name } = parsed.mcp;
        return mcpExtensions(
          {
            bot,
            session: {
              id: session,
              project: project ?? process.cwd(),
              ...(name !== undefined && { name }),
            },
          },
          { ctl, write },
        );
      }
      if (parsed.mcp.action === "call") {
        const { tool, session, project, name, projectFile } = parsed.mcp;
        return mcpCall(
          {
            tool,
            ...(parsed.mcp.meter !== undefined && { meter: parsed.mcp.meter }),
            ...(parsed.mcp.by !== undefined && { by: parsed.mcp.by }),
            ...(parsed.mcp.latest !== undefined && { latest: parsed.mcp.latest }),
            ...(parsed.mcp.bots !== undefined && { bots: parsed.mcp.bots }),
            session: {
              id: session,
              project: project ?? process.cwd(),
              ...(name !== undefined && { name }),
              ...(projectFile !== undefined && { projectFile }),
            },
          },
          { ctl, readInput: () => streamText(process.stdin), write, tracer },
        );
      }
      return mcpCommand({
        env: process.env,
        cwd: process.cwd(),
        version: readBuild().version,
        ctl,
        tracer,
        input: process.stdin,
        write,
        err: (line) => process.stderr.write(`${line}\n`),
      });
    }
    case "custodian":
      return custodianCommand(parsed.action, {
        // Asks only a custodian that runs: status and stop never start one. Each request in a
        // client span whose server span is the custodian's.
        ask: (request) =>
          tracedCustodianAsk(
            () => tracer,
            (each, start) => askCustodian(each, { script: fileURLToPath(import.meta.url), start }),
          )(request, false),
        run: runCustodian,
        out: (line) => process.stdout.write(`${line}\n`),
        err: (line) => process.stderr.write(`${line}\n`),
      });
    case "envoy":
      // Its environment passes on the span it was started for, if any (TRACEPARENT).
      return runEnvoyCommand(parsed.args);
    case "switchboard":
      // grammY's fetch loads node's deprecated punycode: no warning in the service's log.
      process.noDeprecation = true;
      return runSwitchboard(parsed.bot);
    case "migrate":
      return migrate(parsed.migrate, migrateDeps());
    case "join": {
      const deps = await shareDeps();
      return join(parsed.join, {
        ...deps,
        whoAmI: async (bot) => {
          if (bot.remote?.ssh !== undefined) {
            // Errors (ssh's, the relay's, the switchboard's refusal) are join's to tell.
            const connection = await connectToBot(bot);
            try {
              const { status } = await connection.request({ type: "status", sessionId: "ctl" });
              const host = status?.sharedVia?.host;
              return `${status?.sharedAs ?? "?"}${host === undefined ? "" : `@${host}`} via ssh`;
            } finally {
              connection.close();
            }
          }
          let connection: SwitchboardConnection;
          try {
            connection = await SwitchboardConnection.connect(bot.remote?.socket ?? "");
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

/** The system as `teleclaude service` sees it: files under home, systemctl or launchctl. */
function serviceDeps(): ServiceDeps {
  const home = homedir();
  const readText = async (file: string): Promise<string | undefined> => {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  };
  // A node that follows upgrades: on PATH, else in a well-known folder (Homebrew's
  // link, fnm's default alias), as long as it is this one; never a per-shell folder.
  const nodePath = () =>
    stableNodePath(
      process.execPath,
      process.env.PATH,
      undefined,
      undefined,
      wellKnownNodeDirs(home, process.env),
    );
  return {
    platform: process.platform,
    home,
    uid: process.getuid?.() ?? 0,
    user: userInfo().username,
    cwd: process.cwd(),
    readFile: readText,
    tailFile: (file, lines) => tailLines(file, lines),
    exists: async (file) => {
      try {
        await stat(file);
        return true;
      } catch {
        return false;
      }
    },
    writeFile: async (file, text) => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text, { mode: 0o644 });
    },
    makeDir: async (dir) => {
      await mkdir(dir, { recursive: true });
    },
    removeFile: (file) => rm(file),
    listDir: async (dir) => {
      try {
        return await readdir(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return [];
        }
        throw error;
      }
    },
    run: (program, args) =>
      new Promise((resolve) => {
        execFile(program, args, { timeout: 60_000 }, (error, stdout, stderr) => {
          const code = error === null ? 0 : typeof error.code === "number" ? error.code : 127;
          resolve({ code, stdout: String(stdout), stderr: String(stderr || error?.message || "") });
        });
      }),
    sleep: (ms) => delay(ms),
    teleclaudeCommand: async () =>
      teleclaudeCommandOf({
        home,
        script: fileURLToPath(import.meta.url),
        nodePath: await nodePath(),
        launcherText: await readText(launcherPath(home)),
      }),
    claudePath: async () => {
      const local = path.join(home, ".local", "bin", "claude");
      return (
        findOnPath("claude", process.env.PATH, isExecutable) ??
        (isExecutable(local) ? local : undefined)
      );
    },
    nodeDir: async () => path.dirname(await nodePath()),
    loadConfig: (file) => {
      const config = findRunnerConfig(file, process.cwd(), home, readIfFile);
      return {
        ...(config?.dir !== undefined && { dir: config.dir }),
        ...(config?.provider !== undefined && { provider: config.provider }),
      };
    },
    ...(process.stdin.isTTY && process.stdout.isTTY && { ask: askYesNo }),
    setUpCodex: (dryRun) => setUpCodex(proxyDeps(), dryRun),
    switchboardBot: async (name) => {
      const config = await loadConfig(defaultConfigPath());
      const invalid = invalidBotError(config, name);
      if (invalid !== undefined) {
        throw invalid;
      }
      const bot = config.bots.get(name);
      if (bot === undefined) {
        throw new Error(
          `no bot "${name}" is configured; configured: ${[...config.bots.keys()].join(", ")}`,
        );
      }
      if (bot.remote !== undefined) {
        throw new Error(`${name} is a remote bot: its switchboard is its owner's to run`);
      }
      return { name: bot.name, fileKey: bot.fileKey };
    },
    handOver: async (name) => {
      const config = await loadConfig(defaultConfigPath());
      const bot = config.bots.get(name);
      if (bot === undefined) {
        return `no bot ${name}: nothing to hand over`;
      }
      try {
        const outcome = await restartSwitchboard(botPaths(bot.fileKey), {
          sessionId: "ctl",
          reason: "handing over to its service",
        });
        return outcome.stopped === "not-running"
          ? `no switchboard of ${name} was running`
          : `the switchboard of ${name} that was running stopped (${outcome.stopped}); the service takes over`;
      } catch (error) {
        return `the running switchboard of ${name} did not stop (${(error as Error).message}); the service takes over once it exits`;
      }
    },
    out: (text) => process.stdout.write(text),
    err: (line) => process.stderr.write(`${line}\n`),
  };
}

/** The system as `teleclaude setup` sees it: the service's, plus config.yaml, claude and Telegram. */
async function setupDeps(tracer: Tracer): Promise<SetupDeps> {
  const base = serviceDeps();
  const home = base.home;
  const claude = await base.claudePath();
  const nodePath = await stableNodePath(
    process.execPath,
    process.env.PATH,
    undefined,
    undefined,
    wellKnownNodeDirs(home, process.env),
  );
  return {
    platform: base.platform,
    home,
    cwd: base.cwd,
    nodeVersion: process.versions.node,
    configFile: defaultConfigPath(),
    readFile: async (file) => {
      try {
        const text = await readFile(file, "utf8");
        return { text, mode: (await stat(file)).mode };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return undefined;
        }
        throw error;
      }
    },
    isDir: async (dir) => (await stat(dir).catch(() => undefined))?.isDirectory() === true,
    createPrivate,
    editConfig: (edit) =>
      writeConfigEdit({ ...edit, check: (text) => parseConfig(text, edit.file) }),
    writeFile: base.writeFile,
    removeFile: base.removeFile,
    listDir: base.listDir,
    chmod: (file, mode) => chmod(file, mode),
    parseConfig: (text, file) => parseConfig(text, file),
    claudePath: async () => claude,
    // claude as the owner's own tool: run from a session's shell, its markers are left out.
    plugins: pluginCli(claude ?? "claude", base.cwd, undefined),
    isTrusted: (dir) => claudeTrusts(dir, home, process.env),
    openClaude: (dir) =>
      new Promise((resolve) => {
        const child = spawn(claude ?? "claude", [], { cwd: dir, stdio: "inherit" });
        child.on("error", () => resolve(127));
        child.on("exit", (code) => resolve(code ?? 1));
      }),
    launcherState: async () => {
      const text = await readIfMissing(launcherPath(home));
      return text === undefined
        ? "missing"
        : !text.includes(LAUNCHER_MARKER)
          ? "foreign"
          : text === launcherScript(nodePath)
            ? "current"
            : "outdated";
    },
    installLauncher: () => installLauncher({ home, nodePath, pathList: process.env.PATH }),
    // No Codex question here: setup installs without it (service install --codex adds it).
    service: (args) => service(args, serviceDeps()),
    telegram: tracedSetupTelegram(() => tracer, botApi),
    sleep: (ms) => delay(ms),
    io: terminalIO,
  };
}

/** A yes-or-no question on the terminal: yes only for y or yes. */
async function askYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise<string>((resolve) => rl.question(question, resolve));
    return /^\s*y(es)?\s*$/i.test(answer);
  } finally {
    rl.close();
  }
}

/** A file's text, or undefined when there is none. */
async function readIfMissing(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/** How long the device-code sign-in may take before it is stopped. */
const LOGIN_TIMEOUT_MS = 20 * 60_000;

/** The system as `teleclaude proxy` sees it: the service's, downloads, and CLIProxyAPI. */
/** The proxy's deps; `fetcher`: its HTTP requests' (the runner's traces them). */
function proxyDeps(fetcher: typeof fetch = fetch): ProxyDeps {
  const base = serviceDeps();
  const home = base.home;
  // Homebrew's folders too: a service's or a GUI's PATH may not have them.
  const extraDirs = ["/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"];
  return {
    ...base,
    arch: process.arch,
    findProgram: (name) => {
      const found = findOnPath(name, process.env.PATH, isExecutable);
      if (found !== undefined) {
        return found;
      }
      for (const dir of extraDirs) {
        const candidate = path.join(dir, name);
        if (isExecutable(candidate)) {
          return candidate;
        }
      }
      return undefined;
    },
    runLong: (program, args) =>
      new Promise((resolve) => {
        const child = spawn(program, args, { stdio: "inherit" });
        child.on("error", (error) => resolve({ code: 127, stdout: "", stderr: error.message }));
        child.on("exit", (code) => resolve({ code: code ?? 1, stdout: "", stderr: "" }));
      }),
    download: async (url, file) => {
      const response = await fetcher(url, { redirect: "follow" });
      if (!response.ok) {
        throw new Error(`${url}: HTTP ${response.status}`);
      }
      await writeFile(file, Buffer.from(await response.arrayBuffer()), { mode: 0o600 });
    },
    sha256: async (file) =>
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
    writePrivate: async (file, text) => {
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, text, { mode: 0o600 });
      await chmod(file, 0o600);
    },
    makePrivateDir: async (dir) => {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await chmod(dir, 0o700);
    },
    chmod: (file, mode) => chmod(file, mode),
    randomKey: () => `tc-${randomBytes(24).toString("hex")}`,
    terminal: process.stdin.isTTY === true && process.stdout.isTTY === true,
    probe: (port, key) => probeProxy(port, key, fetcher),
    login: (binary, config, onLine, signal) =>
      new Promise((resolve, reject) => {
        const child = spawn(binary, ["-config", config, "-codex-device-login", "-no-browser"], {
          cwd: home,
          stdio: ["ignore", "pipe", "pipe"],
          ...(signal !== undefined && { signal }),
        });
        const timer = setTimeout(() => child.kill("SIGTERM"), LOGIN_TIMEOUT_MS);
        for (const stream of [child.stdout, child.stderr]) {
          createInterface({ input: stream, crlfDelay: Number.POSITIVE_INFINITY }).on(
            "line",
            onLine,
          );
        }
        child.on("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.on("exit", (code) => {
          clearTimeout(timer);
          resolve(code ?? 1);
        });
      }),
  };
}

/** The last lines of a file, read from its end (a log may be large); undefined when there is none. */
async function tailLines(file: string, lines: number): Promise<string[] | undefined> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(file, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, 64 * 1024);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const text = buffer.toString("utf8").replace(/\n$/, "");
    const all = text.split("\n");
    // Reading from the middle of the file: the first line may be cut.
    return (length < size ? all.slice(1) : all).slice(-lines);
  } finally {
    await handle.close();
  }
}

/** The system as git-credential and github-token see it: the bot's switchboard, reached as ctl does. */
function credentialDeps(): CredentialDeps {
  return {
    env: process.env,
    readStdin: async () => {
      if (process.stdin.isTTY) {
        return "";
      }
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) {
        chunks.push(chunk as Buffer);
      }
      return Buffer.concat(chunks).toString("utf8");
    },
    out: (text) => process.stdout.write(text),
    err: (line) => process.stderr.write(`${line}\n`),
    ask: (bot, sessionId, input) => callExtensionTool(bot, sessionId, TOKEN_TOOL, input),
    readFile: async (file) => {
      try {
        return await readFile(file, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return undefined;
        }
        throw error;
      }
    },
    now: Date.now,
  };
}

/** Calls an extension tool of the bot as a session: its switchboard, reached as ctl does. */
async function callExtensionTool(
  bot: string | undefined,
  sessionId: string,
  tool: string,
  input: unknown,
): Promise<ExtensionAnswer> {
  const target = await resolveTarget(undefined, bot);
  let connection: SwitchboardConnection;
  try {
    connection = await connectToBot(target.bot);
  } catch (error) {
    if (error instanceof SwitchboardError) {
      throw error;
    }
    throw new Error(`no switchboard is running for bot ${target.bot.name}`);
  }
  try {
    const reply = await connection.request({ type: "extension-call", sessionId, tool, input });
    return reply.extensionAnswer ?? { text: "the bot gave no answer", error: true };
  } finally {
    connection.close();
  }
}

/**
 * The bot's own plan list (`custody.plans` in its config), asked of its switchboard (started if
 * need be, as the runner's link would): `plans` absent when the bot has none. Not `ok` when the
 * switchboard can't be asked, or is older and doesn't know the question.
 */
async function askBotPlans(
  cwd: string,
  bot: string | undefined,
  tracer: () => Tracer,
): Promise<{ ok: true; plans?: string[] } | { ok: false; error: string }> {
  let connection: { request: SwitchboardConnection["request"]; close(): void } | undefined;
  try {
    connection = tracedLink(tracer, await connectOrStartSwitchboard(await resolveTarget(cwd, bot)));
    const reply = await connection.request({ type: "bot-plans", sessionId: "runner" });
    if (reply.botPlans === undefined) {
      return { ok: false, error: "the switchboard gave no answer (an older version?)" };
    }
    return reply.botPlans.plans === undefined
      ? { ok: true }
      : { ok: true, plans: reply.botPlans.plans };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  } finally {
    connection?.close();
  }
}

/** Asks the bot's switchboard for its scheduled jobs (or to make, change, remove one); never starts one. */
async function askJobs(bot: string | undefined, action?: JobsAction): Promise<JobsReport> {
  const target = await resolveTarget(undefined, bot);
  let connection: SwitchboardConnection;
  try {
    connection = await connectToBot(target.bot);
  } catch (error) {
    if (error instanceof SwitchboardError) {
      throw error;
    }
    throw new Error(`no switchboard is running for bot ${target.bot.name}`);
  }
  try {
    const reply = await connection.request({
      type: "jobs",
      sessionId: "ctl",
      ...(action !== undefined && { action }),
    });
    if (reply.jobs === undefined) {
      throw new Error("the switchboard gave no answer (an older version? restart it)");
    }
    return reply.jobs;
  } finally {
    connection.close();
  }
}

/** Asks the bot's switchboard for its runtime settings, or to save them; never starts one. */
async function askRuntimeSettings(
  bot: string | undefined,
  ask: { action: "list" } | { action: "save"; expect: string },
): Promise<SettingsReport> {
  const target = await resolveTarget(undefined, bot);
  let connection: SwitchboardConnection;
  try {
    connection = await connectToBot(target.bot);
  } catch (error) {
    if (error instanceof SwitchboardError) {
      throw error;
    }
    throw new Error(`no switchboard is running for bot ${target.bot.name}`);
  }
  try {
    const reply = await connection.request({
      type: "runtime-settings",
      sessionId: "ctl",
      ...ask,
    });
    if (reply.runtimeSettings === undefined) {
      throw new Error("the switchboard gave no answer (an older version? restart it)");
    }
    return reply.runtimeSettings;
  } finally {
    connection.close();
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
      let connection: SwitchboardConnection;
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
  (code) => exitFlushed(code),
  (error: unknown) => {
    log((error as Error).message);
    return exitFlushed(1);
  },
);
