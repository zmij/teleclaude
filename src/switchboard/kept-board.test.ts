import { describe, expect, it } from "vitest";
import { KeptBoard, type KeptBoardServer, keptText } from "./kept-board.js";
import type { CallbackPress } from "./telegram.js";

const OWNER = 1001;
const STATUS = 77;

function fixture() {
  const sent: { chatId: number; text: string; threadId?: number; markup: unknown }[] = [];
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const answers: string[] = [];
  const handed: [string, string][] = [];
  let kept = 3;
  const server: KeptBoardServer = {
    handOverTargets: () => [
      { sessionId: "s-a", name: "alpha" },
      { sessionId: "s-b", name: "beta" },
    ],
    handOverKept: (role, sessionId) => {
      handed.push([role, sessionId]);
      return { ok: true, count: kept, name: sessionId === "s-a" ? "alpha" : "beta" };
    },
    discardKept: () => {
      const count = kept;
      kept = 0;
      return count;
    },
  };
  const board = new KeptBoard({
    telegram: {
      send: async (chatId, text, options) => {
        sent.push({
          chatId,
          text,
          ...(options.threadId !== undefined && { threadId: options.threadId }),
          markup: options.replyMarkup,
        });
        return [500 + sent.length];
      },
      callApi: async (method, params) => {
        calls.push({ method, params });
        return true;
      },
      answerCallback: async (_id, text) => {
        answers.push(text ?? "");
      },
    },
    server: () => server,
    ownerId: OWNER,
    statusThread: async () => STATUS,
    log: () => undefined,
  });
  const press = (data: string, from = OWNER): CallbackPress =>
    ({
      id: "p",
      from: { id: from },
      data,
      message: { message_id: 501, chat: { id: OWNER } },
    }) as CallbackPress;
  return { board, sent, calls, answers, handed, press };
}

describe("KeptBoard (#261, answer 3)", () => {
  it("sends one action message per role in the Status topic and edits it as the count changes", async () => {
    const { board, sent, calls } = fixture();
    await board.update("front-desk", 1);
    await board.update("front-desk", 2);
    await board.update("reviewer", 1);
    expect(sent.map((message) => [message.threadId, message.text])).toEqual([
      [STATUS, keptText("front-desk", 1)],
      [STATUS, keptText("reviewer", 1)],
    ]);
    expect(sent[0]?.text).toContain("1 message(s) kept for the front desk");
    expect(calls).toEqual([
      {
        method: "editMessageText",
        params: expect.objectContaining({ message_id: 501, text: keptText("front-desk", 2) }),
      },
    ]);
    // None kept: the message says so, without buttons; the next gets a new one.
    await board.update("front-desk", 0);
    expect(calls.at(-1)?.params).toMatchObject({
      text: "Nothing is kept for the front desk now.",
      reply_markup: { inline_keyboard: [] },
    });
    await board.update("front-desk", 1);
    expect(sent).toHaveLength(3);
  });

  it("hands kept messages over to the session the owner picks", async () => {
    const { board, calls, answers, handed, press } = fixture();
    await board.update("reviewer", 3);
    expect(await board.onPress(press("kq:h:1"))).toBe(true);
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageReplyMarkup",
      params: {
        reply_markup: {
          inline_keyboard: [
            [{ text: "alpha", callback_data: "kq:t:1:0" }],
            [{ text: "beta", callback_data: "kq:t:1:1" }],
            [{ text: "Cancel", callback_data: "kq:c:1" }],
          ],
        },
      },
    });
    expect(await board.onPress(press("kq:t:1:1"))).toBe(true);
    expect(handed).toEqual([["reviewer", "s-b"]]);
    expect(answers.at(-1)).toBe("Handed 3 message(s) to beta.");
  });

  it("discards kept messages, and lets only the owner press", async () => {
    const { board, answers, press } = fixture();
    await board.update("front-desk", 3);
    expect(await board.onPress(press("kq:d:1", 42))).toBe(true);
    expect(answers).toEqual(["Only the bot's owner can do this."]);
    expect(await board.onPress(press("kq:d:1"))).toBe(true);
    expect(answers.at(-1)).toBe("Discarded 3 message(s).");
    expect(await board.onPress(press("kq:d:9"))).toBe(true);
    expect(answers.at(-1)).toBe("This message is out of date.");
    expect(await board.onPress(press("fd:1"))).toBe(false);
  });
});
