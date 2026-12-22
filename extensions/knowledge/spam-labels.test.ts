import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type {
  ButtonPress,
  ChatMemberInfo,
  ExtensionButton,
  ExtensionStorage,
  HelperAnswer,
  HelperAsk,
  ObservedEvent,
  ScreenMark,
  ScreenTarget,
  StoredMessage,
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
  const edits: { chatId: number; messageId: number; text: string }[] = [];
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
  };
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
    send: async (chatId, text, options) => {
      sent.push({ chatId, text, options });
      return [++nextMessage];
    },
    edit: async (chatId, messageId, text) => {
      edits.push({ chatId, messageId, text });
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
    metrics,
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
      [{ ref: "m1", from: "a", text: "hi" }],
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
    expect(answer?.edit?.buttons).toEqual([[{ text: "✅ Not spam", data: expect.any(String) }]]);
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
