import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyApiError,
  SwitchboardTelemetry,
  triggerMetricAttributes,
  triggerSpanAttributes,
} from "../../switchboard/telemetry.js";
import { encodeMetricsLine, MetricsRegistry, renderPrometheus } from "./metrics.js";
import { encodeSpanLine, type SpanRecord, Tracer } from "./traces.js";

describe("MetricsRegistry", () => {
  it("keeps one series per attribute set, whatever the key order", () => {
    const registry = new MetricsRegistry();
    const counter = registry.counter({ name: "c", description: "a counter" });
    counter.add(1, { method: "send", outcome: "ok" });
    counter.add(2, { outcome: "ok", method: "send" });
    counter.add(1, { method: "send", outcome: "server" });
    counter.add(-5, { method: "send", outcome: "ok" }); // monotonic: ignored
    expect(registry.collect()[0]?.points).toEqual([
      { attributes: { method: "send", outcome: "ok" }, value: 3 },
      { attributes: { method: "send", outcome: "server" }, value: 1 },
    ]);
  });

  it("buckets histogram values by OTLP's upper-inclusive bounds, with an overflow bucket", () => {
    const registry = new MetricsRegistry();
    const histogram = registry.histogram({ name: "h", description: "d", unit: "s" }, [1, 5, 10]);
    for (const value of [0.5, 1, 3, 5, 10, 11, 100]) {
      histogram.record(value);
    }
    expect(registry.collect()[0]).toMatchObject({
      bounds: [1, 5, 10],
      points: [
        { histogram: { count: 7, sum: 130.5, bucketCounts: [2, 2, 1, 2], min: 0.5, max: 100 } },
      ],
    });
  });

  it("reads gauges at collection time and leaves out empty metrics", () => {
    const registry = new MetricsRegistry();
    let current = 3;
    registry.gauge({ name: "g", description: "d" }, () => current);
    registry.gauge({ name: "empty", description: "d" }, () => undefined);
    registry.counter({ name: "unused", description: "d" });
    current = 7;
    expect(registry.collect().map((m) => [m.name, m.points[0]?.value])).toEqual([["g", 7]]);
  });

  it("refuses a metric name defined twice", () => {
    const registry = new MetricsRegistry();
    registry.counter({ name: "x", description: "d" });
    expect(() => registry.counter({ name: "x", description: "d" })).toThrow(/twice/);
  });
});

describe("encodeMetricsLine", () => {
  it("writes an OTLP/JSON ExportMetricsServiceRequest with cumulative sums, gauges and histograms", () => {
    const registry = new MetricsRegistry();
    registry
      .counter({ name: "requests", description: "calls", unit: "{request}" })
      .add(2, { method: "send" });
    registry.upDown({ name: "open", description: "open things" }).add(1);
    registry.gauge({ name: "temp", description: "t" }, () => 1.5);
    registry.histogram({ name: "lat", description: "l", unit: "s" }, [1]).record(0.25);
    const line = encodeMetricsLine(
      registry.collect(),
      { "service.name": "teleclaude-switchboard" },
      { name: "teleclaude.switchboard", version: "1.0" },
      1_000,
      2_000,
    );
    expect(line).not.toContain("\n");
    const request = JSON.parse(line);
    const scope = request.resourceMetrics[0].scopeMetrics[0];
    expect(request.resourceMetrics[0].resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "teleclaude-switchboard" } },
    ]);
    expect(scope.scope).toEqual({ name: "teleclaude.switchboard", version: "1.0" });
    const [requests, open, temp, lat] = scope.metrics;
    expect(requests).toEqual({
      name: "requests",
      description: "calls",
      unit: "{request}",
      sum: {
        aggregationTemporality: 2,
        isMonotonic: true,
        dataPoints: [
          {
            attributes: [{ key: "method", value: { stringValue: "send" } }],
            startTimeUnixNano: "1000000000",
            timeUnixNano: "2000000000",
            asInt: "2",
          },
        ],
      },
    });
    expect(open.sum.isMonotonic).toBe(false);
    expect(temp.gauge.dataPoints[0]).toEqual({
      attributes: [],
      timeUnixNano: "2000000000",
      asDouble: 1.5,
    });
    expect(lat.histogram).toEqual({
      aggregationTemporality: 2,
      dataPoints: [
        {
          attributes: [],
          startTimeUnixNano: "1000000000",
          timeUnixNano: "2000000000",
          count: "1",
          sum: 0.25,
          bucketCounts: ["1", "0"],
          explicitBounds: [1],
          min: 0.25,
          max: 0.25,
        },
      ],
    });
  });
});

describe("renderPrometheus", () => {
  it("renders counters, gauges and cumulative histogram buckets", () => {
    const registry = new MetricsRegistry();
    registry
      .counter({ name: "teleclaude.ipc.requests", description: "r" })
      .add(3, { type: "send" });
    registry.gauge({ name: "teleclaude.polling.active", description: "p" }, () => 1);
    registry.histogram({ name: "lat", description: "l" }, [1, 2]).record(1.5);
    const text = renderPrometheus(registry.collect());
    expect(text).toContain("# TYPE teleclaude_ipc_requests_total counter");
    expect(text).toContain('teleclaude_ipc_requests_total{type="send"} 3');
    expect(text).toContain("teleclaude_polling_active 1");
    expect(text).toContain('lat_bucket{le="1"} 0');
    expect(text).toContain('lat_bucket{le="2"} 1');
    expect(text).toContain('lat_bucket{le="+Inf"} 1');
    expect(text).toContain("lat_count 1");
  });
});

describe("SwitchboardTelemetry", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("classifies Bot API errors into bounded outcomes", () => {
    expect([400, 401, 403, 404, 409, 429, 502, 418, undefined].map(classifyApiError)).toEqual([
      "bad_request",
      "forbidden",
      "forbidden",
      "not_found",
      "conflict",
      "rate_limited",
      "server",
      "error",
      "error",
    ]);
  });

  it("counts calls, rate limits and their retry_after; getUpdates has no duration", () => {
    const telemetry = new SwitchboardTelemetry();
    telemetry.apiCall("sendMessage", "ok", 0.2);
    telemetry.apiCall("sendMessage", "rate_limited", 0.1, 7);
    telemetry.apiCall("getUpdates", "ok", 30);
    const byName = new Map(telemetry.snapshot().map((m) => [m.name, m]));
    expect(byName.get("teleclaude.telegram.rate_limited")?.points[0]?.value).toBe(1);
    expect(byName.get("teleclaude.telegram.retry_after")?.points[0]?.value).toBe(7);
    expect(byName.get("teleclaude.telegram.request.duration")?.points[0]?.histogram?.count).toBe(2);
    expect(byName.get("teleclaude.telegram.requests")?.points).toHaveLength(3);
    telemetry.close();
  });

  it("appends a snapshot every interval and a last one when it stops", () => {
    vi.useFakeTimers();
    const telemetry = new SwitchboardTelemetry();
    const lines: string[] = [];
    telemetry.routed("forward");
    telemetry.startWriting((line) => lines.push(line), {}, { name: "t" }, 30_000);
    vi.advanceTimersByTime(61_000);
    expect(lines).toHaveLength(2);
    telemetry.stopWriting();
    expect(lines).toHaveLength(3);
    const metrics = JSON.parse(lines[0] as string).resourceMetrics[0].scopeMetrics[0].metrics;
    expect(metrics.map((m: { name: string }) => m.name)).toContain("teleclaude.messages.routed");
    telemetry.close();
  });
});

describe("trigger attributes", () => {
  const creator = { kind: "creator", user: 7, chatId: -100, threadId: 4 } as const;

  it("keep the metrics bounded: the kind, a bounded name, people's ids only when allowed", () => {
    expect(triggerMetricAttributes(creator, false)).toEqual({ "teleclaude.trigger": "creator" });
    expect(triggerMetricAttributes(creator, true)).toEqual({
      "teleclaude.trigger": "creator",
      "teleclaude.trigger.user": "7",
    });
    expect(triggerMetricAttributes({ kind: "watch", id: "github:o/r" }, false)).toEqual({
      "teleclaude.trigger": "watch",
      "teleclaude.trigger.name": "github:o/r",
    });
    // A timer's id, a multicast's target and a peer bot's id grow without bound.
    expect(triggerMetricAttributes({ kind: "timer", id: "tm-0a" }, true)).toEqual({
      "teleclaude.trigger": "timer",
    });
    expect(triggerMetricAttributes({ kind: "peer-bot", id: "99" }, true)).toEqual({
      "teleclaude.trigger": "peer-bot",
    });
  });

  it("put ids on spans, and people, chats and topics only when allowed", () => {
    expect(triggerSpanAttributes(creator, false)).toEqual({ "teleclaude.trigger": "creator" });
    expect(triggerSpanAttributes(creator, true)).toEqual({
      "teleclaude.trigger": "creator",
      "teleclaude.trigger.user": "7",
      "teleclaude.trigger.chat_id": -100,
      "teleclaude.trigger.thread_id": 4,
    });
    expect(triggerSpanAttributes({ kind: "timer", id: "tm-0a" }, false)).toEqual({
      "teleclaude.trigger": "timer",
      "teleclaude.trigger.id": "tm-0a",
    });
    expect(triggerSpanAttributes({ kind: "peer-bot", id: "99" }, false)).toEqual({
      "teleclaude.trigger": "peer-bot",
    });
  });
});

describe("Tracer", () => {
  it("hands out a no-op span and writes nothing when disabled", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: false, sink: (span) => spans.push(span) });
    const span = tracer.start("x");
    expect(span.recording).toBe(false);
    expect(await tracer.withSpan("y", {}, async () => 42)).toBe(42);
    span.end();
    expect(spans).toEqual([]);
  });

  it("nests spans along the async call chain and starts new traces on request", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    await tracer.withSpan("update", { kind: "consumer", parent: null }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      await tracer.withSpan("telegram sendMessage", { kind: "client" }, async () => {});
      await tracer.withSpan("other trace", { parent: null }, async () => {});
    });
    const [send, other, update] = spans;
    expect(update?.parentSpanId).toBeUndefined();
    expect(send?.traceId).toBe(update?.traceId);
    expect(send?.parentSpanId).toBe(update?.spanId);
    expect(other?.traceId).not.toBe(update?.traceId);
    expect(update?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(update?.spanId).toMatch(/^[0-9a-f]{16}$/);
  });

  it("marks failures, redacts string attributes and errors", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({
      enabled: true,
      sink: (span) => spans.push(span),
      redact: (text) => text.replace(/123456:[A-Za-z0-9_-]{30,}/g, "[token]"),
    });
    const token = `123456:${"A".repeat(35)}`;
    await expect(
      tracer.withSpan("call", { attributes: { url: `https://x/bot${token}/send` } }, async () => {
        throw new Error(`refused for ${token}`);
      }),
    ).rejects.toThrow();
    expect(JSON.stringify(spans)).not.toContain(token);
    expect(spans[0]?.error).toBe("refused for [token]");
  });

  it("encodes a span as an OTLP/JSON ExportTraceServiceRequest", () => {
    const line = encodeSpanLine(
      {
        traceId: "a".repeat(32),
        spanId: "b".repeat(16),
        parentSpanId: "c".repeat(16),
        name: "ipc send",
        kind: "server",
        start: 1_000,
        end: 1_500,
        attributes: { "ipc.request.type": "send" },
        error: "not-attached",
      },
      { "service.name": "s" },
      { name: "teleclaude.switchboard" },
    );
    const span = JSON.parse(line).resourceSpans[0].scopeSpans[0].spans[0];
    expect(span).toEqual({
      traceId: "a".repeat(32),
      spanId: "b".repeat(16),
      parentSpanId: "c".repeat(16),
      name: "ipc send",
      kind: 2,
      startTimeUnixNano: "1000000000",
      endTimeUnixNano: "1500000000",
      attributes: [{ key: "ipc.request.type", value: { stringValue: "send" } }],
      status: { code: 2, message: "not-attached" },
    });
  });
});
