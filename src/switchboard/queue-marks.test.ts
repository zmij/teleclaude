import { describe, expect, it } from "vitest";
import type { QueueAction, QueuedMessageRef } from "../shared/protocol.js";
import type { CustomEmojiInfo } from "../shared/reactions.js";
import {
  ANSWER_CANCEL,
  ANSWER_CANCELLED,
  ANSWER_DELIVERED,
  ANSWER_GONE,
  ANSWER_NO_SESSION,
  ANSWER_NOT_YOURS,
  ANSWER_SEND_NOW,
  ANSWER_SENDING,
  CHAT_LIMITS_TTL_MS,
  type ChatReactionList,
  chooseMark,
  FALLBACK_MARK,
  isQueueButtonData,
  QueueMarks,
} from "./queue-marks.js";

const OWNER = 1;
const SENDER = 42;
const HOURGLASS = { id: "5", emoji: "⏳", format: "static" } satisfies CustomEmojiInfo;

function setup(
  options: { reactions?: ChatReactionList; refuse?: Set<string>; bots?: Set<number> } = {},
) {
  const calls: string[] = [];
  const told: [string, QueueAction, number][] = [];
  let reachable = true;
  let clock = 0;
  let nextId = 900;
  let reads = 0;
  const marks = new QueueMarks({
    ownerId: OWNER,
    react: async (chatId, messageId, reaction) => {
      if (reaction !== undefined && options.refuse?.has(reaction) === true) {
        throw new Error("Bad Request: REACTION_INVALID");
      }
      calls.push(`react ${chatId}:${messageId} ${reaction ?? "-"}`);
    },
    chatReactions: async () => {
      reads++;
      return options.reactions;
    },
    describeCustomEmoji: async (ids) => (ids.includes(HOURGLASS.id) ? [HOURGLASS] : []),
    // By message id: which of the stored messages a bot sent.
    senderIsBot: (ref) => options.bots?.has(ref.messageId) === true,
    postButtons: async (ref, _text, keyboard, ephemeralTo) => {
      const id = nextId++;
      calls.push(
        `buttons ${ref.chatId}:${ref.messageId} ${keyboard[0]?.map((b) => b.callback_data).join(",")}${ephemeralTo === undefined ? "" : ` to ${ephemeralTo}`}`,
      );
      return { messageId: id, ...(ephemeralTo !== undefined && { ephemeralTo }) };
    },
    deleteButtons: async (chatId, message) => {
      calls.push(`delete ${chatId}:${message.messageId}`);
    },
    delivered: async (ref) => {
      calls.push(`delivered ${ref.chatId}:${ref.messageId}`);
    },
    tell: (holder, action, ref) => {
      if (!reachable) {
        return false;
      }
      told.push([holder, action, ref.messageId]);
      return true;
    },
    now: () => clock,
    log: () => {},
  });
  const answers: string[] = [];
  const press = (data: string, from = SENDER) =>
    marks.onPress({
      data,
      from,
      answer: async (text) => {
        answers.push(text);
      },
    });
  return {
    marks,
    calls,
    told,
    answers,
    press,
    reads: () => reads,
    tick: (ms: number) => {
      clock += ms;
    },
    unreachable: () => {
      reachable = false;
    },
  };
}

const dm: QueuedMessageRef = { chatId: 7, messageId: 50, fromId: SENDER };
const group: QueuedMessageRef = { chatId: -100, messageId: 60, threadId: 3, fromId: SENDER };

describe("chooseMark", () => {
  const describeAll = async (ids: readonly string[]) => (ids.includes("5") ? [HOURGLASS] : []);

  it("takes ✍ where every standard reaction is allowed", async () => {
    expect(await chooseMark(undefined, describeAll)).toBe(FALLBACK_MARK);
  });

  it("takes a custom ⏳ the chat allows", async () => {
    const allowed: ChatReactionList = [
      { type: "custom_emoji", custom_emoji_id: "9" },
      { type: "custom_emoji", custom_emoji_id: "5" },
      { type: "emoji", emoji: "✍" },
    ];
    expect(await chooseMark(allowed, describeAll)).toBe("custom:5");
  });

  it("falls back to ✍, or to none when the chat allows neither", async () => {
    expect(await chooseMark([{ type: "emoji", emoji: "✍" }], describeAll)).toBe("✍");
    expect(await chooseMark([{ type: "emoji", emoji: "👍" }], describeAll)).toBeUndefined();
  });
});

describe("QueueMarks", () => {
  it("marks a held message and posts its buttons; in a group only to the sender", async () => {
    const { marks, calls } = setup();
    await marks.hold("plugin:s", [dm, group]);
    expect(calls).toEqual([
      "react 7:50 ✍",
      "react -100:60 ✍",
      "buttons 7:50 qm:n:7:50,qm:c:7:50",
      `buttons -100:60 qm:n:-100:60,qm:c:-100:60 to ${SENDER}`,
    ]);
    expect(marks.holderOf(7, 50)).toBe("plugin:s");
  });

  it("releases a held message: 👀 on it, its buttons gone", async () => {
    const { marks, calls, answers, press } = setup();
    await marks.hold("plugin:s", [dm]);
    calls.length = 0;
    expect(await marks.release("plugin:s", [dm])).toEqual([dm]);
    expect(calls).toEqual(["delivered 7:50", "delete 7:900"]);
    await press("qm:c:7:50");
    expect(answers).toEqual([ANSWER_DELIVERED]);
  });

  it("cancels on the sender's press: not released, its mark cleared, the holder told", async () => {
    const { marks, calls, told, answers, press } = setup();
    await marks.hold("plugin:s", [dm]);
    calls.length = 0;
    expect(await press("qm:c:7:50")).toBe(true);
    expect(answers).toEqual([ANSWER_CANCEL]);
    expect(told).toEqual([["plugin:s", "cancel", 50]]);
    expect(calls).toEqual(["react 7:50 -", "delete 7:900"]);
    expect(await marks.release("plugin:s", [dm])).toEqual([]);
    await press("qm:n:7:50");
    expect(answers.at(-1)).toBe(ANSWER_CANCELLED);
  });

  it("takes presses from the sender and the owner only", async () => {
    const { marks, told, answers, press } = setup();
    await marks.hold("runner:s", [dm]);
    await press("qm:c:7:50", 99);
    expect(answers).toEqual([ANSWER_NOT_YOURS]);
    expect(told).toEqual([]);
    await press("qm:n:7:50", OWNER);
    expect(answers.at(-1)).toBe(ANSWER_SEND_NOW);
    expect(told).toEqual([["runner:s", "send-now", 50]]);
    await press("qm:n:7:50", SENDER);
    expect(answers.at(-1)).toBe(ANSWER_SENDING);
  });

  it("says so when the holder is not connected", async () => {
    const { marks, answers, press, unreachable } = setup();
    await marks.hold("plugin:s", [dm]);
    unreachable();
    await press("qm:n:7:50");
    expect(answers).toEqual([ANSWER_NO_SESSION]);
  });

  it("answers a press on a message it does not know", async () => {
    const { answers, press } = setup();
    expect(await press("qm:c:7:51")).toBe(true);
    expect(answers).toEqual([ANSWER_GONE]);
    expect(await press("tm:whatever")).toBe(false);
  });

  it("lets a message through that another session holds, leaving that one's mark", async () => {
    const { marks, calls } = setup();
    await marks.hold("plugin:a", [dm]);
    calls.length = 0;
    expect(await marks.release("plugin:b", [dm])).toEqual([dm]);
    expect(calls).toEqual([]);
    expect(marks.holderOf(7, 50)).toBe("plugin:a");
  });

  it("remembers a chat's limits, and what Telegram refused, until they are read again", async () => {
    const reactions: ChatReactionList = [
      { type: "custom_emoji", custom_emoji_id: "5" },
      { type: "emoji", emoji: "✍" },
    ];
    const { marks, calls, reads, tick } = setup({ reactions, refuse: new Set(["custom:5"]) });
    await marks.hold("plugin:s", [group]);
    await marks.hold("plugin:s", [{ ...group, messageId: 61 }]);
    expect(reads()).toBe(1);
    expect(calls.filter((call) => call.startsWith("react"))).toEqual([
      "react -100:60 ✍",
      "react -100:61 ✍",
    ]);
    tick(CHAT_LIMITS_TTL_MS);
    await marks.hold("plugin:s", [{ ...group, messageId: 62 }]);
    expect(reads()).toBe(2);
  });

  it("marks a bot's message but posts no buttons for it, and still releases it", async () => {
    const { marks, calls, answers, press } = setup({ bots: new Set([60]) });
    await marks.hold("plugin:s", [group]);
    expect(calls).toEqual(["react -100:60 ✍"]);
    expect(marks.holderOf(-100, 60)).toBe("plugin:s");
    calls.length = 0;
    expect(await marks.release("plugin:s", [group])).toEqual([group]);
    expect(calls).toEqual(["delivered -100:60"]);
    await press("qm:c:-100:60");
    expect(answers).toEqual([ANSWER_DELIVERED]);
  });
});

describe("isQueueButtonData", () => {
  it("tells a queued message's buttons from others", () => {
    expect(isQueueButtonData("qm:n:-100:60")).toBe(true);
    expect(isQueueButtonData("qm:c:7:50")).toBe(true);
    expect(isQueueButtonData("qm:x:7:50")).toBe(false);
    expect(isQueueButtonData("tm:whatever")).toBe(false);
    expect(isQueueButtonData(undefined)).toBe(false);
  });
});
