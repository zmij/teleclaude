/**
 * The Claude Code adapter (docs/design/harness-adapters.md): claude runs headless, `-p` with
 * stream-json on stdin and stdout and the control protocol on the same pipes
 * (docs/design/headless-runner.md). Its stdout records become the neutral events of
 * `events.ts`; what the runner asks of the session becomes stdin lines.
 *
 * Everything that knows claude's record shapes, its tools' names and its control requests is
 * here (and in the record readers it uses), so the rest of the runner doesn't.
 */

import { apiErrorInfoOf } from "../api-errors.js";
import { CLAUDE_CUSTODY } from "../custody.js";
import { claudeModelsOf } from "../models.js";
import {
  COMMANDS_REQUEST,
  commandsOf,
  commandsRequestLine,
  initCommandsOf,
} from "../session-commands.js";
import { initModelOf, SET_MODEL_REQUEST, setModelLine } from "../session-control.js";
import { claudeLimits, claudeProcesses } from "./claude-host.js";
import type {
  AgentNews,
  ControlAnswer,
  ControlRequest,
  HarnessAdapter,
  HarnessConnection,
  HarnessDeps,
  HarnessEvent,
  HarnessLaunch,
  LimitsReading,
  Question,
  TaskNews,
  ToolCall,
  ToolGate,
  ToolPace,
  TurnEnd,
} from "./events.js";

/** The tools teleclaude registers: allowed, so a headless session can answer through them. */
export const TELECLAUDE_TOOLS = "mcp__teleclaude__*";

/** The `claude` arguments for one run: resuming `launch.resume`, or starting `launch.fresh`. */
export function claudeArgs(launch: HarnessLaunch): string[] {
  const resume = launch.resume;
  return [
    launch.executable,
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--allowedTools",
    TELECLAUDE_TOOLS,
    // Ahead of a flag of the runner's own: some of claude's options take several values.
    ...(launch.configArgs ?? []),
    "--verbose",
    // Each user message echoed as claude takes it: whether one written mid-turn went into it.
    "--replay-user-messages",
    ...(launch.streaming === true ? ["--include-partial-messages"] : []),
    ...(launch.promptsToRunner === true ? ["--permission-prompt-tool", "stdio"] : []),
    ...(resume !== undefined ? ["--resume", resume] : []),
    ...(resume === undefined && launch.fresh !== undefined ? ["--session-id", launch.fresh] : []),
    ...(launch.instructions !== undefined ? ["--append-system-prompt", launch.instructions] : []),
    ...(launch.extraArgs ?? []),
  ];
}

/** The callback id of the runner's PreToolUse hook: each tool call asks the runner first. */
export const GATE_CALLBACK = "teleclaude-gate";

/**
 * How long claude waits for the runner's word on a tool call, in seconds: the runner answers at
 * once, except for a call it holds for a restart, when claude is ended right after (or once
 * parallel calls finish); an answer that never came would let the call run. A day: never, in
 * practice.
 */
export const GATE_TIMEOUT_S = 24 * 60 * 60;

/** The hooks the runner registers with `initialize`: its gate before every tool call. */
export const GATE_HOOKS = {
  PreToolUse: [{ matcher: ".*", hookCallbackIds: [GATE_CALLBACK], timeout: GATE_TIMEOUT_S }],
};

/** The `initialize` request that registers the gate, when nothing else asks first. */
export const GATE_INIT_REQUEST = "teleclaude-gate-init";

/** A `hook_callback` request of the gate as a {@link ToolGate}; undefined when it is none. */
export function toolGateOf(id: string, body: Record<string, unknown>): ToolGate | undefined {
  if (body.subtype !== "hook_callback" || body.callback_id !== GATE_CALLBACK) {
    return undefined;
  }
  const input = body.input;
  if (input === null || typeof input !== "object") {
    return undefined;
  }
  const hook = input as Record<string, unknown>;
  if (hook.hook_event_name !== undefined && hook.hook_event_name !== "PreToolUse") {
    return undefined;
  }
  const tool = typeof hook.tool_name === "string" ? hook.tool_name : "";
  const toolInput =
    hook.tool_input !== null &&
    typeof hook.tool_input === "object" &&
    !Array.isArray(hook.tool_input)
      ? (hook.tool_input as Record<string, unknown>)
      : {};
  const toolUseId =
    typeof hook.tool_use_id === "string"
      ? hook.tool_use_id
      : typeof body.tool_use_id === "string"
        ? body.tool_use_id
        : undefined;
  const agent =
    typeof hook.agent_id === "string" && hook.agent_id !== "" ? hook.agent_id : undefined;
  return {
    id,
    tool,
    input: toolInput,
    ...(toolUseId !== undefined && { toolUseId }),
    ...(agent !== undefined && { agent }),
  };
}

/** The command that attaches a fresh session to its bot. */
export function connectCommand(bot: string | undefined): string {
  return bot === undefined ? "/teleclaude connect" : `/teleclaude connect ${bot}`;
}

/** What a `post_turn_summary` says the session needs from a person, if anything. */
export function needsActionOf(record: Record<string, unknown>): string | undefined {
  if (record.type !== "system" || record.subtype !== "post_turn_summary") {
    return undefined;
  }
  const needs = record.needs_action;
  if (typeof needs === "string" && needs.trim() !== "") {
    return needs.trim();
  }
  if (needs === true) {
    const detail = record.status_detail;
    return typeof detail === "string" && detail.trim() !== "" ? detail.trim() : "it waits for you";
  }
  return undefined;
}

/**
 * Whether a `rate_limit_event` says the session is near its limit or over it: Claude Code's
 * own warning (`allowed_warning`) or a refusal. Undefined when the record is no such reading.
 */
export function nearLimitOf(record: Record<string, unknown>): boolean | undefined {
  const info = record.rate_limit_info;
  if (record.type !== "rate_limit_event" || typeof info !== "object" || info === null) {
    return undefined;
  }
  const status = (info as Record<string, unknown>).status;
  return status === "allowed_warning" || status === "rejected";
}

/** Claude Code's own note on a turn: its `post_turn_summary`, else a `task_summary`. */
export function turnNoteOf(record: Record<string, unknown>): string | undefined {
  if (record.type !== "system") {
    return undefined;
  }
  const pick = (...values: unknown[]): string | undefined => {
    for (const value of values) {
      if (typeof value === "string" && value.trim() !== "") {
        return value.trim().replace(/\s+/g, " ");
      }
    }
    return undefined;
  };
  if (record.subtype === "post_turn_summary") {
    return pick(record.recent_action, record.status_detail);
  }
  if (record.subtype === "task_summary") {
    return pick(record.detail);
  }
  return undefined;
}

/**
 * A background task's start or end, from Claude Code's `task_started` and `task_notification`
 * (sent once a task completed, failed or was stopped; a resumed process sends it too for the
 * tasks the previous one left), or a `task_updated` to an end state.
 */
export function taskNewsOf(record: Record<string, unknown>): TaskNews | undefined {
  if (record.type !== "system" || typeof record.task_id !== "string" || record.task_id === "") {
    return undefined;
  }
  const toolUseId =
    typeof record.tool_use_id === "string" && record.tool_use_id !== ""
      ? { toolUseId: record.tool_use_id }
      : {};
  switch (record.subtype) {
    case "task_started":
      return {
        state: "started",
        id: record.task_id,
        ...toolUseId,
        ...(record.is_backgrounded === true && { background: true }),
      };
    case "task_notification":
      return { state: "ended", id: record.task_id, ...toolUseId };
    case "task_updated": {
      const patch = record.patch;
      const status =
        typeof patch === "object" && patch !== null
          ? (patch as Record<string, unknown>).status
          : undefined;
      return status === "completed" || status === "failed" || status === "killed"
        ? { state: "ended", id: record.task_id }
        : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * The background tasks that run now (commands, subagents, monitors; the session's or its
 * subagents'), by their ids, from Claude Code's `background_tasks_changed`: its whole list.
 */
export function backgroundTasksOf(record: Record<string, unknown>): string[] | undefined {
  if (record.type !== "system" || record.subtype !== "background_tasks_changed") {
    return undefined;
  }
  if (!Array.isArray(record.tasks)) {
    return undefined;
  }
  return record.tasks.flatMap((task: unknown) =>
    typeof task === "object" &&
    task !== null &&
    typeof (task as Record<string, unknown>).task_id === "string"
      ? [(task as Record<string, unknown>).task_id as string]
      : [],
  );
}

/** Claude Code's tools that finish in moments unless something is wrong. */
export const QUICK_TOOLS: ReadonlySet<string> = new Set([
  "Read",
  "Grep",
  "Glob",
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
  "TodoWrite",
  "LS",
]);

/** The most of an argument a progress line shows. */
export const MAX_ARG = 60;

/** The stdin line of a user message. */
export function userLine(text: string): string {
  return JSON.stringify({ type: "user", message: { role: "user", content: text } });
}

/** The stdin line that interrupts claude's current turn (stream-json control request). */
export function interruptLine(requestId: string): string {
  return JSON.stringify({
    type: "control_request",
    request_id: requestId,
    request: { subtype: "interrupt" },
  });
}

/** The stdin line answering one of claude's control requests. */
export function controlResponse(requestId: string, response: Record<string, unknown>): string {
  return JSON.stringify({
    type: "control_response",
    response: { subtype: "success", request_id: requestId, response },
  });
}

/** The stdin line refusing a control request the runner does not handle. */
export function controlError(requestId: string, error: string): string {
  return JSON.stringify({
    type: "control_response",
    response: { subtype: "error", request_id: requestId, error },
  });
}

/**
 * Reads a `rate_limit_event` record:
 * `{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"|"allowed_warning"|"rejected",
 * "resetsAt":<s>,"rateLimitType":"five_hour","isUsingOverage":false,"utilization":0.4,
 * "unifiedWindows":{"seven_day":{"utilization":0.4,"resetsAt":<s>,"status":"allowed"}}}}`.
 * A rejected status (not covered by overage) is a usage limit hit. Undefined when it is none.
 */
export function rateLimitOf(record: Record<string, unknown>): LimitsReading | undefined {
  const info = record.rate_limit_info;
  if (record.type !== "rate_limit_event" || typeof info !== "object" || info === null) {
    return undefined;
  }
  const { status, resetsAt, rateLimitType, isUsingOverage, utilization, unifiedWindows } =
    info as Record<string, unknown>;
  const ms = (seconds: unknown): number | undefined =>
    typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
      ? Math.round(seconds * 1000)
      : undefined;
  // Utilization is a fraction of the window.
  const percent = (fraction: number) => Math.round(Math.max(0, fraction) * 1000) / 10;
  const windows: LimitsReading["windows"] = [];
  if (typeof unifiedWindows === "object" && unifiedWindows !== null) {
    for (const [kind, value] of Object.entries(unifiedWindows as Record<string, unknown>)) {
      if (typeof value !== "object" || value === null) {
        continue;
      }
      const window = value as Record<string, unknown>;
      if (typeof window.utilization !== "number" || !Number.isFinite(window.utilization)) {
        continue;
      }
      const at = ms(window.resetsAt);
      windows.push({
        kind: kind.slice(0, 40),
        percentUsed: percent(window.utilization),
        ...(at !== undefined && { resetsAt: at }),
      });
    }
  }
  if (
    windows.length === 0 &&
    typeof rateLimitType === "string" &&
    rateLimitType !== "" &&
    typeof utilization === "number" &&
    Number.isFinite(utilization)
  ) {
    const at = ms(resetsAt);
    windows.push({
      kind: rateLimitType.slice(0, 40),
      percentUsed: percent(utilization),
      ...(at !== undefined && { resetsAt: at }),
    });
  }
  const limited = status === "rejected" && isUsingOverage !== true;
  const at = ms(resetsAt);
  return {
    windows: windows.slice(0, 8),
    limited,
    ...(limited && at !== undefined && { resetsAt: at }),
  };
}

/**
 * Whether an assistant record is claude's usage-limit message ("Claude AI
 * usage limit reached|<reset, s>", "You've hit your limit · resets 3pm"):
 * then a usage limit, with its reset time when the text carries one.
 */
export function usageLimitOf(record: Record<string, unknown>): { resetsAt?: number } | undefined {
  for (const block of contentBlocks(record)) {
    if (block.type !== "text" || typeof block.text !== "string") {
      continue;
    }
    const text = block.text.trim();
    if (!/usage limit reached|hit your (usage )?limit/i.test(text)) {
      continue;
    }
    const epoch = /\|(\d{9,11})\b/.exec(text);
    return epoch === null ? {} : { resetsAt: Number(epoch[1]) * 1000 };
  }
  return undefined;
}

/** The kind of API error an assistant record wraps, or undefined when it is none. */
export function apiErrorOf(record: Record<string, unknown>): string | undefined {
  if (typeof record.error === "string" && record.error !== "") {
    return record.error;
  }
  // Older producers: the error is only the message's text.
  for (const block of contentBlocks(record)) {
    if (block.type === "text" && typeof block.text === "string") {
      if (/^API Error\b/.test(block.text.trim())) {
        return "unknown";
      }
    }
  }
  return undefined;
}

/** How a `result` record says its turn ended. */
export function turnEndOf(record: Record<string, unknown>): TurnEnd {
  const subtype = typeof record.subtype === "string" ? record.subtype : "error";
  const failed = record.is_error === true || record.subtype !== "success";
  const text = typeof record.result === "string" ? record.result.trim() : "";
  const usage = record.usage;
  const output =
    usage !== null && typeof usage === "object"
      ? (usage as { output_tokens?: unknown }).output_tokens
      : undefined;
  return {
    outcome: failed ? "failed" : "ok",
    ...(subtype !== "success" && { reason: subtype }),
    ...(text !== "" && { text }),
    answered: record.is_error !== true && typeof output === "number" && output > 0,
  };
}

/**
 * One tool call as the progress shows it: the tool's name and a short,
 * harmless argument (a file's name, a pattern, Bash's own description),
 * never its output, and never a whole command line, which can hold secrets.
 */
export function describeTool(name: string, input: unknown): string {
  const args = (input !== null && typeof input === "object" ? input : {}) as Record<
    string,
    unknown
  >;
  const str = (key: string): string | undefined => {
    const value = args[key];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  };
  const short = (text: string): string => {
    const line = text.split("\n")[0] ?? "";
    return line.length > MAX_ARG ? `${line.slice(0, MAX_ARG - 1)}…` : line;
  };
  const base = (file: string): string => file.split("/").filter(Boolean).pop() ?? file;
  const teleclaude = /^mcp__teleclaude__(.+)$/.exec(name);
  if (teleclaude !== null) {
    return `📨 telegram ${teleclaude[1]}`;
  }
  switch (name) {
    case "Bash": {
      const description = str("description");
      return `▶️ ${description !== undefined ? short(description) : "a command"}`;
    }
    case "Read":
      return `📖 ${str("file_path") !== undefined ? base(str("file_path") as string) : "a file"}`;
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit": {
      const file = str("file_path") ?? str("notebook_path");
      return `✏️ ${file !== undefined ? base(file) : "a file"}`;
    }
    case "Grep":
    case "Glob": {
      const pattern = str("pattern");
      return `🔎 ${pattern !== undefined ? short(pattern) : name}`;
    }
    case "WebFetch": {
      const url = str("url");
      let host: string | undefined;
      try {
        host = url === undefined ? undefined : new URL(url).host;
      } catch {
        host = undefined;
      }
      return `🌐 ${host ?? "a page"}`;
    }
    case "WebSearch":
      return "🌐 web search";
    case "Task":
    case "Agent":
      return agentTitle(str("name"), str("subagent_type"), str("description"));
    case "SendMessage": {
      const to = str("to") ?? str("recipient");
      return `✉️ ${to !== undefined ? short(to) : "a message"}`;
    }
    case "TodoWrite":
      return "📝 todo list";
    default:
      return `🔧 ${short(name)}`;
  }
}

/** Claude Code's general subagent type: not shown. */
const GENERAL_AGENT = "general-purpose";

/**
 * A subagent's line: its name first when it has one, its type when it isn't the general one,
 * then its description ("🤖 researcher (Explore): Survey the docs"); "🤖 an agent" with none.
 */
export function agentTitle(
  name: string | undefined,
  type: string | undefined,
  description: string | undefined,
): string {
  const short = (text: string): string => {
    const line = text.split("\n")[0]?.trim() ?? "";
    return line.length > MAX_ARG ? `${line.slice(0, MAX_ARG - 1)}…` : line;
  };
  const clean = (text: string | undefined): string | undefined =>
    text === undefined || text.trim() === "" ? undefined : short(text);
  const own = clean(name);
  const kind = type === GENERAL_AGENT ? undefined : clean(type);
  const what = clean(description);
  const head = own !== undefined && kind !== undefined ? `${own} (${kind})` : (own ?? kind);
  if (head === undefined) {
    return `🤖 ${what ?? "an agent"}`;
  }
  return what === undefined ? `🤖 ${head}` : `🤖 ${head}: ${what}`;
}

/** A subagent's own record (`agent_id`, `subagent_type`, `task_description`) as its id and line. */
export function subagentOf(
  record: Record<string, unknown>,
): { id: string; title?: string } | undefined {
  const id = record.agent_id;
  if (typeof id !== "string" || id === "") {
    return undefined;
  }
  const str = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() !== "" ? value : undefined;
  const type = str(record.subagent_type);
  const description = str(record.task_description);
  return {
    id,
    ...((type !== undefined || description !== undefined) && {
      title: agentTitle(undefined, type, description),
    }),
  };
}

/**
 * The subagents tool results name: an Agent call's result ("agentId: <id>"), and a SendMessage's
 * that continued one (`resumedAgentId`, and its `pin`'s name). The conversation takes only those
 * of its own Agent and SendMessage calls.
 */
export function agentNewsOf(record: Record<string, unknown>): AgentNews[] {
  const news: AgentNews[] = [];
  for (const block of contentBlocks(record)) {
    if (block.type !== "tool_result" || typeof block.tool_use_id !== "string") {
      continue;
    }
    const content = block.content;
    const texts =
      typeof content === "string"
        ? [content]
        : Array.isArray(content)
          ? content.flatMap((part: unknown) =>
              typeof part === "object" &&
              part !== null &&
              typeof (part as Record<string, unknown>).text === "string"
                ? [(part as Record<string, unknown>).text as string]
                : [],
            )
          : [];
    for (const text of texts) {
      const started = /^agentId: ([\w-]+)/m.exec(text);
      if (started?.[1] !== undefined) {
        news.push({ call: block.tool_use_id, id: started[1] });
        break;
      }
      const resumed = resumedAgentOf(text);
      if (resumed !== undefined) {
        news.push({ call: block.tool_use_id, ...resumed });
        break;
      }
    }
  }
  return news;
}

/** A SendMessage result that continued a subagent: its id, and its name when pinned. */
function resumedAgentOf(text: string): { id: string; name?: string } | undefined {
  if (!text.trimStart().startsWith("{")) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const id = record.resumedAgentId;
  if (typeof id !== "string" || id === "") {
    return undefined;
  }
  const pin = record.pin;
  const name =
    typeof pin === "object" && pin !== null ? (pin as Record<string, unknown>).name : undefined;
  return { id, ...(typeof name === "string" && name !== "" && { name }) };
}

/** A `tool_use` block as a neutral tool call; `subagent`: the subagent's own record's names. */
export function toolCallOf(
  name: string,
  id: string | undefined,
  input: unknown,
  agent: string | undefined,
  subagent?: { id: string; title?: string },
): ToolCall {
  const args = (input !== null && typeof input === "object" ? input : {}) as {
    command?: unknown;
    run_in_background?: unknown;
    name?: unknown;
    to?: unknown;
    recipient?: unknown;
  };
  const text = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  const agentName = name === "Agent" || name === "Task" ? text(args.name) : undefined;
  const to = name === "SendMessage" ? (text(args.to) ?? text(args.recipient)) : undefined;
  const pace: ToolPace =
    name === "Agent" || name === "Task" ? "agent" : QUICK_TOOLS.has(name) ? "quick" : "slow";
  return {
    ...(id !== undefined && { id }),
    name,
    title: describeTool(name, input),
    pace,
    background: args.run_in_background === true,
    ...(name === "Bash" &&
      typeof args.command === "string" &&
      args.command.trim() !== "" && { command: args.command }),
    ...(agent !== undefined && { agent }),
    ...(agent !== undefined && subagent !== undefined && { subagent }),
    ...(agentName !== undefined && { agentName }),
    ...(to !== undefined && { to }),
  };
}

/** AskUserQuestion's questions, or undefined when they are not what the tool takes. */
export function parseQuestions(input: Record<string, unknown>): Question[] | undefined {
  const raw = input.questions;
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined;
  }
  const questions: Question[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") {
      return undefined;
    }
    const q = item as Record<string, unknown>;
    if (typeof q.question !== "string" || q.question.trim() === "" || !Array.isArray(q.options)) {
      return undefined;
    }
    const options: Question["options"] = [];
    for (const o of q.options as unknown[]) {
      if (o === null || typeof o !== "object") {
        return undefined;
      }
      const option = o as Record<string, unknown>;
      if (typeof option.label !== "string" || option.label.trim() === "") {
        return undefined;
      }
      options.push({
        label: option.label,
        ...(typeof option.description === "string" &&
          option.description.trim() !== "" && { description: option.description }),
      });
    }
    questions.push({
      question: q.question,
      ...(typeof q.header === "string" && q.header.trim() !== "" && { header: q.header }),
      options,
      multiSelect: q.multiSelect === true,
    });
  }
  return questions;
}

/** A `can_use_tool` request's body as a neutral request. */
export function controlRequestOf(id: string, body: Record<string, unknown>): ControlRequest {
  if (body.subtype !== "can_use_tool") {
    return { kind: "other", id, what: String(body.subtype) };
  }
  const input = inputOf(body);
  if (body.tool_name === "AskUserQuestion") {
    const questions = parseQuestions(input);
    return { kind: "question", id, ...(questions !== undefined && { questions }) };
  }
  const nonBlank = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() !== "" ? value : undefined;
  const tool = typeof body.tool_name === "string" ? body.tool_name : "";
  const description = nonBlank(body.description);
  const command = tool === "Bash" ? nonBlank(input.command) : undefined;
  return {
    kind: "permission",
    id,
    tool,
    ...(typeof body.display_name === "string" && { displayName: body.display_name }),
    ...(description !== undefined && { description }),
    ...(command !== undefined && { command }),
    input,
    ...(typeof body.blocked_path === "string" &&
      body.blocked_path !== "" && { blockedPath: body.blocked_path }),
  };
}

function inputOf(body: Record<string, unknown>): Record<string, unknown> {
  return (body.input !== null && typeof body.input === "object" ? body.input : {}) as Record<
    string,
    unknown
  >;
}

interface ContentBlock {
  type?: unknown;
  text?: unknown;
  name?: unknown;
  input?: unknown;
  /** tool_use: its id. */
  id?: unknown;
  /** tool_result: the call it answers. */
  tool_use_id?: unknown;
  /** tool_result: what came back, text or text parts. */
  content?: unknown;
}

export function contentBlocks(record: Record<string, unknown>): ContentBlock[] {
  const message = record.message;
  if (message === null || typeof message !== "object") {
    return [];
  }
  const content = (message as { content?: unknown }).content;
  if (!Array.isArray(content)) {
    return [];
  }
  return content.filter(
    (block): block is ContentBlock => block !== null && typeof block === "object",
  );
}

/** The text a stream event adds to the message being written (`--include-partial-messages`). */
function textDelta(record: Record<string, unknown>): string | undefined {
  const event = record.event;
  if (event === null || typeof event !== "object") {
    return undefined;
  }
  const e = event as { type?: unknown; delta?: { type?: unknown; text?: unknown } };
  if (e.type !== "content_block_delta" || e.delta?.type !== "text_delta") {
    return undefined;
  }
  return typeof e.delta.text === "string" ? e.delta.text : undefined;
}

/** One claude process's session: its stdin, and its stdout read as events. */
export class ClaudeConnection implements HarnessConnection {
  readonly #write: (line: string) => void;
  readonly #deps: HarnessDeps;
  #nextRequest = 1;
  /** The latest commands request: only its answer counts. */
  #commandsRequest: string | undefined;
  #modelRequest: string | undefined;
  /** What each waiting control request asked with: its answer goes back with it. */
  readonly #inputs = new Map<string, Record<string, unknown>>();
  /** Every tool call asks the runner first (its PreToolUse hook): the runner answers prompts. */
  readonly gatesTools: boolean;

  constructor(write: (line: string) => void, deps: HarnessDeps, options: { gate?: boolean } = {}) {
    this.#write = write;
    this.#deps = deps;
    this.gatesTools = options.gate === true;
    if (this.gatesTools) {
      // First, before any user message: the hook holds from the first turn on.
      this.#write(commandsRequestLine(GATE_INIT_REQUEST, GATE_HOOKS));
    }
  }

  pass(id: string): void {
    this.#write(controlResponse(id, {}));
  }

  send(text: string): void {
    this.#write(userLine(text));
  }

  interrupt(): void {
    this.#write(interruptLine(`teleclaude-stop-${this.#nextRequest++}`));
  }

  answer(id: string, answer: ControlAnswer): void {
    const input = this.#inputs.get(id) ?? {};
    this.#inputs.delete(id);
    switch (answer.kind) {
      case "allow":
        this.#write(controlResponse(id, { behavior: "allow", updatedInput: input }));
        return;
      case "deny":
        this.#write(controlResponse(id, { behavior: "deny", message: answer.message }));
        return;
      case "answers":
        this.#write(
          controlResponse(id, {
            behavior: "allow",
            updatedInput: { ...input, answers: answer.answers },
          }),
        );
        return;
      case "unhandled":
        this.#write(controlError(id, answer.message));
        return;
    }
  }

  listCommands(): void {
    const requestId = `${COMMANDS_REQUEST}${this.#nextRequest++}`;
    this.#commandsRequest = requestId;
    this.#write(commandsRequestLine(requestId, this.gatesTools ? GATE_HOOKS : undefined));
  }

  recap(): void {
    this.send(RECAP_COMMAND);
  }

  setModel(model: string): void {
    const requestId = `${SET_MODEL_REQUEST}${this.#nextRequest++}`;
    this.#modelRequest = requestId;
    this.#write(setModelLine(requestId, model));
  }

  read(line: string): HarnessEvent[] {
    const trimmed = line.trim();
    if (trimmed === "") {
      return [];
    }
    let value: unknown;
    try {
      value = JSON.parse(trimmed);
    } catch {
      this.#deps.debug("an unparsed line from claude");
      return [];
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      this.#deps.debug("an unparsed line from claude");
      return [];
    }
    return this.events(value as Record<string, unknown>);
  }

  /** One stdout record, as events. */
  events(record: Record<string, unknown>): HarnessEvent[] {
    const type = record.type;
    if (type !== "stream_event") {
      // Partial messages come by the hundred: not logged one by one.
      this.#deps.debug(
        `event ${String(type)}${typeof record.subtype === "string" ? `/${record.subtype}` : ""}`,
      );
    }
    const agent =
      record.parent_tool_use_id === null || record.parent_tool_use_id === undefined
        ? undefined
        : String(record.parent_tool_use_id);
    const under = agent === undefined ? {} : { agent };
    switch (type) {
      case "result":
        return [{ type: "turn-end", end: turnEndOf(record) }];
      case "control_request":
        return this.#controlRequest(record);
      case "control_response":
        return this.#controlResponse(record);
      case "control_cancel_request": {
        if (typeof record.request_id !== "string") {
          return [];
        }
        this.#inputs.delete(record.request_id);
        return [{ type: "control-cancelled", id: record.request_id }];
      }
      case "rate_limit_event": {
        const reading = rateLimitOf(record);
        return reading === undefined
          ? []
          : [{ type: "limits", reading, near: nearLimitOf(record) === true }];
      }
      case "keep_alive":
        return [{ type: "keep-alive" }];
      case "system": {
        if (record.subtype !== "init") {
          const needsAction = needsActionOf(record);
          const summary = turnNoteOf(record);
          const task = taskNewsOf(record);
          const background = backgroundTasksOf(record);
          const kind =
            record.subtype === "post_turn_summary"
              ? "turn"
              : record.subtype === "task_summary"
                ? "task"
                : "other";
          return [
            {
              type: "note",
              kind,
              ...(needsAction !== undefined && { needsAction }),
              ...(summary !== undefined && { summary }),
              ...(task !== undefined && { task }),
              ...(background !== undefined && { background }),
            },
          ];
        }
        const model = initModelOf(record);
        const commands = initCommandsOf(record);
        return [
          ...(typeof record.session_id === "string"
            ? [{ type: "session" as const, id: record.session_id }]
            : []),
          {
            type: "init",
            ...(model !== undefined && { model }),
            ...(commands !== undefined && { commands }),
          },
        ];
      }
      case "stream_event": {
        const text = textDelta(record);
        return [{ type: "delta", ...(text !== undefined && { text }), ...under }];
      }
      case "assistant":
        return this.#assistant(record, agent);
      case "user": {
        const events: HarnessEvent[] = [];
        if (record.isReplay === true) {
          const content = (record.message as { content?: unknown } | null | undefined)?.content;
          if (typeof content === "string") {
            events.push({ type: "taken", text: content });
          }
        }
        const ids = contentBlocks(record)
          .filter((block) => block.type === "tool_result" && typeof block.tool_use_id === "string")
          .map((block) => block.tool_use_id as string);
        const agents = agentNewsOf(record);
        events.push({ type: "results", ids, ...under, ...(agents.length > 0 && { agents }) });
        return events;
      }
      default:
        return [{ type: "activity", ...under }];
    }
  }

  #assistant(record: Record<string, unknown>, agent: string | undefined): HarnessEvent[] {
    const under = agent === undefined ? {} : { agent };
    const events: HarnessEvent[] = [{ type: "message", ...under }];
    if (agent === undefined) {
      let kind = apiErrorOf(record);
      const usageLimit = usageLimitOf(record);
      if (usageLimit !== undefined && (kind === "rate_limit" || kind === "unknown")) {
        // The usage-limit message: a limit even when no rate-limit event said so.
        kind = "rate_limit";
      }
      if (kind !== undefined) {
        // claude's own "API Error: …" text is no answer.
        events.push({
          type: "api-error",
          kind,
          info: apiErrorInfoOf(record, this.#deps.now()),
          ...(usageLimit !== undefined && kind === "rate_limit" && { usageLimit }),
        });
        return events;
      }
    }
    for (const block of contentBlocks(record)) {
      if (block.type === "text" && typeof block.text === "string") {
        events.push({ type: "text", text: block.text, ...under });
      } else if (block.type === "tool_use" && typeof block.name === "string") {
        const id = typeof block.id === "string" ? block.id : undefined;
        events.push({
          type: "tool",
          call: toolCallOf(block.name, id, block.input, agent, subagentOf(record)),
        });
      }
    }
    return events;
  }

  #controlRequest(record: Record<string, unknown>): HarnessEvent[] {
    const requestId = record.request_id;
    const request = record.request;
    if (typeof requestId !== "string" || request === null || typeof request !== "object") {
      this.#deps.log("a malformed control request from claude; ignored");
      return [];
    }
    const body = request as Record<string, unknown>;
    if (body.subtype === "hook_callback" && body.callback_id === GATE_CALLBACK) {
      const gate = toolGateOf(requestId, body);
      if (gate === undefined) {
        // Not a tool call it can tell: it goes on.
        this.pass(requestId);
        return [];
      }
      return [{ type: "tool-gate", gate }];
    }
    if (body.subtype === "can_use_tool") {
      this.#inputs.set(requestId, inputOf(body));
    }
    return [{ type: "control", request: controlRequestOf(requestId, body) }];
  }

  #controlResponse(record: Record<string, unknown>): HarnessEvent[] {
    const response = record.response as Record<string, unknown> | null | undefined;
    const requestId = response?.request_id;
    if (typeof requestId !== "string") {
      return [];
    }
    const error =
      typeof response?.error === "string" ? { error: response.error.slice(0, 200) } : {};
    if (requestId === this.#modelRequest) {
      this.#modelRequest = undefined;
      return [{ type: "model-set", ok: response?.subtype === "success", ...error }];
    }
    if (requestId !== this.#commandsRequest) {
      return [];
    }
    this.#commandsRequest = undefined;
    const models = claudeModelsOf(record);
    const commands = commandsOf(record);
    return [
      {
        type: "commands",
        ...(commands !== undefined && { commands }),
        ...(models !== undefined && { models }),
        ...error,
      },
    ];
  }
}

/** Claude Code, driven headless with stream-json. */
/** Claude Code's command that writes a one-line recap of the session (2.1.341). */
export const RECAP_COMMAND = "/recap";

export const claudeAdapter: HarnessAdapter = {
  id: "claude",
  args: claudeArgs,
  connect: (bots) => bots.map(connectCommand),
  // The runner gates the tool calls of the sessions it answers for (restarts at a tool call's
  // edge); a sandbox's, which the plugin answers for, run ungated.
  open: (write, deps, launch) =>
    new ClaudeConnection(write, deps, { gate: launch.gateTools === true }),
  processes: claudeProcesses,
  limits: claudeLimits,
  custody: CLAUDE_CUSTODY,
};
