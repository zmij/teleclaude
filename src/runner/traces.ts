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
import type { TelemetryConfig } from "../shared/config.js";
import {
  fileTracer,
  resourceAttributes,
  runnerTracesFilePath,
  tracingSection,
} from "../shared/telemetry/files.js";
import { parseTraceContext, type Tracer } from "../shared/telemetry/traces.js";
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
