import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { githubExtension } from "../extensions/github/index.js";
import { GITHUB_USERS_SCHEMA } from "../extensions/github/user-store.js";
import type { ExtensionDefinition } from "../src/extension-sdk/index.js";
import { Logger } from "../src/shared/telemetry/logger.js";
import { EventRouter } from "../src/switchboard/event-router.js";
import { ExtensionHost } from "../src/switchboard/extensions.js";
import { handoffPath, readHandoff } from "../src/switchboard/handoff.js";
import { type GithubHandoff, MessageStore } from "../src/switchboard/store.js";
import { WATCH_SCHEMA } from "../src/switchboard/watch-store.js";

/** GitHub's data moving out of the bot's store into its extension (schema 50). */
describe("the GitHub handoff", () => {
  let dir: string;
  let file: string;
  const T0 = Date.UTC(2026, 11, 10, 12);

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-handoff-"));
    file = path.join(dir, "alpha_bot.sqlite");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** A schema 49 store, as the version before this one left it, with GitHub's rows. */
  function schema49(github: boolean): void {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec(`DROP TABLE watch_dropped; ${WATCH_SCHEMA} ${GITHUB_USERS_SCHEMA}`);
    if (github) {
      db.exec(`
        INSERT INTO github_users VALUES (42, 7, 'octo', NULL, 'enc-access', NULL, 'enc-refresh', NULL, 'active', ${T0}, ${T0});
        INSERT INTO github_actions VALUES (1, ${T0}, 42, 'octo', 'board', 'a/b', 'approve', 'pull/3@${"c".repeat(40)}', 'approved');
        INSERT INTO watch_cursors (source, target, since, url, etag, baseline_at, polled_at, dropped)
          VALUES ('github', 'a/b', '2026-12-10T11:00:00Z', 'https://api.github.com/x', 'W/"e"', ${T0 - 1000}, ${T0}, 2);
        INSERT INTO watch_items VALUES ('github', 'a/b', '3', 'open', ${T0}), ('github', 'a/b', '4', 'merged', ${T0 - 5});
        INSERT INTO watch_queue (source, target, event, queued_at) VALUES ('github', 'a/b', '{"n":1}', ${T0});
      `);
    }
    db.exec("PRAGMA user_version = 49");
    db.close();
  }

  function tables(): string[] {
    const db = new DatabaseSync(file, { readOnly: true });
    const names = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((row) => row.name);
    db.close();
    return names;
  }

  it("writes GitHub's rows to a handoff file, drops its tables and keeps the queue", () => {
    schema49(true);
    const store = MessageStore.open(file);
    const handoff = readHandoff(file, "github") as GithubHandoff;
    expect(handoff.users).toEqual([expect.objectContaining({ user_id: 42, login: "octo" })]);
    expect(handoff.actions).toEqual([expect.objectContaining({ id: 1, outcome: "approved" })]);
    expect(handoff.cursors).toEqual([
      {
        target: "a/b",
        since: "2026-12-10T11:00:00Z",
        url: "https://api.github.com/x",
        etag: 'W/"e"',
        baseline_at: T0 - 1000,
        polled_at: T0,
      },
    ]);
    expect(handoff.items).toHaveLength(2);
    expect(tables()).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^(github_|watch_cursors|watch_items)/)]),
    );
    // The queue is the core's, and so are its dropped counts.
    expect(store.watch.queueCounts("github").get("a/b")).toEqual({ queued: 1, dropped: 2 });
    store.close();
    // Opening again neither writes the file anew nor fails.
    expect(MessageStore.open(file).watch.queued("github")).toHaveLength(1);
  });

  it("writes no file for a store without GitHub data, nor for a new one", () => {
    schema49(false);
    MessageStore.open(file).close();
    expect(existsSync(handoffPath(file, "github"))).toBe(false);
    expect(existsSync(path.join(dir, "alpha_bot.handoff"))).toBe(false);
  });

  it("is imported by the extension on its first load, and the file goes", async () => {
    schema49(true);
    const store = MessageStore.open(file);
    const logs: string[] = [];
    const events = new Logger({
      level: "info",
      sinks: [(record) => logs.push(JSON.stringify(record))],
    });
    const host = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      storeFile: file,
      sections: [{ name: "github", value: {}, where: "config: test" }],
      load: async () =>
        githubExtension({ startDelayMs: 60 * 60_000 }) as unknown as ExtensionDefinition,
      events,
      dataDir: dir,
      router: new EventRouter({
        store: store.watch,
        events,
        toSession: () => false,
        post: async () => {},
      }),
      telegram: { send: async () => [1] },
    });
    await host.start();
    await host.stop();
    store.close();
    expect(existsSync(handoffPath(file, "github"))).toBe(false);
    expect(logs.join("\n")).toMatch(/github\.handoff_imported/);
    const users = new DatabaseSync(path.join(dir, "alpha_bot.ext", "github", "users.sqlite"));
    expect(users.prepare("SELECT user_id, login, access_token FROM github_users").all()).toEqual([
      { user_id: 42, login: "octo", access_token: "enc-access" },
    ]);
    expect(users.prepare("SELECT COUNT(*) AS n FROM github_actions").get()).toEqual({ n: 1 });
    users.close();
    const kv = new DatabaseSync(path.join(dir, "alpha_bot.ext", "github", "storage.sqlite"));
    const get = (key: string) =>
      JSON.parse(
        (kv.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string }).value,
      ) as unknown;
    expect(get("cursor:a/b")).toEqual({
      since: "2026-12-10T11:00:00Z",
      url: "https://api.github.com/x",
      etag: 'W/"e"',
      baselineAt: T0 - 1000,
      polledAt: T0,
    });
    expect(get("items:a/b")).toEqual({ "3": ["open", T0], "4": ["merged", T0 - 5] });
    kv.close();
  });
});
