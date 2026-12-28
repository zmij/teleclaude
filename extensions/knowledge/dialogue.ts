import {
  type ExtensionLog,
  escapeHtml as esc,
  FORM_PAGE,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormView,
  pagedRows,
  pager,
  pairs,
  type ViewRef,
} from "../../src/extension-sdk/index.js";
import { day } from "./backfill.js";
import { formatLifetime, type KindConfig } from "./config.js";
import type { Party } from "./core/model.js";
import type { ConcernRecord, PartyFilter, Registry } from "./core/registry.js";

/**
 * `/concerns` as a dialogue (docs/knowledge.md#browsing-the-concerns): the
 * owner browses a project's live concerns in one message edited in place, on
 * the switchboard's form engine (`sdk.forms`), as `/sessions` is. Its state
 * (the project, the page and the filters) is the engine's, in memory and keyed
 * by the form; the buttons' callback data only names the form, the render and
 * the button. One dialogue is live at a time: a newer `/concerns` retires the
 * one before it, and a restart forgets it. Viewing only: nothing here changes
 * the registry.
 *
 * The views: the projects (skipped when there is one, or the command named
 * it), the list (the latest seen first, paged, with filters by kind, age and
 * party that combine), the kinds, the parties (with their counts of live
 * concerns, the most recent first), a concern's details, and a screening
 * project's Spam page (the spam filter's counts), and the project's concern
 * watches (holder, query, last fired). Concern texts,
 * party names and references were written from people's messages: they are
 * escaped wherever they show, and no message's text is shown.
 */

/** The ages the list filters on: an age in days, or all. */
export const AGES = ["7d", "30d", "90d", "all"] as const;
export type Age = (typeof AGES)[number];

export interface ConcernsState {
  /** The project shown; none until the owner picks one. */
  project?: string;
  page: number;
  kind?: string;
  age: Age;
  party?: Party;
}

export interface ConcernsInput {
  /** The project `/concerns <project>` named. */
  project?: string;
}

export interface ConcernsDialogueDeps {
  registry: Registry;
  /** The configured projects, in the config's order. */
  projects: () => string[];
  /** A project's vocabulary, for a kind's lifetime and max-age. */
  vocabulary: (project: string) => ReadonlyMap<string, KindConfig>;
  /** A party as the owner reads it (ids included). */
  partyName: (party: Party) => string;
  /** Where a concern lives, in words. */
  where: (record: ConcernRecord) => string;
  /** Ends what outlived its lifetime before a listing (at most once a minute per project). */
  sweep: (project: string) => void;
  /**
   * A screening project's Spam page, as plain text (docs/design/spam-filter.md#in-the-knowledge-dialogue);
   * none when the project doesn't screen.
   */
  spamPage?: (project: string) => string | undefined;
  /**
   * The secretary chats' senders marked spam earlier and not blocked: whether the Spam page
   * offers them (the project collecting secretary chats, with block and report on), and flagging
   * them on the owner's press (one sure flag each), its outcome in words.
   */
  spamPast?: { offered: (project: string) => boolean; run: () => Promise<string> };
  /**
   * A project's concern watches, as plain text (docs/knowledge.md#concern-watches): holder,
   * query, last fired. None: watches aren't kept.
   */
  watchesPage?: (project: string) => string;
  now: () => number;
  log: ExtensionLog;
}

/** The longest text of a concern in the list (its details give it in full). */
const SHORT = 100;
/** The latest messages a concern's details link to. */
const MESSAGES_SHOWN = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const head = (title: string): string => `🧠 <b>${title}</b>`;

function short(text: string): string {
  return text.length <= SHORT ? text : `${text.slice(0, SHORT - 1).trimEnd()}…`;
}

function time(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** The start of an age, or none for all. */
export function ageSince(age: Age, now: number): number | undefined {
  return age === "all" ? undefined : now - Number.parseInt(age, 10) * DAY_MS;
}

function ageText(age: Age): string {
  return age === "all" ? "any time" : `the last ${age.replace("d", " days")}`;
}

/**
 * A message a concern came from: a link where Telegram has one for it (a
 * supergroup's message), else its id as the registry keeps it.
 */
export function messageRef(id: string): string {
  const group = /^-100(\d+):(\d+)$/.exec(id);
  if (group !== null) {
    return `<a href="https://t.me/c/${group[1]}/${group[2]}">${group[2]}</a>`;
  }
  return `<code>${esc(id)}</code>`;
}

/** Numbered buttons, four to a row. */
function numbered<S>(buttons: FormButton<S>[]): FormButton<S>[][] {
  const rows: FormButton<S>[][] = [];
  for (let index = 0; index < buttons.length; index += 4) {
    rows.push(buttons.slice(index, index + 4));
  }
  return rows;
}

export function concernsDialogue(
  deps: ConcernsDialogueDeps,
): FormDefinition<ConcernsState, ConcernsInput> {
  const partyFilter = (party: Party | undefined): PartyFilter | undefined =>
    party === undefined ? undefined : { kind: party.kind, id: party.id };
  const filters = (state: ConcernsState) => {
    const since = ageSince(state.age, deps.now());
    const party = partyFilter(state.party);
    return {
      ...(state.kind !== undefined && { kind: state.kind }),
      ...(since !== undefined && { since }),
      ...(party !== undefined && { party }),
    };
  };
  const filterLine = (state: ConcernsState, without?: "kind" | "party"): string =>
    [
      without === "kind"
        ? undefined
        : `Kind: ${state.kind === undefined ? "all" : `<b>${esc(state.kind)}</b>`}`,
      `Seen: ${ageText(state.age)}`,
      without === "party"
        ? undefined
        : `Party: ${state.party === undefined ? "all" : `<b>${esc(deps.partyName(state.party))}</b>`}`,
    ]
      .filter((part) => part !== undefined)
      .join(" · ");
  const pickProject = (name: string, fromList: boolean) => (ctx: FormContext<ConcernsState>) => {
    if (ctx.state.project !== name) {
      ctx.state.project = name;
      ctx.state.page = 0;
      delete ctx.state.kind;
      delete ctx.state.party;
    }
    if (fromList) {
      ctx.back();
    } else {
      ctx.replace({ id: "list" });
    }
  };

  const views: Record<
    string,
    (ref: ViewRef, ctx: FormContext<ConcernsState>) => FormView<ConcernsState>
  > = {
    projects: (ref) => {
      const fromList = ref.data === "list";
      const names = deps.projects();
      return {
        html: `${head("Concerns")}\n\nPick a project:`,
        rows: [
          ...pairs(
            names.map((name) => ({
              text: `${name} (${deps.registry.countLive(name)})`,
              run: pickProject(name, fromList),
            })),
          ),
          ...(fromList
            ? []
            : [[{ text: "✖️ Close", run: (c: FormContext<ConcernsState>) => c.cancel() }]]),
        ],
        ...(!fromList && { back: false as const }),
      };
    },

    list: (_ref, ctx) => {
      const state = ctx.state;
      const project = state.project as string;
      deps.sweep(project);
      const filter = filters(state);
      const total = deps.registry.countLive(project, filter);
      const pages = Math.max(1, Math.ceil(total / FORM_PAGE));
      state.page = Math.min(Math.max(0, state.page), pages - 1);
      const records = deps.registry.live(project, {
        ...filter,
        limit: FORM_PAGE,
        offset: state.page * FORM_PAGE,
      });
      const first = state.page * FORM_PAGE;
      const lines = records.map(
        (record, index) =>
          `<b>${first + index + 1}.</b> <code>${day(record.lastSeen)}</code> <b>${esc(record.concern.kind)}</b>: ${esc(short(record.concern.text))}`,
      );
      const html = [
        `${head("Concerns")} · project <b>${esc(project)}</b>`,
        filterLine(state),
        total === 0
          ? "<i>None live with these filters.</i>"
          : `<i>${total} live, the latest seen first</i>`,
        ...(lines.length > 0 ? ["", ...lines] : []),
      ].join("\n");
      const rows: FormButton<ConcernsState>[][] = [
        ...numbered(
          records.map((record, index) => ({
            text: `${first + index + 1}`,
            run: (c: FormContext<ConcernsState>) => c.open({ id: "concern", data: record.id }),
          })),
        ),
        pager<ConcernsState>(state.page, pages, state.page + 1 < pages, (page, c) => {
          c.state.page = page;
        }),
        AGES.map((age) => ({
          text: age === state.age ? `✓ ${age}` : age,
          run: (c: FormContext<ConcernsState>) => {
            c.state.age = age;
            c.state.page = 0;
          },
        })),
        [
          {
            text: `🏷 Kind: ${state.kind ?? "all"}`,
            run: (c: FormContext<ConcernsState>) => c.open({ id: "kinds", page: 0 }),
          },
          {
            text: state.party === undefined ? "👥 Parties" : `👥 ${deps.partyName(state.party)}`,
            run: (c: FormContext<ConcernsState>) => c.open({ id: "parties", page: 0 }),
          },
        ],
        [
          ...(deps.projects().length > 1
            ? [
                {
                  text: `📁 ${project}`,
                  run: (c: FormContext<ConcernsState>) => c.open({ id: "projects", data: "list" }),
                },
              ]
            : []),
          { text: "↻ Refresh", run: () => {} },
          { text: "✖️ Close", run: (c: FormContext<ConcernsState>) => c.cancel() },
        ],
        [
          ...(deps.watchesPage === undefined
            ? []
            : [
                {
                  text: "👁 Watches",
                  run: (c: FormContext<ConcernsState>) => c.open({ id: "watches" }),
                },
              ]),
          ...(deps.spamPage?.(project) === undefined
            ? []
            : [
                {
                  text: "🛡 Spam",
                  run: (c: FormContext<ConcernsState>) => c.open({ id: "spam" }),
                },
              ]),
        ],
      ];
      return { html, rows: rows.filter((row) => row.length > 0), back: false };
    },

    spam: (_ref, ctx) => {
      const project = ctx.state.project as string;
      const page = deps.spamPage?.(project);
      return {
        html:
          page === undefined
            ? `${head("Spam")}\n\n<i>Project ${esc(project)} doesn't screen for spam.</i>`
            : esc(page),
        rows: [
          [
            ...(page !== undefined && deps.spamPast?.offered(project) === true
              ? [
                  {
                    text: "⛔ Spam senders not blocked",
                    run: async (c: FormContext<ConcernsState>) => {
                      c.note(await (deps.spamPast as NonNullable<typeof deps.spamPast>).run());
                    },
                  },
                ]
              : []),
            { text: "↻ Refresh", run: () => {} },
          ],
        ],
      };
    },

    watches: (_ref, ctx) => {
      const project = ctx.state.project as string;
      const page = deps.watchesPage?.(project);
      return {
        html:
          page === undefined
            ? `${head("Watches")}

<i>Concern watches aren't kept here.</i>`
            : `${head("Watches")}

${esc(page)}`,
        rows: [[{ text: "↻ Refresh", run: () => {} }]],
      };
    },

    kinds: (ref, ctx) => {
      const state = ctx.state;
      const project = state.project as string;
      const { kind: _kind, ...filter } = filters(state);
      const kinds = deps.registry.liveKinds(project, filter);
      const pages = Math.max(1, Math.ceil(kinds.length / FORM_PAGE));
      const page = Math.min(Math.max(0, ref.page ?? 0), pages - 1);
      const pick = (kind: string | undefined) => (c: FormContext<ConcernsState>) => {
        if (kind === undefined) {
          delete c.state.kind;
        } else {
          c.state.kind = kind;
        }
        c.state.page = 0;
        c.back();
      };
      return {
        html: [
          `${head("Kinds")} · project <b>${esc(project)}</b>`,
          filterLine(state, "kind"),
          kinds.length === 0 ? "<i>No live concerns with these filters.</i>" : "",
        ]
          .filter((line) => line !== "")
          .join("\n"),
        rows: [
          [{ text: state.kind === undefined ? "✓ All kinds" : "All kinds", run: pick(undefined) }],
          ...pagedRows(
            kinds.slice(page * FORM_PAGE, page * FORM_PAGE + FORM_PAGE).map((entry) => ({
              text: `${entry.kind === state.kind ? "✓ " : ""}${entry.kind} (${entry.count})`,
              run: pick(entry.kind),
            })),
            pager<ConcernsState>(page, pages, page + 1 < pages, (next, c) => {
              c.replace({ id: "kinds", page: next });
            }),
          ),
        ],
      };
    },

    parties: (ref, ctx) => {
      const state = ctx.state;
      const project = state.project as string;
      const { party: _party, ...filter } = filters(state);
      const page = Math.max(0, ref.page ?? 0);
      const found = deps.registry.liveParties(project, {
        ...filter,
        limit: FORM_PAGE + 1,
        offset: page * FORM_PAGE,
      });
      const shown = found.slice(0, FORM_PAGE);
      const first = page * FORM_PAGE;
      const lines = shown.map(
        (entry, index) =>
          `<b>${first + index + 1}.</b> ${esc(deps.partyName(entry.party))}: ${entry.count} live, last seen <code>${day(entry.lastSeen)}</code>`,
      );
      const pick = (party: Party | undefined) => (c: FormContext<ConcernsState>) => {
        if (party === undefined) {
          delete c.state.party;
        } else {
          c.state.party = party;
        }
        c.state.page = 0;
        c.back();
      };
      return {
        html: [
          `${head("Parties")} · project <b>${esc(project)}</b>`,
          filterLine(state, "party"),
          shown.length === 0
            ? "<i>No parties in live concerns with these filters.</i>"
            : "<i>The most recently seen first; pick one to list its concerns.</i>",
          ...(lines.length > 0 ? ["", ...lines] : []),
        ].join("\n"),
        rows: [
          ...numbered(
            shown.map((entry, index) => ({
              text: `${first + index + 1}`,
              run: pick(entry.party),
            })),
          ),
          pager<ConcernsState>(page, undefined, found.length > FORM_PAGE, (next, c) => {
            c.replace({ id: "parties", page: next });
          }),
          [
            {
              text: state.party === undefined ? "✓ All parties" : "All parties",
              run: pick(undefined),
            },
          ],
        ].filter((row) => row.length > 0),
      };
    },

    concern: (ref) => {
      const record = typeof ref.data === "number" ? deps.registry.get(ref.data) : undefined;
      if (record === undefined) {
        return { html: `${head("Concern")}\n\n<i>It is no longer in the registry.</i>`, rows: [] };
      }
      const kind = deps.vocabulary(record.project).get(record.concern.kind);
      const lifetime =
        kind === undefined
          ? "not in the vocabulary now"
          : `lifetime ${formatLifetime(kind.lifetime)}${kind.maxAge === undefined ? "" : `, max-age ${kind.maxAge.text}`}`;
      const lines = [
        `${head(`Concern #${record.id}`)} · project <b>${esc(record.project)}</b>`,
        `<b>${esc(record.concern.kind)}</b> (${esc(lifetime)})`,
        esc(record.concern.text),
        "",
        `First seen: ${time(record.firstSeen)}`,
        `Last seen: ${time(record.lastSeen)}`,
      ];
      if (record.state !== "live") {
        lines.push(
          `State: ${record.state}${record.endedReason === undefined ? "" : ` (${esc(record.endedReason)})`}${record.endedAt === undefined ? "" : `, ${time(record.endedAt)}`}`,
        );
      }
      lines.push(
        `Where: ${esc(deps.where(record))}${record.session === undefined ? "" : `; from session ${esc(record.session)}`}; ${record.origin}`,
      );
      if (record.parties.length > 0) {
        lines.push(
          `Parties: ${record.parties.map((party) => esc(deps.partyName(party))).join(", ")}`,
        );
      }
      if (record.concern.references !== undefined) {
        lines.push(
          `References: ${record.concern.references.map((reference) => `${reference.kind} <code>${esc(reference.uri)}</code>`).join(", ")}`,
        );
      }
      if (record.messages.length > 0) {
        const latest = record.messages.slice(-MESSAGES_SHOWN);
        const earlier = record.messages.length - latest.length;
        lines.push(
          `Messages${earlier > 0 ? ` (the latest ${latest.length} of ${record.messages.length})` : ""}: ${latest.map(messageRef).join(", ")}`,
        );
      }
      return { html: lines.join("\n"), rows: [] };
    },
  };

  return {
    name: "concerns",
    cancelled: "🧠 Concerns closed.",
    title: () => head("Concerns"),
    fields: () => [],
    // Only a fallback: the dialogue lives in its views, and the form under them is not shown.
    view: (ref, ctx) => {
      const draw = views[ref.id];
      if (draw === undefined || (ref.id !== "projects" && ctx.state.project === undefined)) {
        return views.projects?.({ id: "projects" }, ctx) ?? { html: "?", rows: [] };
      }
      deps.log.debug("knowledge.dialogue_view", "the concerns dialogue drew a view", {
        view: ref.id,
        page: ref.id === "list" ? ctx.state.page : (ref.page ?? 0),
        kind: ctx.state.kind !== undefined,
        age: ctx.state.age,
        party: ctx.state.party !== undefined,
      });
      return draw(ref, ctx);
    },
    action: {
      button: "📋 Concerns",
      run: async (state) => ({ view: { id: state.project === undefined ? "projects" : "list" } }),
    },
    init: async (input) => {
      const projects = deps.projects();
      let project = input.project;
      if (project !== undefined && !projects.includes(project)) {
        return {
          refuse: `There is no project ${esc(project)}; projects: ${esc(projects.join(", "))}.`,
        };
      }
      if (project === undefined && projects.length === 1) {
        project = projects[0];
      }
      deps.log.info("knowledge.dialogue_opened", "the owner opened the concerns dialogue", {
        named: input.project !== undefined,
        projects: projects.length,
      });
      return project === undefined
        ? { state: { page: 0, age: "all" }, view: { id: "projects" } }
        : { state: { project, page: 0, age: "all" }, view: { id: "list" } };
    },
  };
}
