import { describe, expect, it } from "vitest";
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
