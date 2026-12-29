import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeGithub } from "../../test/fixtures/fake-github.js";
import { type GithubUserAuthConfig, parseGithubAccess } from "./access.js";
import { GITHUB_USERS_SCHEMA, GithubUserStore } from "./user-store.js";
import { GithubUsers, REFRESH_AHEAD_MS, SIGN_IN_TTL_MS } from "./users.js";

/** The extension's sign-ins database, as index.ts opens it. */
function openStore(file: string): { githubUsers: GithubUserStore; close: () => void } {
  const db = new DatabaseSync(file);
  db.exec(GITHUB_USERS_SCHEMA);
  return { githubUsers: new GithubUserStore(db), close: () => db.close() };
}

const T0 = Date.parse("2026-12-12T10:00:00Z");
const PERSON = 42;
const SESSION = "a".repeat(64);
const REDIRECT = "https://apps.example.test/tlc/board/_tc/github/callback";

let root: string;
let store: ReturnType<typeof openStore>;
let clock: { now: number };
let github: FakeGithub;
let logs: string[];

function signInApp() {
  return {
    name: "teleclaude",
    clientId: "Iv23liFAKEFAKE00",
    clientSecretFile: path.join(root, "secret"),
  };
}

function users(config: Partial<GithubUserAuthConfig> = {}): GithubUsers {
  return new GithubUsers({
    config: {
      apps: [signInApp()],
      keyFile: path.join(root, "keys", "github-user-key"),
      actions: ["approve"],
      comments: [],
      ...config,
    },
    store: store.githubUsers,
    fetch: github.fetch,
    now: () => clock.now,
    log: (level, event, text, attributes) =>
      logs.push(`${level} ${event} ${text} ${JSON.stringify(attributes)}`),
  });
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "gh-users-"));
  await writeFile(path.join(root, "secret"), "fake-client-secret\n", { mode: 0o600 });
  store = openStore(path.join(root, "bot.sqlite"));
  clock = { now: T0 };
  github = new FakeGithub(() => clock.now);
  logs = [];
});

afterEach(async () => {
  store.close();
  await rm(root, { recursive: true, force: true });
});

async function signIn(service: GithubUsers, user = 7001) {
  const { url } = service.start({
    userId: PERSON,
    app: "board",
    sessionHash: SESSION,
    redirectUri: REDIRECT,
    githubApp: signInApp(),
    returnTo: "/tlc/board/",
  });
  const back = github.authorize(url, user);
  return service.finish({
    state: back.state,
    code: back.code,
    userId: PERSON,
    app: "board",
    sessionHash: SESSION,
  });
}

describe("GitHub sign-in", () => {
  it("signs a person in with PKCE and keeps their tokens encrypted under a key file it creates", async () => {
    const service = users();
    const { url } = service.start({
      userId: PERSON,
      app: "board",
      sessionHash: SESSION,
      redirectUri: REDIRECT,
      githubApp: signInApp(),
      returnTo: "/tlc/board/?tab=prs",
    });
    const query = new URL(url).searchParams;
    expect(query.get("client_id")).toBe("Iv23liFAKEFAKE00");
    expect(query.get("redirect_uri")).toBe(REDIRECT);
    expect(query.get("code_challenge_method")).toBe("S256");
    expect(query.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const back = github.authorize(url);
    expect(
      await service.finish({
        state: back.state,
        code: back.code,
        userId: PERSON,
        app: "board",
        sessionHash: SESSION,
      }),
    ).toEqual({ ok: true, returnTo: "/tlc/board/?tab=prs", login: "octo7001" });
    expect(await service.me(PERSON, "zmij/teleclaude")).toEqual({
      signedIn: true,
      login: "octo7001",
      avatar: "https://avatars.example.test/7001",
      canWrite: true,
    });
    const key = path.join(root, "keys", "github-user-key");
    expect((await readFile(key)).length).toBe(32);
    expect((await stat(key)).mode & 0o777).toBe(0o600);
    // The database holds ciphertext only.
    store.close();
    const db = new DatabaseSync(path.join(root, "bot.sqlite"), { readOnly: true });
    const dump = JSON.stringify(db.prepare("SELECT * FROM github_users").all());
    db.close();
    store = openStore(path.join(root, "bot.sqlite"));
    for (const token of github.liveTokens) {
      expect(dump).not.toContain(token);
      expect(logs.join("\n")).not.toContain(token);
    }
    expect(dump).toContain("octo7001");
  });

  it("uses a state once, for the session, person and app that started it, for ten minutes", async () => {
    const service = users();
    const start = () =>
      service.start({
        userId: PERSON,
        app: "board",
        sessionHash: SESSION,
        redirectUri: REDIRECT,
        githubApp: signInApp(),
        returnTo: "/tlc/board/",
      });
    const first = github.authorize(start().url);
    expect(
      await service.finish({
        state: first.state,
        code: first.code,
        userId: PERSON,
        app: "board",
        sessionHash: "b".repeat(64),
      }),
    ).toMatchObject({ ok: false, reason: "mismatch" });
    // Taken by the failed attempt: no second try with it.
    expect(
      await service.finish({
        state: first.state,
        code: first.code,
        userId: PERSON,
        app: "board",
        sessionHash: SESSION,
      }),
    ).toMatchObject({ ok: false, reason: "expired" });
    const other = github.authorize(start().url);
    expect(
      await service.finish({
        state: other.state,
        code: other.code,
        userId: PERSON + 1,
        app: "board",
        sessionHash: SESSION,
      }),
    ).toMatchObject({ ok: false, reason: "mismatch" });
    const late = github.authorize(start().url);
    clock.now += SIGN_IN_TTL_MS + 1;
    expect(
      await service.finish({
        state: late.state,
        code: late.code,
        userId: PERSON,
        app: "board",
        sessionHash: SESSION,
      }),
    ).toMatchObject({ ok: false, reason: "expired" });
    const refused = github.authorize(start().url);
    expect(
      await service.finish({
        state: refused.state,
        error: "access_denied",
        userId: PERSON,
        app: "board",
        sessionHash: SESSION,
      }),
    ).toEqual({ ok: false, reason: "denied", returnTo: "/tlc/board/" });
    expect(await service.me(PERSON, "zmij/teleclaude")).toEqual({ signedIn: false });
  });

  it("refuses a code redeemed with another verifier or redirect", async () => {
    const service = users();
    const { url } = service.start({
      userId: PERSON,
      app: "board",
      sessionHash: SESSION,
      redirectUri: REDIRECT,
      githubApp: signInApp(),
      returnTo: "/tlc/board/",
    });
    const back = github.authorize(url);
    // Another sign-in's state with this code: the verifier doesn't match the challenge.
    const second = service.start({
      userId: PERSON,
      app: "board",
      sessionHash: SESSION,
      redirectUri: REDIRECT,
      githubApp: signInApp(),
      returnTo: "/tlc/board/",
    });
    const state = new URL(second.url).searchParams.get("state") as string;
    expect(
      await service.finish({
        state,
        code: back.code,
        userId: PERSON,
        app: "board",
        sessionHash: SESSION,
      }),
    ).toMatchObject({ ok: false, reason: "github" });
  });

  it("refreshes a token that is due once, under a lock, and marks a refused refresh expired", async () => {
    const service = users();
    await signIn(service);
    const before = await service.token(PERSON);
    clock.now += 8 * 3600_000 - REFRESH_AHEAD_MS + 1;
    const [a, b, c] = await Promise.all([
      service.token(PERSON),
      service.token(PERSON),
      service.me(PERSON, "zmij/teleclaude"),
    ]);
    const refreshes = github.calls.filter(
      (call) => call.url === "https://github.com/login/oauth/access_token",
    );
    // One code exchange and one refresh, however many asked at once.
    expect(refreshes).toHaveLength(2);
    expect(a?.reveal()).toBe(b?.reveal());
    expect(a?.reveal()).not.toBe(before?.reveal());
    expect(c).toMatchObject({ signedIn: true });
    // The refresh token was spent; GitHub refuses it from now on.
    github.tokenFailure = new Response(JSON.stringify({ error: "bad_refresh_token" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    clock.now += 8 * 3600_000;
    expect(await service.token(PERSON)).toBeUndefined();
    expect(await service.me(PERSON, "zmij/teleclaude")).toEqual({
      signedIn: false,
      expired: true,
      login: "octo7001",
      avatar: "https://avatars.example.test/7001",
    });
    github.tokenFailure = undefined;
    // Signing in again replaces the expired link.
    expect(await signIn(service)).toMatchObject({ ok: true });
    expect(await service.me(PERSON, "zmij/teleclaude")).toMatchObject({ signedIn: true });
  });

  it("keeps a link when GitHub can't be reached for a refresh", async () => {
    const service = users();
    await signIn(service);
    clock.now += 8 * 3600_000;
    github.tokenFailure = new Response("oops", { status: 502 });
    expect(await service.token(PERSON)).toBeUndefined();
    expect(store.githubUsers.get(PERSON)?.state).toBe("active");
  });

  it("revokes the grant on sign-out and when a person loses access", async () => {
    const service = users();
    await signIn(service);
    const token = (await service.token(PERSON))?.reveal();
    expect(await service.signOut(PERSON)).toBe(true);
    expect(github.revoked).toEqual([token]);
    expect(await service.me(PERSON, "zmij/teleclaude")).toEqual({ signedIn: false });
    expect(await service.signOut(PERSON)).toBe(false);
    await signIn(service);
    await service.forgetWithoutAccess((userId) => userId !== PERSON);
    expect(store.githubUsers.get(PERSON)).toBeUndefined();
    expect(github.revoked).toHaveLength(2);
  });

  it("signs in through the App the page names, and keeps using that App for the link", async () => {
    await writeFile(path.join(root, "other-secret"), "fake-client-secret\n", { mode: 0o600 });
    const other = {
      name: "other",
      clientId: "Iv23liOTHEROTHER",
      clientSecretFile: path.join(root, "other-secret"),
    };
    const urls: string[] = [];
    const service = new GithubUsers({
      config: {
        apps: [signInApp(), other],
        keyFile: path.join(root, "keys", "github-user-key"),
        actions: [],
        comments: [],
      },
      store: store.githubUsers,
      fetch: (async (input: URL | string, init?: RequestInit) => {
        urls.push(String(input));
        return github.fetch(input, init);
      }) as typeof fetch,
      now: () => clock.now,
    });
    // Choosing is the page's: with two Apps, none named is refused; an unknown one too.
    expect(service.signInApp()).toEqual({ reason: expect.stringMatching(/githubApp/) });
    expect(service.signInApp("nope")).toEqual({ reason: expect.stringMatching(/nope/) });
    expect(service.signInApp("other")).toEqual({ app: other });
    // With one App, it is the default.
    expect(users().signInApp()).toEqual({ app: signInApp() });

    const { url } = service.start({
      userId: PERSON,
      app: "board",
      githubApp: other,
      sessionHash: SESSION,
      redirectUri: REDIRECT,
      returnTo: "/tlc/board/",
    });
    expect(new URL(url).searchParams.get("client_id")).toBe("Iv23liOTHEROTHER");
    const back = github.authorize(url, 7001);
    const done = await service.finish({
      state: back.state,
      code: back.code,
      userId: PERSON,
      app: "board",
      sessionHash: SESSION,
    });
    expect(done).toMatchObject({ ok: true });
    expect(store.githubUsers.get(PERSON)?.githubApp).toBe("other");
    expect(await service.signOut(PERSON)).toBe(true);
    expect(urls).toContain("https://api.github.com/applications/Iv23liOTHEROTHER/grant");
  });

  it("signs a person in through a sign-in-only App (no key, no app-id), as the config gives it", async () => {
    const access = parseGithubAccess(
      {
        apps: [
          {
            name: "envoy",
            "client-id": "Iv23liENVOYFAKE0",
            "client-secret-file": path.join(root, "secret"),
          },
        ],
        "user-auth": { "key-file": path.join(root, "keys", "github-user-key") },
      },
      "config: test",
      (file) => file,
    );
    const config = access.userAuth;
    if (config === undefined) {
      throw new Error("no user-auth");
    }
    const service = new GithubUsers({
      config,
      store: store.githubUsers,
      fetch: github.fetch,
      now: () => clock.now,
    });
    const chosen = service.signInApp();
    if (!("app" in chosen)) {
      throw new Error(chosen.reason);
    }
    expect(chosen.app.name).toBe("envoy");
    const { url } = service.start({
      userId: PERSON,
      app: "board",
      githubApp: chosen.app,
      sessionHash: SESSION,
      redirectUri: REDIRECT,
      returnTo: "/tlc/board/",
    });
    expect(new URL(url).searchParams.get("client_id")).toBe("Iv23liENVOYFAKE0");
    const back = github.authorize(url, 7001);
    expect(
      await service.finish({
        state: back.state,
        code: back.code,
        userId: PERSON,
        app: "board",
        sessionHash: SESSION,
      }),
    ).toMatchObject({ ok: true, login: "octo7001" });
    expect(store.githubUsers.get(PERSON)?.githubApp).toBe("envoy");
    expect((await service.me(PERSON, "zmij/teleclaude")).signedIn).toBe(true);
  });

  it("answers canWrite from the person's own permission, and caches it for a while", async () => {
    const service = users();
    await signIn(service);
    github.push = false;
    expect((await service.me(PERSON, "zmij/teleclaude")).canWrite).toBe(false);
    github.push = true;
    expect((await service.me(PERSON, "zmij/teleclaude")).canWrite).toBe(false);
    clock.now += 5 * 60_000 + 1;
    expect((await service.me(PERSON, "zmij/teleclaude")).canWrite).toBe(true);
    expect((await service.me(PERSON, "zmij/other")).canWrite).toBe(false);
  });

  it("drops links when the key changes, and refuses to work without the client secret", async () => {
    await signIn(users());
    const key = path.join(root, "keys", "github-user-key");
    await writeFile(key, Buffer.alloc(32, 1));
    const fresh = users();
    expect(await fresh.me(PERSON, "zmij/teleclaude")).toEqual({ signedIn: false });
    expect(store.githubUsers.get(PERSON)).toBeUndefined();
    await rm(path.join(root, "secret"));
    expect(await signIn(fresh)).toMatchObject({ ok: false, reason: "unavailable" });
    expect(logs.join("\n")).not.toContain("fake-client-secret");
  });

  it("drops stored links when the key file is gone and a new one is created", async () => {
    await signIn(users());
    await rm(path.join(root, "keys", "github-user-key"));
    const fresh = users();
    expect(await fresh.me(PERSON, "zmij/teleclaude")).toEqual({ signedIn: false });
    expect(store.githubUsers.userIds()).toEqual([]);
  });
});

describe("approve", () => {
  const SHA = "a1".repeat(32);
  const approve = (service: GithubUsers, number = 12, sha = SHA) =>
    service.approve({ userId: PERSON, app: "board", repo: "zmij/teleclaude", number, sha });

  beforeEach(() => {
    github.pulls.set(12, { state: "open", sha: SHA, author: 9000, title: "feat: a thing" });
  });

  it("approves as the person at the head the page showed, and records it", async () => {
    const service = users();
    await signIn(service);
    expect(await approve(service)).toEqual({
      ok: true,
      login: "octo7001",
      title: "feat: a thing",
      url: "https://github.com/zmij/teleclaude/pull/12",
    });
    expect(github.reviews).toEqual([{ user: 7001, pull: 12, commit: SHA, event: "APPROVE" }]);
    expect(store.githubUsers.recentActions()).toEqual([
      {
        at: T0,
        userId: PERSON,
        login: "octo7001",
        app: "board",
        repo: "zmij/teleclaude",
        action: "approve",
        target: `pull/12@${SHA}`,
        outcome: "approved",
      },
    ]);
    expect(logs.join("\n")).not.toMatch(/ghu_|ghr_|fake-client-secret/);
  });

  it("refuses without approve in actions, and without a sign-in", async () => {
    const service = new GithubUsers({
      config: {
        apps: [signInApp()],
        keyFile: path.join(root, "keys", "github-user-key"),
        actions: [],
        comments: [],
      },
      store: store.githubUsers,
      fetch: github.fetch,
      now: () => clock.now,
    });
    await signIn(service);
    expect(await approve(service)).toEqual({ ok: false, reason: "not_allowed" });
    const other = users();
    await other.signOut(PERSON);
    expect(await approve(other)).toEqual({ ok: false, reason: "not_signed_in" });
    expect(github.reviews).toEqual([]);
  });

  it("refuses a moved head, a closed or missing pull request, one's own, and without push", async () => {
    const service = users();
    await signIn(service);
    expect(await approve(service, 12, "b2".repeat(32))).toEqual({
      ok: false,
      reason: "stale_head",
    });
    github.pulls.set(13, { state: "closed", sha: SHA, author: 9000, title: "old" });
    expect(await approve(service, 13)).toEqual({ ok: false, reason: "closed" });
    expect(await approve(service, 99)).toEqual({ ok: false, reason: "not_found" });
    github.pulls.set(14, { state: "open", sha: SHA, author: 7001, title: "mine" });
    expect(await approve(service, 14)).toEqual({ ok: false, reason: "own_pr" });
    github.push = false;
    expect(await approve(service)).toEqual({ ok: false, reason: "no_permission" });
    github.push = true;
    github.reviewStatus = 422;
    // canWrite is remembered for five minutes: let it go.
    clock.now += 6 * 60 * 1000;
    expect(await approve(service)).toEqual({ ok: false, reason: "github" });
    expect(github.reviews).toEqual([]);
    expect(store.githubUsers.recentActions().map((row) => row.outcome)).toEqual([
      "github",
      "no_permission",
      "own_pr",
      "not_found",
      "closed",
      "stale_head",
    ]);
  });

  it("says an expired sign-in is expired", async () => {
    const service = users();
    await signIn(service);
    store.githubUsers.setState(PERSON, "expired");
    expect(await approve(service)).toEqual({ ok: false, reason: "expired" });
  });

  it("allows ten writes a minute per person", async () => {
    const service = users();
    await signIn(service);
    for (let n = 0; n < 10; n++) {
      expect((await approve(service, 12, "c3".repeat(32))).ok).toBe(false);
    }
    const limited = await approve(service);
    expect(limited).toMatchObject({ ok: false, reason: "rate_limited" });
    expect((limited as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    clock.now += 61_000;
    expect((await approve(service)).ok).toBe(true);
  });
});

describe("comment", () => {
  const ALLOWED = { actions: ["approve", "comment"] as const, comments: ["approve", "continue"] };
  const commenting = () => users({ actions: [...ALLOWED.actions], comments: ALLOWED.comments });
  const comment = (service: GithubUsers, number = 21, body = "continue") =>
    service.comment({ userId: PERSON, app: "board", repo: "zmij/teleclaude", number, body });

  beforeEach(() => {
    github.issues.set(21, { state: "open", title: "Decide the thing" });
  });

  it("posts a listed comment as the person, and records it", async () => {
    const service = commenting();
    await signIn(service);
    expect(await comment(service)).toEqual({
      ok: true,
      login: "octo7001",
      title: "Decide the thing",
      url: "https://github.com/zmij/teleclaude/issues/21#issuecomment-1",
    });
    expect(github.comments).toEqual([{ user: 7001, issue: 21, body: "continue" }]);
    expect(store.githubUsers.recentActions()).toEqual([
      {
        at: T0,
        userId: PERSON,
        login: "octo7001",
        app: "board",
        repo: "zmij/teleclaude",
        action: "comment",
        target: "issue/21:continue",
        outcome: "commented",
      },
    ]);
    expect(logs.join("\n")).not.toMatch(/ghu_|ghr_|fake-client-secret/);
  });

  it("refuses a text that isn't listed exactly, without comment in actions, or with no comments listed", async () => {
    const service = commenting();
    await signIn(service);
    for (const body of ["Continue", "continue ", "approve\n", "lgtm"]) {
      expect(await comment(service, 21, body)).toEqual({ ok: false, reason: "body_not_allowed" });
    }
    expect(await comment(users({ comments: ALLOWED.comments }))).toEqual({
      ok: false,
      reason: "not_allowed",
    });
    expect(await comment(users({ actions: ["comment"], comments: [] }))).toEqual({
      ok: false,
      reason: "not_allowed",
    });
    expect(github.comments).toEqual([]);
    // Refused texts never reach the audit table.
    expect(store.githubUsers.recentActions()).toEqual([]);
  });

  it("refuses without a sign-in, and says an expired one is expired", async () => {
    const service = commenting();
    expect(await comment(service)).toEqual({ ok: false, reason: "not_signed_in" });
    await signIn(service);
    store.githubUsers.setState(PERSON, "expired");
    expect(await comment(service)).toEqual({ ok: false, reason: "expired" });
  });

  it("refuses a closed or missing issue, a locked one without push, and GitHub's refusal", async () => {
    const service = commenting();
    await signIn(service);
    github.issues.set(22, { state: "closed", title: "old" });
    expect(await comment(service, 22)).toEqual({ ok: false, reason: "closed" });
    expect(await comment(service, 99)).toEqual({ ok: false, reason: "not_found" });
    github.issues.set(23, { state: "open", title: "heated", locked: true });
    github.push = false;
    expect(await comment(service, 23)).toEqual({ ok: false, reason: "no_permission" });
    github.commentStatus = 403;
    expect(await comment(service)).toEqual({ ok: false, reason: "no_permission" });
    github.commentStatus = 422;
    expect(await comment(service)).toEqual({ ok: false, reason: "github" });
    expect(github.comments).toEqual([]);
    expect(store.githubUsers.recentActions().map((row) => row.outcome)).toEqual([
      "github",
      "no_permission",
      "no_permission",
      "not_found",
      "closed",
    ]);
    // A locked issue takes the comment from someone who can push.
    github.commentStatus = undefined;
    github.push = true;
    clock.now += 6 * 60 * 1000;
    expect((await comment(service, 23)).ok).toBe(true);
  });

  it("shares the ten writes a minute with approve", async () => {
    const service = commenting();
    await signIn(service);
    github.pulls.set(12, { state: "open", sha: "a1".repeat(32), author: 9000, title: "x" });
    for (let n = 0; n < 5; n++) {
      expect((await comment(service)).ok).toBe(true);
      expect(
        (
          await service.approve({
            userId: PERSON,
            app: "board",
            repo: "zmij/teleclaude",
            number: 12,
            sha: "c3".repeat(32),
          })
        ).ok,
      ).toBe(false);
    }
    const limited = await comment(service);
    expect(limited).toMatchObject({ ok: false, reason: "rate_limited" });
    expect((limited as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    clock.now += 61_000;
    expect((await comment(service)).ok).toBe(true);
  });
});
