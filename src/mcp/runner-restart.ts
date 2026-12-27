/**
 * `runner_restart`: asks a runner to restart itself in its own place (docs/running-as-a-service.md,
 * `/restart_runner`), the runner of the session it names or the caller's own. It is one of
 * teleclaude's owner-only tools: the switchboard lists it (`extensions`, `ownerTools`) only to the
 * owner's own sessions, never a sandbox's or an untrusted OS user's, so the MCP server serves it
 * to those alone, as it does the extensions' tools; the switchboard refuses the request from the
 * others either way.
 */

import type { RunnerRestartResult } from "../shared/protocol.js";
import type { McpTool, ToolResult, ToolSchema } from "./server.js";
import type { CtlRunner } from "./session.js";

export const RUNNER_RESTART_TOOL = "runner_restart";

export const RUNNER_RESTART_DEFINITION: Pick<McpTool, "name" | "description" | "inputSchema"> = {
  name: RUNNER_RESTART_TOOL,
  description:
    "Restart a teleclaude runner (teleclaude run) in its own place, with every session in it " +
    "resumed: on the installed teleclaude version, its config read again. Only on the owner's " +
    "word: it disrupts every session the runner runs. when: idle (the default) restarts once " +
    "every session in it is idle, as /restart_runner; now restarts at once, cutting any running " +
    "turn (claude gets the stop timeout to finish it), and the owner is offered to go on with " +
    "the cut turn once it is back. session: a session on the bot, by name or identity, whose " +
    "runner restarts; default this session's own. On its own runner with now, this session's " +
    "turn is cut too: the answer comes first, then the restart.",
  inputSchema: {
    type: "object",
    properties: {
      session: {
        type: "string",
        description:
          "The session whose runner restarts, by name or identity; default this session's own.",
      },
      when: {
        type: "string",
        enum: ["idle", "now"],
        description:
          "idle (default): once every session in the runner is idle; now: at once, cutting any running turn.",
      },
      bot: {
        type: "string",
        description: "The bot to ask, when this session is attached to several.",
      },
    },
  } as ToolSchema,
};

/** What the answer says. */
export function describeRestart(result: RunnerRestartResult, when: "idle" | "now"): string {
  const whose = result.self ? "This session's runner" : `${result.session}'s runner`;
  const runner = `${whose} (${result.runner})`;
  switch (result.outcome) {
    case "stopping":
      return `${runner} is already stopping or restarting; nothing more to do.`;
    case "later":
      return `${runner} restarts once every session in it is idle${result.self ? ", this one included: after this turn" : ""}.`;
    case "now":
      if (when === "idle") {
        return `${runner} is restarting now: nothing was running in it.`;
      }
      return result.self
        ? `${runner} is restarting now. This turn is cut: claude gets the stop timeout to finish it, then the runner restarts and the owner is offered to go on with the cut turn. Stop here.`
        : `${runner} is restarting now; any running turn in it is cut and offered to the owner again once it is back.`;
  }
}

/** A call of the tool, through `bot` (the caller picked it among those that list the tool). */
export async function callRunnerRestart(
  ctl: CtlRunner,
  bot: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const { session, when = "idle" } = args;
  if (session !== undefined && (typeof session !== "string" || session.trim() === "")) {
    return { text: "teleclaude: session must name a session", isError: true };
  }
  if (when !== "idle" && when !== "now") {
    return { text: "teleclaude: when must be idle or now", isError: true };
  }
  const reply = await ctl(
    [
      "runner-restart",
      `--when=${when}`,
      ...(typeof session === "string" ? [`--target=${session.trim()}`] : []),
    ],
    { bot },
  );
  const result = reply.runnerRestart as RunnerRestartResult | undefined;
  if (!reply.ok || result === undefined) {
    const message = reply.message ?? reply.error ?? "the runner did not restart";
    return { text: `teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`, isError: true };
  }
  return { text: describeRestart(result, when) };
}
