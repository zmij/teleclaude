/**
 * GitHub sign-in for Mini Apps, phase 1 (docs/design/github-user-sign-in.md):
 * a person signs in to GitHub as themselves inside the Mini App, with the
 * GitHub App's web flow (authorization code + PKCE S256), and the switchboard
 * keeps their tokens, encrypted, so apps can ask for write actions in their
 * name (phase 2: `approve` and `comment`).
 *
 * Tokens exist in plain form only inside a Secret, for the length of a request
 * to GitHub. They never go into the store unencrypted, nor into logs, errors,
 * IPC or answers to the page. The client secret and the key are read from the
 * files the config names.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Secret } from "../../src/shared/config.js";
import type { GithubSignInApp, GithubUserAuthConfig } from "./access.js";
import type { GithubLinkState, GithubUserRow, GithubUserStore } from "./user-store.js";

/** GitHub's web origin (sign-in, token exchange) and API origin: the only hosts asked. */
export const GITHUB_WEB = "https://github.com";
export const GITHUB_API = "https://api.github.com";
/** A sign-in started and not finished within this long is void. */
export const SIGN_IN_TTL_MS = 10 * 60 * 1000;
/** Tokens this close to their expiry are refreshed before use. */
export const REFRESH_AHEAD_MS = 5 * 60 * 1000;
/** How long a person's write permission on a repository is remembered. */
export const CAN_WRITE_TTL_MS = 5 * 60 * 1000;
/** At most this many sign-ins wait at once (the oldest go first), and this many per person. */
const MAX_PENDING = 500;
const MAX_PENDING_PER_USER = 5;
/** How long a request to GitHub may take. */
const TIMEOUT_MS = 15_000;
/** The client secret is read again after this long (it may be rotated). */
const SECRET_REREAD_MS = 60_000;
const KEY_BYTES = 32;

/** Why a sign-in didn't complete (shown to the page as `#github=failed:<reason>`). */
export type SignInFailure =
  | "denied" // the person refused on GitHub
  | "expired" // unknown, used or expired state
  | "mismatch" // another session, person or app than the one that started it
  | "github" // GitHub refused the code or didn't answer
  | "unavailable"; // the client secret or the key couldn't be read

export interface StartedSignIn {
  /** GitHub's authorize URL, to navigate the page to. */
  url: string;
}

export interface MeAnswer {
  signedIn: boolean;
  login?: string;
  avatar?: string;
  /** The person's own push permission on the route's repository (signed in only). */
  canWrite?: boolean;
  /** The link expired (its refresh token was refused): sign in again. */
  expired?: boolean;
}

/** Writes a person may make through apps in a window (section 7 of the design). */
export const WRITE_LIMIT = { count: 10, windowMs: 60_000 };

/** Why an approval was refused (the page gets it as the error code). */
export type ApproveFailure =
  | "not_allowed" // the bot's user-auth.actions doesn't list the action
  | "not_signed_in"
  | "expired" // the sign-in ran out: sign in again
  | "rate_limited"
  | "not_found" // no such pull request (or the person can't see it)
  | "closed" // the pull request isn't open
  | "stale_head" // its head moved since the page showed it: reload it
  | "own_pr" // GitHub doesn't let people approve their own pull requests
  | "no_permission" // the person can't push to the repository
  | "github"; // GitHub refused or didn't answer

/** Why a comment was refused (the page gets it as the error code); approve's where they apply. */
export type CommentFailure = Exclude<ApproveFailure, "stale_head" | "own_pr"> | "body_not_allowed"; // the body isn't one of user-auth.comments

export type CommentResult =
  | { ok: true; login: string; title: string; url?: string }
  | { ok: false; reason: CommentFailure; retryAfter?: number };

export type ApproveResult =
  | { ok: true; login: string; title: string; url?: string }
  | { ok: false; reason: ApproveFailure; retryAfter?: number };

export interface GithubUsersDeps {
  config: GithubUserAuthConfig;
  store: GithubUserStore;
  /** Replaced in tests; never the real network there. */
  fetch?: typeof fetch;
  readFile?: (file: string) => Promise<Buffer>;
  /** Creates the key file (mode 600; fails if it exists). */
  createKeyFile?: (file: string, key: Buffer) => Promise<void>;
  now?: () => number;
  /** Logged: events and ids, never a token, a code or the state. */
  log?: (
    level: "info" | "warn",
    event: string,
    text: string,
    attributes: Record<string, string | number>,
  ) => void;
}

interface PendingSignIn {
  userId: number;
  app: string;
  /** The bot's GitHub App the person signs in through. */
  githubApp: string;
  sessionHash: string;
  redirectUri: string;
  returnTo: string;
  verifier: string;
  expiresAt: number;
}

interface TokenAnswer {
  accessToken: Secret;
  accessExpiresAt?: number;
  refreshToken?: Secret;
  refreshExpiresAt?: number;
}

export class GithubUsers {
  #deps: GithubUsersDeps;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #pending = new Map<string, PendingSignIn>();
  /** Refreshes in flight, per person: two requests never spend the same refresh token. */
  readonly #refreshing = new Map<number, Promise<Secret | undefined>>();
  readonly #canWrite = new Map<string, { value: boolean; at: number }>();
  /** Recent writes per person (times), for WRITE_LIMIT. */
  readonly #writes = new Map<number, number[]>();
  #key: Promise<Buffer | undefined> | undefined;
  /** Each sign-in App's client secret, by App name, re-read after a minute. */
  readonly #secrets = new Map<string, { value: Secret; at: number }>();

  constructor(deps: GithubUsersDeps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }

  /**
   * Takes a reloaded `user-auth` (its sign-in Apps and actions). Its key file
   * can't change live (the stored sign-ins are encrypted with it): false then,
   * and nothing changes.
   */
  update(config: GithubUsersDeps["config"]): boolean {
    if (config.keyFile !== this.#deps.config.keyFile) {
      return false;
    }
    this.#deps = { ...this.#deps, config };
    this.#secrets.clear();
    this.#canWrite.clear();
    return true;
  }

  /** The write actions apps may offer (`user-auth.actions`). */
  get actions(): readonly string[] {
    return this.#deps.config.actions;
  }

  /** The names of the bot's Apps people may sign in through. */
  get signInApps(): string[] {
    return this.#deps.config.apps.map((app) => app.name);
  }

  /**
   * The App a sign-in goes through: the one named (the page's choice), or,
   * named none, the bot's only sign-in App. Undefined with the reason when
   * there is no such App, or several to choose from.
   */
  signInApp(name?: string): { app: GithubSignInApp } | { reason: string } {
    const apps = this.#deps.config.apps;
    if (name !== undefined) {
      const app = apps.find((candidate) => candidate.name === name);
      return app === undefined
        ? {
            reason: `the bot has no GitHub App ${name} to sign in through (${this.signInApps.join(", ")})`,
          }
        : { app };
    }
    const [only] = apps;
    if (apps.length === 1 && only !== undefined) {
      return { app: only };
    }
    return {
      reason: `name the GitHub App to sign in through (githubApp): ${this.signInApps.join(", ")}`,
    };
  }

  /**
   * Starts a sign-in for a person in an app session: the authorize URL to
   * navigate to. The state is random, single-use, bound to the person, the
   * app and the session, and lives 10 minutes in memory only. `githubApp`
   * names the bot's App to sign in through (see signInApp).
   */
  start(input: {
    userId: number;
    app: string;
    githubApp: GithubSignInApp;
    sessionHash: string;
    redirectUri: string;
    returnTo: string;
  }): StartedSignIn {
    this.#prune();
    const mine = [...this.#pending.entries()].filter(([, entry]) => entry.userId === input.userId);
    for (const [state] of mine.slice(0, Math.max(0, mine.length - MAX_PENDING_PER_USER + 1))) {
      this.#pending.delete(state);
    }
    while (this.#pending.size >= MAX_PENDING) {
      const oldest = this.#pending.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#pending.delete(oldest);
    }
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const { githubApp, ...rest } = input;
    this.#pending.set(state, {
      ...rest,
      githubApp: githubApp.name,
      verifier,
      expiresAt: this.#now() + SIGN_IN_TTL_MS,
    });
    const url = new URL("/login/oauth/authorize", GITHUB_WEB);
    url.search = new URLSearchParams({
      client_id: githubApp.clientId,
      redirect_uri: input.redirectUri,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    this.#log("info", "github.signin.started", "a GitHub sign-in started", {
      user: input.userId,
      app: input.app,
    });
    return { url: url.toString() };
  }

  /**
   * Finishes a sign-in from the callback: the state is taken (once) and must
   * belong to this person, app and session; the code is redeemed with the
   * client secret and the PKCE verifier, and the person's GitHub account read.
   */
  async finish(input: {
    state: string;
    code?: string;
    error?: string;
    userId: number;
    app: string;
    sessionHash: string;
  }): Promise<
    | { ok: true; returnTo: string; login: string }
    | { ok: false; reason: SignInFailure; returnTo?: string }
  > {
    const pending = this.#take(input.state);
    if (pending === undefined) {
      return this.#failed("expired", input);
    }
    if (
      pending.userId !== input.userId ||
      pending.app !== input.app ||
      !sameText(pending.sessionHash, input.sessionHash)
    ) {
      return this.#failed("mismatch", input, pending.returnTo);
    }
    if (input.error !== undefined || input.code === undefined) {
      return this.#failed("denied", input, pending.returnTo);
    }
    const githubApp = this.#appNamed(pending.githubApp);
    const secret = githubApp === undefined ? undefined : await this.#clientSecret(githubApp);
    const key = await this.#keyBuffer();
    if (githubApp === undefined || secret === undefined || key === undefined) {
      return this.#failed("unavailable", input, pending.returnTo);
    }
    const tokens = await this.#exchange(
      {
        client_id: githubApp.clientId,
        client_secret: secret.reveal(),
        code: input.code,
        redirect_uri: pending.redirectUri,
        code_verifier: pending.verifier,
      },
      "code",
    );
    if (!tokens.ok) {
      return this.#failed("github", input, pending.returnTo);
    }
    const user = await this.#user(tokens.value.accessToken);
    if (user === undefined) {
      return this.#failed("github", input, pending.returnTo);
    }
    const now = this.#now();
    this.#deps.store.put({
      userId: input.userId,
      githubId: user.id,
      login: user.login,
      ...(user.avatar !== undefined && { avatar: user.avatar }),
      ...this.#sealed(key, input.userId, tokens.value),
      state: "active",
      createdAt: now,
      lastUsedAt: now,
      githubApp: githubApp.name,
    });
    this.#forgetCanWrite(input.userId);
    this.#log("info", "github.signin.done", "a person signed in to GitHub", {
      user: input.userId,
      app: input.app,
      login: user.login,
    });
    return { ok: true, returnTo: pending.returnTo, login: user.login };
  }

  /** The person's sign-in as an app may show it, and their write permission on `repo`. */
  /** Whether the bot lets people approve through it (`user-auth.actions`). */
  get approves(): boolean {
    return this.#deps.config.actions.includes("approve");
  }

  /** A person's link as stored (no token): its login and state; undefined when there is none. */
  linkOf(userId: number): { login: string; state: GithubLinkState } | undefined {
    const row = this.#deps.store.get(userId);
    return row === undefined ? undefined : { login: row.login, state: row.state };
  }

  async me(userId: number, repo: string): Promise<MeAnswer> {
    const row = this.#deps.store.get(userId);
    if (row === undefined || row.state === "pending") {
      return { signedIn: false };
    }
    const shown = { login: row.login, ...(row.avatar !== undefined && { avatar: row.avatar }) };
    if (row.state === "expired") {
      return { signedIn: false, expired: true, ...shown };
    }
    const token = await this.token(userId);
    if (token === undefined) {
      const now = this.#deps.store.get(userId);
      return now?.state === "expired"
        ? { signedIn: false, expired: true, ...shown }
        : { signedIn: false };
    }
    return { signedIn: true, ...shown, canWrite: await this.#canWriteTo(userId, repo, token) };
  }

  /**
   * The person's access token, refreshed first when it is due (under a
   * per-person lock); undefined when not signed in, expired or unreadable.
   * Phase 2's write actions use it.
   */
  async token(userId: number): Promise<Secret | undefined> {
    const running = this.#refreshing.get(userId);
    if (running !== undefined) {
      return running;
    }
    const row = this.#deps.store.get(userId);
    if (row === undefined || row.state !== "active") {
      return undefined;
    }
    const key = await this.#keyBuffer();
    if (key === undefined) {
      return undefined;
    }
    // Another request may have started a refresh while this one waited for the key.
    const started = this.#refreshing.get(userId);
    if (started !== undefined) {
      return started;
    }
    const current = this.#deps.store.get(userId);
    if (current === undefined || current.state !== "active") {
      return undefined;
    }
    const access = this.#open(key, userId, current.accessToken);
    if (access === undefined) {
      return undefined;
    }
    const now = this.#now();
    if (current.accessExpiresAt === undefined || current.accessExpiresAt - now > REFRESH_AHEAD_MS) {
      this.#deps.store.touch(userId, now);
      return access;
    }
    const refresh = this.#refresh(key, current).finally(() => {
      this.#refreshing.delete(userId);
    });
    this.#refreshing.set(userId, refresh);
    return refresh;
  }

  /**
   * Signs a person out: the link is deleted, and the grant revoked on GitHub
   * (which ends every token of the app for them). The link goes even when
   * GitHub can't be reached; that is logged.
   */
  async signOut(
    userId: number,
    why: "signed-out" | "lost-access" = "signed-out",
  ): Promise<boolean> {
    const row = this.#deps.store.get(userId);
    if (row === undefined) {
      return false;
    }
    const key = await this.#keyBuffer();
    const access = key === undefined ? undefined : this.#open(key, userId, row.accessToken);
    this.#deps.store.delete(userId);
    this.#forgetCanWrite(userId);
    const githubApp = this.#appOf(row);
    const secret = githubApp === undefined ? undefined : await this.#clientSecret(githubApp);
    let revoked = false;
    if (access !== undefined && githubApp !== undefined && secret !== undefined) {
      try {
        const response = await this.#fetch(
          new URL(`/applications/${encodeURIComponent(githubApp.clientId)}/grant`, GITHUB_API),
          {
            method: "DELETE",
            redirect: "error",
            signal: AbortSignal.timeout(TIMEOUT_MS),
            headers: {
              ...apiHeaders(),
              authorization: `Basic ${Buffer.from(`${githubApp.clientId}:${secret.reveal()}`).toString("base64")}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ access_token: access.reveal() }),
          },
        );
        await response.body?.cancel().catch(() => undefined);
        // 404: the grant was already gone (revoked on GitHub's settings page).
        revoked = response.status === 204 || response.status === 404;
      } catch (cause) {
        this.#log("warn", "github.signout.unrevoked", "GitHub didn't answer the revocation", {
          user: userId,
          error: (cause as Error).name,
        });
      }
    }
    this.#log("info", "github.signout", "a person's GitHub sign-in was removed", {
      user: userId,
      why,
      revoked: revoked ? "yes" : "no",
    });
    return true;
  }

  /**
   * Approves pull request `number` of `repo` as the person, at `sha` (the head
   * the page showed), with their own token (section 7 of the design): the bot
   * must allow `approve`; at most WRITE_LIMIT writes a minute per person; the
   * pull request must be open, its head still `sha`, its author not the
   * person, and the person must be able to push. Each attempt by a signed-in
   * person leaves an audit row and a log line, never a token.
   */
  async approve(input: {
    userId: number;
    app: string;
    repo: string;
    number: number;
    sha: string;
  }): Promise<ApproveResult> {
    if (!this.#deps.config.actions.includes("approve")) {
      return { ok: false, reason: "not_allowed" };
    }
    const writer = await this.#writer(input.userId);
    if (!writer.ok) {
      return writer;
    }
    const { token, row } = writer;
    const target = `pull/${input.number}@${input.sha}`;
    const done = (
      outcome: ApproveFailure | "approved",
      extra: { title?: string; url?: string } = {},
    ): ApproveResult => {
      this.#deps.store.recordAction({
        at: this.#now(),
        userId: input.userId,
        login: row.login,
        app: input.app,
        repo: input.repo,
        action: "approve",
        target,
        outcome,
      });
      this.#log(
        "info",
        "github.action",
        outcome === "approved" ? "a person approved a pull request" : "an approval was refused",
        {
          user: input.userId,
          login: row.login,
          app: input.app,
          repo: input.repo,
          pull: input.number,
          outcome,
        },
      );
      return outcome === "approved"
        ? {
            ok: true,
            login: row.login,
            title: extra.title ?? "",
            ...(extra.url !== undefined && { url: extra.url }),
          }
        : { ok: false, reason: outcome };
    };
    const [owner = "", name = ""] = input.repo.toLowerCase().split("/");
    const pullPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls/${input.number}`;
    let pull: {
      state?: unknown;
      title?: unknown;
      html_url?: unknown;
      head?: { sha?: unknown };
      user?: { id?: unknown };
    };
    try {
      const response = await this.#fetch(new URL(pullPath, GITHUB_API), {
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { ...apiHeaders(), authorization: `Bearer ${token.reveal()}` },
      });
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return done("not_found");
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        return done("github");
      }
      pull = (await response.json()) as typeof pull;
    } catch {
      return done("github");
    }
    const title = typeof pull.title === "string" ? pull.title.slice(0, 200) : "";
    const url = githubPageUrl(pull.html_url);
    if (pull.state !== "open") {
      return done("closed");
    }
    if (typeof pull.head?.sha !== "string" || pull.head.sha.toLowerCase() !== input.sha) {
      return done("stale_head");
    }
    if (pull.user?.id === row.githubId) {
      return done("own_pr");
    }
    if (!(await this.#canWriteTo(input.userId, input.repo, token))) {
      return done("no_permission");
    }
    try {
      const response = await this.#fetch(new URL(`${pullPath}/reviews`, GITHUB_API), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          ...apiHeaders(),
          authorization: `Bearer ${token.reveal()}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ event: "APPROVE", commit_id: input.sha }),
      });
      await response.body?.cancel().catch(() => undefined);
      if (response.status !== 200) {
        this.#log("warn", "github.action.refused", "GitHub refused the approval", {
          user: input.userId,
          pull: input.number,
          status: response.status,
        });
        return done("github");
      }
    } catch (cause) {
      this.#log("warn", "github.action.refused", "GitHub didn't answer the approval", {
        user: input.userId,
        pull: input.number,
        error: (cause as Error).name,
      });
      return done("github");
    }
    return done("approved", { title, ...(url !== undefined && { url }) });
  }

  /**
   * Comments `body` on issue or pull request `number` of `repo` as the person,
   * with their own token: the bot must allow `comment`, and `body` must equal
   * one of `user-auth.comments` (an empty list turns it off), so a page can
   * only post the answers the owner listed. As approve: at most WRITE_LIMIT
   * writes a minute per person, and the issue must be open; a locked one needs
   * the person's push permission, and GitHub refusing the comment with 403 (the
   * person, or the sign-in App without Issues write) is no_permission. Each
   * attempt by a signed-in person leaves an audit row and a log line, never a
   * token.
   */
  async comment(input: {
    userId: number;
    app: string;
    repo: string;
    number: number;
    body: string;
  }): Promise<CommentResult> {
    const { actions, comments } = this.#deps.config;
    if (!actions.includes("comment") || comments.length === 0) {
      return { ok: false, reason: "not_allowed" };
    }
    if (!comments.includes(input.body)) {
      // Not recorded: the audit table keeps only the texts the owner listed.
      return { ok: false, reason: "body_not_allowed" };
    }
    const writer = await this.#writer(input.userId);
    if (!writer.ok) {
      return writer;
    }
    const { token, row } = writer;
    const done = (
      outcome: CommentFailure | "commented",
      extra: { title?: string; url?: string } = {},
    ): CommentResult => {
      this.#deps.store.recordAction({
        at: this.#now(),
        userId: input.userId,
        login: row.login,
        app: input.app,
        repo: input.repo,
        action: "comment",
        target: `issue/${input.number}:${input.body}`,
        outcome,
      });
      this.#log(
        "info",
        "github.action",
        outcome === "commented" ? "a person commented" : "a comment was refused",
        {
          user: input.userId,
          login: row.login,
          app: input.app,
          repo: input.repo,
          issue: input.number,
          outcome,
        },
      );
      return outcome === "commented"
        ? {
            ok: true,
            login: row.login,
            title: extra.title ?? "",
            ...(extra.url !== undefined && { url: extra.url }),
          }
        : { ok: false, reason: outcome };
    };
    const [owner = "", name = ""] = input.repo.toLowerCase().split("/");
    const issuePath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${input.number}`;
    let issue: { state?: unknown; title?: unknown; html_url?: unknown; locked?: unknown };
    try {
      const response = await this.#fetch(new URL(issuePath, GITHUB_API), {
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { ...apiHeaders(), authorization: `Bearer ${token.reveal()}` },
      });
      // 410: the repository's issues are turned off.
      if (response.status === 404 || response.status === 410) {
        await response.body?.cancel().catch(() => undefined);
        return done("not_found");
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        return done("github");
      }
      issue = (await response.json()) as typeof issue;
    } catch {
      return done("github");
    }
    const title = typeof issue.title === "string" ? issue.title.slice(0, 200) : "";
    const issueUrl = githubPageUrl(issue.html_url);
    if (issue.state !== "open") {
      return done("closed");
    }
    // A locked conversation takes comments only from people with write access.
    if (issue.locked === true && !(await this.#canWriteTo(input.userId, input.repo, token))) {
      return done("no_permission");
    }
    let commentUrl: string | undefined;
    try {
      const response = await this.#fetch(new URL(`${issuePath}/comments`, GITHUB_API), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          ...apiHeaders(),
          authorization: `Bearer ${token.reveal()}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ body: input.body }),
      });
      if (response.status !== 201) {
        await response.body?.cancel().catch(() => undefined);
        this.#log("warn", "github.action.refused", "GitHub refused the comment", {
          user: input.userId,
          issue: input.number,
          status: response.status,
        });
        return done(response.status === 403 ? "no_permission" : "github");
      }
      const posted = (await response.json().catch(() => ({}))) as { html_url?: unknown };
      commentUrl = githubPageUrl(posted.html_url);
    } catch (cause) {
      this.#log("warn", "github.action.refused", "GitHub didn't answer the comment", {
        user: input.userId,
        issue: input.number,
        error: (cause as Error).name,
      });
      return done("github");
    }
    const url = commentUrl ?? issueUrl;
    return done("commented", { title, ...(url !== undefined && { url }) });
  }

  /**
   * A write's slot (WRITE_LIMIT a minute per person) and the person's token;
   * rate_limited, expired or not_signed_in when there is none. Only a
   * signed-in person takes a slot.
   */
  async #writer(
    userId: number,
  ): Promise<
    | { ok: true; token: Secret; row: GithubUserRow }
    | { ok: false; reason: "rate_limited" | "expired" | "not_signed_in"; retryAfter?: number }
  > {
    const now = this.#now();
    const recent = (this.#writes.get(userId) ?? []).filter((at) => now - at < WRITE_LIMIT.windowMs);
    if (recent.length >= WRITE_LIMIT.count) {
      this.#writes.set(userId, recent);
      const oldest = recent[0] ?? now;
      return {
        ok: false,
        reason: "rate_limited",
        retryAfter: Math.max(1, Math.ceil((oldest + WRITE_LIMIT.windowMs - now) / 1000)),
      };
    }
    const token = await this.token(userId);
    const row = this.#deps.store.get(userId);
    if (token === undefined || row === undefined) {
      return { ok: false, reason: row?.state === "expired" ? "expired" : "not_signed_in" };
    }
    recent.push(now);
    this.#writes.set(userId, recent);
    return { ok: true, token, row };
  }

  /** Signs out everyone who no longer has access to the bot. */
  async forgetWithoutAccess(hasAccess: (userId: number) => boolean): Promise<void> {
    for (const userId of this.#deps.store.userIds()) {
      if (!hasAccess(userId)) {
        await this.signOut(userId, "lost-access");
      }
    }
  }

  async #refresh(key: Buffer, row: GithubUserRow): Promise<Secret | undefined> {
    const now = this.#now();
    const refresh =
      row.refreshToken === undefined ? undefined : this.#open(key, row.userId, row.refreshToken);
    if (
      refresh === undefined ||
      (row.refreshExpiresAt !== undefined && row.refreshExpiresAt <= now)
    ) {
      this.#expire(row.userId, "the refresh token ran out");
      return undefined;
    }
    const githubApp = this.#appOf(row);
    if (githubApp === undefined) {
      // The App the person signed in through is no longer one of the bot's: sign in again.
      this.#expire(row.userId, "the GitHub App they signed in through is no longer configured");
      return undefined;
    }
    const secret = await this.#clientSecret(githubApp);
    if (secret === undefined) {
      return undefined;
    }
    const tokens = await this.#exchange(
      {
        client_id: githubApp.clientId,
        client_secret: secret.reveal(),
        grant_type: "refresh_token",
        refresh_token: refresh.reveal(),
      },
      "refresh",
    );
    if (!tokens.ok) {
      if (tokens.refused) {
        this.#expire(row.userId, "GitHub refused the refresh token");
      }
      return undefined;
    }
    this.#deps.store.put({
      ...row,
      ...this.#sealed(key, row.userId, {
        ...tokens.value,
        // GitHub always returns a new refresh token; keep the old one only if it didn't.
        ...(tokens.value.refreshToken === undefined && { refreshToken: refresh }),
      }),
      lastUsedAt: now,
    });
    this.#log("info", "github.token.refreshed", "a person's GitHub token was refreshed", {
      user: row.userId,
    });
    return tokens.value.accessToken;
  }

  #expire(userId: number, text: string): void {
    this.#deps.store.setState(userId, "expired");
    this.#forgetCanWrite(userId);
    this.#log("info", "github.signin.expired", text, { user: userId });
  }

  async #canWriteTo(userId: number, repo: string, token: Secret): Promise<boolean> {
    const cacheKey = `${userId}:${repo.toLowerCase()}`;
    const now = this.#now();
    const cached = this.#canWrite.get(cacheKey);
    if (cached !== undefined && now - cached.at < CAN_WRITE_TTL_MS) {
      return cached.value;
    }
    const [owner = "", name = ""] = repo.toLowerCase().split("/");
    try {
      const response = await this.#fetch(
        new URL(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, GITHUB_API),
        {
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { ...apiHeaders(), authorization: `Bearer ${token.reveal()}` },
        },
      );
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        // 404: the GitHub App isn't installed there, or the person can't see it.
        const value = false;
        this.#canWrite.set(cacheKey, { value, at: now });
        return value;
      }
      const body = (await response.json()) as { permissions?: { push?: unknown } };
      const value = body.permissions?.push === true;
      this.#canWrite.set(cacheKey, { value, at: now });
      return value;
    } catch {
      return false;
    }
  }

  #forgetCanWrite(userId: number): void {
    for (const key of [...this.#canWrite.keys()]) {
      if (key.startsWith(`${userId}:`)) {
        this.#canWrite.delete(key);
      }
    }
  }

  /** GitHub's token endpoint: a code or a refresh token for a pair of tokens. */
  async #exchange(
    form: Record<string, string>,
    kind: "code" | "refresh",
  ): Promise<{ ok: true; value: TokenAnswer } | { ok: false; refused: boolean }> {
    let response: Response;
    try {
      response = await this.#fetch(new URL("/login/oauth/access_token", GITHUB_WEB), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": "teleclaude",
        },
        body: new URLSearchParams(form).toString(),
      });
    } catch (cause) {
      this.#log("warn", "github.token.failed", `GitHub didn't answer the ${kind} exchange`, {
        error: (cause as Error).name,
      });
      return { ok: false, refused: false };
    }
    let body: Record<string, unknown> | undefined;
    try {
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      body = undefined;
    }
    const now = this.#now();
    const access = body?.access_token;
    if (
      response.status !== 200 ||
      typeof access !== "string" ||
      access === "" ||
      /\s/.test(access)
    ) {
      // GitHub answers 200 with {"error": "bad_verification_code" | "bad_refresh_token" | ...}.
      const code = typeof body?.error === "string" ? body.error : `status ${response.status}`;
      this.#log("warn", "github.token.refused", `GitHub refused the ${kind} exchange`, {
        error: code.slice(0, 64),
      });
      return {
        ok: false,
        refused: response.status === 200 && typeof body?.error === "string",
      };
    }
    const seconds = (value: unknown): number | undefined =>
      typeof value === "number" && Number.isFinite(value) && value > 0 ? value * 1000 : undefined;
    const accessIn = seconds(body?.expires_in);
    const refreshIn = seconds(body?.refresh_token_expires_in);
    const refresh = body?.refresh_token;
    return {
      ok: true,
      value: {
        accessToken: new Secret(access),
        ...(accessIn !== undefined && { accessExpiresAt: now + accessIn }),
        ...(typeof refresh === "string" && refresh !== "" && { refreshToken: new Secret(refresh) }),
        ...(refreshIn !== undefined && { refreshExpiresAt: now + refreshIn }),
      },
    };
  }

  async #user(token: Secret): Promise<{ id: number; login: string; avatar?: string } | undefined> {
    try {
      const response = await this.#fetch(new URL("/user", GITHUB_API), {
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { ...apiHeaders(), authorization: `Bearer ${token.reveal()}` },
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        this.#log("warn", "github.user.failed", "GitHub didn't tell who signed in", {
          status: response.status,
        });
        return undefined;
      }
      const body = (await response.json()) as {
        id?: unknown;
        login?: unknown;
        avatar_url?: unknown;
      };
      if (
        typeof body.id !== "number" ||
        typeof body.login !== "string" ||
        !/^[A-Za-z0-9-]{1,39}$/.test(body.login)
      ) {
        return undefined;
      }
      const avatar =
        typeof body.avatar_url === "string" && body.avatar_url.startsWith("https://")
          ? body.avatar_url
          : undefined;
      return { id: body.id, login: body.login, ...(avatar !== undefined && { avatar }) };
    } catch (cause) {
      this.#log("warn", "github.user.failed", "GitHub didn't answer", {
        error: (cause as Error).name,
      });
      return undefined;
    }
  }

  #take(state: string): PendingSignIn | undefined {
    this.#prune();
    const pending = this.#pending.get(state);
    this.#pending.delete(state);
    return pending;
  }

  #prune(): void {
    const now = this.#now();
    for (const [state, entry] of this.#pending) {
      if (entry.expiresAt <= now) {
        this.#pending.delete(state);
      }
    }
  }

  #failed(
    reason: SignInFailure,
    input: { userId: number; app: string },
    returnTo?: string,
  ): { ok: false; reason: SignInFailure; returnTo?: string } {
    this.#log("info", "github.signin.failed", `a GitHub sign-in didn't complete: ${reason}`, {
      user: input.userId,
      app: input.app,
      reason,
    });
    return { ok: false, reason, ...(returnTo !== undefined && { returnTo }) };
  }

  /** Encrypts a token pair for the store. */
  #sealed(
    key: Buffer,
    userId: number,
    tokens: TokenAnswer,
  ): Pick<GithubUserRow, "accessToken" | "accessExpiresAt" | "refreshToken" | "refreshExpiresAt"> {
    return {
      accessToken: seal(key, userId, tokens.accessToken),
      ...(tokens.accessExpiresAt !== undefined && { accessExpiresAt: tokens.accessExpiresAt }),
      ...(tokens.refreshToken !== undefined && {
        refreshToken: seal(key, userId, tokens.refreshToken),
      }),
      ...(tokens.refreshExpiresAt !== undefined && { refreshExpiresAt: tokens.refreshExpiresAt }),
    };
  }

  /** Decrypts a stored token; a link that doesn't open (another key) is dropped. */
  #open(key: Buffer, userId: number, sealed: string): Secret | undefined {
    const opened = open(key, userId, sealed);
    if (opened === undefined) {
      this.#deps.store.delete(userId);
      this.#forgetCanWrite(userId);
      this.#log(
        "warn",
        "github.signin.unreadable",
        "a stored GitHub sign-in couldn't be decrypted; dropped",
        {
          user: userId,
        },
      );
    }
    return opened;
  }

  /** The sign-in App of that name, if it is still one of the bot's. */
  #appNamed(name: string): GithubSignInApp | undefined {
    return this.#deps.config.apps.find((app) => app.name === name);
  }

  /**
   * The App a stored link was made through. Links from before Apps had names
   * carry none: they were made through the bot's one sign-in App, the first.
   */
  #appOf(row: GithubUserRow): GithubSignInApp | undefined {
    return row.githubApp === undefined ? this.#deps.config.apps[0] : this.#appNamed(row.githubApp);
  }

  async #clientSecret(app: GithubSignInApp): Promise<Secret | undefined> {
    const now = this.#now();
    const cached = this.#secrets.get(app.name);
    if (cached !== undefined && now - cached.at < SECRET_REREAD_MS) {
      return cached.value;
    }
    try {
      const raw = (await (this.#deps.readFile ?? readFile)(app.clientSecretFile))
        .toString("utf8")
        .trim();
      if (raw === "" || /\s/.test(raw)) {
        throw Object.assign(new Error("empty"), { name: "Empty" });
      }
      const value = new Secret(raw);
      this.#secrets.set(app.name, { value, at: now });
      return value;
    } catch (cause) {
      // Only the error's kind: the file's contents are the secret.
      this.#log("warn", "github.secret.failed", "the GitHub App's client secret couldn't be read", {
        error: (cause as Error).name,
        app: app.name,
      });
      return undefined;
    }
  }

  /** The encryption key, read once; created (mode 600) when the file doesn't exist. */
  #keyBuffer(): Promise<Buffer | undefined> {
    this.#key ??= this.#loadKey().then((key) => {
      if (key === undefined) {
        // Try again on the next request (the file may be fixed meanwhile).
        this.#key = undefined;
      }
      return key;
    });
    return this.#key;
  }

  async #loadKey(): Promise<Buffer | undefined> {
    const file = this.#deps.config.keyFile;
    const read = this.#deps.readFile ?? readFile;
    try {
      const key = await read(file);
      if (key.length !== KEY_BYTES) {
        this.#log("warn", "github.key.failed", `the key file must hold ${KEY_BYTES} bytes`, {});
        return undefined;
      }
      return key;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") {
        this.#log("warn", "github.key.failed", "the key file couldn't be read", {
          error: (cause as Error).name,
        });
        return undefined;
      }
    }
    const key = randomBytes(KEY_BYTES);
    try {
      await (this.#deps.createKeyFile ?? createKeyFile)(file, key);
    } catch (cause) {
      this.#log("warn", "github.key.failed", "the key file couldn't be created", {
        error: (cause as Error).name,
      });
      return undefined;
    }
    // Links encrypted under a key that is gone can't be read any more.
    if (this.#deps.store.userIds().length > 0) {
      this.#deps.store.clear();
      this.#log("warn", "github.key.created", "a new key: stored GitHub sign-ins were dropped", {});
    } else {
      this.#log("info", "github.key.created", "created the key for GitHub sign-ins", {});
    }
    return key;
  }

  #log(
    level: "info" | "warn",
    event: string,
    text: string,
    attributes: Record<string, string | number>,
  ): void {
    this.#deps.log?.(level, event, text, attributes);
  }
}

/** A page on github.com GitHub named (html_url); undefined for anything else. */
function githubPageUrl(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith(`${GITHUB_WEB}/`) ? value : undefined;
}

function apiHeaders(): Record<string, string> {
  return {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "teleclaude",
  };
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** AES-256-GCM with a fresh nonce; the user id is associated data. base64url(nonce|tag|data). */
export function seal(key: Buffer, userId: number, value: Secret): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(`github-user:${userId}`));
  const data = Buffer.concat([cipher.update(value.reveal(), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64url");
}

export function open(key: Buffer, userId: number, sealed: string): Secret | undefined {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 29) {
      return undefined;
    }
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(`github-user:${userId}`));
    decipher.setAuthTag(raw.subarray(12, 28));
    const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString(
      "utf8",
    );
    return new Secret(text);
  } catch {
    return undefined;
  }
}

async function createKeyFile(file: string, key: Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  // wx: never overwrite a key that appeared meanwhile.
  await writeFile(file, key, { mode: 0o600, flag: "wx" });
}
