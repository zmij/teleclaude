/**
 * `/sessions`, the owner's session management dialogue (docs/design/spawning.md#the-owners-control),
 * on the switchboard's form engine (`form-engine.ts`), in the style of `/spawn`'s form: each
 * runner's own session and its spawns with their state, lifetime, model and folder, and a panel
 * per session with Model, Restart, Clear, Stop or Start, End (spawns only) and a link to its
 * topic. The runners answer over their links (`spawn-query` `spawns`, `spawn-control`; spawn
 * protocol 5); every string a runner sends is escaped when shown.
 */
import type { ProviderModels } from "../shared/spawn.js";
import type {
  SpawnControl,
  SpawnControlAction,
  SpawnControlAnswer,
  SpawnEntry,
} from "../shared/spawn-query.js";
import {
  escapeHtml as esc,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormView,
  pagedRows,
  pageOf,
  pager,
  type ViewRef,
} from "./form-engine.js";
import { type FormRunnerLink, linkKey, type SpawnQueries } from "./spawn-query.js";

/** What the dialogue needs from the switchboard, beside the engine's port. */
export interface SessionsFormDeps {
  /** The runners attached now, in the order they linked. */
  runners(): FormRunnerLink[];
  queries: Pick<SpawnQueries, "spawns">;
  /** Carries the owner's control to a runner (linkKey) and waits for what it did. */
  control(runner: string, control: SpawnControl): Promise<SpawnControlAnswer>;
  /** A link to a session's topic in the owner's chat, when it has one. */
  topicUrl(runner: string, name: string): string | undefined;
  /** The switchboard's own host: runners there are on "this machine". */
  host: string;
}

/** One runner and its sessions, as the dialogue last heard them. */
export interface RunnerSessions {
  /** Its key (linkKey): what a control goes to. */
  runner: string;
  name: string;
  host: string;
  /** Its own session first, then its spawns. */
  sessions: SpawnEntry[];
  /** Why it lists none (too old, did not answer). */
  error?: string;
}

export interface SessionsState {
  runners: RunnerSessions[];
  /** What the last action did, shown under the panel or the list until the next press. */
  done?: string;
}

/** `/sessions` takes nothing. */
export type SessionsInput = Record<string, never>;

/** A session in a view's data. */
interface SessionRef {
  runner: string;
  name: string;
}

/** An action that asks first: what it is and what it does. */
interface ConfirmRef extends SessionRef {
  action: "end" | "clear";
}

const code = (value: string): string => `<code>${esc(value)}</code>`;
/** A home folder as ~, for reading. */
const short = (dir: string): string => dir.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
const head = (title: string): string => `🗂 <b>${title}</b>`;

/** A provider's name as people read it. */
export function providerLabel(provider: string): string {
  return provider === "anthropic" ? "Anthropic" : provider === "codex" ? "Codex" : provider;
}

/** The mark of a session's state, for its button and its line. */
function mark(entry: SpawnEntry): string {
  if (entry.stopped === true) {
    return "⏹";
  }
  if (!entry.running) {
    return "⚪";
  }
  return entry.busy === true ? "⏳" : "🟢";
}

/** A session's state in words. */
function stateText(entry: SpawnEntry): string {
  if (entry.stopped === true) {
    return "stopped";
  }
  if (!entry.running) {
    return "not running now";
  }
  return entry.busy === true ? "busy" : "idle";
}

function lifetimeText(entry: SpawnEntry): string {
  return entry.own === true ? "the runner's own session" : (entry.lifetime ?? "persistent");
}

function modelText(entry: SpawnEntry): string {
  return `${entry.model === undefined ? "the default model" : code(entry.model)} (${esc(providerLabel(entry.provider))})`;
}

function folderText(entry: SpawnEntry): string {
  return `${code(short(entry.folder))}${entry.label === undefined ? "" : ` (${esc(entry.label)})`}`;
}

/** " at the end of its turn" while one runs. */
function when(entry: SpawnEntry): string {
  return entry.busy === true ? " at the end of its turn" : "";
}

/** What a done action says, by action. */
function doneText(entry: SpawnEntry, action: SpawnControlAction, model?: string): string {
  const name = `<b>${esc(entry.name)}</b>`;
  switch (action) {
    case "stop":
      return `⏹ ${name} stops${when(entry)}; its topic stays open.`;
    case "start":
      return `▶️ ${name} starts again, resumed.`;
    case "restart":
      return `↻ ${name} starts again${when(entry)}, resumed.`;
    case "clear":
      return `🧹 ${name} starts a new conversation${when(entry)}.`;
    case "model":
      return `🔀 ${name} switches to ${code(model ?? "")}${when(entry)}.`;
    case "end":
      return `🗑 ${name} ended: its topic is closed, its folder ${code(short(entry.folder))} stays; /spawn clean removes it.`;
    case "clean":
      // /spawn clean's (clean-form.ts), never this dialogue's.
      return `🧹 ${name}'s folder is removed.`;
    case "restart-runner":
      // The runner_restart tool's, never this dialogue's.
      return `↻ ${name}'s runner restarts.`;
  }
}

export function sessionsForm(deps: SessionsFormDeps): FormDefinition<SessionsState, SessionsInput> {
  /** The runners the owner manages: theirs and trusted users' (never another user's). */
  const links = (): FormRunnerLink[] => deps.runners().filter((link) => link.owner);

  /** One runner's sessions, or why there are none. */
  const loadOne = async (link: FormRunnerLink): Promise<RunnerSessions> => {
    const base = { runner: linkKey(link), name: link.name, host: link.host };
    try {
      return { ...base, sessions: await deps.queries.spawns(link) };
    } catch (error) {
      return { ...base, sessions: [], error: (error as Error).message };
    }
  };

  /** Every runner's sessions, asked at once. */
  const loadAll = (): Promise<RunnerSessions[]> => Promise.all(links().map(loadOne));

  /** Asks one runner again (after an action); a runner gone is dropped. */
  const reload = async (state: SessionsState, runner: string): Promise<void> => {
    const link = links().find((candidate) => linkKey(candidate) === runner);
    const at = state.runners.findIndex((entry) => entry.runner === runner);
    if (link === undefined) {
      if (at !== -1) {
        state.runners.splice(at, 1);
      }
      return;
    }
    const fresh = await loadOne(link);
    if (at === -1) {
      state.runners.push(fresh);
    } else {
      state.runners[at] = fresh;
    }
  };

  const runnerOf = (state: SessionsState, runner: string): RunnerSessions | undefined =>
    state.runners.find((entry) => entry.runner === runner);

  const entryOf = (state: SessionsState, ref: SessionRef): SpawnEntry | undefined =>
    runnerOf(state, ref.runner)?.sessions.find((entry) => entry.name === ref.name);

  /** Whether two runners show sessions by the same name: then buttons name their runner. */
  const ambiguous = (state: SessionsState, name: string): boolean =>
    state.runners.filter((runner) => runner.sessions.some((entry) => entry.name === name)).length >
    1;

  /** A press that clears what the last one did, first. */
  const pressed =
    (run: (ctx: FormContext<SessionsState>) => void | Promise<void>) =>
    (ctx: FormContext<SessionsState>): void | Promise<void> => {
      delete ctx.state.done;
      return run(ctx);
    };

  /** Carries an action to the session's runner, then asks the runner again. */
  const control = async (
    ctx: FormContext<SessionsState>,
    ref: SessionRef,
    action: SpawnControlAction,
    model?: string,
  ): Promise<boolean> => {
    const entry = entryOf(ctx.state, ref);
    if (entry === undefined) {
      ctx.note(`${ref.name} isn't there any more.`);
      ctx.home();
      return false;
    }
    const answer = await deps.control(ref.runner, {
      name: ref.name,
      action,
      ...(model !== undefined && { model }),
    });
    await reload(ctx.state, ref.runner);
    if (!answer.ok) {
      ctx.note(`Not done: ${answer.reason ?? "the runner refused"}.`);
      return false;
    }
    ctx.state.done = doneText(entry, action, model);
    return true;
  };

  const actionButton = (
    ref: SessionRef,
    text: string,
    action: SpawnControlAction,
  ): FormButton<SessionsState> => ({
    text,
    run: pressed(async (ctx) => {
      await control(ctx, ref, action);
    }),
  });

  const doneLine = (state: SessionsState): string =>
    state.done === undefined ? "" : `\n\n${state.done}`;

  const views: Record<string, (ctx: FormContext<SessionsState>) => FormView<SessionsState>> = {
    session: (ctx) => {
      const ref = ctx.view.data as SessionRef;
      const runner = runnerOf(ctx.state, ref.runner);
      const entry = entryOf(ctx.state, ref);
      if (runner === undefined || entry === undefined) {
        return {
          html: `${head(esc(ref.name))}\n\n<i>It isn't there any more.</i>${doneLine(ctx.state)}`,
          rows: [],
          back: "⬅️ Sessions",
        };
      }
      const where = runner.host === deps.host ? "" : ` on ${esc(runner.host)}`;
      const html = [
        `${head(esc(entry.name))} · ${esc(runner.name)}'s runner${where}`,
        "",
        `${mark(entry)} <b>State</b>: ${stateText(entry)}`,
        `⏳ <b>Lifetime</b>: ${esc(lifetimeText(entry))}`,
        `🧠 <b>Model</b>: ${modelText(entry)}`,
        `📂 <b>Folder</b>: ${folderText(entry)}`,
      ].join("\n");
      const url = deps.topicUrl(ref.runner, entry.name);
      const startable = entry.stopped === true || !entry.running;
      return {
        html: `${html}${doneLine(ctx.state)}`,
        rows: [
          [
            {
              text: "🧠 Model",
              run: pressed((c) => c.open({ id: "models", page: 0, data: ref })),
            },
            ...(url === undefined ? [] : [{ text: "💬 Topic", url }]),
          ],
          [
            actionButton(ref, "↻ Restart", "restart"),
            {
              text: "🧹 Clear",
              run: pressed((c) =>
                c.open({ id: "confirm", data: { ...ref, action: "clear" } satisfies ConfirmRef }),
              ),
            },
          ],
          [
            startable ? actionButton(ref, "▶️ Start", "start") : actionButton(ref, "⏹ Stop", "stop"),
            ...(entry.own === true
              ? []
              : [
                  {
                    text: "🗑 End",
                    run: pressed((c: FormContext<SessionsState>) =>
                      c.open({
                        id: "confirm",
                        data: { ...ref, action: "end" } satisfies ConfirmRef,
                      }),
                    ),
                  },
                ]),
          ],
        ],
        back: "⬅️ Sessions",
      };
    },
    models: (ctx) => {
      const ref = ctx.view.data as SessionRef;
      const entry = entryOf(ctx.state, ref);
      const link = links().find((candidate) => linkKey(candidate) === ref.runner);
      const providers: readonly ProviderModels[] = link?.models ?? [];
      const all = providers.flatMap((provider) =>
        provider.available
          ? provider.models.map((model) => ({ model, provider: provider.provider }))
          : [],
      );
      const shown = pageOf(all, ctx.view.page ?? 0);
      const lines = [head(`${esc(ref.name)}: which model?`), ""];
      if (entry !== undefined) {
        lines.push(`Now: ${modelText(entry)}. A switch waits for the end of a turn.`);
      }
      for (const provider of providers) {
        if (!provider.available) {
          lines.push(
            `🔒 <i>${esc(providerLabel(provider.provider))}: unavailable${provider.reason === undefined ? "" : ` (${esc(provider.reason)})`}</i>`,
          );
        } else if (provider.fallback === true) {
          lines.push(
            `<i>${esc(providerLabel(provider.provider))}: its built-in list (discovery failed)</i>`,
          );
        }
      }
      if (all.length === 0) {
        lines.push("<i>The runner offers no models to pick from.</i>");
      }
      const several = new Set(all.map((choice) => choice.provider)).size > 1;
      const buttons = shown.items.map((choice): FormButton<SessionsState> => {
        const current = entry?.model === choice.model && entry.provider === choice.provider;
        const label = several
          ? `${choice.model} · ${providerLabel(choice.provider)}`
          : choice.model;
        return current
          ? { text: `✓ ${label}`, toast: `${ref.name} is on ${choice.model} already` }
          : {
              text: label,
              run: pressed(async (c) => {
                await control(c, ref, "model", choice.model);
                c.back();
              }),
            };
      });
      return {
        html: lines.join("\n"),
        rows: pagedRows(
          buttons,
          pager(shown.page, shown.pages, shown.page + 1 < shown.pages, (page, c) =>
            c.replace({ id: "models", page, data: ref }),
          ),
        ),
      };
    },
    confirm: (ctx) => {
      const ref = ctx.view.data as ConfirmRef;
      const entry = entryOf(ctx.state, ref);
      const name = `<b>${esc(ref.name)}</b>`;
      const html =
        ref.action === "end"
          ? `${head(`End ${esc(ref.name)}?`)}\n\nIts claude stops now, its record goes and its topic is closed. Its folder${entry === undefined ? "" : ` ${folderText(entry)}`} stays, and its conversation with it, to continue in a new spawn.`
          : `${head(`Clear ${esc(ref.name)}?`)}\n\n${name} starts a new conversation${entry === undefined ? "" : when(entry)}; it keeps its name, topic, roles and folder. The current one stays in the folder's history, to continue in a new spawn.`;
      return {
        html,
        rows: [
          [
            {
              text: ref.action === "end" ? "🗑 Yes, end it" : "🧹 Yes, clear it",
              run: pressed(async (c) => {
                const session = { runner: ref.runner, name: ref.name };
                const done = await control(c, session, ref.action);
                if (ref.action === "end" && done) {
                  c.home();
                } else {
                  c.back();
                }
              }),
            },
          ],
        ],
        back: "⬅️ Back",
      };
    },
  };

  const fields = (state: SessionsState): FormField<SessionsState>[] => {
    const fields: FormField<SessionsState>[] = [];
    for (const runner of state.runners) {
      const where = runner.host === deps.host ? "" : ` on ${esc(runner.host)}`;
      fields.push({
        button: "",
        line: `\n🖥 <b>${esc(runner.name)}</b>'s runner${where}${runner.error === undefined ? "" : `\n<i>⚠️ ${esc(runner.error)}</i>`}`,
        noButton: true,
      });
      for (const entry of runner.sessions) {
        const ref: SessionRef = { runner: runner.runner, name: entry.name };
        const lifetime = entry.own === true ? "own" : (entry.lifetime ?? "persistent");
        fields.push({
          button: `${mark(entry)} ${entry.name}${ambiguous(state, entry.name) ? ` · ${runner.name}` : ""}`,
          line: `${mark(entry)} <b>${esc(entry.name)}</b>: ${stateText(entry)} · ${esc(lifetime)} · ${modelText(entry)}\n      📂 ${folderText(entry)}`,
          open: (ctx) => {
            delete ctx.state.done;
            ctx.open({ id: "session", data: ref });
          },
        });
      }
    }
    return fields;
  };

  return {
    name: "sessions",
    loading: `${head("Sessions")}\n\n<i>Asking the runners…</i>`,
    cancelled: "🗂 Sessions closed: they go on as they are.",
    dismiss: "✖️ Close",
    title: (state) => `${head("Sessions")}${state.done === undefined ? "" : `\n\n${state.done}`}`,
    fields,
    view: (ref: ViewRef, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ctx);
    },
    action: {
      button: "↻ Refresh",
      run: async (state) => {
        delete state.done;
        state.runners = await loadAll();
        return { view: { id: "form" } };
      },
    },
    init: async () => {
      if (links().length === 0) {
        return {
          refuse:
            "🗂 No runner is attached: sessions are managed here only under a runner (teleclaude).",
        };
      }
      return { state: { runners: await loadAll() } };
    },
  };
}

/**
 * The words `/spawn` refuses as a session's name, pointing to `/sessions` instead: the
 * subcommands an owner may expect of it (`/spawn end fix-42`).
 */
export const SESSION_VERBS: ReadonlySet<string> = new Set([
  "end",
  "stop",
  "start",
  "restart",
  "clear",
  "model",
  "list",
  "clean",
  "sessions",
]);

/** What `/spawn <verb> …` answers: the pointer to the dialogue, or undefined for a spawn. */
export function spawnVerbPointer(args: string): string | undefined {
  const first = args.trim().split(/\s+/)[0]?.toLowerCase();
  if (first === undefined || !SESSION_VERBS.has(first)) {
    return undefined;
  }
  return `/spawn starts a new session, and takes no "${first}". To manage the sessions, send /sessions: it lists each runner's sessions, with Model, Restart, Clear, Stop or Start, and End for each.`;
}
