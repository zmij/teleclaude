/**
 * `/backfill`, the owner's dialogue of the backfill through the envoy (docs/envoy.md#backfill):
 * which of the account's private chats to import into secretary mode's record, how far back,
 * a confirmation that says what it does, then the run (envoy-backfill.ts), whose progress and
 * stop it shows. It also holds the lazy backfill's setting (docs/envoy.md#lazy-backfill): off,
 * or a span to read back when a person first writes in a chat no backfill read yet; the
 * config's `envoy.lazy-backfill` wins over it.
 *
 * The chats are the account's own chat list (the envoy's `messages.getDialogs`, people only,
 * newest first), paged, each a toggle; the chats of secretary mode's record are marked, and
 * one button chooses all of them. A typed part of a name narrows the list. Names and usernames
 * are shown only here, in the owner's private chat: never in a log, a span or a session.
 *
 * On the switchboard's form engine, as `/envoy` and `/plans` are.
 */
import { formatDuration, type LazyBackfill, parseDuration } from "../shared/config.js";
import type { DialogEntry } from "../shared/envoy.js";
import {
  escapeHtml as esc,
  FORM_PAGE,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormView,
  pagedRows,
  pageOf,
  pager,
  type TypedField,
  type ViewRef,
} from "./form-engine.js";

/** What the dialogue needs from the switchboard, beside the engine's port. */
export interface BackfillFormDeps {
  /** The account the bot's config names (`envoy.account`); none: none. */
  account(): Promise<string | undefined>;
  /** Whether the bot keeps secretary mode's record (`secretary:`). */
  secretary(): boolean;
  /** The account's private chats, newest first; rejects with why not. */
  dialogs(account: string): Promise<DialogEntry[]>;
  /** The chats of secretary mode's record (chat automation's). */
  recordChats(): number[];
  /** The chats a backfill read already, and how far back (null: all of it). */
  backfilled(account: string): Map<number, number | null>;
  /** The run under way (and one waiting), as a line; none: none. */
  running(): string | undefined;
  /** Whether the run under way is the owner's (a lazy one isn't). */
  ownRun(): boolean;
  /** Starts one; an error's text when it can't. */
  start(
    account: string,
    chats: number[],
    since: number | undefined,
    threadId: number | undefined,
  ): string | undefined;
  stop(): boolean;
  lazy: {
    /** The config's `envoy.lazy-backfill`, which wins; none: the owner's setting counts. */
    configured(): LazyBackfill | undefined;
    /** The owner's setting (off until set). */
    stored(): LazyBackfill;
    set(value: LazyBackfill): void;
    /** How many chats wait for a lazy run. */
    waiting(): number;
  };
  /** What the extensions do with imported history (knowledge's extraction), and how it stands. */
  followUps(): { follows: string[]; progress: string[] };
  now(): number;
}

/** The span back a backfill reads: a duration, or none for the whole history. */
export interface BackfillSpan {
  ms?: number;
}

export interface BackfillState {
  account: string;
  threadId?: number;
  dialogs: DialogEntry[];
  /** Why the chat list couldn't be read (the record's chats are offered instead). */
  dialogsError?: string;
  record: number[];
  /** The chats a backfill read already: how far back (null: all of it). */
  backfilled: [number, number | null][];
  chosen: number[];
  span: BackfillSpan;
  search?: string;
  /** What the last step did (shown under the title). */
  done?: string;
}

/** The span choices, as the dialogue offers them (and Full history, and another span). */
export const SPAN_CHOICES: readonly { label: string; value: string }[] = [
  { label: "1 month", value: "1m" },
  { label: "3 months", value: "3m" },
  { label: "6 months", value: "6m" },
  { label: "1 year", value: "1y" },
];

/** The lazy backfill's span when turned on without one (the owner's choice, 2026-12-22). */
export const LAZY_DEFAULT: LazyBackfill = { on: true, spanMs: parseDuration("1y") };

const head = (title: string): string => `📥 <b>${title}</b>`;

/** A span as the dialogue says it. */
export function spanText(span: BackfillSpan): string {
  return span.ms === undefined ? "the full history" : `the last ${formatDuration(span.ms)}`;
}

/** The lazy setting as the dialogue says it. */
export function lazyText(setting: LazyBackfill): string {
  return !setting.on
    ? "off"
    : setting.spanMs === undefined
      ? "on, the full history"
      : `on, the last ${formatDuration(setting.spanMs)}`;
}

function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** A chat's name for a button: its name, else its username, else its id. */
function chatLabel(entry: DialogEntry): string {
  const name =
    entry.name ?? (entry.username === undefined ? `${entry.chatId}` : `@${entry.username}`);
  return name.length > 28 ? `${name.slice(0, 27)}…` : name;
}

/** The chats the picker lists: the account's, else the record's (by id), narrowed by a search. */
export function listed(state: BackfillState): DialogEntry[] {
  const all: DialogEntry[] =
    state.dialogs.length > 0 ? state.dialogs : state.record.map((chatId) => ({ chatId }));
  const search = state.search?.toLowerCase();
  if (search === undefined || search === "") {
    return all;
  }
  return all.filter(
    (entry) =>
      (entry.name ?? "").toLowerCase().includes(search) ||
      (entry.username ?? "").toLowerCase().includes(search),
  );
}

export function backfillForm(
  deps: BackfillFormDeps,
): FormDefinition<BackfillState, { threadId?: number }> {
  const pressed =
    (run: (ctx: FormContext<BackfillState>) => void | Promise<void>) =>
    (ctx: FormContext<BackfillState>): void | Promise<void> => {
      delete ctx.state.done;
      return run(ctx);
    };

  const names = (state: BackfillState, chats: readonly number[]): string => {
    const byId = new Map(state.dialogs.map((entry) => [entry.chatId, entry]));
    const shown = chats.slice(0, 10).map((chat) => {
      const entry = byId.get(chat);
      return esc(entry === undefined ? `${chat}` : chatLabel(entry));
    });
    return `${shown.join(", ")}${chats.length > 10 ? ` and ${chats.length - 10} more` : ""}`;
  };

  const searchField: TypedField<BackfillState> = {
    ask: "Which chats? Send a part of a name or a username.",
    placeholder: "a part of a name",
    take: (text, ctx) => {
      const search = text.replace(/^@/, "").trim();
      if (search === "") {
        return "Send a part of a name.";
      }
      ctx.state.search = search.slice(0, 64);
      ctx.later((c) => c.open({ id: "chats", page: 0 }));
      return undefined;
    },
  };

  const customSpan: TypedField<BackfillState> = {
    ask: "How far back? A span such as 2w, 45d, 2m (months) or 2y.",
    placeholder: "2m",
    take: (text, ctx) => {
      try {
        ctx.state.span = { ms: parseDuration(text, "the span") };
      } catch (error) {
        return (error as Error).message;
      }
      return undefined;
    },
  };

  const lazyNow = (): { setting: LazyBackfill; configured: boolean } => {
    const configured = deps.lazy.configured();
    return configured === undefined
      ? { setting: deps.lazy.stored(), configured: false }
      : { setting: configured, configured: true };
  };

  const views: Record<
    string,
    (ref: ViewRef, ctx: FormContext<BackfillState>) => FormView<BackfillState>
  > = {
    chats: (ref, ctx) => {
      const state = ctx.state;
      const all = listed(state);
      const { items, page, pages } = pageOf(all, ref.page ?? 0);
      const record = new Set(state.record);
      const chosen = new Set(state.chosen);
      const read = new Map(state.backfilled);
      const lines = items.map((entry) => {
        const marks = `${chosen.has(entry.chatId) ? "✅" : "▫️"}${record.has(entry.chatId) ? " 📒" : ""}`;
        const username = entry.username === undefined ? "" : ` @${esc(entry.username)}`;
        const last = entry.lastAt === undefined ? "" : ` · ${day(entry.lastAt)}`;
        const since = read.get(entry.chatId);
        const done =
          since === undefined
            ? ""
            : ` · 📥 ${since === null ? "all read" : `read since ${day(since)}`}`;
        return `${marks} ${esc(entry.name ?? `${entry.chatId}`)}${username}${last}${done}`;
      });
      const toggles: FormButton<BackfillState>[] = items.map((entry) => ({
        text: `${chosen.has(entry.chatId) ? "✅" : "▫️"} ${chatLabel(entry)}`,
        run: pressed((c) => {
          const set = new Set(c.state.chosen);
          if (set.has(entry.chatId)) {
            set.delete(entry.chatId);
          } else {
            set.add(entry.chatId);
          }
          c.state.chosen = [...set];
          c.replace({ id: "chats", page });
        }),
      }));
      const html = [
        head("Chats to backfill"),
        state.dialogsError === undefined
          ? `Your private chats, newest first${state.search === undefined ? "" : `, with “${esc(state.search)}” in the name`}: ${all.length}. 📒 marks the chats of secretary mode's record, 📥 how far a backfill read one.`
          : `Your chat list couldn't be read (${esc(state.dialogsError)}): these are the chats of secretary mode's record, by id.`,
        `<b>${state.chosen.length}</b> chosen.`,
        "",
        ...(lines.length === 0 ? ["<i>None.</i>"] : lines),
      ].join("\n");
      return {
        html,
        rows: [
          ...pagedRows(
            toggles,
            pager(page, pages, page + 1 < pages, (next, c) =>
              c.replace({ id: "chats", page: next }),
            ),
          ),
          [
            {
              text: "📒 All chats in the record",
              run: pressed((c) => {
                c.state.chosen = [...new Set([...c.state.chosen, ...c.state.record])];
                c.replace({ id: "chats", page });
              }),
            },
            {
              text: "🧹 None",
              run: pressed((c) => {
                c.state.chosen = [];
                c.replace({ id: "chats", page });
              }),
            },
          ],
          [
            state.search === undefined
              ? { text: "🔎 Search", run: pressed((c) => c.ask(searchField)) }
              : {
                  text: "✖ All chats",
                  run: pressed((c) => {
                    delete c.state.search;
                    c.replace({ id: "chats", page: 0 });
                  }),
                },
          ],
        ],
        back: "⬅️ Done",
      };
    },
    span: (_ref, ctx) => ({
      html: `${head("How far back?")}\nNow: ${spanText(ctx.state.span)}. A chat read before goes on from the envoy's cache; only what is missing is fetched.`,
      rows: [
        ...[0, 2].map((at) =>
          SPAN_CHOICES.slice(at, at + 2).map(
            (choice): FormButton<BackfillState> => ({
              text: choice.label,
              run: pressed((c) => {
                c.state.span = { ms: parseDuration(choice.value) };
                c.home();
              }),
            }),
          ),
        ),
        [
          {
            text: "Full history",
            run: pressed((c) => {
              c.state.span = {};
              c.home();
            }),
          },
          { text: "✍️ Another span", run: pressed((c) => c.ask(customSpan)) },
        ],
      ],
      back: "⬅️ Back",
    }),
    lazy: () => {
      const { setting, configured } = lazyNow();
      const html = [
        head("Lazy backfill"),
        `Now: <b>${lazyText(setting)}</b>${configured ? " (set by the config's <code>envoy.lazy-backfill</code>, which wins: change it there)" : ""}.`,
        "",
        "When it is on, the first message a person writes in a private chat no backfill read yet (as secretary mode records it) has that chat backfilled too, as far back as chosen: once per chat, quietly. You hear of it only when it fails. Chats that come up while one runs are read together by the next.",
      ].join("\n");
      const set = (
        value: LazyBackfill,
      ): ((ctx: FormContext<BackfillState>) => void | Promise<void>) =>
        pressed((c) => {
          deps.lazy.set(value);
          c.state.done = `⚡ Lazy backfill: ${lazyText(value)}.`;
          c.home();
        });
      const locked = configured ? "The config's envoy.lazy-backfill sets it." : undefined;
      const choice = (text: string, value: LazyBackfill): FormButton<BackfillState> => ({
        text,
        run: set(value),
        ...(locked !== undefined && { locked }),
      });
      return {
        html,
        rows: [
          [choice("Off", { on: false }), choice("On, 1 year", LAZY_DEFAULT)],
          [
            choice("1 month", { on: true, spanMs: parseDuration("1m") }),
            choice("3 months", { on: true, spanMs: parseDuration("3m") }),
          ],
          [
            choice("6 months", { on: true, spanMs: parseDuration("6m") }),
            choice("Full history", { on: true }),
          ],
        ],
        back: "⬅️ Back",
      };
    },
    confirm: (_ref, ctx) => {
      const state = ctx.state;
      const follows = deps.followUps().follows;
      const html = [
        head(`Backfill through ${esc(state.account)}?`),
        "",
        `<b>Chats</b> (${state.chosen.length}): ${names(state, state.chosen)}`,
        `<b>How far back</b>: ${spanText(state.span)}`,
        "",
        "The envoy reads each chat's history in pages of up to 100 messages, and each page is imported into secretary mode's record before it asks for the next: one record per message, <code>secretary.exclude</code> applied, nothing marked read. What an earlier backfill fetched comes from its cache, and a stopped backfill goes on where it ended. Telegram may ask it to wait between pages (a flood wait); it waits and goes on. A message here shows how far it got.",
        ...(follows.length === 0 ? [] : ["", ...follows.map(esc)]),
      ].join("\n");
      return {
        html,
        rows: [
          [
            {
              text: "📥 Start",
              run: pressed((c) => {
                const since =
                  c.state.span.ms === undefined ? undefined : deps.now() - c.state.span.ms;
                const error = deps.start(c.state.account, c.state.chosen, since, c.state.threadId);
                c.state.done =
                  error === undefined
                    ? "📥 The backfill started: a message shows how far it got."
                    : `The backfill didn't start: ${esc(error)}`;
                c.home();
              }),
            },
          ],
        ],
        back: "⬅️ Back",
      };
    },
  };

  const fields = (state: BackfillState): FormField<BackfillState>[] => {
    const { setting, configured } = lazyNow();
    return [
      {
        button: `💬 Chats: ${state.chosen.length}`,
        line: `<b>Chats</b>: ${state.chosen.length === 0 ? "<i>none chosen</i>" : names(state, state.chosen)}`,
        open: { id: "chats", page: 0 },
      },
      {
        button: "🗓 How far back",
        line: `<b>How far back</b>: ${spanText(state.span)}`,
        open: { id: "span" },
      },
      {
        button: "⚡ Lazy backfill",
        line: `<b>Lazy backfill</b>: ${lazyText(setting)}${configured ? " (the config's)" : ""}`,
        open: { id: "lazy" },
      },
    ];
  };

  return {
    name: "backfill",
    loading: `${head("Backfill")}\n\n<i>Reading your chats…</i>`,
    cancelled: "📥 Closed: nothing was started.",
    title: (state) => {
      const lines = [
        head("Backfill"),
        "Your private chats' history, imported into secretary mode's record through the envoy (docs/envoy.md#backfill).",
      ];
      const running = deps.running();
      if (running !== undefined) {
        lines.push("", esc(running));
      }
      const waiting = deps.lazy.waiting();
      if (waiting > 0) {
        lines.push(`⚡ ${waiting} chat(s) wait for the lazy backfill.`);
      }
      for (const progress of deps.followUps().progress) {
        lines.push(`🧠 ${esc(progress)}`);
      }
      if (state.done !== undefined) {
        lines.push("", state.done);
      }
      return lines.join("\n");
    },
    fields,
    extraRows: () =>
      deps.ownRun()
        ? [
            [
              {
                text: "⏹ Stop the backfill",
                run: pressed((c) => {
                  c.state.done = deps.stop()
                    ? "⏹ The backfill is stopped; what it imported stays."
                    : "No backfill is under way.";
                }),
              },
            ],
          ]
        : [],
    missing: (state) => (state.chosen.length === 0 ? "Choose the chats first." : undefined),
    view: (ref, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ref, ctx);
    },
    action: {
      button: "➡️ Review and start",
      run: async () => ({ view: { id: "confirm" } }),
    },
    init: async (input) => {
      if (!deps.secretary()) {
        return {
          refuse: `${head("Backfill")}\n\nA backfill imports your private chats' history into secretary mode's record, and this bot keeps none: set <code>secretary:</code> in its config first (docs/secretary.md).`,
        };
      }
      const account = await deps.account();
      if (account === undefined) {
        return {
          refuse: `${head("Backfill")}\n\nA backfill reads your chats through your own Telegram account, and this bot uses none yet: set it up with /envoy (docs/envoy.md).`,
        };
      }
      let dialogs: DialogEntry[] = [];
      let dialogsError: string | undefined;
      try {
        dialogs = await deps.dialogs(account);
      } catch (error) {
        dialogsError = (error as Error).message;
      }
      return {
        state: {
          account,
          ...(input.threadId !== undefined && { threadId: input.threadId }),
          dialogs,
          ...(dialogsError !== undefined && { dialogsError }),
          record: deps.recordChats(),
          backfilled: [...deps.backfilled(account)],
          chosen: [],
          span: { ms: parseDuration("1y") },
        },
      };
    },
  };
}

/** How many chats one page of the picker shows (the engine's page). */
export const BACKFILL_PAGE = FORM_PAGE;
