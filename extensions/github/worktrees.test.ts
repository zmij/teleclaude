import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type BusyEntry, ChannelError, type ExtensionLog } from "../../src/runner-sdk/index.js";
import {
  checkBranch,
  issueBranch,
  parseWorktrees,
  plainBranch,
  repoOfRemote,
  runGit,
  scrubCredentials,
} from "./git.js";
import { parseGithubRunnerSection } from "./runner.js";
import {
  DEFAULT_BRANCH_TEMPLATE,
  type GithubHead,
  GithubWorktrees,
  parseWorktreeSpec,
} from "./worktrees.js";

/**
 * The GitHub runner part's provider against real Git: a temporary bare
 * "origin" and a clone of it as the checkout. No network, no GitHub API.
 */

const quiet: ExtensionLog = { debug: () => {}, info: () => {}, warn: () => {} };

let base: string;
let origin: string;
let checkout: string;
let root: string;
let busy: BusyEntry[];
let n = 0;
const saved = { ...process.env };

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
}

function provider(
  config: { repo?: string; branch?: string } = { repo: "zmij/teleclaude" },
  head?: GithubHead,
) {
  return new GithubWorktrees({
    ...(head !== undefined && { head }),
    config: {
      branch: config.branch ?? DEFAULT_BRANCH_TEMPLATE,
      ...(config.repo !== undefined && { repo: config.repo }),
    },
    runner: { name: "front", folder: checkout, root, host: "box", user: "owner", bot: "tcldbot" },
    busy: () => busy,
    git: runGit,
    log: quiet,
  });
}

/** A fresh spawn name, so the tests don't trip over each other's folders. */
const fresh = (): string => `s-${++n}`;

beforeAll(async () => {
  // Git as these tests need it: no user or system config, an identity for commits.
  base = await realpath(await mkdtemp(path.join(tmpdir(), "teleclaude-worktrees-")));
  const empty = path.join(base, "gitconfig");
  await writeFile(empty, "");
  Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: empty,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  });
  origin = path.join(base, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  const seed = path.join(base, "seed");
  execFileSync("git", ["clone", "-q", origin, seed], { stdio: "ignore" });
  git(seed, "checkout", "-q", "-b", "main");
  await writeFile(path.join(seed, "README"), "hello\n");
  git(seed, "add", "README");
  git(seed, "commit", "-q", "-m", "init");
  git(seed, "push", "-q", "origin", "main");
  // A branch on origin, and pull request 7 from it.
  git(seed, "checkout", "-q", "-b", "feat/existing");
  git(seed, "commit", "-q", "--allow-empty", "-m", "existing work");
  git(seed, "push", "-q", "origin", "feat/existing");
  git(seed, "push", "-q", "origin", "HEAD:refs/pull/7/head");
  // Pull request 8, from a fork: its head is on no branch of origin.
  git(seed, "checkout", "-q", "--detach", "main");
  git(seed, "commit", "-q", "--allow-empty", "-m", "fork work");
  git(seed, "push", "-q", "origin", "HEAD:refs/pull/8/head");
  checkout = path.join(base, "checkout");
  execFileSync("git", ["clone", "-q", origin, checkout]);
  root = path.join(base, "spawns");
});

afterAll(async () => {
  process.env = saved;
  await rm(base, { recursive: true, force: true });
});

beforeEach(() => {
  busy = [];
});

describe("offer", () => {
  it("offers the worktree kind for a Git checkout whose repository is known", async () => {
    const offer = await provider().offer();
    expect(offer).toMatchObject({ label: "Worktree", scope: "github:zmij/teleclaude" });
    expect(offer?.options.map((option) => option.id)).toEqual([
      "ongoing",
      "issue",
      "pr",
      "branch",
      "existing",
    ]);
  });

  it("offers nothing when the repository is unknown (origin is not GitHub) or there is no checkout", async () => {
    expect(await provider({}).offer()).toBeUndefined();
    const plain = new GithubWorktrees({
      config: { branch: DEFAULT_BRANCH_TEMPLATE, repo: "zmij/teleclaude", checkout: base },
      runner: { name: "front", folder: base, root, host: "box", user: "owner", bot: "tcldbot" },
      busy: () => [],
      git: runGit,
      log: quiet,
    });
    expect(await plain.offer()).toBeUndefined();
  });
});

describe("prepare, state and remove", () => {
  it("makes a detached worktree for ongoing work, tells it clean or dirty, and removes it", async () => {
    const worktrees = provider();
    const name = fresh();
    const made = await worktrees.prepare({ option: "ongoing" }, { name, root });
    expect(made).toMatchObject({
      path: path.join(root, name),
      created: true,
      label: "worktree detached at origin/main",
    });
    expect(git(made.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("HEAD");
    expect(await worktrees.state(made.kept)).toBe("clean");
    await writeFile(path.join(made.path, "notes.txt"), "work\n");
    expect(await worktrees.state(made.kept)).toBe("dirty");
    await rm(path.join(made.path, "notes.txt"));
    await worktrees.remove(made.kept);
    expect(await worktrees.state(made.kept)).toBe("missing");
    expect(parseWorktrees(git(checkout, "worktree", "list", "--porcelain"))).toHaveLength(1);
  });

  it("makes a new branch from origin's default branch, and keeps it when it is not merged", async () => {
    const worktrees = provider();
    const made = await worktrees.prepare(
      { option: "branch", branch: "feat/new" },
      { name: fresh(), root },
    );
    expect(made).toMatchObject({ created: true, label: "worktree on feat/new" });
    expect(made.kept).toMatchObject({ branch: "feat/new", createdBranch: true });
    expect(git(made.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("feat/new");
    expect(await worktrees.state(made.kept)).toBe("clean");
    git(made.path, "commit", "-q", "--allow-empty", "-m", "unpushed");
    expect(await worktrees.state(made.kept)).toBe("dirty");
    // Nothing uncommitted: the worktree goes, the unmerged branch stays (git branch -d).
    await worktrees.remove(made.kept);
    expect(await worktrees.state(made.kept)).toBe("missing");
    expect(git(checkout, "branch", "--list", "feat/new").trim()).toBe("feat/new");
  });

  it("counts a stash made on its branch, and not another branch's", async () => {
    const worktrees = provider();
    const made = await worktrees.prepare(
      { option: "branch", branch: "feat/stash" },
      { name: fresh(), root },
    );
    await writeFile(path.join(made.path, "README"), "changed\n");
    git(made.path, "stash", "-q");
    expect(await worktrees.state(made.kept)).toBe("dirty");
    git(made.path, "stash", "drop", "-q");
    expect(await worktrees.state(made.kept)).toBe("clean");
    await worktrees.remove(made.kept);
    // Merged (nothing on it): the branch it made goes too.
    expect(git(checkout, "branch", "--list", "feat/stash").trim()).toBe("");
  });

  it("puts a branch origin has on a tracking branch", async () => {
    const worktrees = provider();
    const made = await worktrees.prepare(
      { option: "branch", branch: "feat/existing" },
      { name: fresh(), root },
    );
    expect(git(made.path, "rev-parse", "--abbrev-ref", "@{upstream}").trim()).toBe(
      "origin/feat/existing",
    );
    expect(await worktrees.state(made.kept)).toBe("clean");
    await worktrees.remove(made.kept);
  });

  it("offers the worktree a branch is checked out in already, unless a session runs there", async () => {
    const worktrees = provider();
    const first = await worktrees.prepare(
      { option: "branch", branch: "feat/twice" },
      { name: fresh(), root },
    );
    const again = await worktrees.prepare(
      { option: "branch", branch: "feat/twice" },
      { name: fresh(), root },
    );
    expect(again).toMatchObject({ path: first.path, created: false });
    busy = [{ name: "fix-ci", folder: await realpath(first.path), runner: "front-mac" }];
    await expect(
      worktrees.prepare({ option: "branch", branch: "feat/twice" }, { name: fresh(), root }),
    ).rejects.toThrow(/feat\/twice is checked out in .*, in use by fix-ci \(front-mac\)/);
    busy = [];
    await worktrees.remove(first.kept);
  });

  it("refuses names that are not branch names", async () => {
    const worktrees = provider();
    for (const branch of ["../x", "-x", "a..b", "x.lock", "/x", "a@{1}", "with space", "a//b"]) {
      await expect(
        worktrees.prepare({ option: "branch", branch }, { name: fresh(), root }),
      ).rejects.toThrow(/branch name/);
    }
  });

  it("makes an issue's branch with the type and slug its switchboard part names", async () => {
    const calls: unknown[][] = [];
    const head: GithubHead = {
      call: async (...args) => {
        calls.push(args);
        return { type: "fix", slug: "the-loop", title: "fix: The loop" };
      },
    };
    const worktrees = provider({ repo: "zmij/teleclaude" }, head);
    expect(await worktrees.resolve("issue", { id: "301" })).toMatchObject({
      spec: { option: "issue", number: 301, branch: "fix/301-the-loop" },
      summary: "a new worktree for issue #301 (fix: The loop), on fix/301-the-loop",
      edit: { value: "fix/301-the-loop" },
    });
    expect(calls[0]?.slice(0, 2)).toEqual([
      "issue-branch",
      { repo: "zmij/teleclaude", number: 301 },
    ]);
    // The owner's typed branch instead, checked as any typed one.
    expect(await worktrees.resolve("issue", { id: "301", edit: "fix/my-loop" })).toMatchObject({
      spec: { option: "issue", number: 301, branch: "fix/my-loop" },
    });
    expect(await worktrees.resolve("issue", { id: "301", edit: "-x" })).toMatchObject({
      error: expect.stringMatching(/branch name/),
    });
    // A spawn tool's number alone asks too.
    const made = await worktrees.prepare({ option: "issue", number: 301 }, { name: fresh(), root });
    expect(made.label).toBe("worktree on fix/301-the-loop");
    await worktrees.remove(made.kept);
    // An answer that is not one is not taken: feat and no slug.
    const odd = provider({ repo: "zmij/teleclaude" }, { call: async () => ({ type: "Fix; rm" }) });
    expect(await odd.resolve("issue", { id: "302" })).toMatchObject({
      spec: { branch: "feat/302" },
    });
  });

  it("makes an issue's branch by number, without a slug when no switchboard part names it", async () => {
    const worktrees = provider();
    const resolved = await worktrees.resolve("issue", { text: "#292" });
    expect(resolved).toEqual({
      spec: { option: "issue", number: 292, branch: "feat/292" },
      summary: "a new worktree for issue #292, on feat/292",
      suggestName: "issue-292",
      edit: {
        label: "Branch",
        value: "feat/292",
        ask: "Type the branch for the issue",
        placeholder: "feat/292",
      },
    });
    expect(await worktrees.resolve("issue", { text: "abc" })).toEqual({
      error: "type the issue's number",
    });
    // What a session's spawn tool sends: the number alone.
    const made = await worktrees.prepare({ option: "issue", number: 292 }, { name: fresh(), root });
    expect(made.label).toBe("worktree on feat/292");
    await worktrees.remove(made.kept);
    // The owner's own branch for it, checked as any typed branch.
    await expect(
      worktrees.prepare(
        { option: "issue", number: 292, branch: "../../etc" },
        { name: fresh(), root },
      ),
    ).rejects.toThrow(/branch name/);
  });

  it("takes a pull request's branch from origin, or a local pr/<n> for a fork's", async () => {
    const worktrees = provider();
    const same = await worktrees.prepare({ option: "pr", number: 7 }, { name: fresh(), root });
    expect(same.label).toBe("worktree on feat/existing");
    await worktrees.remove(same.kept);
    const fork = await worktrees.prepare({ option: "pr", number: 8 }, { name: fresh(), root });
    expect(fork.label).toBe("worktree on pr/8 (pull request #8)");
    expect(git(fork.path, "log", "-1", "--format=%s").trim()).toBe("fork work");
    await worktrees.remove(fork.kept);
    await expect(
      worktrees.prepare({ option: "pr", number: 99 }, { name: fresh(), root }),
    ).rejects.toThrow(/origin has no pull request #99/);
  });

  it("refuses a folder that is there already, and takes a local branch as it is", async () => {
    const worktrees = provider();
    const name = fresh();
    await mkdir(path.join(root, name), { recursive: true });
    await expect(worktrees.prepare({ option: "ongoing" }, { name, root })).rejects.toThrow(
      /is there already/,
    );
    // A branch of the checkout's own, not on origin: used, never deleted at cleanup.
    const other = fresh();
    git(checkout, "update-ref", "refs/heads/feat/held", "HEAD");
    const held = await worktrees.prepare(
      { option: "branch", branch: "feat/held" },
      { name: other, root },
    );
    expect(held.created).toBe(true);
    expect(held.kept).not.toHaveProperty("createdBranch");
    await worktrees.remove(held.kept);
    expect(git(checkout, "branch", "--list", "feat/held").trim()).toBe("feat/held");
  });
});

describe("existing worktrees", () => {
  it("lists the checkout's worktrees, locks the busy ones, and takes a free one as it is", async () => {
    const worktrees = provider();
    const a = await worktrees.prepare(
      { option: "branch", branch: "feat/a" },
      { name: fresh(), root },
    );
    const b = await worktrees.prepare(
      { option: "branch", branch: "feat/b" },
      { name: fresh(), root },
    );
    busy = [{ name: "reviewer", folder: await realpath(b.path) }];
    const page = await worktrees.list("existing", { offset: 0, limit: 8 });
    expect(page.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: a.path, detail: "feat/a" }),
        expect.objectContaining({
          id: b.path,
          detail: "feat/b",
          unavailable: "in use by reviewer",
        }),
      ]),
    );
    expect(page.items.some((item) => item.id === checkout)).toBe(false);
    const first = await worktrees.list("existing", { offset: 0, limit: 1 });
    expect(first).toMatchObject({ more: true, total: page.total });
    expect(first.items).toHaveLength(1);

    expect(await worktrees.resolve("existing", { id: b.path })).toEqual({
      error: `${b.path}: in use by reviewer`,
    });
    expect(await worktrees.resolve("existing", { id: checkout })).toMatchObject({
      error: expect.stringMatching(/not one of the checkout's worktrees/),
    });
    const resolved = await worktrees.resolve("existing", { id: a.path });
    expect(resolved).toMatchObject({ spec: { option: "existing", path: a.path } });
    const taken = await worktrees.prepare(
      { option: "existing", path: a.path },
      { name: fresh(), root },
    );
    expect(taken).toMatchObject({ path: a.path, created: false, label: "worktree on feat/a" });
    await expect(
      worktrees.prepare({ option: "existing", path: b.path }, { name: fresh(), root }),
    ).rejects.toThrow(/in use by reviewer/);
    busy = [];
    await worktrees.remove(a.kept);
    await worktrees.remove(b.kept);
  });

  it("asks for numbers when its switchboard part has no list", async () => {
    expect(await provider().list("issue", { offset: 0, limit: 8 })).toMatchObject({
      items: [],
      note: expect.stringMatching(/type the number/),
    });
    const off = provider(
      { repo: "zmij/teleclaude" },
      {
        call: async () => {
          throw new ChannelError("no-head", "the github extension is off on this bot");
        },
      },
    );
    expect(await off.list("pr", { offset: 0, limit: 8 })).toMatchObject({
      items: [],
      note: "The bot's GitHub extension does not list these here: type the number",
    });
  });

  it("lists open issues and pull requests from its switchboard part, with what only it knows", async () => {
    const worktrees = provider();
    const wt = await worktrees.prepare(
      { option: "branch", branch: "feat/listed" },
      { name: fresh(), root },
    );
    busy = [{ name: "reviewer", folder: wt.path }];
    const calls: unknown[] = [];
    const listing = provider(
      { repo: "zmij/teleclaude" },
      {
        call: async (method, input) => {
          calls.push([method, input]);
          return {
            items: [
              { number: 12, title: "Listed work", branch: "feat/listed", author: "someone" },
              { number: 14, title: "x".repeat(300), branch: "feat/free", draft: true },
            ],
            total: 30,
            asOf: "2026-12-16T10:00:00.000Z",
          };
        },
      },
    );
    const page = await listing.list("pr", { offset: 8, limit: 8 });
    expect(calls).toEqual([
      ["open-items", { repo: "zmij/teleclaude", kind: "pr", offset: 8, limit: 8 }],
    ]);
    expect(page).toMatchObject({ more: true, total: 30, asOf: "2026-12-16T10:00:00.000Z" });
    expect(page.items[0]).toEqual({
      id: "12",
      label: "#12 Listed work",
      detail: `by someone, worktree here: ${path.basename(wt.path)}`,
      unavailable: "in use by reviewer",
    });
    expect(page.items[1]?.label.length).toBe(64);
    expect(page.items[1]?.detail).toBe("draft");
    // A page that is not one is refused, as a note.
    const bad = provider({ repo: "zmij/teleclaude" }, { call: async () => ({ items: "no" }) });
    expect((await bad.list("issue", { offset: 0, limit: 8 })).note).toMatch(/No list now/);
    busy = [];
    await worktrees.remove(wt.kept);
  });
});

describe("claims", () => {
  it("claims a root folder that is a Git work tree of its own, and judges it as the core did", async () => {
    const worktrees = provider();
    const own = path.join(root, fresh());
    await mkdir(own, { recursive: true });
    execFileSync("git", ["init", "-q", own]);
    const kept = await worktrees.claims(own);
    expect(kept).toEqual({ kind: "root", path: own });
    // A new repository with no commits and nothing in it but .git: nothing to lose.
    expect(await worktrees.state(kept)).toBe("clean");
    await writeFile(path.join(own, "file"), "x");
    expect(await worktrees.state(kept)).toBe("dirty");
    git(own, "add", "file");
    git(own, "commit", "-q", "-m", "local only");
    // Committed, but pushed nowhere.
    expect(await worktrees.state(kept)).toBe("dirty");

    const plain = path.join(base, "plain");
    await mkdir(plain, { recursive: true });
    await writeFile(path.join(plain, "file"), "x");
    expect(await worktrees.claims(plain)).toBeUndefined();
    // A folder inside another repository is not a work tree of its own.
    const inside = path.join(own, "sub");
    await mkdir(inside);
    expect(await worktrees.claims(inside)).toBeUndefined();
    expect(await readdir(own)).toContain("sub");
  });
});

describe("the spec and the config", () => {
  it("checks a spec as untrusted input", () => {
    expect(parseWorktreeSpec({ option: "issue", number: "292" })).toEqual({
      option: "issue",
      number: 292,
    });
    expect(() => parseWorktreeSpec({ option: "issue", number: 0 })).toThrow(/its number/);
    expect(() => parseWorktreeSpec({ option: "issue", number: "1e3" })).toThrow(/its number/);
    expect(() => parseWorktreeSpec({ option: "existing", path: "/a/../b" })).toThrow(/absolute/);
    expect(() => parseWorktreeSpec({ option: "rm" })).toThrow(/option must be one of/);
    expect(() => parseWorktreeSpec("ongoing")).toThrow(/must be an object/);
  });

  it("reads extensions.github, with defaults", () => {
    const place = { where: ".teleclaude.yaml: extensions.github", baseDir: "/work" };
    expect(parseGithubRunnerSection(null, place)).toEqual({ branch: DEFAULT_BRANCH_TEMPLATE });
    expect(
      parseGithubRunnerSection(
        {
          repo: "zmij/teleclaude",
          checkout: "~/gitrepo/teleclaude",
          branch: "{type}/{number}",
          bot: "tcldbot",
        },
        place,
        "/home/me",
      ),
    ).toEqual({
      repo: "zmij/teleclaude",
      checkout: "/home/me/gitrepo/teleclaude",
      branch: "{type}/{number}",
      bot: "tcldbot",
    });
    expect(parseGithubRunnerSection({ checkout: "repo" }, place).checkout).toBe("/work/repo");
    const refuses = (section: unknown, message: RegExp) =>
      expect(() => parseGithubRunnerSection(section, place)).toThrow(message);
    refuses({ repo: "not a repo" }, /repo must be owner\/name/);
    refuses({ branch: "{type}/x" }, /must hold \{number\}/);
    refuses({ branch: "{type}/{number}-{title}" }, /only \{type\}, \{number\} and \{slug\}/);
    refuses({ branch: "../{number}" }, /does not make a branch name/);
    refuses({ token: "x" }, /unknown key token/);
    refuses(["x"], /must be a mapping/);
  });
});

describe("git helpers", () => {
  it("scrubs credentials out of Git's errors", () => {
    expect(
      scrubCredentials(
        "fatal: unable to access 'https://x-access-token:ghs_abcdefghijklmnop@github.com/zmij/teleclaude/'",
      ),
    ).toBe("fatal: unable to access 'https://***@github.com/zmij/teleclaude/'");
    expect(scrubCredentials("token ghp_abcdefghijklmnopqrst here")).toBe("token *** here");
  });

  it("makes an issue's branch from the template, without the slug when there is none", () => {
    expect(issueBranch("{type}/{number}-{slug}", { type: "fix", number: 3, slug: "a-b" })).toBe(
      "fix/3-a-b",
    );
    expect(issueBranch("{type}/{number}-{slug}", { type: "feat", number: 292 })).toBe("feat/292");
  });

  it("checks branch names before Git does", async () => {
    expect(plainBranch("feat/292-x")).toBe(true);
    expect(plainBranch("feat/x.lock")).toBe(false);
    await expect(checkBranch(runGit, checkout, "feat//x")).rejects.toThrow(/not a valid branch/);
    expect(await checkBranch(runGit, checkout, "feat/ok")).toBe("feat/ok");
  });

  it("reads the repository off GitHub remotes only", () => {
    expect(repoOfRemote("https://github.com/zmij/teleclaude.git")).toBe("zmij/teleclaude");
    expect(repoOfRemote("git@github.com:zmij/teleclaude.git")).toBe("zmij/teleclaude");
    expect(repoOfRemote("https://x:tok@github.com/zmij/teleclaude")).toBe("zmij/teleclaude");
    expect(repoOfRemote("/srv/git/teleclaude.git")).toBeUndefined();
    expect(repoOfRemote("https://gitlab.com/a/b")).toBeUndefined();
  });
});
