import { stat } from "node:fs/promises";
import {
  ACTIONS,
  type AdminAction,
  type AdminOutcome,
  apiCall,
  describeAction,
  needsConfirmation,
} from "../shared/admin.js";
import type { ConfirmPolicy } from "../shared/config.js";
import type { SenderAccess, SenderRef, SessionEvent } from "../shared/protocol.js";
import type { AdminStore } from "./admin-store.js";
import { senderName } from "./routing.js";
import type { CallbackPress, MembershipUpdate, TelegramPort, TgChatMember } from "./telegram.js";
import { joinSourceOf } from "./welcome.js";

/** How long an action waits for the owner's confirmation. */
export const CONFIRM_TIMEOUT_MS = 10 * 60 * 1000;

/** How long the bot's own status and rights in a chat are reused before asking again. */
export const RIGHTS_TTL_MS = 60 * 1000;

/** Telegram's limit for a chat photo. */
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** A refused admin request: the reason goes back to the session as is. */
export class AdminRefusal extends Error {
  override name = "AdminRefusal";
}

export interface AdminDeps {
  telegram: TelegramPort;
  admin: AdminStore;
  botId: number;
  ownerId: number;
  policy: ConfirmPolicy;
  /** Whether sessions may act in a chat (the same chats they may send to). */
  canSendTo: (chatId: number) => boolean;
  /** Topic bookkeeping after the bot changed a topic itself. */
  topics: {
    update(chatId: number, threadId: number, change: Record<string, unknown>): void;
    forget(chatId: number, threadId: number): void;
  };
  accessOf: (userId: number) => SenderAccess;
  /** Called after the bot pinned a message itself (the store marks it pinned). */
  pinned?: (chatId: number, messageId: number) => void;
  /** Called when the bot joins a group (the switchboard reads its top pin). */
  joined?: (chatId: number) => void;
  /** Grants access to a person or allows a peer bot, once the owner confirmed; returns a summary. */
  grantAccess?: (grant: Extract<AdminAction, { kind: "grant-access" }>) => string;
  /** Carries out a managed-bot change (new token, access), once the owner confirmed. */
  managedBot?: (
    action: Extract<AdminAction, { kind: "managed-token" | "managed-access" }>,
  ) => Promise<string>;
  /** Changes the bot's own profile (immediately, or once the owner confirmed); returns a summary. */
  botProfile?: (change: Extract<AdminAction, { kind: "bot-profile" }>) => Promise<string>;
  /** A confirmation that will never be pressed (cancelled or expired): releases what it holds. */
  dropped?: (action: AdminAction) => void;
  /** Delivers an event to the attached session. */
  notify: (event: SessionEvent) => void;
  log: (line: string) => void;
  now?: () => number;
  confirmTimeoutMs?: number;
  /**
   * The thread of the owner's DM a confirmation goes to: the asking session's
   * own topic (docs/design/multi-session.md). Undefined: the owner's active topic or General.
   */
  ownerThread?: () => Promise<number | undefined>;
}

interface Rights {
  status: string;
  rights: string[];
  isForum: boolean;
  title?: string;
  at: number;
}

/**
 * Carries out admin actions sessions ask for, after checking the chat, the
 * bot's rights and the owner's confirmation policy, and keeps the bot's own
 * membership and member events from Telegram's membership updates.
 */
export class AdminService {
  readonly #deps: AdminDeps;
  readonly #rights = new Map<number, Rights>();
  readonly #timers = new Map<number, NodeJS.Timeout>();

  constructor(deps: AdminDeps) {
    this.#deps = deps;
    // Confirmations still open from before a restart can no longer be pressed meaningfully.
    for (const record of deps.admin.pendingActions()) {
      deps.admin.finishAction(record.id, "expired", "the switchboard restarted", this.#now());
    }
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  stopAll(): void {
    for (const timer of this.#timers.values()) {
      clearTimeout(timer);
    }
    this.#timers.clear();
  }

  /**
   * Handles a session's admin request. Throws {@link AdminRefusal} when refused. `confirm`
   * makes it wait for the owner's confirmation whatever the policy.
   */
  async request(
    chatId: number | undefined,
    action: AdminAction,
    requestedBy: string,
    confirm = false,
  ): Promise<AdminOutcome> {
    const spec = ACTIONS[action.kind];
    const chat = spec.noChat === true ? undefined : await this.#checkChat(chatId, action);
    const where = chat === undefined ? "the bot" : chat.label;
    const summary = describeAction(action, where);
    if (action.kind === "member-events") {
      const events = this.#deps.admin.memberEvents(chat?.id ?? 0, action.limit ?? 50);
      return { status: "done", summary: `${events.length} member event(s)`, result: events };
    }
    if (action.kind === "watch-members" || action.kind === "unwatch-members") {
      if (action.kind === "watch-members") {
        this.#deps.admin.watchMembers(chat?.id ?? 0, this.#now());
      } else {
        this.#deps.admin.unwatchMembers(chat?.id ?? 0);
      }
      return {
        status: "done",
        summary:
          action.kind === "watch-members"
            ? `member changes in ${where} will be delivered (Telegram reports them only while the bot is an administrator)`
            : `member changes in ${where} are no longer delivered`,
      };
    }
    if (spec.read === true) {
      const result = await this.#execute(chat?.id, action);
      return { status: "done", summary: result.summary, result: result.result };
    }
    if (confirm || needsConfirmation(action, this.#deps.policy)) {
      const id = this.#deps.admin.recordAction(
        chat?.id,
        action,
        summary,
        requestedBy,
        "pending",
        this.#now(),
      );
      await this.#askOwner(
        id,
        summary,
        requestedBy,
        action.kind === "grant-access"
          ? ["✅ Allow", "✖ Decline"]
          : action.kind === "bot-profile"
            ? ["✅ Apply", "✖ Cancel"]
            : undefined,
      );
      return { status: "pending", actionId: id, summary };
    }
    const id = this.#deps.admin.recordAction(
      chat?.id,
      action,
      summary,
      requestedBy,
      "running",
      this.#now(),
    );
    try {
      const result = await this.#execute(chat?.id, action);
      this.#deps.admin.finishAction(id, "done", result.summary, this.#now());
      return { status: "done", summary: result.summary, result: result.result };
    } catch (error) {
      const message = (error as Error).message;
      this.#deps.admin.finishAction(id, "failed", message, this.#now());
      throw new AdminRefusal(`${summary} failed: ${message}`);
    }
  }

  async #checkChat(
    chatId: number | undefined,
    action: AdminAction,
  ): Promise<{ id: number; label: string }> {
    if (chatId === undefined) {
      throw new AdminRefusal("this action needs a chat (chat_id)");
    }
    const spec = ACTIONS[action.kind];
    const isPrivate = chatId > 0;
    if (isPrivate) {
      if (spec.privateOk !== true) {
        throw new AdminRefusal(`${action.kind} works in groups only`);
      }
      if (!this.#deps.canSendTo(chatId)) {
        throw new AdminRefusal(
          "sessions may act only in the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
        );
      }
      return {
        id: chatId,
        label: chatId === this.#deps.ownerId ? "the owner's chat" : `chat ${chatId}`,
      };
    }
    const membership = this.#deps.admin.membership(chatId);
    const addedByOwner = membership?.byId === this.#deps.ownerId;
    if (!this.#deps.canSendTo(chatId) && !addedByOwner) {
      throw new AdminRefusal(
        "sessions may act only in chats where an allowed user addressed the bot, and groups the bot is in",
      );
    }
    const rights = await this.#botRights(chatId);
    const label = rights.title !== undefined ? `"${rights.title}"` : `chat ${chatId}`;
    if (spec.local === true) {
      return { id: chatId, label };
    }
    const isAdmin = rights.status === "administrator" || rights.status === "creator";
    if (spec.read !== true && !isAdmin) {
      throw new AdminRefusal(
        `the bot is not an administrator in ${label} (it is ${rights.status})`,
      );
    }
    if (
      (action.kind.startsWith("topic-") || action.kind.startsWith("general-")) &&
      action.kind !== "topic-icons" &&
      !rights.isForum
    ) {
      throw new AdminRefusal(`${label} has no topics (it is not a forum)`);
    }
    if (
      spec.right !== undefined &&
      rights.status === "administrator" &&
      !rights.rights.includes(spec.right)
    ) {
      throw new AdminRefusal(
        `the bot lacks the admin right ${spec.right} in ${label}; an administrator can grant it`,
      );
    }
    return { id: chatId, label };
  }

  async #botRights(chatId: number): Promise<Rights> {
    const cached = this.#rights.get(chatId);
    if (cached !== undefined && this.#now() - cached.at < RIGHTS_TTL_MS) {
      return cached;
    }
    let info: Awaited<ReturnType<TelegramPort["describeGroup"]>>;
    try {
      info = await this.#deps.telegram.describeGroup(chatId, this.#deps.botId);
    } catch (error) {
      throw new AdminRefusal(
        `cannot read the bot's rights in chat ${chatId}: ${(error as Error).message}`,
      );
    }
    const rights: Rights = {
      status: info.status,
      rights: info.rights,
      isForum: info.isForum,
      ...(info.title !== undefined && { title: info.title }),
      at: this.#now(),
    };
    this.#rights.set(chatId, rights);
    return rights;
  }

  async #askOwner(
    id: number,
    summary: string,
    requestedBy: string,
    [yes, no]: [string, string] = ["✅ Confirm", "✖ Cancel"],
  ): Promise<void> {
    const text =
      `🔐 ${requestedBy} asks to ${summary}.\n` +
      `Confirm within ${Math.round(this.#timeout() / 60000)} minutes, or it is dropped.`;
    let messageId: number | undefined;
    try {
      const threadId = await this.#deps.ownerThread?.();
      // Always audible: the owner has to act before the timeout.
      [messageId] = await this.#deps.telegram.send(this.#deps.ownerId, text, {
        ...(threadId !== undefined && { threadId }),
        replyMarkup: {
          inline_keyboard: [
            [
              { text: yes, callback_data: `a:${id}:y` },
              { text: no, callback_data: `a:${id}:n` },
            ],
          ],
        },
      });
    } catch (error) {
      this.#deps.admin.finishAction(
        id,
        "failed",
        `asking the owner failed: ${(error as Error).message}`,
      );
      throw new AdminRefusal(`could not ask the owner to confirm: ${(error as Error).message}`);
    }
    if (messageId !== undefined) {
      this.#deps.admin.setConfirmMessage(id, this.#deps.ownerId, messageId);
    }
    const timer = setTimeout(() => void this.#expire(id), this.#timeout());
    timer.unref();
    this.#timers.set(id, timer);
  }

  #timeout(): number {
    return this.#deps.confirmTimeoutMs ?? CONFIRM_TIMEOUT_MS;
  }

  async #expire(id: number): Promise<void> {
    this.#timers.delete(id);
    const record = this.#deps.admin.action(id);
    if (
      record === undefined ||
      !this.#deps.admin.finishAction(id, "expired", undefined, this.#now())
    ) {
      return;
    }
    this.#deps.dropped?.(record.action);
    await this.#closeConfirmation(record.confirmChat, record.confirmMessage);
    this.#deps.notify({
      type: "admin-result",
      actionId: id,
      ...(record.chatId !== undefined && { chatId: record.chatId }),
      summary: record.summary,
      outcome: "expired",
      detail: "the owner did not confirm in time",
    });
  }

  async #closeConfirmation(
    chatId: number | undefined,
    messageId: number | undefined,
  ): Promise<void> {
    if (chatId === undefined || messageId === undefined) {
      return;
    }
    try {
      await this.#deps.telegram.removeButtons(chatId, messageId);
    } catch (error) {
      this.#deps.log(`removing confirmation buttons failed: ${(error as Error).message}`);
    }
  }

  /**
   * A press on a confirmation button (`a:<id>:y|n`); returns whether it was
   * one, so other presses go on to the regular button handling. Only the
   * owner's press counts.
   */
  async onPress(press: CallbackPress): Promise<boolean> {
    const match = /^a:(\d{1,15}):([yn])$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const answer = async (text?: string) => {
      try {
        await this.#deps.telegram.answerCallback(press.id, text);
      } catch (error) {
        this.#deps.log(`answering a confirmation press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== this.#deps.ownerId) {
      await answer("Only the bot's owner can confirm this.");
      return true;
    }
    const id = Number(match[1]);
    const record = this.#deps.admin.action(id);
    const timer = this.#timers.get(id);
    if (record === undefined || !this.#deps.admin.claimPending(id)) {
      await answer("This request is no longer open.");
      return true;
    }
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#timers.delete(id);
    }
    await this.#closeConfirmation(record.confirmChat, record.confirmMessage);
    const base = {
      type: "admin-result" as const,
      actionId: id,
      ...(record.chatId !== undefined && { chatId: record.chatId }),
      summary: record.summary,
    };
    if (match[2] === "n") {
      this.#deps.admin.finishAction(id, "cancelled", "cancelled by the owner", this.#now());
      this.#deps.dropped?.(record.action);
      await answer("Cancelled.");
      this.#deps.notify({ ...base, outcome: "cancelled", detail: "the owner cancelled it" });
      return true;
    }
    await answer("Confirmed; doing it now.");
    try {
      const result = await this.#execute(record.chatId, record.action);
      this.#deps.admin.finishAction(id, "done", result.summary, this.#now());
      this.#deps.notify({ ...base, outcome: "done", detail: result.summary });
    } catch (error) {
      const message = (error as Error).message;
      this.#deps.admin.finishAction(id, "failed", message, this.#now());
      this.#deps.notify({ ...base, outcome: "failed", detail: message });
      try {
        await this.#deps.telegram.send(this.#deps.ownerId, `⚠️ Failed: ${message}`);
      } catch {
        // The session hears about it anyway.
      }
    }
    return true;
  }

  /** Performs an action (already checked and, where needed, confirmed). */
  async #execute(
    chatId: number | undefined,
    action: AdminAction,
  ): Promise<{ summary: string; result?: unknown }> {
    const telegram = this.#deps.telegram;
    if (action.kind === "grant-access") {
      const grant = this.#deps.grantAccess;
      if (grant === undefined) {
        throw new Error("this switchboard cannot grant access");
      }
      return { summary: grant(action) };
    }
    if (action.kind === "managed-token" || action.kind === "managed-access") {
      const managed = this.#deps.managedBot;
      if (managed === undefined) {
        throw new Error("this switchboard cannot manage bots");
      }
      return { summary: await managed(action) };
    }
    if (action.kind === "bot-profile") {
      const change = this.#deps.botProfile;
      if (change === undefined) {
        throw new Error("this switchboard cannot change the bot's profile");
      }
      return { summary: await change(action) };
    }
    if (action.kind === "set-photo") {
      const info = await stat(action.path);
      if (!info.isFile() || info.size > MAX_PHOTO_BYTES) {
        throw new Error("the photo must be a file of at most 10 MB");
      }
      await telegram.setChatPhoto(chatId ?? 0, action.path);
      return { summary: "chat photo changed" };
    }
    if (action.kind === "bot-topic-settings") {
      // Through setMySettings, which sends the bot's other settings as they are.
      await telegram.setMySettings({
        ...(action.hasTopics !== undefined && { hasTopics: action.hasTopics }),
        ...(action.usersCreateTopics !== undefined && {
          usersCreateTopics: action.usersCreateTopics,
        }),
        ...(action.sidebar !== undefined && { topicSidebar: action.sidebar }),
      });
      return { summary: "Change the bot's private-chat topic settings: done" };
    }
    const call = apiCall(action, chatId ?? 0);
    if (call === undefined) {
      throw new Error(`${action.kind} has no Bot API call`);
    }
    const result = await telegram.callApi(call.method, call.params);
    const id = chatId ?? 0;
    if (action.kind === "pin") {
      this.#deps.pinned?.(id, action.messageId);
    }
    switch (action.kind) {
      case "topic-create": {
        const topic = result as {
          message_thread_id: number;
          name: string;
          icon_color?: number;
          icon_custom_emoji_id?: string;
        };
        this.#deps.topics.update(id, topic.message_thread_id, {
          name: topic.name,
          createdAt: this.#now(),
          ...(topic.icon_color !== undefined && { iconColor: topic.icon_color }),
          ...(topic.icon_custom_emoji_id !== undefined && {
            iconEmoji: topic.icon_custom_emoji_id,
          }),
        });
        return {
          summary: `created the topic "${topic.name}" (topic ${topic.message_thread_id})`,
          result: { chatId: id, threadId: topic.message_thread_id, name: topic.name },
        };
      }
      case "topic-edit":
        this.#deps.topics.update(id, action.threadId, {
          ...(action.name !== undefined && action.name !== "" && { name: action.name }),
          ...(action.iconEmoji !== undefined && {
            iconEmoji: action.iconEmoji === "" ? null : action.iconEmoji,
          }),
        });
        return { summary: `edited topic ${action.threadId}` };
      case "topic-close":
      case "topic-reopen":
        this.#deps.topics.update(id, action.threadId, {
          closed: action.kind === "topic-close" ? 1 : 0,
        });
        return {
          summary: `${action.kind === "topic-close" ? "closed" : "reopened"} topic ${action.threadId}`,
        };
      case "topic-delete":
        this.#deps.topics.forget(id, action.threadId);
        return { summary: `deleted topic ${action.threadId}` };
      case "general-edit":
        this.#deps.topics.update(id, 1, { name: action.name });
        return { summary: `renamed the General topic to "${action.name}"` };
      case "general-hide":
      case "general-unhide":
        this.#deps.topics.update(id, 1, { hidden: action.kind === "general-hide" ? 1 : 0 });
        return {
          summary: `${action.kind === "general-hide" ? "hid" : "showed"} the General topic`,
        };
      case "topic-icons": {
        const stickers = (result as { emoji?: string; custom_emoji_id?: string }[]).map((s) => ({
          emoji: s.emoji,
          customEmojiId: s.custom_emoji_id,
        }));
        return { summary: `${stickers.length} topic icon(s)`, result: stickers };
      }
      case "promote":
        if (action.customTitle !== undefined) {
          await telegram.callApi("setChatAdministratorCustomTitle", {
            chat_id: id,
            user_id: action.userId,
            custom_title: action.customTitle,
          });
        }
        return {
          summary: Object.values(action.rights).some(Boolean)
            ? `promoted user ${action.userId}`
            : `demoted user ${action.userId}`,
        };
      case "invite-create":
      case "invite-edit": {
        const link = result as { invite_link: string; name?: string };
        return { summary: `invite link ${link.invite_link}`, result: link };
      }
      case "invite-export":
        return { summary: `new primary invite link ${String(result)}`, result };
      case "admins": {
        const admins = (result as TgChatMember[]).map((m) => ({
          user: this.#sender(m.user),
          status: m.status,
          ...(typeof m.custom_title === "string" && { title: m.custom_title }),
        }));
        return { summary: `${admins.length} administrator(s)`, result: admins };
      }
      case "member": {
        const m = result as TgChatMember;
        return {
          summary: `user ${action.userId} is ${m.status}`,
          result: { user: this.#sender(m.user), status: m.status },
        };
      }
      case "member-count":
        return { summary: `${String(result)} member(s)`, result };
      default:
        return {
          summary:
            describeAction(action, "the chat").replace(/^./, (c) => c.toUpperCase()) + ": done",
        };
    }
  }

  #sender(user: TgChatMember["user"]): SenderRef {
    const name = senderName(user);
    return {
      id: user.id,
      ...(name !== undefined && { name }),
      ...(user.username !== undefined && { username: user.username }),
      access: this.#deps.accessOf(user.id),
    };
  }

  /**
   * Membership updates: the bot's own status, member changes, join requests.
   * `guarded`: the guard answers this join request and tells the session itself.
   */
  async onMembership(update: MembershipUpdate, guarded = false): Promise<void> {
    const at = update.date * 1000;
    const chat = update.chat;
    const by = this.#sender(update.from);
    if (update.kind === "join-request") {
      const user = this.#sender(update.from);
      this.#deps.admin.recordMemberEvent(chat.id, {
        kind: "join-request",
        user,
        ...(update.inviteLink !== undefined && { detail: update.inviteLink }),
        at,
      });
      if (guarded) {
        return;
      }
      this.#deps.notify({
        type: "join-request",
        chatId: chat.id,
        ...(chat.title !== undefined && { title: chat.title }),
        user,
        ...(update.bio !== undefined && { bio: update.bio }),
        ...(update.inviteLink !== undefined && { inviteLink: update.inviteLink }),
      });
      return;
    }
    const oldStatus = update.old.status;
    const status = update.new.status;
    if (update.kind === "bot") {
      const rights = Object.entries(update.new)
        .filter(([key, on]) => key.startsWith("can_") && on === true)
        .map(([key]) => key);
      this.#rights.delete(chat.id);
      if (chat.id > 0) {
        return; // a private chat: blocked or unblocked, nothing to keep
      }
      this.#deps.admin.setMembership({
        chatId: chat.id,
        chatType: chat.type,
        ...(chat.title !== undefined && { title: chat.title }),
        status,
        rights,
        byId: update.from.id,
        updatedAt: at,
      });
      this.#deps.notify({
        type: "bot-membership",
        chatId: chat.id,
        ...(chat.title !== undefined && { title: chat.title }),
        chatType: chat.type,
        status,
        oldStatus,
        ...(status === "administrator" && { rights }),
        by,
      });
      const joined =
        (oldStatus === "left" || oldStatus === "kicked") &&
        status !== "left" &&
        status !== "kicked";
      if (joined) {
        this.#deps.joined?.(chat.id);
      }
      if (joined && update.from.id !== this.#deps.ownerId) {
        const name = by.name ?? (by.username !== undefined ? `@${by.username}` : `user ${by.id}`);
        try {
          await this.#deps.telegram.send(
            this.#deps.ownerId,
            `ℹ️ ${name} (id ${by.id}) added me to "${chat.title ?? chat.id}" (${chat.type}).`,
          );
        } catch (error) {
          this.#deps.log(`telling the owner about a new group failed: ${(error as Error).message}`);
        }
      }
      return;
    }
    const user = this.#sender(update.new.user);
    const source = joinSourceOf(update, this.#deps.ownerId);
    this.#deps.admin.recordMemberEvent(chat.id, {
      kind: "change",
      user,
      oldStatus,
      status,
      byId: update.from.id,
      ...(source !== undefined && { source }),
      at,
    });
    if (this.#deps.admin.watchesMembers(chat.id)) {
      this.#deps.notify({
        type: "member-change",
        chatId: chat.id,
        ...(chat.title !== undefined && { title: chat.title }),
        user,
        status,
        oldStatus,
        ...(update.from.id !== update.new.user.id && { by }),
      });
    }
  }
}
