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

export interface SpanOptions {
  kind?: SpanKind;
  attributes?: Attributes;
  /** An explicit parent; `null` starts a new trace; omitted: the current span, if any. */
  parent?: Span | null;
}

export interface Span {
  readonly traceId: string;
  readonly spanId: string;
  readonly recording: boolean;
  setAttribute(key: string, value: Attributes[string]): void;
  setAttributes(attributes: Attributes): void;
  /** Marks the span failed (status ERROR) with a short reason. */
  fail(message: string): void;
  end(): void;
}

/** A finished span, as written. */
export interface SpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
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

  start(name: string, options: SpanOptions = {}): Span {
    if (!this.#options.enabled) {
      return NOOP;
    }
    const parent = options.parent === undefined ? this.#current.getStore() : options.parent;
    const recordingParent = parent !== null && parent?.recording === true ? parent : undefined;
    return new RecordingSpan(
      name,
      options.kind ?? "internal",
      recordingParent?.traceId ?? randomBytes(16).toString("hex"),
      recordingParent?.spanId,
      options.attributes ?? {},
      this.#options,
    );
  }

  /** Runs `fn` with `span` as the current span. */
  run<T>(span: Span, fn: () => T): T {
    return span.recording ? this.#current.run(span, fn) : fn();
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
    readonly name: string,
    readonly kind: SpanKind,
    readonly traceId: string,
    readonly parentSpanId: string | undefined,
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
