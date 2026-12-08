import { describe, expect, it } from "vitest";
import { parsePollDuration, parsePollSpec, pollSpecFromTool } from "./polls.js";

describe("parsePollSpec", () => {
  it("accepts a plain poll and keeps optional switches unset", () => {
    expect(parsePollSpec({ question: " Ship? ", options: ["yes", "no"] })).toEqual({
      question: "Ship?",
      options: ["yes", "no"],
      type: "regular",
    });
  });

  it("enforces Telegram's limits", () => {
    const base = { question: "q", options: ["a", "b"] };
    expect(() => parsePollSpec({ ...base, question: "" })).toThrow(/question must be 1 to 300/);
    expect(() => parsePollSpec({ ...base, question: "x".repeat(301) })).toThrow(/1 to 300/);
    expect(() => parsePollSpec({ ...base, options: [] })).toThrow(/1 to 12/);
    expect(() => parsePollSpec({ ...base, options: Array(13).fill("o") })).toThrow(/at most 12/);
    expect(() => parsePollSpec({ ...base, options: ["a", "x".repeat(101)] })).toThrow(
      /option 2 must be 1 to 100/,
    );
    expect(() => parsePollSpec({ ...base, options: ["only"] })).toThrow(/at least 2 options/);
    expect(() => parsePollSpec({ ...base, description: "x".repeat(1025) })).toThrow(/at most 1024/);
    expect(() => parsePollSpec({ ...base, closeAfterMs: 2_628_001_000 })).toThrow(/30 days/);
    expect(() => parsePollSpec({ ...base, closeAfterMs: 1000 })).toThrow(/5 seconds/);
    expect(() => parsePollSpec({ ...base, minAnswers: 0 })).toThrow(/positive/);
    expect(() => parsePollSpec({ ...base, colour: "red" })).toThrow(/unknown poll setting/);
  });

  it("checks quiz and option rules", () => {
    const base = { question: "q", options: ["a", "b", "c"] };
    expect(() => parsePollSpec({ ...base, type: "quiz" })).toThrow(/needs its correct option/);
    expect(() => parsePollSpec({ ...base, type: "quiz", correctOptions: [3] })).toThrow(/indexes/);
    expect(() => parsePollSpec({ ...base, type: "quiz", correctOptions: [0, 1] })).toThrow(
      /multiple_answers/,
    );
    expect(() =>
      parsePollSpec({ ...base, type: "quiz", correctOptions: [1], explanation: "x".repeat(201) }),
    ).toThrow(/at most 200/);
    expect(() => parsePollSpec({ ...base, explanation: "why" })).toThrow(/quizzes only/);
    expect(() =>
      parsePollSpec({ ...base, type: "quiz", correctOptions: [0], allowAddingOptions: true }),
    ).toThrow(/adding options/);
    expect(() => parsePollSpec({ ...base, anonymous: true, allowAddingOptions: true })).toThrow(
      /adding options/,
    );
    expect(() => parsePollSpec({ ...base, anonymous: true, notifyVotes: true })).toThrow(/totals/);
    expect(
      parsePollSpec({ question: "q", options: ["a"], allowAddingOptions: true }).options,
    ).toEqual(["a"]);
    expect(
      parsePollSpec({ ...base, type: "quiz", correctOptions: [2], explanation: "c!" }),
    ).toMatchObject({
      correctOptions: [2],
      explanation: "c!",
    });
  });
});

describe("pollSpecFromTool", () => {
  it("maps the tool's names and durations", () => {
    expect(
      pollSpecFromTool({
        bot: "my_bot",
        question: "q",
        options: ["a", "b"],
        chat_id: -100,
        multiple_answers: true,
        close_after: "2h",
        min_answers: 3,
        notify_votes: true,
        hide_results_until_closed: true,
      }),
    ).toEqual({
      question: "q",
      options: ["a", "b"],
      type: "regular",
      chatId: -100,
      multipleAnswers: true,
      closeAfterMs: 7_200_000,
      minAnswers: 3,
      notifyVotes: true,
      hideResultsUntilClosed: true,
    });
    expect(
      pollSpecFromTool({ question: "q", options: ["a", "b"], close_after: 90 }).closeAfterMs,
    ).toBe(90_000);
    expect(() => pollSpecFromTool({ question: "q", options: ["a", "b"], colour: 1 })).toThrow(
      /unknown poll setting: colour/,
    );
  });

  it("reads durations with m as minutes", () => {
    expect(parsePollDuration("30m")).toBe(1_800_000);
    expect(parsePollDuration("1w")).toBe(604_800_000);
    expect(() => parsePollDuration("soon")).toThrow(/span/);
  });
});
