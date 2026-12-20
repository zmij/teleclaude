/**
 * `widget_create`, `widget_update` and `widgets`, moved over from the plugin's mod
 * (docs/design/harness-adapters.md#the-mcp-server) with their names, descriptions, schemas and
 * output. A widget helper agent's call comes with its bot (and, for widget_create, the chat of the
 * request it handles), as the mod passes it; widget_create and widget_update make messages, so
 * they carry the session's meter as send does.
 */

import type { WidgetInfo, WidgetOutcome } from "../shared/widgets.js";
import { botLabel } from "./labels.js";
import { meteredCtl, REPLY_TO_SCHEMA, replyArgs } from "./send.js";
import type { McpTool, ToolResult } from "./server.js";
import { failureText, type ToolContext, targetOf } from "./tools.js";

type Definition = Pick<McpTool, "name" | "description" | "inputSchema">;

const CREATE_DEFINITION: Definition = {
  name: "widget_create",
  description:
    "Send an HTML widget (Bot API 10.4): a small sandboxed page shown inside a message, " +
    "with no network access, drawn from two data strings you control. Write the layout to a " +
    "file first (one HTML document, inline <style>/<script>, at most 32 KB and 4 KB " +
    "compressed; it reads TelegramWidget.publicData / chatData and listens for their change " +
    "events; TelegramWidget.request(data) sends a request). The switchboard checks the sizes " +
    "and refuses an invalid layout; it never reads the layout or data otherwise. Requests " +
    "of an interactive widget come to you (or its type's handler, see widget_handler) " +
    "without subscribing; a display-only one sends none, and that can't change later. " +
    "The widget belongs to this session. Telegram shows widgets only in private chats " +
    "with the bot for now. Returns the widget id. Example layout: " +
    "examples/widgets/dashboard.html in the plugin; see docs/widgets.md.",
  inputSchema: {
    type: "object",
    properties: {
      layout_path: { type: "string", description: "Absolute path of the HTML layout file." },
      bot: {
        type: "string",
        description: "Bot to send through; defaults to the latest one.",
      },
      chat_id: {
        type: "integer",
        description: "Chat to send to; defaults to the latest one.",
      },
      thread_id: { type: "integer", description: "Topic in that chat, if any." },
      reply_to: REPLY_TO_SCHEMA,
      width: {
        type: "integer",
        description: "Width in logical pixels (200+); omit for full width.",
      },
      height: {
        type: "integer",
        description: "Height in logical pixels (50-600); omit to fit.",
      },
      public_data: {
        type: "string",
        description: "Initial public data, up to 1024 bytes (often JSON).",
      },
      chat_data: { type: "string", description: "Initial message data, up to 1024 bytes." },
      caption: { type: "string", description: "Caption under the widget." },
      type: {
        type: "string",
        description:
          "The widget's type, which picks who handles its requests (widget_handler, the " +
          "bot's widgets.types config); defaults to the layout file's name without extension.",
      },
      interactive: {
        type: "boolean",
        description:
          "Whether it sends requests (default true). false sends it display-only: Telegram " +
          "doesn't let that change later.",
      },
      inert_data: {
        type: "string",
        description:
          "What the widget shows when nobody drives it (no session attached, or stopped): " +
          "written once as its public_data, up to 1024 bytes; draw a 'closed' state from " +
          "it in your layout. Without it the last state stays.",
      },
      silent: { type: "boolean", description: "Send without a notification sound." },
    },
    required: ["layout_path"],
  },
};

const UPDATE_DEFINITION: Definition = {
  name: "widget_update",
  description:
    "Change a widget's data (public_data and/or chat_data, up to 1024 bytes each, opaque to " +
    "the switchboard); the widget redraws. At most one change a second per widget is sent: " +
    "faster changes are queued and the latest wins.",
  inputSchema: {
    type: "object",
    properties: {
      widget_id: {
        type: "integer",
        description: "The widget, as widget_create or widgets gave it.",
      },
      public_data: {
        type: "string",
        description: "New public data (empty string clears it).",
      },
      chat_data: {
        type: "string",
        description: "New message data (empty string clears it).",
      },
      bot: { type: "string", description: "The bot; defaults to the latest one." },
    },
    required: ["widget_id"],
  },
};

const WIDGETS_DEFINITION: Definition = {
  name: "widgets",
  description:
    "List the bot's widgets, or act on one: remove (deletes its message, within 48 hours of " +
    "sending), resend (sends it again, e.g. after it was deleted or scrolled away), stop " +
    "(it shows its inert data and its requests are answered empty, even while you are " +
    "attached: the way to end a widget you can no longer delete) or resume (live again). " +
    "Requests need no subscription: they come by themselves.",
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["list", "remove", "resend", "stop", "resume"],
        description: "Default list.",
      },
      widget_id: { type: "integer", description: "The widget, for every action but list." },
      bot: { type: "string", description: "The bot; defaults to the latest one." },
    },
  },
};

const refused = (text: string): ToolResult => ({ text, isError: true });

const NO_BOT = refused("no default bot for this project; name one");

/** Copies the defined values only (the switchboard validates everything again). */
function compact(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

export function widgetLine(widget: WidgetInfo | undefined): string {
  if (widget === undefined) {
    return "";
  }
  const state = widget.stopped
    ? "stopped (inert until resumed)"
    : widget.inert
      ? "inert (nobody drives it)"
      : widget.interactive
        ? "live, requests come by themselves"
        : "live";
  return (
    `widget ${widget.id} (type ${widget.type}${widget.interactive ? "" : ", display-only"}): ` +
    `message #${widget.messageId} in chat ${widget.chatId}` +
    `${widget.threadId !== undefined ? ` (topic ${widget.threadId})` : ""}, ` +
    `layout ${widget.layoutPath}, data ${widget.publicBytes}+${widget.chatBytes} bytes, ${state}, ` +
    `owned by ${widget.owner}${widget.owner !== widget.createdBy ? ` (created by ${widget.createdBy})` : ""}`
  );
}

async function create(context: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  if (typeof input.layout_path !== "string" || !input.layout_path.startsWith("/")) {
    return refused("layout_path must be the absolute path of the HTML layout you wrote");
  }
  const { bot, latest } = await targetOf(context, input.bot);
  if (bot === undefined) {
    return NO_BOT;
  }
  const chatId =
    typeof input.chat_id === "number" && Number.isSafeInteger(input.chat_id)
      ? input.chat_id
      : latest?.chatId;
  const threadId =
    typeof input.thread_id === "number"
      ? input.thread_id
      : input.chat_id === undefined
        ? latest?.threadId
        : undefined;
  const action = compact({
    kind: "create",
    layoutPath: input.layout_path,
    threadId,
    width: input.width,
    height: input.height,
    publicData: input.public_data,
    chatData: input.chat_data,
    caption: input.caption,
    type: input.type,
    interactive: input.interactive,
    inertData: input.inert_data,
    silent: input.silent === true ? true : undefined,
  });
  const reply = replyArgs(input.reply_to, undefined);
  if ("refused" in reply) {
    return refused(reply.refused);
  }
  const result = await meteredCtl(
    context,
    ["widget", ...(chatId !== undefined ? [`--chat=${chatId}`] : []), ...reply.args],
    bot,
    JSON.stringify(action),
  );
  if (!result.ok) {
    return refused(failureText(result));
  }
  const outcome = result.widget as WidgetOutcome | undefined;
  const unlinked =
    outcome?.replyFallback !== undefined ? ` Not a reply: ${outcome.replyFallback}.` : "";
  return { text: `${outcome?.summary ?? "sent"}. ${widgetLine(outcome?.widget)}${unlinked}` };
}

async function update(context: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  if (typeof input.widget_id !== "number") {
    return refused("widget_id is required");
  }
  if (input.public_data === undefined && input.chat_data === undefined) {
    return refused("give public_data, chat_data or both");
  }
  const { bot } = await targetOf(context, input.bot);
  if (bot === undefined) {
    return NO_BOT;
  }
  const result = await meteredCtl(
    context,
    ["widget"],
    bot,
    JSON.stringify(
      compact({
        kind: "update",
        widgetId: input.widget_id,
        publicData: input.public_data,
        chatData: input.chat_data,
      }),
    ),
  );
  return result.ok
    ? { text: (result.widget as WidgetOutcome | undefined)?.summary ?? "updated" }
    : refused(failureText(result));
}

async function widgets(context: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const kind = typeof input.action === "string" ? input.action : "list";
  if (!["list", "remove", "resend", "stop", "resume"].includes(kind)) {
    return refused("action must be list, remove, resend, stop or resume");
  }
  if (kind !== "list" && typeof input.widget_id !== "number") {
    return refused(`${kind} needs widget_id`);
  }
  const { bot } = await targetOf(context, input.bot);
  if (bot === undefined) {
    return NO_BOT;
  }
  const result = await context.ctl(["widget"], {
    bot,
    stdin: JSON.stringify(compact({ kind, widgetId: input.widget_id })),
  });
  if (!result.ok) {
    return refused(failureText(result));
  }
  const outcome = result.widget as WidgetOutcome | undefined;
  if (kind === "list") {
    const list = outcome?.widgets ?? [];
    return {
      text:
        list.length === 0
          ? `${botLabel(bot)} has no widgets.`
          : [`Widgets of ${botLabel(bot)}:`, ...list.map((w) => `- ${widgetLine(w)}`)].join("\n"),
    };
  }
  return { text: outcome?.summary ?? "done" };
}

export function widgetCreateTool(context: ToolContext): McpTool {
  return { ...CREATE_DEFINITION, call: (input) => create(context, input) };
}

export function widgetUpdateTool(context: ToolContext): McpTool {
  return { ...UPDATE_DEFINITION, call: (input) => update(context, input) };
}

export function widgetsTool(context: ToolContext): McpTool {
  return { ...WIDGETS_DEFINITION, call: (input) => widgets(context, input) };
}
