/**
 * `/spawn` as a pre-filled form (docs/design/runner-extensions.md,
 * docs/design/spawning.md), defined on the switchboard's form engine
 * (`form-engine.ts`): the fields (runner, folder, session, lifetime, roles,
 * first message, name, model), their pickers, and the spawn. The options are
 * the runners' (`spawn-query`); every string a runner sends (and an issue's
 * title, which people outside wrote) is escaped when shown and never handed
 * to a session.
 */
import type { ChoiceItem, Resolved } from "../runner-sdk/index.js";
import { escapeMarkdown } from "../shared/format.js";
import {
  MAX_SPAWN_MESSAGE,
  plainAbsolute,
  SPAWN_EXTENDED_PROTOCOL,
  SPAWN_LIFETIMES,
  SPAWN_NAME,
  SPAWN_QUERY_PROTOCOL,
  SPAWN_RESUME_PROTOCOL,
  type SpawnFolder,
  type SpawnLifetime,
  type SpawnResult,
  type SpawnSpec,
  slugOf,
} from "../shared/spawn.js";
import { SPAWN_PAGE, type SpawnKind, type SpawnOptions } from "../shared/spawn-query.js";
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
  type TypedField,
  type ViewRef,
} from "./form-engine.js";
import {
  type FormRunnerLink,
  linkKey,
  type MergedItem,
  type MergedPage,
  type QueryLink,
  type SpawnQueries,
} from "./spawn-query.js";

/** What the spawn form needs from the switchboard, beside the engine's port. */
export interface SpawnFormDeps {
  /** The runners, and the one the topic `here` names (`refusal`: why none). */
  runners(here: { identity: string; threadId: number } | undefined): {
    runners: FormRunnerLink[];
    here?: string;
    refusal?: string;
  };
  queries: Pick<SpawnQueries, "options" | "resolve" | "sessions" | "alike" | "listAcross">;
  spawn(
    runner: string,
    spec: SpawnSpec,
  ): Promise<{ ok: true; spawn: SpawnResult } | { ok: false; reason: string; gone?: true }>;
  /** The bot's roles, with who holds each. */
  roles(): { name: string; holders: string[] }[];
  /** The switchboard's own host: runners there are on "this machine". */
  host: string;
  /** How long a list's first round waits for the slower runners (tests shorten it). */
  firstWaitMs?: number;
}

/** Where the form's folder is. */
export type FolderPick =
  | { kind: "root" }
  | { kind: "same" }
  | { kind: "path"; path: string }
  | {
      kind: "extension";
      extension: string;
      folderKind: string;
      option: string;
      /** The pick or the typed value that made it, for a new `resolve` with an edit. */
      input: { id?: string; text?: string };
      edit?: string;
      resolved: Resolved;
      /** The folder, when it exists already (an existing worktree): its conversations. */
      path?: string;
    };

/** What the owner chose; what is left out is the runner's. */
export interface SpawnValues {
  runner?: string;
  folder: FolderPick;
  /** The folder came from the owner (an argument, a typed path): a runner change keeps it. */
  folderGiven?: true;
  /** A conversation to continue; else a fresh one. */
  session?: { id: string; label: string };
  lifetime?: SpawnLifetime;
  roles?: string[];
  message?: string;
  name?: string | undefined;
  nameTyped?: true;
  model?: string;
}

/** What the form knows of a runner: its `options`, or why there are none. */
interface RunnerFacts {
  options?: SpawnOptions;
  error?: string;
}

export interface SpawnState {
  values: SpawnValues;
  facts: Map<string, RunnerFacts>;
  /** Which list request is the latest: a late answer to an older one is dropped. */
  rounds: number;
}

/** What `/spawn <name> [folder]` gave, with notes on what is unclear. */
export interface SpawnPrefill {
  name?: string;
  folder?: SpawnFolder;
  message?: string;
  /** Notes on the fields that need the owner. */
  notes: string[];
}

export interface SpawnInput {
  here: { identity: string; threadId: number } | undefined;
  prefill?: SpawnPrefill;
}

const code = (value: string): string => `<code>${esc(value)}</code>`;
/** A home folder as ~, for reading. */
const short = (dir: string): string => dir.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
const head = (title: string): string => `🧙 <b>${title}</b>`;
const capital = (word: string): string => `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`;

/** The data of a list view: the merged page, and the runners it spans. */
interface ListData {
  kind: number;
  option: string;
  links: string[];
  merged: MergedPage;
  round: number;
}

/** The data of the session view: a page of the folder's conversations. */
interface SessionData {
  items: ChoiceItem[];
  total?: number;
  note?: string;
}

/** The `/spawn` form's definition on the form engine. */
export function spawnForm(deps: SpawnFormDeps): FormDefinition<SpawnState, SpawnInput> {
  const runners = (): FormRunnerLink[] => deps.runners(undefined).runners;
  const linkOf = (key: string | undefined): FormRunnerLink | undefined =>
    key === undefined ? undefined : runners().find((link) => linkKey(link) === key);
  const facts = (state: SpawnState): RunnerFacts =>
    (state.values.runner === undefined ? undefined : state.facts.get(state.values.runner)) ?? {};
  const machine = (link: FormRunnerLink): string => {
    const host = link.host === deps.host ? "this machine" : link.host;
    return link.user === "" ? host : `${host} (${link.user})`;
  };

  /** Asks a runner for its options, once per form. */
  const factsOf = async (state: SpawnState, link: FormRunnerLink): Promise<RunnerFacts> => {
    const key = linkKey(link);
    const known = state.facts.get(key);
    if (known !== undefined) {
      return known;
    }
    let found: RunnerFacts;
    if ((link.spawnProtocol ?? 1) < SPAWN_QUERY_PROTOCOL) {
      found = { error: `${link.name}'s runner is older: only its own folder, a new one or a path` };
    } else {
      try {
        found = { options: await deps.queries.options(link) };
      } catch (error) {
        found = { error: (error as Error).message };
      }
    }
    state.facts.set(key, found);
    return found;
  };

  /** Asks a runner to make a pick or a typed value a spec. */
  const resolve = async (
    link: QueryLink,
    kind: SpawnKind,
    option: string,
    input: { id?: string; text?: string },
    edit?: string,
    path?: string,
  ): Promise<FolderPick | { error: string }> => {
    let resolved: Resolved | { error: string };
    try {
      resolved = await deps.queries.resolve(link, {
        extension: kind.extension,
        kind: kind.kind,
        option,
        ...input,
        ...(edit !== undefined && { edit }),
      });
    } catch (error) {
      resolved = { error: (error as Error).message };
    }
    if ("error" in resolved) {
      return { error: resolved.error };
    }
    return {
      kind: "extension",
      extension: kind.extension,
      folderKind: kind.kind,
      option,
      input,
      ...(edit !== undefined && { edit }),
      resolved,
      ...(path !== undefined && { path }),
    };
  };

  /** The names the form suggests: from the folder, the first message, the runner's, numbered. */
  const suggestions = (state: SpawnState): { name: string; why: string }[] => {
    const link = linkOf(state.values.runner);
    const taken = new Set(runners().flatMap((runner) => runner.sessions));
    const out: { name: string; why: string }[] = [];
    const folder = state.values.folder;
    if (folder.kind === "extension" && folder.resolved.suggestName !== undefined) {
      out.push({ name: folder.resolved.suggestName, why: "from the folder" });
    }
    if (folder.kind === "path") {
      const base = slugOf(
        folder.path
          .split("/")
          .filter((part) => part !== "")
          .at(-1) ?? "",
      );
      if (base !== undefined) {
        out.push({ name: base, why: "from the folder" });
      }
    }
    const message = state.values.message;
    const fromMessage = message === undefined ? undefined : slugOf(message);
    if (fromMessage !== undefined) {
      out.push({ name: fromMessage, why: "from the first message" });
    }
    if (link !== undefined) {
      const base = (slugOf(link.name) ?? "spawn").slice(0, 34);
      let n = 2;
      while (taken.has(`${base}-${n}`)) {
        n++;
      }
      out.push({ name: `${base}-${n}`, why: "the runner's, numbered" });
    }
    return out
      .filter(
        (entry, index, all) =>
          SPAWN_NAME.test(entry.name) &&
          !taken.has(entry.name) &&
          all.findIndex((other) => other.name === entry.name) === index,
      )
      .slice(0, 4);
  };

  const renamed = (state: SpawnState): void => {
    if (state.values.nameTyped !== true) {
      state.values.name = suggestions(state)[0]?.name;
    }
  };

  const setFolder = (state: SpawnState, folder: FolderPick): void => {
    state.values.folder = folder;
    delete state.values.folderGiven;
    delete state.values.session;
    renamed(state);
  };

  /** A runner's default folder: the kind its options mark default (its first plain option), else a new one. */
  const defaultFolder = async (link: FormRunnerLink, known: RunnerFacts): Promise<FolderPick> => {
    const kind = (known.options?.kinds ?? []).find((candidate) => candidate.default === true);
    const option = kind?.options.find((candidate) => candidate.takes === "none");
    if (kind === undefined || option === undefined || !link.extensions.includes(kind.extension)) {
      return { kind: "root" };
    }
    const picked = await resolve(link, kind, option.id, {});
    return "error" in picked ? { kind: "root" } : picked;
  };

  /**
   * The runner changed (or was chosen): its defaults follow. The folder goes
   * back to its default unless the owner gave it, or `folder` is the pick
   * that changed the runner.
   */
  const applyRunner = async (
    state: SpawnState,
    how: { keepFolder?: boolean; folder?: FolderPick },
  ): Promise<void> => {
    const link = linkOf(state.values.runner);
    if (link === undefined) {
      return;
    }
    const known = await factsOf(state, link);
    const values = state.values;
    delete values.roles;
    delete values.model;
    delete values.lifetime;
    delete values.session;
    if (how.folder !== undefined) {
      values.folder = how.folder;
      delete values.folderGiven;
    } else if (!how.keepFolder) {
      delete values.folderGiven;
      values.folder = await defaultFolder(link, known);
    } else if (values.folder.kind === "extension") {
      values.folder = { kind: "root" };
    }
    renamed(state);
  };

  const nameProblem = (state: SpawnState, name: string): string | undefined => {
    if (!SPAWN_NAME.test(name)) {
      return `${name.slice(0, 60)} isn't a name: lowercase letters, digits and dashes, up to 40.`;
    }
    const link = linkOf(state.values.runner);
    if (link?.sessions.includes(name)) {
      return `${link.name}'s runner already runs ${name}: pick another name.`;
    }
    return undefined;
  };

  const rolesOf = (state: SpawnState): string[] =>
    state.values.roles ?? facts(state).options?.roles ?? [];

  const lifetimeOf = (state: SpawnState): { value: SpawnLifetime; default: SpawnLifetime } => {
    const link = linkOf(state.values.runner);
    const fallback = facts(state).options?.lifetime ?? link?.spawnDefault ?? "persistent";
    return { value: state.values.lifetime ?? fallback, default: fallback };
  };

  /** The folder a pick names when it exists already: where its conversations are. */
  const existingFolder = (state: SpawnState): string | undefined => {
    const folder = state.values.folder;
    switch (folder.kind) {
      case "same":
        return facts(state).options?.folder;
      case "path":
      case "extension":
        return folder.path;
      default:
        return undefined;
    }
  };

  const folderText = (state: SpawnState): string => {
    const folder = state.values.folder;
    const options = facts(state).options;
    switch (folder.kind) {
      case "root":
        return options === undefined
          ? "a new folder under the runner's spawn root"
          : `a new folder ${code(short(`${options.root}/${state.values.name ?? "<name>"}`))}`;
      case "same":
        return options === undefined
          ? "the runner's own folder"
          : `the runner's own, ${code(short(options.folder))}`;
      case "path":
        return code(short(folder.path));
      case "extension":
        return esc(folder.resolved.summary);
    }
  };

  /** Why an item of a list can't be picked: its own reason, or a runner that can't take the spawn. */
  const lockOf = (
    item: ChoiceItem & { runner?: string; runnerName?: string },
  ): string | undefined => {
    if (item.unavailable !== undefined) {
      return item.unavailable;
    }
    if (item.runner !== undefined) {
      const link = linkOf(item.runner);
      if (link === undefined) {
        return `${item.runnerName ?? "its runner"} is not attached`;
      }
      if (!link.owner) {
        return `on ${link.name}, which runs as a user the bot does not trust`;
      }
    }
    return undefined;
  };

  // ---------------------------------------------------------------- typed fields

  const typedPath: TypedField<SpawnState> = {
    ask: "Which folder? An absolute path on the runner's machine; it must exist.",
    placeholder: "/path/to/folder",
    take: (text, ctx) => {
      if (!plainAbsolute(text)) {
        return "A path must be absolute (it starts with /), without ..";
      }
      setFolder(ctx.state, { kind: "path", path: text.replace(/(.)\/+$/, "$1") });
      ctx.state.values.folderGiven = true;
      return undefined;
    },
  };
  const typedName: TypedField<SpawnState> = {
    ask: "Its name? Lowercase letters, digits and dashes, up to 40.",
    placeholder: "my-session",
    take: (text, ctx) => {
      const problem = nameProblem(ctx.state, text);
      if (problem !== undefined) {
        return problem;
      }
      ctx.state.values.name = text;
      ctx.state.values.nameTyped = true;
      return undefined;
    },
  };
  const typedMessage: TypedField<SpawnState> = {
    ask: "What should it be told first? It gets this as your words.",
    placeholder: "the task",
    take: (text, ctx) => {
      if (text === "") {
        return "The first message can't be empty.";
      }
      if (text.length > MAX_SPAWN_MESSAGE) {
        return `That is ${text.length} characters; a first message takes up to ${MAX_SPAWN_MESSAGE}.`;
      }
      ctx.state.values.message = text;
      renamed(ctx.state);
      return undefined;
    },
  };
  /** A value typed for a folder option (a number, a branch, a path), resolved by the runner. */
  const typedOption = (kindIndex: number, option: string, ask: string, placeholder: string) => ({
    // The runner's words, as plain text.
    ask: escapeMarkdown(ask),
    placeholder,
    take: async (text: string, ctx: FormContext<SpawnState>) => {
      const kind = facts(ctx.state).options?.kinds[kindIndex];
      const link = linkOf(ctx.state.values.runner);
      if (kind === undefined || link === undefined) {
        return "The runner no longer offers that.";
      }
      const picked = await resolve(link, kind, option, { text });
      if ("error" in picked) {
        return picked.error;
      }
      setFolder(ctx.state, picked);
      return undefined;
    },
  });
  /** The folder's editable part (an issue's branch), resolved again with the owner's value. */
  const typedEdit = (ask: string, placeholder: string): TypedField<SpawnState> => ({
    // The runner's words, as plain text.
    ask: escapeMarkdown(ask),
    placeholder,
    take: async (text, ctx) => {
      const folder = ctx.state.values.folder;
      const link = linkOf(ctx.state.values.runner);
      const kind = facts(ctx.state).options?.kinds.find(
        (candidate) =>
          folder.kind === "extension" &&
          candidate.extension === folder.extension &&
          candidate.kind === folder.folderKind,
      );
      if (folder.kind !== "extension" || kind === undefined || link === undefined) {
        return "The folder has nothing to edit now.";
      }
      const picked = await resolve(link, kind, folder.option, folder.input, text, folder.path);
      if ("error" in picked) {
        return picked.error;
      }
      setFolder(ctx.state, picked);
      return undefined;
    },
  });

  // ---------------------------------------------------------------- opening lists

  /** An option's list: the targeted runner's, or for `across` every runner with the same scope. */
  const openList = async (
    ctx: FormContext<SpawnState>,
    kindIndex: number,
    option: string,
    how: "open" | "replace",
  ): Promise<void> => {
    const state = ctx.state;
    const link = linkOf(state.values.runner);
    const known = facts(state);
    const kind = known.options?.kinds[kindIndex];
    const spec = kind?.options.find((candidate) => candidate.id === option);
    if (link === undefined || kind === undefined || spec === undefined) {
      ctx.note("The runner offers that no more.");
      return;
    }
    const links =
      spec.across === true
        ? await deps.queries.alike(
            link,
            runners().filter((runner) => linkKey(runner) !== linkKey(link)),
            kind.extension,
            kind.kind,
            known.options,
          )
        : [link];
    const round = ++state.rounds;
    const merged = await deps.queries.listAcross({
      links,
      extension: kind.extension,
      kind: kind.kind,
      option,
      page: 0,
      ...(deps.firstWaitMs !== undefined && { firstWaitMs: deps.firstWaitMs }),
      onLate: (late) => {
        ctx.later((now) => {
          const data = now.view.data as ListData | undefined;
          if (now.view.id === "list" && data?.round === round && now.view.page === 0) {
            now.replace({ ...now.view, data: { ...data, merged: late } });
          }
        });
      },
    });
    const data: ListData = { kind: kindIndex, option, links: links.map(linkKey), merged, round };
    const view = { id: "list", page: 0, data };
    if (how === "open") {
      ctx.open(view);
    } else {
      ctx.replace(view);
    }
  };

  const listPage = async (ctx: FormContext<SpawnState>, page: number): Promise<void> => {
    const data = ctx.view.data as ListData | undefined;
    const kind = facts(ctx.state).options?.kinds[data?.kind ?? -1];
    if (data === undefined || kind === undefined) {
      return;
    }
    const all = runners();
    const links = data.links
      .map((key) => all.find((runner) => linkKey(runner) === key))
      .filter((link): link is FormRunnerLink => link !== undefined);
    const round = ++ctx.state.rounds;
    const merged = await deps.queries.listAcross({
      links,
      extension: kind.extension,
      kind: kind.kind,
      option: data.option,
      page,
      sources: data.merged.sources,
    });
    ctx.replace({ id: "list", page, data: { ...data, merged, round } });
  };

  const openSessions = async (
    ctx: FormContext<SpawnState>,
    page: number,
    how: "open" | "replace",
  ): Promise<void> => {
    const link = linkOf(ctx.state.values.runner);
    const folder = existingFolder(ctx.state);
    let data: SessionData = { items: [] };
    if (link !== undefined && folder !== undefined) {
      try {
        const listed = await deps.queries.sessions(link, folder, {
          offset: page * SPAWN_PAGE,
          limit: SPAWN_PAGE,
        });
        data = {
          items: listed.items,
          ...(listed.total !== undefined && { total: listed.total }),
          ...(listed.note !== undefined && { note: listed.note }),
        };
      } catch (error) {
        data = { items: [], note: (error as Error).message };
      }
    }
    const view = { id: "session", page, data };
    if (how === "open") {
      ctx.open(view);
    } else {
      ctx.replace(view);
    }
  };

  /**
   * A pick from an option's list. One that another runner listed changes the
   * target to it (docs/design/runner-extensions.md#worktrees-across-runners).
   */
  const pickItem = async (ctx: FormContext<SpawnState>, item: MergedItem): Promise<void> => {
    const state = ctx.state;
    const data = ctx.view.data as ListData;
    const kind = facts(state).options?.kinds[data.kind];
    const target = item.runner;
    const link = linkOf(target);
    if (kind === undefined || link === undefined) {
      ctx.note(`${item.runnerName} is not attached.`);
      return;
    }
    let theirs = kind;
    if (target !== state.values.runner) {
      // Its own kinds: the same extension and kind, as `alike` matched them.
      const known = await factsOf(state, link);
      theirs =
        known.options?.kinds.find(
          (candidate) => candidate.extension === kind.extension && candidate.kind === kind.kind,
        ) ?? kind;
    }
    const picked = await resolve(link, theirs, data.option, { id: item.id }, undefined, item.path);
    if ("error" in picked) {
      ctx.note(picked.error);
      return;
    }
    if (target !== state.values.runner) {
      state.values.runner = target;
      await applyRunner(state, { folder: picked });
      ctx.note(`Runner changed to ${link.name}: the folder is on ${machine(link)}.`);
    } else {
      setFolder(state, picked);
    }
    ctx.home();
  };

  // ---------------------------------------------------------------- the pickers

  const views: Record<string, (ctx: FormContext<SpawnState>) => FormView<SpawnState>> = {
    quick: (ctx) => {
      const state = ctx.state;
      const lifetime = lifetimeOf(state);
      const link = linkOf(state.values.runner);
      return {
        html: [
          `🧙 Spawn <b>${esc(state.values.name ?? "")}</b> in ${folderText(state)}, run by ${esc(link?.name ?? "?")}'s runner.`,
          "",
          "How long does it live? Persistent comes back when the runner restarts; transient doesn't.",
        ].join("\n"),
        rows: [
          SPAWN_LIFETIMES.map((one) => ({
            text: `${one === "persistent" ? "♾️" : "⏳"} ${capital(one)}${one === lifetime.default ? " (default)" : ""}`,
            run: (c: FormContext<SpawnState>) => {
              c.state.values.lifetime = one;
              c.act();
            },
          })),
          [
            { text: "📝 More…", run: (c) => c.home() },
            { text: "✖️ Cancel", run: (c) => c.cancel() },
          ],
        ],
        back: false,
      };
    },
    runner: (ctx) => {
      const state = ctx.state;
      const shown = pageOf(runners(), ctx.view.page ?? 0);
      const lines = [head("Which runner starts it?"), ""];
      for (const runner of shown.items) {
        lines.push(
          `${runner.owner ? "" : "🔒 "}🖥 <b>${esc(runner.name)}</b>: on ${esc(machine(runner))}${runner.owner ? "" : ", a user the bot does not trust (share.trusted)"}`,
        );
      }
      lines.push(
        "",
        "Changing it resets the folder, roles, lifetime, name and model to its defaults.",
      );
      const buttons = shown.items.map(
        (runner): FormButton<SpawnState> =>
          runner.owner
            ? {
                text: `${linkKey(runner) === state.values.runner ? "✅ " : ""}${runner.name}`,
                run: async (c) => {
                  if (linkKey(runner) !== c.state.values.runner) {
                    c.state.values.runner = linkKey(runner);
                    await applyRunner(c.state, { keepFolder: c.state.values.folderGiven === true });
                  }
                  c.home();
                },
              }
            : {
                text: runner.name,
                locked: `${runner.name} runs as ${runner.user}, a user the bot does not trust (share.trusted): it can't spawn for you.`,
              },
      );
      return {
        html: lines.join("\n"),
        rows: pagedRows(
          buttons,
          pager(shown.page, shown.pages, shown.page + 1 < shown.pages, (page, c) =>
            c.replace({ id: "runner", page }),
          ),
        ),
      };
    },
    folder: (ctx) => {
      const state = ctx.state;
      const link = linkOf(state.values.runner);
      const known = facts(state);
      const options = known.options;
      const lines = [head("Where does it run?"), ""];
      const rows: FormButton<SpawnState>[][] = [];
      (options?.kinds ?? []).forEach((kind, index) => {
        if (!link?.extensions.includes(kind.extension)) {
          return;
        }
        lines.push(`🌿 <b>${esc(kind.label)}</b>: ${esc(kind.about)}`);
        rows.push([{ text: `🌿 ${kind.label}…`, run: (c) => c.open({ id: "kind", data: index }) }]);
      });
      lines.push(
        `📁 <b>New folder</b>: ${options === undefined ? "under the runner's spawn root" : `under ${code(short(options.root))}`}, named after the session`,
        `🔗 <b>Runner's</b>: ${options === undefined ? "its own folder" : code(short(options.folder))}, shared with ${esc(link?.name ?? "the runner")}`,
        "✍️ <b>A path</b>: type one",
      );
      if (known.error !== undefined) {
        lines.push("", `<i>${esc(known.error)}</i>`);
      }
      const plain =
        (kind: "root" | "same") =>
        (c: FormContext<SpawnState>): void => {
          setFolder(c.state, { kind });
          c.home();
        };
      rows.push(
        [
          { text: "📁 New folder", run: plain("root") },
          { text: "🔗 Runner's", run: plain("same") },
        ],
        [
          {
            text: "✍️ A path…",
            run: (c) =>
              c.ask({
                ...typedPath,
                ask: `Which folder? An absolute path on ${link === undefined ? "the runner's machine" : escapeMarkdown(machine(link))}; it must exist.`,
              }),
          },
        ],
      );
      return { html: lines.join("\n"), rows };
    },
    kind: (ctx) => {
      const index = ctx.view.data as number;
      const kind = facts(ctx.state).options?.kinds[index];
      if (kind === undefined) {
        return { html: `${head("That is gone")}\n\nThe runner offers it no more.`, rows: [] };
      }
      const lines = [head(`${esc(kind.label)}: for what?`), ""];
      for (const option of kind.options) {
        lines.push(`• <b>${esc(option.label)}</b>: ${esc(option.about)}`);
      }
      const buttons = kind.options.map(
        (option): FormButton<SpawnState> => ({
          text: `${option.label}${option.takes === "none" ? "" : "…"}`,
          run: async (c) => {
            if (option.takes === "list") {
              await openList(c, index, option.id, "open");
              return;
            }
            if (option.takes === "text") {
              c.ask(
                typedOption(
                  index,
                  option.id,
                  option.typed?.ask ?? `Type the ${option.label.toLowerCase()}`,
                  option.typed?.placeholder ?? "",
                ),
              );
              return;
            }
            const link = linkOf(c.state.values.runner);
            if (link === undefined) {
              return;
            }
            const picked = await resolve(link, kind, option.id, {});
            if ("error" in picked) {
              c.note(picked.error);
              return;
            }
            setFolder(c.state, picked);
            c.home();
          },
        }),
      );
      return { html: lines.join("\n"), rows: pagedRows(buttons, []) };
    },
    list: (ctx) => {
      const data = ctx.view.data as ListData;
      const kind = facts(ctx.state).options?.kinds[data.kind];
      const option = kind?.options.find((candidate) => candidate.id === data.option);
      const lines = [head(`${esc(option?.label ?? "Which one")}?`), ""];
      const several = data.links.length > 1;
      const items = data.merged.items;
      if (items.length === 0) {
        lines.push("<i>Nothing to pick here.</i>");
      }
      for (const item of items) {
        const locked = lockOf(item);
        lines.push(
          `${locked === undefined ? "•" : "🔒"} <b>${esc(item.label)}</b>${item.detail === undefined ? "" : `: ${esc(item.detail)}`}${several ? ` · ${esc(item.runnerName)}` : ""}${locked === undefined ? "" : ` (${esc(locked)})`}`,
        );
      }
      for (const source of data.merged.sources) {
        const whose = several ? `${esc(source.name)}: ` : "";
        if (source.state === "listing") {
          lines.push(`<i>${esc(source.name)}: still listing…</i>`);
        } else if (source.state === "failed") {
          lines.push(
            `<i>${esc(source.name)}: did not answer (${esc(source.note ?? "")}); ↻ asks again</i>`,
          );
        } else if (source.note !== undefined) {
          lines.push(`<i>${whose}${esc(source.note)}</i>`);
        }
        if (source.asOf !== undefined) {
          lines.push(`<i>${whose}as of ${esc(source.asOf.slice(0, 16).replace("T", " "))} UTC</i>`);
        }
      }
      const buttons = items.map((item): FormButton<SpawnState> => {
        const locked = lockOf(item);
        return locked === undefined
          ? { text: item.label, run: (c) => pickItem(c, item) }
          : { text: item.label, locked };
      });
      const tail: FormButton<SpawnState>[] = [];
      if (option?.typed !== undefined) {
        const typed = option.typed;
        tail.push({
          text: "✍️ Type…",
          run: (c) => c.ask(typedOption(data.kind, data.option, typed.ask, typed.placeholder)),
        });
      }
      tail.push({ text: "↻", run: (c) => openList(c, data.kind, data.option, "replace") });
      return {
        html: lines.join("\n"),
        rows: [
          ...pagedRows(
            buttons,
            pager(ctx.view.page ?? 0, data.merged.pages, data.merged.more, (page, c) =>
              listPage(c, page),
            ),
          ),
          tail,
        ],
      };
    },
    session: (ctx) => {
      const data = (ctx.view.data as SessionData | undefined) ?? { items: [] };
      const page = ctx.view.page ?? 0;
      const lines = [
        head("A fresh conversation, or an earlier one?"),
        "",
        "🆕 <b>Fresh</b>: a new conversation",
      ];
      for (const item of data.items) {
        lines.push(
          `${item.unavailable === undefined ? "🧵" : "🔒"} <b>${esc(item.label)}</b>${item.detail === undefined ? "" : `: ${esc(item.detail)}`}${item.unavailable === undefined ? "" : ` (${esc(item.unavailable)})`}`,
        );
      }
      if (data.note !== undefined) {
        lines.push("", `<i>${esc(data.note)}</i>`);
      } else if (data.items.length === 0) {
        lines.push("", "<i>The folder has no earlier conversations.</i>");
      }
      const pages =
        data.total === undefined ? undefined : Math.max(1, Math.ceil(data.total / SPAWN_PAGE));
      const buttons = data.items.map(
        (item): FormButton<SpawnState> =>
          item.unavailable === undefined
            ? {
                text: `🧵 ${item.label}`,
                run: (c) => {
                  c.state.values.session = { id: item.id, label: item.label };
                  c.home();
                },
              }
            : { text: item.label, locked: item.unavailable },
      );
      return {
        html: lines.join("\n"),
        rows: [
          [
            {
              text: "🆕 Fresh",
              run: (c) => {
                delete c.state.values.session;
                c.home();
              },
            },
          ],
          ...pagedRows(
            buttons,
            pager(page, pages, pages !== undefined && page + 1 < pages, (next, c) =>
              openSessions(c, next, "replace"),
            ),
          ),
        ],
      };
    },
    lifetime: (ctx) => {
      const lifetime = lifetimeOf(ctx.state);
      return {
        html: [
          head("How long does it live?"),
          "",
          "♾️ <b>Persistent</b>: back after every runner restart, until you end it",
          "⏳ <b>Transient</b>: not brought back when the runner restarts; its folder goes too, unless it has unpushed work",
          "",
          `The runner's default: ${lifetime.default}.`,
        ].join("\n"),
        rows: [
          SPAWN_LIFETIMES.map((one) => ({
            text: `${one === "persistent" ? "♾️" : "⏳"} ${capital(one)}`,
            run: (c: FormContext<SpawnState>) => {
              c.state.values.lifetime = one;
              c.home();
            },
          })),
        ],
      };
    },
    roles: (ctx) => {
      const on = rolesOf(ctx.state);
      const shown = pageOf(deps.roles(), ctx.view.page ?? 0);
      const lines = [head("Which roles?"), "", "Tap a role to switch it on or off.", ""];
      for (const role of shown.items) {
        lines.push(
          `${on.includes(role.name) ? "☑" : "☐"} <b>${esc(role.name)}</b> (now: ${role.holders.map(esc).join(", ") || "nobody"})`,
        );
      }
      const buttons = shown.items.map(
        (role): FormButton<SpawnState> => ({
          text: `${on.includes(role.name) ? "☑" : "☐"} ${role.name}`,
          run: (c) => {
            const now = rolesOf(c.state);
            c.state.values.roles = now.includes(role.name)
              ? now.filter((held) => held !== role.name)
              : [...now, role.name];
          },
        }),
      );
      return {
        html: lines.join("\n"),
        rows: [
          ...pagedRows(
            buttons,
            pager(shown.page, shown.pages, shown.page + 1 < shown.pages, (page, c) =>
              c.replace({ id: "roles", page }),
            ),
          ),
          [
            {
              text: "🪪 The runner's",
              run: (c) => {
                delete c.state.values.roles;
              },
            },
            {
              text: "🚫 None",
              run: (c) => {
                c.state.values.roles = [];
              },
            },
          ],
        ],
        back: "✅ Done",
      };
    },
    message: () => ({
      html: [
        head("Its first message?"),
        "",
        "⏭ <b>None</b>: it starts idle and waits in its topic",
        "✍️ <b>Write one</b>: it gets it as your words",
      ].join("\n"),
      rows: [
        [
          {
            text: "⏭ None",
            run: (c) => {
              delete c.state.values.message;
              renamed(c.state);
              c.home();
            },
          },
          { text: "✍️ Write…", run: (c) => c.ask(typedMessage) },
        ],
      ],
    }),
    name: (ctx) => {
      const suggested = suggestions(ctx.state);
      return {
        html: [
          head("Its name?"),
          "",
          "Also its topic's name, and its folder's when it gets a new one: lowercase letters, digits and dashes.",
          "",
          ...suggested.map((entry) => `💡 <b>${esc(entry.name)}</b>: ${esc(entry.why)}`),
          "✍️ <b>Another</b>: type it",
        ].join("\n"),
        rows: [
          ...pagedRows(
            suggested.map(
              (entry): FormButton<SpawnState> => ({
                text: `💡 ${entry.name}`,
                run: (c) => {
                  c.state.values.name = entry.name;
                  c.state.values.nameTyped = true;
                  c.home();
                },
              }),
            ),
            [],
          ),
          [{ text: "✍️ Another…", run: (c) => c.ask(typedName) }],
        ],
      };
    },
    model: (ctx) => {
      const own = facts(ctx.state).options?.model.name;
      return {
        html: [
          head("Which model?"),
          "",
          `🧠 <b>The runner's</b>: ${own === undefined ? "its default" : code(own)}`,
          "📋 <b>Other</b>: the models the runner offers for spawns (its spawn.models)",
        ].join("\n"),
        rows: [
          [
            {
              text: "🧠 The runner's",
              run: (c) => {
                delete c.state.values.model;
                c.home();
              },
            },
            { text: "📋 Other…", run: (c) => c.open({ id: "models", page: 0 }) },
          ],
        ],
      };
    },
    models: (ctx) => {
      const state = ctx.state;
      const link = linkOf(state.values.runner);
      const options = facts(state).options;
      const providers = options?.models ?? link?.models ?? [];
      const all = providers.flatMap((provider) =>
        provider.available
          ? provider.models.map((model) => ({ model, provider: provider.provider }))
          : [],
      );
      const shown = pageOf(all, ctx.view.page ?? 0);
      const lines = [head("Which model?"), ""];
      for (const provider of providers) {
        if (!provider.available) {
          lines.push(
            `🔒 <i>${esc(provider.provider)}: unavailable${provider.reason === undefined ? "" : ` (${esc(provider.reason)})`}</i>`,
          );
        } else if (provider.fallback === true) {
          lines.push(`<i>${esc(provider.provider)}: its built-in list (discovery failed)</i>`);
        }
      }
      for (const entry of shown.items) {
        lines.push(`• ${code(entry.model)}: ${esc(entry.provider)}`);
      }
      if (all.length === 0) {
        lines.push("<i>The runner offers no other models.</i>");
      }
      const buttons = shown.items.map(
        (entry): FormButton<SpawnState> => ({
          text: entry.model,
          run: (c) => {
            if (entry.model === facts(c.state).options?.model.name) {
              delete c.state.values.model;
            } else {
              c.state.values.model = entry.model;
            }
            c.home();
          },
        }),
      );
      return {
        html: lines.join("\n"),
        rows: pagedRows(
          buttons,
          pager(shown.page, shown.pages, shown.page + 1 < shown.pages, (page, c) =>
            c.replace({ id: "models", page }),
          ),
        ),
      };
    },
  };

  // ---------------------------------------------------------------- the form

  const fields = (state: SpawnState): FormField<SpawnState>[] => {
    const values = state.values;
    const link = linkOf(values.runner);
    const runnerField: FormField<SpawnState> = {
      button: "🖥 Runner",
      line:
        link === undefined
          ? "🖥 <b>Runner</b>: — <i>required: it decides the machine and the rest</i>"
          : `🖥 <b>Runner</b>: ${esc(link.name)}, on ${esc(machine(link))}`,
      open: { id: "runner", page: 0 },
    };
    if (link === undefined) {
      return [runnerField];
    }
    const options = facts(state).options;
    const protocol = link.spawnProtocol ?? 1;
    const folder = values.folder;
    const icon =
      folder.kind === "root"
        ? "📁"
        : folder.kind === "same"
          ? "🔗"
          : folder.kind === "path"
            ? "✍️"
            : "🌿";
    const lifetime = lifetimeOf(state);
    const roles = rolesOf(state);
    const message = values.message;
    const ownModel = options?.model.name;
    const sessionLock =
      protocol < SPAWN_RESUME_PROTOCOL
        ? "This runner is older: it starts fresh conversations only."
        : existingFolder(state) === undefined
          ? "A new folder has no earlier conversations: it starts fresh."
          : undefined;
    return [
      runnerField,
      {
        button: "📂 Folder",
        line: `📂 <b>Folder</b>: ${icon} ${folderText(state)}`,
        open: { id: "folder" },
      },
      {
        button: "🧵 Session",
        line: `🧵 <b>Session</b>: ${values.session === undefined ? "🆕 fresh" : `continues the conversation of ${esc(values.session.label)}`}`,
        ...(sessionLock === undefined
          ? { open: (ctx: FormContext<SpawnState>) => openSessions(ctx, 0, "open") }
          : { locked: sessionLock }),
      },
      {
        button: "⏳ Lifetime",
        line: `⏳ <b>Lifetime</b>: ${lifetime.value === "persistent" ? "♾️ persistent: back after every restart, until you end it" : "⏳ transient: not brought back when the runner restarts"}${values.lifetime === undefined ? " (the runner's default)" : ""}`,
        open: { id: "lifetime" },
      },
      {
        button: "🎭 Roles",
        line: `🎭 <b>Roles</b>: ${
          values.roles === undefined && options === undefined
            ? "the runner's"
            : `${roles.length === 0 ? "none" : roles.map(code).join(", ")}${values.roles === undefined ? " (the runner's)" : ""}`
        }`,
        open: { id: "roles", page: 0 },
      },
      {
        button: "💬 Message",
        line: `💬 <b>First message</b>: ${message === undefined ? "none: it starts idle" : `“${esc(message.length > 80 ? `${message.slice(0, 80)}…` : message)}”`}`,
        open: { id: "message" },
      },
      {
        button: "🏷 Name",
        line: `🏷 <b>Name</b>: ${values.name === undefined ? "— <i>required</i>" : code(values.name)}`,
        open: { id: "name" },
      },
      {
        button: "🧠 Model",
        line: `🧠 <b>Model</b>: ${values.model !== undefined ? code(values.model) : `${ownModel === undefined ? "its default" : code(ownModel)} (the runner's)`}`,
        ...(protocol >= SPAWN_EXTENDED_PROTOCOL
          ? { open: { id: "model" } }
          : { locked: "This runner is older: it runs its own model only." }),
      },
    ];
  };

  /** The spec the form makes, or what is missing. */
  const specOf = (
    state: SpawnState,
  ): { spec: SpawnSpec; link: FormRunnerLink } | { error: string } => {
    const values = state.values;
    const link = linkOf(values.runner);
    if (link === undefined) {
      return { error: "Pick the runner first." };
    }
    if (values.name === undefined) {
      return { error: "Name it first." };
    }
    const problem = nameProblem(state, values.name);
    if (problem !== undefined) {
      return { error: problem };
    }
    const folder: SpawnFolder =
      values.folder.kind === "extension"
        ? {
            kind: "extension",
            extension: values.folder.extension,
            spec: values.folder.resolved.spec,
          }
        : values.folder;
    return {
      link,
      spec: {
        folder,
        name: values.name,
        ...(values.roles !== undefined && { roles: values.roles }),
        ...(values.message !== undefined && { message: values.message }),
        ...(values.lifetime !== undefined && { lifetime: values.lifetime }),
        ...(values.model !== undefined && { model: values.model }),
        ...(values.session !== undefined && { resume: values.session.id }),
      },
    };
  };

  return {
    name: "spawn",
    loading: `${head("Spawn a session")}\n\n<i>Asking the runner…</i>`,
    cancelled: "🧙 Spawn cancelled: nothing was created.",
    title: () => head("Spawn a session"),
    fields,
    extraRows: (state) => {
      const folder = state.values.folder;
      const edit = folder.kind === "extension" ? folder.resolved.edit : undefined;
      return edit === undefined
        ? []
        : [
            [
              {
                text: `✏️ ${edit.label}…`,
                run: (c) => c.ask(typedEdit(edit.ask, edit.placeholder)),
              },
            ],
          ];
    },
    missing: (state) => {
      const made = specOf(state);
      return "error" in made ? made.error : undefined;
    },
    view: (ref: ViewRef, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ctx);
    },
    action: {
      button: "🚀 Spawn",
      run: async (state, progress) => {
        const made = specOf(state);
        if ("error" in made) {
          return { retry: made.error };
        }
        const { spec, link } = made;
        const folder = state.values.folder;
        const kindLabel =
          folder.kind === "extension"
            ? facts(state).options?.kinds.find(
                (kind) => kind.extension === folder.extension && kind.kind === folder.folderKind,
              )?.label
            : undefined;
        const doing =
          kindLabel === undefined
            ? "starting it…"
            : `preparing the ${esc(kindLabel.toLowerCase())}…`;
        await progress(`🚀 Spawning <b>${esc(spec.name ?? "")}</b> on ${esc(link.name)}: ${doing}`);
        const result = await deps.spawn(linkKey(link), spec);
        if (result.ok) {
          const started = result.spawn;
          return {
            done: `✅ Spawned <b>${esc(started.name)}</b> (${started.lifetime}) in ${code(short(started.folder))}${started.label === undefined ? "" : ` (${esc(started.label)})`}, run by ${esc(started.runner)}'s runner. It answers in its own topic.`,
          };
        }
        if (result.gone === true) {
          return { done: `Not spawned: ${esc(result.reason)}.` };
        }
        // A refusal the form can fix comes back as the form, with the runner's reason.
        return { retry: `Not spawned: ${result.reason}.` };
      },
    },
    init: async (input) => {
      const { runners: all, here, refusal } = deps.runners(input.here);
      if (all.length === 0) {
        return { refuse: "🧙 No runner is attached: only a runner (teleclaude) spawns sessions." };
      }
      const state: SpawnState = {
        values: { folder: { kind: "root" } },
        facts: new Map(),
        rounds: 0,
      };
      const prefill = input.prefill;
      const notes = [...(prefill?.notes ?? [])];
      const only = all.length === 1 && input.here === undefined ? all[0] : undefined;
      const chosen = here ?? (only === undefined ? undefined : linkKey(only));
      if (chosen === undefined) {
        notes.unshift(
          refusal !== undefined
            ? `Not this topic's runner: ${refusal}. Pick the runner.`
            : "More than one runner is attached: pick the one that starts it.",
        );
      }
      if (prefill?.folder !== undefined && prefill.folder.kind !== "extension") {
        state.values.folder = prefill.folder;
        state.values.folderGiven = true;
      }
      if (prefill?.message !== undefined) {
        state.values.message = prefill.message;
      }
      if (prefill?.name !== undefined) {
        state.values.name = prefill.name;
        state.values.nameTyped = true;
      }
      if (chosen !== undefined) {
        state.values.runner = chosen;
        if (prefill?.name !== undefined) {
          const problem = nameProblem(state, prefill.name);
          if (problem !== undefined) {
            notes.push(problem);
            delete state.values.name;
            delete state.values.nameTyped;
          }
        }
        await applyRunner(state, { keepFolder: state.values.folderGiven === true });
      }
      const clear =
        prefill?.name !== undefined && state.values.name !== undefined && notes.length === 0;
      return {
        state,
        ...(notes.length > 0 && { note: notes.join("\n") }),
        ...(clear && { view: { id: "quick" } }),
      };
    },
  };
}

/**
 * What `/spawn <name> [folder]` gives the form (docs/design/runner-extensions.md#spawn-with-arguments):
 * the name, the folder and the first message (the lines after the first), with
 * a note on each that needs the owner. Bare `/spawn` gives nothing.
 */
export function parseSpawnPrefill(args: string): SpawnPrefill | undefined {
  const newline = args.indexOf("\n");
  const first = (newline === -1 ? args : args.slice(0, newline)).trim();
  const message = newline === -1 ? "" : args.slice(newline + 1).trim();
  const words = first.split(/\s+/).filter((word) => word !== "");
  if (words.length === 0 && message === "") {
    return undefined;
  }
  const notes: string[] = [];
  const prefill: SpawnPrefill = { notes };
  const [name, where, ...rest] = words;
  if (name === undefined) {
    notes.push("Name it: the first line names the session.");
  } else if (!SPAWN_NAME.test(name)) {
    notes.push(
      `${name.slice(0, 60)} isn't a name: lowercase letters, digits and dashes, up to 40.`,
    );
  } else {
    prefill.name = name;
  }
  if (rest.length > 0) {
    notes.push(
      "The first line takes a name and a folder; pick the folder (a path with spaces: ✍️ A path).",
    );
  } else if (where === ".") {
    prefill.folder = { kind: "same" };
  } else if (where !== undefined) {
    if (plainAbsolute(where)) {
      prefill.folder = { kind: "path", path: where };
    } else {
      notes.push(
        `${where.slice(0, 60)} isn't a folder the runner takes: . for its own, an absolute path, or nothing for a new one.`,
      );
    }
  }
  if (message.length > MAX_SPAWN_MESSAGE) {
    notes.push(
      `The first message is ${message.length} characters; it takes up to ${MAX_SPAWN_MESSAGE}. Write a shorter one.`,
    );
  } else if (message !== "") {
    prefill.message = message;
  }
  return prefill;
}
