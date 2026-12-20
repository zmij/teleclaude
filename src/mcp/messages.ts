/**
 * `edit`, `forward` and `send_media`, moved over from the plugin's mod
 * (docs/design/harness-adapters.md#the-mcp-server) with its names, descriptions, schemas and
 * output. Each makes a Telegram message, so each carries the session's meter as `send` does.
 */

import type { LatestChat } from "../shared/latest-chat.js";
import type { OwnMessageOutcome, SendOutcome } from "../shared/protocol.js";
import {
  BUTTONS_SCHEMA,
  ephemeralArgs,
  FORMAT_SCHEMA,
  isLatestChat,
  LINK_PREVIEW_SCHEMA,
  meteredCtl,
  ONCE_SCHEMA,
  REPLY_TO_SCHEMA,
  replyArgs,
  type SendContext,
  sentLabel,
  WHO_SCHEMA,
} from "./send.js";
import type { McpTool, ToolResult } from "./server.js";
import type { CtlReply } from "./session.js";

type Definition = Pick<McpTool, "name" | "description" | "inputSchema">;

const EDIT_DEFINITION: Definition = {
  name: "edit",
  description:
    "Change one of the bot's own Telegram messages (never anyone else's): its text or " +
    "caption, its buttons, its formatting. Prefer editing one progress message over sending " +
    "many. Give message_id, or ephemeral_id for an ephemeral message; chat_id defaults to " +
    "the latest chat. The earlier text is kept in history.",
  inputSchema: {
    type: "object",
    properties: {
      message_id: { type: "integer", description: "The bot's message to change." },
      ephemeral_id: {
        type: "integer",
        description: "An ephemeral message of the bot's, by its ephemeral id.",
      },
      text: { type: "string", description: "The new text (for a text message)." },
      caption: { type: "string", description: "The new caption (for a file or picture)." },
      buttons: { ...BUTTONS_SCHEMA, description: "New buttons, replacing the old ones." },
      who: WHO_SCHEMA,
      remove_buttons: { type: "boolean", description: "Take the buttons off." },
      format: FORMAT_SCHEMA,
      link_preview: LINK_PREVIEW_SCHEMA,
      bot: { type: "string", description: "The bot; defaults to the latest one." },
      chat_id: { type: "integer", description: "Its chat; defaults to the latest one." },
    },
  },
};

const FORWARD_DEFINITION: Definition = {
  name: "forward",
  description:
    "Forward Telegram messages to another chat or forum topic through a teleclaude bot, or " +
    "copy them (copy: true) so they arrive without the 'Forwarded from' header. The source " +
    "must be a chat the bot may read (as history), the target one it may send to (as send). " +
    "Without from_chat_id it forwards from the latest chat; without chat_id, to it as well " +
    "(give thread_id for another topic of the same group).",
  inputSchema: {
    type: "object",
    properties: {
      message_ids: {
        type: "array",
        items: { type: "integer" },
        description: "1 to 100 message ids of the source chat.",
      },
      from_chat_id: {
        type: "integer",
        description: "Chat the messages are in; defaults to the latest one.",
      },
      chat_id: {
        type: "integer",
        description: "Chat to send to; defaults to the latest one.",
      },
      thread_id: { type: "integer", description: "Forum topic in the target chat." },
      copy: {
        type: "boolean",
        description: "Send copies without the 'Forwarded from' header (default: forward).",
      },
      protect: { type: "boolean", description: "Forbid forwarding and saving them." },
      silent: { type: "boolean", description: "Send without a notification sound." },
      bot: { type: "string", description: "The bot; defaults to the latest one." },
    },
    required: ["message_ids"],
  },
};

const SEND_MEDIA_DEFINITION: Definition = {
  name: "send_media",
  description:
    "Send files to Telegram: one file, or an album of 2-10 (photos and videos mixed, or only " +
    "documents, or only audio). The kind is guessed from the extension (images as photos, " +
    "mp4 as video, gif as GIF, mp3/m4a as audio, ogg as a voice message, anything else as a " +
    "document) unless given; kind sticker sends a 512 px .webp or .png as a sticker (no caption; " +
    "make one with sticker_create). Files are read when sent, up to 50 MB each; once this returns, " +
    "Telegram has them and you may delete your copies. Without chat_id it answers the chat " +
    "of the latest Telegram message.",
  inputSchema: {
    type: "object",
    properties: {
      paths: {
        type: "array",
        items: { type: "string" },
        description: "Absolute paths of the files, in order (1-10).",
      },
      kinds: {
        type: "array",
        items: {
          type: "string",
          enum: ["photo", "document", "video", "audio", "voice", "animation", "sticker"],
        },
        description: "Optional kind per path, in the same order.",
      },
      caption: { type: "string", description: "Caption (on the first file of an album)." },
      chat_id: {
        type: "integer",
        description: "Chat to send to; defaults to the latest one.",
      },
      thread_id: { type: "integer", description: "Thread or forum topic in that chat." },
      fan_out: {
        type: "string",
        description:
          "Answers the owner's @all (or a role's work every holder got) with files: the " +
          "fan_out attribute of the message. Without chat_id they go to the chat and topic " +
          "it came from, as a reply to it. When the role collects its answers, they count " +
          "as your answer: listed under your entry in the combined reply (the caption is " +
          "your answer's text) and sent as a reply to it.",
      },
      silent: { type: "boolean", description: "Send without a notification sound." },
      spoiler: { type: "boolean", description: "Blur photos, videos and GIFs until tapped." },
      notify_reactions: {
        type: "boolean",
        description: "Tell you when people react to the sent files; default no.",
      },
      to_user_id: {
        type: "integer",
        description:
          "In a group: send one file ephemerally, so only this user (and the bot) sees it " +
          "(Telegram has no ephemeral albums).",
      },
      public: {
        type: "boolean",
        description: "Answer an ephemeral message in the open chat instead of ephemerally.",
      },
      reply_to: REPLY_TO_SCHEMA,
      bot: {
        type: "string",
        description: "Bot to send through; defaults to the latest one.",
      },
      buttons: {
        ...BUTTONS_SCHEMA,
        description: `${BUTTONS_SCHEMA.description} One file only: albums take no buttons.`,
      },
      format: {
        ...FORMAT_SCHEMA,
        description: `The caption's format. ${FORMAT_SCHEMA.description}`,
      },
      once: ONCE_SCHEMA,
      who: WHO_SCHEMA,
    },
    required: ["paths"],
  },
};

const refused = (text: string): ToolResult => ({ text, isError: true });

function failed(reply: CtlReply): ToolResult {
  const message = reply.message ?? reply.error ?? "request failed";
  return refused(`teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`);
}

async function defaultBot(context: SendContext): Promise<string | undefined> {
  const bots = await context.ctl(["bots"]);
  return bots.ok && typeof bots.default === "string" ? bots.default : undefined;
}

/** The bot and chat an edit or forward of the bot's own messages is for: given, else the latest. */
export function ownMessageTarget(
  latest: LatestChat | undefined,
  bot: unknown,
  chatId: unknown,
): { bot?: string; args: string[] } {
  const named = typeof bot === "string" && bot !== "" ? bot : undefined;
  if (typeof chatId === "number") {
    const chosen = named ?? latest?.bot;
    return { ...(chosen !== undefined && { bot: chosen }), args: [`--chat=${chatId}`] };
  }
  if (latest !== undefined && (named === undefined || named === latest.bot)) {
    return { bot: latest.bot, args: [`--chat=${latest.chatId}`] };
  }
  return { ...(named !== undefined && { bot: named }), args: [] };
}

export function editTool(context: SendContext): McpTool {
  return {
    ...EDIT_DEFINITION,
    async call(input) {
      const target = ownMessageTarget(await context.latest(), input.bot, input.chat_id);
      const body = {
        ...(typeof input.message_id === "number" && { messageId: input.message_id }),
        ...(typeof input.ephemeral_id === "number" && { ephemeralId: input.ephemeral_id }),
        ...(typeof input.text === "string" && { text: input.text }),
        ...(typeof input.caption === "string" && { caption: input.caption }),
        ...(input.buttons !== undefined && { buttons: input.buttons }),
        ...(input.buttons !== undefined && typeof input.who === "string" && { who: input.who }),
        ...(input.remove_buttons === true && { removeButtons: true }),
        ...(typeof input.format === "string" && { format: input.format }),
        ...(input.link_preview !== undefined && { linkPreview: input.link_preview }),
      };
      const bot = target.bot ?? (await defaultBot(context));
      const result = await meteredCtl(context, ["edit", ...target.args], bot, JSON.stringify(body));
      const own = result.own as OwnMessageOutcome | undefined;
      if (!result.ok || own === undefined) {
        return failed(result);
      }
      return {
        text:
          `teleclaude: ${own.summary}.` +
          (own.formatFallback !== undefined ? ` Not formatted: ${own.formatFallback}.` : ""),
      };
    },
  };
}

export function forwardTool(context: SendContext): McpTool {
  return {
    ...FORWARD_DEFINITION,
    async call(input) {
      const ids = Array.isArray(input.message_ids)
        ? input.message_ids.filter((id) => Number.isSafeInteger(id))
        : [];
      if (ids.length === 0) {
        return refused("message_ids must list the messages to forward");
      }
      // The target defaults to the latest chat, like send; so does the source.
      const latest = await context.latest();
      const target = ownMessageTarget(latest, input.bot, input.chat_id);
      const args = ["forward", ...target.args, `--ids=${ids.join(",")}`];
      const from =
        typeof input.from_chat_id === "number"
          ? input.from_chat_id
          : latest !== undefined && (target.bot === undefined || target.bot === latest.bot)
            ? latest.chatId
            : undefined;
      if (from !== undefined) {
        args.push(`--from-chat=${from}`);
      }
      if (typeof input.thread_id === "number") {
        args.push(`--thread=${input.thread_id}`);
      }
      for (const flag of ["copy", "protect", "silent"] as const) {
        if (input[flag] === true) {
          args.push(`--${flag}`);
        }
      }
      const bot = target.bot ?? (await defaultBot(context));
      const result = await meteredCtl(context, args, bot);
      if (!result.ok) {
        return failed(result);
      }
      const sent = (result.sent as SendOutcome | undefined)?.messageIds ?? [];
      const verb = input.copy === true ? "Copied" : "Forwarded";
      return {
        text:
          `${verb} ${ids.length} message${ids.length === 1 ? "" : "s"} via ${bot ?? "the bot"}` +
          (sent.length > 0 ? ` (sent as ${sent.map((id) => `#${id}`).join(", ")}).` : "."),
      };
    },
  };
}

export function sendMediaTool(context: SendContext): McpTool {
  return {
    ...SEND_MEDIA_DEFINITION,
    async call(input) {
      const paths = Array.isArray(input.paths)
        ? input.paths.filter((value): value is string => typeof value === "string")
        : [];
      if (paths.length === 0) {
        return refused("paths must list 1 to 10 absolute file paths");
      }
      const kinds: unknown[] = Array.isArray(input.kinds) ? input.kinds : [];
      const fanOut =
        typeof input.fan_out === "string" && input.fan_out !== "" ? input.fan_out : undefined;
      if (fanOut !== undefined && !/^fo-[0-9a-f]{12}$/.test(fanOut)) {
        return refused("fan_out must be the fan_out attribute of the @all message (fo-...)");
      }
      const body = {
        files: paths.map((path, index) => ({
          path,
          ...(typeof kinds[index] === "string" && { kind: kinds[index] }),
        })),
        ...(typeof input.caption === "string" &&
          input.caption !== "" && { caption: input.caption }),
        ...(input.silent === true && { silent: true }),
        ...(input.spoiler === true && { spoiler: true }),
        ...(input.notify_reactions === true && { notifyReactions: true }),
        ...(input.buttons !== undefined && { buttons: input.buttons }),
        ...(input.buttons !== undefined && input.once === true && { once: true }),
        ...(input.buttons !== undefined && typeof input.who === "string" && { who: input.who }),
        ...(typeof input.format === "string" &&
          input.format !== "plain" && { format: input.format }),
        ...(fanOut !== undefined && { fanOut }),
      };
      const reply = replyArgs(input.reply_to, undefined);
      if ("refused" in reply) {
        return refused(reply.refused);
      }
      if (fanOut !== undefined && reply.explicit) {
        return refused("reply_to does not go with fan_out: an answer to the @all replies to it");
      }
      const latest = await context.latest();
      const args = ["send-media", ...reply.args];
      let bot = typeof input.bot === "string" && input.bot !== "" ? input.bot : undefined;
      let toLatest = false;
      if (typeof input.chat_id === "number") {
        args.push(`--chat=${input.chat_id}`);
        if (typeof input.thread_id === "number") {
          args.push(`--thread=${input.thread_id}`);
        }
        toLatest = isLatestChat(latest, bot, input.chat_id, input.thread_id);
      } else if (latest !== undefined && (bot === undefined || bot === latest.bot)) {
        bot = latest.bot;
        toLatest = true;
      }
      // An answer to a fan-out goes where the @all came from, unless a chat is named.
      if (
        typeof input.chat_id !== "number" &&
        fanOut === undefined &&
        toLatest &&
        latest !== undefined
      ) {
        args.push(`--chat=${latest.chatId}`);
        if (latest.threadId !== undefined) {
          args.push(`--thread=${latest.threadId}`);
        }
      }
      // Ephemeral answers carry one file (Telegram has no ephemeral albums).
      args.push(
        ...ephemeralArgs(
          latest,
          input.to_user_id,
          input.public === true || paths.length > 1 || reply.explicit,
          toLatest,
        ),
      );
      bot ??= latest?.bot ?? (await defaultBot(context));
      const result = await meteredCtl(context, args, bot, JSON.stringify(body));
      if (!result.ok) {
        return failed(result);
      }
      const count = paths.length;
      const what = count === 1 ? "the file" : `${count} files`;
      const sent = result.sent as SendOutcome | undefined;
      const via = typeof result.bot === "string" ? result.bot : bot;
      if (sent?.collected !== undefined) {
        return {
          text:
            `Sent ${what} via ${via} as a reply to the combined reply, which lists them ` +
            `under your entry (the role collects its holders' answers): ${sent.collected} ` +
            "Telegram has them, so your copies can be deleted.",
        };
      }
      return {
        text: `Sent ${what} to Telegram via ${via}${sentLabel(sent)}; Telegram has them, so your copies can be deleted.`,
      };
    },
  };
}
