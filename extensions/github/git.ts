/**
 * Git for the GitHub extension's wrapper part (wrapper.ts): every call through
 * `execFile` with an argument list (never a shell, never a string built from
 * input), values after `--` where Git takes it, no terminal prompts, and a
 * timeout. Git's error text is scrubbed of credentials before it goes anywhere.
 * Pure helpers only: the wrapper part imports nothing of the head's.
 */
import { execFile } from "node:child_process";

/** Runs git in a folder; its standard output, or a {@link GitError}. */
export type GitRunner = (dir: string, args: readonly string[]) => Promise<string>;

export class GitError extends Error {}

/** A fetch may take a while; everything else is local. */
const GIT_TIMEOUT_MS = 90_000;

/** URLs with credentials, and GitHub's token shapes, out of a text. */
export function scrubCredentials(text: string): string {
  return text
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1***@")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,})\b/g, "***");
}

/** The runner on this machine: `git -C <dir> ...`, with GIT_TERMINAL_PROMPT=0. */
export const runGit: GitRunner = (dir, args) =>
  new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-C", dir, ...args],
      {
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "" },
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        const said = String(stderr).trim().split("\n").slice(-3).join("; ");
        reject(
          new GitError(
            scrubCredentials(`git ${args[0] ?? ""} failed: ${said === "" ? error.message : said}`),
          ),
        );
      },
    );
  });

/** A number, as people type issue and pull request numbers. */
export const ITEM_NUMBER = /^[1-9][0-9]{0,8}$/;

/** A number off a pick or a typed value: `292` or `#292`; undefined when it is not one. */
export function itemNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && ITEM_NUMBER.test(String(value)) ? value : undefined;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.trim().replace(/^#/, "");
  return ITEM_NUMBER.test(text) ? Number(text) : undefined;
}

/**
 * Whether a branch name passes the first checks: letters, digits, `.`, `_`,
 * `/` and `-`, up to 100, no `..`, `@{`, leading `-` or `/`, or trailing
 * `.lock`. `git check-ref-format --branch` checks it after this.
 */
export function plainBranch(name: string): boolean {
  return (
    /^[A-Za-z0-9._/-]{1,100}$/.test(name) &&
    !name.includes("..") &&
    !name.includes("@{") &&
    !name.startsWith("-") &&
    !name.startsWith("/") &&
    !name.endsWith(".lock")
  );
}

/** A branch name checked as {@link plainBranch} and by Git; throws with why not. */
export async function checkBranch(git: GitRunner, dir: string, name: string): Promise<string> {
  if (!plainBranch(name)) {
    throw new Error(
      `"${name.slice(0, 100)}" is not a branch name here (letters, digits, ., _, / and -, up to 100; no ..)`,
    );
  }
  try {
    // No `--` here: check-ref-format takes none, and the name can't start with a dash.
    return (await git(dir, ["check-ref-format", "--branch", name])).trim();
  } catch {
    throw new Error(`"${name}" is not a valid branch name`);
  }
}

/** A GitHub repository, `owner/name`. */
export const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** The repository a GitHub remote URL names (https or ssh); undefined for any other. */
export function repoOfRemote(url: string): string | undefined {
  const match =
    /^(?:https?:\/\/(?:[^@/\s]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(
      url.trim(),
    );
  const repo = match?.[1];
  return repo !== undefined && REPO.test(repo) ? repo : undefined;
}

/** One entry of `git worktree list --porcelain`. */
export interface WorktreeEntry {
  path: string;
  head?: string;
  /** The branch checked out (without refs/heads/); absent when detached or bare. */
  branch?: string;
  bare: boolean;
  detached: boolean;
  /** Git marks it prunable: its folder is gone. */
  prunable: boolean;
  locked: boolean;
}

/** `git worktree list --porcelain`, parsed; the main checkout first, as Git lists it. */
export function parseWorktrees(text: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = {
        path: line.slice("worktree ".length),
        bare: false,
        detached: false,
        prunable: false,
        locked: false,
      };
      entries.push(current);
    } else if (current === undefined) {
      // Nothing before the first worktree line.
    } else if (line.startsWith("HEAD ")) {
      current.head = line.slice("HEAD ".length);
    } else if (line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    } else if (line === "bare") {
      current.bare = true;
    } else if (line === "detached") {
      current.detached = true;
    } else if (line === "prunable" || line.startsWith("prunable ")) {
      current.prunable = true;
    } else if (line === "locked" || line.startsWith("locked ")) {
      current.locked = true;
    }
  }
  return entries;
}

/**
 * A branch for an issue from the `branch` template: `{type}`, `{number}` and
 * `{slug}`. Without a slug, `{slug}` goes with the separator before it
 * (`feat/292`).
 */
export function issueBranch(
  template: string,
  values: { type: string; number: number; slug?: string },
): string {
  const withSlug =
    values.slug === undefined || values.slug === ""
      ? template.replace(/[-_./]?\{slug\}/g, "")
      : template.replaceAll("{slug}", values.slug);
  return withSlug.replaceAll("{type}", values.type).replaceAll("{number}", String(values.number));
}
