import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Reply } from "../shared/client.js";
import { DEFAULT_TELEMETRY } from "../shared/config.js";
import type { RequestBody, SessionEvent } from "../shared/protocol.js";
import type { TraceContext } from "../shared/telemetry/traces.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { type BridgeOutput, runBridge } from "./bridge.js";
import { BudgetPoller } from "./budget.js";
import { bridgeTracer, budgetTracing, tracedBridgeConnection, tracedClaudeRun } from "./traces.js";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const PARENT = `00-${TRACE_ID}-00f067aa0ba902b7-01`;

function tracing() {
  const spans: SpanRecord[] = [];
  return { spans, tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }) };
}

describe("a bridge's traces file", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  const options = (folder: string, traces: boolean) => ({
    telemetry: { ...DEFAULT_TELEMETRY, dir: folder, traces },
    bot: "mybot",
    session: "0a1b2c3d-4e5f",
    version: "1.2.3",
    warn: () => {},
    env: {},
    host: "box",
    user: "me",
    pid: 42,
  });

  it("is the bot's and the session's, with their names in the resource", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-bridge-traces-"));
    bridgeTracer(options(dir, true)).start("ipc register").end();
    expect(await readdir(dir)).toEqual(["bridge-mybot-0a1b2c3d-4e5f.traces.jsonl"]);
    const line = JSON.parse(
      await readFile(path.join(dir, "bridge-mybot-0a1b2c3d-4e5f.traces.jsonl"), "utf8"),
    );
    const resource = Object.fromEntries(
      line.resourceSpans[0].resource.attributes.map(
        (each: { key: string; value: Record<string, unknown> }) => [
          each.key,
          Object.values(each.value)[0],
        ],
      ),
    );
    expect(resource).toMatchObject({
      "service.name": "teleclaude-bridge",
      "teleclaude.bot": "mybot",
      "teleclaude.session": "0a1b2c3d-4e5f",
    });
  });

  it("is not made while the bot writes no traces", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-bridge-traces-"));
    const tracer = bridgeTracer(options(dir, false));
    expect(tracer.enabled).toBe(false);
    tracer.start("ipc register").end();
    expect(await readdir(dir)).toEqual([]);
  });
});

/** A switchboard connection that answers every request and pushes an event on register. */
function fakeConnection(sent: RequestBody[]) {
  let onEvent: ((event: SessionEvent, trace?: TraceContext) => void) | undefined;
  const closers: (() => void)[] = [];
  return {
    request: async (body: RequestBody): Promise<Reply> => {
      sent.push(body);
      if (body.type === "register") {
        setTimeout(() => {
          onEvent?.({ type: "attached", bot: "mybot" } as unknown as SessionEvent, {
            traceparent: PARENT,
          });
        }, 0);
      }
      return {};
    },
    onEvent: (listener: (event: SessionEvent, trace?: TraceContext) => void) => {
      onEvent = listener;
    },
    onClose: (listener: () => void) => {
      closers.push(listener);
    },
    close: () => {
      for (const closer of closers) {
        closer();
      }
    },
  };
}

describe("a bridge's connection", () => {
  it("sends its requests in client spans and passes events on in consumer spans", async () => {
    const { spans, tracer } = tracing();
    const sent: RequestBody[] = [];
    const outputs: BridgeOutput[] = [];
    const controller = new AbortController();
    await runBridge({
      bot: "mybot",
      sessionId: "s1",
      label: "s1",
      connect: async () => tracedBridgeConnection(() => tracer, fakeConnection(sent)),
      emit: (output) => {
        outputs.push(output);
        if (output.type === "event") {
          controller.abort();
        }
      },
      signal: controller.signal,
    });
    expect(outputs.map((output) => output.type)).toEqual(["ready", "event"]);
    expect(spans.map((span) => [span.name, span.kind, span.attributes])).toEqual([
      ["ipc register", "client", { "ipc.request.type": "register", "teleclaude.outcome": "ok" }],
      ["event attached", "consumer", { "teleclaude.event.type": "attached" }],
    ]);
    expect(sent[0]?.traceparent).toBe(`00-${spans[0]?.traceId}-${spans[0]?.spanId}-01`);
    expect(spans[1]?.traceId).toBe(TRACE_ID);
    expect(spans[1]?.parentSpanId).toBe("00f067aa0ba902b7");
  });
});

describe("a bridge's budget poll", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("runs claude /usage in a client span, its failure's code and never its output", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-bridge-budget-"));
    const { spans, tracer } = tracing();
    let fail = false;
    const poller = new BudgetPoller({
      source: "claude",
      dir,
      everyMs: 1,
      log: () => {},
      runClaude: tracedClaudeRun(tracer, async () => {
        if (fail) {
          throw Object.assign(new Error("claude /usage: sk-ant-secret"), { code: 1 });
        }
        return '{"type":"result","result":"Current session: 12% used"}\n';
      }),
      clock: () => (fail ? 10_000 : 0),
    });
    await poller.read();
    fail = true;
    await poller.read();
    expect(spans.map((span) => [span.name, span.kind, span.error, span.attributes])).toEqual([
      [
        "claude /usage",
        "client",
        undefined,
        {
          "process.executable.name": "claude",
          "teleclaude.command": "/usage",
          "teleclaude.outcome": "ok",
        },
      ],
      [
        "claude /usage",
        "client",
        "1",
        {
          "process.executable.name": "claude",
          "teleclaude.command": "/usage",
          "teleclaude.outcome": "failed",
          "error.type": "1",
        },
      ],
    ]);
    expect(JSON.stringify(spans)).not.toMatch(/12%|sk-ant/);
  });

  it("is traced through the process's tracer, asked at each poll", () => {
    expect(budgetTracing(undefined)).toEqual({});
    const { tracer } = tracing();
    const traced = budgetTracing(() => tracer);
    expect(typeof traced.runClaude).toBe("function");
    expect(typeof traced.spawnCodex).toBe("function");
  });
});
