/**
 * `manage_group` and `manage_members`, moved over from the plugin's mod
 * (docs/design/harness-adapters.md#the-mcp-server) with its names, descriptions, schemas and
 * output: a group's administration through the switchboard's `admin` request, which asks the
 * owner first where the bot is configured so. The mod refuses them to the delegate agent.
 */

import type { AdminOutcome } from "../shared/admin.js";
import { botLabel } from "./labels.js";
import type { SendContext } from "./send.js";
import type { McpTool, ToolResult } from "./server.js";
import type { CtlReply } from "./session.js";

type Definition = Pick<McpTool, "name" | "description" | "inputSchema">;

const ADMIN_NOTE =
  "Acts on real people and chats, so only on the owner's instructions or where the bot's " +
  "instructions allow it. Destructive actions wait for the owner's confirmation in Telegram when " +
  "the bot is configured so (the result says so; the outcome comes to you as a message). The bot " +
  "must be an administrator with the right for the action; the result names a missing right.";

const GROUP_DEFINITION: Definition = {
  name: "manage_group",
  description:
    "Administer a group where the bot is an administrator: pin and unpin, delete messages " +
    "(under 48 hours old, up to 100), invite links, title, description, photo, member " +
    "permissions; read the admins, member count and recent joins and leaves (member_events); " +
    "watch_members delivers joins and leaves to you. " +
    ADMIN_NOTE,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [
          "pin",
          "unpin",
          "unpin_all",
          "delete_messages",
          "invite_create",
          "invite_edit",
          "invite_revoke",
          "invite_export",
          "set_title",
          "set_description",
          "set_photo",
          "delete_photo",
          "set_permissions",
          "admins",
          "member_count",
          "member_events",
          "watch_members",
          "unwatch_members",
        ],
      },
      bot: { type: "string", description: "The bot; defaults to the latest one." },
      chat_id: { type: "integer", description: "The group; defaults to the latest chat." },
      message_id: { type: "integer", description: "pin / unpin: the message." },
      message_ids: {
        type: "array",
        items: { type: "integer" },
        description: "delete_messages: 1-100 message ids.",
      },
      silent: { type: "boolean", description: "pin without notifying members." },
      link: { type: "string", description: "invite_edit / invite_revoke: the invite link." },
      name: { type: "string", description: "invite link name, up to 32 characters." },
      expires_in_hours: {
        type: "integer",
        description: "invite link: hours until it expires.",
      },
      member_limit: {
        type: "integer",
        description: "invite link: at most this many joins (1-99999).",
      },
      join_request: { type: "boolean", description: "invite link: joining needs approval." },
      title: { type: "string", description: "set_title: 1-128 characters." },
      description: { type: "string", description: "set_description: up to 255 characters." },
      path: {
        type: "string",
        description: "set_photo: absolute path of an image (up to 10 MB).",
      },
      permissions: {
        type: "object",
        description:
          "set_permissions: rights such as can_send_messages, can_send_photos, " +
          "can_invite_users, can_pin_messages, can_manage_topics: true or false.",
      },
      limit: { type: "integer", description: "member_events: how many (default 50)." },
    },
    required: ["action"],
  },
};

const MEMBERS_DEFINITION: Definition = {
  name: "manage_members",
  description:
    "Manage members of a group where the bot is an administrator: ban, unban, restrict, " +
    "promote (with rights and a custom title), demote, look one up (member), and approve or " +
    "decline join requests. " +
    ADMIN_NOTE,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [
          "ban",
          "unban",
          "restrict",
          "promote",
          "demote",
          "member",
          "approve_join",
          "decline_join",
        ],
      },
      bot: { type: "string", description: "The bot; defaults to the latest one." },
      chat_id: { type: "integer", description: "The group; defaults to the latest chat." },
      user_id: { type: "integer", description: "The member's Telegram user id." },
      hours: {
        type: "integer",
        description: "ban / restrict: for this many hours (default: for good).",
      },
      revoke_messages: { type: "boolean", description: "ban: also delete their messages." },
      permissions: {
        type: "object",
        description: "restrict: rights such as can_send_messages: true or false.",
      },
      rights: {
        type: "object",
        description:
          "promote: admin rights such as can_delete_messages, can_pin_messages, " +
          "can_manage_topics, can_invite_users, can_restrict_members: true or false.",
      },
      custom_title: {
        type: "string",
        description: "promote: a title up to 16 characters, no emoji.",
      },
    },
    required: ["action", "user_id"],
  },
};

const refused = (text: string): ToolResult => ({ text, isError: true });

function failed(reply: CtlReply): ToolResult {
  const message = reply.message ?? reply.error ?? "request failed";
  return refused(`teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`);
}

/** Seconds since the epoch, `hours` from now (for invite links and bans). */
function hoursFromNow(hours: unknown, now: number): number | undefined {
  return typeof hours === "number" && Number.isSafeInteger(hours) && hours > 0
    ? Math.floor(now / 1000) + hours * 3600
    : undefined;
}

/** Copies the defined values only (the switchboard validates everything again). */
function compact(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

const GROUP_KINDS: Record<string, string> = {
  pin: "pin",
  unpin: "unpin",
  unpin_all: "unpin-all",
  delete_messages: "delete-messages",
  invite_create: "invite-create",
  invite_edit: "invite-edit",
  invite_revoke: "invite-revoke",
  invite_export: "invite-export",
  set_title: "set-title",
  set_description: "set-description",
  set_photo: "set-photo",
  delete_photo: "delete-photo",
  set_permissions: "set-permissions",
  admins: "admins",
  member_count: "member-count",
  member_events: "member-events",
  watch_members: "watch-members",
  unwatch_members: "unwatch-members",
};

/** manage_group input as an admin action, or why it cannot be one. */
export function groupAction(
  input: Record<string, unknown>,
  now: number,
): Record<string, unknown> | string {
  const kind = GROUP_KINDS[String(input.action)];
  if (kind === undefined) {
    return `action must be one of ${Object.keys(GROUP_KINDS).join(", ")}`;
  }
  return compact({
    kind,
    messageId: input.message_id,
    messageIds: input.message_ids,
    silent: input.silent,
    link: input.link,
    name: input.name,
    expireDate: hoursFromNow(input.expires_in_hours, now),
    memberLimit: input.member_limit,
    joinRequest: input.join_request,
    title: input.title,
    description: input.description,
    path: input.path,
    permissions: input.permissions,
    limit: input.limit,
  });
}

const MEMBER_KINDS: Record<string, string> = {
  ban: "ban",
  unban: "unban",
  restrict: "restrict",
  promote: "promote",
  demote: "promote",
  member: "member",
  approve_join: "join-approve",
  decline_join: "join-decline",
};

/** manage_members input as an admin action, or why it cannot be one. */
export function membersAction(
  input: Record<string, unknown>,
  now: number,
): Record<string, unknown> | string {
  const action = String(input.action);
  const kind = MEMBER_KINDS[action];
  if (kind === undefined) {
    return `action must be one of ${Object.keys(MEMBER_KINDS).join(", ")}`;
  }
  return compact({
    kind,
    userId: input.user_id,
    untilDate: hoursFromNow(input.hours, now),
    revokeMessages: input.revoke_messages,
    permissions: input.permissions,
    // Demoting is promoting with no rights.
    rights: action === "demote" ? {} : input.rights,
    customTitle: input.custom_title,
  });
}

/** The bot: the one named, else the latest chat's, else the project's default. */
async function adminBot(
  context: SendContext,
  requested: unknown,
): Promise<{ bot?: string; chatId?: number }> {
  const latest = await context.latest();
  let bot: string | undefined;
  if (typeof requested === "string" && requested !== "") {
    bot = requested;
  } else if (latest !== undefined) {
    bot = latest.bot;
  } else {
    const bots = await context.ctl(["bots"]);
    bot = bots.ok && typeof bots.default === "string" ? bots.default : undefined;
  }
  return {
    ...(bot !== undefined && { bot }),
    ...(bot !== undefined && latest?.bot === bot && { chatId: latest.chatId }),
  };
}

/** Runs an admin action through the switchboard, in the chat named or the latest one. */
async function runAdmin(
  context: SendContext,
  input: Record<string, unknown>,
  action: Record<string, unknown> | string,
): Promise<ToolResult> {
  if (typeof action === "string") {
    return refused(action);
  }
  const { bot, chatId: fallback } = await adminBot(context, input.bot);
  if (bot === undefined) {
    return refused("no default bot for this project; name one");
  }
  const chatId =
    typeof input.chat_id === "number" && Number.isSafeInteger(input.chat_id)
      ? input.chat_id
      : fallback;
  const result = await context.ctl(
    ["admin", ...(chatId !== undefined ? [`--chat=${chatId}`] : [])],
    { bot, stdin: JSON.stringify(action) },
  );
  const outcome = result.admin as AdminOutcome | undefined;
  if (!result.ok || outcome === undefined) {
    return failed(result);
  }
  if (outcome.status === "pending") {
    return {
      text:
        `Waiting for the owner's confirmation in Telegram (action #${outcome.actionId}): ` +
        `${outcome.summary}. Nothing has happened yet; the outcome comes to you as a message.`,
    };
  }
  const detail =
    outcome.result === undefined
      ? ""
      : `\n${JSON.stringify(outcome.result, null, 1).slice(0, 4000)}`;
  return { text: `Done via ${botLabel(bot)}: ${outcome.summary}${detail}` };
}

export function groupTool(context: SendContext, now: () => number = Date.now): McpTool {
  return {
    ...GROUP_DEFINITION,
    call: (input) => runAdmin(context, input, groupAction(input, now())),
  };
}

export function membersTool(context: SendContext, now: () => number = Date.now): McpTool {
  return {
    ...MEMBERS_DEFINITION,
    call: (input) => runAdmin(context, input, membersAction(input, now())),
  };
}
