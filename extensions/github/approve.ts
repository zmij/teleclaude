/**
 * Approve buttons: a button under a Telegram message that approves a pull
 * request as whoever presses it, through the GitHub sign-in they made in an
 * app's `github-user` route (docs/apps.md#approve-buttons). The pull request's
 * head is read with the bot's token when the message goes out and kept with
 * the button, so a press approves only what the message showed. A press needs
 * two taps within {@link CONFIRM_MS}; the first only asks to tap again.
 * Nothing here ever holds a token: GithubUsers.approve uses the presser's own.
 */

import { randomBytes } from "node:crypto";
import type { AppInfo, ExtensionStorage } from "../../src/extension-sdk/index.js";
import {
  type GithubWatchConfig,
  githubEventName,
  type WatchItemEvent,
  wantsApproveButton,
  watchForEvent,
} from "../../src/shared/watch.js";
import type { GithubProxy } from "./proxy.js";
import { GITHUB_REPO_ROUTE, routeRepo } from "./routes.js";
import type { ApproveFailure, GithubUsers } from "./users.js";

/** How long the first tap of an Approve button waits for the second. */
export const CONFIRM_MS = 30_000;
/** How long a sent button's pull request and head are kept (presses after it are refused). */
export const KEPT_MS = 90 * 24 * 60 * 60 * 1000;

/** What a button approves: pull request `pr` of `repo` (lower-case) at `sha`, signed in through `app`. */
export interface ApproveTarget {
  repo: string;
  pr: number;
  app: string;
  sha: string;
}

/** Who hears of an approval: the owner, or a chat (its id). */
export type GithubActionNotify = "owner" | number;

/** What an Approve button needs from the bot's apps (the SDK's, or a fake in tests). */
export interface ApproveButtonsApps {
  get(id: string): AppInfo | undefined;
  canOpen(appId: string, userId: number): Promise<boolean>;
  directLink(appId: string, param?: string): string | undefined;
  notify(target: GithubActionNotify, text: string): Promise<void>;
}

/** The part of GithubUsers an Approve button uses. */
export type ApproveUsers = Pick<GithubUsers, "approves" | "linkOf" | "approve">;

export interface ApproveButtonsDeps {
  apps: ApproveButtonsApps;
  proxy: () => Pick<GithubProxy, "allows" | "get"> | undefined;
  users: () => ApproveUsers | undefined;
  /** Where sent buttons' targets are kept (the extension's storage). */
  storage?: ExtensionStorage;
  now?: () => number;
  warn?: (event: string, text: string, attributes: Record<string, string | number>) => void;
}

/** What a press did, for the log. */
export type ApprovePressOutcome =
  | "armed"
  | "approved"
  | "sign-in"
  | "no-access"
  | "unavailable"
  | `refused:${ApproveFailure}`;

/**
 * What a press answers: a notice, and (signed out) a link to the app to sign
 * in there. `alert` notices are shown as a dialog the presser must dismiss,
 * not a toast that vanishes in a second: everything but the final "Approved".
 */
export interface ApprovePressAnswer {
  toast: string;
  alert: boolean;
  outcome: ApprovePressOutcome;
  /** The app's direct link at that pull request, for a person who must sign in first. */
  signInLink?: string;
}

/** Toasts for refusals (Telegram shows up to 200 characters). */
const REFUSALS: Record<ApproveFailure, string> = {
  not_allowed: "This bot doesn't allow approving (extensions.github.user-auth.actions).",
  not_signed_in: "Sign in to GitHub in the app first.",
  expired: "Your GitHub sign-in ran out: sign in again in the app.",
  rate_limited: "Too many approvals just now: try again in a minute.",
  not_found: "GitHub can't find that pull request (or you can't see it).",
  closed: "That pull request isn't open any more.",
  stale_head: "The pull request changed since this message: look at it again.",
  own_pr: "That's your own pull request: GitHub doesn't let you approve it.",
  no_permission: "You can't push to that repository, so your approval wouldn't count.",
  github: "GitHub didn't take the approval: try again later.",
};

const STORED = "approve:";

export class ApproveButtons {
  readonly #deps: ApproveButtonsDeps;
  readonly #now: () => number;
  /** First taps waiting for the second: `<user>:<button>` → when they expire. */
  readonly #armed = new Map<string, number>();

  constructor(deps: ApproveButtonsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /**
   * Reads the head of a pull request (with the bot's token) and checks an
   * Approve button for it can work: apps are set up, the bot allows
   * approving, the app exists and has a `github-user` route for that
   * repository. Throws an Error saying what is missing.
   */
  async head(target: Omit<ApproveTarget, "sha">): Promise<string> {
    const { apps } = this.#deps;
    const users = this.#deps.users();
    if (users === undefined || !users.approves) {
      throw new Error(
        "Approve buttons need extensions.github.user-auth with actions: [approve] in the bot's config",
      );
    }
    const app = apps.get(target.app);
    if (app === undefined || app.discarded) {
      throw new Error(`there is no app ${target.app}`);
    }
    if (routeFor(app, target.repo) === undefined) {
      throw new Error(
        `app ${target.app} has no github-user route for ${target.repo}, so nobody could sign in for it`,
      );
    }
    const github = this.#deps.proxy();
    if (github === undefined || !github.allows(target.repo)) {
      throw new Error(`the bot's extensions.github.repos doesn't list ${target.repo}`);
    }
    const answer = await github.get(
      target.repo,
      ["pulls", String(target.pr)],
      new URLSearchParams(),
    );
    if (answer.status !== 200) {
      throw new Error(
        answer.status === 304
          ? "GitHub's answer for the pull request was empty"
          : `couldn't read ${target.repo}#${target.pr} from GitHub: ${answer.message}`,
      );
    }
    let pull: { state?: unknown; head?: { sha?: unknown } };
    try {
      pull = JSON.parse(answer.body.toString("utf8")) as typeof pull;
    } catch {
      throw new Error(`GitHub's answer for ${target.repo}#${target.pr} isn't JSON`);
    }
    if (pull.state !== "open") {
      throw new Error(`${target.repo}#${target.pr} isn't open`);
    }
    const sha = pull.head?.sha;
    if (typeof sha !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) {
      throw new Error(`GitHub gave no head commit for ${target.repo}#${target.pr}`);
    }
    return sha.toLowerCase();
  }

  /** Keeps a sent button's target; its id goes in the button's data. */
  remember(target: ApproveTarget): string {
    const storage = this.#required();
    const now = this.#now();
    for (const key of storage.keys(STORED)) {
      const kept = storage.get(key) as { at?: number } | undefined;
      if (typeof kept?.at !== "number" || now - kept.at > KEPT_MS) {
        storage.delete(key);
      }
    }
    const id = randomBytes(8).toString("base64url");
    storage.set(`${STORED}${id}`, { ...target, at: now });
    return id;
  }

  /** A sent button's target, while it is kept. */
  recall(id: string): ApproveTarget | undefined {
    const kept = this.#required().get(`${STORED}${id}`) as
      | (ApproveTarget & { at: number })
      | undefined;
    if (kept === undefined || this.#now() - kept.at > KEPT_MS) {
      return undefined;
    }
    return { repo: kept.repo, pr: kept.pr, app: kept.app, sha: kept.sha };
  }

  #required(): ExtensionStorage {
    if (this.#deps.storage === undefined) {
      throw new Error("Approve buttons need the extension's storage");
    }
    return this.#deps.storage;
  }

  /**
   * A press of an Approve button (`key`, the same for every press of that
   * button) by `userId`. The presser must be able to open the app; a first tap
   * only arms the button for {@link CONFIRM_MS}; the second approves as the
   * presser, with their own sign-in, at the head the message showed.
   */
  async press(input: {
    userId: number;
    key: string;
    target: ApproveTarget;
  }): Promise<ApprovePressAnswer> {
    const { userId, target } = input;
    const { apps } = this.#deps;
    const users = this.#deps.users();
    if (users === undefined) {
      return {
        toast: "GitHub sign-in isn't set up for this bot any more.",
        alert: true,
        outcome: "unavailable",
      };
    }
    const found = apps.get(target.app);
    const app = found?.discarded === false ? found : undefined;
    const route = app === undefined ? undefined : routeFor(app, target.repo);
    if (app === undefined || route === undefined) {
      return { toast: "The app behind this button is gone.", alert: true, outcome: "unavailable" };
    }
    if (!(await apps.canOpen(app.id, userId))) {
      return {
        toast: `Only people who may open ${app.title} can approve from here.`,
        alert: true,
        outcome: "no-access",
      };
    }
    const link = users.linkOf(userId);
    const armedKey = `${userId}:${input.key}`;
    if (link === undefined || link.state !== "active") {
      this.#armed.delete(armedKey);
      const signInLink = apps.directLink(app.id, `pr-${target.pr}`);
      return {
        toast:
          link?.state === "expired"
            ? `Your GitHub sign-in ran out: sign in again in ${app.title}.`
            : `Sign in to GitHub in ${app.title} first.`,
        alert: true,
        outcome: "sign-in",
        ...(signInLink !== undefined && { signInLink }),
      };
    }
    const now = this.#now();
    this.#sweep(now);
    const armed = this.#armed.get(armedKey);
    if (armed === undefined || armed < now) {
      this.#armed.set(armedKey, now + CONFIRM_MS);
      return {
        toast: `Tap Approve again within ${CONFIRM_MS / 1000} seconds to approve #${target.pr} as @${link.login}.`,
        alert: true,
        outcome: "armed",
      };
    }
    this.#armed.delete(armedKey);
    const result = await users.approve({
      userId,
      app: app.id,
      repo: target.repo,
      number: target.pr,
      sha: target.sha,
    });
    if (!result.ok) {
      const signInLink =
        result.reason === "expired" || result.reason === "not_signed_in"
          ? apps.directLink(app.id, `pr-${target.pr}`)
          : undefined;
      return {
        toast: REFUSALS[result.reason],
        alert: true,
        outcome: `refused:${result.reason}`,
        ...(signInLink !== undefined && { signInLink }),
      };
    }
    if (route.notify !== undefined) {
      await this.notify(
        route.notify,
        `✅ ${result.login} approved ${target.repo}#${target.pr}${result.title === "" ? "" : ` "${result.title}"`} from a message button${result.url === undefined ? "" : `\n${result.url}`}`,
      );
    }
    return {
      toast: `Approved #${target.pr} as @${result.login}.`,
      alert: false,
      outcome: "approved",
    };
  }

  /**
   * Tells whoever a github-user route names (`notify`) of a write made through
   * it. A failure is logged, never shown: the write is done.
   */
  async notify(notify: GithubActionNotify, text: string): Promise<void> {
    try {
      await this.#deps.apps.notify(notify, text);
    } catch (cause) {
      this.#deps.warn?.("github.notify_failed", "couldn't tell of a GitHub action", {
        target: notify === "owner" ? "owner" : String(notify),
        error: (cause as Error).message.slice(0, 120),
      });
    }
  }

  #sweep(now: number): void {
    for (const [key, until] of this.#armed) {
      if (until < now) {
        this.#armed.delete(key);
      }
    }
  }
}

/** The pull request a watch's post offers to approve, and the app whose sign-in does it. */
export interface WatchApprove {
  repo: string;
  pr: number;
  app: string;
}

/**
 * The Approve button under a deterministic post of the source, when the
 * repository's watch asks for one.
 */
export function watchApproveOf(
  github: GithubWatchConfig | undefined,
  item: unknown,
): WatchApprove | undefined {
  const event = item as Partial<WatchItemEvent> | null;
  if (event === null || typeof event !== "object" || typeof event.repo !== "string") {
    return undefined;
  }
  const entry = github?.repos.find((repo) => repo.repo === event.repo);
  const watch =
    entry !== undefined && typeof event.kind === "string" && typeof event.action === "string"
      ? watchForEvent(entry, githubEventName(event.kind, event.action))
      : entry;
  return watch?.approveButton !== undefined &&
    typeof event.number === "number" &&
    wantsApproveButton(watch, event as WatchItemEvent)
    ? { repo: event.repo, pr: event.number, app: watch.approveButton.app }
    : undefined;
}

/** The app's `github-user` route for a repository, if it has one. */
export function routeFor(
  app: AppInfo,
  repo: string,
): { repo: string; notify?: GithubActionNotify } | undefined {
  if (app.isolation === "sandbox") {
    return undefined;
  }
  for (const route of app.routes) {
    if (route.type === GITHUB_REPO_ROUTE.user && routeRepo(route.params) === repo) {
      const notify = route.params.notify;
      return {
        repo,
        ...((notify === "owner" || typeof notify === "number") && { notify }),
      };
    }
  }
  return undefined;
}
