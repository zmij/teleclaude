import { describe, expect, it } from "vitest";
import { DRAFT_LIFETIME_MS, SecretaryDrafts } from "./secretary-drafts.js";
import type { CallbackPress } from "./telegram.js";

const OWNER = 1001;
const ANNA = 4242;

interface Sent {
  chatId: number;
  text: string;
  messageId: number;
  options: Record<string, unknown>;
}

function setup(options: { cannotSend?: string; replyFails?: string } = {}) {
  let now = 1_700_000_000_000;
  let nextId = 100;
  const sent: Sent[] = [];
  const answers: { id: string; text?: string }[] = [];
  const removed: number[] = [];
  const edits: Record<string, unknown>[] = [];
  const replies: { chatId: number; text: string }[] = [];
  const timers: { at: number; run: () => void; cancelled: boolean }[] = [];
  const state = { cannotSend: options.cannotSend };
  const drafts = new SecretaryDrafts({
    telegram: {
      send: async (chatId, text, sendOptions = {}) => {
        const messageId = nextId++;
        sent.push({ chatId, text, messageId, options: sendOptions as Record<string, unknown> });
        return [messageId];
      },
      answerCallback: async (id, text) => {
        answers.push({ id, ...(text !== undefined && { text }) });
      },
      removeButtons: async (_chatId, messageId) => {
        removed.push(messageId);
      },
      callApi: async (_method, params) => {
        edits.push(params);
        return true;
      },
    },
    ownerId: OWNER,
    chat: (id) => ({ id, ...(id === ANNA && { name: "Anna K" }) }),
    cannotSend: () => state.cannotSend,
    reply: async (chatId, text) => {
      if (options.replyFails !== undefined) {
        throw new Error(options.replyFails);
      }
      replies.push({ chatId, text });
      return 555;
    },
    log: () => {},
    now: () => now,
    setTimer: (ms, run) => {
      const timer = { at: now + ms, run, cancelled: false };
      timers.push(timer);
      return {
        cancel: () => {
          timer.cancelled = true;
        },
      };
    },
  });
  let presses = 0;
  const buttons = (message: Sent) =>
    (
      message.options.replyMarkup as {
        inline_keyboard: { text: string; callback_data: string }[][];
      }
    ).inline_keyboard.flat();
  const press = (message: Sent, text: string, from = OWNER) => {
    const data = buttons(message).find((button) => button.text === text)?.callback_data;
    expect(data, `no button ${text}`).toBeDefined();
    const pressed: CallbackPress = {
      id: `cb-${presses++}`,
      from: { id: from },
      message: { message_id: message.messageId, chat: { id: OWNER } },
      data: data ?? "",
    };
    return drafts.onPress(pressed);
  };
  return {
    drafts,
    sent,
    answers,
    removed,
    edits,
    replies,
    timers,
    state,
    buttons,
    press,
    advance: (ms: number) => {
      now += ms;
      for (const timer of timers) {
        if (!timer.cancelled && timer.at <= now) {
          timer.cancelled = true;
          timer.run();
        }
      }
    },
  };
}

describe("SecretaryDrafts", () => {
  it("takes a draft only while the owner's request for that chat is open, once", async () => {
    const t = setup();
    await expect(t.drafts.take(ANNA, "Yes, Friday works")).rejects.toThrow(/no reply draft/);
    t.drafts.ask(ANNA);
    await expect(t.drafts.take(7, "Elsewhere")).rejects.toThrow(/no reply draft for chat 7/);
    expect(await t.drafts.take(ANNA, "  Yes, Friday works  ")).toEqual({ sendable: true });
    await expect(t.drafts.take(ANNA, "Again")).rejects.toThrow(/no reply draft/);
    // A request lapses with the draft lifetime.
    t.drafts.ask(ANNA);
    t.advance(DRAFT_LIFETIME_MS);
    await expect(t.drafts.take(ANNA, "Late")).rejects.toThrow(/no reply draft/);
  });

  it("shows the draft as a code block with Send and Edit; Send is the owner's, used once", async () => {
    const t = setup();
    t.drafts.ask(ANNA);
    await t.drafts.take(ANNA, "Yes, Friday works");
    const [draft] = t.sent;
    expect(draft?.chatId).toBe(OWNER);
    expect(draft?.text).toMatch(
      /^✍️ A reply draft from the secretary for Anna K:\n\nYes, Friday works\n\n/,
    );
    const head = "✍️ A reply draft from the secretary for Anna K:";
    expect(draft?.options.entities).toEqual([
      { type: "pre", offset: head.length + 2, length: "Yes, Friday works".length },
    ]);
    expect(t.buttons(draft as Sent).map((button) => button.text)).toEqual(["📤 Send", "✏️ Edit"]);
    // Someone else's press does nothing.
    await t.press(draft as Sent, "📤 Send", 1003);
    expect(t.replies).toEqual([]);
    expect(t.answers.at(-1)?.text).toMatch(/Only the bot's owner/);
    await t.press(draft as Sent, "📤 Send");
    expect(t.replies).toEqual([{ chatId: ANNA, text: "Yes, Friday works" }]);
    expect(String(t.edits.at(-1)?.text)).toMatch(/^✅ Sent as you to Anna K:/);
    expect(t.edits.at(-1)?.reply_markup).toEqual({ inline_keyboard: [] });
    // Used once: a second press sends nothing.
    await t.press(draft as Sent, "📤 Send");
    expect(t.replies).toHaveLength(1);
  });

  it("comes without Send, saying why, where it can't be sent", async () => {
    const t = setup({ cannotSend: "the chat's reply switch is off" });
    t.drafts.ask(ANNA);
    expect(await t.drafts.take(ANNA, "Yes")).toEqual({ sendable: false });
    const [draft] = t.sent;
    expect(draft?.text).toContain("It can't be sent from here: the chat's reply switch is off.");
    expect(t.buttons(draft as Sent).map((button) => button.text)).toEqual(["✏️ Edit"]);
  });

  it("keeps the draft when Telegram refuses the send, saying why", async () => {
    const t = setup({ replyFails: "Telegram refused the reply (BUSINESS_PEER_USAGE_MISSING)" });
    t.drafts.ask(ANNA);
    await t.drafts.take(ANNA, "Yes");
    const draft = t.sent[0] as Sent;
    await t.press(draft, "📤 Send");
    expect(t.sent.at(-1)?.text).toMatch(/The draft wasn't sent: Telegram refused the reply/);
    expect(t.sent.at(-1)?.options.replyTo).toBe(draft.messageId);
    expect(t.removed).toEqual([]);
  });

  it("Edit asks for the corrected text; the owner's reply replaces the draft", async () => {
    const t = setup();
    t.drafts.ask(ANNA);
    await t.drafts.take(ANNA, "Yes");
    const draft = t.sent[0] as Sent;
    await t.press(draft, "✏️ Edit");
    const prompt = t.sent.at(-1) as Sent;
    expect(prompt.options.forceReply).toBeDefined();
    expect(prompt.options.replyTo).toBe(draft.messageId);
    // Someone else's reply, or one to another message, is not taken.
    expect(
      await t.drafts.onMessage({
        chatId: OWNER,
        fromId: 1003,
        replyTo: prompt.messageId,
        text: "x",
      }),
    ).toBe(false);
    expect(await t.drafts.onMessage({ chatId: OWNER, fromId: OWNER, replyTo: 1, text: "x" })).toBe(
      false,
    );
    expect(
      await t.drafts.onMessage({
        chatId: OWNER,
        fromId: OWNER,
        replyTo: prompt.messageId,
        text: "Yes, see you Friday!",
      }),
    ).toBe(true);
    expect(t.removed).toContain(draft.messageId);
    const corrected = t.sent.at(-1) as Sent;
    expect(corrected.text).toMatch(/^✍️ Your corrected draft for Anna K:\n\nYes, see you Friday!/);
    expect(t.buttons(corrected).map((button) => button.text)).toEqual(["📤 Send", "✏️ Edit"]);
    // The old draft's buttons are stale now.
    await t.press(draft, "📤 Send");
    expect(t.replies).toEqual([]);
    await t.press(corrected, "📤 Send");
    expect(t.replies).toEqual([{ chatId: ANNA, text: "Yes, see you Friday!" }]);
    // A reply straight to a draft corrects it too.
    t.drafts.ask(ANNA);
    await t.drafts.take(ANNA, "Maybe");
    const another = t.sent.at(-1) as Sent;
    expect(
      await t.drafts.onMessage({
        chatId: OWNER,
        fromId: OWNER,
        replyTo: another.messageId,
        text: "Sure",
      }),
    ).toBe(true);
    expect(t.sent.at(-1)?.text).toContain("\n\nSure\n\n");
  });

  it("takes the buttons off after 24 hours", async () => {
    const t = setup();
    t.drafts.ask(ANNA);
    await t.drafts.take(ANNA, "Yes");
    const draft = t.sent[0] as Sent;
    t.advance(DRAFT_LIFETIME_MS - 1);
    expect(t.removed).toEqual([]);
    t.advance(1);
    await Promise.resolve();
    expect(t.removed).toEqual([draft.messageId]);
    await t.press(draft, "📤 Send");
    expect(t.replies).toEqual([]);
    expect(t.answers.at(-1)?.text).toMatch(/no longer pending/);
  });
});
