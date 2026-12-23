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
 * often as they like, the picks adding up; a press on one drops them. The picker is the only way
 * in: no list of chats, not even secretary mode's record (the owner's ruling). Nothing here asks
 * the envoy or Telegram anything: no chat list, no contacts, no user lookup. A person Telegram
 * shares with no name shows as their id, "(unknown)". Names and usernames are shown only here, in
 * the owner's private chat: never in a log, a span or a session.
 *
 * A toggle has the run transcribe the voice and video notes it imports, beside the reading
 * (docs/envoy.md#transcribing-the-notes): off by default, locked where the bot has no transcriber.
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
  type FormLive,
  type FormOutcome,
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
  /**
   * Sends the owner Telegram's user picker (a request-users keyboard) in the dialogue's thread;
   * `take` gets the people they pick, once they pick. Rejects when it can't be sent.
   */
  pickPeople(threadId: number | undefined, take: (users: SharedUserRef[]) => void): Promise<void>;
  /**
   * Closes the pickers still open (the form ended, or a new one is sent): their prompts and the
   * reply keyboard go, and a late pick is no longer taken.
   */
  closePickers(): Promise<void>;
  /** The chats a backfill read already, and how far back (null: all of it). */
  backfilled(account: string): Map<number, number | null>;
  /** The run under way (and one waiting), as a line; none: none. */
  running(): string | undefined;
  /** Whether the run under way is the owner's (a lazy one isn't). */
  ownRun(): boolean;
  /** Starts one (transcribing its notes or not); an error's text when it can't. */
  start(
    account: string,
    chats: number[],
    since: number | undefined,
    threadId: number | undefined,
    transcribe: boolean,
  ): string | undefined;
  stop(): boolean;
  /** Drops the notes the runs that ended reading still wait to transcribe. */
  stopTranscribing(): boolean;
  /** Why the notes can't be transcribed (the bot has no transcriber); none: they can. */
  transcriber(): string | undefined;
  /** Whether the notes of a run that ended reading are still being transcribed. */
  transcribing(): boolean;
  /**
   * Calls `ended` once with the closing line (HTML) when the owner's run under way ends, however
   * it ends; returns what stops the watch.
   */
  whenEnded(ended: (html: string) => void): () => void;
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

/**
 * What the dialogue opens with: its thread, and people chosen already (the "Manage bot" card's
 * chat, docs/secretary.md#manage-bot).
 */
export interface BackfillInput {
  threadId?: number;
  picked?: BackfillPerson[];
}

export interface BackfillState {
  account: string;
  threadId?: number;
  /** The people the owner picked with Telegram's picker, the latest first: those to backfill. */
  picked: BackfillPerson[];
  /** The chats a backfill read already: how far back (null: all of it). */
  backfilled: [number, number | null][];
  span: BackfillSpan;
  /** Transcribe the voice and video notes it imports, beside the reading (off by default). */
  transcribe: boolean;
  /** What the last step did (shown under the title). */
  done?: string;
  /** The owner confirmed: the action starts the run (else it shows the confirmation). */
  confirmed?: boolean;
  /** Opened while the owner's run goes on: the action follows it instead of starting one. */
  follow?: boolean;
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

/** The transcription toggle's button: a checkbox, as `/plans`' capabilities are. */
export function transcribeButton(on: boolean): string {
  return `${on ? "✅" : "⬜"} 🎙 Transcribe notes`;
}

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

/** The chats to backfill: the people picked, latest first. */
export function chosen(state: BackfillState): number[] {
  return state.picked.map((person) => person.chatId);
}

/** Adds the people the picker shared, their names kept; how many were new. */
export function addPicked(state: BackfillState, users: readonly SharedUserRef[]): number {
  const people = users.map(sharedPerson);
  const ids = new Set(people.map((person) => person.chatId));
  const before = new Set(chosen(state));
  state.picked = [...people, ...state.picked.filter((person) => !ids.has(person.chatId))];
  return [...ids].filter((id) => !before.has(id)).length;
}

export function backfillForm(deps: BackfillFormDeps): FormDefinition<BackfillState, BackfillInput> {
  const pressed =
    (run: (ctx: FormContext<BackfillState>) => void | Promise<void>) =>
    (ctx: FormContext<BackfillState>): void | Promise<void> => {
      delete ctx.state.done;
      return run(ctx);
    };
  // While the owner's run goes on, the dialogue shows it with Stop alone, and once it ends the
  // message keeps its last line without buttons.
  let unwatch: (() => void) | undefined;
  const follow = (live: FormLive<BackfillState>): FormOutcome => {
    unwatch?.();
    const off = deps.whenEnded((html) => {
      off();
      if (unwatch === off) {
        unwatch = undefined;
      }
      live.update((c) => c.finish(`${head("Backfill")}\n\n${html}`));
    });
    unwatch = off;
    return { view: { id: "running" } };
  };

  const names = (state: BackfillState, chats: readonly number[]): string => {
    const byId = new Map(state.picked.map((person) => [person.chatId, person]));
    const shown = chats
      .slice(0, 10)
      .map((chat) => esc(personText(byId.get(chat) ?? { chatId: chat })));
    return `${shown.join(", ")}${chats.length > 10 ? ` and ${chats.length - 10} more` : ""}`;
  };

  /** Sends Telegram's user picker; what the owner picks comes back into the form, chosen. */
  const choosePeople = async (ctx: FormContext<BackfillState>): Promise<void> => {
    const later = ctx.later;
    await deps.closePickers();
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
      const { items, page, pages } = pageOf(state.picked, ref.page ?? 0);
      const read = new Map(state.backfilled);
      const lines = items.map((person) => {
        const username =
          person.username === undefined || person.name === undefined
            ? ""
            : ` @${esc(person.username)}`;
        const since = read.get(person.chatId);
        const done =
          since === undefined
            ? ""
            : ` · 📥 ${since === null ? "all read" : `read since ${day(since)}`}`;
        return `✅ ${esc(personText(person))}${username}${done}`;
      });
      const drops: FormButton<BackfillState>[] = items.map((person) => ({
        text: `✖️ ${personLabel(person)}`,
        run: pressed((c) => {
          c.state.picked = c.state.picked.filter((each) => each.chatId !== person.chatId);
          c.replace({ id: "chats", page });
        }),
      }));
      const html = [
        head("People to backfill"),
        `Pick people with “${CHOOSE_PEOPLE}” (Telegram's own picker, ${PICK_AT_ONCE} at a time, as often as you like); press one below to drop them. 📥 shows how far a backfill read a chat.`,
        `<b>${state.picked.length}</b> chosen.`,
        "",
        ...(lines.length === 0 ? ["<i>Nobody yet: pick people.</i>"] : lines),
      ].join("\n");
      return {
        html,
        rows: [
          [{ text: CHOOSE_PEOPLE, run: pressed(choosePeople) }],
          ...pagedRows(
            drops,
            pager(page, pages, page + 1 < pages, (next, c) =>
              c.replace({ id: "chats", page: next }),
            ),
          ),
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
    running: () => {
      const running = deps.running();
      return {
        html: [
          head("Backfill"),
          "",
          "📥 The backfill started: a message shows how far it got.",
          ...(running === undefined ? [] : [esc(running)]),
        ].join("\n"),
        rows: [
          [
            {
              text: "⏹ Stop the backfill",
              run: (c) => {
                unwatch?.();
                unwatch = undefined;
                c.finish(
                  `${head("Backfill")}\n\n${
                    deps.stop()
                      ? "⏹ The backfill is stopped; what it imported stays."
                      : "No backfill is under way."
                  }`,
                );
              },
            },
          ],
        ],
        back: false,
      };
    },
    confirm: (_ref, ctx) => {
      const state = ctx.state;
      const follows = deps.followUps().follows;
      const html = [
        head(`Backfill through ${esc(state.account)}?`),
        "",
        `<b>People</b> (${state.picked.length}): ${names(state, chosen(state))}`,
        `<b>How far back</b>: ${spanText(state.span)}`,
        `<b>Voice and video notes</b>: ${
          state.transcribe
            ? "transcribed as each page is imported, one at a time with the bot's transcriber, beside the reading (which doesn't wait for them); a note with a transcript already is not run again, a failure is noted and the rest go on, and Stop drops the notes still waiting"
            : "not transcribed"
        }`,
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
                c.state.confirmed = true;
                c.act();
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
    const transcriber = deps.transcriber();
    if (transcriber !== undefined) {
      state.transcribe = false;
    }
    return [
      {
        button: `👥 People: ${state.picked.length}`,
        line: `<b>People</b>: ${state.picked.length === 0 ? "<i>none chosen</i>" : names(state, chosen(state))}`,
        open: { id: "chats", page: 0 },
      },
      {
        button: "🗓 How far back",
        line: `<b>How far back</b>: ${spanText(state.span)}`,
        open: { id: "span" },
      },
      {
        button: transcribeButton(state.transcribe),
        line: `<b>Transcribe voice and video notes</b>: ${state.transcribe ? "yes, beside the reading" : "no"}`,
        open: (ctx) => {
          delete ctx.state.done;
          ctx.state.transcribe = !ctx.state.transcribe;
          ctx.home();
        },
        ...(transcriber !== undefined && { locked: transcriber }),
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
    closed: () => {
      unwatch?.();
      unwatch = undefined;
      void deps.closePickers();
    },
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
    // The notes of a run that ended reading may still be transcribed: they can be dropped here.
    extraRows: () =>
      deps.transcribing()
        ? [
            [
              {
                text: "⏹ Stop transcribing",
                run: pressed((c) => {
                  c.state.done = deps.stopTranscribing()
                    ? "⏹ The notes still waiting are dropped; the one being transcribed finishes."
                    : "No notes are being transcribed.";
                  c.home();
                }),
              },
            ],
          ]
        : [],
    missing: (state) =>
      state.follow !== true && state.picked.length === 0 ? "Choose the people first." : undefined,
    view: (ref, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ref, ctx);
    },
    action: {
      button: "➡️ Review and start",
      run: async (state, _progress, live) => {
        if (state.follow === true) {
          delete state.follow;
          return deps.ownRun() ? follow(live) : { retry: "No backfill is under way now." };
        }
        if (state.confirmed !== true) {
          return { view: { id: "confirm" } };
        }
        delete state.confirmed;
        const since = state.span.ms === undefined ? undefined : deps.now() - state.span.ms;
        const error = deps.start(
          state.account,
          chosen(state),
          since,
          state.threadId,
          state.transcribe && deps.transcriber() === undefined,
        );
        return error === undefined
          ? follow(live)
          : { retry: `The backfill didn't start: ${error}` };
      },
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
      const following = deps.ownRun();
      return {
        state: {
          account,
          ...(input.threadId !== undefined && { threadId: input.threadId }),
          picked: input.picked === undefined ? [] : [...input.picked],
          backfilled: [...deps.backfilled(account)],
          span: { ms: parseDuration("1y") },
          // Off until the owner ticks it (their choice to make, per run).
          transcribe: false,
          ...(following && { follow: true }),
        },
        // Opened while the owner's run goes on: it shows that run, with Stop alone.
        ...(following && { act: true as const }),
      };
    },
  };
}

/** How many chats one page of the picker shows (the engine's page). */
export const BACKFILL_PAGE = FORM_PAGE;
