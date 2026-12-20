/**
 * `delegate`, moved over from the plugin's mod (docs/design/harness-adapters.md#the-mcp-server)
 * with its name, description, schema and output. The session's choice is its `delegation`
 * setting, which the switchboard keeps in the bot's store (`session-setting`) and tells the
 * session about; the harness's side (the mod) runs the helpers it names. The switchboard is told
 * the mode and the first helper's model (`delegation`), as before.
 */

import type { McpTool, ToolResult } from "./server.js";
import { failureText, type ToolContext, targetOf } from "./tools.js";

const MODES = ["off", "triage", "delegate", "delegate+triage"] as const;
type Mode = (typeof MODES)[number];

/** How a session delegates a bot's messages, as it asked for it (the `delegation` setting). */
export interface DelegationChoice {
  mode: Exclude<Mode, "off">;
  model?: string;
  instructions?: string;
  replaceInstructions?: boolean;
  escalation: "message" | "tool";
}

const DEFINITION: Pick<McpTool, "name" | "description" | "inputSchema"> = {
  name: "delegate",
  description:
    "Let cheaper helpers handle a teleclaude bot's routine Telegram messages while you work, " +
    "or take them back. Modes: off (all messages come to you), triage (a small model answers " +
    "routine messages, the rest come to you), delegate (a background helper agent answers what " +
    "its instructions allow and escalates the rest to you), delegate+triage (routine messages " +
    "go to the delegate, the rest straight to you). Defaults come from the bot's configuration " +
    "(delegation: mode, and a triage: and delegate: definition each) and the project's " +
    ".claude/teleclaude.md (optional); instructions add to those (what the helpers may handle " +
    "themselves), or replace them with replace_instructions; model replaces both helpers' models.",
  inputSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: [...MODES] },
      bot: {
        type: "string",
        description: "The bot; defaults to the latest one, else the default bot.",
      },
      model: { type: "string", description: "Model for the helpers, e.g. haiku." },
      instructions: { type: "string", description: "Instructions for this session." },
      replace_instructions: {
        type: "boolean",
        description:
          "Use only these instructions, instead of adding them to the configured and project ones.",
      },
      escalation: {
        type: "string",
        enum: ["message", "tool"],
        description:
          "How the agent escalates: message (default; it messages you directly) or tool " +
          "(through teleclaude, for setups where agents cannot message the main session).",
      },
    },
    required: ["mode"],
  },
};

const refused = (text: string): ToolResult => ({ text, isError: true });

interface Helper {
  model?: string;
  handoff?: readonly { role: string }[];
}

/** Records the session's delegation with the switchboard (null: none). */
async function remember(
  context: ToolContext,
  bot: string,
  choice: DelegationChoice | null,
): Promise<ToolResult | undefined> {
  const written = await context.ctl(["session-setting", "--key=delegation", "--set"], {
    bot,
    stdin: JSON.stringify(choice),
  });
  return written.ok ? undefined : refused(failureText(written));
}

/** Stops delegating: the switchboard is told, and the session's choice dropped. */
async function stop(context: ToolContext, bot: string): Promise<ToolResult> {
  const had = await context.ctl(["session-setting", "--key=delegation"], { bot });
  await context.ctl(["delegation", "--mode=off"], { bot });
  const failed = await remember(context, bot, null);
  if (failed !== undefined) {
    return failed;
  }
  return {
    text:
      had.ok && had.setting !== null && had.setting !== undefined
        ? `Stopped delegating ${bot}; its messages come to this session again.`
        : `${bot} was not delegating; its messages come to this session.`,
  };
}

async function delegate(context: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  // Without a mode (the plugin's /teleclaude delegate), the config's.
  const asked = (MODES as readonly unknown[]).includes(input.mode)
    ? (input.mode as Mode)
    : undefined;
  if (asked === undefined && input.mode !== undefined) {
    const renamed = input.mode === "agent" || input.mode === "agent+triage";
    return refused(
      renamed
        ? `mode ${input.mode} is now ${input.mode === "agent" ? "delegate" : "delegate+triage"}`
        : `mode must be one of ${MODES.join(", ")}`,
    );
  }
  const { bot } = await targetOf(context, input.bot);
  if (bot === undefined) {
    return refused("no default bot for this project; name one");
  }
  if (asked === "off") {
    return stop(context, bot);
  }
  const instructions =
    typeof input.instructions === "string" && input.instructions.trim() !== ""
      ? input.instructions.trim()
      : undefined;
  const model = typeof input.model === "string" && input.model !== "" ? input.model : undefined;
  const escalation = input.escalation === "tool" ? "tool" : "message";
  const replace = input.replace_instructions === true;
  if (replace && instructions === undefined) {
    return refused("teleclaude: replace_instructions needs instructions to use instead");
  }
  // The project's instructions are not needed when the session replaces them.
  const project = replace ? { where: "" } : ((await context.projectFile?.()) ?? { where: "" });
  if ("error" in project && project.error !== undefined) {
    return refused(`teleclaude: ${project.error}`);
  }
  const text = "text" in project ? project.text : undefined;
  const settings = await context.ctl(
    text === undefined
      ? ["delegate-settings"]
      : ["delegate-settings", `--project-file=${project.where}`],
    { bot, ...(text !== undefined && { stdin: text }) },
  );
  if (!settings.ok) {
    return refused(
      `teleclaude: ${settings.message ?? settings.error ?? "cannot read the delegation settings"}`,
    );
  }
  const configured = settings.mode as Mode | undefined;
  const mode =
    asked ?? (configured !== undefined && MODES.includes(configured) ? configured : "delegate");
  if (mode === "off") {
    return stop(context, bot);
  }
  const delegateModel = model ?? (settings.delegate as Helper | undefined)?.model ?? "haiku";
  const triage = settings.triage as Helper | undefined;
  const triageModel = model ?? triage?.model ?? "haiku";
  const recorded = await context.ctl(
    ["delegation", `--mode=${mode}`, `--model=${mode === "triage" ? triageModel : delegateModel}`],
    { bot },
  );
  if (!recorded.ok) {
    return refused(
      `teleclaude: ${recorded.message ?? recorded.error ?? "cannot delegate"} (connect ${bot} first)`,
    );
  }
  const failed = await remember(context, bot, {
    mode,
    ...(model !== undefined && { model }),
    ...(instructions !== undefined && { instructions }),
    ...(replace && { replaceInstructions: true }),
    escalation,
  });
  if (failed !== undefined) {
    return failed;
  }
  const models =
    mode === "triage"
      ? triageModel
      : mode === "delegate" || triageModel === delegateModel
        ? delegateModel
        : `${delegateModel}, triage ${triageModel}`;
  const handoff = triage?.handoff ?? [];
  return {
    text: `Delegating ${bot}: ${mode} on ${models}.${
      mode === "triage"
        ? " Routine messages are answered by the model, the rest come here."
        : mode === "delegate"
          ? " The delegate answers what its instructions allow and escalates the rest here."
          : " Routine messages go to the delegate, the rest come here."
    }${
      mode !== "delegate" && handoff.length > 0
        ? ` Triage hands what belongs to ${handoff.map((entry) => entry.role).join(", ")} to that role's session (when one is available).`
        : ""
    }`,
  };
}

export function delegateTool(context: ToolContext): McpTool {
  return { ...DEFINITION, call: (input) => delegate(context, input) };
}
