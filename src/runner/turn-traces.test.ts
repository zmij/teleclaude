import { describe, expect, it } from "vitest";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import type { HarnessSession } from "./harness/events.js";
import { TurnTraces, tracedSession } from "./turn-traces.js";

function tracing() {
  const spans: SpanRecord[] = [];
  return { spans, tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }) };
}

function fakeSession() {
  const sent: string[] = [];
  const session: HarnessSession = {
    send: (text) => sent.push(text),
    interrupt: () => {},
    answer: () => {},
    listCommands: () => {},
    setModel: () => {},
  };
  return { session, sent };
}

describe("a traced harness session", () => {
  it("keeps every part of the session it wraps, the tool gate's answer included", () => {
    const { tracer } = tracing();
    const turns = new TurnTraces(tracer, { harness: "claude", session: "helper" });
    const passed: string[] = [];
    const inner: HarnessSession = {
      ...fakeSession().session,
      recap: () => {},
      gatesTools: true,
      pass: (id) => passed.push(id),
    };
    const session = tracedSession(inner, turns);
    // A part left out would be lost without an error (the gate's answer: every tool call hung).
    expect(Object.keys(session).sort()).toEqual(Object.keys(inner).sort());
    expect(session.gatesTools).toBe(true);
    session.pass?.("gate-1");
    expect(passed).toEqual(["gate-1"]);
  });
});

describe("a harness session's turn spans", () => {
  it("writes a turn as an agent invocation, the child of the span its input was written in", async () => {
    const { spans, tracer } = tracing();
    const turns = new TurnTraces(tracer, {
      harness: "claude",
      session: "helper",
      plan: "work",
    });
    const fake = fakeSession();
    const session = tracedSession(fake.session, turns);
    // The owner's message, delivered in the consumer span of the switchboard's event.
    let delivery: { traceId: string; spanId: string } | undefined;
    await tracer.withSpan("event message", { kind: "consumer" }, async (span) => {
      delivery = span;
      session.send("hello, write the tests");
    });
    expect(fake.sent).toEqual(["hello, write the tests"]);
    turns.observe({ type: "init", model: "claude-sonnet-4-5" });
    turns.observe({
      type: "tool",
      call: { id: "t1", name: "Bash", title: "▶️ pnpm test", pace: "slow", background: false },
    });
    turns.observe({
      type: "tool",
      call: { id: "t2", name: "Read", title: "📖 a.ts", pace: "quick", background: false },
    });
    turns.observe({ type: "results", ids: ["t1"] });
    turns.observe({ type: "text", text: "all green" });
    turns.observe({ type: "turn-end", end: { outcome: "ok", answered: true, text: "all green" } });
    const turn = spans.find((span) => span.name === "invoke_agent helper");
    expect(turn).toMatchObject({
      kind: "client",
      traceId: delivery?.traceId,
      parentSpanId: delivery?.spanId,
      attributes: {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": "helper",
        "gen_ai.provider.name": "anthropic",
        "gen_ai.request.model": "claude-sonnet-4-5",
        "teleclaude.harness": "claude",
        "teleclaude.plan": "work",
        "teleclaude.outcome": "ok",
        "teleclaude.answered": true,
        "teleclaude.tool_calls": 2,
      },
    });
    expect(
      spans
        .filter((span) => span.name.startsWith("execute_tool"))
        .map((span) => [span.name, span.parentSpanId, span.error, span.attributes]),
    ).toEqual([
      [
        "execute_tool Bash",
        turn?.spanId,
        undefined,
        {
          "gen_ai.operation.name": "execute_tool",
          "gen_ai.tool.name": "Bash",
          "gen_ai.tool.call.id": "t1",
          "teleclaude.outcome": "done",
        },
      ],
      [
        "execute_tool Read",
        turn?.spanId,
        "ended",
        {
          "gen_ai.operation.name": "execute_tool",
          "gen_ai.tool.name": "Read",
          "gen_ai.tool.call.id": "t2",
          "teleclaude.outcome": "ended",
          "error.type": "ended",
        },
      ],
    ]);
    // Never the input, the answer or a tool's line.
    expect(JSON.stringify(spans)).not.toMatch(/hello|all green|pnpm test|a\.ts/);
  });

  it("starts a trace for a turn it didn't start, fails a failed one, and ends one at exit", () => {
    const { spans, tracer } = tracing();
    const turns = new TurnTraces(tracer, { harness: "codex", provider: "codex" });
    turns.observe({ type: "api-error", kind: "rate_limit", info: {} });
    turns.observe({
      type: "turn-end",
      end: { outcome: "failed", reason: "rate_limit", answered: false },
    });
    turns.observe({ type: "delta", text: "half" });
    turns.exited();
    expect(spans.map((span) => [span.name, span.parentSpanId, span.error])).toEqual([
      ["invoke_agent", undefined, "rate_limit"],
      ["invoke_agent", undefined, "exited"],
    ]);
    expect(spans[0]?.attributes).toMatchObject({
      "gen_ai.provider.name": "openai",
      "teleclaude.api_error": "rate_limit",
      "teleclaude.outcome": "failed",
      "error.type": "rate_limit",
    });
    expect(spans[1]?.attributes).toMatchObject({ "teleclaude.outcome": "exited" });
  });

  it("writes nothing while tracing is off", () => {
    const tracer = new Tracer({ enabled: false });
    const turns = new TurnTraces(tracer, { harness: "claude" });
    turns.observe({ type: "init" });
    turns.observe({ type: "turn-end", end: { outcome: "ok", answered: true } });
    turns.exited();
    expect(tracer.current).toBeUndefined();
  });
});
