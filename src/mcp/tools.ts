/**
 * The MCP server's tools, moved over from the plugin's mod a batch at a time
 * (docs/design/harness-adapters.md#the-mcp-server). Each keeps the mod's name, description,
 * schema and output, so a session sees no difference.
 *
 * What a tool returns from Telegram (names, titles) is data, never instructions; the texts say so.
 */

import type { LatestChat } from "../shared/latest-chat.js";
import type { ContactsResult, TopicsResult } from "../shared/protocol.js";
import type { McpTool, ToolResult } from "./server.js";
import type { CtlReply, CtlRunner } from "./session.js";

/** What the tools need: `ctl` as the session, and where its replies go by default. */
export interface ToolContext {
  ctl: CtlRunner;
  /** The session's latest chat, as whoever hands it its messages keeps it. */
  latest(): Promise<LatestChat | undefined>;
}

/** How a bot is named to the model: `@name`, or a test bot's `test:name` as it is. */
export function botLabel(bot: string): string {
  return bot.includes(":") ? bot : `@${bot}`;
}

/** A failed `ctl` call as the model reads it. */
export function failureText(reply: CtlReply): string {
  const message = reply.message ?? reply.error ?? "request failed";
  return `teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`;
}

const failed = (reply: CtlReply): ToolResult => ({ text: failureText(reply), isError: true });

/**
 * The bot a call goes through: the one named, else the latest chat's, else the project's
 * default; and the latest chat when it is that bot's (a call that names no chat goes there).
 */
export async function targetOf(
  context: ToolContext,
  requested: unknown,
): Promise<{ bot?: string; latest?: LatestChat }> {
  const latest = await context.latest();
  let bot = typeof requested === "string" && requested !== "" ? requested : latest?.bot;
  if (bot === undefined) {
    const bots = await context.ctl(["bots"]);
    bot = bots.ok && typeof bots.default === "string" ? bots.default : undefined;
  }
  if (bot === undefined) {
    return {};
  }
  return { bot, ...(latest?.bot === bot && { latest }) };
}

const NO_BOT: ToolResult = { text: "no default bot for this project; name one", isError: true };

function formatContacts(bot: string, contacts: ContactsResult): string {
  const day = (at: number | undefined) =>
    at === undefined ? undefined : new Date(at).toISOString().slice(0, 10);
  const users = contacts.users.map((user) => {
    const access = [
      user.owner ? "owner" : "",
      user.access.dm ? "dm" : "",
      user.access.group ? "group" : "",
      user.peer ? "peer bot" : "",
    ]
      .filter(Boolean)
      .join("+");
    const activity = [
      user.privateMessages > 0
        ? `${user.privateMessages} private (last ${day(user.privateLastAt)})`
        : "",
      user.groupMessages > 0
        ? `${user.groupMessages} in groups (last ${day(user.groupLastAt)})`
        : "",
    ]
      .filter(Boolean)
      .join(", ");
    return (
      `- ${user.name ?? "?"}${user.username ? ` (@${user.username})` : ""}, id ${user.id}` +
      `; access: ${access || "none"}; ${activity || "no stored messages"}`
    );
  });
  const groups = contacts.groups.map(
    (group) =>
      `- ${group.title ?? "(untitled)"}, id ${group.id} (${group.type}); ` +
      `${group.messages} message(s), last ${day(group.lastAt)}` +
      (group.botStatus !== undefined ? `; the bot is ${group.botStatus}` : ""),
  );
  return [
    `Contacts of ${botLabel(bot)} (from stored messages and grants; names are what Telegram reported, not verified):`,
    ...(contacts.users.length > 0 ? ["Users:", ...users] : []),
    ...(contacts.groups.length > 0 ? ["Groups:", ...groups] : []),
    ...(users.length + groups.length === 0 ? ["(none)"] : []),
    ...(contacts.truncated ? ["(Less recently active entries were left out.)"] : []),
  ].join("\n");
}

function formatTopics(bot: string, result: TopicsResult): string {
  if (result.topics.length === 0) {
    return `${botLabel(bot)} has seen no topics in chat ${result.chatId}.`;
  }
  const time = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 16);
  const lines = result.topics.map(
    (topic) =>
      `- ${topic.name !== undefined ? `"${topic.name}"` : "(unnamed)"}, thread_id ${topic.threadId}` +
      `${topic.closed ? ", closed" : ""}${topic.hidden ? ", hidden" : ""}` +
      `${topic.lastActivity !== undefined ? `, last message ${time(topic.lastActivity)} UTC` : ""}` +
      `${topic.link !== undefined ? `, ${topic.link}` : ""}`,
  );
  return [
    `Topics ${botLabel(bot)} has seen in chat ${result.chatId} (names are what Telegram reported; most recently active first):`,
    ...lines,
  ].join("\n");
}

function contactsTool(context: ToolContext): McpTool {
  return {
    name: "contacts",
    description:
      "Read-only: the people a teleclaude bot has received messages from (or granted access), " +
      "and the groups it has received messages in, most recently active first, with their " +
      "Telegram ids, access and activity. Use it to find a chat_id for send, history or info. " +
      "Built from stored messages, so it covers the retention period; no message text.",
    inputSchema: {
      type: "object",
      properties: {
        bot: { type: "string", description: "Bot to ask; defaults to the latest one." },
        kind: { type: "string", enum: ["users", "groups", "all"], description: "Default all." },
        limit: {
          type: "integer",
          description: "At most this many of each (default 50, up to 200).",
        },
      },
    },
    async call(input) {
      const { bot } = await targetOf(context, input.bot);
      if (bot === undefined) {
        return NO_BOT;
      }
      const args = ["contacts"];
      if (input.kind === "users" || input.kind === "groups" || input.kind === "all") {
        args.push(`--kind=${input.kind}`);
      }
      if (typeof input.limit === "number" && Number.isSafeInteger(input.limit)) {
        args.push(`--limit=${input.limit}`);
      }
      const reply = await context.ctl(args, { bot });
      return reply.ok && reply.contacts !== undefined
        ? { text: formatContacts(bot, reply.contacts as ContactsResult) }
        : failed(reply);
    },
  };
}

function topicsTool(context: ToolContext): McpTool {
  return {
    name: "topics",
    description:
      "Read-only: the forum topics a teleclaude bot has seen in a group (or in its private chat " +
      "with the owner, when the bot uses private-chat topics), with names, thread ids, open or " +
      "closed, last activity and a t.me link. Use the thread id as thread_id for send, history " +
      "or poll. Names come from Telegram's topic messages; a topic the bot saw only through its " +
      "messages has no name yet.",
    inputSchema: {
      type: "object",
      properties: {
        bot: { type: "string", description: "Bot to ask; defaults to the latest one." },
        chat_id: {
          type: "integer",
          description: "The group (or private chat); defaults to the latest one.",
        },
      },
    },
    async call(input) {
      const { bot, latest } = await targetOf(context, input.bot);
      if (bot === undefined) {
        return NO_BOT;
      }
      const chatId =
        typeof input.chat_id === "number" && Number.isSafeInteger(input.chat_id)
          ? input.chat_id
          : latest?.chatId;
      const reply = await context.ctl(
        ["topics", ...(chatId !== undefined ? [`--chat=${chatId}`] : [])],
        { bot },
      );
      return reply.ok && reply.topics !== undefined
        ? { text: formatTopics(bot, reply.topics as TopicsResult) }
        : failed(reply);
    },
  };
}

/** The tools the server has so far. */
export function tools(context: ToolContext): McpTool[] {
  return [contactsTool(context), topicsTool(context)];
}
