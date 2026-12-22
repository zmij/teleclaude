import { describe, expect, it } from "vitest";
import type { ObservedEvent, ScreenInput } from "../../src/extension-sdk/index.js";
import { parseKnowledgeSection, type RoutingSpamConfig } from "./config.js";
import { messageInput, Screener, type ScreenMetrics, senderOf } from "./screening.js";
import { SpamClassifier } from "./spam/classifier.js";
import { features } from "./spam/features.js";
import { MemorySpamStorage } from "./spam/storage.js";

const OWNER = 100;
const CHAT = -1001;
const OTHER_CHAT = -2002;

type BotMessage = Extract<ObservedEvent, { type: "message" }>;

const config = parseKnowledgeSection(
  {
    projects: {
      default: { spam: { "min-labels": 2 } },
      quiet: { chats: [OTHER_CHAT] },
      private: { chats: [-3003], collect: ["secretary"], spam: true },
    },
  },
  { where: "x" },
);

function message(text: string, extra: Partial<BotMessage> = {}): BotMessage {
  return {
    type: "message",
    chatId: CHAT,
    chatType: "supergroup",
    messageId: 1,
    at: 0,
    from: { id: 7, name: "Ann" },
    text,
    via: "addressed",
    ...extra,
  };
}

const input = (msg: BotMessage, extra: Partial<ScreenInput> = {}): ScreenInput => ({
  kind: "message",
  message: msg,
  access: false,
  stranger: false,
  ...extra,
});

function counter() {
  const calls: unknown[][] = [];
  return { calls, add: (...args: unknown[]) => calls.push(args) };
}
function histogram() {
  const calls: unknown[][] = [];
  return { calls, record: (...args: unknown[]) => calls.push(args) };
}

function setup(routing?: RoutingSpamConfig, options: { secretaryScreens?: boolean } = {}) {
  const classifier = new SpamClassifier(new MemorySpamStorage(new Uint8Array(32).fill(3)));
  const metrics = {
    screened: counter(),
    score: histogram(),
    duration: histogram(),
    skipped: counter(),
    held: counter(),
    flags: counter(),
  };
  const infos: string[] = [];
  const screener = new Screener({
    ownerId: OWNER,
    projectOfChat: (chatId) =>
      [...config.projects.values()].find((p) => p.chats.includes(chatId)) ??
      config.projects.get("default"),
    secretaryProject: () =>
      options.secretaryScreens === false ? undefined : config.projects.get("private"),
    routing: () => routing,
    excluded: () => false,
    classifier: () => classifier,
    metrics: metrics as unknown as ScreenMetrics,
    span: (_name, _attributes, fn) => fn(),
    log: { debug: () => {}, info: (event) => infos.push(event), warn: () => {} },
    now: () => 1_000_000,
  });
  let id = 100;
  const label = (text: string, label: "spam" | "ham", source: "owner" | "model" = "model") =>
    classifier.label({
      chat: CHAT,
      message: ++id,
      sender: id,
      source,
      label,
      features: features(messageInput(input(message(text)), 0)),
      at: 0,
    });
  return { classifier, metrics, screener, infos, label };
}

describe("the knowledge screener", () => {
  it("covers the chats of projects with spam:, and the secretary chats when theirs has it", () => {
    const { screener } = setup();
    expect(screener.covers({ path: "bot", chatId: CHAT, chatType: "supergroup" })).toBe(true);
    expect(screener.covers({ path: "bot", chatId: OTHER_CHAT, chatType: "supergroup" })).toBe(
      false,
    );
    expect(screener.covers({ path: "secretary", chatId: 5 })).toBe(true);
  });

  it("gives no verdict until trained, then a verdict, and counts each screen", () => {
    const { screener, metrics, label } = setup();
    expect(screener.screen(input(message("win money now")))).toBeUndefined();
    expect(metrics.screened.calls.at(-1)?.[1]).toMatchObject({ verdict: "untrained" });
    for (let i = 0; i < 5; i += 1) {
      label("win money now click here", "spam");
      label("shall we meet on friday about the release", "ham");
    }
    const answer = screener.screen(input(message("win money now click here")));
    expect(answer?.verdict).toBe("spam");
    expect(answer?.hold).toBeUndefined();
    expect(metrics.duration.calls).toHaveLength(2);
  });

  it("never screens the owner, strangers, automatic forwards or what the project doesn't collect", () => {
    const { screener, metrics } = setup();
    expect(screener.screen(input(message("x", { from: { id: OWNER, name: "Me" } })))).toBe(
      undefined,
    );
    expect(screener.screen(input(message("x"), { stranger: true }))).toBeUndefined();
    expect(screener.screen(input(message("x", { automaticForward: true })))).toBeUndefined();
    expect(screener.screen(input(message("x", { via: "other" })))).toBeUndefined();
    expect(screener.screen(input(message("x", { chatId: OTHER_CHAT })))).toBeUndefined();
    expect(metrics.screened.calls).toEqual([]);
  });

  it("holds spam on its way to a model from people without access, once the owner labelled spam", () => {
    const { screener, metrics, infos, label } = setup();
    for (let i = 0; i < 5; i += 1) {
      label("win money now click here", "spam");
      label("shall we meet on friday about the release", "ham");
    }
    const spam = message("win money now click here");
    // No owner label of spam yet: holding hasn't started.
    expect(screener.holdingStarted()).toBe(false);
    expect(screener.screen(input(spam, { handOver: "addressed" }))?.hold).toBeUndefined();
    label("win money now click here", "spam", "owner");
    expect(screener.holdingStarted()).toBe(true);
    expect(screener.screen(input(spam, { handOver: "addressed" }))?.hold).toBe(true);
    expect(metrics.held.calls.at(-1)?.[1]).toMatchObject({ path: "addressed", outcome: "held" });
    expect(infos).toContain("knowledge.spam.held");
    // Nothing on its way to a model, or someone with access: marked, never held.
    expect(screener.screen(input(spam))?.hold).toBeUndefined();
    expect(screener.screen(input(spam, { handOver: "addressed", access: true }))?.hold).toBe(
      undefined,
    );
  });

  it("takes a post's chat as its sender, and its features from the chat", () => {
    const post = message("news", {
      from: { id: 136817688, name: "Channel", bot: true },
      senderChat: { id: -100555, type: "channel", title: "News", username: "news" },
    });
    expect(senderOf(post)).toBe(-100555);
    expect(senderOf(message("x"))).toBe(7);
    const features = messageInput(input(post, { standing: { countInChat: 3 } }), 0);
    expect(features).toMatchObject({
      context: "group",
      sender: { isBot: true, hasUsername: true, name: "News" },
      senderChat: { channel: true },
      group: { countInChat: 3, addressed: true },
    });
  });

  it("gives a secretary chat's message the signals it carries and the record's", () => {
    const business: ScreenInput = {
      kind: "message",
      message: {
        type: "business-message",
        chatId: 41,
        messageId: 5,
        at: 0,
        outgoing: false,
        from: { id: 41, name: "Stranger", premium: true },
        text: "earn here example.com",
        entities: [{ type: "url", offset: 10, length: 11 }],
        forwardOrigin: "channel",
        viaBot: true,
      },
      access: false,
      stranger: true,
      secretary: { firstContact: true, ownerNeverWrote: true },
    };
    const tokens = features(messageInput(business, 0));
    for (const token of [
      "#in:secretary",
      "#first-contact",
      "#owner-never-wrote",
      "#link",
      "#link:example.com",
      "#forwarded",
      "#forwarded:channel",
      "#via-bot",
      "#premium",
      "#no-username",
    ]) {
      expect(tokens).toContain(token);
    }
    // A known username, an earlier message the owner answered: none of those.
    const known = features(
      messageInput(
        {
          ...business,
          message: { ...business.message, chatUsername: "known" } as ScreenInput["message"],
          secretary: { firstContact: false, ownerNeverWrote: false },
        },
        0,
      ),
    );
    expect(known).not.toContain("#no-username");
    expect(known).not.toContain("#first-contact");
    expect(known).not.toContain("#owner-never-wrote");
  });

  it("says its status: trained or not, the labels, and whether holding started", () => {
    const { screener } = setup();
    expect(
      screener.statusLine([...config.projects.values()].filter((p) => p.name === "quiet")),
    ).toBeUndefined();
    expect(screener.statusLine(config.projects.values())).toMatch(
      /spam filter: default untrained .*holding not started/,
    );
  });
});

const ROUTING: RoutingSpamConfig = {
  spam: "hold",
  labelUnsure: "off",
  accessRequests: "as-usual",
  withAccess: "mark",
};
/** A chat no project screens (the quiet project's). */
const UNSCREENED = OTHER_CHAT;
const SPAM_TEXT = "win money now click here";
const HAM_TEXT = "shall we meet on friday about the release";

/** Trains past the strangers' screen's min-labels (50 of each, weighted). */
function train(label: ReturnType<typeof setup>["label"]) {
  for (let i = 0; i < 101; i += 1) {
    label(SPAM_TEXT, "spam");
    label(HAM_TEXT, "ham");
  }
}

describe("the strangers' screen (spam.routing)", () => {
  it("covers every chat once on, and none of the unscreened ones while off", () => {
    expect(
      setup().screener.covers({ path: "bot", chatId: UNSCREENED, chatType: "supergroup" }),
    ).toBe(false);
    const { screener } = setup(ROUTING, { secretaryScreens: false });
    expect(screener.covers({ path: "bot", chatId: UNSCREENED, chatType: "supergroup" })).toBe(true);
    expect(screener.covers({ path: "secretary", chatId: 9 })).toBe(true);
  });

  it("leaves strangers' messages alone while off", () => {
    const { screener, label } = setup();
    train(label);
    label(SPAM_TEXT, "spam", "owner");
    const spam = message(SPAM_TEXT, { chatId: UNSCREENED, via: "watch" });
    expect(screener.screen(input(spam, { stranger: true, handOver: "tags" }))).toBeUndefined();
  });

  it("holds a stranger's spam on every hand-over path once the owner labelled spam", () => {
    const { screener, metrics, label } = setup(ROUTING);
    train(label);
    const spam = message(SPAM_TEXT, { chatId: UNSCREENED, via: "watch" });
    // Holding starts with the owner's first spam label (decision 6): marked until then.
    const before = screener.screen(input(spam, { stranger: true, handOver: "tags" }));
    expect(before?.verdict).toBe("spam");
    expect(before?.hold).toBeUndefined();
    label(SPAM_TEXT, "spam", "owner");
    for (const path of ["tags", "topic-watches", "addressed", "helpers"] as const) {
      expect(screener.screen(input(spam, { stranger: true, handOver: path }))?.hold).toBe(true);
      expect(metrics.screened.calls.at(-1)?.[1]).toMatchObject({ path, verdict: "spam" });
      expect(metrics.held.calls.at(-1)?.[1]).toMatchObject({ path, outcome: "held" });
    }
    // The linked channel's automatic forward with a watched tag: a stranger's too.
    const forward = message(SPAM_TEXT, {
      chatId: UNSCREENED,
      from: { id: 777000, name: "Telegram" },
      senderChat: { id: -100555, type: "channel", title: "News" },
      automaticForward: true,
    });
    expect(screener.screen(input(forward, { stranger: true, handOver: "tags" }))?.hold).toBe(true);
    // A clean message goes on, marked.
    const clean = screener.screen(
      input(message(HAM_TEXT, { chatId: UNSCREENED }), { stranger: true, handOver: "tags" }),
    );
    expect(clean?.verdict).toBe("clean");
    expect(clean?.hold).toBeUndefined();
  });

  it("screens only what goes to a model, never the owner's or a bot's", () => {
    const { screener, label } = setup(ROUTING);
    train(label);
    label(SPAM_TEXT, "spam", "owner");
    const at = { chatId: UNSCREENED };
    expect(screener.screen(input(message(SPAM_TEXT, at), { stranger: true }))).toBeUndefined();
    expect(
      screener.screen(
        input(message(SPAM_TEXT, { ...at, from: { id: OWNER } }), {
          access: true,
          handOver: "tags",
        }),
      ),
    ).toBeUndefined();
    expect(
      screener.screen(
        input(message(SPAM_TEXT, { ...at, from: { id: 8, bot: true } }), {
          handOver: "addressed",
        }),
      ),
    ).toBeUndefined();
  });

  it("marks people with access on watch paths, never holds them, and leaves their other paths", () => {
    const { screener, label } = setup(ROUTING);
    train(label);
    label(SPAM_TEXT, "spam", "owner");
    const spam = message(SPAM_TEXT, { chatId: UNSCREENED, via: "watch" });
    for (const path of ["tags", "topic-watches"] as const) {
      const answer = screener.screen(input(spam, { access: true, handOver: path }));
      expect(answer?.verdict).toBe("spam");
      expect(answer?.hold).toBeUndefined();
      expect(answer?.drop).toBeUndefined();
    }
    expect(screener.screen(input(spam, { access: true, handOver: "addressed" }))).toBe(undefined);
  });

  it("drops or only marks a stranger's spam as the owner chose", () => {
    for (const choice of ["drop", "mark"] as const) {
      const { screener, metrics, label } = setup({ ...ROUTING, spam: choice });
      train(label);
      label(SPAM_TEXT, "spam", "owner");
      const answer = screener.screen(
        input(message(SPAM_TEXT, { chatId: UNSCREENED }), { stranger: true, handOver: "tags" }),
      );
      expect(answer?.verdict).toBe("spam");
      expect(answer?.hold).toBeUndefined();
      expect(answer?.drop).toBe(choice === "drop" ? true : undefined);
      expect(metrics.held.calls.map((call) => (call[1] as { outcome: string }).outcome)).toEqual(
        choice === "drop" ? ["dropped"] : [],
      );
    }
  });

  it("holds a secretary stranger's spam, but not from a sender the owner labelled ham", () => {
    const { screener, classifier, label } = setup(ROUTING, { secretaryScreens: false });
    train(label);
    label(SPAM_TEXT, "spam", "owner");
    const secretary = (from: number): ScreenInput => ({
      kind: "message",
      message: {
        type: "business-message",
        chatId: from,
        messageId: 5,
        at: 0,
        outgoing: false,
        from: { id: from, name: "Stranger" },
        text: SPAM_TEXT,
      },
      access: false,
      stranger: true,
      handOver: "secretary-routes",
    });
    expect(screener.screen(secretary(41))?.hold).toBe(true);
    classifier.label({
      chat: 42,
      message: 1,
      sender: 42,
      source: "owner",
      label: "ham",
      features: ["#in:secretary"],
      at: 0,
    });
    expect(screener.screen(secretary(42))).toBeUndefined();
    // Not routed to the role: no model reads it, not screened.
    const { handOver: _routed, ...unrouted } = secretary(41);
    expect(screener.screen(unrouted)).toBeUndefined();
  });

  it("learns the owner's label of a stored message and answers its new mark", () => {
    const { screener, classifier, metrics } = setup(ROUTING);
    const stored = message(SPAM_TEXT, { chatId: UNSCREENED, messageId: 9 });
    const mark = screener.label({
      input: input(stored, { stranger: true }),
      label: "spam",
      by: OWNER,
      source: "owner",
      mark: { verdict: "unsure", score: 0.5 },
    });
    expect(mark).toEqual({ verdict: "unsure", score: 0.5, label: "spam" });
    expect(classifier.labelOf(UNSCREENED, 9)).toMatchObject({ source: "owner", label: "spam" });
    expect(screener.holdingStarted()).toBe(true);
    expect(metrics.flags.calls.at(-1)?.[1]).toMatchObject({ reason: "access-request" });
    // Not spam takes it back: the owner's ham replaces the owner's spam.
    const undone = screener.label({
      input: input(stored, { stranger: true }),
      label: "ham",
      by: OWNER,
      source: "owner",
    });
    expect(undone.label).toBe("ham");
    expect(undone.verdict).toBe("untrained");
    expect(classifier.labelOf(UNSCREENED, 9)).toMatchObject({ label: "ham" });
  });
});
