/**
 * `teleclaude mcp`: the MCP server over stdin and stdout, for the session the harness started it
 * in. Its tools come over from the plugin's mod in batches (docs/design/harness-adapters.md#the-mcp-server).
 */

import { createInterface } from "node:readline";
import { latestChatPath, readLatestChat } from "../shared/latest-chat.js";
import { McpServer, type McpTool } from "./server.js";
import { type CtlRunner, type McpSession, sessionOf } from "./session.js";
import { type ToolContext, tools } from "./tools.js";

/** The tools, for the session and how it asks the switchboard. */
export function mcpTools(
  session: McpSession,
  ctl: CtlRunner,
  runtime?: string,
  meter?: Pick<ToolContext, "meter" | "onMetered">,
): McpTool[] {
  const file = latestChatPath(session.id, runtime);
  return tools({ ctl, latest: () => readLatestChat(file), ...meter });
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
}

/** Serves until the client closes stdin; 2 when there is no session to act for. */
export async function mcpCommand(deps: McpCommandDeps): Promise<number> {
  const session = sessionOf(deps.env, deps.cwd);
  if (session === undefined) {
    deps.err(
      "teleclaude mcp: no session to act for (CLAUDE_CODE_SESSION_ID or TELECLAUDE_SESSION_ID); the harness starts it",
    );
    return 2;
  }
  const server = new McpServer(mcpTools(session, deps.ctl(session)), {
    write: deps.write,
    log: (line) => deps.err(`teleclaude mcp: ${line}`),
    info: { name: "teleclaude", version: deps.version },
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
}

/**
 * `teleclaude mcp call <tool>`: one call for a session, as the plugin's mod passes its calls
 * on in Claude Code (one call per process). Prints `{"ok":true,"text":...,"isError"?:true}`, or
 * `{"ok":false,"message":...}` when there is no such call to make. With the session's meter
 * (`meter`), a request that makes a message carries it, and the line says how that request went
 * (`metered`: its bot, and its error when it failed), so the mod keeps a meter that was lost.
 */
export async function mcpCall(
  call: { tool: string; session: McpSession; meter?: string },
  deps: McpCallDeps,
): Promise<number> {
  let metered: { bot?: string; error?: string } | undefined;
  const tool = mcpTools(call.session, deps.ctl(call.session), undefined, {
    ...(call.meter !== undefined && { meter: call.meter }),
    onMetered: (reply, bot) => {
      const replyBot = typeof reply.bot === "string" ? reply.bot : bot;
      metered = {
        ...(replyBot !== undefined && { bot: replyBot }),
        ...(!reply.ok && { error: reply.error ?? "failed" }),
      };
    },
  }).find((entry) => entry.name === call.tool);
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
  let result: { text: string; isError?: boolean };
  try {
    result = await tool.call(args as Record<string, unknown>);
  } catch (error) {
    result = { text: `${tool.name} failed: ${(error as Error).message}`, isError: true };
  }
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
