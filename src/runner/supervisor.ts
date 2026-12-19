/**
 * The runner's supervisor: runs `claude -p` with JSON on stdin and
 * stdout, attaches it to a bot on its first start, keeps its session id, and
 * starts it again with `--resume` when it exits. Process spawning, time and
 * the state file sit behind {@link SupervisorDeps}, so the logic is tested with
 * fakes (see docs/design/headless-runner.md).
 */
import type { Secret } from "../shared/config.js";
import { SPAWN_ID_ENV } from "../shared/spawn.js";

/** A running `claude`, as the supervisor needs it. */
export interface ClaudeProcess {
  /** Writes one line to its stdin. */
  write(line: string): void;
  /** Closes its stdin: claude finishes what it was doing and exits. */
  endInput(): void;
  /** Its stdout, line by line, read to the end. */
  lines: AsyncIterable<string>;
  /** Resolves with the exit code (null when a signal ended it). */
  exited: Promise<number | null>;
  kill(signal: "SIGTERM" | "SIGKILL"): void;
  /** Its process id, when it started. */
  pid?: number | undefined;
}

export interface SpawnRequest {
  argv: string[];
  cwd: string;
  /** Variables to add to (or, with undefined, remove from) the runner's environment. */
  env: Record<string, string | undefined>;
  /**
   * Variables whose values are secrets (a plan's token): revealed only into the child's
   * environment, over `env`'s.
   */
  secretEnv?: Readonly<Record<string, Secret>>;
}

/** What the runner keeps between runs, per project. */
export interface RunnerState {
  sessionId?: string;
}

export interface SupervisorDeps {
  spawn(request: SpawnRequest): ClaudeProcess;
  readState(): Promise<RunnerState>;
  writeState(state: RunnerState): Promise<void>;
  now(): number;
  /** Waits `ms`; resolves early when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  log(line: string): void;
  debug(line: string): void;
  /** Hooks for the conversion layer (all optional). */
  hooks?: SupervisorHooks;
}

/** What the conversion layer hears from the supervisor. */
export interface SupervisorHooks {
  /**
   * A claude process started: its stdin; `connecting` when the connect command went in; the
   * custody plan it runs on, when it runs on one.
   */
  started?(
    write: (line: string) => void,
    info: { connecting: boolean; pid?: number; plan?: string; provider?: string },
  ): void;
  /** One record of its stdout (a JSON object). */
  output?(record: Record<string, unknown>): void;
  /** The session id it reported. */
  session?(sessionId: string): void;
  /** It exited. */
  exited?(): void;
  /** The supervisor is stopping: claude's stdin closes, nothing more may go in. */
  stopping?(): void;
}

export interface SupervisorOptions {
  /** The claude executable. */
  claude: string;
  /** The project folder the session runs in. */
  cwd: string;
  /** The runner's own bot, attached first; the project's default bot when absent. */
  bot?: string;
  /** More bots the session attaches to, after the runner's own (the runner config's). */
  others?: readonly string[];
  /** The session's name: its identity with the bot is kept per project and name (#225). */
  name?: string;
  /**
   * The session's roles on each bot, by the bot's name (`--role`, the runner config's
   * `teleclaude.bots`; docs/design/roles.md): TELECLAUDE_ROLES, see {@link rolesEnv}.
   */
  roles?: ReadonlyMap<string, readonly string[]>;
  /** SHELL for the session; undefined keeps the runner's own. */
  shell?: string;
  /** More of claude's environment (undefined removes a variable): Codex's (docs/codex.md). */
  env?: Readonly<Record<string, string | undefined>>;
  /**
   * What each launch runs with, asked for at each start and awaited: its arguments, its
   * environment, its credentials, and whether it starts a new conversation (see
   * {@link LaunchSettings}). When it rejects, claude isn't started (never on another login, say):
   * the supervisor tries again after the back-off, the stored session kept.
   */
  launch?: () => Promise<LaunchSettings>;
  /**
   * Asks for claude to start again now (a switch of plans, another model, a restart the owner
   * asked for): a running claude's input ends (the caller picks the moment: a turn boundary),
   * a back-off is cut short. The next launch asks {@link launch} again.
   */
  relaunch?: Relaunch;
  /**
   * The owner's stop of this session's claude (docs/design/headless-runner.md#session-control):
   * while stopped, claude is ended (its input closed) and not started again; a start runs it
   * again, `--resume`d. The supervisor itself keeps running.
   */
  stopSwitch?: StopSwitch;
  /** Added to claude's system prompt (`--append-system-prompt`). */
  appendSystemPrompt?: string;
  /** Stream the text as it is written (`--include-partial-messages`): stream_event records. */
  partialMessages?: boolean;
  /**
   * Questions and permission requests as control requests on stdout
   * (`--permission-prompt-tool stdio`), answered on stdin.
   */
  promptOnStdio?: boolean;
  /** Arguments from the runner config (--add-dir, --model, ...), ahead of extraArgs. */
  configArgs?: string[];
  /** More arguments for claude, after the runner's own: the ones after `--`. */
  extraArgs?: string[];
  /** How long a stop waits for the current turn before ending claude. */
  stopTimeoutMs?: number;
  /** Aborting it stops the supervisor (SIGTERM, SIGINT). */
  signal: AbortSignal;
  /**
   * A new session's id, chosen here (`--session-id`) rather than by claude: the runner knows
   * it before claude starts (a sandbox's runner names it to the switchboard first).
   */
  newSessionId?: () => string;
  /**
   * Called before each start with the session id it resumes or starts with (when known),
   * and awaited: a sandbox's runner names the session's creator to the switchboard.
   */
  prepare?: (sessionId: string) => Promise<void>;
  /**
   * TELECLAUDE_RUNNER for claude: `1` (the default) for the owner's runner sessions, which
   * the runner answers for; `sandbox` for a sandbox's, which the plugin answers for.
   */
  mark?: string;
}

/**
 * What one launch of claude runs with (SupervisorOptions.launch): what it gives replaces the
 * options' own for this launch; what it leaves out keeps them.
 */
export interface LaunchSettings {
  /** The runner config's arguments (`--model` among them), in place of `configArgs`. */
  configArgs?: string[];
  /** The arguments after `--`, in place of `extraArgs`. */
  extraArgs?: string[];
  /** More of claude's environment, in place of `env`: the provider's (Codex's, or none). */
  env?: Readonly<Record<string, string | undefined>>;
  /** The custody plan's credentials (docs/design/credential-custody.md). */
  credentials?: LaunchCredentials;
  /** A new conversation: no `--resume`; the stored session is dropped first. */
  fresh?: boolean;
  /** Who answers this launch (`anthropic`, `codex`), to name it in API errors. */
  provider?: string;
}

/** One launch's credentials (docs/design/credential-custody.md). */
export interface LaunchCredentials {
  /** The custody plan they are for: claude's TELECLAUDE_PLAN (a name, no secret). */
  plan: string;
  /** Variables whose values are secrets (the plan's token). */
  secretEnv: Readonly<Record<string, Secret>>;
}

/** The environment variable naming the custody plan a session runs on (no secret). */
export const PLAN_ENV = "TELECLAUDE_PLAN";

/**
 * A request to start claude again (see {@link SupervisorOptions.relaunch}): whoever holds it
 * calls {@link request}; the supervisor listens while claude runs or it waits to start it.
 */
export class Relaunch {
  #listener: (() => void) | undefined;

  /** Starts claude again now; nothing when the supervisor neither runs claude nor waits. */
  request(): void {
    this.#listener?.();
  }

  /** The supervisor's side: `run` is called on a request, until the returned function. */
  listen(run: () => void): () => void {
    this.#listener = run;
    return () => {
      if (this.#listener === run) {
        this.#listener = undefined;
      }
    };
  }
}

/**
 * Stops and starts a session's claude (see {@link SupervisorOptions.stopSwitch}): whoever holds
 * it calls {@link stop} and {@link start}; the supervisor listens.
 */
export class StopSwitch {
  #stopped: boolean;
  readonly #listeners = new Set<() => void>();

  constructor(stopped = false) {
    this.#stopped = stopped;
  }

  get stopped(): boolean {
    return this.#stopped;
  }

  /** Ends claude and keeps it stopped; nothing when it is already. */
  stop(): void {
    if (!this.#stopped) {
      this.#stopped = true;
      this.#tell();
    }
  }

  /** Starts claude again; nothing when it isn't stopped. */
  start(): void {
    if (this.#stopped) {
      this.#stopped = false;
      this.#tell();
    }
  }

  /** The supervisor's side: `run` is called on each change, until the returned function. */
  listen(run: () => void): () => void {
    this.#listeners.add(run);
    return () => this.#listeners.delete(run);
  }

  #tell(): void {
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}

export const FIRST_BACKOFF_MS = 5_000;
export const MAX_BACKOFF_MS = 5 * 60_000;
/** A run this long counts as healthy: the next failure starts the back-off over. */
export const HEALTHY_RUN_MS = 60_000;
/** Resumes in a row that die before claude starts: then the stored session is dropped. */
export const MAX_FAILED_RESUMES = 3;
export const DEFAULT_STOP_TIMEOUT_MS = 60_000;
/** After SIGTERM, how long claude gets before SIGKILL. */
export const KILL_GRACE_MS = 10_000;

/** The tools teleclaude registers: allowed, so a headless session can answer through them. */
export const TELECLAUDE_TOOLS = "mcp__teleclaude__*";

/** The `claude` arguments for one run: resuming `resume`, or starting session `fresh`. */
export function claudeArgs(
  options: SupervisorOptions,
  resume: string | undefined,
  fresh?: string,
): string[] {
  return [
    options.claude,
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--allowedTools",
    TELECLAUDE_TOOLS,
    // Ahead of a flag of the runner's own: some of claude's options take several values.
    ...(options.configArgs ?? []),
    "--verbose",
    // Each user message echoed as claude takes it: whether one written mid-turn went into it.
    "--replay-user-messages",
    ...(options.partialMessages === true ? ["--include-partial-messages"] : []),
    ...(options.promptOnStdio === true ? ["--permission-prompt-tool", "stdio"] : []),
    ...(resume !== undefined ? ["--resume", resume] : []),
    ...(resume === undefined && fresh !== undefined ? ["--session-id", fresh] : []),
    ...(options.appendSystemPrompt !== undefined
      ? ["--append-system-prompt", options.appendSystemPrompt]
      : []),
    ...(options.extraArgs ?? []),
  ];
}

/** The stdin line of a user message. */
export function userMessage(text: string): string {
  return JSON.stringify({ type: "user", message: { role: "user", content: text } });
}

/**
 * TELECLAUDE_ROLES for the session's roles on each bot: `bot=role,role;bot=role`; bots
 * without roles are left out. Undefined when no bot has any.
 */
export function rolesEnv(roles: ReadonlyMap<string, readonly string[]>): string | undefined {
  const entries = [...roles]
    .filter(([, list]) => list.length > 0)
    .map(([bot, list]) => `${bot}=${list.join(",")}`);
  return entries.length === 0 ? undefined : entries.join(";");
}

/** The command that attaches a fresh session to its bot. */
export function connectCommand(bot: string | undefined): string {
  return bot === undefined ? "/teleclaude connect" : `/teleclaude connect ${bot}`;
}

/** What the supervisor reads off one stdout line; never the text people or Claude wrote. */
export interface OutputEvent {
  type: string;
  subtype?: string;
  sessionId?: string;
  /** The whole record, for the conversion layer; never logged. */
  record?: Record<string, unknown>;
}

export function parseOutputLine(line: string): OutputEvent | undefined {
  const trimmed = line.trim();
  if (trimmed === "") {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { type: "unparsed" };
  }
  if (typeof value !== "object" || value === null) {
    return { type: "unparsed" };
  }
  const record = value as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type : "unknown";
  return {
    type,
    ...(typeof record.subtype === "string" && { subtype: record.subtype }),
    ...(typeof record.session_id === "string" && { sessionId: record.session_id }),
    record,
  };
}

/** The back-off before the next start, after a run that lasted `ranMs`. */
export function nextBackoff(previous: number | undefined, ranMs: number): number {
  if (previous === undefined || ranMs >= HEALTHY_RUN_MS) {
    return FIRST_BACKOFF_MS;
  }
  return Math.min(previous * 2, MAX_BACKOFF_MS);
}

/**
 * Runs claude until `options.signal` aborts, starting it again after each
 * exit. Resolves once claude has stopped for good.
 */
export async function supervise(options: SupervisorOptions, deps: SupervisorDeps): Promise<void> {
  let backoff: number | undefined;
  let failedResumes = 0;
  while (!options.signal.aborted) {
    if (options.stopSwitch !== undefined && stopped(options)) {
      deps.log("claude is stopped; it starts again when the session is started");
      await untilStarted(options.stopSwitch, options.signal);
      backoff = undefined;
      failedResumes = 0;
      continue;
    }
    let launch: LaunchSettings = {};
    if (options.launch !== undefined) {
      try {
        launch = await options.launch();
      } catch (error) {
        // Not a failed resume: the stored session stays.
        backoff = nextBackoff(backoff, 0);
        deps.log(
          `claude can't start: ${(error as Error).message}; trying again in ${Math.round(backoff / 1000)} s`,
        );
        await wait(backoff, options, deps);
        continue;
      }
    }
    if (launch.fresh === true) {
      deps.log("starting a new conversation: the stored session is dropped");
      await deps.writeState({});
      failedResumes = 0;
    }
    const state = await deps.readState();
    const resume = state.sessionId;
    const run = await runOnce(options, deps, resume, launch);
    if (options.signal.aborted) {
      return;
    }
    if (stopped(options)) {
      // The owner's stop: not a failure, no back-off.
      deps.log("claude stopped (the session was stopped)");
      continue;
    }
    if (run.relaunched) {
      // Asked for (a switch of plans, another model, a restart): at once, and not a failure.
      deps.log("claude stopped to start again; starting it now");
      continue;
    }
    if (resume !== undefined && run.sessionId === undefined) {
      failedResumes += 1;
      if (failedResumes >= MAX_FAILED_RESUMES) {
        deps.log(
          `session ${resume} did not resume ${failedResumes} times in a row; starting a new session`,
        );
        await deps.writeState({});
        failedResumes = 0;
      }
    } else {
      failedResumes = 0;
    }
    backoff = nextBackoff(backoff, run.ranMs);
    deps.log(
      `claude exited (${run.code === null ? "by a signal" : `code ${run.code}`}) after ${Math.round(run.ranMs / 1000)} s; starting it again in ${Math.round(backoff / 1000)} s`,
    );
    await wait(backoff, options, deps);
  }
}

/** Whether the owner stopped the session's claude (a function: it changes while we wait). */
function stopped(options: SupervisorOptions): boolean {
  return options.stopSwitch?.stopped === true;
}

/**
 * The back-off: until it is over, the supervisor stops, a relaunch is asked for, or the session
 * is stopped.
 */
async function wait(ms: number, options: SupervisorOptions, deps: SupervisorDeps): Promise<void> {
  const cut = new AbortController();
  const unlisten = options.relaunch?.listen(() => cut.abort());
  const unlistenStop = options.stopSwitch?.listen(() => cut.abort());
  try {
    await deps.sleep(ms, AbortSignal.any([options.signal, cut.signal]));
  } finally {
    unlisten?.();
    unlistenStop?.();
  }
}

/** Waits until the session is started again, or the supervisor stops. */
function untilStarted(stopSwitch: StopSwitch, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (!stopSwitch.stopped || signal.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      unlisten();
      signal.removeEventListener("abort", done);
      resolve();
    };
    const unlisten = stopSwitch.listen(() => {
      if (!stopSwitch.stopped) {
        done();
      }
    });
    signal.addEventListener("abort", done, { once: true });
  });
}

interface RunOutcome {
  code: number | null;
  ranMs: number;
  /** The session id claude reported in this run, if it got that far. */
  sessionId?: string;
  /** It ended because a relaunch was asked for. */
  relaunched?: boolean;
}

async function runOnce(
  options: SupervisorOptions,
  deps: SupervisorDeps,
  resume: string | undefined,
  settings: LaunchSettings,
): Promise<RunOutcome> {
  const startedAt = deps.now();
  const launch = settings.credentials;
  const env: Record<string, string | undefined> = { ...(settings.env ?? options.env) };
  // A spawn's id only for the spawn it names: never one the runner itself inherited.
  if (env[SPAWN_ID_ENV] === undefined) {
    env[SPAWN_ID_ENV] = undefined;
  }
  if (options.bot !== undefined) {
    env.TELECLAUDE_BOT = options.bot;
  }
  if (options.name !== undefined) {
    env.TELECLAUDE_NAME = options.name;
  }
  const roles = options.roles === undefined ? undefined : rolesEnv(options.roles);
  if (roles !== undefined) {
    env.TELECLAUDE_ROLES = roles;
  }
  if (options.shell !== undefined) {
    env.SHELL = options.shell;
  }
  // The plugin and the skill can tell the session runs under the runner (and which kind).
  env.TELECLAUDE_RUNNER = options.mark ?? "1";
  if (launch !== undefined) {
    // The plan's name, never its token: the session (and its bridge) can tell it runs on one.
    env[PLAN_ENV] = launch.plan;
  }
  const fresh = resume === undefined ? options.newSessionId?.() : undefined;
  const known = resume ?? fresh;
  if (known !== undefined && options.prepare !== undefined) {
    await options.prepare(known);
  }
  const child = deps.spawn({
    argv: claudeArgs(
      {
        ...options,
        ...(settings.configArgs !== undefined && { configArgs: settings.configArgs }),
        ...(settings.extraArgs !== undefined && { extraArgs: settings.extraArgs }),
      },
      resume,
      fresh,
    ),
    cwd: options.cwd,
    env,
    ...(launch !== undefined && { secretEnv: launch.secretEnv }),
  });
  deps.log(resume === undefined ? "started a new claude session" : `resuming session ${resume}`);
  // The session attaches itself to the bot, fresh or resumed: a resumed `-p`
  // session prints nothing (not even its init) until its first input, so the
  // connect also brings the init that confirms the session (#216). It is a
  // local command: no model turn.
  child.write(userMessage(connectCommand(options.bot)));
  // Then every other bot it is to attach to, each with its own roles.
  for (const other of options.others ?? []) {
    child.write(userMessage(connectCommand(other)));
  }
  deps.hooks?.started?.((line) => child.write(line), {
    connecting: true,
    ...(child.pid !== undefined && { pid: child.pid }),
    ...(launch !== undefined && { plan: launch.plan }),
    ...(settings.provider !== undefined && { provider: settings.provider }),
  });
  if (resume !== undefined) {
    // Link to the owner's chat at once with the stored id; an init with another
    // id (the resume failed and claude started afresh) links again.
    deps.hooks?.session?.(resume);
  }

  let stopping = false;
  const stop = (): void => {
    if (stopping) {
      return;
    }
    stopping = true;
    deps.hooks?.stopping?.();
    deps.log("stopping: letting claude finish its turn");
    child.endInput();
    void stopAfterTimeout(child, options, deps);
  };
  if (options.signal.aborted) {
    stop();
  } else {
    options.signal.addEventListener("abort", stop, { once: true });
  }
  // A relaunch: claude's input ends (it finishes and exits), then it starts again at once.
  let relaunched = false as boolean;
  const unlisten = options.relaunch?.listen(() => {
    if (stopping || relaunched) {
      return;
    }
    relaunched = true;
    deps.log("ending claude's input to start it again");
    child.endInput();
    void stopAfterTimeout(child, options, deps);
  });
  // The owner's stop of the session: claude's input ends the same way, and it stays stopped.
  let ended = false as boolean;
  const unlistenStop = options.stopSwitch?.listen(() => {
    if (stopping || ended || options.stopSwitch?.stopped !== true) {
      return;
    }
    ended = true;
    deps.log("ending claude's input: the session is stopped");
    child.endInput();
    void stopAfterTimeout(child, options, deps);
  });

  let sessionId: string | undefined;
  const reading = (async () => {
    for await (const line of child.lines) {
      const event = parseOutputLine(line);
      if (event === undefined) {
        continue;
      }
      if (event.type !== "stream_event") {
        // Partial messages come by the hundred: not logged one by one.
        deps.debug(`event ${event.type}${event.subtype === undefined ? "" : `/${event.subtype}`}`);
      }
      if (event.type === "system" && event.subtype === "init" && event.sessionId !== undefined) {
        if (event.sessionId !== sessionId) {
          sessionId = event.sessionId;
          deps.log(`session ${sessionId}`);
          await deps.writeState({ sessionId });
          deps.hooks?.session?.(sessionId);
        }
      }
      if (event.record !== undefined) {
        try {
          deps.hooks?.output?.(event.record);
        } catch (error) {
          deps.log(`handling claude's output failed: ${(error as Error).message}`);
        }
      }
    }
  })();

  const code = await child.exited;
  await reading.catch((error: unknown) => {
    deps.log(`reading claude's output failed: ${(error as Error).message}`);
  });
  options.signal.removeEventListener("abort", stop);
  unlisten?.();
  unlistenStop?.();
  deps.hooks?.exited?.();
  return {
    code,
    ranMs: deps.now() - startedAt,
    ...(sessionId !== undefined && { sessionId }),
    // Stopped by the runner as a whole meanwhile: a stop, not a relaunch.
    ...(relaunched && !options.signal.aborted && { relaunched }),
  };
}

/** After stdin closed: ends claude if it is still running once the stop timeout is up. */
async function stopAfterTimeout(
  child: ClaudeProcess,
  options: SupervisorOptions,
  deps: SupervisorDeps,
): Promise<void> {
  const exited = child.exited.then(() => true);
  const timer = new AbortController();
  const ended = await Promise.race([
    exited,
    deps.sleep(options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS, timer.signal).then(() => false),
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
    deps.sleep(KILL_GRACE_MS, killTimer.signal).then(() => false),
  ]);
  killTimer.abort();
  if (!gone) {
    child.kill("SIGKILL");
  }
}
