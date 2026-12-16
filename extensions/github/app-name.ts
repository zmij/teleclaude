/**
 * The name check of a new GitHub App (docs/design/github-app-form.md#the-name-check),
 * run by the `/github_app` form, its arguments, the tool and the CLI alike:
 *
 * 1. the form: at most 34 characters, and a slug GitHub would make of it as it is;
 * 2. the bot's config: no App of that name, and no key file under that slug;
 * 3. GitHub: `GET /apps/<slug>` (a public App with that slug: taken) and
 *    `GET /users/<slug>` (an account of that name other than the owner's own:
 *    GitHub refuses the name). Another account's private App can't be seen:
 *    GitHub's own page may still refuse the name, which the flow notices.
 *
 * The bot's configured token is used when there is one, else none (both
 * endpoints are public). A failing call is "couldn't check", which doesn't block.
 */

import { access } from "node:fs/promises";
import path from "node:path";
import { MAX_APP_NAME } from "./app-manifest.js";
import { GITHUB_API } from "./proxy.js";

/** A slug GitHub keeps as it is: lower-case letters and digits, single dashes between. */
export const APP_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const TIMEOUT_MS = 10_000;

/** What the check found. */
export type NameCheck =
  | { status: "free" }
  /** Not this name: the reason, for the field and the refusal. */
  | { status: "taken"; reason: string }
  /** GitHub couldn't be asked: the name may be taken there; it doesn't block. */
  | { status: "unknown"; reason: string };

/** The form's own limits: a refusal, or undefined. */
export function nameFormProblem(name: string): string | undefined {
  if (name.length === 0) {
    return "Name the App.";
  }
  if (name.length > MAX_APP_NAME) {
    return `${name.length} characters: GitHub takes at most ${MAX_APP_NAME}.`;
  }
  if (!APP_SLUG.test(name)) {
    return "Lower-case letters, digits and single dashes between them (GitHub would change anything else).";
  }
  return undefined;
}

export interface NameCheckDeps {
  /** The Apps the bot has: in the config file now, and loaded. */
  configured: () => Promise<string[]>;
  /** Where the App's key file would go (`<slug>.pem`). */
  keyDir: string;
  /** The bot's configured token, when it has one. */
  token?: () => Promise<string | undefined>;
  fetch?: typeof fetch;
}

/** Checks a name: the form, the config, then GitHub (`owner`: the account that will own it). */
export async function checkAppName(
  name: string,
  owner: string | undefined,
  deps: NameCheckDeps,
): Promise<NameCheck> {
  const problem = nameFormProblem(name);
  if (problem !== undefined) {
    return { status: "taken", reason: problem };
  }
  const local = await checkLocally(name, deps);
  if (local !== undefined) {
    return local;
  }
  return checkOnGithub(name, owner, deps);
}

/** The config's part of the check: undefined when the name is free there. */
export async function checkLocally(
  name: string,
  deps: Pick<NameCheckDeps, "configured" | "keyDir">,
): Promise<NameCheck | undefined> {
  let configured: string[];
  try {
    configured = await deps.configured();
  } catch (error) {
    return {
      status: "unknown",
      reason: `the config couldn't be read: ${(error as Error).message}`,
    };
  }
  if (configured.includes(name)) {
    return { status: "taken", reason: `The bot already has a GitHub App named ${name}.` };
  }
  const key = path.join(deps.keyDir, `${name}.pem`);
  const exists = await access(key).then(
    () => true,
    () => false,
  );
  if (exists) {
    return { status: "taken", reason: `There is a key file ${key} already.` };
  }
  return undefined;
}

/** GitHub's part of the check. */
export async function checkOnGithub(
  name: string,
  owner: string | undefined,
  deps: Pick<NameCheckDeps, "token" | "fetch">,
): Promise<NameCheck> {
  const get = deps.fetch ?? fetch;
  let token: string | undefined;
  try {
    token = await deps.token?.();
  } catch {
    token = undefined; // asked unauthenticated
  }
  const ask = async (apiPath: string): Promise<{ status: number; body?: unknown }> => {
    const response = await get(new URL(apiPath, GITHUB_API), {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "teleclaude",
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
      },
    });
    if (!response.ok) {
      return { status: response.status };
    }
    return { status: response.status, body: await response.json().catch(() => undefined) };
  };
  try {
    const app = await ask(`/apps/${encodeURIComponent(name)}`);
    if (app.status === 200) {
      return { status: "taken", reason: `A GitHub App named ${name} exists on GitHub.` };
    }
    if (app.status !== 404) {
      return { status: "unknown", reason: `GitHub answered ${app.status}` };
    }
    const user = await ask(`/users/${encodeURIComponent(name)}`);
    if (user.status === 200) {
      const login = (user.body as { login?: unknown } | undefined)?.login;
      if (typeof login === "string" && login.toLowerCase() === owner?.toLowerCase()) {
        return { status: "free" }; // an account may name its App after itself
      }
      return {
        status: "taken",
        reason: `${name} is a GitHub account's name: GitHub takes it only for that account's own App.`,
      };
    }
    if (user.status !== 404) {
      return { status: "unknown", reason: `GitHub answered ${user.status}` };
    }
    return { status: "free" };
  } catch (error) {
    return { status: "unknown", reason: `GitHub couldn't be reached (${(error as Error).name})` };
  }
}

/** A name made of words: lower-case, dashes between, cut to fit. */
export function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_APP_NAME)
    .replace(/-+$/, "");
}

/**
 * Names to suggest: the default for "For" (`<bot>-sessions`, or
 * `<bot>-<profile>[-<creator>]`), then variants, without the ones the bot has.
 */
export function suggestNames(
  bot: string,
  target: { profile?: string; creator?: string },
  taken: readonly string[],
  count = 3,
): string[] {
  const base = slugOf(bot) || "teleclaude";
  const parts =
    target.profile === undefined
      ? [base, "sessions"]
      : [
          base,
          slugOf(target.profile),
          ...(target.creator === undefined ? [] : [slugOf(target.creator)]),
        ];
  const first = fitName(parts.filter((part) => part !== "").join("-"));
  const candidates = [first, fitName(`${first}-app`), fitName(`${first}-bot`)];
  for (let n = 2; candidates.length < count + taken.length + 3 && n < 20; n++) {
    candidates.push(fitName(`${first}-${n}`));
  }
  const seen = new Set<string>();
  return candidates
    .filter((name) => {
      if (seen.has(name) || taken.includes(name) || nameFormProblem(name) !== undefined) {
        return false;
      }
      seen.add(name);
      return true;
    })
    .slice(0, count);
}

/** Cut to GitHub's limit, keeping the end (a suffix tells variants apart). */
function fitName(name: string): string {
  if (name.length <= MAX_APP_NAME) {
    return name;
  }
  const dash = name.lastIndexOf("-");
  const suffix = dash > 0 && name.length - dash <= 6 ? name.slice(dash) : "";
  return `${name.slice(0, MAX_APP_NAME - suffix.length).replace(/-+$/, "")}${suffix}`;
}
