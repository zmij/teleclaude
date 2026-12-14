import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../shared/config.js";
import { Logger } from "../shared/telemetry/logger.js";
import {
  DEFAULT_WATCH_TEXT,
  type WatchBacklogEvent,
  type WatchConfig,
  type WatchSessionEvent,
} from "../shared/watch.js";
import { MessageStore } from "./store.js";
import { WatchService } from "./watch.js";
import {
  changesOf,
  type HttpGet,
  type HttpResponse,
  parseGithubItem,
  pollGithubRepo,
  type RepoState,
  retryAt,
} from "./watch-github.js";

const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const T0 = Date.parse("2026-12-10T12:00:00Z");
const MIN = 60_000;

function config(watch: string, extraBots = ""): ReturnType<typeof parseConfig> {
  return parseConfig(`
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    watch:
${watch
  .split("\n")
  .map((line) => `      ${line}`)
  .join("\n")}
${extraBots}`);
}

describe("watch config", () => {
  it("parses a GitHub watch with defaults", () => {
    const bot = config(`
github:
  repos:
    Zmij/Teleclaude: {}
`).bots.get("alpha_bot");
    expect(bot?.watch?.github).toEqual({
      intervalMs: 5 * MIN,
      budgetPerHour: 50,
      repos: [
        {
          route: "agent",
          repo: "zmij/teleclaude",
          events: [
            "issue-opened",
            "issue-closed",
            "issue-reopened",
            "pr-opened",
            "pr-closed",
            "pr-merged",
            "pr-reopened",
            "pr-ready-for-review",
          ],
          text: DEFAULT_WATCH_TEXT,
        },
      ],
    });
  });

  it("parses a deterministic watch with chat, topic, events and text", () => {
    const repo = config(`
github:
  interval: 10m
  repos:
    zmij/teleclaude:
      route: deterministic
      chat: -1005844804950
      topic: 57
      events: [issue-opened, pr-merged]
      text: "{icon} #{number} {title}"
`).bots.get("alpha_bot")?.watch?.github?.repos[0];
    expect(repo).toMatchObject({
      route: "deterministic",
      chat: -1005844804950,
      topic: 57,
      events: ["issue-opened", "pr-merged"],
      text: "{icon} #{number} {title}",
    });
  });

  it("takes approve-button on a deterministic watch, and refuses it elsewhere", () => {
    const watch = (route: string) => `
github:
  repos:
    zmij/teleclaude:
      route: ${route}
      chat: -100123
      approve-button: { app: github-board }
`;
    // Without apps and github.user-auth the bot can't make the button.
    expect(() => config(watch("deterministic"))).toThrow(/Approve buttons need apps/);
    expect(() => config(watch("agent"))).toThrow(/route must be deterministic/);
    expect(() => config(watch("deterministic").replace("github-board", "B"))).toThrow(
      /approve-button.app/,
    );
    // An unknown key is ignored: it is the missing apps that stop it.
    expect(() =>
      config(
        watch("deterministic").replace("{ app: github-board }", "{ app: github-board, x: 1 }"),
      ),
    ).toThrow(/Approve buttons need apps/);
    const apps = `    webhooks: { listen: 127.0.0.1:8470, base-path: /tlc }
    apps: { public-url: https://wip.example.test/tlc }
`;
    const github = (auth: string, repos = "zmij/teleclaude") => `    github:
      token-env: GH
      repos: [${repos}]
${auth}`;
    const userAuth = (actions: string) =>
      `      user-auth: { client-id: Iv23liFAKEFAKE00, client-secret-file: /a, key-file: /b${actions} }
`;
    expect(() => config(watch("deterministic"), apps)).toThrow(/actions: \[approve\]/);
    expect(() => config(watch("deterministic"), apps + github(userAuth("")))).toThrow(
      /actions: \[approve\]/,
    );
    expect(() =>
      config(watch("deterministic"), apps + github(userAuth(", actions: [approve]"), "a/b")),
    ).toThrow(/doesn't list zmij\/teleclaude/);
    const repo = config(
      watch("deterministic"),
      apps + github(userAuth(", actions: [approve]")),
    ).bots.get("alpha_bot")?.watch?.github?.repos[0];
    expect(repo?.approveButton).toEqual({ app: "github-board" });
  });

  it("parses helper routes with their instructions", () => {
    const repo = config(`
github:
  repos:
    a/b:
      route: triage
      instructions: Post new issues.
      model: haiku
      chat: -100123
`).bots.get("alpha_bot")?.watch?.github?.repos[0];
    expect(repo).toMatchObject({
      route: "triage",
      triage: { instructions: "Post new issues.", model: "haiku" },
      chat: -100123,
    });
  });

  it.each([
    ["github:\n  repos: {}", /at least one owner\/name/],
    ["github:\n  repos:\n    nope: {}", /owner\/name/],
    ["github:\n  interval: 30s\n  repos:\n    a/b: {}", /at least 1m/],
    ["github:\n  repos:\n    a/b:\n      route: deterministic", /set chat/],
    ["github:\n  repos:\n    a/b:\n      events: [issue-edited]", /unknown event issue-edited/],
    ["github:\n  repos:\n    a/b:\n      text: hi", /only to route deterministic/],
    ["github:\n  repos:\n    a/b:\n      route: triage", /needs instructions/],
    ["github:\n  repos:\n    a/b:\n      topic: 5", /topic needs chat/],
    [
      "github:\n  repos:\n    a/b:\n      route: deterministic\n      chat: -1\n      text: '{body}'",
      /unknown placeholder \{body\}/,
    ],
  ])("refuses %s", (watch, error) => {
    expect(() => config(watch)).toThrow(error);
  });

  it("ignores gitlab: {} with a warning", () => {
    expect(config("gitlab: {}").warnings).toEqual([
      expect.stringMatching(/watch: ignored unknown key "gitlab"/),
    ]);
  });

  it("refuses polls beyond GitHub's anonymous budget, across bots", () => {
    // 4 repositories every 5 minutes: 48 an hour, within the 50.
    expect(() =>
      config(`
github:
  repos:
    a/a: {}
    a/b: {}
    a/c: {}
    a/d: {}
`),
    ).not.toThrow();
    // A second bot's polls (6 an hour) push it over.
    expect(() =>
      config(
        `
github:
  repos:
    a/a: {}
    a/b: {}
    a/c: {}
    a/d: {}
`,
        `  beta_bot:
    api-key: "222222:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"
    owner-id: 1002
    watch:
      github:
        interval: 10m
        repos:
          x/y: {}
`,
      ),
    ).toThrow(ConfigError);
    expect(() =>
      config(`
github:
  interval: 1m
  repos:
    a/a: {}
`),
    ).toThrow(/60 requests an hour/);
  });

  it("takes a budget of up to GitHub's 60 an hour", () => {
    const watch = `
github:
  budget: 60
  repos:
    a/a: {}
    a/b: {}
    a/c: {}
    a/d: {}
    a/e: {}
`;
    // 5 repositories every 5 minutes: 60 an hour, over the default 50 but within 60.
    expect(config(watch).bots.get("alpha_bot")?.watch?.github?.budgetPerHour).toBe(60);
    expect(() => config(watch.replace("budget: 60", "budget: 40"))).toThrow(/budget is 40/);
    expect(() => config(watch.replace("budget: 60", "budget: 61"))).toThrow(/1 to 60/);
    expect(() => config(watch.replace("budget: 60", "budget: 0"))).toThrow(/1 to 60/);
  });
});

/** A GitHub issue as the API returns it (only the fields the poller reads). */
function issue(
  number: number,
  fields: {
    state?: "open" | "closed";
    created?: number;
    updated?: number;
    closed?: number;
    pr?: boolean;
    merged?: number;
    reason?: string;
    title?: string;
    draft?: boolean;
  } = {},
): Record<string, unknown> {
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  return {
    number,
    title: fields.title ?? `Item ${number}`,
    user: { login: "someone" },
    state: fields.state ?? "open",
    state_reason: fields.reason ?? null,
    labels: [{ name: "bug" }],
    html_url: `https://github.com/a/b/issues/${number}`,
    created_at: iso(fields.created ?? T0),
    updated_at: iso(fields.updated ?? fields.created ?? T0),
    closed_at: fields.closed !== undefined ? iso(fields.closed) : null,
    ...(fields.pr === true && {
      draft: fields.draft === true,
      pull_request: { merged_at: fields.merged !== undefined ? iso(fields.merged) : null },
    }),
  };
}

function response(
  status: number,
  body: unknown = [],
  headers: Record<string, string> = {},
): HttpResponse {
  return {
    status,
    header: (name) => headers[name.toLowerCase()],
    json: async () => body,
  };
}

/** A fake GitHub: answers queued responses and records the requests. */
function fakeHttp(): {
  http: HttpGet;
  queue: HttpResponse[];
  requests: { url: string; headers: Record<string, string> }[];
} {
  const queue: HttpResponse[] = [];
  const requests: { url: string; headers: Record<string, string> }[] = [];
  return {
    queue,
    requests,
    http: async (url, headers) => {
      requests.push({ url, headers });
      const next = queue.shift();
      if (next === undefined) {
        throw new Error("no response queued");
      }
      return next;
    },
  };
}

function memoryState(): RepoState & { items: Map<string, string> } {
  const items = new Map<string, string>();
  let cursor: ReturnType<RepoState["cursor"]>;
  return {
    items,
    cursor: () => cursor,
    setCursor: (next) => {
      cursor = next;
    },
    states: (numbers) =>
      new Map(numbers.filter((n) => items.has(n)).map((n) => [n, items.get(n) as string])),
    setStates: (list) => {
      for (const { item, state } of list) {
        items.set(item, state);
      }
    },
  };
}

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

describe("WatchService", () => {
  let dir: string;
  let store: MessageStore;
  let logs: string[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-watch-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    logs = [];
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  function service(
    watch: WatchConfig,
    http: HttpGet,
    options: { attached?: () => boolean; now?: () => number; staleAfterMs?: number } = {},
  ) {
    const delivered: (WatchSessionEvent | WatchBacklogEvent)[] = [];
    const posts: {
      chatId: number;
      threadId?: number;
      text: string;
      approve?: { repo: string; pr: number; app: string };
    }[] = [];
    const svc = new WatchService({
      config: () => watch,
      store: store.watch,
      http,
      events: new Logger({ level: "info", sinks: [(record) => logs.push(JSON.stringify(record))] }),
      toSession: (event) => {
        if (options.attached?.() === false) {
          return false;
        }
        delivered.push(event);
        return true;
      },
      staleAfterMs: () => options.staleAfterMs ?? 0,
      post: async (chatId, threadId, text, approve) => {
        posts.push({
          chatId,
          ...(threadId !== undefined && { threadId }),
          text: text.text,
          ...(approve !== undefined && { approve }),
        });
      },
      now: options.now ?? (() => T0),
    });
    return { svc, delivered, posts };
  }

  it("hands new events to the session with the route's definition, and keeps the cursor", async () => {
    const { http, queue } = fakeHttp();
    const watch: WatchConfig = {
      github: {
        intervalMs: 5 * MIN,
        budgetPerHour: 50,
        repos: [
          {
            repo: "a/b",
            route: "triage",
            triage: { instructions: "Post new issues.", model: "haiku" },
            events: ["issue-opened"],
            chat: -100123,
            topic: 57,
            text: DEFAULT_WATCH_TEXT,
          },
        ],
      },
    };
    const { svc, delivered } = service(watch, http);
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(
      response(200, [
        issue(5, { created: T0 + MIN }),
        issue(6, { state: "closed", created: T0 - MIN, closed: T0 + MIN }),
      ]),
    );
    await svc.pollDue(true);
    // Only issue-opened is watched: #6's closing is left out.
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      type: "watch-event",
      watch: {
        source: "github",
        target: "a/b",
        route: "triage",
        instructions: "Post new issues.",
        model: "haiku",
        chatId: -100123,
        threadId: 57,
      },
      event: { number: 5, action: "opened", kind: "issue" },
    });
    // A new service (a restart) continues from the stored cursor: no new first look.
    const restarted = service(watch, http);
    queue.push(response(200, []));
    await restarted.svc.pollDue(true);
    expect(store.watch.cursor("github", "a/b")?.since).toBe("2026-12-10T12:01:00Z");
  });

  it("posts a deterministic watch's text, with people's text as plain values", async () => {
    const { http, queue } = fakeHttp();
    const watch: WatchConfig = {
      github: {
        intervalMs: 5 * MIN,
        budgetPerHour: 50,
        repos: [
          {
            repo: "a/b",
            route: "deterministic",
            events: ["issue-opened"],
            chat: -100123,
            topic: 57,
            text: "{icon} #{number} {title} by {author}",
            format: "markdown",
          },
        ],
      },
    };
    const { svc, posts } = service(watch, http);
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(response(200, [issue(7, { created: T0 + MIN, title: "**not bold**" })]));
    await svc.pollDue(true);
    expect(posts).toEqual([
      { chatId: -100123, threadId: 57, text: "🆕 #7 **not bold** by someone" },
    ]);
  });

  it("puts an Approve button under pull requests opened or marked ready, not drafts or issues", async () => {
    const { http, queue } = fakeHttp();
    const watch: WatchConfig = {
      github: {
        intervalMs: 5 * MIN,
        budgetPerHour: 50,
        repos: [
          {
            repo: "a/b",
            route: "deterministic",
            events: ["issue-opened", "pr-opened", "pr-ready-for-review"],
            chat: -100123,
            text: "{icon} {kind} {action}: #{number}",
            approveButton: { app: "github-board" },
          },
        ],
      },
    };
    const { svc, posts } = service(watch, http);
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(
      response(200, [
        issue(1, { created: T0 + MIN }),
        issue(2, { created: T0 + MIN, pr: true }),
        issue(3, { created: T0 + MIN, pr: true, draft: true }),
      ]),
    );
    await svc.pollDue(true);
    // #3 is marked ready later.
    queue.push(response(200, [issue(3, { created: T0 + MIN, updated: T0 + 2 * MIN, pr: true })]));
    await svc.pollDue(true);
    const approve = { repo: "a/b", app: "github-board" };
    expect(posts).toEqual([
      { chatId: -100123, text: "🆕 issue opened: #1" },
      { chatId: -100123, text: "🔀 PR opened: #2", approve: { ...approve, pr: 2 } },
      { chatId: -100123, text: "🔀 PR opened: #3" },
      { chatId: -100123, text: "👀 PR ready for review: #3", approve: { ...approve, pr: 3 } },
    ]);
  });

  const agentWatch: WatchConfig = {
    github: {
      intervalMs: 5 * MIN,
      budgetPerHour: 50,
      repos: [{ repo: "a/b", route: "agent", events: ["issue-opened"], text: DEFAULT_WATCH_TEXT }],
    },
  };

  it("queues events while no session is attached, and hands them over on attach", async () => {
    const { http, queue } = fakeHttp();
    let now = T0;
    let attached = false;
    const { svc, delivered } = service(agentWatch, http, {
      attached: () => attached,
      now: () => now,
    });
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(response(200, [issue(8, { created: T0 + MIN })]));
    now = T0 + 2 * MIN;
    await svc.pollDue(true);
    expect(delivered).toEqual([]);
    expect(svc.describe()).toEqual([
      "github a/b → agent, issue-opened, every 5 min; last polled 0 min ago; 1 queued for the next session",
    ]);
    // Still detached: the queue stays.
    await svc.flushQueue();
    expect(store.watch.queued("github")).toHaveLength(1);
    attached = true;
    await svc.flushQueue();
    expect(delivered).toMatchObject([
      { type: "watch-event", watch: { route: "agent", target: "a/b" }, event: { number: 8 } },
    ]);
    expect(store.watch.queued("github")).toEqual([]);
    expect(svc.describe()).toEqual([
      "github a/b → agent, issue-opened, every 5 min; last polled 0 min ago",
    ]);
    queue.push(response(429, {}, { "retry-after": "600" }));
    await svc.pollDue(true);
    expect(svc.describe()[0]).toContain("rate-limited by GitHub until");
    // Paused: nothing is asked until the limit resets.
    await svc.pollDue(true);
    expect(queue).toHaveLength(0);
  });

  it("caps the queue per repository, dropping the oldest and counting them", async () => {
    const { http, queue } = fakeHttp();
    const { svc } = service(agentWatch, http, { attached: () => false });
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    let dropped = 0;
    for (let n = 1; n <= 103; n += 1) {
      dropped += store.watch.enqueue("github", "a/b", `{"n":${n}}`, T0, 100);
    }
    expect(dropped).toBe(3);
    const queued = store.watch.queued("github");
    expect(queued).toHaveLength(100);
    expect(queued[0]?.event).toBe('{"n":4}');
    // Another repository's queue is its own.
    store.watch.enqueue("github", "c/d", "{}", T0, 100);
    expect(store.watch.queueCounts("github").get("a/b")).toEqual({ queued: 100, dropped: 3 });
    expect(svc.describe()[0]).toContain("100 queued for the next session; 3 dropped (queue full)");
    // c/d is not watched: forgotten on start.
    svc.start();
    svc.stop();
    expect(store.watch.queueCounts("github").has("c/d")).toBe(false);
  });

  it("counts the dropped events of a source that keeps no cursor row here", () => {
    let dropped = 0;
    for (let n = 1; n <= 4; n += 1) {
      dropped += store.watch.enqueue("probe", "x", `{"n":${n}}`, T0, 2);
    }
    expect(dropped).toBe(2);
    expect(store.watch.queueCounts("probe").get("x")).toEqual({ queued: 2, dropped: 2 });
  });

  it("summarises queued events past stale-after for the main session", async () => {
    const { http, queue } = fakeHttp();
    let now = T0;
    let attached = false;
    const { svc, delivered } = service(agentWatch, http, {
      attached: () => attached,
      now: () => now,
      staleAfterMs: 10 * MIN,
    });
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(response(200, [issue(8, { created: T0 + MIN })]));
    now = T0 + 2 * MIN;
    await svc.pollDue(true);
    queue.push(response(200, [issue(9, { created: T0 + 29 * MIN })]));
    now = T0 + 30 * MIN;
    await svc.pollDue(true);
    attached = true;
    await svc.flushQueue();
    expect(delivered).toMatchObject([
      { type: "watch-backlog", count: 1, events: [{ number: 8 }] },
      { type: "watch-event", event: { number: 9 } },
    ]);
    expect(store.watch.queued("github")).toEqual([]);
  });

  it("upgrades a schema 30 store with the watch tables", async () => {
    store.close();
    const file = path.join(dir, "bot.sqlite");
    const db = new DatabaseSync(file);
    db.exec(
      "DROP TABLE watch_cursors; DROP TABLE watch_items; DROP TABLE watch_queue; PRAGMA user_version = 30;",
    );
    db.close();
    store = MessageStore.open(file);
    store.watch.setCursor("github", "a/b", { since: "x", baselineAt: T0 });
    expect(store.watch.cursor("github", "a/b")).toEqual({ since: "x", baselineAt: T0 });
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 49 });
    check.close();
  });
});
