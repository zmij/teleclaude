/**
 * `send`, moved over from the plugin's mod (docs/design/harness-adapters.md#the-mcp-server), with
 * the options it shares with the tools that post to Telegram. Its name, description, schema and
 * output are the mod's.
 *
 * A send carries the session's meter when the mod passes one (`ToolContext.meter`): what the
 * session spent since its last message, reported with it.
 */

import type { LatestChat } from "../shared/latest-chat.js";
import type { SendOutcome } from "../shared/protocol.js";
import type { McpTool, ToolResult } from "./server.js";
import type { CtlReply, CtlRunner } from "./session.js";

/** What `send` needs: `ctl` as the session, where its replies go, and the meter to carry. */
export interface SendContext {
  ctl: CtlRunner;
  latest(): Promise<LatestChat | undefined>;
  /** The meter (`--meter=…`, the mod's) the session's next message carries. */
  meter?: string;
  /** Told of the request that carried the meter: the mod gives it back when it was lost. */
  onMetered?(reply: CtlReply, bot: string | undefined): void;
}

/** The reply_to option of the tools that post to Telegram (docs/messages.md#replies). */
export const REPLY_TO_SCHEMA = {
  oneOf: [{ type: "integer" }, { type: "boolean" }],
  description:
    "The message this replies to. By default, in groups (forum topics too), an answer replies " +
    "to the message you are answering: the latest one delivered to you in that chat (and " +
    "thread), while it is recent (10 minutes) and you have not posted there since; in private " +
    "chats only when other messages came after it there (an interleaved conversation). A message id of the target chat replies " +
    "to that one (any sender, peer bots too; the topic is kept); true, to the latest delivered " +
    "one even when the default would not; false, to none (a new topic, a status post). A " +
    "message that is gone is no error: it goes without the reply link, and the result says so.",
};

/** The JSON Schema of the buttons option on send and send_media. */
export const BUTTONS_SCHEMA = {
  type: "array",
  description:
    "Buttons under the message: rows (top to bottom) of buttons (left to right), at most 8 per " +
    'row and 100 in all. A button is {"text":"Yes","label":"yes"} (pressing it tells you the ' +
    "label; label defaults to the text; toast: a short notice shown to the presser), " +
    '{"text":"Open PR","url":"https://…"} (a link), {"text":"Copy","copy":"text to copy"}, or ' +
    '{"text":"Open board","app":"board"} (opens that Mini App: inside Telegram in a private ' +
    "chat; in a group a press sends the presser their own entry link). Any button may have " +
    'style ("danger" red, "success" green, "primary" blue) and icon (a custom emoji\'s id, ' +
    "digits as text, shown before the text: only for bots with a Fragment username, or when " +
    "the bot's owner has Telegram Premium). " +
    'Only presses by people with access reach you; who:"owner" (on the message or one button) ' +
    "lets only the owner's presses through. Use them for quick choices from the person " +
    "you are talking to; use a poll to collect several people's votes.",
  items: {
    type: "array",
    items: {
      type: "object",
      properties: {
        text: { type: "string" },
        label: { type: "string" },
        toast: { type: "string" },
        reply: { type: "string" },
        who: { type: "string", enum: ["owner", "access"] },
        url: { type: "string" },
        copy: { type: "string" },
        app: { type: "string" },
        icon: { type: "string", pattern: "^[0-9]{1,20}$" },
        style: { type: "string", enum: ["danger", "success", "primary"] },
      },
      required: ["text"],
    },
  },
};

/** The format option of send, send_media and edit. */
export const FORMAT_SCHEMA = {
  type: "string",
  enum: ["plain", "markdown", "html"],
  description:
    "How the text is written (default plain). markdown: **bold**, *italic*, ~~strike~~, " +
    "||spoiler||, `code`, ```fenced code```, [link](https://…), > quoted lines. html: Telegram's " +
    "tags (b, i, u, s, tg-spoiler, a href, code, pre, blockquote). If the formatting is not " +
    "valid, the text goes out plain and the result says so.",
};

/** The link preview option of send and edit. */
export const LINK_PREVIEW_SCHEMA = {
  description:
    'Link preview for the first link: false hides it; {"url":"https://…","above":true,"large":true} ' +
    "picks another link, shows it above the text, or makes it large. Default: Telegram's preview.",
  oneOf: [
    { type: "boolean" },
    {
      type: "object",
      properties: {
        url: { type: "string" },
        above: { type: "boolean" },
        large: { type: "boolean" },
      },
    },
  ],
};

/** The who option that goes with buttons. */
export const WHO_SCHEMA = {
  type: "string",
  enum: ["owner", "access"],
  description:
    "Whose presses count (default access: anyone with access). owner: only the bot's owner; " +
    "anyone else is told so, and their press does not reach you (button_presses still lists it). " +
    "A button's own who overrides it.",
};

/** The once option that goes with buttons. */
export const ONCE_SCHEMA = {
  type: "boolean",
  description:
    "Remove the buttons after the first press by someone with access (default: they stay).",
};

const SEND_DEFINITION: Pick<McpTool, "name" | "description" | "inputSchema"> = {
  name: "send",
  description:
    "Send a text message to Telegram through a teleclaude bot this session is connected to " +
    "(/teleclaude connect). Without chat_id it replies to the chat (and thread) of the latest " +
    "Telegram message, through the bot it came from; without any message yet, to the owner of " +
    "the default bot. Use it to answer messages that arrived from Telegram.",
  inputSchema: {
    type: "object",
    properties: {
      text: { type: "string", description: "The message text (plain text)." },
      bot: {
        type: "string",
        description: "Bot to send through; defaults to the latest one.",
      },
      chat_id: {
        type: "integer",
        description: "Telegram chat to send to; defaults to the latest one.",
      },
      thread_id: {
        type: "integer",
        description: "Thread or forum topic in that chat, if any.",
      },
      fan_out: {
        type: "string",
        description:
          "Answers the owner's @all (or a role's work every holder got): the fan_out " +
          "attribute of the message. Without chat_id it goes to the chat and topic it came " +
          "from, as a reply to it. When the role collects its answers (the message says " +
          "so), the answer is kept and posted with the others' as one reply, and an empty " +
          "text is a pass.",
      },
      notify_reactions: {
        type: "boolean",
        description:
          "Tell you when people react to this message (e.g. to approve with 👍); default no.",
      },
      to_user_id: {
        type: "integer",
        description:
          "In a group: send ephemerally, so only this user (and the bot) sees it. Answers to an " +
          "ephemeral message go back ephemerally by default.",
      },
      public: {
        type: "boolean",
        description: "Answer an ephemeral message in the open chat instead of ephemerally.",
      },
      buttons: BUTTONS_SCHEMA,
      once: ONCE_SCHEMA,
      who: WHO_SCHEMA,
      format: FORMAT_SCHEMA,
      link_preview: LINK_PREVIEW_SCHEMA,
      pin: {
        type: "boolean",
        description: "Pin the message in the chat (in groups the bot needs the pin right).",
      },
      reply_to: REPLY_TO_SCHEMA,
      quote: {
        type: "string",
        description:
          "Quote this part of the replied message (its exact text, up to 1024 characters); " +
          "with reply_to. If Telegram refuses it, the reply goes without the quote.",
      },
      silent: {
        type: "boolean",
        description:
          "Send without a notification sound (still delivered and shown): for progress " +
          "pings and other updates nobody needs to hear.",
      },
    },
    required: ["text"],
  },
};

/**
 * The ctl options for a tool's reply_to (a message id, true for the latest delivered message,
 * false for none) and quote; `explicit` when it names a message to reply to (such an answer is
 * public). Absent: the switchboard's default.
 */
export function replyArgs(
  replyTo: unknown,
  quote: unknown,
): { args: string[]; explicit: boolean } | { refused: string } {
  const args: string[] = [];
  let explicit = false;
  if (replyTo === false) {
    args.push("--reply-to-message=none");
  } else if (replyTo === true) {
    args.push("--reply-to-message=latest");
    explicit = true;
  } else if (typeof replyTo === "number" && Number.isSafeInteger(replyTo) && replyTo > 0) {
    args.push(`--reply-to-message=${replyTo}`);
    explicit = true;
  } else if (replyTo !== undefined) {
    return { refused: "reply_to must be a message id, true (the latest message) or false (none)" };
  }
  if (typeof quote === "string" && quote !== "") {
    if (replyTo === false) {
      return { refused: "quote needs a reply: leave reply_to out, or give it" };
    }
    if (replyTo === undefined) {
      // A quote needs a message: the default one, named.
      args.push("--reply-to-message=latest");
      explicit = true;
    }
    args.push(`--quote=${quote}`);
  }
  return { args, explicit };
}

/** The ctl options for a format and link preview from a tool input (checked again by ctl). */
export function formatArgs(format: unknown, linkPreview: unknown): string[] {
  const args: string[] = [];
  if (typeof format === "string" && format !== "plain") {
    args.push(`--format=${format}`);
  }
  if (linkPreview !== undefined) {
    args.push(`--link-preview=${JSON.stringify(linkPreview)}`);
  }
  return args;
}

/**
 * Whether an explicit chat (and thread) is where the latest Telegram message came from, through
 * the same bot: an answer to it, like a send without chat_id.
 */
export function isLatestChat(
  latest: LatestChat | undefined,
  bot: string | undefined,
  chatId: number,
  threadId: unknown,
): boolean {
  if (latest === undefined || chatId !== latest.chatId) {
    return false;
  }
  if (bot !== undefined && bot !== latest.bot) {
    return false;
  }
  const thread = typeof threadId === "number" ? threadId : undefined;
  return thread === latest.threadId;
}

/**
 * Arguments that make a send ephemeral: to `toUserId` when given, else, for an answer to the
 * latest message (`toLatest`) when that was ephemeral, back to its sender as a reply to it;
 * `asPublic` turns that default off.
 */
export function ephemeralArgs(
  latest: LatestChat | undefined,
  toUserId: unknown,
  asPublic: boolean,
  toLatest: boolean,
): string[] {
  if (typeof toUserId === "number" && Number.isSafeInteger(toUserId)) {
    return [`--to-user=${toUserId}`];
  }
  const ephemeral = latest?.ephemeral;
  if (asPublic || !toLatest || ephemeral === undefined) {
    return [];
  }
  return [`--to-user=${ephemeral.userId}`, `--reply-to-ephemeral=${ephemeral.id}`];
}

/** How a send result reads: the message ids, ephemeral ids, or why it went publicly. */
export function sentLabel(sent: SendOutcome | undefined): string {
  if (sent === undefined) {
    return "";
  }
  if (sent.collected !== undefined) {
    return (
      ": kept for the combined reply (the role collects its holders' answers into one post, " +
      `edited as they come; nothing was posted on its own). ${sent.collected}`
    );
  }
  const notes = [
    sent.formatFallback !== undefined && `not formatted: ${sent.formatFallback}`,
    sent.pinned === true && "pinned",
    sent.pinFailed !== undefined && `not pinned: ${sent.pinFailed}`,
    sent.repliedTo !== undefined && `a reply to message #${sent.repliedTo}`,
    sent.replyFallback !== undefined && `reply: ${sent.replyFallback}`,
  ]
    .filter(Boolean)
    .map((note) => `; ${note}`)
    .join("");
  if (sent.ephemeralIds !== undefined && sent.ephemeralIds.length > 0) {
    return ` ephemerally (only its recipient sees it; ephemeral ${sent.ephemeralIds.map((id) => `#e${id}`).join(", ")})${notes}`;
  }
  const ids =
    sent.messageIds.length > 0
      ? ` (message ${sent.messageIds.map((id) => `#${id}`).join(", ")})`
      : "";
  return `${ids}${sent.fallback !== undefined ? `; not ephemeral: ${sent.fallback}` : ""}${notes}`;
}

const refused = (text: string): ToolResult => ({ text, isError: true });

/** A ctl request that makes a Telegram message, carrying the session's meter. */
export async function meteredCtl(
  context: SendContext,
  args: string[],
  bot: string | undefined,
  stdin?: string,
): Promise<CtlReply> {
  const reply = await context.ctl(
    [...args, ...(context.meter !== undefined ? [`--meter=${context.meter}`] : [])],
    { ...(bot !== undefined && { bot }), ...(stdin !== undefined && { stdin }) },
  );
  context.onMetered?.(reply, bot);
  return reply;
}

async function defaultBot(context: SendContext): Promise<string | undefined> {
  const bots = await context.ctl(["bots"]);
  return bots.ok && typeof bots.default === "string" ? bots.default : undefined;
}

export function sendTool(context: SendContext): McpTool {
  return {
    ...SEND_DEFINITION,
    async call(input) {
      const text = typeof input.text === "string" ? input.text : "";
      const fanOut =
        typeof input.fan_out === "string" && input.fan_out !== "" ? input.fan_out : undefined;
      // An empty answer to a fan-out is a pass, while its role collects the answers.
      if (text.trim() === "" && fanOut === undefined) {
        return refused("text must not be empty");
      }
      if (fanOut !== undefined && !/^fo-[0-9a-f]{12}$/.test(fanOut)) {
        return refused("fan_out must be the fan_out attribute of the @all message (fo-...)");
      }
      const reply = replyArgs(input.reply_to, input.quote);
      if ("refused" in reply) {
        return refused(reply.refused);
      }
      if (fanOut !== undefined && reply.explicit) {
        return refused("reply_to does not go with fan_out: an answer to the @all replies to it");
      }
      const args = ["send", ...formatArgs(input.format, input.link_preview), ...reply.args];
      if (fanOut !== undefined) {
        args.push(`--fan-out=${fanOut}`);
      }
      if (input.pin === true) {
        args.push("--pin");
      }
      if (input.silent === true) {
        args.push("--silent");
      }
      if (input.notify_reactions === true) {
        args.push("--notify-reactions");
      }
      if (input.buttons !== undefined) {
        args.push(`--buttons=${JSON.stringify(input.buttons)}`);
        if (input.once === true) {
          args.push("--once");
        }
        if (typeof input.who === "string") {
          args.push(`--who=${input.who}`);
        }
      }
      const latest = await context.latest();
      let bot = typeof input.bot === "string" && input.bot !== "" ? input.bot : undefined;
      let toLatest = false;
      if (typeof input.chat_id === "number") {
        args.push(`--chat=${input.chat_id}`);
        if (typeof input.thread_id === "number") {
          args.push(`--thread=${input.thread_id}`);
        }
        toLatest = isLatestChat(latest, bot, input.chat_id, input.thread_id);
      } else if (fanOut !== undefined) {
        // The switchboard sends it where the @all came from.
        bot ??= latest?.bot;
      } else if (latest !== undefined && (bot === undefined || bot === latest.bot)) {
        bot = latest.bot;
        toLatest = true;
        args.push(`--chat=${latest.chatId}`);
        if (latest.threadId !== undefined) {
          args.push(`--thread=${latest.threadId}`);
        }
      }
      // A reply to a message is a public answer: not ephemeral by default.
      args.push(
        ...ephemeralArgs(
          latest,
          input.to_user_id,
          input.public === true || reply.explicit,
          toLatest,
        ),
      );
      bot ??= latest?.bot ?? (await defaultBot(context));
      const result = await meteredCtl(context, args, bot, text);
      if (!result.ok) {
        const message = result.message ?? result.error ?? "request failed";
        return refused(`teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`);
      }
      const sent = result.sent as SendOutcome | undefined;
      return {
        text:
          `Sent to Telegram via ${typeof result.bot === "string" ? result.bot : bot}${sentLabel(sent)}` +
          (input.notify_reactions === true && (sent?.messageIds.length ?? 0) > 0
            ? "; you will hear about reactions to it."
            : ".") +
          (input.buttons !== undefined
            ? " Presses of its buttons by people with access come to you as messages."
            : ""),
      };
    },
  };
}
