import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, type LabelInput, SpamClassifier, verdictOf } from "./classifier.js";
import { features, type MessageInput } from "./features.js";
import { FeatureHasher, packHashes, unpackHashes } from "./hash.js";
import { learningCurve, type Sample } from "./measure.js";
import { chi2Q, featureProbability, fisher } from "./score.js";
import { SqliteSpamStorage } from "./sqlite.js";
import { MemorySpamStorage, type SpamStorage } from "./storage.js";
import {
  CUSTOM_EMOJI_TOKEN,
  DEFAULT_TOKEN_OPTIONS,
  domainOf,
  fold,
  numberShape,
  tokenise,
} from "./tokens.js";

const KEY = new Uint8Array(32).fill(7);
const tokens = (text: string, entities?: Parameters<typeof tokenise>[1]) =>
  tokenise(text, entities).tokens;

describe("tokenisation", () => {
  it("folds case without the locale, NFKC and ё", () => {
    expect(fold("ЁЛКА Ёж")).toBe("елка еж");
    expect(fold("ＡＢＣ ﬁ")).toBe("abc fi");
    expect(fold("İSTANBUL")).toBe("i̇stanbul");
  });

  it("splits Russian, with prefixes for long words and joiners inside words", () => {
    expect(tokens("Оплата из-за кто-нибудь, ёлка!")).toEqual([
      "оплата",
      "~оплат",
      "из-за",
      "кто-нибудь",
      "~кто-н",
      "елка",
    ]);
  });

  it("splits English, apostrophes kept", () => {
    expect(tokens("Don't MISS this offer")).toEqual(["don't", "miss", "this", "offer"]);
  });

  it("turns prefixes off, and bigrams on", () => {
    const options = { ...DEFAULT_TOKEN_OPTIONS, prefixes: 0, bigrams: true };
    expect(tokenise("заработок в день", undefined, options).tokens).toEqual([
      "заработок",
      "в",
      "заработок в",
      "день",
      "в день",
    ]);
  });

  it("gives numbers their shape", () => {
    expect(numberShape("1,000.50")).toBe("<n6>");
    expect(tokens("от 500$ в день, код 1234 или 12:30")).toEqual([
      "от",
      "<n3>",
      "$",
      "в",
      "день",
      "код",
      "<n4>",
      "или",
      "<n2>",
      "<n2>",
    ]);
    expect(tokens("12345678901234567")).toEqual(["<n13+>"]);
  });

  it("turns links into their domain, from entities or from the text", () => {
    expect(domainOf("https://WWW.Example.com/path?x=1")).toBe("example.com");
    expect(domainOf("t.me/spamchan")).toBe("t.me");
    expect(domainOf("mailto:a@b.c")).toBeUndefined();
    expect(domainOf("not a link")).toBeUndefined();
    expect(tokens("see https://www.example.com/a/b now")).toEqual([
      "see",
      "now",
      "url:example.com",
    ]);
    const text = "go bit.ly/x here";
    expect(tokens(text, [{ type: "url", offset: 3, length: 8 }])).toEqual([
      "go",
      "here",
      "url:bit.ly",
    ]);
    expect(
      tokenise("click", [
        { type: "text_link", offset: 0, length: 5, url: "https://evil.example/x" },
      ]).domains,
    ).toEqual(["evil.example"]);
  });

  it("detects words mixing Latin and Cyrillic", () => {
    // "РауРаl": Cyrillic Р, а, у, Р, а and a Latin l.
    expect(tokenise("Ваш РауРаl заблокирован", undefined).mixedScript).toBe(true);
    expect(tokenise("PayPal и Сбербанк", undefined).mixedScript).toBe(false);
  });

  it("keeps emoji as tokens, skin tones and variation selectors folded", () => {
    expect(tokens("🔥🔥 👍🏻 ❤️ ❤")).toEqual(["🔥", "🔥", "👍", "❤", "❤"]);
  });

  it("gives all custom emoji one token", () => {
    const text = "hi 😀😀";
    const result = tokenise(text, [
      { type: "custom_emoji", offset: 3, length: 2 },
      { type: "custom_emoji", offset: 5, length: 2 },
    ]);
    expect(result.tokens).toEqual(["hi", CUSTOM_EMOJI_TOKEN, CUSTOM_EMOJI_TOKEN]);
    expect(result.customEmoji).toBe(2);
    expect(result.customEmojiShare).toBeCloseTo(4 / 7);
  });

  it("splits scripts without spaces", () => {
    expect(tokens("中文测试文本")).toEqual(["中文", "测试", "文本"]);
  });

  it("caps the tokens", () => {
    const text = Array.from({ length: 2500 }, () => "a").join(" ");
    expect(tokens(text)).toHaveLength(2000);
  });
});

describe("features", () => {
  const spam: MessageInput = {
    context: "group",
    text: "ЗАРАБОТОК ОТ 500$ В ДЕНЬ! ПИШИТЕ https://t.me/earn",
    entities: [
      { type: "url", offset: 33, length: 18 },
      { type: "mention", offset: 0, length: 0 },
    ],
    forwarded: "channel",
    viaBot: true,
    kind: "photo",
    sender: { isBot: false, premium: true, hasUsername: false, name: "Crypto 💰 Bot" },
    senderChat: { channel: true },
    group: { joinedAgoMs: 30_000, countInChat: 1, replyToBot: true, addressed: true },
  };

  it("adds the signals as pseudo-tokens", () => {
    const list = features(spam);
    for (const expected of [
      "#in:group",
      "#link",
      "#links:1",
      "#link:t.me",
      "url:t.me",
      "#mention",
      "#caps",
      "#forwarded",
      "#forwarded:channel",
      "#via-bot",
      "#kind:photo",
      "#premium",
      "#no-username",
      "name:crypto",
      "name:💰",
      "name:bot",
      "#sender-chat",
      "#sender-chat:channel",
      "#joined:minute",
      "#first-in-chat",
      "#count-in-chat:1",
      "#reply-to-bot",
      "#addressed",
      "заработок",
      "<n3>",
    ]) {
      expect(list).toContain(expected);
    }
    expect(list).not.toContain("#sender-bot");
  });

  it("is sorted, each feature once, and the same every time", () => {
    const list = features({ context: "private", text: "a a a b" });
    expect(list).toEqual([...new Set(list)].sort());
    expect(features(spam)).toEqual(features(spam));
  });

  it("leaves out signals it can't tell", () => {
    expect(features({ context: "group", text: "hello there friend" })).toEqual(
      ["#in:group", "#short", "friend", "hello", "there", "~frien"].sort(),
    );
  });

  it("buckets lengths, counts and join times", () => {
    expect(features({ context: "group", text: "hi" })).toContain("#short");
    const long = Array.from({ length: 90 }, (_, i) => `w${i}`).join(" ");
    expect(features({ context: "group", text: long })).toContain("#long");
    const at = (joinedAgoMs: number, countInChat: number) =>
      features({ context: "group", group: { joinedAgoMs, countInChat } });
    expect(at(59 * 60_000, 3)).toEqual(
      expect.arrayContaining(["#joined:hour", "#count-in-chat:2-5"]),
    );
    expect(at(3 * 86_400_000, 10)).toEqual(
      expect.arrayContaining(["#joined:week", "#count-in-chat:6-20"]),
    );
    expect(at(30 * 86_400_000, 100)).toEqual(
      expect.arrayContaining(["#joined:older", "#count-in-chat:more"]),
    );
  });

  it("has the secretary chats' signals", () => {
    const list = features({
      context: "secretary",
      secretary: {
        firstContact: true,
        ownerNeverWrote: true,
        contact: false,
        registeredRecently: true,
      },
    });
    expect(list).toEqual(
      expect.arrayContaining([
        "#in:secretary",
        "#first-contact",
        "#owner-never-wrote",
        "#contact:no",
        "#registered:recent",
      ]),
    );
  });

  it("buckets custom emoji by their share of the text", () => {
    const list = features({
      context: "group",
      text: "😀😀😀",
      entities: [
        { type: "custom_emoji", offset: 0, length: 2 },
        { type: "custom_emoji", offset: 2, length: 2 },
      ],
    });
    expect(list).toContain("#custom-emoji:75");
  });
});

describe("hashing", () => {
  it("is keyed, 64 bits, and the same for the same key", () => {
    const a = new FeatureHasher(KEY);
    const b = new FeatureHasher(new Uint8Array(32).fill(8));
    expect(a.hash("оплата")).toMatch(/^[0-9a-f]{16}$/);
    expect(a.hash("оплата")).toBe(new FeatureHasher(KEY).hash("оплата"));
    expect(a.hash("оплата")).not.toBe(b.hash("оплата"));
    expect(() => new FeatureHasher(new Uint8Array(4))).toThrow();
  });

  it("packs and unpacks", () => {
    const hashes = new FeatureHasher(KEY).hashAll(["a", "b", "c", "a"]);
    expect(hashes).toHaveLength(3);
    expect(unpackHashes(packHashes(hashes))).toEqual(hashes);
  });
});

describe("scoring", () => {
  it("smooths a feature's probability towards 0.5", () => {
    const totals = { spam: 10, ham: 10 };
    expect(featureProbability({ spam: 0, ham: 0 }, totals)).toBe(0.5);
    const once = featureProbability({ spam: 1, ham: 0 }, totals);
    const often = featureProbability({ spam: 9, ham: 0 }, totals);
    expect(once).toBeGreaterThan(0.5);
    expect(often).toBeGreaterThan(once);
    expect(often).toBeLessThan(1);
    expect(featureProbability({ spam: 0, ham: 5 }, totals)).toBeLessThan(0.1);
    // Normalised by class size: as common in 10 spam as in 100 ham is neutral.
    expect(featureProbability({ spam: 5, ham: 50 }, { spam: 10, ham: 100 })).toBeCloseTo(0.5);
  });

  it("has a chi-squared survival function", () => {
    expect(chi2Q(0, 2)).toBe(1);
    expect(chi2Q(2, 2)).toBeCloseTo(Math.exp(-1));
    expect(chi2Q(1000, 4)).toBeCloseTo(0);
  });

  it("combines by Fisher's method", () => {
    expect(fisher([])).toBe(0.5);
    expect(fisher([0.99, 0.98, 0.97])).toBeGreaterThan(0.95);
    expect(fisher([0.01, 0.02, 0.03])).toBeLessThan(0.05);
    expect(fisher([0.99, 0.01])).toBeCloseTo(0.5);
  });

  it("reads verdicts against the thresholds", () => {
    expect(verdictOf(0.95, true, DEFAULT_POLICY)).toBe("spam");
    expect(verdictOf(0.9, true, DEFAULT_POLICY)).toBe("spam");
    expect(verdictOf(0.5, true, DEFAULT_POLICY)).toBe("unsure");
    expect(verdictOf(0.2, true, DEFAULT_POLICY)).toBe("clean");
    expect(verdictOf(0.99, false, DEFAULT_POLICY)).toBe("untrained");
  });
});

const SPAM_TEXTS = [
  "Заработок от 500$ в день, пишите в ЛС https://t.me/earn",
  "Быстрый заработок без вложений, подробности в ЛС",
  "Earn 500$ a day from home, DM me https://bit.ly/x",
  "Крипта, инвестиции, доход 300% пишите t.me/crypto",
  "Free crypto giveaway, click https://scam.example now",
];
const HAM_TEXTS = [
  "Кто заберёт детей из школы сегодня?",
  "Я буду дома к семи, купить хлеба?",
  "The meeting moved to Thursday afternoon",
  "Спасибо, всё получили, завтра созвонимся",
  "Can you send me the photos from the weekend?",
];

function input(text: string): MessageInput {
  return { context: "group", text };
}

/** Message ids for `train`, unique across calls. */
let trained = 0;

/** Trains `classifier` on the sample texts, each its own sender, `times` rounds. */
function train(classifier: SpamClassifier, times: number, source: LabelInput["source"] = "owner") {
  for (let round = 0; round < times; round++) {
    for (const [label, texts] of [
      ["spam", SPAM_TEXTS],
      ["ham", HAM_TEXTS],
    ] as const) {
      for (const text of texts) {
        trained++;
        classifier.label({
          chat: 1,
          message: trained,
          sender: trained,
          source,
          label,
          features: features(input(text)),
          at: trained,
        });
      }
    }
  }
}

const POLICY = { ...DEFAULT_POLICY, minLabels: 10 };

describe.each([
  ["in memory", () => new MemorySpamStorage(KEY) as SpamStorage],
  ["in SQLite", () => new SqliteSpamStorage(new DatabaseSync(":memory:")) as SpamStorage],
])("the classifier %s", (_name, storage) => {
  it("is untrained until it holds min-labels of each class", () => {
    const classifier = new SpamClassifier(storage());
    expect(classifier.screen(features(input(SPAM_TEXTS[0] as string)), POLICY).verdict).toBe(
      "untrained",
    );
    train(classifier, 1);
    expect(classifier.trained(POLICY)).toBe(false);
    train(classifier, 1);
    expect(classifier.trained(POLICY)).toBe(true);
  });

  it("tells spam from ham once trained", () => {
    const classifier = new SpamClassifier(storage());
    train(classifier, 3);
    const spam = classifier.screen(
      features(input("Заработок в день, пишите в ЛС t.me/money")),
      POLICY,
    );
    const ham = classifier.screen(features(input("Кто заберёт детей сегодня из школы?")), POLICY);
    expect(spam.verdict).toBe("spam");
    expect(spam.score).toBeGreaterThan(0.9);
    expect(ham.verdict).toBe("clean");
    expect(ham.score).toBeLessThan(0.2);
    expect(spam.clues.length).toBeGreaterThan(0);
    expect(spam.clues.length).toBeLessThanOrEqual(5);
    expect(classifier.screen([], POLICY).verdict).toBe("unsure");
  });

  it("is deterministic: the same labels and key give the same scores", () => {
    const a = new SpamClassifier(new MemorySpamStorage(KEY));
    const b = new SpamClassifier(new MemorySpamStorage(KEY));
    train(a, 2);
    train(b, 2);
    const text = features(input("Earn money fast, пишите в ЛС"));
    expect(a.screen(text, POLICY)).toEqual(b.screen(text, POLICY));
    expect(a.screen([...text].reverse(), POLICY)).toEqual(a.screen(text, POLICY));
  });

  it("weighs labels by source", () => {
    const classifier = new SpamClassifier(storage());
    train(classifier, 1, "model");
    expect(classifier.stats().totals).toEqual({ spam: 2.5, ham: 2.5 });
    expect(classifier.stats().labels.model).toEqual({ spam: 5, ham: 5 });
    classifier.label({
      chat: 2,
      message: 1,
      sender: 9,
      source: "admin",
      label: "spam",
      features: ["x"],
      at: 0,
    });
    expect(classifier.stats().totals.spam).toBe(3.25);
    expect(() =>
      classifier.label({
        chat: 2,
        message: 2,
        sender: 9,
        source: "owner",
        label: "spam",
        features: ["x"],
        weight: 0,
        at: 0,
      }),
    ).toThrow(RangeError);
  });

  it("lets a heavier label replace a lighter one, never the other way", () => {
    const classifier = new SpamClassifier(storage());
    const base = { chat: 1, message: 1, sender: 5, features: ["a", "b"], at: 0 } as const;
    expect(classifier.label({ ...base, source: "model", label: "spam" }).outcome).toBe("added");
    const admin = classifier.label({ ...base, source: "admin", label: "ham", by: 77 });
    expect(admin).toMatchObject({
      outcome: "replaced",
      previous: { source: "model", label: "spam" },
    });
    expect(classifier.stats().totals).toEqual({ spam: 0, ham: 0.75 });
    expect(classifier.labelOf(1, 1)).toMatchObject({ source: "admin", label: "ham", by: 77 });
    const owner = classifier.label({ ...base, source: "owner", label: "spam", by: 1 });
    expect(owner.outcome).toBe("replaced");
    expect(classifier.stats().totals).toEqual({ spam: 1, ham: 0 });
    expect(classifier.label({ ...base, source: "model", label: "ham" })).toMatchObject({
      outcome: "kept",
      previous: { source: "owner", label: "spam" },
    });
    expect(classifier.label({ ...base, source: "admin", label: "ham" }).outcome).toBe("kept");
    expect(classifier.stats().totals).toEqual({ spam: 1, ham: 0 });
  });

  it("moves counts when a message is relabelled", () => {
    const classifier = new SpamClassifier(storage());
    const base = { chat: 1, message: 1, sender: 5, source: "owner", at: 0 } as const;
    const feature = ["оплата"];
    classifier.label({ ...base, label: "spam", features: feature });
    classifier.label({
      chat: 1,
      message: 2,
      sender: 6,
      source: "owner",
      label: "ham",
      features: ["x"],
      at: 0,
    });
    const before = classifier.screen(feature, { ...POLICY, minLabels: 0 }).score;
    classifier.label({ ...base, label: "ham", features: feature });
    expect(classifier.stats().totals).toEqual({ spam: 0, ham: 2 });
    const after = classifier.screen(feature, { ...POLICY, minLabels: 0 }).score;
    expect(before).toBeGreaterThan(0.5);
    expect(after).toBeLessThanOrEqual(0.5);
  });

  it("takes out the stored features, not the new ones, on a relabel", () => {
    const classifier = new SpamClassifier(storage());
    const base = { chat: 1, message: 1, sender: 5, source: "owner", at: 0 } as const;
    classifier.label({ ...base, label: "spam", features: ["old"] });
    classifier.label({ ...base, label: "spam", features: ["new"] });
    expect(classifier.stats().features).toBe(1);
    classifier.unlabel(1, 1);
    expect(classifier.stats()).toMatchObject({ totals: { spam: 0, ham: 0 }, features: 0 });
    expect(classifier.unlabel(1, 1)).toBe(false);
  });

  it("withdraws the model's disagreeing labels of a sender when the owner overrides", () => {
    const classifier = new SpamClassifier(storage());
    for (let message = 1; message <= 4; message++) {
      classifier.label({
        chat: 1,
        message,
        sender: 5,
        source: "model",
        label: message === 4 ? "ham" : "spam",
        features: [`f${message}`],
        at: 0,
      });
    }
    // Another chat's and another sender's labels stay.
    classifier.label({
      chat: 2,
      message: 1,
      sender: 5,
      source: "model",
      label: "spam",
      features: ["g"],
      at: 0,
    });
    classifier.label({
      chat: 1,
      message: 9,
      sender: 6,
      source: "model",
      label: "spam",
      features: ["h"],
      at: 0,
    });
    const outcome = classifier.label({
      chat: 1,
      message: 1,
      sender: 5,
      source: "owner",
      label: "ham",
      features: ["f1"],
      at: 0,
    });
    expect(outcome.withdrawn).toEqual([
      { chat: 1, message: 2 },
      { chat: 1, message: 3 },
    ]);
    expect(classifier.labelOf(1, 2)).toBeUndefined();
    expect(classifier.labelOf(1, 4)?.label).toBe("ham");
    expect(classifier.labelOf(2, 1)).toBeDefined();
    expect(classifier.labelOf(1, 9)).toBeDefined();
    // f1 owner ham (1), f4 model ham (0.5); g and h model spam.
    expect(classifier.stats().totals).toEqual({ spam: 1, ham: 1.5 });
    expect(classifier.withdrawModelLabels(1, 5)).toEqual([{ chat: 1, message: 4 }]);
    expect(classifier.stats().totals).toEqual({ spam: 1, ham: 1 });
  });

  it("bounds the labels one sender's messages hold, but not the owner's", () => {
    const classifier = new SpamClassifier(storage(), { senderBound: 3 });
    const label = (message: number, source: LabelInput["source"], chat = 1) =>
      classifier.label({ chat, message, sender: 5, source, label: "spam", features: ["x"], at: 0 })
        .outcome;
    expect([label(1, "model"), label(2, "admin"), label(3, "model")]).toEqual([
      "added",
      "added",
      "added",
    ]);
    expect(label(4, "model")).toBe("bounded");
    expect(label(4, "admin")).toBe("bounded");
    // A relabel of a message already counted is no new label.
    expect(label(3, "admin")).toBe("replaced");
    // Per chat.
    expect(label(1, "model", 2)).toBe("added");
    expect(label(4, "owner")).toBe("added");
    expect(classifier.stats().totals.spam).toBe(0.5 + 0.75 + 0.75 + 0.5 + 1);
  });

  it("forgets a chat, a sender, everything", () => {
    const classifier = new SpamClassifier(storage());
    const add = (chat: number, message: number, sender: number) =>
      classifier.label({
        chat,
        message,
        sender,
        source: "owner",
        label: "spam",
        features: [`c${chat}`],
        at: 0,
      });
    add(1, 1, 5);
    add(1, 2, 6);
    add(2, 1, 5);
    add(3, 1, 5);
    expect(classifier.forgetChat(1)).toBe(2);
    expect(classifier.stats().totals.spam).toBe(2);
    expect(classifier.forgetSender(5, 2)).toBe(1);
    expect(classifier.labelOf(3, 1)).toBeDefined();
    expect(classifier.forgetSender(5)).toBe(1);
    expect(classifier.stats()).toMatchObject({ totals: { spam: 0, ham: 0 }, features: 0 });
    add(4, 1, 7);
    classifier.reset();
    expect(classifier.stats()).toMatchObject({ totals: { spam: 0, ham: 0 }, features: 0 });
    expect(classifier.labelOf(4, 1)).toBeUndefined();
  });

  it("keeps no text: only hashes reach the storage", () => {
    const store = storage();
    const classifier = new SpamClassifier(store);
    classifier.label({
      chat: 1,
      message: 1,
      sender: 5,
      source: "owner",
      label: "spam",
      features: features(input("секретное слово")),
      at: 0,
    });
    for (const [feature] of store.counts()) {
      expect(feature).toMatch(/^[0-9a-f]{16}$/);
    }
    for (const hash of store.label(1, 1)?.features ?? []) {
      expect(hash).toMatch(/^[0-9a-f]{16}$/);
    }
  });
});

describe("the SQLite storage", () => {
  it("keeps counts, labels and the key across opens", () => {
    const db = new DatabaseSync(":memory:");
    const first = new SpamClassifier(new SqliteSpamStorage(db));
    train(first, 2);
    first.label({
      chat: 1,
      message: 999,
      sender: 1,
      source: "admin",
      label: "ham",
      features: ["x"],
      by: 42,
      at: 5,
    });
    const text = features(input("Заработок в день, пишите в ЛС"));
    const score = first.screen(text, POLICY);
    const second = new SpamClassifier(new SqliteSpamStorage(db));
    expect(second.screen(text, POLICY)).toEqual(score);
    expect(second.stats()).toEqual(first.stats());
    expect(second.labelOf(1, 999)).toMatchObject({ by: 42, at: 5, weight: 0.75 });
  });

  it("leaves the registry's user_version alone and refuses a newer schema", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA user_version = 3");
    new SqliteSpamStorage(db);
    expect((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(
      3,
    );
    db.prepare("UPDATE spam_meta SET value = 99 WHERE name = 'schema'").run();
    expect(() => new SqliteSpamStorage(db)).toThrow(/newer version/);
  });

  it("rolls back a failed transaction", () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSpamStorage(db);
    expect(() =>
      store.transaction(() => {
        store.adjust({ features: new Map([["00000000000000aa", { spam: 1, ham: 0 }]]) });
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect([...store.counts()]).toEqual([]);
  });
});

describe("the learning curve", () => {
  it("measures verdicts on a held-out part as the training grows", () => {
    const sample: Sample[] = [];
    for (let i = 0; i < 60; i++) {
      sample.push({ input: input(`${SPAM_TEXTS[i % SPAM_TEXTS.length]} ${i}`), label: "spam" });
      sample.push({ input: input(`${HAM_TEXTS[i % HAM_TEXTS.length]} ${i}`), label: "ham" });
    }
    const points = learningCurve(sample, { sizes: [10, 40, 80, 1000] });
    expect(points.map((point) => point.size)).toEqual([10, 40, 80]);
    const last = points.at(-1);
    expect(last?.accuracy).toBe(1);
    expect(last?.hamAsSpam).toBe(0);
    const tested = (point: (typeof points)[number]) =>
      point.spamAsSpam +
      point.spamAsUnsure +
      point.spamAsClean +
      point.hamAsSpam +
      point.hamAsUnsure +
      point.hamAsClean;
    expect(points.every((point) => tested(point) === 30)).toBe(true);
    expect(learningCurve(sample, { sizes: [40] })).toEqual(learningCurve(sample, { sizes: [40] }));
  });
});
