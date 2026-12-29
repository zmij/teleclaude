/**
 * The GitHub extension's Mini App route types and pages:
 *
 * - `github` (#186): `_tc/api/<route>/<path>?<query>`, one read-only GitHub
 *   REST read of the route's repository, asked with the bot's token (which
 *   never reaches the page). Without a token: 503, so the page can fall back
 *   to asking GitHub itself.
 * - `github-user` (docs/design/github-user-sign-in.md): `GET me`, `POST start`,
 *   `POST signout`, `POST pulls/<n>/approve` and `POST issues/<n>/comments`,
 *   as the person signed in to GitHub. The person's tokens stay in the
 *   switchboard.
 * - `_tc/github/callback`, where GitHub sends the person back, and
 *   `_tc/github/finish`, the callback page's POST with the app session.
 */

import { randomBytes } from "node:crypto";
import type {
  AppContext,
  AppPageDefinition,
  AppRouteAnswer,
  AppRouteRequest,
  AppRouteTypeDefinition,
} from "../../src/extension-sdk/index.js";
import { GITHUB_REPO } from "./access.js";
import type { ApproveButtons } from "./approve.js";
import { escapeHtml, layoutPage } from "./page.js";
import type { GithubProxy } from "./proxy.js";
import type { ApproveFailure, CommentFailure, GithubUsers } from "./users.js";

/** The route types' names. */
export const GITHUB_REPO_ROUTE = { read: "github", user: "github-user" } as const;

/** Sign-ins per person (or address) a minute, as the apps' own sign-in. */
const AUTH_RATE = { count: 20, windowMs: 60_000 };

/** A path inside an app (the `return` of a sign-in). */
const REQUEST_PATH = /^(\/[A-Za-z0-9._~-]+)*\/?$/;

/** The route's repository, lower-case; undefined when its params name none. */
export function routeRepo(params: Record<string, unknown>): string | undefined {
  return typeof params.repo === "string" ? params.repo.toLowerCase() : undefined;
}

export interface GithubRoutesDeps {
  proxy: () => GithubProxy | undefined;
  users: () => GithubUsers | undefined;
  approve: ApproveButtons;
  push: (
    appId: string,
    event: { channel: string; type: string; data?: unknown; audience?: { userId?: number } },
  ) => void;
}

function checkRepo(params: Record<string, unknown>, known: string[]): string[] {
  const problems: string[] = [];
  const unknown = Object.keys(params).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    problems.push(`unknown ${unknown.join(", ")} (type, ${known.join(", ")})`);
  }
  if (typeof params.repo !== "string" || !GITHUB_REPO.test(params.repo)) {
    problems.push("repo must be the owner/name of a GitHub repository");
  }
  return problems;
}

/** The `github` route type: reads through the bot's token. */
export function githubReadRoute(deps: GithubRoutesDeps): AppRouteTypeDefinition {
  return {
    type: GITHUB_REPO_ROUTE.read,
    methods: ["GET"],
    check: (params) => checkRepo(params, ["repo"]),
    handle: async (request) => {
      const proxy = deps.proxy();
      if (proxy === undefined) {
        return failure(503, "unavailable", "the bot has no GitHub token configured");
      }
      const repo = routeRepo(request.route.params) ?? "";
      const answer = await proxy.get(
        repo,
        request.path.filter((part, at) => !(part === "" && at === request.path.length - 1)),
        request.query,
        request.headers["if-none-match"],
      );
      if (answer.status === 304) {
        return { status: 304, headers: answer.headers };
      }
      if (answer.status === 200) {
        return {
          status: 200,
          body: answer.body,
          contentType: "application/json; charset=utf-8",
          headers: answer.headers,
        };
      }
      return failure(answer.status, answer.code, answer.message, answer.headers);
    },
  };
}

/** The `github-user` route type: the person's own GitHub sign-in. */
export function githubUserRoute(deps: GithubRoutesDeps): AppRouteTypeDefinition {
  return {
    type: GITHUB_REPO_ROUTE.user,
    methods: ["GET", "POST"],
    check: (params) => {
      const problems = checkRepo(params, ["repo", "notify"]);
      const notify = params.notify;
      if (
        notify !== undefined &&
        notify !== "owner" &&
        !(typeof notify === "number" && Number.isSafeInteger(notify) && notify !== 0)
      ) {
        problems.push('notify must be "owner" or a chat id');
      }
      return problems;
    },
    handle: (request) => userRoute(deps, request),
  };
}

async function userRoute(
  deps: GithubRoutesDeps,
  request: AppRouteRequest,
): Promise<AppRouteAnswer> {
  const repo = routeRepo(request.route.params) ?? "";
  const users = deps.users();
  if (users === undefined) {
    return failure(503, "unavailable", "the bot has no GitHub sign-in configured");
  }
  const app = request.app;
  if (app.isolation === "sandbox") {
    return failure(404, "not_found", "GitHub sign-in isn't available to sandboxed apps yet");
  }
  const person = request.person;
  if (person?.session === undefined) {
    return failure(403, "forbidden", "sign in to the app first");
  }
  if (!(deps.proxy()?.allows(repo) ?? false)) {
    return failure(403, "forbidden", "the bot doesn't allow apps that repository");
  }
  const method = request.method;
  const action = request.path.join("/");
  if (action === "me") {
    if (method !== "GET") {
      return failure(405, "bad_request", "me answers GET");
    }
    return { status: 200, json: await users.me(person.userId, repo) };
  }
  if ((action === "start" || action === "signout") && method !== "POST") {
    return failure(405, "bad_request", `${action} answers POST`);
  }
  if (action === "start") {
    const body = request.body as { return?: unknown; githubApp?: unknown } | null | undefined;
    const asked = body?.return;
    const returnTo = asked === undefined ? app.mountPath : returnPathOf(asked, app.mountPath);
    if (returnTo === undefined) {
      return failure(
        400,
        "bad_request",
        `return must be a path inside ${app.mountPath}, without a fragment`,
      );
    }
    // Which of the bot's GitHub Apps the person signs in through is the page's choice;
    // with none named, the bot's only sign-in App.
    const named = body?.githubApp;
    if (named !== undefined && typeof named !== "string") {
      return failure(
        400,
        "bad_request",
        "githubApp must be the name of one of the bot's GitHub Apps",
      );
    }
    const chosen = users.signInApp(named);
    if ("reason" in chosen) {
      return failure(400, "bad_request", chosen.reason);
    }
    const started = users.start({
      userId: person.userId,
      app: app.id,
      githubApp: chosen.app,
      sessionHash: person.session,
      redirectUri: `${app.url}_tc/github/callback`,
      returnTo,
    });
    return { status: 200, json: { url: started.url } };
  }
  if (action === "signout") {
    await users.signOut(person.userId);
    deps.push(app.id, {
      channel: "user",
      type: "github.signed-out",
      data: {},
      audience: { userId: person.userId },
    });
    return { status: 200, json: { signedIn: false } };
  }
  const approve = /^pulls\/([1-9][0-9]{0,9})\/approve$/.exec(action);
  if (approve !== null) {
    if (method !== "POST") {
      return failure(405, "bad_request", "approve answers POST");
    }
    const sha = (request.body as { sha?: unknown } | null | undefined)?.sha;
    if (typeof sha !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) {
      return failure(
        400,
        "bad_request",
        "sha must be the pull request's head commit the page showed",
      );
    }
    const number = Number(approve[1]);
    const result = await users.approve({
      userId: person.userId,
      app: app.id,
      repo,
      number,
      sha: sha.toLowerCase(),
    });
    if (!result.ok) {
      const [status, text] = APPROVE_REFUSALS[result.reason];
      return failure(
        status,
        result.reason,
        text,
        result.retryAfter !== undefined ? { "retry-after": String(result.retryAfter) } : {},
      );
    }
    const notify = request.route.params.notify;
    if (notify === "owner" || typeof notify === "number") {
      await deps.approve.notify(
        notify,
        `✅ ${result.login} approved ${repo}#${number}${result.title === "" ? "" : ` "${result.title}"`} in ${app.title}${result.url === undefined ? "" : `\n${result.url}`}`,
      );
    }
    return {
      status: 200,
      json: {
        approved: true,
        login: result.login,
        ...(result.url !== undefined && { url: result.url }),
      },
    };
  }
  const comment = /^issues\/([1-9][0-9]{0,9})\/comments$/.exec(action);
  if (comment !== null) {
    if (method !== "POST") {
      return failure(405, "bad_request", "comments answers POST");
    }
    const body = (request.body as { body?: unknown } | null | undefined)?.body;
    if (typeof body !== "string" || body === "") {
      return failure(400, "bad_request", "body must be the comment's text");
    }
    const number = Number(comment[1]);
    const result = await users.comment({ userId: person.userId, app: app.id, repo, number, body });
    if (!result.ok) {
      const [status, text] = COMMENT_REFUSALS[result.reason];
      return failure(
        status,
        result.reason,
        text,
        result.retryAfter !== undefined ? { "retry-after": String(result.retryAfter) } : {},
      );
    }
    const notify = request.route.params.notify;
    if (notify === "owner" || typeof notify === "number") {
      await deps.approve.notify(
        notify,
        `💬 ${result.login} commented ${JSON.stringify(body)} on ${repo}#${number}${result.title === "" ? "" : ` "${result.title}"`} in ${app.title}${result.url === undefined ? "" : `\n${result.url}`}`,
      );
    }
    return {
      status: 200,
      json: {
        commented: true,
        login: result.login,
        ...(result.url !== undefined && { url: result.url }),
      },
    };
  }
  return failure(
    404,
    "not_found",
    "github-user routes answer me, start, signout, pulls/<n>/approve and issues/<n>/comments",
  );
}

/**
 * `<mount>_tc/github/callback?code=&state=`: where GitHub sends the person
 * back. Answered without a session check by a small page that posts the code
 * and state to `_tc/github/finish` from the app's own origin, so the app's
 * session cookie (even a SameSite=Strict one, which a cross-site redirect
 * wouldn't carry) goes along, and the sign-in is checked against the session
 * that started it. The code is taken out of the address first.
 */
export function callbackPage(botName: string): AppPageDefinition {
  return {
    path: "callback",
    session: false,
    handle: async (request) => {
      const app = request.app;
      const finish = `${app.mountPath}_tc/github/finish`;
      const nonce = randomBytes(16).toString("base64");
      const script =
        `<script nonce="${nonce}">(function(){` +
        `var p=document.getElementById("m"),q=new URLSearchParams(location.search);` +
        `var body={state:q.get("state")||""};` +
        `if(q.get("code"))body.code=q.get("code");if(q.get("error"))body.error=q.get("error");` +
        `try{history.replaceState(null,"",location.pathname);}catch(e){}` +
        `var home=${JSON.stringify(app.mountPath)};` +
        `function back(to,reason){location.replace((to||home)+(reason?"#github=failed:"+reason:""));}` +
        `if(!body.state){back(home,"expired");return;}` +
        `fetch(${JSON.stringify(finish)},{method:"POST",credentials:"same-origin",` +
        `headers:{"Content-Type":"application/json","X-Teleclaude":"1"},body:JSON.stringify(body)})` +
        `.then(function(r){return r.json().then(function(b){` +
        `if(r.ok&&b&&b.return){back(b.return);}` +
        `else if(r.status===401){p.textContent="The app's session ended. Open the app again from Telegram and sign in to GitHub once more.";}` +
        `else{back(b&&b.return,(b&&b.reason)||"github");}});})` +
        `.catch(function(){p.textContent="Signing in failed; go back to the app and try again.";});})();</script>`;
      const body = layoutPage({
        botName,
        body:
          `<h1>Signing in to GitHub</h1>` +
          `<p id="m">Signing in to GitHub…</p>` +
          `<p class="muted">The bot takes you back to ${escapeHtml(app.title)} in a moment.</p>`,
        scripts: script,
      });
      return {
        status: 200,
        body,
        contentType: "text/html; charset=utf-8",
        headers: {
          "cache-control": "no-store",
          "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src ${originOf(app)}${finish}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors https://web.telegram.org https://*.telegram.org`,
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        },
      };
    },
  };
}

/** `_tc/github/finish`: the callback page's POST, with the app session. */
export function finishPage(deps: GithubRoutesDeps): AppPageDefinition {
  return {
    path: "finish",
    session: true,
    methods: ["POST"],
    rate: AUTH_RATE,
    handle: async (request) => {
      const users = deps.users();
      const person = request.person;
      if (users === undefined || person?.session === undefined) {
        return failure(404, "not_found", "no GitHub sign-in here");
      }
      const value = (request.body ?? {}) as { state?: unknown; code?: unknown; error?: unknown };
      const text = (field: unknown): string | undefined =>
        typeof field === "string" && /^[A-Za-z0-9._~-]{1,512}$/.test(field) ? field : undefined;
      const state = text(value.state);
      if (state === undefined) {
        return { status: 400, json: { reason: "expired" } };
      }
      const code = text(value.code);
      const refused = value.error === undefined ? undefined : (text(value.error) ?? "error");
      const outcome = await users.finish({
        state,
        ...(code !== undefined && { code }),
        ...(refused !== undefined && { error: refused }),
        userId: person.userId,
        app: request.app.id,
        sessionHash: person.session,
      });
      if (!outcome.ok) {
        return {
          status: outcome.reason === "unavailable" || outcome.reason === "github" ? 502 : 400,
          json: {
            reason: outcome.reason,
            ...(outcome.returnTo !== undefined && { return: outcome.returnTo }),
          },
        };
      }
      deps.push(request.app.id, {
        channel: "user",
        type: "github.signed-in",
        data: { login: outcome.login },
        audience: { userId: person.userId },
      });
      return { status: 200, json: { return: outcome.returnTo, login: outcome.login } };
    },
  };
}

/** The status and text for each reason an approval is refused; the reason is the error code. */
export const APPROVE_REFUSALS: Record<ApproveFailure, [number, string]> = {
  not_allowed: [403, "the bot doesn't allow apps to approve (extensions.github.user-auth.actions)"],
  not_signed_in: [401, "sign in to GitHub first"],
  expired: [401, "the GitHub sign-in ran out: sign in again"],
  rate_limited: [429, "too many approvals: wait a minute"],
  not_found: [404, "no such pull request"],
  closed: [409, "the pull request isn't open"],
  stale_head: [409, "the pull request changed since it was shown: reload it"],
  own_pr: [409, "GitHub doesn't let you approve your own pull request"],
  no_permission: [403, "you can't push to this repository"],
  github: [502, "GitHub refused the approval or didn't answer"],
};

/** The status and text for each reason a comment is refused; the reason is the error code. */
export const COMMENT_REFUSALS: Record<CommentFailure, [number, string]> = {
  not_allowed: [
    403,
    "the bot doesn't allow apps to comment (extensions.github.user-auth.actions and comments)",
  ],
  body_not_allowed: [
    403,
    "the bot doesn't allow that comment (extensions.github.user-auth.comments)",
  ],
  not_signed_in: [401, "sign in to GitHub first"],
  expired: [401, "the GitHub sign-in ran out: sign in again"],
  rate_limited: [429, "too many writes: wait a minute"],
  not_found: [404, "no such issue or pull request"],
  closed: [409, "the issue or pull request isn't open"],
  no_permission: [403, "you can't comment there"],
  github: [502, "GitHub refused the comment or didn't answer"],
};

function failure(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): AppRouteAnswer {
  return { status, json: { error: { code, message } }, headers };
}

function originOf(app: AppContext): string {
  return new URL(app.url).origin;
}

function returnPathOf(value: unknown, mountPath: string): string | undefined {
  if (typeof value !== "string" || value.length > 1024 || !value.startsWith(mountPath)) {
    return undefined;
  }
  const [pathPart = "", query, ...more] = value.split("?");
  if (
    more.length > 0 ||
    !REQUEST_PATH.test(pathPart) ||
    pathPart.split("/").some((part) => part === "." || part === "..") ||
    (query !== undefined && !/^[A-Za-z0-9._~=&%+-]*$/.test(query))
  ) {
    return undefined;
  }
  return value;
}
