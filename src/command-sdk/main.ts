/**
 * The command SDK (#165): what a bot command handled by code imports to talk
 * to the switchboard. The switchboard runs the handler for each call and passes this
 * module's path in TELECLAUDE_SDK:
 *
 *   const { run } = await import(process.env.TELECLAUDE_SDK);
 *   await run(async (tc) => {
 *     await tc.reply(`Hello, ${tc.invocation.user.name ?? "you"}!`);
 *   });
 *
 * A command that answers inline (`inline:` on the command, docs/inline.md)
 * gets a handler per kind of call instead:
 *
 *   await run({
 *     command: async (tc) => { ... },              // /name
 *     inline: async (tc) => {                      // @bot <keyword> ...
 *       await tc.inline.answer([{ type: "article", id: "1", title: "Hi", text: "Hi!" }]);
 *     },
 *     inlineChosen: async (tc) => { ... },         // someone posted a result
 *   });
 *
 * A `pick` role's chooser (docs/design/roles.md) names the holder that takes
 * a piece of the role's work:
 *
 *   await run({
 *     pick: async (tc) => {
 *       const { holders, work } = tc.invocation.pick;
 *       await tc.pick(holders[0].name);
 *     },
 *   });
 *
 * A run may open a dialog (docs/design/dialogs.md), so that the
 * person's next plain-text messages in that chat come to the command:
 *
 *   await run({
 *     command: async (tc) => {
 *       await tc.dialog.start({ state: { step: "name" } });
 *       await tc.send("What should it be called?", { forceReply: { placeholder: "a name" } });
 *     },
 *     dialogMessage: async (tc) => {                     // what they typed: tc.invocation.text
 *       await tc.dialog.end();
 *     },
 *     dialogEnd: async (tc) => { ... },      // cancelled, timed out, replaced, refused
 *   });
 *
 * The owner's runs may restart the switchboard, which reports back: the
 * command runs again as kind `restarted`, with the data it handed over
 * (`tc.invocation.restarted.data`), and a message it names is edited to
 * "Restarted ✓". Or they read the bot's config again, without a restart:
 *
 *   await run({
 *     command: async (tc) => {
 *       const sent = await tc.reply("Restarting…");
 *       await tc.restart({ reason: "new settings", message: sent.messages[0], text: "Settings" });
 *     },
 *     restarted: async (tc) => { ... },  // tc.invocation.restarted: { data, version, reason }
 *   });
 *
 * A command or a job may set timers (docs/timers.md#timers-in-code): when one
 * fires, the program runs again as kind `timer`, with no person and no
 * session, and the data it kept with it:
 *
 *   await run({
 *     command: async (tc) => {
 *       await tc.timers.set({ name: "nudge", in: "2h", data: { chat: tc.invocation.chat?.id } });
 *     },
 *     timer: async (tc) => { ... },  // tc.invocation.timer: { id, name, data, scheduled, late }
 *   });
 *
 * A Mini App's server code (docs/apps.md#server-code) answers its app's
 * routes: each request runs it as kind `app-request`, with the verified
 * person and what the page sent; it answers with `tc.answer` (or returns the
 * answer), keeps its app's storage and posts where the app may post:
 *
 *   await run({
 *     appRequest: async (tc) => {
 *       const { body } = tc.invocation.app;          // the page's data
 *       await tc.app.storage.incr("plays", "count");
 *       return { ok: true };                         // 200 with this body
 *     },
 *   });
 *
 * It speaks the wire protocol in docs/commands.md over the process's own
 * standard input and output, so a handler must not print anything else to
 * standard output: log with `tc.log` or to standard error.
 */
import { createInterface } from "node:readline";
import type { ChatAction } from "../shared/chat-actions.js";
import type {
  AppRequestInvocation,
  CommandAnswer,
  DialogEndReason,
  DialogInvocation,
  InlineInvocation,
  Invocation,
  InvocationKind,
  PickHolder,
  PickInvocation,
  PickWork,
  PushTarget,
  RestartedInvocation,
  TimerInvocation,
} from "../shared/code-commands.js";
import type { TimerOutcome, TimerView } from "../shared/timers.js";

export type {
  AppRequestInvocation,
  ChatAction,
  CommandAnswer,
  DialogEndReason,
  DialogInvocation,
  InlineInvocation,
  Invocation,
  InvocationKind,
  PickHolder,
  PickInvocation,
  PickWork,
  PushTarget,
  RestartedInvocation,
  TimerInvocation,
  TimerOutcome,
  TimerView,
};

/**
 * A timer a program sets (docs/timers.md#timers-in-code): when, in one way
 * (`at`, `in` or `cron`), and what it keeps with it. Setting a name again
 * replaces the program's timer of that name.
 */
export interface TimerOptions {
  name?: string;
  /** An ISO 8601 time; without an offset, the wall clock of `timezone` (else the host's). */
  at?: string;
  /** A delay: 90s, 30m, 2h, 1d, 1w, or several (1h30m). */
  in?: string;
  /** A 5-field cron expression: recurring, until cancelled. */
  cron?: string;
  /** An IANA time zone for `cron` and an `at` without an offset. */
  timezone?: string;
  /** Words it carries: shown in listings, and to a session it is routed to. */
  note?: string;
  /**
   * Where it goes when it fires: unset, this program runs again (kind timer);
   * or to a session (its identity or name), a role (`role:<name>`) or
   * `front-desk`, as a timer event.
   */
  route?: string;
  /** Any JSON up to 16 KB, handed back when it fires (`invocation.timer.data`). */
  data?: unknown;
}

/**
 * A button under a posted inline result: a link, or `switchInline`, which
 * starts a new inline query in the same chat (e.g. `"cat"` for another one).
 */
export type InlineButton = { text: string; url: string } | { text: string; switchInline: string };

/**
 * One inline result. `id` (1-30 letters, digits, _, - or .; defaults to its
 * position) comes back in the inline-chosen run when someone posts it.
 */
export type InlineResult =
  | {
      type: "article";
      id?: string;
      title: string;
      description?: string;
      /** The message it posts. */
      text: string;
      format?: "plain" | "markdown" | "html";
      buttons?: InlineButton[][];
    }
  | {
      type: "sticker";
      id?: string;
      /** A sticker this command stashed (`stickers({kind: "stash", op: "add"})`). */
      stash: string;
      buttons?: InlineButton[][];
    }
  | {
      type: "photo";
      id?: string;
      /** A photo this command stashed (`stickers({kind: "stash", op: "add", as: "photo"})`). */
      stash: string;
      /** Shown in some clients' results list. */
      title?: string;
      description?: string;
      /** Posted under the photo, up to 1024 characters. */
      caption?: string;
      format?: "plain" | "markdown" | "html";
      buttons?: InlineButton[][];
    };

export interface InlineAnswerOptions {
  /** Seconds Telegram (and the switchboard) may keep this answer for the same person and query; default 0. */
  cacheTime?: number;
  /** The offset of the next page, which the next run gets as `invocation.inline.offset`. */
  nextOffset?: string;
}

/** A button under a message: a callback (its press runs the handler again), a link or a copy button. */
export type Button =
  | { text: string; label?: string; toast?: string; reply?: string; who?: "owner" | "access" }
  | { text: string; url: string }
  | { text: string; copy: string };

export interface SendOptions {
  format?: "plain" | "markdown" | "html";
  buttons?: Button[][];
  /** Remove the buttons after the first press. */
  once?: boolean;
  silent?: boolean;
  /** Answer to the caller only (in a group), when Telegram allows it. */
  ephemeral?: boolean;
  /** Reply to a message: true for the command's own message, or a message id. */
  reply?: boolean | number;
  /**
   * A topic's name. Where the chat has topics (a forum group, the owner's
   * private chat with topics), the message goes to that topic, made when it
   * is missing and the bot may; otherwise to the usual place, with a `note`.
   * With `reply`, it answers the command's message from that topic (a reply
   * across topics); if Telegram refuses that, it goes without the reply, with
   * a `note`. Not with `ephemeral`.
   */
  topic?: string;
  /**
   * A prompt: Telegram's ForceReply, so the person's client opens a reply to
   * it, with `placeholder` (up to 64 characters) in the input field. A hint
   * only: a plain message is taken the same. In groups it is `selective`, so
   * it opens only for the person: it replies to their message, or (a button
   * run) starts with their name, linked to them. Its id is kept as the
   * dialog's `prompt`; a reply to it answers that dialog. Not
   * with `buttons` or `ephemeral`.
   */
  forceReply?: boolean | { placeholder?: string };
  /**
   * An app's server code only (kind app-request): the chat to post to,
   * default the chat the app was opened from (when Telegram said), and the
   * topic (its thread id). Only that chat, and the chats and topics the app's
   * manifest lists under `send`.
   */
  chat?: number;
  thread?: number;
}

/** Options for `owner.send`: text only. */
export type OwnerSendOptions = Pick<SendOptions, "format" | "silent" | "topic">;
export interface Sent {
  messages: number[];
  /** The topic's thread, when `topic` found or made one. */
  thread?: number;
  ephemeral?: number[];
  /** Why it went out differently than asked (e.g. publicly instead of ephemerally). */
  note?: string;
}

export type StorageScope = "command" | "user";

/**
 * Whose keys an app's storage operation is on: for a namespace of scope
 * `user`, the person's id (any person: the app sets its own bounds); for scope
 * `chat`, the chat's id and topic (`chat`, `thread`) or Telegram's
 * `chatInstance`, default the chat the app was opened from; for scope `app`,
 * none. A `list` without `user` (or `chat`) lists every person's (or chat's).
 */
export interface AppStorageOptions {
  user?: number;
  chat?: number;
  thread?: number;
  chatInstance?: string;
}

/** Options for `dialog.start`. */
export interface DialogStartOptions {
  /** Any JSON value up to 16 KB, kept with the dialog (`invocation.dialog.state`). */
  state?: unknown;
  /** Seconds it may stay idle before it ends (reason timeout): 10 to 86400, default 600. */
  timeout?: number;
}

export class CallFailed extends Error {
  override name = "CallFailed";
}

export interface Client {
  /** What ran this handler: the command or a button press, who, where. People's data. */
  readonly invocation: Invocation;
  send(text: string, options?: SendOptions): Promise<Sent>;
  /** send, replying to the command's message. */
  reply(text: string, options?: Omit<SendOptions, "reply">): Promise<Sent>;
  edit(
    message: number,
    options: {
      text?: string;
      format?: SendOptions["format"];
      buttons?: Button[][];
      removeButtons?: boolean;
    },
  ): Promise<{ summary: string }>;
  react(message: number, emoji?: string): Promise<void>;
  /**
   * Files, as send: `topic` and `reply` work the same way. An app's server code may also name
   * its own app's kept model results by `{ result, index }` (index 0-based).
   */
  media(
    files: (
      | string
      | { path: string; kind?: string }
      | { result: string; index: number; kind?: string }
    )[],
    options?: Pick<SendOptions, "format" | "buttons" | "silent" | "reply" | "topic"> & {
      caption?: string;
    },
  ): Promise<Pick<Sent, "messages" | "thread" | "note">>;
  delete(messages: number | number[]): Promise<{ summary: string }>;
  /** The chat's latest messages, as the switchboard stored them (people's data). */
  history(last?: number): Promise<unknown>;
  /**
   * Hands a task to a model: `triage` (a small model), `delegate` (a helper
   * agent) or `agent` (the connected session). `task` is your instruction;
   * `data` is what people wrote, shown to the model as data. With `wait`, the
   * answer comes back here; without it, a text answer is sent to the chat.
   */
  push(
    to: PushTarget,
    task: string,
    options?: { data?: unknown; wait?: boolean; model?: string },
  ): Promise<{ request: string } & CommandAnswer>;
  storage: {
    get(key: string, scope?: StorageScope): Promise<unknown>;
    set(key: string, value: unknown, scope?: StorageScope): Promise<unknown>;
    delete(key: string, scope?: StorageScope): Promise<unknown>;
    list(options?: { prefix?: string; limit?: number; scope?: StorageScope }): Promise<unknown>;
    incr(key: string, by?: number, scope?: StorageScope): Promise<unknown>;
    append(key: string, value: unknown, scope?: StorageScope): Promise<unknown>;
  };
  /**
   * Sticker operations (docs/stickers.md), kept to this chat. Sending one
   * (`kind: "pack", op: "send"`) also takes `topic` and `reply` as send does,
   * and its result then says where it went (`thread`, `note`).
   */
  stickers(action: Record<string, unknown>): Promise<unknown>;
  /**
   * Shows a status under the chat's title while the run works, such as
   * "choosing a sticker…" (`choose_sticker`) or "typing…": for `durationMs`
   * (default 60 s, at most 5 minutes), until the run sends a message there, or
   * until the run ends. `null` stops it.
   */
  chatAction(action: ChatAction | null, options?: { durationMs?: number }): Promise<void>;
  /**
   * The bot owner's private chat, e.g. for errors the person who ran the
   * command should not see. `send` as above, text only; with `topic`, in that
   * topic when the owner's chat has topics, else in the chat. Any command may,
   * up to 20 messages an hour.
   */
  owner: {
    send(text: string, options?: OwnerSendOptions): Promise<Sent>;
  };
  log(text: string): Promise<void>;
  /**
   * Inline runs (kind inline): `answer` answers the query, once, within
   * 2.5 s of the run's start. The run may go on working after it (until its
   * timeout), e.g. to refill a cache. Inline runs (and inline-chosen ones)
   * name no chat: only storage, stickers' stash, log and owner.send work.
   */
  inline: {
    answer(results: InlineResult[], options?: InlineAnswerOptions): Promise<{ results: number }>;
  };
  /**
   * Pick runs (kind pick): names the holder (by its name, one of
   * `invocation.pick.holders`) that takes the role's work, once. Pick runs
   * name no chat: only storage, log and owner.send work besides.
   */
  pick(holder: string): Promise<void>;
  /**
   * The command's dialog with the run's person in its chat and topic
   * (docs/design/dialogs.md). While it is open, their plain-text
   * messages there come to the command as runs of kind `dialog-message`.
   * `start` opens one (another command's open there ends, with reason
   * `replaced`; the command's own is replaced silently, or kept beside it
   * when the command is declared `dialog: concurrent`), and the run is
   * in it from then on. `set` replaces the state of the run's dialog;
   * `end` ends it, with no end run. Not for inline or pick runs; an end run
   * cannot start one.
   */
  dialog: {
    start(options?: DialogStartOptions): Promise<{ id: number; started: string; expires: string }>;
    set(state: unknown): Promise<void>;
    end(): Promise<{ ended: boolean }>;
  };
  /**
   * The bot owner's runs only: restarts the switchboard, reporting back
   * (docs/commands.md#restarting-and-reloading). `message` (of this chat) is
   * edited to `text` and "Restarted ✓" once it is back, and the command runs
   * again as kind `restarted` with `data` (JSON, up to 16 KB). On success the
   * switchboard stops, and this run with it: the promise does not resolve.
   */
  restart(options?: {
    reason?: string;
    message?: number;
    text?: string;
    format?: "plain" | "html";
    data?: unknown;
  }): Promise<void>;
  /**
   * The bot owner's runs only: reads the bot's config again and applies what
   * can change without a restart (docs/configuration.md#reloading-the-config).
   * Fails, keeping the running config, when the new one doesn't load.
   */
  reloadConfig(): Promise<ReloadOutcome>;
  /**
   * This program's timers (docs/timers.md#timers-in-code): set one, list
   * them, cancel one by its id or name. Not for inline or pick runs.
   */
  timers: {
    set(timer: TimerOptions): Promise<TimerOutcome>;
    list(): Promise<TimerOutcome>;
    cancel(timer: { id: string } | { name: string }): Promise<TimerOutcome>;
  };
  /**
   * An app's server code only (kind app-request): answers the page's request,
   * once: `body` as JSON (default `{}`) with `status` (200, or 400, 403, 404,
   * 422 for an error the page gets as `AppError`). The page has it at once;
   * the run may go on (posting, say) until its timeout. Returning a value
   * from the `appRequest` handler, without having answered, answers it with 200.
   */
  answer(body?: unknown, status?: number): Promise<void>;
  /**
   * An app's server code only: its own app's storage (every namespace the
   * manifest declares, every scope; not bound by the namespaces' read and
   * write rights, which are the pages'), and events to its open pages.
   */
  app: {
    storage: {
      get(ns: string, key: string, options?: AppStorageOptions): Promise<unknown>;
      set(ns: string, key: string, value: unknown, options?: AppStorageOptions): Promise<unknown>;
      delete(ns: string, key: string, options?: AppStorageOptions): Promise<unknown>;
      list(
        ns: string,
        options?: AppStorageOptions & { prefix?: string; limit?: number },
      ): Promise<unknown>;
      incr(ns: string, key: string, by?: number, options?: AppStorageOptions): Promise<unknown>;
      append(
        ns: string,
        key: string,
        value: unknown,
        options?: AppStorageOptions,
      ): Promise<unknown>;
    };
    /**
     * An event to the app's open pages, as `app_push`: on `app` (everyone),
     * `user` (one person's pages: `user`) or a named channel (`access` when new).
     */
    push(
      channel: string,
      type: string,
      data?: unknown,
      options?: { user?: number; access?: "app" | "owner" | number[] },
    ): Promise<unknown>;
  };
  /** Any call by name, for what the helpers above do not cover. */
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
  /**
   * Waits for every call still in flight (one the handler started without awaiting it), and
   * returns the errors of those that failed. run() does this before it closes.
   */
  settled(): Promise<Error[]>;
  /** Stops listening to the switchboard, so the process can end. */
  close(): void;
}

/** Reads the call and returns a client. Call close() (or use run()) when done. */
export function connect(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<Client> {
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  const waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (e: Error) => void }
  >();
  let next = 1;
  let closed = false;
  // Every call not answered yet, so run() can wait for those the handler didn't await.
  const inFlight = new Set<Promise<unknown>>();
  return new Promise<Client>((resolveClient, rejectClient) => {
    let invocation: Invocation | undefined;
    lines.on("line", (line) => {
      let message: { id?: unknown; ok?: unknown; result?: unknown; error?: unknown };
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (invocation === undefined) {
        invocation = message as unknown as Invocation;
        resolveClient(makeClient(invocation));
        return;
      }
      if (typeof message.id !== "number") {
        return;
      }
      const entry = waiting.get(message.id);
      if (entry === undefined) {
        return;
      }
      waiting.delete(message.id);
      if (message.ok === true) {
        entry.resolve(message.result);
      } else {
        entry.reject(new CallFailed(String(message.error ?? "the call failed")));
      }
    });
    lines.on("close", () => {
      closed = true;
      if (invocation === undefined) {
        rejectClient(new Error("no call came from the switchboard (is this run by teleclaude?)"));
      }
      for (const entry of waiting.values()) {
        entry.reject(new CallFailed("the switchboard closed the connection"));
      }
      waiting.clear();
    });
  });

  function call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (closed) {
      return Promise.reject(new CallFailed("the client is closed"));
    }
    const id = next++;
    const pending = new Promise<unknown>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      output.write(`${JSON.stringify({ id, call: name, args })}\n`);
    });
    inFlight.add(pending);
    const forget = () => inFlight.delete(pending);
    pending.then(forget, forget);
    return pending;
  }

  function makeClient(invocation: Invocation): Client {
    const storage = (op: string, args: Record<string, unknown>, scope?: StorageScope) =>
      call("storage", { op, ...args, ...(scope !== undefined && { scope }) });
    const appStorage = (
      op: string,
      ns: string,
      args: Record<string, unknown>,
      options: AppStorageOptions = {},
    ) =>
      call("appStorage", {
        op,
        ns,
        ...args,
        ...(options.user !== undefined && { user: options.user }),
        ...(options.chat !== undefined && { chat: options.chat }),
        ...(options.thread !== undefined && { thread: options.thread }),
        ...(options.chatInstance !== undefined && { chatInstance: options.chatInstance }),
      });
    return {
      invocation,
      answer: async (body, status) => {
        await call("answer", {
          ...(body !== undefined && { body }),
          ...(status !== undefined && { status }),
        });
      },
      app: {
        storage: {
          get: (ns, key, options) => appStorage("get", ns, { key }, options),
          set: (ns, key, value, options) => appStorage("set", ns, { key, value }, options),
          delete: (ns, key, options) => appStorage("delete", ns, { key }, options),
          list: (ns, options = {}) => {
            const { prefix, limit, ...whose } = options;
            return appStorage(
              "list",
              ns,
              { ...(prefix !== undefined && { prefix }), ...(limit !== undefined && { limit }) },
              whose,
            );
          },
          incr: (ns, key, by, options) =>
            appStorage("incr", ns, { key, ...(by !== undefined && { by }) }, options),
          append: (ns, key, value, options) => appStorage("append", ns, { key, value }, options),
        },
        push: (channel, type, data, options = {}) =>
          call("appPush", {
            channel,
            type,
            ...(data !== undefined && { data }),
            ...(options.user !== undefined && { user: options.user }),
            ...(options.access !== undefined && { access: options.access }),
          }),
      },
      send: (text, options = {}) => call("send", { text, ...options }) as Promise<Sent>,
      reply: (text, options = {}) =>
        call("send", { text, ...options, reply: true }) as Promise<Sent>,
      edit: (message, options) =>
        call("edit", { message, ...options }) as Promise<{ summary: string }>,
      react: async (message, emoji) => {
        await call("react", { message, ...(emoji !== undefined && { emoji }) });
      },
      media: (files, options = {}) =>
        call("media", { files, ...options }) as Promise<Pick<Sent, "messages" | "thread" | "note">>,
      delete: (messages) =>
        call("delete", Array.isArray(messages) ? { messages } : { message: messages }) as Promise<{
          summary: string;
        }>,
      history: (last) => call("history", last === undefined ? {} : { last }),
      push: (to, task, options = {}) =>
        call("push", { to, task, ...options }) as Promise<{ request: string } & CommandAnswer>,
      storage: {
        get: (key, scope) => storage("get", { key }, scope),
        set: (key, value, scope) => storage("set", { key, value }, scope),
        delete: (key, scope) => storage("delete", { key }, scope),
        list: (options = {}) => {
          const { scope, ...rest } = options;
          return storage("list", rest, scope);
        },
        incr: (key, by, scope) => storage("incr", { key, ...(by !== undefined && { by }) }, scope),
        append: (key, value, scope) => storage("append", { key, value }, scope),
      },
      stickers: (action) => call("stickers", action),
      owner: {
        send: (text, options = {}) =>
          call("send", { text, ...options, to: "owner" }) as Promise<Sent>,
      },
      chatAction: async (action, options = {}) => {
        await call("chatAction", action === null ? { stop: true } : { action, ...options });
      },
      log: async (text) => {
        await call("log", { text });
      },
      inline: {
        answer: (results, options = {}) =>
          call("inline", { op: "answer", results, ...options }) as Promise<{ results: number }>,
      },
      pick: async (holder) => {
        await call("pick", { holder });
      },
      dialog: {
        start: (options = {}) =>
          call("dialog", { op: "start", ...options }) as Promise<{
            id: number;
            started: string;
            expires: string;
          }>,
        set: async (state) => {
          await call("dialog", { op: "set", state });
        },
        end: () => call("dialog", { op: "end" }) as Promise<{ ended: boolean }>,
      },
      restart: async (options = {}) => {
        await call("restart", options);
      },
      reloadConfig: () => call("reloadConfig") as Promise<ReloadOutcome>,
      timers: {
        set: (timer) => call("timer", { op: "set", timer }) as Promise<TimerOutcome>,
        list: () => call("timer", { op: "list" }) as Promise<TimerOutcome>,
        cancel: (timer) => call("timer", { op: "cancel", ...timer }) as Promise<TimerOutcome>,
      },
      call,
      settled: async () => {
        const errors: Error[] = [];
        while (inFlight.size > 0) {
          for (const outcome of await Promise.allSettled([...inFlight])) {
            if (outcome.status === "rejected") {
              errors.push(outcome.reason as Error);
            }
          }
        }
        return errors;
      },
      close: () => {
        closed = true;
        lines.close();
        if ("unref" in input && typeof input.unref === "function") {
          input.unref();
        }
      },
    };
  }
}

/** What `reloadConfig` came to. */
export interface ReloadOutcome {
  /** Nothing in the bot's config changed. */
  unchanged: boolean;
  /** What changed and took effect now. */
  applied: string[];
  /** What changed and takes a restart. */
  restart: string[];
}

/**
 * A handler. What it returns is ignored, but for an `appRequest` handler: a
 * value other than undefined, when the run has not answered, is its answer (200).
 */
export type Handler = (client: Client) => unknown;

/** A handler per kind of call; a kind without one is left unanswered (an inline query gets no results). */
export interface Handlers {
  /** The command itself (`/name`). */
  command?: Handler;
  /** A press of a button a run sent. */
  button?: Handler;
  /** An inline query under the command's keyword: answer with `tc.inline.answer`. */
  inline?: Handler;
  /** Someone posted one of the inline results (`invocation.inline.result` is its id). */
  inlineChosen?: Handler;
  /** A `pick` role's work to route: name its holder with `tc.pick`. */
  pick?: Handler;
  /** A plain-text message the command's open dialog took (`invocation.text`), or an edit of one (`invocation.edited`). */
  dialogMessage?: Handler;
  /** A dialog ended without the command asking (`invocation.dialog.reason`). */
  dialogEnd?: Handler;
  /** The switchboard is back after a restart this command asked for (`invocation.restarted`). */
  restarted?: Handler;
  /** A scheduled job is due (`invocation.job`: its name and the minute; docs/jobs.md). */
  job?: Handler;
  /** A timer this program set fired (`invocation.timer`: its id, name, data; docs/timers.md#timers-in-code). */
  timer?: Handler;
  /** A request to a route of a Mini App's server code (`invocation.app`; docs/apps.md#server-code). */
  appRequest?: Handler;
}

const HANDLER_OF: Record<InvocationKind, keyof Handlers> = {
  command: "command",
  button: "button",
  inline: "inline",
  "inline-chosen": "inlineChosen",
  pick: "pick",
  "dialog-message": "dialogMessage",
  "dialog-end": "dialogEnd",
  restarted: "restarted",
  job: "job",
  timer: "timer",
  "app-request": "appRequest",
};

/**
 * Calls the handler for the client's call: the one handler, or the one for
 * its kind. An inline query with no `inline` handler gets an empty answer.
 */
export async function dispatch(client: Client, handler: Handler | Handlers): Promise<void> {
  const chosen =
    typeof handler === "function"
      ? handler
      : handler[HANDLER_OF[client.invocation.kind] ?? "command"];
  if (chosen !== undefined) {
    const returned = await chosen(client);
    if (client.invocation.kind === "app-request" && returned !== undefined) {
      try {
        await client.answer(returned);
      } catch (error) {
        // Answered already with tc.answer: what it returned is not an answer then.
        if (!/answered already/.test((error as Error).message)) {
          throw error;
        }
      }
    }
  } else if (client.invocation.kind === "inline") {
    await client.inline.answer([]);
  }
}

/**
 * Runs a handler: connects, calls it (or the one for the kind of call),
 * closes, and sets the exit code (1 when it throws, with the error on
 * standard error).
 */
export async function run(handler: Handler | Handlers): Promise<void> {
  const client = await connect();
  try {
    await dispatch(client, handler);
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
  }
  // A call the handler started without awaiting it (a `tc.log(...)`, say) finishes before the
  // connection closes, instead of being cut off by it; one that failed fails the run.
  for (const error of await client.settled()) {
    process.exitCode = 1;
    process.stderr.write(
      `a call the handler did not await failed: ${error.stack ?? String(error)}\n`,
    );
  }
  client.close();
}
