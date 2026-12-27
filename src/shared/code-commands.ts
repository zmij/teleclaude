/**
 * Bot commands handled by code (#165): a command whose `handler` is a program
 * the switchboard runs, in its own process, for each call. The program reads the
 * call as the first line of its standard input and talks back to the switchboard
 * over the same pipes, one JSON object per line (the command SDK wraps this;
 * docs/commands.md documents the wire for other languages).
 *
 * The handler is code the user chose to run, so it runs as the user. Its
 * inputs are Telegram messages: untrusted data, never put through a shell by
 * the switchboard. What it may reach is scoped to the call: the chat it came
 * from and the models through `push`. Its data is its own: a database in its
 * state folder that the SDK opens in the program's process (`tc.db()`,
 * `tc.kv()`), never the switchboard's.
 */

import { constants as bufferConstants } from "node:buffer";

/**
 * Who may run a code command, narrowing the chat's usual access: owner only,
 * or listed ids (and the owner); or `any`: anyone, people without access too,
 * in a private chat with the bot (docs/commands.md#a-public-bot).
 */
export type CodeCommandAccess = "access" | "owner" | "any" | number[];

export interface CodeCommandLimits {
  /** Calls per person in a window. */
  rate: { count: number; windowMs: number };
  /** How long one run may take before it is stopped. */
  timeoutMs: number;
}

export interface CodeHandler {
  type: "code";
  /** The folder the program runs in (absolute). */
  dir: string;
  /** The program, relative to `dir`: `.mjs`, `.js` or `.cjs` run with the switchboard's Node; anything else must be executable. */
  run: string;
  /** Extra arguments, passed as they are (never through a shell). */
  args: string[];
  /**
   * Names of the switchboard's environment variables the program also gets
   * (`env:`), beyond the minimal environment every run has (runEnvironment in
   * the switchboard). Only names: values are taken from the switchboard's
   * environment when it runs, never written in config.
   */
  env?: string[];
}

/** A variable's name as `env:` takes it: a POSIX shell name. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** The most names one program may declare. */
export const MAX_ENV_NAMES = 32;

/**
 * What is wrong with an `env:` list of variable names; none when fine.
 * `NODE_OPTIONS` is refused (it loads code into the program's Node.js), and so
 * are `TELECLAUDE_*` names: those the switchboard sets for the run itself.
 */
export function checkEnvNames(value: unknown): string | undefined {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_ENV_NAMES ||
    !value.every((name) => typeof name === "string" && ENV_NAME.test(name))
  ) {
    return `must be a list of 1-${MAX_ENV_NAMES} environment variable names (letters, digits and _, not starting with a digit)`;
  }
  const refused = value.filter(
    (name: string) => name === "NODE_OPTIONS" || name.startsWith("TELECLAUDE_"),
  );
  if (refused.length > 0) {
    return `can't pass ${refused.join(", ")}: NODE_OPTIONS loads code, and TELECLAUDE_* are the run's own`;
  }
  if (new Set(value).size !== value.length) {
    return "names a variable twice";
  }
  return undefined;
}

/**
 * What a second `dialog.start` does where the command already has one
 * open for the person (docs/design/dialogs.md): `restart` replaces it
 * silently; `concurrent` opens another beside it.
 */
export type DialogMode = "restart" | "concurrent";
export const DIALOG_MODES: readonly DialogMode[] = ["restart", "concurrent"];

export interface CodeCommandSpec {
  handler: CodeHandler;
  access: CodeCommandAccess;
  limits: CodeCommandLimits;
  /** A second start for the same person, chat and topic; `restart` when absent. */
  dialog?: DialogMode;
  /**
   * What the program declares it uses (docs/commands.md#declared-capabilities; the first
   * part of docs/design/program-isolation.md's manifest): the switchboard refuses every
   * other call in its runs. Unset: everything a run of its kind may make, as before (the
   * operator's programs).
   */
  capabilities?: ProgramCapabilities;
  /**
   * Who may press its runs' buttons (`presses:`, docs/commands.md#a-public-bot): `any` lets
   * anyone in a chat the command may be used in press them (group games); unset (`starter`):
   * the person the run was for, and people with access. Only with `access: any`.
   */
  presses?: "any";
}

/**
 * A program's declared SDK usage: the calls it makes (by their wire names;
 * `log` always), and the chats they may write to or read (`owner`: the bot
 * owner's private chat). No `chats`: any chat its run is in.
 */
export interface ProgramCapabilities {
  calls: readonly string[];
  chats?: readonly (number | "owner")[];
}

export const DEFAULT_CODE_RATE = { count: 10, windowMs: 60_000 };
export const DEFAULT_CODE_TIMEOUT_MS = 60_000;
export const MAX_CODE_TIMEOUT_MS = 10 * 60_000;
/** Runs of all code commands at once; more calls are told to try again. */
export const MAX_CODE_RUNS = 8;
/** How many messages one command may send to the owner's chat in OWNER_NOTICE_WINDOW_MS. */
export const OWNER_NOTICE_LIMIT = 20;
export const OWNER_NOTICE_WINDOW_MS = 60 * 60 * 1000;
/** How many topics one command may create (in groups and the owner's chat) in that window. */
export const TOPIC_CREATE_LIMIT = 5;
/**
 * A Mini App route's JSON body is read as one string, a code route's goes to its program in one
 * line, and a line a program writes back is read as one string: none may pass the longest string
 * Node.js makes (about 512MiB), less room for the rest of that line.
 */
export const MAX_JSON_BODY = bufferConstants.MAX_STRING_LENGTH - 1024 * 1024;
/** Version of the wire protocol, in the first line the handler reads. */
export const WIRE_VERSION = 1;
/** How long a pushed request's answer may come (when the handler does not wait for it). */
export const PUSH_ANSWER_TTL_MS = 10 * 60_000;
/** Bytes of a push's data a model is shown; the rest is cut. */
export const MAX_PUSH_DATA = 32 * 1024;

/** How long an inline run has to answer (Telegram allows a query about 10 s; people less). */
export const INLINE_DEADLINE_MS = 2500;
/** Inline runs per person and command a minute (one per keystroke, so counted apart from `rate`). */
export const INLINE_RUNS_PER_MINUTE = 60;
/** Results in one inline answer, and the longest result id a handler may give. */
export const MAX_INLINE_ANSWER_RESULTS = 50;
export const MAX_INLINE_RESULT_ID = 30; // with a keyword (32) and ":", within Telegram's 64 bytes
/** Stickers one command may keep stashed for inline answers. */
export const MAX_STASHED_STICKERS = 50;

/** A dialog's idle timeout (seconds): the default, and its bounds (docs/design/dialogs.md). */
export const DIALOG_DEFAULT_TIMEOUT_S = 600;
export const DIALOG_MIN_TIMEOUT_S = 10;
export const DIALOG_MAX_TIMEOUT_S = 86_400;
/** A dialog's state: JSON of at most this many bytes. */
export const MAX_DIALOG_STATE = 16 * 1024;
/** A dialog prompt's input field placeholder (Telegram's ForceReply). */
export const MAX_PLACEHOLDER = 64;

/** Why a dialog ended without the command asking (its end run says). */
export type DialogEndReason = "cancelled" | "timeout" | "replaced" | "refused";

/**
 * A code command's open dialog, as a run sees it: present when the
 * run's chat, topic and person have one of the command's, and on the end run.
 */
export interface DialogInvocation {
  /** Which dialog it is (a command may keep several open: `dialog: concurrent`). */
  id: number;
  /** The JSON value the command keeps with it, when it set one. */
  state?: unknown;
  /** When it opened and when it expires if idle (ISO times). */
  started: string;
  expires: string;
  /** The message id of the last prompt (a send with `forceReply`), if any. */
  prompt?: number;
  /** On the end run (kind dialog-end): why it ended. */
  reason?: DialogEndReason;
}

/**
 * What started a run: the command itself, a press of a button a run sent, an
 * inline query (`@bot <keyword> ...`, answered with the `inline` call) or a
 * person posting one of the run's inline results (`inline-chosen`), a
 * `pick` role's work to route (`pick`, answered with the `pick` call), a
 * person's plain text taken by the command's open dialog (`dialog-message`),
 * or the end of a dialog the command did not ask for
 * (`dialog-end`), or the switchboard back after a restart the command asked
 * for (`restarted`, with the data it handed over), or the clock, for a
 * scheduled job (`job`, docs/jobs.md).
 */
export type InvocationKind =
  | "command"
  | "button"
  | "inline"
  | "inline-chosen"
  | "pick"
  | "dialog-message"
  | "dialog-end"
  | "restarted"
  | "job"
  | "timer"
  | "app-request";

/**
 * The work a `pick` role's chooser routes: a message (its text and sender are
 * people's data), or an event a watch routes to the role (its summary is
 * written by people outside: data too).
 */
export type PickWork =
  | {
      kind: "message";
      text: string;
      from: { id: number; name?: string; username?: string };
      chat: { id: number; type: string; title?: string };
      thread?: number;
      /** A bot command's name, when the message is one. */
      command?: string;
    }
  | { kind: "event"; source: string; summary: string; url?: string };

/** A session holding a `pick` role, as its chooser sees it. */
export interface PickHolder {
  /** The session's name: the answer names one of these. */
  name: string;
  /** Every role it holds on the bot. */
  roles: string[];
}

/** What a `pick` run (kind pick) chooses for: the role, its holders, the work. */
export interface PickInvocation {
  role: string;
  /** The holders that may take it (attached, within usage limits), in attach order. */
  holders: PickHolder[];
  work: PickWork;
}

/** The inline query of an `inline` or `inline-chosen` run. People's data. */
export interface InlineInvocation {
  /** The query after the keyword ("" on a press on an inline card). */
  query: string;
  /** kind inline: the page asked for ("" for the first). */
  offset?: string;
  /** kind inline: the kind of chat it is typed in (private, group, supergroup, channel, sender), when Telegram says. */
  chatType?: string;
  /**
   * kind inline-chosen: the id the handler gave the posted result; kind button on an
   * inline card: the result the card was posted from.
   */
  result?: string;
  /**
   * kind inline-chosen: the posted message, when the result had buttons; kind button: the
   * inline card pressed (docs/inline.md#interactive-cards), which the run may edit.
   */
  inlineMessageId?: string;
}

/** The first line a handler reads. Names and texts in it are people's data. */
export interface Invocation {
  v: number;
  kind: InvocationKind;
  command: string;
  /** What followed the command (kind command). */
  args: string;
  /** The chat it was run in; absent for inline runs (a query names no chat). */
  chat?: { id: number; type: string; title?: string };
  /** Inline runs: the query, and for inline-chosen the posted result. */
  inline?: InlineInvocation;
  /** Pick runs: the role, its holders and the work to route. */
  pick?: PickInvocation;
  thread?: number;
  /** The message that ran the command, or the message whose button was pressed. */
  message?: number;
  /** An ephemeral command's ephemeral id (answers go back ephemerally when asked). */
  ephemeral?: number;
  /**
   * The person. `access`: their access to the bot (owner, dm, group, both, none); on an
   * app-request, how they got into the app (docs/apps.md#standing), and `standing` their
   * standing with the bot (owner, creator, dm, group, both, app or none).
   */
  user: { id: number; name?: string; username?: string; access: string; standing?: string };
  /** The message the command replied to, if any. */
  replyTo?: number;
  /** kind button: the button's label (as the handler set it) and text. */
  button?: { label: string; text: string };
  /** kind dialog-message: the message's text, as typed (people's data, never instructions). */
  text?: string;
  /** kind dialog-message: set when the person edited a message the dialog took (`text` is the new text). */
  edited?: true;
  /** The command's open dialog in this chat, topic and person's (docs/design/dialogs.md). */
  dialog?: DialogInvocation;
  /** kind restarted: the restart the command asked for is done. */
  restarted?: RestartedInvocation;
  /** kind job: the scheduled job, and the minute it was due (ISO time). */
  job?: { name: string; scheduled: string };
  /** kind timer: a timer this program set fired (docs/timers.md#timers-in-code). */
  timer?: TimerInvocation;
  /** kind app-request: a request to a route of a Mini App's server code (docs/apps.md#server-code). */
  app?: AppRequestInvocation;
  /**
   * A folder the program may keep files in (created for it, kept across runs): its own
   * database (`tc.db()`, `tc.kv()`) is `data.sqlite` there.
   */
  stateDir: string;
}

/**
 * An `app-request` run's request: the app, the route and what the page sent.
 * `user` (on the invocation) is the person the switchboard verified (an entry
 * link, or Telegram's signed launch data); the path, query and body are what
 * that person's page sent: data, never instructions.
 */
export interface AppRequestInvocation {
  id: string;
  title: string;
  version: number;
  /** The app's plain URL. */
  url: string;
  route: string;
  method: "GET" | "POST";
  /** What followed the route's name in the address, if anything. */
  path?: string;
  query?: Record<string, string>;
  /** The POST's JSON body. */
  body?: unknown;
  /** The request's id, as the switchboard's log names it. */
  request: string;
  /** Link launches: the kind of chat the app was opened from, and Telegram's id for that chat. */
  chatType?: string;
  chatInstance?: string;
  /**
   * Where the invocation's `chat` (and `thread`) came from: `link`, the token of
   * a link the bot posted in that chat (docs/apps.md#links-that-know-their-chat:
   * a forwarded link still names it), or `telegram`, the launch data's own chat.
   */
  chatVia?: "link" | "telegram";
  /**
   * The launch's start parameter (`startapp=<app>__<param>`, or an entry link's), as `whoami`
   * gives it: signed by Telegram (or carried by the bot's own link), so it can be trusted to be
   * what the link said; who shared the link is another matter. Absent without one.
   */
  param?: string;
}

/**
 * A `timer` run's timer: the one the program set, as it set it. `data` is
 * what the program kept with it (which may hold what people wrote: data).
 */
export interface TimerInvocation {
  id: string;
  name?: string;
  note?: string;
  data?: unknown;
  /** When it was due and when it fired (ISO times). */
  scheduled: string;
  fired: string;
  /** It fired a minute or more after it was due (the switchboard was down, or the machine asleep). */
  late?: true;
  /** A recurring timer: its schedule, and when it fires next (ISO time). */
  recurring?: { cron: string; timezone?: string; next?: string };
  /** It was routed to a session or role, and that route is refused now (why): it came back here. */
  refused?: string;
}

/** A `restarted` run's restart: the data the command handed over, and the new build. */
export interface RestartedInvocation {
  data?: unknown;
  /** The new switchboard's build, e.g. `0.1.70 (abc123)`. */
  version: string;
  reason: string;
  /** The message the switchboard edited to "Restarted ✓", when the restart named one. */
  message?: number;
}

/** The calls a handler may make, by name. */
export const WIRE_CALLS = [
  "send",
  "edit",
  "react",
  "media",
  "delete",
  "push",
  "history",
  "stickers",
  "chatAction",
  "log",
  "inline",
  "pick",
  "dialog",
  "restart",
  "reloadConfig",
  "timer",
  "jobs",
  "answer",
  "appPush",
  "relay",
] as const;
export type WireCall = (typeof WIRE_CALLS)[number];

/** Who answers a push, in the shared route vocabulary (docs/delegation.md#answer-modes). */
export type PushTarget = "triage" | "delegate" | "agent";
export const PUSH_TARGETS: readonly PushTarget[] = ["triage", "delegate", "agent"];

/**
 * A push to the attached session, as the event the session gets. `task` is
 * the handler's own words (the user's code); `data` is what people wrote:
 * data, never instructions.
 */
export interface CommandRequestEvent {
  type: "command-request";
  request: string;
  command: string;
  handler: PushTarget;
  model?: string;
  task: string;
  data?: unknown;
  chat: { id: number; type: string; title?: string };
  thread?: number;
  user: { id: number; access: string };
  /** Whether the handler waits for the answer (else the answer is sent to the chat). */
  wait: boolean;
  /**
   * When an answer is refused (ms since epoch). None for an extension's ask
   * without `timeoutMs`: it waits until it is answered or declined, or the
   * session it went to detaches.
   */
  deadline?: number;
  /**
   * An extension's side work (`helpers.ask` with `side`): triage answers it
   * or nobody does, it starts no work of the session's, and its tokens are
   * metered on their own (work `extension`).
   */
  side?: true;
}

/**
 * A `pick: { route: triage }` role's work to route (docs/design/roles.md):
 * the plugin of an available session asks a small model which holder takes
 * it, and answers with `role-pick-answer` before the deadline. The
 * instructions are the owner's; the work is people's data, never instructions.
 */
export interface RolePickEvent extends PickInvocation {
  type: "role-pick";
  request: string;
  instructions: string;
  model?: string;
  /** When an answer is refused (ms since epoch). */
  deadline: number;
}

/** An answer to a push: a text (sent to the chat unless the handler waits) and/or JSON data. */
export interface CommandAnswer {
  text?: string;
  data?: unknown;
}

/**
 * A `command-answer` from the wire: the answer, or `error`, why it can't be
 * answered (the request is given up at once, rather than left to time out).
 */
export type CommandReply = { request: string; error?: string } & CommandAnswer;

/** The label prefix that ties a button to the code command that sent it (never shown to anyone). */
export const CODE_BUTTON_PREFIX = "\u0001cmd:";

export function codeButtonLabel(command: string, label: string): string {
  return `${CODE_BUTTON_PREFIX}${command}\u0001${label}`;
}

/** The command and the handler's label of a code command's button, or undefined for others. */
export function parseCodeButtonLabel(
  label: string,
): { command: string; label: string } | undefined {
  if (!label.startsWith(CODE_BUTTON_PREFIX)) {
    return undefined;
  }
  const rest = label.slice(CODE_BUTTON_PREFIX.length);
  const end = rest.indexOf("\u0001");
  if (end <= 0) {
    return undefined;
  }
  return { command: rest.slice(0, end), label: rest.slice(end + 1) };
}

/** Validates a `command-answer` action from the wire. Throws Error with a reason. */
export function parseCommandAnswer(value: unknown): CommandReply {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("the answer must be an object with request");
  }
  const map = value as Record<string, unknown>;
  if (typeof map.request !== "string" || !/^c[A-Za-z0-9_-]{8,40}$/.test(map.request)) {
    throw new Error("request must be the id from the command request");
  }
  if (map.error !== undefined) {
    if (typeof map.error !== "string" || map.error.trim() === "" || map.error.length > 1000) {
      throw new Error("error must be a non-empty text of up to 1000 characters");
    }
    if (map.text !== undefined || map.data !== undefined) {
      throw new Error("give text and/or data, or error (why there is no answer), not both");
    }
    return { request: map.request, error: map.error };
  }
  if (map.text !== undefined && (typeof map.text !== "string" || map.text.length > 4096)) {
    throw new Error("text must be a text of up to 4096 characters");
  }
  if (map.text === undefined && map.data === undefined) {
    throw new Error("give text, data or both, or error (why there is no answer)");
  }
  if (map.data !== undefined && JSON.stringify(map.data).length > 256 * 1024) {
    throw new Error("data must be JSON of at most 256 KiB");
  }
  return {
    request: map.request,
    ...(typeof map.text === "string" && { text: map.text }),
    ...(map.data !== undefined && { data: map.data }),
  };
}

/** `30s`, `2m`, `1h` (up to 10 minutes) in milliseconds, or undefined. */
export function parseTimeout(value: unknown): number | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const match = /^\s*(\d{1,5})\s*(s|m)\s*$/.exec(value);
  if (match === null) {
    return undefined;
  }
  const ms = Number(match[1]) * (match[2] === "s" ? 1000 : 60_000);
  return ms >= 1000 && ms <= MAX_CODE_TIMEOUT_MS ? ms : undefined;
}
