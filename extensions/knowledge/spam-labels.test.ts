import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type {
  BotChatRights,
  ButtonPress,
  Caller,
  ChatMemberInfo,
  EnvoyPeerAction,
  EnvoyPeerOutcome,
  EnvoySessionAction,
  EnvoyStanding,
  ExtensionButton,
  ExtensionStorage,
  HelperAnswer,
  HelperAsk,
  ModerationAction,
  ModerationOutcome,
  ObservedEvent,
  ScreenMark,
  ScreenTarget,
  StoredMessage,
  StoredSecretaryMessage,
} from "../../src/extension-sdk/index.js";
import { type KnowledgeConfig, parseKnowledgeSection } from "./config.js";
import { Registry } from "./core/registry.js";
import {
  checkExtraction,
  checkSpamLabel,
  EXTRACTOR_TASK,
  extractorData,
  extractorTask,
  type ModelSpamLabel,
  SPAM_TASK,
} from "./extractor.js";
import { Knowledge } from "./knowledge.js";
import { Screener, type ScreenMetrics, type SpamSubject } from "./screening.js";
import { SpamClassifier } from "./spam/classifier.js";
import { MemorySpamStorage } from "./spam/storage.js";
import { flagReason, type LabelMetrics, SpamLabels } from "./spam-labels.js";

const OWNER = 100;
const GROUP = -1001;
const ADMINS = -1009;
const SPAMMER = 7;

type BotMessage = Extract<ObservedEvent, { type: "message" }>;

function memoryStorage(): ExtensionStorage {
  const map = new Map<string, unknown>();
  return {
    get: (key) => structuredClone(map.get(key)),
    set: (key, value) => map.set(key, structuredClone(value)),
    delete: (key) => map.delete(key),
    keys: (prefix = "") => [...map.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}

function counter() {
  const calls: [number, Record<string, string>][] = [];
  return {
    calls,
    add: (value = 1, attributes: Record<string, string> = {}) => calls.push([value, attributes]),
  };
}
function histogram() {
  return { record: () => {} };
}

function message(id: number, text: string, extra: Partial<BotMessage> = {}): BotMessage {
  return {
    type: "message",
    chatId: GROUP,
    chatType: "supergroup",
    chatTitle: "Family",
    messageId: id,
    at: 1_000 + id,
    from: { id: SPAMMER, name: "Eve", username: "eve" },
    text,
    via: "other",
    ...extra,
  };
}

const SECTION = {
  projects: {
    default: {},
    family: {
      chats: [GROUP, -1002],
      collect: ["all"],
      spam: {
        "min-labels": 2,
        "model-weight": 0.5,
        "admin-weight": 0.75,
        flags: { groups: { "-1002": { chat: ADMINS, topic: 12 } } },
      },
    },
    personal: { chats: [-3003], collect: ["secretary"], spam: true },
  },
};

function setup(section: unknown = SECTION) {
  const config: { current: KnowledgeConfig } = {
    current: parseKnowledgeSection(section, { where: "x" }),
  };
  const classifier = new SpamClassifier(new MemorySpamStorage(new Uint8Array(32).fill(5)));
  const registry = new Registry(new DatabaseSync(":memory:"));
  const storage = memoryStorage();
  const projectOfChat = (chatId: number) =>
    [...config.current.projects.values()].find((p) => p.chats.includes(chatId)) ??
    config.current.projects.get("default");
  const secretaryProject = () => config.current.projects.get("personal");
  const flags = counter();
  const screener = new Screener({
    ownerId: OWNER,
    projectOfChat,
    secretaryProject,
    routing: () => undefined,
    excluded: () => false,
    classifier: () => classifier,
    metrics: {
      screened: counter(),
      score: histogram(),
      duration: histogram(),
      skipped: counter(),
      held: counter(),
      flags,
    } as unknown as ScreenMetrics,
    span: (_name, _attributes, fn) => fn(),
    log: { debug: () => {}, info: () => {}, warn: () => {} },
    now: () => 5_000,
  });
  const marks: { target: ScreenTarget; mark: ScreenMark }[] = [];
  const held = new Set<string>();
  const sent: { chatId: number; text: string; options?: unknown }[] = [];
  const edits: {
    chatId: number;
    messageId: number;
    text: string;
    buttons?: ExtensionButton[][] | undefined;
  }[] = [];
  const own: string[] = [];
  const infos: string[] = [];
  const members = new Map<number, ChatMemberInfo | Error>();
  const memberAsks: [number, number][] = [];
  const stored: StoredMessage[] = [];
  const metrics = {
    calls: counter(),
    labels: counter(),
    agreement: counter(),
    overrides: counter(),
    actions: counter(),
  };
  /** The bot's rights per chat (default: an administrator of a supergroup who may delete and ban). */
  const rights = new Map<number, BotChatRights | Error>();
  /** The owner's chat automation connection, for a secretary chat's flag (default: may delete). */
  const connection: { current: BotChatRights | Error } = {
    current: { status: "connected", rights: ["can_delete_all_messages"], type: "secretary" },
  };
  /** What the switchboard answers the next actions (default: done, with an audit id). */
  const outcomes: ModerationOutcome[] = [];
  const acts: { press: ButtonPress; action: ModerationAction }[] = [];
  /** The owner's login through the envoy (default: none bound), and its block and report. */
  const envoy: {
    standing: EnvoyStanding | Error;
    outcomes: (EnvoyPeerOutcome | Error)[];
    calls: { press: ButtonPress; action: EnvoyPeerAction }[];
    gate: Promise<void>;
    /** `sure-spam: auto`'s requests (no press), and what they are answered. */
    auto: EnvoyPeerAction[];
    autoOutcomes: (EnvoyPeerOutcome | Error)[];
    /** A secretary session's requests (its tool call), and what they are answered. */
    session: { caller: Caller; action: EnvoySessionAction }[];
    sessionOutcomes: (EnvoyPeerOutcome | Error)[];
  } = {
    standing: { linked: false },
    outcomes: [],
    calls: [],
    gate: Promise.resolve(),
    auto: [],
    autoOutcomes: [],
    session: [],
    sessionOutcomes: [],
  };
  /** Who has access to the bot (the owner always). */
  const access = new Set<number>([OWNER]);
  /** Secretary mode's record. */
  const secretaryRecord: StoredSecretaryMessage[] = [];
  let nextAction = 40;
  let nextMessage = 500;
  const labels = new SpamLabels({
    ownerId: OWNER,
    classifier: () => classifier,
    project: (name) => config.current.projects.get(name),
    screening: () => [...config.current.projects.values()].filter((p) => p.spam !== undefined),
    projectOfChat,
    secretaryProject,
    storedSubject: (m, secretary) => screener.storedSubject(m, secretary),
    holdingStarted: () => screener.holdingStarted(),
    mark: (target, mark) => {
      marks.push({ target, mark });
      const key = `${target.chatId}:${target.messageId}`;
      const released = held.has(key) && mark.label === "ham";
      if (released) held.delete(key);
      return { found: true, ...(released && { released: true }) };
    },
    member: async (chatId, userId) => {
      memberAsks.push([chatId, userId]);
      const answer = members.get(userId) ?? { status: "member", rights: [] };
      if (answer instanceof Error) throw answer;
      return answer;
    },
    rights: async (chatId, options) => {
      if (options?.secretary === true) {
        if (connection.current instanceof Error) throw connection.current;
        return connection.current;
      }
      const answer = rights.get(chatId) ?? {
        status: chatId > 0 ? "private" : "administrator",
        rights: chatId > 0 ? [] : ["can_delete_messages", "can_restrict_members"],
        type: chatId > 0 ? "private" : "supergroup",
      };
      if (answer instanceof Error) throw answer;
      return answer;
    },
    act: async (press, action) => {
      acts.push({ press, action });
      return outcomes.shift() ?? { status: "done", summary: "done", actionId: ++nextAction };
    },
    envoy: {
      status: async () => {
        if (envoy.standing instanceof Error) throw envoy.standing;
        return envoy.standing;
      },
      peerAction: async (press, action) => {
        envoy.calls.push({ press, action });
        await envoy.gate;
        const outcome = envoy.outcomes.shift() ?? {
          status: "done",
          summary: "report-spam done; block done",
          results: [
            { action: "report-spam", outcome: "done", method: "messages.reportSpam" },
            { action: "block", outcome: "done", method: "contacts.block" },
          ],
          actionId: 77,
        };
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
      autoBlock: async (action) => {
        envoy.auto.push(action);
        await envoy.gate;
        const outcome = envoy.autoOutcomes.shift() ?? {
          status: "done",
          summary: "report-spam done; block done",
          results: [
            { action: "report-spam", outcome: "done", method: "messages.reportSpam" },
            { action: "block", outcome: "done", method: "contacts.block" },
          ],
          actionId: 88,
        };
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
      sessionAction: async (caller, action) => {
        envoy.session.push({ caller, action });
        const outcome = envoy.sessionOutcomes.shift() ?? {
          status: "done",
          summary: "done",
          results: action.actions.map((each) => ({
            action: each,
            outcome: "done" as const,
            method: each === "block" ? "contacts.block" : "messages.reportSpam",
          })),
          actionId: 99,
        };
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    },
    hasAccess: (userId) => access.has(userId),
    secretary: (query) =>
      secretaryRecord
        .filter((m) => query.chats === undefined || query.chats.includes(m.chatId))
        .slice(0, query.limit),
    send: async (chatId, text, options) => {
      sent.push({ chatId, text, options });
      return [++nextMessage];
    },
    edit: async (chatId, messageId, text, options) => {
      edits.push({ chatId, messageId, text, buttons: options?.buttons });
    },
    button: (text, data): ExtensionButton => ({ text, data }),
    own: (text) => own.push(text),
    storage,
    history: (query) =>
      stored.filter((m) => query.chats === undefined || query.chats.includes(m.chatId)),
    registry,
    metrics: metrics as unknown as LabelMetrics,
    flags,
    span: (_name, _attributes, fn) => fn(),
    log: { debug: () => {}, info: (event) => infos.push(event), warn: () => {} },
    now: () => 6_000,
  });
  /**
   * A collected message as the pass labels it. In a group, knowledge collects people with access
   * and bots; `access: false` stands for a sender without (a bot, a channel's post).
   */
  const subject = (msg: BotMessage, access = false): SpamSubject => ({
    ...(screener.subjectOf(msg) as SpamSubject),
    access,
  });
  const project = (name = "family") =>
    config.current.projects.get(name) as NonNullable<
      ReturnType<typeof config.current.projects.get>
    >;
  const label = (ref: string, l: ModelSpamLabel["label"], confidence = 0.9): ModelSpamLabel => ({
    ref,
    label: l,
    confidence,
    ...(l === "spam" && { reason: "ad" as const }),
  });
  const press = (data: string, user = OWNER, at?: { chatId: number; messageId: number }) => {
    const last = sent.at(-1);
    return labels.onPress({
      data,
      chatId: at?.chatId ?? last?.chatId ?? OWNER,
      messageId: at?.messageId ?? nextMessage,
      user: { id: user },
    } as ButtonPress);
  };
  /** Trains the classifier past min-labels with the owner's labels of other senders. */
  const train = () => {
    const words = ["win money now click here", "shall we meet on friday about the release"];
    for (let i = 0; i < 4; i += 1) {
      for (const [index, text] of words.entries()) {
        const s = subject(message(900 + i * 2 + index, text, { from: { id: 50 + i, name: "x" } }));
        classifier.label({
          chat: GROUP,
          message: s.message,
          sender: s.sender,
          source: "owner",
          label: index === 0 ? "spam" : "ham",
          features: s.hashes,
          hashed: true,
          at: 0,
        });
      }
    }
  };
  return {
    config,
    classifier,
    registry,
    storage,
    screener,
    labels,
    marks,
    held,
    sent,
    edits,
    own,
    infos,
    members,
    memberAsks,
    stored,
    access,
    secretaryRecord,
    metrics,
    rights,
    connection,
    outcomes,
    acts,
    envoy,
    flags,
    subject,
    project,
    label,
    press,
    train,
  };
}

describe("the extraction pass's spam labels", () => {
  const refs = ["m1", "m2", "m3"];
  const asked = new Set(["m1", "m2"]);

  it("asks for them only when the batch has messages to label", () => {
    expect(extractorTask(false)).toBe(EXTRACTOR_TASK);
    expect(extractorTask(true)).toBe(`${EXTRACTOR_TASK}\n${SPAM_TASK}`);
    const data = extractorData(
      new Map(),
      [],
      [{ ref: "m1", from: "a", text: "hi", at: 0 }],
      true,
      [],
      ["m1"],
    );
    expect(data.spamLabel).toEqual(["m1"]);
    expect(extractorData(new Map(), [], [], true).spamLabel).toBeUndefined();
  });

  it("takes the compact and the object form, and refuses what isn't on the lists", () => {
    expect(checkSpamLabel(["m1", "ham", 0.9], asked)).toEqual({
      ref: "m1",
      label: "ham",
      confidence: 0.9,
    });
    expect(checkSpamLabel(["m2", "spam", 0.8, "phishing"], asked)).toEqual({
      ref: "m2",
      label: "spam",
      confidence: 0.8,
      reason: "phishing",
    });
    // A spam label without a reason is `other`; an object as the design writes it.
    expect(checkSpamLabel({ ref: "m2", label: "spam", confidence: 1 }, asked)?.reason).toBe(
      "other",
    );
    for (const bad of [
      ["m3", "ham", 0.9], // not asked for
      ["m9", "ham", 0.9],
      ["m1", "maybe", 0.9],
      ["m1", "spam", 1.2],
      ["m1", "spam", -0.1],
      ["m1", "spam", "high"],
      ["m1", "spam", 0.9, "because I say so"],
      ["m1", "spam"],
      ["m1", "spam", 0.9, "ad", "extra"],
      "m1 spam",
      null,
    ]) {
      expect(checkSpamLabel(bad, asked)).toBeUndefined();
    }
  });

  it("keeps one label per message and counts what it refused, however long the list", () => {
    const answer = {
      spam: [
        ["m1", "ham", 0.9],
        ["m1", "spam", 0.9, "ad"],
        ...Array.from({ length: 500 }, () => ["m2", "nonsense", 2]),
        ["m2", "unsure", 0.4],
      ],
    };
    const extraction = checkExtraction(answer, {
      vocabulary: new Map(),
      live: [],
      refs,
      mayPropose: false,
      spamRefs: ["m1", "m2"],
    });
    expect(extraction.spam).toEqual([
      { ref: "m1", label: "ham", confidence: 0.9 },
      { ref: "m2", label: "unsure", confidence: 0.4 },
    ]);
    expect(extraction.spamRefused).toBe(501);
  });

  it("refuses concerns drawn only from messages labelled spam, and leaves spam out of the rest", () => {
    const vocabulary = new Map([
      ["subject", { description: "s", lifetime: { type: "judged" as const } }],
    ]);
    const extraction = checkExtraction(
      {
        spam: [
          ["m1", "spam", 0.95, "crypto"],
          ["m2", "ham", 0.9],
        ],
        add: [
          { kind: "subject", text: "Crypto giveaway", from: ["m1"] },
          { kind: "subject", text: "Friday release", from: ["m1", "m2"] },
        ],
      },
      { vocabulary, live: [], refs: ["m1", "m2"], mayPropose: false, spamRefs: ["m1", "m2"] },
    );
    expect(extraction.add.map((added) => [added.concern.text, added.from])).toEqual([
      ["Friday release", ["m2"]],
    ]);
    expect(extraction.fromSpam).toBe(1);
    expect(extraction.refused).toContain("a concern drawn only from messages labelled spam");
  });

  it("lets a batch labelled spam throughout end nothing and see nothing", () => {
    const vocabulary = new Map([
      ["subject", { description: "s", lifetime: { type: "judged" as const } }],
    ]);
    const live = [
      {
        id: 4,
        concern: { kind: "subject", text: "Release" },
      },
    ] as unknown as Parameters<typeof checkExtraction>[1]["live"];
    const extraction = checkExtraction(
      { spam: [["m1", "spam", 0.9, "scam"]], end: [{ id: 4, reason: "done" }], seen: [4] },
      { vocabulary, live, refs: ["m1"], mayPropose: false, spamRefs: ["m1"] },
    );
    expect(extraction.end).toEqual([]);
    expect(extraction.seen).toEqual([]);
  });
});

describe("when the owner is asked", () => {
  const stranger = (verdict: SpamSubject["verdict"]) => ({ verdict, access: false });
  it("asks when the model is unsure, or disagrees strongly with a trained classifier", () => {
    expect(flagReason(stranger("untrained"), { label: "unsure", confidence: 0.9 }, 0.5)).toBe(
      "unsure",
    );
    expect(flagReason(stranger("clean"), { label: "spam", confidence: 0.4 }, 0.5)).toBe("unsure");
    expect(flagReason(stranger("clean"), { label: "spam", confidence: 0.9 }, 0.5)).toBe(
      "disagreement",
    );
    expect(flagReason(stranger("spam"), { label: "ham", confidence: 0.9 }, 0.5)).toBe(
      "disagreement",
    );
    // Agreement, an unsure verdict, or no trained verdict: nobody is asked.
    expect(flagReason(stranger("spam"), { label: "spam", confidence: 0.9 }, 0.5)).toBeUndefined();
    expect(flagReason(stranger("clean"), { label: "ham", confidence: 0.9 }, 0.5)).toBeUndefined();
    expect(flagReason(stranger("unsure"), { label: "spam", confidence: 0.9 }, 0.5)).toBeUndefined();
    expect(flagReason(stranger("untrained"), { label: "spam", confidence: 0.9 }, 0.5)).toBe(
      undefined,
    );
  });

  it("asks about someone with access only when both say spam (decision 32)", () => {
    const member = (verdict: SpamSubject["verdict"]) => ({ verdict, access: true });
    expect(flagReason(member("spam"), { label: "spam", confidence: 0.9 }, 0.5)).toBe("agreement");
    expect(flagReason(member("clean"), { label: "unsure", confidence: 0.2 }, 0.5)).toBeUndefined();
    expect(flagReason(member("clean"), { label: "spam", confidence: 0.9 }, 0.5)).toBeUndefined();
  });
});

describe("the model's labels", () => {
  it("train the classifier at the model's weight, go on the marks, and ask about nothing agreed", async () => {
    const h = setup();
    await h.labels.labelled(
      h.project(),
      [
        {
          subject: h.subject(message(1, "buy cheap followers")),
          label: h.label("m1", "spam", 0.95),
          text: "x",
        },
        {
          subject: h.subject(message(2, "see you at dinner", { from: { id: 8 } })),
          label: h.label("m2", "ham", 0.9),
          text: "y",
        },
      ],
      false,
    );
    const stats = h.classifier.stats();
    expect(stats.totals).toEqual({ spam: 0.5, ham: 0.5 });
    expect(stats.labels.model).toEqual({ spam: 1, ham: 1 });
    expect(h.marks.map((m) => [m.target.messageId, m.mark.model, m.mark.verdict])).toEqual([
      [1, "spam", "untrained"],
      [2, "ham", "untrained"],
    ]);
    // Untrained, and the model sure: no flag (cold start asks only about unsure labels).
    expect(h.sent).toEqual([]);
    expect(h.metrics.labels.calls.map((c) => c[1].label)).toEqual(["spam", "ham"]);
    expect(h.infos).toContain("knowledge.spam.labelled");
  });

  it("train nothing on unsure, and ask the owner silently, once per sender and chat", async () => {
    const h = setup();
    await h.labels.labelled(
      h.project(),
      [
        {
          subject: h.subject(message(1, "join my channel")),
          label: h.label("m1", "unsure", 0.5),
          text: "Join my channel for gains",
        },
      ],
      false,
    );
    expect(h.classifier.stats().totals).toEqual({ spam: 0, ham: 0 });
    expect(h.sent).toHaveLength(1);
    const flag = h.sent[0] as { chatId: number; text: string; options: Record<string, unknown> };
    expect(flag.chatId).toBe(OWNER);
    expect(flag.options.silent).toBe(true);
    expect(flag.text).toContain("🛡 Spam? In Family from Eve (@eve), 1 message.");
    expect(flag.text).toContain("The model: unsure (0.5). The model is unsure.");
    expect(flag.text).toContain("«Join my channel for gains» (their words)");
    expect(flag.options.buttons).toEqual([
      [
        { text: "✅ Not spam", data: expect.stringMatching(/^s:.+:h$/) },
        { text: "🚫 Spam", data: expect.stringMatching(/^s:.+:s$/) },
      ],
      [
        { text: "🗑 Delete messages", data: expect.stringMatching(/^s:.+:a:d$/) },
        { text: "⛔ Ban", data: expect.stringMatching(/^s:.+:a:b$/) },
      ],
    ]);
    expect(h.own).toContain(flag.text);
    expect(h.flags.calls.at(-1)?.[1]).toEqual({ reason: "unsure", path: "knowledge" });
    // The next unsure message of the same sender there edits the open flag.
    await h.labels.labelled(
      h.project(),
      [
        {
          subject: h.subject(message(2, "dm me")),
          label: h.label("m1", "unsure", 0.4),
          text: "dm me",
        },
      ],
      false,
    );
    expect(h.sent).toHaveLength(1);
    expect(h.edits.at(-1)?.text).toContain("2 messages");
  });

  it("send a group's flags to its administrators' chat and topic when the owner named one", async () => {
    const h = setup();
    await h.labels.labelled(
      h.project(),
      [
        {
          subject: h.subject(message(1, "promo", { chatId: -1002 })),
          label: h.label("m1", "unsure", 0.3),
          text: "promo",
        },
      ],
      false,
    );
    expect(h.sent[0]?.chatId).toBe(ADMINS);
    expect(h.sent[0]?.options).toMatchObject({ threadId: 12, silent: true });
  });

  it("ask on a strong disagreement with a trained classifier, and count agreed spam only", async () => {
    const h = setup();
    h.train();
    const spammy = h.subject(message(1, "win money now click here"));
    const clean = h.subject(
      message(2, "shall we meet on friday about the release", { from: { id: 9 } }),
    );
    expect(spammy.verdict).toBe("spam");
    expect(clean.verdict).toBe("clean");
    await h.labels.labelled(
      h.project(),
      [
        { subject: spammy, label: h.label("m1", "spam", 0.9), text: "a" },
        { subject: clean, label: h.label("m2", "spam", 0.9), text: "b" },
      ],
      false,
    );
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.text).toContain("The model and the filter disagree.");
    expect(h.labels.page("family")).toContain("spam both agreed on (nobody asked): 1");
    expect(h.labels.page("family")).toContain(
      "Agreement of the model and the classifier: 50% of 2 trained verdicts",
    );
  });

  it("never ask about a sender the owner called not spam there, nor about a backfill's labels", async () => {
    const h = setup();
    const first = h.subject(message(1, "hello"));
    h.classifier.label({
      chat: GROUP,
      message: 1,
      sender: SPAMMER,
      source: "owner",
      label: "ham",
      features: first.hashes,
      hashed: true,
      at: 0,
    });
    await h.labels.labelled(
      h.project(),
      [{ subject: h.subject(message(2, "hm")), label: h.label("m1", "unsure", 0.2), text: "hm" }],
      false,
    );
    expect(h.sent).toEqual([]);
    // A backfill: trained and marked, its disagreements counted and listed, never flagged.
    await h.labels.labelled(
      h.project(),
      [
        {
          subject: h.subject(message(3, "old promo", { from: { id: 77 } })),
          label: h.label("m1", "unsure", 0.2),
          text: "old",
        },
      ],
      true,
    );
    expect(h.sent).toEqual([]);
    const page = h.labels.page("family") as string;
    expect(page).toContain("A backfill's disagreements: 1");
    expect(page).toContain(`• ${GROUP} sender 77 message 3: the model unsure (0.2)`);
  });
});

describe("a flag's presses", () => {
  async function flagged(h: ReturnType<typeof setup>, chatId = GROUP) {
    await h.labels.labelled(
      h.project(),
      [
        {
          subject: h.subject(message(1, "buy now", { chatId })),
          label: h.label("m1", "unsure", 0.3),
          text: "buy now",
        },
      ],
      false,
    );
    const options = h.sent.at(-1)?.options as { buttons: { data: string }[][] };
    const [notSpam, spam] = options.buttons[0] as [{ data: string }, { data: string }];
    return { notSpam: notSpam.data, spam: spam.data };
  }

  it("Not spam: the owner's label overrides the model's, releases what was held, and edits the flag", async () => {
    const h = setup();
    // The model labelled two of the sender's messages spam, one ham.
    for (const [id, l] of [
      [10, "spam"],
      [11, "ham"],
    ] as const) {
      await h.labels.labelled(
        h.project(),
        [{ subject: h.subject(message(id, `m${id}`)), label: h.label("m1", l, 0.9), text: "" }],
        false,
      );
    }
    const { notSpam } = await flagged(h);
    h.held.add(`${GROUP}:1`);
    const answer = await h.press(notSpam);
    expect(answer?.edit?.text).toBe(
      "✅ Not spam: Eve (@eve) in Family, 1 message. The filter learned from them. 1 held message(s) were handed over.",
    );
    expect(answer?.edit?.buttons).toEqual([]);
    expect(h.classifier.labelOf(GROUP, 1)).toMatchObject({ source: "owner", label: "ham" });
    // The model's disagreeing label of that sender there was taken out; its agreeing one stays.
    expect(h.classifier.labelOf(GROUP, 10)).toBeUndefined();
    expect(h.classifier.labelOf(GROUP, 11)).toMatchObject({ source: "model" });
    expect(h.marks.at(-1)).toMatchObject({ target: { messageId: 1 }, mark: { label: "ham" } });
    // Pressed again: the flag is answered.
    expect((await h.press(notSpam))?.toast).toMatch(/no longer open|Already/);
  });

  it("Spam: labelled, ends concerns drawn only from it, and keeps a Not spam to undo", async () => {
    const h = setup();
    const concern = h.registry.add({
      project: "family",
      conversation: `chat:${GROUP}:0`,
      origin: "extracted",
      concern: { kind: "subject", text: "Cheap followers" },
      parties: [],
      messages: [`${GROUP}:1`],
      at: 0,
    });
    const { spam } = await flagged(h);
    const answer = await h.press(spam);
    expect(answer?.edit?.text).toContain("🚫 Spam: Eve (@eve) in Family, 1 message.");
    expect(answer?.edit?.text).toContain("1 concern(s) drawn from them were ended.");
    // The actions stay: labelled spam is what they are for.
    expect(answer?.edit?.buttons).toEqual([
      [{ text: "✅ Not spam", data: expect.any(String) }],
      [
        { text: "🗑 Delete messages", data: expect.any(String) },
        { text: "⛔ Ban", data: expect.any(String) },
      ],
    ]);
    expect(h.registry.get(concern.id)?.state).toBe("ended");
    expect(h.screener.holdingStarted()).toBe(true);
    expect(h.metrics.overrides.calls).toEqual([]);
    // Undone: not spam after all.
    const undo = String((answer?.edit?.buttons?.[0]?.[0] as { data?: string } | undefined)?.data);
    expect((await h.press(undo))?.edit?.text).toContain("✅ Not spam");
    expect(h.classifier.labelOf(GROUP, 1)).toMatchObject({ source: "owner", label: "ham" });
  });

  it("takes a group administrator's label at the admin weight, asking Telegram at the press", async () => {
    const h = setup();
    const { spam } = await flagged(h);
    h.members.set(42, { status: "administrator", rights: ["can_delete_messages"] });
    const answer = await h.press(spam, 42);
    expect(h.memberAsks).toEqual([[GROUP, 42]]);
    expect(answer?.edit?.text).toContain("🚫 Spam (an administrator's label)");
    expect(h.classifier.labelOf(GROUP, 1)).toMatchObject({
      source: "admin",
      label: "spam",
      weight: 0.75,
      by: 42,
    });
    // The owner's label wins over it; an administrator can't undo the owner's.
    const undo = String((answer?.edit?.buttons?.[0]?.[0] as { data?: string } | undefined)?.data);
    await h.press(undo);
    expect(h.classifier.labelOf(GROUP, 1)).toMatchObject({ source: "owner", label: "ham" });
    expect(h.labels.page("family")).toContain(
      `Administrators of ${GROUP} against your labels: 0% of 1`,
    );
    expect(h.metrics.overrides.calls.at(-1)?.[1]).toEqual({
      by: "owner",
      of: "admin",
      label: "ham",
    });
  });

  it("refuses a member, a failed lookup, and anyone but the owner on a private or secretary flag", async () => {
    const h = setup();
    const { spam } = await flagged(h);
    expect((await h.press(spam, 43))?.toast).toBe(
      "Only the bot's owner or an administrator of Family can label this.",
    );
    h.members.set(44, new Error("network"));
    expect((await h.press(spam, 44))?.toast).toBe(
      "Telegram couldn't confirm you administer Family.",
    );
    expect(h.classifier.labelOf(GROUP, 1)).toBeUndefined();

    const s = setup();
    await s.labels.labelled(
      s.project("personal"),
      [
        {
          subject: s.screener.subjectOf({
            type: "business-message",
            chatId: 555,
            chatName: "Stranger",
            messageId: 3,
            at: 0,
            outgoing: false,
            from: { id: 555, name: "Stranger" },
            text: "hi dear",
          }) as SpamSubject,
          label: s.label("m1", "unsure", 0.2),
          text: "hi dear",
        },
      ],
      false,
    );
    expect(s.sent[0]?.text).toContain("In your private chat (secretary mode) from Stranger");
    const options = s.sent[0]?.options as { buttons: { data: string }[][] } | undefined;
    const data = String(options?.buttons[0]?.[1]?.data);
    s.members.set(42, { status: "administrator", rights: [] });
    expect((await s.press(data, 42))?.toast).toBe("Only the bot's owner can label this.");
    expect(s.memberAsks).toEqual([]);
    expect((await s.press(data))?.edit?.text).toContain("🚫 Spam");
    expect(s.marks.at(-1)?.target).toEqual({ chatId: 555, messageId: 3, secretary: true });
  });

  it("answers a stale press by taking its buttons away", async () => {
    const h = setup();
    expect(await h.press("s:nosuchflag:h")).toEqual({
      toast: "This flag is no longer open.",
      edit: {},
    });
    expect(await h.press("not ours")).toBeUndefined();
  });
});

describe("a flag's actions (docs/design/spam-filter.md#part-2-acting-on-spam-in-the-bots-chats)", () => {
  type Buttons = { text: string; data: string }[][];
  const ADMIN = 50;
  const WITH_MUTE = {
    projects: {
      default: {},
      family: {
        chats: [GROUP, -1002, SPAMMER],
        collect: ["all"],
        spam: { "min-labels": 2, actions: { mute: "ask" } },
      },
    },
  };

  /** Flags a sender's unsure message; the flag's buttons by their text. */
  async function flagged(
    h: ReturnType<typeof setup>,
    msg: BotMessage = message(1, "buy now"),
    access = false,
  ) {
    const subject = h.subject(msg, access);
    await h.labels.labelled(
      h.project(),
      [
        {
          // Someone with access is asked about only on agreed spam (decision 32).
          subject: access ? { ...subject, verdict: "spam", score: 0.99 } : subject,
          label: access ? h.label("m1", "spam", 0.95) : h.label("m1", "unsure", 0.3),
          text: "buy now",
        },
      ],
      false,
    );
    return buttonsOf((h.sent.at(-1)?.options as { buttons: Buttons } | undefined)?.buttons);
  }
  function buttonsOf(buttons: Buttons | undefined): Record<string, string> {
    return Object.fromEntries((buttons ?? []).flat().map((b) => [b.text, b.data]));
  }

  it("offers only what the bot may do, checked when the flag is sent, and names what it lacks", async () => {
    const h = setup(WITH_MUTE);
    expect(Object.keys(await flagged(h))).toEqual([
      "✅ Not spam",
      "🚫 Spam",
      "🗑 Delete messages",
      "⛔ Ban",
      "🔇 Mute",
    ]);

    const lacks = setup(WITH_MUTE);
    lacks.rights.set(GROUP, {
      status: "administrator",
      rights: ["can_delete_messages"],
      type: "supergroup",
    });
    expect(Object.keys(await flagged(lacks))).toEqual([
      "✅ Not spam",
      "🚫 Spam",
      "🗑 Delete messages",
    ]);
    const text = lacks.sent.at(-1)?.text;
    expect(text).toContain("Ban needs the bot to be an administrator with the right to ban users.");
    expect(text).toContain(
      "Mute needs the bot to be an administrator with the right to ban users.",
    );

    const member = setup();
    member.rights.set(GROUP, { status: "member", rights: [], type: "supergroup" });
    expect(Object.keys(await flagged(member))).toEqual(["✅ Not spam", "🚫 Spam"]);
    expect(member.sent.at(-1)?.text).toContain(
      "Delete needs the bot to be an administrator there.",
    );

    const basic = setup(WITH_MUTE);
    basic.rights.set(GROUP, { status: "administrator", rights: [], type: "group" });
    expect(Object.keys(await flagged(basic))).toContain("⛔ Ban");
    expect(basic.sent.at(-1)?.text).toContain("Mute works in supergroups only.");

    const unknown = setup();
    unknown.rights.set(GROUP, new Error("chat not found"));
    expect(Object.keys(await flagged(unknown))).toEqual(["✅ Not spam", "🚫 Spam"]);
    expect(unknown.sent.at(-1)?.text).toContain(
      "No actions: the bot's rights there could not be read.",
    );

    // A channel posting can be banned, not muted; config off takes a button away.
    const channel = setup(WITH_MUTE);
    expect(
      Object.keys(
        await flagged(
          channel,
          message(1, "free crypto", {
            from: { id: 136817688, name: "Channel_Bot", bot: true },
            senderChat: { id: -100777, type: "channel", title: "Promo" },
          }),
        ),
      ),
    ).toEqual(["✅ Not spam", "🚫 Spam", "🗑 Delete messages", "⛔ Ban"]);
    const off = setup({
      projects: {
        default: {},
        family: { chats: [GROUP], collect: ["all"], spam: { actions: { ban: "off" } } },
      },
    });
    expect(Object.keys(await flagged(off))).toEqual([
      "✅ Not spam",
      "🚫 Spam",
      "🗑 Delete messages",
    ]);
    expect(h.acts).toEqual([]);
  });

  it("takes two presses: the first asks, Cancel goes back, Yes acts and labels the messages spam", async () => {
    const h = setup();
    const buttons = await flagged(h);
    const ask = await h.press(buttons["⛔ Ban"] as string);
    expect(ask?.edit?.text).toContain(
      "⛔ Ban Eve (@eve) from Family and delete the 1 flagged message? They can't come back until unbanned (Undo); the deletion can't be undone.",
    );
    const question = buttonsOf(ask?.edit?.buttons as Buttons);
    expect(Object.keys(question)).toEqual(["✅ Yes: Ban", "✖ Cancel"]);
    expect(h.acts).toEqual([]);

    const cancelled = await h.press(question["✖ Cancel"] as string);
    expect(cancelled?.toast).toBe("Cancelled.");
    expect(cancelled?.edit?.text).not.toContain("⛔ Ban Eve");
    expect(Object.keys(buttonsOf(cancelled?.edit?.buttons as Buttons))).toContain("⛔ Ban");
    // A Yes left over from the question is stale now.
    expect((await h.press(question["✅ Yes: Ban"] as string))?.toast).toBe(
      "This was already answered.",
    );

    await h.press(buttons["⛔ Ban"] as string);
    h.outcomes.push({ status: "done", summary: "banned user 7", actionId: 77, deleted: 1 });
    const done = await h.press(question["✅ Yes: Ban"] as string);
    expect(h.acts.map((a) => a.action)).toEqual([
      { kind: "ban", chatId: GROUP, senderId: SPAMMER, messageIds: [1] },
    ]);
    expect(h.acts[0]?.press.user.id).toBe(OWNER);
    expect(done?.toast).toBe("Ban: done.");
    expect(done?.edit?.text).toContain("🚫 Spam: Eve (@eve) in Family, 1 message.");
    expect(done?.edit?.text).toContain(
      "⛔ Banned: Eve (@eve) from Family. 1 message(s) deleted (Telegram skips any over 48 hours old).",
    );
    // Labelled spam by the owner, as 🚫 would; the actions done are gone, Undo is there.
    expect(h.classifier.labelOf(GROUP, 1)).toMatchObject({ source: "owner", label: "spam" });
    expect(Object.keys(buttonsOf(done?.edit?.buttons as Buttons))).toEqual([
      "✅ Not spam",
      "↩️ Undo ban",
    ]);
    expect(h.metrics.actions.calls.map((c) => c[1])).toEqual([
      { action: "ban", outcome: "asked" },
      { action: "ban", outcome: "cancelled" },
      { action: "ban", outcome: "asked" },
      { action: "ban", outcome: "done" },
    ]);
    expect(h.infos).toContain("knowledge.spam.action");
  });

  it("undoes a ban with one press, and offers it again", async () => {
    const h = setup();
    const buttons = await flagged(h);
    await h.press(buttons["⛔ Ban"] as string);
    h.outcomes.push({ status: "done", summary: "banned user 7", actionId: 77 });
    const done = await h.press(`${(buttons["⛔ Ban"] as string).slice(0, -3)}y:b`);
    const undo = buttonsOf(done?.edit?.buttons as Buttons)["↩️ Undo ban"] as string;
    const undone = await h.press(undo);
    expect(h.acts.at(-1)?.action).toEqual({ kind: "undo", actionId: 77 });
    expect(undone?.edit?.text).toContain("↩️ Ban undone: Eve (@eve) may join Family again.");
    expect(Object.keys(buttonsOf(undone?.edit?.buttons as Buttons))).toContain("⛔ Ban");
    expect((await h.press(undo))?.toast).toBe("There is nothing to undo.");
  });

  it("mutes until undone by default, or for the configured mute-for", async () => {
    const h = setup(WITH_MUTE);
    const buttons = await flagged(h);
    const ask = await h.press(buttons["🔇 Mute"] as string);
    expect(ask?.edit?.text).toContain(
      "🔇 Mute Eve (@eve) in Family? They can't write there until it is undone (Undo).",
    );
    h.outcomes.push({ status: "done", summary: "muted user 7 until undone", actionId: 78 });
    const done = await h.press(`${(buttons["🔇 Mute"] as string).slice(0, -3)}y:m`);
    expect(h.acts.at(-1)?.action).toEqual({
      kind: "mute",
      chatId: GROUP,
      senderId: SPAMMER,
      messageIds: [1],
    });
    expect(done?.edit?.text).toContain("🔇 Muted: Eve (@eve) in Family, until undone.");

    const day = setup({
      projects: {
        default: {},
        family: {
          chats: [GROUP],
          collect: ["all"],
          spam: { "min-labels": 2, actions: { mute: "ask", "mute-for": "1d" } },
        },
      },
    });
    const dayButtons = await flagged(day);
    const dayAsk = await day.press(dayButtons["🔇 Mute"] as string);
    expect(dayAsk?.edit?.text).toContain(
      "🔇 Mute Eve (@eve) in Family for 1 day? They can't write there until it runs out, or is undone sooner (Undo).",
    );
    const until = Date.UTC(2026, 11, 23, 14, 5);
    day.outcomes.push({ status: "done", summary: "muted", actionId: 79, until });
    const dayDone = await day.press(`${(dayButtons["🔇 Mute"] as string).slice(0, -3)}y:m`);
    expect(day.acts.at(-1)?.action).toEqual({
      kind: "mute",
      chatId: GROUP,
      senderId: SPAMMER,
      messageIds: [1],
      durationMs: 24 * 60 * 60 * 1000,
    });
    expect(dayDone?.edit?.text).toContain(
      "🔇 Muted for 1 day: Eve (@eve) in Family, until 2026-12-23 14:05 UTC or undone sooner.",
    );
    // Undo stays, and lifts it sooner.
    const undo = buttonsOf(dayDone?.edit?.buttons as Buttons)["↩️ Undo mute"] as string;
    expect(undo).toBeDefined();
    const undone = await day.press(undo);
    expect(day.acts.at(-1)?.action).toEqual({ kind: "undo", actionId: 79 });
    expect(undone?.edit?.text).toContain("↩️ Mute undone: Eve (@eve) may write in Family again.");
  });

  it("drops a button whose right the bot lost since, and says why; a failure is said too", async () => {
    const h = setup();
    const buttons = await flagged(h);
    await h.press(buttons["🗑 Delete messages"] as string);
    h.outcomes.push({
      status: "refused",
      summary: "the bot lacks the admin right can_delete_messages there",
      missing: { who: "bot", right: "can_delete_messages" },
    });
    const refused = await h.press(`${(buttons["🗑 Delete messages"] as string).slice(0, -3)}y:d`);
    expect(refused?.edit?.text).toContain(
      "⚠️ Delete was not done: the bot lacks the admin right can_delete_messages there.",
    );
    expect(refused?.edit?.text).toContain(
      "Delete needs the bot to be an administrator with the right to delete messages.",
    );
    expect(Object.keys(buttonsOf(refused?.edit?.buttons as Buttons))).toEqual([
      "✅ Not spam",
      "🚫 Spam",
      "⛔ Ban",
    ]);
    // Nothing was done: nothing labelled.
    expect(h.classifier.labelOf(GROUP, 1)?.source).not.toBe("owner");

    await h.press(buttons["⛔ Ban"] as string);
    h.outcomes.push({ status: "failed", summary: "Telegram refused: Bad Request" });
    const failed = await h.press(`${(buttons["⛔ Ban"] as string).slice(0, -3)}y:b`);
    expect(failed?.edit?.text).toContain("⚠️ Ban failed: Telegram refused: Bad Request.");
    expect(Object.keys(buttonsOf(failed?.edit?.buttons as Buttons))).toContain("⛔ Ban");
  });

  it("lets a group's administrator act within their rights, and refuses beyond them", async () => {
    const h = setup();
    const buttons = await flagged(h);
    // Not an administrator: nothing.
    expect((await h.press(buttons["⛔ Ban"] as string, 43))?.toast).toBe(
      "Only the bot's owner or an administrator of Family can do this.",
    );
    // An administrator who may delete but not ban.
    h.members.set(ADMIN, { status: "administrator", rights: ["can_delete_messages"] });
    expect((await h.press(buttons["⛔ Ban"] as string, ADMIN))?.toast).toBe(
      "You need the right can_restrict_members in Family for this.",
    );
    expect(h.metrics.actions.calls.at(-1)?.[1]).toEqual({ action: "ban", outcome: "refused" });
    const ask = await h.press(buttons["🗑 Delete messages"] as string, ADMIN);
    const yes = buttonsOf(ask?.edit?.buttons as Buttons)["✅ Yes: Delete"] as string;
    // The switchboard, asking Telegram again, finds the right gone: nothing changes.
    h.outcomes.push({
      status: "refused",
      summary: "you need the right can_delete_messages in the group",
      missing: { who: "presser", right: "can_delete_messages" },
    });
    expect(await h.press(yes, ADMIN)).toEqual({
      toast: "you need the right can_delete_messages in the group",
    });
    h.outcomes.push({ status: "done", summary: "deleted 1 message(s)", actionId: 5, deleted: 1 });
    const done = await h.press(yes, ADMIN);
    expect(h.acts.at(-1)?.press.user.id).toBe(ADMIN);
    expect(done?.edit?.text).toContain("🗑 Deleted (by an administrator): 1 message(s) deleted");
    // Their action labels at the administrators' weight.
    expect(h.classifier.labelOf(GROUP, 1)).toMatchObject({ source: "admin", label: "spam" });
  });

  it("offers Delete and Revoke access in the bot's private chat, to the owner only", async () => {
    const h = setup(WITH_MUTE);
    const buttons = await flagged(
      h,
      message(3, "buy now", { chatId: SPAMMER, chatType: "private" }),
      true,
    );
    expect(Object.keys(buttons)).toEqual([
      "✅ Not spam",
      "🚫 Spam",
      "🗑 Delete messages",
      "🔒 Revoke access",
    ]);
    h.members.set(ADMIN, { status: "administrator", rights: ["can_delete_messages"] });
    expect((await h.press(buttons["🔒 Revoke access"] as string, ADMIN))?.toast).toBe(
      "Only the bot's owner can do this.",
    );
    expect(h.memberAsks).toEqual([]);
    const ask = await h.press(buttons["🔒 Revoke access"] as string);
    expect(ask?.edit?.text).toContain(
      "🔒 Take Eve (@eve)'s access to the bot away, as /revoke does?",
    );
    h.outcomes.push({
      status: "done",
      summary: "revoked private-message and group access for Eve",
    });
    const done = await h.press(
      buttonsOf(ask?.edit?.buttons as Buttons)["✅ Yes: Revoke access"] as string,
    );
    expect(h.acts.at(-1)?.action).toEqual({
      kind: "revoke",
      chatId: SPAMMER,
      senderId: SPAMMER,
      messageIds: [3],
    });
    expect(done?.edit?.text).toContain("🔒 Revoked private-message and group access for Eve.");
    expect(Object.keys(buttonsOf(done?.edit?.buttons as Buttons))).toEqual([
      "✅ Not spam",
      "🗑 Delete messages",
    ]);
    // Someone without access gets no Revoke button.
    const stranger = setup(WITH_MUTE);
    expect(
      Object.keys(
        await flagged(stranger, message(3, "buy now", { chatId: SPAMMER, chatType: "private" })),
      ),
    ).not.toContain("🔒 Revoke access");
  });
});

describe("a secretary chat's flag (docs/design/spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode)", () => {
  type Buttons = { text: string; data: string }[][];
  const STRANGER = 555;
  const ADMIN = 50;

  function buttonsOf(buttons: Buttons | undefined): Record<string, string> {
    return Object.fromEntries((buttons ?? []).flat().map((b) => [b.text, b.data]));
  }

  /** Flags the other side's unsure messages in a secretary chat; the flag's buttons by text. */
  async function flagged(h: ReturnType<typeof setup>, ids: number[] = [3]) {
    await h.labels.labelled(
      h.project("personal"),
      ids.map((messageId) => ({
        subject: h.screener.subjectOf({
          type: "business-message",
          chatId: STRANGER,
          chatName: "Stranger",
          messageId,
          at: 0,
          outgoing: false,
          from: { id: STRANGER, name: "Stranger" },
          text: "hi dear",
        }) as SpamSubject,
        label: h.label(`m${messageId}`, "unsure", 0.2),
        text: "hi dear",
      })),
      false,
    );
    return buttonsOf((h.sent.at(-1)?.options as { buttons: Buttons } | undefined)?.buttons);
  }

  it("offers Delete through chat automation where the connection allows it, and names what is missing", async () => {
    const h = setup();
    expect(Object.keys(await flagged(h))).toEqual(["✅ Not spam", "🚫 Spam", "🗑 Delete messages"]);

    const sentOnly = setup();
    sentOnly.connection.current = {
      status: "connected",
      rights: ["can_delete_sent_messages", "can_reply"],
      type: "secretary",
    };
    expect(Object.keys(await flagged(sentOnly))).toEqual(["✅ Not spam", "🚫 Spam"]);
    expect(sentOnly.sent.at(-1)?.text).toContain(
      "Delete needs your chat automation connection to let the bot delete all messages",
    );

    const paused = setup();
    paused.connection.current = { status: "paused", rights: [], type: "secretary" };
    expect(Object.keys(await flagged(paused))).toEqual(["✅ Not spam", "🚫 Spam"]);
    expect(paused.sent.at(-1)?.text).toContain(
      "Delete needs the bot connected to your account as chat automation (Telegram Business), and not paused.",
    );

    const off = setup({
      projects: {
        default: {},
        personal: { collect: ["secretary"], spam: { actions: { delete: "off" } } },
      },
    });
    expect(Object.keys(await flagged(off))).toEqual(["✅ Not spam", "🚫 Spam"]);
    expect(off.sent.at(-1)?.text).not.toContain("Delete needs");
    expect(h.acts).toEqual([]);
  });

  it("takes the owner's two presses, deletes the flagged messages, and labels them spam", async () => {
    const h = setup();
    const buttons = await flagged(h, [3, 4]);
    const ask = await h.press(buttons["🗑 Delete messages"] as string);
    expect(ask?.edit?.text).toContain(
      "🗑 Delete the 2 flagged messages of Stranger in your private chat (secretary mode), through chat automation? A deletion can't be undone",
    );
    const yes = buttonsOf(ask?.edit?.buttons as Buttons)["✅ Yes: Delete"] as string;
    expect(h.acts).toEqual([]);
    h.outcomes.push({
      status: "done",
      summary: "deleted 2 message(s) through chat automation",
      actionId: 9,
      deleted: 2,
    });
    const done = await h.press(yes);
    expect(h.acts.map((a) => a.action)).toEqual([
      { kind: "delete", chatId: STRANGER, senderId: STRANGER, messageIds: [3, 4], secretary: true },
    ]);
    expect(done?.edit?.text).toContain("🗑 Deleted: 2 message(s) deleted through chat automation.");
    expect(h.classifier.labelOf(STRANGER, 3)).toMatchObject({ source: "owner", label: "spam" });
    expect(h.marks.at(-1)?.target).toEqual({ chatId: STRANGER, messageId: 4, secretary: true });
    expect(Object.keys(buttonsOf(done?.edit?.buttons as Buttons))).toEqual(["✅ Not spam"]);
    expect(h.metrics.actions.calls.map((c) => c[1])).toEqual([
      { action: "delete", outcome: "asked" },
      { action: "delete", outcome: "done" },
    ]);
    expect(h.infos).toContain("knowledge.spam.action");
  });

  it("is the owner's alone: anyone else is told so, and Telegram isn't asked", async () => {
    const h = setup();
    const buttons = await flagged(h);
    h.members.set(ADMIN, { status: "administrator", rights: ["can_delete_messages"] });
    expect((await h.press(buttons["🗑 Delete messages"] as string, ADMIN))?.toast).toBe(
      "Only the bot's owner can do this.",
    );
    expect(h.memberAsks).toEqual([]);
    expect(h.acts).toEqual([]);
  });

  it("reports Telegram's 48-hour refusal on the flag, and keeps the button", async () => {
    const h = setup();
    const buttons = await flagged(h);
    await h.press(buttons["🗑 Delete messages"] as string);
    h.outcomes.push({
      status: "failed",
      summary:
        "Telegram refused: Bad Request: message can't be deleted (1 of the 1 message(s) are over 48 hours old, and Telegram deletes only newer ones)",
      old: 1,
    });
    const failed = await h.press(`${(buttons["🗑 Delete messages"] as string).slice(0, -3)}y:d`);
    expect(failed?.edit?.text).toContain(
      "⚠️ Delete failed: Telegram refused: Bad Request: message can't be deleted (1 of the 1 message(s) are over 48 hours old",
    );
    expect(failed?.edit?.text).not.toContain("🗑 Deleted");
    // Nothing was done: nothing labelled, the button stays.
    expect(h.classifier.labelOf(STRANGER, 3)?.source).not.toBe("owner");
    expect(Object.keys(buttonsOf(failed?.edit?.buttons as Buttons))).toContain("🗑 Delete messages");
    expect(h.metrics.actions.calls.at(-1)?.[1]).toEqual({ action: "delete", outcome: "failed" });

    // Taken, with some over 48 hours old: said so, not pretended.
    const old = setup();
    const again = await flagged(old);
    await old.press(again["🗑 Delete messages"] as string);
    old.outcomes.push({ status: "done", summary: "deleted", actionId: 3, deleted: 1, old: 1 });
    const done = await old.press(`${(again["🗑 Delete messages"] as string).slice(0, -3)}y:d`);
    expect(done?.edit?.text).toContain(
      "1 of them were over 48 hours old, which Telegram doesn't delete: they may still be there.",
    );
  });

  it("drops the button when the connection's right went since, and says why", async () => {
    const h = setup();
    const buttons = await flagged(h);
    await h.press(buttons["🗑 Delete messages"] as string);
    h.outcomes.push({
      status: "refused",
      summary: "your chat automation connection doesn't let the bot delete messages",
      missing: { who: "bot", right: "can_delete_all_messages" },
    });
    const refused = await h.press(`${(buttons["🗑 Delete messages"] as string).slice(0, -3)}y:d`);
    expect(refused?.edit?.text).toContain(
      "Delete needs your chat automation connection to let the bot delete all messages",
    );
    expect(Object.keys(buttonsOf(refused?.edit?.buttons as Buttons))).toEqual([
      "✅ Not spam",
      "🚫 Spam",
    ]);
    // A scope refusal (the messages aren't theirs any more): a toast, nothing changes.
    const scope = setup();
    const more = await flagged(scope);
    await scope.press(more["🗑 Delete messages"] as string);
    scope.outcomes.push({ status: "refused", summary: "none of these messages is theirs" });
    expect(await scope.press(`${(more["🗑 Delete messages"] as string).slice(0, -3)}y:d`)).toEqual({
      toast: "none of these messages is theirs",
    });
  });

  describe("⛔ Block and report (docs/design/spam-filter.md#the-button)", () => {
    const LOGGED_IN: EnvoyStanding = { account: "personal", linked: true, state: "logged-in" };
    const settle = async () => {
      for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    };
    /** A flag whose ⛔ was pressed once: the question's buttons by text. */
    async function asked(h: ReturnType<typeof setup>) {
      h.envoy.standing = LOGGED_IN;
      const buttons = await flagged(h, [3, 4]);
      const ask = await h.press(buttons["⛔ Block and report"] as string);
      return { ask, question: buttonsOf(ask?.edit?.buttons as Buttons) };
    }

    it("is offered while the owner's envoy login is up; otherwise the flag says what is needed", async () => {
      const h = setup();
      h.envoy.standing = LOGGED_IN;
      expect(Object.keys(await flagged(h))).toEqual([
        "✅ Not spam",
        "🚫 Spam",
        "🗑 Delete messages",
        "⛔ Block and report",
      ]);
      expect(h.sent.at(-1)?.text).not.toContain("Block and report");

      const none = setup();
      expect(Object.keys(await flagged(none))).not.toContain("⛔ Block and report");
      expect(none.sent.at(-1)?.text).toContain(
        "Block and report needs your own Telegram login through the envoy: /envoy.",
      );

      const revoked = setup();
      revoked.envoy.standing = { account: "personal", linked: true, state: "revoked" };
      expect(Object.keys(await flagged(revoked))).not.toContain("⛔ Block and report");
      expect(revoked.sent.at(-1)?.text).toContain(
        "Block and report: your account's login was revoked: /envoy to log in again.",
      );

      const down = setup();
      down.envoy.standing = { account: "personal", linked: false, state: "logged-in" };
      expect(Object.keys(await flagged(down))).not.toContain("⛔ Block and report");
      expect(down.sent.at(-1)?.text).toContain("Block and report needs the envoy running");

      const off = setup({
        projects: {
          default: {},
          personal: {
            collect: ["secretary"],
            spam: { actions: { "block-and-report": "off" } },
          },
        },
      });
      off.envoy.standing = LOGGED_IN;
      expect(Object.keys(await flagged(off))).not.toContain("⛔ Block and report");
      expect(off.sent.at(-1)?.text).not.toContain("Block and report");
      expect([h, none, revoked, down, off].flatMap((each) => each.envoy.calls)).toEqual([]);
    });

    it("asks first; Report and block reports and blocks on the second press, and labels spam", async () => {
      const h = setup();
      const { ask, question } = await asked(h);
      expect(ask?.edit?.text).toContain(
        "⛔ Report Stranger to Telegram as spam and block them, through your own login? The report can't be withdrawn; a block can be undone in Telegram's settings.",
      );
      expect(Object.keys(question)).toEqual(["⛔ Report and block", "Block only", "✖ Cancel"]);
      expect(h.envoy.calls).toEqual([]);
      let open: () => void = () => {};
      h.envoy.gate = new Promise((resolve) => {
        open = resolve;
      });
      const answer = await h.press(question["⛔ Report and block"] as string);
      expect(answer).toEqual({ toast: "Reporting and blocking through your login…" });
      expect(h.envoy.calls.map((call) => call.action)).toEqual([
        { chatId: STRANGER, messageIds: [3, 4], actions: ["report-spam", "block"] },
      ]);
      // Under way: the flag says so, and ⛔ can't be pressed again meanwhile.
      expect(h.edits.at(-1)?.text).toContain("⏳ Reporting and blocking through your login…");
      expect(await h.press(question["⛔ Report and block"] as string)).toMatchObject({
        toast: "This was already answered.",
      });
      open();
      await settle();
      expect(h.edits.at(-1)?.text).toContain("⛔ Reported as spam and blocked: Stranger.");
      expect(h.edits.at(-1)?.text).not.toContain("⏳");
      expect(h.classifier.labelOf(STRANGER, 3)).toMatchObject({ source: "owner", label: "spam" });
      expect(h.envoy.calls).toHaveLength(1);
      expect(h.metrics.actions.calls.map((c) => c[1])).toEqual([
        { action: "block", outcome: "asked" },
        { action: "block", outcome: "done" },
      ]);
      // Done: the button goes; Delete stays, a separate press (a block never deletes the chat);
      // ↩️ Unblock undoes the block.
      expect(Object.keys(buttonsOf(h.edits.at(-1)?.buttons as Buttons))).toEqual([
        "✅ Not spam",
        "🗑 Delete messages",
        "↩️ Unblock",
      ]);
    });

    it("Block only blocks without a report; the button goes once blocked", async () => {
      const h = setup();
      const { question } = await asked(h);
      h.envoy.outcomes.push({
        status: "done",
        summary: "block done",
        results: [{ action: "block", outcome: "done", method: "contacts.block" }],
        actionId: 5,
      });
      await h.press(question["Block only"] as string);
      await settle();
      expect(h.envoy.calls.map((call) => call.action.actions)).toEqual([["block"]]);
      expect(h.edits.at(-1)?.text).toContain("⛔ Blocked: Stranger.");
      expect(h.edits.at(-1)?.text).not.toContain("not reported");
      expect(Object.keys(buttonsOf(h.edits.at(-1)?.buttons as Buttons))).not.toContain(
        "⛔ Block and report",
      );
    });

    it("says what failed and why: a report Telegram refused, an unknown chat, the link gone", async () => {
      const partly = setup();
      const one = await asked(partly);
      partly.envoy.outcomes.push({
        status: "done",
        summary: "report-spam failed: PEER_ID_INVALID; block done",
        results: [
          {
            action: "report-spam",
            outcome: "failed",
            code: "PEER_ID_INVALID",
            error: "Telegram answered PEER_ID_INVALID",
          },
          { action: "block", outcome: "done", method: "contacts.block" },
        ],
        actionId: 6,
      });
      await partly.press(one.question["⛔ Report and block"] as string);
      await settle();
      expect(partly.edits.at(-1)?.text).toContain(
        "⛔ Blocked: Stranger; not reported: Telegram answered PEER_ID_INVALID.",
      );

      const unknown = setup();
      const two = await asked(unknown);
      unknown.envoy.outcomes.push({
        status: "done",
        summary: "report-spam failed: UNKNOWN_PEER; block failed: UNKNOWN_PEER",
        results: [
          { action: "report-spam", outcome: "failed", code: "UNKNOWN_PEER", error: "x" },
          { action: "block", outcome: "failed", code: "UNKNOWN_PEER", error: "x" },
        ],
      });
      await unknown.press(two.question["⛔ Report and block"] as string);
      await settle();
      expect(unknown.edits.at(-1)?.text).toContain(
        "⚠️ Block and report failed: your account hasn't met this chat and couldn't look it up; opening the chat in your Telegram app lets it.",
      );
      // Nothing was done: nothing labelled by the owner, and the button stays to press again.
      expect(unknown.classifier.labelOf(STRANGER, 3)?.source).not.toBe("owner");
      expect(unknown.metrics.actions.calls.at(-1)?.[1]).toEqual({
        action: "block",
        outcome: "failed",
      });
      expect(Object.keys(buttonsOf(unknown.edits.at(-1)?.buttons as Buttons))).toContain(
        "⛔ Block and report",
      );

      const closed = setup();
      const three = await asked(closed);
      closed.envoy.outcomes.push({
        status: "failed",
        summary: "the envoy's link to this bot closed before it answered: press again",
      });
      await closed.press(three.question["⛔ Report and block"] as string);
      await settle();
      expect(closed.edits.at(-1)?.text).toContain(
        "⚠️ Block and report failed: the envoy's link to this bot closed before it answered: press again.",
      );
    });

    it("drops the button when the login went meanwhile, saying why", async () => {
      const h = setup();
      const { question } = await asked(h);
      h.envoy.outcomes.push({
        status: "refused",
        summary: "your account's login was revoked: /envoy to log in again",
        login: "revoked",
      });
      await h.press(question["⛔ Report and block"] as string);
      await settle();
      const text = h.edits.at(-1)?.text ?? "";
      expect(text).toContain(
        "⚠️ Block and report was not done: your account's login was revoked: /envoy to log in again.",
      );
      expect(text).toContain(
        "Block and report: your account's login was revoked: /envoy to log in again.",
      );
      expect(Object.keys(buttonsOf(h.edits.at(-1)?.buttons as Buttons))).not.toContain(
        "⛔ Block and report",
      );
    });

    it("is the owner's alone: anyone else is told so, and the envoy isn't asked", async () => {
      const h = setup();
      h.envoy.standing = LOGGED_IN;
      const buttons = await flagged(h);
      expect((await h.press(buttons["⛔ Block and report"] as string, ADMIN))?.toast).toBe(
        "Only the bot's owner can do this.",
      );
      await h.press(buttons["⛔ Block and report"] as string);
      const yes = `${(buttons["⛔ Block and report"] as string).slice(0, -3)}y:k`;
      expect((await h.press(yes, ADMIN))?.toast).toBe("Only the bot's owner can do this.");
      expect(h.envoy.calls).toEqual([]);
      expect(h.memberAsks).toEqual([]);
    });
  });
});

describe("/concerns spam", () => {
  function reply() {
    const out: { text: string; buttons?: ExtensionButton[][] }[] = [];
    return {
      out,
      send: async (text: string, buttons?: ExtensionButton[][]) => {
        out.push({ text, ...(buttons !== undefined && { buttons }) });
      },
    };
  }

  it("labels a sender's stored messages in a chat, and forgets a chat", async () => {
    const h = setup();
    for (const id of [1, 2]) {
      h.stored.push({
        cursor: { chatId: GROUP, threadId: 0, at: id, seq: id },
        chatId: GROUP,
        messageId: id,
        at: id,
        from: { id: SPAMMER, name: "Eve" },
        text: "buy followers",
        via: "other",
      });
    }
    h.stored.push({
      cursor: { chatId: GROUP, threadId: 0, at: 3, seq: 3 },
      chatId: GROUP,
      messageId: 3,
      at: 3,
      from: { id: 8, name: "Ann" },
      text: "hi",
      via: "other",
    });
    const r = reply();
    await h.labels.command(["label", String(GROUP), String(SPAMMER), "spam"], r.send);
    expect(r.out.at(-1)?.text).toBe(`Labelled 2 message(s) of ${SPAMMER} in chat ${GROUP} spam.`);
    expect(h.classifier.stats().labels.owner).toEqual({ spam: 2, ham: 0 });
    expect(h.marks.map((m) => m.mark.label)).toEqual(["spam", "spam"]);
    await h.labels.command(["label", String(GROUP), "x", "spam"], r.send);
    expect(r.out.at(-1)?.text).toMatch(/^Usage/);
    await h.labels.command(["label", "-5", String(SPAMMER), "spam"], r.send);
    expect(r.out.at(-1)?.text).toBe("No project screens chat -5.");
    await h.labels.command(["forget", String(GROUP)], r.send);
    expect(r.out.at(-1)?.text).toBe(`The spam filter forgot 2 label(s) of chat ${GROUP}.`);
    expect(h.classifier.stats().totals).toEqual({ spam: 0, ham: 0 });
  });

  it("resets only after the owner confirms", async () => {
    const h = setup();
    h.train();
    const r = reply();
    await h.labels.command(["reset"], r.send);
    const confirm = r.out.at(-1)?.buttons?.[0]?.[0] as { data: string };
    expect(h.classifier.stats().totals.spam).toBeGreaterThan(0);
    expect((await h.press(confirm.data, 42))?.toast).toBe("Only the bot's owner can do this.");
    expect((await h.press(confirm.data))?.edit?.text).toContain("was reset");
    expect(h.classifier.stats().totals).toEqual({ spam: 0, ham: 0 });
    expect(h.infos).toContain("knowledge.spam.reset");
    expect((await h.press(confirm.data))?.edit).toEqual({});
  });

  it("shows the Spam page of each screening project", async () => {
    const h = setup();
    const r = reply();
    await h.labels.command([], r.send);
    const text = r.out.at(-1)?.text as string;
    expect(text).toContain("🛡 Spam filter · project family");
    expect(text).toContain("🛡 Spam filter · project personal");
    expect(text).toContain("Holding: not started");
    expect(h.labels.page("default")).toBeUndefined();
    expect(h.labels.statusLine()).toMatch(/^spam labels: 0 by the model/);
  });
});

describe("the labels in the knowledge extension", () => {
  function withKnowledge(h: ReturnType<typeof setup>, answers: HelperAnswer[]) {
    const asks: HelperAsk[] = [];
    const knowledge = new Knowledge({
      registry: h.registry,
      config: () => h.config.current,
      ask: async (request) => {
        asks.push(request);
        return answers.shift() ?? { data: {} };
      },
      storage: h.storage,
      ownerId: OWNER,
      owner: async () => [1],
      send: async () => [2],
      edit: async () => {},
      history: () => [],
      button: (text, data) => ({ text, data }),
      writeKind: async () => ({ files: [], backups: [] }),
      now: () => 6_000,
      setTimer: () => ({ cancel: () => {} }),
      log: { debug: () => {}, info: () => {}, warn: () => {} },
      spam: {
        subject: (event) => h.screener.subjectOf(event),
        storedSubject: (stored, secretary) => h.screener.storedSubject(stored, secretary),
        labels: h.labels,
      },
    });
    return { knowledge, asks };
  }

  it("asks for labels of the screened messages only, and acts on what comes back", async () => {
    const h = setup({
      projects: {
        default: {},
        family: {
          chats: [GROUP],
          collect: ["all"],
          kinds: { plan: { description: "A plan", lifetime: "judged" } },
          spam: { "min-labels": 2 },
        },
      },
    });
    const { knowledge, asks } = withKnowledge(h, [
      {
        data: {
          spam: [
            ["m1", "unsure", 0.3],
            ["m2", "ham", 0.9],
          ],
          add: [
            { kind: "plan", text: "A crypto giveaway", from: ["m1"] },
            { kind: "plan", text: "Dinner on Friday", from: ["m2", "m3"] },
          ],
        },
      },
    ]);
    // A channel's post (no access), a member's message, and the owner's (never screened).
    knowledge.observe(
      message(1, "free crypto for everyone", {
        from: { id: 136817688, name: "Channel_Bot", bot: true },
        senderChat: { id: -100777, type: "channel", title: "Promo" },
      }),
    );
    knowledge.observe(message(2, "dinner on friday?", { from: { id: 8, name: "Ann" } }));
    knowledge.observe(message(3, "yes", { from: { id: OWNER, name: "Owner" } }));
    await knowledge.flush(`family|chat:${GROUP}:0`);
    expect(asks).toHaveLength(1);
    expect(asks[0]?.task).toContain(SPAM_TASK);
    expect((asks[0]?.data as { spamLabel?: string[] } | undefined)?.spamLabel).toEqual([
      "m1",
      "m2",
    ]);
    // Labelled: m2 trained ham, both marked, the unsure post flagged (under the channel).
    expect(h.classifier.stats().labels.model).toEqual({ spam: 0, ham: 1 });
    expect(h.marks.map((m) => [m.target.messageId, m.mark.model])).toEqual([
      [1, "unsure"],
      [2, "ham"],
    ]);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.text).toContain("from Promo");
    expect(h.metrics.calls.calls).toEqual([[1, { mode: "combined", outcome: "ok" }]]);
    // Both concerns stand: none came from a message labelled spam.
    expect(h.registry.counts("family").live).toBe(2);
  });

  it("refuses a concern drawn only from spam, and labels a backfill's messages without flags", async () => {
    const h = setup({
      projects: {
        default: {},
        family: {
          chats: [GROUP],
          collect: ["all"],
          kinds: { plan: { description: "A plan", lifetime: "judged" } },
          spam: true,
        },
      },
    });
    const { knowledge, asks } = withKnowledge(h, [
      {
        data: {
          spam: [["m1", "unsure", 0.1]],
          add: [{ kind: "plan", text: "Old promo", from: ["m1"] }],
        },
      },
      {
        data: {
          spam: [["m1", "spam", 0.99, "scam"], "garbage"],
          add: [{ kind: "plan", text: "Giveaway", from: ["m1"] }],
        },
      },
    ]);
    const old = h.screener.storedSubject(
      {
        cursor: { chatId: GROUP, threadId: 0, at: 1, seq: 1 },
        chatId: GROUP,
        messageId: 40,
        at: 1,
        from: { id: 9, name: "Bot", bot: true },
        text: "old promo",
        via: "other",
      },
      false,
    ) as SpamSubject;
    expect(old.access).toBe(false);
    await knowledge.extractHistory("family", `chat:${GROUP}:0`, [
      {
        id: `${GROUP}:40`,
        party: { kind: "bot", id: "9" },
        label: "Bot",
        text: "old promo",
        at: 1,
        spam: old,
      },
    ]);
    expect(asks[0]?.task).toContain(SPAM_TASK);
    expect(h.sent).toEqual([]);
    expect(h.labels.page("family")).toContain("A backfill's disagreements: 1");
    expect(h.registry.counts("family").live).toBe(1);

    knowledge.observe(
      message(5, "giveaway, send 1 btc", { from: { id: 9, name: "Bot", bot: true } }),
    );
    await knowledge.flush(`family|chat:${GROUP}:0`);
    // The spam-only concern refused; the label trained spam; an unreadable entry counted.
    expect(h.registry.counts("family").live).toBe(1);
    expect(h.classifier.stats().labels.model).toEqual({ spam: 1, ham: 0 });
    expect(h.metrics.calls.calls.at(-1)).toEqual([1, { mode: "combined", outcome: "ok" }]);
    expect(h.infos).toContain("knowledge.spam.refused");
  });

  it("asks for no labels where no project screens", async () => {
    const h = setup({ projects: { default: {}, family: { chats: [GROUP], collect: ["all"] } } });
    const { knowledge, asks } = withKnowledge(h, []);
    knowledge.observe(message(1, "hello", { from: { id: 9, bot: true } }));
    await knowledge.flush(`family|chat:${GROUP}:0`);
    expect(asks[0]?.task).not.toContain(SPAM_TASK);
    expect(asks[0]).toBeDefined();
    expect((asks[0]?.data as { spamLabel?: unknown } | undefined)?.spamLabel).toBeUndefined();
  });
});

describe("the screener's subjects", () => {
  it("keeps what the screen saw on arrival, and leaves out the bot's own and the owner's", () => {
    const h = setup();
    const msg = message(1, "hello there", { from: { id: 9, name: "Bob", bot: true } });
    h.screener.screen({
      kind: "message",
      message: msg,
      access: false,
      stranger: false,
      standing: { countInChat: 1 },
    });
    const seen = h.screener.subjectOf(msg) as SpamSubject;
    const fresh = h.screener.subjectOf({ ...msg, messageId: 2 }) as SpamSubject;
    // The first carries the sender's standing (#first-in-chat, #count-in-chat:1).
    expect(seen.hashes.length).toBe(fresh.hashes.length + 2);
    expect(seen).toMatchObject({ chat: GROUP, message: 1, sender: 9, context: "group" });
    expect(h.screener.subjectOf(message(3, "x", { from: { id: OWNER } }))).toBeUndefined();
    const own: StoredMessage = {
      cursor: { chatId: GROUP, threadId: 0, at: 1, seq: 1 },
      chatId: GROUP,
      messageId: 4,
      at: 1,
      from: { id: 0, name: "the bot", bot: true },
      text: "hi",
      via: "own",
    };
    expect(h.screener.storedSubject(own, false)).toBeUndefined();
  });
});

describe("sure spam in secretary chats (docs/design/spam-filter.md#sure-spam-in-secretary-chats)", () => {
  type Buttons = { text: string; data: string }[][];
  const STRANGER = 555;
  const LOGGED_IN: EnvoyStanding = { account: "personal", linked: true, state: "logged-in" };
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const section = (mode: string, extra: Record<string, unknown> = {}) => ({
    projects: {
      default: {},
      personal: {
        collect: ["secretary"],
        spam: { actions: { "sure-spam": mode, ...extra } },
      },
    },
  });
  function buttonsOf(buttons: Buttons | undefined): Record<string, string> {
    return Object.fromEntries((buttons ?? []).flat().map((b) => [b.text, b.data]));
  }
  const sentButtons = (h: ReturnType<typeof setup>) =>
    buttonsOf((h.sent.at(-1)?.options as { buttons: Buttons } | undefined)?.buttons);
  const lastButtons = (h: ReturnType<typeof setup>) =>
    buttonsOf(h.edits.at(-1)?.buttons as Buttons | undefined);

  /** The other side's messages the filter marked spam, labelled by the model. */
  async function arrive(
    h: ReturnType<typeof setup>,
    ids: number[] = [3],
    model: ModelSpamLabel["label"] = "spam",
    confidence = 0.95,
    from = STRANGER,
  ) {
    await h.labels.labelled(
      h.project("personal"),
      ids.map((messageId) => ({
        subject: {
          ...(h.screener.subjectOf({
            type: "business-message",
            chatId: STRANGER,
            chatName: "Stranger",
            messageId,
            at: 0,
            outgoing: false,
            from: { id: STRANGER, name: "Stranger" },
            text: "cheap crypto, click here",
          }) as SpamSubject),
          // Another sender (the owner, say) as the subject would name them.
          chat: from,
          sender: from,
          verdict: "spam" as const,
          score: 0.97,
        },
        label: h.label(`m${messageId}`, model, confidence),
        text: "cheap crypto, click here",
      })),
      false,
    );
  }

  it("off (the default): spam both agree on is only counted, as before", async () => {
    const h = setup(section("off"));
    h.envoy.standing = LOGGED_IN;
    await arrive(h);
    expect(h.sent).toEqual([]);
    expect(h.envoy.auto).toEqual([]);
    expect(h.envoy.calls).toEqual([]);
    expect(h.labels.page("personal")).toContain("spam both agreed on (nobody asked): 1");
  });

  it("confirm: a silent flag says both agree, and one press reports and blocks", async () => {
    const h = setup(section("confirm"));
    h.envoy.standing = LOGGED_IN;
    await arrive(h, [3, 4]);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.options).toMatchObject({ silent: true });
    expect(h.sent[0]?.text).toContain(
      "🛡 Spam: in your private chat (secretary mode) from Stranger",
    );
    expect(h.sent[0]?.text).toContain("The filter and the model agree it's spam.");
    expect(h.sent[0]?.text).toContain("One press does it");
    expect(Object.keys(sentButtons(h))).toEqual([
      "⛔ Report and block",
      "Block only",
      "✅ Not spam",
      "🗑 Delete messages",
    ]);
    expect(h.envoy.auto).toEqual([]);
    // More from the same sender: the same flag, one per sender and chat.
    await arrive(h, [5]);
    expect(h.sent).toHaveLength(1);

    const answer = await h.press(sentButtons(h)["⛔ Report and block"] as string);
    expect(answer).toEqual({ toast: "Reporting and blocking through your login…" });
    expect(h.envoy.calls.map((call) => call.action)).toEqual([
      { chatId: STRANGER, messageIds: [3, 4, 5], actions: ["report-spam", "block"] },
    ]);
    await settle();
    expect(h.edits.at(-1)?.text).toContain("⛔ Reported as spam and blocked: Stranger.");
    expect(h.classifier.labelOf(STRANGER, 3)).toMatchObject({ source: "owner", label: "spam" });
    expect(Object.keys(lastButtons(h))).toEqual(["✅ Not spam", "🗑 Delete messages", "↩️ Unblock"]);
    // Blocked through a flag: later spam of theirs raises nothing more.
    await arrive(h, [6]);
    expect(h.sent).toHaveLength(1);
  });

  it("confirm without the envoy: the flag says so, and offers the labels as today", async () => {
    const h = setup(section("confirm"));
    await arrive(h);
    expect(h.sent[0]?.text).toContain(
      "Block and report needs your own Telegram login through the envoy: /envoy.",
    );
    expect(Object.keys(sentButtons(h))).toEqual(["✅ Not spam", "🚫 Spam", "🗑 Delete messages"]);
    expect(h.envoy.calls).toEqual([]);
  });

  it("auto: reports and blocks by itself, then tells the owner silently with Unblock and Not spam", async () => {
    const h = setup(section("auto"));
    h.envoy.standing = LOGGED_IN;
    let open: () => void = () => {};
    h.envoy.gate = new Promise((resolve) => {
      open = resolve;
    });
    await arrive(h, [3]);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.options).toMatchObject({ silent: true });
    expect(h.sent[0]?.text).toContain("🛡 Spam, handled by itself (sure-spam: auto)");
    expect(h.sent[0]?.text).toContain("«cheap crypto, click here» (their words)");
    expect(h.sent[0]?.text).toContain("⏳ Reporting and blocking through your login…");
    // While it is under way, nothing to press that would race it.
    expect(Object.keys(sentButtons(h))).toEqual(["🗑 Delete messages"]);
    open();
    await h.labels.settled();
    await settle();
    expect(h.envoy.auto).toEqual([
      { chatId: STRANGER, messageIds: [3], actions: ["report-spam", "block"] },
    ]);
    expect(h.envoy.calls).toEqual([]);
    expect(h.edits.at(-1)?.text).toContain("⛔ Reported as spam and blocked: Stranger.");
    expect(h.edits.at(-1)?.text).not.toContain("⏳");
    expect(Object.keys(lastButtons(h))).toEqual(["✅ Not spam", "🗑 Delete messages", "↩️ Unblock"]);
    // No label of the owner's is made up: the model's stands.
    expect(h.classifier.labelOf(STRANGER, 3)).toMatchObject({ source: "model", label: "spam" });
    expect(h.metrics.actions.calls.map((c) => c[1])).toEqual([
      { action: "block", outcome: "done" },
    ]);
  });

  it("auto: says what wasn't done (blocked; not reported)", async () => {
    const h = setup(section("auto"));
    h.envoy.standing = LOGGED_IN;
    h.envoy.autoOutcomes.push({
      status: "done",
      summary: "report-spam failed: PEER_ID_INVALID; block done",
      results: [
        {
          action: "report-spam",
          outcome: "failed",
          code: "PEER_ID_INVALID",
          error: "Telegram answered PEER_ID_INVALID",
        },
        { action: "block", outcome: "done", method: "contacts.block" },
      ],
      actionId: 9,
    });
    await arrive(h);
    await h.labels.settled();
    expect(h.edits.at(-1)?.text).toContain(
      "⛔ Blocked: Stranger; not reported: Telegram answered PEER_ID_INVALID.",
    );
  });

  it("auto that couldn't block leaves the flag asking, one press", async () => {
    const h = setup(section("auto"));
    h.envoy.standing = LOGGED_IN;
    h.envoy.autoOutcomes.push({
      status: "done",
      summary: "report-spam failed: UNKNOWN_PEER; block failed: UNKNOWN_PEER",
      results: [
        { action: "report-spam", outcome: "failed", code: "UNKNOWN_PEER" },
        { action: "block", outcome: "failed", code: "UNKNOWN_PEER" },
      ],
    });
    await arrive(h);
    await h.labels.settled();
    expect(h.edits.at(-1)?.text).toContain("⚠️ Block and report failed");
    expect(h.edits.at(-1)?.text).toContain("opening the chat in your Telegram app lets it");
    expect(Object.keys(lastButtons(h))).toEqual([
      "⛔ Report and block",
      "Block only",
      "✅ Not spam",
      "🗑 Delete messages",
    ]);
    await h.press(lastButtons(h)["Block only"] as string, OWNER, {
      chatId: OWNER,
      messageId: h.edits.at(-1)?.messageId as number,
    });
    expect(h.envoy.calls.map((call) => call.action.actions)).toEqual([["block"]]);
  });

  it("↩️ Unblock on the notice unblocks, and the sender is never blocked by itself again", async () => {
    const h = setup(section("auto"));
    h.envoy.standing = LOGGED_IN;
    await arrive(h);
    await h.labels.settled();
    const flagMessage = h.edits.at(-1)?.messageId as number;
    h.envoy.outcomes.push({
      status: "done",
      summary: "unblock done",
      results: [{ action: "unblock", outcome: "done", method: "contacts.unblock" }],
      actionId: 12,
    });
    const answer = await h.press(lastButtons(h)["↩️ Unblock"] as string);
    expect(answer?.toast).toBe("Unblocking through your login…");
    expect(answer?.edit?.text).toContain("⏳ Unblocking through your login…");
    expect(h.envoy.calls.map((call) => call.action)).toEqual([
      { chatId: STRANGER, messageIds: [3], actions: ["unblock"] },
    ]);
    await settle();
    expect(h.edits.at(-1)).toMatchObject({ chatId: OWNER, messageId: flagMessage });
    expect(h.edits.at(-1)?.text).toContain("↩️ Unblocked: Stranger.");
    expect(Object.keys(lastButtons(h))).not.toContain("↩️ Unblock");
    // Their next spam: asked about, never blocked unasked.
    await arrive(h, [9]);
    expect(h.envoy.auto).toHaveLength(1);
    expect(h.sent).toHaveLength(2);
    expect(h.sent.at(-1)?.text).toContain(
      "Not reported or blocked automatically: you unblocked them before.",
    );
    expect(Object.keys(sentButtons(h))).toContain("⛔ Report and block");
  });

  it("✅ Not spam on the notice labels them clean and unblocks", async () => {
    const h = setup(section("auto"));
    h.envoy.standing = LOGGED_IN;
    await arrive(h);
    await h.labels.settled();
    h.envoy.outcomes.push({
      status: "done",
      summary: "unblock done",
      results: [{ action: "unblock", outcome: "done", method: "contacts.unblock" }],
    });
    const answer = await h.press(lastButtons(h)["✅ Not spam"] as string);
    expect(answer?.toast).toBe("Labelled not spam; unblocking…");
    expect(h.classifier.labelOf(STRANGER, 3)).toMatchObject({ source: "owner", label: "ham" });
    expect(h.envoy.calls.map((call) => call.action.actions)).toEqual([["unblock"]]);
    await settle();
    expect(h.edits.at(-1)?.text).toContain("✅ Not spam: Stranger");
    expect(h.edits.at(-1)?.text).toContain("↩️ Unblocked: Stranger.");
    // Labelled not spam: never flagged as sure spam again.
    await arrive(h, [10]);
    expect(h.sent).toHaveLength(1);
  });

  it("auto falls back to a confirm flag that says why when the envoy is missing or logged out", async () => {
    const none = setup(section("auto"));
    await arrive(none);
    expect(none.envoy.auto).toEqual([]);
    expect(none.sent[0]?.text).toContain(
      "Not reported or blocked automatically: your login can't do it now (below).",
    );
    expect(none.sent[0]?.text).toContain(
      "Block and report needs your own Telegram login through the envoy: /envoy.",
    );

    const revoked = setup(section("auto"));
    revoked.envoy.standing = { account: "personal", linked: true, state: "revoked" };
    await arrive(revoked);
    expect(revoked.envoy.auto).toEqual([]);
    expect(revoked.sent[0]?.text).toContain("your account's login was revoked");

    // The switchboard refusing for the login: the button goes, and the flag says why.
    const refused = setup(section("auto"));
    refused.envoy.standing = LOGGED_IN;
    refused.envoy.autoOutcomes.push({
      status: "refused",
      summary: "your account isn't logged in through the envoy: /envoy to log in",
      login: "logged-out",
    });
    await arrive(refused);
    await refused.labels.settled();
    expect(refused.edits.at(-1)?.text).toContain("⚠️ Block and report was not done");
    expect(Object.keys(lastButtons(refused))).not.toContain("⛔ Report and block");
    expect(Object.keys(lastButtons(refused))).toContain("✅ Not spam");
  });

  it("never acts on someone with access, the owner, a sender labelled not spam, or one the owner talks with", async () => {
    const withAccess = setup(section("auto"));
    withAccess.envoy.standing = LOGGED_IN;
    withAccess.access.add(STRANGER);
    await arrive(withAccess);
    expect(withAccess.sent).toEqual([]);
    expect(withAccess.envoy.auto).toEqual([]);

    const owner = setup(section("confirm"));
    owner.envoy.standing = LOGGED_IN;
    await arrive(owner, [3], "spam", 0.95, OWNER);
    expect(owner.sent).toEqual([]);

    const ham = setup(section("auto"));
    ham.envoy.standing = LOGGED_IN;
    ham.classifier.label({
      chat: STRANGER,
      message: 1,
      sender: STRANGER,
      source: "owner",
      label: "ham",
      features: ["x"],
      at: 0,
    });
    await arrive(ham);
    expect(ham.sent).toEqual([]);
    expect(ham.envoy.auto).toEqual([]);

    // Someone the owner wrote to: asked, never blocked unasked.
    const talked = setup(section("auto"));
    talked.envoy.standing = LOGGED_IN;
    talked.secretaryRecord.push({
      cursor: { chatId: STRANGER, at: 1, seq: 1 },
      chatId: STRANGER,
      messageId: 1,
      at: 1,
      outgoing: true,
      from: { id: OWNER },
      kind: "text",
      text: "hello",
    });
    await arrive(talked);
    expect(talked.envoy.auto).toEqual([]);
    expect(talked.sent[0]?.text).toContain(
      "Not reported or blocked automatically: you have written in this chat.",
    );
    expect(Object.keys(sentButtons(talked))).toContain("⛔ Report and block");

    // The model unsure or not confident: today's flag, not a sure one.
    const unsure = setup(section("auto"));
    unsure.envoy.standing = LOGGED_IN;
    await arrive(unsure, [3], "spam", 0.3);
    expect(unsure.envoy.auto).toEqual([]);
    expect(unsure.sent[0]?.text).toContain("🛡 Spam?");
  });

  describe("a secretary session's report and block (docs/design/spam-filter.md#secretary-sessions)", () => {
    const caller: Caller = {
      identity: "sess-1",
      name: "morgana",
      roles: ["secretary"],
      secretary: true,
      maySendTo: () => true,
    };
    const theirs = (h: ReturnType<typeof setup>, messageId: number) =>
      h.secretaryRecord.push({
        cursor: { chatId: STRANGER, at: messageId, seq: messageId },
        chatId: STRANGER,
        chatName: "Stranger",
        messageId,
        at: messageId,
        outgoing: false,
        from: { id: STRANGER, name: "Stranger" },
        kind: "text",
        text: "cheap crypto, click here",
      });

    it("reports and blocks on the call, no flag needed, and labels the messages named", async () => {
      const h = setup(section("off"));
      theirs(h, 11);
      theirs(h, 12);
      const result = await h.labels.sessionBlock({ chat_id: STRANGER, message_ids: [11] }, caller);
      expect(h.envoy.session).toEqual([
        {
          caller,
          action: { chatId: STRANGER, actions: ["report-spam", "block"], messageIds: [11] },
        },
      ]);
      expect(result.error).toBeUndefined();
      expect(result.text).toContain("Reported to Telegram as spam (messages.reportSpam).");
      expect(result.text).toContain("Blocked.");
      expect(result.text).toContain("Labelled 1 message(s) spam");
      expect(result.data).toMatchObject({ status: "done", reported: true, blocked: true });
      expect(h.classifier.labelOf(STRANGER, 11)).toMatchObject({ source: "owner", label: "spam" });
      expect(h.classifier.labelOf(STRANGER, 12)).toBeUndefined();
      expect(h.marks.at(-1)).toMatchObject({
        target: { chatId: STRANGER, messageId: 11, secretary: true },
        mark: { label: "spam" },
      });
      expect(h.storage.get(`spam-blocked:${STRANGER}`)).toBe("session:sess-1");
      expect(h.infos).toContain("knowledge.spam.session_block");
      expect(h.sent).toEqual([]);
    });

    it("does only what is asked: a report alone, or a block alone", async () => {
      const h = setup(section("off"));
      const reported = await h.labels.sessionBlock({ chat_id: STRANGER, block: false }, caller);
      expect(h.envoy.session.at(-1)?.action.actions).toEqual(["report-spam"]);
      expect(reported.text).toContain("Reported to Telegram as spam");
      expect(reported.text).not.toContain("Blocked");
      expect(h.storage.get(`spam-blocked:${STRANGER}`)).toBeUndefined();
      await h.labels.sessionBlock({ chat_id: STRANGER, report: false }, caller);
      expect(h.envoy.session.at(-1)?.action.actions).toEqual(["block"]);
      const none = await h.labels.sessionBlock(
        { chat_id: STRANGER, report: false, block: false },
        caller,
      );
      expect(none.error).toBe(true);
      expect(h.envoy.session).toHaveLength(2);
    });

    it("says why nothing was done when the owner's login can't act", async () => {
      const h = setup(section("off"));
      h.envoy.sessionOutcomes.push({
        status: "refused",
        summary: "your account's login was revoked: /envoy to log in again",
        login: "revoked",
      });
      const result = await h.labels.sessionBlock({ chat_id: STRANGER }, caller);
      expect(result.error).toBe(true);
      expect(result.text).toContain(
        "Nothing was done (refused): your account's login was revoked: /envoy to log in again.",
      );
      expect(result.data).toMatchObject({ status: "refused", login: "revoked" });
      expect(h.storage.get(`spam-blocked:${STRANGER}`)).toBeUndefined();
    });

    it("says when the sender was already blocked", async () => {
      const h = setup(section("off"));
      await h.labels.sessionBlock({ chat_id: STRANGER }, caller);
      const again = await h.labels.sessionBlock({ chat_id: STRANGER }, caller);
      expect(again.text).toContain("They were already blocked through the bot");
      expect(again.data).toMatchObject({ already_blocked: true });
    });

    it("settles the sender's flag as the owner's press would: labelled, ⛔ gone, Unblock offered", async () => {
      const h = setup(section("confirm"));
      h.envoy.standing = LOGGED_IN;
      await arrive(h, [3, 4]);
      expect(Object.keys(sentButtons(h))).toContain("⛔ Report and block");
      const result = await h.labels.sessionBlock({ chat_id: STRANGER }, caller);
      expect(result.text).toContain("The sender's flag says so now.");
      expect(h.classifier.labelOf(STRANGER, 3)).toMatchObject({ source: "owner", label: "spam" });
      expect(h.classifier.labelOf(STRANGER, 4)).toMatchObject({ source: "owner", label: "spam" });
      expect(h.edits.at(-1)?.text).toContain(
        "⛔ Reported as spam and blocked by session morgana: Stranger.",
      );
      expect(Object.keys(lastButtons(h))).toEqual([
        "✅ Not spam",
        "🗑 Delete messages",
        "↩️ Unblock",
      ]);
      expect(h.storage.get(`spam-blocked:${STRANGER}`)).toBeDefined();
      // Blocked: later spam of theirs raises nothing more, as after a press.
      await arrive(h, [6]);
      expect(h.sent).toHaveLength(1);
      expect(h.envoy.calls).toEqual([]);
    });
  });

  describe("senders marked spam earlier", () => {
    const record = (
      h: ReturnType<typeof setup>,
      chatId: number,
      messageId: number,
      screen: StoredSecretaryMessage["screen"],
    ) =>
      h.secretaryRecord.push({
        cursor: { chatId, at: messageId, seq: messageId },
        chatId,
        chatName: `Sender ${chatId}`,
        messageId,
        at: messageId,
        outgoing: false,
        from: { id: chatId, name: `Sender ${chatId}` },
        kind: "text",
        text: "buy followers cheap",
        ...(screen !== undefined && { screen }),
      });

    it("lists them on the owner's word, one sure flag each, never acting by itself", async () => {
      const h = setup(section("auto"));
      h.envoy.standing = LOGGED_IN;
      record(h, 601, 1, { verdict: "spam", score: 0.95, model: "spam" });
      record(h, 601, 2, { verdict: "spam", score: 0.96, model: "spam" });
      record(h, 602, 3, { verdict: "unsure", score: 0.5, model: "spam", label: "spam" });
      record(h, 603, 4, { verdict: "spam", score: 0.95, model: "spam", label: "ham" });
      record(h, 604, 5, { verdict: "spam", score: 0.95, model: "ham" });
      record(h, 605, 6, { verdict: "spam", score: 0.95, model: "spam" });
      h.access.add(605);
      expect(h.labels.pastCount()).toBe(2);

      const said = await h.labels.flagPast();
      expect(said).toContain("Sent 2 flag(s)");
      expect(h.envoy.auto).toEqual([]);
      expect(h.sent.map((each) => each.chatId)).toEqual([OWNER, OWNER]);
      const index = h.sent.findIndex((each) => each.text.includes("Sender 601"));
      const first = h.sent[index];
      expect(first?.text).toContain("🛡 Spam, not blocked yet:");
      expect(first?.text).toContain("2 messages marked spam earlier");
      expect(first?.options).toMatchObject({ silent: true });
      const buttons = buttonsOf((first?.options as { buttons?: Buttons } | undefined)?.buttons);
      expect(Object.keys(buttons)).toEqual([
        "⛔ Report and block",
        "Block only",
        "✅ Not spam",
        "🗑 Delete messages",
      ]);
      // Listed once: a flag offering ⛔ covers them.
      expect(await h.labels.flagPast()).toContain("No sender in your secretary chats");

      await h.press(buttons["⛔ Report and block"] as string, OWNER, {
        chatId: OWNER,
        messageId: 501 + index,
      });
      expect(h.envoy.calls.map((call) => call.action)).toEqual([
        { chatId: 601, messageIds: [1, 2], actions: ["report-spam", "block"] },
      ]);
    });

    it("is offered when sure-spam is turned on, behind the owner's press", async () => {
      const h = setup(section("confirm"));
      h.envoy.standing = LOGGED_IN;
      record(h, 601, 1, { verdict: "spam", score: 0.95, model: "spam" });
      await h.labels.sureSpamTurnedOn();
      expect(h.sent).toHaveLength(1);
      expect(h.sent[0]?.text).toContain(
        "1 sender(s) in your secretary chats were marked spam before",
      );
      const flagThem = sentButtons(h)["⛔ Flag them"] as string;
      expect(await h.press(flagThem, 4242)).toEqual({ toast: "Only the bot's owner can do this." });
      const answer = await h.press(flagThem, OWNER, { chatId: OWNER, messageId: 501 });
      expect(answer?.edit?.text).toContain("Sent 1 flag(s)");
      expect(h.sent).toHaveLength(2);
      expect(h.envoy.calls).toEqual([]);

      const nothing = setup(section("confirm"));
      await nothing.labels.sureSpamTurnedOn();
      expect(nothing.sent).toEqual([]);
    });

    it("says why nothing is sent without the owner's login", async () => {
      const h = setup(section("confirm"));
      record(h, 601, 1, { verdict: "spam", score: 0.95, model: "spam" });
      expect(await h.labels.flagPast()).toContain(
        "1 sender(s) marked spam earlier aren't blocked, but nothing was sent: Block and report needs your own Telegram login",
      );
      expect(h.sent).toEqual([]);
    });
  });
});
