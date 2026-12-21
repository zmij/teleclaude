import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Reply } from "../shared/client.js";
import { DEFAULT_TELEMETRY } from "../shared/config.js";
import type { PlanInfo, PlanLimits } from "../shared/custody.js";
import { ImageError } from "../shared/images.js";
import type { ModelCallEvent } from "../shared/model-calls.js";
import type { RequestBody } from "../shared/protocol.js";
import { type SpanRecord, type TraceContext, Tracer } from "../shared/telemetry/traces.js";
import type { ModelCallTools } from "./harness/events.js";
import type { LinkConnection, ModelCallLink } from "./link.js";
import { ModelCalls } from "./model-calls.js";
import { runnerTracer, tracedSpawn } from "./traces.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
const CALL = "mc-0123456789abcdef01234567";
const PLAN = {
  name: "work",
  provider: "codex",
  kind: "codex-home",
  allow: ["images.generate"],
} as PlanInfo;
/** The switchboard's client span of the call, as its trace context names it. */
const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const CLIENT_SPAN = "00f067aa0ba902b7";
const USAGE = {
  input_tokens: 50,
  output_tokens: 1300,
  "input_tokens_details.text_tokens": 40,
  "input_tokens_details.image_tokens": 10,
  "output_tokens_details.text_tokens": 100,
  "output_tokens_details.image_tokens": 1200,
};

const event = (extra: Partial<ModelCallEvent> = {}): ModelCallEvent => ({
  type: "model-call",
  call: CALL,
  capability: "images.generate",
  provider: "codex",
  harness: "codex",
  plan: "work",
  request: { model: "gpt-image-2", prompt: "a cat" },
  ...extra,
});

function fakeLink() {
  const requests: RequestBody[] = [];
  const connection: LinkConnection = {
    request: async (body) => {
      requests.push(body);
      if (body.type === "upload") {
        return { type: "response", id: 1, ok: true, transfer: { id: "up1", size: 1 } } as Reply;
      }
      return { type: "response", id: 1, ok: true } as Reply;
    },
    onEvent: () => {},
    onClose: () => {},
    close: () => {},
  };
  const link: ModelCallLink = { connection, sessionId: "s1" };
  const result = () => requests.find((each) => each.type === "model-call-result");
  return { link, result };
}

/**
 * Runner calls whose adapter makes its provider requests through the fetch it is lent (as Codex's
 * does): the provider answers `status`, with the picture and its usage when it is 200.
 */
function traced(options: { enabled?: boolean; status?: number } = {}) {
  const spans: SpanRecord[] = [];
  const tracer = new Tracer({
    enabled: options.enabled ?? true,
    sink: (span) => spans.push(span),
  });
  const lent: (ModelCallTools | undefined)[] = [];
  const reads: (TraceContext | undefined)[] = [];
  const provider = vi.fn(
    async (_input: Parameters<typeof fetch>[0], _init?: RequestInit) =>
      new Response("{}", { status: options.status ?? 200 }),
  );
  const limits: PlanLimits = { windows: [], limited: false, at: 1 };
  const running = new ModelCalls({
    adapters: {
      codex: {
        provider: "codex",
        modelCall: async (_job, _env, _signal, tools) => {
          lent.push(tools);
          const answer = await (tools?.fetch ?? provider)(
            "https://chatgpt.example/backend-api/images/generations?sig=secret",
            { method: "POST" },
          );
          if (!answer.ok) {
            throw new ImageError("refused", "the provider refused a cat");
          }
          return { images: [{ bytes: PNG, mime: "image/png" }], usage: USAGE };
        },
      },
    },
    plans: async () => [PLAN],
    planEnv: async () => ({}),
    readLimits: async (_plan, trace) => {
      reads.push(trace);
      return limits;
    },
    tracer: () => tracer,
    log: () => {},
  });
  // The provider's requests go to the fake whichever fetch the adapter uses.
  vi.stubGlobal("fetch", provider);
  return { running, spans, lent, reads, provider };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a runner's spans of its model calls", () => {
  it("writes a server span, the child of the switchboard's, with the provider's request and the read in it", async () => {
    const fake = traced();
    const { link, result } = fakeLink();
    fake.running.start(
      link,
      event({ traceparent: `00-${TRACE_ID}-${CLIENT_SPAN}-01`, tracestate: "vendor=1" }),
    );
    await vi.waitFor(() => expect(result()).toBeDefined());
    await vi.waitFor(() =>
      expect(fake.spans.some((span) => span.name.startsWith("generate_content"))).toBe(true),
    );
    const server = fake.spans.find((span) => span.name === "generate_content gpt-image-2");
    expect(server).toMatchObject({
      kind: "server",
      traceId: TRACE_ID,
      parentSpanId: CLIENT_SPAN,
      traceState: "vendor=1",
      attributes: {
        "gen_ai.operation.name": "generate_content",
        "gen_ai.provider.name": "openai",
        "gen_ai.output.type": "image",
        "gen_ai.request.model": "gpt-image-2",
        "gen_ai.response.model": "gpt-image-2",
        "teleclaude.capability": "images.generate",
        "teleclaude.provider": "codex",
        "teleclaude.harness": "codex",
        "teleclaude.plan": "work",
        "teleclaude.outcome": "done",
        "teleclaude.images": 1,
        "gen_ai.usage.input_tokens": 50,
        "gen_ai.usage.output_tokens": 1300,
        "gen_ai.usage.text.input_tokens": 40,
        "gen_ai.usage.image.input_tokens": 10,
        "gen_ai.usage.text.output_tokens": 100,
        "gen_ai.usage.image.output_tokens": 1200,
      },
    });
    expect(server?.error).toBeUndefined();
    // The provider's request: a client span in the server span, its server and status only.
    const http = fake.spans.find((span) => span.name === "POST");
    expect(http).toMatchObject({
      kind: "client",
      traceId: TRACE_ID,
      parentSpanId: server?.spanId,
      attributes: {
        "http.request.method": "POST",
        "server.address": "chatgpt.example",
        "server.port": 443,
        "http.response.status_code": 200,
      },
    });
    expect(fake.provider).toHaveBeenCalledTimes(1);
    // The custodian's read: a client span, its context passed on with the request.
    const read = fake.spans.find((span) => span.name === "read-limits");
    expect(read).toMatchObject({
      kind: "client",
      traceId: TRACE_ID,
      parentSpanId: server?.spanId,
      attributes: { "teleclaude.plan": "work", "teleclaude.outcome": "read" },
    });
    expect(fake.reads).toEqual([
      { traceparent: `00-${TRACE_ID}-${read?.spanId}-01`, tracestate: "vendor=1" },
    ]);
    // No prompt, no signed link.
    expect(JSON.stringify(fake.spans)).not.toMatch(/a cat|sig=|secret|backend-api/);
  });

  it("puts its transfers and its answer in client spans whose context goes with each request", async () => {
    const fake = traced();
    const requests: RequestBody[] = [];
    const connection: LinkConnection = {
      request: async (body) => {
        requests.push(body);
        if (body.type === "fetch") {
          return {
            chunk: { data: Buffer.from(PNG).toString("base64"), eof: true },
          } as unknown as Reply;
        }
        if (body.type === "upload") {
          return { transfer: { id: "up1", size: PNG.length } } as unknown as Reply;
        }
        return {} as Reply;
      },
      onEvent: () => {},
      onClose: () => {},
      close: () => {},
    };
    fake.running.start(
      { connection, sessionId: "s1" },
      event({
        traceparent: `00-${TRACE_ID}-${CLIENT_SPAN}-01`,
        request: {
          model: "gpt-image-2",
          prompt: "a cat",
          inputs: [{ transfer: "0123456789abcdef", size: PNG.length, mime: "image/png" }],
        },
      }),
    );
    await vi.waitFor(() =>
      expect(requests.some((body) => body.type === "model-call-result")).toBe(true),
    );
    await vi.waitFor(() =>
      expect(fake.spans.some((span) => span.name === "generate_content gpt-image-2")).toBe(true),
    );
    const server = fake.spans.find((span) => span.name === "generate_content gpt-image-2");
    for (const type of ["fetch", "upload", "model-call-result"]) {
      const span = fake.spans.find((each) => each.name === `ipc ${type}`);
      expect(span).toMatchObject({
        kind: "client",
        traceId: TRACE_ID,
        parentSpanId: server?.spanId,
        attributes: {
          "ipc.request.type": type,
          "teleclaude.model_call": CALL,
          "teleclaude.outcome": "ok",
        },
      });
      // The switchboard's server span of the request is this span's child.
      expect(requests.find((body) => body.type === type)?.traceparent).toBe(
        `00-${TRACE_ID}-${span?.spanId}-01`,
      );
    }
    // The harness is lent the tracer for its own work with other processes (app-server).
    expect(fake.lent[0]?.tracer).toBeInstanceOf(Tracer);
  });

  it("starts a trace of its own for an older switchboard's call (no trace context)", async () => {
    const fake = traced();
    const { link, result } = fakeLink();
    fake.running.start(link, event());
    await vi.waitFor(() => expect(result()).toBeDefined());
    await vi.waitFor(() =>
      expect(fake.spans.some((span) => span.name === "generate_content gpt-image-2")).toBe(true),
    );
    const server = fake.spans.find((span) => span.name === "generate_content gpt-image-2");
    expect(server?.parentSpanId).toBeUndefined();
    expect(server?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(server?.traceId).not.toBe(TRACE_ID);
    expect(fake.spans.find((span) => span.name === "POST")?.parentSpanId).toBe(server?.spanId);
  });

  it("ignores a trace context that isn't one", async () => {
    const fake = traced();
    const { link, result } = fakeLink();
    fake.running.start(link, event({ traceparent: `00-${"0".repeat(32)}-${CLIENT_SPAN}-01` }));
    await vi.waitFor(() => expect(result()).toBeDefined());
    await vi.waitFor(() =>
      expect(fake.spans.some((span) => span.name === "generate_content gpt-image-2")).toBe(true),
    );
    expect(
      fake.spans.find((span) => span.name === "generate_content gpt-image-2")?.parentSpanId,
    ).toBeUndefined();
  });

  it("fails the span with the error's kind, and the provider's request with its status", async () => {
    const fake = traced({ status: 400 });
    const { link, result } = fakeLink();
    fake.running.start(link, event({ traceparent: `00-${TRACE_ID}-${CLIENT_SPAN}-01` }));
    await vi.waitFor(() => expect(result()).toMatchObject({ error: { kind: "refused" } }));
    await vi.waitFor(() =>
      expect(fake.spans.some((span) => span.name === "generate_content gpt-image-2")).toBe(true),
    );
    expect(fake.spans.find((span) => span.name === "generate_content gpt-image-2")).toMatchObject({
      error: "refused",
      attributes: { "error.type": "refused", "teleclaude.outcome": "refused" },
    });
    expect(fake.spans.find((span) => span.name === "POST")).toMatchObject({
      error: "HTTP 400",
      attributes: { "http.response.status_code": 400, "error.type": "400" },
    });
    expect(JSON.stringify(fake.spans)).not.toMatch(/a cat/);
  });

  it("writes nothing and lends no fetch while traces are off", async () => {
    const fake = traced({ enabled: false });
    const { link, result } = fakeLink();
    fake.running.start(link, event({ traceparent: `00-${TRACE_ID}-${CLIENT_SPAN}-01` }));
    await vi.waitFor(() => expect(result()).toBeDefined());
    expect(fake.spans).toEqual([]);
    expect(fake.lent).toEqual([{}]);
    expect(fake.reads).toEqual([undefined]);
  });
});

describe("a runner's span of a spawn", () => {
  const spawn = {
    type: "spawn" as const,
    request: "s0123456789",
    spec: { folder: { kind: "root" as const } },
    deadline: 0,
  };

  it("is the child of the switchboard's span that asked for it, with the session started", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const handler = tracedSpawn(
      () => tracer,
      async () => ({ name: "helper", folder: "/work/helper", lifetime: "persistent" }),
    );
    await handler({ ...spawn, traceparent: `00-${TRACE_ID}-${CLIENT_SPAN}-01` });
    expect(spans).toEqual([
      expect.objectContaining({
        name: "spawn",
        kind: "server",
        traceId: TRACE_ID,
        parentSpanId: CLIENT_SPAN,
        attributes: {
          "teleclaude.spawn": "s0123456789",
          "teleclaude.outcome": "started",
          "teleclaude.session": "helper",
          "teleclaude.spawn.lifetime": "persistent",
        },
      }),
    ]);
  });

  it("fails a refused spawn by its kind only, and starts a trace of its own without a context", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const handler = tracedSpawn(
      () => tracer,
      async () => {
        throw new Error("the name helper is taken here");
      },
    );
    await expect(handler(spawn)).rejects.toThrow(/taken/);
    expect(spans[0]).toMatchObject({ error: "refused", attributes: { "error.type": "refused" } });
    expect(spans[0]?.parentSpanId).toBeUndefined();
    expect(JSON.stringify(spans)).not.toMatch(/taken/);
  });
});

describe("the runner's traces file", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  const options = (folder: string, traces: boolean[]) => ({
    telemetry: traces.map((on) => ({ ...DEFAULT_TELEMETRY, dir: folder, traces: on })),
    name: "my project",
    bot: "bot",
    host: "box",
    user: "me",
    version: "1.2.3",
    pid: 42,
    warn: () => {},
    env: {},
  });

  it("is written when one of its bots writes traces, with the runner's resource", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "runner-traces-"));
    const tracer = runnerTracer(options(dir, [false, true]));
    expect(tracer.enabled).toBe(true);
    tracer.start("x").end();
    expect(await readdir(dir)).toEqual(["runner-my_project.traces.jsonl"]);
    const line = JSON.parse(
      await readFile(path.join(dir, "runner-my_project.traces.jsonl"), "utf8"),
    );
    const resource = Object.fromEntries(
      line.resourceSpans[0].resource.attributes.map(
        (kv: { key: string; value: { stringValue?: string } }) => [kv.key, kv.value.stringValue],
      ),
    );
    expect(resource).toMatchObject({
      "service.name": "teleclaude-runner",
      "service.version": "1.2.3",
      "teleclaude.runner": "my project",
      "teleclaude.runner.user": "me@box",
    });
    expect(line.resourceSpans[0].scopeSpans[0].scope.name).toBe("teleclaude.runner");
  });

  it("is not made while none of its bots writes traces", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "runner-traces-"));
    const tracer = runnerTracer(options(dir, [false, false]));
    expect(tracer.enabled).toBe(false);
    tracer.start("x").end();
    expect(await readdir(dir)).toEqual([]);
  });
});
