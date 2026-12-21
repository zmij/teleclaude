/**
 * The switchboard's IPC as another process traces it (docs/observability.md#traces): a runner's
 * requests in client spans (`ipc <type>`), each passing its span's trace context with the request
 * so the switchboard's server span of it is its child; and the events the switchboard pushes in
 * consumer spans (`event <type>`), the children of the switchboard's span they were written in, so
 * the work they start is in the same trace.
 *
 * Only the request's or event's type, and a refusal's code, go on the spans: never their contents.
 */
import { type Reply, SwitchboardError } from "../client.js";
import type { RequestBody, SessionEvent } from "../protocol.js";
import { parseTraceContext, type TraceContext, type Tracer, traceContextOf } from "./traces.js";

/** What a request's span is named: as the switchboard names its server span of it. */
export function requestSpanName(type: string): string {
  return `ipc ${type}`;
}

/**
 * Sends a request in a client span of its own (`ipc <type>`), the child of the current span, with
 * its trace context; a refusal fails it with its code (`error.type`), a request that got no answer
 * with `no-answer`. A request that carries a trace context already (its caller's own client span
 * of it) goes as it is. Not tracing: a plain request.
 */
export async function tracedRequest(
  tracer: Tracer,
  send: (body: RequestBody) => Promise<Reply>,
  body: RequestBody,
  attributes: Record<string, string | number | boolean | undefined> = {},
): Promise<Reply> {
  if (!tracer.enabled || body.traceparent !== undefined) {
    return send(body);
  }
  const span = tracer.start(requestSpanName(body.type), {
    kind: "client",
    attributes: { "ipc.request.type": body.type, ...attributes },
  });
  try {
    const reply = await tracer.run(span, () => send({ ...body, ...traceContextOf(span) }));
    span.setAttribute("teleclaude.outcome", "ok");
    return reply;
  } catch (error) {
    const kind = error instanceof SwitchboardError ? error.code : "no-answer";
    span.setAttributes({ "teleclaude.outcome": kind, "error.type": kind });
    span.fail(kind);
    throw error;
  } finally {
    span.end();
  }
}

/** A connection to a switchboard, as a runner holds one. */
export interface TraceableConnection {
  request(body: RequestBody): Promise<Reply>;
  onEvent?(listener: (event: SessionEvent, trace?: TraceContext) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

/** A traced connection: what {@link tracedConnection} gives. */
export interface TracedConnection {
  request(body: RequestBody): Promise<Reply>;
  onEvent(listener: (event: SessionEvent, trace?: TraceContext) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

export interface TracedConnectionOptions {
  /**
   * The events whose handlers write a span of their own from the trace context they carry (a
   * model call's, a spawn's): no consumer span for them.
   */
  ownSpans?: ReadonlySet<string>;
}

/**
 * A connection whose requests go in client spans ({@link tracedRequest}) and whose events are
 * handled in consumer spans (`event <type>`), the children of the switchboard's span they came
 * with (a trace of their own without one): what their handlers start, they start in that span.
 * The tracer is asked at each request and event (a runner makes its own once its bots are known).
 */
export function tracedConnection(
  tracer: () => Tracer,
  connection: TraceableConnection,
  options: TracedConnectionOptions = {},
): TracedConnection {
  return {
    request: (body) => tracedRequest(tracer(), (traced) => connection.request(traced), body),
    onEvent: (listener) => {
      connection.onEvent?.((event, trace) => {
        const traces = tracer();
        if (!traces.enabled || options.ownSpans?.has(event.type) === true) {
          listener(event, trace);
          return;
        }
        const span = traces.start(`event ${event.type}`, {
          kind: "consumer",
          parent: parseTraceContext(trace?.traceparent, trace?.tracestate) ?? null,
          attributes: { "teleclaude.event.type": event.type },
        });
        try {
          traces.run(span, () => listener(event, trace));
        } catch (error) {
          // Its kind only: a handler's error may quote the event.
          const kind = (error as Error).name ?? "Error";
          span.setAttribute("error.type", kind);
          span.fail(kind);
          throw error;
        } finally {
          span.end();
        }
      });
    },
    onClose: (listener) => connection.onClose(listener),
    close: () => connection.close(),
  };
}
