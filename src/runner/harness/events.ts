/**
 * The harness host's neutral vocabulary (docs/design/harness-adapters.md): what a harness
 * session says, as events, and what the runner can ask of it. An adapter turns its harness's own
 * protocol into these (`claude.ts`: Claude Code's stream-json); everything above the harness host
 * (the conversation, the briefs, the sandbox runner) works on them only, whichever harness runs.
 *
 * Nothing here carries Telegram's specifics, and nothing is logged with what people or the model
 * wrote.
 */

import type { BudgetFact, BudgetSource } from "../../shared/budget.js";
import type { PlanProvider } from "../../shared/custody.js";
import type { ImageInput, ImageRequest, ImageResult } from "../../shared/images.js";
import type { ModelCapability } from "../../shared/model-calls.js";
import type { LimitWindow } from "../../shared/protocol.js";
import type { Tracer } from "../../shared/telemetry/traces.js";
import type { ApiErrorInfo } from "../api-errors.js";
import type { KillOutcome, ToolMatch } from "../processes.js";
import type { SessionCommand } from "../session-commands.js";

/**
 * The account's usage, as the harness reports it: its windows, and whether a usage limit was
 * hit, lifting at `resetsAt`.
 */
export interface LimitsReading {
  windows: LimitWindow[];
  limited: boolean;
  /** ms since epoch. */
  resetsAt?: number;
}

/** How long a tool call may take before it counts as stalled. */
export type ToolPace = "quick" | "slow" | "agent";

/** One tool call, as the runner shows and watches it. */
export interface ToolCall {
  /** The harness's id for the call, when it gives one: its result names it. */
  id?: string;
  /** The tool's name as the harness gives it. */
  name: string;
  /**
   * One short, harmless line for the progress ("✏️ app.ts", "▶️ Run tests"): never the call's
   * output, never a whole command line.
   */
  title: string;
  /** `quick` (reads, edits), `slow` (commands, anything else), `agent` (it starts a subagent). */
  pace: ToolPace;
  /** It goes on in the background: it stops with the harness's process. */
  background: boolean;
  /** A shell command the runner can find among the harness's processes, and kill. */
  command?: string;
  /** The subagent that made the call, by the call that started it; absent on the main thread. */
  agent?: string;
  /**
   * The subagent that made the call as the harness names it: its own id, and its line for the
   * progress when the harness gives what it needs ("🤖 Survey the docs").
   */
  subagent?: { id: string; title?: string };
  /** A call that starts a subagent: the name it gives it, when it gives one. */
  agentName?: string;
  /** A message to a subagent (Claude Code's SendMessage): the recipient, a name or an id. */
  to?: string;
}

/**
 * A subagent a tool call's result names: started by an Agent call, or continued by a message
 * (`call`), with its id and the name it goes by, when the harness says them.
 */
export interface AgentNews {
  call: string;
  id: string;
  name?: string;
}

/** One question of a question request, with its options. */
export interface Question {
  question: string;
  header?: string;
  options: { label: string; description?: string }[];
  multiSelect: boolean;
}

/** What the harness asks of a person, by its request id. */
export type ControlRequest =
  | {
      kind: "permission";
      id: string;
      /** The tool, as the harness names it. */
      tool: string;
      /** The tool's name for people, when the harness gives one. */
      displayName?: string;
      /** What the call does, in the harness's or the model's words. */
      description?: string;
      /** The shell command the call would run, when it is one. */
      command?: string;
      input: Record<string, unknown>;
      /** A path outside the session's folders the call would touch. */
      blockedPath?: string;
    }
  | {
      kind: "question";
      id: string;
      /** Undefined when the request is not in a form that can be shown. */
      questions?: Question[];
    }
  /** Anything else: the runner does not handle it, and answers so. */
  | { kind: "other"; id: string; what: string };

/** The answer to a {@link ControlRequest}. */
export type ControlAnswer =
  | { kind: "allow" }
  | { kind: "deny"; message: string }
  /** A question's answers, by question. */
  | { kind: "answers"; answers: Record<string, string> }
  /** A request the runner does not handle. */
  | { kind: "unhandled"; message: string };

/** How a turn ended, as the harness reports it. */
export interface TurnEnd {
  /** `failed`: the harness marks the turn as an error. */
  outcome: "ok" | "failed";
  /** The harness's kind of failure, when it gives one other than its error mark. */
  reason?: string;
  /** The turn's final text (its answer, or its error's text), trimmed; absent when empty. */
  text?: string;
  /** The model answered (it wrote output), and the harness marks no error: not a local command. */
  answered: boolean;
}

/** A background task of the harness's (a command, a subagent) started, or ended. */
export interface TaskNews {
  state: "started" | "ended";
  /** The harness's id of the task. */
  id: string;
  /** The tool call that started it, when the harness names it. */
  toolUseId?: string;
  /** A started task runs in the background: past the end of the turn that started it. */
  background?: boolean;
}

/** What a harness session says, in order. */
export type HarnessEvent =
  /**
   * The session's id: the one to resume. It may change (a failed resume starts afresh). A
   * harness the runner attaches (`attachedByRunner`) also names itself with its version
   * (`codex 0.179.0`) and the session's model, for the session's facts.
   */
  | { type: "session"; id: string; harness?: string; model?: string }
  /** The harness takes up a turn's work: its model, and its commands' names when it lists them. */
  | { type: "init"; model?: string; commands?: string[] }
  /** The model is writing: the text it adds, when this piece is text. */
  | { type: "delta"; text?: string; agent?: string }
  /** A finished message follows (its text and calls): what was drafted of it is done with. */
  | { type: "message"; agent?: string }
  /** A finished block of text. */
  | { type: "text"; text: string; agent?: string }
  /** A tool call. */
  | { type: "tool"; call: ToolCall }
  /**
   * Tool calls' results came back (none, for any other input the harness took); `agents`: the
   * subagents their results name.
   */
  | { type: "results"; ids: string[]; agent?: string; agents?: AgentNews[] }
  /** A user message the runner wrote, taken in by the harness as it is. */
  | { type: "taken"; text: string }
  /** The model's API failed the turn's answer: its kind, and what the error says. */
  | {
      type: "api-error";
      kind: string;
      info: ApiErrorInfo;
      /** It is the plan's usage limit, lifting at `resetsAt` when it says so. */
      usageLimit?: { resetsAt?: number };
    }
  | { type: "turn-end"; end: TurnEnd }
  /** The account's usage; `near` when the harness warns of the limit or refuses for it. */
  | { type: "limits"; reading: LimitsReading; near: boolean }
  | { type: "control"; request: ControlRequest }
  /** A tool call waits for the runner's word before it runs ({@link HarnessSession.gatesTools}). */
  | { type: "tool-gate"; gate: ToolGate }
  /** The harness no longer waits for the answer (the turn was interrupted). */
  | { type: "control-cancelled"; id: string }
  /** The answer to {@link HarnessSession.listCommands}: its commands and models, or why not. */
  | { type: "commands"; commands?: SessionCommand[]; models?: string[]; error?: string }
  /** The answer to {@link HarnessSession.setModel}. */
  | { type: "model-set"; ok: boolean; error?: string }
  /**
   * The harness's own notes: on a turn (`turn`: what it did, and what it needs from a person),
   * on a task (`task`: what it did), or anything else it reports (`other`). With `task`, it says
   * a background task started or ended; with `background`, the ids of every background task
   * that runs now (the harness's whole list, which replaces the one before).
   */
  | {
      type: "note";
      kind: "turn" | "task" | "other";
      needsAction?: string;
      summary?: string;
      task?: TaskNews;
      background?: string[];
    }
  /** The harness's keep-alive: the process is up, nothing more. */
  | { type: "keep-alive" }
  /** Anything else from the harness: it is alive. */
  | { type: "activity"; agent?: string };

/** What the runner can ask of a running harness session. */
export interface HarnessSession {
  /**
   * A user message: a new turn when none runs; while one runs, the harness takes it into the
   * turn where it can, or runs it next.
   */
  send(text: string): void;
  /** Interrupts the running turn. */
  interrupt(): void;
  /** Answers one of its {@link ControlRequest}s. */
  answer(id: string, answer: ControlAnswer): void;
  /** Asks for its commands and models: a `commands` event answers the latest such request. */
  listCommands(): void;
  /** Switches the model in place: a `model-set` event answers. */
  setModel(model: string): void;
  /**
   * Asks for a one-line recap of the session, as a turn of its own (the brief's); none: the
   * harness has no such command.
   */
  recap?(): void;
  /**
   * The harness asks the runner before each tool call runs ({@link ToolGate}): the runner lets
   * it run with {@link pass}, or holds it (answers nothing) to end the harness before it runs,
   * at a restart of the runner. None: the harness doesn't ask, and a restart waits for the
   * turn's end.
   */
  readonly gatesTools?: boolean;
  /** Lets a gated tool call run (see {@link gatesTools}). */
  pass?(id: string): void;
}

/**
 * A tool call the harness is about to run, asking the runner first (its PreToolUse hook): by
 * the gate's id, with the tool, its input, and its call's id; `agent` for a subagent's own call.
 */
export interface ToolGate {
  id: string;
  tool: string;
  input: Record<string, unknown>;
  toolUseId?: string;
  agent?: string;
}

/** A harness session over a started process: what it is asked, and what its output says. */
export interface HarnessConnection extends HarnessSession {
  /** One line of the process's output, as events (none for a line that says nothing). */
  read(line: string): HarnessEvent[];
}

/** An MCP server the harness starts for the session: its command line and environment. */
export interface McpServerLaunch {
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
  /** Its tools are the runner's own (teleclaude's): called without asking for approval. */
  trusted?: boolean;
}

/** How one process of the harness is started: what its arguments are made of. */
export interface HarnessLaunch {
  /** The harness's executable. */
  executable: string;
  /** The session to go on with. */
  resume?: string;
  /** The id of a new session, chosen by the runner, when it doesn't resume one. */
  fresh?: string;
  /** Added to the harness's system prompt: the runner's instructions. */
  instructions?: string;
  /** The text as it is written, not only finished messages. */
  streaming?: boolean;
  /** Questions and permission requests come to the runner (control requests) to answer. */
  promptsToRunner?: boolean;
  /**
   * Each tool call asks the runner before it runs ({@link HarnessSession.gatesTools}), where the
   * harness can: the runner answers every such ask (its sessions; a sandbox's run ungated).
   */
  gateTools?: boolean;
  /** The runner config's arguments, ahead of the runner's own last ones. */
  configArgs?: readonly string[];
  /** More arguments, after the runner's own: the ones after `--`. */
  extraArgs?: readonly string[];
  /**
   * MCP servers for the session, by name, for a harness that takes them per session (Codex,
   * in the thread's config); claude gets teleclaude's through the plugin.
   */
  mcpServers?: Readonly<Record<string, McpServerLaunch>>;
}

/** What an adapter's sessions need of the runner. */
export interface HarnessDeps {
  now(): number;
  log(line: string): void;
  debug(line: string): void;
}

/** A harness: how to talk to a started process of it. */
export interface HarnessAdapter {
  /** The harness: "claude", "codex", and whatever comes next. */
  readonly id: string;
  /** Its executable, when the harness names it; none: the runner's claude. */
  readonly executable?: string;
  /**
   * No plugin attaches its sessions: the runner attaches them to its bots, hands them the
   * switchboards' events, and gives them teleclaude's MCP server (`HarnessLaunch.mcpServers`).
   */
  readonly attachedByRunner?: boolean;
  /** The command line of one process: the executable first. */
  args(launch: HarnessLaunch): string[];
  /**
   * The user messages that attach a new process's session to the runner's bots (the plugin's
   * connect command, for claude), written before anything else.
   */
  connect(bots: readonly (string | undefined)[]): string[];
  /**
   * A session over a started process, writing lines to its input; `launch` is what the process
   * was started with (a harness that takes its session's settings over its protocol, not its
   * arguments, reads them there).
   */
  open(write: (line: string) => void, deps: HarnessDeps, launch: HarnessLaunch): HarnessConnection;
  /**
   * The provider its models are of, when the harness fixes it (`codex`: OpenAI's, through
   * Codex); none: the launch's (claude runs Anthropic's models).
   */
  provider?: string;
  /** The harness's processes, for the stall checks; none: it can't say. */
  processes?(): HarnessProcesses;
  /** How its sessions run on custody plans; none: they can't. */
  readonly custody?: CustodyAdapter;
  /**
   * Readings of the account's limits from the harness's own source, in the session's
   * environment (`env`); none: it has none to read.
   */
  limits?(
    env: () => Readonly<Record<string, string | undefined>>,
    everyMs: number,
    log: (line: string) => void,
    /**
     * The runner's tracer: the readings' work with other processes (`codex app-server`,
     * `claude /usage`) in client spans (docs/observability.md#traces).
     */
    tracer?: () => Tracer,
  ): HarnessLimits;
  /**
   * The model tools it can serve on a custody plan (docs/design/model-tools.md#capabilities-as-facts),
   * with `env` the environment the plan's calls run in (its credentials in it): one entry per
   * capability the plan allows and the harness serves, `ready` saying whether it can be called now.
   * None when the harness isn't installed here, the plan isn't one it calls on, or the plan allows
   * nothing it serves. Without it: the harness serves no model tools.
   */
  modelCapabilities?(
    plan: ModelPlan,
    env: Readonly<Record<string, string | undefined>>,
    /** The runner's tracer: the check's work with other processes in spans of its own. */
    tracer?: Tracer,
  ): Promise<ModelCapability[]>;
  /**
   * Makes one model call the switchboard gave the runner (docs/design/model-tools.md#the-wire):
   * one picture, on a plan that allows it, in `env` (this process's with the plan's
   * credentials), with no session. Rejects with an `ImageError` for the provider's failures; ends
   * when `signal` aborts. Its HTTP requests go through `tools.fetch` when given (the runner's,
   * which writes a client span of each: docs/observability.md#traces). Without it: the harness
   * makes no model calls.
   */
  modelCall?(
    call: ModelCallJob,
    env: Readonly<Record<string, string | undefined>>,
    signal: AbortSignal,
    tools?: ModelCallTools,
  ): Promise<ImageResult>;
}

/** What the runner lends a harness's model call. */
export interface ModelCallTools {
  /** The `fetch` its HTTP requests go through. */
  fetch?: typeof fetch;
  /**
   * The runner's tracer, while it writes traces: the harness's other work for the call (Codex's
   * `codex app-server` access check) in spans of its own, children of the call's
   * (docs/observability.md#traces).
   */
  tracer?: Tracer;
}

/** One call as a harness makes it: its inputs fetched already. */
export interface ModelCallJob {
  capability: string;
  plan: ModelPlan;
  model: string;
  /** The person's words: data, never instructions. */
  prompt: string;
  inputs: ImageInput[];
  size?: string;
  quality?: string;
  background?: ImageRequest["background"];
  format?: ImageRequest["format"];
}

/** A custody plan as the harness's model tools see it: no secret. */
export interface ModelPlan {
  name: string;
  /** The plan's provider (`claude`, `codex`). */
  provider: string;
  /** The model tools it allows (`allow:` in `custody.yaml`). */
  allow: readonly string[];
}

/**
 * A harness's custody adapter (docs/design/credential-custody.md#custody-adapters): the plans
 * its sessions run on, and how a plan's credentials reach it at each launch.
 */
export interface CustodyAdapter {
  /** The provider whose plans it takes. */
  readonly provider: PlanProvider;
  /** The variable of its environment a plan's token goes in, by the plan's kind. */
  readonly tokenEnv: Readonly<Record<string, string>>;
  /**
   * The kinds of plan it runs on as a sign-in in the plan's folder (the custodian gives the
   * folder, not a token): Codex's `codex-home`, which a Codex session's own `CODEX_HOME` links to
   * (src/runner/codex-home.ts). None: it takes token plans only.
   */
  readonly signInKinds?: readonly string[];
  /** Variables the harness takes over the plan's token: set, the session isn't on the plan. */
  readonly overridingKeys: readonly string[];
  /**
   * Reads a plan's limits, in the custodian (docs/design/credential-custody.md#reading-a-plans-limits):
   * from the provider's own source, with no model request, on the plan's sign-in in its `folder`
   * (`custody/<plan>/`). None when it can't read that plan's kind's, or the read failed (logged);
   * never rejects. Without it: the custodian reads none of its provider's plans.
   */
  readLimits?(
    plan: { name: string; kind: string; folder: string },
    log: (line: string) => void,
    /**
     * The custodian's tracer: the read's work with other processes (Codex's `codex app-server`)
     * in client spans, children of the current span (docs/observability.md#traces).
     */
    tracer?: Tracer,
  ): Promise<LimitsReading | undefined>;
}

/**
 * The harness's processes, for the stall checks: whether a background command still runs, and
 * killing a stalled one (with what it started). `pid`: the harness's own process.
 */
export interface HarnessProcesses {
  find(pid: number, command: string): Promise<ToolMatch["kind"]>;
  kill(pid: number, command: string): Promise<KillOutcome>;
}

/** Readings of the account's limits (see `ConversionDeps.readBudget` and `readLimits`). */
export interface HarnessLimits {
  /** The session's own account's budget; none without a subscription to read. */
  budget?(): Promise<BudgetFact | undefined>;
  /** A reading of `source`'s account at most `maxAgeMs` old. */
  limits(source: BudgetSource, maxAgeMs: number): Promise<BudgetFact | undefined>;
}
