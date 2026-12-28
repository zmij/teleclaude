/**
 * Pre-filled forms in Telegram, the switchboard's own (docs/design/runner-extensions.md:
 * `/spawn` is the first; `/github_app` is meant to be the next). One message
 * lists every field with its value or default; a field's button turns the same
 * message into its picker (choices, toggles, paged lists, locked entries with
 * their reason), and a pick brings the form back. A typed field asks with a
 * ForceReply prompt inside a dialogue (docs/design/dialogs.md): the answer is
 * checked (which may take a while: an availability check), a refusal asks
 * again with the reason, and the form comes back at the bottom of the chat.
 * The final action's button runs the definition's action, which may show its
 * progress in the form's message, then its outcome; an outcome the owner can
 * fix brings the form back with the reason.
 *
 * The engine knows no fields: a {@link FormDefinition} gives the state, the
 * field lines, the pickers and the action. Buttons carry closures; the
 * callback data names the form, the render and the button
 * (`<prefix>:<form>:<render>:<n>`), so a press on a stale message is told so.
 * Forms live in memory (a restart forgets them), one live form per engine: a
 * new one retires the one before it. For the bot's owner only.
 *
 * However a form ends (finished, done, cancelled, replaced, restarting, the
 * switchboard stopping), its message loses its buttons: an edit without rows
 * drops them, and where an edit or a delete fails, they are taken off alone.
 */
import { FormatError, type Formatted, parseMarkdown } from "../shared/format.js";

/**
 * A button as it goes out: callback data, or (no press comes back) a link, a
 * Mini App page (`web_app`, private chats only) or a text to copy.
 */
export interface FormMessageButton {
  text: string;
  data?: string;
  url?: string;
  webApp?: string;
  copy?: string;
}

/** A message of a form: HTML, with rows of buttons (none: the buttons go). */
export interface FormMessage {
  html: string;
  rows?: FormMessageButton[][];
}

/** Where a picker is: the definition's view id, a page, and data it loaded when it opened. */
export interface ViewRef {
  id: string;
  page?: number;
  data?: unknown;
}

/** A button: what a press runs, or, locked, why it can't be pressed. */
export interface FormButton<S> {
  text: string;
  run?: (ctx: FormContext<S>) => void | Promise<void>;
  /** Shown with 🔒; a press shows the reason and runs nothing. */
  locked?: string;
  /** A label, not a choice (a page number): a press shows this and runs nothing. */
  toast?: string;
  /** A link instead of a press (nothing comes back). */
  url?: string;
  /** A Mini App page instead of a press (`web_app`; private chats only). */
  webApp?: string;
  /** Copies this text instead of a press (`copy_text`). */
  copy?: string;
}

/** A picker as the definition draws it. */
export interface FormView<S> {
  html: string;
  rows: FormButton<S>[][];
  /** The label of Back under it; false: none (the rows have their own). Default "⬅️ Back". */
  back?: string | false;
}

/** A field typed through a prompt. */
export interface TypedField<S> {
  /**
   * The prompt's question, in the bot's markdown (`parseMarkdown`, as the `send` tool's
   * `format: markdown`): `**bold**`, `` `code` ``. Text from outside goes in through
   * `escapeMarkdown`.
   */
  ask: string;
  placeholder: string;
  /** Takes the answer into the state; a refusal (the reason) asks again. May be async. */
  take: (text: string, ctx: FormContext<S>) => Promise<string | undefined> | string | undefined;
  /**
   * The answer is a secret (a login's one-time code): the switchboard deletes it from the chat
   * at once and stores none of it. A refusal never repeats it.
   */
  secret?: true;
  /** After the answer (or none), the form comes back at the view it was asked from, not home. */
  stay?: true;
}

/** A field of the form: its line, and what its button does. */
export interface FormField<S> {
  /** The button's text ("🖥 Runner"). */
  button: string;
  /** The form's line for it (HTML: "🖥 <b>Runner</b>: …"). */
  line: string;
  /** The picker it opens, or a run that opens one (loading what it shows first). */
  open?: ViewRef | ((ctx: FormContext<S>) => void | Promise<void>);
  /** Or a value typed straight away. */
  typed?: TypedField<S>;
  locked?: string;
  /** Left out of the buttons (its line still shows). */
  noButton?: true;
}

/** What the action came to. */
export type FormOutcome =
  /** Done: the form's message becomes this (HTML), without buttons. */
  | { done: string }
  /** Not done, and the owner can fix it: the form comes back with this note. */
  | { retry: string }
  /**
   * Under way: the form's message shows this view of the definition (the
   * action's progress, with its own buttons) and stays live; the action's
   * {@link FormLive} draws it again as things change, and a view's button
   * ends it ({@link FormContext.finish}) or brings the form back.
   */
  | { view: ViewRef };

/** A live form, as an action that goes on after it returned holds it. */
export interface FormLive<S> {
  /**
   * Runs a step in turn with the presses (none: just draw the view again);
   * false when the form is gone (cancelled, finished, or replaced by a newer one).
   */
  update(step?: (ctx: FormContext<S>) => void | Promise<void>): boolean;
  /** Whether the form is still live. */
  readonly live: boolean;
}

/** What a form is made of. */
export interface FormDefinition<S, I> {
  /** A short name: the dialogue's (`builtin:<name>`) and the callback prefix's. */
  name: string;
  /** The form's first line (HTML). */
  title: (state: S) => string;
  fields: (state: S) => FormField<S>[];
  /** Rows between the fields' buttons and the action's (an edit of the folder, say). */
  extraRows?: (state: S) => FormButton<S>[][];
  /** Whether a field must be set first: the action's refusal, or undefined. */
  missing?: (state: S) => string | undefined;
  /** A picker. */
  view: (ref: ViewRef, ctx: FormContext<S>) => FormView<S>;
  action: {
    button: string;
    /**
     * Runs it; `progress` shows a line in the form's message meanwhile, and
     * `live` lets an action that goes on (an outcome with a view) update it later.
     */
    run: (
      state: S,
      progress: (html: string) => Promise<void>,
      live: FormLive<S>,
    ) => Promise<FormOutcome>;
  };
  /**
   * The form's start, from what the command was given: its state, a note, the
   * view to show first (else the form), or `act` to run the action at once.
   * `refuse` answers instead of a form.
   */
  init: (
    input: I,
  ) => Promise<{ state: S; note?: string; view?: ViewRef; act?: true } | { refuse: string }>;
  /** Shown while `init` works. */
  loading?: string;
  cancelled?: string;
  /**
   * The button that ends the form without its action, beside it (default
   * "✖️ Cancel"). A status or settings page with nothing pending to discard
   * (its action refreshes, or its changes apply at once) says "✖️ Close".
   */
  dismiss?: string;
  /** Called once when the form ends, however it ends: to clear up what it left in the chat. */
  closed?: (state: S) => void;
}

/** What a button's run and a typed field's take can do. */
export interface FormContext<S> {
  readonly state: S;
  /** The picker shown now (the form is `{id: "form"}`). */
  readonly view: ViewRef;
  /** Opens a picker over this one (Back comes back here). */
  open(view: ViewRef): void;
  /** Shows another page or data of the picker in place. */
  replace(view: ViewRef): void;
  back(): void;
  /** Back to the form. */
  home(): void;
  /** A note under the next render (a warning, or what changed). */
  note(text: string): void;
  /** Asks for a typed value. */
  ask(field: TypedField<S>): void;
  /** Runs the action. */
  act(): void;
  cancel(): void;
  /** Ends the form: its message becomes this (HTML), without buttons. */
  finish(html: string): void;
  /**
   * Ends the form and restarts the switchboard, reporting back
   * (docs/design/extensions.md#a-restart-that-reports-back): the message
   * becomes `html` with a "Restarting…" line, and once the switchboard is back,
   * `html` with "Restarted ✓" and the new version. `data` goes to the form's
   * extension's `onRestarted`. A restart that can't start says why in the message.
   */
  restart(reason: string, html: string, data?: unknown): void;
  /** Runs a step later, in turn with the presses (a late answer): the view is shown again after it. */
  later(step: (ctx: FormContext<S>) => void | Promise<void>): void;
}

/** What the engine needs from the switchboard. */
export interface FormPort {
  ownerId: number;
  send(chatId: number, threadId: number | undefined, message: FormMessage): Promise<number>;
  /** Edits a message; without rows its buttons go (an empty keyboard, not a kept one). */
  edit(chatId: number, messageId: number, message: FormMessage): Promise<void>;
  /**
   * Takes the buttons off a message, leaving its text: the fallback when an
   * edit or a delete of a form's message failed, so nothing stale stays pressable.
   */
  removeButtons(chatId: number, messageId: number): Promise<void>;
  /**
   * The thread a message to this chat and thread goes to: in a private chat with topics, one
   * that names none lands in a topic (General, or the owner's active one). The prompt's dialogue
   * is opened there, where the answer comes from. None: the thread as given.
   */
  sendsTo?(chatId: number, threadId: number | undefined): Promise<number | undefined>;
  /** A ForceReply prompt (formatted: {@link promptText}); its message id. */
  prompt(
    chatId: number,
    threadId: number | undefined,
    text: Formatted,
    placeholder: string,
  ): Promise<number>;
  delete(chatId: number, messageId: number): Promise<void>;
  /**
   * Opens the form's dialogue for the owner there, or (with `id`) keeps the
   * open one, with a new prompt; returns its id.
   */
  dialog(
    name: string,
    chatId: number,
    threadId: number | undefined,
    prompt: number,
    id?: number,
  ): number;
  endDialog(id: number): void;
  log(line: string): void;
  /**
   * Restarts the switchboard, keeping the notice for the next one (the form's
   * message to edit, and data for its extension); none: forms can't restart it.
   * Rejects when the restart can't start.
   */
  restart?(reason: string, notice: FormRestartNotice): Promise<void>;
}

/** What a form's restart hands over: its message, as it reads after the restart. */
export interface FormRestartNotice {
  chatId: number;
  threadId?: number;
  messageId?: number;
  html: string;
  data?: unknown;
}

/** The line a form's message shows while the switchboard restarts. */
export const RESTARTING_LINE = "🔄 Restarting the switchboard…";

/** The dialogue's command name for a form: no code command can have it (names take no colon). */
export function formDialogName(name: string): string {
  return `builtin:${name}`;
}

/** Buttons two to a row. */
export function pairs<T>(items: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += 2) {
    rows.push(items.slice(index, index + 2));
  }
  return rows;
}

/** How long a typed answer may take before the form comes back unchanged. */
export const FORM_PROMPT_MS = 600_000;

/** Items per page of a picker's list (four rows of two buttons). */
export const FORM_PAGE = 8;

/** A page of a list held in full. */
export function pageOf<T>(
  items: readonly T[],
  page: number,
): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / FORM_PAGE));
  const at = Math.min(Math.max(0, page), pages - 1);
  return { items: items.slice(at * FORM_PAGE, at * FORM_PAGE + FORM_PAGE), page: at, pages };
}

/**
 * The paging row of a list: ‹, "2/5" (or "2" when the count is not known)
 * and ›; empty for a single page. `go` shows another page.
 */
export function pager<S>(
  page: number,
  pages: number | undefined,
  more: boolean,
  go: (page: number, ctx: FormContext<S>) => void | Promise<void>,
): FormButton<S>[] {
  const row: FormButton<S>[] = [];
  if (page > 0) {
    row.push({ text: "‹", run: (ctx) => go(page - 1, ctx) });
  }
  if (page > 0 || more) {
    row.push({
      text: pages === undefined ? `${page + 1}` : `${page + 1}/${pages}`,
      toast: pages === undefined ? `Page ${page + 1}` : `Page ${page + 1} of ${pages}`,
    });
  }
  if (more) {
    row.push({ text: "›", run: (ctx) => go(page + 1, ctx) });
  }
  return row;
}

/** A list's buttons, two to a row, with its paging row. */
export function pagedRows<S>(
  buttons: readonly FormButton<S>[],
  paging: FormButton<S>[],
): FormButton<S>[][] {
  return [...pairs(buttons), ...(paging.length > 0 ? [paging] : [])];
}

/**
 * A typed field's prompt: the refusal's reason (literal), the question (markdown, plain when it
 * doesn't parse: its markers taken out, never shown raw) and how to answer or go back (literal).
 */
export function promptText(ask: string, error?: string): Formatted {
  let question: Formatted;
  try {
    question = parseMarkdown(ask);
  } catch (failed) {
    if (!(failed instanceof FormatError)) {
      throw failed;
    }
    question = { text: ask.replace(/\\(.)|\*\*|~~|\|\||`/g, "$1"), entities: [] };
  }
  const head = `${error === undefined ? "" : `⚠️ ${error}\n\n`}✍️ `;
  return {
    text: `${head}${question.text}\n\nReply here, or send /cancel to go back to the form.`,
    entities: question.entities.map((entity) => ({
      ...entity,
      offset: entity.offset + head.length,
    })),
  };
}

export const escapeHtml = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

interface Live<S> {
  id: number;
  chatId: number;
  threadId: number | undefined;
  messageId?: number | undefined;
  /** What the form's message shows now (kept when the switchboard stops). */
  html?: string | undefined;
  promptId?: number | undefined;
  dialog?: number | undefined;
  awaiting?: TypedField<S> | undefined;
  /** The pickers open, the form at the bottom. */
  stack: ViewRef[];
  note?: string | undefined;
  state: S;
  /** The buttons of the latest renders: a press names a render and a button. */
  renders: Map<number, FormButton<S>[]>;
  render: number;
  busy: boolean;
  closed: boolean;
  queue: Promise<void>;
}

/** What a run asked for, done once it returned. */
type Effect<S> =
  | { kind: "show" }
  | { kind: "ask"; field: TypedField<S> }
  | { kind: "act" }
  | { kind: "cancel" }
  | { kind: "finish"; html: string }
  | { kind: "restart"; reason: string; html: string; data?: unknown };

const HOME: ViewRef = { id: "form" };

/** One form command: its live form, its pickers, prompts and action. */
export class FormEngine<S, I> {
  readonly #definition: FormDefinition<S, I>;
  readonly #port: FormPort;
  #live: Live<S> | undefined;
  #nextId = 1;
  /** The latest step queued, of any form. */
  #last: Promise<void> = Promise.resolve();

  constructor(definition: FormDefinition<S, I>, port: FormPort) {
    this.#definition = definition;
    this.#port = port;
  }

  /** The form's name (its command's, and its callback prefix). */
  get name(): string {
    return this.#definition.name;
  }

  /** The dialogue's command name. */
  get dialogName(): string {
    return formDialogName(this.#definition.name);
  }

  /** Resolves once the live form has done what it was asked so far (tests). */
  async idle(): Promise<void> {
    let seen: Promise<void> | undefined;
    while (seen !== this.#last) {
      seen = this.#last;
      await seen;
    }
  }

  /** The live form's state (tests). */
  get state(): S | undefined {
    return this.#live?.state;
  }

  /** Opens a form in a chat (the owner's), retiring the one before it. */
  async open(params: { chatId: number; threadId: number | undefined; input: I }): Promise<void> {
    await this.#retire("Replaced by a newer form below.");
    const id = this.#nextId++;
    const loading =
      this.#definition.loading === undefined
        ? undefined
        : await this.#port.send(params.chatId, params.threadId, {
            html: this.#definition.loading,
          });
    const started = await this.#definition.init(params.input);
    if ("refuse" in started) {
      if (loading === undefined) {
        await this.#port.send(params.chatId, params.threadId, { html: started.refuse });
      } else {
        await this.#port.edit(params.chatId, loading, { html: started.refuse });
      }
      return;
    }
    const live: Live<S> = {
      id,
      chatId: params.chatId,
      threadId: params.threadId,
      ...(loading !== undefined && { messageId: loading }),
      stack: [HOME, ...(started.view === undefined ? [] : [started.view])],
      ...(started.note !== undefined && { note: started.note }),
      state: started.state,
      renders: new Map(),
      render: 0,
      busy: false,
      closed: false,
      queue: Promise.resolve(),
    };
    // A newer /spawn may have come while init asked the runners.
    await this.#retire("Replaced by a newer form below.");
    this.#live = live;
    await this.#enqueue(live, async () => {
      if (started.act === true) {
        await this.#act(live);
      } else {
        await this.#show(live);
      }
    });
  }

  /**
   * A press on a button (callback data); `handled` is false for another
   * engine's. The toast answers the press at once; the run goes in turn.
   */
  press(data: string | undefined, fromId: number): { handled: boolean; toast?: string } {
    const prefix = `${this.#definition.name}:`;
    if (data === undefined || !data.startsWith(prefix)) {
      return { handled: false };
    }
    const match = /^(\d+):(\d+):(\d+)$/.exec(data.slice(prefix.length));
    if (match === null) {
      return { handled: false };
    }
    if (fromId !== this.#port.ownerId) {
      return { handled: true, toast: "Only the bot's owner can do this." };
    }
    const live = this.#live;
    if (live === undefined || live.id !== Number(match[1]) || live.closed) {
      return {
        handled: true,
        toast: `This form is out of date: send /${this.#definition.name} for a fresh one.`,
      };
    }
    const button = live.renders.get(Number(match[2]))?.[Number(match[3])];
    if (button === undefined) {
      return { handled: true, toast: "That was an older view of the form: use it as it is now." };
    }
    if (button.locked !== undefined || button.toast !== undefined) {
      return { handled: true, toast: (button.locked ?? button.toast ?? "").slice(0, 190) };
    }
    if (live.busy) {
      return { handled: true, toast: "Working on it…" };
    }
    const run = button.run;
    if (run !== undefined) {
      void this.#enqueue(live, () => this.#run(live, run));
    }
    return { handled: true };
  }

  /** Whether the answer the form waits for is a secret (deleted at once, never stored). */
  awaitingSecret(): boolean {
    return this.#live?.awaiting?.secret === true;
  }

  /** The owner's typed answer, which the form's dialogue took. */
  async answer(text: string): Promise<void> {
    const live = this.#live;
    if (live === undefined || live.awaiting === undefined) {
      return;
    }
    await this.#enqueue(live, () => this.#take(live, text.trim()));
  }

  /** The dialogue ended without an answer: /cancel, its timeout, or another took its place. */
  async dialogEnded(id: number, reason: string): Promise<void> {
    const live = this.#live;
    if (live === undefined || live.dialog !== id) {
      return;
    }
    live.dialog = undefined;
    await this.#enqueue(live, () =>
      this.#reform(
        live,
        reason === "timeout"
          ? "The answer timed out; nothing changed."
          : reason === "replaced"
            ? "Another command took the chat's answers; nothing changed."
            : undefined,
      ),
    );
  }

  /**
   * The switchboard stops: the live form ends, its message keeping what it
   * shows, with a line saying so, and no buttons (a restart forgets forms).
   */
  async stop(): Promise<void> {
    const live = this.#live;
    if (live === undefined) {
      return;
    }
    const line = `<i>The switchboard stopped, and this form with it: send /${this.#definition.name} for a fresh one.</i>`;
    await this.#retire(live.html === undefined ? line : `${live.html}\n\n${line}`);
  }

  // ------------------------------------------------------------------ internals

  #enqueue(live: Live<S>, step: () => Promise<void>): Promise<void> {
    const next = live.queue.then(async () => {
      if (live.closed) {
        return;
      }
      try {
        await step();
      } catch (error) {
        this.#port.log(`the /${this.#definition.name} form failed: ${(error as Error).message}`);
      }
    });
    live.queue = next;
    this.#last = next;
    return next;
  }

  #close(live: Live<S>): void {
    if (!live.closed) {
      try {
        this.#definition.closed?.(live.state);
      } catch (error) {
        this.#port.log(
          `the /${this.#definition.name} form's clear-up failed: ${(error as Error).message}`,
        );
      }
    }
    live.closed = true;
    if (this.#live === live) {
      this.#live = undefined;
    }
    if (live.dialog !== undefined) {
      this.#port.endDialog(live.dialog);
      live.dialog = undefined;
    }
  }

  async #retire(line: string): Promise<void> {
    const live = this.#live;
    if (live === undefined) {
      return;
    }
    this.#close(live);
    await this.#dropPrompt(live);
    if (live.messageId !== undefined) {
      await this.#edit(live, live.messageId, { html: line });
    }
  }

  /** Deletes the prompt of a typed field, if one is out. */
  async #dropPrompt(live: Live<S>): Promise<void> {
    if (live.promptId === undefined) {
      return;
    }
    const prompt = live.promptId;
    live.promptId = undefined;
    await this.#port.delete(live.chatId, prompt).catch((error: unknown) => {
      this.#port.log(
        `deleting the /${this.#definition.name} form's prompt failed: ${(error as Error).message}`,
      );
    });
  }

  /**
   * Edits a message of the form; when the edit fails, at least its buttons go
   * (they would be stale). False when the edit failed.
   */
  async #edit(live: Live<S>, messageId: number, message: FormMessage): Promise<boolean> {
    try {
      await this.#port.edit(live.chatId, messageId, message);
      if (messageId === live.messageId) {
        live.html = message.html;
      }
      return true;
    } catch (error) {
      if (/message is not modified/i.test((error as Error).message)) {
        return true;
      }
      this.#port.log(
        `editing the /${this.#definition.name} form failed: ${(error as Error).message}`,
      );
      await this.#strip(live.chatId, messageId);
      return false;
    }
  }

  /** Takes the buttons off a message whose edit or delete failed. */
  async #strip(chatId: number, messageId: number): Promise<void> {
    try {
      await this.#port.removeButtons(chatId, messageId);
    } catch (error) {
      if (/message is not modified/i.test((error as Error).message)) {
        return;
      }
      this.#port.log(
        `removing the buttons of the /${this.#definition.name} form failed: ${(error as Error).message}`,
      );
    }
  }

  /** A context for one run: what it asked for is the effect. */
  #context(live: Live<S>, effect: { value: Effect<S> }): FormContext<S> {
    const top = (): ViewRef => live.stack.at(-1) ?? HOME;
    return {
      state: live.state,
      get view() {
        return top();
      },
      open: (view) => {
        live.stack.push(view);
      },
      replace: (view) => {
        if (live.stack.length > 1) {
          live.stack[live.stack.length - 1] = view;
        } else {
          live.stack.push(view);
        }
      },
      back: () => {
        if (live.stack.length > 1) {
          live.stack.pop();
        }
      },
      home: () => {
        live.stack = [HOME];
      },
      note: (text) => {
        live.note = live.note === undefined ? text : `${live.note}\n${text}`;
      },
      ask: (field) => {
        effect.value = { kind: "ask", field };
      },
      act: () => {
        effect.value = { kind: "act" };
      },
      cancel: () => {
        effect.value = { kind: "cancel" };
      },
      finish: (html) => {
        effect.value = { kind: "finish", html };
      },
      restart: (reason, html, data) => {
        effect.value = { kind: "restart", reason, html, ...(data !== undefined && { data }) };
      },
      later: (step) => {
        void this.#enqueue(live, () => this.#run(live, step, false));
      },
    };
  }

  /** Runs a button's (or a late) step, then does what it asked. */
  async #run(
    live: Live<S>,
    step: (ctx: FormContext<S>) => void | Promise<void>,
    fresh = true,
  ): Promise<void> {
    if (fresh) {
      live.note = undefined;
    }
    const effect: { value: Effect<S> } = { value: { kind: "show" } };
    live.busy = true;
    try {
      await step(this.#context(live, effect));
    } finally {
      live.busy = false;
    }
    switch (effect.value.kind) {
      case "ask":
        await this.#ask(live, effect.value.field);
        return;
      case "act":
        await this.#act(live);
        return;
      case "cancel":
        await this.#retire(this.#definition.cancelled ?? "Cancelled: nothing was done.");
        return;
      case "finish":
        this.#close(live);
        await this.#dropPrompt(live);
        await this.#update(live, { html: effect.value.html });
        return;
      case "restart":
        await this.#restart(live, effect.value);
        return;
      default:
        if (live.awaiting === undefined) {
          await this.#show(live);
        }
    }
  }

  /** Ends the form with "Restarting…", then restarts with a notice to edit it once back. */
  async #restart(
    live: Live<S>,
    asked: { reason: string; html: string; data?: unknown },
  ): Promise<void> {
    this.#close(live);
    await this.#dropPrompt(live);
    const restart = this.#port.restart;
    if (restart === undefined) {
      await this.#update(live, {
        html: `${asked.html}\n\n⚠️ This switchboard can't be restarted from a form: restart it with /teleclaude restart.`,
      });
      return;
    }
    await this.#update(live, { html: `${asked.html}\n\n${RESTARTING_LINE}` });
    const notice: FormRestartNotice = {
      chatId: live.chatId,
      ...(live.threadId !== undefined && { threadId: live.threadId }),
      ...(live.messageId !== undefined && { messageId: live.messageId }),
      html: asked.html,
      ...(asked.data !== undefined && { data: asked.data }),
    };
    // Not awaited in turn: on success the switchboard stops; a failure says so in the message.
    void restart.call(this.#port, asked.reason, notice).catch(async (error: unknown) => {
      this.#port.log(
        `the /${this.#definition.name} form's restart failed: ${(error as Error).message}`,
      );
      await this.#update(live, {
        html: `${asked.html}\n\n❌ The restart failed: ${escapeHtml((error as Error).message)}`,
      }).catch(() => {});
    });
  }

  async #ask(live: Live<S>, field: TypedField<S>, error?: string): Promise<void> {
    if (live.messageId !== undefined && live.promptId === undefined) {
      await this.#edit(live, live.messageId, {
        html: "<i>The form comes back after your answer below.</i>",
      });
    }
    await this.#dropPrompt(live);
    const text = promptText(field.ask, error);
    // The thread the prompt lands in: its dialogue is keyed there, where the answer comes from.
    const thread = (await this.#port.sendsTo?.(live.chatId, live.threadId)) ?? live.threadId;
    live.promptId = await this.#port.prompt(
      live.chatId,
      thread,
      text,
      field.placeholder.slice(0, 64),
    );
    live.awaiting = field;
    live.dialog = this.#port.dialog(
      this.dialogName,
      live.chatId,
      thread,
      live.promptId,
      live.dialog,
    );
  }

  async #take(live: Live<S>, text: string): Promise<void> {
    const field = live.awaiting;
    if (field === undefined) {
      return;
    }
    live.note = undefined;
    const effect: { value: Effect<S> } = { value: { kind: "show" } };
    live.busy = true;
    let error: string | undefined;
    try {
      error = await field.take(text, this.#context(live, effect));
    } finally {
      live.busy = false;
    }
    if (error !== undefined) {
      await this.#ask(live, field, error);
      return;
    }
    await this.#reform(live, live.note);
  }

  /** The form back at the bottom of the chat, after a prompt. */
  async #reform(live: Live<S>, note?: string): Promise<void> {
    const stay = live.awaiting?.stay === true;
    if (live.dialog !== undefined) {
      this.#port.endDialog(live.dialog);
      live.dialog = undefined;
    }
    await this.#dropPrompt(live);
    if (live.messageId !== undefined) {
      const old = live.messageId;
      live.messageId = undefined;
      live.html = undefined;
      await this.#port.delete(live.chatId, old).catch(async (error: unknown) => {
        this.#port.log(
          `deleting the /${this.#definition.name} form's message failed: ${(error as Error).message}`,
        );
        await this.#strip(live.chatId, old);
      });
    }
    live.awaiting = undefined;
    live.note = note;
    if (!stay) {
      live.stack = [HOME];
    }
    await this.#show(live);
  }

  async #act(live: Live<S>): Promise<void> {
    const missing = this.#definition.missing?.(live.state);
    if (missing !== undefined) {
      live.note = missing;
      live.stack = [HOME];
      await this.#show(live);
      return;
    }
    live.busy = true;
    let outcome: FormOutcome;
    const handle: FormLive<S> = {
      update: (step) => {
        if (live.closed) {
          return false;
        }
        void this.#enqueue(live, () => this.#run(live, step ?? (() => {}), false));
        return true;
      },
      get live() {
        return !live.closed;
      },
    };
    try {
      outcome = await this.#definition.action.run(
        live.state,
        (html) => this.#update(live, { html }),
        handle,
      );
    } catch (error) {
      outcome = { retry: (error as Error).message };
    } finally {
      live.busy = false;
    }
    if ("done" in outcome) {
      this.#close(live);
      await this.#dropPrompt(live);
      await this.#update(live, { html: outcome.done });
      return;
    }
    if ("view" in outcome) {
      live.note = undefined;
      live.stack = [HOME, outcome.view];
      await this.#show(live);
      return;
    }
    live.note = outcome.retry;
    live.stack = [HOME];
    await this.#show(live);
  }

  async #update(live: Live<S>, message: FormMessage): Promise<void> {
    if (live.messageId === undefined || !(await this.#edit(live, live.messageId, message))) {
      // A new message: the first, or the old one couldn't be edited (its buttons went).
      live.messageId = await this.#port.send(live.chatId, live.threadId, message);
      live.html = message.html;
    }
  }

  async #show(live: Live<S>): Promise<void> {
    const effect: { value: Effect<S> } = { value: { kind: "show" } };
    const ctx = this.#context(live, effect);
    const view = ctx.view;
    let built: FormView<S>;
    if (view.id === HOME.id) {
      built = this.#form(live);
    } else {
      built = this.#definition.view(view, ctx);
      if (built.back !== false) {
        built = {
          ...built,
          rows: [...built.rows, [{ text: built.back ?? "⬅️ Back", run: (c) => c.back() }]],
        };
      }
    }
    const buttons: FormButton<S>[] = [];
    const render = ++live.render;
    const rows = built.rows
      .map((row) =>
        row.map((button): FormMessageButton => {
          if (button.locked === undefined) {
            if (button.url !== undefined) {
              return { text: button.text, url: button.url };
            }
            if (button.webApp !== undefined) {
              return { text: button.text, webApp: button.webApp };
            }
            if (button.copy !== undefined) {
              return { text: button.text, copy: button.copy };
            }
          }
          buttons.push(button);
          return {
            text:
              button.locked === undefined ? button.text : `🔒 ${button.text.replace(/^🔒 /, "")}`,
            data: `${this.#definition.name}:${live.id}:${render}:${buttons.length - 1}`,
          };
        }),
      )
      .filter((row) => row.length > 0);
    live.renders.set(render, buttons);
    for (const old of [...live.renders.keys()]) {
      if (old <= render - 4) {
        live.renders.delete(old);
      }
    }
    const note = live.note === undefined ? "" : `\n\n⚠️ ${escapeHtml(live.note)}`;
    await this.#update(live, { html: `${built.html}${note}`, rows });
  }

  /** The form: the title, a line per field, a button per field, the action and Cancel (or Close). */
  #form(live: Live<S>): FormView<S> {
    const definition = this.#definition;
    const fields = definition.fields(live.state);
    const fieldButtons: FormButton<S>[] = fields
      .filter((field) => field.noButton !== true)
      .map((field) => {
        if (field.locked !== undefined) {
          return { text: field.button, locked: field.locked };
        }
        const open = field.open;
        const typed = field.typed;
        return {
          text: field.button,
          run: (ctx: FormContext<S>) => {
            if (typed !== undefined) {
              ctx.ask(typed);
            } else if (typeof open === "function") {
              return open(ctx);
            } else if (open !== undefined) {
              ctx.open(open);
            }
            return undefined;
          },
        };
      });
    return {
      html: [definition.title(live.state), "", ...fields.map((field) => field.line)].join("\n"),
      rows: [
        ...pairs(fieldButtons),
        ...(definition.extraRows?.(live.state) ?? []),
        [
          { text: definition.action.button, run: (ctx) => ctx.act() },
          { text: definition.dismiss ?? "✖️ Cancel", run: (ctx) => ctx.cancel() },
        ],
      ],
      back: false,
    };
  }
}

/** A form engine as the switchboard's wiring sees it, whatever its state. */
export interface AnyFormEngine {
  readonly name: string;
  readonly dialogName: string;
  press(data: string | undefined, fromId: number): { handled: boolean; toast?: string };
  /** Whether the answer it waits for is a secret: deleted from the chat at once, never stored. */
  awaitingSecret(): boolean;
  answer(text: string): Promise<void>;
  dialogEnded(id: number, reason: string): Promise<void>;
  /** The switchboard stops: the live form ends without its buttons. */
  stop(): Promise<void>;
}

/**
 * The switchboard's forms (`/spawn`, an extension's `/github_app`): one
 * engine each, sharing the press and dialogue wiring.
 */
export class FormRegistry {
  readonly #engines = new Map<string, AnyFormEngine>();

  /** Adds an engine; a second one of the same name is refused. */
  add<E extends AnyFormEngine>(engine: E): E {
    if (this.#engines.has(engine.name)) {
      throw new Error(`there is a form named ${engine.name} already`);
    }
    this.#engines.set(engine.name, engine);
    return engine;
  }

  /** A press on any form's buttons; `handled` false when it is none of theirs. */
  press(data: string | undefined, fromId: number): { handled: boolean; toast?: string } {
    for (const engine of this.#engines.values()) {
      const pressed = engine.press(data, fromId);
      if (pressed.handled) {
        return pressed;
      }
    }
    return { handled: false };
  }

  /** The switchboard stops: every live form ends, its message without buttons. */
  async stop(): Promise<void> {
    await Promise.all([...this.#engines.values()].map((engine) => engine.stop()));
  }

  /** The engine whose dialogue this is, by the dialogue's command name. */
  forDialog(command: string): AnyFormEngine | undefined {
    for (const engine of this.#engines.values()) {
      if (engine.dialogName === command) {
        return engine;
      }
    }
    return undefined;
  }
}
