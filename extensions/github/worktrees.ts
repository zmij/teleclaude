/**
 * The GitHub extension's folder provider (docs/design/wrapper-extensions.md#the-github-extensions-provider):
 * the "worktree" kind, in the wrapper, as the wrapper's user. Its options:
 * ongoing work (detached at origin's default branch), an issue (a new branch
 * from the `branch` template), a pull request (its head branch, fetched), a
 * new branch, and an existing worktree. It also judges root folders the
 * wrapper made when they are Git work trees of their own (`claims`), so the
 * wrapper's core keeps no Git.
 *
 * Step 1 of the design: no head yet, so issues and pull requests are taken by
 * number only (no lists), and an issue's branch has no slug (`feat/292`): its
 * title comes from the head in step 2.
 *
 * Every spec, pick and typed value is untrusted (it came through Telegram or a
 * session's tool): checked here, where it is used.
 */
import { mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { plainAbsolute, slugOf } from "../../src/shared/spawn.js";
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
  WrapperFacts,
} from "../../src/wrapper-sdk/index.js";
import {
  checkBranch,
  type GitRunner,
  issueBranch,
  itemNumber,
  parseWorktrees,
  repoOfRemote,
  type WorktreeEntry,
} from "./git.js";

/** The wrapper part's section of the wrapper config (`extensions.github`). */
export interface GithubWrapperConfig {
  /** `owner/name`; else from the origin remote. */
  repo?: string;
  /** The repository worktrees come from; else the wrapper's folder. */
  checkout?: string;
  /** The template of an issue's branch. */
  branch: string;
  /** Whose head it talks to (step 2); else the wrapper's own bot. */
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

/** What state() and remove() got back, checked again: it came from the wrapper's state file. */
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

export interface GithubWorktreesDeps {
  config: GithubWrapperConfig;
  wrapper: WrapperFacts;
  busy: () => BusyEntry[];
  git: GitRunner;
  log: ExtensionLog;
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
    return this.#deps.config.checkout ?? this.#deps.wrapper.folder;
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

  /** Who runs a session in a folder: "name" or "name (wrapper)"; undefined when no one. */
  async #busyIn(dir: string): Promise<string | undefined> {
    const folder = await resolved(dir);
    const entry = this.#deps.busy().find((busy) => busy.folder === folder);
    return entry === undefined
      ? undefined
      : entry.wrapper === undefined
        ? entry.name
        : `${entry.name} (${entry.wrapper})`;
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
          about: "a new branch for an issue",
          takes: "text",
          typed: { ask: "Type the issue's number", placeholder: "292" },
        },
        {
          id: "pr",
          label: "Pull request",
          about: "the pull request's branch",
          takes: "text",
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
        },
      ],
    };
  }

  async list(option: string, page: { offset: number; limit: number }): Promise<ChoicePage> {
    const offset = Number.isSafeInteger(page.offset) && page.offset > 0 ? page.offset : 0;
    const limit = Number.isSafeInteger(page.limit) ? Math.min(Math.max(page.limit, 1), 20) : 8;
    if (option === "issue" || option === "pr") {
      // Step 2 brings the lists from the extension's head.
      return { items: [], more: false, total: 0, note: "No list here yet: type the number" };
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

  async resolve(
    option: string,
    input: { id?: string; text?: string },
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
          const branch = await checkBranch(
            this.#deps.git,
            this.#checkout,
            issueBranch(this.#deps.config.branch, { type: "feat", number }),
          );
          const there = await this.#branchWorktree(branch);
          return {
            spec: { option: "issue", number, branch },
            summary:
              there === undefined
                ? `a new worktree for issue #${number}, on ${branch}`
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
        const branch =
          wanted.branch ??
          issueBranch(this.#deps.config.branch, { type: "feat", number: wanted.number });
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
