/**
 * The runner's spans (docs/observability.md#traces): the work its switchboards give it, written by
 * the runner itself, as the callee, to its own file in the telemetry folder
 * (`runner-<name>.traces.jsonl`). A switchboard that writes traces passes its span's trace context
 * with the work (`traceparent`), so the runner's span is that span's child in the same trace; work
 * that comes without one (an older switchboard's) starts a trace of its own.
 *
 * On when one of the runner's bots writes traces (`telemetry.traces`), with that bot's folder and
 * rotation; off: no tracer and no file.
 */
import {
  type BudgetPollerOptions,
  type ClaudeRunner,
  runClaude,
  spawnCodex,
} from "../bridge/budget.js";
import type { TelemetryConfig } from "../shared/config.js";
import type { CustodianReply, CustodianRequest } from "../shared/custody.js";
import {
  fileTracer,
  resourceAttributes,
  runnerTracesFilePath,
  tracingSection,
} from "../shared/telemetry/files.js";
import {
  type TraceableConnection,
  type TracedConnection,
  tracedConnection,
} from "../shared/telemetry/ipc.js";
import { tracedLineProcess } from "../shared/telemetry/jsonrpc.js";
import { parseTraceContext, type Tracer, traceContextOf } from "../shared/telemetry/traces.js";
import type { SpawnHandler } from "./link.js";

export interface RunnerTracerOptions {
  /** The telemetry sections of the runner's bots: its own first. */
  telemetry: readonly (TelemetryConfig | undefined)[];
  /** The runner's name (its session's: `--name`, else its folder's). */
  name: string;
  /** Its own bot. */
  bot: string;
  host: string;
  user: string;
  version: string;
  pid: number;
  warn: (line: string) => void;
  env?: NodeJS.ProcessEnv;
}

/** The runner's tracer: writing to its file when one of its bots writes traces, else disabled. */
export function runnerTracer(options: RunnerTracerOptions): Tracer {
  return fileTracer({
    telemetry: tracingSection(options.telemetry),
    file: (dir) => runnerTracesFilePath(dir, options.name),
    resource: resourceAttributes(
      {
        "service.name": "teleclaude-runner",
        "service.version": options.version,
        "service.instance.id": `${options.host}:${options.pid}`,
        "host.name": options.host,
        "process.owner": options.user,
        "process.pid": options.pid,
        "teleclaude.runner": options.name,
        "teleclaude.runner.user": `${options.user}@${options.host}`,
        "teleclaude.bot": options.bot,
      },
      options.env,
    ),
    scope: { name: "teleclaude.runner", version: options.version },
    warn: options.warn,
  });
}

/**
 * A spawn in a server span of its own (`spawn`), from the event to the session started: the child
 * of the switchboard's span that asked for it when the event carries its trace context. A spawn
 * refused fails the span with its reason's kind only (`error.type` `refused`), never its words.
 */
export function tracedSpawn(tracer: () => Tracer, handler: SpawnHandler): SpawnHandler {
  return (event) => {
    const traces = tracer();
    if (!traces.enabled) {
      return handler(event);
    }
    const span = traces.start("spawn", {
      kind: "server",
      parent: parseTraceContext(event.traceparent, event.tracestate) ?? null,
      attributes: { "teleclaude.spawn": event.request },
    });
    return traces
      .run(span, () => handler(event))
      .then(
        (started) => {
          span.setAttributes({
            "teleclaude.outcome": "started",
            "teleclaude.session": started.name,
            "teleclaude.spawn.lifetime": started.lifetime,
          });
          return started;
        },
        (error: unknown) => {
          span.setAttributes({ "teleclaude.outcome": "refused", "error.type": "refused" });
          span.fail("refused");
          throw error;
        },
      )
      .finally(() => span.end());
  };
}

export interface SandboxTracerOptions {
  /** The telemetry section it writes by (the bot config's on this host), if any. */
  telemetry: TelemetryConfig | undefined;
  /** The sandbox profile it runs. */
  profile: string;
  /** The one creator whose sessions it runs (`--creator`), if any. */
  creator?: number;
  /** The bot it expects the profile to be of, when it is named. */
  bot?: string;
  host: string;
  user: string;
  version: string;
  pid: number;
  warn: (line: string) => void;
  env?: NodeJS.ProcessEnv;
}

/** A sandbox runner's name for its file and resource: `sandbox-<profile>[-<creator>]`. */
export function sandboxRunnerName(profile: string, creator: number | undefined): string {
  return `sandbox-${profile}${creator === undefined ? "" : `-${creator}`}`;
}

/**
 * A sandbox runner's tracer (`teleclaude run --sandbox`): as a runner's, to
 * `runner-sandbox-<profile>[-<creator>].traces.jsonl`, its resource naming the profile
 * (`teleclaude.sandbox.profile`) and, with `include-user-ids`, the creator it runs alone.
 */
export function sandboxTracer(options: SandboxTracerOptions): Tracer {
  const name = sandboxRunnerName(options.profile, options.creator);
  return fileTracer({
    telemetry: options.telemetry,
    file: (dir) => runnerTracesFilePath(dir, name),
    resource: resourceAttributes(
      {
        "service.name": "teleclaude-runner",
        "service.version": options.version,
        "service.instance.id": `${options.host}:${options.pid}`,
        "host.name": options.host,
        "process.owner": options.user,
        "process.pid": options.pid,
        "teleclaude.runner": name,
        "teleclaude.runner.user": `${options.user}@${options.host}`,
        "teleclaude.sandbox.profile": options.profile,
        ...(options.bot !== undefined && { "teleclaude.bot": options.bot }),
        ...(options.creator !== undefined &&
          options.telemetry?.includeUserIds === true && {
            "teleclaude.sandbox.creator": options.creator,
          }),
      },
      options.env,
    ),
    scope: { name: "teleclaude.runner", version: options.version },
    warn: options.warn,
  });
}

/** The events whose handlers write their own server spans from the context they carry. */
const OWN_SPAN_EVENTS: ReadonlySet<string> = new Set(["model-call", "spawn"]);

/**
 * A runner's connection to a switchboard, traced (docs/observability.md#traces): each request in
 * a client span passing its trace context on (the switchboard's `ipc` span is its child), each
 * event in a consumer span, the child of the switchboard's span it came from (model calls and
 * spawns write server spans of their own).
 */
export function tracedLink(
  tracer: () => Tracer,
  connection: TraceableConnection,
): TracedConnection {
  return tracedConnection(tracer, connection, { ownSpans: OWN_SPAN_EVENTS });
}

/** What a runner asks its custodian with: the request, whether to start it, whether to wait. */
export type CustodianSend = (
  request: CustodianRequest,
  start: boolean,
  wait?: boolean,
) => Promise<CustodianReply>;

/**
 * A runner's requests to its custodian, each in a client span named by its type (`credentials`,
 * `plans`, ...: the custodian's server span of it has the same name) passing its trace context
 * on; a refusal is an error of kind `refused`, no answer one of kind `no-answer`. A request that
 * carries a trace context already (its caller's own span of it: a model call's `read-limits`)
 * goes as it is.
 */
export function tracedCustodianAsk(tracer: () => Tracer, send: CustodianSend): CustodianSend {
  return async (request, start, wait) => {
    const traces = tracer();
    if (!traces.enabled || request.traceparent !== undefined) {
      return send(request, start, wait);
    }
    const span = traces.start(request.type, {
      kind: "client",
      attributes: {
        "teleclaude.custodian.request": request.type,
        "teleclaude.plan": "plan" in request ? request.plan : undefined,
      },
    });
    try {
      const reply = await traces.run(span, () =>
        send({ ...request, ...traceContextOf(span) }, start, wait),
      );
      if (reply.ok) {
        span.setAttribute("teleclaude.outcome", "ok");
      } else {
        span.setAttributes({ "teleclaude.outcome": "refused", "error.type": "refused" });
        span.fail("refused");
      }
      return reply;
    } catch (error) {
      span.setAttributes({ "teleclaude.outcome": "no-answer", "error.type": "no-answer" });
      span.fail("no-answer");
      throw error;
    } finally {
      span.end();
    }
  };
}

/** What a command run left: its exit code and its output. */
interface CommandRun {
  code: number;
  output: string;
}

/**
 * A git command in a client span (`git <subcommand>`): its subcommand and exit code, never its
 * other arguments (a URL, a path) or output. A sandbox runner's clones and fetches talk to GitHub;
 * its worktree and config commands only to the repository, but a span each still shows where a
 * session's start went.
 */
export function tracedGit<O>(
  tracer: () => Tracer,
  run: (args: string[], options: O) => Promise<CommandRun>,
): (args: string[], options: O) => Promise<CommandRun> {
  return async (args, options) => {
    const traces = tracer();
    if (!traces.enabled) {
      return run(args, options);
    }
    // The subcommand: the first argument past the `-c key=value` pairs.
    let at = 0;
    while (args[at] === "-c") {
      at += 2;
    }
    const word = args[at] ?? "";
    const subcommand = /^[a-z][a-z-]{0,30}$/.test(word) ? word : "unknown";
    const span = traces.start(`git ${subcommand}`, {
      kind: "client",
      attributes: { "process.executable.name": "git", "teleclaude.git.command": subcommand },
    });
    try {
      const result = await traces.run(span, () => run(args, options));
      span.setAttribute("process.exit.code", result.code);
      if (result.code !== 0) {
        span.setAttribute("error.type", `exit ${result.code}`);
        span.fail(`exit ${result.code}`);
      }
      return result;
    } catch (error) {
      const kind = (error as Error).name ?? "Error";
      span.setAttribute("error.type", kind);
      span.fail(kind);
      throw error;
    } finally {
      span.end();
    }
  };
}

/**
 * What a budget poller (src/bridge/budget.ts) runs, traced while the runner writes traces: a
 * `codex app-server` read in its JSON-RPC spans, and `claude -p /usage` in a client span of its
 * own (`claude /usage`). The tracer is asked at each poll.
 */
export function budgetTracing(
  tracer: (() => Tracer) | undefined,
): Pick<BudgetPollerOptions, "spawnCodex" | "runClaude"> {
  if (tracer === undefined) {
    return {};
  }
  return {
    spawnCodex: () => tracedLineProcess(tracer(), () => spawnCodex(), "codex app-server")(),
    runClaude: (args, timeoutMs) => tracedClaudeRun(tracer(), runClaude)(args, timeoutMs),
  };
}

/**
 * A run of `claude` for a reading in a client span: its command (`/usage`), and a failure's code
 * (`ETIMEDOUT`, an exit code); never its output.
 */
export function tracedClaudeRun(tracer: Tracer, run: ClaudeRunner): ClaudeRunner {
  if (!tracer.enabled) {
    return run;
  }
  return async (args, timeoutMs) => {
    const last = args.at(-1) ?? "";
    const command = /^\/[a-z-]{1,30}$/.test(last) ? last : undefined;
    const span = tracer.start(command === undefined ? "claude" : `claude ${command}`, {
      kind: "client",
      attributes: { "process.executable.name": "claude", "teleclaude.command": command },
    });
    try {
      const output = await tracer.run(span, () => run(args, timeoutMs));
      span.setAttribute("teleclaude.outcome", "ok");
      return output;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      const kind =
        typeof code === "number" || (typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code))
          ? String(code)
          : "failed";
      span.setAttributes({ "teleclaude.outcome": "failed", "error.type": kind });
      span.fail(kind);
      throw error;
    } finally {
      span.end();
    }
  };
}
