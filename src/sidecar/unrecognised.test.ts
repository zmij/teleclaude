import { describe, expect, it } from "vitest";
import { describeUpdate, OncePerKind, unrecognisedMessage } from "./unrecognised.js";

const base = { message_id: 7, date: 1, chat: { id: -100, type: "supergroup" }, from: { id: 1 } };

describe("unrecognisedMessage", () => {
  it("passes messages with text, a caption, media or a known service field", () => {
    expect(unrecognisedMessage({ ...base, text: "hi" })).toBeUndefined();
    expect(unrecognisedMessage({ ...base, caption: "c", photo: [] })).toBeUndefined();
    expect(unrecognisedMessage({ ...base, sticker: {} })).toBeUndefined();
    expect(unrecognisedMessage({ ...base, boost_added: { boost_count: 1 } })).toBeUndefined();
    expect(unrecognisedMessage({ ...base, new_chat_members: [] })).toBeUndefined();
  });

  it("names the fields of a message with nothing it reads, ignoring metadata", () => {
    expect(
      unrecognisedMessage({ ...base, is_topic_message: true, dice: { emoji: "🎲", value: 6 } }),
    ).toEqual({
      kind: "dice",
      fields: ["chat", "date", "dice", "from", "is_topic_message", "message_id"],
    });
    expect(unrecognisedMessage({ ...base, giveaway: {}, story: {} })?.kind).toBe("giveaway,story");
  });

  it("calls a message with only metadata 'none', and skips undefined fields", () => {
    expect(unrecognisedMessage({ ...base, text: undefined })).toEqual({
      kind: "none",
      fields: ["chat", "date", "from", "message_id"],
    });
  });
});

describe("describeUpdate", () => {
  it("reads the type and the chat, directly or through a message", () => {
    expect(describeUpdate({ update_id: 1, edited_message: { chat: { id: -5 } } })).toEqual({
      type: "edited_message",
      chatId: -5,
    });
    expect(describeUpdate({ update_id: 1, inline_query: { query: "x" } })).toEqual({
      type: "inline_query",
    });
    expect(
      describeUpdate({ update_id: 1, callback_query: { message: { chat: { id: 3 } } } }),
    ).toEqual({ type: "callback_query", chatId: 3 });
  });
});

describe("OncePerKind", () => {
  it("lets a kind through once per window and counts the ones held back", () => {
    const once = new OncePerKind(1000);
    expect(once.admit("a", 0)).toBe(0);
    expect(once.admit("a", 10)).toBeUndefined();
    expect(once.admit("b", 10)).toBe(0);
    expect(once.admit("a", 999)).toBeUndefined();
    expect(once.admit("a", 1000)).toBe(2);
    expect(once.admit("a", 1500)).toBeUndefined();
  });

  it("forgets expired kinds rather than growing without end", () => {
    const once = new OncePerKind(10);
    for (let i = 0; i < 300; i++) {
      once.admit(`k${i}`, 0);
    }
    expect(once.admit("fresh", 100)).toBe(0);
    // k0 expired and was forgotten: let through as new.
    expect(once.admit("k0", 100)).toBe(0);
  });
});
