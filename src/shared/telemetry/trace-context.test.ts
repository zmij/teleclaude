import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_TELEMETRY } from "../config.js";
import { parseModelCallEvent } from "../model-calls.js";
import { custodianTracesFilePath, fileTracer, runnerTracesFilePath } from "./files.js";
import { tracedFetch } from "./http.js";
import {
  encodeSpanLine,
  parseTraceContext,
  type SpanRecord,
  Tracer,
  traceContextFields,
  traceContextOf,
} from "./traces.js";

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
const SPAN = "00f067aa0ba902b7";

describe("W3C trace context", () => {
  it("reads a traceparent, and refuses what isn't one", () => {
    expect(parseTraceContext(`00-${TRACE}-${SPAN}-01`)).toEqual({ traceId: TRACE, spanId: SPAN });
    expect(parseTraceContext(`00-${TRACE}-${SPAN}-00`, "a=1,b=2")).toEqual({
      traceId: TRACE,
      spanId: SPAN,
      traceState: "a=1,b=2",
    });
    // A later version's, with more fields: its first four.
    expect(parseTraceContext(`01-${TRACE}-${SPAN}-01-extra`)).toEqual({
      traceId: TRACE,
      spanId: SPAN,
    });
    for (const bad of [
      undefined,
      42,
      "",
      `00-${TRACE}-${SPAN}-01-extra`,
      `ff-${TRACE}-${SPAN}-01`,
      `00-${"0".repeat(32)}-${SPAN}-01`,
      `00-${TRACE}-${"0".repeat(16)}-01`,
      `00-${TRACE.toUpperCase()}-${SPAN}-01`,
      `00-${TRACE}-${SPAN}`,
    ]) {
      expect(parseTraceContext(bad)).toBeUndefined();
    }
    // A bad tracestate is left out, the traceparent kept.
    expect(parseTraceContext(`00-${TRACE}-${SPAN}-01`, "x\ny")).toEqual({
      traceId: TRACE,
      spanId: SPAN,
    });
  });

  it("keeps only valid fields off the wire, never refusing the work", () => {
    expect(
      traceContextFields({ traceparent: `00-${TRACE}-${SPAN}-01`, tracestate: "a=1" }),
    ).toEqual({ traceparent: `00-${TRACE}-${SPAN}-01`, tracestate: "a=1" });
    expect(traceContextFields({ traceparent: "nope", tracestate: "a=1" })).toEqual({});
    const event = {
      type: "model-call",
      call: "mc-0123456789abcdef01234567",
      capability: "images.generate",
      provider: "codex",
      harness: "codex",
      plan: "work",
      request: { model: "gpt-image-2", prompt: "a cat" },
    };
    expect(parseModelCallEvent({ ...event, traceparent: `00-${TRACE}-${SPAN}-01` })).toMatchObject({
      traceparent: `00-${TRACE}-${SPAN}-01`,
    });
    const bad = parseModelCallEvent({ ...event, traceparent: "nope" });
    expect(bad).toBeDefined();
    expect(bad).not.toHaveProperty("traceparent");
  });

  it("makes a span another process's child, in its trace, and passes its own context on", () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    expect(tracer.currentContext()).toBeUndefined();
    const parent = parseTraceContext(`00-${TRACE}-${SPAN}-01`, "a=1");
    const span = tracer.start("work", { kind: "server", parent: parent ?? null });
    expect(traceContextOf(span)).toEqual({
      traceparent: `00-${TRACE}-${span.spanId}-01`,
      tracestate: "a=1",
    });
    tracer.run(span, () =>
      expect(tracer.currentContext()?.traceparent).toBe(`00-${TRACE}-${span.spanId}-01`),
    );
    span.end();
    expect(spans[0]).toMatchObject({ traceId: TRACE, parentSpanId: SPAN, traceState: "a=1" });
    const line = JSON.parse(encodeSpanLine(spans[0] as SpanRecord, {}, { name: "x" }));
    expect(line.resourceSpans[0].scopeSpans[0].spans[0]).toMatchObject({
      traceId: TRACE,
      parentSpanId: SPAN,
      traceState: "a=1",
    });
    // A disabled tracer passes nothing on.
    const off = new Tracer({ enabled: false });
    expect(traceContextOf(off.start("x", { parent: parent ?? null }))).toBeUndefined();
  });
});

describe("tracedFetch", () => {
  it("writes a client span per request: method, server, status; never the path or query", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const fetcher = tracedFetch(tracer, async () => new Response("", { status: 429 }));
    await fetcher("http://api.example:8080/v1/images?key=secret", { method: "post" });
    expect(spans[0]).toMatchObject({
      name: "POST",
      kind: "client",
      error: "HTTP 429",
      attributes: {
        "http.request.method": "POST",
        "server.address": "api.example",
        "server.port": 8080,
        "url.scheme": "http",
        "http.response.status_code": 429,
        "error.type": "429",
      },
    });
    expect(JSON.stringify(spans)).not.toMatch(/secret|images/);
    const failing = tracedFetch(tracer, async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    });
    await expect(failing("https://api.example/")).rejects.toThrow("fetch failed");
    expect(spans[1]).toMatchObject({
      name: "GET",
      error: "ECONNREFUSED",
      attributes: { "server.port": 443, "error.type": "ECONNREFUSED" },
    });
  });
});

describe("fileTracer", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("writes to its file only while traces are on", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "file-tracer-"));
    const folder = dir;
    const off = fileTracer({
      telemetry: { ...DEFAULT_TELEMETRY, dir: folder },
      file: custodianTracesFilePath,
      resource: {},
      scope: { name: "x" },
      warn: () => {},
    });
    expect(off.enabled).toBe(false);
    off.start("x").end();
    expect(await readdir(folder)).toEqual([]);
    const on = fileTracer({
      telemetry: { ...DEFAULT_TELEMETRY, dir: folder, traces: true },
      file: custodianTracesFilePath,
      resource: {},
      scope: { name: "x" },
      warn: () => {},
    });
    on.start("x").end();
    expect(await readdir(folder)).toEqual(["custodian.traces.jsonl"]);
  });

  it("names a runner's file after it, safely", () => {
    expect(runnerTracesFilePath("/otel", "my/../project")).toBe(
      "/otel/runner-my_.._project.traces.jsonl",
    );
    expect(runnerTracesFilePath("/otel", "..")).toBe("/otel/runner-_.traces.jsonl");
  });
});
