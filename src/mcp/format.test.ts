import { describe, expect, it } from "vitest";
import { formatHistory } from "./format.js";

describe("formatHistory and the spam filter's marks", () => {
  const message = { id: 1, at: Date.UTC(2026, 11, 20, 12), from: { id: 7, name: "Ann" } };

  it("shows a mark on each marked message, and what marks mean once", () => {
    const text = formatHistory("test_bot", {
      chatId: -100,
      truncated: false,
      messages: [
        { ...message, text: "win", screen: { verdict: "spam", score: 0.971, label: "ham" } },
        { ...message, id: 2, text: "hello" },
      ],
    });
    expect(text).toMatch(/#1 .*\[spam filter: spam 0\.97, labelled ham\]: win/);
    expect(text).toMatch(/#2 [^[]*\[2026-12-20 12:00\] Ann[^[]*: hello/);
    expect(text.match(/statistical guess/g)).toHaveLength(1);
  });

  it("says nothing of the filter when no message is marked", () => {
    const text = formatHistory("test_bot", {
      chatId: -100,
      truncated: false,
      messages: [{ ...message, text: "hello" }],
    });
    expect(text).not.toMatch(/spam filter/);
  });
});
