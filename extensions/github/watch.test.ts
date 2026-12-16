import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExtensionDefinition } from "../../src/extension-sdk/index.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import {
  DEFAULT_WATCH_TEXT,
  type RepoWatch,
  type WatchBacklogEvent,
  type WatchConfig,
  type WatchSessionEvent,
} from "../../src/shared/watch.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { fakeHttp, issue, MIN, release, response, T0 } from "./fakes.js";
import { type GithubExtensionHandle, githubExtension } from "./index.js";
import type { HttpGet } from "./poll.js";
import type { GithubWatch } from "./watch.js";

describe("the GitHub watch", () => {
  let dir: string;
  let store: MessageStore;
  let logs: string[];
  const hosts: ExtensionHost[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-watch-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    logs = [];
  });

  afterEach(async () => {
    for (const host of hosts.splice(0)) {
      await host.stop();
    }
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  /**
   * The extension on a bot, as the switchboard runs it: its source routed by the
   * core's router (the session and the posts faked).
   */
  async function service(
    watch: WatchConfig,
    http: HttpGet,
    options: { attached?: () => boolean; now?: () => number; staleAfterMs?: number } = {},
  ) {
    const delivered: (WatchSessionEvent | WatchBacklogEvent)[] = [];
    const posts: {
      chatId: number;
      threadId?: number;
      text: string;
      approve?: string;
    }[] = [];
    const now = options.now ?? (() => T0);
    const events = new Logger({
      level: "info",
      sinks: [(record) => logs.push(JSON.stringify(record))],
    });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: (event) => {
        if (options.attached?.() === false) {
          return false;
        }
        delivered.push(event);
        return true;
      },
      staleAfterMs: () => options.staleAfterMs ?? 0,
      post: async (chatId, threadId, text, extra) => {
        // The first button: the Approve button, when there is one.
        const approve = (extra as { text: string }[][] | undefined)?.[0]?.[0]?.text;
        posts.push({
          chatId,
          ...(threadId !== undefined && { threadId }),
          text: text.text,
          ...(approve !== undefined && { approve }),
        });
      },
      now,
    });
    const handle: GithubExtensionHandle = {};
    // GitHub's answer for a pull request's head (an Approve button reads it when it goes out).
    const fetchFake = (async () =>
      new Response(JSON.stringify({ state: "open", head: { sha: "d".repeat(40) } }), {
        status: 200,
      })) as typeof fetch;
    const definition = githubExtension(
      { http, now, startDelayMs: 60 * MIN, fetch: fetchFake, env: { GH: "token" } },
      handle,
    );
    const host = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: [
        {
          name: "github",
          value: {
            watch: watch.github,
            // As written in the config: the extension parses it.
            access: {
              "token-env": "GH",
              repos: ["a/b"],
              "user-auth": {
                "client-id": "Iv23liFAKEFAKE00",
                "client-secret-file": path.join(dir, "secret"),
                "key-file": path.join(dir, "key"),
                actions: ["approve"],
              },
            },
          },
          where: "config: test",
        },
      ],
      load: async () => definition as unknown as ExtensionDefinition,
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
      apps: () => ({
        push: () => {},
        notify: async () => {},
        get: (id) =>
          id === "github-board"
            ? {
                id,
                title: "Board",
                isolation: "path",
                discarded: false,
                routes: [{ name: "gh", type: "github-user", params: { repo: "a/b" } }],
              }
            : undefined,
        canOpen: async () => true,
        directLink: () => undefined,
      }),
    });
    hosts.push(host);
    await host.start();
    const github = handle.watch as GithubWatch;
    const svc = {
      pollDue: (force?: boolean) => github.pollDue(force),
      describe: () => github.describe(),
      flushQueue: () => router.flushQueue(),
      cursor: (repo: string) => github.repoState(repo).cursor(),
    };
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
    const { svc, delivered } = await service(watch, http);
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
    const restarted = await service(watch, http);
    queue.push(response(200, []));
    await restarted.svc.pollDue(true);
    expect(restarted.svc.cursor("a/b")?.since).toBe("2026-12-10T12:01:00Z");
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
    const { svc, posts } = await service(watch, http);
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(response(200, [issue(7, { created: T0 + MIN, title: "**not bold**" })]));
    await svc.pollDue(true);
    expect(posts).toEqual([
      { chatId: -100123, threadId: 57, text: "🆕 #7 **not bold** by someone" },
    ]);
  });

  it("polls only the releases of a watch that routes releases alone, and posts them", async () => {
    const { http, queue, requests } = fakeHttp();
    const watch: WatchConfig = {
      github: {
        intervalMs: 5 * MIN,
        budgetPerHour: 50,
        repos: [
          {
            repo: "a/b",
            route: "deterministic",
            events: ["release-published"],
            chat: -100123,
            text: DEFAULT_WATCH_TEXT,
          },
        ],
      },
    };
    const { svc, posts } = await service(watch, http);
    queue.push(response(200, [release(1)], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(response(200, [release(2, { published: T0 + MIN }), release(1)]));
    await svc.pollDue(true);
    expect(requests.map((request) => request.url)).toEqual([
      "https://api.github.com/repos/a/b/releases?per_page=30",
      "https://api.github.com/repos/a/b/releases?per_page=30",
    ]);
    expect(posts).toEqual([
      {
        chatId: -100123,
        text: "🚀 a/b v0.1.2 released: teleclaude v0.1.2 (github-actions[bot])\nhttps://github.com/a/b/releases/tag/v0.1.2",
      },
    ]);
  });

  it("hands a release to the session with its notes, beside issue events", async () => {
    const { http, queue, requests } = fakeHttp();
    const watch: WatchConfig = {
      github: {
        intervalMs: 5 * MIN,
        budgetPerHour: 50,
        repos: [
          {
            repo: "a/b",
            route: "agent",
            role: "front-desk",
            events: ["issue-opened", "release-published"],
            text: DEFAULT_WATCH_TEXT,
          },
        ],
      },
    };
    const { svc, delivered } = await service(watch, http);
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(response(200, [issue(5, { created: T0 + MIN })]));
    queue.push(response(200, [release(2, { published: T0 + 2 * MIN })]));
    await svc.pollDue(true);
    expect(requests.map((request) => request.url.split("?")[0])).toEqual([
      "https://api.github.com/repos/a/b/issues",
      "https://api.github.com/repos/a/b/releases",
      "https://api.github.com/repos/a/b/issues",
      "https://api.github.com/repos/a/b/releases",
    ]);
    expect(delivered.map((event) => (event as WatchSessionEvent).event)).toMatchObject([
      { kind: "issue", number: 5 },
      { kind: "release", tag: "v0.1.2", notes: "- notes of v0.1.2", action: "published" },
    ]);
    expect((delivered[1] as WatchSessionEvent).watch).toMatchObject({
      route: "agent",
      role: "front-desk",
    });
  });

  it("routes an event with its own route by it, the others by the entry", async () => {
    const { http, queue } = fakeHttp();
    const own: RepoWatch = {
      repo: "a/b",
      route: "agent",
      role: "front-desk",
      events: ["release-published"],
      text: DEFAULT_WATCH_TEXT,
    };
    const watch: WatchConfig = {
      github: {
        intervalMs: 5 * MIN,
        budgetPerHour: 50,
        repos: [
          {
            repo: "a/b",
            route: "deterministic",
            events: ["issue-opened", "release-published"],
            chat: -100123,
            text: "{icon} #{number} {title}",
            byEvent: { "release-published": own },
          },
        ],
      },
    };
    const { svc, delivered, posts } = await service(watch, http);
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    queue.push(response(200, [], { date: new Date(T0).toUTCString() }));
    await svc.pollDue(true);
    queue.push(response(200, [issue(5, { created: T0 + MIN })]));
    queue.push(response(200, [release(2, { published: T0 + 2 * MIN })]));
    await svc.pollDue(true);
    expect(posts).toEqual([{ chatId: -100123, text: "🆕 #5 Item 5" }]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      watch: { route: "agent", role: "front-desk" },
      event: { kind: "release", tag: "v0.1.2" },
    });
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
    const { svc, posts } = await service(watch, http);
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
    expect(posts).toEqual([
      { chatId: -100123, text: "🆕 issue opened: #1" },
      { chatId: -100123, text: "🔀 PR opened: #2", approve: "✅ Approve #2" },
      { chatId: -100123, text: "🔀 PR opened: #3" },
      { chatId: -100123, text: "👀 PR ready for review: #3", approve: "✅ Approve #3" },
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
    const { svc, delivered } = await service(agentWatch, http, {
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
    const { svc } = await service(agentWatch, http, { attached: () => false });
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
  });

  it("summarises queued events past stale-after for the main session", async () => {
    const { http, queue } = fakeHttp();
    let now = T0;
    let attached = false;
    const { svc, delivered } = await service(agentWatch, http, {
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
});
