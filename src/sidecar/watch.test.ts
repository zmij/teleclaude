import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../shared/config.js";
import { DEFAULT_WATCH_TEXT } from "../shared/watch.js";
import { MessageStore } from "./store.js";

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

  it("takes release-published only when named, routed like the others", () => {
    const repo = config(`
github:
  repos:
    zmij/teleclaude:
      role: front-desk
      events: [release-published]
`).bots.get("alpha_bot")?.watch?.github?.repos[0];
    expect(repo).toMatchObject({
      route: "agent",
      role: "front-desk",
      events: ["release-published"],
    });
  });

  it("routes an event its own way when events: maps it, the rest by the entry", () => {
    const repo = config(
      `
github:
  repos:
    zmij/teleclaude:
      source: webhook
      session: dev
      events:
        issue-opened:
        pr-merged: {}
        release-published: { role: front-desk }
`,
      "    webhooks:\n      github:\n        secret: 0123456789abcdef0123",
    ).bots.get("alpha_bot")?.watch?.github?.repos[0];
    expect(repo).toMatchObject({
      route: "agent",
      session: "dev",
      source: "webhook",
      events: ["issue-opened", "pr-merged", "release-published"],
    });
    expect(Object.keys(repo?.byEvent ?? {})).toEqual(["release-published"]);
    expect(repo?.byEvent?.["release-published"]).toMatchObject({
      route: "agent",
      role: "front-desk",
      source: "webhook",
      events: ["release-published"],
    });
    expect(repo?.byEvent?.["release-published"]?.session).toBeUndefined();
  });

  it("lets an event's own route replace the entry's definition and post", () => {
    const repo = config(`
github:
  repos:
    zmij/teleclaude:
      route: deterministic
      chat: -100123
      topic: 57
      text: "{icon} {title}"
      events:
        pr-merged:
        release-published:
          route: triage
          instructions: Post the notes in short.
          chat: -100456
`).bots.get("alpha_bot")?.watch?.github?.repos[0];
    const release = repo?.byEvent?.["release-published"];
    expect(release).toMatchObject({
      route: "triage",
      triage: { instructions: "Post the notes in short." },
      chat: -100456,
    });
    expect(release?.topic).toBeUndefined();
    expect(release?.text).not.toBe("{icon} {title}");
  });

  it("refuses an unknown event or an empty map of events", () => {
    expect(() =>
      config(`
github:
  repos:
    zmij/teleclaude:
      events: { release-made: {} }
`),
    ).toThrow(/unknown event release-made/);
    expect(() =>
      config(`
github:
  repos:
    zmij/teleclaude:
      events: {}
`),
    ).toThrow(/must list events/);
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
    // Without apps the bot can't make the button.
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
    // What the button needs of GitHub the extension checks (extensions/github/config.test.ts).
    const apps = `    webhooks: { listen: 127.0.0.1:8470, base-path: /tlc }
    apps: { public-url: https://wip.example.test/tlc }
`;
    const repo = config(watch("deterministic"), apps).bots.get("alpha_bot")?.watch?.github
      ?.repos[0];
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

describe("the watch tables", () => {
  let dir: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-watch-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("upgrades a schema 30 store with the watch tables", async () => {
    store.close();
    const file = path.join(dir, "bot.sqlite");
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE watch_dropped; DROP TABLE watch_queue; PRAGMA user_version = 30;");
    db.close();
    store = MessageStore.open(file);
    store.watch.enqueue("github", "a/b", "{}", T0, 1);
    store.watch.enqueue("github", "a/b", "{}", T0, 1);
    expect(store.watch.queueCounts("github").get("a/b")).toEqual({ queued: 1, dropped: 1 });
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 56 });
    check.close();
  });

  it("counts the dropped events of a source that keeps no cursor row here", () => {
    let dropped = 0;
    for (let n = 1; n <= 4; n += 1) {
      dropped += store.watch.enqueue("probe", "x", `{"n":${n}}`, T0, 2);
    }
    expect(dropped).toBe(2);
    expect(store.watch.queueCounts("probe").get("x")).toEqual({ queued: 2, dropped: 2 });
  });
});
