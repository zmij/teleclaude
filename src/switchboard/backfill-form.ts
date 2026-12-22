/**
 * `/backfill`, the owner's dialogue of the backfill through the envoy (docs/envoy.md#backfill):
 * which of the account's private chats to import into secretary mode's record, how far back,
 * a confirmation that says what it does, then the run (envoy-backfill.ts), whose progress and
 * stop it shows. It also holds the lazy backfill's setting (docs/envoy.md#lazy-backfill): off,
 * or a span to read back when a person first writes in a chat no backfill read yet; the
 * config's `envoy.lazy-backfill` wins over it.
 *
 * The owner picks the people with Telegram's own user picker (a request-users keyboard, answered
 * with `users_shared`: ids, names and usernames from Telegram, at no cost to the account), as
 * often as they like, the picks adding up; the chats of secretary mode's record are listed too,
 * by the names the record has, and one button chooses all of them. Nothing here asks the envoy
 * or Telegram anything: no chat list, no contacts, no user lookup (the owner's ruling). A person
 * with no name in either shows as their id, "(unknown)". Names and usernames are shown only here,
 * in the owner's private chat: never in a log, a span or a session.
 *
 * On the switchboard's form engine, as `/envoy` and `/plans` are.
 */
import { formatDuration, type LazyBackfill, parseDuration } from "../shared/config.js";
import { MAX_USERS_QUANTITY, type SharedUserRef } from "../shared/user-requests.js";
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

/** A person to backfill: their private chat's id (theirs), and what is known of their name. */
export interface BackfillPerson {
  chatId: number;
  name?: string;
  username?: string;
}

/** What the dialogue needs from the switchboard, beside the engine's port. */
export interface BackfillFormDeps {
  /** The account the bot's config names (`envoy.account`); none: none. */
  account(): Promise<string | undefined>;
  /** Whether the bot keeps secretary mode's record (`secretary:`). */
  secretary(): boolean;
  /** The chats of secretary mode's record (chat automation's), with the names it has. */
  recordChats(): BackfillPerson[];
  /**
   * Sends the owner Telegram's user picker (a request-users keyboard) in the dialogue's thread;
   * `take` gets the people they pick, once they pick. Rejects when it can't be sent.
   */
  pickPeople(threadId: number | undefined, take: (users: SharedUserRef[]) => void): Promise<void>;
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
  /** The people the owner picked with Telegram's picker, the latest first. */
  picked: BackfillPerson[];
  /** The chats of secretary mode's record, newest first. */
  record: BackfillPerson[];
  /** The chats a backfill read already: how far back (null: all of it). */
  backfilled: [number, number | null][];
  chosen: number[];
  span: BackfillSpan;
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

/** The picker's button, on the reply keyboard and in the form. */
export const CHOOSE_PEOPLE = "👥 Choose people";

/**
 * How many people one press of the picker may share: the Bot API's most for
 * `KeyboardButtonRequestUsers.max_quantity` ("The maximum number of users to be selected; 1-10",
 * https://core.telegram.org/bots/api#keyboardbuttonrequestusers).
 */
export const PICK_AT_ONCE = MAX_USERS_QUANTITY;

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

/** A person as the dialogue names them: their name, else @username, else their id "(unknown)". */
export function personText(person: BackfillPerson): string {
  return (
    person.name ??
    (person.username === undefined ? `${person.chatId} (unknown)` : `@${person.username}`)
  );
}

/** A person's name for a button, cut to fit. */
function personLabel(person: BackfillPerson): string {
  const name = personText(person);
  return name.length > 28 ? `${name.slice(0, 27)}…` : name;
}

/** A person Telegram's picker shared, as the dialogue keeps them. */
export function sharedPerson(user: SharedUserRef): BackfillPerson {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
  return {
    chatId: user.id,
    ...(name !== "" && { name }),
    ...(user.username !== undefined && { username: user.username }),
  };
}

/** The people the picker lists: those picked (latest first), then the record's chats. */
export function listed(state: BackfillState): BackfillPerson[] {
  const picked = new Set(state.picked.map((person) => person.chatId));
  return [...state.picked, ...state.record.filter((person) => !picked.has(person.chatId))];
}

/** Adds the people the picker shared: chosen, their names kept; how many were new. */
export function addPicked(state: BackfillState, users: readonly SharedUserRef[]): number {
  const people = users.map(sharedPerson);
  const ids = new Set(people.map((person) => person.chatId));
  const before = new Set(state.chosen);
  state.picked = [...people, ...state.picked.filter((person) => !ids.has(person.chatId))];
  state.chosen = [...new Set([...state.chosen, ...ids])];
  return [...ids].filter((id) => !before.has(id)).length;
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
    const byId = new Map(listed(state).map((person) => [person.chatId, person]));
    const shown = chats
      .slice(0, 10)
      .map((chat) => esc(personText(byId.get(chat) ?? { chatId: chat })));
    return `${shown.join(", ")}${chats.length > 10 ? ` and ${chats.length - 10} more` : ""}`;
  };

  /** Sends Telegram's user picker; what the owner picks comes back into the form, chosen. */
  const choosePeople = async (ctx: FormContext<BackfillState>): Promise<void> => {
    const later = ctx.later;
    try {
      await deps.pickPeople(ctx.state.threadId, (users) =>
        later((c) => {
          const added = addPicked(c.state, users);
          c.note(
            users.length === 0
              ? "👥 Nobody was picked."
              : `👥 Picked: ${esc(users.map((user) => personText(sharedPerson(user))).join(", "))}${added < users.length ? ` (${users.length - added} chosen already)` : ""}.`,
          );
        }),
      );
      ctx.note(
        `👥 Pick the people with the “${CHOOSE_PEOPLE}” button under the message box, up to ${PICK_AT_ONCE} at a time; press it again for more.`,
      );
    } catch (error) {
      ctx.note(`The picker couldn't be sent: ${esc((error as Error).message)}`);
    }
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
      const record = new Set(state.record.map((person) => person.chatId));
      const chosen = new Set(state.chosen);
      const read = new Map(state.backfilled);
      const lines = items.map((person) => {
        const marks = `${chosen.has(person.chatId) ? "✅" : "▫️"}${record.has(person.chatId) ? " 📒" : ""}`;
        const username =
          person.username === undefined || person.name === undefined
            ? ""
            : ` @${esc(person.username)}`;
        const since = read.get(person.chatId);
        const done =
          since === undefined
            ? ""
            : ` · 📥 ${since === null ? "all read" : `read since ${day(since)}`}`;
        return `${marks} ${esc(personText(person))}${username}${done}`;
      });
      const toggles: FormButton<BackfillState>[] = items.map((person) => ({
        text: `${chosen.has(person.chatId) ? "✅" : "▫️"} ${personLabel(person)}`,
        run: pressed((c) => {
          const set = new Set(c.state.chosen);
          if (set.has(person.chatId)) {
            set.delete(person.chatId);
          } else {
            set.add(person.chatId);
          }
          c.state.chosen = [...set];
          c.replace({ id: "chats", page });
        }),
      }));
      const html = [
        head("People to backfill"),
        `Pick people with “${CHOOSE_PEOPLE}” (Telegram's own picker, ${PICK_AT_ONCE} at a time, as often as you like). Below them, the ${state.record.length} chat(s) of secretary mode's record (📒); 📥 shows how far a backfill read one.`,
        `<b>${state.chosen.length}</b> chosen.`,
        "",
        ...(lines.length === 0 ? ["<i>Nobody yet: pick people.</i>"] : lines),
      ].join("\n");
      return {
        html,
        rows: [
          [{ text: CHOOSE_PEOPLE, run: pressed(choosePeople) }],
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
                c.state.chosen = [
                  ...new Set([...c.state.chosen, ...c.state.record.map((person) => person.chatId)]),
                ];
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
        `<b>People</b> (${state.chosen.length}): ${names(state, state.chosen)}`,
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
        button: `👥 People: ${state.chosen.length}`,
        line: `<b>People</b>: ${state.chosen.length === 0 ? "<i>none chosen</i>" : names(state, state.chosen)}`,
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
    loading: `${head("Backfill")}\n\n<i>Opening…</i>`,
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
    missing: (state) => (state.chosen.length === 0 ? "Choose the people first." : undefined),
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
      return {
        state: {
          account,
          ...(input.threadId !== undefined && { threadId: input.threadId }),
          picked: [],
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
