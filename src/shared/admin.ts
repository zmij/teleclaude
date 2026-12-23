/**
 * Admin actions a session can ask the switchboard to perform in a chat where the
 * bot is an administrator (or, for topics, in the bot's own private chats):
 * topic management, pins, deleting messages, invite links, join requests,
 * chat info, and members (ban, restrict, promote).
 *
 * Each action is validated here, at the boundary, and described in one table:
 * the Bot API method it maps to, the admin right it needs (checked before the
 * call), whether it changes anything, and whether it is destructive (affects
 * people or loses data, so it waits for the owner's confirmation unless the
 * bot is configured otherwise).
 */

import { type ConfirmPolicy, parseTopicWatch } from "./config.js";
import type { TopicWatch } from "./topic-watch.js";

/** A topic watch to start on a topic as it is created: a watch without its topic. */
export type TopicWatchSpec = Omit<TopicWatch, "chatId" | "threadId">;

/** The colours Telegram allows for a new topic's icon. */
export const TOPIC_COLORS = [7322096, 16766590, 13338331, 9367192, 16749490, 16478047] as const;

/** Rights a member can be restricted to (ChatPermissions). */
export const MEMBER_PERMISSIONS = [
  "can_send_messages",
  "can_send_audios",
  "can_send_documents",
  "can_send_photos",
  "can_send_videos",
  "can_send_video_notes",
  "can_send_voice_notes",
  "can_send_polls",
  "can_send_other_messages",
  "can_add_web_page_previews",
  "can_change_info",
  "can_invite_users",
  "can_pin_messages",
  "can_manage_topics",
] as const;

/** Rights an administrator can be given (promoteChatMember). */
export const ADMIN_RIGHTS = [
  "is_anonymous",
  "can_manage_chat",
  "can_delete_messages",
  "can_manage_video_chats",
  "can_restrict_members",
  "can_promote_members",
  "can_change_info",
  "can_invite_users",
  "can_post_stories",
  "can_edit_stories",
  "can_delete_stories",
  "can_post_messages",
  "can_edit_messages",
  "can_pin_messages",
  "can_manage_topics",
] as const;

export type AdminAction =
  // Topics (forum supergroups; create, edit and delete also in private chats with topics).
  | {
      kind: "topic-create";
      name: string;
      iconColor?: number;
      iconEmoji?: string;
      /**
       * Watch the new topic for the session that created it (as topic_watch
       * add would): its messages are routed without an @mention.
       */
      watch?: TopicWatchSpec;
    }
  | { kind: "topic-edit"; threadId: number; name?: string; iconEmoji?: string }
  | { kind: "topic-close" | "topic-reopen" | "topic-delete" | "topic-unpin-all"; threadId: number }
  | { kind: "general-edit"; name: string }
  | {
      kind:
        | "general-close"
        | "general-reopen"
        | "general-hide"
        | "general-unhide"
        | "general-unpin-all";
    }
  | { kind: "topic-icons" }
  // The bot's own private-chat topic settings (no chat; owner only).
  | {
      kind: "bot-topic-settings";
      hasTopics?: boolean;
      usersCreateTopics?: boolean;
      sidebar?: boolean;
    }
  // Messages.
  | { kind: "pin"; messageId: number; silent?: boolean }
  | { kind: "unpin"; messageId?: number }
  | { kind: "unpin-all" }
  | { kind: "delete-messages"; messageIds: number[] }
  // Invite links and join requests.
  | {
      kind: "invite-create";
      name?: string;
      expireDate?: number;
      memberLimit?: number;
      joinRequest?: boolean;
    }
  | {
      kind: "invite-edit";
      link: string;
      name?: string;
      expireDate?: number;
      memberLimit?: number;
      joinRequest?: boolean;
    }
  | { kind: "invite-revoke"; link: string }
  | { kind: "invite-export" }
  | { kind: "join-approve" | "join-decline"; userId: number }
  // Chat info and permissions.
  | { kind: "set-title"; title: string }
  | { kind: "set-description"; description: string }
  | { kind: "set-photo"; path: string }
  | { kind: "delete-photo" }
  | { kind: "set-permissions"; permissions: Record<string, boolean> }
  // Members.
  | { kind: "ban"; userId: number; untilDate?: number; revokeMessages?: boolean }
  | { kind: "unban"; userId: number }
  | {
      kind: "restrict";
      userId: number;
      permissions: Record<string, boolean>;
      untilDate?: number;
    }
  | { kind: "promote"; userId: number; rights: Record<string, boolean>; customTitle?: string }
  // Reading.
  | { kind: "admins" }
  | { kind: "member"; userId: number }
  | { kind: "member-count" }
  | { kind: "member-events"; limit?: number }
  | { kind: "watch-members" | "unwatch-members" }
  // Built by the switchboard for the access request, never parsed from a session's admin request.
  | {
      kind: "grant-access";
      /** A person (dm, group and/or app access) or a peer bot (group only). */
      target: "user" | "bot";
      userId: number;
      scopes: ("dm" | "group" | "app")[];
      name?: string;
      username?: string;
      /** Stored messages show it is a bot. */
      knownBot?: boolean;
    }
  // Built by the switchboard for a press on an extension's spam flag
  // (docs/design/spam-filter.md#part-2-acting-on-spam-in-the-bots-chats), never parsed from an
  // admin request: a channel sender banned or unbanned, a person's access revoked.
  | { kind: "ban-sender-chat" | "unban-sender-chat"; senderChatId: number }
  | { kind: "revoke-access"; userId: number }
  // A secretary chat's messages deleted through the owner's chat automation
  // (deleteBusinessMessages; docs/design/spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode):
  // the chat is the other side's id.
  | { kind: "delete-business-messages"; messageIds: number[] }
  // A secretary chat's other side reported and blocked through the owner's own login (the envoy;
  // docs/design/spam-filter.md#the-request): the chat is the user's id, the actions the envoy's.
  | { kind: "envoy-peer-action"; actions: string[]; revoke?: boolean }
  // Built by the switchboard for the bots request (managed bots), never parsed from an admin request.
  | { kind: "managed-token"; botId: number; username?: string }
  | {
      kind: "managed-access";
      botId: number;
      username?: string;
      restricted: boolean;
      users?: number[];
    }
  // Built by the switchboard for the bot-profile request (the bot's own profile), never parsed
  // from an admin request.
  | ({ kind: "bot-profile" } & BotProfileChange);

/**
 * A change to the bot's own profile. Its photo is held by the switchboard until the change is
 * made (`staged` names it there); the action carries only what describes it, never its bytes.
 */
export interface BotProfileChange {
  /** The texts' language (ISO 639-1); absent: the default texts. */
  languageCode?: string;
  name?: string;
  description?: string;
  shortDescription?: string;
  photo?: { staged: string; format: "jpeg" | "mp4"; bytes: number; mainFrame?: number };
  removePhoto?: true;
}

export type AdminKind = AdminAction["kind"];

interface ActionSpec {
  /** The right the bot needs as an administrator; checked before the call. */
  right?: string;
  /** Changes nothing: never confirmed, never audited as a change. */
  read?: true;
  /** Affects people or loses data: confirmed unless the policy is `never`. */
  destructive?: true;
  /** Needs no chat (the bot's own settings). */
  noChat?: true;
  /** Works in private chats (with topics) without admin rights. */
  privateOk?: true;
  /** Handled by the switchboard itself rather than one Bot API call. */
  local?: true;
  /** Always waits for the owner's confirmation, whatever the policy (even `never`). */
  alwaysConfirm?: true;
}

export const ACTIONS: Record<AdminKind, ActionSpec> = {
  "topic-create": { right: "can_manage_topics", privateOk: true },
  // Telegram lets the bot edit, close and reopen topics it created without the right.
  "topic-edit": { privateOk: true },
  "topic-close": {},
  "topic-reopen": {},
  "topic-delete": { right: "can_delete_messages", destructive: true, privateOk: true },
  "topic-unpin-all": { right: "can_pin_messages", privateOk: true },
  "general-edit": { right: "can_manage_topics" },
  "general-close": { right: "can_manage_topics" },
  "general-reopen": { right: "can_manage_topics" },
  "general-hide": { right: "can_manage_topics" },
  "general-unhide": { right: "can_manage_topics" },
  "general-unpin-all": { right: "can_pin_messages" },
  "topic-icons": { read: true, noChat: true },
  "bot-topic-settings": { noChat: true },
  pin: { right: "can_pin_messages" },
  unpin: { right: "can_pin_messages" },
  "unpin-all": { right: "can_pin_messages" },
  // The bot may delete its own messages without the right; Telegram decides.
  "delete-messages": { destructive: true, privateOk: true },
  "invite-create": { right: "can_invite_users" },
  "invite-edit": { right: "can_invite_users" },
  "invite-revoke": { right: "can_invite_users" },
  // Exporting makes a new primary link and revokes the old one.
  "invite-export": { right: "can_invite_users", destructive: true },
  "join-approve": { right: "can_invite_users" },
  "join-decline": { right: "can_invite_users" },
  "set-title": { right: "can_change_info" },
  "set-description": { right: "can_change_info" },
  "set-photo": { right: "can_change_info", destructive: true },
  "delete-photo": { right: "can_change_info", destructive: true },
  "set-permissions": { right: "can_restrict_members", destructive: true },
  ban: { right: "can_restrict_members", destructive: true },
  unban: { right: "can_restrict_members" },
  restrict: { right: "can_restrict_members", destructive: true },
  promote: { right: "can_promote_members", destructive: true },
  admins: { read: true },
  member: { read: true },
  "member-count": { read: true },
  "member-events": { read: true, local: true, privateOk: true },
  "watch-members": { read: true, local: true },
  "unwatch-members": { read: true, local: true },
  // Anything in a chat reaches the model as data; a crafted message could ask it to grant access.
  "grant-access": { noChat: true, local: true, alwaysConfirm: true },
  // A new token, or who may use a bot the owner owns: the owner's call, whatever the policy.
  "managed-token": { noChat: true, local: true, alwaysConfirm: true },
  "managed-access": { noChat: true, local: true, alwaysConfirm: true },
  // The bot's own profile: confirmed when asked for, under `always`, or for other OS users.
  "bot-profile": { noChat: true, local: true },
  // A spam flag's actions: confirmed by the flag's own second press, never by the policy.
  "ban-sender-chat": { right: "can_restrict_members", destructive: true },
  "unban-sender-chat": { right: "can_restrict_members" },
  "revoke-access": { noChat: true, local: true, destructive: true },
  "delete-business-messages": { local: true, destructive: true, privateOk: true },
  "envoy-peer-action": { local: true, destructive: true, privateOk: true },
};

/** Whether an action waits for the owner's confirmation under a policy. */
export function needsConfirmation(action: AdminAction, policy: ConfirmPolicy): boolean {
  const spec = ACTIONS[action.kind];
  if (spec.alwaysConfirm === true) {
    return true;
  }
  if (spec.read === true || policy === "never") {
    return false;
  }
  return policy === "always" || spec.destructive === true;
}

/**
 * The Bot API call for an action in a chat: method and parameters. Local
 * actions (handled by the switchboard) and set-photo (an upload) have none.
 */
export function apiCall(
  action: AdminAction,
  chatId: number,
): { method: string; params: Record<string, unknown> } | undefined {
  const chat = { chat_id: chatId };
  switch (action.kind) {
    case "topic-create":
      return {
        method: "createForumTopic",
        params: {
          ...chat,
          name: action.name,
          ...(action.iconColor !== undefined && { icon_color: action.iconColor }),
          ...(action.iconEmoji !== undefined && { icon_custom_emoji_id: action.iconEmoji }),
        },
      };
    case "topic-edit":
      return {
        method: "editForumTopic",
        params: {
          ...chat,
          message_thread_id: action.threadId,
          ...(action.name !== undefined && { name: action.name }),
          ...(action.iconEmoji !== undefined && { icon_custom_emoji_id: action.iconEmoji }),
        },
      };
    case "topic-close":
      return { method: "closeForumTopic", params: { ...chat, message_thread_id: action.threadId } };
    case "topic-reopen":
      return {
        method: "reopenForumTopic",
        params: { ...chat, message_thread_id: action.threadId },
      };
    case "topic-delete":
      return {
        method: "deleteForumTopic",
        params: { ...chat, message_thread_id: action.threadId },
      };
    case "topic-unpin-all":
      return {
        method: "unpinAllForumTopicMessages",
        params: { ...chat, message_thread_id: action.threadId },
      };
    case "general-edit":
      return { method: "editGeneralForumTopic", params: { ...chat, name: action.name } };
    case "general-close":
      return { method: "closeGeneralForumTopic", params: chat };
    case "general-reopen":
      return { method: "reopenGeneralForumTopic", params: chat };
    case "general-hide":
      return { method: "hideGeneralForumTopic", params: chat };
    case "general-unhide":
      return { method: "unhideGeneralForumTopic", params: chat };
    case "general-unpin-all":
      return { method: "unpinAllGeneralForumTopicMessages", params: chat };
    case "topic-icons":
      return { method: "getForumTopicIconStickers", params: {} };
    case "bot-topic-settings":
      return {
        method: "setMySettings",
        params: {
          ...(action.hasTopics !== undefined && { has_topics_enabled: action.hasTopics }),
          ...(action.usersCreateTopics !== undefined && {
            allows_users_to_create_topics: action.usersCreateTopics,
          }),
          ...(action.sidebar !== undefined && { has_topic_sidebar: action.sidebar }),
        },
      };
    case "pin":
      return {
        method: "pinChatMessage",
        params: {
          ...chat,
          message_id: action.messageId,
          ...(action.silent === true && { disable_notification: true }),
        },
      };
    case "unpin":
      return {
        method: "unpinChatMessage",
        params: {
          ...chat,
          ...(action.messageId !== undefined && { message_id: action.messageId }),
        },
      };
    case "unpin-all":
      return { method: "unpinAllChatMessages", params: chat };
    case "delete-messages":
      return { method: "deleteMessages", params: { ...chat, message_ids: action.messageIds } };
    case "invite-create":
    case "invite-edit":
      return {
        method: action.kind === "invite-create" ? "createChatInviteLink" : "editChatInviteLink",
        params: {
          ...chat,
          ...(action.kind === "invite-edit" && { invite_link: action.link }),
          ...(action.name !== undefined && { name: action.name }),
          ...(action.expireDate !== undefined && { expire_date: action.expireDate }),
          ...(action.memberLimit !== undefined && { member_limit: action.memberLimit }),
          ...(action.joinRequest !== undefined && { creates_join_request: action.joinRequest }),
        },
      };
    case "invite-revoke":
      return { method: "revokeChatInviteLink", params: { ...chat, invite_link: action.link } };
    case "invite-export":
      return { method: "exportChatInviteLink", params: chat };
    case "join-approve":
      return { method: "approveChatJoinRequest", params: { ...chat, user_id: action.userId } };
    case "join-decline":
      return { method: "declineChatJoinRequest", params: { ...chat, user_id: action.userId } };
    case "set-title":
      return { method: "setChatTitle", params: { ...chat, title: action.title } };
    case "set-description":
      return { method: "setChatDescription", params: { ...chat, description: action.description } };
    case "delete-photo":
      return { method: "deleteChatPhoto", params: chat };
    case "set-permissions":
      return {
        method: "setChatPermissions",
        params: {
          ...chat,
          permissions: action.permissions,
          use_independent_chat_permissions: true,
        },
      };
    case "ban":
      return {
        method: "banChatMember",
        params: {
          ...chat,
          user_id: action.userId,
          ...(action.untilDate !== undefined && { until_date: action.untilDate }),
          ...(action.revokeMessages === true && { revoke_messages: true }),
        },
      };
    case "unban":
      return {
        method: "unbanChatMember",
        params: { ...chat, user_id: action.userId, only_if_banned: true },
      };
    case "restrict":
      return {
        method: "restrictChatMember",
        params: {
          ...chat,
          user_id: action.userId,
          permissions: action.permissions,
          use_independent_chat_permissions: true,
          ...(action.untilDate !== undefined && { until_date: action.untilDate }),
        },
      };
    case "promote":
      return {
        method: "promoteChatMember",
        params: { ...chat, user_id: action.userId, ...action.rights },
      };
    case "admins":
      return { method: "getChatAdministrators", params: chat };
    case "member":
      return { method: "getChatMember", params: { ...chat, user_id: action.userId } };
    case "member-count":
      return { method: "getChatMemberCount", params: chat };
    case "ban-sender-chat":
    case "unban-sender-chat":
      return {
        method: action.kind === "ban-sender-chat" ? "banChatSenderChat" : "unbanChatSenderChat",
        params: { ...chat, sender_chat_id: action.senderChatId },
      };
    default:
      return undefined;
  }
}

/** One line saying what an action does, for the owner's confirmation and the audit trail. */
export function describeAction(action: AdminAction, chat: string): string {
  const user = "userId" in action ? ` user ${action.userId}` : "";
  switch (action.kind) {
    case "topic-create":
      return `create the topic "${action.name}" in ${chat}`;
    case "topic-edit":
      return `edit topic ${action.threadId} in ${chat}${action.name !== undefined ? ` (rename to "${action.name}")` : ""}`;
    case "topic-close":
    case "topic-reopen":
    case "topic-unpin-all":
      return `${action.kind.slice(6).replace("-", " ")} topic ${action.threadId} in ${chat}`;
    case "topic-delete":
      return `DELETE topic ${action.threadId} in ${chat}, with all its messages`;
    case "general-edit":
      return `rename the General topic of ${chat} to "${action.name}"`;
    case "delete-messages":
      return `DELETE ${action.messageIds.length} message(s) in ${chat}: ${action.messageIds.join(", ")}`;
    case "invite-export":
      return `make a new primary invite link for ${chat} (the current one stops working)`;
    case "invite-revoke":
      return `revoke the invite link ${action.link} of ${chat}`;
    case "set-title":
      return `rename ${chat} to "${action.title}"`;
    case "set-description":
      return `change the description of ${chat}`;
    case "set-photo":
      return `change the photo of ${chat}`;
    case "delete-photo":
      return `remove the photo of ${chat}`;
    case "set-permissions":
      return `change what members of ${chat} may do: ${describeRights(action.permissions)}`;
    case "ban":
      return `BAN${user} from ${chat}${action.untilDate !== undefined ? ` until ${new Date(action.untilDate * 1000).toISOString()}` : ""}${action.revokeMessages === true ? ", deleting their messages" : ""}`;
    case "restrict":
      return `restrict${user} in ${chat}${action.untilDate !== undefined ? ` until ${new Date(action.untilDate * 1000).toISOString()}` : ""}: ${describeRights(action.permissions)}`;
    case "promote": {
      const any = Object.values(action.rights).some(Boolean);
      return `${any ? "promote" : "demote"}${user} in ${chat}${any ? `: ${describeRights(action.rights)}` : ""}${action.customTitle !== undefined ? ` (title "${action.customTitle}")` : ""}`;
    }
    case "bot-topic-settings":
      return "change the bot's private-chat topic settings";
    case "bot-profile":
      return describeProfileChange(action);
    case "grant-access": {
      const handle = action.username !== undefined ? `@${action.username} ` : "";
      const name = action.name !== undefined ? ` "${action.name}"` : "";
      const who = `${handle}(id ${action.userId})${name}`;
      if (action.target === "bot") {
        const seen =
          action.knownBot === true
            ? "Telegram reported it as a bot"
            : "not seen writing as a bot yet: check that it is one";
        return (
          `make ${who} a peer bot (${seen}); its group messages that mention or reply to ` +
          "the bot will reach the session, as data"
        );
      }
      const routed = action.scopes.filter((scope) => scope !== "app");
      if (routed.length === 0) {
        return (
          `give ${who} app-level access: they may open the Mini Apps that admit it, nothing ` +
          "else (their messages stay refused, and they get no AI)"
        );
      }
      const scopes = routed
        .map((scope) => (scope === "dm" ? "private-message" : "group"))
        .join(" and ");
      return `give ${who} ${scopes} access: their messages to the bot will reach the session`;
    }
    case "ban-sender-chat":
      return `BAN the chat ${action.senderChatId} from posting in ${chat}`;
    case "unban-sender-chat":
      return `unban the chat ${action.senderChatId} in ${chat}`;
    case "revoke-access":
      return `revoke the access of user ${action.userId} to the bot`;
    case "delete-business-messages":
      return `DELETE ${action.messageIds.length} message(s) in the owner's chat with ${chat} (secretary mode): ${action.messageIds.join(", ")}`;
    case "envoy-peer-action":
      return `${action.actions.join(", ")}${action.revoke === true ? " (for both sides)" : ""}: ${chat}, through the owner's own login (the envoy)`;
    case "managed-token": {
      const bot = action.username !== undefined ? `@${action.username}` : `bot ${action.botId}`;
      return (
        `replace the token of ${bot} (id ${action.botId}): the old one stops working and ` +
        "teleclaude stores the new one in managed-bots.yaml"
      );
    }
    case "managed-access": {
      const bot = action.username !== undefined ? `@${action.username}` : `bot ${action.botId}`;
      if (!action.restricted) {
        return `let anyone use ${bot} (id ${action.botId})`;
      }
      const users = action.users ?? [];
      return (
        `limit ${bot} (id ${action.botId}) to its owner` +
        (users.length > 0 ? ` and the users ${users.join(", ")}` : "")
      );
    }
    default:
      return `${action.kind.replaceAll("-", " ")}${user} in ${chat}`;
  }
}

function describeRights(rights: Record<string, boolean>): string {
  const on = Object.entries(rights)
    .filter(([, value]) => value)
    .map(([key]) => key.replace(/^can_/, "").replaceAll("_", " "));
  const off = Object.entries(rights)
    .filter(([, value]) => !value)
    .map(([key]) => key.replace(/^can_/, "").replaceAll("_", " "));
  return [on.length > 0 && `allow ${on.join(", ")}`, off.length > 0 && `deny ${off.join(", ")}`]
    .filter(Boolean)
    .join("; ");
}

export class AdminActionError extends Error {
  override name = "AdminActionError";
}

/** Validates a decoded value as an admin action. Throws {@link AdminActionError}. */
export function parseAdminAction(value: unknown): AdminAction {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new AdminActionError("action must be an object");
  }
  const r = value as Record<string, unknown>;
  const kind = r.kind;
  if (typeof kind !== "string" || !Object.hasOwn(ACTIONS, kind)) {
    throw new AdminActionError(`unknown action kind ${JSON.stringify(kind)}`);
  }
  const int = (name: string, min = 1): number => {
    const v = r[name];
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) {
      throw new AdminActionError(`${name} must be an integer of at least ${min}`);
    }
    return v;
  };
  const optInt = (name: string, min = 1): number | undefined =>
    r[name] === undefined ? undefined : int(name, min);
  const userId = (): number => {
    const v = r.userId;
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v === 0) {
      throw new AdminActionError("userId must be a Telegram user id");
    }
    return v;
  };
  const text = (name: string, min: number, max: number): string => {
    const v = r[name];
    if (typeof v !== "string" || v.length < min || v.length > max) {
      throw new AdminActionError(`${name} must be a text of ${min}-${max} characters`);
    }
    return v;
  };
  const optText = (name: string, min: number, max: number): string | undefined =>
    r[name] === undefined ? undefined : text(name, min, max);
  const optBool = (name: string): boolean | undefined => {
    const v = r[name];
    if (v === undefined) {
      return undefined;
    }
    if (typeof v !== "boolean") {
      throw new AdminActionError(`${name} must be true or false`);
    }
    return v;
  };
  const rights = (name: string, allowed: readonly string[]): Record<string, boolean> => {
    const v = r[name];
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      throw new AdminActionError(`${name} must be a map of rights to true or false`);
    }
    const out: Record<string, boolean> = {};
    for (const [key, on] of Object.entries(v)) {
      if (!allowed.includes(key) || typeof on !== "boolean") {
        throw new AdminActionError(
          `${name}: ${key} is not one of ${allowed.join(", ")} (each true or false)`,
        );
      }
      out[key] = on;
    }
    return out;
  };
  const emoji = (): string | undefined => {
    const v = r.iconEmoji;
    if (v === undefined) {
      return undefined;
    }
    if (typeof v !== "string" || !/^\d{0,32}$/.test(v)) {
      throw new AdminActionError("iconEmoji must be a custom emoji id (digits), or empty");
    }
    return v;
  };
  const link = (): string => {
    const v = text("link", 1, 256);
    if (!/^https:\/\/t\.me\/\S+$/.test(v)) {
      throw new AdminActionError("link must be a https://t.me/… invite link");
    }
    return v;
  };
  const inviteOptions = () => ({
    ...defined("name", optText("name", 0, 32)),
    ...defined("expireDate", optInt("expireDate")),
    ...defined("memberLimit", checkLimit(optInt("memberLimit"))),
    ...defined("joinRequest", optBool("joinRequest")),
  });

  switch (kind as AdminKind) {
    case "topic-create": {
      const iconColor = optInt("iconColor");
      if (iconColor !== undefined && !(TOPIC_COLORS as readonly number[]).includes(iconColor)) {
        throw new AdminActionError(`iconColor must be one of ${TOPIC_COLORS.join(", ")}`);
      }
      let watch: TopicWatchSpec | undefined;
      if (r.watch !== undefined && r.watch !== null) {
        try {
          // The topic does not exist yet: placeholders, dropped below.
          const { chatId: _c, threadId: _t, ...spec } = parseTopicWatch(-1, 1, r.watch, "watch");
          watch = spec;
        } catch (error) {
          throw new AdminActionError((error as Error).message);
        }
      }
      return {
        kind: "topic-create",
        name: text("name", 1, 128),
        ...defined("iconColor", iconColor),
        ...defined("iconEmoji", emoji()),
        ...defined("watch", watch),
      };
    }
    case "topic-edit":
      return {
        kind: "topic-edit",
        threadId: int("threadId"),
        ...defined("name", optText("name", 0, 128)),
        ...defined("iconEmoji", emoji()),
      };
    case "topic-close":
    case "topic-reopen":
    case "topic-delete":
    case "topic-unpin-all":
      return { kind: kind as "topic-close", threadId: int("threadId") };
    case "general-edit":
      return { kind: "general-edit", name: text("name", 1, 128) };
    case "general-close":
    case "general-reopen":
    case "general-hide":
    case "general-unhide":
    case "general-unpin-all":
    case "topic-icons":
    case "unpin-all":
    case "invite-export":
    case "delete-photo":
    case "admins":
    case "member-count":
    case "watch-members":
    case "unwatch-members":
      return { kind } as AdminAction;
    case "bot-topic-settings": {
      const settings = {
        ...defined("hasTopics", optBool("hasTopics")),
        ...defined("usersCreateTopics", optBool("usersCreateTopics")),
        ...defined("sidebar", optBool("sidebar")),
      };
      if (Object.keys(settings).length === 0) {
        throw new AdminActionError(
          "bot-topic-settings needs hasTopics, usersCreateTopics or sidebar",
        );
      }
      return { kind: "bot-topic-settings", ...settings };
    }
    case "pin":
      return {
        kind: "pin",
        messageId: int("messageId"),
        ...defined("silent", optBool("silent")),
      };
    case "unpin":
      return { kind: "unpin", ...defined("messageId", optInt("messageId")) };
    case "delete-messages": {
      const ids = r.messageIds;
      if (
        !Array.isArray(ids) ||
        ids.length < 1 ||
        ids.length > 100 ||
        !ids.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)
      ) {
        throw new AdminActionError("messageIds must be 1-100 message ids");
      }
      return { kind: "delete-messages", messageIds: [...new Set(ids as number[])] };
    }
    case "invite-create":
      return { kind: "invite-create", ...inviteOptions() };
    case "invite-edit":
      return { kind: "invite-edit", link: link(), ...inviteOptions() };
    case "invite-revoke":
      return { kind: "invite-revoke", link: link() };
    case "join-approve":
    case "join-decline":
    case "unban":
    case "member":
      return { kind: kind as "member", userId: userId() };
    case "set-title":
      return { kind: "set-title", title: text("title", 1, 128) };
    case "set-description":
      return { kind: "set-description", description: text("description", 0, 255) };
    case "set-photo": {
      const path = text("path", 1, 4096);
      if (!path.startsWith("/")) {
        throw new AdminActionError("path must be an absolute path");
      }
      return { kind: "set-photo", path };
    }
    case "set-permissions":
      return { kind: "set-permissions", permissions: rights("permissions", MEMBER_PERMISSIONS) };
    case "ban":
      return {
        kind: "ban",
        userId: userId(),
        ...defined("untilDate", optInt("untilDate")),
        ...defined("revokeMessages", optBool("revokeMessages")),
      };
    case "restrict":
      return {
        kind: "restrict",
        userId: userId(),
        permissions: rights("permissions", MEMBER_PERMISSIONS),
        ...defined("untilDate", optInt("untilDate")),
      };
    case "promote": {
      const title = optText("customTitle", 0, 16);
      if (title !== undefined && /\p{Extended_Pictographic}/u.test(title)) {
        throw new AdminActionError("customTitle may not contain emoji");
      }
      return {
        kind: "promote",
        userId: userId(),
        rights: rights("rights", ADMIN_RIGHTS),
        ...defined("customTitle", title),
      };
    }
    case "member-events":
      return { kind: "member-events", ...defined("limit", checkMax(optInt("limit"), 200)) };
    case "grant-access":
      // Only the switchboard builds it, after resolving who it is for (the access request).
      throw new AdminActionError("grant access with the access request, not an admin action");
    case "ban-sender-chat":
    case "unban-sender-chat":
    case "revoke-access":
    case "delete-business-messages":
    case "envoy-peer-action":
      // Only the switchboard builds them, for a press on a spam flag.
      throw new AdminActionError(
        "ban a channel sender or revoke access from a spam flag's buttons, not an admin action",
      );
    case "managed-token":
    case "managed-access":
      // Only the switchboard builds them (the bots request).
      throw new AdminActionError("manage bots with the bots request, not an admin action");
    case "bot-profile":
      // Only the switchboard builds it (the bot-profile request).
      throw new AdminActionError(
        "change the bot's profile with the bot-profile request, not an admin action",
      );
  }
}

/** What a change to the bot's profile does, every text in full, for the owner's confirmation. */
export function describeProfileChange(change: BotProfileChange): string {
  const parts: string[] = [];
  const text = (label: string, value: string | undefined) => {
    if (value !== undefined) {
      parts.push(value === "" ? `remove its ${label}` : `set its ${label} to "${value}"`);
    }
  };
  text("name", change.name);
  text("short description", change.shortDescription);
  text("description", change.description);
  if (change.photo !== undefined) {
    const kind = change.photo.format === "jpeg" ? "a JPEG" : "an animated MPEG4";
    const size = Math.max(1, Math.round(change.photo.bytes / 1024));
    parts.push(`set a new profile photo (${kind}, ${size} KB)`);
  }
  if (change.removePhoto === true) {
    parts.push("remove its profile photo");
  }
  const language =
    change.languageCode !== undefined ? ` for people whose language is ${change.languageCode}` : "";
  return `change the bot's profile${language}: ${parts.join("; ")}`;
}

function checkLimit(value: number | undefined): number | undefined {
  if (value !== undefined && value > 99999) {
    throw new AdminActionError("memberLimit must be 1-99999");
  }
  return value;
}

function checkMax(value: number | undefined, max: number): number | undefined {
  if (value !== undefined && value > max) {
    throw new AdminActionError(`limit must be at most ${max}`);
  }
  return value;
}

function defined<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

/** Outcome of an admin request, as the session gets it. */
export type AdminOutcome =
  | { status: "done"; summary: string; result?: unknown }
  | { status: "pending"; actionId: number; summary: string };
