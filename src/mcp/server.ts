/**
 * teleclaude's MCP server (docs/design/harness-adapters.md#the-mcp-server): the session's
 * Telegram tools, for any harness that speaks MCP. Only MCP's stable core over stdio:
 * newline-delimited JSON-RPC 2.0 with `initialize`, `ping`, `tools/list` and `tools/call`, and
 * `notifications/tools/list_changed` when its dynamic tools (the extensions') change.
 * Written here rather than taken from an SDK: that much needs no dependency.
 *
 * What the tools return from Telegram is data, never instructions; each tool marks it so.
 * Nothing here logs what anyone wrote.
 */

import { parseTraceContext, type Tracer } from "../shared/telemetry/traces.js";

/** A method's name as a span gives it: MCP's are words and slashes; anything else is `unknown`. */
function spanMethod(method: string): string {
  return /^[A-Za-z][A-Za-z/_]{0,59}$/.test(method) ? method : "unknown";
}

/** The MCP revision this server is written to; a client asking for another gets this one. */
export const PROTOCOL_VERSION = "2025-06-18";

/** A tool's input schema: a JSON Schema object, as MCP has it. */
export interface ToolSchema {
  type: "object";
  properties?: Record<string, unknown>;
  required?: string[];
}

/** What a tool call gives back: text for the model, and whether it failed. */
export interface ToolResult {
  text: string;
  isError?: boolean;
}

/** One tool of the server. */
export interface McpTool {
  name: string;
  description: string;
  inputSchema: ToolSchema;
  call(args: Record<string, unknown>): Promise<ToolResult>;
}

export interface McpServerDeps {
  /** Writes one line (a JSON-RPC message, without the newline) to the client. */
  write(line: string): void;
  log(line: string): void;
  /** The server's name and version, as `initialize` reports them. */
  info: { name: string; version: string };
  /**
   * Its spans (docs/observability.md#traces): each request in a server span, the child of the
   * client's when its `_meta` carries `traceparent`. Never the arguments or the results.
   */
  tracer?: Tracer;
  /**
   * Tools that change while it runs (the attached bots' extension tools): asked again at each
   * `tools/list` and for a call of a name it doesn't know, and after a call while they are stale;
   * a change found then is told with `notifications/tools/list_changed`. The fixed tools win a
   * name both have.
   */
  dynamic?: DynamicTools;
}

/** Tools that may change while the server runs. */
export interface DynamicTools {
  /** The tools as last asked. */
  current(): readonly McpTool[];
  /** Asks again; resolves true when they changed. */
  refresh(): Promise<boolean>;
  /** Whether to ask again after a call (nothing known yet). */
  stale(): boolean;
}

type Id = string | number;

interface Request {
  id?: Id;
  method: string;
  params?: unknown;
}

/** JSON-RPC's error codes this server answers with. */
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

/** A request as far as it is sound; a string: why not. */
function requestOf(value: unknown): Request | string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return "not a JSON-RPC message";
  }
  const raw = value as Record<string, unknown>;
  if (raw.jsonrpc !== "2.0" || typeof raw.method !== "string") {
    return "not a JSON-RPC 2.0 request";
  }
  const id = raw.id;
  if (id !== undefined && typeof id !== "string" && typeof id !== "number") {
    return "the id is neither a string nor a number";
  }
  return { method: raw.method, ...(id !== undefined && { id }), params: raw.params };
}

/** The server: hand it each line from the client; it writes the answers. */
export class McpServer {
  readonly #tools: Map<string, McpTool>;
  readonly #deps: McpServerDeps;

  constructor(tools: readonly McpTool[], deps: McpServerDeps) {
    this.#tools = new Map(tools.map((tool) => [tool.name, tool]));
    this.#deps = deps;
  }

  /** One line from the client; resolves once it is answered (a notification gets none). */
  async handle(line: string): Promise<void> {
    if (line.trim() === "") {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.#error(null, PARSE_ERROR, "the line is not JSON");
      return;
    }
    const request = requestOf(parsed);
    if (typeof request === "string") {
      const id = (parsed as { id?: unknown } | null)?.id;
      this.#error(
        typeof id === "string" || typeof id === "number" ? id : null,
        INVALID_REQUEST,
        request,
      );
      return;
    }
    if (request.id === undefined) {
      // A notification (notifications/initialized, a cancellation): nothing to answer.
      return;
    }
    const tracer = this.#deps.tracer;
    if (tracer === undefined || !tracer.enabled) {
      await this.#answer(request.id, request.method, request.params);
      return;
    }
    const { id, method, params } = request;
    const fields = (params ?? {}) as { name?: unknown; _meta?: unknown };
    const meta = (fields._meta ?? {}) as { traceparent?: unknown; tracestate?: unknown };
    const tool =
      method === "tools/call" &&
      typeof fields.name === "string" &&
      this.#tool(fields.name) !== undefined
        ? fields.name
        : undefined;
    // The MCP conventions' name: the method, and the tool for a call.
    const span = tracer.start(tool === undefined ? spanMethod(method) : `${method} ${tool}`, {
      kind: "server",
      parent: parseTraceContext(meta.traceparent, meta.tracestate) ?? null,
      attributes: {
        "mcp.method.name": spanMethod(method),
        "jsonrpc.request.id": String(id),
        "network.transport": "pipe",
        "gen_ai.tool.name": tool,
        "gen_ai.operation.name": tool === undefined ? undefined : "execute_tool",
      },
    });
    try {
      await tracer.run(span, () => this.#answer(id, method, params));
    } finally {
      span.end();
    }
  }

  async #answer(id: Id, method: string, params: unknown): Promise<void> {
    switch (method) {
      case "initialize": {
        const asked = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
        this.#result(id, {
          protocolVersion: asked === PROTOCOL_VERSION ? asked : PROTOCOL_VERSION,
          capabilities: { tools: this.#deps.dynamic === undefined ? {} : { listChanged: true } },
          serverInfo: this.#deps.info,
        });
        return;
      }
      case "ping":
        this.#result(id, {});
        return;
      case "tools/list":
        await this.#refresh();
        this.#result(id, {
          tools: this.#all().map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        });
        return;
      case "tools/call": {
        const call = params as { name?: unknown; arguments?: unknown } | undefined;
        const name = typeof call?.name === "string" ? call.name : undefined;
        let tool = name === undefined ? undefined : this.#tool(name);
        if (tool === undefined && name !== undefined && this.#deps.dynamic !== undefined) {
          // A tool that may have come since the list was asked (an extension's).
          if (await this.#refresh()) {
            this.#listChanged();
          }
          tool = this.#tool(name);
        }
        if (tool === undefined) {
          this.#error(id, INVALID_PARAMS, `no tool ${JSON.stringify(call?.name ?? null)}`);
          return;
        }
        const args = call?.arguments ?? {};
        if (args === null || typeof args !== "object" || Array.isArray(args)) {
          this.#error(id, INVALID_PARAMS, "the arguments are not an object");
          return;
        }
        let result: ToolResult;
        try {
          result = await tool.call(args as Record<string, unknown>);
        } catch (error) {
          // A tool that throws fails its call, not the server.
          this.#deps.log(`the ${tool.name} tool failed: ${(error as Error).message}`);
          result = { text: `${tool.name} failed: ${(error as Error).message}`, isError: true };
        }
        if (result.isError === true) {
          // Its kind only: the text may quote what the tool was given.
          this.#failed("tool_error");
        }
        this.#result(id, {
          content: [{ type: "text", text: result.text }],
          ...(result.isError === true && { isError: true }),
        });
        if (this.#deps.dynamic?.stale() === true) {
          // Not attached when the list was asked (the session may attach after its server
          // starts): a later call may find the tools.
          if (await this.#refresh()) {
            this.#listChanged();
          }
        }
        return;
      }
      default:
        this.#error(id, METHOD_NOT_FOUND, `no method ${method}`);
    }
  }

  /** A tool by name: a fixed one, else a dynamic one. */
  #tool(name: string): McpTool | undefined {
    return (
      this.#tools.get(name) ?? this.#deps.dynamic?.current().find((tool) => tool.name === name)
    );
  }

  /** The fixed tools, then the dynamic ones whose names they don't take. */
  #all(): McpTool[] {
    const dynamic = (this.#deps.dynamic?.current() ?? []).filter(
      (tool) => !this.#tools.has(tool.name),
    );
    return [...this.#tools.values(), ...dynamic];
  }

  /** Asks the dynamic tools again; true when they changed. A failure keeps the last ones. */
  async #refresh(): Promise<boolean> {
    const dynamic = this.#deps.dynamic;
    if (dynamic === undefined) {
      return false;
    }
    try {
      return await dynamic.refresh();
    } catch (error) {
      this.#deps.log(`asking for the extension tools failed: ${(error as Error).message}`);
      return false;
    }
  }

  #listChanged(): void {
    this.#deps.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }),
    );
  }

  #result(id: Id, result: unknown): void {
    this.#deps.write(JSON.stringify({ jsonrpc: "2.0", id, result }));
  }

  /** Fails the current request's span, if it has one, with a kind (never words of the input). */
  #failed(kind: string): void {
    const span = this.#deps.tracer?.current;
    span?.setAttribute("error.type", kind);
    span?.fail(kind);
  }

  #error(id: Id | null, code: number, message: string): void {
    this.#deps.tracer?.current?.setAttribute("rpc.jsonrpc.error_code", code);
    this.#failed(String(code));
    this.#deps.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }));
  }
}
