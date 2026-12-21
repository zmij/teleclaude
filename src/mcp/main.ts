/**
 * `teleclaude mcp`: the MCP server over stdin and stdout, for the session the harness started it
 * in. Its tools come over from the plugin's mod in batches (docs/design/harness-adapters.md#the-mcp-server).
 */

import { createInterface } from "node:readline";
import {
  type LatestChat,
  latestChatOf,
  latestChatPath,
  readLatestChat,
} from "../shared/latest-chat.js";
import type { Tracer } from "../shared/telemetry/traces.js";
import { McpServer, type McpTool } from "./server.js";
import {
  type CtlRunner,
  type McpSession,
  readProjectFile,
  sessionFromFile,
  sessionOf,
} from "./session.js";
import { type ToolContext, tools } from "./tools.js";

/** The tools, for the session and how it asks the switchboard. */
export function mcpTools(
  session: McpSession,
  ctl: CtlRunner,
  runtime?: string,
  meter?: Pick<ToolContext, "meter" | "onMetered" | "by">,
  /** The latest chat the call answers, in place of the session's (a helper agent's, the mod's). */
  latest?: LatestChat,
): McpTool[] {
  const file = latestChatPath(session.id, runtime);
  return tools({
    ctl,
    latest: async () => (latest !== undefined ? latest : readLatestChat(file)),
    projectFile: () => readProjectFile(session),
    ...meter,
  });
}

export interface McpCommandDeps {
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  version: string;
  /** The `ctl` runner for the session. */
  ctl(session: McpSession): CtlRunner;
  input: NodeJS.ReadableStream;
  write(line: string): void;
  err(line: string): void;
  /** Its spans: a server span per request (docs/observability.md#traces). */
  tracer?: Tracer;
}

/** Serves until the client closes stdin; 2 when there is no session to act for. */
export async function mcpCommand(deps: McpCommandDeps): Promise<number> {
  const session = sessionOf(deps.env, deps.cwd);
  const file = deps.env.TELECLAUDE_SESSION_FILE;
  let serverTools: McpTool[];
  if (session !== undefined) {
    serverTools = mcpTools(session, deps.ctl(session));
  } else if (file !== undefined && file !== "") {
    serverTools = lazyTools(file, deps);
  } else {
    deps.err(
      "teleclaude mcp: no session to act for (CLAUDE_CODE_SESSION_ID, TELECLAUDE_SESSION_ID or TELECLAUDE_SESSION_FILE); the harness starts it",
    );
    return 2;
  }
  const server = new McpServer(serverTools, {
    write: deps.write,
    log: (line) => deps.err(`teleclaude mcp: ${line}`),
    info: { name: "teleclaude", version: deps.version },
    ...(deps.tracer !== undefined && { tracer: deps.tracer }),
  });
  const pending = new Set<Promise<void>>();
  for await (const line of createInterface({
    input: deps.input,
    crlfDelay: Number.POSITIVE_INFINITY,
  })) {
    // Calls answer as they finish: a slow one holds up no other.
    const handled = server.handle(line).finally(() => pending.delete(handled));
    pending.add(handled);
  }
  await Promise.all(pending);
  return 0;
}

/** The tools for a session named by the runner's file: read at each call, as it may change. */
function lazyTools(
  file: string,
  deps: Pick<McpCommandDeps, "env" | "cwd" | "ctl">,
  runtime?: string,
): McpTool[] {
  const current = () => sessionFromFile(file, deps.cwd, deps.env.TELECLAUDE_NAME);
  return tools({
    ctl: async (args, options) => {
      const session = await current();
      return session === undefined
        ? { ok: false, error: "no-session", message: "the session has not started yet" }
        : deps.ctl(session)(args, options);
    },
    latest: async () => {
      const session = await current();
      return session === undefined
        ? undefined
        : readLatestChat(latestChatPath(session.id, runtime));
    },
  });
}

/** `teleclaude mcp list`: the tools' definitions, as one JSON line (the plugin registers them). */
export function mcpList(write: (line: string) => void): number {
  // Definitions only: no session, and nothing is called.
  const none = { id: "", project: "" };
  const list = mcpTools(none, async () => ({ ok: false })).map(
    ({ name, description, inputSchema }) => ({ name, description, inputSchema }),
  );
  write(JSON.stringify({ ok: true, tools: list }));
  return 0;
}

export interface McpCallDeps {
  ctl(session: McpSession): CtlRunner;
  /** The call's arguments: JSON on stdin. */
  readInput(): Promise<string>;
  write(line: string): void;
  /** Its span: the call's, as the server's (docs/observability.md#traces). */
  tracer?: Tracer;
}

/**
 * `teleclaude mcp call <tool>`: one call for a session, as the plugin's mod passes its calls
 * on in Claude Code (one call per process). Prints `{"ok":true,"text":...,"isError"?:true}`, or
 * `{"ok":false,"message":...}` when there is no such call to make. With the session's meter
 * (`meter`), a request that makes a message carries it, and the line says how that request went
 * (`metered`: its bot, and its error when it failed), so the mod keeps a meter that was lost.
 * `latest` (JSON) is the latest chat the call answers in place of the session's: the mod's
 * helper agent's latest message, which `reply` answers.
 */
export async function mcpCall(
  call: {
    tool: string;
    session: McpSession;
    meter?: string;
    by?: "delegate" | "agent";
    latest?: string;
  },
  deps: McpCallDeps,
): Promise<number> {
  let latest: LatestChat | undefined;
  if (call.latest !== undefined) {
    try {
      latest = latestChatOf(JSON.parse(call.latest));
    } catch {
      latest = undefined;
    }
    if (latest === undefined) {
      deps.write(JSON.stringify({ ok: false, message: "--latest must be a latest chat as JSON" }));
      return 1;
    }
  }
  let metered: { bot?: string; error?: string } | undefined;
  const tool = mcpTools(
    call.session,
    deps.ctl(call.session),
    undefined,
    {
      ...(call.meter !== undefined && { meter: call.meter }),
      ...(call.by !== undefined && { by: call.by }),
      onMetered: (reply, bot) => {
        const replyBot = typeof reply.bot === "string" ? reply.bot : bot;
        metered = {
          ...(replyBot !== undefined && { bot: replyBot }),
          ...(!reply.ok && { error: reply.error ?? "failed" }),
        };
      },
    },
    latest,
  ).find((entry) => entry.name === call.tool);
  if (tool === undefined) {
    deps.write(JSON.stringify({ ok: false, message: `no tool ${call.tool}` }));
    return 1;
  }
  let args: unknown;
  try {
    const text = (await deps.readInput()).trim();
    args = text === "" ? {} : JSON.parse(text);
  } catch {
    deps.write(JSON.stringify({ ok: false, message: "the arguments on stdin must be JSON" }));
    return 1;
  }
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    deps.write(JSON.stringify({ ok: false, message: "the arguments must be an object" }));
    return 1;
  }
  const result = await tracedCall(deps.tracer, tool.name, async () => {
    try {
      return await tool.call(args as Record<string, unknown>);
    } catch (error) {
      return { text: `${tool.name} failed: ${(error as Error).message}`, isError: true };
    }
  });
  deps.write(
    JSON.stringify({
      ok: true,
      text: result.text,
      ...(result.isError === true && { isError: true }),
      ...(metered !== undefined && { metered }),
    }),
  );
  return 0;
}

/**
 * A call in a server span as the MCP server's (`tools/call <tool>`), failed with `tool_error` when
 * the tool failed; never its arguments or its text. Not tracing: a plain call.
 */
async function tracedCall(
  tracer: Tracer | undefined,
  tool: string,
  call: () => Promise<{ text: string; isError?: boolean }>,
): Promise<{ text: string; isError?: boolean }> {
  if (tracer === undefined || !tracer.enabled) {
    return call();
  }
  const span = tracer.start(`tools/call ${tool}`, {
    kind: "server",
    attributes: {
      "mcp.method.name": "tools/call",
      "network.transport": "pipe",
      "gen_ai.tool.name": tool,
      "gen_ai.operation.name": "execute_tool",
    },
  });
  try {
    const result = await tracer.run(span, call);
    if (result.isError === true) {
      span.setAttribute("error.type", "tool_error");
      span.fail("tool_error");
    }
    return result;
  } finally {
    span.end();
  }
}
