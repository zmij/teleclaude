/**
 * Trace spans in OTLP/JSON, one `ExportTraceServiceRequest` per finished
 * span (the format the OpenTelemetry Collector's `otlpjsonfile` receiver
 * reads). Off by default: a disabled tracer hands out one shared no-op span,
 * so instrumented code pays a property read and nothing else.
 *
 * Parent links follow the async call chain (`AsyncLocalStorage`): a span
 * started while another one is current becomes its child, so an incoming
 * Telegram update's routing and delivery, or an IPC request's Telegram calls,
 * nest without being passed around. Long-lived work that leaves the call
 * chain (an admin action waiting for the owner's confirmation) passes its
 * span explicitly.
 *
 * Across processes (the switchboard giving a runner a model call, a runner asking its custodian)
 * the parent goes as W3C trace context (`traceparent`, `tracestate`): the callee's span is a child
 * of the caller's, in the same trace, written to the callee's own file
 * (docs/observability.md#traces).
 *
 * Per the OTLP JSON mapping: trace and span ids are lowercase hex (not
 * base64), times are decimal strings, `kind` and `status.code` are integers.
 * Attributes follow the logs' content rule: no message content; string values
 * pass the same token redaction.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { type Attributes, keyValues, type Scope } from "./otlp.js";

/** OTLP SpanKind. */
export const SPAN_KIND = { internal: 1, server: 2, client: 3, producer: 4, consumer: 5 } as const;
export type SpanKind = keyof typeof SPAN_KIND;

/** A span as another process knows it: from a `traceparent` (and `tracestate`). */
export interface SpanContext {
  traceId: string;
  spanId: string;
  traceState?: string | undefined;
}

/** W3C trace context as it goes on the wire: the fields' names are the HTTP headers'. */
export interface TraceContext {
  traceparent: string;
  tracestate?: string;
}

export interface SpanOptions {
  kind?: SpanKind;
  attributes?: Attributes;
  /**
   * An explicit parent: a span of this process, or another process's (from its trace context);
   * `null` starts a new trace; omitted: the current span, if any.
   */
  parent?: Span | SpanContext | null;
}

export interface Span {
  readonly traceId: string;
  readonly spanId: string;
  /** The `tracestate` it carries on (its remote parent's). */
  readonly traceState?: string | undefined;
  readonly recording: boolean;
  setAttribute(key: string, value: Attributes[string]): void;
  setAttributes(attributes: Attributes): void;
  /** Renames the span, once what it did is known (an HTTP server span's route). */
  updateName(name: string): void;
  /** Marks the span failed (status ERROR) with a short reason. */
  fail(message: string): void;
  end(): void;
}

/** A finished span, as written. */
export interface SpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceState?: string;
  name: string;
  kind: SpanKind;
  start: number;
  end: number;
  attributes: Attributes;
  error?: string;
}

const NOOP: Span = {
  traceId: "",
  spanId: "",
  recording: false,
  setAttribute() {},
  setAttributes() {},
  updateName() {},
  fail() {},
  end() {},
};

export interface TracerOptions {
  enabled: boolean;
  /** Receives each finished span. */
  sink?: (span: SpanRecord) => void;
  /** Applied to string attribute values (the logger's token redaction). */
  redact?: (text: string) => string;
  now?: () => number;
}

export class Tracer {
  readonly #options: TracerOptions;
  readonly #current = new AsyncLocalStorage<Span>();

  constructor(options: TracerOptions) {
    this.#options = options;
  }

  get enabled(): boolean {
    return this.#options.enabled;
  }

  /** The span current in this async call chain, if any. */
  get current(): Span | undefined {
    return this.#options.enabled ? this.#current.getStore() : undefined;
  }

  /** The current span's trace context, to pass on to another process; none when not tracing. */
  currentContext(): TraceContext | undefined {
    const span = this.current;
    return span === undefined ? undefined : traceContextOf(span);
  }

  start(name: string, options: SpanOptions = {}): Span {
    if (!this.#options.enabled) {
      return NOOP;
    }
    const parent = options.parent === undefined ? this.#current.getStore() : options.parent;
    // A span of this process counts while it records; another process's always does.
    const linked =
      parent === null || parent === undefined || ("recording" in parent && !parent.recording)
        ? undefined
        : parent;
    return new RecordingSpan(
      name,
      options.kind ?? "internal",
      linked?.traceId ?? randomBytes(16).toString("hex"),
      linked?.spanId,
      linked?.traceState,
      options.attributes ?? {},
      this.#options,
    );
  }

  /** Runs `fn` with `span` as the current span. */
  run<T>(span: Span, fn: () => T): T {
    return span.recording ? this.#current.run(span, fn) : fn();
  }

  /**
   * Runs `fn` with no current span: work that outlives the span it was started in (a session's
   * life after its start's span) is not its child.
   */
  outside<T>(fn: () => T): T {
    return this.#options.enabled ? this.#current.exit(fn) : fn();
  }

  /**
   * Runs `fn` inside a new span that ends when it settles, failed when it
   * throws. Disabled, it is a plain call.
   */
  async withSpan<T>(
    name: string,
    options: SpanOptions,
    fn: (span: Span) => Promise<T>,
  ): Promise<T> {
    if (!this.#options.enabled) {
      return fn(NOOP);
    }
    const span = this.start(name, options);
    try {
      return await this.#current.run(span, () => fn(span));
    } catch (error) {
      span.fail((error as Error).message ?? String(error));
      throw error;
    } finally {
      span.end();
    }
  }
}

class RecordingSpan implements Span {
  readonly recording = true;
  readonly spanId = randomBytes(8).toString("hex");
  readonly #attributes: Attributes;
  readonly #start: number;
  #error: string | undefined;
  #ended = false;

  constructor(
    public name: string,
    readonly kind: SpanKind,
    readonly traceId: string,
    readonly parentSpanId: string | undefined,
    readonly traceState: string | undefined,
    attributes: Attributes,
    readonly options: TracerOptions,
  ) {
    this.#attributes = { ...attributes };
    this.#start = (options.now ?? Date.now)();
  }

  setAttribute(key: string, value: Attributes[string]): void {
    this.#attributes[key] = value;
  }

  setAttributes(attributes: Attributes): void {
    Object.assign(this.#attributes, attributes);
  }

  updateName(name: string): void {
    this.name = name;
  }

  fail(message: string): void {
    this.#error = message.slice(0, 300);
  }

  end(): void {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    const redact = this.options.redact ?? ((text: string) => text);
    const attributes: Attributes = {};
    for (const [key, value] of Object.entries(this.#attributes)) {
      if (value !== undefined) {
        attributes[key] = typeof value === "string" ? redact(value) : value;
      }
    }
    try {
      this.options.sink?.({
        traceId: this.traceId,
        spanId: this.spanId,
        ...(this.parentSpanId !== undefined && { parentSpanId: this.parentSpanId }),
        ...(this.traceState !== undefined && { traceState: this.traceState }),
        name: this.name,
        kind: this.kind,
        start: this.#start,
        end: (this.options.now ?? Date.now)(),
        attributes,
        ...(this.#error !== undefined && { error: redact(this.#error) }),
      });
    } catch {
      // A broken sink must never break the traced work.
    }
  }
}

function nanos(ms: number): string {
  return `${BigInt(Math.round(ms)) * 1_000_000n}`;
}

/** One OTLP/JSON `ExportTraceServiceRequest` holding a single span. */
export function encodeSpanLine(span: SpanRecord, resource: Attributes, scope: Scope): string {
  return JSON.stringify({
    resourceSpans: [
      {
        resource: { attributes: keyValues(resource) },
        scopeSpans: [
          {
            scope: {
              name: scope.name,
              ...(scope.version !== undefined && { version: scope.version }),
            },
            spans: [
              {
                traceId: span.traceId,
                spanId: span.spanId,
                ...(span.parentSpanId !== undefined && { parentSpanId: span.parentSpanId }),
                ...(span.traceState !== undefined && { traceState: span.traceState }),
                name: span.name,
                kind: SPAN_KIND[span.kind],
                startTimeUnixNano: nanos(span.start),
                endTimeUnixNano: nanos(span.end),
                attributes: keyValues(span.attributes),
                // STATUS_CODE_UNSET = 0, OK = 1, ERROR = 2.
                status: span.error === undefined ? { code: 0 } : { code: 2, message: span.error },
              },
            ],
          },
        ],
      },
    ],
  });
}

/** `traceparent`: version 00, a trace id, the parent's span id, flags (W3C Trace Context). */
const TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
/** `tracestate`: list members of printable ASCII, within the specification's 512 characters. */
const TRACESTATE = /^[\x20-\x7e]{1,512}$/;

/** A recording span's trace context (sampled: it is written); none for a span that isn't. */
export function traceContextOf(span: Span): TraceContext | undefined {
  if (!span.recording) {
    return undefined;
  }
  return {
    traceparent: `00-${span.traceId}-${span.spanId}-01`,
    ...(span.traceState !== undefined && { tracestate: span.traceState }),
  };
}

/**
 * Another process's span from its trace context off the wire; undefined when there is none or it
 * is not one (all-zero ids, version ff, a later version's that doesn't parse as 00's). A bad
 * `tracestate` is left out, as the specification has it.
 */
export function parseTraceContext(
  traceparent: unknown,
  tracestate?: unknown,
): SpanContext | undefined {
  if (typeof traceparent !== "string") {
    return undefined;
  }
  // A later version may add fields after these: its first four parse as 00's.
  const head =
    traceparent.length > 55 && traceparent[55] === "-" ? traceparent.slice(0, 55) : traceparent;
  const match = TRACEPARENT.exec(head);
  if (match === null) {
    return undefined;
  }
  const [, version, traceId, spanId] = match as unknown as [string, string, string, string];
  if (
    version === "ff" ||
    (version === "00" && head !== traceparent) ||
    /^0+$/.test(traceId) ||
    /^0+$/.test(spanId)
  ) {
    return undefined;
  }
  const state =
    typeof tracestate === "string" && TRACESTATE.test(tracestate) ? tracestate : undefined;
  return { traceId, spanId, ...(state !== undefined && { traceState: state }) };
}

/**
 * The trace context fields of a request or event off the wire, as they are kept: valid ones only
 * (a bad one is dropped, never the request: tracing is no reason to refuse work).
 */
export function traceContextFields(record: Record<string, unknown>): Partial<TraceContext> {
  const parsed = parseTraceContext(record.traceparent, record.tracestate);
  if (parsed === undefined) {
    return {};
  }
  return {
    traceparent: record.traceparent as string,
    ...(parsed.traceState !== undefined && { tracestate: parsed.traceState }),
  };
}
