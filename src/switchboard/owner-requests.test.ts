import { describe, expect, it } from "vitest";
import { OwnerRequests } from "./owner-requests.js";
import type { CallbackPress, InlineKeyboard, SendOptions } from "./telegram.js";

const OWNER = 1001;
const ALICE = 2001;

class FakeTelegram {
  readonly sent: { chatId: number; text: string; options: SendOptions; messageId: number }[] = [];
  readonly answered: { id: string; text?: string }[] = [];
  readonly edits: Record<string, unknown>[] = [];
  #next = 700;

  async send(chatId: number, text: string, options: SendOptions = {}) {
    const messageId = this.#next++;
    this.sent.push({ chatId, text, options, messageId });
    return [messageId];
  }

  async answerCallback(id: string, text?: string) {
    this.answered.push({ id, ...(text !== undefined && { text }) });
  }

  async removeButtons() {}

  async callApi(_method: string, params: Record<string, unknown>) {
    this.edits.push(params);
    return true;
  }
}

function press(from: number, messageId: number, data: string): CallbackPress {
  return {
    id: `p${from}`,
    from: { id: from, first_name: "x" },
    message: { message_id: messageId, chat: { id: OWNER } },
    data,
  };
}

function setup() {
  const telegram = new FakeTelegram();
  const requests = new OwnerRequests({ telegram, ownerId: OWNER, log: () => {} });
  const answers: boolean[] = [];
  return { telegram, requests, answers };
}

function buttons(telegram: FakeTelegram) {
  const ask = telegram.sent.find((sent) => sent.chatId === OWNER);
  if (ask === undefined) {
    throw new Error("the owner wasn't asked");
  }
  const row = (ask.options.replyMarkup as InlineKeyboard).inline_keyboard[0] ?? [];
  return {
    allow: row[0]?.callback_data as string,
    deny: row[1]?.callback_data as string,
    messageId: ask.messageId,
  };
}

describe("OwnerRequests", () => {
  it("asks in the thread of the owner's DM the session's requests go to (#407)", async () => {
    const telegram = new FakeTelegram();
    const asked: string[] = [];
    const requests = new OwnerRequests({
      telegram,
      ownerId: OWNER,
      log: () => {},
      ownerThread: async (sessionId) => {
        asked.push(sessionId);
        return 42;
      },
    });
    await requests.ask({
      sessionId: "s1",
      label: "games",
      profile: "playground",
      creator: { id: ALICE, name: "Alice" },
      text: "May I use me/other?",
      answer: () => {},
    });
    expect(asked).toEqual(["s1"]);
    expect(telegram.sent[0]).toMatchObject({ chatId: OWNER, options: { threadId: 42 } });
    // The session is still named; the creator's note has no thread of the owner's.
    expect(telegram.sent[0]?.text).toContain("Alice's sandbox (playground, games) asks");
    expect(telegram.sent[1]?.options.threadId).toBeUndefined();
  });

  it("asks the owner and shows the request waiting in the creator's DM", async () => {
    const { telegram, requests, answers } = setup();
    await requests.ask({
      sessionId: "s1",
      label: "games",
      profile: "playground",
      creator: { id: ALICE, name: "Alice" },
      text: "May I use me/other?",
      answer: (allowed) => answers.push(allowed),
    });
    expect(telegram.sent.map((sent) => sent.chatId)).toEqual([OWNER, ALICE]);
    expect(telegram.sent[1]?.text).toContain("Waiting for the owner's approval");
    expect(telegram.sent[1]?.options.replyMarkup).toBeUndefined();
    expect(requests.pending).toBe(1);

    const { allow, messageId } = buttons(telegram);
    await requests.onPress(press(OWNER, messageId, allow));
    expect(answers).toEqual([true]);
    expect(requests.pending).toBe(0);
    // Both messages show the outcome.
    expect(telegram.edits.map((edit) => edit.chat_id)).toEqual([OWNER, ALICE]);
    expect(String(telegram.edits[1]?.text)).toContain("Allowed by the owner");
  });

  it("decides nothing on a creator's press, a forged nonce or a second press", async () => {
    const { telegram, requests, answers } = setup();
    await requests.ask({
      sessionId: "s1",
      label: "games",
      profile: "playground",
      creator: { id: ALICE, name: "Alice" },
      text: "more apps",
      answer: (allowed) => answers.push(allowed),
    });
    const { allow, deny, messageId } = buttons(telegram);
    expect(await requests.onPress(press(ALICE, messageId, allow))).toBe(true);
    expect(
      await requests.onPress(press(OWNER, messageId, allow.replace(/:[^:]+:y$/, ":AAAAAAAA:y"))),
    ).toBe(true);
    expect(await requests.onPress(press(OWNER, messageId + 1, allow))).toBe(true);
    expect(answers).toEqual([]);
    await requests.onPress(press(OWNER, messageId, deny));
    await requests.onPress(press(OWNER, messageId, allow));
    expect(answers).toEqual([false]);
    expect(telegram.answered.at(-1)?.text).toBe("Already decided.");
  });

  it("leaves other buttons alone", async () => {
    const { requests } = setup();
    expect(await requests.onPress(press(OWNER, 1, "p:1:abc:y"))).toBe(false);
  });
});
