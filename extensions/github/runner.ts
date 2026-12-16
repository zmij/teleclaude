/**
 * The GitHub extension's runner part (docs/design/runner-extensions.md):
 * bundled into the runner, on when the runner config has `extensions.github`.
 * It offers the "worktree" folder kind (worktrees.ts) and judges the root
 * folders the runner made that are Git work trees of their own. It imports
 * only the runner SDK and pure helpers, never its switchboard part's modules.
 */
import { homedir } from "node:os";
import path from "node:path";
import { type ConfigPlace, defineRunnerExtension } from "../../src/runner-sdk/index.js";
import { issueBranch, plainBranch, REPO, runGit } from "./git.js";
import { DEFAULT_BRANCH_TEMPLATE, type GithubRunnerConfig, GithubWorktrees } from "./worktrees.js";

/**
 * The runner protocol this part speaks with its switchboard part: 2 calls
 * `open-items` and `issue-branch`.
 */
export const GITHUB_RUNNER_VERSION = 2;

const KEYS = ["repo", "checkout", "branch", "bot"];

/** `extensions.github` of a runner config, checked. */
export function parseGithubRunnerSection(
  section: unknown,
  place: ConfigPlace,
  home = homedir(),
): GithubRunnerConfig {
  const fail = (message: string): never => {
    throw new Error(`${place.where}: ${message}`);
  };
  if (section === null || section === undefined) {
    return { branch: DEFAULT_BRANCH_TEMPLATE };
  }
  if (typeof section !== "object" || Array.isArray(section)) {
    return fail("must be a mapping");
  }
  const raw = section as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!KEYS.includes(key)) {
      fail(`unknown key ${key} (known: ${KEYS.join(", ")})`);
    }
  }
  const text = (key: string): string | undefined => {
    const value = raw[key];
    if (value === undefined || value === null) {
      return undefined;
    }
    return typeof value === "string" && value !== "" ? value : fail(`${key} must be a text`);
  };
  const repo = text("repo");
  if (repo !== undefined && !REPO.test(repo)) {
    fail(`repo must be owner/name, not "${repo}"`);
  }
  const checkoutText = text("checkout");
  const checkout =
    checkoutText === undefined
      ? undefined
      : checkoutText === "~" || checkoutText.startsWith("~/")
        ? path.join(home, checkoutText.slice(1))
        : path.resolve(place.baseDir ?? process.cwd(), checkoutText);
  const branch = text("branch") ?? DEFAULT_BRANCH_TEMPLATE;
  if (!branch.includes("{number}") || /\{(?!type\}|number\}|slug\})/.test(branch)) {
    fail("branch must hold {number}, and only {type}, {number} and {slug} as placeholders");
  }
  for (const sample of [
    issueBranch(branch, { type: "feat", number: 1, slug: "a-b" }),
    issueBranch(branch, { type: "feat", number: 1 }),
  ]) {
    if (!plainBranch(sample)) {
      fail(`branch "${branch}" does not make a branch name (it makes "${sample}")`);
    }
  }
  const bot = text("bot");
  if (bot !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(bot)) {
    fail(`bot must be a bot's name, not "${bot}"`);
  }
  return {
    branch,
    ...(repo !== undefined && { repo }),
    ...(checkout !== undefined && { checkout }),
    ...(bot !== undefined && { bot }),
  };
}

export default defineRunnerExtension<GithubRunnerConfig>({
  name: "github",
  version: GITHUB_RUNNER_VERSION,
  parseConfig: (section, place) => parseGithubRunnerSection(section, place),
  activate: (sdk) => {
    // Its switchboard part is the runner's own bot's: the runner's links go there only.
    const bot = sdk.config.bot;
    const reachable = bot === undefined || bot === sdk.runner.bot;
    if (!reachable) {
      sdk.log.warn(
        "github.bot",
        `bot names ${bot}, but this runner's links go to ${sdk.runner.bot}: issues and pull requests are taken by number`,
      );
    }
    sdk.folders.provide(
      new GithubWorktrees({
        config: sdk.config,
        runner: sdk.runner,
        busy: sdk.busy,
        git: runGit,
        log: sdk.log,
        ...(reachable && { head: sdk.head }),
      }),
    );
  },
});
