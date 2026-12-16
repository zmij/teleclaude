/**
 * The GitHub extension's wrapper part (docs/design/wrapper-extensions.md):
 * bundled into the wrapper, on when the wrapper config has `extensions.github`.
 * It offers the "worktree" folder kind (worktrees.ts) and judges the root
 * folders the wrapper made that are Git work trees of their own. It imports
 * only the wrapper SDK and pure helpers, never the head's modules.
 */
import { homedir } from "node:os";
import path from "node:path";
import { type ConfigPlace, defineWrapperExtension } from "../../src/wrapper-sdk/index.js";
import { issueBranch, plainBranch, REPO, runGit } from "./git.js";
import { DEFAULT_BRANCH_TEMPLATE, GithubWorktrees, type GithubWrapperConfig } from "./worktrees.js";

/** The wrapper protocol this part speaks with its head (step 2 of the design reads it). */
export const GITHUB_WRAPPER_VERSION = 1;

const KEYS = ["repo", "checkout", "branch", "bot"];

/** `extensions.github` of a wrapper config, checked. */
export function parseGithubWrapperSection(
  section: unknown,
  place: ConfigPlace,
  home = homedir(),
): GithubWrapperConfig {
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

export default defineWrapperExtension<GithubWrapperConfig>({
  name: "github",
  version: GITHUB_WRAPPER_VERSION,
  parseConfig: (section, place) => parseGithubWrapperSection(section, place),
  activate: (sdk) => {
    sdk.folders.provide(
      new GithubWorktrees({
        config: sdk.config,
        wrapper: sdk.wrapper,
        busy: sdk.busy,
        git: runGit,
        log: sdk.log,
      }),
    );
  },
});
