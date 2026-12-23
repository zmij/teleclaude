import { describe, expect, it } from "vitest";
import { parseManageBotStart, replyWindowLine } from "./manage-bot.js";

describe("parseManageBotStart", () => {
  it("reads Telegram's bizChat payload, to this bot or none named", () => {
    expect(parseManageBotStart("/start bizChat4242", "test_bot")).toEqual({
      kind: "chat",
      chatId: 4242,
    });
    expect(parseManageBotStart("/start@Test_Bot bizChat4242 ", "test_bot")).toEqual({
      kind: "chat",
      chatId: 4242,
    });
  });

  it("leaves any other start alone", () => {
    for (const text of [
      "/start",
      "/start hello",
      "/start@other_bot bizChat4242",
      "/startbizChat4242",
      "hello /start bizChat4242",
      "/start bizChat4242 more",
      undefined,
    ]) {
      expect(parseManageBotStart(text, "test_bot"), String(text)).toEqual({ kind: "none" });
    }
  });

  it("calls a bizChat payload without a usable id malformed", () => {
    for (const text of [
      "/start bizChat",
      "/start bizChatabc",
      "/start bizChat-5",
      "/start bizChat0",
      "/start bizChat12x",
      "/start bizChat99999999999999999",
    ]) {
      expect(parseManageBotStart(text, "test_bot"), text).toEqual({ kind: "malformed" });
    }
  });
});

describe("replyWindowLine", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const card = { chatId: 1, route: false, reply: false };

  it("says when they last wrote and whether Telegram's window is open by the record", () => {
    expect(
      replyWindowLine({ ...card, lastIncoming: now - 3_600_000, replyWindowOpen: true }, now),
    ).toMatch(/open by the record: they last wrote 2026-12-23 11:00 UTC \(1h ago\)/);
    expect(
      replyWindowLine({ ...card, lastIncoming: now - 3 * 86_400_000, replyWindowOpen: false }, now),
    ).toMatch(/closed by the record: they last wrote 2026-12-20 12:00 UTC, more than 24 hours ago/);
    expect(replyWindowLine({ ...card, replyWindowOpen: false }, now)).toMatch(
      /closed by the record: they haven't written/,
    );
  });
});
