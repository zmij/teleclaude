import { describe, expect, it } from "vitest";
import {
  DEFAULT_RELEASE_TEXT,
  DEFAULT_WATCH_TEXT,
  describeRepoWatch,
  githubRequestsPerHour,
  type RepoWatch,
  watchTextFor,
  watchValues,
} from "../../src/shared/watch.js";
import { fakeHttp, MIN, memoryReleaseState, release, response, T0 } from "./fakes.js";
import { parseGithubRelease, pollGithubReleases, webhookEvent } from "./poll.js";

describe("pollGithubReleases", () => {
  it("only looks on the first poll, then reports releases published since", async () => {
    const { http, queue, requests } = fakeHttp();
    const state = memoryReleaseState();
    queue.push(
      response(200, [release(1, { published: T0 - MIN })], {
        date: new Date(T0).toUTCString(),
        etag: '"r1"',
      }),
    );
    expect(await pollGithubReleases("a/b", state, http, T0)).toEqual({
      kind: "ok",
      events: [],
      baseline: true,
    });
    expect(requests[0]?.url).toBe("https://api.github.com/repos/a/b/releases?per_page=30");
    expect(requests[0]?.headers.authorization).toBeUndefined();

    // Newest first, as GitHub lists them: a draft, two new ones, the old one.
    queue.push(
      response(200, [
        release(4, { draft: true, published: null }),
        release(3, { published: T0 + 2 * MIN, prerelease: true }),
        release(2, { published: T0 + MIN, body: "- fix: something ([#9](https://x/9))" }),
        release(1, { published: T0 - MIN }),
      ]),
    );
    const second = await pollGithubReleases("a/b", state, http, T0 + 3 * MIN);
    expect(requests[1]?.headers["if-none-match"]).toBe('"r1"');
    expect(second.kind === "ok" && second.events.map((e) => [e.tag, e.prerelease])).toEqual([
      ["v0.1.2", undefined],
      ["v0.1.3", true],
    ]);
    expect(second.kind === "ok" ? second.events[0] : undefined).toEqual({
      source: "github",
      repo: "a/b",
      kind: "release",
      action: "published",
      number: 2,
      title: "teleclaude v0.1.2",
      author: "github-actions[bot]",
      state: "published",
      labels: [],
      url: "https://github.com/a/b/releases/tag/v0.1.2",
      tag: "v0.1.2",
      notes: "- fix: something ([#9](https://x/9))",
      at: T0 + MIN,
    });

    // The draft made public is news; those seen are not.
    queue.push(
      response(200, [
        release(4, { published: T0 + 4 * MIN }),
        release(3, { published: T0 + 2 * MIN }),
      ]),
    );
    const third = await pollGithubReleases("a/b", state, http, T0 + 5 * MIN);
    expect(third.kind === "ok" && third.events.map((e) => e.number)).toEqual([4]);
  });

  it("takes 304 as nothing new, and tells refusals apart", async () => {
    const { http, queue } = fakeHttp();
    const state = memoryReleaseState();
    state.setCursor({ baselineAt: T0, seen: [], etag: '"e"' });
    queue.push(response(304));
    expect(await pollGithubReleases("a/b", state, http, T0)).toEqual({
      kind: "ok",
      events: [],
      notModified: true,
    });
    queue.push(response(404));
    expect(await pollGithubReleases("a/b", state, http, T0)).toEqual({ kind: "not-found" });
    queue.push(response(403, {}, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "2000" }));
    expect((await pollGithubReleases("a/b", state, http, T0)).kind).toBe("limited");
    queue.push(response(200, { message: "nope" }));
    expect(await pollGithubReleases("a/b", state, http, T0)).toEqual({
      kind: "error",
      message: "GitHub sent something other than a list of releases",
    });
  });

  it("ignores entries that don't look like releases, and names one without a name by its tag", () => {
    expect(parseGithubRelease({ id: 1, tag_name: "v1" })).toBeUndefined();
    expect(
      parseGithubRelease({ ...release(1), html_url: "https://evil.example/r" }),
    ).toBeUndefined();
    expect(parseGithubRelease({ ...release(1), tag_name: "" })).toBeUndefined();
    expect(parseGithubRelease(release(1, { name: null, body: null }))).toMatchObject({
      name: "v0.1.1",
      notes: "",
    });
    const long = parseGithubRelease(release(1, { body: "x".repeat(50_000) }));
    expect(long?.notes.length).toBe(20_000);
  });
});

describe("release webhooks", () => {
  const payload = (action: string, fields: Parameters<typeof release>[1] = {}) => ({
    action,
    release: release(7, fields),
    repository: { full_name: "A/B" },
  });

  it("turns a published release into a watch event", () => {
    expect(webhookEvent("release", payload("published"))).toMatchObject({
      repo: "a/b",
      kind: "release",
      action: "published",
      number: 7,
      tag: "v0.1.7",
      notes: "- notes of v0.1.7",
      at: T0,
    });
  });

  it("ignores other actions, drafts and malformed bodies", () => {
    expect(webhookEvent("release", payload("created"))).toBeUndefined();
    expect(webhookEvent("release", payload("released"))).toBeUndefined();
    expect(
      webhookEvent("release", payload("published", { draft: true, published: null })),
    ).toBeUndefined();
    expect(
      webhookEvent("release", { ...payload("published"), repository: { full_name: "x" } }),
    ).toBeUndefined();
    expect(webhookEvent("release", { action: "published", release: { id: 7 } })).toBeUndefined();
  });
});

describe("release posts", () => {
  const watch = (events: RepoWatch["events"], text = DEFAULT_WATCH_TEXT): RepoWatch => ({
    repo: "a/b",
    route: "deterministic",
    events,
    text,
  });
  const event = webhookEvent("release", {
    action: "published",
    release: release(7),
    repository: { full_name: "a/b" },
  });

  it("have their own default text, and the watch's own when it has one", () => {
    expect(event).toBeDefined();
    if (event === undefined) {
      return;
    }
    expect(watchTextFor(watch(["release-published"]), event)).toBe(DEFAULT_RELEASE_TEXT);
    expect(watchTextFor(watch(["release-published"], "{tag} is out"), event)).toBe("{tag} is out");
    expect(watchValues(event)).toMatchObject({
      icon: "🚀",
      kind: "release",
      action: "published",
      tag: "v0.1.7",
      title: "teleclaude v0.1.7",
    });
  });

  it("show their own route in status", () => {
    const entry: RepoWatch = {
      ...watch(["pr-merged", "release-published"]),
      route: "agent",
      session: "dev",
      source: "webhook",
      byEvent: {
        "release-published": {
          ...watch(["release-published"]),
          route: "agent",
          role: "front-desk",
        },
      },
    };
    expect(describeRepoWatch(entry, 5 * MIN)).toBe(
      "github a/b → agent (session dev), pr-merged, release-published, by webhook; release-published → agent (role front-desk)",
    );
  });

  it("cost a request a poll only when the watch routes them", () => {
    const config = (repos: RepoWatch[]) => ({ intervalMs: 60 * MIN, budgetPerHour: 50, repos });
    expect(githubRequestsPerHour(config([watch(["issue-opened"])]))).toBe(1);
    expect(githubRequestsPerHour(config([watch(["release-published"])]))).toBe(1);
    expect(githubRequestsPerHour(config([watch(["issue-opened", "release-published"])]))).toBe(2);
  });
});
