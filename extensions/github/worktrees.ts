/**
 * The GitHub extension's folder provider (docs/design/runner-extensions.md#the-github-extensions-provider):
 * the "worktree" kind, in the runner, as the runner's user. Its options:
 * ongoing work (detached at origin's default branch), an issue (a new branch
 * from the `branch` template), a pull request (its head branch, fetched), a
 * new branch, and an existing worktree. It also judges root folders the
 * runner made when they are Git work trees of their own (`claims`), so the
 * runner's core keeps no Git.
 *
 * The lists of issues and pull requests, and an issue's type and slug, come
 * from the extension's switchboard part (`open-items`, `issue-branch`) over the
 * channel; without it (off on the bot, an older switchboard, GitHub down)
 * issues and pull requests are taken by number, and an issue's branch has no
 * slug (`feat/292`).
 *
 * Every spec, pick and typed value is untrusted (it came through Telegram or a
 * session's tool): checked here, where it is used.
 */
import { mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import type {
  BusyEntry,
  ChoiceItem,
  ChoicePage,
  ExtensionLog,
  FolderOffer,
  FolderProvider,
  FolderState,
  PreparedFolder,
  Resolved,
  RunnerFacts,
} from "../../src/runner-sdk/index.js";
import { ChannelError } from "../../src/runner-sdk/index.js";
import { plainAbsolute, slugOf } from "../../src/shared/spawn.js";
import {
  checkBranch,
  type GitRunner,
  issueBranch,
  itemNumber,
  parseWorktrees,
  repoOfRemote,
  type WorktreeEntry,
} from "./git.js";

/** The runner part's section of the runner config (`extensions.github`). */
export interface GithubRunnerConfig {
  /** `owner/name`; else from the origin remote. */
  repo?: string;
  /** The repository worktrees come from; else the runner's folder. */
  checkout?: string;
  /** The template of an issue's branch. */
  branch: string;
  /** Whose switchboard part it talks to; else the runner's own bot. */
  bot?: string;
}

export const DEFAULT_BRANCH_TEMPLATE = "{type}/{number}-{slug}";

/** What a spawn asks the provider for. */
export type WorktreeSpec =
  | { option: "ongoing" }
  | { option: "branch"; branch: string }
  | { option: "issue"; number: number; branch?: string }
  | { option: "pr"; number: number }
  | { option: "existing"; path: string };

/** What cleanup gets back: a worktree it prepared, or a root folder it claimed. */
export type WorktreeKept =
  | {
      kind: "worktree";
      checkout: string;
      path: string;
      branch?: string;
      /** Whether it made the branch: only those are deleted (when merged). */
      createdBranch?: boolean;
    }
  | { kind: "root"; path: string };

const OPTIONS = ["ongoing", "issue", "pr", "branch", "existing"] as const;

function record(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

/** A worktree spec off a request; throws with why it is not one. */
export function parseWorktreeSpec(value: unknown): WorktreeSpec {
  const spec = record(value, "the worktree spec");
  const option = spec.option;
  switch (option) {
    case "ongoing":
      return { option };
    case "branch": {
      if (typeof spec.branch !== "string" || spec.branch === "") {
        throw new Error("a new branch needs its name (branch)");
      }
      return { option, branch: spec.branch };
    }
    case "issue":
    case "pr": {
      const number = itemNumber(spec.number);
      if (number === undefined) {
        throw new Error(`${option === "issue" ? "an issue" : "a pull request"} needs its number`);
      }
      if (option === "pr") {
        return { option, number };
      }
      if (spec.branch !== undefined && (typeof spec.branch !== "string" || spec.branch === "")) {
        throw new Error("branch must be a branch name");
      }
      return {
        option,
        number,
        ...(typeof spec.branch === "string" && { branch: spec.branch }),
      };
    }
    case "existing": {
      if (typeof spec.path !== "string" || !plainAbsolute(spec.path)) {
        throw new Error("an existing worktree needs its absolute path (no ..)");
      }
      return { option, path: spec.path };
    }
    default:
      throw new Error(`option must be one of ${OPTIONS.join(", ")}`);
  }
}

/** What state() and remove() got back, checked again: it came from the runner's state file. */
export function parseKept(value: unknown): WorktreeKept {
  const kept = record(value, "kept");
  if (typeof kept.path !== "string" || !plainAbsolute(kept.path)) {
    throw new Error("kept.path must be an absolute path");
  }
  if (kept.kind === "root") {
    return { kind: "root", path: kept.path };
  }
  if (
    kept.kind !== "worktree" ||
    typeof kept.checkout !== "string" ||
    !plainAbsolute(kept.checkout)
  ) {
    throw new Error("kept must be a worktree or a root folder");
  }
  return {
    kind: "worktree",
    checkout: kept.checkout,
    path: kept.path,
    ...(typeof kept.branch === "string" && kept.branch !== "" && { branch: kept.branch }),
    ...(kept.createdBranch === true && { createdBranch: true }),
  };
}

/** The extension's switchboard part, as this part calls it (none: it is out of reach). */
export interface GithubHead {
  call: (method: string, input: unknown, options?: { timeoutMs?: number }) => Promise<unknown>;
}

export interface GithubWorktreesDeps {
  config: GithubRunnerConfig;
  runner: RunnerFacts;
  busy: () => BusyEntry[];
  git: GitRunner;
  log: ExtensionLog;
  head?: GithubHead;
}

/** A page of open issues or pull requests from the switchboard part, checked: it is untrusted. */
interface HeadItems {
  items: { number: number; title: string; branch?: string; author?: string; draft?: boolean }[];
  total: number;
  asOf?: string;
  note?: string;
}

function headItems(value: unknown, limit: number): HeadItems {
  const page = record(value, "the open items");
  if (!Array.isArray(page.items) || page.items.length > limit) {
    throw new Error("the open items are not a page");
  }
  const total = page.total;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) {
    throw new Error("the open items have no total");
  }
  const items = page.items.map((value) => {
    const item = record(value, "an open item");
    const number = itemNumber(item.number);
    if (number === undefined || typeof item.title !== "string") {
      throw new Error("an open item has no number or title");
    }
    return {
      number,
      title: item.title.slice(0, 200),
      ...(typeof item.branch === "string" && item.branch.length <= 255 && { branch: item.branch }),
      ...(typeof item.author === "string" && { author: item.author.slice(0, 64) }),
      ...(item.draft === true && { draft: true }),
    };
  });
  return {
    items,
    total,
    ...(typeof page.asOf === "string" &&
      Number.isFinite(Date.parse(page.asOf)) && { asOf: page.asOf }),
    ...(typeof page.note === "string" && { note: page.note.slice(0, 200) }),
  };
}

/** What `issue-branch` answered, checked: a type and maybe a slug. */
function headBranch(value: unknown): { type: string; slug?: string; title?: string } {
  const answer = record(value, "the issue's branch");
  if (typeof answer.type !== "string" || !/^[a-z]{1,16}$/.test(answer.type)) {
    throw new Error("the issue's branch has no type");
  }
  const slug =
    typeof answer.slug === "string" &&
    answer.slug.length <= 30 &&
    /^[a-z0-9]+(-[a-z0-9]+){0,4}$/.test(answer.slug)
      ? answer.slug
      : undefined;
  return {
    type: answer.type,
    ...(slug !== undefined && { slug }),
    ...(typeof answer.title === "string" && { title: answer.title.slice(0, 200) }),
  };
}

/** Why a list is not there, in the owner's words. */
function listNote(error: unknown): string {
  if (
    error instanceof ChannelError &&
    (error.code === "no-head" || error.code === "unknown-method")
  ) {
    return "The bot's GitHub extension does not list these here: type the number";
  }
  return `No list now (${(error as Error).message.slice(0, 120)}): type the number`;
}

/** A folder through symbolic links; the path as it is when it can't be. */
async function resolved(dir: string): Promise<string> {
  try {
    return await realpath(dir);
  } catch {
    return path.resolve(dir);
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/** Git's answer, or undefined when it failed. */
async function quietly(promise: Promise<string>): Promise<string | undefined> {
  try {
    return await promise;
  } catch {
    return undefined;
  }
}

export class GithubWorktrees implements FolderProvider {
  readonly kind = "worktree";
  readonly #deps: GithubWorktreesDeps;

  constructor(deps: GithubWorktreesDeps) {
    this.#deps = deps;
  }

  /** The checkout worktrees come from. */
  get #checkout(): string {
    return this.#deps.config.checkout ?? this.#deps.runner.folder;
  }

  #git(args: readonly string[], dir = this.#checkout): Promise<string> {
    return this.#deps.git(dir, args);
  }

  /** The checkout's top folder, when it is a Git work tree. */
  async #top(): Promise<string | undefined> {
    const top = (await quietly(this.#git(["rev-parse", "--show-toplevel"])))?.trim();
    return top === undefined || top === "" ? undefined : top;
  }

  async #repo(): Promise<string | undefined> {
    if (this.#deps.config.repo !== undefined) {
      return this.#deps.config.repo;
    }
    const url = await quietly(this.#git(["config", "--get", "remote.origin.url"]));
    return url === undefined ? undefined : repoOfRemote(url);
  }

  /** origin's default branch, as the checkout knows it. */
  async #defaultBranch(): Promise<string> {
    const head = (
      await quietly(this.#git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]))
    )?.trim();
    if (head?.startsWith("origin/") === true && head.length > "origin/".length) {
      return head.slice("origin/".length);
    }
    for (const candidate of ["main", "master"]) {
      if (await this.#hasRef(`refs/remotes/origin/${candidate}`)) {
        return candidate;
      }
    }
    throw new Error(
      "can't tell origin's default branch here: run git remote set-head origin --auto in the checkout",
    );
  }

  async #hasRef(ref: string): Promise<boolean> {
    return (
      (await quietly(this.#git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]))) !==
      undefined
    );
  }

  async #worktrees(): Promise<WorktreeEntry[]> {
    return parseWorktrees(await this.#git(["worktree", "list", "--porcelain"]));
  }

  /** Who runs a session in a folder: "name" or "name (runner)"; undefined when no one. */
  async #busyIn(dir: string): Promise<string | undefined> {
    const folder = await resolved(dir);
    const entry = this.#deps.busy().find((busy) => busy.folder === folder);
    return entry === undefined
      ? undefined
      : entry.runner === undefined
        ? entry.name
        : `${entry.name} (${entry.runner})`;
  }

  /** The linked worktrees: every one but the main checkout and bare ones. */
  async #linked(): Promise<WorktreeEntry[]> {
    const [, ...linked] = await this.#worktrees();
    return linked.filter((entry) => !entry.bare);
  }

  /** Why a worktree can't be picked, or undefined. */
  async #unavailable(entry: WorktreeEntry): Promise<string | undefined> {
    if (entry.prunable || !(await exists(entry.path))) {
      return "its folder is gone";
    }
    const who = await this.#busyIn(entry.path);
    return who === undefined ? undefined : `in use by ${who}`;
  }

  async offer(): Promise<FolderOffer | undefined> {
    const repo = await this.#repo();
    if (repo === undefined || (await this.#top()) === undefined) {
      return undefined;
    }
    return {
      label: "Worktree",
      about: `of ${repo}, for ongoing work, an issue, a PR or a branch`,
      // A repository's runner spawns into a worktree unless the owner picks otherwise.
      default: true,
      scope: `github:${repo}`,
      options: [
        {
          id: "ongoing",
          label: "Ongoing work",
          about: "detached at origin's default branch",
          takes: "none",
        },
        {
          id: "issue",
          label: "Issue",
          about: "a new branch for an open issue",
          takes: "list",
          typed: { ask: "Type the issue's number", placeholder: "292" },
        },
        {
          id: "pr",
          label: "Pull request",
          about: "the pull request's branch",
          takes: "list",
          typed: { ask: "Type the pull request's number", placeholder: "301" },
        },
        {
          id: "branch",
          label: "New branch",
          about: "from origin's default branch",
          takes: "text",
          typed: { ask: "Type the branch's name", placeholder: "feat/my-change" },
        },
        {
          id: "existing",
          label: "Existing worktree",
          about: "one of the checkout's worktrees",
          takes: "list",
          typed: { ask: "Type the worktree's path", placeholder: "/path/to/worktree" },
          across: true,
        },
      ],
    };
  }

  async list(option: string, page: { offset: number; limit: number }): Promise<ChoicePage> {
    const offset = Number.isSafeInteger(page.offset) && page.offset > 0 ? page.offset : 0;
    const limit = Number.isSafeInteger(page.limit) ? Math.min(Math.max(page.limit, 1), 20) : 8;
    if (option === "issue" || option === "pr") {
      return this.#openItems(option, offset, limit);
    }
    if (option !== "existing") {
      return { items: [], more: false, total: 0 };
    }
    const linked = await this.#linked();
    const items: ChoiceItem[] = [];
    for (const entry of linked.slice(offset, offset + limit)) {
      const unavailable = await this.#unavailable(entry);
      items.push({
        id: entry.path,
        label: path.basename(entry.path).slice(0, 64),
        detail: (entry.branch ?? "detached").slice(0, 200),
        path: await resolved(entry.path),
        ...(unavailable !== undefined && { unavailable }),
      });
    }
    return { items, more: offset + limit < linked.length, total: linked.length };
  }

  /** A page of the repository's open issues or pull requests, from the switchboard part. */
  async #openItems(kind: "issue" | "pr", offset: number, limit: number): Promise<ChoicePage> {
    const repo = await this.#repo();
    const head = this.#deps.head;
    if (repo === undefined || head === undefined) {
      return {
        items: [],
        more: false,
        total: 0,
        note: "No list from this runner's bot: type the number",
      };
    }
    let page: HeadItems;
    try {
      page = headItems(await head.call("open-items", { repo, kind, offset, limit }), limit);
    } catch (error) {
      return { items: [], more: false, total: 0, note: listNote(error) };
    }
    // What only the runner knows: a pull request's branch checked out here, and in use.
    const entries: WorktreeEntry[] =
      kind === "pr" ? ((await this.#worktrees().catch(() => undefined)) ?? []) : [];
    const items: ChoiceItem[] = [];
    for (const item of page.items) {
      const there =
        item.branch === undefined
          ? undefined
          : entries.find((entry) => entry.branch === item.branch);
      const who = there === undefined ? undefined : await this.#busyIn(there.path);
      const detail = [
        item.draft === true ? "draft" : undefined,
        item.author === undefined ? undefined : `by ${item.author}`,
        there === undefined ? undefined : `worktree here: ${path.basename(there.path)}`,
      ]
        .filter((part) => part !== undefined)
        .join(", ");
      items.push({
        id: String(item.number),
        label: `#${item.number} ${item.title}`.slice(0, 64),
        ...(detail !== "" && { detail: detail.slice(0, 200) }),
        ...(who !== undefined && { unavailable: `in use by ${who}` }),
      });
    }
    return {
      items,
      more: offset + items.length < page.total,
      total: page.total,
      ...(page.asOf !== undefined && { asOf: page.asOf }),
      ...(page.note !== undefined && { note: page.note }),
    };
  }

  /**
   * An issue's branch from the template: the type and slug from the
   * switchboard part (`issue-branch`), else `feat` and no slug.
   */
  async #issueBranch(number: number): Promise<{ branch: string; title?: string }> {
    const repo = await this.#repo();
    let made: { type: string; slug?: string; title?: string } = { type: "feat" };
    if (repo !== undefined && this.#deps.head !== undefined) {
      try {
        made = headBranch(
          await this.#deps.head.call("issue-branch", { repo, number }, { timeoutMs: 15_000 }),
        );
      } catch (error) {
        this.#deps.log.debug(
          "worktree.issue-branch",
          "the issue's branch is made without its slug",
          {
            number,
            error: (error as Error).message.slice(0, 160),
          },
        );
      }
    }
    const branch = issueBranch(this.#deps.config.branch, {
      type: made.type,
      number,
      ...(made.slug !== undefined && { slug: made.slug }),
    });
    return { branch, ...(made.title !== undefined && { title: made.title }) };
  }

  async resolve(
    option: string,
    input: { id?: string; text?: string; edit?: string },
  ): Promise<Resolved | { error: string }> {
    const value = (input.id ?? input.text ?? "").trim();
    try {
      const repo = (await this.#repo()) ?? "the repository";
      switch (option) {
        case "ongoing": {
          const base = await this.#defaultBranch();
          return {
            spec: { option: "ongoing" },
            summary: `a new worktree of ${repo}, detached at origin/${base}`,
          };
        }
        case "branch": {
          const branch = await checkBranch(this.#deps.git, this.#checkout, value);
          const there = await this.#branchWorktree(branch);
          return {
            spec: { option: "branch", branch },
            summary:
              there === undefined
                ? `a new worktree on a new branch ${branch}`
                : `the worktree ${there.path}, where ${branch} is checked out`,
            ...(suggest(branch.replaceAll("/", " ")) ?? {}),
          };
        }
        case "issue": {
          const number = itemNumber(value);
          if (number === undefined) {
            return { error: "type the issue's number" };
          }
          const made =
            input.edit === undefined || input.edit.trim() === ""
              ? await this.#issueBranch(number)
              : { branch: input.edit.trim() };
          const branch = await checkBranch(this.#deps.git, this.#checkout, made.branch);
          const there = await this.#branchWorktree(branch);
          const about = "title" in made && made.title !== undefined ? ` (${made.title})` : "";
          return {
            spec: { option: "issue", number, branch },
            summary:
              there === undefined
                ? `a new worktree for issue #${number}${about}, on ${branch}`
                : `the worktree ${there.path}, where ${branch} for issue #${number} is checked out`,
            suggestName: `issue-${number}`,
            edit: {
              label: "Branch",
              value: branch,
              ask: "Type the branch for the issue",
              placeholder: branch,
            },
          };
        }
        case "pr": {
          const number = itemNumber(value);
          if (number === undefined) {
            return { error: "type the pull request's number" };
          }
          return {
            spec: { option: "pr", number },
            summary: `the branch of pull request #${number}, fetched, in a worktree`,
            suggestName: `pr-${number}`,
          };
        }
        case "existing": {
          const entry = await this.#existing(value);
          return {
            spec: { option: "existing", path: entry.path },
            summary: `the worktree ${entry.path}${entry.branch === undefined ? "" : `, on ${entry.branch}`}`,
            ...(suggest(path.basename(entry.path)) ?? {}),
          };
        }
        default:
          return { error: `no option ${option.slice(0, 40)} here` };
      }
    } catch (error) {
      return { error: (error as Error).message };
    }
  }

  /** The linked worktree at a path, free to take a spawn; throws with why not. */
  async #existing(dir: string): Promise<WorktreeEntry> {
    if (!plainAbsolute(dir)) {
      throw new Error("name the worktree by its absolute path");
    }
    const wanted = await resolved(dir);
    let entry: WorktreeEntry | undefined;
    for (const linked of await this.#linked()) {
      if ((await resolved(linked.path)) === wanted) {
        entry = linked;
        break;
      }
    }
    if (entry === undefined) {
      throw new Error(`${dir} is not one of the checkout's worktrees`);
    }
    const unavailable = await this.#unavailable(entry);
    if (unavailable !== undefined) {
      throw new Error(`${entry.path}: ${unavailable}`);
    }
    return entry;
  }

  /** The worktree a branch is checked out in, if any. */
  async #branchWorktree(branch: string): Promise<WorktreeEntry | undefined> {
    return (await this.#worktrees()).find((entry) => entry.branch === branch);
  }

  async prepare(spec: unknown, spawn: { name: string; root: string }): Promise<PreparedFolder> {
    const wanted = parseWorktreeSpec(spec);
    const top = await this.#top();
    if (top === undefined) {
      throw new Error(`${this.#checkout} is not a Git checkout`);
    }
    if (wanted.option === "existing") {
      const entry = await this.#existing(wanted.path);
      return {
        path: entry.path,
        created: false,
        label: `worktree on ${entry.branch ?? "a detached HEAD"}`,
        kept: {
          kind: "worktree",
          checkout: top,
          path: entry.path,
          ...(entry.branch !== undefined && { branch: entry.branch }),
        } satisfies WorktreeKept,
      };
    }
    if (!plainAbsolute(spawn.root)) {
      throw new Error("the spawn root must be an absolute path");
    }
    const dir = path.join(spawn.root, spawn.name);
    if (await exists(dir)) {
      throw new Error(`${dir} is there already; pick another name`);
    }
    const base = await this.#defaultBranch();
    switch (wanted.option) {
      case "ongoing": {
        await this.#git(["fetch", "--quiet", "origin", "--", base]);
        await this.#add(top, dir, ["--detach", "--", dir, `origin/${base}`]);
        return {
          path: dir,
          created: true,
          label: `worktree detached at origin/${base}`,
          kept: { kind: "worktree", checkout: top, path: dir } satisfies WorktreeKept,
        };
      }
      case "branch":
        return this.#onBranch(
          top,
          dir,
          await checkBranch(this.#deps.git, top, wanted.branch),
          base,
        );
      case "issue": {
        const branch = wanted.branch ?? (await this.#issueBranch(wanted.number)).branch;
        return this.#onBranch(top, dir, await checkBranch(this.#deps.git, top, branch), base);
      }
      case "pr":
        return this.#pullRequest(top, dir, wanted.number, base);
    }
  }

  /**
   * A worktree on a branch: the one it is checked out in already (unless a
   * session runs there), else a new one on the local branch, on origin's
   * branch of that name, or on a new branch from origin's default branch.
   */
  async #onBranch(top: string, dir: string, branch: string, base: string): Promise<PreparedFolder> {
    const there = await this.#branchWorktree(branch);
    if (there !== undefined) {
      const who = await this.#busyIn(there.path);
      if (who !== undefined) {
        throw new Error(`${branch} is checked out in ${there.path}, in use by ${who}`);
      }
      return {
        path: there.path,
        created: false,
        label: `worktree on ${branch} (there already)`,
        kept: { kind: "worktree", checkout: top, path: there.path, branch } satisfies WorktreeKept,
      };
    }
    await this.#git(["fetch", "--quiet", "origin"]);
    let createdBranch = false;
    if (await this.#hasRef(`refs/heads/${branch}`)) {
      await this.#add(top, dir, ["--", dir, branch]);
    } else if (await this.#hasRef(`refs/remotes/origin/${branch}`)) {
      createdBranch = true;
      await this.#add(top, dir, ["--track", "-b", branch, "--", dir, `origin/${branch}`], branch);
    } else {
      createdBranch = true;
      await this.#add(top, dir, ["--no-track", "-b", branch, "--", dir, `origin/${base}`], branch);
    }
    return {
      path: dir,
      created: true,
      label: `worktree on ${branch}`,
      kept: {
        kind: "worktree",
        checkout: top,
        path: dir,
        branch,
        ...(createdBranch && { createdBranch }),
      } satisfies WorktreeKept,
    };
  }

  /**
   * A pull request's branch, without GitHub's API: when one of origin's
   * branches (not the default) is at the pull request's head, that branch;
   * else (a fork) a local `pr/<n>` from the fetched head, tracking nothing.
   */
  async #pullRequest(
    top: string,
    dir: string,
    number: number,
    base: string,
  ): Promise<PreparedFolder> {
    const pull = `refs/pull/${number}/head`;
    const refs = new Map<string, string>();
    for (const line of (await this.#git(["ls-remote", "--", "origin", pull, "refs/heads/*"])).split(
      "\n",
    )) {
      const [sha, ref] = line.split("\t");
      if (sha !== undefined && ref !== undefined && sha !== "") {
        refs.set(ref, sha);
      }
    }
    const head = refs.get(pull);
    if (head === undefined) {
      throw new Error(`origin has no pull request #${number}`);
    }
    const same = [...refs]
      .filter(
        ([ref, sha]) =>
          ref.startsWith("refs/heads/") && sha === head && ref !== `refs/heads/${base}`,
      )
      .map(([ref]) => ref.slice("refs/heads/".length));
    const [only] = same;
    if (same.length === 1 && only !== undefined) {
      return this.#onBranch(top, dir, await checkBranch(this.#deps.git, top, only), base);
    }
    const branch = `pr/${number}`;
    const there = await this.#branchWorktree(branch);
    if (there !== undefined || (await this.#hasRef(`refs/heads/${branch}`))) {
      return this.#onBranch(top, dir, branch, base);
    }
    await this.#git(["fetch", "--quiet", "origin", "--", pull]);
    await this.#add(top, dir, ["--no-track", "-b", branch, "--", dir, "FETCH_HEAD"], branch);
    return {
      path: dir,
      created: true,
      label: `worktree on ${branch} (pull request #${number})`,
      kept: {
        kind: "worktree",
        checkout: top,
        path: dir,
        branch,
        createdBranch: true,
      } satisfies WorktreeKept,
    };
  }

  /**
   * `git worktree add`; when it fails half-way, what it made goes (the folder,
   * and a branch it made when nothing is on it), and the error is passed on.
   */
  async #add(top: string, dir: string, args: readonly string[], newBranch?: string): Promise<void> {
    await mkdir(path.dirname(dir), { recursive: true });
    try {
      await this.#git(["worktree", "add", "--quiet", ...args], top);
    } catch (error) {
      if (await exists(dir)) {
        await quietly(this.#git(["worktree", "remove", "--force", "--", dir], top));
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
      if (newBranch !== undefined) {
        await quietly(this.#git(["branch", "-d", "--", newBranch], top));
      }
      throw error;
    }
  }

  async state(kept: unknown): Promise<FolderState> {
    const folder = parseKept(kept);
    let entries: string[];
    try {
      entries = await readdir(folder.path);
    } catch {
      return "missing";
    }
    if (entries.length === 0) {
      return "empty";
    }
    const git = (args: readonly string[]) => quietly(this.#deps.git(folder.path, args));
    // Only a work tree of its own counts: a folder inside another repository is bare here.
    const top = (await git(["rev-parse", "--show-toplevel"]))?.trim();
    if (top === undefined || (await resolved(top)) !== (await resolved(folder.path))) {
      return "bare";
    }
    const status = await git(["status", "--porcelain"]);
    if (folder.kind === "root") {
      const unpushed = await git(["log", "--branches", "--not", "--remotes", "--oneline"]);
      const stashed = await git(["stash", "list"]);
      if (status === undefined || unpushed === undefined || stashed === undefined) {
        return "dirty";
      }
      return status.trim() === "" && unpushed.trim() === "" && stashed.trim() === ""
        ? "clean"
        : "dirty";
    }
    // A worktree shares its repository's stashes: only those made on its branch count.
    const unpushed = await git(["rev-list", "--count", "HEAD", "--not", "--remotes"]);
    const stashes = await git(["stash", "list", "--format=%gs"]);
    if (status === undefined || unpushed === undefined || stashes === undefined) {
      return "dirty";
    }
    const on = folder.branch ?? "(no branch)";
    const stashed = stashes
      .split("\n")
      .some((line) => line.startsWith(`WIP on ${on}:`) || line.startsWith(`On ${on}:`));
    return status.trim() === "" && unpushed.trim() === "0" && !stashed ? "clean" : "dirty";
  }

  async remove(kept: unknown): Promise<void> {
    const folder = parseKept(kept);
    if (folder.kind === "root") {
      await rm(folder.path, { recursive: true, force: true });
      return;
    }
    // Never --force: Git refuses a worktree with changes, and that is kept.
    await this.#deps.git(folder.checkout, ["worktree", "remove", "--", folder.path]);
    if (folder.createdBranch === true && folder.branch !== undefined) {
      try {
        // -d, not -D: only a merged branch goes.
        await this.#deps.git(folder.checkout, ["branch", "-d", "--", folder.branch]);
      } catch (error) {
        this.#deps.log.info("worktree.branch-kept", "a spawn's branch stays: it is not merged", {
          branch: folder.branch,
          error: (error as Error).message,
        });
      }
    }
  }

  async claims(folder: string): Promise<unknown | undefined> {
    const top = (await quietly(this.#deps.git(folder, ["rev-parse", "--show-toplevel"])))?.trim();
    if (top === undefined || top === "" || (await resolved(top)) !== (await resolved(folder))) {
      return undefined;
    }
    return { kind: "root", path: folder } satisfies WorktreeKept;
  }
}

/** A name suggested from a text, when it makes one. */
function suggest(text: string): { suggestName: string } | undefined {
  const name = slugOf(text);
  return name === undefined ? undefined : { suggestName: name };
}
