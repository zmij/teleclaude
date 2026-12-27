import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { ANSWER_STATUSES, formatSize, MAX_ANSWER_BYTES } from "../shared/apps.js";
import {
  BUTTON_LIMITS,
  type ButtonRows,
  buttonLookFields,
  parseButtonLook,
  parseButtons,
} from "../shared/buttons.js";
import {
  CHAT_ACTION_DEFAULT_MS,
  CHAT_ACTION_MAX_MS,
  CHAT_ACTIONS,
  type ChatAction,
  isChatAction,
} from "../shared/chat-actions.js";
import {
  type AppRequestInvocation,
  type CodeCommandSpec,
  type CommandAnswer,
  type CommandRequestEvent,
  codeButtonLabel,
  DIALOG_DEFAULT_TIMEOUT_S,
  DIALOG_MAX_TIMEOUT_S,
  DIALOG_MIN_TIMEOUT_S,
  INLINE_DEADLINE_MS,
  INLINE_RUNS_PER_MINUTE,
  type InlineInvocation,
  type Invocation,
  MAX_CODE_RUNS,
  MAX_DIALOG_STATE,
  MAX_INLINE_ANSWER_RESULTS,
  MAX_INLINE_RESULT_ID,
  MAX_JSON_BODY,
  MAX_PLACEHOLDER,
  MAX_PUSH_DATA,
  OWNER_NOTICE_LIMIT,
  OWNER_NOTICE_WINDOW_MS,
  type PickInvocation,
  PUSH_ANSWER_TTL_MS,
  PUSH_TARGETS,
  type PushTarget,
  TOPIC_CREATE_LIMIT,
  WIRE_CALLS,
  type WireCall,
} from "../shared/code-commands.js";
import { formatText, TEXT_FORMATS, type TextFormat } from "../shared/format.js";
import { MAX_INLINE_CACHE_MS } from "../shared/inline.js";
import { DEFAULT_UPLOAD_MAX_BYTES } from "../shared/one-shot-links.js";
import type { JobProgram } from "../shared/store-jobs.js";
import type { Logger } from "../shared/telemetry/logger.js";
import { type Tracer, traceContextOf } from "../shared/telemetry/traces.js";
import type { TopicChoice } from "./command-topics.js";
import type { Dialog, DialogKey, Dialogs } from "./dialogs.js";
import { escapeHtml } from "./form-engine.js";
import type { InlineButtonMeaning } from "./inline-cards.js";
import type { CodeTimerSetter } from "./timer-store.js";

/**
 * Runs bot commands handled by code (#165): one process per call (a
 * command, or a press of a button a run sent), with the call on its first
 * line of input and a JSON-lines conversation on its pipes after that. The
 * handler asks; the switchboard answers each call, scoped to the call's chat, and
 * pushes to the models. The program's data is its own (a database in its state
 * folder, opened by the SDK in its process): the switchboard never holds it. A run that takes too long is
 * stopped; a run that crashes never takes the switchboard with it.
 */

/** Where a run's calls go: the chat (and thread) it came from. */
export interface RunTarget {
  chatId: number;
  threadId: number | undefined;
  /** The person who ran it, for ephemeral answers and the actor of sticker calls. */
  userId: number;
  /** The command message's ephemeral id, when it was ephemeral. */
  replyToEphemeral: number | undefined;
  /** For the audit trail: `command /name`. */
  by: string;
  /** An inline run (kind inline): where its one answer goes. */
  inline?: InlineSlot;
  /** A pick run (kind pick): where its one answer goes. */
  pick?: PickSlot;
  /** An app-request run (kind app-request): its app, and where its one answer goes. */
  app?: AppSlot;
  /** The last prompt (a send with forceReply) the run sent, kept by a dialog it opens later. */
  prompt?: number;
  /** The dialog the run is in (by id): a message or end run's, or one it opened. */
  dialog?: number;
  /**
   * The inline card the run is for (docs/inline.md#interactive-cards): a press
   * on one, or the inline-chosen run of a posted result that has buttons. Its
   * `tc.inline.editText` / `editMarkup` act on this card and no other.
   */
  card?: InlineCardTarget;
}

/** A posted inline card, as a run that may edit it knows it. */
export interface InlineCardTarget {
  inlineMessageId: string;
  /** Who posted it: new buttons on it are theirs, as the first ones were. */
  poster: number;
  /** The id of the inline result it was posted from, when known. */
  result?: string;
}

/** Telegram's markup of an inline card: rows of buttons, as the Bot API takes them. */
export interface InlineMarkup {
  inline_keyboard: Record<string, string>[][];
}

/** An inline run's answer, as answerInlineQuery takes it (ids as the handler gave them). */
export interface InlineRunAnswer {
  results: Record<string, unknown>[];
  /** Seconds Telegram (and the switchboard) may keep it; default 0. */
  cacheTime: number;
  nextOffset?: string;
}

/** Where an inline run's answer goes, once. */
interface InlineSlot {
  /** Set once answered, or once too late to answer. */
  settled: boolean;
  deliver(answer: InlineRunAnswer): void;
}

/**
 * What an app's server code may reach (docs/apps.md#server-code), which the
 * apps' side builds for each run: its own app's live events, and the chats
 * it may post to.
 */
export interface AppRunContext {
  /** An event to the app's open pages (`app_push`'s arguments); throws why not. */
  push(args: Record<string, unknown>): Promise<unknown>;
  /** The app rooms' relay (`op`: admit, evict, connections, send; docs/design/app-rooms.md); throws why not. */
  relay(args: Record<string, unknown>): Promise<unknown>;
  /**
   * The path of the app's own kept model result's file (`index` 0-based), for `media`;
   * undefined when there is none: another app's, unknown, no longer kept, or out of range.
   */
  resultFile(result: string, index: number): string | undefined;
  /** Whether the run may post to a chat (and topic). */
  maySend(chat: number, thread: number | undefined): boolean;
  /**
   * The chat the app was opened from, when its link or Telegram said: where
   * posts go by default.
   */
  openedFrom?: number;
  /** Its topic, when the link it was opened by was posted in one: posts there go to it by default. */
  openedIn?: number;
}

/** How an app-request run answered: the page's status and JSON body, or why there is none. */
export type AppRunOutcome =
  | { ok: true; status: number; body: unknown }
  | { ok: false; reason: "busy" | "failed" | "timeout"; error: string };

/** An app-request run's app and its one answer. */
interface AppSlot {
  context: AppRunContext;
  /** Set once answered, or once the run ended without answering. */
  settled: boolean;
  deliver(status: number, body: unknown): void;
}

/**
 * The calls an app's server code (kind app-request) may make: its answer, its
 * app's live events, posts where the app may post, and logs. No
 * person is in a chat with it, so nothing that needs one (prompts, dialogues,
 * callback buttons); nothing of the bot's beyond that.
 */
const APP_RUN_CALLS: readonly string[] = ["answer", "appPush", "relay", "send", "media", "log"];

/** The calls only app-request runs make. */
const APP_ONLY_CALLS: readonly string[] = ["answer", "appPush", "relay"];

/** The name an app's server code runs under: its folder (and database) and logs (never a command's or a job's). */
export function appRunName(app: string): string {
  return `app-${app}`;
}

/** Who sent an inline query or posted a result, for an inline run's invocation. */
export interface InlineRunCall {
  user: Invocation["user"];
  inline: InlineInvocation;
}

/** How often people's rate entries whose window passed are dropped. */
const RATE_SWEEP_MS = 60_000;

/**
 * Recent times per key (a command and a person), each within its window. An
 * entry goes once all its times are past the window: on its next check, or at
 * the next sweep, so a public bot's many strangers are not kept.
 */
class RateWindows {
  readonly #entries = new Map<string, { at: number[]; windowMs: number }>();

  get size(): number {
    return this.#entries.size;
  }

  /** The times within the window now (and the entry dropped when there are none). */
  count(key: string, windowMs: number, now: number): number {
    const entry = this.#entries.get(key);
    if (entry === undefined) {
      return 0;
    }
    entry.at = entry.at.filter((at) => now - at < windowMs);
    entry.windowMs = windowMs;
    if (entry.at.length === 0) {
      this.#entries.delete(key);
    }
    return entry.at.length;
  }

  note(key: string, windowMs: number, now: number): void {
    const entry = this.#entries.get(key);
    if (entry === undefined) {
      this.#entries.set(key, { at: [now], windowMs });
    } else {
      entry.at.push(now);
      entry.windowMs = windowMs;
    }
  }

  sweep(now: number): void {
    for (const [key, entry] of this.#entries) {
      if (entry.at.every((at) => now - at >= entry.windowMs)) {
        this.#entries.delete(key);
      }
    }
  }
}

/**
 * Whether the run's person's message in its chat would reach a session by the
 * usual rules: the owner anywhere, DM access in private chats, group access in
 * groups. Only then may the run hand a task to a model.
 */
function reachesSession(invocation: Invocation): boolean {
  const access = invocation.user.access;
  if (access === "owner") {
    return true;
  }
  const chat = invocation.chat;
  if (chat === undefined) {
    return false;
  }
  return chat.type === "private"
    ? access === "dm" || access === "both"
    : access === "group" || access === "both";
}

/** The kinds of run a person starts (by a command, a press, a dialogue's message or a query). */
const PERSON_RUN_KINDS: ReadonlySet<string> = new Set([
  "command",
  "button",
  "dialog-message",
  "inline",
  "inline-chosen",
]);

/**
 * Whether a run a person starts is open to them: someone without access to
 * the bot only runs a command open to anyone (`access: any`). The callers
 * check the chat's rules; this keeps a stranger's run out whatever they missed.
 */
function openTo(spec: CodeCommandSpec, kind: string, access: string): boolean {
  return access !== "none" || spec.access === "any" || !PERSON_RUN_KINDS.has(kind);
}

/** The calls an inline run may make: none that write to a chat (a query names none). */
const INLINE_RUN_CALLS: readonly string[] = ["log", "stickers", "send", "inline"];

/** The calls a pick run may make: its answer, logs, and the owner's chat. */
const PICK_RUN_CALLS: readonly string[] = ["log", "send", "pick"];

/**
 * The calls a job run (kind job, docs/jobs.md) may make: no person started it,
 * so nothing that needs one (buttons, prompts, dialogues, a push's answer).
 */
const JOB_RUN_CALLS: readonly string[] = [
  "send",
  "edit",
  "react",
  "media",
  "delete",
  "history",
  "stickers",
  "chatAction",
  "log",
  "timer",
  "jobs",
];

/** The calls that write to, or read, the run's chat: what `capabilities.chats` limits. */
const CHAT_CALLS: ReadonlySet<string> = new Set([
  "send",
  "edit",
  "react",
  "media",
  "delete",
  "history",
  "stickers",
  "chatAction",
]);

/** Whether a program's declared chats name this one (`owner`: the bot owner's private chat). */
export function chatDeclared(
  chats: readonly (number | "owner")[],
  chatId: number,
  ownerId: number,
): boolean {
  return chats.includes(chatId) || (chatId === ownerId && chats.includes("owner"));
}

/** The name a job's program runs under: its folder (and database) and logs (never a command's: those have no dash). */
export function jobRunName(job: string): string {
  return `job-${job}`;
}

/**
 * The program a run is of (a job's or a command's, by its run name), as a
 * timer's setter; a run of an inline card names its card, which its timer
 * runs are for (docs/inline.md#timers-on-a-card).
 */
function timerSetterOf(name: string, target: RunTarget): CodeTimerSetter {
  const job = name.startsWith("job-");
  const card = target.card;
  return {
    kind: "code",
    program: job ? "job" : "command",
    name: job ? name.slice("job-".length) : name,
    chatId: target.chatId,
    ...(target.threadId !== undefined && { threadId: target.threadId }),
    ...(card !== undefined && {
      card: {
        inlineMessageId: card.inlineMessageId,
        poster: card.poster,
        ...(card.result !== undefined && { result: card.result }),
      },
    }),
  };
}

/** Where a pick run's one answer (a holder's name) goes. */
interface PickSlot {
  settled: boolean;
  deliver(holder: string): void;
}

/** The name a `pick` role's chooser runs under: its folder (and database) and logs (never a command's: those have no dash). */
export function pickRunName(role: string): string {
  return `pick-${role}`;
}

/** A command's restart: where it was asked, a message to edit after it, and data for its `restarted` run. */
export interface CommandRestartNotice {
  chatId: number;
  threadId?: number;
  messageId?: number;
  /** The message's text then (HTML), above the restarted line. */
  html?: string;
  data?: unknown;
}

/** What the switchboard does for a run; app.ts wires these to its Telegram and store code. */
export interface CodeCommandsHost {
  /**
   * Restarts the switchboard for the owner, keeping the notice for the next
   * one (docs/commands.md#restarting-and-reloading); none: refused.
   */
  restart?: (command: string, reason: string, notice: CommandRestartNotice) => Promise<void>;
  /** Reads the bot's config again (docs/configuration.md#reloading-the-config); none: refused. */
  reloadConfig?: () => Promise<unknown>;
  /**
   * A program's timers (`tc.timers`, docs/timers.md#timers-in-code): set,
   * list, cancel its own; throws why not. None: the switchboard keeps none.
   */
  timer?: (setter: CodeTimerSetter, args: Record<string, unknown>) => unknown;
  /**
   * The jobs a program makes at runtime (`tc.jobs`, docs/jobs.md#jobs-made-at-runtime): list,
   * create, update, remove the ones that run itself; throws why not. None: not offered.
   */
  jobs?: (program: JobProgram, args: Record<string, unknown>) => unknown;
  send(
    target: RunTarget,
    text: string,
    options: {
      format?: TextFormat;
      buttons?: ButtonRows;
      once?: boolean;
      silent?: boolean;
      replyTo?: number;
      ephemeral?: boolean;
      /**
       * Telegram's ForceReply instead of buttons: the person's client opens a
       * reply, with the placeholder; `selective` in groups, with replyTo.
       */
      forceReply?: { placeholder?: string; selective?: boolean };
      /** A mention of the person put before the text (a prompt in a group with no message of theirs to reply to). */
      mention?: { userId: number; name: string };
    },
  ): Promise<{ messages: number[]; ephemeral?: number[]; note?: string }>;
  edit(
    target: RunTarget,
    messageId: number,
    options: {
      text?: string;
      format?: TextFormat;
      buttons?: ButtonRows;
      removeButtons?: boolean;
      /**
       * A timer run's edit with buttons (docs/commands.md#timers): the
       * command whose run's buttons under the message the new ones take over,
       * with that run's person. Refused when no run of it sent any there.
       */
      inheritFrom?: string;
    },
  ): Promise<string>;
  react(target: RunTarget, messageId: number, emoji: string | undefined): Promise<void>;
  media(
    target: RunTarget,
    files: { path: string; kind?: string }[],
    options: {
      caption?: string;
      format?: TextFormat;
      buttons?: ButtonRows;
      silent?: boolean;
      /** A message of the chat to reply to, which may be in another forum topic. */
      replyTo?: number;
    },
  ): Promise<{ messages: number[] }>;
  delete(target: RunTarget, messageIds: number[]): Promise<string>;
  history(target: RunTarget, last: number): Promise<unknown>;
  /** Hands a push to the attached session; false when none is attached. */
  notifySession(event: CommandRequestEvent): boolean;
  /**
   * The session {@link notifySession} hands pushes to now (the front desk),
   * so an extension's ask is given up when that session goes.
   */
  attachedSession?(): string | undefined;
  /** Sends an answer the handler did not wait for into the run's chat. */
  sendAnswer(target: RunTarget, text: string): Promise<void>;
  /** Sticker operations (#163), when the switchboard has them. */
  stickers?: (
    action: Record<string, unknown>,
    actor: { userId: number; owner: boolean; by: string },
  ) => Promise<unknown>;
  /**
   * Shows a chat action ("choosing a sticker…") in the run's chat and thread
   * for `ms`, or stops it (no action). The bot's next message there ends it too.
   */
  chatAction?: (target: RunTarget, action: ChatAction | undefined, ms: number) => void;
  /**
   * Where a message with `topic: name` goes in a chat (command-topics.ts):
   * the topic's thread, made when it may be, or no thread and a note.
   */
  topic?: (chatId: number, name: string, mayCreate: boolean) => Promise<TopicChoice>;
  /**
   * Inline cards (docs/inline.md#interactive-cards), when the switchboard keeps
   * them: `mint` gives a callback button under an inline result its callback
   * data (an opaque token the switchboard looks up on a press), and `edit`
   * edits a posted card by its inline message id (editMessageText with
   * `text`, else editMessageReplyMarkup). None: callback buttons on inline
   * results, and the edits, are refused.
   */
  inlineCards?: {
    mint(meaning: InlineButtonMeaning): string;
    edit(
      inlineMessageId: string,
      edit: { text?: { text: string; entities: unknown[] }; markup?: InlineMarkup },
    ): Promise<void>;
  };
  /**
   * Stickers and photos code commands stash for inline answers, when the
   * switchboard keeps them: kept by an opaque id per command; the file id stays in
   * the switchboard. A photo's format is `photo`, a sticker's static or video.
   */
  stash?: {
    add(
      command: string,
      path: string,
      as: "sticker" | "photo",
    ): Promise<{ id: string; format: string; notes: string[] }>;
    drop(command: string, id: string): boolean;
    list(command: string): { id: string; format: string }[];
    file(command: string, id: string): { fileId: string; format: string } | undefined;
  };
}

/**
 * Variables every run gets from the switchboard's environment, when set: what a
 * program needs to run normally, none of them a secret.
 */
const RUN_ENV_NAMES = [
  // Finding the programs it runs (and `#!/usr/bin/env node`).
  "PATH",
  // os.homedir(), and tools that keep their settings there.
  "HOME",
  // os.userInfo() falls back on the passwd entry; some tools read these.
  "USER",
  "LOGNAME",
  // os.tmpdir() (TMPDIR on Unix; TMP and TEMP elsewhere and in some tools).
  "TMPDIR",
  "TMP",
  "TEMP",
  // Locale: Intl's default, and the text encoding of tools it runs.
  "LANG",
  "LANGUAGE",
  // The time zone of new Date() and Intl.
  "TZ",
  // What a terminal-aware tool it runs may assume (colours, width).
  "TERM",
];
/** Prefixes of variables every run gets: the locale's categories (LC_ALL, LC_CTYPE, ...). */
const RUN_ENV_PREFIXES = ["LC_"];

/**
 * A run's environment before the SDK's own variables: RUN_ENV_NAMES and
 * RUN_ENV_PREFIXES, plus the names the program's declaration lists
 * (`handler.env`, `env` on an app's code route), each taken from `source` (the
 * switchboard's environment) when it is set there. Never NODE_OPTIONS: it would
 * load code into the program (and `env:` can't name it).
 */
export function runEnvironment(
  source: NodeJS.ProcessEnv,
  declared: readonly string[] = [],
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || name === "NODE_OPTIONS") {
      continue;
    }
    if (
      RUN_ENV_NAMES.includes(name) ||
      RUN_ENV_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
      declared.includes(name)
    ) {
      env[name] = value;
    }
  }
  return env;
}

export interface CodeCommandsDeps {
  host: CodeCommandsHost;
  ownerId: number;
  /** Each command's own folder is made under this one. */
  stateRoot: string;
  /** The SDK module handlers import (TELECLAUDE_SDK), when the build has one. */
  sdkPath?: string;
  /** Open dialogs (docs/design/dialogs.md), when the switchboard keeps them. */
  dialogs?: Dialogs;
  events: Logger;
  /** Spans of the runs (docs/observability.md#traces); none: no spans. */
  tracer?: Tracer;
  now?: () => number;
  /**
   * The switchboard's environment, which a run's is picked from (runEnvironment):
   * default process.env (tests swap it).
   */
  environment?: NodeJS.ProcessEnv;
  /**
   * The bot's upload limit (`apps.links.upload-max-size`, the size of what moves through the
   * bot): the longest line a program may write back, within MAX_JSON_BODY. Default: the one-shot
   * links' default.
   */
  uploadMaxBytes?: () => number;
  /** How processes are started (tests swap it). */
  spawn?: (
    command: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
  ) => ChildProcessWithoutNullStreams;
}

export type RunOutcome =
  | { ok: true; exitCode: number | null; timedOut: boolean; calls: number; error?: string }
  | { ok: false; refused: string };

/** How a waiting push ended: its answer, why it has none, or (undefined) its time ran out. */
type PushOutcome = CommandAnswer | { declined: string } | undefined;

interface PendingPush {
  command: string;
  target: RunTarget;
  wait: boolean;
  /** When an answer is refused (ms since epoch); none for an ask without `timeoutMs`. */
  deadline?: number;
  resolve?: (outcome: PushOutcome) => void;
  timer?: NodeJS.Timeout;
  /** The session an extension's ask went to: it is given up when that session goes. */
  session?: string;
}

/** The wire error a call gets back. */
class CallError extends Error {}

const STDERR_TAIL = 4096;
const KILL_GRACE_MS = 2000;
const MAX_HISTORY = 50;

export class CodeCommands {
  readonly #deps: CodeCommandsDeps;
  readonly #now: () => number;
  #running = 0;
  readonly #children = new Set<ChildProcessWithoutNullStreams>();
  /** Recent run times per command and person, for the rate limit. */
  readonly #recent = new RateWindows();
  readonly #pushes = new Map<string, PendingPush>();
  /** Runs showing a chat action, so it is stopped when they end. */
  readonly #showing = new WeakSet<RunTarget>();
  /** Recent sends to the owner's chat per command, for OWNER_NOTICE_LIMIT. */
  readonly #ownerSends = new Map<string, number[]>();
  /** Recent topics created per command, for TOPIC_CREATE_LIMIT. */
  readonly #topicsMade = new Map<string, number[]>();
  /** Recent inline runs per command and person, for INLINE_RUNS_PER_MINUTE. */
  readonly #recentInline = new RateWindows();
  /** Each person's inline run still to answer, per command: a newer query cancels it. */
  readonly #unanswered = new Map<string, () => void>();
  /** Drops people's rate entries whose window passed, so memory follows active people only. */
  readonly #sweeper: NodeJS.Timeout;

  constructor(deps: CodeCommandsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#sweeper = setInterval(() => this.sweepRates(), RATE_SWEEP_MS);
    this.#sweeper.unref();
  }

  /** Runs that are going now. */
  get running(): number {
    return this.#running;
  }

  /** People's rate entries kept now (per command and person, runs and inline runs). */
  get rateEntries(): number {
    return this.#recent.size + this.#recentInline.size;
  }

  /** Drops the rate entries whose every time is past its window (also every RATE_SWEEP_MS). */
  sweepRates(): void {
    const now = this.#now();
    this.#recent.sweep(now);
    this.#recentInline.sweep(now);
  }

  /**
   * Whether the person may run the command, by its access (the chat's usual
   * access was checked already, or the command is open to anyone: `any`).
   */
  allows(spec: CodeCommandSpec, userId: number): boolean {
    if (userId === this.#deps.ownerId || spec.access === "access" || spec.access === "any") {
      return true;
    }
    return spec.access !== "owner" && spec.access.includes(userId);
  }

  /**
   * Runs the handler for one call. Resolves when the process ended (or was
   * refused before it started: the reason, for the person). A `system` run (a
   * dialog's end run, which the switchboard starts, not a person) skips the
   * command's access and rate: it tidies up what the person's runs left.
   */
  async run(
    name: string,
    spec: CodeCommandSpec,
    call: Omit<Invocation, "v" | "command" | "stateDir">,
    target: Omit<RunTarget, "by">,
    options: { system?: boolean; by?: string } = {},
  ): Promise<RunOutcome> {
    if (
      options.system !== true &&
      (!this.allows(spec, call.user.id) || !openTo(spec, call.kind, call.user.access))
    ) {
      return { ok: false, refused: `/${name} is not for you.` };
    }
    const key = `${name} ${call.user.id}`;
    const now = this.#now();
    const windowMs = spec.limits.rate.windowMs;
    if (
      options.system !== true &&
      this.#recent.count(key, windowMs, now) >= spec.limits.rate.count
    ) {
      return { ok: false, refused: `/${name} was used too often; try again in a moment.` };
    }
    if (this.#running >= MAX_CODE_RUNS) {
      return { ok: false, refused: "Too much is running right now; try again in a moment." };
    }
    if (options.system !== true) {
      this.#recent.note(key, windowMs, now);
    }
    const stateDir = path.join(this.#deps.stateRoot, name);
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const invocation: Invocation = { v: 1, command: name, stateDir, ...call };
    this.#running += 1;
    try {
      return await this.#runProcess(name, spec, invocation, {
        ...target,
        by: options.by ?? `command /${name}`,
      });
    } finally {
      this.#running -= 1;
    }
  }

  /**
   * Runs the handler for an inline query (kind inline) and resolves with its
   * answer as soon as it gives one (the `inline` call), so the query is
   * answered while the run may go on (e.g. refilling a cache) until its
   * timeout. Rejects with the reason when it is refused, gives no answer
   * within INLINE_DEADLINE_MS, ends without one, or a newer query from the
   * same person to the same command comes first (that run is stopped).
   * Inline runs count apart from the command's `rate` (one per keystroke).
   */
  inline(
    name: string,
    spec: CodeCommandSpec,
    call: InlineRunCall,
    deadlineMs = INLINE_DEADLINE_MS,
  ): Promise<InlineRunAnswer> {
    const userId = call.user.id;
    if (!this.allows(spec, userId) || !openTo(spec, "inline", call.user.access)) {
      return Promise.reject(new Error(`/${name} is not for this person`));
    }
    const key = `${name} ${userId}`;
    const now = this.#now();
    if (this.#recentInline.count(key, 60_000, now) >= INLINE_RUNS_PER_MINUTE) {
      return Promise.reject(new Error("too many inline queries; refused"));
    }
    if (this.#running >= MAX_CODE_RUNS) {
      return Promise.reject(new Error("too much is running"));
    }
    this.#recentInline.note(key, 60_000, now);
    this.#unanswered.get(key)?.();
    const stateDir = path.join(this.#deps.stateRoot, name);
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const invocation: Invocation = {
      v: 1,
      kind: "inline",
      command: name,
      args: "",
      user: call.user,
      inline: call.inline,
      stateDir,
    };
    return new Promise<InlineRunAnswer>((resolve, reject) => {
      let kill: (() => void) | undefined;
      const settle = (): boolean => {
        if (slot.settled) {
          return false;
        }
        slot.settled = true;
        clearTimeout(deadline);
        if (this.#unanswered.get(key) === cancel) {
          this.#unanswered.delete(key);
        }
        return true;
      };
      const slot: InlineSlot = {
        settled: false,
        deliver: (answer) => {
          if (settle()) {
            resolve(answer);
          }
        },
      };
      const cancel = (): void => {
        if (settle()) {
          kill?.();
          reject(new Error("a newer query came first"));
        }
      };
      const deadline = setTimeout(() => {
        if (settle()) {
          reject(new Error(`no answer within ${deadlineMs} ms`));
        }
      }, deadlineMs);
      deadline.unref();
      this.#unanswered.set(key, cancel);
      const target: RunTarget = {
        chatId: 0,
        threadId: undefined,
        userId,
        replyToEphemeral: undefined,
        by: `inline /${name}`,
        inline: slot,
      };
      this.#running += 1;
      void this.#runProcess(name, spec, invocation, target, (stop) => {
        kill = stop;
      })
        .then((outcome) => {
          if (settle()) {
            reject(
              new Error(
                outcome.ok && outcome.error !== undefined
                  ? outcome.error
                  : "the run ended without answering",
              ),
            );
          }
        })
        .finally(() => {
          this.#running -= 1;
        });
    });
  }

  /**
   * Runs a `pick` role's chooser (kind pick) and resolves with the holder it
   * names (the `pick` call), as soon as it names one. Rejects with the reason
   * when too much is running, the run gives no answer within its timeout, or
   * it ends without one. The answer is checked by the caller, which knows the
   * holders.
   */
  pick(
    spec: CodeCommandSpec,
    call: { user: Invocation["user"]; pick: PickInvocation },
  ): Promise<string> {
    const name = pickRunName(call.pick.role);
    if (this.#running >= MAX_CODE_RUNS) {
      return Promise.reject(new Error("too much is running"));
    }
    const stateDir = path.join(this.#deps.stateRoot, name);
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const invocation: Invocation = {
      v: 1,
      kind: "pick",
      command: name,
      args: "",
      user: call.user,
      pick: call.pick,
      stateDir,
    };
    return new Promise<string>((resolve, reject) => {
      const slot: PickSlot = {
        settled: false,
        deliver: (holder) => {
          if (!slot.settled) {
            slot.settled = true;
            resolve(holder);
          }
        },
      };
      const target: RunTarget = {
        chatId: 0,
        threadId: undefined,
        userId: call.user.id,
        replyToEphemeral: undefined,
        by: `pick of role ${call.pick.role}`,
        pick: slot,
      };
      this.#running += 1;
      void this.#runProcess(name, spec, invocation, target)
        .then((outcome) => {
          if (!slot.settled) {
            slot.settled = true;
            reject(
              new Error(
                outcome.ok && outcome.error !== undefined
                  ? outcome.error
                  : "the handler ended without naming a holder",
              ),
            );
          }
        })
        .finally(() => {
          this.#running -= 1;
        });
    });
  }

  /**
   * Runs a scheduled job's program (kind job): for the owner, whose config
   * names it, in the job's chat. Resolves when the process ended.
   */
  job(
    job: string,
    spec: CodeCommandSpec,
    scheduled: number,
    call: Pick<Invocation, "user"> & { chat: NonNullable<Invocation["chat"]>; thread?: number },
    /**
     * A job made at runtime (docs/jobs.md#jobs-made-at-runtime): the config's program it runs,
     * under whose name it runs (its folder, data and timers); unset: the job's own.
     */
    program?: JobProgram,
  ): Promise<RunOutcome> {
    const runName =
      program === undefined
        ? jobRunName(job)
        : program.kind === "job"
          ? jobRunName(program.name)
          : program.name;
    return this.run(
      runName,
      spec,
      {
        kind: "job",
        args: "",
        ...call,
        job: { name: job, scheduled: new Date(scheduled).toISOString() },
      },
      {
        chatId: call.chat.id,
        threadId: call.thread,
        userId: call.user.id,
        replyToEphemeral: undefined,
      },
      { system: true, by: `job ${job}` },
    );
  }

  /**
   * A timer a program set fired (docs/timers.md#timers-in-code): the program
   * runs again, as kind timer, like a job: as the owner, in the chat (and
   * topic) of the run that set it, with no person behind it. One set from a
   * run of an inline card runs for that card instead, with no chat: it may
   * edit the card, as the card's runs may (docs/inline.md#timers-on-a-card).
   */
  timer(
    setter: CodeTimerSetter,
    spec: CodeCommandSpec,
    timer: NonNullable<Invocation["timer"]>,
    chatType: string,
  ): Promise<RunOutcome> {
    const runName = setter.program === "job" ? jobRunName(setter.name) : setter.name;
    const card = setter.card;
    if (card !== undefined) {
      return this.run(
        runName,
        spec,
        {
          kind: "timer",
          args: "",
          user: { id: this.#deps.ownerId, access: "owner" },
          inline: {
            query: "",
            inlineMessageId: card.inlineMessageId,
            ...(card.result !== undefined && { result: card.result }),
          },
          timer,
        },
        {
          chatId: 0,
          threadId: undefined,
          userId: this.#deps.ownerId,
          replyToEphemeral: undefined,
          card: {
            inlineMessageId: card.inlineMessageId,
            poster: card.poster,
            ...(card.result !== undefined && { result: card.result }),
          },
        },
        { system: true, by: `timer ${timer.name ?? timer.id}` },
      );
    }
    return this.run(
      runName,
      spec,
      {
        kind: "timer",
        args: "",
        chat: { id: setter.chatId, type: chatType },
        ...(setter.threadId !== undefined && { thread: setter.threadId }),
        user: { id: this.#deps.ownerId, access: "owner" },
        timer,
      },
      {
        chatId: setter.chatId,
        threadId: setter.threadId,
        userId: this.#deps.ownerId,
        replyToEphemeral: undefined,
      },
      { system: true, by: `timer ${timer.name ?? timer.id}` },
    );
  }

  /**
   * Runs an app's server code for a request to one of its routes (kind
   * app-request, docs/apps.md#server-code) and resolves with its answer as
   * soon as it gives one (the `answer` call), so the page has it while the run
   * may go on (posting, say) until its timeout. Without an answer: `failed`
   * when the run ended (or failed), `timeout` when it was stopped, `busy` when
   * too much is running. The route's access and rate were checked by the apps'
   * side; the program runs in `spec.handler.dir`, the app's published folder.
   */
  appRequest(
    spec: CodeCommandSpec,
    call: {
      app: AppRequestInvocation;
      user: Invocation["user"];
      chat?: NonNullable<Invocation["chat"]>;
      thread?: number;
    },
    context: AppRunContext,
  ): Promise<AppRunOutcome> {
    if (this.#running >= MAX_CODE_RUNS) {
      return Promise.resolve({
        ok: false,
        reason: "busy",
        error: "too much is running; try again in a moment",
      });
    }
    const name = appRunName(call.app.id);
    const stateDir = path.join(this.#deps.stateRoot, name);
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const invocation: Invocation = {
      v: 1,
      kind: "app-request",
      command: name,
      args: "",
      user: call.user,
      ...(call.chat !== undefined && { chat: call.chat }),
      ...(call.thread !== undefined && { thread: call.thread }),
      app: call.app,
      stateDir,
    };
    return new Promise<AppRunOutcome>((resolve) => {
      const slot: AppSlot = {
        context,
        settled: false,
        deliver: (status, body) => {
          if (!slot.settled) {
            slot.settled = true;
            resolve({ ok: true, status, body });
          }
        },
      };
      const target: RunTarget = {
        chatId: context.openedFrom ?? 0,
        threadId: undefined,
        userId: call.user.id,
        replyToEphemeral: undefined,
        by: `app ${call.app.id}/${call.app.route}`,
        app: slot,
      };
      this.#running += 1;
      void this.#runProcess(name, spec, invocation, target)
        .then((outcome) => {
          if (!slot.settled) {
            slot.settled = true;
            const timedOut = outcome.ok && outcome.timedOut;
            resolve({
              ok: false,
              reason: timedOut ? "timeout" : "failed",
              error:
                outcome.ok && outcome.error !== undefined
                  ? outcome.error
                  : "the run ended without answering",
            });
          }
        })
        .finally(() => {
          this.#running -= 1;
        });
    });
  }

  /**
   * Records a model's answer to a push, or (`error`) why it has none: a
   * waiting push is given up at once. Throws with why it can't be.
   */
  answer(request: string, reply: CommandAnswer & { error?: string }, by?: string): string {
    this.#prunePushes();
    const pending = this.#pushes.get(request);
    if (pending === undefined) {
      throw new Error(
        `request ${request} is not waiting for an answer: unknown, already answered, or too late`,
      );
    }
    this.#pushes.delete(request);
    if (pending.timer !== undefined) {
      clearTimeout(pending.timer);
    }
    if (reply.error !== undefined) {
      this.#deps.events.info("commands.declined", "a push of a code command was not answered", {
        command: pending.command,
        by: by ?? "unknown",
        error: reply.error.slice(0, 200),
      });
      pending.resolve?.({ declined: reply.error });
      return `declined request ${request}`;
    }
    const answer: CommandAnswer = {
      ...(reply.text !== undefined && { text: reply.text }),
      ...(reply.data !== undefined && { data: reply.data }),
    };
    this.#deps.events.info("commands.answered", "a push of a code command was answered", {
      command: pending.command,
      by: by ?? "unknown",
    });
    if (pending.wait) {
      pending.resolve?.(answer);
      return `answered request ${request}; the /${pending.command} handler has it`;
    }
    if (answer.text !== undefined) {
      void this.#deps.host.sendAnswer(pending.target, answer.text).catch((error: unknown) =>
        this.#deps.events.warn("commands.answer_failed", "sending a push's answer failed", {
          command: pending.command,
          error: (error as Error).message,
        }),
      );
      return `answered request ${request}; the answer was sent to the chat`;
    }
    return `answered request ${request} (data only: nothing was sent)`;
  }

  /**
   * The attached sessions changed: an extension's ask that went to a session
   * no longer among them is given up (the extension may ask again later).
   */
  sessionsChanged(sessionIds: readonly string[]): void {
    const attached = new Set(sessionIds);
    for (const [id, pending] of this.#pushes) {
      if (pending.session !== undefined && !attached.has(pending.session)) {
        this.#pushes.delete(id);
        if (pending.timer !== undefined) {
          clearTimeout(pending.timer);
        }
        pending.resolve?.({ declined: "the session that had it detached" });
      }
    }
  }

  /**
   * An extension's task for the triage helper (`helpers.ask`,
   * docs/design/runner-extensions.md): a push that waits, in the owner's
   * private chat, named after the extension. Rejects at once when no session
   * is attached, when the session declines it, when the session it went to
   * detaches, and when no answer came within `timeoutMs` (when given: without
   * one it has no deadline, so an answer the model is working on is never
   * thrown away).
   */
  async ask(
    extension: string,
    request: { task: string; data?: unknown; model?: string; timeoutMs?: number; side?: boolean },
  ): Promise<CommandAnswer> {
    if (request.model !== undefined && !/^[\w.:-]{1,64}$/.test(request.model)) {
      throw new Error("model must be a model name, such as haiku");
    }
    if (request.data !== undefined && JSON.stringify(request.data).length > MAX_PUSH_DATA * 4) {
      throw new Error("data must be JSON of at most 128 KiB");
    }
    this.#prunePushes();
    const id = `c${randomBytes(12).toString("base64url")}`;
    const timeoutMs = request.timeoutMs;
    const deadline = timeoutMs === undefined ? undefined : this.#now() + timeoutMs;
    const chat = { id: this.#deps.ownerId, type: "private" };
    const pending: PendingPush = {
      command: extension,
      target: {
        chatId: chat.id,
        threadId: undefined,
        userId: this.#deps.ownerId,
        replyToEphemeral: undefined,
        by: `extension ${extension}`,
      },
      wait: true,
      ...(deadline !== undefined && { deadline }),
    };
    const answer = new Promise<PushOutcome>((resolve) => {
      pending.resolve = resolve;
      if (timeoutMs !== undefined) {
        pending.timer = setTimeout(() => {
          this.#pushes.delete(id);
          resolve(undefined);
        }, timeoutMs);
        pending.timer.unref();
      }
    });
    const event: CommandRequestEvent = {
      type: "command-request",
      request: id,
      command: extension,
      handler: "triage",
      ...(request.model !== undefined && { model: request.model }),
      task: request.task.slice(0, 8000),
      ...(request.data !== undefined && { data: request.data }),
      chat,
      user: { id: this.#deps.ownerId, access: "owner" },
      wait: true,
      ...(deadline !== undefined && { deadline }),
      ...(request.side === true && { side: true as const }),
    };
    const session = this.#deps.host.attachedSession?.();
    if (session !== undefined) {
      pending.session = session;
    }
    this.#pushes.set(id, pending);
    if (!this.#deps.host.notifySession(event)) {
      this.#pushes.delete(id);
      clearTimeout(pending.timer);
      throw new Error("no Claude session is connected to answer it");
    }
    const got = await answer;
    if (got === undefined) {
      throw new Error("no answer came in time");
    }
    if ("declined" in got) {
      throw new Error(`not answered: ${got.declined}`);
    }
    return got;
  }

  /** Stops every run (the switchboard stops). */
  stop(): void {
    clearInterval(this.#sweeper);
    for (const child of this.#children) {
      child.kill("SIGKILL");
    }
    for (const [id, pending] of this.#pushes) {
      if (pending.timer !== undefined) {
        clearTimeout(pending.timer);
      }
      pending.resolve?.({ declined: "the switchboard stopped" });
      this.#pushes.delete(id);
    }
  }

  /**
   * The longest line a program may write back (a call, an answer), and how its error names it:
   * the bot's upload limit, within the longest string the line can be read as.
   */
  #maxLine(): { bytes: number; text: string } {
    const upload = this.#deps.uploadMaxBytes?.() ?? DEFAULT_UPLOAD_MAX_BYTES;
    return upload <= MAX_JSON_BODY
      ? { bytes: upload, text: `${formatSize(upload)} (apps.links.upload-max-size)` }
      : {
          bytes: MAX_JSON_BODY,
          text: `${formatSize(MAX_JSON_BODY)} (the longest string Node.js reads)`,
        };
  }

  #spawn(spec: CodeCommandSpec, env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
    const { dir, run, args } = spec.handler;
    const file = path.join(dir, run);
    const node = /\.(mjs|cjs|js)$/.test(run);
    const command = node ? process.execPath : file;
    const argv = node ? [file, ...args] : args;
    if (this.#deps.spawn !== undefined) {
      return this.#deps.spawn(command, argv, dir, env);
    }
    return spawn(command, argv, { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"], shell: false });
  }

  #runProcess(
    name: string,
    spec: CodeCommandSpec,
    invocation: Invocation,
    target: RunTarget,
    started?: (kill: () => void) => void,
  ): Promise<RunOutcome> {
    // Each run is a span (docs/observability.md#traces), the child of what started it: never
    // its words, only which program, what kind of call, and how it ended.
    const tracer = this.#deps.tracer;
    const span = tracer?.start(`code ${invocation.kind}`, {
      attributes: {
        "teleclaude.code.program": name,
        "teleclaude.code.kind": invocation.kind,
        ...(invocation.app !== undefined && {
          "teleclaude.app": invocation.app.id,
          "teleclaude.app.route": invocation.app.route,
          "teleclaude.app.request": invocation.app.request,
        }),
      },
    });
    const context = span === undefined ? undefined : traceContextOf(span);
    // Built from nothing (docs/design/program-isolation.md): what any Node.js program needs, the
    // names the program's declaration lists, and the SDK's own; never the switchboard's whole
    // environment, which may hold tokens and keys.
    const env: NodeJS.ProcessEnv = {
      ...runEnvironment(this.#deps.environment ?? process.env, spec.handler.env),
      TELECLAUDE_COMMAND: name,
      TELECLAUDE_STATE_DIR: invocation.stateDir,
      ...(this.#deps.sdkPath !== undefined && { TELECLAUDE_SDK: this.#deps.sdkPath }),
      // The program's own spans, if it writes any, are the run's children.
      ...(context !== undefined && { TRACEPARENT: context.traceparent }),
      ...(context?.tracestate !== undefined && { TRACESTATE: context.tracestate }),
    };
    const start = (resolve: (outcome: RunOutcome) => void): void => {
      let child: ChildProcessWithoutNullStreams;
      try {
        child = this.#spawn(spec, env);
      } catch (error) {
        span?.fail((error as Error).message);
        span?.end();
        resolve({
          ok: true,
          exitCode: null,
          timedOut: false,
          calls: 0,
          error: (error as Error).message,
        });
        return;
      }
      this.#children.add(child);
      started?.(() => child.kill("SIGKILL"));
      let ended = false;
      let timedOut = false;
      let calls = 0;
      let stderr = "";
      // The line being read, in the chunks it came in so far.
      const pending: Buffer[] = [];
      let pendingBytes = 0;
      let overLong = false;
      const maxLine = this.#maxLine();
      let spawnError: string | undefined;
      const startedAt = this.#now();
      const write = (value: unknown): void => {
        if (ended || child.stdin.destroyed) {
          return;
        }
        child.stdin.write(`${JSON.stringify(value)}\n`);
      };
      const killTimer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS).unref();
      }, spec.limits.timeoutMs);
      killTimer.unref();
      child.stdin.on("error", () => {
        // The handler may exit without reading everything: not an error of ours.
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-STDERR_TAIL);
      });
      // Read as bytes and split at newlines (a byte no other UTF-8 character holds), each line's
      // size checked as its chunks come, so a line over the bound is never kept whole.
      const tooLong = (): void => {
        overLong = true;
        pending.length = 0;
        stderr += `\n[teleclaude: a line over ${maxLine.text}: the run was stopped]`;
        child.kill("SIGKILL");
      };
      child.stdout.on("data", (chunk: Buffer) => {
        if (overLong) {
          return;
        }
        let start = 0;
        let newline = chunk.indexOf(0x0a);
        while (newline >= 0) {
          if (pendingBytes + newline - start > maxLine.bytes) {
            tooLong();
            return;
          }
          pending.push(chunk.subarray(start, newline));
          const line = Buffer.concat(pending).toString("utf8").trim();
          pending.length = 0;
          pendingBytes = 0;
          if (line !== "") {
            calls += 1;
            void this.#onLine(name, spec, invocation, target, line, write, () => {
              const left = spec.limits.timeoutMs - (this.#now() - startedAt);
              return Math.max(0, left);
            });
          }
          start = newline + 1;
          newline = chunk.indexOf(0x0a, start);
        }
        if (start < chunk.length) {
          pending.push(chunk.subarray(start));
          pendingBytes += chunk.length - start;
          if (pendingBytes > maxLine.bytes) {
            tooLong();
          }
        }
      });
      child.on("error", (error) => {
        spawnError = error.message;
      });
      child.on("close", (exitCode) => {
        ended = true;
        clearTimeout(killTimer);
        this.#deps.events.info("commands.run_ended", `/${name} ended`, {
          command: name,
          kind: invocation.kind,
          ms: this.#now() - startedAt,
          calls,
        });
        this.#children.delete(child);
        if (this.#showing.has(target)) {
          this.#showing.delete(target);
          this.#deps.host.chatAction?.(target, undefined, 0);
        }
        const error =
          spawnError ??
          (timedOut
            ? `stopped after ${Math.round(spec.limits.timeoutMs / 1000)} s`
            : exitCode !== 0
              ? `exited with ${exitCode ?? "a signal"}${stderr.trim() === "" ? "" : `: ${stderr.trim().slice(-500)}`}`
              : undefined);
        if (error !== undefined) {
          this.#deps.events.warn("commands.run_failed", `/${name} failed`, {
            command: name,
            error,
          });
        }
        if (span !== undefined) {
          span.setAttributes({
            "teleclaude.code.calls": calls,
            ...(exitCode !== null && { "process.exit.code": exitCode }),
            ...(timedOut && { "teleclaude.code.timed_out": true }),
          });
          if (error !== undefined) {
            // The reason's start only: a failed run's standard error can hold anything.
            span.fail(
              timedOut
                ? "timeout"
                : spawnError !== undefined
                  ? "spawn"
                  : `exit ${exitCode ?? "signal"}`,
            );
          }
          span.end();
        }
        resolve({ ok: true, exitCode, timedOut, calls, ...(error !== undefined && { error }) });
      });
      write(invocation);
    };
    return new Promise<RunOutcome>((resolve) => {
      if (tracer !== undefined && span !== undefined) {
        // The run's calls (its sends' Telegram spans, say) are the span's children.
        tracer.run(span, () => start(resolve));
      } else {
        start(resolve);
      }
    });
  }

  async #onLine(
    name: string,
    spec: CodeCommandSpec,
    invocation: Invocation,
    target: RunTarget,
    line: string,
    write: (value: unknown) => void,
    timeLeft: () => number,
  ): Promise<void> {
    let message: { id?: unknown; call?: unknown; args?: unknown };
    try {
      message = JSON.parse(line);
    } catch {
      write({ ok: false, error: "every line must be one JSON object" });
      return;
    }
    const id = message.id;
    if (typeof id !== "number" && typeof id !== "string") {
      write({ ok: false, error: "a call needs an id (a number or a text)" });
      return;
    }
    if (message.call === "storage" || message.call === "appStorage") {
      // The switchboard kept programs' data once; it holds none now.
      write({
        id,
        ok: false,
        error: `${message.call} is gone: a program keeps its own data in its state folder (the SDK's tc.db() and tc.kv(); docs/apps.md#your-apps-data)`,
      });
      return;
    }
    if (
      typeof message.call !== "string" ||
      !(WIRE_CALLS as readonly string[]).includes(message.call)
    ) {
      write({ id, ok: false, error: `call must be one of ${WIRE_CALLS.join(", ")}` });
      return;
    }
    const args =
      message.args === undefined
        ? {}
        : message.args !== null && typeof message.args === "object" && !Array.isArray(message.args)
          ? (message.args as Record<string, unknown>)
          : undefined;
    if (args === undefined) {
      write({ id, ok: false, error: "args must be an object" });
      return;
    }
    try {
      const result = await this.#call(
        name,
        spec,
        invocation,
        target,
        message.call as WireCall,
        args,
        timeLeft,
      );
      write({ id, ok: true, result });
    } catch (error) {
      write({ id, ok: false, error: (error as Error).message });
    }
  }

  async #call(
    name: string,
    spec: CodeCommandSpec,
    invocation: Invocation,
    target: RunTarget,
    call: WireCall,
    args: Record<string, unknown>,
    timeLeft: () => number,
  ): Promise<unknown> {
    const result = await this.#dispatch(name, spec, invocation, target, call, args, timeLeft);
    // A message from the run ends its chat action, as a message ends Telegram's.
    if (
      this.#showing.has(target) &&
      ((call === "send" && args.to === undefined) ||
        call === "media" ||
        (call === "stickers" && args.op === "send"))
    ) {
      this.#showing.delete(target);
      this.#deps.host.chatAction?.(target, undefined, 0);
    }
    return result;
  }

  async #dispatch(
    name: string,
    spec: CodeCommandSpec,
    invocation: Invocation,
    target: RunTarget,
    call: WireCall,
    args: Record<string, unknown>,
    timeLeft: () => number,
  ): Promise<unknown> {
    if (invocation.kind === "app-request") {
      const slot = target.app;
      if (!APP_RUN_CALLS.includes(call) || slot === undefined) {
        throw new CallError(
          `${call} is not for an app's server code: it may answer, push its app's events (appPush), use its relay (relay), send, media and log`,
        );
      }
      return this.#appCall(name, target, slot, call, args);
    }
    if (APP_ONLY_CALLS.includes(call)) {
      throw new CallError(`${call} is for an app's server code (kind app-request)`);
    }
    const inlineRun =
      invocation.kind === "inline" ||
      invocation.kind === "inline-chosen" ||
      target.card !== undefined;
    if (inlineRun) {
      // A query names no chat, nor does a press on an inline card: an inline
      // run may answer the query or edit its own card, keep its stash, log,
      // and tell the owner; nothing that writes to a chat. A run of a card
      // (a press, its inline-chosen run, a timer set from those) also keeps
      // the command's timers, which then run for the card.
      if (call === "timer" && target.card === undefined) {
        throw new CallError(
          "timer is not for inline runs but those of a posted card: a press on one, or an inline-chosen run of a result with buttons",
        );
      }
      if (
        (!INLINE_RUN_CALLS.includes(call) && call !== "timer") ||
        (call === "send" && args.to !== "owner") ||
        (call === "stickers" && args.op === "send")
      ) {
        const what =
          call === "send"
            ? "send (but to the owner)"
            : call === "stickers"
              ? "a sticker send"
              : call;
        throw new CallError(
          invocation.kind === "button"
            ? `${what} is not for presses on an inline card: it names no chat`
            : invocation.kind === "timer"
              ? `${what} is not for an inline card's timer runs: it names no chat`
              : `${what} is not for inline runs: a query names no chat`,
        );
      }
    }
    if (invocation.kind === "pick") {
      // A pick names a holder; it writes to no chat but the owner's.
      if (!PICK_RUN_CALLS.includes(call) || (call === "send" && args.to !== "owner")) {
        throw new CallError(
          `${call === "send" ? "send (but to the owner)" : call} is not for pick runs: they only name a holder`,
        );
      }
    } else if (call === "pick") {
      throw new CallError("pick is for pick runs (kind pick)");
    }
    if (invocation.kind === "job" || invocation.kind === "timer") {
      const runs = invocation.kind === "job" ? "jobs" : "timer runs";
      // A card's timer run was limited to the card's calls above.
      if (target.card === undefined && !JOB_RUN_CALLS.includes(call)) {
        throw new CallError(`${call} is not for ${runs}: no person started the run`);
      }
      // Buttons on a card it edits are pressed by the card's people, as the first ones;
      // so are those of a timer run's edit of its command's own message, which
      // stay the person's whose run sent the message (host.edit checks it).
      const keys =
        call === "inline"
          ? []
          : call === "edit" && invocation.kind === "timer"
            ? ["forceReply", "ephemeral"]
            : ["buttons", "forceReply", "ephemeral"];
      for (const key of keys) {
        if (args[key] !== undefined && args[key] !== false) {
          throw new CallError(`${key} is not for ${runs}: no person started the run`);
        }
      }
    }
    const declared = spec.capabilities;
    if (declared !== undefined && call !== "log") {
      // Declared SDK usage (docs/commands.md#declared-capabilities): nothing else, nowhere else.
      if (!declared.calls.includes(call)) {
        throw new CallError(
          `${call} is not among the calls the program declares (capabilities.calls)`,
        );
      }
      if (declared.chats !== undefined && CHAT_CALLS.has(call)) {
        const chatId = call === "send" && args.to === "owner" ? this.#deps.ownerId : target.chatId;
        if (!chatDeclared(declared.chats, chatId, this.#deps.ownerId)) {
          throw new CallError(
            `${call} in chat ${chatId}: not a chat the program declares (capabilities.chats)`,
          );
        }
      }
    }
    if (
      (call === "restart" || call === "reloadConfig") &&
      invocation.user.id !== this.#deps.ownerId
    ) {
      throw new CallError(`${call} is only for runs by the bot's owner`);
    }
    switch (call) {
      case "restart":
        return this.#restart(name, target, args);
      case "reloadConfig": {
        if (this.#deps.host.reloadConfig === undefined) {
          throw new CallError("this switchboard can't reload its config");
        }
        try {
          return await this.#deps.host.reloadConfig();
        } catch (error) {
          throw new CallError((error as Error).message);
        }
      }
      case "timer": {
        const timer = this.#deps.host.timer;
        if (timer === undefined) {
          throw new CallError("this switchboard keeps no timers");
        }
        try {
          return timer(timerSetterOf(name, target), args);
        } catch (error) {
          throw new CallError((error as Error).message);
        }
      }
      case "jobs": {
        const jobs = this.#deps.host.jobs;
        if (jobs === undefined) {
          throw new CallError("this switchboard keeps no jobs made at runtime");
        }
        // A program makes jobs of its own only, whose owner is the program's (the operator's,
        // for now), under the jail's rule and its declared calls: whoever's run asks.
        const { program, name: setterName } = timerSetterOf(name, target);
        try {
          return jobs({ kind: program, name: setterName }, args);
        } catch (error) {
          throw new CallError((error as Error).message);
        }
      }
      case "pick": {
        if (target.pick === undefined || target.pick.settled) {
          throw new CallError("the holder was already named, or the run took too long");
        }
        const holder = requireText(args.holder, "holder", 200);
        target.pick.deliver(holder);
        return {};
      }
      case "inline":
        return this.#inline(name, invocation, target, args);
      case "send":
        return this.#send(name, invocation, target, args);
      case "dialog":
        return this.#dialog(name, spec, invocation, target, args);
      case "edit": {
        const messageId = requireId(args.message, "message");
        const summary = await this.#deps.host.edit(target, messageId, {
          ...(args.text !== undefined && { text: requireText(args.text, "text", 4096) }),
          ...formatOf(args),
          ...buttonsOf(name, args),
          ...(args.removeButtons === true && { removeButtons: true }),
          ...(invocation.kind === "timer" && args.buttons !== undefined && { inheritFrom: name }),
        });
        return { summary };
      }
      case "react": {
        const messageId = requireId(args.message, "message");
        if (args.emoji !== undefined && typeof args.emoji !== "string") {
          throw new CallError("emoji must be a reaction emoji (or left out to clear it)");
        }
        await this.#deps.host.react(target, messageId, args.emoji as string | undefined);
        return {};
      }
      case "media": {
        const parsed = filesOf(args);
        const caption =
          args.caption === undefined ? undefined : requireText(args.caption, "caption", 1024);
        const { where, choice } = await this.#topicTarget(name, target, args);
        const reply = replyOf(args, invocation);
        const sent = await this.#replying(where, target, reply.replyTo, (replyTo) =>
          this.#deps.host.media(where, parsed, {
            ...(caption !== undefined && { caption }),
            ...formatOf(args),
            ...buttonsOf(name, args),
            ...(args.silent === true && { silent: true }),
            ...(replyTo !== undefined && { replyTo }),
          }),
        );
        this.#noteSent(name, target, sent.result.messages);
        return withWhere(sent.result, choice, sent.note);
      }
      case "delete": {
        const ids = Array.isArray(args.messages) ? args.messages : [args.message];
        if (ids.length < 1 || ids.length > 100) {
          throw new CallError("give message, or messages: 1 to 100 ids");
        }
        return {
          summary: await this.#deps.host.delete(
            target,
            ids.map((id) => requireId(id, "message")),
          ),
        };
      }
      case "history": {
        const last = args.last ?? 20;
        if (
          typeof last !== "number" ||
          !Number.isSafeInteger(last) ||
          last < 1 ||
          last > MAX_HISTORY
        ) {
          throw new CallError(`last must be from 1 to ${MAX_HISTORY}`);
        }
        return this.#deps.host.history(target, last);
      }
      case "push":
        return this.#push(name, invocation, target, args, timeLeft);
      case "stickers":
        return this.#stickers(name, invocation, target, args);
      case "chatAction":
        return this.#chatAction(target, args);
      case "log": {
        const text = requireText(args.text, "text", 2000);
        this.#deps.events.info("commands.log", text, { command: name });
        return {};
      }
    }
  }

  /**
   * A call of an app's server code: its answer to the page, its app's live
   * events (the apps' side checks them, for that app only), and
   * posts to the chats the app may post to.
   */
  async #appCall(
    name: string,
    target: RunTarget,
    slot: AppSlot,
    call: WireCall,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    switch (call) {
      case "answer": {
        if (slot.settled) {
          throw new CallError("the request was answered already (or its run took too long)");
        }
        const status = args.status ?? 200;
        if (
          typeof status !== "number" ||
          !(ANSWER_STATUSES as readonly number[]).includes(status)
        ) {
          throw new CallError(`status must be one of ${ANSWER_STATUSES.join(", ")}`);
        }
        const body = args.body ?? {};
        const size = Buffer.byteLength(JSON.stringify(body));
        if (size > MAX_ANSWER_BYTES) {
          throw new CallError(`body is ${size} bytes as JSON; at most ${MAX_ANSWER_BYTES}`);
        }
        slot.deliver(status, body);
        return {};
      }
      case "appPush":
        return this.#appContext(() => slot.context.push(args));
      case "relay":
        return this.#appContext(() => slot.context.relay(args));
      case "log": {
        const text = requireText(args.text, "text", 2000);
        this.#deps.events.info("commands.log", text, { command: name });
        return {};
      }
      case "send":
      case "media": {
        for (const key of ["to", "topic", "ephemeral", "forceReply", "once"]) {
          if (args[key] !== undefined && args[key] !== false) {
            throw new CallError(
              `${key} is not for an app's server code: give chat and thread (a topic's id)`,
            );
          }
        }
        const where = this.#appWhere(target, slot, args);
        const buttons = appButtonsOf(args);
        const replyTo = args.reply === undefined ? undefined : requireId(args.reply, "reply");
        if (call === "send") {
          const text = requireText(args.text, "text", 4096 * 4);
          return this.#deps.host.send(where, text, {
            ...formatOf(args),
            ...buttons,
            ...(args.silent === true && { silent: true }),
            ...(replyTo !== undefined && { replyTo }),
          });
        }
        const files = appFilesOf(args, slot.context);
        const caption =
          args.caption === undefined ? undefined : requireText(args.caption, "caption", 1024);
        return this.#deps.host.media(where, files, {
          ...(caption !== undefined && { caption }),
          ...formatOf(args),
          ...buttons,
          ...(args.silent === true && { silent: true }),
          ...(replyTo !== undefined && { replyTo }),
        });
      }
      default:
        throw new CallError(`${call} is not for an app's server code`);
    }
  }

  /** Runs one of the apps' side's checks, its refusal as the call's error. */
  async #appContext(fn: () => Promise<unknown>): Promise<unknown> {
    try {
      return await fn();
    } catch (error) {
      throw new CallError((error as Error).message);
    }
  }

  /**
   * Where an app's post goes: `chat` (default: the chat it was opened from,
   * when its link or Telegram said) and `thread` (default, in that chat: the
   * topic its link was posted in), if the app may post there.
   */
  #appWhere(target: RunTarget, slot: AppSlot, args: Record<string, unknown>): RunTarget {
    const chat = args.chat ?? slot.context.openedFrom;
    if (chat === undefined) {
      throw new CallError(
        "give chat: neither its link nor Telegram said which chat the app was opened from (list the chats it posts to in its manifest's send)",
      );
    }
    if (typeof chat !== "number" || !Number.isSafeInteger(chat) || chat === 0) {
      throw new CallError("chat must be a Telegram chat id");
    }
    const thread =
      args.thread ?? (chat === slot.context.openedFrom ? slot.context.openedIn : undefined);
    if (
      thread !== undefined &&
      (typeof thread !== "number" || !Number.isSafeInteger(thread) || thread <= 0)
    ) {
      throw new CallError("thread must be a topic's id");
    }
    if (!slot.context.maySend(chat, thread as number | undefined)) {
      throw new CallError(
        `this app may not post to ${chat}${thread === undefined ? "" : ` (topic ${thread})`}: only to the chat it was opened from, and the chats and topics its manifest's send lists`,
      );
    }
    return {
      chatId: chat,
      threadId: thread as number | undefined,
      userId: target.userId,
      replyToEphemeral: undefined,
      by: target.by,
    };
  }

  /**
   * `restart` (the owner's runs only): the switchboard restarts and reports
   * back, editing `message` (of the run's chat) to `text` and "Restarted ✓",
   * and running the command again as kind `restarted` with `data`. On success
   * the run ends with the switchboard and gets no answer.
   */
  async #restart(name: string, target: RunTarget, args: Record<string, unknown>): Promise<unknown> {
    const restart = this.#deps.host.restart;
    if (restart === undefined) {
      throw new CallError("this switchboard can't be restarted by a command");
    }
    const reason =
      args.reason === undefined ? `/${name} asked` : requireText(args.reason, "reason", 200);
    const format = formatOf(args).format ?? "plain";
    if (format !== "plain" && format !== "html") {
      throw new CallError("format must be plain or html for a restart's text");
    }
    const text = args.text === undefined ? undefined : requireText(args.text, "text", 4096);
    const notice: CommandRestartNotice = {
      chatId: target.chatId,
      ...(target.threadId !== undefined && { threadId: target.threadId }),
      ...(args.message !== undefined && { messageId: requireId(args.message, "message") }),
      ...(text !== undefined && { html: format === "html" ? text : escapeHtml(text) }),
      ...(args.data !== undefined && { data: args.data }),
    };
    try {
      await restart(name, reason, notice);
    } catch (error) {
      throw new CallError(`the restart failed: ${(error as Error).message}`);
    }
    return {};
  }

  /**
   * `send`: to the run's own chat, or with `to: "owner"` to the bot owner's
   * private chat (text only, OWNER_NOTICE_LIMIT an hour, any command). With
   * `topic`, in the topic of that name where the chat has topics; the result
   * says where it went (`thread`) and why not, when it didn't (`note`).
   */
  async #send(
    name: string,
    invocation: Invocation,
    target: RunTarget,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (args.thread !== undefined) {
      throw new CallError("give topic (a topic's name), not thread");
    }
    if (args.to !== undefined && args.to !== "owner") {
      throw new CallError('to must be "owner" (or left out for the run\'s own chat)');
    }
    const toOwner = args.to === "owner";
    const topic = args.topic === undefined ? undefined : topicNameOf(args.topic);
    const notWith = toOwner
      ? (["buttons", "reply", "ephemeral", "once", "forceReply"] as const)
      : topic !== undefined
        ? (["ephemeral"] as const)
        : ([] as const);
    for (const key of notWith) {
      if (args[key] !== undefined && args[key] !== false) {
        throw new CallError(
          `${key} is not for ${toOwner ? "messages to the owner" : "messages to a topic"}`,
        );
      }
    }
    const forceReply = toOwner ? undefined : forceReplyOf(args);
    const text = requireText(args.text, "text", toOwner ? 4096 : 4096 * 4);
    if (toOwner) {
      this.#countOwnerSend(name);
    }
    const chatId = toOwner ? this.#deps.ownerId : target.chatId;
    let threadId = toOwner ? undefined : target.threadId;
    let choice: TopicChoice | undefined;
    if (topic !== undefined) {
      const choose = this.#deps.host.topic;
      if (choose === undefined) {
        throw new CallError("this switchboard cannot send to topics");
      }
      choice = await choose(chatId, topic, this.#mayCreateTopic(name));
      if (choice.created === true) {
        this.#topicsMade.get(name)?.push(this.#now());
      }
      threadId = choice.threadId ?? threadId;
    }
    const where: RunTarget = toOwner
      ? { chatId, threadId, userId: target.userId, replyToEphemeral: undefined, by: target.by }
      : { ...target, threadId };
    const reply = toOwner ? {} : replyOf(args, invocation);
    // A prompt in a group opens only for the person the run is for: Telegram's
    // `selective` names the sender of the message it replies to, so it replies
    // to theirs (the command, or the answer it took) unless told otherwise.
    // With no message of theirs to reply to (a press), the prompt mentions them.
    const personal = personalMessageOf(invocation);
    const group = invocation.chat !== undefined && invocation.chat.type !== "private";
    if (
      forceReply !== undefined &&
      group &&
      reply.replyTo === undefined &&
      personal !== undefined
    ) {
      reply.replyTo = personal;
    }
    const selective = forceReply !== undefined && group;
    const mention =
      selective && (personal === undefined || reply.replyTo !== personal)
        ? {
            userId: target.userId,
            name: invocation.user.name ?? invocation.user.username ?? "you",
          }
        : undefined;
    const sent = await this.#replying(where, target, reply.replyTo, (replyTo) =>
      this.#deps.host.send(where, text, {
        ...formatOf(args),
        ...(!toOwner && buttonsOf(name, args)),
        ...(!toOwner && args.once === true && { once: true }),
        ...(args.silent === true && { silent: true }),
        ...(!toOwner && args.ephemeral === true && { ephemeral: true }),
        ...(replyTo !== undefined && { replyTo }),
        ...(forceReply !== undefined && {
          forceReply: {
            ...(forceReply.placeholder !== undefined && { placeholder: forceReply.placeholder }),
            ...(selective && { selective: true }),
          },
        }),
        ...(mention !== undefined && { mention }),
      }),
    );
    if (!toOwner) {
      this.#noteSent(name, target, sent.result.messages);
    }
    const promptId = forceReply === undefined ? undefined : sent.result.messages.at(-1);
    if (promptId !== undefined) {
      target.prompt = promptId;
      const open = this.#runDialog(name, target);
      if (open !== undefined) {
        this.#deps.dialogs?.prompt(open.id, promptId);
      }
    }
    return withWhere(sent.result, choice, sent.note);
  }

  /**
   * Ties what a run sent in its chat to the run's dialog, so a press on
   * a button under one of them is that dialog's (`concurrent`).
   */
  #noteSent(name: string, target: RunTarget, messageIds: number[]): void {
    const open = this.#runDialog(name, target);
    if (open !== undefined) {
      this.#deps.dialogs?.sent(open.id, messageIds);
    }
  }

  /**
   * The run's dialog: the one it is in (a message or end run, or one it
   * opened), else the command's newest with the run's person here.
   */
  #runDialog(name: string, target: RunTarget): Dialog | undefined {
    const dialogs = this.#deps.dialogs;
    if (dialogs === undefined) {
      return undefined;
    }
    if (target.dialog !== undefined) {
      const own = dialogs.byId(target.dialog);
      return own?.command === name && own.userId === target.userId ? own : undefined;
    }
    const key = dialogKeyOf(target);
    return key === undefined ? undefined : dialogs.newestOf(name, key);
  }

  /**
   * `dialog`: `{op: "start", state?, timeout?}` opens (or replaces) the
   * command's dialog with the run's person in its chat and topic;
   * `{op: "set", state}` replaces its state; `{op: "end"}` ends it, with no
   * end run.
   */
  #dialog(
    name: string,
    spec: CodeCommandSpec,
    invocation: Invocation,
    target: RunTarget,
    args: Record<string, unknown>,
  ): unknown {
    const dialogs = this.#deps.dialogs;
    if (dialogs === undefined) {
      throw new CallError("this switchboard keeps no dialogues");
    }
    const key = dialogKeyOf(target);
    if (
      key === undefined ||
      invocation.chat === undefined ||
      invocation.kind === "inline" ||
      invocation.kind === "inline-chosen" ||
      invocation.kind === "pick"
    ) {
      throw new CallError("dialogues are for runs in a chat, for a person");
    }
    switch (args.op) {
      case "start": {
        if (invocation.kind === "dialog-end") {
          throw new CallError("a dialogue's end run cannot start another one there");
        }
        const timeout = args.timeout ?? DIALOG_DEFAULT_TIMEOUT_S;
        if (
          typeof timeout !== "number" ||
          !Number.isSafeInteger(timeout) ||
          timeout < DIALOG_MIN_TIMEOUT_S ||
          timeout > DIALOG_MAX_TIMEOUT_S
        ) {
          throw new CallError(
            `timeout must be whole seconds from ${DIALOG_MIN_TIMEOUT_S} to ${DIALOG_MAX_TIMEOUT_S}`,
          );
        }
        const state = stateOf(args);
        const opened = dialogs.start(name, key, {
          chatType: invocation.chat.type,
          user: {
            ...(invocation.user.name !== undefined && { name: invocation.user.name }),
            ...(invocation.user.username !== undefined && { username: invocation.user.username }),
          },
          ...(state !== undefined && { state }),
          timeoutMs: timeout * 1000,
          ...(target.prompt !== undefined && { prompt: target.prompt }),
          ...(spec.dialog !== undefined && { mode: spec.dialog }),
        });
        // The run's dialog is the one it opened from here on.
        target.dialog = opened.id;
        return {
          id: opened.id,
          started: new Date(opened.startedAt).toISOString(),
          expires: new Date(opened.expiresAt).toISOString(),
        };
      }
      case "set": {
        if (!("state" in args)) {
          throw new CallError("give state (any JSON value)");
        }
        const open = this.#runDialog(name, target);
        if (open === undefined || !dialogs.set(open.id, stateOf(args))) {
          throw new CallError(`no dialogue of /${name} is open here`);
        }
        return {};
      }
      case "end": {
        const open = this.#runDialog(name, target);
        return { ended: open !== undefined && dialogs.end(open.id) };
      }
      default:
        throw new CallError("op must be start, set or end");
    }
  }

  /**
   * Where a media or sticker send of the run's own chat goes: with `topic`,
   * the topic of that name where the chat has topics (made when the command
   * may), else the run's own thread with the choice's note.
   */
  async #topicTarget(
    name: string,
    target: RunTarget,
    args: Record<string, unknown>,
  ): Promise<{ where: RunTarget; choice?: TopicChoice }> {
    if (args.topic === undefined) {
      return { where: target };
    }
    const topic = topicNameOf(args.topic);
    if (args.ephemeral !== undefined && args.ephemeral !== false) {
      throw new CallError("ephemeral is not for messages to a topic");
    }
    const choose = this.#deps.host.topic;
    if (choose === undefined) {
      throw new CallError("this switchboard cannot send to topics");
    }
    const choice = await choose(target.chatId, topic, this.#mayCreateTopic(name));
    if (choice.created === true) {
      this.#topicsMade.get(name)?.push(this.#now());
    }
    return { where: { ...target, threadId: choice.threadId ?? target.threadId }, choice };
  }

  /**
   * Sends with a reply. A reply into another topic than the command's own
   * (Bot API 7.0 allows replies across a forum's topics) that Telegram
   * refuses is sent again without it, with a note: the message matters more
   * than the reply.
   */
  async #replying<T>(
    where: RunTarget,
    from: RunTarget,
    replyTo: number | undefined,
    send: (replyTo: number | undefined) => Promise<T>,
  ): Promise<{ result: T; note?: string }> {
    const crossing = replyTo !== undefined && where.threadId !== from.threadId;
    if (!crossing) {
      return { result: await send(replyTo) };
    }
    try {
      return { result: await send(replyTo) };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      this.#deps.events.warn("commands.reply_across_topics", `sent without the reply: ${why}`, {
        chat_id: where.chatId,
      });
      return {
        result: await send(undefined),
        note: "sent without the reply: Telegram refused a reply across topics",
      };
    }
  }

  #countOwnerSend(name: string): void {
    const now = this.#now();
    const recent = (this.#ownerSends.get(name) ?? []).filter(
      (at) => now - at < OWNER_NOTICE_WINDOW_MS,
    );
    if (recent.length >= OWNER_NOTICE_LIMIT) {
      this.#ownerSends.set(name, recent);
      throw new CallError(
        `/${name} sent the owner ${OWNER_NOTICE_LIMIT} messages this hour; try again later`,
      );
    }
    recent.push(now);
    this.#ownerSends.set(name, recent);
  }

  /** Whether the command may create another topic this hour (and keeps the count trimmed). */
  #mayCreateTopic(name: string): boolean {
    const now = this.#now();
    const recent = (this.#topicsMade.get(name) ?? []).filter(
      (at) => now - at < OWNER_NOTICE_WINDOW_MS,
    );
    this.#topicsMade.set(name, recent);
    return recent.length < TOPIC_CREATE_LIMIT;
  }

  /** A chat action in the run's own chat: `{action, durationMs?}`, or `{stop: true}`. */
  #chatAction(target: RunTarget, args: Record<string, unknown>): unknown {
    const show = this.#deps.host.chatAction;
    if (show === undefined) {
      throw new CallError("this switchboard cannot show chat actions");
    }
    if (args.stop === true || args.action === undefined || args.action === null) {
      this.#showing.delete(target);
      show(target, undefined, 0);
      return {};
    }
    if (!isChatAction(args.action)) {
      throw new CallError(`action must be one of ${CHAT_ACTIONS.join(", ")} (or stop: true)`);
    }
    const ms = args.durationMs ?? CHAT_ACTION_DEFAULT_MS;
    if (
      typeof ms !== "number" ||
      !Number.isSafeInteger(ms) ||
      ms < 1000 ||
      ms > CHAT_ACTION_MAX_MS
    ) {
      throw new CallError(`durationMs must be from 1000 to ${CHAT_ACTION_MAX_MS}`);
    }
    this.#showing.add(target);
    show(target, args.action, ms);
    return {};
  }

  async #push(
    name: string,
    invocation: Invocation,
    target: RunTarget,
    args: Record<string, unknown>,
    timeLeft: () => number,
  ): Promise<unknown> {
    if (!reachesSession(invocation)) {
      // A run for someone whose message here would reach no session (a command
      // open to anyone; group-only access in a private chat): no AI for them.
      throw new CallError(
        "push is not for runs by people whose messages here don't reach a session: they never reach a model",
      );
    }
    const to = args.to;
    if (typeof to !== "string" || !(PUSH_TARGETS as readonly string[]).includes(to)) {
      throw new CallError(`to must be one of ${PUSH_TARGETS.join(", ")}`);
    }
    const task = requireText(args.task, "task", 8000);
    if (
      args.model !== undefined &&
      (typeof args.model !== "string" || !/^[\w.:-]{1,64}$/.test(args.model))
    ) {
      throw new CallError("model must be a model name, such as haiku");
    }
    if (args.model !== undefined && to === "agent") {
      throw new CallError("model is for triage and delegate: the agent is the session itself");
    }
    if (args.data !== undefined && JSON.stringify(args.data).length > MAX_PUSH_DATA * 4) {
      throw new CallError("data must be JSON of at most 128 KiB");
    }
    const wait = args.wait === true;
    const left = timeLeft();
    if (wait && left < 2000) {
      throw new CallError("too little of the run's time is left to wait for an answer");
    }
    this.#prunePushes();
    const request = `c${randomBytes(12).toString("base64url")}`;
    const deadline = this.#now() + (wait ? left - 1000 : PUSH_ANSWER_TTL_MS);
    const pending: PendingPush = { command: name, target, wait, deadline };
    const answer = new Promise<PushOutcome>((resolve) => {
      if (wait) {
        pending.resolve = resolve;
        pending.timer = setTimeout(() => {
          this.#pushes.delete(request);
          resolve(undefined);
        }, left - 1000);
        pending.timer.unref();
      } else {
        resolve(undefined);
      }
    });
    this.#pushes.set(request, pending);
    const event: CommandRequestEvent = {
      type: "command-request",
      request,
      command: name,
      handler: to as PushTarget,
      ...(typeof args.model === "string" && { model: args.model }),
      task,
      ...(args.data !== undefined && { data: args.data }),
      chat: invocation.chat as NonNullable<Invocation["chat"]>,
      ...(invocation.thread !== undefined && { thread: invocation.thread }),
      user: { id: invocation.user.id, access: invocation.user.access },
      wait,
      deadline,
    };
    if (!this.#deps.host.notifySession(event)) {
      this.#pushes.delete(request);
      if (pending.timer !== undefined) {
        clearTimeout(pending.timer);
      }
      throw new CallError("no Claude session is connected to answer it");
    }
    if (!wait) {
      return { request };
    }
    const got = await answer;
    if (got === undefined) {
      throw new CallError("no answer came in time");
    }
    if ("declined" in got) {
      throw new CallError(`not answered: ${got.declined}`);
    }
    return { request, ...got };
  }

  async #stickers(
    name: string,
    invocation: Invocation,
    target: RunTarget,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (args.kind === "stash") {
      return this.#stash(name, args);
    }
    const stickers = this.#deps.host.stickers;
    if (stickers === undefined) {
      throw new CallError("this switchboard has no sticker operations yet");
    }
    // Scoped to the run's chat: a send or a source message elsewhere is refused.
    for (const key of ["chatId", "chat"]) {
      if (args[key] !== undefined && args[key] !== target.chatId) {
        throw new CallError("a command's sticker calls stay in the chat it was run in");
      }
    }
    const source = args.source as Record<string, unknown> | undefined;
    if (
      source !== undefined &&
      source !== null &&
      typeof source === "object" &&
      "messageId" in source
    ) {
      if (source.chatId !== undefined && source.chatId !== target.chatId) {
        throw new CallError("a sticker's source message must be in the command's chat");
      }
    }
    const sends = args.kind === "pack" && args.op === "send";
    if (!sends) {
      for (const key of ["topic", "reply"]) {
        if (args[key] !== undefined) {
          throw new CallError(`${key} is only for sending a sticker (kind pack, op send)`);
        }
      }
    }
    if (sends && args.topic !== undefined && args.threadId !== undefined) {
      throw new CallError("give topic (a topic's name) or threadId, not both");
    }
    if (args.replyTo !== undefined) {
      throw new CallError("give reply (true for the command's message, or a message id)");
    }
    const { where, choice } = sends
      ? await this.#topicTarget(name, target, args)
      : { where: target, choice: undefined };
    const reply = sends ? replyOf(args, invocation) : {};
    const thread = args.threadId === undefined ? where.threadId : args.threadId;
    const action: Record<string, unknown> = {
      ...args,
      ...(sends && { chatId: target.chatId }),
      ...(sends && thread !== undefined && { threadId: thread }),
      ...(source !== undefined &&
        source !== null &&
        typeof source === "object" &&
        "messageId" in source && { source: { ...source, chatId: target.chatId } }),
    };
    delete action.chat;
    delete action.topic;
    delete action.reply;
    const actor = {
      userId: invocation.user.id,
      owner: invocation.user.id === this.#deps.ownerId,
      by: target.by,
    };
    const sent = await this.#replying(
      { ...where, threadId: thread as number | undefined },
      target,
      reply.replyTo,
      (replyTo) => stickers({ ...action, ...(replyTo !== undefined && { replyTo }) }, actor),
    );
    return sends ? withWhere(sent.result, choice, sent.note) : sent.result;
  }

  /**
   * `stickers` with `kind: "stash"`: stickers and photos kept for inline
   * answers. `add` makes a picture file a sticker (or, with `as: "photo"`,
   * takes it as a photo) and hands it to Telegram, returning an opaque id;
   * `drop` forgets one; `list` gives the command's ids.
   */
  async #stash(name: string, args: Record<string, unknown>): Promise<unknown> {
    const stash = this.#deps.host.stash;
    if (stash === undefined) {
      throw new CallError("this switchboard keeps no stashed stickers");
    }
    switch (args.op) {
      case "add": {
        const source = args.source as Record<string, unknown> | undefined;
        const file = typeof source === "string" ? source : source?.path;
        if (typeof file !== "string" || !path.isAbsolute(file)) {
          throw new CallError("source must be a picture file: {path} (absolute)");
        }
        const as = args.as ?? "sticker";
        if (as !== "sticker" && as !== "photo") {
          throw new CallError("as must be sticker or photo");
        }
        try {
          return await stash.add(name, file, as);
        } catch (error) {
          throw new CallError((error as Error).message);
        }
      }
      case "drop": {
        if (typeof args.id !== "string") {
          throw new CallError("id must be a stashed sticker's id");
        }
        return { dropped: stash.drop(name, args.id) };
      }
      case "list":
        return { stickers: stash.list(name) };
      default:
        throw new CallError("op must be add, drop or list (kind stash)");
    }
  }

  /**
   * `inline`: an inline run's answer, once. Results are articles (a text to
   * post) or stashed stickers, each with an id of the handler's (the
   * inline-chosen run gets it back) and optional link or switch-inline
   * buttons under what is posted.
   */
  async #inline(
    name: string,
    invocation: Invocation,
    target: RunTarget,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const op = args.op ?? "answer";
    if (op === "editText" || op === "editMarkup") {
      return this.#editCard(name, target, op, args);
    }
    if (op !== "answer") {
      throw new CallError("op must be answer, editText or editMarkup");
    }
    if (invocation.kind !== "inline" || target.inline === undefined) {
      throw new CallError("inline is for inline runs (kind inline)");
    }
    if (target.inline.settled) {
      throw new CallError("the query was already answered, or the answer came too late");
    }
    const cards = this.#deps.host.inlineCards;
    const poster = invocation.user.id;
    const answer = inlineAnswerOf(
      args,
      (id) => this.#deps.host.stash?.file(name, id),
      cards === undefined
        ? undefined
        : (result) => (button) => cards.mint({ command: name, poster, result, ...button }),
    );
    target.inline.deliver(answer);
    return { results: answer.results.length };
  }

  /**
   * `inline` with op `editText` or `editMarkup`: edits the run's own inline
   * card (a press on it, or the inline-chosen run of a posted result with
   * buttons), never another; new callback buttons are tokens of this command
   * for the card's poster, pressable as the first ones.
   */
  async #editCard(
    name: string,
    target: RunTarget,
    op: "editText" | "editMarkup",
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const card = target.card;
    if (card === undefined) {
      throw new CallError(
        `inline.${op} is for runs of an inline card: a press on one, or an inline-chosen run of a posted result with buttons (feedback on)`,
      );
    }
    const cards = this.#deps.host.inlineCards;
    if (cards === undefined) {
      throw new CallError("this switchboard keeps no inline cards");
    }
    const mint = (button: { label: string; text: string; toast?: string }): string =>
      cards.mint({
        command: name,
        poster: card.poster,
        ...(card.result !== undefined && { result: card.result }),
        ...button,
      });
    if (op === "editMarkup") {
      const buttons = args.buttons;
      const markup =
        buttons === null || buttons === undefined
          ? { inline_keyboard: [] }
          : (inlineButtonsOf(buttons, "buttons", mint).reply_markup as InlineMarkup);
      await cards.edit(card.inlineMessageId, { markup });
      return {};
    }
    if (args.buttons !== undefined && args.removeButtons === true) {
      throw new CallError("give buttons or removeButtons, not both");
    }
    const text = requireText(args.text, "text", 4096);
    const format = formatOf(args).format ?? "plain";
    let message: { text: string; entities: unknown[] };
    try {
      message = formatText(text, format);
    } catch (error) {
      throw new CallError(`text: ${(error as Error).message}`);
    }
    if (message.text.length > 4096) {
      throw new CallError("the new text is longer than one Telegram message (4096 characters)");
    }
    const markup =
      args.buttons !== undefined
        ? (inlineButtonsOf(args.buttons, "buttons", mint).reply_markup as InlineMarkup)
        : args.removeButtons === true
          ? { inline_keyboard: [] }
          : undefined;
    await cards.edit(card.inlineMessageId, {
      text: message,
      ...(markup !== undefined && { markup }),
    });
    return {};
  }

  #prunePushes(): void {
    const now = this.#now();
    for (const [id, pending] of this.#pushes) {
      if (!pending.wait && pending.deadline !== undefined && pending.deadline <= now) {
        this.#pushes.delete(id);
      }
    }
  }
}

function requireText(value: unknown, what: string, max: number): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new CallError(`${what} must be a non-empty text of up to ${max} characters`);
  }
  return value;
}

function requireId(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new CallError(`${what} must be a message id`);
  }
  return value;
}

function formatOf(args: Record<string, unknown>): { format?: TextFormat } {
  const format = args.format;
  if (format === undefined) {
    return {};
  }
  if (format !== "plain" && format !== "markdown" && format !== "html") {
    throw new CallError("format must be plain, markdown or html");
  }
  return { format };
}

/** The handler's buttons, their labels tied to the command (presses come back to it, never to the session). */
function buttonsOf(command: string, args: Record<string, unknown>): { buttons?: ButtonRows } {
  if (args.buttons === undefined) {
    return {};
  }
  let rows: ButtonRows;
  try {
    rows = parseButtons(args.buttons);
  } catch (error) {
    throw new CallError((error as Error).message);
  }
  return {
    buttons: rows.map((row) =>
      row.map((button) =>
        "url" in button || "copy" in button || "app" in button || "approve" in button
          ? button
          : { ...button, label: codeButtonLabel(command, button.label ?? button.text) },
      ),
    ),
  };
}

/**
 * An app's server code's buttons: links, copy buttons and app buttons only. A
 * callback button would have nobody to answer it (no command, no session).
 */
function appButtonsOf(args: Record<string, unknown>): { buttons?: ButtonRows } {
  if (args.buttons === undefined) {
    return {};
  }
  let rows: ButtonRows;
  try {
    rows = parseButtons(args.buttons);
  } catch (error) {
    throw new CallError((error as Error).message);
  }
  for (const row of rows) {
    for (const button of row) {
      if (!("url" in button || "copy" in button || "app" in button)) {
        throw new CallError(
          "an app's server code may send link, copy and app buttons only: a pressed button would have nobody to answer it",
        );
      }
    }
  }
  return { buttons: rows };
}

/** A media call's files: 1 to 10, by absolute path, each with an optional kind. */
function filesOf(args: Record<string, unknown>): { path: string; kind?: string }[] {
  const files = args.files;
  if (!Array.isArray(files) || files.length < 1 || files.length > 10) {
    throw new CallError("files must list 1 to 10 files: {path, kind?}");
  }
  return files.map((file) => {
    const entry = typeof file === "string" ? { path: file } : (file as Record<string, unknown>);
    if (typeof entry.path !== "string" || !path.isAbsolute(entry.path)) {
      throw new CallError("each file needs an absolute path");
    }
    if (entry.kind !== undefined && typeof entry.kind !== "string") {
      throw new CallError("kind must be photo, document, video, audio, voice or animation");
    }
    return { path: entry.path, ...(typeof entry.kind === "string" && { kind: entry.kind }) };
  });
}

/**
 * An app's server code's files: absolute paths, as `filesOf` takes them, or `{ result, index }`
 * of its own app's kept model results (the index 0-based, as images inputs take it), resolved
 * here so the program never learns where they are kept.
 */
function appFilesOf(
  args: Record<string, unknown>,
  context: AppRunContext,
): { path: string; kind?: string }[] {
  const files = args.files;
  if (!Array.isArray(files) || files.length < 1 || files.length > 10) {
    throw new CallError("files must list 1 to 10 files: {path, kind?} or {result, index, kind?}");
  }
  return files.map((file) => {
    if (typeof file !== "object" || file === null || !("result" in file)) {
      return filesOf({ files: [file] })[0] as { path: string; kind?: string };
    }
    const entry = file as Record<string, unknown>;
    if (entry.path !== undefined) {
      throw new CallError("a file is either a path or a { result, index }, not both");
    }
    if (typeof entry.result !== "string" || entry.result === "") {
      throw new CallError("result must be the id of one of the app's results");
    }
    if (typeof entry.index !== "number" || !Number.isSafeInteger(entry.index) || entry.index < 0) {
      throw new CallError("index must be an image's position in its result, from 0");
    }
    if (entry.kind !== undefined && typeof entry.kind !== "string") {
      throw new CallError("kind must be photo, document, video, audio, voice or animation");
    }
    const found = context.resultFile(entry.result, entry.index);
    if (found === undefined) {
      throw new CallError(
        `no image ${entry.index} in the app's result ${entry.result} (or it is no longer kept)`,
      );
    }
    return { path: found, ...(typeof entry.kind === "string" && { kind: entry.kind }) };
  });
}

/** A topic's name: 1 to 128 characters on one line. */
function topicNameOf(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.trim().length > 128 ||
    /[\r\n]/.test(value)
  ) {
    throw new CallError("topic must be a topic's name: 1 to 128 characters on one line");
  }
  return value.trim();
}

/**
 * A send's result with where it went: `thread` when a named topic was found
 * or made, `note` (joined with the send's own) when it went elsewhere or
 * without its reply.
 */
function withWhere<T>(result: T, choice: TopicChoice | undefined, extra?: string): T {
  const own =
    result !== null && typeof result === "object" && "note" in result
      ? (result as { note?: unknown }).note
      : undefined;
  const notes = [choice?.note, typeof own === "string" ? own : undefined, extra].filter(
    (one): one is string => one !== undefined,
  );
  if (choice?.threadId === undefined && notes.length === 0) {
    return result;
  }
  return {
    ...(result as object),
    ...(choice?.threadId !== undefined && { thread: choice.threadId }),
    ...(notes.length > 0 && { note: notes.join("; ") }),
  } as T;
}

/** The run's chat, topic and person, for its dialog; none for runs with no chat or person. */
function dialogKeyOf(target: RunTarget): DialogKey | undefined {
  if (target.chatId === 0 || target.userId <= 0) {
    return undefined;
  }
  return { chatId: target.chatId, threadId: target.threadId, userId: target.userId };
}

/** The person's own message the run is for: the command, or the answer a dialog took. */
function personalMessageOf(invocation: Invocation): number | undefined {
  return invocation.kind === "command" || invocation.kind === "dialog-message"
    ? invocation.message
    : undefined;
}

/** `forceReply`: true, or `{placeholder}`; never with buttons (Telegram takes one markup) or ephemeral. */
function forceReplyOf(args: Record<string, unknown>): { placeholder?: string } | undefined {
  const value = args.forceReply;
  if (value === undefined || value === false) {
    return undefined;
  }
  if (args.buttons !== undefined) {
    throw new CallError(
      "forceReply does not go with buttons: Telegram takes one or the other under a message",
    );
  }
  if (args.ephemeral !== undefined && args.ephemeral !== false) {
    throw new CallError("forceReply does not go with ephemeral");
  }
  if (value === true) {
    return {};
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new CallError("forceReply must be true or {placeholder}");
  }
  const placeholder = (value as Record<string, unknown>).placeholder;
  if (placeholder === undefined) {
    return {};
  }
  return { placeholder: requireText(placeholder, "forceReply.placeholder", MAX_PLACEHOLDER) };
}

/** A dialog's state: any JSON value up to MAX_DIALOG_STATE bytes (absent: none). */
function stateOf(args: Record<string, unknown>): unknown {
  if (args.state === undefined || args.state === null) {
    return undefined;
  }
  const json = JSON.stringify(args.state);
  if (Buffer.byteLength(json) > MAX_DIALOG_STATE) {
    throw new CallError(`state must be JSON of at most ${MAX_DIALOG_STATE} bytes`);
  }
  return args.state;
}

function replyOf(args: Record<string, unknown>, invocation: Invocation): { replyTo?: number } {
  if (args.reply === true) {
    return invocation.message === undefined ? {} : { replyTo: invocation.message };
  }
  if (args.reply === undefined || args.reply === false) {
    return {};
  }
  return { replyTo: requireId(args.reply, "reply") };
}

/** Validates an inline run's answer into answerInlineQuery's shape. */
export function inlineAnswerOf(
  args: Record<string, unknown>,
  stashed: (id: string) => { fileId: string; format: string } | undefined,
  /**
   * The callback data of a callback button under the result `result`
   * (inline cards); none: callback buttons are refused.
   */
  minter?: (result: string) => CallbackMinter,
): InlineRunAnswer {
  const results = args.results;
  if (!Array.isArray(results) || results.length > MAX_INLINE_ANSWER_RESULTS) {
    throw new CallError(`results must be a list of at most ${MAX_INLINE_ANSWER_RESULTS} results`);
  }
  const seen = new Set<string>();
  const out = results.map((value, index) => {
    const at = `results[${index}]`;
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new CallError(`${at} must be an object`);
    }
    const result = value as Record<string, unknown>;
    const id = result.id ?? String(index);
    if (
      typeof id !== "string" ||
      id.length > MAX_INLINE_RESULT_ID ||
      !/^[A-Za-z0-9_.-]+$/.test(id)
    ) {
      throw new CallError(`${at}.id must be 1-${MAX_INLINE_RESULT_ID} letters, digits, _, - or .`);
    }
    if (seen.has(id)) {
      throw new CallError(`${at}.id ${id} is given twice`);
    }
    seen.add(id);
    const markup = inlineButtonsOf(result.buttons, `${at}.buttons`, minter?.(id));
    if (result.type === "sticker") {
      if (typeof result.stash !== "string") {
        throw new CallError(`${at}.stash must be a stashed sticker's id`);
      }
      const file = stashed(result.stash);
      if (file === undefined || file.format === "photo") {
        throw new CallError(`${at}.stash: no stashed sticker ${result.stash}`);
      }
      return { type: "sticker", id, sticker_file_id: file.fileId, ...markup };
    }
    if (result.type === "photo") {
      if (typeof result.stash !== "string") {
        throw new CallError(`${at}.stash must be a stashed photo's id`);
      }
      const file = stashed(result.stash);
      if (file === undefined || file.format !== "photo") {
        throw new CallError(`${at}.stash: no stashed photo ${result.stash}`);
      }
      const title =
        result.title === undefined ? undefined : requireText(result.title, `${at}.title`, 256);
      const description =
        result.description === undefined
          ? undefined
          : requireText(result.description, `${at}.description`, 256);
      let caption: { text: string; entities: unknown[] } | undefined;
      if (result.caption !== undefined) {
        const text = requireText(result.caption, `${at}.caption`, 1024);
        const format = result.format ?? "plain";
        if (!(TEXT_FORMATS as readonly unknown[]).includes(format)) {
          throw new CallError(`${at}.format must be one of ${TEXT_FORMATS.join(", ")}`);
        }
        try {
          caption = formatText(text, format as TextFormat);
        } catch (error) {
          throw new CallError(`${at}.caption: ${(error as Error).message}`);
        }
      }
      return {
        type: "photo",
        id,
        photo_file_id: file.fileId,
        ...(title !== undefined && { title }),
        ...(description !== undefined && { description }),
        ...(caption !== undefined && { caption: caption.text }),
        ...(caption !== undefined &&
          caption.entities.length > 0 && { caption_entities: caption.entities }),
        ...markup,
      };
    }
    if (result.type !== "article") {
      throw new CallError(`${at}.type must be article, sticker or photo`);
    }
    const title = requireText(result.title, `${at}.title`, 256);
    const description =
      result.description === undefined
        ? undefined
        : requireText(result.description, `${at}.description`, 256);
    const text = requireText(result.text, `${at}.text`, 4096);
    const thumbnail =
      result.thumbnail === undefined ? undefined : httpsUrlOf(result.thumbnail, `${at}.thumbnail`);
    const format = result.format ?? "plain";
    if (!(TEXT_FORMATS as readonly unknown[]).includes(format)) {
      throw new CallError(`${at}.format must be one of ${TEXT_FORMATS.join(", ")}`);
    }
    let message: { text: string; entities: unknown[] };
    try {
      message = formatText(text, format as TextFormat);
    } catch (error) {
      throw new CallError(`${at}.text: ${(error as Error).message}`);
    }
    return {
      type: "article",
      id,
      title,
      ...(description !== undefined && { description }),
      ...(thumbnail !== undefined && { thumbnail_url: thumbnail }),
      input_message_content: {
        message_text: message.text,
        ...(message.entities.length > 0 && { entities: message.entities }),
      },
      ...markup,
    };
  });
  const cacheTime = args.cacheTime ?? 0;
  if (
    typeof cacheTime !== "number" ||
    !Number.isInteger(cacheTime) ||
    cacheTime < 0 ||
    cacheTime * 1000 > MAX_INLINE_CACHE_MS
  ) {
    throw new CallError(`cacheTime must be whole seconds from 0 to ${MAX_INLINE_CACHE_MS / 1000}`);
  }
  const nextOffset = args.nextOffset;
  if (
    nextOffset !== undefined &&
    (typeof nextOffset !== "string" || Buffer.byteLength(nextOffset) > 64)
  ) {
    throw new CallError("nextOffset must be text of at most 64 bytes");
  }
  return {
    results: out,
    cacheTime,
    ...(typeof nextOffset === "string" && { nextOffset }),
  };
}

/** Gives a callback button under an inline card its callback data. */
type CallbackMinter = (button: { label: string; text: string; toast?: string }) => string;

/** An https URL (a result's thumbnail), checked. */
function httpsUrlOf(value: unknown, what: string): string {
  let ok = false;
  if (typeof value === "string" && value.length <= BUTTON_LIMITS.url) {
    try {
      ok = new URL(value).protocol === "https:";
    } catch {
      ok = false;
    }
  }
  if (!ok) {
    throw new CallError(`${what} must be an https URL of up to ${BUTTON_LIMITS.url} characters`);
  }
  return value as string;
}

/**
 * Buttons under a posted inline result: rows of `{text, url}` links,
 * `{text, switchInline}`, which starts a new query in the same chat, and
 * (with `mint`, for inline cards) `{text, label?, toast?}` callback buttons,
 * whose press runs the command again. Any of them may take `icon` (a custom
 * emoji's id) and `style` (danger, success or primary).
 */
function inlineButtonsOf(
  value: unknown,
  where: string,
  mint?: CallbackMinter,
): { reply_markup?: InlineMarkup } {
  if (value === undefined) {
    return {};
  }
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) {
    throw new CallError(`${where} must be 1 to 8 rows of buttons`);
  }
  const rows = value.map((row, r) => {
    if (!Array.isArray(row) || row.length === 0 || row.length > 8) {
      throw new CallError(`${where}[${r}] must be a row of 1 to 8 buttons`);
    }
    return row.map((button, b) => {
      const at = `${where}[${r}][${b}]`;
      const map = (button ?? {}) as Record<string, unknown>;
      const text = requireText(map.text, `${at}.text`, 64);
      // The icon and style travel with the markup: the card's token never needs them.
      let look: Record<string, string>;
      try {
        look = buttonLookFields(parseButtonLook(map, at));
      } catch (error) {
        throw new CallError((error as Error).message);
      }
      if (typeof map.url === "string" && map.switchInline === undefined) {
        let ok = false;
        try {
          ok = ["https:", "http:", "tg:"].includes(new URL(map.url).protocol);
        } catch {
          ok = false;
        }
        if (!ok) {
          throw new CallError(`${at}.url must be an http(s) or tg: link`);
        }
        return { text, url: map.url, ...look };
      }
      if (typeof map.switchInline === "string" && map.url === undefined) {
        if (map.switchInline.length > 256) {
          throw new CallError(`${at}.switchInline must be at most 256 characters`);
        }
        return { text, switch_inline_query_current_chat: map.switchInline, ...look };
      }
      if (
        map.url !== undefined ||
        map.switchInline !== undefined ||
        map.app !== undefined ||
        map.copy !== undefined
      ) {
        throw new CallError(
          `${at} must be a link (url), a switchInline button, or a callback button ({text, label, toast})`,
        );
      }
      const label = map.label ?? text;
      if (typeof label !== "string" || label === "" || label.length > BUTTON_LIMITS.label) {
        throw new CallError(`${at}.label must be text of 1 to ${BUTTON_LIMITS.label} characters`);
      }
      const toast = map.toast;
      if (
        toast !== undefined &&
        (typeof toast !== "string" || toast === "" || toast.length > BUTTON_LIMITS.toast)
      ) {
        throw new CallError(`${at}.toast must be text of 1 to ${BUTTON_LIMITS.toast} characters`);
      }
      if (mint === undefined) {
        throw new CallError(`${at}: callback buttons on inline results are not kept here`);
      }
      return {
        text,
        callback_data: mint({ label, text, ...(toast !== undefined && { toast }) }),
        ...look,
      };
    });
  });
  return { reply_markup: { inline_keyboard: rows } };
}
