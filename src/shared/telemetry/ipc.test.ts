import { describe, expect, it } from "vitest";
import { type Reply, SwitchboardError } from "../client.js";
import type { RequestBody, SessionEvent } from "../protocol.js";
import { tracedConnection, tracedRequest } from "./ipc.js";
import { type SpanRecord, type TraceContext, Tracer } from "./traces.js";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const PARENT = "00f067aa0ba902b7";

function tracing(enabled = true) {
  const spans: SpanRecord[] = [];
  return { spans, tracer: new Tracer({ enabled, sink: (span) => spans.push(span) }) };
}

describe("tracedRequest", () => {
  it("sends a request in a client span, passing its trace context on", async () => {
    const { spans, tracer } = tracing();
    const sent: RequestBody[] = [];
    await tracer.withSpan("call", {}, () =>
      tracedRequest(
        tracer,
        async (body) => {
          sent.push(body);
          return {} as Reply;
        },
        { type: "fetch", sessionId: "s1", transfer: "t1", offset: 0 },
        { "teleclaude.model_call": "mc-1" },
      ),
    );
    const [request, call] = spans;
    expect(request).toMatchObject({
      name: "ipc fetch",
      kind: "client",
      traceId: call?.traceId,
      parentSpanId: call?.spanId,
      attributes: {
        "ipc.request.type": "fetch",
        "teleclaude.model_call": "mc-1",
        "teleclaude.outcome": "ok",
      },
    });
    expect(sent[0]?.traceparent).toBe(`00-${request?.traceId}-${request?.spanId}-01`);
  });

  it("fails it with a refusal's code, or no-answer, never the message", async () => {
    const { spans, tracer } = tracing();
    await expect(
      tracedRequest(
        tracer,
        async () => {
          throw new SwitchboardError("not-registered", "secret words");
        },
        { type: "status", sessionId: "s1" },
      ),
    ).rejects.toThrow("secret words");
    await expect(
      tracedRequest(
        tracer,
        async () => {
          throw new Error("closed");
        },
        { type: "status", sessionId: "s1" },
      ),
    ).rejects.toThrow("closed");
    expect(spans.map((span) => [span.error, span.attributes["error.type"]])).toEqual([
      ["not-registered", "not-registered"],
      ["no-answer", "no-answer"],
    ]);
    expect(JSON.stringify(spans)).not.toContain("secret words");
  });

  it("leaves a request that carries its caller's context, and is plain when not tracing", async () => {
    const { spans, tracer } = tracing();
    const sent: RequestBody[] = [];
    const send = async (body: RequestBody) => {
      sent.push(body);
      return {} as Reply;
    };
    const traceparent = `00-${TRACE_ID}-${PARENT}-01`;
    await tracedRequest(tracer, send, { type: "status", sessionId: "s1", traceparent });
    const off = tracing(false);
    await tracedRequest(off.tracer, send, { type: "status", sessionId: "s1" });
    expect(spans).toEqual([]);
    expect(off.spans).toEqual([]);
    expect(sent).toEqual([
      { type: "status", sessionId: "s1", traceparent },
      { type: "status", sessionId: "s1" },
    ]);
  });
});

describe("tracedConnection", () => {
  function fakeConnection() {
    let listener: ((event: SessionEvent, trace?: TraceContext) => void) | undefined;
    const sent: RequestBody[] = [];
    return {
      sent,
      push: (event: SessionEvent, trace?: TraceContext) => listener?.(event, trace),
      connection: {
        request: async (body: RequestBody) => {
          sent.push(body);
          return {} as Reply;
        },
        onEvent: (each: (event: SessionEvent, trace?: TraceContext) => void) => {
          listener = each;
        },
        onClose: () => {},
        close: () => {},
      },
    };
  }

  it("handles each event in a consumer span, the child of the switchboard's, its work inside", async () => {
    const { spans, tracer } = tracing();
    const fake = fakeConnection();
    const traced = tracedConnection(() => tracer, fake.connection, {
      ownSpans: new Set(["model-call"]),
    });
    const handled: string[] = [];
    traced.onEvent((event) => {
      handled.push(event.type);
      // What the handler starts is the event's span's child.
      void traced.request({ type: "status", sessionId: "s1" });
    });
    fake.push({ type: "draft-stopped", draftId: 1 } as SessionEvent, {
      traceparent: `00-${TRACE_ID}-${PARENT}-01`,
    });
    await new Promise((resolve) => setImmediate(resolve));
    const consumer = spans.find((span) => span.name === "event draft-stopped");
    expect(consumer).toMatchObject({
      kind: "consumer",
      traceId: TRACE_ID,
      parentSpanId: PARENT,
      attributes: { "teleclaude.event.type": "draft-stopped" },
    });
    expect(spans.find((span) => span.name === "ipc status")).toMatchObject({
      traceId: TRACE_ID,
      parentSpanId: consumer?.spanId,
    });
    // An event whose handler writes its own span: none here.
    fake.push({ type: "model-call" } as SessionEvent);
    expect(handled).toEqual(["draft-stopped", "model-call"]);
    expect(spans.filter((span) => span.name === "event model-call")).toEqual([]);
  });

  it("passes events and requests through untouched when not tracing", async () => {
    const { spans, tracer } = tracing(false);
    const fake = fakeConnection();
    const traced = tracedConnection(() => tracer, fake.connection);
    const got: (TraceContext | undefined)[] = [];
    traced.onEvent((_event, trace) => got.push(trace));
    const trace = { traceparent: `00-${TRACE_ID}-${PARENT}-01` };
    fake.push({ type: "draft-stopped", draftId: 1 } as SessionEvent, trace);
    await traced.request({ type: "status", sessionId: "s1" });
    expect(got).toEqual([trace]);
    expect(fake.sent).toEqual([{ type: "status", sessionId: "s1" }]);
    expect(spans).toEqual([]);
  });
});
