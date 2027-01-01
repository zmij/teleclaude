import type { ObservedEvent, ScreenAnswer, ScreenInput } from "../extension-sdk/index.js";
import type { DeliverEditsConfig } from "../shared/config.js";
import { excludedBy } from "../shared/exclude.js";
import type { TgEntity } from "../shared/format.js";
import {
  BUSINESS_REPLY_WINDOW_MS,
  type BusinessChatHeader,
  type BusinessChatSummary,
  type BusinessConnectionInfo,
  type BusinessMessageEvent,
  type BusinessMessageRecord,
  DEFAULT_SECRETARY_REFUSAL,
  parseSecretaryChatKey,
  SECRETARY_DEFAULT_KEY,
  SECRETARY_UNLISTED,
  type SecretaryChat,
  type SecretaryChatCard,
  type SecretaryChatSetting,
  type SecretaryConfig,
  type SecretaryExcludeSetting,
  type SecretaryHistoryPage,
  type SecretaryResult,
  type SecretarySwitches,
  type SecretaryWakeEvent,
  secretaryChatExcluded,
  secretaryChatKey,
  secretaryChatOf,
  secretaryPageForward,
  secretarySwitchesOf,
  withSecretaryChats,
  withSecretaryExcludes,
} from "../shared/secretary.js";
import {
  ANOTHER_BOT,
  type BusinessChatFacts,
  type BusinessChatRow,
  type BusinessStore,
  isThisBots,
  ownerConnectionOf,
  type StoredConnection,
} from "./business-store.js";
import {
  type BusinessConnectionUpdate,
  type BusinessMessageUpdate,
  type BusinessUpdate,
  parseBusinessConnection,
  parseBusinessMessage,
} from "./business-updates.js";
import { EditRelay } from "./edits.js";
import {
  albumProblem,
  MAX_CAPTION_LENGTH,
  type MediaInfo,
  type MediaKind,
  type SendKind,
} from "./media.js";
import { checkedFiles } from "./media-service.js";
import { type HeldHandOver, markOf } from "./screening.js";
import { isBusinessPeerUsageMissing } from "./telegram.js";

/**
 * Secretary mode (docs/design/secretary.md): the bot connected to its owner's
 * Telegram account through Chat Automation.
 *
 * - **Discovery, always:** every business connection Telegram reports is
 *   stored and the owner told of it (made, changed, ended), whoever made it.
 *   Only the configured owner's connection is ever handled.
 * - **Recording, with `secretary:`:** every message, edit and deletion of the
 *   owner's connection is stored in its own tables. Without `secretary:`
 *   nothing of the chats is kept.
 * - **Per chat, two switches:** `route` (its messages go to the secretary role
 *   as data, `business-message`, as they come) and `reply` (the role may send
 *   there as the owner), independent. From `secretary.chats`, and changed at
 *   runtime by the owner (`/secretary`) or the role (the tool's `set`), kept in
 *   the store over the config. Every other chat takes `secretary.default`
 *   (the owner's runtime default over it), else is only recorded.
 * - **Loop guards:** the owner's chat with this bot itself is dropped (those
 *   messages reach the bot the normal way); what the bot sent on the owner's
 *   behalf is recorded but never routed, nor its edits. Nothing else: a chat
 *   with a bot is routed like any other (the owner's decision; the `peers:`
 *   limits are the group peer guards' only).
 * - **Replies:** the role sends into a chat whose `reply` is on, routed or
 *   not, while the connection is enabled and may reply.
 * - **Edits and deletions** are recorded, every earlier version kept (evidence
 *   in a dispute). An edit of a routed message follows the bot's own edit
 *   rules (`deliver-edits`, edits.ts); deletions reach the role only with
 *   `secretary.deletions: notify`.
 * - **Others connecting the bot** get a fixed, polite refusal at most once a
 *   day each (`secretary.refusal`); no model reads anything of theirs.
 */

/** How often someone other than the owner is told the bot won't work for them (owner's choice: once a day). */
export const REFUSAL_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface SecretaryDeps {
  /** The bot's own user id. */
  botId: number;
  ownerId: number;
  /** The bot's `secretary:` now (reloads change it). */
  config: () => SecretaryConfig | undefined;
  /**
   * The chats' settings changed at runtime (the store's `bot_settings`), over
   * the config's `secretary.chats`, and the default for the chats not listed,
   * over `secretary.default`. Absent: the config alone.
   */
  chatSettings?: {
    list(): SecretaryChatSetting[];
    set(setting: SecretaryChatSetting): void;
    clear(key: string): void;
    getDefault(): SecretarySwitches | undefined;
    setDefault(switches: SecretarySwitches): void;
    clearDefault(): void;
    /**
     * The chats excluded from the record (or let in) at runtime, over `secretary.exclude.chats`
     * (the "Manage bot" card). Absent: only the config excludes.
     */
    excludes?(): SecretaryExcludeSetting[];
    setExclude?(setting: SecretaryExcludeSetting): void;
    clearExclude?(key: string): void;
  };
  store: BusinessStore;
  /** Calls the Bot API (getBusinessConnection, sendMessage). */
  callApi: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Tells the owner in their chat with the bot. */
  tellOwner: (text: string, kind: "connection") => Promise<void>;
  /** Hands a routed message to the sessions (routed to its role). */
  deliver: (event: BusinessMessageEvent) => void;
  /** Logs with ids only: never names or texts. */
  log: (event: string, text: string, attributes: Record<string, string | number | boolean>) => void;
  /**
   * Tells the extensions that observe what the bot sees (`sdk.observe`) of a
   * recorded message: the knowledge extension classifies them when its config
   * says so (docs/knowledge.md#secretary-chats).
   */
  observe?: (event: Extract<ObservedEvent, { type: "business-message" }>) => void;
  /**
   * The screener (docs/design/spam-filter.md#the-screening-hook), asked of the other side's
   * messages after the record kept them and before they are observed and routed; the caller
   * adds what the record knows of the chat. Undefined: not screened.
   */
  screen?: (input: Omit<ScreenInput, "secretary">) => ScreenAnswer | undefined;
  /** Whether a person has access to the bot (the screener is told; default: nobody). */
  hasAccess?: (userId: number) => boolean;
  /**
   * A person (not the owner, not a bot) wrote in a private chat, recorded: the envoy's lazy
   * backfill takes its chat (docs/envoy.md#lazy-backfill), and the message, for the envoy's one
   * lookup of a person its session doesn't know. Ids only.
   */
  personMessage?: (chatId: number, messageId: number) => void;
  /** The bot's `deliver-edits` now: edits of routed messages follow it. */
  deliverEdits?: () => DeliverEditsConfig | undefined;
  /** A timer for the edits' debounce. */
  setTimer?: (ms: number, run: () => void) => { cancel(): void };
  now?: () => number;
  /**
   * As callApi, for the methods that upload the session's files (a media reply): a `{ localFile }`
   * in the parameters is uploaded. Absent: callApi.
   */
  callApiWithFiles?: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  /**
   * The file of a message of the owner's private chat with the bot, as the bot's store keeps it
   * (a media reply's copy re-sends it by its file id). Absent: nothing can be copied.
   */
  ownerMedia?: (messageId: number) => Pick<MediaInfo, "kind" | "fileId"> | undefined;
}

/**
 * A media reply into a chat (docs/secretary.md#replies-with-files): the session's files (paths
 * the caller resolved: uploads of other users' sessions are the switchboard's own copies by now),
 * or copies of messages of the owner's private chat with the bot (by message id); one, or an
 * album of 2-10. The caption goes as plain text plus its entities.
 */
export interface SecretaryMediaReply {
  files?: { path?: string | undefined; kind?: SendKind | undefined }[];
  copy?: number[];
  caption?: string;
  captionEntities?: TgEntity[];
}

/** A media reply's file: one of the session's (uploaded), or one Telegram keeps (by its file id). */
type ReplyFile = { kind: MediaKind; path: string } | { kind: MediaKind; fileId: string };

/** The Bot API method that sends one file of a kind, and its file's parameter. */
const SEND_METHODS: Record<MediaKind, { method: string; field: string }> = {
  photo: { method: "sendPhoto", field: "photo" },
  document: { method: "sendDocument", field: "document" },
  video: { method: "sendVideo", field: "video" },
  audio: { method: "sendAudio", field: "audio" },
  voice: { method: "sendVoice", field: "voice" },
  animation: { method: "sendAnimation", field: "animation" },
  sticker: { method: "sendSticker", field: "sticker" },
  video_note: { method: "sendVideoNote", field: "video_note" },
};

/** Telegram's limit on a text message. */
const MAX_TEXT = 4096;

/** No connection's id (Telegram's never is empty): without one, the record is a backfill's alone. */
const NO_CONNECTION = "";

export class SecretaryError extends Error {
  override name = "SecretaryError";
}

export class Secretary {
  readonly #deps: SecretaryDeps;
  readonly #now: () => number;
  /** Connection ids getBusinessConnection could not read: asked again only when Telegram reports them. */
  readonly #unreadable = new Set<string>();
  /** Edits of routed messages, by the bot's own edit rules (keyed by chat and message). */
  readonly #edits: EditRelay;
  /** The latest edited version of each routed message whose edit waits for its debounce. */
  readonly #editEvents = new Map<string, BusinessMessageEvent>();
  /** The message whose edit is being handed to the relay (its debounce timer cleans up after it). */
  #editKey: string | undefined;

  constructor(deps: SecretaryDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    const setTimer =
      deps.setTimer ??
      ((ms: number, run: () => void) => {
        const timer = setTimeout(run, ms);
        timer.unref?.();
        return { cancel: () => clearTimeout(timer) };
      });
    this.#edits = new EditRelay({
      config: () => deps.deliverEdits?.(),
      // The chat is on the allowlist: both sides' edits count.
      allowed: () => true,
      // The role's messages are never queued by the switchboard's marks.
      queuedBy: () => undefined,
      handedTo: (chatId, messageId) =>
        this.#editEvents.has(`${chatId}:${messageId}`) ? "role" : undefined,
      replaceQueued: async () => false,
      deliver: async (_role, edit, previous, model) => {
        const key = `${edit.chatId}:${edit.messageId}`;
        const event = this.#editEvents.get(key);
        this.#editEvents.delete(key);
        if (event === undefined) {
          return false;
        }
        this.#deps.deliver({ ...event, previous, model });
        this.#deps.log("secretary.edit_routed", "an edit goes to the secretary role", {
          chat_id: edit.chatId,
          message_id: edit.messageId,
        });
        return true;
      },
      now: this.#now,
      setTimer: (ms, run) => {
        const key = this.#editKey;
        return setTimer(ms, () => {
          run();
          // Passed on, or edited back to what the role got: nothing waits any more.
          if (key !== undefined) {
            this.#editEvents.delete(key);
          }
        });
      },
      log: (line) => this.#deps.log("secretary.edit", line, {}),
    });
  }

  /** The `secretary:` in force: the config, with the runtime chat settings over it. */
  #config(): SecretaryConfig | undefined {
    return withSecretaryExcludes(
      withSecretaryChats(
        this.#deps.config(),
        this.#deps.chatSettings?.list() ?? [],
        this.#deps.chatSettings?.getDefault(),
      ),
      this.#deps.chatSettings?.excludes?.() ?? [],
    );
  }

  /**
   * The `secretary:` in force, the owner's runtime changes over the config (its chats, its
   * default, its exclusions): what the record's own checks outside this class read.
   */
  inForce(): SecretaryConfig | undefined {
    return this.#config();
  }

  /**
   * The default in force for the chats not listed: the owner's runtime one,
   * else `secretary.default`, else off; and where it comes from.
   */
  defaultSwitches(): SecretarySwitches & { source: "runtime" | "config" | "none" } {
    const runtime = this.#deps.chatSettings?.getDefault();
    if (runtime !== undefined) {
      return { ...runtime, source: "runtime" };
    }
    const configured = this.#deps.config()?.default;
    return configured === undefined
      ? { ...SECRETARY_UNLISTED, source: "none" }
      : { ...configured, source: "config" };
  }

  /**
   * Changes a chat's switches at runtime (`/secretary`, the tool's `set`):
   * kept in the store over the config, or dropped when it matches the config
   * again. `chat`: a user id or `@username` (a recorded chat's username is
   * resolved to its id), or `*` for the default of the chats not listed.
   */
  setChat(
    chat: string,
    change: { route?: boolean; reply?: boolean },
  ): Extract<SecretaryResult, { action: "set" }> {
    const config = this.#deps.config();
    if (config === undefined) {
      throw new SecretaryError("secretary mode is not configured for this bot (secretary:)");
    }
    const settings = this.#deps.chatSettings;
    if (settings === undefined) {
      throw new SecretaryError("this switchboard can't change secretary chats at runtime");
    }
    if (change.route === undefined && change.reply === undefined) {
      throw new SecretaryError("say route or reply (on or off)");
    }
    if (chat.trim() === SECRETARY_DEFAULT_KEY) {
      return this.#setDefault(config, settings, change);
    }
    const named = parseSecretaryChatKey(chat);
    if (named === undefined) {
      throw new SecretaryError("a chat is a user id or an @username");
    }
    const target = this.#resolve(named);
    const key = secretaryChatKey(target);
    const now = secretarySwitchesOf(this.#config(), target);
    const next = {
      route: change.route ?? now.route,
      reply: change.reply ?? now.reply,
    };
    // The runtime settings for this chat, under its id and its username alike, go;
    // one is kept when it differs from the config.
    for (const stale of settings.list()) {
      const other = parseSecretaryChatKey(stale.key);
      if (other !== undefined && this.#sameChat(other, target)) {
        settings.clear(stale.key);
      }
    }
    // Without its own runtime setting the chat has its config entry, else the default in force.
    const base = secretaryChatOf(config, target) ?? this.defaultSwitches();
    const matches = base.route === next.route && base.reply === next.reply;
    if (!matches) {
      settings.set({ key, ...next });
    }
    this.#deps.log("secretary.chat_set", "a secretary chat's settings changed", {
      ...(target.id !== undefined && { chat_id: target.id }),
      route: next.route,
      reply: next.reply,
      runtime: !matches,
    });
    return { action: "set", chat: key, ...next, source: matches ? "config" : "runtime" };
  }

  /**
   * Changes the default of the chats not listed (`*`): kept in the store over
   * `secretary.default`, or dropped when it matches the config again. Logged
   * at info level: `reply` on lets the role answer as the owner in every chat
   * not listed, new ones included.
   */
  #setDefault(
    config: SecretaryConfig,
    settings: NonNullable<SecretaryDeps["chatSettings"]>,
    change: { route?: boolean; reply?: boolean },
  ): Extract<SecretaryResult, { action: "set" }> {
    const now = this.defaultSwitches();
    const next = { route: change.route ?? now.route, reply: change.reply ?? now.reply };
    const configured = config.default ?? SECRETARY_UNLISTED;
    const matches = configured.route === next.route && configured.reply === next.reply;
    if (matches) {
      settings.clearDefault();
    } else {
      settings.setDefault(next);
    }
    this.#deps.log(
      "secretary.default_set",
      `the secretary default for chats not listed changed: route ${next.route ? "on" : "off"}, reply ${next.reply ? "on" : "off"}`,
      { route: next.route, reply: next.reply, runtime: !matches },
    );
    return {
      action: "set",
      chat: SECRETARY_DEFAULT_KEY,
      ...next,
      source: matches ? "config" : "runtime",
    };
  }

  /**
   * Every chat with settings or recorded messages: its key, name, switches,
   * and where they come from, for `/secretary`. `byDefault`: not listed nor
   * changed on its own, so it runs on the default. A chat only an envoy
   * backfill knows (nothing of it seen live) is marked `backfillOnly`, and
   * takes the default like any other recorded chat.
   */
  chatSettingsList(): {
    key: string;
    name?: string;
    route: boolean;
    reply: boolean;
    runtime: boolean;
    byDefault: boolean;
    bot?: boolean;
    backfillOnly?: boolean;
  }[] {
    const config = this.#config();
    const runtime = this.#deps.chatSettings?.list() ?? [];
    const recorded = this.#deps.store.chats(this.#current()?.id ?? NO_CONNECTION);
    const rows: ReturnType<Secretary["chatSettingsList"]> = [];
    const seen: SecretaryChat[] = [];
    const add = (
      chat: { id?: number; username?: string },
      name?: string,
      bot?: boolean,
      backfillOnly?: boolean,
    ) => {
      const target = this.#resolve(chat);
      if (seen.some((other) => this.#sameChat(other, target))) {
        return;
      }
      const entry = secretarySwitchesOf(config, target);
      seen.push({ ...target, route: false, reply: false });
      rows.push({
        key: secretaryChatKey(target),
        ...(name !== undefined && { name }),
        route: entry.route,
        reply: entry.reply,
        byDefault: entry.byDefault,
        runtime: runtime.some((setting) => {
          const other = parseSecretaryChatKey(setting.key);
          return other !== undefined && this.#sameChat(other, target);
        }),
        ...(bot === true && { bot: true }),
        ...(backfillOnly === true && { backfillOnly: true }),
      });
    };
    for (const chat of config?.chats ?? []) {
      const known = recorded.find((row) =>
        this.#sameChat(chat, { id: row.chatId, username: row.username }),
      );
      add(
        chat,
        known?.name ?? (known?.username === undefined ? undefined : `@${known.username}`),
        known?.bot,
        known !== undefined && !known.live,
      );
    }
    for (const row of recorded) {
      add(
        { id: row.chatId, ...(row.username !== undefined && { username: row.username }) },
        row.name ?? (row.username === undefined ? undefined : `@${row.username}`),
        row.bot,
        !row.live,
      );
    }
    return rows;
  }

  /**
   * One chat as the "Manage bot" card shows it (docs/secretary.md#manage-bot): what the record
   * knows of it, its switches, and its reply window by the record. Undefined when the record holds
   * nothing of it.
   */
  chatCard(chatId: number): SecretaryChatCard | undefined {
    const connectionId = this.#current()?.id ?? NO_CONNECTION;
    const facts = this.#deps.store.chatFacts(connectionId, chatId);
    if (facts === undefined) {
      return undefined;
    }
    const lastIncoming = this.#deps.store.lastIncoming(connectionId, chatId);
    return {
      ...this.#header(facts),
      ...(lastIncoming !== undefined && { lastIncoming }),
      replyWindowOpen:
        lastIncoming !== undefined && this.#now() - lastIncoming < BUSINESS_REPLY_WINDOW_MS,
    };
  }

  /**
   * A chat's switches in force, recorded or not: route and reply (its entry, else the default:
   * `byDefault`), whether it is excluded from the record by chat, and whether the owner changed
   * any of them at runtime (kept until `/settings save`).
   */
  switchesOf(chat: { id: number; username?: string | undefined }): SecretarySwitches & {
    byDefault: boolean;
    excluded: boolean;
    runtime: boolean;
  } {
    const config = this.#config();
    const target = { id: chat.id, ...(chat.username !== undefined && { username: chat.username }) };
    const entry = secretarySwitchesOf(config, target);
    const mine = (key: string): boolean => {
      const other = parseSecretaryChatKey(key);
      return other !== undefined && this.#sameChat(other, target);
    };
    const runtime =
      (this.#deps.chatSettings?.list() ?? []).some((setting) => mine(setting.key)) ||
      (this.#deps.chatSettings?.excludes?.() ?? []).some((setting) => mine(setting.key));
    return {
      route: entry.route,
      reply: entry.reply,
      byDefault: entry.byDefault,
      excluded: secretaryChatExcluded(config, target),
      runtime,
    };
  }

  /**
   * Excludes a chat from the record, or lets it in again, at runtime (the "Manage bot" card):
   * kept in the store over `secretary.exclude.chats`, or dropped when it matches the config
   * again. Letting in a chat the config excludes by username needs that username (the record's).
   * From when it is set: nothing already recorded is deleted.
   */
  setExcluded(chat: { id: number; username?: string | undefined }, excluded: boolean): boolean {
    const config = this.#deps.config();
    if (config === undefined) {
      throw new SecretaryError("secretary mode is not configured for this bot (secretary:)");
    }
    const settings = this.#deps.chatSettings;
    if (settings?.setExclude === undefined || settings.clearExclude === undefined) {
      throw new SecretaryError("this switchboard can't change secretary exclusions at runtime");
    }
    const target = { id: chat.id, ...(chat.username !== undefined && { username: chat.username }) };
    for (const stale of settings.excludes?.() ?? []) {
      const other = parseSecretaryChatKey(stale.key);
      if (other !== undefined && this.#sameChat(other, target)) {
        settings.clearExclude(stale.key);
      }
    }
    const configured = secretaryChatExcluded(config, target);
    if (configured !== excluded) {
      if (excluded) {
        settings.setExclude({ key: String(chat.id), excluded: true });
      } else {
        // Every config entry that names the chat is let in: its id, and its username.
        const filter = config.exclude;
        if (filter?.chatIds.includes(chat.id) === true) {
          settings.setExclude({ key: String(chat.id), excluded: false });
        }
        const username = target.username?.toLowerCase();
        if (username !== undefined && filter?.usernames.includes(username) === true) {
          settings.setExclude({ key: `@${username}`, excluded: false });
        }
      }
    }
    this.#deps.log("secretary.exclude_set", "a secretary chat's exclusion changed", {
      chat_id: chat.id,
      excluded,
      runtime: configured !== excluded,
    });
    return excluded;
  }

  /**
   * The owner's "Manage bot" tap on a recorded chat, for the secretary role: the chat and the
   * record's latest page of it (as the `secretary` tool's history gives it by default, `limit`
   * messages), data for the role to catch up on. Undefined when secretary mode isn't configured,
   * the chat is excluded, or the record holds nothing of it.
   */
  wakeEvent(chatId: number, limit: number): SecretaryWakeEvent | undefined {
    const config = this.#config();
    const card = this.chatCard(chatId);
    if (config === undefined || card === undefined) {
      return undefined;
    }
    if (secretaryChatExcluded(config, { id: chatId, username: card.username })) {
      return undefined;
    }
    const connection = this.#current();
    const read = this.#deps.store.history(connection?.id ?? NO_CONNECTION, chatId, { limit });
    return {
      type: "secretary-wake",
      role: config.role,
      chat: {
        id: chatId,
        ...(card.name !== undefined && { name: card.name }),
        ...(card.username !== undefined && { username: card.username }),
        ...(card.bot === true && { bot: true }),
      },
      messages: read?.messages ?? [],
      ...(read?.more === true && { more: true }),
      ...(card.lastIncoming !== undefined && { lastIncoming: card.lastIncoming }),
      replyWindowOpen: card.replyWindowOpen,
      canReply:
        card.reply && connection?.enabled === true && connection.rights.includes("can_reply"),
    };
  }

  /** A chat named by username, resolved to its id when it was recorded. */
  #resolve(chat: { id?: number; username?: string }): { id?: number; username?: string } {
    if (chat.id !== undefined || chat.username === undefined) {
      return chat;
    }
    // Any source's record: a chat a backfill imported resolves too.
    const known = this.#deps.store.chatByUsername(chat.username);
    return known === undefined ? chat : { id: known, username: chat.username };
  }

  #sameChat(
    a: { id?: number; username?: string | undefined },
    b: { id?: number; username?: string | undefined },
  ): boolean {
    return (
      (a.id !== undefined && a.id === b.id) ||
      (a.username !== undefined &&
        b.username !== undefined &&
        a.username.toLowerCase() === b.username.toLowerCase())
    );
  }

  async onUpdate(update: BusinessUpdate): Promise<void> {
    switch (update.kind) {
      case "connection":
        this.#unreadable.delete(update.connection.id);
        await this.#connection(update.connection);
        return;
      case "message":
        await this.#message(update.message, update.edited);
        return;
      case "deleted": {
        const connection = await this.#ownerConnection(update.connectionId);
        if (connection === undefined || this.#config() === undefined) {
          return;
        }
        const changed = this.#deps.store.deleted(
          update.connectionId,
          update.chatId,
          update.messageIds,
          this.#now(),
        );
        this.#deps.log("secretary.deleted", "messages of a business chat were deleted", {
          chat_id: update.chatId,
          count: changed,
        });
        this.#deletionNotice(connection, update.chatId, update.messageIds);
        return;
      }
    }
  }

  /**
   * The connections the bot knows, most recent first, one per connection id: this bot's, then
   * those of the bot the config key had before (its token changed), marked so.
   */
  connections(): BusinessConnectionInfo[] {
    const seen = new Set<string>();
    const unique = this.#deps.store.connections().filter((connection) => {
      if (seen.has(connection.id)) {
        return false;
      }
      seen.add(connection.id);
      return true;
    });
    const botId = this.#deps.botId;
    return [
      ...unique.filter((c) => isThisBots(c, botId)).map((c) => this.#info(c)),
      ...unique.filter((c) => !isThisBots(c, botId)).map((c) => this.#info(c)),
    ];
  }

  /**
   * At the start, with the bot id known: which bot the connections recorded without one belong
   * to. `lastBotId` is the bot the store last ran with: the same one, they are this bot's;
   * another (the config key got another bot's token), they are that one's. Not known (the store
   * never noted one): each is asked of Telegram, whose getBusinessConnection reads only this
   * bot's connections, so a refusal makes it another bot's. Messages are never touched.
   */
  async settleBots(lastBotId: number | undefined): Promise<void> {
    const botId = this.#deps.botId;
    if (lastBotId !== undefined) {
      const changed = this.#deps.store.setUnknownConnectionsBot(lastBotId);
      if (changed > 0) {
        this.#deps.log("secretary.connections_settled", "business connections given their bot", {
          count: changed,
          previous_bot: lastBotId !== botId,
        });
      }
      return;
    }
    for (const connection of this.#deps.store.connections()) {
      if (connection.botId !== undefined) {
        continue;
      }
      try {
        const raw = await this.#deps.callApi("getBusinessConnection", {
          business_connection_id: connection.id,
        });
        if (parseBusinessConnection(raw) !== undefined) {
          this.#deps.store.setConnectionBot(connection.id, botId);
        }
      } catch (error) {
        // Telegram's 400 (not found): not this bot's. Anything else (the network) says nothing.
        const code = (error as { error_code?: unknown }).error_code;
        if (code === 400) {
          this.#deps.store.setConnectionBot(connection.id, ANOTHER_BOT);
          this.#deps.log(
            "secretary.connection_previous_bot",
            "a recorded business connection is another bot's (the token changed?); not used",
            { user_id: connection.userId },
          );
        } else {
          this.#deps.log("secretary.lookup_failed", "reading a business connection failed", {
            error: (error as Error).message,
          });
        }
      }
    }
  }

  /**
   * The owner's chats, most recent first: the connection's, and those an envoy backfill imported
   * (a chat only a backfill knows marked so). Without a connection, the backfill's alone.
   */
  chats(): BusinessChatSummary[] {
    return this.#deps.store
      .chats(this.#current()?.id ?? NO_CONNECTION)
      .map((chat) => this.#summary(chat));
  }

  /**
   * A page of one chat's record, oldest first, chat automation's and a backfill's messages
   * together, each marked by its source (docs/secretary.md#the-record-for-the-role).
   */
  history(
    chatId: number,
    page: SecretaryHistoryPage,
  ): Extract<SecretaryResult, { action: "history" }> {
    const connectionId = this.#current()?.id ?? NO_CONNECTION;
    const chat = this.#deps.store.chatFacts(connectionId, chatId);
    const read = this.#deps.store.history(connectionId, chatId, page);
    if (read === undefined) {
      throw new SecretaryError(
        `message ${page.before ?? page.after} is not in the record of chat ${chatId}`,
      );
    }
    const forward = secretaryPageForward(page);
    this.#deps.log("secretary.history", "the secretary role read a chat's record", {
      chat_id: chatId,
      count: read.messages.length,
      backfilled: read.messages.filter((message) => message.backfilled === true).length,
      more: read.more,
      forward,
    });
    return {
      action: "history",
      chat: chat === undefined ? undefined : this.#header(chat),
      messages: read.messages,
      ...(read.more && { more: true }),
      ...(forward && { forward: true }),
    };
  }

  /** Sends a text into a chat whose `reply` is on, on the owner's behalf; returns its message id. */
  /**
   * Why a reply into a chat can't go now, as `reply` would refuse it, or because Telegram's
   * 24-hour window is closed by the record (Telegram is the judge: an open one may still be
   * refused); undefined: it may. For a draft's Send button (docs/secretary.md#compose-reply).
   */
  cannotReply(chatId: number): string | undefined {
    const config = this.#config();
    if (config === undefined) {
      return "secretary mode is not configured for this bot";
    }
    const connection = this.#current();
    if (connection === undefined) {
      return "your account has not connected this bot";
    }
    if (!connection.enabled || !connection.rights.includes("can_reply")) {
      return "your connection doesn't let the bot reply now (paused, or Telegram's rights)";
    }
    const card = this.chatCard(chatId);
    const switches = this.switchesOf({
      id: chatId,
      ...(card?.username !== undefined && { username: card.username }),
    });
    if (switches.excluded) {
      return "the chat is excluded from the record";
    }
    if (!switches.reply) {
      return "the chat's reply switch is off";
    }
    if (card?.replyWindowOpen !== true) {
      return "by the record they haven't written in the last 24 hours, and Telegram lets the bot answer for you only then";
    }
    return undefined;
  }

  async reply(chatId: number, text: string): Promise<number> {
    const config = this.#config();
    if (config === undefined) {
      throw new SecretaryError("secretary mode is not configured for this bot (secretary:)");
    }
    if (text.trim() === "") {
      throw new SecretaryError("the text is empty");
    }
    if (text.length > MAX_TEXT) {
      throw new SecretaryError(`the text is longer than Telegram's ${MAX_TEXT} characters`);
    }
    const { connection, chat } = this.#replyTarget(config, chatId);
    let sent: { message_id?: unknown; date?: unknown; chat?: { username?: unknown } } | undefined;
    try {
      sent = (await this.#deps.callApi("sendMessage", {
        business_connection_id: connection.id,
        chat_id: chatId,
        text,
      })) as typeof sent;
    } catch (error) {
      if (isBusinessPeerUsageMissing(error)) {
        throw new SecretaryError(this.#replyWindowClosed(connection.id, chatId));
      }
      throw error;
    }
    const messageId = sent?.message_id;
    if (typeof messageId !== "number") {
      throw new SecretaryError("Telegram returned no message id");
    }
    const excluded =
      excludedBy(config.exclude, {
        chatId,
        // The chat as the record knows it, else as Telegram's answer names it.
        chatUsername:
          chat?.username ??
          (typeof sent?.chat?.username === "string" ? sent.chat.username : undefined),
        kind: "text",
      }) !== undefined;
    if (excluded) {
      // An excluded chat is never recorded, the bot's own words there either.
      return messageId;
    }
    this.#deps.store.record(
      {
        connectionId: connection.id,
        chatId,
        messageId,
        chatName: chat?.name,
        chatUsername: chat?.username,
        outgoing: true,
        byBot: true,
        from: { id: connection.userId },
        kind: "text",
        text,
        date: typeof sent?.date === "number" ? sent.date * 1000 : this.#now(),
      },
      this.#now(),
    );
    this.#deps.log("secretary.replied", "the secretary answered on the owner's behalf", {
      chat_id: chatId,
      message_id: messageId,
    });
    return messageId;
  }

  /**
   * The rules every reply into a chat passes, text or files: the owner's connection, enabled
   * and with the right to reply, and the chat's reply switch on. Telegram judges the 24-hour
   * window itself (a refusal is explained by #replyWindowClosed).
   */
  #replyTarget(
    config: SecretaryConfig,
    chatId: number,
  ): { connection: StoredConnection; chat: BusinessChatFacts | undefined } {
    const connection = this.#current();
    if (connection === undefined) {
      throw new SecretaryError("the owner's account has not connected this bot");
    }
    if (!connection.enabled) {
      throw new SecretaryError("the owner's connection is paused or ended in Telegram");
    }
    if (!connection.rights.includes("can_reply")) {
      throw new SecretaryError(
        "the owner's connection does not let the bot reply (Telegram's rights)",
      );
    }
    const chat = this.#deps.store.chatFacts(connection.id, chatId);
    const entry = secretarySwitchesOf(config, {
      id: chatId,
      ...(chat?.username !== undefined && { username: chat.username }),
    });
    if (!entry.reply) {
      throw new SecretaryError(
        "replies are off in this chat (its reply switch: secretary.chats or secretary.default, /secretary reply, or this tool's set)",
      );
    }
    return { connection, chat };
  }

  /**
   * Sends files into a chat whose `reply` is on, on the owner's behalf, by the text reply's rules
   * (docs/secretary.md#replies-with-files): the session's files, or copies of messages of the
   * owner's private chat with the bot, re-sent by the file ids the bot's store keeps (the Bot
   * API copies and forwards nothing on a business connection). Returns the sent message ids.
   */
  async replyMedia(chatId: number, reply: SecretaryMediaReply): Promise<number[]> {
    const config = this.#config();
    if (config === undefined) {
      throw new SecretaryError("secretary mode is not configured for this bot (secretary:)");
    }
    const given = (reply.files?.length ?? 0) + (reply.copy?.length ?? 0);
    if ((reply.files?.length ?? 0) > 0 && (reply.copy?.length ?? 0) > 0) {
      throw new SecretaryError("give files or messages to copy, not both");
    }
    if (given < 1 || given > 10) {
      throw new SecretaryError("a media reply sends 1 to 10 files");
    }
    if (reply.caption !== undefined && reply.caption.length > MAX_CAPTION_LENGTH) {
      throw new SecretaryError(`captions are limited to ${MAX_CAPTION_LENGTH} characters`);
    }
    const { connection, chat } = this.#replyTarget(config, chatId);
    const files: ReplyFile[] = [];
    if (reply.files !== undefined && reply.files.length > 0) {
      try {
        files.push(...(await checkedFiles(reply.files)));
      } catch (error) {
        throw new SecretaryError((error as Error).message);
      }
    }
    for (const messageId of reply.copy ?? []) {
      const media = this.#deps.ownerMedia?.(messageId);
      if (media === undefined) {
        throw new SecretaryError(
          `message ${messageId} of the owner's chat with the bot has no file the bot's store keeps (a text, or not stored): only a file can be copied`,
        );
      }
      files.push({ kind: media.kind, fileId: media.fileId });
    }
    const captioned = reply.caption !== undefined && reply.caption !== "";
    const bare = files.find((file) => file.kind === "sticker" || file.kind === "video_note");
    if (captioned && bare !== undefined) {
      throw new SecretaryError(
        `a ${bare.kind.replace("_", " ")} takes no caption: send the text as its own reply`,
      );
    }
    if (files.length > 1) {
      // A video note goes alone, as a voice message does.
      const problem = albumProblem(
        files.map((file) => (file.kind === "video_note" ? "voice" : file.kind)),
      );
      if (problem !== undefined) {
        throw new SecretaryError(problem);
      }
    }
    const entities =
      reply.captionEntities !== undefined && reply.captionEntities.length > 0
        ? reply.captionEntities
        : undefined;
    const input = (file: ReplyFile): unknown =>
      "path" in file ? { localFile: file.path } : file.fileId;
    const caption = {
      ...(captioned && { caption: reply.caption }),
      ...(captioned && entities !== undefined && { caption_entities: entities }),
    };
    const call = this.#deps.callApiWithFiles ?? this.#deps.callApi;
    let sent: unknown[];
    try {
      const only = files.length === 1 ? files[0] : undefined;
      if (only !== undefined) {
        const { method, field } = SEND_METHODS[only.kind];
        sent = [
          await call(method, {
            business_connection_id: connection.id,
            chat_id: chatId,
            [field]: input(only),
            ...caption,
          }),
        ];
      } else {
        const group = await call("sendMediaGroup", {
          business_connection_id: connection.id,
          chat_id: chatId,
          media: files.map((file, index) => ({
            type: file.kind,
            media: input(file),
            ...(index === 0 && caption),
            // As the general album's: a document goes as a plain file, never sniffed as another kind.
            ...(file.kind === "document" && { disable_content_type_detection: true }),
          })),
        });
        sent = Array.isArray(group) ? group : [];
      }
    } catch (error) {
      if (isBusinessPeerUsageMissing(error)) {
        throw new SecretaryError(this.#replyWindowClosed(connection.id, chatId));
      }
      throw error;
    }
    const messageIds: number[] = [];
    for (const [index, raw] of sent.entries()) {
      const message = raw as {
        message_id?: unknown;
        date?: unknown;
        chat?: { username?: unknown };
      } | null;
      const messageId = message?.message_id;
      if (typeof messageId !== "number") {
        continue;
      }
      messageIds.push(messageId);
      const file = files[index];
      // What Telegram says it sent (its kind, caption and file, for the role's download).
      const parsed = parseBusinessMessage({ business_connection_id: connection.id, ...message });
      const kind = parsed?.file?.kind ?? parsed?.note?.kind ?? file?.kind ?? "document";
      const excluded =
        excludedBy(config.exclude, {
          chatId,
          chatUsername:
            chat?.username ??
            (typeof message?.chat?.username === "string" ? message.chat.username : undefined),
          kind,
        }) !== undefined;
      if (excluded) {
        // An excluded chat is never recorded, the bot's own words there either.
        continue;
      }
      const text = parsed?.text ?? (index === 0 && captioned ? reply.caption : undefined);
      this.#deps.store.record(
        {
          connectionId: connection.id,
          chatId,
          messageId,
          chatName: chat?.name,
          chatUsername: chat?.username,
          outgoing: true,
          byBot: true,
          from: { id: connection.userId },
          kind,
          ...(text !== undefined && { text }),
          ...(parsed?.note !== undefined && { note: parsed.note }),
          ...(parsed?.file !== undefined && { file: parsed.file }),
          date: typeof message?.date === "number" ? message.date * 1000 : this.#now(),
        },
        this.#now(),
      );
    }
    if (messageIds.length === 0) {
      throw new SecretaryError("Telegram returned no message id");
    }
    this.#deps.log("secretary.replied", "the secretary answered on the owner's behalf", {
      chat_id: chatId,
      message_id: messageIds[0] as number,
      files: files.length,
      copied: (reply.copy?.length ?? 0) > 0,
    });
    return messageIds;
  }

  /** With `secretary.deletions: notify`, deletions in a routed chat reach the role. */
  #deletionNotice(connection: StoredConnection, chatId: number, messageIds: number[]): void {
    const config = this.#config();
    if (config?.deletions !== "notify" || messageIds.length === 0) {
      return;
    }
    const records = messageIds
      .map((id) => this.#deps.store.find(connection.id, chatId, id))
      .filter((record) => record !== undefined);
    const known = this.#deps.store.chatFacts(connection.id, chatId);
    const entry = secretarySwitchesOf(config, {
      id: chatId,
      ...(known?.username !== undefined && { username: known.username }),
    });
    const first = records[0];
    if (!entry.route || first === undefined) {
      // Not a routed chat, or nothing of them was recorded: kept only.
      return;
    }
    this.#deps.deliver({
      type: "business-message",
      role: config.role,
      chat: {
        id: chatId,
        ...(known?.name !== undefined && { name: known.name }),
        ...(known?.username !== undefined && { username: known.username }),
        ...(known?.bot === true && { bot: true }),
      },
      message: first,
      deleted: records.map((record) => record.messageId),
      canReply: false,
    });
    this.#deps.log("secretary.deletion_routed", "deletions go to the secretary role", {
      chat_id: chatId,
      count: records.length,
    });
  }

  /**
   * Someone other than the owner connected the bot (or writes through their
   * connection): a fixed, polite refusal in their chat with the bot, at most
   * once a day each. No model reads anything of theirs.
   */
  async #refuse(connection: StoredConnection): Promise<void> {
    if (!connection.enabled || connection.userId === this.#deps.ownerId) {
      return;
    }
    const last = this.#deps.store.refusedAt(connection.userId);
    if (last !== undefined && this.#now() - last < REFUSAL_INTERVAL_MS) {
      return;
    }
    this.#deps.store.noteRefused(connection.userId, this.#now());
    try {
      await this.#deps.callApi("sendMessage", {
        chat_id: connection.userChatId ?? connection.userId,
        text: this.#deps.config()?.refusal ?? DEFAULT_SECRETARY_REFUSAL,
      });
      this.#deps.log("secretary.refused", "told someone else the bot is not theirs", {
        user_id: connection.userId,
      });
    } catch (error) {
      this.#deps.log("secretary.refuse_failed", "refusing someone else's connection failed", {
        user_id: connection.userId,
        error: (error as Error).message,
      });
    }
  }

  async #connection(update: BusinessConnectionUpdate): Promise<void> {
    const stored: StoredConnection = {
      id: update.id,
      userId: update.user.id,
      ...(update.user.name !== undefined && { userName: update.user.name }),
      ...(update.user.username !== undefined && { username: update.user.username }),
      ...(update.userChatId !== undefined && { userChatId: update.userChatId }),
      enabled: update.enabled,
      rights: update.rights,
      date: update.date,
      updatedAt: this.#now(),
      // Telegram reports and reads only this bot's connections.
      botId: this.#deps.botId,
    };
    const before = this.#deps.store.putConnection(stored);
    const owner = stored.userId === this.#deps.ownerId;
    this.#deps.log("secretary.connection", "a business connection was reported", {
      user_id: stored.userId,
      owner,
      enabled: stored.enabled,
      can_reply: stored.rights.includes("can_reply"),
      known: before !== undefined,
    });
    if (!owner) {
      await this.#refuse(stored);
    }
    const changed =
      before === undefined ||
      before.enabled !== stored.enabled ||
      before.rights.join(",") !== stored.rights.join(",");
    if (!changed) {
      return;
    }
    try {
      await this.#deps.tellOwner(this.#connectionNotice(stored, before), "connection");
    } catch (error) {
      this.#deps.log("secretary.notice_failed", "telling the owner about a connection failed", {
        error: (error as Error).message,
      });
    }
  }

  #connectionNotice(connection: StoredConnection, before: StoredConnection | undefined): string {
    const who = [
      connection.userName,
      connection.username === undefined ? undefined : `@${connection.username}`,
      `id ${connection.userId}`,
    ]
      .filter(Boolean)
      .join(", ");
    const owner = connection.userId === this.#deps.ownerId;
    const what = !connection.enabled
      ? "ended or paused the connection of their account to this bot (Chat Automation)"
      : before === undefined || !before.enabled
        ? "connected their account to this bot (Chat Automation)"
        : "changed what this bot may do in their account (Chat Automation)";
    const lines = [`${owner ? "Your account" : `Someone else (${who})`} ${what}.`];
    if (connection.enabled) {
      lines.push(
        `Can reply: ${connection.rights.includes("can_reply") ? "yes" : "no"}; rights: ${
          connection.rights.length === 0 ? "none" : connection.rights.join(", ")
        }.`,
      );
      if (!owner) {
        lines.push(
          "teleclaude handles only your own account's connection: this one is ignored, and they are told so politely (at most once a day).",
        );
      } else if (this.#deps.config() === undefined) {
        lines.push(
          "Secretary mode is not configured for this bot (secretary:), so nothing of the chats is recorded.",
        );
      } else {
        lines.push("Its chats are recorded; those on secretary.chats go to the secretary role.");
      }
    }
    return lines.join("\n");
  }

  /** The owner's connection by id, looked up when not known yet; undefined for anyone else's. */
  async #ownerConnection(id: string): Promise<StoredConnection | undefined> {
    let connection = this.#deps.store.connection(id);
    if (connection !== undefined && !isThisBots(connection, this.#deps.botId)) {
      // Telegram sent this bot an update of it: it is this bot's after all.
      this.#deps.store.setConnectionBot(id, this.#deps.botId);
      connection = { ...connection, botId: this.#deps.botId };
    }
    if (connection === undefined && !this.#unreadable.has(id)) {
      try {
        const raw = await this.#deps.callApi("getBusinessConnection", {
          business_connection_id: id,
        });

        const parsed = parseBusinessConnection(raw);
        if (parsed === undefined) {
          this.#unreadable.add(id);
        } else {
          await this.#connection(parsed);
          connection = this.#deps.store.connection(id);
        }
      } catch (error) {
        this.#unreadable.add(id);
        this.#deps.log("secretary.lookup_failed", "reading a business connection failed", {
          error: (error as Error).message,
        });
      }
    }
    return connection !== undefined && connection.userId === this.#deps.ownerId
      ? connection
      : undefined;
  }

  /** The owner's connection to this bot (never another bot's: ownerConnectionOf). */
  #current(): StoredConnection | undefined {
    return ownerConnectionOf(this.#deps.store.connections(), this.#deps.ownerId, this.#deps.botId);
  }

  async #message(message: BusinessMessageUpdate, edited: boolean): Promise<void> {
    const ids = { chat_id: message.chat.id, message_id: message.messageId, edited };
    if (message.chat.id === this.#deps.botId) {
      // The owner's chat with this bot: it reaches the bot the normal way.
      this.#deps.log(
        "secretary.own_chat",
        "a business message in the chat with this bot itself; dropped",
        ids,
      );
      return;
    }
    const connection = await this.#ownerConnection(message.connectionId);
    if (connection === undefined) {
      this.#deps.log(
        "secretary.not_owner",
        "a business message of a connection not the owner's; dropped",
        ids,
      );
      const other = this.#deps.store.connection(message.connectionId);
      if (other !== undefined) {
        await this.#refuse(other);
      }
      return;
    }
    const config = this.#config();
    if (config === undefined) {
      this.#deps.log(
        "secretary.unconfigured",
        "a business message; secretary: is not configured, not recorded",
        ids,
      );
      return;
    }
    // The owner's side: written by them, or by a bot on their behalf. Telegram's
    // docs don't say whether the owner's own messages arrive at all; both are handled.
    const outgoing =
      message.from?.id === connection.userId || message.senderBusinessBot !== undefined;
    const sentByThisBot = message.senderBusinessBot === this.#deps.botId;
    const fromBot = !outgoing && message.from?.bot === true;
    const excluded = excludedBy(config.exclude, {
      chatId: message.chat.id,
      chatUsername: message.chat.username,
      fromBot: message.from?.bot === true,
      kind: message.kind,
    });
    if (excluded !== undefined) {
      // The owner's `secretary.exclude`: never recorded, observed or routed.
      this.#deps.log("secretary.excluded", "a business message excluded; not recorded", {
        ...ids,
        by: excluded,
      });
      return;
    }
    const before = this.#deps.store.record(
      {
        connectionId: connection.id,
        chatId: message.chat.id,
        messageId: message.messageId,
        chatName: message.chat.name,
        chatUsername: message.chat.username,
        outgoing,
        byBot: sentByThisBot,
        from: message.from,
        kind: message.kind,
        text: message.text,
        date: message.date,
        // A voice or video note's file, to transcribe it later (on request, never here).
        note: message.note,
        // Any other file, for the secretary role's download (on request, never here).
        file: message.file,
      },
      this.#now(),
      edited ? (message.editDate ?? this.#now()) : undefined,
    );
    if (
      !edited &&
      !outgoing &&
      !fromBot &&
      !this.#deps.store.isBotChat(connection.id, message.chat.id)
    ) {
      // A person wrote: the lazy backfill of their chat, if the owner turned it on.
      this.#deps.personMessage?.(message.chat.id, message.messageId);
    }
    let screened: ScreenAnswer | undefined;
    if (!sentByThisBot && before?.byBot !== true) {
      // What the bot sent as the owner is its own words, not the owner's: not observed.
      // A chat with a bot is known by this message or by any earlier one from its bot.
      const chatBot = fromBot || this.#deps.store.isBotChat(connection.id, message.chat.id);
      const event: Extract<ObservedEvent, { type: "business-message" }> = {
        type: "business-message",
        chatId: message.chat.id,
        ...(message.chat.name !== undefined && { chatName: message.chat.name }),
        ...(message.chat.username !== undefined && { chatUsername: message.chat.username }),
        ...(chatBot && { chatBot: true }),
        kind: message.kind,
        messageId: message.messageId,
        at: edited ? (message.editDate ?? message.date) : message.date,
        outgoing,
        from: {
          id: message.from?.id ?? (outgoing ? connection.userId : message.chat.id),
          ...(message.from?.name !== undefined && { name: message.from.name }),
          ...(message.from?.bot === true && { bot: true }),
          ...(message.from?.username !== undefined && { username: message.from.username }),
          ...(message.from?.premium === true && { premium: true }),
        },
        text: message.text ?? `(${message.kind})`,
        // What the spam filter's signals read (docs/design/spam-filter.md#signals).
        ...(message.entities !== undefined && { entities: message.entities }),
        ...(message.note !== undefined && {
          note: {
            kind: message.note.kind,
            ...(message.note.duration !== undefined && { duration: message.note.duration }),
          },
        }),
        ...(message.forwarded === true && { forwarded: true }),
        ...(message.forwardOrigin !== undefined && { forwardOrigin: message.forwardOrigin }),
        ...(message.viaBot === true && { viaBot: true }),
        ...(edited && { edited: true }),
      };
      if (!outgoing && this.#deps.screen !== undefined) {
        // Screening (docs/design/spam-filter.md#the-screening-hook): the other side's
        // messages, after the record kept them and before they are observed and routed. An
        // edit is screened again: the mark follows the latest version.
        const switches = secretarySwitchesOf(config, message.chat);
        const routed = edited ? before?.routed === true : switches.route;
        const access = this.#deps.hasAccess?.(message.chat.id) ?? false;
        screened = this.#deps.screen({
          kind: "message",
          message: event,
          ...(edited && { edited: true }),
          access,
          // A chat `secretary.chats` doesn't list, from someone without access to the bot: a
          // stranger once the record shows the owner never wrote there (the caller's check).
          stranger: switches.byDefault && !access,
          ...(routed && { handOver: "secretary-routes" as const }),
        });
        const mark = markOf(screened);
        if (mark !== undefined || edited) {
          this.#deps.store.setScreenMark(message.chat.id, message.messageId, mark);
        }
        this.#deps.observe?.(mark === undefined ? event : { ...event, screen: mark });
      } else {
        this.#deps.observe?.(event);
      }
    }
    const mark = markOf(screened);
    if (edited) {
      // Recorded above, the earlier version kept. Passed on only as the bot's
      // own edits are (`deliver-edits`), and only for a message the role got.
      if (screened?.hold === true || screened?.drop === true) {
        this.#deps.log("secretary.edit_held", "an edit marked spam is not passed on", ids);
        return;
      }
      if (before?.routed === true && before.byBot !== true && !sentByThisBot) {
        await this.#edit(connection, message, config, before.text, outgoing);
      }
      return;
    }
    if (sentByThisBot || before?.byBot === true) {
      // What the bot sent on the owner's behalf never comes back to the session.
      this.#deps.log(
        "secretary.own_send",
        "a message the bot sent on the owner's behalf; recorded",
        ids,
      );
      return;
    }
    const entry = secretarySwitchesOf(config, message.chat);
    if (!entry.route) {
      return;
    }
    const botChat = fromBot || this.#deps.store.isBotChat(connection.id, message.chat.id);
    const record: BusinessMessageRecord = {
      chatId: message.chat.id,
      messageId: message.messageId,
      direction: outgoing ? "outgoing" : "incoming",
      ...(message.from !== undefined && {
        from: {
          id: message.from.id,
          ...(message.from.name !== undefined && { name: message.from.name }),
          ...(message.from.username !== undefined && { username: message.from.username }),
          ...(message.from.bot && { bot: true }),
        },
      }),
      ...(message.text !== undefined && { text: message.text }),
      kind: message.kind,
      date: message.date,
      ...(mark !== undefined && { screen: mark }),
    };
    const event = this.#event(connection, message, config, entry.reply, botChat, record);
    if (screened?.drop === true) {
      // Dropped (`spam.routing: { spam: drop }`): kept and marked, never handed to the role.
      this.#deps.log("secretary.dropped", "a business message marked spam is dropped", ids);
      return;
    }
    if (screened?.hold === true) {
      // Held (docs/design/spam-filter.md#what-follows-a-verdict): kept, marked, and handed to
      // the role only once a label says it isn't spam.
      const held: HeldHandOver = {
        kind: "secretary",
        path: "secretary-routes",
        connectionId: connection.id,
        event,
      };
      this.#deps.store.holdScreened(message.chat.id, message.messageId, JSON.stringify(held));
      this.#deps.log("secretary.held", "a business message marked spam is held from the role", ids);
      return;
    }
    this.#deps.deliver(event);
    this.#deps.store.markRouted(connection.id, message.chat.id, message.messageId);
    this.#deps.log("secretary.routed", "a business message goes to the secretary role", ids);
  }

  #event(
    connection: StoredConnection,
    message: BusinessMessageUpdate,
    config: SecretaryConfig,
    reply: boolean,
    botChat: boolean,
    record: BusinessMessageRecord,
  ): BusinessMessageEvent {
    return {
      type: "business-message",
      role: config.role,
      chat: {
        id: message.chat.id,
        ...(message.chat.name !== undefined && { name: message.chat.name }),
        ...(message.chat.username !== undefined && { username: message.chat.username }),
        ...(botChat && { bot: true }),
      },
      message: record,
      canReply: reply && connection.enabled && connection.rights.includes("can_reply"),
    };
  }

  /** An edit of a message the role got: by the bot's edit rules (edits.ts). */
  async #edit(
    connection: StoredConnection,
    message: BusinessMessageUpdate,
    config: SecretaryConfig,
    previous: string | undefined,
    outgoing: boolean,
  ): Promise<void> {
    const entry = secretarySwitchesOf(config, message.chat);
    if (!entry.route) {
      return;
    }
    const botChat = this.#deps.store.isBotChat(connection.id, message.chat.id);
    const record = this.#deps.store.find(connection.id, message.chat.id, message.messageId);
    if (record === undefined) {
      return;
    }
    const key = `${message.chat.id}:${message.messageId}`;
    this.#editEvents.set(key, {
      ...this.#event(connection, message, config, entry.reply, botChat, record),
      edited: true,
    });
    this.#editKey = key;
    let outcome: string;
    try {
      outcome = await this.#edits.onEdit({
        chatId: message.chat.id,
        messageId: message.messageId,
        sentAt: message.date,
        fromId: message.from?.id ?? (outgoing ? connection.userId : 0),
        forwarded: message.forwarded === true,
        text: message.text ?? "",
        previous,
      });
    } finally {
      this.#editKey = undefined;
    }
    if (outcome !== "debounced") {
      this.#editEvents.delete(key);
    }
    this.#deps.log("secretary.edited", "a routed business message was edited", {
      chat_id: message.chat.id,
      message_id: message.messageId,
      outcome,
    });
  }

  #info(connection: StoredConnection): BusinessConnectionInfo {
    // Another bot's: never used here, whatever Telegram last said of it.
    const previousBot = !isThisBots(connection, this.#deps.botId);
    return {
      id: connection.id,
      userId: connection.userId,
      ...(connection.userName !== undefined && { userName: connection.userName }),
      ...(connection.username !== undefined && { username: connection.username }),
      enabled: connection.enabled && !previousBot,
      canReply: connection.rights.includes("can_reply") && !previousBot,
      rights: connection.rights,
      owner: connection.userId === this.#deps.ownerId,
      date: connection.date,
      updatedAt: connection.updatedAt,
      ...(previousBot && { previousBot: true }),
    };
  }

  #summary(chat: BusinessChatRow): BusinessChatSummary {
    return {
      ...this.#header(chat),
      messages: chat.messages,
      last: chat.last,
      ...(chat.lastIncoming !== undefined && { lastIncoming: chat.lastIncoming }),
      replyWindowOpen:
        chat.lastIncoming !== undefined &&
        this.#now() - chat.lastIncoming < BUSINESS_REPLY_WINDOW_MS,
      ...(chat.backfilled && { backfilled: true }),
    };
  }

  /** Telegram's refusal of a reply out of its 24-hour window, explained (with the record's last word). */
  #replyWindowClosed(connectionId: string, chatId: number): string {
    const last = this.#deps.store.lastIncoming(connectionId, chatId);
    const when =
      last === undefined
        ? "The record holds no message from them in this chat."
        : `By the record, they last wrote at ${new Date(last).toISOString()}.`;
    return (
      "Telegram refused the reply (BUSINESS_PEER_USAGE_MISSING): it lets the bot answer for the owner only in chats " +
      `where the other person wrote in the last 24 hours. ${when} ` +
      "The owner can still answer themselves in Telegram."
    );
  }

  /**
   * A chat with its switches: its own entry, else the default's (`byDefault`), a chat only a
   * backfill knows as any other recorded chat.
   */
  #header(chat: BusinessChatFacts): BusinessChatHeader {
    const entry = secretarySwitchesOf(this.#config(), {
      id: chat.chatId,
      ...(chat.username !== undefined && { username: chat.username }),
    });
    return {
      chatId: chat.chatId,
      ...(chat.name !== undefined && { name: chat.name }),
      ...(chat.username !== undefined && { username: chat.username }),
      ...(chat.bot && { bot: true }),
      ...(chat.person && { person: true }),
      route: entry.route,
      reply: entry.reply,
      ...(entry.byDefault && { byDefault: true }),
      ...(!chat.live && { backfillOnly: true }),
    };
  }
}

const SECRETARY_USAGE =
  "/secretary route <chat> on|off: whether a chat's messages come to the secretary as they arrive\n" +
  "/secretary reply <chat> on|off: whether the secretary may answer there as you\n" +
  "A chat is a user id or an @username, or * for the default: every chat not listed, new ones included. " +
  "The two are independent; every chat is recorded either way. " +
  "Your changes win over the config; /settings save writes them into it.";

/** The default's line in `/secretary`: plain about what reply on allows. */
function defaultLine(secretary: Secretary): string {
  const current = secretary.defaultSwitches();
  const source =
    current.source === "runtime"
      ? " (changed here)"
      : current.source === "config"
        ? " (secretary.default)"
        : "";
  const meaning = [
    current.route
      ? "every chat not listed comes to the secretary"
      : "chats not listed don't come to the secretary",
    current.reply
      ? "replies allowed in every chat not listed, new ones included"
      : "no replies in chats not listed",
  ].join("; ");
  return `Default (*, every chat not listed): route ${current.route ? "on" : "off"}, reply ${current.reply ? "on" : "off"}${source}: ${meaning}.`;
}

/**
 * `/secretary` in the owner's private chat (deterministic, no model): alone,
 * the default and every chat with settings or recorded messages and its two
 * switches; `route|reply <chat> on|off` changes one (`*`: the default), kept
 * in the store over the config.
 */
export function secretaryCommand(secretary: Secretary, args: string, configured: boolean): string {
  if (!configured) {
    return "Secretary mode isn't configured for this bot (secretary: in its config), so nothing of your chats is recorded.";
  }
  const words = args
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) {
    const all = secretary.chatSettingsList();
    // A chat only a backfill knows is listed when it has settings of its own, else counted (it
    // runs on the default, as the line above says): a backfill imports every private chat, too
    // many for one message.
    const rows = all.filter((row) => row.backfillOnly !== true || !row.byDefault || row.runtime);
    const backfillOnly = all.length - rows.length;
    const lines =
      rows.length === 0
        ? [backfillOnly === 0 ? "No chats recorded or set yet." : "No chats seen live or set yet."]
        : rows.map(
            (row) =>
              `${row.key}${row.name === undefined || row.name === row.key ? "" : ` (${row.name})`}${row.bot === true ? ", a bot" : ""}${row.backfillOnly === true ? ", backfill only" : ""}: ` +
              `route ${row.route ? "on" : "off"}, reply ${row.reply ? "on" : "off"}` +
              (row.runtime ? " (changed here)" : row.byDefault ? " (default)" : ""),
          );
    if (backfillOnly > 0) {
      lines.push(
        `…and ${backfillOnly} more chat${backfillOnly === 1 ? "" : "s"} only a backfill imported (never seen live), on the default; the secretary can list and read them.`,
      );
    }
    return [defaultLine(secretary), "", "Secretary chats:", ...lines, "", SECRETARY_USAGE].join(
      "\n",
    );
  }
  const [which, chat, value] = words;
  if (
    words.length !== 3 ||
    (which !== "route" && which !== "reply") ||
    chat === undefined ||
    (value !== "on" && value !== "off")
  ) {
    return SECRETARY_USAGE;
  }
  try {
    const set = secretary.setChat(chat, { [which]: value === "on" });
    const name = set.chat === "*" ? "Default (*, every chat not listed)" : set.chat;
    return (
      `${name}: route ${set.route ? "on" : "off"}, reply ${set.reply ? "on" : "off"}` +
      (set.source === "config" ? " (as the config says)." : " (kept here over the config).")
    );
  } catch (error) {
    return `Not changed: ${(error as Error).message}.`;
  }
}
