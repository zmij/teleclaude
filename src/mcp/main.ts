/**
 * `teleclaude mcp`: the MCP server over stdin and stdout, for the session the harness started it
 * in. Its tools come over from the plugin's mod in batches (docs/design/harness-adapters.md#the-mcp-server);
 * until then it lists none.
 */

import { createInterface } from "node:readline";
import { McpServer, type McpTool } from "./server.js";
import { type CtlRunner, type McpSession, sessionOf } from "./session.js";

/** The tools, for the session and how it asks the switchboard. None yet. */
export function mcpTools(_session: McpSession, _ctl: CtlRunner): McpTool[] {
  return [];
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
