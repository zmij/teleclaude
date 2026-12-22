import { describe, expect, it } from "vitest";
import type { ObservedEvent, ScreenInput } from "../../src/extension-sdk/index.js";
import { parseKnowledgeSection } from "./config.js";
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

function setup() {
  const classifier = new SpamClassifier(new MemorySpamStorage(new Uint8Array(32).fill(3)));
  const metrics = {
    screened: counter(),
    score: histogram(),
    duration: histogram(),
    skipped: counter(),
    held: counter(),
  };
  const infos: string[] = [];
  const screener = new Screener({
    ownerId: OWNER,
    projectOfChat: (chatId) =>
      [...config.projects.values()].find((p) => p.chats.includes(chatId)) ??
      config.projects.get("default"),
    secretaryProject: () => config.projects.get("private"),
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
