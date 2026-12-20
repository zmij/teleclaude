/**
 * `reply` and `escalate`, moved over from the plugin's mod
 * (docs/design/harness-adapters.md#tools-tied-to-the-mods-state) with its names, descriptions,
 * schemas and output: the delegate agent's answer to the message it handles, and a sandbox
 * session's request to the bot's owner. The agent a call answers for is the mod's: it passes the
 * agent's bot and latest message with the call (`teleclaude mcp call --latest=…`), and keeps the
 * delegate agent's escalations to the main session itself.
 */

import type { SendOutcome } from "../shared/protocol.js";
import { meteredCtl, type SendContext, sentLabel } from "./send.js";
import type { McpTool, ToolResult } from "./server.js";
import type { CtlReply } from "./session.js";

const refused = (text: string): ToolResult => ({ text, isError: true });

function failed(reply: CtlReply): ToolResult {
  const message = reply.message ?? reply.error ?? "request failed";
  return refused(`teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`);
}

/** The bot: the one named, else the latest chat's, else the project's default. */
async function botOf(context: SendContext, requested: unknown): Promise<string | undefined> {
  if (typeof requested === "string" && requested !== "") {
    return requested;
  }
  const latest = await context.latest();
  if (latest !== undefined) {
    return latest.bot;
  }
  const bots = await context.ctl(["bots"]);
  return bots.ok && typeof bots.default === "string" ? bots.default : undefined;
}

export function replyTool(context: SendContext): McpTool {
  return {
    name: "reply",
    description:
      "Delegate agent only: answer the Telegram message you are handling (plain text). " +
      "Without chat_id it answers the latest message's chat and thread.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        chat_id: { type: "integer" },
        thread_id: { type: "integer" },
        silent: { type: "boolean", description: "Send without a notification sound." },
      },
      required: ["text"],
    },
    async call(input) {
      const text = typeof input.text === "string" ? input.text : "";
      if (text.trim() === "") {
        return refused("text must not be empty");
      }
      const bot = await botOf(context, input.bot);
      if (bot === undefined) {
        return refused("no default bot for this project; name one");
      }
      const found = await context.latest();
      const latest = found?.bot === bot ? found : undefined;
      const explicit = typeof input.chat_id === "number";
      const chatId = explicit ? (input.chat_id as number) : latest?.chatId;
      const threadId = explicit
        ? typeof input.thread_id === "number"
          ? input.thread_id
          : undefined
        : latest?.threadId;
      const args = ["send"];
      if (input.silent === true) {
        args.push("--silent");
      }
      if (chatId !== undefined) {
        args.push(`--chat=${chatId}`);
      }
      if (threadId !== undefined) {
        args.push(`--thread=${threadId}`);
      }
      // An answer to an ephemeral message goes back ephemerally.
      if (latest?.ephemeral !== undefined && chatId === latest.chatId) {
        args.push(
          `--to-user=${latest.ephemeral.userId}`,
          `--reply-to-ephemeral=${latest.ephemeral.id}`,
        );
      }
      const result = await meteredCtl(context, args, bot, text);
      return result.ok
        ? { text: `Sent${sentLabel(result.sent as SendOutcome | undefined)}.` }
        : failed(result);
    },
  };
}

export function escalateTool(context: SendContext): McpTool {
  return {
    name: "escalate",
    description:
      "Delegate agent: pass the Telegram message you are handling to the developer's main " +
      "session, with a one-line summary of what is needed. A sandbox session: ask the bot's " +
      "owner for something its sandbox lacks (another repository, a chat, more apps, a " +
      "settings change); the owner decides, and the answer comes as a message.",
    inputSchema: {
      type: "object",
      properties: { summary: { type: "string" } },
      required: ["summary"],
    },
    async call(input) {
      // A sandbox session's own escalate: a request the owner decides (docs/design/sandboxes.md).
      // The switchboard refuses it to any other session.
      const summary = String(input.summary ?? "").trim();
      if (summary === "") {
        return refused("say what you ask the owner for (summary)");
      }
      const bot = await botOf(context, input.bot);
      if (bot === undefined) {
        return refused("no default bot for this project; name one");
      }
      const result = await context.ctl(["owner-request"], { bot, stdin: summary });
      const request = result.ownerRequest as { requestId: number } | undefined;
      return result.ok && request !== undefined
        ? {
            text:
              `Asked the owner (request ${request.requestId}); their answer will come ` +
              "as a message. The creator's DM shows it waiting for the owner's approval.",
          }
        : failed(result);
    },
  };
}
