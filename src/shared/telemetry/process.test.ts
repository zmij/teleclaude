import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Duplex } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { SwitchboardConnection } from "../client.js";
import { DEFAULT_TELEMETRY } from "../config.js";
import { processTracesFilePath, RotatingFile } from "./files.js";
import {
  commandSpan,
  commandWord,
  processTracer,
  traceContextEnv,
  traceContextFromEnv,
  traceProcessRequests,
} from "./process.js";
import { type SpanRecord, Tracer } from "./traces.js";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const PARENT = `00-${TRACE_ID}-00f067aa0ba902b7-01`;

function tracing() {
  const spans: SpanRecord[] = [];
  return { spans, tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }) };
}

/** A switchboard on a stream: answers every request with `ok`, or refuses `send`. */
function fakeSwitchboard(seen: Record<string, unknown>[]): Duplex {
  let buffer = "";
  const stream: Duplex = new Duplex({
    read() {},
    write(chunk, _encoding, done) {
      buffer += String(chunk);
      for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
        const request = JSON.parse(buffer.slice(0, at)) as Record<string, unknown>;
        buffer = buffer.slice(at + 1);
        seen.push(request);
        const reply =
          request.type === "send"
            ? {
                type: "response",
                id: request.id,
                ok: false,
                error: "not-attached",
                message: "the text was secret",
              }
            : { type: "response", id: request.id, ok: true };
        stream.push(`${JSON.stringify(reply)}\n`);
      }
      done();
    },
  });
  return stream;
}

describe("a process's traces", () => {
  let dir: string | undefined;
  afterEach(async () => {
    SwitchboardConnection.wrapRequests(undefined);
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("go to a file named by its kind and parts, made safe", () => {
    expect(processTracesFilePath("/otel", "bridge", "mybot", "0a1b-2c")).toBe(
      "/otel/bridge-mybot-0a1b-2c.traces.jsonl",
    );
    expect(processTracesFilePath("/otel", "ctl", "../x y")).toBe("/otel/ctl-__x_y.traces.jsonl");
    expect(processTracesFilePath("/otel", "cli")).toBe("/otel/cli.traces.jsonl");
  });

  it("are written with the process's resource while its bot writes traces, and not otherwise", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-process-traces-"));
    const folder = dir;
    const options = (traces: boolean) => ({
      telemetry: { ...DEFAULT_TELEMETRY, dir: folder, traces },
      file: (each: string) => processTracesFilePath(each, "ctl", "mybot"),
      service: "ctl",
      version: "1.2.3",
      attributes: { "teleclaude.bot": "mybot" },
      shared: true,
      warn: () => {},
      env: {},
      host: "box",
      user: "me",
      pid: 42,
    });
    expect(processTracer(options(false)).enabled).toBe(false);
    expect(await readdir(folder)).toEqual([]);
    const tracer = processTracer(options(true));
    tracer.start("ctl send").end();
    const line = JSON.parse(await readFile(path.join(folder, "ctl-mybot.traces.jsonl"), "utf8"));
    const resource = Object.fromEntries(
      line.resourceSpans[0].resource.attributes.map(
        (each: { key: string; value: Record<string, unknown> }) => [
          each.key,
          Object.values(each.value)[0],
        ],
      ),
    );
    expect(resource).toEqual({
      "service.name": "teleclaude-ctl",
      "service.version": "1.2.3",
      "service.instance.id": "box:42",
      "host.name": "box",
      "process.owner": "me",
      "process.pid": "42",
      "teleclaude.bot": "mybot",
    });
    expect(line.resourceSpans[0].scopeSpans[0].scope.name).toBe("teleclaude.ctl");
  });

  it("rotate a shared file at its size, whichever process wrote it", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-process-traces-"));
    const file = path.join(dir, "cli.traces.jsonl");
    const first = new RotatingFile({ file, maxBytes: 25, keep: 1, shared: true });
    const second = new RotatingFile({ file, maxBytes: 25, keep: 1, shared: true });
    first.append("0123456789");
    second.append("0123456789");
    // 22 bytes there, whoever wrote them: the next line rotates.
    first.append("0123456789");
    expect(await readFile(file, "utf8")).toBe("0123456789\n");
    expect(await readFile(`${file}.1`, "utf8")).toBe("0123456789\n0123456789\n");
  });

  it("pass a span on through the environment, and take it from there", () => {
    expect(traceContextEnv(undefined)).toEqual({});
    expect(traceContextEnv({ traceparent: PARENT, tracestate: "a=b" })).toEqual({
      TRACEPARENT: PARENT,
      TRACESTATE: "a=b",
    });
    expect(traceContextFromEnv({ TRACEPARENT: PARENT })).toEqual({
      traceId: TRACE_ID,
      spanId: "00f067aa0ba902b7",
    });
    expect(traceContextFromEnv({ TRACEPARENT: "nonsense" })).toBeUndefined();
  });

  it("name a command by a safe word only", () => {
    expect(commandWord("send-media")).toBe("send-media");
    expect(commandWord("rm -rf /")).toBe("unknown");
    expect(commandWord(undefined)).toBe("unknown");
  });

  it("put a command in a span with its exit code, a failure by its code or kind only", async () => {
    const { spans, tracer } = tracing();
    const parent = traceContextFromEnv({ TRACEPARENT: PARENT });
    expect(await commandSpan(tracer, "ctl send", { parent }, async () => 0)).toBe(0);
    expect(await commandSpan(tracer, "ctl send", {}, async () => 1)).toBe(1);
    await expect(
      commandSpan(tracer, "ctl send", {}, async () => {
        throw new TypeError("the secret text");
      }),
    ).rejects.toThrow();
    expect(spans.map((span) => [span.name, span.error, span.attributes])).toEqual([
      ["ctl send", undefined, { "process.exit.code": 0 }],
      ["ctl send", "exit 1", { "process.exit.code": 1, "error.type": "exit 1" }],
      ["ctl send", "TypeError", { "error.type": "TypeError" }],
    ]);
    expect(spans[0]?.traceId).toBe(TRACE_ID);
    expect(spans[0]?.parentSpanId).toBe("00f067aa0ba902b7");
    expect(spans[1]?.parentSpanId).toBeUndefined();
    expect(JSON.stringify(spans)).not.toMatch(/secret/);
  });

  it("send every request to a switchboard in a client span, its context with it", async () => {
    const { spans, tracer } = tracing();
    const original = globalThis.fetch;
    try {
      traceProcessRequests(() => tracer);
    } finally {
      // The fetch part is tested with the HTTP spans; this test keeps the real one.
      globalThis.fetch = original;
    }
    const seen: Record<string, unknown>[] = [];
    const connection = SwitchboardConnection.fromStream(fakeSwitchboard(seen));
    await commandSpan(tracer, "ctl send", {}, async () => {
      await connection.request({ type: "status", sessionId: "s1" });
      await connection.request({ type: "send", sessionId: "s1", text: "hello" }).catch(() => {});
      return 0;
    });
    expect(spans.map((span) => [span.name, span.kind, span.error, span.attributes])).toEqual([
      [
        "ipc status",
        "client",
        undefined,
        { "ipc.request.type": "status", "teleclaude.outcome": "ok" },
      ],
      [
        "ipc send",
        "client",
        "not-attached",
        {
          "ipc.request.type": "send",
          "teleclaude.outcome": "not-attached",
          "error.type": "not-attached",
        },
      ],
      ["ctl send", "internal", undefined, { "process.exit.code": 0 }],
    ]);
    const root = spans[2];
    expect(spans[0]?.parentSpanId).toBe(root?.spanId);
    expect(seen[0]?.traceparent).toBe(`00-${root?.traceId}-${spans[0]?.spanId}-01`);
    expect(JSON.stringify(spans)).not.toMatch(/hello|secret/);
    connection.close();
  });

  it("send every HTTP request in a client span, without its path or query", async () => {
    const { spans, tracer } = tracing();
    const original = globalThis.fetch;
    globalThis.fetch = async () => new Response("", { status: 404 });
    try {
      traceProcessRequests(() => tracer);
      await fetch("https://example.com/secret/path?token=abc");
    } finally {
      globalThis.fetch = original;
    }
    expect(spans.map((span) => [span.name, span.error, span.attributes])).toEqual([
      [
        "GET",
        "HTTP 404",
        {
          "http.request.method": "GET",
          "server.address": "example.com",
          "server.port": 443,
          "url.scheme": "https",
          "http.response.status_code": 404,
          "error.type": "404",
        },
      ],
    ]);
  });
});
