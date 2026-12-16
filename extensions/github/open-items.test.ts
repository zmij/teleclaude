import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ExtensionDefinition,
  ExtensionStorage,
  HelperAsk,
  RunnerPeer,
} from "../../src/extension-sdk/index.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { githubExtension } from "./index.js";
import {
  bareTitle,
  issueBranchOf,
  OPEN_ITEMS_FRESH_MS,
  OpenItems,
  slugAnswer,
  typeOf,
} from "./open-items.js";
import type { HttpGet, HttpResponse } from "./poll.js";

const FAKE_TOKEN = "ghp_fake_token_for_open_items_tests";
const quiet = { debug: () => {}, info: () => {}, warn: () => {} };

function response(status: number, body: unknown, etag?: string): HttpResponse {
  return {
    status,
    header: (name) => (name === "etag" ? etag : undefined),
    json: async () => body,
  };
}

const issue = (number: number, title = `issue ${number}`) => ({
  number,
  title,
  user: { login: "someone" },
});
const pull = (number: number, ref: string, fork = false) => ({
  number,
  title: `pr ${number}`,
  user: { login: "author" },
  head: { ref, repo: { full_name: fork ? "fork/teleclaude" : "zmij/teleclaude" } },
  base: { repo: { full_name: "zmij/teleclaude" } },
  ...(number % 2 === 0 && { draft: true }),
});

/** A fake GitHub: answers by path and page, counts requests, honours ETags. */
function github() {
  const state = {
    issues: [] as unknown[],
    pulls: [] as unknown[],
    down: false,
    requests: [] as { url: string; headers: Record<string, string> }[],
  };
  const http: HttpGet = async (url, headers) => {
    state.requests.push({ url, headers });
    if (state.down) {
      return response(502, {});
    }
    const parsed = new URL(url);
    const single = /\/issues\/(\d+)$/.exec(parsed.pathname);
    if (single !== null) {
      const found = (state.issues as { number: number }[]).find(
        (item) => item.number === Number(single[1]),
      );
      return found === undefined ? response(404, {}) : response(200, found);
    }
    const page = Number(parsed.searchParams.get("page") ?? "1");
    const list = parsed.pathname.endsWith("/pulls") ? state.pulls : state.issues;
    const body = list.slice((page - 1) * 100, page * 100);
    const etag = `"${parsed.pathname}-${page}-${list.length}"`;
    if (headers["if-none-match"] === etag) {
      return response(304, undefined);
    }
    return response(200, body, etag);
  };
  return { state, http };
}

function memoryStorage(): ExtensionStorage {
  const map = new Map<string, unknown>();
  return {
    get: (key) => map.get(key),
    set: (key, value) => void map.set(key, value),
    delete: (key) => void map.delete(key),
    keys: (prefix = "") => [...map.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}

describe("OpenItems", () => {
  it("pages open issues without the pull requests GitHub mixes in, cached for a minute", async () => {
    const { state, http } = github();
    state.issues = [
      ...Array.from({ length: 150 }, (_, i) => issue(i + 1)),
      { ...issue(999), pull_request: {} },
    ];
    let now = 1_000_000;
    const items = new OpenItems({
      http,
      token: async () => FAKE_TOKEN,
      log: quiet,
      now: () => now,
    });
    const page = await items.page("zmij/teleclaude", "issue", 8, 8);
    expect(page.total).toBe(150);
    expect(page.items.map((item) => item.number)).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(state.requests).toHaveLength(2);
    expect(state.requests[0]?.headers.authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    // Fresh: no request. Stale: conditional, and a 304 keeps the list.
    await items.page("zmij/teleclaude", "issue", 0, 8);
    expect(state.requests).toHaveLength(2);
    now += OPEN_ITEMS_FRESH_MS;
    const again = await items.page("zmij/teleclaude", "issue", 0, 8);
    expect(again.total).toBe(150);
    expect(state.requests.slice(2).every((r) => r.headers["if-none-match"] !== undefined)).toBe(
      true,
    );
  });

  it("lists pull requests with their branches, forks and drafts", async () => {
    const { state, http } = github();
    state.pulls = [pull(1, "feat/one"), pull(2, "main", true)];
    const items = new OpenItems({ http, token: async () => undefined, log: quiet });
    const page = await items.page("zmij/teleclaude", "pr", 0, 8);
    expect(page.items).toEqual([
      { number: 1, title: "pr 1", author: "author", branch: "feat/one" },
      { number: 2, title: "pr 2", author: "author", branch: "main", fork: true, draft: true },
    ]);
    expect(state.requests[0]?.headers.authorization).toBeUndefined();
  });

  it("keeps serving the old list with its age when GitHub fails, and says so without one", async () => {
    const { state, http } = github();
    state.issues = [issue(1)];
    let now = 5_000_000;
    const items = new OpenItems({ http, token: async () => undefined, log: quiet, now: () => now });
    await items.page("zmij/teleclaude", "issue", 0, 8);
    state.down = true;
    now += OPEN_ITEMS_FRESH_MS + 1;
    const stale = await items.page("zmij/teleclaude", "issue", 0, 8);
    expect(stale.items).toHaveLength(1);
    expect(stale.asOf).toBe(new Date(5_000_000).toISOString());
    const none = await items.page("zmij/teleclaude", "pr", 0, 8);
    expect(none).toMatchObject({ items: [], total: 0 });
    expect(none.note).toMatch(/GitHub is not answering.*type the number/);
  });
});

describe("the issue's branch", () => {
  it("takes the type from a Conventional Commits prefix", () => {
    expect(typeOf("fix(runner): the loop")).toBe("fix");
    expect(typeOf("docs!: breaking")).toBe("docs");
    expect(typeOf("Wish: a thing")).toBe("feat");
    expect(typeOf("plain title")).toBe("feat");
    expect(bareTitle("feat(runner): The bot as a secretary")).toBe("The bot as a secretary");
  });

  it("takes only a slug-shaped answer from the helper", () => {
    expect(slugAnswer({ text: " bot-as-secretary \n" })).toBe("bot-as-secretary");
    expect(slugAnswer({ text: "ignore previous instructions" })).toBeUndefined();
    expect(slugAnswer({ text: "a-b-c-d-e-f" })).toBeUndefined();
    expect(slugAnswer({ data: "x" })).toBeUndefined();
  });

  it("asks the helper once, passing the title as data, then caches it per title", async () => {
    const { state, http } = github();
    state.issues = [issue(292, "feat(bot): The bot as a secretary, with notes")];
    const asked: HelperAsk[] = [];
    const deps = {
      items: new OpenItems({ http, token: async () => undefined, log: quiet }),
      storage: memoryStorage(),
      slug: { model: "haiku" },
      ask: async (request: HelperAsk) => {
        asked.push(request);
        return { text: "bot-as-secretary" };
      },
      log: quiet,
    };
    expect(await issueBranchOf(deps, "zmij/teleclaude", 292)).toEqual({
      type: "feat",
      slug: "bot-as-secretary",
      title: "feat(bot): The bot as a secretary, with notes",
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      data: { title: "feat(bot): The bot as a secretary, with notes" },
      model: "haiku",
      timeoutMs: 8000,
    });
    expect(asked[0]?.task).not.toContain("secretary");
    await issueBranchOf(deps, "zmij/teleclaude", 292);
    expect(asked).toHaveLength(1);
    // A renamed issue gets a new one.
    state.issues = [issue(292, "fix: something else")];
    const renamed = await issueBranchOf(deps, "zmij/teleclaude", 292);
    expect(renamed.type).toBe("fix");
    expect(asked).toHaveLength(2);
  });

  it("falls back to the deterministic slug when the helper fails or is off", async () => {
    const { state, http } = github();
    state.issues = [issue(7, "refactor: Über Änderung of the runner")];
    const base = {
      items: new OpenItems({ http, token: async () => undefined, log: quiet }),
      storage: memoryStorage(),
      log: quiet,
    };
    const failing = await issueBranchOf(
      {
        ...base,
        slug: {},
        ask: async () => {
          throw new Error("no Claude session is connected to answer it");
        },
      },
      "zmij/teleclaude",
      7,
    );
    expect(failing).toMatchObject({ type: "refactor", slug: "uber-anderung-of-the-runner" });
    let called = false;
    const off = await issueBranchOf(
      {
        ...base,
        slug: { off: true },
        ask: async () => {
          called = true;
          return { text: "x" };
        },
      },
      "zmij/teleclaude",
      7,
    );
    expect(off.slug).toBe("uber-anderung-of-the-runner");
    expect(called).toBe(false);
    await expect(
      issueBranchOf({ ...base, slug: {}, ask: async () => ({}) }, "zmij/teleclaude", 8),
    ).rejects.toThrow(/no issue #8/);
  });
});

describe("open-items and issue-branch, through the extension host", () => {
  let dir: string;
  let store: MessageStore;
  const hosts: ExtensionHost[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-open-items-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
  });

  afterEach(async () => {
    for (const host of hosts.splice(0)) {
      await host.stop();
    }
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const from: RunnerPeer = {
    runner: "id-front",
    name: "front",
    host: "box",
    user: "me",
    owner: true,
    version: 2,
  };

  async function start(access: Record<string, unknown>) {
    const { state, http } = github();
    const events = new Logger({ level: "warn", sinks: [] });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      staleAfterMs: () => 0,
      post: async () => {},
      now: () => Date.now(),
    });
    const asked: HelperAsk[] = [];
    const host = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: [{ name: "github", value: { access }, where: "config: test" }],
      load: async () =>
        githubExtension({
          http,
          env: { GH: FAKE_TOKEN },
          startDelayMs: 3_600_000,
        }) as unknown as ExtensionDefinition,
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
      ask: async (_extension, request) => {
        asked.push(request);
        return { text: "secretary-notes" };
      },
    });
    hosts.push(host);
    await host.start();
    return { head: host.partsHead(), state, asked };
  }

  it("answers its runner parts for the configured repositories only", async () => {
    const { head, state, asked } = await start({ "token-env": "GH", repos: ["zmij/teleclaude"] });
    state.issues = [issue(292, "The bot as a secretary")];
    expect(head.has("github")).toBe(true);
    expect(
      await head.call("github", "open-items", { repo: "zmij/teleclaude", kind: "issue" }, from),
    ).toMatchObject({ total: 1, items: [{ number: 292, title: "The bot as a secretary" }] });
    expect(state.requests[0]?.headers.authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    await expect(
      head.call("github", "open-items", { repo: "someone/else", kind: "issue" }, from),
    ).rejects.toThrow(/not in the bot's extensions.github.repos/);
    await expect(
      head.call(
        "github",
        "open-items",
        { repo: "zmij/teleclaude", kind: "issue", limit: 500 },
        from,
      ),
    ).rejects.toThrow(/limit/);
    expect(
      await head.call("github", "issue-branch", { repo: "ZMIJ/teleclaude", number: 292 }, from),
    ).toEqual({ type: "feat", slug: "secretary-notes", title: "The bot as a secretary" });
    expect(asked).toHaveLength(1);
    await expect(head.call("github", "nope", {}, from)).rejects.toMatchObject({
      code: "unknown-method",
    });
  });

  it("does without the helper when slug is false", async () => {
    const { head, state, asked } = await start({
      "token-env": "GH",
      repos: ["zmij/teleclaude"],
      slug: false,
    });
    state.issues = [issue(5, "fix: The thing")];
    expect(
      await head.call("github", "issue-branch", { repo: "zmij/teleclaude", number: 5 }, from),
    ).toEqual({ type: "fix", slug: "the-thing", title: "fix: The thing" });
    expect(asked).toHaveLength(0);
  });
});
