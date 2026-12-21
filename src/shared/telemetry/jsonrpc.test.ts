import { describe, expect, it } from "vitest";
import { readCodexRateLimits } from "../../bridge/budget.js";
import { readCodexImageAccess } from "../../runner/harness/codex-image-access.js";
import { type LineProcess, tracedLineProcess } from "./jsonrpc.js";
import { type SpanRecord, Tracer } from "./traces.js";

/** A `codex app-server` played by the test: it answers each request with `answer`. */
function fakeAppServer(
  answer: (request: { id: unknown; method: string }) => Record<string, unknown> | undefined,
) {
  const written: string[] = [];
  let lines: ((line: string) => void)[] = [];
  let exits: ((error?: Error) => void)[] = [];
  let killed = false;
  const process: LineProcess = {
    write: (line) => {
      written.push(line);
      const message = JSON.parse(line) as { id?: unknown; method: string };
      if (message.id === undefined) {
        return;
      }
      const reply = answer({ id: message.id, method: message.method });
      if (reply !== undefined) {
        queueMicrotask(() => {
          for (const listener of lines) {
            listener(JSON.stringify({ id: message.id, ...reply }));
          }
        });
      }
    },
    onLine: (listener) => {
      lines.push(listener);
    },
    onExit: (listener) => {
      exits.push(listener);
    },
    kill: () => {
      killed = true;
      const listeners = exits;
      exits = [];
      lines = [];
      for (const listener of listeners) {
        listener();
      }
    },
  };
  return {
    process,
    written,
    get killed() {
      return killed;
    },
    exit: (error?: Error) => {
      for (const listener of exits) {
        listener(error);
      }
    },
  };
}

function tracing() {
  const spans: SpanRecord[] = [];
  return { spans, tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }) };
}

describe("tracedLineProcess", () => {
  it("writes the rate limits read as a process span with a span per request, under the caller's", async () => {
    const { spans, tracer } = tracing();
    const fake = fakeAppServer((request) =>
      request.method === "initialize"
        ? { result: { userAgent: "codex" } }
        : { result: { rateLimits: { primary: { usedPercent: 3 } }, secret: "tok-123" } },
    );
    const start = tracedLineProcess(tracer, () => fake.process, "codex app-server");
    const result = await tracer.withSpan("read-limits", { kind: "server" }, () =>
      readCodexRateLimits(start, 5_000),
    );
    expect(result).toMatchObject({ rateLimits: {} });
    const parent = spans.find((span) => span.name === "read-limits");
    const session = spans.find((span) => span.name === "codex app-server");
    expect(session).toMatchObject({
      kind: "client",
      traceId: parent?.traceId,
      parentSpanId: parent?.spanId,
      attributes: {
        "rpc.system": "jsonrpc",
        "rpc.methods": "initialize,initialized,account/rateLimits/read",
        "teleclaude.requests": 2,
        "teleclaude.outcome": "done",
      },
    });
    const requests = spans.filter((span) => span.parentSpanId === session?.spanId);
    expect(requests.map((span) => [span.name, span.kind, span.attributes])).toEqual([
      [
        "initialize",
        "client",
        {
          "rpc.system": "jsonrpc",
          "rpc.method": "initialize",
          "rpc.jsonrpc.request_id": "0",
          "teleclaude.outcome": "ok",
        },
      ],
      [
        "account/rateLimits/read",
        "client",
        {
          "rpc.system": "jsonrpc",
          "rpc.method": "account/rateLimits/read",
          "rpc.jsonrpc.request_id": "1",
          "teleclaude.outcome": "ok",
        },
      ],
    ]);
    // Never what was asked or answered.
    expect(JSON.stringify(spans)).not.toMatch(/tok-123|clientInfo|usedPercent/);
  });

  it("writes the image access check's requests, an error answer by its code", async () => {
    const { spans, tracer } = tracing();
    const fake = fakeAppServer((request) => {
      switch (request.method) {
        case "initialize":
          return { result: {} };
        case "getAuthStatus":
          return { result: { authMethod: "chatgpt", authToken: "sk-secret-token" } };
        case "experimentalFeature/list":
          return { result: { data: [{ name: "image_generation", enabled: true }] } };
        case "configRequirements/read":
          return { error: { code: -32601, message: "no such method for acct 42" } };
        default:
          return { result: {} };
      }
    });
    const start = tracedLineProcess(tracer, () => fake.process, "codex app-server");
    await expect(
      readCodexImageAccess(start, { token: true, env: {} }, new AbortController().signal),
    ).rejects.toThrow();
    const failed = spans.find((span) => span.name === "configRequirements/read");
    expect(failed).toMatchObject({
      error: "-32601",
      attributes: {
        "teleclaude.outcome": "error",
        "error.type": "-32601",
        "rpc.jsonrpc.error_code": -32601,
      },
    });
    expect(spans.map((span) => span.name)).toEqual(
      expect.arrayContaining([
        "initialize",
        "getAuthStatus",
        "account/read",
        "modelProvider/list",
        "codex app-server",
      ]),
    );
    expect(JSON.stringify(spans)).not.toMatch(/sk-secret-token|acct 42/);
  });

  it("ends the requests still waiting when the process ends, and fails its span", async () => {
    const { spans, tracer } = tracing();
    const fake = fakeAppServer(() => undefined);
    const start = tracedLineProcess(tracer, () => fake.process, "codex app-server");
    const process = start();
    process.write(JSON.stringify({ id: 0, method: "initialize" }));
    const missing = Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" });
    fake.exit(missing);
    expect(spans.map((span) => [span.name, span.error])).toEqual([
      ["initialize", "ended"],
      ["codex app-server", "ENOENT"],
    ]);
  });

  it("is the start itself when not tracing", () => {
    const start = () => fakeAppServer(() => undefined).process;
    expect(tracedLineProcess(new Tracer({ enabled: false }), start, "codex app-server")).toBe(
      start,
    );
  });
});
