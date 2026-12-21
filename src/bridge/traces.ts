/**
 * A session's bridge's spans (docs/observability.md#traces), to its own file in the telemetry
 * folder (`bridge-<bot>-<session>.traces.jsonl`) while its bot writes traces: its requests to the
 * switchboard in `ipc <type>` client spans, the events it passes on to the session in
 * `event <type>` consumer spans, and its budget polls (`claude /usage`, `codex app-server`), as a
 * runner's are.
 */
import type { TelemetryConfig } from "../shared/config.js";
import { processTracesFilePath, tracingSection } from "../shared/telemetry/files.js";
import { type TraceableConnection, tracedConnection } from "../shared/telemetry/ipc.js";
import { tracedLineProcess } from "../shared/telemetry/jsonrpc.js";
import { processTracer } from "../shared/telemetry/process.js";
import type { Tracer } from "../shared/telemetry/traces.js";
import type { BridgeConnection } from "./bridge.js";
import { type BudgetPollerOptions, type ClaudeRunner, runClaude, spawnCodex } from "./budget.js";

export interface BridgeTracerOptions {
  /** Its bot's telemetry section. */
  telemetry: TelemetryConfig | undefined;
  /** Its bot, as its files are named (`fileKey`). */
  bot: string;
  /** The session it serves. */
  session: string;
  version: string;
  warn: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  host?: string;
  user?: string;
  pid?: number;
}

/** The bridge's tracer: writing to its file while its bot writes traces, else disabled. */
export function bridgeTracer(options: BridgeTracerOptions): Tracer {
  return processTracer({
    telemetry: tracingSection([options.telemetry]),
    file: (dir) => processTracesFilePath(dir, "bridge", options.bot, options.session),
    service: "bridge",
    version: options.version,
    attributes: { "teleclaude.bot": options.bot, "teleclaude.session": options.session },
    warn: options.warn,
    ...(options.env !== undefined && { env: options.env }),
    ...(options.host !== undefined && { host: options.host }),
    ...(options.user !== undefined && { user: options.user }),
    ...(options.pid !== undefined && { pid: options.pid }),
  });
}

/**
 * The bridge's connection, traced: each request in a client span passing its trace context on,
 * each event in a consumer span, the child of the switchboard's span it was written in.
 */
export function tracedBridgeConnection(
  tracer: () => Tracer,
  connection: TraceableConnection,
): BridgeConnection {
  return tracedConnection(tracer, connection);
}

/**
 * What a budget poller (src/bridge/budget.ts) runs, traced while its process (a runner, a bridge)
 * writes traces: a `codex app-server` read in its JSON-RPC spans, and `claude -p /usage` in a
 * client span of its own (`claude /usage`). The tracer is asked at each poll.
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
