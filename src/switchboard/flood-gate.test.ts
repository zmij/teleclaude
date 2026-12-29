import { describe, expect, it } from "vitest";
import { botMutedText, FloodGate, FloodNotices, floodFamily, floodKey } from "./flood-gate.js";

describe("floodKey", () => {
  it("holds a chat's chat actions, drafts and messages apart, and never getUpdates", () => {
    expect(floodKey("sendMessage", { chat_id: 1 })).toBe("message:1");
    expect(floodKey("editMessageText", { chat_id: 1 })).toBe("message:1");
    expect(floodKey("sendChatAction", { chat_id: 1 })).toBe("action:1");
    expect(floodKey("sendMessageDraft", { chat_id: 1 })).toBe("draft:1");
    expect(floodKey("sendMessage", { chat_id: "@channel" })).toBe("message:@channel");
    expect(floodKey("setMyCommands", {})).toBe("method:setMyCommands");
    expect(floodKey("answerCallbackQuery", undefined)).toBe("method:answerCallbackQuery");
    expect(floodKey("getUpdates", {})).toBeUndefined();
    expect(floodFamily("sendPhoto")).toBe("message");
  });
});

describe("FloodGate", () => {
  it("holds a chat's calls for retry_after, then lets them through", () => {
    let now = 1_000_000;
    const gate = new FloodGate(() => now);
    expect(gate.check("sendMessage", { chat_id: 1 })).toBeUndefined();

    const hold = gate.refused("sendMessage", { chat_id: 1 }, 14_000);
    expect(hold).toEqual({
      key: "message:1",
      method: "sendMessage",
      chatId: "1",
      retryAfterS: 14_000,
      until: now + 14_000_000,
    });
    now += 1_000_500;
    // An edit there is held too, with the time left (rounded up).
    expect(gate.check("editMessageText", { chat_id: 1 })?.leftS).toBe(13_000);
    // Other chats, and the chat's own "typing…", are not.
    expect(gate.check("sendMessage", { chat_id: 2 })).toBeUndefined();
    expect(gate.check("sendChatAction", { chat_id: 1 })).toBeUndefined();
    expect(gate.active()).toHaveLength(1);

    now += 13_000_000;
    expect(gate.check("sendMessage", { chat_id: 1 })).toBeUndefined();
    expect(gate.active()).toEqual([]);
  });

  it("is not shortened by a later, shorter wait, and ignores a 429 without retry_after", () => {
    const now = 0;
    const gate = new FloodGate(() => now);
    gate.refused("sendMessage", { chat_id: 1 }, 100);
    expect(gate.refused("sendMessage", { chat_id: 1 }, 3)?.retryAfterS).toBe(100);
    expect(gate.refused("sendMessage", { chat_id: 1 }, 200)?.retryAfterS).toBe(200);
    expect(gate.refused("sendMessage", { chat_id: 3 }, undefined)).toBeUndefined();
    expect(gate.refused("sendMessage", { chat_id: 3 }, 0)).toBeUndefined();
    expect(gate.refused("getUpdates", {}, 5)).toBeUndefined();
  });
});

describe("FloodNotices", () => {
  const COOLDOWN = 30 * 60_000;
  const hold = (retryAfterS: number, at: number, key = "message:1") => ({
    key,
    method: "sendMessage",
    retryAfterS,
    until: at + retryAfterS * 1000,
  });

  it("tells a wait longer than the cooldown once, and again when it is lengthened", () => {
    let now = 0;
    const notices = new FloodNotices(COOLDOWN, () => now);
    expect(notices.shouldTell(hold(5, now))).toBe(false);
    expect(notices.shouldTell(hold(30 * 60, now))).toBe(false);
    expect(notices.shouldTell(hold(14_000, now))).toBe(true);
    now += 60_000;
    // The same wait, seen again on the next held call or a retry: not again.
    expect(notices.shouldTell(hold(13_940, now))).toBe(false);
    // Another chat's wait is its own.
    expect(notices.shouldTell(hold(14_000, now, "message:2"))).toBe(true);
    // Lengthened by more than the cooldown: told again.
    expect(notices.shouldTell(hold(20_000, now))).toBe(true);
    // Once it lifted, a new long wait is told.
    now += 20_000_000;
    expect(notices.shouldTell(hold(14_000, now))).toBe(true);
  });
});

describe("botMutedText", () => {
  it("names the bot, the end of the wait and what it holds", () => {
    const now = Date.UTC(2026, 11, 29, 9, 23);
    const text = botMutedText("muted_bot", now + 60_000, "sendMessage in your chat", now);
    expect(text).toMatch(/^⚠️ @muted_bot is muted by Telegram's flood control until \d\d:\d\d /);
    expect(text).toContain("(sendMessage in your chat)");
  });
});
