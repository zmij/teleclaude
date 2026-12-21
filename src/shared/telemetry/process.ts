/**
 * The spans of teleclaude's processes other than the switchboard, the runners and the custodian
 * (docs/observability.md#traces): a session's bridge, each `ctl` run, the MCP server, the relay
 * and the runner bundle's one-shot commands. Each writes its own file in the telemetry folder, by
 * its bot's `traces` switch and rotation; its requests to switchboards go in `ipc <type>` client
 * spans passing their trace context on, its HTTP requests in client spans.
 *
 * A process started for a span of another (the MCP server's tool call runs `ctl`) takes it as its
 * parent from `TRACEPARENT` and `TRACESTATE` in its environment, as OpenTelemetry's environment
 * carriers have it.
 */
import { hostname, userInfo } from "node:os";
import { SwitchboardConnection } from "../client.js";
import type { TelemetryConfig } from "../config.js";
import { fileTracer, resourceAttributes } from "./files.js";
import { tracedFetch } from "./http.js";
import { tracedRequest } from "./ipc.js";
import type { Attributes } from "./otlp.js";
import {
  parseTraceContext,
  type SpanContext,
  type SpanKind,
  type TraceContext,
  type Tracer,
} from "./traces.js";

export interface ProcessTracerOptions {
  /** The telemetry section it writes by; none, or traces off: a disabled tracer, no file. */
  telemetry: TelemetryConfig | undefined;
  /** Its file in the telemetry folder. */
  file: (dir: string) => string;
  /** What it is: `bridge`, `ctl`, `mcp`, `relay`, `cli` (`teleclaude-<service>`, `teleclaude.<service>`). */
  service: string;
  version: string;
  /** Its own resource attributes (`teleclaude.bot`, `teleclaude.session`). */
  attributes?: Attributes;
  /** Other processes write the same file (one-shot commands). */
  shared?: boolean;
  warn: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  host?: string;
  user?: string;
  pid?: number;
}

/** A process's tracer: to its own file while its telemetry writes traces, else disabled. */
export function processTracer(options: ProcessTracerOptions): Tracer {
  const host = options.host ?? hostname();
  const user = options.user ?? userInfo().username;
  const pid = options.pid ?? process.pid;
  return fileTracer({
    telemetry: options.telemetry,
    file: options.file,
    resource: resourceAttributes(
      {
        "service.name": `teleclaude-${options.service}`,
        "service.version": options.version,
        "service.instance.id": `${host}:${pid}`,
        "host.name": host,
        "process.owner": user,
        "process.pid": pid,
        ...options.attributes,
      },
      options.env,
    ),
    scope: { name: `teleclaude.${options.service}`, version: options.version },
    ...(options.shared === true && { shared: true }),
    warn: options.warn,
  });
}

/** The span a process was started for: `TRACEPARENT` (and `TRACESTATE`) in its environment. */
export function traceContextFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): SpanContext | undefined {
  return parseTraceContext(env.TRACEPARENT, env.TRACESTATE);
}

/** The environment that passes a span on to a process this one starts (none: nothing). */
export function traceContextEnv(context: TraceContext | undefined): Record<string, string> {
  if (context === undefined) {
    return {};
  }
  return {
    TRACEPARENT: context.traceparent,
    ...(context.tracestate !== undefined && { TRACESTATE: context.tracestate }),
  };
}

/**
 * This process's requests in client spans from now on: each request to a switchboard an
 * `ipc <type>` span ({@link tracedRequest}), each `fetch` a `GET`/`POST` span. For processes
 * whose every request is theirs to trace (not a runner, which traces its own links). The tracer
 * is asked at each request.
 */
export function traceProcessRequests(tracer: () => Tracer): void {
  SwitchboardConnection.wrapRequests((send, body) => tracedRequest(tracer(), send, body));
  const fetcher = globalThis.fetch;
  if (typeof fetcher === "function") {
    globalThis.fetch = (input, init) => tracedFetch(tracer(), fetcher)(input, init);
  }
}

/** A word from the command line safe to name a span by; anything else is `unknown`. */
export function commandWord(word: string | undefined): string {
  return word !== undefined && /^[a-z][a-z0-9-]{0,39}$/.test(word) ? word : "unknown";
}

export interface CommandSpanOptions {
  kind?: SpanKind;
  attributes?: Attributes;
  /** The span it was started for, if any (from {@link traceContextFromEnv}); else a trace. */
  parent?: SpanContext | undefined;
}

/**
 * Runs a command (resolving to its exit code) in a span of its own: `process.exit.code`, an
 * error from a code other than 0 (`exit <code>`) or a throw (its kind: its words may quote
 * input). Not tracing: a plain call.
 */
export async function commandSpan(
  tracer: Tracer,
  name: string,
  options: CommandSpanOptions,
  run: () => Promise<number>,
): Promise<number> {
  if (!tracer.enabled) {
    return run();
  }
  const span = tracer.start(name, {
    kind: options.kind ?? "internal",
    parent: options.parent ?? null,
    ...(options.attributes !== undefined && { attributes: options.attributes }),
  });
  try {
    const code = await tracer.run(span, run);
    span.setAttribute("process.exit.code", code);
    if (code !== 0) {
      span.setAttribute("error.type", `exit ${code}`);
      span.fail(`exit ${code}`);
    }
    return code;
  } catch (error) {
    const kind = (error as Error).name ?? "Error";
    span.setAttribute("error.type", kind);
    span.fail(kind);
    throw error;
  } finally {
    span.end();
  }
}
