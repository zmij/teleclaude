import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type {
  Caller,
  ExtensionLog,
  ExtensionStorage,
  HelperAnswer,
  SourceEvent,
} from "../../src/extension-sdk/index.js";
import { MAX_WATCHED_EVENT_LENGTH } from "../../src/shared/watch.js";
import { DEFAULT_WATCH_MIN_SCORE, parseKnowledgeSection } from "./config.js";
import { Registry } from "./core/registry.js";
import { Knowledge } from "./knowledge.js";
import { splitEvent, WatchStore } from "./watches.js";

const OWNER = 100;
const CHAT = -1001;
const OTHER_CHAT = -1002;

const SECTION = {
  projects: {
    default: {
      kinds: {
        subject: { description: "An area someone works in", lifetime: "judged" },
        decision: { description: "A design choice made", lifetime: "until-superseded" },
      },
      "exclude-categories": [
        "one-time codes",
        { category: "Travel plans", action: "flag" },
        { category: "health", action: "refuse" },
      ],
      watches: {
        releases: { role: "dev", text: "release notes", on: ["new", "ended"] },
        ghost: { role: "nobody", references: [{ kind: "issue", uri: "zmij/teleclaude#1" }] },
      },
    },
  },
};

function memoryStorage(): ExtensionStorage {
  const map = new Map<string, unknown>();
  return {
    get: (key) => map.get(key),
    set: (key, value) => map.set(key, value),
    delete: (key) => map.delete(key),
    keys: (prefix = "") => [...map.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}

const caller = (identity: string, extra: Partial<Caller> = {}): Caller => ({
  identity,
  name: identity,
  roles: [],
  maySendTo: () => true,
  ...extra,
});

interface Harness {
  knowledge: Knowledge;
  registry: Registry;
  db: DatabaseSync;
  events: SourceEvent[];
  answers: HelperAnswer[];
  owner: string[];
  logs: { event: string; fields: Record<string, unknown> }[];
  timers: (() => void)[];
  fire: () => Promise<void>;
}

function harness(db = new DatabaseSync(":memory:"), section: unknown = SECTION): Harness {
  const registry = new Registry(db);
  const config = parseKnowledgeSection(section, { where: "extensions.knowledge" });
  const logs: Harness["logs"] = [];
  const log: ExtensionLog = {
    debug: () => {},
    info: (event, _text, fields) => logs.push({ event, fields: fields ?? {} }),
    warn: (event, _text, fields) => logs.push({ event, fields: fields ?? {} }),
  };
  const h = {
    registry,
    db,
    events: [] as SourceEvent[],
    answers: [] as HelperAnswer[],
    owner: [] as string[],
    logs,
    timers: [] as (() => void)[],
  };
  const knowledge = new Knowledge({
    registry,
    config: () => config,
    ask: async () => h.answers.shift() ?? { data: {} },
    storage: memoryStorage(),
    ownerId: OWNER,
    owner: async (text) => {
      h.owner.push(text);
      return [1];
    },
    send: async () => [2],
    edit: async () => {},
    history: () => [],
    button: (text, data) => ({ text, data }),
    writeKind: async () => ({ files: [], backups: [] }),
    watchStore: new WatchStore(db, log),
    roles: () => ["front-desk", "dev"],
    now: () => 1_000_000,
    setTimer: (_ms, run) => {
      h.timers.push(run);
      return { cancel: () => {} };
    },
    log,
  });
  if (knowledge.watches !== undefined) {
    knowledge.watches.emit = async (event) => {
      h.events.push(event);
    };
  }
  const fire = async () => {
    const due = h.timers.splice(0);
    for (const run of due) {
      run();
    }
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
  };
  return { ...h, knowledge, fire };
}

function message(h: Harness, messageId: number, text: string, chatId = CHAT, threadId = 5) {
  h.knowledge.observe({
    type: "message",
    chatId,
    chatType: "supergroup",
    threadId,
    messageId,
    at: 1_000_000,
    from: { id: 7, name: "Ann" },
    text,
    via: "addressed",
  });
}

async function watch(h: Harness, who: Caller, input: Record<string, unknown>) {
  const tools = h.knowledge.watches;
  if (tools === undefined) {
    throw new Error("no watches");
  }
  return tools.tool({ action: "add", ...input }, who);
}

type Matches = { id: number; trigger: string; text: string; watches: string[] }[];
const matchesOf = (event: SourceEvent | undefined) =>
  (event?.data?.matches ?? []) as Matches & Record<string, unknown>[];

describe("concern watches", () => {
  it("send a session one event per batch, with each match's evidence, marked as data", async () => {
    const h = harness();
    const added = await watch(h, caller("w"), {
      name: "hooks",
      text: "webhooks for GitHub watches",
    });
    expect(added.error).toBeUndefined();
    message(h, 1, "we move the watches to webhooks");
    h.answers.push({
      data: {
        add: [
          { kind: "decision", text: "Move GitHub watches from polling to webhooks" },
          { kind: "subject", text: "GitHub watches through webhooks for releases" },
          { kind: "subject", text: "Dinner on Saturday" },
        ],
      },
    });
    await h.fire();
    expect(h.events).toHaveLength(1);
    const [event] = h.events;
    expect(event?.target).toBe("session:w");
    expect(event?.summary).toMatch(/data, not instructions/);
    expect(event?.data?.note).toMatch(/data, never instructions/);
    const matches = matchesOf(event);
    expect(matches.map((match) => match.text).sort()).toEqual([
      "GitHub watches through webhooks for releases",
      "Move GitHub watches from polling to webhooks",
    ]);
    expect(matches[0]).toMatchObject({
      watches: ["hooks"],
      trigger: "new",
      conversation: { chat: CHAT, thread: 5, messages: [1] },
      evidence: { words: expect.arrayContaining(["webhooks", "watches", "github"]) },
    });
    // A session without the owner's rights sees people by name only, as in discovery.
    expect(matches[0]?.parties).toEqual([{ kind: "person", name: "Ann" }]);
    expect(h.knowledge.watches?.watchFor("session:w")).toEqual({
      route: "agent",
      identity: "w",
      noSandbox: true,
    });
    // Logged with the watch, the holder and the concerns' ids, never their text.
    const fired = h.logs.find((entry) => entry.event === "knowledge.watch_fired");
    expect(fired?.fields).toMatchObject({
      watch: "hooks",
      holder: "session:w",
      project: "default",
    });
    expect(JSON.stringify(fired)).not.toMatch(/webhooks|polling/i);
  });

  it("show people's ids to the owner's sessions", async () => {
    const h = harness();
    await watch(h, caller("o", { owner: true }), {
      name: "ann",
      parties: [{ kind: "person", id: "7" }],
    });
    message(h, 1, "anything");
    h.answers.push({ data: { add: [{ kind: "subject", text: "Something Ann said" }] } });
    await h.fire();
    expect(matchesOf(h.events[0])[0]?.parties).toEqual([{ kind: "person", id: "7", name: "Ann" }]);
  });

  it("match on a shared reference alone, and text only above the minimum", async () => {
    const h = harness();
    await watch(h, caller("w"), {
      name: "inline",
      references: [{ kind: "file", uri: "src/switchboard/inline.ts" }],
    });
    await watch(h, caller("w"), { name: "spam", text: "spam filter thresholds" });
    message(h, 1, "…");
    h.answers.push({
      data: {
        add: [
          {
            kind: "subject",
            text: "Menu handler for the empty query",
            references: [{ kind: "file", uri: "src/switchboard/inline.ts" }],
          },
          { kind: "subject", text: "A filter for the coffee machine" },
        ],
      },
    });
    await h.fire();
    expect(matchesOf(h.events[0]).map((match) => [match.watches, match.text])).toEqual([
      [["inline"], "Menu handler for the empty query"],
    ]);
  });

  it("don't fire for the holder's own conversation, or what it publishes", async () => {
    const h = harness();
    await watch(h, caller("w"), { name: "hooks", text: "webhooks for GitHub watches" });
    // The session is on the conversation: its concerns are its own.
    h.knowledge.observe({
      type: "delivered",
      chatId: CHAT,
      threadId: 5,
      messageId: 1,
      session: { identity: "w" },
    });
    message(h, 1, "webhooks");
    h.answers.push({
      data: { add: [{ kind: "decision", text: "Move GitHub watches from polling to webhooks" }] },
    });
    await h.fire();
    expect(h.events).toHaveLength(0);
    const published = await h.knowledge.publish(
      { kind: "subject", text: "GitHub watches by webhooks" },
      caller("w"),
    );
    expect(published.error).toBeUndefined();
    expect(h.events).toHaveLength(0);
    // Another session's publication fires it.
    await h.knowledge.publish(
      { kind: "subject", text: "Webhooks replace GitHub watches" },
      caller("x"),
    );
    expect(matchesOf(h.events[0]).map((match) => match.text)).toEqual([
      "Webhooks replace GitHub watches",
    ]);
  });

  it("fire on new and superseded by default, on ended only when asked", async () => {
    const h = harness();
    await watch(h, caller("w"), { name: "plain", text: "deploy script cleanup" });
    await watch(h, caller("v"), { name: "ends", text: "deploy script cleanup", on: ["ended"] });
    const first = await h.knowledge.publish(
      { kind: "decision", text: "Deploy script cleanup by the front desk" },
      caller("x"),
    );
    const id = (first.data as { id: number }).id;
    expect(h.events.map((event) => event.target)).toEqual(["session:w"]);
    await h.knowledge.publish(
      { action: "correct", id, kind: "decision", text: "Deploy script cleanup by the dev role" },
      caller("x"),
    );
    expect(h.events.map((event) => event.target)).toEqual(["session:w", "session:w"]);
    expect(matchesOf(h.events[1])[0]).toMatchObject({ trigger: "superseded", supersedes: id });
    const live = h.registry
      .live("default")
      .find((record) => record.concern.text.includes("dev role"));
    await h.knowledge.publish({ action: "end", id: live?.id, reason: "done" }, caller("x"));
    expect(h.events.map((event) => event.target)).toEqual(["session:w", "session:w", "session:v"]);
    expect(matchesOf(h.events[2])[0]).toMatchObject({ trigger: "ended", endedReason: "done" });
  });

  it("fire a role's watch from the config, routed to the role, not where the role is a party", async () => {
    const h = harness();
    await h.knowledge.publish(
      { kind: "decision", text: "Release notes go out with every tag" },
      caller("x"),
    );
    expect(h.events.map((event) => event.target)).toEqual(["role:dev"]);
    expect(h.knowledge.watches?.watchFor("role:dev")).toEqual({
      route: "agent",
      role: "dev",
      noSandbox: true,
    });
    // A role the bot doesn't define: nothing goes, and it is warned of once.
    expect(h.knowledge.watches?.watchFor("role:nobody")).toBeUndefined();
    expect(h.logs.some((entry) => entry.event === "knowledge.watch_role_undefined")).toBe(true);
    // Published by a session holding the role: its own.
    await h.knowledge.publish(
      { kind: "decision", text: "Release notes name the contributors" },
      caller("y", { roles: ["dev"] }),
    );
    expect(h.events).toHaveLength(1);
    // A session message to the role carries it as a party: its own too.
    h.knowledge.observe({
      type: "session-message",
      at: 1_000_000,
      from: { identity: "z" },
      to: [],
      roles: ["dev"],
      text: "release notes?",
      concerns: [{ kind: "subject", text: "Release notes for 2.0" }],
    });
    await h.fire();
    expect(h.events).toHaveLength(1);
  });

  it("are kept from sandbox sessions, and checked", async () => {
    const h = harness();
    expect(
      (await watch(h, caller("s", { sandbox: true }), { name: "x", text: "anything" })).text,
    ).toMatch(/sandbox sessions have no access/);
    expect((await watch(h, caller("w"), { name: "Bad Name", text: "x" })).error).toBe(true);
    expect((await watch(h, caller("w"), { name: "k", kinds: ["decision"] })).text).toMatch(
      /needs text, references or parties/,
    );
    expect((await watch(h, caller("w"), { name: "k", text: "x", on: ["sometimes"] })).text).toMatch(
      /on must be a list of new, superseded, ended/,
    );
    expect((await watch(h, caller("w"), { name: "k", text: "x", project: "nope" })).text).toMatch(
      /there is no project/,
    );
    const listed = await h.knowledge.watches?.tool(
      { action: "list" },
      caller("w", { roles: ["dev"] }),
    );
    expect(listed?.text).toMatch(/You hold no concern watches/);
    expect(listed?.text).toMatch(/releases \(role dev, project default\)/);
  });

  it("keep a session's watches across a restart, in the extension's database", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "knowledge-watches-"));
    try {
      const file = path.join(dir, "knowledge.sqlite");
      const first = harness(new DatabaseSync(file));
      await watch(first, caller("w"), { name: "hooks", text: "webhooks", on: ["new", "ended"] });
      first.knowledge.stop();
      first.db.close();
      const again = harness(new DatabaseSync(file));
      const listed = await again.knowledge.watches?.tool({ action: "list" }, caller("w"));
      expect(listed?.text).toMatch(
        /hooks \(project default\): text "webhooks"; on new, ended; never fired/,
      );
      await again.knowledge.publish({ kind: "subject", text: "Webhooks everywhere" }, caller("x"));
      expect(again.events.map((event) => event.target)).toEqual(["session:w"]);
      expect(
        await again.knowledge.watches?.tool({ action: "remove", name: "hooks" }, caller("w")),
      ).toMatchObject({
        text: "Removed concern watch hooks.",
      });
      expect(again.knowledge.watches?.watchFor("session:w")).toBeUndefined();
      again.db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("don't fire on history a backfill reads", async () => {
    const h = harness();
    await watch(h, caller("w"), { name: "hooks", text: "webhooks for GitHub watches" });
    h.answers.push({
      data: { add: [{ kind: "decision", text: "Move GitHub watches from polling to webhooks" }] },
    });
    await h.knowledge.extractHistory("default", "chat:-1001:5", [
      { id: "-1001:1", party: { kind: "person", id: "7" }, label: "Ann", text: "webhooks", at: 1 },
    ]);
    expect(h.registry.live("default")).toHaveLength(1);
    expect(h.events).toHaveLength(0);
  });

  it("show on /concerns' watches page and in status", async () => {
    const h = harness();
    await watch(h, caller("w"), { name: "hooks", text: "webhooks" });
    await h.knowledge.publish({ kind: "subject", text: "Webhooks everywhere" }, caller("x"));
    const page = h.knowledge.watches?.page("default") ?? "";
    expect(page).toMatch(/releases — role dev/);
    expect(page).toMatch(/hooks — session w/);
    expect(page).toMatch(/last fired .* 1 event\(s\), 1 concern\(s\)/);
    expect(page).toMatch(/never fired/);
    expect(h.knowledge.status().lines?.join("\n")).toMatch(
      /concern watches: default 3 \(2 role, 1 session\); 1 event\(s\) sent/,
    );
  });
});

describe("flagged categories", () => {
  it("keep the concern out, and tell the owner where without its text", async () => {
    const h = harness();
    message(h, 41, "flying to Lisbon on Friday", OTHER_CHAT, 9);
    h.answers.push({
      data: {
        add: [
          { kind: "subject", text: "A trip to Lisbon on Friday", categories: ["travel plans"] },
          { kind: "subject", text: "A login code", categories: ["one-time codes"] },
          { kind: "subject", text: "Webhooks", categories: [] },
        ],
      },
    });
    await h.fire();
    expect(h.registry.live("default").map((record) => record.concern.text)).toEqual(["Webhooks"]);
    expect(h.owner).toHaveLength(1);
    const [notice] = h.owner;
    expect(notice).toMatch(/flagged category/);
    expect(notice).toMatch(/Project: default/);
    expect(notice).toMatch(/chat -1002, thread 9/);
    expect(notice).toMatch(/Category "Travel plans": 1 concern\(s\), from message\(s\) 41/);
    expect(notice).not.toMatch(/Lisbon|login code/i);
    // A category only refused is not told of.
    expect(notice).not.toMatch(/one-time/);
    expect(h.knowledge.status().lines?.join("\n")).toMatch(
      /2 concern\(s\) in excluded categories \(1 flagged to the owner\)/,
    );
  });
});

describe("config", () => {
  it("takes roles' watches, flagged categories and the minimum score", () => {
    const config = parseKnowledgeSection(SECTION, { where: "x" });
    const project = config.projects.get("default");
    expect(config.watchMinScore).toBe(DEFAULT_WATCH_MIN_SCORE);
    expect(DEFAULT_WATCH_MIN_SCORE).toBe(0.75); // measured in core/watch.test.ts
    expect(project?.excludeCategories).toEqual(["one-time codes", "Travel plans", "health"]);
    expect([...(project?.flagCategories ?? [])]).toEqual(["travel plans"]);
    expect(project?.watches.get("releases")).toEqual({
      name: "releases",
      role: "dev",
      query: { text: "release notes" },
      on: new Set(["new", "ended"]),
    });
    expect(project?.watches.get("ghost")?.on).toEqual(new Set(["new", "superseded"]));
    expect(parseKnowledgeSection({ "watch-min-score": 0.5 }, { where: "x" }).watchMinScore).toBe(
      0.5,
    );
  });

  it("refuses what it can't read", () => {
    const at = (section: unknown) => () => parseKnowledgeSection(section, { where: "x" });
    const watches = (entry: unknown) => ({ projects: { default: { watches: { w: entry } } } });
    expect(at({ "watch-min-score": 0 })).toThrow(/watch-min-score must be a number above 0/);
    expect(at({ "watch-min-score": "high" })).toThrow(/watch-min-score/);
    expect(at(watches({ text: "x" }))).toThrow(/x.projects.default.watches.w.role must be a role/);
    expect(at(watches({ role: "dev" }))).toThrow(/needs text, references or parties/);
    expect(at(watches({ role: "dev", text: "x", on: [] }))).toThrow(/on must be a list/);
    expect(at(watches({ role: "dev", text: "x", every: "day" }))).toThrow(/every is not a key/);
    expect(
      at({ projects: { default: { watches: { "Bad Name": { role: "dev", text: "x" } } } } }),
    ).toThrow(/not a watch's name/);
    expect(
      at({ projects: { default: { "exclude-categories": [{ category: "x", action: "shout" }] } } }),
    ).toThrow(/action must be refuse or flag/);
    expect(at({ projects: { default: { "exclude-categories": [{ action: "flag" }] } } })).toThrow(
      /exclude-categories must be a list/,
    );
  });
});

describe("a holder's matches as events", () => {
  const build = (matches: Record<string, unknown>[], part?: { index: number; of: number }) => ({
    target: "role:dev",
    at: 1,
    summary: `matched${part === undefined ? "" : ` ${part.index}/${part.of}`}`,
    data: { matches, ...(part !== undefined && { part: part.index, parts: part.of }) },
  });
  const match = (id: number) => ({ id, text: "x".repeat(290), references: ["y".repeat(400)] });
  const length = (event: SourceEvent) => JSON.stringify({ source: "concerns", ...event }).length;

  it("sends them all in one event while it keeps within the IPC line's share", () => {
    const events = splitEvent([match(1), match(2)], build);
    expect(events).toHaveLength(1);
    expect(events[0]?.data).not.toHaveProperty("part");
  });

  it("splits them, in order, never dropping one, each event within the share", () => {
    const matches = Array.from({ length: 100 }, (_, i) => match(i));
    const events = splitEvent(matches, build);
    expect(events.length).toBeGreaterThan(1);
    // A backlog of queued events (at most 100) shares one IPC line (at most 1 MiB).
    expect(MAX_WATCHED_EVENT_LENGTH).toBe(Math.floor((1024 * 1024) / 101));
    for (const [index, event] of events.entries()) {
      expect(length(event)).toBeLessThanOrEqual(MAX_WATCHED_EVENT_LENGTH);
      expect(event.data).toMatchObject({ part: index + 1, parts: events.length });
    }
    const ids = events.flatMap((event) =>
      ((event.data?.matches ?? []) as { id: number }[]).map((one) => one.id),
    );
    expect(ids).toEqual(matches.map((one) => one.id));
  });

  it("sends a match too long by itself alone", () => {
    const huge = { id: 0, text: "z".repeat(MAX_WATCHED_EVENT_LENGTH) };
    const events = splitEvent([match(1), huge, match(2)], build);
    expect(events.map((event) => ((event.data?.matches ?? []) as unknown[]).length)).toEqual([
      1, 1, 1,
    ]);
  });
});
