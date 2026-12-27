import { describe, expect, it } from "vitest";
import type { GithubAccessConfig } from "./access.js";
import { allowedPath, checkQuery, FRESH_MS, GithubProxy } from "./proxy.js";

const TOKEN = "ghp_fake_token_for_tests_only_0123456789";

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** A fake api.github.com: answers from a queue, records what was asked. */
function fakeGithub(answers: Array<() => Response>) {
  const calls: Call[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    });
    const next = answers.shift();
    if (next === undefined) {
      throw new Error("no more answers");
    }
    return next();
  }) as typeof fetch;
  return { calls, fetch: fetchFn };
}

function ok(body: unknown, headers: Record<string, string> = {}): () => Response {
  return () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        "content-type": "application/json",
        etag: 'W/"abc"',
        "x-ratelimit-remaining": "4999",
        "x-ratelimit-limit": "5000",
        "x-ratelimit-reset": "1765500000",
        "set-cookie": "not=passed",
        ...headers,
      },
    });
}

const config: GithubAccessConfig = {
  token: { kind: "env", name: "GH_PROXY_TOKEN" },
  apps: [],
  repos: ["zmij/teleclaude"],
};

function proxy(
  answers: Array<() => Response>,
  extra: Partial<ConstructorParameters<typeof GithubProxy>[0]> = {},
) {
  const github = fakeGithub(answers);
  const clock = { now: 1_000_000 };
  const logs: string[] = [];
  const instance = new GithubProxy({
    config,
    fetch: github.fetch,
    env: { GH_PROXY_TOKEN: TOKEN },
    now: () => clock.now,
    log: (event, text, attributes) => logs.push(JSON.stringify({ event, text, attributes })),
    ...extra,
  });
  return { instance, calls: github.calls, clock, logs };
}

const q = (text = "") => new URLSearchParams(text);

describe("allowedPath", () => {
  it("allows the repository, issues, pulls, labels and commits reads", () => {
    for (const path of [
      [],
      ["issues"],
      ["issues", "12"],
      ["issues", "12", "comments"],
      ["issues", "comments"],
      ["pulls"],
      ["pulls", "3"],
      ["pulls", "3", "comments"],
      ["pulls", "3", "commits"],
      ["labels"],
      ["commits"],
      ["commits", "abc1234"],
    ]) {
      expect(allowedPath(path), path.join("/")).toBe(true);
    }
  });

  it("refuses anything else, traversal and encoded slashes included", () => {
    for (const path of [
      [".."],
      ["..", "..", "user"],
      ["%2E%2E"],
      ["issues", "%2F..%2Fuser"],
      ["issues", "..%2F..%2Fuser"],
      ["issues", "0"],
      ["issues", "1", "events"],
      ["pulls", "1", "merge"],
      ["pulls", "1", "files", "x"],
      ["contents", "README.md"],
      ["https:", "", "evil.example"],
      ["actions", "secrets"],
      ["commits", "HEAD"],
      ["issues", ""],
      [""],
    ]) {
      expect(allowedPath(path), path.join("/")).toBe(false);
    }
  });
});

describe("checkQuery", () => {
  it("passes the listed parameters with sane values", () => {
    expect(
      checkQuery(
        q(
          "state=all&sort=updated&direction=desc&per_page=100&page=2&labels=bug,ui&since=2026-12-01T00:00:00Z",
        ),
      ),
    ).toEqual({ ok: true });
  });

  it("refuses other parameters, bad values and repeats", () => {
    expect(checkQuery(q("access_token=x")).ok).toBe(false);
    expect(checkQuery(q("per_page=101")).ok).toBe(false);
    expect(checkQuery(q("page=0")).ok).toBe(false);
    expect(checkQuery(q("state=merged")).ok).toBe(false);
    expect(checkQuery(q("state=open&state=closed")).ok).toBe(false);
    expect(checkQuery(q("since=yesterday")).ok).toBe(false);
  });
});

describe("GithubProxy", () => {
  it("answers 503 without a configured token source", async () => {
    const instance = new GithubProxy({ config: undefined });
    expect(instance.configured).toBe(false);
    expect(await instance.get("zmij/teleclaude", ["issues"], q())).toMatchObject({
      status: 503,
      code: "unavailable",
    });
    // With access configured but no token and no App yet: the same, saying how to give it one.
    const empty = new GithubProxy({ config: { apps: [], repos: ["zmij/teleclaude"] } });
    const answer = await empty.get("zmij/teleclaude", ["issues"], q());
    expect(answer).toMatchObject({ status: 503, code: "unavailable" });
    expect(JSON.stringify(answer)).toMatch(/no GitHub access yet/);
  });

  it("reads an allowed path with the token, on api.github.com only", async () => {
    const { instance, calls } = proxy([ok([{ number: 1 }])]);
    const answer = await instance.get("Zmij/Teleclaude", ["issues"], q("state=all&per_page=100"));
    expect(answer.status).toBe(200);
    if (answer.status !== 200) return;
    expect(JSON.parse(answer.body.toString())).toEqual([{ number: 1 }]);
    expect(answer.headers).toEqual({
      etag: 'W/"abc"',
      "x-ratelimit-limit": "5000",
      "x-ratelimit-remaining": "4999",
      "x-ratelimit-reset": "1765500000",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://api.github.com/repos/zmij/teleclaude/issues?per_page=100&state=all",
    );
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]?.headers.accept).toBe("application/vnd.github+json");
  });

  it("refuses repositories outside the bot's list, and paths and queries outside the set", async () => {
    const { instance, calls } = proxy([]);
    expect(await instance.get("zmij/other", ["issues"], q())).toMatchObject({ status: 403 });
    expect(await instance.get("zmij/teleclaude", ["..", "user"], q())).toMatchObject({
      status: 404,
    });
    expect(
      await instance.get("zmij/teleclaude", ["issues"], q("url=https://evil.example")),
    ).toMatchObject({ status: 400 });
    expect(calls).toEqual([]);
  });

  it("serves fresh answers from the cache, then revalidates with the ETag", async () => {
    const { instance, calls, clock } = proxy([
      ok([{ number: 1 }]),
      () => new Response(null, { status: 304, headers: { "x-ratelimit-remaining": "4998" } }),
    ]);
    await instance.get("zmij/teleclaude", ["pulls"], q("state=all"));
    const again = await instance.get("zmij/teleclaude", ["pulls"], q("state=all"));
    expect(again.status).toBe(200);
    expect(calls).toHaveLength(1);
    clock.now += FRESH_MS + 1;
    const revalidated = await instance.get("zmij/teleclaude", ["pulls"], q("state=all"));
    expect(revalidated.status).toBe(200);
    if (revalidated.status !== 200) return;
    expect(JSON.parse(revalidated.body.toString())).toEqual([{ number: 1 }]);
    expect(revalidated.headers["x-ratelimit-remaining"]).toBe("4998");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.headers["if-none-match"]).toBe('W/"abc"');
  });

  it("answers 304 to a page whose validator still holds", async () => {
    const { instance } = proxy([ok({ name: "teleclaude" })]);
    await instance.get("zmij/teleclaude", [], q());
    expect(await instance.get("zmij/teleclaude", [], q(), 'W/"abc"')).toMatchObject({
      status: 304,
    });
  });

  it("turns GitHub's rate limit into 429 with a retry time", async () => {
    const { instance } = proxy([
      () =>
        new Response("{}", {
          status: 403,
          headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1060" },
        }),
    ]);
    const answer = await instance.get("zmij/teleclaude", ["issues"], q());
    expect(answer).toMatchObject({ status: 429, code: "rate_limited" });
    expect(answer.headers["retry-after"]).toBe("60");
    expect(answer.headers["x-ratelimit-remaining"]).toBe("0");
  });

  it("reads the token again after GitHub refused it, and never logs it", async () => {
    let reads = 0;
    const { instance, logs } = proxy([() => new Response("{}", { status: 401 }), ok([])], {
      config: {
        token: { kind: "command", argv: ["/bin/token"], ttlMs: 3_600_000 },
        apps: [],
        repos: ["zmij/teleclaude"],
      },
      runCommand: async () => {
        reads += 1;
        return `${TOKEN}\n`;
      },
    });
    expect(await instance.get("zmij/teleclaude", ["issues"], q())).toMatchObject({
      status: 502,
      message: "GitHub refused the bot's token",
    });
    expect((await instance.get("zmij/teleclaude", ["labels"], q())).status).toBe(200);
    expect(reads).toBe(2);
    expect(logs.join("\n")).not.toContain(TOKEN);
  });

  it("keeps a command's token for its lifetime", async () => {
    let reads = 0;
    const { instance, clock } = proxy([ok([]), ok([]), ok([])], {
      config: {
        token: { kind: "command", argv: ["/bin/token"], ttlMs: 60_000 },
        apps: [],
        repos: ["zmij/teleclaude"],
      },
      runCommand: async () => {
        reads += 1;
        return TOKEN;
      },
    });
    await instance.get("zmij/teleclaude", ["issues"], q());
    await instance.get("zmij/teleclaude", ["pulls"], q());
    expect(reads).toBe(1);
    clock.now += 60_001;
    await instance.get("zmij/teleclaude", ["labels"], q());
    expect(reads).toBe(2);
  });

  it("answers 503 when the token can't be read, logging only the source's kind", async () => {
    const { instance, logs, calls } = proxy([], {
      config: {
        token: { kind: "command", argv: ["/bin/token"], ttlMs: 60_000 },
        apps: [],
        repos: ["zmij/teleclaude"],
      },
      runCommand: async () => {
        throw new Error(`failed and printed ${TOKEN}`);
      },
    });
    expect(await instance.get("zmij/teleclaude", ["issues"], q())).toMatchObject({
      status: 503,
    });
    expect(calls).toEqual([]);
    expect(logs.join("\n")).toContain("github.token.failed");
    expect(logs.join("\n")).not.toContain(TOKEN);
  });

  it("refuses answers over the size cap", async () => {
    const { instance } = proxy([ok([], { "content-length": String(10 * 1024 * 1024) })]);
    expect(await instance.get("zmij/teleclaude", ["issues"], q())).toMatchObject({
      status: 502,
      message: "GitHub's answer is too big",
    });
  });
});
