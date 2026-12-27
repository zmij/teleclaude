import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type ApproveTarget,
  type ButtonPress,
  type ButtonRows,
  type ButtonWho,
  buttonLookFields,
  isCallbackButton,
  parseApproveLabel,
} from "../shared/buttons.js";
import { parseCodeButtonLabel } from "../shared/code-commands.js";
import { uuidv7 } from "../shared/identity.js";
import type {
  ContactsKind,
  ContactsResult,
  GroupContact,
  HistoryMessage,
  HistoryRange,
  PinInfo,
  ReactionSummary,
  ReplyToOption,
  SenderAccess,
  Standing,
  TopicInfo,
  UserContact,
} from "../shared/protocol.js";
import { type CustomEmojiInfo, describeReaction } from "../shared/reactions.js";
import {
  columnsOfMark,
  markOfColumns,
  type ScreenColumns,
  type ScreenMark,
} from "../shared/screen.js";
import { hashtagsInText, tagsColumn } from "../shared/tags.js";
import { ADMIN_SCHEMA, AdminStore } from "./admin-store.js";
import { ALL_WATCH_SCHEMA, AllWatchStore } from "./all-watch.js";
import { APP_FILES_SCHEMA, AppFileStore } from "./app-files.js";
import {
  APP_CHANNELS_SCHEMA,
  APP_CHAT_LINKS_SCHEMA,
  APP_DIRECT_LINKS_SCHEMA,
  APP_SESSION_LAUNCH_COLUMNS,
  APP_SESSION_LINK_COLUMNS,
  APP_STORAGE_SCHEMA,
  APPS_SCHEMA,
  AppStore,
} from "./app-store.js";
import { BOOST_SCHEMA, BoostStore } from "./boost-store.js";
import { BOT_SETTINGS_SCHEMA, BotSettingsStore, BudgetAlertStore } from "./bot-settings-store.js";
import {
  BUSINESS_BOT_COLUMNS,
  BUSINESS_EDITS_COLUMNS,
  BUSINESS_EDITS_STEP,
  BUSINESS_NOTE_COLUMNS,
  BUSINESS_READ_INDEXES,
  BUSINESS_SCHEMA,
  BUSINESS_SOURCE_COLUMNS,
  BUSINESS_SOURCE_INDEX,
  BusinessStore,
  ENVOY_BACKFILLED_SCHEMA,
  MESSAGES_BY_SENDER_INDEX,
  screenColumns,
} from "./business-store.js";
import { rekeyChat, storedChatTitle } from "./chat-migration.js";
import { DIALOGS_SCHEMA, DialogStore } from "./dialogs.js";
import { DM_TOPICS_SCHEMA, DmTopicStore } from "./dm-topics.js";
import { FAN_OUT_SCHEMA, FanOutStore } from "./fan-out-store.js";
import { GRANTS_SCHEMA, GrantStore } from "./grant-store.js";
import { GUARD_SCHEMA, GuardStore } from "./guard-store.js";
import { handoffPath, writeHandoff } from "./handoff.js";
import {
  IMAGE_USAGE_SCHEMA,
  IMAGE_USAGE_SOURCE_STEP,
  ImageUsageStore,
} from "./image-usage-store.js";
import { INLINE_CARDS_SCHEMA, InlineCardStore } from "./inline-cards.js";
import { JOB_RUN_OUTCOME_COLUMNS, JOB_RUNS_SCHEMA, JobStore } from "./job-store.js";
import { type MediaInfo, type MediaKind, mediaOf, toDescription } from "./media.js";
import {
  ONE_SHOT_LINKS_SCHEMA,
  ONE_SHOT_LINKS_SENT_STEP,
  OneShotLinkStore,
} from "./one-shot-links.js";
import { PLAN_FACTS_SCHEMA, PlanFactStore } from "./plan-facts.js";
import { POLL_ORIGIN_STEP, POLL_SCHEMA, PollStore } from "./poll-store.js";
import { PRIVATE_CHATS_BACKFILL, PRIVATE_CHATS_SCHEMA, PrivateChatStore } from "./private-chats.js";
import { RESTART_NOTES_SCHEMA, RestartNoteStore } from "./restart-notes.js";
import {
  type Access,
  isEphemeral,
  messageText,
  originName,
  type Route,
  replyTarget,
  senderName,
  serviceText,
  type TgMessage,
} from "./routing.js";
import { SESSION_MESSAGES_SCHEMA, SessionMessageStore } from "./session-message-store.js";
import {
  HELD_MESSAGES_SCHEMA,
  IDENTITY_SETTINGS_SCHEMA,
  MADE_BY_SCHEMA,
  ROLE_LEADS_SCHEMA,
  ROLE_WARNINGS_SCHEMA,
  ROLES_HELD_SCHEMA,
  SESSION_IDENTITIES_SCHEMA,
  SESSION_SETTINGS_SCHEMA,
  SESSIONS_SCHEMA,
  SessionStore,
  upgradeFrontDeskChoice,
  upgradeIdentityNames,
  upgradeRoles,
  upgradeSessionSettings,
  upgradeToIdentities,
} from "./session-store.js";
import {
  STICKER_SETS_SCHEMA,
  STICKER_STASH_SCHEMA,
  StickerSetStore,
  StickerStashStore,
} from "./sticker-store.js";
import { BASELINE_SCHEMA, BASELINE_VERSION } from "./store-baseline.js";
import { STORE_JOBS_SCHEMA, StoreJobStore } from "./store-job-store.js";
import { TIMERS_SCHEMA, TimerStore } from "./timer-store.js";
import { WATCH_DROPPED_SCHEMA, WATCH_SCHEMA, WatchStore } from "./watch-store.js";

/** The id of the message a message really replies to, for the store: none for an ephemeral target or a forum topic's first message. */
function replyId(message: TgMessage): number | null {
  const target = replyTarget(message);
  return target !== undefined && !isEphemeral(target) ? target.message_id : null;
}

import type { InlineKeyboard } from "./telegram.js";
import {
  USAGE_MODALITY_COLUMNS,
  USAGE_SCHEMA,
  USAGE_SOURCE_STEP,
  USAGE_TRIGGERS_STEP,
  UsageStore,
} from "./usage-store.js";
import { WELCOME_SCHEMA, WelcomeStore } from "./welcome-store.js";
import { upgradeWidgets, WIDGETS_SCHEMA, WidgetStore } from "./widget-store.js";

/**
 * Per-bot state in one SQLite database per bot identity:
 * `$XDG_DATA_HOME/teleclaude/<bot>.sqlite` (default `~/.local/share/…`):
 * every message the bot receives (kept for the configured retention), and the
 * access the owner has granted (kept until revoked).
 * Uses Node's built-in `node:sqlite`, so there is no native dependency.
 * The directory is private to the user.
 */

export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_DATA_HOME || path.join(homedir(), ".local", "share");
  return path.join(base, "teleclaude");
}

export function storePath(bot: string, dir = dataDir()): string {
  return path.join(dir, `${bot}.sqlite`);
}

/** The newest schema: the baseline, or the last step after it. */
const SCHEMA_VERSION = 87;

/**
 * Whom each spawn is for (docs/design/multi-session.md#trust-between-sessions),
 * by the spawn id the switchboard issued, until the spawn is discarded or its
 * session's identity forgotten. `attribution` is JSON (WorkAttribution).
 */
const SPAWN_WORK_SCHEMA = `
  CREATE TABLE IF NOT EXISTS spawn_work (
    spawn TEXT PRIMARY KEY,
    attribution TEXT NOT NULL,
    identity TEXT,
    issued_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS spawn_work_identity ON spawn_work (identity);
`;

/**
 * Schema 39's GitHub sign-ins, for upgrading older stores in order: the GitHub
 * extension keeps them now (extensions/github/user-store.ts).
 */
const LEGACY_GITHUB_USERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS github_users (
    user_id            INTEGER PRIMARY KEY,
    github_id          INTEGER NOT NULL,
    login              TEXT    NOT NULL,
    avatar             TEXT,
    access_token       TEXT    NOT NULL,
    access_expires_at  INTEGER,
    refresh_token      TEXT,
    refresh_expires_at INTEGER,
    state              TEXT    NOT NULL,
    created_at         INTEGER NOT NULL,
    last_used_at       INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS github_actions (
    id         INTEGER PRIMARY KEY,
    at         INTEGER NOT NULL,
    user_id    INTEGER NOT NULL,
    login      TEXT    NOT NULL,
    app        TEXT    NOT NULL,
    repo       TEXT    NOT NULL,
    action     TEXT    NOT NULL,
    target     TEXT    NOT NULL,
    outcome    TEXT    NOT NULL
  );
`;

/** Schema 74's added columns: what the excludes look at (src/shared/exclude.ts). */
const MESSAGE_EXCLUDE_COLUMNS = [
  ["sender_bot", "ALTER TABLE messages ADD COLUMN sender_bot INTEGER"],
  ["chat_username", "ALTER TABLE messages ADD COLUMN chat_username TEXT"],
] as const;

/** `keep_until` for messages kept forever (any value far beyond real dates). */
export const KEEP_FOREVER = Number.MAX_SAFE_INTEGER;

/** Schema 4: the media table. */
const MEDIA_SCHEMA = `
  -- schema 4: the media a message carries (at most one per message; albums
  -- arrive as one message each). Never downloaded unless a session asks.
  CREATE TABLE IF NOT EXISTS media (
    message_row    INTEGER PRIMARY KEY,  -- messages.id
    kind           TEXT    NOT NULL,     -- photo | document | video | audio | voice | animation | sticker | video_note
    file_id        TEXT    NOT NULL,
    file_unique_id TEXT    NOT NULL,
    mime           TEXT,
    size           INTEGER,
    file_name      TEXT,                 -- as reported by the sender: display only
    width          INTEGER,
    height         INTEGER,
    duration       INTEGER,
    emoji          TEXT
  );
`;

/**
 * Schema 6: reactions. People's reaction changes (one row per change, so the
 * latest row per person is their current reaction), anonymous totals where
 * Telegram only reports those, and which messages or chats a session wants
 * to hear about.
 */
/**
 * Schema 7: what custom emoji are. Reactions store a custom emoji as
 * `custom:<id>`; Telegram's description of each id (the plain emoji it
 * stands for, its sticker set, its format) is looked up once and kept here.
 */
// Schema 11: forum topics (and private-chat topics) the bot has seen, named
// from their service messages. The General topic is thread 1.
const TOPICS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS topics (
    chat_id              INTEGER NOT NULL,
    thread_id            INTEGER NOT NULL,
    name                 TEXT,
    icon_color           INTEGER,
    icon_custom_emoji_id TEXT,
    closed               INTEGER NOT NULL DEFAULT 0,
    hidden               INTEGER NOT NULL DEFAULT 0,
    created_at           INTEGER,
    updated_at           INTEGER NOT NULL,
    last_activity        INTEGER,
    PRIMARY KEY (chat_id, thread_id)
  );
`;

/** The General topic's thread id (its messages carry none). */
export const GENERAL_TOPIC = 1;

/** Schema 12: buttons under the bot's messages, and presses of them. */
const BUTTONS_SCHEMA = `
  -- Every button the bot put under a message. Callback buttons carry the
  -- session's label; Telegram only ever sees "b:<id>" as their data.
  CREATE TABLE IF NOT EXISTS buttons (
    id          INTEGER PRIMARY KEY,
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER,            -- set once sent: the Telegram id, or the ephemeral id
    ephemeral   INTEGER NOT NULL DEFAULT 0,
    position    INTEGER NOT NULL,   -- row * 100 + column
    kind        TEXT    NOT NULL,   -- callback | url | copy | app | approve
    text        TEXT    NOT NULL,
    label       TEXT,               -- callback buttons: what the session gets back
    toast       TEXT,
    once        INTEGER NOT NULL DEFAULT 0,
    removed_at  INTEGER,            -- the buttons were taken off the message
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS buttons_by_message ON buttons (chat_id, message_id);
  CREATE TABLE IF NOT EXISTS button_presses (
    id          INTEGER PRIMARY KEY,
    button_id   INTEGER NOT NULL,
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    user_name   TEXT,
    username    TEXT,
    allowed     INTEGER NOT NULL,
    at          INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS presses_by_message ON button_presses (chat_id, message_id);
`;

/** A callback button as the store keeps it. */
export interface StoredButton {
  id: number;
  chatId: number;
  messageId?: number;
  ephemeral: boolean;
  text: string;
  label: string;
  toast?: string;
  /** Sent privately to whoever presses it. */
  privateReply?: string;
  once: boolean;
  /** Only the bot's owner's presses count (`who: owner`). */
  ownerOnly: boolean;
  /**
   * The person whose code command run sent it: someone without access may
   * press the buttons of their own run of a command open to anyone.
   */
  starter?: number;
  removed: boolean;
  /**
   * An app button pressed where it couldn't open the Mini App directly (a
   * group): the app's id. Its press sends the presser an entry link.
   */
  app?: string;
  /** An Approve button: what its press approves, as the presser. */
  approve?: ApproveTarget;
}

/**
 * How an app button goes out in a chat: a Mini App button (`web_app`, private
 * chats), a link (such as a direct `t.me` link), or `press`, a callback button
 * whose press sends the presser an entry link.
 */
export type AppButtonTarget = { web_app: { url: string } } | { url: string } | "press";

const EDITS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS message_edits (
    id          INTEGER PRIMARY KEY,
    message_row INTEGER NOT NULL,   -- the bot's message (messages.id)
    at          INTEGER NOT NULL,
    by          TEXT    NOT NULL,
    old_text    TEXT,
    new_text    TEXT
  );
  CREATE INDEX IF NOT EXISTS edits_by_message ON message_edits (message_row);
`;

/** One of the bot's own messages, as an edit or delete needs it. */
export interface OwnMessage {
  /** The row in the messages table. */
  row: number;
  chatId: number;
  /** Telegram's id; 0 for an ephemeral message. */
  messageId: number;
  ephemeralId?: number;
  /** Who saw an ephemeral message besides the bot. */
  receiverId?: number;
  threadId?: number;
  text: string;
  /** When it was sent, ms since epoch. */
  at: number;
  deleted: boolean;
}

const CUSTOM_EMOJI_SCHEMA = `
  CREATE TABLE IF NOT EXISTS custom_emoji (
    id           TEXT    PRIMARY KEY,
    emoji        TEXT,
    set_name     TEXT,
    format       TEXT    NOT NULL,  -- static | animated | video
    looked_up_at INTEGER NOT NULL
  );
`;

const REACTIONS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS reactions (
    id          INTEGER PRIMARY KEY,
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,
    user_id     INTEGER,            -- absent for anonymous reactions
    user_name   TEXT,
    username    TEXT,
    actor       TEXT,               -- the chat an anonymous reaction was made on behalf of
    old         TEXT    NOT NULL,   -- JSON list of reactions before the change
    new         TEXT    NOT NULL,   -- and after
    at          INTEGER NOT NULL    -- ms since epoch
  );
  CREATE INDEX IF NOT EXISTS reactions_by_message ON reactions (chat_id, message_id);
  CREATE TABLE IF NOT EXISTS reaction_counts (
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,
    counts      TEXT    NOT NULL,   -- JSON [{reaction, count}]
    at          INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id)
  );
  CREATE TABLE IF NOT EXISTS reaction_subscriptions (
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,   -- 0: every message in the chat
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id)
  );
`;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS messages (
    id              INTEGER PRIMARY KEY,
    received_at     INTEGER NOT NULL,  -- when the switchboard got it, ms since epoch
    sent_at         INTEGER NOT NULL,  -- Telegram's message date, ms since epoch
    chat_id         INTEGER NOT NULL,
    chat_type       TEXT    NOT NULL,
    chat_title      TEXT,
    message_id      INTEGER NOT NULL,
    sender_id       INTEGER,
    sender_username TEXT,
    sender_name     TEXT,
    text            TEXT,
    action          TEXT    NOT NULL,  -- forward | tagged | stale | collect | respond | command | refuse | ignore | sent
    reason          TEXT,              -- why it was ignored
    thread_id       INTEGER,           -- schema 2: topic or thread, when in one
    forward_from    TEXT,              -- schema 2: who a forwarded message came from
    reply_to        INTEGER            -- schema 2: message_id it replies to
  );
  CREATE INDEX IF NOT EXISTS messages_by_chat ON messages (chat_id, action);

  CREATE TABLE IF NOT EXISTS access (
    user_id    INTEGER PRIMARY KEY,
    name       TEXT,
    username   TEXT,
    dm         INTEGER NOT NULL DEFAULT 0,  -- private messages reach the session
    grp        INTEGER NOT NULL DEFAULT 0,  -- group mentions reach the session
    updated_at INTEGER NOT NULL             -- ms since epoch
  );
`;

/**
 * Schema 21: peer bots, other bots whose group messages that address this
 * bot reach the session (as data). Kept apart from the access table, so a peer gains
 * nothing that access grants: no commands, buttons, keep reactions or pins.
 */
const PEERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS peers (
    bot_id     INTEGER PRIMARY KEY,
    name       TEXT,
    username   TEXT,
    updated_at INTEGER NOT NULL             -- ms since epoch
  );
`;

/**
 * Schema 22: bots this bot manages (Bot Management Mode), created by the owner
 * through the manager's t.me/newbot link. Never their tokens: those live only in
 * the managed-bots config file.
 */
const MANAGED_BOTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS managed_bots (
    bot_id     INTEGER PRIMARY KEY,
    username   TEXT,
    name       TEXT,
    created_by INTEGER,
    created_at INTEGER NOT NULL,            -- ms since epoch
    updated_at INTEGER NOT NULL             -- ms since epoch
  );
`;

/**
 * Schema 23: people without access who addressed the bot, one row each, for
 * the owner's access request: how often they asked, where last, the owner's
 * request message, and whether the owner denied them. A grant (or Forget)
 * removes the row, so asking again after a revoke starts a new request.
 * Never their messages' text.
 */
const ACCESS_REQUESTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS access_requests (
    user_id          INTEGER PRIMARY KEY,
    name             TEXT,
    username         TEXT,
    status           TEXT NOT NULL,         -- pending | denied
    count            INTEGER NOT NULL,
    first_at         INTEGER NOT NULL,      -- ms since epoch
    last_at          INTEGER NOT NULL,      -- ms since epoch
    last_chat_id     INTEGER NOT NULL,
    last_chat_type   TEXT NOT NULL,
    last_chat_title  TEXT,
    last_thread_id   INTEGER,
    last_message_id  INTEGER,
    owner_message_id INTEGER,
    decided_at       INTEGER                -- ms since epoch, when denied
  );
`;

/**
 * Messages a tag's action moved into a forum topic (schema 26): the original
 * (deleted) message and the bot's forward of it that took its place.
 */
const MOVED_SCHEMA = `
  CREATE TABLE IF NOT EXISTS moved_messages (
    chat_id     INTEGER NOT NULL,
    old_id      INTEGER NOT NULL,
    new_id      INTEGER NOT NULL,
    thread_id   INTEGER NOT NULL,          -- the topic it was moved to
    tag         TEXT NOT NULL,
    moved_at    INTEGER NOT NULL,          -- ms since epoch
    PRIMARY KEY (chat_id, old_id)
  );
  CREATE INDEX IF NOT EXISTS moved_messages_new ON moved_messages (chat_id, new_id);
`;

/** Unread: a forwarded (collected) message that no history request has returned yet. */
const UNREAD = "action = 'collect' AND read_at IS NULL";

/**
 * 18 → 19: the hashtags of each message (` a b `, lowercase, without `#`), for
 * the history tag filter. Older messages get theirs from their stored text
 * (Telegram's entities were not kept), which finds the same tags but for rare
 * edge cases.
 */
function upgradeTags(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
  if (columns.some((column) => column.name === "tags")) {
    return;
  }
  db.exec("ALTER TABLE messages ADD COLUMN tags TEXT");
  const rows = db
    .prepare("SELECT id, text FROM messages WHERE text LIKE '%#%' AND action <> 'sent'")
    .all() as { id: number; text: string }[];
  const update = db.prepare("UPDATE messages SET tags = ? WHERE id = ?");
  db.exec("BEGIN");
  try {
    for (const row of rows) {
      const tags = tagsColumn(hashtagsInText(row.text));
      if (tags !== null) {
        update.run(tags, row.id);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function scopeOf(chatId: number, threadId?: number): { scope: string; params: number[] } {
  return threadId === undefined
    ? { scope: "chat_id = ?", params: [chatId] }
    : { scope: "chat_id = ? AND thread_id = ?", params: [chatId, threadId] };
}

export interface HistoryQuery {
  chatId: number;
  threadId?: number | undefined;
  range: HistoryRange;
  /** Only unread forwarded messages. */
  unread?: boolean | undefined;
  /** Only messages kept past the default retention (by keep, a reaction or a tag). */
  kept?: boolean | undefined;
  /** Only pinned messages. */
  pinned?: boolean | undefined;
  /** Only messages with this hashtag (lowercase, without `#`). */
  tag?: string | undefined;
  /** The most messages to return. */
  limit: number;
}

/** A query of {@link MessageStore.storedMessages}. */
export interface StoredMessagesQuery {
  since?: number | undefined;
  until?: number | undefined;
  chats?: readonly number[] | undefined;
  excludeChats?: readonly number[] | undefined;
  /** After this message: its chat, thread (0 for none), time and seq. */
  after?: { chatId: number; threadId: number; at: number; seq: number } | undefined;
  /** Voice and video notes without a caption too (their text is empty). */
  notes?: boolean | undefined;
  limit: number;
}

/** A voice or video note's part of a stored message: its length and stored transcript. */
export interface StoredNote {
  kind: "voice" | "video_note";
  duration?: number;
  transcript?: { ok: true; text: string } | { ok: false; error: string };
}

/** A stored message as {@link MessageStore.storedMessages} gives it. */
export interface StoredRow {
  /** The store's own row id. */
  seq: number;
  chatId: number;
  /** The chat's type (absent for the bot's own messages, which the store doesn't type). */
  chatType?: string;
  threadId?: number;
  messageId: number;
  at: number;
  senderId?: number;
  senderName?: string;
  text: string;
  /** How it was routed: forward, collect, tagged, stale, command, ignore, sent, ... */
  action: string;
  forwarded?: boolean;
  replyTo?: number;
  /** For the bot's own: who sent it (switchboard, or for whom). */
  sentBy?: string;
  /** For the bot's own sent for a session: that session (schema 64 on). */
  session?: { identity: string; name?: string };
  /** The sender is a bot (schema 74 on; earlier rows don't say). */
  senderBot?: boolean;
  /** The chat's username, where known. */
  chatUsername?: string;
  /** The message's kind: its media's, else text. */
  kind?: string;
  /** A voice or video note's length and stored transcript. */
  note?: StoredNote;
  /** Its screening mark (schema 82 on), when it was screened. */
  screen?: ScreenMark;
}

/** A stranger's stored message as {@link MessageStore.strangerAttempts} gives it. */
export interface SenderMessageRow {
  chatId: number;
  chatType: string;
  chatUsername?: string;
  threadId?: number;
  messageId: number;
  at: number;
  senderName?: string;
  senderUsername?: string;
  senderBot?: boolean;
  text: string;
  forwarded?: boolean;
  /** Its kind: its media's, else text. */
  kind: string;
  screen?: ScreenMark;
}

/** Which messages keep changes: a history query, optionally narrowed to one ephemeral message. */
export type KeepQuery = Omit<HistoryQuery, "limit" | "kept" | "pinned" | "tag"> & {
  /** An ephemeral message (message id 0) by its ephemeral id. */
  ephemeralId?: number | undefined;
};

export interface HistoryPage {
  messages: HistoryMessage[];
  /** Whether more messages matched than were returned (the oldest were left out). */
  truncated: boolean;
}

const MEDIA_COLUMNS =
  "kind, file_id, file_unique_id, mime, size, file_name, width, height, duration, emoji, " +
  "transcript, transcript_status";

interface MediaRow {
  kind: string | null;
  file_id: string | null;
  file_unique_id: string | null;
  mime: string | null;
  size: number | null;
  file_name: string | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  emoji: string | null;
  transcript: string | null;
  transcript_status: string | null;
}

function toMediaInfo(row: MediaRow): MediaInfo {
  return {
    kind: row.kind as MediaKind,
    fileId: row.file_id ?? "",
    fileUniqueId: row.file_unique_id ?? "",
    ...(row.mime !== null && { mime: row.mime }),
    ...(row.size !== null && { size: row.size }),
    ...(row.file_name !== null && { fileName: row.file_name }),
    ...(row.width !== null && { width: row.width }),
    ...(row.height !== null && { height: row.height }),
    ...(row.duration !== null && { duration: row.duration }),
    ...(row.emoji !== null && { emoji: row.emoji }),
    ...(row.transcript_status === "ok" && { transcript: { ok: true, text: row.transcript ?? "" } }),
    ...(row.transcript_status === "failed" && {
      transcript: { ok: false, error: row.transcript ?? "unknown error" },
    }),
  };
}

interface HistoryRow extends MediaRow, ScreenColumns {
  message_id: number;
  sent_at: number;
  thread_id: number | null;
  sender_id: number | null;
  sender_username: string | null;
  sender_name: string | null;
  text: string | null;
  action: string;
  reason: string | null;
  forward_from: string | null;
  reply_to: number | null;
  reply_to_option: string | null;
  read_at: number | null;
  sent_by: string | null;
  bot_reaction: string | null;
  chat_id: number;
  ephemeral_id: number | null;
  receiver_id: number | null;
  edited_at: number | null;
  deleted_at: number | null;
  keep_until: number | null;
  pinned_at: number | null;
  pinned_by: number | null;
  pinned_by_username: string | null;
}

function toHistoryMessage(row: HistoryRow): HistoryMessage {
  return {
    id: row.message_id,
    at: row.sent_at,
    ...(row.thread_id !== null && { threadId: row.thread_id }),
    from: {
      id: row.sender_id ?? 0,
      ...(row.sender_name !== null && { name: row.sender_name }),
      ...(row.sender_username !== null && { username: row.sender_username }),
    },
    ...(row.text !== null && { text: row.text }),
    ...(row.forward_from !== null && { forwardedFrom: row.forward_from }),
    ...(row.reply_to !== null && { replyTo: row.reply_to }),
    ...(row.reply_to_option !== null && { replyToOption: { persistentId: row.reply_to_option } }),
    ...(row.action === "forward" && { delivered: true }),
    ...(row.action === "stale" && { stale: true }),
    ...(row.action === "dialog" && row.reason !== null && { command: row.reason }),
    ...(row.action === "collect" && row.read_at === null && { unread: true }),
    ...(row.kind !== null && { media: toDescription(toMediaInfo(row)) }),
    ...(row.sent_by !== null && { fromBot: row.sent_by }),
    ...(row.bot_reaction !== null && { botReaction: row.bot_reaction }),
    ...(row.edited_at !== null && { edited: true }),
    ...(row.deleted_at !== null && { deleted: true }),
    ...(row.ephemeral_id !== null && {
      ephemeral: {
        id: row.ephemeral_id,
        ...(row.receiver_id !== null && { receiverId: row.receiver_id }),
      },
    }),
    ...(row.keep_until !== null && {
      keptUntil: row.keep_until >= KEEP_FOREVER ? ("forever" as const) : row.keep_until,
    }),
    ...(row.pinned_at !== null && {
      pinned: {
        at: row.pinned_at,
        ...(row.pinned_by !== null && { by: row.pinned_by }),
        ...(row.pinned_by_username !== null && { byUsername: row.pinned_by_username }),
      },
    }),
    ...screenOf(row),
  };
}

/** A row's mark as a message field (`screen`), when it has one. */
function screenOf(row: Partial<ScreenColumns>): { screen?: ScreenMark } {
  const screen = markOfColumns(row);
  return screen === undefined ? {} : { screen };
}

/** A pinned message the store knows of. */
/** A pinned message, as the store knows it. */
export type StoredPin = PinInfo;

/** A message the bot sent, for the audit trail. */
export interface SentMessage {
  chatId: number;
  threadId?: number | undefined;
  /** Telegram's id for each message sent (a long text is split into several). */
  messageIds: number[];
  /** The text (or caption), or a short description such as `[poll] question`. */
  text: string;
  /** Who sent it: `session <label>`, or `switchboard`. */
  by: string;
  /** The session it was sent for, when a session's request sent it: its identity and name. */
  session?: { identity: string; name?: string | undefined } | undefined;
  /** Set when sent ephemerally: `messageIds` are then ephemeral ids, seen only by this user. */
  ephemeralTo?: number | undefined;
  /** The message it replies to, when Telegram linked the reply. */
  replyTo?: number | undefined;
  /** The file it carries, as Telegram returned it (one message only). */
  media?: MediaInfo | undefined;
}

/** A change of one person's reaction, as Telegram reports it. */
export interface ReactionChange {
  chatId: number;
  messageId: number;
  user?: { id: number; name?: string | undefined; username?: string | undefined } | undefined;
  actor?: string | undefined;
  old: string[];
  new: string[];
  at: number;
}

/**
 * What a grant covers: private messages, mentions in groups, or the bot's Mini Apps alone
 * (`app`: no routing, nothing collected, no model calls; docs/apps.md#who-may-open-an-app).
 */
export type AccessScope = "dm" | "group" | "app";

/** One attempt by someone without access to reach the bot. */
export interface AccessAttempt {
  user: Grantee;
  chatId: number;
  chatType: string;
  chatTitle?: string | undefined;
  threadId?: number | undefined;
  /** Their message (none for ephemeral ones, which have no message id). */
  messageId?: number | undefined;
  at: number;
}

/** A person's standing access request (see ACCESS_REQUESTS_SCHEMA). */
export interface AccessRequest {
  userId: number;
  name?: string;
  username?: string;
  status: "pending" | "denied";
  count: number;
  firstAt: number;
  lastAt: number;
  lastChatId: number;
  lastChatType: string;
  lastChatTitle?: string;
  lastThreadId?: number;
  lastMessageId?: number;
  ownerMessageId?: number;
  decidedAt?: number;
}

export interface AccessGrant {
  userId: number;
  name?: string;
  username?: string;
  dm: boolean;
  group: boolean;
  /** App-level access (`/allow app`): the Mini Apps that admit it, and nothing else. */
  app?: true;
  updatedAt: number;
  /**
   * Listed in the bot's `creators:` (docs/design/sandboxes.md): DM and group
   * access from the config, whatever the access table says.
   */
  creator?: true;
}

/** A peer bot the owner allowed: its group messages that address this bot reach the session. */
/** A bot this bot manages, as the store knows it. */
export interface ManagedBot {
  botId: number;
  username?: string;
  name?: string;
  /** Who created it (the owner, for the ones teleclaude accepted). */
  createdBy?: number;
  createdAt: number;
  updatedAt: number;
}

export interface PeerGrant {
  botId: number;
  name?: string;
  username?: string;
  updatedAt: number;
}

/** Who the grant is for, as far as Telegram told us. */
export interface Grantee {
  id: number;
  name?: string | undefined;
  username?: string | undefined;
}

const SCOPE_COLUMN: Record<AccessScope, "dm" | "grp" | "app"> = {
  dm: "dm",
  group: "grp",
  app: "app",
};

export class MessageStore {
  readonly #db: DatabaseSync;
  /** The store's file: handoff files for extensions sit beside it (src/switchboard/handoff.ts). */
  readonly file: string;
  /** Polls the bot sent and their votes. */
  readonly polls: PollStore;
  readonly admin: AdminStore;
  /** Widgets the bot sent (session-driven). */
  readonly widgets: WidgetStore;
  /** The sessions attached to the bot, and how each attachment ended. */
  readonly sessions: SessionStore;
  /** Who was welcomed where, and welcome messages still to delete. */
  readonly welcome: WelcomeStore;
  /** Daily token roll-ups, as sessions metered them. */
  readonly usage: UsageStore;
  /** Daily roll-ups of image generation (docs/design/model-tools.md#metering). */
  readonly imageUsage: ImageUsageStore;
  /** Model results kept for Mini Apps, and when each goes (app-files.ts). */
  readonly appFiles: AppFileStore;
  /** Boosts of the groups the bot is in. */
  readonly boosts: BoostStore;
  /** Join requests the guard answered. */
  readonly guard: GuardStore;
  readonly watch: WatchStore;
  /** Standing topics of private chats with topics (General, Status). */
  readonly dmTopics: DmTopicStore;
  /** Mini Apps: the apps served, browser sessions and entry-link tickets. */
  readonly apps: AppStore;
  /** The sticker sets the bot created. */
  readonly stickers: StickerSetStore;
  /** When each scheduled job last ran (docs/jobs.md). */
  readonly jobs: JobStore;
  /** The jobs made at runtime (docs/jobs.md#jobs-made-at-runtime). */
  readonly storeJobs: StoreJobStore;
  /** Callback buttons under code commands' inline cards (docs/inline.md#interactive-cards). */
  readonly inlineCards: InlineCardStore;
  /** The timers sessions set (docs/timers.md). */
  readonly timers: TimerStore;
  /** Per-user grants and denials (docs/design/model-tools.md#grants-and-denials). */
  readonly permissionGrants: GrantStore;
  /** Custody plans' newest usage readings (plan-facts.ts). */
  readonly planFacts: PlanFactStore;
  /** Single-use links: uploads and secrets (one-shot-links.ts). */
  readonly oneShotLinks: OneShotLinkStore;
  readonly stickerStash: StickerStashStore;
  /** The owner's fan-outs (`@all`): where their answers go. */
  readonly fanOuts: FanOutStore;
  /** The owner's settings of the bot, changed by their commands (`/budget_alert`). */
  readonly settings: BotSettingsStore;
  /** The owner's changes to the group watch (`all_watch`): where their `@all` fans out. */
  readonly allWatches: AllWatchStore;
  /** The budget alerts the owner was sent, so a restart doesn't send them again. */
  readonly budgetAlerts: BudgetAlertStore;
  /** Code commands' open dialogs (docs/design/dialogs.md). */
  readonly dialogs: DialogStore;
  /** The people who opened their private chat with the bot (sandboxes' creators). */
  readonly privateChats: PrivateChatStore;
  /** The notes of restarts asked for, until the next switchboard delivers them. */
  readonly restartNotes: RestartNoteStore;
  /** The messages between sessions (`session_send`), within the bot's retention. */
  readonly sessionMessages: SessionMessageStore;
  /** Secretary mode: business connections and the owner's chats (business-store.ts). */
  readonly business: BusinessStore;
  readonly #insert;
  readonly #insertMedia;
  readonly #forwardedInChat;
  readonly #grants;
  /** People with access from the config, by id, with their configured names. */
  #configured = new Map<number, string>();
  #configuredAt = 0;

  private constructor(db: DatabaseSync, file: string) {
    this.file = file;
    this.#db = db;
    this.polls = new PollStore(db);
    this.admin = new AdminStore(db);
    this.widgets = new WidgetStore(db);
    this.sessions = new SessionStore(db, (at) => uuidv7(at));
    this.welcome = new WelcomeStore(db);
    this.usage = new UsageStore(db);
    this.imageUsage = new ImageUsageStore(db);
    this.appFiles = new AppFileStore(db);
    this.boosts = new BoostStore(db);
    this.guard = new GuardStore(db);
    this.watch = new WatchStore(db);
    this.dmTopics = new DmTopicStore(db);
    this.apps = new AppStore(db);
    this.stickers = new StickerSetStore(db);
    this.jobs = new JobStore(db);
    this.storeJobs = new StoreJobStore(db);
    this.inlineCards = new InlineCardStore(db);
    this.timers = new TimerStore(db);
    this.permissionGrants = new GrantStore(db);
    this.planFacts = new PlanFactStore(db);
    this.oneShotLinks = new OneShotLinkStore(db);
    this.stickerStash = new StickerStashStore(db);
    this.fanOuts = new FanOutStore(db);
    this.settings = new BotSettingsStore(db);
    this.allWatches = new AllWatchStore(db);
    this.budgetAlerts = new BudgetAlertStore(db);
    this.dialogs = new DialogStore(db);
    this.privateChats = new PrivateChatStore(db);
    this.restartNotes = new RestartNoteStore(db);
    this.sessionMessages = new SessionMessageStore(db);
    this.business = new BusinessStore(db);
    this.#insert = db.prepare(`
      INSERT INTO messages (received_at, sent_at, chat_id, chat_type, chat_title, message_id,
                            sender_id, sender_username, sender_name, text, action, reason,
                            thread_id, forward_from, reply_to, reply_to_option,
                            ephemeral_id, receiver_id, tags, sender_bot, chat_username,
                            screen, screen_score, screen_model, screen_label)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.#insertMedia = db.prepare(
      `INSERT OR REPLACE INTO media (message_row, kind, file_id, file_unique_id, mime, size,
                                     file_name, width, height, duration, emoji)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.#forwardedInChat = db.prepare(
      "SELECT 1 FROM messages WHERE chat_id = ? AND action IN ('forward', 'stale') LIMIT 1",
    );
    this.#grants = db.prepare(
      "SELECT user_id, name, username, dm, grp, app, updated_at FROM access WHERE dm = 1 OR grp = 1 OR app = 1 ORDER BY user_id",
    );
  }

  /** Opens (creating if needed) a store file in a directory only this user can enter. */
  static open(file: string): MessageStore {
    const dir = path.dirname(file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const info = lstatSync(dir);
    if (!info.isDirectory()) {
      throw new Error(`${dir} is not a directory`);
    }
    if ((info.mode & 0o077) !== 0) {
      chmodSync(dir, 0o700);
    }
    closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);

    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    const { user_version: version } = db.prepare("PRAGMA user_version").get() as {
      user_version: number;
    };
    if (version > SCHEMA_VERSION) {
      db.close();
      throw new Error(`${file} was written by a newer teleclaude (schema ${version})`);
    }
    if (version === 0) {
      // A new store: the baseline, then the steps after it.
      db.exec(BASELINE_SCHEMA);
    } else if (version < BASELINE_VERSION) {
      upgradeToBaseline(db, version, file);
    }
    // Steps after the baseline go here, each run once: `if (version < N) { ... }`.
    if (version < 51) {
      // 50 → 51: the owner's fan-outs (fan-out-store.ts).
      db.exec(FAN_OUT_SCHEMA);
    }
    if (version < 52) {
      // 51 → 52: each identity's latest facts (docs/design/session-metadata.md), as JSON.
      const columns = db.prepare("PRAGMA table_info(session_identities)").all() as {
        name: string;
      }[];
      if (!columns.some((column) => column.name === "facts")) {
        db.exec(`
          ALTER TABLE session_identities ADD COLUMN facts TEXT;
          ALTER TABLE session_identities ADD COLUMN facts_at INTEGER;
        `);
      }
    }
    if (version < 53) {
      // 52 → 53: the role conditions the owner was warned of (session-store.ts).
      db.exec(ROLE_WARNINGS_SCHEMA);
    }
    if (version < 54) {
      // 53 → 54: the owner's settings of the bot (`/budget_alert`) and the budget alerts sent
      // (bot-settings-store.ts).
      db.exec(BOT_SETTINGS_SCHEMA);
    }
    if (version < 55) {
      // 54 → 55: the owner's changes to the group watch (`all_watch`, all-watch.ts).
      db.exec(ALL_WATCH_SCHEMA);
    }
    if (version < 56) {
      // 55 → 56: code commands' open dialogs (dialogs.ts).
      db.exec(DIALOGS_SCHEMA);
    }
    if (version < 57) {
      // 56 → 57: the sidecar became the switchboard; what it sent and edited says so.
      db.exec(`
        UPDATE messages SET sent_by = 'switchboard' WHERE sent_by = 'sidecar';
        UPDATE message_edits SET by = 'switchboard' WHERE by = 'sidecar';
      `);
    }
    if (version < 58) {
      // 57 → 58: who opened their private chat with the bot (private-chats.ts), from the
      // messages kept so far.
      db.exec(PRIVATE_CHATS_SCHEMA);
      db.exec(PRIVATE_CHATS_BACKFILL);
    }
    if (version < 59) {
      // 58 → 59: the notes of restarts asked for, delivered by the next switchboard
      // (restart-notes.ts).
      db.exec(RESTART_NOTES_SCHEMA);
    }
    if (version < 60) {
      // 59 → 60: the session a post was made for (docs/design/multi-session.md#trust-between-sessions):
      // a reply to it goes there.
      const columns = db.prepare("PRAGMA table_info(made_by)").all() as { name: string }[];
      if (!columns.some((column) => column.name === "replies_to")) {
        db.exec("ALTER TABLE made_by ADD COLUMN replies_to TEXT");
      }
      // And whom each spawn is for, by its id, with the identity of the session it started.
      db.exec(SPAWN_WORK_SCHEMA);
    }
    if (version < 61) {
      // 60 → 61: when each scheduled job last ran (job-store.ts).
      db.exec(JOB_RUNS_SCHEMA);
    }
    if (version < 62) {
      // 61 → 62: the timers sessions set (timer-store.ts).
      db.exec(TIMERS_SCHEMA);
    }
    if (version < 63) {
      // 62 → 63: the daily token roll-ups record what started the work (usage-store.ts),
      // rebuilt for the wider key; the rows so far are put down to `unknown`.
      db.exec(`BEGIN; ${USAGE_TRIGGERS_STEP} COMMIT;`);
    }
    if (version < 64) {
      // 63 → 64: the messages between sessions (session-message-store.ts), and the
      // session that sent each of the bot's own messages (its identity and name).
      db.exec(SESSION_MESSAGES_SCHEMA);
      const columns = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
      if (!columns.some((column) => column.name === "sent_by_identity")) {
        db.exec(`
          ALTER TABLE messages ADD COLUMN sent_by_identity TEXT;
          ALTER TABLE messages ADD COLUMN sent_by_name TEXT;
        `);
      }
    }
    if (version < 65) {
      // 64 → 65: single-use upload and secret links (one-shot-links.ts).
      db.exec(ONE_SHOT_LINKS_SCHEMA);
    }
    if (version < 66) {
      // 65 → 66: where a one-shot link's button went, to take it off once used.
      const linkColumns = db.prepare("PRAGMA table_info(one_shot_links)").all() as {
        name: string;
      }[];
      if (!linkColumns.some((column) => column.name === "sent_chat_id")) {
        db.exec(`BEGIN; ${ONE_SHOT_LINKS_SENT_STEP} COMMIT;`);
      }
    }
    if (version < 67) {
      // 66 → 67: secretary mode's business connections and messages (business-store.ts).
      db.exec(BUSINESS_SCHEMA);
    }
    if (version < 68) {
      // 67 → 68: business messages' earlier versions, routed marks, strangers' refusals.
      db.exec(BUSINESS_EDITS_STEP);
      for (const [table, column, statement] of BUSINESS_EDITS_COLUMNS) {
        const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
    }
    if (version < 69) {
      // 68 → 69: how each job's last run went, for `jobs` (job-store.ts).
      const columns = db.prepare("PRAGMA table_info(job_runs)").all() as { name: string }[];
      for (const [column, statement] of JOB_RUN_OUTCOME_COLUMNS) {
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
    }
    if (version < 70) {
      // 69 → 70: per-user grants and denials (grant-store.ts), and whom each poll's session
      // worked for when it made it (poll-store.ts; docs/design/model-tools.md).
      db.exec(GRANTS_SCHEMA);
      const columns = db.prepare("PRAGMA table_info(polls)").all() as { name: string }[];
      if (!columns.some((known) => known.name === "origin")) {
        db.exec(POLL_ORIGIN_STEP);
      }
    }
    if (version < 71) {
      // 70 → 71: the image roll-up and the results kept for apps (docs/design/model-tools.md).
      db.exec(IMAGE_USAGE_SCHEMA);
      db.exec(APP_FILES_SCHEMA);
    }
    if (version < 72) {
      // 71 → 72: the runner and the custody plan behind each roll-up row (docs/metering.md);
      // earlier rows keep both empty.
      db.exec(`BEGIN; ${USAGE_SOURCE_STEP} ${IMAGE_USAGE_SOURCE_STEP} COMMIT;`);
    }
    if (version < 73) {
      // 72 → 73: custody plans' newest usage readings, the plan facts (plan-facts.ts).
      db.exec(PLAN_FACTS_SCHEMA);
    }
    if (version < 74) {
      // 73 → 74: whether a message's sender is a bot, and its chat's username, for the
      // knowledge extension's excludes (src/shared/exclude.ts); earlier rows know neither.
      const columns = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
      for (const [column, statement] of MESSAGE_EXCLUDE_COLUMNS) {
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
    }
    if (version < 75) {
      // 74 → 75: secretary mode's voice and video notes keep their file and transcript
      // (business-store.ts), to transcribe them later; notes recorded before keep none.
      const columns = db.prepare("PRAGMA table_info(business_messages)").all() as {
        name: string;
      }[];
      for (const [column, statement] of BUSINESS_NOTE_COLUMNS) {
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
    }
    if (version < 76) {
      // 75 → 76: the token roll-up's modality split, for model calls whose provider reports
      // it (usage-store.ts); earlier rows keep none.
      const columns = db.prepare("PRAGMA table_info(usage_daily)").all() as { name: string }[];
      for (const [column, statement] of USAGE_MODALITY_COLUMNS) {
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
    }
    if (version < 77) {
      // 76 → 77: where a Telegram launch opened an app from, for its server code
      // (app-store.ts); sessions from before it know nothing of it.
      const columns = db.prepare("PRAGMA table_info(app_sessions)").all() as { name: string }[];
      for (const [column, statement] of APP_SESSION_LAUNCH_COLUMNS) {
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
    }
    if (version < 78) {
      // 77 → 78: the secretary record's messages say where they came from, chat automation or
      // an envoy's backfill (business-store.ts); earlier ones are chat automation's.
      const columns = db.prepare("PRAGMA table_info(business_messages)").all() as {
        name: string;
      }[];
      for (const [column, statement] of BUSINESS_SOURCE_COLUMNS) {
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
      db.exec(BUSINESS_SOURCE_INDEX);
    }
    if (version < 79) {
      // 78 → 79: the chats an envoy backfill read, and how far back (business-store.ts), so a
      // lazy backfill runs once per chat; none before it.
      db.exec(ENVOY_BACKFILLED_SCHEMA);
    }
    if (version < 80) {
      // 79 → 80: the secretary record read in order per chat, and its per-chat facts, by index
      // (business-store.ts): without them a read was quadratic in a chat's size.
      db.exec(BUSINESS_READ_INDEXES);
    }
    if (version < 81) {
      // 80 → 81: links that carry the chat they were posted in (app-store.ts): their tokens,
      // and a launch's topic and where its chat came from; earlier sessions know neither.
      db.exec(APP_CHAT_LINKS_SCHEMA);
      const columns = db.prepare("PRAGMA table_info(app_sessions)").all() as { name: string }[];
      for (const [column, statement] of APP_SESSION_LINK_COLUMNS) {
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
    }
    if (version < 82) {
      // 81 → 82: screening marks (docs/design/spam-filter.md#where-it-is-kept) on the bot's
      // messages and the secretary record's; earlier messages were never screened (no mark).
      for (const table of ["messages", "business_messages"] as const) {
        const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
        for (const [column, statement] of screenColumns(table)) {
          if (!columns.some((known) => known.name === column)) {
            db.exec(statement);
          }
        }
      }
      db.exec(MESSAGES_BY_SENDER_INDEX);
    }
    if (version < 83) {
      // 82 → 83: the bot each business connection belongs to (business-store.ts); earlier ones
      // are not known until the switchboard settles them at its start (Secretary.settleBots).
      const columns = db.prepare("PRAGMA table_info(business_connections)").all() as {
        name: string;
      }[];
      for (const [column, statement] of BUSINESS_BOT_COLUMNS) {
        if (!columns.some((known) => known.name === column)) {
          db.exec(statement);
        }
      }
    }
    if (version < 84) {
      // 83 → 84: app-level access (`/allow app`): the Mini Apps that admit it, nothing else.
      const columns = db.prepare("PRAGMA table_info(access)").all() as { name: string }[];
      if (!columns.some((known) => known.name === "app")) {
        db.exec("ALTER TABLE access ADD COLUMN app INTEGER NOT NULL DEFAULT 0");
      }
    }
    if (version < 85) {
      // 84 → 85: apps keep their own data in their own databases (docs/apps.md#your-apps-data);
      // the switchboard holds none of it. What apps and code commands kept here is dropped,
      // not copied: the owner chose to lose it.
      db.exec("DROP TABLE IF EXISTS app_storage");
    }
    if (version < 86) {
      // 85 → 86: jobs made at runtime (docs/jobs.md#jobs-made-at-runtime; store-job-store.ts).
      db.exec(STORE_JOBS_SCHEMA);
    }
    if (version < 87) {
      // 86 → 87: callback buttons under code commands' inline cards, and the cards
      // (docs/inline.md#interactive-cards; inline-cards.ts).
      db.exec(INLINE_CARDS_SCHEMA);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    return new MessageStore(db, file);
  }

  /**
   * Records a received message and what was done with it, with its hashtags
   * (lowercase, without `#`); returns its row id.
   */
  record(
    message: TgMessage,
    route: Route,
    receivedAt = Date.now(),
    tags: readonly string[] = [],
    /** Its screening mark (docs/design/spam-filter.md), when the screener gave one. */
    screen?: ScreenMark,
  ): number {
    const { chat, from } = message;
    const result = this.#insert.run(
      receivedAt,
      message.date * 1000,
      chat.id,
      chat.type,
      chat.title ?? null,
      message.message_id,
      from?.id ?? null,
      from?.username ?? null,
      senderName(from) ?? null,
      messageText(message) ?? serviceText(message) ?? null,
      route.action,
      route.action === "ignore" ? route.reason : route.action === "dialog" ? route.command : null,
      message.is_topic_message ? (message.message_thread_id ?? null) : null,
      message.forward_origin !== undefined ? originName(message.forward_origin) : null,
      // A reply to an ephemeral message has no message id to point at (it is 0),
      // and a forum topic's first message is not a reply target.
      replyId(message),
      message.reply_to_message !== undefined ? (message.reply_to_poll_option_id ?? null) : null,
      isEphemeral(message) ? (message.ephemeral_message_id ?? null) : null,
      isEphemeral(message) ? (message.receiver_user?.id ?? null) : null,
      tagsColumn(tags),
      // Schema 74: what the excludes look at (src/shared/exclude.ts).
      from === undefined ? null : from.is_bot === true ? 1 : 0,
      chat.username ?? null,
      ...columnsOfMark(screen),
    );
    const row = Number(result.lastInsertRowid);
    this.#noteTopic(message, receivedAt);
    const media = mediaOf(message);
    if (media !== undefined) {
      this.#saveMedia(row, media);
    }
    return row;
  }

  /** The latest received row of a message (not the bot's own, not a dialog's answer). */
  #receivedRow(chatId: number, messageId: number): number | undefined {
    const row = this.#db
      .prepare(
        `SELECT id FROM messages
         WHERE chat_id = ? AND message_id = ? AND action NOT IN ('sent', 'dialog')
           AND ephemeral_id IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, messageId) as { id: number } | undefined;
    return row?.id;
  }

  /** A received message's screening mark, if it has one. */
  screenMark(chatId: number, messageId: number): ScreenMark | undefined {
    const row = this.#db
      .prepare(
        `SELECT screen, screen_score, screen_model, screen_label FROM messages
         WHERE chat_id = ? AND message_id = ? AND action NOT IN ('sent', 'dialog')
           AND ephemeral_id IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, messageId) as ScreenColumns | undefined;
    return row === undefined ? undefined : markOfColumns(row);
  }

  /**
   * Sets (or, with none, clears) a received message's screening mark: a later label, or an
   * edit's new screening. False when the store has no such message.
   */
  setScreenMark(chatId: number, messageId: number, mark: ScreenMark | undefined): boolean {
    const row = this.#receivedRow(chatId, messageId);
    if (row === undefined) {
      return false;
    }
    this.#db
      .prepare(
        "UPDATE messages SET screen = ?, screen_score = ?, screen_model = ?, screen_label = ? WHERE id = ?",
      )
      .run(...columnsOfMark(mark), row);
    return true;
  }

  /** Keeps a held message's hand-over (JSON) on its row, until a label releases it. */
  holdScreened(row: number, handOver: string): void {
    this.#db.prepare("UPDATE messages SET screen_held = ? WHERE id = ?").run(handOver, row);
  }

  /** Takes a held message's hand-over off its row (it goes out now); undefined when none is held. */
  takeScreenHeld(chatId: number, messageId: number): string | undefined {
    const row = this.#db
      .prepare(
        `SELECT id, screen_held FROM messages
         WHERE chat_id = ? AND message_id = ? AND screen_held IS NOT NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, messageId) as { id: number; screen_held: string } | undefined;
    if (row === undefined) {
      return undefined;
    }
    this.#db.prepare("UPDATE messages SET screen_held = NULL WHERE id = ?").run(row.id);
    return row.screen_held;
  }

  /**
   * A sender's standing in a group, for screening: how many messages the store holds from them
   * in the chat (by the messages_by_sender index), and when it last recorded them joining.
   */
  screenStanding(chatId: number, senderId: number): { countInChat: number; joinedAt?: number } {
    const count = this.#db
      .prepare("SELECT count(*) AS n FROM messages WHERE chat_id = ? AND sender_id = ?")
      .get(chatId, senderId) as { n: number };
    const joined = this.#db
      .prepare(
        `SELECT max(at) AS at FROM member_events WHERE chat_id = ? AND user_id = ? AND kind = 'change'
           AND status IN ('member', 'restricted', 'administrator')
           AND (old_status IS NULL OR old_status IN ('left', 'kicked'))`,
      )
      .get(chatId, senderId) as { at: number | null } | undefined;
    return {
      countInChat: count.n,
      ...(joined?.at !== null && joined?.at !== undefined && { joinedAt: joined.at }),
    };
  }

  /**
   * A stranger's messages that tried to reach the bot or a model, the latest version of each:
   * those that addressed it (refused, or ignored as not allowed) and those a watched tag or
   * topic took. For a label given through the core (the access request's 🚫 Spam): what the
   * store keeps of them, which is less than an update carries (no entities).
   */
  strangerAttempts(senderId: number): SenderMessageRow[] {
    const rows = this.#db
      .prepare(
        `SELECT m.chat_id, m.chat_type, m.chat_username, m.thread_id, m.message_id, m.sent_at,
                m.sender_name, m.sender_username, m.sender_bot, m.text, m.forward_from,
                coalesce(md.kind, 'text') AS kind,
                m.screen, m.screen_score, m.screen_model, m.screen_label
         FROM messages m LEFT JOIN media md ON md.message_row = m.id
         WHERE m.id IN (SELECT max(id) FROM messages
                        WHERE sender_id = ? AND ephemeral_id IS NULL AND chat_type <> 'channel'
                          AND (action IN ('refuse', 'tagged')
                               OR (action = 'ignore' AND reason = 'not-allowed'))
                        GROUP BY chat_id, message_id)
         ORDER BY m.id`,
      )
      .all(senderId) as unknown as (ScreenColumns & {
      chat_id: number;
      chat_type: string;
      chat_username: string | null;
      thread_id: number | null;
      message_id: number;
      sent_at: number;
      sender_name: string | null;
      sender_username: string | null;
      sender_bot: number | null;
      text: string | null;
      forward_from: string | null;
      kind: string;
    })[];
    return rows.map((row) => {
      const mark = markOfColumns(row);
      return {
        chatId: row.chat_id,
        chatType: row.chat_type,
        ...(row.chat_username !== null && { chatUsername: row.chat_username }),
        ...(row.thread_id !== null && { threadId: row.thread_id }),
        messageId: row.message_id,
        at: row.sent_at,
        ...(row.sender_name !== null && { senderName: row.sender_name }),
        ...(row.sender_username !== null && { senderUsername: row.sender_username }),
        ...(row.sender_bot === 1 && { senderBot: true }),
        text: row.text ?? "",
        ...(row.forward_from !== null && { forwarded: true }),
        kind: row.kind,
        ...(mark !== undefined && { screen: mark }),
      };
    });
  }

  #saveMedia(row: number, media: MediaInfo): void {
    this.#insertMedia.run(
      row,
      media.kind,
      media.fileId,
      media.fileUniqueId,
      media.mime ?? null,
      media.size ?? null,
      media.fileName ?? null,
      media.width ?? null,
      media.height ?? null,
      media.duration ?? null,
      media.emoji ?? null,
    );
  }

  /**
   * Keeps the topics table up to date from a received message: its thread's
   * activity, and names, icons and open/closed state from topic service
   * messages (whose thread id is the topic's).
   */
  #noteTopic(message: TgMessage, at: number): void {
    const chatId = message.chat.id;
    const general =
      message.general_forum_topic_hidden !== undefined
        ? 1
        : message.general_forum_topic_unhidden !== undefined
          ? 0
          : undefined;
    if (general !== undefined) {
      this.#upsertTopic(chatId, GENERAL_TOPIC, at, { name: "General", hidden: general });
    }
    const thread = message.is_topic_message ? message.message_thread_id : undefined;
    if (thread === undefined) {
      return;
    }
    const created = message.forum_topic_created;
    const edited = message.forum_topic_edited;
    const icon = (service: { icon_custom_emoji_id?: string | undefined } | undefined) =>
      service?.icon_custom_emoji_id === undefined
        ? undefined
        : service.icon_custom_emoji_id === ""
          ? null
          : service.icon_custom_emoji_id;
    this.#upsertTopic(chatId, thread, at, {
      activity: message.date * 1000,
      ...(created !== undefined && {
        name: created.name,
        createdAt: message.date * 1000,
        ...(created.icon_color !== undefined && { iconColor: created.icon_color }),
        ...(icon(created) !== undefined && { iconEmoji: icon(created) }),
      }),
      ...(edited?.name !== undefined && edited.name !== "" && { name: edited.name }),
      ...(icon(edited) !== undefined && { iconEmoji: icon(edited) }),
      ...(message.forum_topic_closed !== undefined && { closed: 1 }),
      ...(message.forum_topic_reopened !== undefined && { closed: 0 }),
    });
  }

  #upsertTopic(
    chatId: number,
    threadId: number,
    at: number,
    change: {
      name?: string | undefined;
      iconColor?: number;
      iconEmoji?: string | null | undefined;
      closed?: number;
      hidden?: number;
      createdAt?: number;
      activity?: number;
    },
  ): void {
    this.#db
      .prepare("INSERT OR IGNORE INTO topics (chat_id, thread_id, updated_at) VALUES (?, ?, ?)")
      .run(chatId, threadId, at);
    const sets: string[] = ["updated_at = ?"];
    const values: (number | string | null)[] = [at];
    const set = (column: string, value: number | string | null | undefined) => {
      if (value !== undefined) {
        sets.push(`${column} = ?`);
        values.push(value);
      }
    };
    set("name", change.name);
    set("icon_color", change.iconColor);
    set("icon_custom_emoji_id", change.iconEmoji);
    set("closed", change.closed);
    set("hidden", change.hidden);
    set("created_at", change.createdAt);
    if (change.activity !== undefined) {
      sets.push("last_activity = max(coalesce(last_activity, 0), ?)");
      values.push(change.activity);
    }
    this.#db
      .prepare(`UPDATE topics SET ${sets.join(", ")} WHERE chat_id = ? AND thread_id = ?`)
      .run(...values, chatId, threadId);
  }

  /** Records a topic change the bot made itself (an admin action), as a service message would. */
  updateTopic(
    chatId: number,
    threadId: number,
    change: {
      name?: string;
      iconColor?: number;
      iconEmoji?: string | null;
      closed?: number;
      hidden?: number;
      createdAt?: number;
    },
    at = Date.now(),
  ): void {
    this.#upsertTopic(chatId, threadId, at, change);
  }

  /** Forgets a topic the bot deleted. */
  forgetTopic(chatId: number, threadId: number): void {
    this.#db
      .prepare("DELETE FROM topics WHERE chat_id = ? AND thread_id = ?")
      .run(chatId, threadId);
  }

  /** Notes that a tag's action moved a message: the original and its forward in the topic. */
  recordMove(
    chatId: number,
    oldId: number,
    newId: number,
    threadId: number,
    tag: string,
    at = Date.now(),
  ): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO moved_messages (chat_id, old_id, new_id, thread_id, tag, moved_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(chatId, oldId, newId, threadId, tag, at);
  }

  /** Where a moved message went: the forward's id and topic, if it was moved. */
  movedTo(chatId: number, oldId: number): { newId: number; threadId: number } | undefined {
    const row = this.#db
      .prepare("SELECT new_id, thread_id FROM moved_messages WHERE chat_id = ? AND old_id = ?")
      .get(chatId, oldId) as { new_id: number; thread_id: number } | undefined;
    return row === undefined ? undefined : { newId: row.new_id, threadId: row.thread_id };
  }

  /** A topic's name, when the bot has seen it named. */
  topicName(chatId: number, threadId: number | undefined): string | undefined {
    if (threadId === undefined) {
      return undefined;
    }
    const row = this.#db
      .prepare("SELECT name FROM topics WHERE chat_id = ? AND thread_id = ?")
      .get(chatId, threadId) as { name: string | null } | undefined;
    return row?.name ?? undefined;
  }

  /** Whether the bot has seen a topic closed (and not reopened since). */
  topicClosed(chatId: number, threadId: number): boolean {
    const row = this.#db
      .prepare("SELECT closed FROM topics WHERE chat_id = ? AND thread_id = ?")
      .get(chatId, threadId) as { closed: number } | undefined;
    return row?.closed === 1;
  }

  /** The topics the bot has seen in a chat, most recently active first. */
  topics(chatId: number): TopicInfo[] {
    const rows = this.#db
      .prepare(
        `SELECT thread_id, name, icon_color, icon_custom_emoji_id, closed, hidden, last_activity
         FROM topics WHERE chat_id = ?
         ORDER BY coalesce(last_activity, updated_at) DESC, thread_id`,
      )
      .all(chatId) as {
      thread_id: number;
      name: string | null;
      icon_color: number | null;
      icon_custom_emoji_id: string | null;
      closed: number;
      hidden: number;
      last_activity: number | null;
    }[];
    return rows.map((row) => ({
      threadId: row.thread_id,
      ...(row.name !== null && { name: row.name }),
      closed: row.closed === 1,
      ...(row.thread_id === GENERAL_TOPIC && row.hidden === 1 && { hidden: true }),
      ...(row.icon_color !== null && { iconColor: row.icon_color }),
      ...(row.icon_custom_emoji_id !== null && { iconCustomEmojiId: row.icon_custom_emoji_id }),
      ...(row.last_activity !== null && { lastActivity: row.last_activity }),
    }));
  }

  /** The media of a stored message (latest copy, by Telegram message id in a chat). */
  mediaFor(chatId: number, messageId: number): MediaInfo | undefined {
    const row = this.#db
      .prepare(
        `SELECT ${MEDIA_COLUMNS} FROM messages JOIN media ON media.message_row = messages.id
         WHERE chat_id = ? AND message_id = ? ORDER BY messages.id DESC LIMIT 1`,
      )
      .get(chatId, messageId) as MediaRow | undefined;
    return row === undefined || row.kind === null ? undefined : toMediaInfo(row);
  }

  /** When the switchboard received an ephemeral message in a chat (ms since epoch), if it did. */
  /**
   * Whether the chat (and thread: none is the chat itself) holds a message
   * newer than `messageId`, from anyone, the bot's own included: the
   * conversation went on after it (docs/messages.md#replies). Ephemeral and
   * deleted messages don't count.
   */
  hasNewerMessage(chatId: number, threadId: number | undefined, messageId: number): boolean {
    const row = this.#db
      .prepare(
        `SELECT 1 FROM messages WHERE chat_id = ? AND thread_id IS ? AND message_id > ?
         AND ephemeral_id IS NULL AND receiver_id IS NULL AND deleted_at IS NULL LIMIT 1`,
      )
      .get(chatId, threadId ?? null, messageId);
    return row !== undefined;
  }

  ephemeralReceivedAt(chatId: number, ephemeralId: number): number | undefined {
    const row = this.#db
      .prepare(
        `SELECT received_at FROM messages WHERE chat_id = ? AND ephemeral_id = ?
         AND action != 'sent' ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, ephemeralId) as { received_at: number } | undefined;
    return row?.received_at;
  }

  /**
   * The thread of a sender's latest stored message in a chat: undefined when it
   * was in none, or nothing from them is stored.
   */
  lastThreadFrom(chatId: number, senderId: number): number | undefined {
    const row = this.#db
      .prepare(
        "SELECT thread_id FROM messages WHERE chat_id = ? AND sender_id = ? ORDER BY id DESC LIMIT 1",
      )
      .get(chatId, senderId) as { thread_id: number | null } | undefined;
    return row?.thread_id ?? undefined;
  }

  /** The thread a stored message was in, if any. */
  threadOf(chatId: number, messageId: number): number | undefined {
    const row = this.#db
      .prepare(
        "SELECT thread_id FROM messages WHERE chat_id = ? AND message_id = ? ORDER BY id DESC LIMIT 1",
      )
      .get(chatId, messageId) as { thread_id: number | null } | undefined;
    return row?.thread_id ?? undefined;
  }

  /**
   * Stores a transcript (or the error of a failed attempt) on a stored
   * message's media; returns whether there was such media to store it on.
   */
  saveTranscript(
    chatId: number,
    messageId: number,
    result: { ok: true; text: string } | { ok: false; error: string },
    at = Date.now(),
  ): boolean {
    const changed = this.#db
      .prepare(
        `UPDATE media SET transcript = ?, transcript_status = ?, transcribed_at = ?
         WHERE message_row IN (SELECT id FROM messages WHERE chat_id = ? AND message_id = ?)`,
      )
      .run(
        result.ok ? result.text : result.error,
        result.ok ? "ok" : "failed",
        at,
        chatId,
        messageId,
      );
    return Number(changed.changes) > 0;
  }

  /**
   * Records messages the bot sent (one row per Telegram message), for the
   * audit trail and history. They are never unread and never instructions.
   */
  recordSent(sent: SentMessage, at = Date.now()): void {
    const ephemeral = sent.ephemeralTo !== undefined;
    for (const messageId of sent.messageIds) {
      const result = this.#insert.run(
        at,
        at,
        sent.chatId,
        "sent",
        null,
        ephemeral ? 0 : messageId,
        null,
        null,
        "Bot",
        sent.text,
        "sent",
        null,
        sent.threadId ?? null,
        null,
        sent.replyTo ?? null,
        null,
        ephemeral ? messageId : null,
        sent.ephemeralTo ?? null,
        null,
        null,
        null,
      );
      this.#db
        .prepare(
          "UPDATE messages SET sent_by = ?, sent_by_identity = ?, sent_by_name = ? WHERE id = last_insert_rowid()",
        )
        .run(sent.by, sent.session?.identity ?? null, sent.session?.name ?? null);
      if (sent.media !== undefined) {
        this.#saveMedia(Number(result.lastInsertRowid), sent.media);
      }
    }
  }

  /**
   * The bot's status message in a chat (#80): the latest message it sent as
   * `status` that isn't known to be deleted.
   */
  statusMessage(
    chatId: number,
  ):
    | { row: number; messageId: number; text: string; pinned: boolean; threadId?: number }
    | undefined {
    const row = this.#db
      .prepare(
        `SELECT id, message_id, text, pinned_at, thread_id FROM messages
         WHERE chat_id = ? AND sent_by = 'status' AND deleted_at IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId) as
      | {
          id: number;
          message_id: number;
          text: string | null;
          pinned_at: number | null;
          thread_id: number | null;
        }
      | undefined;
    return row === undefined
      ? undefined
      : {
          row: row.id,
          messageId: row.message_id,
          text: row.text ?? "",
          pinned: row.pinned_at !== null,
          ...(row.thread_id !== null && { threadId: row.thread_id }),
        };
  }

  /** Records a new status message, kept past the bot's retention so a restart finds it. */
  recordStatusMessage(
    chatId: number,
    messageId: number,
    text: string,
    at = Date.now(),
    threadId?: number,
  ): void {
    this.recordSent({ chatId, threadId, messageIds: [messageId], text, by: "status" }, at);
    this.#db
      .prepare(
        `UPDATE messages SET keep_until = ?, keep_reason = 'status'
         WHERE chat_id = ? AND message_id = ? AND sent_by = 'status'`,
      )
      .run(KEEP_FOREVER, chatId, messageId);
  }

  /**
   * A person's edit of a message a code command's dialog took
   * (docs/design/dialogs.md): the new text, marked edited.
   */
  recordDialogEdit(chatId: number, messageId: number, text: string, at = Date.now()): void {
    this.#db
      .prepare(
        `UPDATE messages SET text = ?, edited_at = ?
         WHERE chat_id = ? AND message_id = ? AND action = 'dialog'`,
      )
      .run(text, at, chatId, messageId);
  }

  /**
   * A person edited a message the store kept (#214): its new text, marked
   * edited, so history shows the current version. Returns the text it had,
   * or undefined when the store has no such received message (past retention,
   * or never kept). The bot's own messages and dialogs' answers are not this.
   */
  recordReceivedEdit(
    chatId: number,
    messageId: number,
    text: string,
    by: string,
    at = Date.now(),
  ): string | undefined {
    const row = this.#db
      .prepare(
        `SELECT id, text FROM messages
         WHERE chat_id = ? AND message_id = ? AND action NOT IN ('sent', 'dialog')
           AND ephemeral_id IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, messageId) as { id: number; text: string | null } | undefined;
    if (row === undefined) {
      return undefined;
    }
    // The earlier text stays in the edit history, as for the bot's own messages.
    this.#db
      .prepare(
        "INSERT INTO message_edits (message_row, at, by, old_text, new_text) VALUES (?, ?, ?, ?, ?)",
      )
      .run(row.id, at, by, row.text, text);
    this.#db
      .prepare("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?")
      .run(text, at, row.id);
    return row.text ?? "";
  }

  /** The status message's new text after an edit (no edit history: it changes often). */
  updateStatusText(row: number, text: string, at = Date.now()): void {
    this.#db.prepare("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?").run(text, at, row);
  }

  /** A message the bot unpinned: no longer pinned as far as the store knows. */
  markUnpinned(chatId: number, messageId: number): void {
    this.#db
      .prepare(
        `UPDATE messages SET pinned_at = NULL, pinned_by = NULL, pinned_by_username = NULL,
           pin_source = NULL
         WHERE chat_id = ? AND message_id = ?`,
      )
      .run(chatId, messageId);
  }

  /**
   * A status message Telegram no longer lets the bot edit: an ordinary switchboard
   * message again, and no longer pinned as far as the store knows.
   */
  retireStatusMessage(row: number): void {
    this.#db
      .prepare(
        `UPDATE messages SET sent_by = 'switchboard', keep_until = NULL, keep_reason = NULL,
           pinned_at = NULL, pinned_by = NULL, pinned_by_username = NULL, pin_source = NULL
         WHERE id = ?`,
      )
      .run(row);
  }

  /**
   * Records the pinned intro of the owner's General topic (#225), kept past
   * the bot's retention so it can be edited when the front desk moves.
   */
  recordIntroMessage(
    chatId: number,
    messageId: number,
    text: string,
    threadId?: number,
    at = Date.now(),
  ): void {
    this.recordSent({ chatId, threadId, messageIds: [messageId], text, by: "intro" }, at);
    this.#db
      .prepare(
        `UPDATE messages SET keep_until = ?, keep_reason = 'intro'
         WHERE chat_id = ? AND message_id = ? AND sent_by = 'intro'`,
      )
      .run(KEEP_FOREVER, chatId, messageId);
  }

  /** The latest General intro recorded in a chat that isn't known to be deleted. */
  introMessage(chatId: number): { row: number; messageId: number; text: string } | undefined {
    const row = this.#db
      .prepare(
        `SELECT id, message_id, text FROM messages
         WHERE chat_id = ? AND sent_by = 'intro' AND deleted_at IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId) as { id: number; message_id: number; text: string | null } | undefined;
    return row === undefined
      ? undefined
      : { row: row.id, messageId: row.message_id, text: row.text ?? "" };
  }

  /**
   * Stores the buttons for a message about to be sent and returns Telegram's
   * keyboard for them: callback buttons carry `b:<id>`, never the label.
   * The ids are attached to the message once it is sent ({@link attachButtons}).
   * App buttons go out as `appButton` says for this chat; without it they are
   * refused (apps aren't set up).
   */
  createButtons(
    chatId: number,
    rows: ButtonRows,
    once: boolean,
    at = Date.now(),
    who: ButtonWho = "access",
    appButton?: (appId: string) => AppButtonTarget,
    starter?: number,
  ): { keyboard: InlineKeyboard; ids: number[] } {
    // Resolved before anything is stored, so a refused app leaves no rows behind.
    const targets = new Map<string, AppButtonTarget>();
    for (const button of rows.flat()) {
      if ("app" in button && !targets.has(button.app)) {
        if (appButton === undefined) {
          throw new Error("app buttons need Mini Apps, which aren't set up for this bot");
        }
        targets.set(button.app, appButton(button.app));
      }
    }
    const insert = this.#db.prepare(
      `INSERT INTO buttons (chat_id, position, kind, text, label, toast, private_reply, once,
                            who, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const ids: number[] = [];
    const keyboard = rows.map((row, r) =>
      row.map((button, c) => {
        const kind =
          "url" in button
            ? "url"
            : "copy" in button
              ? "copy"
              : "app" in button
                ? "app"
                : "callback";
        const label = isCallbackButton(button)
          ? (button.label ?? button.text)
          : "app" in button
            ? button.app
            : null;
        const toast = isCallbackButton(button) ? (button.toast ?? null) : null;
        const reply = isCallbackButton(button) ? (button.reply ?? null) : null;
        const buttonWho = isCallbackButton(button) ? (button.who ?? who) : "access";
        const result = insert.run(
          chatId,
          r * 100 + c,
          kind,
          button.text,
          label,
          toast,
          reply,
          once ? 1 : 0,
          buttonWho === "owner"
            ? "owner"
            : starter !== undefined && kind === "callback"
              ? `user:${starter}`
              : null,
          at,
        );
        const id = Number(result.lastInsertRowid);
        ids.push(id);
        // The icon and style go to Telegram only: a press never needs them.
        const look = buttonLookFields(button);
        if ("url" in button) {
          return { text: button.text, url: button.url, ...look };
        }
        if ("copy" in button) {
          return { text: button.text, copy_text: { text: button.copy }, ...look };
        }
        if ("app" in button) {
          const target = targets.get(button.app);
          if (target !== undefined && target !== "press") {
            return { text: button.text, ...target, ...look };
          }
        }
        return { text: button.text, callback_data: `b:${id}`, ...look };
      }),
    );
    return { keyboard: { inline_keyboard: keyboard }, ids };
  }

  /** Ties stored buttons to the message they went out under. */
  attachButtons(ids: readonly number[], messageId: number, ephemeral: boolean): void {
    const update = this.#db.prepare(
      "UPDATE buttons SET message_id = ?, ephemeral = ? WHERE id = ?",
    );
    for (const id of ids) {
      update.run(messageId, ephemeral ? 1 : 0, id);
    }
  }

  /** Forgets buttons whose message was never sent. */
  discardButtons(ids: readonly number[]): void {
    const remove = this.#db.prepare("DELETE FROM buttons WHERE id = ? AND message_id IS NULL");
    for (const id of ids) {
      remove.run(id);
    }
  }

  /**
   * The callback button a press's data names, if it is one of the bot's and
   * under the message the press came from (data from Telegram is checked,
   * never trusted).
   */
  pressedButton(
    data: string | undefined,
    chatId: number,
    messageId: number,
    ephemeral: boolean,
  ): StoredButton | undefined {
    const match = /^b:(\d{1,15})$/.exec(data ?? "");
    if (match === null) {
      return undefined;
    }
    const row = this.#db
      .prepare(
        `SELECT id, chat_id, message_id, ephemeral, kind, text, label, toast, private_reply, once,
                who, removed_at
         FROM buttons WHERE id = ? AND kind IN ('callback', 'app', 'approve')`,
      )
      .get(Number(match[1])) as
      | {
          id: number;
          chat_id: number;
          message_id: number | null;
          ephemeral: number;
          kind: string;
          text: string;
          label: string | null;
          toast: string | null;
          private_reply: string | null;
          once: number;
          who: string | null;
          removed_at: number | null;
        }
      | undefined;
    if (
      row === undefined ||
      row.chat_id !== chatId ||
      row.message_id !== messageId ||
      (row.ephemeral === 1) !== ephemeral
    ) {
      return undefined;
    }
    return {
      id: row.id,
      chatId: row.chat_id,
      messageId: row.message_id,
      ephemeral: row.ephemeral === 1,
      text: row.text,
      label: row.label ?? row.text,
      ...(row.toast !== null && { toast: row.toast }),
      ...(row.private_reply !== null && { privateReply: row.private_reply }),
      once: row.once === 1,
      ownerOnly: row.who === "owner",
      ...(row.who?.startsWith("user:") === true && { starter: Number(row.who.slice(5)) }),
      removed: row.removed_at !== null,
      ...(row.kind === "app" && row.label !== null && { app: row.label }),
      ...(row.kind === "approve" &&
        row.label !== null &&
        parseApproveLabel(row.label) !== undefined && {
          approve: parseApproveLabel(row.label) as ApproveTarget,
        }),
    };
  }

  /**
   * One of the bot's own messages in a chat, by its message id or (for an
   * ephemeral one) its ephemeral id; undefined when the bot did not send it.
   */
  ownMessage(
    chatId: number,
    ref: { messageId: number } | { ephemeralId: number },
  ): OwnMessage | undefined {
    const row = (
      "messageId" in ref
        ? this.#db
            .prepare(
              `SELECT id, chat_id, message_id, ephemeral_id, receiver_id, thread_id, text, sent_at,
                      deleted_at
               FROM messages WHERE chat_id = ? AND action = 'sent' AND message_id = ?
               ORDER BY id DESC LIMIT 1`,
            )
            .get(chatId, ref.messageId)
        : this.#db
            .prepare(
              `SELECT id, chat_id, message_id, ephemeral_id, receiver_id, thread_id, text, sent_at,
                      deleted_at
               FROM messages WHERE chat_id = ? AND action = 'sent' AND ephemeral_id = ?
               ORDER BY id DESC LIMIT 1`,
            )
            .get(chatId, ref.ephemeralId)
    ) as
      | {
          id: number;
          chat_id: number;
          message_id: number;
          ephemeral_id: number | null;
          receiver_id: number | null;
          thread_id: number | null;
          text: string | null;
          sent_at: number;
          deleted_at: number | null;
        }
      | undefined;
    if (row === undefined || ("messageId" in ref && ref.messageId === 0)) {
      return undefined;
    }
    return {
      row: row.id,
      chatId: row.chat_id,
      messageId: row.message_id,
      ...(row.ephemeral_id !== null && { ephemeralId: row.ephemeral_id }),
      ...(row.receiver_id !== null && { receiverId: row.receiver_id }),
      ...(row.thread_id !== null && { threadId: row.thread_id }),
      text: row.text ?? "",
      at: row.sent_at,
      deleted: row.deleted_at !== null,
    };
  }

  /** Records an edit of one of the bot's messages, keeping the earlier text. */
  recordEdit(message: OwnMessage, newText: string | undefined, by: string, at = Date.now()): void {
    this.#db
      .prepare(
        "INSERT INTO message_edits (message_row, at, by, old_text, new_text) VALUES (?, ?, ?, ?, ?)",
      )
      .run(message.row, at, by, message.text, newText ?? null);
    if (newText !== undefined) {
      this.#db
        .prepare("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?")
        .run(newText, at, message.row);
    } else {
      this.#db.prepare("UPDATE messages SET edited_at = ? WHERE id = ?").run(at, message.row);
    }
  }

  /** The earlier texts of one of the bot's messages, oldest first. */
  editsOf(row: number): { at: number; by: string; oldText?: string; newText?: string }[] {
    const rows = this.#db
      .prepare(
        "SELECT at, by, old_text, new_text FROM message_edits WHERE message_row = ? ORDER BY id",
      )
      .all(row) as {
      at: number;
      by: string;
      old_text: string | null;
      new_text: string | null;
    }[];
    return rows.map((r) => ({
      at: r.at,
      by: r.by,
      ...(r.old_text !== null && { oldText: r.old_text }),
      ...(r.new_text !== null && { newText: r.new_text }),
    }));
  }

  /** Marks some of the bot's messages deleted; the store keeps their text. */
  markDeleted(rows: readonly number[], at = Date.now()): void {
    const update = this.#db.prepare(
      "UPDATE messages SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
    );
    for (const row of rows) {
      update.run(at, row);
    }
  }

  /**
   * Who sent stored messages of a chat, by message id: people's and other bots' messages, not
   * the bot's own (a spam flag's action touches only the sender's: src/switchboard/moderation.ts).
   * An id the store doesn't hold is absent.
   */
  sendersOf(chatId: number, messageIds: readonly number[]): Map<number, number | undefined> {
    const read = this.#db.prepare(
      `SELECT sender_id FROM messages
       WHERE chat_id = ? AND message_id = ? AND action != 'sent' AND ephemeral_id IS NULL
       ORDER BY id DESC LIMIT 1`,
    );
    const senders = new Map<number, number | undefined>();
    for (const messageId of messageIds) {
      const row = read.get(chatId, messageId) as { sender_id: number | null } | undefined;
      if (row !== undefined) {
        senders.set(messageId, row.sender_id ?? undefined);
      }
    }
    return senders;
  }

  /** Marks people's messages of a chat deleted (a spam flag deleted them); the store keeps them. */
  markDeletedIn(chatId: number, messageIds: readonly number[], at = Date.now()): void {
    const update = this.#db.prepare(
      `UPDATE messages SET deleted_at = ?
       WHERE chat_id = ? AND message_id = ? AND action != 'sent' AND deleted_at IS NULL`,
    );
    for (const messageId of messageIds) {
      update.run(at, chatId, messageId);
    }
  }

  /**
   * Blanks the text of a person's message and marks it deleted: it held a
   * secret (a plugin option's value the runner took, `runner-redact`), and no
   * history may show it. Only a message `senderId` sent in that chat and
   * thread (none: outside any topic); false when there is none.
   */
  eraseText(
    chatId: number,
    messageId: number,
    senderId: number,
    threadId: number | undefined,
    at = Date.now(),
  ): boolean {
    const result = this.#db
      .prepare(
        `UPDATE messages SET text = NULL, deleted_at = COALESCE(deleted_at, ?)
         WHERE chat_id = ? AND message_id = ? AND sender_id = ? AND thread_id IS ? AND action != 'sent'`,
      )
      .run(at, chatId, messageId, senderId, threadId ?? null);
    return Number(result.changes) > 0;
  }

  /** Records a press of a callback button. */
  recordPress(
    button: StoredButton,
    user: { id: number; name?: string | undefined; username?: string | undefined },
    allowed: boolean,
    at = Date.now(),
    refused?: "owner-only",
  ): void {
    this.#db
      .prepare(
        `INSERT INTO button_presses (button_id, chat_id, message_id, user_id, user_name, username, allowed, refused, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        button.id,
        button.chatId,
        button.messageId ?? 0,
        user.id,
        user.name ?? null,
        user.username ?? null,
        allowed ? 1 : 0,
        refused ?? null,
        at,
      );
  }

  /** Marks the buttons under a message as taken off it. */
  markButtonsRemoved(chatId: number, messageId: number, ephemeral: boolean, at = Date.now()): void {
    this.#db
      .prepare(
        "UPDATE buttons SET removed_at = ? WHERE chat_id = ? AND message_id = ? AND ephemeral = ? AND removed_at IS NULL",
      )
      .run(at, chatId, messageId, ephemeral ? 1 : 0);
  }

  /**
   * Whose a code command's buttons under a message (not an ephemeral one) are:
   * the person of the run that sent them, from the newest callback button of
   * `command` with one recorded, whether or not it is still there. Only a
   * command's run records that person (docs/commands.md#timers); undefined
   * when no run of `command` sent buttons under the message.
   */
  codeButtonsStarter(chatId: number, messageId: number, command: string): number | undefined {
    const rows = this.#db
      .prepare(
        `SELECT label, who FROM buttons
         WHERE chat_id = ? AND message_id = ? AND ephemeral = 0 AND kind = 'callback'
           AND who LIKE 'user:%'
         ORDER BY id DESC`,
      )
      .all(chatId, messageId) as { label: string | null; who: string }[];
    const own = rows.find(
      (row) => row.label !== null && parseCodeButtonLabel(row.label)?.command === command,
    );
    return own === undefined ? undefined : Number(own.who.slice(5));
  }

  /** The buttons under a message, in order (texts), and whether they were removed. */
  buttonsOn(
    chatId: number,
    messageId: number,
    ephemeral: boolean,
  ): { texts: string[]; removed: boolean } | undefined {
    const rows = this.#db
      .prepare(
        `SELECT text, removed_at FROM buttons
         WHERE chat_id = ? AND message_id = ? AND ephemeral = ? ORDER BY position`,
      )
      .all(chatId, messageId, ephemeral ? 1 : 0) as { text: string; removed_at: number | null }[];
    if (rows.length === 0) {
      return undefined;
    }
    return {
      texts: rows.map((row) => row.text),
      removed: rows.some((row) => row.removed_at !== null),
    };
  }

  /** Presses of the buttons under a message, oldest first. */
  buttonPresses(chatId: number, messageId: number): ButtonPress[] {
    const rows = this.#db
      .prepare(
        `SELECT b.text, b.label, p.user_id, p.user_name, p.username, p.allowed, p.refused, p.at
         FROM button_presses p JOIN buttons b ON b.id = p.button_id
         WHERE p.chat_id = ? AND p.message_id = ? ORDER BY p.id`,
      )
      .all(chatId, messageId) as {
      text: string;
      label: string | null;
      user_id: number;
      user_name: string | null;
      username: string | null;
      allowed: number;
      refused: string | null;
      at: number;
    }[];
    return rows.map((row) => ({
      text: row.text,
      label: row.label ?? row.text,
      user: {
        id: row.user_id,
        ...(row.user_name !== null && { name: row.user_name }),
        ...(row.username !== null && { username: row.username }),
      },
      allowed: row.allowed === 1,
      ...(row.refused === "owner-only" && { refused: "owner-only" as const }),
      at: row.at,
    }));
  }

  /**
   * Records the bot's own reaction on a message (`undefined` when cleared);
   * `auto` marks one teleclaude set by itself, as opposed to a session's.
   */
  setBotReaction(
    chatId: number,
    messageId: number,
    emoji: string | undefined,
    auto: boolean,
  ): void {
    this.#db
      .prepare(
        `UPDATE messages SET bot_reaction = ?, bot_reaction_auto = ?
         WHERE id = (SELECT max(id) FROM messages WHERE chat_id = ? AND message_id = ?)`,
      )
      .run(emoji ?? null, auto ? 1 : 0, chatId, messageId);
  }

  /** Instructions in a chat still carrying the reaction teleclaude set by itself (not a session's). */
  autoReacted(chatId: number, emoji: string): number[] {
    const rows = this.#db
      .prepare(
        `SELECT message_id FROM messages WHERE chat_id = ? AND action = 'forward'
         AND bot_reaction = ? AND bot_reaction_auto = 1`,
      )
      .all(chatId, emoji) as { message_id: number }[];
    return rows.map((row) => row.message_id);
  }

  /** Whether the bot sent this message (it is in the store as sent). */
  sentByBot(chatId: number, messageId: number): boolean {
    return (
      this.#db
        .prepare("SELECT 1 FROM messages WHERE chat_id = ? AND message_id = ? AND action = 'sent'")
        .get(chatId, messageId) !== undefined
    );
  }

  /** Records a change of someone's reaction. */
  recordReaction(change: ReactionChange): void {
    this.#db
      .prepare(
        `INSERT INTO reactions (chat_id, message_id, user_id, user_name, username, actor, old, new, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        change.chatId,
        change.messageId,
        change.user?.id ?? null,
        change.user?.name ?? null,
        change.user?.username ?? null,
        change.actor ?? null,
        JSON.stringify(change.old),
        JSON.stringify(change.new),
        change.at,
      );
  }

  /** Records the anonymous reaction totals Telegram reports for a message. */
  recordReactionCounts(
    chatId: number,
    messageId: number,
    counts: { reaction: string; count: number }[],
    at = Date.now(),
  ): void {
    this.#db
      .prepare(
        `INSERT INTO reaction_counts (chat_id, message_id, counts, at) VALUES (?, ?, ?, ?)
         ON CONFLICT (chat_id, message_id) DO UPDATE SET counts = excluded.counts, at = excluded.at`,
      )
      .run(chatId, messageId, JSON.stringify(counts), at);
  }

  /**
   * Current reactions on messages of a chat: each person's latest change,
   * merged with anonymous totals (the larger count wins).
   */
  reactionsOn(chatId: number, messageIds: readonly number[]): Map<number, ReactionSummary[]> {
    const result = new Map<number, ReactionSummary[]>();
    if (messageIds.length === 0) {
      return result;
    }
    const marks = messageIds.map(() => "?").join(", ");
    const latest = this.#db
      .prepare(
        `SELECT r.message_id, r.user_id, r.user_name, r.username, r.actor, r.new FROM reactions r
         WHERE r.chat_id = ? AND r.message_id IN (${marks})
           AND r.id = (SELECT max(id) FROM reactions q
                       WHERE q.chat_id = r.chat_id AND q.message_id = r.message_id
                         AND coalesce(q.user_id, -1) = coalesce(r.user_id, -1)
                         AND coalesce(q.actor, '') = coalesce(r.actor, ''))`,
      )
      .all(chatId, ...messageIds) as {
      message_id: number;
      user_id: number | null;
      user_name: string | null;
      username: string | null;
      actor: string | null;
      new: string;
    }[];
    const tallies = new Map<number, Map<string, { count: number; by: string[] }>>();
    const tally = (messageId: number) => {
      let map = tallies.get(messageId);
      if (map === undefined) {
        map = new Map();
        tallies.set(messageId, map);
      }
      return map;
    };
    for (const row of latest) {
      const who =
        row.user_name ?? (row.username !== null ? `@${row.username}` : (row.actor ?? "someone"));
      for (const reaction of JSON.parse(row.new) as string[]) {
        const entry = tally(row.message_id).get(reaction) ?? { count: 0, by: [] };
        entry.count++;
        entry.by.push(who);
        tally(row.message_id).set(reaction, entry);
      }
    }
    const counts = this.#db
      .prepare(
        `SELECT message_id, counts FROM reaction_counts WHERE chat_id = ? AND message_id IN (${marks})`,
      )
      .all(chatId, ...messageIds) as { message_id: number; counts: string }[];
    for (const row of counts) {
      for (const { reaction, count } of JSON.parse(row.counts) as {
        reaction: string;
        count: number;
      }[]) {
        const entry = tally(row.message_id).get(reaction) ?? { count: 0, by: [] };
        entry.count = Math.max(entry.count, count);
        tally(row.message_id).set(reaction, entry);
      }
    }
    for (const [messageId, map] of tallies) {
      result.set(
        messageId,
        [...map]
          .filter(([, entry]) => entry.count > 0)
          .map(([reaction, entry]) => ({
            reaction,
            count: entry.count,
            ...(entry.by.length > 0 && { by: entry.by }),
          })),
      );
    }
    return result;
  }

  /** Subscribes to reactions on a message, or (no message id) on every message of a chat. */
  subscribeReactions(chatId: number, messageId?: number, at = Date.now()): void {
    this.#db
      .prepare(
        `INSERT INTO reaction_subscriptions (chat_id, message_id, created_at) VALUES (?, ?, ?)
         ON CONFLICT DO NOTHING`,
      )
      .run(chatId, messageId ?? 0, at);
  }

  /** Ends a subscription; without a message id, every subscription in the chat. Returns how many. */
  unsubscribeReactions(chatId: number, messageId?: number): number {
    const result =
      messageId === undefined
        ? this.#db.prepare("DELETE FROM reaction_subscriptions WHERE chat_id = ?").run(chatId)
        : this.#db
            .prepare("DELETE FROM reaction_subscriptions WHERE chat_id = ? AND message_id = ?")
            .run(chatId, messageId);
    return Number(result.changes);
  }

  /** Whether reactions on a message are subscribed to (the message itself, or its whole chat). */
  reactionsSubscribed(chatId: number, messageId: number): boolean {
    return (
      this.#db
        .prepare(
          "SELECT 1 FROM reaction_subscriptions WHERE chat_id = ? AND message_id IN (?, 0) LIMIT 1",
        )
        .get(chatId, messageId) !== undefined
    );
  }

  /** Unread forwarded messages in a chat (and thread, if given). */
  unreadCount(chatId: number, threadId?: number): number {
    const { scope, params } = scopeOf(chatId, threadId);
    const row = this.#db
      .prepare(`SELECT count(*) AS n FROM messages WHERE ${scope} AND ${UNREAD}`)
      .get(...params) as { n: number };
    return row.n;
  }

  /** Marks forwarded messages of a chat read; returns the ids that were unread. */
  markRead(chatId: number, messageIds: readonly number[], at = Date.now()): number[] {
    if (messageIds.length === 0) {
      return [];
    }
    const marks = messageIds.map(() => "?").join(", ");
    const rows = this.#db
      .prepare(
        `UPDATE messages SET read_at = ? WHERE chat_id = ? AND ${UNREAD}
         AND message_id IN (${marks}) RETURNING message_id`,
      )
      .all(at, chatId, ...messageIds) as { message_id: number }[];
    return rows.map((row) => row.message_id);
  }

  /**
   * When a chat (and thread) last received a message, and when its latest
   * delivered message (instruction) arrived; ms since epoch.
   */
  activity(chatId: number, threadId?: number): { lastAt?: number; instructionAt?: number } {
    const { scope, params } = scopeOf(chatId, threadId);
    const row = this.#db
      .prepare(
        `SELECT max(received_at) AS last,
                max(CASE WHEN action = 'forward' THEN received_at END) AS instruction
         FROM messages WHERE ${scope} AND action <> 'sent'`,
      )
      .get(...params) as { last: number | null; instruction: number | null };
    return {
      ...(row.last !== null && { lastAt: row.last }),
      ...(row.instruction !== null && { instructionAt: row.instruction }),
    };
  }

  /** How many stored messages a history query matches, and how many of them are unread. */
  historyCount(query: Omit<HistoryQuery, "limit">): { total: number; unread: number } {
    const { where, params } = this.#historyWhere(query);
    const row = this.#db
      .prepare(
        `SELECT count(*) AS total, coalesce(sum(CASE WHEN ${UNREAD} THEN 1 ELSE 0 END), 0) AS unread
         FROM messages WHERE ${where}`,
      )
      .get(...params) as { total: number; unread: number };
    return { total: row.total, unread: row.unread };
  }

  /**
   * Stored messages of one chat (and thread, if given), oldest first; at most
   * `limit`, the latest ones when more match. The default range is everything
   * since the instruction before the latest one: the latest delivered message,
   * whatever came between it and the one delivered before it, and whatever
   * came after it (the forwards sent with it among them: Telegram sends a
   * comment before the messages it forwards). With `unread`, only unread
   * forwarded messages.
   */
  history(query: HistoryQuery): HistoryPage {
    const { where, params } = this.#historyWhere(query);
    const range = query.range;
    const limit = Math.min(range.kind === "last" ? range.count : query.limit, query.limit);
    const rows = this.#db
      .prepare(
        `SELECT message_id, sent_at, thread_id, sender_id, sender_username, sender_name, text,
                action, reason, forward_from, reply_to, reply_to_option, read_at, sent_by,
                bot_reaction, chat_id, ephemeral_id, receiver_id, edited_at, deleted_at,
                keep_until, pinned_at, pinned_by, pinned_by_username, screen, screen_score,
                screen_model, screen_label,
                ${MEDIA_COLUMNS}
         FROM messages LEFT JOIN media ON media.message_row = messages.id
         WHERE ${where} ORDER BY id DESC LIMIT ?`,
      )
      .all(...params, limit + 1) as unknown as HistoryRow[];
    const truncated = rows.length > limit;
    // Shown in the order they were sent (a backlog arrives late); a stable
    // sort keeps arrival order for messages sent in the same second.
    const messages = rows
      .slice(0, limit)
      .reverse()
      .map(toHistoryMessage)
      .sort((a, b) => a.at - b.at)
      .map((message) => {
        const topic = this.topicName(query.chatId, message.threadId);
        return topic === undefined ? message : { ...message, topic };
      });
    // Ephemeral messages (id 0) take no reactions.
    const reactions = this.reactionsOn(
      query.chatId,
      messages.filter((message) => message.ephemeral === undefined).map((message) => message.id),
    );
    const describe = (text: string): string =>
      describeReaction(text, (id) => this.customEmoji([id]).get(id));
    for (const message of messages) {
      const summary = message.ephemeral === undefined ? reactions.get(message.id) : undefined;
      if (summary !== undefined && summary.length > 0) {
        message.reactions = summary.map((entry) => ({
          ...entry,
          reaction: describe(entry.reaction),
        }));
      }
      if (message.botReaction !== undefined) {
        message.botReaction = describe(message.botReaction);
      }
      if (message.fromBot !== undefined) {
        const ephemeral = message.ephemeral !== undefined;
        const id = message.ephemeral?.id ?? message.id;
        const buttons = this.buttonsOn(query.chatId, id, ephemeral);
        if (buttons !== undefined) {
          message.buttons = buttons.texts;
          if (buttons.removed) {
            message.buttonsRemoved = true;
          }
          const presses = this.buttonPresses(query.chatId, id);
          if (presses.length > 0) {
            message.presses = presses;
          }
        }
      }
      if (message.replyToOption !== undefined && message.replyTo !== undefined) {
        message.replyToOption = this.optionReply(
          query.chatId,
          message.replyTo,
          message.replyToOption.persistentId,
        );
      }
    }
    return { messages, truncated };
  }

  /**
   * Stored messages for an extension reading the bot's history
   * (`sdk.history.messages`): conversation by conversation (a chat, then its
   * thread, none first), each in time order, after a cursor. Only messages
   * people and the bot wrote with text (and, with `notes`, voice and video
   * notes without one): not ephemeral, deleted, refused or channel posts, nor
   * the switchboard's status and intro messages. Strangers are left to the
   * caller (it knows who has access).
   */
  storedMessages(query: StoredMessagesQuery): StoredRow[] {
    const where = [
      "m.ephemeral_id IS NULL",
      "m.deleted_at IS NULL",
      "m.chat_type <> 'channel'",
      query.notes === true
        ? "((m.text IS NOT NULL AND trim(m.text) <> '') OR md.kind IN ('voice', 'video_note'))"
        : "m.text IS NOT NULL AND trim(m.text) <> ''",
      "m.action <> 'refuse'",
      "NOT (m.action = 'ignore' AND m.reason = 'not-allowed')",
      "(m.action <> 'sent' OR m.sent_by IS NULL OR m.sent_by NOT IN ('status', 'intro'))",
    ];
    const params: (number | string)[] = [];
    if (query.since !== undefined) {
      where.push("m.sent_at >= ?");
      params.push(query.since);
    }
    if (query.until !== undefined) {
      where.push("m.sent_at <= ?");
      params.push(query.until);
    }
    if (query.chats !== undefined) {
      if (query.chats.length === 0) {
        return [];
      }
      where.push(`m.chat_id IN (${query.chats.map(() => "?").join(", ")})`);
      params.push(...query.chats);
    }
    if (query.excludeChats !== undefined && query.excludeChats.length > 0) {
      where.push(`m.chat_id NOT IN (${query.excludeChats.map(() => "?").join(", ")})`);
      params.push(...query.excludeChats);
    }
    if (query.after !== undefined) {
      where.push("(m.chat_id, coalesce(m.thread_id, 0), m.sent_at, m.id) > (?, ?, ?, ?)");
      params.push(query.after.chatId, query.after.threadId, query.after.at, query.after.seq);
    }
    const rows = this.#db
      .prepare(
        `SELECT m.id, m.chat_id, m.chat_type, m.thread_id, m.message_id, m.sent_at, m.sender_id,
                m.sender_name, m.text, m.action, m.forward_from, m.reply_to, m.sent_by,
                m.sent_by_identity, m.sent_by_name, m.sender_bot,
                coalesce(md.kind, 'text') AS kind, md.duration, md.transcript,
                md.transcript_status, m.screen, m.screen_score, m.screen_model, m.screen_label,
                coalesce(m.chat_username,
                  (SELECT u.chat_username FROM messages u
                     WHERE u.chat_id = m.chat_id AND u.chat_username IS NOT NULL LIMIT 1),
                  (SELECT u.sender_username FROM messages u
                     WHERE u.chat_id = m.chat_id AND u.sender_id = m.chat_id
                       AND u.sender_username IS NOT NULL LIMIT 1)) AS chat_username
         FROM messages m LEFT JOIN media md ON md.message_row = m.id WHERE ${where.join(" AND ")}
         ORDER BY m.chat_id, coalesce(m.thread_id, 0), m.sent_at, m.id LIMIT ?`,
      )
      .all(...params, Math.max(1, Math.min(query.limit, 1000))) as {
      id: number;
      chat_id: number;
      chat_type: string;
      thread_id: number | null;
      message_id: number;
      sent_at: number;
      sender_id: number | null;
      sender_name: string | null;
      text: string | null;
      action: string;
      forward_from: string | null;
      reply_to: number | null;
      sent_by: string | null;
      sent_by_identity: string | null;
      sent_by_name: string | null;
      sender_bot: number | null;
      kind: string;
      duration: number | null;
      transcript: string | null;
      transcript_status: string | null;
      chat_username: string | null;
      screen: string | null;
      screen_score: number | null;
      screen_model: string | null;
      screen_label: string | null;
    }[];
    return rows.map((row) => ({
      seq: row.id,
      chatId: row.chat_id,
      ...(row.action !== "sent" && { chatType: row.chat_type }),
      ...(row.thread_id !== null && { threadId: row.thread_id }),
      messageId: row.message_id,
      at: row.sent_at,
      ...(row.sender_id !== null && { senderId: row.sender_id }),
      ...(row.sender_name !== null && { senderName: row.sender_name }),
      text: row.text ?? "",
      action: row.action,
      ...(row.forward_from !== null && { forwarded: true }),
      ...(row.reply_to !== null && { replyTo: row.reply_to }),
      ...(row.sent_by !== null && { sentBy: row.sent_by }),
      ...(row.sent_by_identity !== null && {
        session: {
          identity: row.sent_by_identity,
          ...(row.sent_by_name !== null && { name: row.sent_by_name }),
        },
      }),
      ...(row.sender_bot === 1 && { senderBot: true }),
      ...(row.chat_username !== null && { chatUsername: row.chat_username }),
      ...screenOf(row),
      kind: row.kind,
      ...((row.kind === "voice" || row.kind === "video_note") && {
        note: {
          kind: row.kind,
          ...(row.duration !== null && { duration: row.duration }),
          ...(row.transcript_status === "ok" && {
            transcript: { ok: true, text: row.transcript ?? "" },
          }),
          ...(row.transcript_status === "failed" && {
            transcript: { ok: false, error: row.transcript ?? "unknown error" },
          }),
        },
      }),
    }));
  }

  /** Who sent a stored message (none for the bot's own, or when the store doesn't have it). */
  senderOf(chatId: number, messageId: number): number | undefined {
    const row = this.#db
      .prepare(
        `SELECT sender_id FROM messages WHERE chat_id = ? AND message_id = ? AND action <> 'sent'
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, messageId) as { sender_id: number | null } | undefined;
    return row?.sender_id ?? undefined;
  }

  /**
   * Whether a stored message was sent by a bot, as its update said (`from.is_bot`), or by a
   * peer bot (rows stored before that was kept). False when the store doesn't have it.
   */
  senderIsBot(chatId: number, messageId: number): boolean {
    const row = this.#db
      .prepare(
        `SELECT sender_bot, sender_id IN (SELECT bot_id FROM peers) AS peer FROM messages
         WHERE chat_id = ? AND message_id = ? AND action <> 'sent'
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, messageId) as { sender_bot: number | null; peer: number | null } | undefined;
    return row !== undefined && (row.sender_bot === 1 || row.peer === 1);
  }

  /**
   * What a reply to a poll option refers to: the poll sent as message
   * `pollMessageId` in the chat, and its option with that persistent id.
   * Only the persistent id when the bot does not know the poll or option.
   */
  optionReply(chatId: number, pollMessageId: number, persistentId: string): ReplyToOption {
    const poll = this.polls.byMessage(chatId, pollMessageId);
    const option = poll?.options.find((candidate) => candidate.persistentId === persistentId);
    if (poll === undefined || option === undefined) {
      return { persistentId };
    }
    return {
      persistentId,
      pollId: poll.id,
      index: option.index,
      text: option.text,
      question: poll.question,
    };
  }

  /** Messages replying to options of the poll sent as `pollMessageId`, oldest first. */
  optionReplies(
    chatId: number,
    pollMessageId: number,
  ): {
    persistentId: string;
    messageId: number;
    from: { id: number; name?: string; username?: string };
    at: number;
    text: string;
  }[] {
    const rows = this.#db
      .prepare(
        `SELECT reply_to_option, message_id, sender_id, sender_name, sender_username, sent_at, text
         FROM messages
         WHERE chat_id = ? AND reply_to = ? AND reply_to_option IS NOT NULL AND action != 'sent'
         ORDER BY id`,
      )
      .all(chatId, pollMessageId) as {
      reply_to_option: string;
      message_id: number;
      sender_id: number | null;
      sender_name: string | null;
      sender_username: string | null;
      sent_at: number;
      text: string | null;
    }[];
    return rows.map((row) => ({
      persistentId: row.reply_to_option,
      messageId: row.message_id,
      from: {
        id: row.sender_id ?? 0,
        ...(row.sender_name !== null && { name: row.sender_name }),
        ...(row.sender_username !== null && { username: row.sender_username }),
      },
      at: row.sent_at,
      text: row.text ?? "",
    }));
  }

  /** What Telegram said these custom emoji are, for the ids looked up before. */
  customEmoji(ids: readonly string[]): Map<string, CustomEmojiInfo> {
    const result = new Map<string, CustomEmojiInfo>();
    if (ids.length === 0) {
      return result;
    }
    const marks = ids.map(() => "?").join(", ");
    const rows = this.#db
      .prepare(`SELECT id, emoji, set_name, format FROM custom_emoji WHERE id IN (${marks})`)
      .all(...ids) as {
      id: string;
      emoji: string | null;
      set_name: string | null;
      format: string;
    }[];
    for (const row of rows) {
      result.set(row.id, {
        id: row.id,
        ...(row.emoji !== null && { emoji: row.emoji }),
        ...(row.set_name !== null && { setName: row.set_name }),
        format: row.format as CustomEmojiInfo["format"],
      });
    }
    return result;
  }

  /** Keeps Telegram's description of custom emoji (replacing an older one). */
  saveCustomEmoji(entries: readonly CustomEmojiInfo[], at = Date.now()): void {
    const insert = this.#db.prepare(
      `INSERT INTO custom_emoji (id, emoji, set_name, format, looked_up_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET emoji = excluded.emoji, set_name = excluded.set_name,
         format = excluded.format, looked_up_at = excluded.looked_up_at`,
    );
    for (const entry of entries) {
      insert.run(entry.id, entry.emoji ?? null, entry.setName ?? null, entry.format, at);
    }
  }

  /** A stored reaction text for display, custom emoji described where known. */
  describeReaction(text: string): string {
    return describeReaction(text, (id) => this.customEmoji([id]).get(id));
  }

  #historyWhere(query: Omit<HistoryQuery, "limit">): {
    where: string;
    params: (number | string)[];
  } {
    const { scope, params: scopeParams } = scopeOf(query.chatId, query.threadId);
    const params: (number | string)[] = [...scopeParams];
    const where = [scope];
    const range = query.range;
    const delivered = (count: number) =>
      this.#db
        .prepare(
          `SELECT id FROM messages WHERE ${scope} AND action = 'forward' ORDER BY id DESC LIMIT ?`,
        )
        .all(...scopeParams, count) as { id: number }[];
    switch (range.kind) {
      case "since-instruction": {
        const latest = delivered(2);
        if (latest.length > 0) {
          where.push("id > ?");
          params.push(latest[1]?.id ?? 0);
        }
        break;
      }
      case "after-instruction": {
        where.push("id > ?");
        params.push(delivered(1)[0]?.id ?? 0);
        break;
      }
      case "list":
        where.push(`message_id IN (${range.ids.map(() => "?").join(", ")})`);
        params.push(...range.ids);
        break;
      case "last":
        break;
      case "ids":
        if (range.from !== undefined) {
          where.push("message_id >= ?");
          params.push(range.from);
        }
        if (range.to !== undefined) {
          where.push("message_id <= ?");
          params.push(range.to);
        }
        break;
      case "time":
        where.push("sent_at >= ?");
        params.push(range.from);
        if (range.to !== undefined) {
          where.push("sent_at <= ?");
          params.push(range.to);
        }
        break;
    }
    if (query.unread === true) {
      where.push(UNREAD);
    }
    if (query.kept === true) {
      where.push("keep_until IS NOT NULL");
    }
    if (query.pinned === true) {
      where.push("pinned_at IS NOT NULL");
    }
    if (query.tag !== undefined) {
      // Stored as " a b ": instr finds one whole tag, with no LIKE wildcards to escape.
      where.push("instr(tags, ?) > 0");
      params.push(` ${query.tag} `);
    }
    return { where: where.join(" AND "), params };
  }

  /** Groups the bot has stored messages from, most recently active first, with their latest title. */
  knownGroups(): { id: number; type: string; title?: string }[] {
    const rows = this.#db
      .prepare(
        `SELECT chat_id, chat_type, chat_title, MAX(received_at) AS last FROM messages
         WHERE chat_type IN ('group', 'supergroup') GROUP BY chat_id ORDER BY last DESC`,
      )
      .all() as { chat_id: number; chat_type: string; chat_title: string | null }[];
    return rows.map((row) => ({
      id: row.chat_id,
      type: row.chat_type,
      ...(row.chat_title !== null && { title: row.chat_title }),
    }));
  }

  /**
   * Who the bot knows, from its stored messages and grants: users it received
   * messages from (or granted access), and groups it received messages in,
   * most recently active first; at most `limit` of each. No message text.
   */
  contacts(ownerId: number, kind: ContactsKind, limit: number): ContactsResult {
    let truncated = false;
    let users: UserContact[] = [];
    let groups: GroupContact[] = [];
    if (kind !== "groups") {
      const rows = this.#db
        .prepare(
          `SELECT m.sender_id AS id,
                  (SELECT sender_name FROM messages n
                   WHERE n.sender_id = m.sender_id AND sender_name IS NOT NULL
                   ORDER BY n.id DESC LIMIT 1) AS name,
                  (SELECT sender_username FROM messages n
                   WHERE n.sender_id = m.sender_id AND sender_username IS NOT NULL
                   ORDER BY n.id DESC LIMIT 1) AS username,
                  sum(m.chat_type = 'private') AS private_messages,
                  max(CASE WHEN m.chat_type = 'private' THEN m.sent_at END) AS private_last,
                  sum(m.chat_type IN ('group', 'supergroup')) AS group_messages,
                  max(CASE WHEN m.chat_type IN ('group', 'supergroup') THEN m.sent_at END) AS group_last,
                  max(m.sent_at) AS last
           FROM messages m WHERE m.sender_id IS NOT NULL
           GROUP BY m.sender_id ORDER BY last DESC`,
        )
        .all() as {
        id: number;
        name: string | null;
        username: string | null;
        private_messages: number;
        private_last: number | null;
        group_messages: number;
        group_last: number | null;
      }[];
      const grants = new Map(this.grants().map((grant) => [grant.userId, grant]));
      const peers = new Map(this.peers().map((peer) => [peer.botId, peer]));
      const seen = new Set<number>();
      users = rows.map((row) => {
        seen.add(row.id);
        const grant = grants.get(row.id);
        const name = row.name ?? grant?.name;
        const username = row.username ?? grant?.username;
        return {
          id: row.id,
          ...(name !== undefined && { name }),
          ...(username !== undefined && { username }),
          ...(row.id === ownerId && { owner: true as const }),
          access: { dm: grant?.dm ?? false, group: grant?.group ?? false },
          ...(peers.has(row.id) && { peer: true as const }),
          privateMessages: row.private_messages,
          ...(row.private_last !== null && { privateLastAt: row.private_last }),
          groupMessages: row.group_messages,
          ...(row.group_last !== null && { groupLastAt: row.group_last }),
        };
      });
      // Users granted access who have not written (yet, or within retention).
      for (const grant of grants.values()) {
        if (!seen.has(grant.userId)) {
          users.push({
            id: grant.userId,
            ...(grant.name !== undefined && { name: grant.name }),
            ...(grant.username !== undefined && { username: grant.username }),
            ...(grant.userId === ownerId && { owner: true as const }),
            access: { dm: grant.dm, group: grant.group },
            privateMessages: 0,
            groupMessages: 0,
          });
        }
      }
      // Peer bots that have not written within retention.
      for (const peer of peers.values()) {
        if (!seen.has(peer.botId) && !grants.has(peer.botId)) {
          users.push({
            id: peer.botId,
            ...(peer.name !== undefined && { name: peer.name }),
            ...(peer.username !== undefined && { username: peer.username }),
            access: { dm: false, group: false },
            peer: true,
            privateMessages: 0,
            groupMessages: 0,
          });
        }
      }
      truncated ||= users.length > limit;
      users = users.slice(0, limit);
    }
    if (kind !== "users") {
      const rows = this.#db
        .prepare(
          `SELECT m.chat_id AS id, max(m.chat_type) AS type,
                  (SELECT chat_title FROM messages n
                   WHERE n.chat_id = m.chat_id AND chat_title IS NOT NULL
                   ORDER BY n.id DESC LIMIT 1) AS title,
                  count(*) AS messages, max(m.sent_at) AS last
           FROM messages m WHERE m.chat_type IN ('group', 'supergroup')
           GROUP BY m.chat_id ORDER BY last DESC LIMIT ?`,
        )
        .all(limit + 1) as {
        id: number;
        type: string;
        title: string | null;
        messages: number;
        last: number;
      }[];
      truncated ||= rows.length > limit;
      const memberships = new Map(this.admin.memberships().map((m) => [m.chatId, m]));
      groups = rows.slice(0, limit).map((row) => {
        const status = memberships.get(row.id)?.status;
        memberships.delete(row.id);
        return {
          id: row.id,
          type: row.type,
          ...(row.title !== null && { title: row.title }),
          messages: row.messages,
          lastAt: row.last,
          ...(status !== undefined && { botStatus: status }),
        };
      });
      // Groups the bot belongs to where nobody has written (yet, or within retention).
      for (const m of memberships.values()) {
        if (groups.length >= limit) {
          truncated = true;
          break;
        }
        groups.push({
          id: m.chatId,
          type: m.chatType,
          ...(m.title !== undefined && { title: m.title }),
          messages: 0,
          lastAt: m.updatedAt,
          botStatus: m.status,
        });
      }
    }
    return { users, groups, truncated };
  }

  /**
   * Deletes messages received before `before` (ms since epoch), except those
   * kept longer: a `keep_until` still in the future, or a pin younger than the
   * pin retention (`pinnedBefore`: pins from before it go too; undefined keeps
   * pins for ever). The longest applicable retention wins. A kept message's
   * related rows (media, edits, reactions, buttons and presses) stay with it.
   * Returns how many messages were deleted.
   */
  pruneBefore(
    before: number,
    options: { now?: number; pinnedBefore?: number | undefined } = {},
  ): number {
    const now = options.now ?? Date.now();
    const pinned =
      options.pinnedBefore === undefined
        ? "pinned_at IS NULL"
        : "(pinned_at IS NULL OR pinned_at < ?)";
    const params: number[] = [before, now];
    if (options.pinnedBefore !== undefined) {
      params.push(options.pinnedBefore);
    }
    const result = this.#db
      .prepare(
        `DELETE FROM messages WHERE received_at < ?
           AND (keep_until IS NULL OR keep_until <= ?) AND ${pinned}`,
      )
      .run(...params);
    this.#dropOrphans(before);
    this.polls.pruneClosedBefore(before);
    this.admin.pruneBefore(before);
    this.sessions.pruneMadeBefore(before);
    this.fanOuts.pruneBefore(before);
    this.sessionMessages.pruneBefore(before);
    this.inlineCards.pruneBefore(before);
    return Number(result.changes);
  }

  /** Related rows older than `before` whose message is gone (kept messages keep theirs). */
  #dropOrphans(before: number): void {
    const gone = (table: string) =>
      `NOT EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = ${table}.chat_id
         AND (m.message_id = ${table}.message_id OR m.ephemeral_id = ${table}.message_id))`;
    this.#db.exec("DELETE FROM media WHERE message_row NOT IN (SELECT id FROM messages)");
    this.#db.exec("DELETE FROM message_edits WHERE message_row NOT IN (SELECT id FROM messages)");
    this.#db.prepare(`DELETE FROM reactions WHERE at < ? AND ${gone("reactions")}`).run(before);
    this.#db
      .prepare(`DELETE FROM reaction_counts WHERE at < ? AND ${gone("reaction_counts")}`)
      .run(before);
    this.#db
      .prepare(`DELETE FROM button_presses WHERE at < ? AND ${gone("button_presses")}`)
      .run(before);
    this.#db
      .prepare(
        `DELETE FROM buttons WHERE created_at < ? AND (message_id IS NULL OR ${gone("buttons")})`,
      )
      .run(before);
  }

  /**
   * Sets how long the messages a query selects are kept: until `keepUntil`
   * (ms; KEEP_FOREVER for ever), or back to the bot's default (null). `reason`
   * says what set it (keep, reaction, tag:<name>). A reaction or tag only ever
   * extends a message's retention and never shortens one set by `keep`; an
   * explicit keep sets it as asked. Returns how many messages changed.
   */
  setKeep(query: KeepQuery, keepUntil: number | null, reason: string): number {
    const { where, params } = this.#historyWhere(query);
    const conditions = [where];
    if (query.ephemeralId !== undefined) {
      conditions.push("ephemeral_id = ?");
      params.push(query.ephemeralId);
    }
    // "last N" limits by count, which a WHERE clause alone can't say.
    const limit = query.range.kind === "last" ? query.range.count : -1;
    const target = `id IN (SELECT id FROM messages WHERE ${conditions.join(" AND ")}
                           ORDER BY id DESC LIMIT ?)`;
    if (reason === "keep") {
      return Number(
        this.#db
          .prepare(`UPDATE messages SET keep_until = ?, keep_reason = ? WHERE ${target}`)
          .run(keepUntil, keepUntil === null ? null : reason, ...params, limit).changes,
      );
    }
    if (keepUntil === null) {
      // Releasing what this reason set, and only that.
      return Number(
        this.#db
          .prepare(
            `UPDATE messages SET keep_until = NULL, keep_reason = NULL
             WHERE ${target} AND keep_reason = ?`,
          )
          .run(...params, limit, reason).changes,
      );
    }
    // Other reasons only lengthen: the longest applicable retention wins.
    return Number(
      this.#db
        .prepare(
          `UPDATE messages SET keep_until = ?, keep_reason = ?
           WHERE ${target} AND (keep_until IS NULL OR keep_until < ?)`,
        )
        .run(keepUntil, reason, ...params, limit, keepUntil).changes,
    );
  }

  /**
   * Keeps one stored message (by row id) until `keepUntil` for `reason` (such
   * as `tag:bug`), unless it is already kept as long: like a reaction, a tag
   * only lengthens retention. Returns whether it changed.
   */
  keepRow(row: number, keepUntil: number, reason: string): boolean {
    return (
      Number(
        this.#db
          .prepare(
            `UPDATE messages SET keep_until = ?, keep_reason = ?
             WHERE id = ? AND (keep_until IS NULL OR keep_until < ?)`,
          )
          .run(keepUntil, reason, row, keepUntil).changes,
      ) > 0
    );
  }

  /** Whether a message is stored (by its Telegram id in a chat). */
  hasMessage(chatId: number, messageId: number): boolean {
    return (
      this.#db
        .prepare("SELECT 1 FROM messages WHERE chat_id = ? AND message_id = ? LIMIT 1")
        .get(chatId, messageId) !== undefined
    );
  }

  /**
   * Marks a stored message pinned (who pinned it, when, how the bot learned
   * of it: a pin service message, getChat's top pin, or the bot's own pin).
   * Returns whether it was newly marked: a message already pinned keeps its first pin.
   */
  markPinned(pin: {
    chatId: number;
    messageId: number;
    at: number;
    by?: number | undefined;
    byUsername?: string | undefined;
    source: "service" | "chat" | "bot";
  }): boolean {
    const result = this.#db
      .prepare(
        `UPDATE messages SET pinned_at = ?, pinned_by = ?, pinned_by_username = ?, pin_source = ?
         WHERE chat_id = ? AND message_id = ? AND pinned_at IS NULL`,
      )
      .run(pin.at, pin.by ?? null, pin.byUsername ?? null, pin.source, pin.chatId, pin.messageId);
    return Number(result.changes) > 0;
  }

  /** Pinned messages the store knows, latest pin first (one chat, or all). */
  pins(chatIds?: number[], limit = 50): StoredPin[] {
    if (chatIds !== undefined && chatIds.length === 0) {
      return [];
    }
    const inChats =
      chatIds === undefined ? "" : `AND chat_id IN (${chatIds.map(() => "?").join(", ")})`;
    const rows = this.#db
      .prepare(
        `SELECT chat_id, chat_title, message_id, sent_at, sender_id, sender_username, text,
                pinned_at, pinned_by, pinned_by_username, pin_source
         FROM messages WHERE pinned_at IS NOT NULL ${inChats}
         ORDER BY pinned_at DESC LIMIT ?`,
      )
      .all(...(chatIds ?? []), limit) as {
      chat_id: number;
      chat_title: string | null;
      message_id: number;
      sent_at: number;
      sender_id: number | null;
      sender_username: string | null;
      text: string | null;
      pinned_at: number;
      pinned_by: number | null;
      pinned_by_username: string | null;
      pin_source: string | null;
    }[];
    return rows.map((row) => ({
      chatId: row.chat_id,
      ...(row.chat_title !== null && { chatTitle: row.chat_title }),
      messageId: row.message_id,
      sentAt: row.sent_at,
      ...(row.sender_id !== null && { senderId: row.sender_id }),
      ...(row.sender_username !== null && { senderUsername: row.sender_username }),
      ...(row.text !== null && { text: row.text }),
      pinnedAt: row.pinned_at,
      ...(row.pinned_by !== null && { pinnedBy: row.pinned_by }),
      ...(row.pinned_by_username !== null && { pinnedByUsername: row.pinned_by_username }),
      source: (row.pin_source ?? "service") as StoredPin["source"],
    }));
  }

  /**
   * Releases pins in the store (the messages fall back to the other
   * retention rules) or deletes the pinned messages outright, selected by
   * chat, message ids and/or a pin time cut-off. The pin in Telegram is never
   * touched. Returns how many messages were affected.
   */
  prunePins(select: {
    /** Only in these chats. */
    chatIds?: number[] | undefined;
    messageIds?: number[] | undefined;
    pinnedBefore?: number | undefined;
    action: "release" | "delete";
  }): number {
    const where = ["pinned_at IS NOT NULL"];
    const params: number[] = [];
    if (select.chatIds !== undefined) {
      if (select.chatIds.length === 0) {
        return 0;
      }
      where.push(`chat_id IN (${select.chatIds.map(() => "?").join(", ")})`);
      params.push(...select.chatIds);
    }
    if (select.messageIds !== undefined && select.messageIds.length > 0) {
      where.push(`message_id IN (${select.messageIds.map(() => "?").join(", ")})`);
      params.push(...select.messageIds);
    }
    if (select.pinnedBefore !== undefined) {
      where.push("pinned_at < ?");
      params.push(select.pinnedBefore);
    }
    const clause = where.join(" AND ");
    if (select.action === "release") {
      return Number(
        this.#db
          .prepare(
            `UPDATE messages SET pinned_at = NULL, pinned_by = NULL, pinned_by_username = NULL,
               pin_source = NULL WHERE ${clause}`,
          )
          .run(...params).changes,
      );
    }
    const changes = Number(
      this.#db.prepare(`DELETE FROM messages WHERE ${clause}`).run(...params).changes,
    );
    this.#dropOrphans(Number.MAX_SAFE_INTEGER);
    return changes;
  }

  /** The chats with pinned messages in the store. */
  pinnedChats(): number[] {
    return (
      this.#db
        .prepare("SELECT DISTINCT chat_id FROM messages WHERE pinned_at IS NOT NULL")
        .all() as { chat_id: number }[]
    ).map((row) => row.chat_id);
  }

  /** How many stored messages are kept past the default retention, and how many are pinned. */
  retentionCounts(): { kept: number; pinned: number } {
    const row = this.#db
      .prepare(
        `SELECT coalesce(sum(CASE WHEN keep_until IS NOT NULL THEN 1 ELSE 0 END), 0) AS kept,
                coalesce(sum(CASE WHEN pinned_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS pinned
         FROM messages`,
      )
      .get() as { kept: number; pinned: number };
    return { kept: row.kept, pinned: row.pinned };
  }

  /**
   * Whether the session may send to a chat: the owner's private chat, a chat
   * where an allowed user has addressed the bot (a message was forwarded), which
   * includes the private chats of users granted DM access once they write, or a
   * group the bot is currently a member or administrator of. Telegram's own
   * rules (someone added the bot, the group's permissions) gate groups; who may
   * instruct the bot is decided separately, by access.
   */
  /**
   * The people seen writing in these chats (within retention): whom a sandbox
   * session's contacts may list (docs/design/sandboxes.md).
   */
  sendersIn(chatIds: readonly number[]): Set<number> {
    if (chatIds.length === 0) {
      return new Set();
    }
    const rows = this.#db
      .prepare(
        `SELECT DISTINCT sender_id FROM messages WHERE sender_id IS NOT NULL AND chat_id IN (${chatIds
          .map(() => "?")
          .join(", ")})`,
      )
      .all(...chatIds) as { sender_id: number }[];
    return new Set(rows.map((row) => row.sender_id));
  }

  canReplyTo(chatId: number, ownerId: number): boolean {
    return (
      chatId === ownerId ||
      this.#forwardedInChat.get(chatId) !== undefined ||
      this.isGroupMember(chatId)
    );
  }

  /** Whether the bot is, as last recorded, a member or administrator of a group. */
  isGroupMember(chatId: number): boolean {
    if (chatId >= 0) {
      return false;
    }
    const status = this.admin.membership(chatId)?.status;
    return status === "member" || status === "administrator" || status === "creator";
  }

  /**
   * Groups the bot has stored messages from but no membership record of
   * (added while the switchboard was not running), most recently active first.
   */
  groupsWithoutMembership(): number[] {
    const rows = this.#db
      .prepare(
        `SELECT chat_id FROM messages
         WHERE chat_id < 0 AND chat_type IN ('group', 'supergroup')
           AND chat_id NOT IN (SELECT chat_id FROM bot_membership)
         GROUP BY chat_id ORDER BY max(received_at) DESC`,
      )
      .all() as { chat_id: number }[];
    return rows.map((row) => Number(row.chat_id));
  }

  /** Grants a user access in a scope, keeping any other scope they have. */
  grant(user: Grantee, scope: AccessScope, at = Date.now()): void {
    const column = SCOPE_COLUMN[scope];
    this.#db
      .prepare(
        `INSERT INTO access (user_id, name, username, ${column}, updated_at) VALUES (?, ?, ?, 1, ?)
         ON CONFLICT (user_id) DO UPDATE SET
           ${column} = 1,
           name = coalesce(excluded.name, name),
           username = coalesce(excluded.username, username),
           updated_at = excluded.updated_at`,
      )
      .run(user.id, user.name ?? null, user.username ?? null, at);
  }

  /** Revokes a user's access in one scope, or in all when none is given. Returns whether anything changed. */
  revoke(userId: number, scope?: AccessScope, at = Date.now()): boolean {
    const columns = scope === undefined ? ["dm", "grp", "app"] : [SCOPE_COLUMN[scope]];
    const set = columns.map((column) => `${column} = 0`).join(", ");
    const held = columns.map((column) => `${column} = 1`).join(" OR ");
    const result = this.#db
      .prepare(`UPDATE access SET ${set}, updated_at = ? WHERE user_id = ? AND (${held})`)
      .run(at, userId);
    return Number(result.changes) > 0;
  }

  /**
   * The people who have access because the config lists them (a bot's
   * `creators:`, docs/design/sandboxes.md): DM and group access, as if
   * granted, without a row in the access table, so taking someone out of
   * the config takes their access away. Replaces the previous list.
   */
  setConfiguredAccess(people: readonly { id: number; name: string }[], at = Date.now()): void {
    this.#configured = new Map(people.map((person) => [person.id, person.name]));
    this.#configuredAt = at;
  }

  /** Whether the config gives someone access (see {@link setConfiguredAccess}). */
  hasConfiguredAccess(userId: number): boolean {
    return this.#configured.has(userId);
  }

  /** Current access, granted or from the config, for listing to the owner. */
  grants(): AccessGrant[] {
    const granted = this.#grantedRows();
    if (this.#configured.size === 0) {
      return granted;
    }
    const byId = new Map(granted.map((grant) => [grant.userId, grant]));
    for (const [userId, name] of this.#configured) {
      const row = byId.get(userId);
      byId.set(userId, {
        userId,
        name: row?.name ?? name,
        ...(row?.username !== undefined && { username: row.username }),
        dm: true,
        group: true,
        ...(row?.app === true && { app: true as const }),
        updatedAt: row?.updatedAt ?? this.#configuredAt,
        creator: true,
      });
    }
    return [...byId.values()].sort((a, b) => a.userId - b.userId);
  }

  /** The access table's grants alone. */
  #grantedRows(): AccessGrant[] {
    return this.#grants.all().map((row) => {
      const r = row as {
        user_id: number;
        name: string | null;
        username: string | null;
        dm: number;
        grp: number;
        app: number;
        updated_at: number;
      };
      return {
        userId: r.user_id,
        ...(r.name !== null && { name: r.name }),
        ...(r.username !== null && { username: r.username }),
        dm: r.dm === 1,
        group: r.grp === 1,
        ...(r.app === 1 && { app: true as const }),
        updatedAt: r.updated_at,
      };
    });
  }

  /**
   * One user's access to the bot, as of now: what routing, knowledge, delegation and every
   * other reader of access goes by. App-level access (`/allow app`) is not in it: such a person
   * is `none` here, as a stranger; only the Mini Apps ask {@link standingOf}.
   */
  accessOf(userId: number, ownerId: number): SenderAccess {
    if (userId === ownerId) {
      return "owner";
    }
    if (this.#configured.has(userId)) {
      return "both";
    }
    const row = this.#db.prepare("SELECT dm, grp FROM access WHERE user_id = ?").get(userId) as
      | { dm: number; grp: number }
      | undefined;
    const dm = row?.dm === 1;
    const group = row?.grp === 1;
    return dm && group ? "both" : dm ? "dm" : group ? "group" : "none";
  }

  /**
   * One user's standing with the bot, for the Mini Apps (docs/apps.md#standing): the owner,
   * a creator, DM and/or group access, app-level access alone, or none.
   */
  standingOf(userId: number, ownerId: number): Standing {
    if (userId === ownerId) {
      return "owner";
    }
    if (this.#configured.has(userId)) {
      return "creator";
    }
    const row = this.#db.prepare("SELECT dm, grp, app FROM access WHERE user_id = ?").get(userId) as
      | { dm: number; grp: number; app: number }
      | undefined;
    const dm = row?.dm === 1;
    const group = row?.grp === 1;
    if (dm || group) {
      return dm && group ? "both" : dm ? "dm" : "group";
    }
    return row?.app === 1 ? "app" : "none";
  }

  /** The access rules for routing, the owner always included. */
  access(ownerId: number): Access {
    const grants = this.grants();
    return {
      ownerId,
      dmUsers: new Set(grants.filter((g) => g.dm).map((g) => g.userId)),
      groupUsers: new Set(grants.filter((g) => g.group).map((g) => g.userId)),
      peerBots: new Set(this.peers().map((peer) => peer.botId)),
    };
  }

  /**
   * Counts one more attempt by someone without access (creating their request
   * on the first) and returns the request as it is now.
   */
  noteAccessAttempt(attempt: AccessAttempt): AccessRequest {
    this.#db
      .prepare(
        `INSERT INTO access_requests (user_id, name, username, status, count, first_at, last_at,
           last_chat_id, last_chat_type, last_chat_title, last_thread_id, last_message_id)
         VALUES (?, ?, ?, 'pending', 1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET
           name = coalesce(excluded.name, name),
           username = coalesce(excluded.username, username),
           count = count + 1,
           last_at = excluded.last_at,
           last_chat_id = excluded.last_chat_id,
           last_chat_type = excluded.last_chat_type,
           last_chat_title = excluded.last_chat_title,
           last_thread_id = excluded.last_thread_id,
           last_message_id = excluded.last_message_id`,
      )
      .run(
        attempt.user.id,
        attempt.user.name ?? null,
        attempt.user.username ?? null,
        attempt.at,
        attempt.at,
        attempt.chatId,
        attempt.chatType,
        attempt.chatTitle ?? null,
        attempt.threadId ?? null,
        attempt.messageId ?? null,
      );
    return this.accessRequest(attempt.user.id) as AccessRequest;
  }

  /** Someone's access request, if they have one. */
  accessRequest(userId: number): AccessRequest | undefined {
    const row = this.#db.prepare("SELECT * FROM access_requests WHERE user_id = ?").get(userId) as
      | {
          user_id: number;
          name: string | null;
          username: string | null;
          status: string;
          count: number;
          first_at: number;
          last_at: number;
          last_chat_id: number;
          last_chat_type: string;
          last_chat_title: string | null;
          last_thread_id: number | null;
          last_message_id: number | null;
          owner_message_id: number | null;
          decided_at: number | null;
        }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    return {
      userId: row.user_id,
      ...(row.name !== null && { name: row.name }),
      ...(row.username !== null && { username: row.username }),
      status: row.status === "denied" ? "denied" : "pending",
      count: row.count,
      firstAt: row.first_at,
      lastAt: row.last_at,
      lastChatId: row.last_chat_id,
      lastChatType: row.last_chat_type,
      ...(row.last_chat_title !== null && { lastChatTitle: row.last_chat_title }),
      ...(row.last_thread_id !== null && { lastThreadId: row.last_thread_id }),
      ...(row.last_message_id !== null && { lastMessageId: row.last_message_id }),
      ...(row.owner_message_id !== null && { ownerMessageId: row.owner_message_id }),
      ...(row.decided_at !== null && { decidedAt: row.decided_at }),
    };
  }

  /** The owner's message about a request, once it is sent. */
  setAccessRequestMessage(userId: number, messageId: number): void {
    this.#db
      .prepare("UPDATE access_requests SET owner_message_id = ? WHERE user_id = ?")
      .run(messageId, userId);
  }

  /** The owner denied a request: later attempts are refused without asking again. */
  denyAccessRequest(userId: number, at = Date.now()): boolean {
    const result = this.#db
      .prepare("UPDATE access_requests SET status = 'denied', decided_at = ? WHERE user_id = ?")
      .run(at, userId);
    return Number(result.changes) > 0;
  }

  /** Drops a request (after a grant, or Forget): the next attempt asks the owner again. */
  dropAccessRequest(userId: number): boolean {
    const result = this.#db.prepare("DELETE FROM access_requests WHERE user_id = ?").run(userId);
    return Number(result.changes) > 0;
  }

  /**
   * Whether a stored message addressed the bot: delivered to the session (as
   * an instruction, or for a watched hashtag), or held back as a backlog that
   * would have been.
   */
  wasAddressed(chatId: number, messageId: number): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM messages WHERE chat_id = ? AND message_id = ?
             AND action IN ('forward', 'tagged', 'stale') LIMIT 1`,
        )
        .get(chatId, messageId) !== undefined
    );
  }

  /** Allows a peer bot (or updates its name). */
  grantPeer(peer: Grantee, at = Date.now()): void {
    this.#db
      .prepare(
        `INSERT INTO peers (bot_id, name, username, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (bot_id) DO UPDATE SET
           name = coalesce(excluded.name, name),
           username = coalesce(excluded.username, username),
           updated_at = excluded.updated_at`,
      )
      .run(peer.id, peer.name ?? null, peer.username ?? null, at);
  }

  /** Stops treating a bot as a peer; returns whether it was one. */
  revokePeer(botId: number): boolean {
    const result = this.#db.prepare("DELETE FROM peers WHERE bot_id = ?").run(botId);
    return Number(result.changes) > 0;
  }

  /** The peer bots, for routing and for listing to the owner. */
  peers(): PeerGrant[] {
    const rows = this.#db
      .prepare("SELECT bot_id, name, username, updated_at FROM peers ORDER BY bot_id")
      .all() as {
      bot_id: number;
      name: string | null;
      username: string | null;
      updated_at: number;
    }[];
    return rows.map((r) => ({
      botId: r.bot_id,
      ...(r.name !== null && { name: r.name }),
      ...(r.username !== null && { username: r.username }),
      updatedAt: r.updated_at,
    }));
  }

  /** Records a managed bot, or updates its name and username. */
  recordManagedBot(
    bot: { botId: number; username?: string; name?: string; createdBy?: number },
    at = Date.now(),
  ): void {
    this.#db
      .prepare(
        `INSERT INTO managed_bots (bot_id, username, name, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (bot_id) DO UPDATE SET
           username = coalesce(excluded.username, username),
           name = coalesce(excluded.name, name),
           updated_at = excluded.updated_at`,
      )
      .run(bot.botId, bot.username ?? null, bot.name ?? null, bot.createdBy ?? null, at, at);
  }

  /** The bots this bot manages, oldest first. */
  managedBots(): ManagedBot[] {
    const rows = this.#db
      .prepare(
        `SELECT bot_id, username, name, created_by, created_at, updated_at FROM managed_bots
         ORDER BY created_at, bot_id`,
      )
      .all() as {
      bot_id: number;
      username: string | null;
      name: string | null;
      created_by: number | null;
      created_at: number;
      updated_at: number;
    }[];
    return rows.map((r) => ({
      botId: r.bot_id,
      ...(r.username !== null && { username: r.username }),
      ...(r.name !== null && { name: r.name }),
      ...(r.created_by !== null && { createdBy: r.created_by }),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  /** Whether a bot is a peer. */
  isPeer(botId: number): boolean {
    return this.#db.prepare("SELECT 1 FROM peers WHERE bot_id = ?").get(botId) !== undefined;
  }

  /**
   * Whether stored messages show this sender is a bot: some message of theirs
   * was routed as a bot's (not a peer, or a peer's). False means not known,
   * not that it is a person.
   */
  seenAsBot(senderId: number): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM messages WHERE sender_id = ?
           AND (reason IN ('from-bot', 'peer-not-addressed', 'peer-rate-limited', 'peer-loop',
                           'peer-queue-notice')
                OR (action = 'forward' AND sender_id IN (SELECT bot_id FROM peers)))
           LIMIT 1`,
        )
        .get(senderId) !== undefined
    );
  }

  /** The latest stored name and @username of a sender, if they wrote within the retention. */
  senderById(senderId: number): Grantee | undefined {
    const row = this.#db
      .prepare(
        `SELECT sender_name, sender_username FROM messages WHERE sender_id = ?
         ORDER BY received_at DESC LIMIT 1`,
      )
      .get(senderId) as { sender_name: string | null; sender_username: string | null } | undefined;
    return row === undefined
      ? undefined
      : {
          id: senderId,
          ...(row.sender_name !== null && { name: row.sender_name }),
          ...(row.sender_username !== null && { username: row.sender_username }),
        };
  }

  /**
   * The latest sender with this @username among stored messages (case
   * ignored), to name a bot by its handle; undefined when none wrote within
   * the retention.
   */
  senderByUsername(username: string): Grantee | undefined {
    const row = this.#db
      .prepare(
        `SELECT sender_id, sender_name, sender_username FROM messages
         WHERE sender_id IS NOT NULL AND lower(sender_username) = lower(?)
         ORDER BY received_at DESC LIMIT 1`,
      )
      .get(username.replace(/^@/, "")) as
      | { sender_id: number; sender_name: string | null; sender_username: string | null }
      | undefined;
    return row === undefined
      ? undefined
      : {
          id: row.sender_id,
          ...(row.sender_name !== null && { name: row.sender_name }),
          ...(row.sender_username !== null && { username: row.sender_username }),
        };
  }

  /** Whether the database answers a trivial query (for health checks). */
  ping(): boolean {
    try {
      return this.#db.prepare("SELECT 1 AS one").get() !== undefined;
    } catch {
      return false;
    }
  }

  /**
   * Moves a group's rows to its new id when it became a supergroup
   * (chat-migration.ts): one transaction, idempotent. How many rows moved, per table.
   */
  moveChat(from: number, to: number): Record<string, number> {
    return rekeyChat(this.#db, from, to);
  }

  /** The title the store last saw for any of these chats. */
  chatTitle(...chats: number[]): string | undefined {
    return storedChatTitle(this.#db, ...chats);
  }

  close(): void {
    this.#db.close();
  }
}

/**
 * Schema 50: the tables GitHub kept in the bot's store go (its extension keeps
 * them now); the core keeps the watch queue and its dropped counts.
 */
const GITHUB_DROP = `
  ${WATCH_DROPPED_SCHEMA}
  INSERT OR IGNORE INTO watch_dropped (source, target, dropped)
    SELECT source, target, dropped FROM watch_cursors WHERE dropped > 0;
  DROP TABLE IF EXISTS watch_cursors;
  DROP TABLE IF EXISTS watch_items;
  DROP TABLE IF EXISTS github_users;
  DROP TABLE IF EXISTS github_actions;
`;

/** What the GitHub extension imports from a store older than schema 50 (extensions/github/handoff.ts). */
export interface GithubHandoff {
  version: 1;
  /** github_users and github_actions rows, as stored (tokens still encrypted). */
  users: Record<string, unknown>[];
  actions: Record<string, unknown>[];
  /** Per repository: the poll's cursor and the items' last states. */
  cursors: {
    target: string;
    since: string | null;
    url: string | null;
    etag: string | null;
    baseline_at: number;
    polled_at: number | null;
  }[];
  items: { target: string; item: string; state: string; updated_at: number }[];
}

/**
 * Writes the GitHub rows of a store older than schema 50 to the handoff file
 * (src/switchboard/handoff.ts), when there are any. A file left by an earlier,
 * interrupted upgrade is kept: its rows are the ones to import.
 */
function handOffGithub(db: DatabaseSync, file: string): void {
  if (existsSync(handoffPath(file, "github"))) {
    return;
  }
  const rows = (sql: string) => db.prepare(sql).all() as Record<string, unknown>[];
  const data: GithubHandoff = {
    version: 1,
    users: rows("SELECT * FROM github_users ORDER BY user_id"),
    actions: rows("SELECT * FROM github_actions ORDER BY id"),
    cursors: rows(
      "SELECT target, since, url, etag, baseline_at, polled_at FROM watch_cursors WHERE source = 'github' ORDER BY target",
    ) as GithubHandoff["cursors"],
    items: rows(
      "SELECT target, item, state, updated_at FROM watch_items WHERE source = 'github' ORDER BY target, item",
    ) as GithubHandoff["items"],
  };
  if (data.users.length + data.actions.length + data.cursors.length + data.items.length === 0) {
    return;
  }
  writeHandoff(file, "github", data);
}

/**
 * Upgrades a store older than the baseline (store-baseline.ts) to it, through
 * the steps each schema added, in order. They stay until they are pruned,
 * once the stores in use are past the baseline; never add to them: a new
 * step goes after the baseline, in MessageStore.open.
 */
function upgradeToBaseline(db: DatabaseSync, version: number, file: string): void {
  // SCHEMA has the tables as of schema 2 (and touches nothing that exists),
  // then each later schema's step runs; all of them are safe to repeat.
  db.exec(SCHEMA);
  if (version === 1) {
    // 1 → 2: the columns history needs; earlier rows keep them empty.
    db.exec(`
      ALTER TABLE messages ADD COLUMN thread_id INTEGER;
      ALTER TABLE messages ADD COLUMN forward_from TEXT;
      ALTER TABLE messages ADD COLUMN reply_to INTEGER;
    `);
  }
  db.exec(POLL_SCHEMA); // 2 → 3: polls and their votes
  db.exec(MEDIA_SCHEMA); // 3 → 4: media of messages
  const columns = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "read_at")) {
    // 4 → 5: forwarded messages are unread until history returns them.
    // Messages stored before this are taken as read.
    db.exec(`
      ALTER TABLE messages ADD COLUMN read_at INTEGER;
      UPDATE messages SET read_at = received_at WHERE action = 'collect';
    `);
  }
  if (!columns.some((column) => column.name === "sent_by")) {
    // 5 → 6: the bot's own messages (action 'sent', who sent them), the
    // bot's reaction on each message, and people's reactions.
    db.exec(`
      ALTER TABLE messages ADD COLUMN sent_by TEXT;
      ALTER TABLE messages ADD COLUMN bot_reaction TEXT;
      ALTER TABLE messages ADD COLUMN bot_reaction_auto INTEGER;
    `);
  }
  db.exec(REACTIONS_SCHEMA);
  db.exec(CUSTOM_EMOJI_SCHEMA); // 6 → 7: custom emoji descriptions
  const mediaColumns = db.prepare("PRAGMA table_info(media)").all() as { name: string }[];
  if (!mediaColumns.some((column) => column.name === "transcript_status")) {
    // 7 → 8: transcripts of voice and video notes, kept so a note is
    // transcribed once. transcript holds the text, or the error when failed.
    db.exec(`
      ALTER TABLE media ADD COLUMN transcript TEXT;
      ALTER TABLE media ADD COLUMN transcript_status TEXT;
      ALTER TABLE media ADD COLUMN transcribed_at INTEGER;
    `);
  }
  const messageColumns = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
  if (!messageColumns.some((column) => column.name === "reply_to_option")) {
    // 8 → 9: the poll option a message replies to (its persistent id).
    db.exec("ALTER TABLE messages ADD COLUMN reply_to_option TEXT");
  }
  if (!messageColumns.some((column) => column.name === "ephemeral_id")) {
    // 9 → 10: ephemeral messages (Bot API 10.2) have message_id 0, so they
    // are told apart by their ephemeral id; receiver_id is who sees them
    // besides the sender (the bot for incoming ones, the user for the bot's).
    db.exec(`
      ALTER TABLE messages ADD COLUMN ephemeral_id INTEGER;
      ALTER TABLE messages ADD COLUMN receiver_id INTEGER;
    `);
  }
  db.exec(TOPICS_SCHEMA);
  if (version > 0 && version < 11) {
    // 10 → 11: topics seen so far, unnamed until a service message names them.
    db.exec(`
      INSERT OR IGNORE INTO topics (chat_id, thread_id, updated_at, last_activity)
      SELECT chat_id, thread_id, max(received_at), max(sent_at) FROM messages
      WHERE thread_id IS NOT NULL GROUP BY chat_id, thread_id;
    `);
  }
  db.exec(BUTTONS_SCHEMA); // 11 → 12: buttons and presses
  db.exec(ADMIN_SCHEMA); // 12 → 13: bot membership, member events, admin actions
  const sentColumns = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
  if (!sentColumns.some((column) => column.name === "edited_at")) {
    // 13 → 14: the bot's own messages can be edited and deleted; the store
    // keeps every earlier text, and a private reply per button.
    db.exec(`
      ALTER TABLE messages ADD COLUMN edited_at INTEGER;
      ALTER TABLE messages ADD COLUMN deleted_at INTEGER;
    `);
  }
  const buttonColumns = db.prepare("PRAGMA table_info(buttons)").all() as { name: string }[];
  if (!buttonColumns.some((column) => column.name === "private_reply")) {
    db.exec("ALTER TABLE buttons ADD COLUMN private_reply TEXT");
  }
  db.exec(EDITS_SCHEMA);
  db.exec(WIDGETS_SCHEMA); // 14 → 15: widgets sessions sent
  const keepColumns = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
  if (!keepColumns.some((column) => column.name === "keep_until")) {
    // 15 → 16: per-message retention and pins. keep_until (ms; KEEP_FOREVER
    // for ever) keeps a message past the bot's retention; keep_reason says
    // what set it (keep, reaction, later tag:<name>). Pinned messages have
    // their own retention, counted from pinned_at.
    db.exec(`
      ALTER TABLE messages ADD COLUMN keep_until INTEGER;
      ALTER TABLE messages ADD COLUMN keep_reason TEXT;
      ALTER TABLE messages ADD COLUMN pinned_at INTEGER;
      ALTER TABLE messages ADD COLUMN pinned_by INTEGER;
      ALTER TABLE messages ADD COLUMN pinned_by_username TEXT;
      ALTER TABLE messages ADD COLUMN pin_source TEXT;
    `);
  }
  upgradeWidgets(db); // 16 → 17: widget types, interactive, owners
  db.exec(SESSIONS_SCHEMA); // 17 → 18: attached sessions and how each attachment ended
  upgradeTags(db); // 18 → 19: the hashtags of each message
  if (version < 42) {
    // 19 → 20: the attached session's runtime settings (moved to identity_settings in 42)
    db.exec(SESSION_SETTINGS_SCHEMA);
  }
  db.exec(PEERS_SCHEMA); // 20 → 21: peer bots
  db.exec(MANAGED_BOTS_SCHEMA); // 21 → 22: bots this bot manages
  db.exec(ACCESS_REQUESTS_SCHEMA); // 22 → 23: access requests from people without access
  db.exec(WELCOME_SCHEMA); // 23 → 24: welcomes and welcome messages to delete
  db.exec(USAGE_SCHEMA); // 24 → 25: daily token roll-ups (metering)
  db.exec(MOVED_SCHEMA); // 25 → 26: messages a tag's action moved into a topic
  if (version > 0 && version < 26) {
    // 25 → 26: sessions' stored settings take the shared route names (agent, delegate, triage).
    upgradeSessionSettings(db);
  }
  db.exec(BOOST_SCHEMA); // 26 → 27: group boosts
  const memberEventColumns = db.prepare("PRAGMA table_info(member_events)").all() as {
    name: string;
  }[];
  if (!memberEventColumns.some((column) => column.name === "source")) {
    // 27 → 28: how each join happened (JSON JoinSource); older joins have none.
    db.exec("ALTER TABLE member_events ADD COLUMN source TEXT");
  }
  db.exec(GUARD_SCHEMA); // 28 → 29: join requests the guard answered
  const whoColumns = db.prepare("PRAGMA table_info(buttons)").all() as { name: string }[];
  if (!whoColumns.some((column) => column.name === "who")) {
    // 29 → 30: whose presses of a button count (NULL: anyone with access;
    // 'owner': only the owner), and presses refused for that reason.
    db.exec(`
      ALTER TABLE buttons ADD COLUMN who TEXT;
      ALTER TABLE button_presses ADD COLUMN refused TEXT;
    `);
  }
  db.exec(WATCH_SCHEMA); // 30 → 31: what the watches last saw
  db.exec(DM_TOPICS_SCHEMA); // 31 → 32: standing topics of private chats
  db.exec(APPS_SCHEMA); // 32 → 33: Mini Apps, their sessions and entry-link tickets
  db.exec(APP_STORAGE_SCHEMA); // 33 → 34: Mini Apps' storage
  db.exec(STICKER_SETS_SCHEMA); // 34 → 35: the sticker sets the bot created
  db.exec(APP_CHANNELS_SCHEMA); // 35 → 36: Mini Apps' named event channels
  const appSessionColumns = db.prepare("PRAGMA table_info(app_sessions)").all() as {
    name: string;
  }[];
  if (!appSessionColumns.some((column) => column.name === "via")) {
    // 36 → 37: how an app session started ('telegram': a Mini App launch).
    db.exec("ALTER TABLE app_sessions ADD COLUMN via TEXT");
  }
  db.exec(APP_DIRECT_LINKS_SCHEMA); // 37 → 38: the bot's /newapp direct links
  db.exec(LEGACY_GITHUB_USERS_SCHEMA); // 38 → 39: people's GitHub sign-ins and the actions taken in their name
  db.exec(STICKER_STASH_SCHEMA); // 39 → 40: stickers code commands stashed for inline answers
  if (version > 0 && version < 41) {
    // 40 → 41: stashed stickers got uploadStickerFile ids by default, which
    // inline answers refuse (STICKER_DOCUMENT_INVALID); forget them all, so
    // commands stash them again through the stash chat.
    db.exec("DELETE FROM sticker_stash");
  }
  // 41 → 42: session identities; settings move from harness session ids to identities.
  db.exec(SESSION_IDENTITIES_SCHEMA);
  db.exec(IDENTITY_SETTINGS_SCHEMA);
  if (version < 42) {
    upgradeToIdentities(db, (at) => uuidv7(at));
  }
  db.exec(MADE_BY_SCHEMA); // 42 → 43: what each session made, for origin and reply routing
  db.exec(HELD_MESSAGES_SCHEMA); // 43 → 44: messages held for detached sessions
  upgradeIdentityNames(db); // 44 → 45: identities named on purpose
  upgradeFrontDeskChoice(db); // 45 → 46: the owner's /frontdesk choice survives a restart
  upgradeRoles(db); // 46 → 47: roles kept with identities
  db.exec(ROLE_LEADS_SCHEMA); // 47 → 48: the owner's lead choice per one-active role
  db.exec(ROLES_HELD_SCHEMA); // 48 → 49: the roles some session ever held
  // 49 → 50: GitHub moves into its extension: its rows go to a handoff file
  // the extension imports, then its tables go.
  if (version > 0 && version < 50) {
    handOffGithub(db, file);
  }
  db.exec(GITHUB_DROP);
}
