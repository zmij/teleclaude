/**
 * `/spawn clean`, the owner's, in their private chat (docs/design/spawning.md#cleanup): the
 * folders the runners' ended spawns left, on the switchboard's form engine (`form-engine.ts`), in
 * the style of `/sessions`. Each runner lists them with how each stands (`spawn-query`
 * `leftovers`, spawn protocol 6); a button per folder removes it (`spawn-control` `clean`). An
 * empty, clean or missing folder goes at the press; a dirty one (uncommitted, unpushed or stashed
 * work) or a bare one (nothing tells whether it holds work) asks first. A folder a session runs
 * in, or one nothing can tell (its extension is off), is locked with the reason. The action
 * removes every clean one at once. Every string a runner sends is escaped when shown.
 */
import type { LeftoverEntry, SpawnControl, SpawnControlAnswer } from "../shared/spawn-query.js";
import {
  escapeHtml as esc,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormView,
  type ViewRef,
} from "./form-engine.js";
import { type FormRunnerLink, linkKey, type SpawnQueries } from "./spawn-query.js";

/** What the form needs from the switchboard, beside the engine's port. */
export interface CleanFormDeps {
  /** The runners attached now, in the order they linked. */
  runners(): FormRunnerLink[];
  queries: Pick<SpawnQueries, "leftovers">;
  /** Carries the owner's `clean` to a runner (linkKey) and waits for what it did. */
  control(runner: string, control: SpawnControl): Promise<SpawnControlAnswer>;
  /** The switchboard's own host: runners there are on "this machine". */
  host: string;
}

/** One runner and the folders its ended spawns left, as the form last heard them. */
export interface RunnerLeftovers {
  /** Its key (linkKey): what a `clean` goes to. */
  runner: string;
  name: string;
  host: string;
  folders: LeftoverEntry[];
  /** Why it lists none (too old, did not answer). */
  error?: string;
}

export interface CleanState {
  runners: RunnerLeftovers[];
  /** What the last removal did, shown in the title until the next press. */
  done?: string;
}

/** `/spawn clean` takes nothing more. */
export type CleanInput = Record<string, never>;

/** A folder in a view's data. */
interface FolderRef {
  runner: string;
  name: string;
  folder: string;
}

const code = (value: string): string => `<code>${esc(value)}</code>`;
/** A home folder as ~, for reading. */
const short = (dir: string): string => dir.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
const head = (title: string): string => `🧹 <b>${title}</b>`;

/** Whether a folder goes at a press, without asking. */
export function removable(entry: LeftoverEntry): boolean {
  return (
    entry.inUse === undefined &&
    (entry.state === "empty" || entry.state === "clean" || entry.state === "missing")
  );
}

/** Why a folder can't be removed now, if it can't. */
function lockedWhy(entry: LeftoverEntry): string | undefined {
  if (entry.inUse !== undefined) {
    return `${entry.inUse} runs in it now`;
  }
  if (entry.state === "unknown") {
    return entry.why ?? "nothing can tell how it stands";
  }
  return undefined;
}

/** The mark of a folder's state. */
function mark(entry: LeftoverEntry): string {
  if (lockedWhy(entry) !== undefined) {
    return "🔒";
  }
  switch (entry.state) {
    case "empty":
    case "clean":
      return "✨";
    case "missing":
      return "⚪";
    case "dirty":
      return "⚠️";
    default:
      return "❔";
  }
}

/** A folder's state in words. */
function stateText(entry: LeftoverEntry): string {
  switch (entry.state) {
    case "empty":
      return "empty";
    case "clean":
      return "clean";
    case "missing":
      return "gone already";
    case "dirty":
      return "has work in it";
    case "bare":
      return "not under version control";
    case "unknown":
      return "can't be told";
  }
}

function folderText(entry: LeftoverEntry): string {
  return `${code(short(entry.folder))}${entry.label === undefined ? "" : ` (${esc(entry.label)})`}`;
}

export function cleanForm(deps: CleanFormDeps): FormDefinition<CleanState, CleanInput> {
  /** The runners the owner manages: theirs and trusted users' (never another user's). */
  const links = (): FormRunnerLink[] => deps.runners().filter((link) => link.owner);

  /** One runner's leftovers, or why there are none. */
  const loadOne = async (link: FormRunnerLink): Promise<RunnerLeftovers> => {
    const base = { runner: linkKey(link), name: link.name, host: link.host };
    try {
      return { ...base, folders: await deps.queries.leftovers(link) };
    } catch (error) {
      return { ...base, folders: [], error: (error as Error).message };
    }
  };

  const loadAll = (): Promise<RunnerLeftovers[]> => Promise.all(links().map(loadOne));

  /** Asks one runner again (after a removal); a runner gone is dropped. */
  const reload = async (state: CleanState, runner: string): Promise<void> => {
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

  const entryOf = (state: CleanState, ref: FolderRef): LeftoverEntry | undefined =>
    state.runners
      .find((entry) => entry.runner === ref.runner)
      ?.folders.find((entry) => entry.name === ref.name && entry.folder === ref.folder);

  /** Removes one folder through its runner; whether it went. */
  const remove = async (
    ctx: FormContext<CleanState>,
    ref: FolderRef,
    force: boolean,
  ): Promise<boolean> => {
    delete ctx.state.done;
    const answer = await deps.control(ref.runner, {
      name: ref.name,
      action: "clean",
      folder: ref.folder,
      ...(force && { force: true as const }),
    });
    await reload(ctx.state, ref.runner);
    if (!answer.ok) {
      ctx.note(`Not removed: ${answer.reason ?? "the runner refused"}.`);
      return false;
    }
    ctx.state.done = `🗑 ${code(short(ref.folder))} of <b>${esc(ref.name)}</b> is removed.`;
    return true;
  };

  const views: Record<string, (ctx: FormContext<CleanState>) => FormView<CleanState>> = {
    confirm: (ctx) => {
      const ref = ctx.view.data as FolderRef;
      const entry = entryOf(ctx.state, ref);
      const why =
        entry?.state === "dirty"
          ? "It has uncommitted, unpushed or stashed work."
          : "It is not under version control: nothing tells whether it holds work.";
      return {
        html: `${head(`Remove ${esc(ref.name)}'s folder?`)}\n\n${entry === undefined ? code(short(ref.folder)) : folderText(entry)}\n${why} What is in it is lost.`,
        rows: [
          [
            {
              text: "🗑 Yes, remove it",
              run: async (c) => {
                await remove(c, ref, true);
                c.home();
              },
            },
          ],
        ],
        back: "⬅️ Back",
      };
    },
  };

  const fields = (state: CleanState): FormField<CleanState>[] => {
    const fields: FormField<CleanState>[] = [];
    for (const runner of state.runners) {
      const where = runner.host === deps.host ? "" : ` on ${esc(runner.host)}`;
      const none =
        runner.error === undefined && runner.folders.length === 0
          ? "\n<i>No folders to clean up.</i>"
          : "";
      fields.push({
        button: "",
        line: `\n🖥 <b>${esc(runner.name)}</b>'s runner${where}${runner.error === undefined ? "" : `\n<i>⚠️ ${esc(runner.error)}</i>`}${none}`,
        noButton: true,
      });
      for (const entry of runner.folders) {
        const ref: FolderRef = { runner: runner.runner, name: entry.name, folder: entry.folder };
        const locked = lockedWhy(entry);
        const why = locked ?? entry.why;
        fields.push({
          button: `${mark(entry)} ${entry.name}`,
          line: `${mark(entry)} <b>${esc(entry.name)}</b>: ${stateText(entry)}\n      📂 ${folderText(entry)}${why === undefined ? "" : `\n      <i>${esc(why)}</i>`}`,
          ...(locked === undefined
            ? {
                open: async (ctx: FormContext<CleanState>) => {
                  if (removable(entry)) {
                    await remove(ctx, ref, false);
                    ctx.home();
                  } else {
                    delete ctx.state.done;
                    ctx.open({ id: "confirm", data: ref });
                  }
                },
              }
            : { locked }),
        });
      }
    }
    return fields;
  };

  const clean = (state: CleanState): { runner: string; entry: LeftoverEntry }[] =>
    state.runners.flatMap((runner) =>
      runner.folders.filter(removable).map((entry) => ({ runner: runner.runner, entry })),
    );

  return {
    name: "clean",
    loading: `${head("Clean up")}\n\n<i>Asking the runners…</i>`,
    cancelled: "🧹 Clean-up closed: the folders stay.",
    dismiss: "✖️ Close",
    title: (state) =>
      `${head("Clean up")}\nThe folders ended spawns left. ✨ goes at a press; ⚠️ and ❔ ask first.${state.done === undefined ? "" : `\n\n${state.done}`}`,
    fields,
    missing: (state) =>
      clean(state).length === 0
        ? "No folder is empty or clean: one with work in it goes by its own button, after you say yes."
        : undefined,
    view: (ref: ViewRef, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ctx);
    },
    action: {
      button: "🧹 Remove the clean ones",
      run: async (state, progress) => {
        delete state.done;
        const removed: string[] = [];
        const failed: string[] = [];
        for (const { runner, entry } of clean(state)) {
          await progress(`<i>Removing ${code(short(entry.folder))}…</i>`);
          const answer = await deps
            .control(runner, { name: entry.name, action: "clean", folder: entry.folder })
            .catch((error: unknown) => ({ ok: false, reason: (error as Error).message }));
          if (answer.ok) {
            removed.push(entry.name);
          } else {
            failed.push(`${esc(entry.name)}: ${esc(answer.reason ?? "the runner refused")}`);
          }
        }
        state.runners = await loadAll();
        state.done = [
          removed.length === 0 ? "" : `🗑 Removed: ${removed.map((name) => esc(name)).join(", ")}.`,
          failed.length === 0 ? "" : `⚠️ Not removed: ${failed.join("; ")}.`,
        ]
          .filter((line) => line !== "")
          .join("\n");
        return { view: { id: "form" } };
      },
    },
    init: async () => {
      if (links().length === 0) {
        return {
          refuse:
            "🧹 No runner is attached: only a runner (teleclaude) cleans up its spawns' folders.",
        };
      }
      const runners = await loadAll();
      if (runners.every((runner) => runner.error === undefined && runner.folders.length === 0)) {
        return { refuse: "🧹 No ended spawn left a folder to clean up." };
      }
      return { state: { runners } };
    },
  };
}
