/**
 * Approve buttons (`{text, approve: {repo, pr, app}}` in `buttons`): a button
 * under a Telegram message that approves a pull request as whoever presses it,
 * through the GitHub sign-in they made in an app's `github-user` route
 * (docs/apps.md#approve-buttons). The pull request's head is read with the
 * bot's token when the message goes out and kept with the button, so a press
 * approves only what the message showed. A press needs two taps within
 * {@link CONFIRM_MS}; the first only asks to tap again. Nothing here ever holds
 * a token: GithubUsers.approve uses the presser's own, inside the sidecar.
 */

import type { GithubActionNotify } from "../shared/apps.js";
import type { ApproveTarget, ButtonRows, ButtonSpec } from "../shared/buttons.js";
import {
  type GithubWatchConfig,
  type WatchItemEvent,
  wantsApproveButton,
} from "../shared/watch.js";
import type { AppRecord } from "./app-store.js";
import type { GithubProxy } from "./github-proxy.js";
import type { ApproveFailure, GithubUsers } from "./github-users.js";

/** How long the first tap of an Approve button waits for the second. */
export const CONFIRM_MS = 30_000;

/** What an Approve button needs from the apps (AppsService, or a fake in tests). */
export interface ApproveButtonsApps {
  get(id: string): AppRecord | undefined;
  readonly github: GithubProxy | Pick<GithubProxy, "allows" | "get"> | undefined;
  readonly githubUsers: GithubUsers | ApproveUsers | undefined;
  openerAccess(access: AppRecord["spec"]["access"], userId: number): Promise<unknown>;
  directLink(app: { id: string }, param?: string): string | undefined;
  notifyGithubAction(notify: GithubActionNotify, text: string): Promise<void>;
}

/** The part of GithubUsers an Approve button uses. */
export type ApproveUsers = Pick<GithubUsers, "approves" | "linkOf" | "approve">;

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
  not_allowed: "This bot doesn't allow approving (github.user-auth.actions).",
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

export class ApproveButtons {
  readonly #apps: () => ApproveButtonsApps | undefined;
  readonly #now: () => number;
  /** First taps waiting for the second: `<user>:<button>` → when they expire. */
  readonly #armed = new Map<string, number>();

  constructor(apps: () => ApproveButtonsApps | undefined, now: () => number = Date.now) {
    this.#apps = apps;
    this.#now = now;
  }

  /**
   * Reads the head of each Approve button's pull request (with the bot's token)
   * and checks the button can work: apps are set up, the bot allows
   * approving, the app exists and has a `github-user` route for that
   * repository. Throws an Error saying what is missing; rows without Approve
   * buttons come back as they are.
   */
  async resolve(rows: ButtonRows): Promise<ButtonRows> {
    if (!rows.some((row) => row.some((button) => "approve" in button))) {
      return rows;
    }
    const heads = new Map<string, string>();
    const out: ButtonRows = [];
    for (const row of rows) {
      const resolved: ButtonSpec[] = [];
      for (const button of row) {
        if (!("approve" in button)) {
          resolved.push(button);
          continue;
        }
        const target = button.approve;
        const key = `${target.repo}#${target.pr}`;
        let sha = heads.get(key);
        if (sha === undefined) {
          sha = await this.#head(target);
          heads.set(key, sha);
        }
        resolved.push({ text: button.text, approve: { ...target, sha } });
      }
      out.push(resolved);
    }
    return out;
  }

  async #head(target: ApproveTarget): Promise<string> {
    const apps = this.#apps();
    if (apps === undefined) {
      throw new Error("Approve buttons need Mini Apps, which aren't set up for this bot");
    }
    const users = apps.githubUsers;
    if (users === undefined || !users.approves) {
      throw new Error(
        "Approve buttons need github.user-auth with actions: [approve] in the bot's config",
      );
    }
    const app = apps.get(target.app);
    if (app === undefined || app.discardedAt !== undefined) {
      throw new Error(`there is no app ${target.app}`);
    }
    if (routeFor(app, target.repo) === undefined) {
      throw new Error(
        `app ${target.app} has no github-user route for ${target.repo}, so nobody could sign in for it`,
      );
    }
    const github = apps.github;
    if (github === undefined || !github.allows(target.repo)) {
      throw new Error(`the bot's github.repos doesn't list ${target.repo}`);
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

  /**
   * A press of an Approve button (`buttonId`) by `userId`. The presser must be
   * able to open the app; a first tap only arms the button for
   * {@link CONFIRM_MS}; the second approves as the presser, with their own
   * sign-in, at the head the message showed.
   */
  async press(input: {
    userId: number;
    buttonId: number;
    target: Required<ApproveTarget>;
  }): Promise<ApprovePressAnswer> {
    const { userId, target } = input;
    const apps = this.#apps();
    const users = apps?.githubUsers;
    if (apps === undefined || users === undefined) {
      return {
        toast: "GitHub sign-in isn't set up for this bot any more.",
        alert: true,
        outcome: "unavailable",
      };
    }
    const found = apps.get(target.app);
    const app = found?.discardedAt === undefined ? found : undefined;
    const route = app === undefined ? undefined : routeFor(app, target.repo);
    if (app === undefined || route === undefined) {
      return { toast: "The app behind this button is gone.", alert: true, outcome: "unavailable" };
    }
    if ((await apps.openerAccess(app.spec.access, userId)) === undefined) {
      return {
        toast: `Only people who may open ${app.title} can approve from here.`,
        alert: true,
        outcome: "no-access",
      };
    }
    const link = users.linkOf(userId);
    if (link === undefined || link.state !== "active") {
      this.#armed.delete(`${userId}:${input.buttonId}`);
      const signInLink = apps.directLink(app, `pr-${target.pr}`);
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
    const key = `${userId}:${input.buttonId}`;
    const now = this.#now();
    this.#sweep(now);
    const armed = this.#armed.get(key);
    if (armed === undefined || armed < now) {
      this.#armed.set(key, now + CONFIRM_MS);
      return {
        toast: `Tap Approve again within ${CONFIRM_MS / 1000} seconds to approve #${target.pr} as @${link.login}.`,
        alert: true,
        outcome: "armed",
      };
    }
    this.#armed.delete(key);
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
          ? apps.directLink(app, `pr-${target.pr}`)
          : undefined;
      return {
        toast: REFUSALS[result.reason],
        alert: true,
        outcome: `refused:${result.reason}`,
        ...(signInLink !== undefined && { signInLink }),
      };
    }
    if (route.notify !== undefined) {
      await apps.notifyGithubAction(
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

  #sweep(now: number): void {
    for (const [key, until] of this.#armed) {
      if (until < now) {
        this.#armed.delete(key);
      }
    }
  }
}

/**
 * The buttons under a watch's post of a pull request: the double-tap Approve
 * button, and (when the app has a direct link) a link that opens the app at
 * the pull request, for looking at it, or signing in, first.
 */
export function watchPostButtons(
  target: { repo: string; pr: number; app: string },
  link: string | undefined,
): { approve: ButtonRows; linkOnly: ButtonRows | undefined } {
  const linkRow: ButtonRows = link === undefined ? [] : [[{ text: "Open in app", url: link }]];
  return {
    approve: [[{ text: `✅ Approve #${target.pr}`, approve: { ...target } }], ...linkRow],
    linkOnly: linkRow.length === 0 ? undefined : linkRow,
  };
}

/** The pull request a watch's post offers to approve, and the app whose sign-in does it. */
export interface WatchApprove {
  repo: string;
  pr: number;
  app: string;
}

/**
 * The Approve button under a deterministic post of the GitHub extension's
 * source, when the repository's watch asks for one: the event is the
 * source's, its GitHub fields flat in it.
 */
export function watchApproveOf(
  github: GithubWatchConfig | undefined,
  item: unknown,
): WatchApprove | undefined {
  const event = item as Partial<WatchItemEvent> | null;
  if (event === null || typeof event !== "object" || typeof event.repo !== "string") {
    return undefined;
  }
  const watch = github?.repos.find((repo) => repo.repo === event.repo);
  return watch?.approveButton !== undefined &&
    typeof event.number === "number" &&
    wantsApproveButton(watch, event as WatchItemEvent)
    ? { repo: event.repo, pr: event.number, app: watch.approveButton.app }
    : undefined;
}

/** The app's `github-user` route for a repository, if it has one. */
function routeFor(
  app: AppRecord,
  repo: string,
): { repo: string; notify?: GithubActionNotify } | undefined {
  if (app.spec.isolation === "sandbox") {
    return undefined;
  }
  for (const route of Object.values(app.spec.routes)) {
    const handler = route.handler;
    if (handler.type === "github-user" && handler.repo.toLowerCase() === repo) {
      return handler;
    }
  }
  return undefined;
}
