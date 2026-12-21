import { describe, expect, it } from "vitest";
import { excludedBy, messageKind, parseExclude } from "./exclude.js";

describe("excludes", () => {
  it("parses chats by id or @username, bots as senders, and message kinds", () => {
    expect(parseExclude(undefined, "x")).toBeUndefined();
    expect(
      parseExclude(
        { chats: [-1001, 42, "@Some_One"], senders: ["bots"], kinds: ["sticker", "voice"] },
        "x",
      ),
    ).toEqual({
      chatIds: [-1001, 42],
      usernames: ["some_one"],
      senders: ["bots"],
      kinds: ["sticker", "voice"],
    });
    expect(parseExclude({}, "x")).toEqual({ chatIds: [], usernames: [], senders: [], kinds: [] });
  });

  it("refuses what it doesn't know", () => {
    expect(() => parseExclude([], "x")).toThrow(/x must be a map/);
    expect(() => parseExclude({ people: [] }, "x")).toThrow(/x.people is not a key here/);
    expect(() => parseExclude({ chats: ["someone"] }, "x")).toThrow(/x.chats\[0\]/);
    expect(() => parseExclude({ chats: [0] }, "x")).toThrow(/x.chats\[0\]/);
    expect(() => parseExclude({ senders: ["people"] }, "x")).toThrow(/x.senders: people/);
    expect(() => parseExclude({ kinds: ["selfie"] }, "x")).toThrow(/x.kinds: selfie/);
    expect(() => parseExclude({ kinds: "sticker" }, "x")).toThrow(/x.kinds must be a list/);
  });

  it("matches a message by chat, by a bot sender, and by kind, saying which", () => {
    const filter = parseExclude(
      { chats: [-1001, "@team"], senders: ["bots"], kinds: ["sticker"] },
      "x",
    );
    expect(excludedBy(filter, { chatId: -1001 })).toBe("chat");
    expect(excludedBy(filter, { chatId: -2002, chatUsername: "Team" })).toBe("chat");
    expect(excludedBy(filter, { chatId: -2002, fromBot: true })).toBe("sender");
    expect(excludedBy(filter, { chatId: -2002, kind: "sticker" })).toBe("kind");
    expect(excludedBy(filter, { chatId: -2002, kind: "text", fromBot: false })).toBeUndefined();
    expect(excludedBy(undefined, { chatId: -1001, fromBot: true })).toBeUndefined();
  });

  it("names a message's kind by its first content field", () => {
    expect(messageKind({ text: "hi" })).toBe("text");
    expect(messageKind({ photo: [], caption: "c" })).toBe("photo");
    expect(messageKind({ voice: {} })).toBe("voice");
    expect(messageKind({ new_chat_members: [] })).toBe("other");
  });
});
