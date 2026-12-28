import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type {
  Caller,
  ExtensionStorage,
  HelperAnswer,
  HelperAsk,
  SendOptions,
} from "../../src/extension-sdk/index.js";
import { HELPER_SHOWN_DATA } from "../../src/extension-sdk/index.js";
import type { NoteTranscription } from "./backfill.js";
import {
  formatKind,
  type KindConfig,
  type KnowledgeConfig,
  parseKnowledgeSection,
} from "./config.js";
import { Registry } from "./core/registry.js";
import { fittingCount, MAX_MESSAGE_TEXT, seenUntil } from "./extractor.js";
import { Knowledge, type KnowledgeDeps, MAX_BATCH } from "./knowledge.js";

const OWNER = 100;
const DAY = 24 * 60 * 60 * 1000;
const CHAT = -1001;

const SECTION = {
  projects: {
    default: {
      kinds: {
        subject: { description: "An area someone works in", lifetime: "judged" },
        decision: { description: "A design choice made", lifetime: "until-superseded" },
        intent: { description: "A change someone means to make", lifetime: "until-closed" },
        risk: { description: "A possible problem", lifetime: "30d" },
      },
    },
    family: { chats: [-2002], collect: ["all"], "max-kinds": 2, kinds: {} },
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

interface Harness {
  knowledge: Knowledge;
  registry: Registry;
  asks: HelperAsk[];
  /** A promise is an answer still coming (the model is slow). */
  answers: (HelperAnswer | Error | Promise<HelperAnswer>)[];
  owner: { text: string; options?: SendOptions }[];
  sent: { chatId: number; text: string }[];
  written: { project: string; kind: string }[];
  timers: { ms: number; run: () => void; cancelled: boolean }[];
  storage: ExtensionStorage;
  clock: { now: number };
  fire: () => Promise<void>;
  config: { current: KnowledgeConfig };
  warnings: Record<string, unknown>[];
}

function harness(
  section: unknown = SECTION,
  writeFails = false,
  transcription?: NoteTranscription,
  extra: Partial<KnowledgeDeps> = {},
): Harness {
  const registry = new Registry(new DatabaseSync(":memory:"));
  const config = { current: parseKnowledgeSection(section, { where: "extensions.knowledge" }) };
  const h: Omit<Harness, "knowledge" | "fire"> = {
    registry,
    asks: [],
    answers: [],
    owner: [],
    sent: [],
    written: [],
    timers: [],
    storage: memoryStorage(),
    clock: { now: 1_000_000 },
    config,
    warnings: [],
  };
  const deps: KnowledgeDeps = {
    registry,
    config: () => config.current,
    ask: async (request) => {
      h.asks.push(request);
      const answer = h.answers.shift() ?? { data: {} };
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
    storage: h.storage,
    ownerId: OWNER,
    owner: async (text, options) => {
      h.owner.push({ text, ...(options !== undefined && { options }) });
      return [1];
    },
    send: async (chatId, text) => {
      h.sent.push({ chatId, text });
      return [2];
    },
    edit: async () => {},
    history: () => [],
    ...(transcription !== undefined && { transcription }),
    button: (text, data) => ({ text, data }),
    writeKind: async (project, kind) => {
      if (writeFails) {
        throw new Error("no config file");
      }
      h.written.push({ project, kind });
      return { files: ["/config/bot.yaml"], backups: ["/config/bot.yaml.bak"] };
    },
    now: () => h.clock.now,
    setTimer: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      h.timers.push(timer);
      return { cancel: () => (timer.cancelled = true) };
    },
    log: {
      debug: () => {},
      info: () => {},
      warn: (event, _text, fields) => h.warnings.push({ event, ...(fields ?? {}) }),
    },
  };
  const knowledge = new Knowledge({ ...deps, ...extra });
  const fire = async () => {
    const due = h.timers.filter((timer) => !timer.cancelled);
    h.timers.length = 0;
    for (const timer of due) {
      timer.run();
    }
    // Let the flushes' promises settle.
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
  };
  return { ...h, knowledge, fire } as Harness;
}

const caller = (identity: string, extra: Partial<Caller> = {}): Caller => ({
  identity,
  name: identity,
  roles: [],
  maySendTo: () => true,
  ...extra,
});

function message(
  h: Harness,
  messageId: number,
  text: string,
  via: "addressed" | "watch" | "other" = "addressed",
  chatId = CHAT,
) {
  h.knowledge.observe({
    type: "message",
    chatId,
    chatType: "supergroup",
    threadId: 5,
    messageId,
    at: h.clock.now,
    from: { id: 7, name: "Ann" },
    text,
    via,
  });
}

describe("config", () => {
  it("takes a kind's max-age, and writes it back", () => {
    const config = parseKnowledgeSection(
      {
        projects: {
          default: {
            kinds: {
              date: { description: "A meeting", "max-age": "90d" },
              plan: { description: "A plan", lifetime: "until-closed", "max-age": "2m" },
              note: { description: "A note" },
            },
          },
        },
      },
      { where: "x" },
    );
    const kinds = config.projects.get("default")?.kinds;
    expect(kinds?.get("date")).toEqual({
      description: "A meeting",
      lifetime: { type: "judged" },
      maxAge: { ms: 90 * DAY, text: "90d" },
    });
    expect(kinds?.get("note")?.maxAge).toBeUndefined();
    expect(formatKind(kinds?.get("plan") as KindConfig)).toEqual({
      description: "A plan",
      lifetime: "until-closed",
      "max-age": "2m",
    });
    expect(formatKind(kinds?.get("note") as KindConfig)).toEqual({
      description: "A note",
      lifetime: "judged",
    });
  });

  it("defaults to one project for the whole bot", () => {
    const config = parseKnowledgeSection(true, { where: "x" });
    expect([...config.projects.keys()]).toEqual(["default"]);
    expect([...(config.projects.get("default")?.collect ?? [])]).toEqual([
      "addressed",
      "watch",
      "agent",
    ]);
    expect(config.projects.get("default")?.maxKinds).toBe(16);
    expect(config.model).toBe("haiku");
  });

  it("refuses what it can't take", () => {
    const parse = (section: unknown) => () => parseKnowledgeSection(section, { where: "x" });
    expect(parse({ projects: { default: { chats: [1] } } })).toThrow(/takes no chats/);
    expect(parse({ projects: { a: { chats: [1] }, b: { chats: [1] } } })).toThrow(/both a and b/);
    expect(parse({ projects: { default: { collect: ["explicit"] } } })).toThrow(/not built yet/);
    expect(
      parse({
        projects: {
          default: {
            "max-kinds": 1,
            kinds: { a: { description: "a" }, b: { description: "b" } },
          },
        },
      }),
    ).toThrow(/more than its max-kinds/);
    expect(
      parse({ projects: { default: { kinds: { a: { description: "a", lifetime: "soon" } } } } }),
    ).toThrow(/lifetime/);
    expect(parse({ colour: "red" })).toThrow(/not a key/);
    expect(
      parse({
        projects: {
          default: { kinds: { a: { description: "a", lifetime: "30d", "max-age": "90d" } } },
        },
      }),
    ).toThrow(/max-age goes with a judged, until-superseded or until-closed lifetime/);
    expect(
      parse({ projects: { default: { kinds: { a: { description: "a", "max-age": "soon" } } } } }),
    ).toThrow(/max-age must be a duration/);
    expect(parse({ "transcribe-live": "yes" })).toThrow(/transcribe-live must be true or false/);
  });

  it("takes a project's spam:, off unless written, and refuses what isn't built yet", () => {
    const spamOf = (spam: unknown) =>
      parseKnowledgeSection({ projects: { default: { spam } } }, { where: "x" }).projects.get(
        "default",
      )?.spam;
    expect(parseKnowledgeSection(true, { where: "x" }).projects.get("default")?.spam).toBe(
      undefined,
    );
    expect(spamOf(false)).toBeUndefined();
    const defaults = {
      thresholds: { spam: 0.9, clean: 0.2 },
      minLabels: 50,
      hold: "owner-confirmed",
      askBelow: 0.5,
      modelWeight: 0.5,
      adminWeight: 0.75,
      trustLabelledSenders: true,
      flags: { groups: new Map() },
      actions: {
        delete: "ask",
        ban: "ask",
        mute: "off",
        revoke: "ask",
        blockAndReport: "ask",
        sureSpam: "off",
      },
    };
    expect(spamOf(true)).toEqual(defaults);
    expect(spamOf({ thresholds: { spam: 0.8 }, "min-labels": 20 })).toEqual({
      ...defaults,
      thresholds: { spam: 0.8, clean: 0.2 },
      minLabels: 20,
    });
    // Step 5's keys: the model's labels, the flags.
    expect(
      spamOf({
        "ask-below": 0.6,
        "model-weight": 0.4,
        "admin-weight": 0.9,
        "trust-labelled-senders": false,
        flags: { groups: { "-1001": { chat: "-1009", topic: 12 }, [-1002]: { chat: 5 } } },
      }),
    ).toEqual({
      ...defaults,
      askBelow: 0.6,
      modelWeight: 0.4,
      adminWeight: 0.9,
      trustLabelledSenders: false,
      flags: {
        groups: new Map([
          [-1001, { chat: -1009, topic: 12 }],
          [-1002, { chat: 5 }],
        ]),
      },
    });
    expect(() => spamOf({ "ask-below": 1.5 })).toThrow(/ask-below must be a number from 0 to 1/);
    expect(() => spamOf({ "model-weight": 0 })).toThrow(/model-weight must be a number above 0/);
    expect(() => spamOf({ "model-weight": 0.9 })).toThrow(/must not be above admin-weight/);
    expect(() => spamOf({ "trust-labelled-senders": "yes" })).toThrow(/true or false/);
    expect(() => spamOf({ flags: { groups: { "1001": { chat: 1 } } } })).toThrow(
      /must be a group's id/,
    );
    expect(() => spamOf({ flags: { groups: { "-1001": { chat: "x" } } } })).toThrow(
      /must be a chat id/,
    );
    expect(() => spamOf({ flags: { groups: { "-1001": { chat: 1, topic: -2 } } } })).toThrow(
      /topic must be a topic id/,
    );
    expect(() => spamOf({ flags: { admins: {} } })).toThrow(/not a key/);
    expect(() => spamOf({ thresholds: { spam: 0.3, clean: 0.5 } })).toThrow(/clean must be below/);
    expect(() => spamOf({ thresholds: { spam: 2 } })).toThrow(/from 0 to 1/);
    expect(() => spamOf({ "min-labels": 0 })).toThrow(/above 0/);
    expect(() => spamOf({ hold: "never" })).toThrow(/owner-confirmed/);
    // Step 6's actions: ask or off each, Mute off unless asked for, never automatic.
    expect(
      spamOf({ actions: { delete: "off", mute: "ask", revoke: "off", automatic: [] } })?.actions,
    ).toEqual({
      delete: "off",
      ban: "ask",
      mute: "ask",
      revoke: "off",
      blockAndReport: "ask",
      sureSpam: "off",
    });
    expect(() => spamOf({ actions: { ban: "yes" } })).toThrow(/actions.ban must be ask or off/);
    expect(() => spamOf({ actions: { automatic: ["delete"] } })).toThrow(/automatic must be empty/);
    expect(() => spamOf({ actions: { report: "ask" } })).toThrow(/not a key/);
    expect(() => spamOf({ actions: "ask" })).toThrow(/map of actions/);
    // A mute lasts forever unless mute-for says how long: Telegram's range, refused outside it.
    expect(spamOf({ actions: { mute: "ask" } })?.actions.muteForMs).toBeUndefined();
    expect(spamOf({ actions: { "mute-for": "forever" } })?.actions.muteForMs).toBeUndefined();
    expect(spamOf({ actions: { "mute-for": "30m" } })?.actions.muteForMs).toBe(30 * 60_000);
    expect(spamOf({ actions: { "mute-for": "12h" } })?.actions.muteForMs).toBe(12 * 3_600_000);
    expect(spamOf({ actions: { "mute-for": "1d" } })?.actions.muteForMs).toBe(86_400_000);
    expect(spamOf({ actions: { "mute-for": "1w" } })?.actions.muteForMs).toBe(7 * 86_400_000);
    expect(spamOf({ actions: { "mute-for": "1y" } })?.actions.muteForMs).toBe(365 * 86_400_000);
    expect(spamOf({ actions: { "mute-for": "60s" } })?.actions.muteForMs).toBe(60_000);
    expect(() => spamOf({ actions: { "mute-for": "30s" } })).toThrow(
      /actions.mute-for must be from 1 minute to 366 days: Telegram treats a mute outside that as forever/,
    );
    expect(() => spamOf({ actions: { "mute-for": "367d" } })).toThrow(/1 minute to 366 days/);
    expect(() => spamOf({ actions: { "mute-for": "2y" } })).toThrow(/1 minute to 366 days/);
    expect(() => spamOf({ actions: { "mute-for": "soon" } })).toThrow(
      /actions.mute-for must be forever or a duration such as 30m/,
    );
    expect(() => spamOf({ actions: { "mute-for": 60 } })).toThrow(/forever or a duration/);
    // Step 8's block and report: ask or off; the drift sample and signals are not built yet.
    expect(spamOf({ actions: { "block-and-report": "off" } })?.actions.blockAndReport).toBe("off");
    expect(() => spamOf({ actions: { "block-and-report": "yes" } })).toThrow(
      /actions.block-and-report must be ask or off/,
    );
    // Sure spam in secretary chats: off (the default), confirm or auto, with block-and-report on.
    expect(spamOf({})?.actions.sureSpam).toBe("off");
    expect(spamOf({ actions: { "sure-spam": "confirm" } })?.actions.sureSpam).toBe("confirm");
    expect(spamOf({ actions: { "sure-spam": "auto" } })?.actions.sureSpam).toBe("auto");
    expect(() => spamOf({ actions: { "sure-spam": "yes" } })).toThrow(
      /actions.sure-spam must be off, confirm or auto/,
    );
    expect(() => spamOf({ actions: { "sure-spam": "auto", "block-and-report": "off" } })).toThrow(
      /sure-spam auto needs block-and-report: ask/,
    );
    expect(
      spamOf({ actions: { "sure-spam": "off", "block-and-report": "off" } })?.actions.sureSpam,
    ).toBe("off");
    expect(() => spamOf({ "drift-sample": 0.1 })).toThrow(/not built yet/);
    expect(() => spamOf({ signals: { prefixes: 5 } })).toThrow(/not built yet/);
    expect(() => spamOf({ colour: "red" })).toThrow(/not a key/);
    expect(() => spamOf("yes")).toThrow(/true, false or a map/);
  });

  it("takes the bot-wide spam.routing, with no project screening, and refuses what isn't built", () => {
    const routingOf = (routing: unknown) =>
      parseKnowledgeSection({ spam: { routing } }, { where: "x" }).spam?.routing;
    expect(parseKnowledgeSection(true, { where: "x" }).spam).toBeUndefined();
    expect(routingOf(undefined)).toBeUndefined();
    expect(routingOf(false)).toBeUndefined();
    const defaults = {
      spam: "hold",
      labelUnsure: "off",
      accessRequests: "as-usual",
      withAccess: "mark",
    };
    expect(routingOf(true)).toEqual(defaults);
    // Needs no project with spam: (the default project screens nothing).
    expect(
      parseKnowledgeSection({ spam: { routing: true } }, { where: "x" }).projects.get("default")
        ?.spam,
    ).toBeUndefined();
    expect(routingOf({ spam: "drop" })).toEqual({ ...defaults, spam: "drop" });
    expect(
      routingOf({
        spam: "mark",
        "label-unsure": "off",
        "access-requests": "as-usual",
        "with-access": "mark",
      }),
    ).toEqual({ ...defaults, spam: "mark" });
    expect(() => routingOf({ spam: "delete" })).toThrow(/hold, drop or mark/);
    expect(() => routingOf({ "label-unsure": "model" })).toThrow(/not built yet/);
    expect(() => routingOf({ "access-requests": "quiet" })).toThrow(/not built yet/);
    expect(() => routingOf({ "with-access": "hold" })).toThrow(/never held/);
    expect(() => routingOf({ colour: "red" })).toThrow(/not a key/);
    expect(() => routingOf("yes")).toThrow(/true, false or a map/);
    expect(() => parseKnowledgeSection({ spam: true }, { where: "x" })).toThrow(/must be a map/);
    expect(() => parseKnowledgeSection({ spam: { thresholds: {} } }, { where: "x" })).toThrow(
      /not a key/,
    );
  });
});

describe("collection and extraction", () => {
  it("keeps messages marked spam out of extraction, and says a channel's post is the channel's", async () => {
    const skipped: unknown[][] = [];
    const h = harness(SECTION, false, undefined, {
      spamSkipped: (...args) => skipped.push(args),
    });
    const base = {
      type: "message" as const,
      chatId: CHAT,
      chatType: "supergroup" as const,
      threadId: 5,
      at: h.clock.now,
      from: { id: 7, name: "Ann" },
      via: "addressed" as const,
    };
    h.knowledge.observe({
      ...base,
      messageId: 1,
      text: "cheap pills",
      screen: { verdict: "spam", score: 0.97 },
    });
    // The owner's label wins over the verdict: a message labelled ham is extracted.
    h.knowledge.observe({
      ...base,
      messageId: 2,
      text: "the release is on Friday",
      screen: { verdict: "spam", score: 0.95, label: "ham" },
    });
    h.knowledge.observe({
      ...base,
      messageId: 3,
      text: "news from the channel",
      from: { id: 136817688, name: "Channel", bot: true },
      senderChat: { id: -100555, type: "channel", title: "News" },
    });
    expect(skipped).toEqual([["group", CHAT, 1]]);
    await h.fire();
    const sent = (h.asks[0]?.data ?? { messages: [] }) as {
      messages: { text: string; from?: string }[];
    };
    const { messages: batch } = sent;
    expect(batch.map((m) => m.text)).toEqual(["the release is on Friday", "news from the channel"]);
    expect(batch[1]?.from).toMatch(/News \(posting as the channel\)/);
  });

  it("batches a conversation, asks the small model as side work, and registers what it found", async () => {
    const h = harness();
    h.knowledge.observe({
      type: "delivered",
      chatId: CHAT,
      threadId: 5,
      messageId: 1,
      session: { identity: "id-dev", name: "dev" },
    });
    message(h, 1, "Shall we move watches to webhooks? See #12 and src/switchboard/watch.ts");
    message(h, 2, "Yes, polling is too slow");
    message(h, 3, "nice weather", "other");
    expect(h.asks).toHaveLength(0);
    h.answers.push({
      data: {
        add: [
          {
            kind: "decision",
            text: "Move repository watches from polling to webhooks",
            references: [
              { kind: "issue", uri: "zmij/teleclaude#12" },
              { kind: "file", uri: "src/switchboard/watch.ts" },
            ],
            from: ["m1", "m2"],
          },
          { kind: "decision", text: "bad", references: [{ kind: "file", uri: "../etc" }] },
          { kind: "mood", text: "Not a kind here" },
        ],
      },
    });
    await h.fire();
    expect(h.asks).toHaveLength(1);
    const ask = h.asks[0] as HelperAsk;
    expect(ask).toMatchObject({ model: "haiku", side: true });
    const data = ask.data as { messages: { ref: string; from: string; text: string }[] };
    expect(data.messages.map((m) => m.ref)).toEqual(["m1", "m2"]);
    expect(data.messages[0]?.from).toBe("Ann");
    const live = h.registry.live("default");
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({
      conversation: `chat:${CHAT}:5`,
      origin: "extracted",
      messages: [`${CHAT}:1`, `${CHAT}:2`],
    });
    expect(live[0]?.parties.map((p) => `${p.kind}:${p.id}`).sort()).toEqual([
      "person:7",
      "session:id-dev",
    ]);
    expect(h.knowledge.status().lines?.[2]).toMatch(/1 batch.*2 part\(s\) refused/);
  });

  it("asks without a deadline, so a slow answer is never thrown away", async () => {
    const h = harness();
    message(h, 1, "Shall we move watches to webhooks?");
    await h.fire();
    expect(h.asks).toHaveLength(1);
    expect(h.asks[0]).not.toHaveProperty("timeoutMs");
  });

  it("has one batch per project with the model at a time; the others wait their turn", async () => {
    const h = harness();
    let answerFirst: (answer: HelperAnswer) => void = () => {};
    h.answers.push(new Promise<HelperAnswer>((resolve) => (answerFirst = resolve)));
    message(h, 1, "first conversation", "addressed", CHAT);
    await h.fire();
    expect(h.asks).toHaveLength(1);
    // Another conversation of the same project waits; another project's goes now.
    message(h, 2, "second conversation", "addressed", -1003);
    message(h, 3, "family chatter", "other", -2002);
    await h.fire();
    expect(h.asks).toHaveLength(2);
    expect(h.asks[1]?.data).toMatchObject({ messages: [{ text: "family chatter" }] });
    // What comes meanwhile joins the waiting batch.
    message(h, 4, "more of the second", "addressed", -1003);
    await h.fire();
    expect(h.asks).toHaveLength(2);
    answerFirst({ data: {} });
    await h.fire();
    expect(h.asks).toHaveLength(3);
    expect(h.asks[2]?.data).toMatchObject({
      messages: [{ text: "second conversation" }, { text: "more of the second" }],
    });
    expect(h.knowledge.waiting).toBe(0);
  });

  it("keeps a failed batch for later and lets the project's next one go", async () => {
    const h = harness();
    let failFirst: (error: Error) => void = () => {};
    h.answers.push(new Promise<HelperAnswer>((_, reject) => (failFirst = reject)));
    message(h, 1, "first conversation", "addressed", CHAT);
    await h.fire();
    message(h, 2, "second conversation", "addressed", -1003);
    await h.fire();
    expect(h.asks).toHaveLength(1);
    failFirst(new Error("not answered: the session that had it detached"));
    await h.fire();
    expect(h.asks).toHaveLength(2);
    expect(h.knowledge.waiting).toBe(1);
    expect(h.knowledge.status().lines?.join("\n")).toMatch(/1 batch\(es\), 1 failed/);
  });

  it("collects other messages only under all, per project", async () => {
    const h = harness();
    message(h, 1, "chatter", "other", -2002);
    await h.fire();
    expect(h.asks).toHaveLength(1);
  });

  it("supersedes and ends live concerns, ends judged kinds only", async () => {
    const h = harness();
    const decision = h.registry.add({
      project: "default",
      conversation: `chat:${CHAT}:5`,
      origin: "extracted",
      concern: { kind: "decision", text: "Use polling" },
      at: 1,
    });
    const subject = h.registry.add({
      project: "default",
      conversation: `chat:${CHAT}:5`,
      origin: "extracted",
      concern: { kind: "subject", text: "Watches" },
      at: 1,
    });
    message(h, 1, "We switch to webhooks, and watches are done");
    h.answers.push({
      text: JSON.stringify({
        supersede: [{ id: decision.id, kind: "decision", text: "Use webhooks" }],
        end: [
          { id: subject.id, reason: "done" },
          { id: 999, reason: "not here" },
        ],
      }),
    });
    await h.fire();
    expect(h.registry.get(decision.id)?.state).toBe("superseded");
    expect(h.registry.get(subject.id)).toMatchObject({ state: "ended", endedReason: "done" });
    expect(h.registry.live("default").map((r) => r.concern.text)).toEqual(["Use webhooks"]);
  });

  it("keeps the messages when no session can be asked", async () => {
    const h = harness();
    message(h, 1, "first");
    h.answers.push(new Error("no Claude session is connected to answer it"));
    await h.fire();
    expect(h.knowledge.waiting).toBe(1);
    expect(h.knowledge.status().lines?.at(-1)).toMatch(/no Claude session/);
    message(h, 2, "second");
    await h.fire();
    const data = h.asks[1]?.data as { messages: unknown[] };
    expect(data.messages).toHaveLength(2);
    expect(h.knowledge.waiting).toBe(0);
  });

  it("takes a session message's concerns as given, with its parties", async () => {
    const h = harness();
    h.knowledge.observe({
      type: "session-message",
      at: 5,
      from: { identity: "id-a", name: "alpha" },
      to: [{ identity: "id-b", name: "beta" }],
      roles: ["dev"],
      text: "Please look at the webhook move",
      concerns: [
        {
          kind: "intent",
          text: "Move watches to webhooks",
          references: [{ kind: "issue", uri: "#12" }],
        },
        { kind: "intent", text: "broken", references: [{ kind: "issue", uri: "twelve" }] },
      ],
    });
    const live = h.registry.live("default");
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ origin: "given", session: "id-a" });
    expect(live[0]?.parties.map((p) => `${p.kind}:${p.id}`)).toEqual([
      "session:id-a",
      "session:id-b",
      "role:dev",
    ]);
    // agent collection: the text goes to the extractor too.
    await h.fire();
    expect(h.asks).toHaveLength(1);
  });

  it("ends a kind's concerns not seen for its max-age, and only those", async () => {
    const h = harness({
      projects: {
        default: {
          kinds: {
            date: { description: "A meeting", lifetime: "judged", "max-age": "90d" },
            subject: { description: "An area", lifetime: "judged" },
          },
        },
      },
    });
    h.clock.now = 200 * DAY;
    const add = (kind: string, text: string, at: number) =>
      h.registry.add({
        project: "default",
        conversation: "c",
        origin: "extracted",
        concern: { kind, text },
        at,
      });
    const stale = add("date", "Meeting on the roof", 10 * DAY);
    // First seen long ago, but seen again lately: it is measured from its last seen.
    const seenAgain = add("date", "Weekly call", 10 * DAY);
    h.registry.touch(seenAgain.id, { at: 150 * DAY });
    // A kind without max-age lives on as before.
    const subject = add("subject", "Roof repairs", 10 * DAY);
    await h.knowledge.find({ text: "roof" }, caller("s"));
    expect(h.registry.get(stale.id)).toMatchObject({
      state: "ended",
      // As the config wrote it, not in its largest unit (3m).
      endedReason: "not seen for 90d",
      endedAt: 200 * DAY,
    });
    expect(h.registry.get(seenAgain.id)?.state).toBe("live");
    expect(h.registry.get(subject.id)?.state).toBe("live");
  });

  it("gives the extractor the live concerns' and the messages' dates, and tells seen from similar", async () => {
    const h = harness();
    h.clock.now = 400 * DAY;
    const old = h.registry.add({
      project: "default",
      conversation: `chat:${CHAT}:5`,
      origin: "extracted",
      concern: { kind: "subject", text: "An order to deliver by 4 October" },
      at: 10 * DAY,
    });
    h.registry.touch(old.id, { at: 12 * DAY });
    message(h, 1, "About your new order");
    h.answers.push({ data: {} });
    await h.fire();
    const ask = h.asks[0] as HelperAsk;
    expect(ask.data).toMatchObject({
      live: [{ id: old.id, firstSeen: "1970-01-11", lastSeen: "1970-01-13" }],
      messages: [{ ref: "m1", date: "1971-02-05" }],
    });
    expect(ask.task).toMatch(/not a similar or recurring one/);
    expect(ask.task).toMatch(/has passed by the messages' dates is\nnever seen/);
  });

  it("follows a seen concern through the messages only while no gap passes its max-age", () => {
    expect(seenUntil(10, [20, 30], undefined)).toBe(30);
    expect(seenUntil(10, [30, 20], 15)).toBe(30);
    // Past a gap longer than the max-age the sweep would have ended it.
    expect(seenUntil(10, [20, 100], 15)).toBe(20);
    expect(seenUntil(10, [100], 15)).toBeUndefined();
    // A message older than its last seen (history read back) reaches it.
    expect(seenUntil(10, [5, 100], 15)).toBe(10);
    expect(seenUntil(10, [], 15)).toBeUndefined();
  });

  it("ends until-closed concerns when their topic closes", () => {
    const h = harness();
    const intent = h.registry.add({
      project: "default",
      conversation: `chat:${CHAT}:5`,
      origin: "extracted",
      concern: { kind: "intent", text: "Refactor the store" },
      at: 1,
    });
    h.knowledge.observe({ type: "topic-closed", chatId: CHAT, threadId: 5, at: 2 });
    expect(h.registry.get(intent.id)?.state).toBe("ended");
  });
});

describe("vocabulary proposals", () => {
  it("asks the owner, takes only the owner's press, and writes the adopted kind", async () => {
    const h = harness();
    message(h, 1, "what if the release breaks?");
    h.answers.push({
      data: {
        propose: [{ kind: "question", description: "Something unresolved", lifetime: "judged" }],
      },
    });
    await h.fire();
    expect(h.owner).toHaveLength(1);
    const buttons = h.owner[0]?.options?.buttons?.[0] ?? [];
    const adopt = buttons[0] as { data: string };
    expect(adopt.data).toMatch(/^a:/);
    const press = (userId: number, data: string) =>
      h.knowledge.onPress({ data, chatId: OWNER, messageId: 1, user: { id: userId } });
    expect(await press(7, adopt.data)).toMatchObject({ toast: expect.stringMatching(/owner/) });
    expect(h.written).toEqual([]);
    // The outcome replaces the question, and the buttons go.
    const outcome =
      'Adopted "question": written to the bot\'s config ' +
      "(/config/bot.yaml; backup /config/bot.yaml.bak; not committed).";
    const adopted = await press(OWNER, adopt.data);
    expect(adopted?.toast).toBe(outcome);
    expect(adopted?.edit?.buttons).toBeUndefined();
    const asked = h.owner[0]?.text ?? "";
    expect(asked).toMatch(/ Adopt it into the vocabulary\?$/);
    expect(adopted?.edit?.text).toBe(
      `${asked.replace(/ Adopt it into the vocabulary\?$/, "")}\n\n${outcome}`,
    );
    expect(h.written).toEqual([{ project: "default", kind: "question" }]);
    // A stale press removes the buttons and leaves the text.
    expect(await press(OWNER, adopt.data)).toEqual({
      toast: "This was already answered.",
      edit: {},
    });
  });

  it("says each outcome in the proposal's message", async () => {
    const h = harness();
    message(h, 1, "x");
    h.answers.push({
      data: {
        propose: [
          { kind: "question", description: "Something unresolved" },
          { kind: "chore", description: "Routine work" },
        ],
      },
    });
    await h.fire();
    const data = (i: number, j: number) =>
      (h.owner[i]?.options?.buttons?.[0]?.[j] as { data: string } | undefined)?.data ?? "";
    const press = (d: string) =>
      h.knowledge.onPress({ data: d, chatId: OWNER, messageId: 1, user: { id: OWNER } });
    const discarded = await press(data(0, 1));
    expect(discarded?.toast).toBe('Discarded "question".');
    expect(discarded?.edit?.text).toMatch(/\n\nDiscarded "question"\.$/);
    // The project is gone by the time the owner answers.
    h.config.current = parseKnowledgeSection(
      { projects: { other: { chats: [-3003], kinds: {} } } },
      { where: "extensions.knowledge" },
    );
    const gone = await press(data(1, 0));
    expect(gone).toMatchObject({ alert: true });
    expect(gone?.edit?.text).toMatch(/Not adopted: project default is no longer configured\.$/);
    expect(h.written).toEqual([]);
  });

  it("says a full vocabulary in the proposal's message", async () => {
    const h = harness({ projects: { default: { "max-kinds": 2, kinds: {} } } });
    message(h, 1, "x");
    h.answers.push({ data: { propose: [{ kind: "a", description: "A" }] } });
    await h.fire();
    const adopt =
      (h.owner[0]?.options?.buttons?.[0]?.[0] as { data: string } | undefined)?.data ?? "";
    // Two kinds adopted elsewhere meanwhile fill it.
    h.storage.set("adopted:default:x", { description: "X", lifetime: "judged" });
    h.storage.set("adopted:default:y", { description: "Y", lifetime: "judged" });
    const full = await h.knowledge.onPress({
      data: adopt,
      chatId: OWNER,
      messageId: 1,
      user: { id: OWNER },
    });
    expect(full).toMatchObject({ alert: true });
    expect(full?.edit?.text).toMatch(/Not adopted: the vocabulary is full \(max-kinds 2\)/);
  });

  it("keeps an adopted kind itself when the config can't be written, and remembers discards", async () => {
    const h = harness(SECTION, true);
    message(h, 1, "x");
    h.answers.push({
      data: {
        propose: [
          { kind: "question", description: "Something unresolved" },
          { kind: "chore", description: "Routine work" },
        ],
      },
    });
    await h.fire();
    expect(h.owner).toHaveLength(2);
    const data = (i: number, j: number) =>
      (h.owner[i]?.options?.buttons?.[0]?.[j] as { data: string } | undefined)?.data ?? "";
    const kept = await h.knowledge.onPress({
      data: data(0, 0),
      chatId: OWNER,
      messageId: 1,
      user: { id: OWNER },
    });
    expect(kept?.edit?.text).toMatch(/\n\nAdopted "question" \(kept by the extension/);
    expect(h.knowledge.vocabulary("default").has("question")).toBe(true);
    await h.knowledge.onPress({
      data: data(1, 1),
      chatId: OWNER,
      messageId: 2,
      user: { id: OWNER },
    });
    message(h, 2, "y");
    h.answers.push({ data: { propose: [{ kind: "chore", description: "Routine work" }] } });
    await h.fire();
    expect(h.owner).toHaveLength(2);
  });

  it("proposes nothing past max-kinds", async () => {
    const h = harness();
    message(h, 1, "a", "other", -2002);
    h.answers.push({
      data: {
        propose: [
          { kind: "a", description: "A" },
          { kind: "b", description: "B" },
        ],
      },
    });
    await h.fire();
    expect(h.owner).toHaveLength(2);
    message(h, 2, "c", "other", -2002);
    h.answers.push({ data: { propose: [{ kind: "c", description: "C" }] } });
    await h.fire();
    expect(h.owner).toHaveLength(2);
    expect((h.asks[1]?.data as { proposing?: string } | undefined)?.proposing).toMatch(
      /not allowed/,
    );
  });
});

describe("tools", () => {
  const seed = (h: Harness) => {
    h.registry.add({
      project: "default",
      conversation: `chat:${CHAT}:5`,
      session: "id-dev",
      origin: "extracted",
      concern: {
        kind: "decision",
        text: "Move repository watches to webhooks",
        references: [{ kind: "issue", uri: "zmij/teleclaude#12" }],
      },
      parties: [
        { kind: "person", id: "7", name: "Ann" },
        { kind: "person", id: "8" },
        { kind: "session", id: "id-dev", name: "dev" },
      ],
      at: 10,
    });
  };

  it("finds with evidence, hiding people's ids from sessions without the owner's rights", async () => {
    const h = harness();
    seed(h);
    const found = await h.knowledge.find(
      {
        text: "webhooks for watches",
        references: [{ kind: "issue", uri: "https://github.com/zmij/teleclaude/issues/12" }],
      },
      caller("id-other"),
    );
    expect(found.error).toBeUndefined();
    expect(found.text).toMatch(/issue zmij\/teleclaude#12/);
    expect(found.text).toMatch(/words: .*webhooks/);
    expect(found.text).toMatch(/Ann, a person, session dev/);
    expect(found.text).not.toMatch(/person 8/);
    const owner = await h.knowledge.find({ text: "webhooks" }, caller("id-other", { owner: true }));
    expect(owner.text).toMatch(/Ann \(7\), person 8/);
    const byParty = await h.knowledge.find(
      { party: { kind: "session", id: "id-dev" } },
      caller("id-other"),
    );
    expect(byParty.data?.matches).toHaveLength(1);
    expect((await h.knowledge.find({ text: "x" }, caller("s", { sandbox: true }))).error).toBe(
      true,
    );
    expect(
      (await h.knowledge.find({ references: [{ kind: "file", uri: "../x" }] }, caller("s"))).error,
    ).toBe(true);
  });

  it("filters on last seen with since, and sorts by it on request", async () => {
    const h = harness();
    h.clock.now = 100 * DAY;
    const add = (text: string, at: number, ref: string) =>
      h.registry.add({
        project: "default",
        conversation: "c",
        origin: "extracted",
        concern: {
          kind: "decision",
          text,
          references: [{ kind: "issue", uri: ref }],
        },
        parties: [{ kind: "session", id: "id-dev" }],
        at,
      });
    // The best match is the oldest: same issue, more shared words.
    add("Move repository watches to webhooks", 10 * DAY, "o/r#12");
    add("Webhooks retry", 80 * DAY, "o/r#13");
    add("Webhooks secret", 95 * DAY, "o/r#14");
    const texts = (result: { data?: Record<string, unknown> }) =>
      ((result.data?.matches ?? []) as { concern: { text: string } }[]).map((m) => m.concern.text);
    const query = {
      text: "move watches to webhooks",
      references: [{ kind: "issue", uri: "o/r#12" }],
    };
    const best = await h.knowledge.find(query, caller("s"));
    expect(texts(best)[0]).toBe("Move repository watches to webhooks");
    expect(best.text).toMatch(/best first/);
    expect(best.text).toMatch(/last seen 1970-01-11/);
    const recent = await h.knowledge.find({ ...query, sort: "recent" }, caller("s"));
    expect(texts(recent)).toEqual([
      "Webhooks secret",
      "Webhooks retry",
      "Move repository watches to webhooks",
    ]);
    expect(recent.text).toMatch(/the latest seen first/);
    const since = await h.knowledge.find({ ...query, since: "30d" }, caller("s"));
    expect(texts(since)).toEqual(["Webhooks secret", "Webhooks retry"]);
    expect(since.text).toMatch(/seen since 1970-03-12/);
    const dated = await h.knowledge.find({ ...query, since: "1970-04-01" }, caller("s"));
    expect(texts(dated)).toEqual(["Webhooks secret"]);
    // A party alone is a listing: the latest seen first.
    const byParty = await h.knowledge.find(
      { party: { kind: "session", id: "id-dev" } },
      caller("s"),
    );
    expect(texts(byParty)[0]).toBe("Webhooks secret");
    expect((await h.knowledge.find({ text: "x", since: "soon" }, caller("s"))).error).toBe(true);
    expect((await h.knowledge.find({ text: "x", since: 30 }, caller("s"))).error).toBe(true);
    expect((await h.knowledge.find({ text: "x", sort: "best" }, caller("s"))).error).toBe(true);
  });

  it("with no query, lists the caller's current conversation", async () => {
    const h = harness();
    seed(h);
    expect((await h.knowledge.find({}, caller("id-dev"))).text).toMatch(/No conversation/);
    h.knowledge.observe({
      type: "delivered",
      chatId: CHAT,
      threadId: 5,
      messageId: 3,
      session: { identity: "id-dev", name: "dev" },
    });
    const listed = await h.knowledge.find({}, caller("id-dev"));
    expect(listed.text).toMatch(/Move repository watches to webhooks/);
  });

  it("publishes, corrects and ends, checking the vocabulary", async () => {
    const h = harness();
    const who = caller("id-dev");
    expect((await h.knowledge.publish({ kind: "mood", text: "x" }, who)).error).toBe(true);
    const added = await h.knowledge.publish(
      {
        kind: "intent",
        text: "Add concerns to session_send",
        references: [{ kind: "file", uri: "src/shared/protocol.ts" }],
        parties: [{ kind: "person", id: "7", name: "Ann" }],
      },
      who,
    );
    const id = added.data?.id as number;
    expect(h.registry.get(id)).toMatchObject({ origin: "published", session: "id-dev" });
    expect(h.registry.get(id)?.parties).toEqual([
      { kind: "session", id: "id-dev", name: "id-dev" },
      { kind: "person", id: "7", name: "Ann", claimed: true },
    ]);
    const corrected = await h.knowledge.publish(
      { action: "correct", id, kind: "intent", text: "Add concerns to session_send and ctl" },
      who,
    );
    expect(h.registry.get(id)?.state).toBe("superseded");
    const next = corrected.data?.id as number;
    await h.knowledge.publish({ action: "end", id: next, reason: "merged" }, who);
    expect(h.registry.get(next)).toMatchObject({ state: "ended", endedReason: "merged" });
    expect((await h.knowledge.publish({ action: "end", id: next }, who)).error).toBe(true);
  });
});

describe("/concerns", () => {
  it("lists the project's live concerns, the latest seen first, by kind on request, filtered by a party", async () => {
    const h = harness();
    for (const [kind, text, name] of [
      ["decision", "Use <webhooks>", "Ann"],
      ["subject", "Watches", "Bob"],
    ] as const) {
      h.registry.add({
        project: "default",
        conversation: "c",
        origin: "extracted",
        concern: { kind, text },
        parties: [{ kind: "person", id: name === "Ann" ? "7" : "9", name }],
        at: 1,
      });
    }
    h.registry.touch(1, { at: 3 * DAY });
    await h.knowledge.concernsCommand({ chatId: OWNER, user: { id: OWNER }, args: "" });
    expect(h.sent[0]?.text).toMatch(
      /the latest seen first\n• <code>1970-01-04<\/code> <b>decision<\/b>: Use &lt;webhooks&gt; — <i>Ann \(7\)<\/i>\n• <code>1970-01-01<\/code> <b>subject<\/b>: Watches/,
    );
    await h.knowledge.concernsCommand({ chatId: OWNER, user: { id: OWNER }, args: "by-kind" });
    expect(h.sent[1]?.text).toMatch(
      /<b>decision<\/b> \(1\)\n• <code>1970-01-04<\/code> Use &lt;webhooks&gt; — <i>Ann \(7\)<\/i>/,
    );
    expect(h.sent[1]?.text).toMatch(/<b>subject<\/b>/);
    await h.knowledge.concernsCommand({ chatId: OWNER, user: { id: OWNER }, args: "default bob" });
    expect(h.sent[2]?.text).not.toMatch(/decision/);
    expect(h.sent[2]?.text).toMatch(/Watches/);
  });

  it("filters on last seen by an age or a date, apart from a party's name", async () => {
    const h = harness();
    h.clock.now = 100 * DAY;
    for (const [text, at, name] of [
      ["Old plan", 10 * DAY, "Ann"],
      ["New plan", 90 * DAY, "Ann"],
      ["Bob's plan", 95 * DAY, "Bob"],
    ] as const) {
      h.registry.add({
        project: "default",
        conversation: "c",
        origin: "extracted",
        concern: { kind: "subject", text },
        parties: [{ kind: "person", id: name, name }],
        at,
      });
    }
    const run = async (args: string) => {
      await h.knowledge.concernsCommand({ chatId: OWNER, user: { id: OWNER }, args });
      return h.sent.at(-1)?.text ?? "";
    };
    const recent = await run("default 30d");
    expect(recent).toMatch(/seen since 1970-03-12/);
    expect(recent).toMatch(/New plan/);
    expect(recent).not.toMatch(/Old plan/);
    const dated = await run("1970-04-03 by-kind ann");
    expect(dated).toMatch(/with ann, seen since 1970-04-03, by kind/);
    expect(dated).not.toMatch(/New plan|Old plan|Bob/);
    const party = await run("ann");
    expect(party).toMatch(/New plan/);
    expect(party).toMatch(/Old plan/);
    expect(party).not.toMatch(/Bob/);
  });

  it("opens the dialogue alone or with a project, and keeps the text forms", async () => {
    const opened: { chatId: number; threadId?: number; project?: string }[] = [];
    let fails = false;
    const h = harness(SECTION, false, undefined, {
      openDialogue: async (params) => {
        if (fails) {
          throw new Error("this switchboard has no forms for extensions");
        }
        opened.push(params);
      },
    });
    h.registry.add({
      project: "default",
      conversation: "c",
      origin: "extracted",
      concern: { kind: "subject", text: "Watches" },
      parties: [{ kind: "person", id: "9", name: "Bob" }],
      at: 1,
    });
    const run = async (args: string, threadId?: number) =>
      h.knowledge.concernsCommand({
        chatId: OWNER,
        user: { id: OWNER },
        args,
        ...(threadId !== undefined && { threadId }),
      });
    await run("");
    await run("family", 5);
    expect(opened).toEqual([{ chatId: OWNER }, { chatId: OWNER, threadId: 5, project: "family" }]);
    expect(h.sent).toHaveLength(0);
    // Anything more is the text list, as before; `all` is any time, as the dialogue's.
    for (const args of ["default 30d", "by-kind", "bob", "all", "default all bob"]) {
      await run(args);
    }
    expect(opened).toHaveLength(2);
    expect(h.sent).toHaveLength(5);
    expect(h.sent[3]?.text).toMatch(/Live concerns of project default<\/b>, the latest seen first/);
    expect(h.sent[3]?.text).toMatch(/Watches/);
    expect(h.sent[4]?.text).toMatch(/with bob, the latest seen first/);
    // A host without forms: the text list instead.
    fails = true;
    await run("");
    expect(h.sent).toHaveLength(6);
    expect(h.warnings.at(-1)).toMatchObject({ event: "knowledge.dialogue_failed" });
  });
});

describe("secretary chats", () => {
  const SECRETARY_SECTION = {
    projects: {
      default: { kinds: { decision: { description: "A design choice made" } } },
      personal: {
        collect: ["secretary"],
        kinds: { commitment: { description: "Something promised, with its date" } },
      },
    },
  };

  function business(
    h: Harness,
    messageId: number,
    text: string,
    extra: {
      outgoing?: boolean;
      bot?: boolean;
      chatBot?: boolean;
      edited?: boolean;
      chatId?: number;
    } = {},
  ) {
    const chatId = extra.chatId ?? 555;
    h.knowledge.observe({
      type: "business-message",
      chatId,
      chatName: "Bob",
      ...((extra.chatBot === true || extra.bot === true) && { chatBot: true }),
      messageId,
      at: h.clock.now,
      outgoing: extra.outgoing === true,
      from:
        extra.outgoing === true
          ? { id: OWNER, name: "Owner" }
          : { id: chatId, name: "Bob", ...(extra.bot === true && { bot: true }) },
      text,
      ...(extra.edited === true && { edited: true }),
    });
  }

  it("go only to the project naming secretary, in a namespace of their own", async () => {
    const h = harness(SECRETARY_SECTION);
    business(h, 10, "Can you send the contract by Friday?");
    business(h, 11, "Sure, Friday it is", { outgoing: true });
    h.answers.push({
      data: { add: [{ kind: "commitment", text: "Send Bob the contract by Friday" }] },
    });
    await h.fire();
    expect(h.asks).toHaveLength(1);
    const data = h.asks[0]?.data as { messages: { from: string; text: string }[] };
    expect(data.messages.map((m) => m.from)).toEqual([
      "Bob, writing to the owner in their private chat",
      "the owner (Owner), writing to Bob in their private chat",
    ]);
    expect(h.registry.live("personal")[0]).toMatchObject({
      conversation: "secretary:555",
      messages: ["secretary:555:10", "secretary:555:11"],
    });
    expect(h.registry.live("default")).toHaveLength(0);
  });

  it("are never collected without a project naming them, `all` included", async () => {
    const h = harness({ projects: { default: { collect: ["all"] } } });
    business(h, 10, "Hello");
    await h.fire();
    expect(h.asks).toHaveLength(0);
    expect(() =>
      parseKnowledgeSection(
        {
          projects: {
            default: { collect: ["secretary"] },
            other: { chats: [1], collect: ["secretary"] },
          },
        },
        { where: "x" },
      ),
    ).toThrow(/one project, not both default and other/);
  });

  it("take an edit's latest text, and drop a bot's status line edited in place", async () => {
    const h = harness(SECRETARY_SECTION);
    business(h, 10, "Meet at 5");
    business(h, 10, "Meet at 6", { edited: true });
    business(h, 20, "⚙️ ▶️ a command", { bot: true, chatId: 777 });
    business(h, 20, "✓ 1 tool · 6 s", { bot: true, edited: true, chatId: 777 });
    business(h, 21, "The server answered 503", { bot: true, chatId: 777 });
    await h.fire();
    const texts = h.asks.map((ask) =>
      (ask.data as { messages: { text: string }[] }).messages.map((m) => m.text),
    );
    expect(texts).toEqual([["Meet at 6"], ["The server answered 503"]]);
  });

  it("say when the other side is a bot, in the labels and the source line", async () => {
    const h = harness(SECRETARY_SECTION);
    business(h, 30, "The build is green", { bot: true, chatId: 777 });
    business(h, 31, "Deploy it", { outgoing: true, chatBot: true, chatId: 777 });
    h.answers.push({ data: { add: [{ kind: "commitment", text: "Deploy the green build" }] } });
    await h.fire();
    const data = h.asks[0]?.data as { messages: { from: string }[] };
    expect(data.messages.map((m) => m.from)).toEqual([
      "Bob (a bot), writing to the owner in their private chat",
      "the owner (Owner), writing to the bot Bob in their private chat",
    ]);
    const found = await h.knowledge.find(
      { project: "personal", text: "deploy" },
      caller("s", { owner: true }),
    );
    expect(found.text).toMatch(/the owner's private chat with the bot Bob \(secretary mode\)/);
  });
});

describe("excluded categories", () => {
  const CATEGORIES = {
    projects: {
      default: {
        "exclude-categories": ["One-time codes  and passwords", "travel plans"],
        kinds: {
          subject: { description: "An area someone works in" },
          decision: { description: "A design choice made", lifetime: "until-superseded" },
        },
      },
    },
  };

  it("are none unless a project lists them, in its own words", () => {
    expect(
      parseKnowledgeSection(true, { where: "x" }).projects.get("default")?.excludeCategories,
    ).toEqual([]);
    expect(
      parseKnowledgeSection(CATEGORIES, { where: "x" }).projects.get("default")?.excludeCategories,
    ).toEqual(["One-time codes and passwords", "travel plans"]);
    expect(() =>
      parseKnowledgeSection(
        { projects: { default: { "exclude-categories": [""] } } },
        { where: "x" },
      ),
    ).toThrow(/x.projects.default.exclude-categories must be a list of texts/);
  });

  it("are given to the extractor, and a concern it tags with one is refused", async () => {
    const h = harness(CATEGORIES);
    message(h, 1, "The code is 123456; we decided on webhooks");
    h.answers.push({
      data: {
        add: [
          { kind: "subject", text: "A login code", categories: ["one-time codes and passwords"] },
          { kind: "decision", text: "Move watches to webhooks", categories: [] },
          { kind: "subject", text: "Webhooks", categories: ["not one of ours"] },
        ],
      },
    });
    await h.fire();
    const data = h.asks[0]?.data as { excludedCategories?: string[] };
    expect(data.excludedCategories).toEqual(["One-time codes and passwords", "travel plans"]);
    expect(h.asks[0]?.task).toMatch(/excluded categories/);
    expect(
      h.registry
        .live("default")
        .map((record) => record.concern.text)
        .sort(),
    ).toEqual(["Move watches to webhooks", "Webhooks"]);
    expect(h.knowledge.status().lines?.join("\n") ?? "").toMatch(
      /1 concern\(s\) in excluded categories/,
    );
  });

  it("aren't mentioned to the extractor when a project lists none", async () => {
    const h = harness();
    message(h, 1, "hello");
    await h.fire();
    expect(h.asks[0]?.data).not.toHaveProperty("excludedCategories");
  });
});

describe("live voice notes", () => {
  const LIVE = { ...SECTION, "transcribe-live": true };
  const SECRETARY_LIVE = {
    "transcribe-live": true,
    projects: {
      default: { kinds: { decision: { description: "A design choice made" } } },
      personal: {
        collect: ["secretary"],
        kinds: { commitment: { description: "Something promised, with its date" } },
      },
    },
  };

  /** A fake transcriber: each call waits until the test answers it. */
  function fakeTranscriber(state = "ready") {
    const calls: { secretary: boolean; chatId: number; messageId: number }[] = [];
    const answers: { resolve: (text: string) => void; reject: (error: Error) => void }[] = [];
    const call = (secretary: boolean) => (chatId: number, messageId: number) => {
      calls.push({ secretary, chatId, messageId });
      return new Promise<string>((resolve, reject) => answers.push({ resolve, reject }));
    };
    const transcription: NoteTranscription = {
      state: async () => state,
      transcribe: call(false),
      transcribeSecretary: call(true),
    };
    return { transcription, calls, answers };
  }

  function voice(h: Harness, messageId: number, caption = "", duration = 12) {
    h.knowledge.observe({
      type: "message",
      chatId: CHAT,
      chatType: "supergroup",
      kind: "voice",
      threadId: 5,
      messageId,
      at: h.clock.now,
      from: { id: 7, name: "Ann" },
      text: caption,
      note: { kind: "voice", duration },
      via: "addressed",
    });
  }

  function secretaryVoice(h: Harness, messageId: number) {
    h.knowledge.observe({
      type: "business-message",
      chatId: 555,
      chatName: "Bob",
      kind: "voice",
      messageId,
      at: h.clock.now,
      outgoing: false,
      from: { id: 555, name: "Bob" },
      text: "(voice)",
      note: { kind: "voice", duration: 65 },
    });
  }

  /** Lets the queue's promises settle. */
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
  };

  const texts = (ask: HelperAsk | undefined) =>
    (ask?.data as { messages: { ref: string; from: string; text: string }[] } | undefined)
      ?.messages ?? [];

  const LINE = (transcribed: number, failed: number, waiting: number) =>
    `voice notes: ${transcribed} transcribed live, ${failed} could not be (read as they were); ${waiting} waiting for the transcriber`;
  const NOT_SET_UP =
    "voice notes: transcribe-live is on, but transcription isn't set up for the bot: they are read as they are";

  it("go to their own queue: text goes on, the transcript follows marked as one", async () => {
    const fake = fakeTranscriber();
    const h = harness(LIVE, false, fake.transcription);
    await settle();
    message(h, 1, "Shall we move watches to webhooks?");
    voice(h, 2);
    message(h, 3, "And keep polling as a fallback");
    await settle();
    expect(fake.calls).toEqual([{ secretary: false, chatId: CHAT, messageId: 2 }]);
    // The text burst is extracted without waiting for the transcriber.
    await h.fire();
    expect(h.asks).toHaveLength(1);
    expect(texts(h.asks[0]).map((m) => m.text)).toEqual([
      "Shall we move watches to webhooks?",
      "And keep polling as a fallback",
    ]);
    expect(h.knowledge.status().lines).toContain(LINE(0, 0, 1));
    fake.answers[0]?.resolve("let's do it on Monday");
    await settle();
    await h.fire();
    expect(h.asks).toHaveLength(2);
    expect(texts(h.asks[1])).toMatchObject([
      {
        ref: "m1",
        from: "Ann, in a voice note: the transcript of their words",
        text: "[voice message 0:12, transcribed] let's do it on Monday",
      },
    ]);
    expect(h.knowledge.status().lines).toContain(LINE(1, 0, 0));
  });

  it("are transcribed one at a time, in order", async () => {
    const fake = fakeTranscriber();
    const h = harness(LIVE, false, fake.transcription);
    voice(h, 1, "first");
    voice(h, 2);
    voice(h, 3);
    await settle();
    expect(fake.calls.map((c) => c.messageId)).toEqual([1]);
    expect(h.knowledge.status().lines).toContain(LINE(0, 0, 3));
    fake.answers[0]?.resolve("one");
    await settle();
    expect(fake.calls.map((c) => c.messageId)).toEqual([1, 2]);
    fake.answers[1]?.resolve("two");
    await settle();
    expect(fake.calls.map((c) => c.messageId)).toEqual([1, 2, 3]);
    fake.answers[2]?.resolve("three");
    await settle();
    await h.fire();
    expect(texts(h.asks[0]).map((m) => m.text)).toEqual([
      "first\n[voice message 0:12, transcribed] one",
      "[voice message 0:12, transcribed] two",
      "[voice message 0:12, transcribed] three",
    ]);
  });

  it("of the secretary chats go through transcribeSecretary", async () => {
    const fake = fakeTranscriber();
    const h = harness(SECRETARY_LIVE, false, fake.transcription);
    secretaryVoice(h, 10);
    await settle();
    expect(fake.calls).toEqual([{ secretary: true, chatId: 555, messageId: 10 }]);
    fake.answers[0]?.resolve("see you at six");
    await settle();
    await h.fire();
    expect(texts(h.asks[0])).toMatchObject([
      {
        ref: "m1",
        from: "Bob, writing to the owner in their private chat, in a voice note: the transcript of their words",
        text: "[voice message 1:05, transcribed] see you at six",
      },
    ]);
  });

  it("that can't be transcribed are logged, counted and read as before", async () => {
    const fake = fakeTranscriber();
    const h = harness(SECRETARY_LIVE, false, fake.transcription);
    secretaryVoice(h, 10);
    await settle();
    fake.answers[0]?.reject(
      new Error("the note is 900 s long; notes over 600 s are not transcribed"),
    );
    await settle();
    await h.fire();
    expect(texts(h.asks[0])).toMatchObject([
      { ref: "m1", from: "Bob, writing to the owner in their private chat", text: "(voice)" },
    ]);
    expect(h.warnings).toContainEqual(
      expect.objectContaining({
        event: "knowledge.transcribe_failed",
        chatId: 555,
        messageId: 10,
        secretary: true,
        error: expect.stringMatching(/over 600 s/),
      }),
    );
    expect(h.knowledge.status().lines).toContain(LINE(0, 1, 0));

    // In the bot's chats: by the caption, and a note with none is left out, as before.
    const chats = fakeTranscriber();
    const c = harness(LIVE, false, chats.transcription);
    voice(c, 1, "about the release");
    voice(c, 2);
    await settle();
    chats.answers[0]?.reject(new Error("the file is gone"));
    await settle();
    chats.answers[1]?.reject(new Error("the transcriber failed"));
    await settle();
    await c.fire();
    expect(texts(c.asks[0])).toMatchObject([{ ref: "m1", from: "Ann", text: "about the release" }]);
    expect(c.knowledge.status().lines).toContain(LINE(0, 2, 0));
  });

  it("are left alone without transcribe-live: read by their caption, nothing queued", async () => {
    const fake = fakeTranscriber();
    const h = harness(SECTION, false, fake.transcription);
    voice(h, 1, "about the release");
    voice(h, 2);
    await settle();
    await h.fire();
    expect(fake.calls).toEqual([]);
    expect(texts(h.asks[0]).map((m) => m.text)).toEqual(["about the release"]);
    expect(h.knowledge.status().lines?.join("\n")).not.toMatch(/voice notes/);
  });

  it("are never queued when excluded", async () => {
    const fake = fakeTranscriber();
    const h = harness({ ...LIVE, exclude: { kinds: ["voice"] } }, false, fake.transcription);
    voice(h, 1, "about the release");
    await settle();
    await h.fire();
    expect(fake.calls).toEqual([]);
    expect(h.asks).toHaveLength(0);
    expect(h.knowledge.status().lines).toContain(LINE(0, 0, 0));
  });

  it("are read as they are when transcription isn't set up, and status says so", async () => {
    const fake = fakeTranscriber("not-configured");
    const h = harness(LIVE, false, fake.transcription);
    await settle();
    voice(h, 1, "about the release");
    await settle();
    await h.fire();
    expect(fake.calls).toEqual([]);
    expect(texts(h.asks[0]).map((m) => m.text)).toEqual(["about the release"]);
    expect(h.knowledge.status().lines).toContain(NOT_SET_UP);
    expect(harness(LIVE).knowledge.status().lines).toContain(NOT_SET_UP);
  });

  it("keep their transcript when the caption is edited after", async () => {
    const fake = fakeTranscriber();
    const h = harness(SECRETARY_LIVE, false, fake.transcription);
    secretaryVoice(h, 10);
    await settle();
    fake.answers[0]?.resolve("see you at six");
    await settle();
    h.knowledge.observe({
      type: "business-message",
      chatId: 555,
      chatName: "Bob",
      kind: "voice",
      messageId: 10,
      at: h.clock.now,
      outgoing: false,
      from: { id: 555, name: "Bob" },
      text: "at the cafe",
      note: { kind: "voice", duration: 65 },
      edited: true,
    });
    await h.fire();
    expect(texts(h.asks[0]).map((m) => m.text)).toEqual([
      "at the cafe\n[voice message 1:05, transcribed] see you at six",
    ]);
  });

  it("are dropped from the queue on stop", async () => {
    const fake = fakeTranscriber();
    const h = harness(LIVE, false, fake.transcription);
    voice(h, 1);
    voice(h, 2);
    await settle();
    h.knowledge.stop();
    fake.answers[0]?.resolve("late");
    await settle();
    expect(fake.calls.map((c) => c.messageId)).toEqual([1]);
    expect(h.knowledge.waiting).toBe(0);
  });
});

describe("batches sized to what the helper is shown", () => {
  // 30 messages of 2,000 characters each: some 60,000 characters of data, past the 32 KiB shown.
  const long = (n: number) => `${String(n).padStart(3, "0")} ${"x".repeat(MAX_MESSAGE_TEXT - 4)}`;
  const sentTexts = (asks: HelperAsk[]) =>
    asks.flatMap((ask) =>
      (ask.data as { messages: { text: string }[] }).messages.map((m) => m.text),
    );

  it("takes the most messages that fit, and one that alone doesn't goes alone", () => {
    const dataOf = (n: number) => ({ items: Array.from({ length: n }, () => "y".repeat(90)) });
    // Each item adds 93 characters to `{"items":[]}` (12): 10 make 941, 11 make 1,034.
    expect(fittingCount(30, dataOf, 1000)).toBe(10);
    expect(fittingCount(5, dataOf, 1000)).toBe(5);
    expect(fittingCount(3, dataOf, 50)).toBe(1);
    expect(fittingCount(0, dataOf, 50)).toBe(0);
  });

  it("splits a full batch of long messages live, keeping all of them in order", async () => {
    const h = harness();
    for (let n = 1; n <= MAX_BATCH; n += 1) {
      message(h, n, long(n));
    }
    // A full batch flushes at once; the rest of it follows right after.
    for (let i = 0; i < 20; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(h.asks.length).toBeGreaterThan(1);
    for (const ask of h.asks) {
      expect(JSON.stringify(ask.data).length).toBeLessThanOrEqual(HELPER_SHOWN_DATA);
      const refs = (ask.data as { messages: { ref: string }[] }).messages.map((m) => m.ref);
      expect(refs).toEqual(refs.map((_, index) => `m${index + 1}`));
    }
    expect(sentTexts(h.asks)).toEqual(Array.from({ length: MAX_BATCH }, (_, i) => long(i + 1)));
    expect(h.knowledge.waiting).toBe(0);
  });

  it("splits a backfill's batch the same way", async () => {
    const h = harness();
    const messages = Array.from({ length: MAX_BATCH }, (_, i) => ({
      id: `${CHAT}:${i + 1}`,
      party: { kind: "person" as const, id: "7" },
      label: "Ann",
      text: long(i + 1),
      at: 1000 + i,
    }));
    await h.knowledge.extractHistory("default", `chat:${CHAT}:5`, messages);
    expect(h.asks.length).toBeGreaterThan(1);
    for (const ask of h.asks) {
      expect(JSON.stringify(ask.data).length).toBeLessThanOrEqual(HELPER_SHOWN_DATA);
    }
    expect(sentTexts(h.asks)).toEqual(messages.map((m) => m.text));
  });
});
