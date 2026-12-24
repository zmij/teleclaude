import { describe, expect, it } from "vitest";
import { parseInlineConfig } from "../shared/inline.js";
import type { SenderAccess } from "../shared/protocol.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import {
  type InlineAnswer,
  type InlineApp,
  type InlineCommandChosen,
  type InlineCommandQuery,
  type InlineDeps,
  InlineService,
  STRANGER_CACHE_SECONDS,
} from "./inline.js";

const OWNER = 1;
const PAL = 2; // DM access
const FRIEND = 3; // group-only access
const STRANGER = 4;

const ACCESS: Record<number, SenderAccess> = {
  [OWNER]: "owner",
  [PAL]: "dm",
  [FRIEND]: "group",
};

const CONFIG = {
  cache: "30s",
  handlers: {
    link: {
      type: "static",
      description: "Links",
      results: [
        {
          title: "Repository",
          text: "https://github.com/zmij/teleclaude",
          url: "https://github.com/zmij/teleclaude",
        },
        { title: "Docs", description: "the guides", text: "docs" },
      ],
    },
    secret: { type: "static", access: "owner", results: [{ title: "Owner", text: "owner only" }] },
    pals: { type: "static", access: [PAL], results: [{ title: "Pal", text: "pal" }] },
    app: { type: "apps" },
    cat: { type: "stickers", pack: "cats", limit: 2 },
  },
};

function setup(
  raw: Record<string, unknown> = CONFIG,
  options: {
    apps?: InlineApp[];
    launches?: boolean;
    level?: "info" | "debug";
    command?: InlineDeps["command"];
    chosen?: InlineDeps["chosen"];
    discover?: InlineDeps["discover"];
    sleep?: InlineDeps["sleep"];
  } = {},
) {
  let clock = 1_000_000;
  const records: LogRecord[] = [];
  const answers: { id: string; answer: InlineAnswer }[] = [];
  const setLoads: string[] = [];
  const service = new InlineService({
    config: parseInlineConfig(raw, "inline"),
    ownerId: OWNER,
    accessOf: (userId) => ACCESS[userId] ?? "none",
    botUsername: () => "tcldbot",
    answer: async (id, answer) => {
      answers.push({ id, answer });
    },
    apps: () => ({
      launches: options.launches ?? true,
      launcherUrl: () => "https://example.test/tlc/_tc/launch",
      openable: async (userId) => (userId === OWNER || userId === PAL ? (options.apps ?? []) : []),
    }),
    stickerSet: async (pack) => {
      setLoads.push(pack);
      return [
        { fileId: "f0", emoji: "🐈" },
        { fileId: "f1", emoji: "😺" },
        { fileId: "f2", emoji: "🐈" },
        { fileId: "f3" },
      ];
    },
    ...(options.command !== undefined && { command: options.command }),
    ...(options.chosen !== undefined && { chosen: options.chosen }),
    ...(options.discover !== undefined && { discover: options.discover }),
    sleep: options.sleep ?? (async () => {}),
    events: new Logger({ level: options.level ?? "info", sinks: [(r) => records.push(r)] }),
    now: () => clock,
  });
  return {
    service,
    answers,
    records,
    setLoads,
    tick: (ms: number) => {
      clock += ms;
    },
    query: (from: number, query: string, offset = "") =>
      service.onUpdate({
        kind: "query",
        id: `q${answers.length}`,
        from: { id: from, isBot: false },
        query,
        offset,
        chatType: "private",
      }),
  };
}

const ids = (answer: InlineAnswer | undefined) => answer?.results.map((result) => result.id);

describe("InlineService", () => {
  it("gives strangers and group-only people an empty answer cached for 300 s, counted but not logged", async () => {
    const t = setup();
    await t.query(STRANGER, "link");
    await t.query(FRIEND, "link");
    expect(t.answers.map((a) => a.answer)).toEqual([
      { results: [], cacheTime: STRANGER_CACHE_SECONDS },
      { results: [], cacheTime: STRANGER_CACHE_SECONDS },
    ]);
    expect(t.service.summary().counts).toMatchObject({ strangers: 2, people: 0 });
    expect(t.records).toEqual([]);
  });

  it("lets group-only people in with group-users", async () => {
    const t = setup({ ...CONFIG, "group-users": true });
    await t.query(FRIEND, "link");
    expect(ids(t.answers[0]?.answer)).toEqual(["link:0", "link:1"]);
  });

  it("refuses bots, whoever they are", async () => {
    const t = setup();
    await t.service.onUpdate({
      kind: "query",
      id: "q",
      from: { id: PAL, isBot: true },
      query: "link",
      offset: "",
    });
    expect(t.answers[0]?.answer.results).toEqual([]);
  });

  it("answers a keyword with its static results, filtered by the rest of the query", async () => {
    const t = setup();
    await t.query(PAL, "Link");
    const [repo, docs] = t.answers[0]?.answer.results ?? [];
    expect(repo).toEqual({
      type: "article",
      id: "link:0",
      title: "Repository",
      input_message_content: { message_text: "https://github.com/zmij/teleclaude" },
      reply_markup: {
        inline_keyboard: [[{ text: "Open", url: "https://github.com/zmij/teleclaude" }]],
      },
    });
    expect(docs).toMatchObject({ id: "link:1", description: "the guides" });
    expect(t.answers[0]?.answer.cacheTime).toBe(30);
    await t.query(PAL, "link  guides");
    expect(ids(t.answers[1]?.answer)).toEqual(["link:1"]);
  });

  it("keeps owner-only and listed handlers to their people", async () => {
    const t = setup({ ...CONFIG, "group-users": true });
    await t.query(PAL, "secret");
    await t.query(OWNER, "secret");
    await t.query(PAL, "pals");
    await t.query(FRIEND, "pals");
    await t.query(OWNER, "pals");
    expect(t.answers.map((a) => ids(a.answer))).toEqual([
      [],
      ["secret:0"],
      ["pals:0"],
      [],
      ["pals:0"],
    ]);
  });

  it("answers unknown keywords and the empty query with nothing, unless a default or the menu is set", async () => {
    const t = setup();
    await t.query(PAL, "please look at #185");
    await t.query(PAL, "");
    expect(t.answers.map((a) => a.answer.results)).toEqual([[], []]);

    const d = setup({ ...CONFIG, default: "link", menu: true });
    await d.query(PAL, "docs");
    expect(ids(d.answers[0]?.answer)).toEqual(["link:1"]);
    await d.query(PAL, "   ");
    const menu = d.answers[1]?.answer.results ?? [];
    expect(menu.map((result) => result.title)).toEqual(["link", "pals", "app", "cat"]);
    expect(menu[0]).toMatchObject({
      id: ":menu-link",
      description: "Links",
      input_message_content: { message_text: "Try @tcldbot link" },
      reply_markup: {
        inline_keyboard: [[{ text: "@tcldbot link", switch_inline_query_current_chat: "link " }]],
      },
    });
  });

  it("answers the empty query with the handler menu: names, as if its keyword was typed", async () => {
    const t = setup({ ...CONFIG, menu: "link", default: "app" });
    await t.query(PAL, "");
    await t.query(PAL, "  ");
    expect(ids(t.answers[0]?.answer)).toEqual(["link:0", "link:1"]);
    expect(t.answers[1]?.answer).toEqual(t.answers[0]?.answer);
    expect(t.service.summary()).toMatchObject({
      menu: "link",
      counts: { answered: { link: 2 } },
    });
    expect(t.records[0]?.attributes).toMatchObject({ handler: "link", outcome: "answered" });
    // default: still only answers queries whose first word is no keyword.
    await t.query(PAL, "docs");
    expect(t.service.summary().counts.answered).toEqual({ link: 2, app: 1 });
    // A chosen result counts for the handler, not the menu.
    await t.service.onUpdate({
      kind: "chosen",
      resultId: "link:1",
      query: "",
      from: { id: PAL, isBot: false },
    });
    expect(t.service.summary().counts.chosen).toEqual({ link: 1 });
  });

  it("answers the empty query empty when the person may not use the handler menu: names", async () => {
    const t = setup({ ...CONFIG, menu: "secret" });
    await t.query(PAL, "");
    await t.query(OWNER, "");
    await t.query(STRANGER, "");
    expect(t.answers.map((a) => a.answer)).toEqual([
      { results: [], cacheTime: 30 },
      expect.objectContaining({ results: [expect.objectContaining({ id: "secret:0" })] }),
      { results: [], cacheTime: STRANGER_CACHE_SECONDS },
    ]);
    expect(t.service.summary().counts).toMatchObject({
      answered: { "(empty)": 1, secret: 1 },
      strangers: 1,
    });
  });

  it("caches answers per person, query and offset", async () => {
    const t = setup();
    await t.query(PAL, "cat");
    await t.query(PAL, "  cat ");
    expect(t.setLoads).toEqual(["cats"]);
    t.service.clearCache();
    await t.query(PAL, "cat");
    expect(t.setLoads).toEqual(["cats", "cats"]);
    // The set's list is kept for five minutes even when answers expire.
    t.tick(31_000);
    await t.query(PAL, "cat");
    expect(t.setLoads).toHaveLength(2);
    t.tick(5 * 60_000);
    await t.query(PAL, "cat");
    expect(t.setLoads).toHaveLength(3);
  });

  it("pages through a sticker set, filtered by emoji when any matches", async () => {
    const t = setup();
    await t.query(PAL, "cat");
    expect(t.answers[0]?.answer).toEqual({
      results: [
        { type: "sticker", id: "cat:0", sticker_file_id: "f0" },
        { type: "sticker", id: "cat:1", sticker_file_id: "f1" },
      ],
      cacheTime: 30,
      nextOffset: "2",
    });
    await t.query(PAL, "cat", "2");
    expect(t.answers[1]?.answer).toMatchObject({ nextOffset: "" });
    expect(ids(t.answers[1]?.answer)).toEqual(["cat:2", "cat:3"]);
    await t.query(PAL, "cat 🐈");
    expect(ids(t.answers[2]?.answer)).toEqual(["cat:0", "cat:2"]);
    await t.query(PAL, "cat fluffy");
    expect(ids(t.answers[3]?.answer)).toEqual(["cat:0", "cat:1"]);
  });

  it("answers empty, briefly cached, when a sticker set can't be read", async () => {
    const records: LogRecord[] = [];
    const service = new InlineService({
      config: parseInlineConfig(CONFIG, "inline"),
      ownerId: OWNER,
      accessOf: (userId) => ACCESS[userId] ?? "none",
      botUsername: () => "tcldbot",
      answer: async () => {},
      stickerSet: async () => {
        throw new Error("STICKERSET_INVALID");
      },
      events: new Logger({ level: "info", sinks: [(r) => records.push(r)] }),
    });
    const computed = await service.compute(PAL, "cat", "");
    expect(computed).toMatchObject({ outcome: "failed", answer: { results: [], cacheTime: 5 } });
    expect(records[0]).toMatchObject({ event: "inline.handler_failed" });
  });

  it("offers apps: the launcher button and share cards with direct links", async () => {
    const apps: InlineApp[] = [
      { id: "board", title: "📋 Board", link: "https://t.me/tcldbot?startapp=board" },
      { id: "dice", title: "Group Dice", link: "https://t.me/tcldbot?startapp=dice" },
      { id: "nolink", title: "No link" },
    ];
    const t = setup(CONFIG, { apps });
    await t.query(PAL, "app");
    const answer = t.answers[0]?.answer;
    expect(answer?.button).toEqual({
      text: "Open apps",
      web_app: { url: "https://example.test/tlc/_tc/launch" },
    });
    expect(ids(answer)).toEqual(["app:board", "app:dice"]);
    expect(answer?.results[0]).toMatchObject({
      title: "📋 Board",
      input_message_content: { message_text: "📱 📋 Board" },
      reply_markup: {
        inline_keyboard: [[{ text: "Open", url: "https://t.me/tcldbot?startapp=board" }]],
      },
    });
    await t.query(PAL, "app dice");
    expect(ids(t.answers[1]?.answer)).toEqual(["app:dice"]);

    const open = setup({ handlers: { app: { type: "apps", offer: "open" } } }, { apps });
    await open.query(PAL, "app");
    expect(open.answers[0]?.answer).toMatchObject({ results: [], button: { text: "Open apps" } });

    const share = setup({ handlers: { app: { type: "apps", offer: "share" } } }, { apps });
    await share.query(PAL, "app");
    expect(share.answers[0]?.answer.button).toBeUndefined();

    const noLaunches = setup(CONFIG, { apps, launches: false });
    await noLaunches.query(PAL, "app");
    expect(noLaunches.answers[0]?.answer.button).toBeUndefined();

    // Nobody sees an app list they may open nothing from.
    const none = setup(CONFIG, { apps: [] });
    await none.query(PAL, "app");
    expect(none.answers[0]?.answer).toEqual({ results: [], cacheTime: 30 });
  });

  it("counts answers and chosen results per handler, logging no query text by default", async () => {
    const t = setup();
    await t.query(PAL, "link secret words");
    await t.query(OWNER, "nothing here");
    await t.service.onUpdate({
      kind: "chosen",
      query: "",
      resultId: "link:0",
      from: { id: PAL, isBot: false },
    });
    await t.service.onUpdate({
      kind: "chosen",
      query: "",
      resultId: ":menu-link",
      from: { id: PAL, isBot: false },
    });
    const summary = t.service.summary();
    expect(summary.counts).toEqual({
      answered: { link: 1, "(empty)": 1 },
      chosen: { link: 1, "(menu)": 1 },
      strangers: 0,
      people: 2,
    });
    expect(summary.handlers[1]).toEqual({ keyword: "secret", type: "static", access: "owner" });
    expect(summary.handlers[2]?.access).toBe("1 listed people");
    expect(JSON.stringify(t.records)).not.toContain("secret words");
    expect(t.records[0]).toMatchObject({
      event: "inline.answered",
      attributes: { handler: "link", user_id: PAL, chat_type: "private", outcome: "empty" },
    });

    const debug = setup(CONFIG, { level: "debug" });
    await debug.query(PAL, "link secret words");
    expect(debug.records[0]?.attributes.query_start).toBe("link secret words");
  });

  it("logs a refused answer without the query", async () => {
    const records: LogRecord[] = [];
    const service = new InlineService({
      config: parseInlineConfig(CONFIG, "inline"),
      ownerId: OWNER,
      accessOf: () => "dm",
      botUsername: () => "tcldbot",
      answer: async () => {
        throw new Error("query is too old");
      },
      events: new Logger({ level: "info", sinks: [(r) => records.push(r)] }),
    });
    await service.onUpdate({
      kind: "query",
      id: "q",
      from: { id: PAL, isBot: false },
      query: "link private",
      offset: "",
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      event: "inline.answer_failed",
      attributes: { handler: "link" },
    });
    expect(JSON.stringify(records)).not.toContain("private");
  });

  describe("command handlers", () => {
    const RAW = { handlers: { cat: { type: "command", command: "cat" } } };

    it("runs the command for a query, keyword first in its result ids", async () => {
      const asked: InlineCommandQuery[] = [];
      const t = setup(RAW, {
        command: async (handler, query) => {
          expect(handler.command).toBe("cat");
          asked.push(query);
          return {
            results: [{ type: "sticker", id: "s1", sticker_file_id: "F" }],
            cacheTime: 0,
          };
        },
      });
      await t.query(PAL, "cat  fluffy one");
      expect(asked).toEqual([
        {
          from: { id: PAL, isBot: false },
          argument: "fluffy one",
          offset: "",
          chatType: "private",
        },
      ]);
      expect(t.answers[0]?.answer).toEqual({
        results: [{ type: "sticker", id: "cat:s1", sticker_file_id: "F" }],
        cacheTime: 0,
      });
      // Not kept: every query runs the command again.
      await t.query(PAL, "cat fluffy one");
      expect(asked).toHaveLength(2);
      // Strangers never reach it.
      await t.query(4, "cat");
      expect(asked).toHaveLength(2);
    });

    it("answers empty, cached by nobody, when the command gives no answer", async () => {
      const t = setup(RAW, {
        command: async () => {
          throw new Error("no answer within 2500 ms");
        },
      });
      await t.query(PAL, "cat");
      expect(t.answers[0]?.answer).toEqual({ results: [], cacheTime: 0 });
    });

    it("runs the command with an empty argument for the empty query when menu: names it", async () => {
      const asked: InlineCommandQuery[] = [];
      const posted: InlineCommandChosen[] = [];
      const t = setup(
        { ...RAW, menu: "cat" },
        {
          command: async (_handler, query) => {
            asked.push(query);
            return { results: [{ type: "sticker", id: "s1", sticker_file_id: "F" }], cacheTime: 0 };
          },
          chosen: (_handler, chosen) => posted.push(chosen),
        },
      );
      await t.query(PAL, "");
      expect(asked).toEqual([
        { from: { id: PAL, isBot: false }, argument: "", offset: "", chatType: "private" },
      ]);
      expect(ids(t.answers[0]?.answer)).toEqual(["cat:s1"]);
      await t.service.onUpdate({
        kind: "chosen",
        resultId: "cat:s1",
        query: "",
        from: { id: PAL, isBot: false },
      });
      expect(posted).toEqual([{ from: { id: PAL, isBot: false }, result: "s1", argument: "" }]);
    });

    it("hands a posted result to the command, with its own id", async () => {
      const posted: InlineCommandChosen[] = [];
      const t = setup(RAW, {
        command: async () => ({ results: [], cacheTime: 0 }),
        chosen: (_handler, chosen) => posted.push(chosen),
      });
      await t.service.onUpdate({
        kind: "chosen",
        resultId: "cat:s1",
        query: "cat  fluffy",
        from: { id: PAL, isBot: false },
        inlineMessageId: "IM",
      });
      // Not for strangers.
      await t.service.onUpdate({
        kind: "chosen",
        resultId: "cat:s2",
        query: "cat",
        from: { id: 4, isBot: false },
      });
      expect(posted).toEqual([
        {
          from: { id: PAL, isBot: false },
          result: "s1",
          argument: "fluffy",
          inlineMessageId: "IM",
        },
      ]);
      expect(t.service.summary().counts.chosen).toEqual({ cat: 2 });
    });
  });

  describe("discovery: triage", () => {
    const TRIAGE = { ...CONFIG, discovery: "triage" };
    type Ask = Parameters<NonNullable<InlineDeps["discover"]>>[0];

    it("maps an unknown first word to a keyword the person may use, the query as its argument", async () => {
      const asks: { ask: Ask; timeoutMs: number }[] = [];
      const t = setup(TRIAGE, {
        discover: async (ask, timeoutMs) => {
          asks.push({ ask, timeoutMs });
          return "link";
        },
      });
      await t.query(PAL, "repository please");
      // "repository please" filters the static results by the whole query: none match it.
      expect(t.answers[0]?.answer).toEqual({ results: [], cacheTime: 30 });
      await t.query(PAL, "docs");
      expect(ids(t.answers[1]?.answer)).toEqual(["link:1"]);
      // The person's keywords only: not the owner's, nor others' lists.
      expect(asks[0]?.ask.keywords).toEqual([
        { keyword: "link", description: "Links" },
        { keyword: "pals" },
        { keyword: "app" },
        { keyword: "cat" },
      ]);
      expect(asks[0]?.ask.query).toBe("repository please");
      expect(asks[0]?.timeoutMs).toBe(2500);
      expect(t.service.summary().discovery).toBe("triage");
      expect(JSON.stringify(t.records)).not.toContain("repository please");
    });

    it("never asks for a keyword that matches, and keeps keywords alone without triage", async () => {
      let asked = 0;
      const discover = async () => {
        asked++;
        return "link";
      };
      const t = setup(TRIAGE, { discover });
      await t.query(PAL, "link");
      expect(asked).toBe(0);
      const plain = setup(CONFIG, { discover });
      await plain.query(PAL, "docs");
      expect(asked).toBe(0);
      expect(plain.answers[0]?.answer.results).toEqual([]);
    });

    it("refuses a keyword it did not offer, and caches the pick per person and query", async () => {
      let asked = 0;
      const t = setup(TRIAGE, {
        discover: async () => {
          asked++;
          return "secret";
        },
      });
      await t.query(PAL, "owner stuff");
      expect(t.answers[0]?.answer.results).toEqual([]);
      t.tick(31_000);
      await t.query(PAL, "owner stuff");
      expect(asked).toBe(2);
      await t.query(PAL, "owner   STUFF");
      // Our answer cache misses (another normalized text), the pick cache doesn't.
      expect(asked).toBe(2);
    });

    it("skips a query typed over during the quiet second", async () => {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let asked = 0;
      let first = true;
      const t = setup(TRIAGE, {
        discover: async () => {
          asked++;
          return "link";
        },
        sleep: async () => {
          if (first) {
            first = false;
            await gate;
          }
        },
      });
      const typing = t.query(PAL, "doc");
      await t.query(PAL, "docs");
      release();
      await typing;
      expect(asked).toBe(1);
      // "docs" answered first, from its pick; "doc" empty and kept nowhere.
      expect(ids(t.answers[0]?.answer)).toEqual(["link:1"]);
      expect(t.answers[1]?.answer).toEqual({ results: [], cacheTime: 0 });
    });

    it("runs a few times a minute per person; over that, or on failure, answers unmatched, uncached", async () => {
      let asked = 0;
      const t = setup(
        { ...TRIAGE, default: "link" },
        {
          discover: async (ask) => {
            asked++;
            if (ask.query === "boom") {
              throw new Error("no available session to run the triage");
            }
            return undefined;
          },
        },
      );
      await t.query(PAL, "boom");
      // The default handler answers, but not for long: next time may find a keyword.
      expect(t.answers[0]?.answer.cacheTime).toBe(0);
      await t.query(PAL, "one");
      await t.query(PAL, "two");
      expect(t.answers[2]?.answer.cacheTime).toBe(30);
      await t.query(PAL, "three");
      expect(asked).toBe(3);
      expect(t.answers[3]?.answer.cacheTime).toBe(0);
      expect(t.records.some((r) => r.event === "inline.discovery_limited")).toBe(true);
      t.tick(61_000);
      await t.query(PAL, "four");
      expect(asked).toBe(4);
    });
  });
});
