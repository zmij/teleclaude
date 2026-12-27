/**
 * The Codex adapter (docs/design/harness-adapters.md#codex): `codex app-server`, JSON-RPC 2.0
 * over stdio, one message a line. The runner starts a thread (or resumes one), sends each input
 * as a turn (`turn/start`) or into the running one (`turn/steer`), and turns Codex's items and
 * notifications into the harness host's neutral events.
 *
 * Only the protocol's stable surface is used, with narrow types of our own: what is not read here
 * passes as `activity`. Nothing is logged with what people or the model wrote.
 */

import {
  BUDGET_RUN_TIMEOUT_MS,
  type CodexProcess,
  readCodexRateLimits,
  spawnCodex,
} from "../../bridge/budget.js";
import { ACCESS_TOKEN, CODEX_HOME_KIND } from "../../shared/custody.js";
import type { LimitWindow } from "../../shared/protocol.js";
import { tracedLineProcess } from "../../shared/telemetry/jsonrpc.js";
import type { Tracer } from "../../shared/telemetry/traces.js";
import type { ApiErrorInfo } from "../api-errors.js";
import { codexLimits, codexProcesses } from "./codex-host.js";
import { codexVersionOf } from "./codex-image-access.js";
import { codexModelCall, codexModelCapabilities } from "./codex-images.js";
import type {
  ControlAnswer,
  ControlRequest,
  HarnessAdapter,
  HarnessConnection,
  HarnessDeps,
  HarnessEvent,
  HarnessLaunch,
  LimitsReading,
  ToolCall,
} from "./events.js";

/** What the runner says it is, on `initialize`. */
const CLIENT = { name: "teleclaude", title: "teleclaude", version: "1" };

/** The longest a progress title is. */
const MAX_TITLE = 60;

type Json = Record<string, unknown>;

const record = (value: unknown): Json | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : undefined;

const string = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

function short(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
}

/** A command as Codex reports it, without the shell it is wrapped in (`/bin/bash -lc '…'`). */
export function bareCommand(command: string): string {
  const wrapped = /^\S*\/(?:ba|z)?sh -lc '(.*)'$/s.exec(command);
  return wrapped?.[1]?.replace(/'\\''/g, "'") ?? command;
}

/** The base name of a path. */
const baseName = (path: string): string => path.split("/").filter(Boolean).pop() ?? path;

/** A thread item that is a tool call, as the runner shows and watches it; none for any other. */
export function toolCallOf(item: Json): ToolCall | undefined {
  const id = string(item.id);
  switch (item.type) {
    case "commandExecution": {
      const command = bareCommand(string(item.command) ?? "");
      const actions = Array.isArray(item.commandActions) ? item.commandActions.map(record) : [];
      const reads = actions.every(
        (action) => action?.type === "read" || action?.type === "listFiles",
      );
      return {
        ...(id !== undefined && { id }),
        name: "command",
        title: `▶️ ${short(command)}`,
        pace: actions.length > 0 && reads ? "quick" : "slow",
        background: false,
        command,
      };
    }
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? item.changes.map(record) : [];
      const paths = changes
        .map((change) => string(change?.path))
        .filter((path) => path !== undefined);
      const first = paths[0];
      return {
        ...(id !== undefined && { id }),
        name: "edit",
        title: `✏️ ${first === undefined ? "files" : baseName(first)}${paths.length > 1 ? ` +${paths.length - 1}` : ""}`,
        pace: "quick",
        background: false,
      };
    }
    case "mcpToolCall": {
      const server = string(item.server) ?? "mcp";
      const tool = string(item.tool) ?? "tool";
      return {
        ...(id !== undefined && { id }),
        name: `mcp__${server}__${tool}`,
        title: `🔧 ${short(`${server} ${tool}`)}`,
        pace: "slow",
        background: false,
      };
    }
    case "webSearch":
      return {
        ...(id !== undefined && { id }),
        name: "web_search",
        title: "🌐 web search",
        pace: "slow",
        background: false,
      };
    default:
      return undefined;
  }
}

/** A Codex rate-limit window's name, from its length. */
function windowKind(minutes: number | undefined): string {
  if (minutes === undefined) {
    return "window";
  }
  if (minutes === 300) {
    return "five_hour";
  }
  if (minutes === 10_080) {
    return "seven_day";
  }
  return minutes % 1440 === 0 ? `${minutes / 1440}_day` : `${minutes}_minute`;
}

/** `account/rateLimits/updated`'s snapshot as a reading; none when it holds no window. */
export function limitsOf(snapshot: Json): { reading: LimitsReading; near: boolean } | undefined {
  const windows: LimitWindow[] = [];
  for (const key of ["primary", "secondary"]) {
    const window = record(snapshot[key]);
    if (window === undefined || typeof window.usedPercent !== "number") {
      continue;
    }
    const minutes =
      typeof window.windowDurationMins === "number" ? window.windowDurationMins : undefined;
    windows.push({
      kind: windowKind(minutes),
      percentUsed: window.usedPercent,
      ...(typeof window.resetsAt === "number" && { resetsAt: window.resetsAt * 1000 }),
    });
  }
  if (windows.length === 0) {
    return undefined;
  }
  const limited =
    snapshot.rateLimitReachedType !== null && snapshot.rateLimitReachedType !== undefined;
  const full = windows.filter((window) => window.percentUsed >= 100);
  const resetsAt = (limited ? windows : full)
    .map((window) => window.resetsAt)
    .filter((at) => at !== undefined)
    .sort((a, b) => b - a)[0];
  return {
    reading: {
      windows,
      limited: limited || full.length > 0,
      ...(resetsAt !== undefined && (limited || full.length > 0) && { resetsAt }),
    },
    near: limited || windows.some((window) => window.percentUsed >= 90),
  };
}

/**
 * A Codex plan's limits, read by the custodian (docs/design/credential-custody.md#reading-a-plans-limits),
 * as after a model call on it: Codex's image endpoint reports no reading, so a `codex app-server`
 * started on the plan's sign-in (its folder as `CODEX_HOME`) is asked `account/rateLimits/read`,
 * as the bridges' budget poll asks it: no model request, and never
 * `account/rateLimitResetCredit/consume`. Its `rateLimits` (Codex's default limit, the one a
 * session's `account/rateLimits/updated` carries) as a reading; none when it holds no window or
 * the read failed (logged). Only a {@link CODEX_HOME_KIND} plan, a sign-in in its folder, is
 * read: an access-token plan's sessions report their own readings.
 */
export async function codexPlanLimits(
  plan: { name: string; kind: string; folder: string },
  log: (line: string) => void,
  start: (env: NodeJS.ProcessEnv) => CodexProcess = spawnCodex,
): Promise<LimitsReading | undefined> {
  if (plan.kind !== CODEX_HOME_KIND) {
    return undefined;
  }
  let result: unknown;
  try {
    result = await readCodexRateLimits(
      () => start({ ...process.env, CODEX_HOME: plan.folder }),
      BUDGET_RUN_TIMEOUT_MS,
    );
  } catch (error) {
    log(`reading plan ${plan.name}'s limits failed: ${(error as Error).message}`);
    return undefined;
  }
  const limits = record(record(result)?.rateLimits);
  return limits === undefined ? undefined : limitsOf(limits)?.reading;
}

/** A failed turn's error as the runner's API error: its kind and what it says. */
export function apiErrorOf(error: Json): {
  kind: string;
  info: ApiErrorInfo;
  usageLimit?: { resetsAt?: number };
} {
  const raw = error.codexErrorInfo;
  const code = typeof raw === "string" ? raw : (Object.keys(record(raw) ?? {})[0] ?? "unknown");
  const detail = record(record(raw)?.[code]);
  const status = typeof detail?.httpStatusCode === "number" ? detail.httpStatusCode : undefined;
  const message = string(error.message);
  const info: ApiErrorInfo = {
    ...(status !== undefined && { status }),
    ...(message !== undefined && message !== "" && { message }),
  };
  switch (code) {
    case "usageLimitExceeded":
      return {
        kind: "rate_limit",
        info: { ...info, usage: true, limit: "the plan's usage limit" },
        usageLimit: {},
      };
    case "rateLimitExceeded":
      return { kind: "rate_limit", info };
    case "serverOverloaded":
      return { kind: "overloaded", info };
    case "unauthorized":
      return { kind: "authentication_failed", info };
    case "modelNotFound":
      return { kind: "model_not_found", info };
    case "internalServerError":
    case "httpConnectionFailed":
    case "responseStreamConnectionFailed":
    case "responseStreamDisconnected":
    case "responseTooManyFailedAttempts":
      return { kind: "server_error", info };
    case "contextWindowExceeded":
    case "badRequest":
      return { kind: "invalid_request", info };
    default:
      return { kind: "unknown", info: { ...info, type: code } };
  }
}

/** The text of a message's text inputs. */
function inputText(content: unknown): string {
  return (Array.isArray(content) ? content : [])
    .map(record)
    .filter((input) => input?.type === "text")
    .map((input) => string(input?.text) ?? "")
    .join("\n");
}

/** A request of Codex's to the runner, as the runner answers it. */
export function controlRequestOf(id: string, method: string, params: Json): ControlRequest {
  switch (method) {
    case "item/commandExecution/requestApproval": {
      const command = string(params.command);
      const bare = command === undefined ? undefined : bareCommand(command);
      const reason = string(params.reason);
      return {
        kind: "permission",
        id,
        tool: "command",
        displayName: "Run a command",
        ...(reason !== undefined && { description: reason }),
        ...(bare !== undefined && { command: bare }),
        input: {
          ...(bare !== undefined && { command: bare }),
          ...(string(params.cwd) !== undefined && { cwd: params.cwd }),
        },
      };
    }
    case "item/fileChange/requestApproval": {
      const reason = string(params.reason);
      return {
        kind: "permission",
        id,
        tool: "edit",
        displayName: "Change files",
        ...(reason !== undefined && { description: reason }),
        input: {},
      };
    }
    case "item/permissions/requestApproval": {
      const reason = string(params.reason);
      return {
        kind: "permission",
        id,
        tool: "permissions",
        displayName: "More permissions",
        ...(reason !== undefined && { description: reason }),
        input: record(params.permissions) ?? {},
      };
    }
    default:
      return { kind: "other", id, what: method };
  }
}

/** The response to one of Codex's requests: its result, or an error. */
export function answerOf(
  method: string,
  params: Json,
  answer: ControlAnswer,
): { result: Json } | { error: { code: number; message: string } } {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return {
        result: {
          decision:
            answer.kind === "allow" ? "accept" : answer.kind === "deny" ? "decline" : "cancel",
        },
      };
    case "item/permissions/requestApproval":
      // Allowed: what was asked, for the turn; anything else grants nothing, which refuses.
      return {
        result: {
          permissions: answer.kind === "allow" ? (record(params.permissions) ?? {}) : {},
          scope: "turn",
        },
      };
    default:
      return {
        error: {
          code: -32601,
          message:
            answer.kind === "unhandled" || answer.kind === "deny" ? answer.message : "not handled",
        },
      };
  }
}

/** One of the runner's own requests to Codex, waiting for its response. */
type Pending =
  | { kind: "initialize" }
  | { kind: "thread"; resume?: string }
  | { kind: "turn"; text: string }
  | { kind: "steer"; text: string }
  | { kind: "models" }
  | { kind: "other" };

/** A session over a started `codex app-server`. */
export class CodexConnection implements HarnessConnection {
  readonly #write: (line: string) => void;
  readonly #deps: HarnessDeps;
  readonly #launch: HarnessLaunch;
  #nextId = 1;
  readonly #pending = new Map<number, Pending>();
  /** Codex's requests not answered yet: their method, by id. */
  readonly #requests = new Map<string, { id: number | string; method: string; params: Json }>();
  #threadId: string | undefined;
  /** Codex's version, from the user agent its `initialize` answered with. */
  #version: string | undefined;
  #model: string | undefined;
  /** The model for the next turn, when it was changed. */
  #nextModel: string | undefined;
  /** The turn that runs. */
  #turnId: string | undefined;
  /** A `turn/start` is on its way: inputs wait for it. */
  #starting = false;
  /** Inputs that wait for the thread, or for a turn to start. */
  readonly #waiting: string[] = [];
  /** Inputs the running turn did not take: they wait for it to end. */
  readonly #afterTurn: string[] = [];
  /** The running turn's last answer, and whether it wrote any. */
  #lastText: string | undefined;
  #answered = false;

  constructor(write: (line: string) => void, deps: HarnessDeps, launch: HarnessLaunch) {
    this.#write = write;
    this.#deps = deps;
    this.#launch = launch;
    this.#request("initialize", { clientInfo: CLIENT, capabilities: null }, { kind: "initialize" });
  }

  #request(method: string, params: Json, pending: Pending): void {
    const id = this.#nextId++;
    this.#pending.set(id, pending);
    this.#write(JSON.stringify({ id, method, params }));
  }

  #notify(method: string, params?: Json): void {
    this.#write(JSON.stringify({ method, ...(params !== undefined && { params }) }));
  }

  #startThread(): void {
    if (this.#launch.resume !== undefined) {
      this.#request(
        "thread/resume",
        { threadId: this.#launch.resume, ...this.#threadParams() },
        { kind: "thread", resume: this.#launch.resume },
      );
      return;
    }
    this.#request("thread/start", this.#threadParams(), { kind: "thread" });
  }

  send(text: string): void {
    if (this.#threadId === undefined || this.#starting) {
      this.#waiting.push(text);
      return;
    }
    if (this.#turnId !== undefined) {
      this.#request(
        "turn/steer",
        { threadId: this.#threadId, input: [textInput(text)], expectedTurnId: this.#turnId },
        { kind: "steer", text },
      );
      return;
    }
    this.#startTurn(text);
  }

  #startTurn(text: string): void {
    if (this.#threadId === undefined) {
      return;
    }
    this.#starting = true;
    const model = this.#nextModel;
    this.#nextModel = undefined;
    this.#request(
      "turn/start",
      {
        threadId: this.#threadId,
        input: [textInput(text)],
        ...(model !== undefined && { model }),
      },
      { kind: "turn", text },
    );
  }

  /** Sends what waited: one turn with every waiting input, the way claude takes queued ones. */
  #flush(): void {
    if (this.#waiting.length === 0 || this.#threadId === undefined || this.#starting) {
      return;
    }
    const texts = this.#waiting.splice(0);
    if (this.#turnId !== undefined) {
      for (const text of texts) {
        this.send(text);
      }
      return;
    }
    this.#startTurn(texts.join("\n\n"));
  }

  interrupt(): void {
    if (this.#threadId !== undefined && this.#turnId !== undefined) {
      this.#request(
        "turn/interrupt",
        { threadId: this.#threadId, turnId: this.#turnId },
        { kind: "other" },
      );
    }
  }

  answer(id: string, answer: ControlAnswer): void {
    const request = this.#requests.get(id);
    if (request === undefined) {
      return;
    }
    this.#requests.delete(id);
    this.#write(
      JSON.stringify({ id: request.id, ...answerOf(request.method, request.params, answer) }),
    );
  }

  listCommands(): void {
    this.#request("model/list", {}, { kind: "models" });
  }

  setModel(model: string): void {
    // From the next turn on: Codex takes a model with each turn.
    this.#nextModel = model;
    this.#model = model;
  }

  read(line: string): HarnessEvent[] {
    if (line.trim() === "") {
      return [];
    }
    let message: Json | undefined;
    try {
      message = record(JSON.parse(line));
    } catch {
      this.#deps.debug("codex wrote a line that is not JSON");
      return [{ type: "activity" }];
    }
    if (message === undefined) {
      return [{ type: "activity" }];
    }
    const method = string(message.method);
    const id = message.id;
    if (method === undefined && (typeof id === "number" || typeof id === "string")) {
      return this.#onResponse(id, message);
    }
    if (method !== undefined && (typeof id === "number" || typeof id === "string")) {
      return this.#onRequest(id, method, record(message.params) ?? {});
    }
    if (method !== undefined) {
      return this.#onNotification(method, record(message.params) ?? {});
    }
    return [{ type: "activity" }];
  }

  #onResponse(id: number | string, message: Json): HarnessEvent[] {
    const pending = typeof id === "number" ? this.#pending.get(id) : undefined;
    if (pending === undefined) {
      return [];
    }
    this.#pending.delete(id as number);
    const error = record(message.error);
    const result = record(message.result) ?? {};
    switch (pending.kind) {
      case "initialize":
        if (error !== undefined) {
          this.#deps.log(
            `codex refused to start a session: ${string(error.message) ?? "no reason"}`,
          );
          return [];
        }
        this.#version =
          typeof result.userAgent === "string" ? codexVersionOf(result.userAgent) : undefined;
        this.#notify("initialized");
        this.#startThread();
        return [];
      case "thread": {
        if (error !== undefined) {
          if (pending.resume !== undefined) {
            this.#deps.log(`codex could not resume thread ${pending.resume}; starting a new one`);
            this.#request("thread/start", this.#threadParams(), { kind: "thread" });
            return [];
          }
          this.#deps.log(`codex could not start a thread: ${string(error.message) ?? "no reason"}`);
          return [];
        }
        const thread = record(result.thread);
        const threadId = string(thread?.id);
        if (threadId === undefined) {
          return [];
        }
        this.#threadId = threadId;
        this.#model = string(result.model) ?? this.#model;
        const events: HarnessEvent[] = [
          {
            type: "session",
            id: threadId,
            harness: this.#version === undefined ? "codex" : `codex ${this.#version}`,
            ...(this.#model !== undefined && { model: this.#model }),
          },
        ];
        this.#flush();
        return events;
      }
      case "turn": {
        this.#starting = false;
        if (error !== undefined) {
          // The input never became a turn: the turn ends at once, failed.
          const reason = string(error.message);
          this.#deps.log(`codex refused a turn: ${reason ?? "no reason"}`);
          const events: HarnessEvent[] = [
            {
              type: "turn-end",
              end: {
                outcome: "failed",
                reason: "refused",
                ...(reason !== undefined && { text: reason }),
                answered: false,
              },
            },
          ];
          this.#flush();
          return events;
        }
        const turnId = string(record(result.turn)?.id);
        if (turnId !== undefined && this.#turnId === undefined) {
          this.#beginTurn(turnId);
        }
        this.#flush();
        return [];
      }
      case "steer":
        if (error !== undefined) {
          // The turn could not take it (it ended meanwhile, or can't be steered): it waits for
          // the next turn.
          this.#deps.debug(
            `codex did not take input into the turn: ${string(error.message) ?? ""}`,
          );
          if (this.#turnId === undefined) {
            this.#waiting.push(pending.text);
            this.#flush();
          } else {
            this.#afterTurn.push(pending.text);
          }
        }
        return [];
      case "models": {
        if (error !== undefined) {
          return [{ type: "commands", error: string(error.message) ?? "codex listed no models" }];
        }
        const models = (Array.isArray(result.data) ? result.data : [])
          .map(record)
          .filter((model) => model?.hidden !== true)
          .map((model) => string(model?.model) ?? string(model?.id))
          .filter((model) => model !== undefined);
        return [{ type: "commands", commands: [], models }];
      }
      case "other":
        return [];
    }
  }

  #threadParams(): Json {
    const instructions = this.#launch.instructions;
    const servers = this.#launch.mcpServers;
    const sandbox = threadSandbox(this.#launch);
    return {
      ...(sandbox !== undefined && { sandbox }),
      ...(instructions !== undefined && { developerInstructions: instructions }),
      ...(servers !== undefined &&
        Object.keys(servers).length > 0 && {
          config: {
            mcp_servers: Object.fromEntries(
              Object.entries(servers).map(([name, server]) => [
                name,
                {
                  command: server.command,
                  args: [...server.args],
                  ...(server.env !== undefined && { env: { ...server.env } }),
                  // Codex asks before each MCP tool call otherwise, and refuses it under `never`.
                  ...(server.trusted === true && { default_tools_approval_mode: "approve" }),
                },
              ]),
            ),
          },
        }),
    };
  }

  #beginTurn(turnId: string): void {
    this.#turnId = turnId;
    this.#lastText = undefined;
    this.#answered = false;
  }

  #onRequest(id: number | string, method: string, params: Json): HarnessEvent[] {
    const key = String(id);
    this.#requests.set(key, { id, method, params });
    return [{ type: "control", request: controlRequestOf(key, method, params) }];
  }

  #onNotification(method: string, params: Json): HarnessEvent[] {
    switch (method) {
      case "turn/started": {
        const turnId = string(record(params.turn)?.id);
        if (turnId !== undefined && turnId !== this.#turnId) {
          this.#beginTurn(turnId);
        }
        return [{ type: "init", ...(this.#model !== undefined && { model: this.#model }) }];
      }
      case "item/agentMessage/delta": {
        const delta = string(params.delta);
        return [{ type: "delta", ...(delta !== undefined && { text: delta }) }];
      }
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta":
      case "item/commandExecution/outputDelta":
        return [{ type: "activity" }];
      case "item/started":
        return this.#onItemStarted(record(params.item) ?? {});
      case "item/completed":
        return this.#onItemCompleted(record(params.item) ?? {});
      case "serverRequest/resolved": {
        const key = String(params.requestId);
        if (!this.#requests.has(key)) {
          return [];
        }
        this.#requests.delete(key);
        return [{ type: "control-cancelled", id: key }];
      }
      case "account/rateLimits/updated": {
        const limits = limitsOf(record(params.rateLimits) ?? {});
        return limits === undefined ? [] : [{ type: "limits", ...limits }];
      }
      case "error":
        // Codex retries what it can by itself; a turn that fails for good says so as it ends.
        this.#deps.debug(
          `codex reported an error (${params.willRetry === true ? "retrying" : "final"})`,
        );
        return [{ type: "activity" }];
      case "turn/completed":
        return this.#onTurnCompleted(record(params.turn) ?? {});
      default:
        return [{ type: "activity" }];
    }
  }

  #onItemStarted(item: Json): HarnessEvent[] {
    if (item.type === "userMessage") {
      return [{ type: "taken", text: inputText(item.content) }];
    }
    const call = toolCallOf(item);
    return call === undefined ? [{ type: "activity" }] : [{ type: "tool", call }];
  }

  #onItemCompleted(item: Json): HarnessEvent[] {
    if (item.type === "agentMessage") {
      const text = (string(item.text) ?? "").trim();
      if (text === "") {
        return [{ type: "message" }];
      }
      this.#lastText = text;
      this.#answered = true;
      return [{ type: "message" }, { type: "text", text }];
    }
    const id = string(item.id);
    if (toolCallOf(item) !== undefined && id !== undefined) {
      return [{ type: "results", ids: [id] }];
    }
    return [{ type: "activity" }];
  }

  #onTurnCompleted(turn: Json): HarnessEvent[] {
    const events: HarnessEvent[] = [];
    const status = string(turn.status);
    const error = record(turn.error);
    if (status === "failed" && error !== undefined) {
      events.push({ type: "api-error", ...apiErrorOf(error) });
    }
    const text = status === "failed" ? (string(error?.message) ?? this.#lastText) : this.#lastText;
    events.push({
      type: "turn-end",
      end: {
        outcome: status === "failed" ? "failed" : "ok",
        ...(status !== "completed" && status !== undefined && { reason: status }),
        ...(text !== undefined && text !== "" && { text }),
        answered: this.#answered && status !== "failed",
      },
    });
    this.#turnId = undefined;
    this.#waiting.unshift(...this.#afterTurn.splice(0));
    this.#flush();
    return events;
  }
}

/**
 * The sandbox a runner session's thread runs in: `workspace-write`, so the session writes its
 * own project without asking (Codex's own default for a project it doesn't trust is read-only);
 * none when the runner config's arguments choose one (`-c sandbox_mode=…`), which then decide.
 */
export function threadSandbox(launch: HarnessLaunch): string | undefined {
  const args = [...(launch.configArgs ?? []), ...(launch.extraArgs ?? [])];
  const chosen = args.some(
    (arg) =>
      /^(?:-c|--config=)?sandbox_mode\s*=/.test(arg) ||
      arg === "--sandbox" ||
      arg.startsWith("--sandbox="),
  );
  return chosen ? undefined : "workspace-write";
}

function textInput(text: string): Json {
  return { type: "text", text, text_elements: [] };
}

/**
 * The variable Codex takes a Codex access token from: the session runs on it, not on the
 * sign-in in `$CODEX_HOME/auth.json` (developers.openai.com/codex/enterprise/access-tokens).
 */
export const CODEX_ACCESS_TOKEN_ENV = "CODEX_ACCESS_TOKEN";

/** `codex app-server`, as the runner starts it: its executable, then the config's arguments. */
export function codexArgs(launch: HarnessLaunch): string[] {
  return [
    launch.executable,
    "app-server",
    ...(launch.configArgs ?? []),
    ...(launch.extraArgs ?? []),
  ];
}

/** Codex, driven through `codex app-server`. */
export const codexAdapter: HarnessAdapter = {
  id: "codex",
  executable: "codex",
  args: codexArgs,
  // No plugin attaches a Codex session: the runner links it to its bots itself, and gives it
  // teleclaude's MCP server.
  attachedByRunner: true,
  connect: () => [],
  open: (write, deps, launch) => new CodexConnection(write, deps, launch),
  // OpenAI's models: API errors are named as theirs, refusals checked against Codex's limits.
  provider: "codex",
  processes: codexProcesses,
  limits: codexLimits,
  // A Codex plan's access token, or a Codex CLI sign-in (`codex-home`), which the session's own
  // `CODEX_HOME` links to (src/runner/codex-home.ts). Which variables Codex takes over an access
  // token isn't known: none named.
  custody: {
    provider: "codex",
    tokenEnv: { [ACCESS_TOKEN]: CODEX_ACCESS_TOKEN_ENV },
    signInKinds: [CODEX_HOME_KIND],
    overridingKeys: [],
    // A sign-in plan's limits, read by the custodian from `codex app-server` (the image
    // endpoint gives none).
    readLimits: (plan, log, tracer) => codexPlanLimits(plan, log, tracedCodex(tracer)),
  },
  // Image generation, on a Codex custody plan that allows it (docs/design/model-tools.md).
  modelCapabilities: (plan, env, tracer) => codexModelCapabilities(plan, env, tracedCodex(tracer)),
  modelCall: (call, env, signal, tools) =>
    codexModelCall(call, env, signal, {
      ...(tools?.fetch !== undefined && { fetch: tools.fetch }),
      start: tracedCodex(tools?.tracer),
    }),
};

/**
 * `codex app-server` as the runner and the custodian start it for a check or a read, each in
 * client spans while tracing: the process's, and one per request (docs/observability.md#traces).
 */
export function tracedCodex(tracer: Tracer | undefined): (env: NodeJS.ProcessEnv) => CodexProcess {
  return tracer === undefined
    ? spawnCodex
    : tracedLineProcess(tracer, (env: NodeJS.ProcessEnv) => spawnCodex(env), "codex app-server");
}
