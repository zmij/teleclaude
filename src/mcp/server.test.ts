import { describe, expect, it } from "vitest";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { McpServer, type McpTool, PROTOCOL_VERSION } from "./server.js";

function setup(tools: McpTool[] = []) {
  const out: unknown[] = [];
  const logs: string[] = [];
  const server = new McpServer(tools, {
    write: (line) => out.push(JSON.parse(line)),
    log: (line) => logs.push(line),
    info: { name: "teleclaude", version: "1.2.3" },
  });
  const ask = async (message: unknown) => {
    await server.handle(typeof message === "string" ? message : JSON.stringify(message));
    return out.at(-1);
  };
  return { server, out, logs, ask };
}

const echo: McpTool = {
  name: "echo",
  description: "Says it back.",
  inputSchema: { type: "object", properties: { text: { type: "string" } } },
  call: async (args) => ({ text: String(args.text) }),
};

describe("McpServer", () => {
  it("answers initialize with its revision, the tools capability and its name", async () => {
    const { ask } = setup();
    expect(
      await ask({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "1999-01-01" },
      }),
    ).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "teleclaude", version: "1.2.3" },
      },
    });
  });

  it("lists its tools and calls one", async () => {
    const { ask } = setup([echo]);
    expect(await ask({ jsonrpc: "2.0", id: "a", method: "tools/list" })).toEqual({
      jsonrpc: "2.0",
      id: "a",
      result: {
        tools: [{ name: "echo", description: "Says it back.", inputSchema: echo.inputSchema }],
      },
    });
    expect(
      await ask({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "echo", arguments: { text: "hi" } },
      }),
    ).toEqual({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "hi" }] } });
  });

  it("fails the call, not the server, when a tool throws", async () => {
    const broken: McpTool = {
      ...echo,
      name: "broken",
      call: () => Promise.reject(new Error("boom")),
    };
    const { ask, logs } = setup([broken]);
    expect(
      await ask({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "broken" } }),
    ).toEqual({
      jsonrpc: "2.0",
      id: 3,
      result: { content: [{ type: "text", text: "broken failed: boom" }], isError: true },
    });
    expect(logs).toEqual(["the broken tool failed: boom"]);
  });

  it("refuses unknown tools, unknown methods, bad arguments and bad lines", async () => {
    const { ask } = setup([echo]);
    expect(
      await ask({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "nope" } }),
    ).toMatchObject({ id: 4, error: { code: -32602 } });
    expect(
      await ask({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "echo", arguments: [1] },
      }),
    ).toMatchObject({ id: 5, error: { code: -32602 } });
    expect(await ask({ jsonrpc: "2.0", id: 6, method: "resources/list" })).toMatchObject({
      id: 6,
      error: { code: -32601 },
    });
    expect(await ask("{not json")).toMatchObject({ id: null, error: { code: -32700 } });
    expect(await ask({ id: 7, method: "ping" })).toMatchObject({ id: 7, error: { code: -32600 } });
  });

  it("answers ping, and nothing to notifications or blank lines", async () => {
    const { ask, out } = setup();
    expect(await ask({ jsonrpc: "2.0", id: 8, method: "ping" })).toEqual({
      jsonrpc: "2.0",
      id: 8,
      result: {},
    });
    await ask({ jsonrpc: "2.0", method: "notifications/initialized" });
    await ask("   ");
    expect(out).toHaveLength(1);
  });
});

describe("McpServer's spans", () => {
  const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";

  it("put each request in a server span, a call the child of the client's, never its arguments", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const seen: (string | undefined)[] = [];
    const failing: McpTool = {
      ...echo,
      name: "fail",
      call: async () => ({ text: "it failed on the secret text", isError: true }),
    };
    const watching: McpTool = {
      ...echo,
      name: "watch",
      call: async () => {
        seen.push(tracer.currentContext()?.traceparent);
        return { text: "ok" };
      },
    };
    const server = new McpServer([echo, failing, watching], {
      write: () => {},
      log: () => {},
      info: { name: "teleclaude", version: "1.2.3" },
      tracer,
    });
    const send = (message: unknown) => server.handle(JSON.stringify(message));
    await send({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "echo",
        arguments: { text: "the secret text" },
        _meta: { traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-01` },
      },
    });
    await send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "fail" } });
    await send({ jsonrpc: "2.0", id: 3, method: "nope" });
    await send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "watch" } });
    const common = { "mcp.method.name": "tools/call", "network.transport": "pipe" };
    expect(spans.map((span) => [span.name, span.kind, span.error, span.attributes])).toEqual([
      [
        "tools/call echo",
        "server",
        undefined,
        {
          ...common,
          "jsonrpc.request.id": "1",
          "gen_ai.tool.name": "echo",
          "gen_ai.operation.name": "execute_tool",
        },
      ],
      [
        "tools/call fail",
        "server",
        "tool_error",
        {
          ...common,
          "jsonrpc.request.id": "2",
          "gen_ai.tool.name": "fail",
          "gen_ai.operation.name": "execute_tool",
          "error.type": "tool_error",
        },
      ],
      [
        "nope",
        "server",
        "-32601",
        {
          "mcp.method.name": "nope",
          "jsonrpc.request.id": "3",
          "network.transport": "pipe",
          "rpc.jsonrpc.error_code": -32601,
          "error.type": "-32601",
        },
      ],
      [
        "tools/call watch",
        "server",
        undefined,
        {
          ...common,
          "jsonrpc.request.id": "4",
          "gen_ai.tool.name": "watch",
          "gen_ai.operation.name": "execute_tool",
        },
      ],
    ]);
    expect(spans[0]?.traceId).toBe(TRACE_ID);
    expect(spans[0]?.parentSpanId).toBe("00f067aa0ba902b7");
    expect(spans[1]?.parentSpanId).toBeUndefined();
    expect(JSON.stringify(spans)).not.toMatch(/secret/);
    // What a call starts (its ctl runs) is the child of its span.
    expect(seen).toEqual([`00-${spans[3]?.traceId}-${spans[3]?.spanId}-01`]);
  });
});
