/**
 * The runner's supervisor, half of the harness host (docs/design/harness-adapters.md): runs the
 * harness's process, attaches its session to the bots on each start, keeps its session id, and
 * starts it again, resumed, when it exits. How to start and talk to the harness is its adapter's
 * (`harness/`): the supervisor hands the adapter's neutral events on. Process spawning, time and
 * the state file sit behind {@link SupervisorDeps}, so the logic is tested with fakes (see
 * docs/design/headless-runner.md).
 */
import type { Secret } from "../shared/config.js";
import { SPAWN_ID_ENV } from "../shared/spawn.js";
import type { Tracer } from "../shared/telemetry/traces.js";
import type {
  HarnessAdapter,
  HarnessEvent,
  HarnessLaunch,
  HarnessSession,
  McpServerLaunch,
} from "./harness/events.js";
import { TurnTraces, tracedSession } from "./turn-traces.js";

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
  /** The harness: how to start it and talk to it. */
  adapter: HarnessAdapter;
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
  /**
   * The runner's tracer (docs/observability.md#traces): each of the harness's turns in a span,
   * its tool calls inside it. None, or disabled: no spans.
   */
  tracer?(): Tracer;
}

/** What the conversion layer hears from the supervisor. */
export interface SupervisorHooks {
  /**
   * A claude process started: its stdin; `connecting` when the connect command went in; the
   * custody plan it runs on, when it runs on one.
   */
  started?(
    session: HarnessSession,
    info: { connecting: boolean; pid?: number; plan?: string; provider?: string },
  ): void;
  /** One event of its output. */
  output?(event: HarnessEvent): void;
  /** The session id it reported. */
  session?(sessionId: string): void;
  /** It exited. */
  exited?(): void;
  /** The supervisor is stopping: claude's stdin closes, nothing more may go in. */
  stopping?(): void;
  /**
   * How ending claude now goes: `input` closes its stdin (it finishes what it does and exits),
   * `kill` ends it with SIGTERM. A session whose tool calls the runner gates refuses every tool
   * call once its input is closed, so it is killed while a turn of it runs (the turn is cut).
   * Default: `input`.
   */
  endHow?(): EndHow;
}

/** How claude is ended: its input closed, or SIGTERM (see {@link SupervisorHooks.endHow}). */
export type EndHow = "input" | "kill";

export interface SupervisorOptions {
  /** The harness's executable. */
  executable: string;
  /** The project folder the session runs in. */
  cwd: string;
  /** The runner's own bot, attached first; the project's default bot when absent. */
  bot?: string;
  /** More bots the session attaches to, after the runner's own (the runner config's). */
  others?: readonly string[];
  /** The session's name: its identity with the bot is kept per project and name (#225). */
  name?: string;
  /**
   * Its name on its turns' spans (`gen_ai.agent.name`), when it isn't `name` (a sandbox's, which
   * names its creator, without `include-user-ids`).
   */
  spanName?: string;
  /**
   * The session's roles on each bot, by the bot's name (`--role`, the runner config's
   * `teleclaude.bots`; docs/design/roles.md): TELECLAUDE_ROLES, see {@link rolesEnv}.
   */
  roles?: ReadonlyMap<string, readonly string[]>;
  /** SHELL for the session; undefined keeps the runner's own. */
  shell?: string;
  /** More of claude's environment (undefined removes a variable). */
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
  /**
   * A restart or stop of the runner reached this session's edge
   * (docs/design/headless-runner.md#restarts-and-stops): claude is ended as it says and not
   * started again until the supervisor stops.
   */
  park?: Park;
  /** Added to claude's system prompt (`--append-system-prompt`). */
  appendSystemPrompt?: string;
  /** Stream the text as it is written (`--include-partial-messages`): stream_event records. */
  partialMessages?: boolean;
  /**
   * Questions and permission requests as control requests on stdout
   * (`--permission-prompt-tool stdio`), answered on stdin.
   */
  promptOnStdio?: boolean;
  /**
   * Each tool call asks the runner before it runs (the harness's `tool-gate` events, answered
   * with `pass`): the caller must answer every one. Where the harness can.
   */
  gateTools?: boolean;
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
  /** MCP servers for the session, for a harness that takes them per session (HarnessLaunch). */
  mcpServers?: Readonly<Record<string, McpServerLaunch>>;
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
  /** More of claude's environment, in place of `env`: the session's (the capabilities, its own). */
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

/**
 * Ends a session's claude at its edge for a restart or stop of the runner, and keeps it from
 * starting again (see {@link SupervisorOptions.park}): whoever holds it calls {@link end}, the
 * supervisor listens. `input` (the turn's end: nothing runs) closes claude's input; `kill` (a
 * tool call held, or a turn cut) ends it with SIGTERM, and wins over an earlier `input`.
 */
export class Park {
  #how: EndHow | undefined;
  readonly #listeners = new Set<(how: EndHow) => void>();

  /** Whether claude is to stay ended. */
  get parked(): boolean {
    return this.#how !== undefined;
  }

  /** How claude is to be ended; undefined while it isn't. */
  get how(): EndHow | undefined {
    return this.#how;
  }

  /** Ends claude as `how` says and keeps it ended; a `kill` after an `input` ends it at once. */
  end(how: EndHow): void {
    if (this.#how === how || this.#how === "kill") {
      return;
    }
    this.#how = how;
    for (const listener of [...this.#listeners]) {
      listener(how);
    }
  }

  /** The supervisor's side: `run` is called on each end, until the returned function. */
  listen(run: (how: EndHow) => void): () => void {
    this.#listeners.add(run);
    return () => this.#listeners.delete(run);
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
    if (parked(options)) {
      // At its edge for the runner's restart or stop: it starts with the next run.
      await untilAborted(options.signal);
      return;
    }
    if (options.stopSwitch !== undefined && stopped(options)) {
      deps.log(`${deps.adapter.id} is stopped; it starts again when the session is started`);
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
          `${deps.adapter.id} can't start: ${(error as Error).message}; trying again in ${Math.round(backoff / 1000)} s`,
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
    if (parked(options)) {
      // Parked while the launch was asked for: claude doesn't start.
      continue;
    }
    const run = await runOnce(options, deps, resume, launch);
    if (options.signal.aborted) {
      return;
    }
    if (parked(options)) {
      deps.log(`${deps.adapter.id} ended for the runner's restart or stop`);
      continue;
    }
    if (stopped(options)) {
      // The owner's stop: not a failure, no back-off.
      deps.log(`${deps.adapter.id} stopped (the session was stopped)`);
      continue;
    }
    if (run.relaunched) {
      // Asked for (a switch of plans, another model, a restart): at once, and not a failure.
      deps.log(`${deps.adapter.id} stopped to start again; starting it now`);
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
      `${deps.adapter.id} exited (${run.code === null ? "by a signal" : `code ${run.code}`}) after ${Math.round(run.ranMs / 1000)} s; starting it again in ${Math.round(backoff / 1000)} s`,
    );
    await wait(backoff, options, deps);
  }
}

/** Whether the owner stopped the session's claude (a function: it changes while we wait). */
function stopped(options: SupervisorOptions): boolean {
  return options.stopSwitch?.stopped === true;
}

/** Whether claude is ended at its edge for the runner's restart or stop (a function, as above). */
function parked(options: SupervisorOptions): boolean {
  return options.park?.parked === true;
}

/**
 * The back-off: until it is over, the supervisor stops, a relaunch is asked for, or the session
 * is stopped.
 */
async function wait(ms: number, options: SupervisorOptions, deps: SupervisorDeps): Promise<void> {
  const cut = new AbortController();
  const unlisten = options.relaunch?.listen(() => cut.abort());
  const unlistenStop = options.stopSwitch?.listen(() => cut.abort());
  const unlistenPark = options.park?.listen(() => cut.abort());
  try {
    await deps.sleep(ms, AbortSignal.any([options.signal, cut.signal]));
  } finally {
    unlisten?.();
    unlistenStop?.();
    unlistenPark?.();
  }
}

/** Waits until the supervisor stops. */
function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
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
  const configArgs = settings.configArgs ?? options.configArgs;
  const extraArgs = settings.extraArgs ?? options.extraArgs;
  const harnessLaunch: HarnessLaunch = {
    executable: options.executable,
    ...(resume !== undefined && { resume }),
    ...(fresh !== undefined && { fresh }),
    ...(options.appendSystemPrompt !== undefined && {
      instructions: options.appendSystemPrompt,
    }),
    ...(options.partialMessages === true && { streaming: true }),
    ...(options.promptOnStdio === true && { promptsToRunner: true }),
    ...(options.gateTools === true && { gateTools: true }),
    ...(configArgs !== undefined && { configArgs }),
    ...(extraArgs !== undefined && { extraArgs }),
    ...(options.mcpServers !== undefined && { mcpServers: options.mcpServers }),
  };
  const child = deps.spawn({
    argv: deps.adapter.args(harnessLaunch),
    cwd: options.cwd,
    env,
    ...(launch !== undefined && { secretEnv: launch.secretEnv }),
  });
  deps.log(
    resume === undefined
      ? `started a new ${deps.adapter.id} session`
      : `resuming session ${resume}`,
  );
  // The session attaches itself to the runner's own bot, fresh or resumed, then to every other
  // bot it is to attach to, each with its own roles. A resumed `-p` claude prints nothing (not
  // even its init) until its first input, so the connect also brings the init that confirms the
  // session (#216). It is a local command: no model turn.
  const session = deps.adapter.open((line) => child.write(line), deps, harnessLaunch);
  const provider = deps.adapter.provider ?? settings.provider;
  const tracer = deps.tracer?.();
  const turns =
    tracer?.enabled === true
      ? new TurnTraces(tracer, {
          harness: deps.adapter.id,
          ...((options.spanName ?? options.name) !== undefined && {
            session: options.spanName ?? options.name,
          }),
          ...(provider !== undefined && { provider }),
          ...(launch !== undefined && { plan: launch.plan }),
        })
      : undefined;
  const connects = deps.adapter.connect([options.bot, ...(options.others ?? [])]);
  for (const connect of connects) {
    session.send(connect);
  }
  deps.hooks?.started?.(turns === undefined ? session : tracedSession(session, turns), {
    connecting: connects.length > 0,
    ...(child.pid !== undefined && { pid: child.pid }),
    ...(launch !== undefined && { plan: launch.plan }),
    ...((deps.adapter.provider ?? settings.provider) !== undefined && {
      provider: deps.adapter.provider ?? settings.provider,
    }),
  });
  if (resume !== undefined) {
    // Link to the owner's chat at once with the stored id; an init with another
    // id (the resume failed and claude started afresh) links again.
    deps.hooks?.session?.(resume);
  }

  let stopping = false;
  /** Ended at its edge (Park): how, once it was. */
  let parkedHow: EndHow | undefined;
  const stop = (): void => {
    if (stopping) {
      return;
    }
    stopping = true;
    const how = deps.hooks?.endHow?.() ?? "input";
    deps.hooks?.stopping?.();
    if (parkedHow !== undefined) {
      // Already ending at its edge.
      return;
    }
    if (how === "kill") {
      deps.log(`stopping: cutting ${deps.adapter.id}'s turn (its input can't close mid-turn)`);
      void killNow(child, deps);
      return;
    }
    deps.log(`stopping: letting ${deps.adapter.id} finish its turn`);
    child.endInput();
    void stopAfterTimeout(child, options, deps);
  };
  if (options.signal.aborted) {
    stop();
  } else {
    options.signal.addEventListener("abort", stop, { once: true });
  }
  // At its edge for the runner's restart or stop: ended as the park says, not started again.
  const onPark = (how: EndHow): void => {
    if (parkedHow === "kill" || (parkedHow === "input" && how === "input")) {
      return;
    }
    const first = parkedHow === undefined;
    parkedHow = how;
    if (how === "kill") {
      deps.log(`ending ${deps.adapter.id} at its edge for the runner's restart or stop`);
      void killNow(child, deps);
    } else if (first && !stopping) {
      deps.log(
        `ending ${deps.adapter.id}'s input at the turn's end for the runner's restart or stop`,
      );
      child.endInput();
      void stopAfterTimeout(child, options, deps);
    }
  };
  const unlistenPark = options.park?.listen(onPark);
  if (options.park?.how !== undefined) {
    onPark(options.park.how);
  }
  // A relaunch: claude's input ends (it finishes and exits), then it starts again at once.
  let relaunched = false as boolean;
  const unlisten = options.relaunch?.listen(() => {
    if (stopping || relaunched || parkedHow !== undefined) {
      return;
    }
    relaunched = true;
    deps.log(`ending ${deps.adapter.id}'s input to start it again`);
    endChild(child, options, deps, deps.hooks?.endHow?.() ?? "input");
  });
  // The owner's stop of the session: claude's input ends the same way, and it stays stopped.
  let ended = false as boolean;
  const unlistenStop = options.stopSwitch?.listen(() => {
    if (stopping || ended || parkedHow !== undefined || options.stopSwitch?.stopped !== true) {
      return;
    }
    ended = true;
    deps.log(`ending ${deps.adapter.id}'s input: the session is stopped`);
    endChild(child, options, deps, deps.hooks?.endHow?.() ?? "input");
  });

  let sessionId: string | undefined;
  const reading = (async () => {
    for await (const line of child.lines) {
      for (const event of session.read(line)) {
        if (event.type === "session" && event.id !== sessionId) {
          sessionId = event.id;
          deps.log(`session ${sessionId}`);
          await deps.writeState({ sessionId });
          deps.hooks?.session?.(sessionId);
        }
        turns?.observe(event);
        try {
          deps.hooks?.output?.(event);
        } catch (error) {
          deps.log(`handling ${deps.adapter.id}'s output failed: ${(error as Error).message}`);
        }
      }
    }
  })();

  const code = await child.exited;
  await reading.catch((error: unknown) => {
    deps.log(`reading ${deps.adapter.id}'s output failed: ${(error as Error).message}`);
  });
  options.signal.removeEventListener("abort", stop);
  unlisten?.();
  unlistenStop?.();
  unlistenPark?.();
  turns?.exited();
  deps.hooks?.exited?.();
  return {
    code,
    ranMs: deps.now() - startedAt,
    ...(sessionId !== undefined && { sessionId }),
    // Stopped by the runner as a whole meanwhile: a stop, not a relaunch.
    ...(relaunched && !options.signal.aborted && { relaunched }),
  };
}

/** Ends claude: its input closed (it finishes and exits), or SIGTERM. */
function endChild(
  child: ClaudeProcess,
  options: SupervisorOptions,
  deps: SupervisorDeps,
  how: EndHow,
): void {
  if (how === "kill") {
    void killNow(child, deps);
    return;
  }
  child.endInput();
  void stopAfterTimeout(child, options, deps);
}

/** Ends claude at once: SIGTERM, then SIGKILL if it is still there after the grace. */
async function killNow(child: ClaudeProcess, deps: SupervisorDeps): Promise<void> {
  const exited = child.exited.then(() => true);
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
  deps.log(`${deps.adapter.id} did not finish in time; ending it`);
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
