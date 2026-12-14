import { describe, expect, it } from "vitest";
import { fakeHttp, issue, MIN, memoryState, response, T0 } from "./fakes.js";
import { changesOf, parseGithubItem, pollGithubRepo, retryAt } from "./poll.js";

describe("pollGithubRepo", () => {
  it("only looks on the first poll, then reports what changed", async () => {
    const { http, queue, requests } = fakeHttp();
    const state = memoryState();
    queue.push(
      response(200, [issue(1), issue(2, { state: "closed", closed: T0 - MIN })], {
        date: new Date(T0).toUTCString(),
        etag: '"first"',
      }),
    );
    const first = await pollGithubRepo("a/b", state, http, T0);
    expect(first).toEqual({ kind: "ok", events: [], baseline: true });
    expect(requests[0]?.url).toBe(
      "https://api.github.com/repos/a/b/issues?state=all&sort=updated&per_page=100&direction=desc",
    );
    expect(requests[0]?.headers["user-agent"]).toBe("teleclaude");
    expect(requests[0]?.headers.authorization).toBeUndefined();
    expect(state.cursor()?.since).toBe("2026-12-10T12:00:00Z");

    // #1 closed as not planned, #2 reopened, #3 opened, PR #4 opened and merged.
    queue.push(
      response(200, [
        issue(1, { state: "closed", updated: T0 + MIN, closed: T0 + MIN, reason: "not_planned" }),
        issue(2, { updated: T0 + 2 * MIN }),
        issue(3, { created: T0 + 3 * MIN }),
        issue(4, {
          pr: true,
          state: "closed",
          created: T0 + 4 * MIN,
          merged: T0 + 5 * MIN,
          closed: T0 + 5 * MIN,
        }),
      ]),
    );
    const second = await pollGithubRepo("a/b", state, http, T0 + 6 * MIN);
    expect(requests[1]?.url).toContain("direction=asc&since=2026-12-10T12%3A00%3A00Z");
    expect(second.kind === "ok" && second.events.map((e) => [e.number, e.kind, e.action])).toEqual([
      [1, "issue", "closed"],
      [2, "issue", "reopened"],
      [3, "issue", "opened"],
      [4, "pr", "opened"],
      [4, "pr", "merged"],
    ]);
    const closed = second.kind === "ok" ? second.events[0] : undefined;
    expect(closed).toMatchObject({
      repo: "a/b",
      title: "Item 1",
      author: "someone",
      state: "closed",
      stateReason: "not_planned",
      labels: ["bug"],
      url: "https://github.com/a/b/issues/1",
    });
    expect(state.cursor()?.since).toBe("2026-12-10T12:04:00Z");
  });

  it("repeats an unchanged request with its ETag and takes 304 as nothing new", async () => {
    const { http, queue, requests } = fakeHttp();
    const state = memoryState();
    state.setCursor({ since: "2026-12-10T12:00:00Z", baselineAt: T0 });
    queue.push(response(200, [issue(1)], { etag: '"e1"' }));
    await pollGithubRepo("a/b", state, http, T0 + MIN);
    queue.push(response(304));
    const again = await pollGithubRepo("a/b", state, http, T0 + 2 * MIN);
    expect(requests[1]?.headers["if-none-match"]).toBe('"e1"');
    expect(again).toEqual({ kind: "ok", events: [], notModified: true });
  });

  it("tells a rate limit, a missing repository and an error apart", async () => {
    const { http, queue } = fakeHttp();
    const state = memoryState();
    queue.push(
      response(
        403,
        {},
        { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(T0 / 1000 + 600) },
      ),
    );
    expect(await pollGithubRepo("a/b", state, http, T0)).toEqual({
      kind: "limited",
      retryAt: T0 + 601_000,
    });
    queue.push(response(429, {}, { "retry-after": "120" }));
    expect(await pollGithubRepo("a/b", state, http, T0)).toEqual({
      kind: "limited",
      retryAt: T0 + 120_000,
    });
    queue.push(response(404));
    expect(await pollGithubRepo("a/b", state, http, T0)).toEqual({ kind: "not-found" });
    queue.push(response(500));
    expect(await pollGithubRepo("a/b", state, http, T0)).toMatchObject({ kind: "error" });
    expect(await pollGithubRepo("a/b", state, http, T0)).toEqual({
      kind: "error",
      message: "no response queued",
    });
  });

  it("ignores entries that don't look like issues", () => {
    expect(parseGithubItem({ number: "1" })).toBeUndefined();
    expect(parseGithubItem({ ...issue(1), html_url: "https://evil.example/1" })).toBeUndefined();
    expect(parseGithubItem(issue(1, { title: "x".repeat(1000) }))?.title).toHaveLength(300);
  });
});

describe("changesOf", () => {
  const item = (fields: Parameters<typeof issue>[1]) =>
    parseGithubItem(issue(9, fields)) as NonNullable<ReturnType<typeof parseGithubItem>>;

  it("doesn't take an old open item that was only updated for news", () => {
    expect(
      changesOf("a/b", item({ created: T0 - MIN, updated: T0 + MIN }), undefined, T0, T0),
    ).toEqual([]);
  });

  it("reports an old item closed since the last poll", () => {
    const closed = item({
      state: "closed",
      created: T0 - MIN,
      closed: T0 + MIN,
      updated: T0 + MIN,
    });
    expect(changesOf("a/b", closed, undefined, T0, T0).map((e) => e.action)).toEqual(["closed"]);
  });

  it("stays quiet when the state is unchanged", () => {
    expect(changesOf("a/b", item({ updated: T0 + MIN }), "open", T0, T0)).toEqual([]);
  });

  it("reports a draft pull request marked ready, and not one turned back into a draft", () => {
    const draft = item({ pr: true, draft: true, created: T0 + MIN });
    expect(changesOf("a/b", draft, undefined, T0, T0)).toMatchObject([
      { kind: "pr", action: "opened", draft: true },
    ]);
    const ready = item({ pr: true, created: T0 - MIN, updated: T0 + MIN });
    expect(changesOf("a/b", ready, "draft", T0, T0)).toMatchObject([
      { kind: "pr", action: "ready", state: "open" },
    ]);
    expect(changesOf("a/b", ready, "draft", T0, T0)[0]).not.toHaveProperty("draft");
    expect(
      changesOf("a/b", item({ pr: true, draft: true, created: T0 - MIN }), "open", T0, T0),
    ).toEqual([]);
    // A draft that was closed and comes back is reopened, as before.
    expect(
      changesOf("a/b", item({ pr: true, draft: true, created: T0 - MIN }), "closed", T0, T0).map(
        (e) => e.action,
      ),
    ).toEqual(["reopened"]);
  });
});

describe("retryAt", () => {
  it("is undefined for a refusal that isn't the rate limit", () => {
    expect(retryAt(response(403, {}, { "x-ratelimit-remaining": "12" }), T0)).toBeUndefined();
  });
});
