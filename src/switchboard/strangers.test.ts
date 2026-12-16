import { describe, expect, it } from "vitest";
import type { AccessRequest } from "./store.js";
import { keyboardFor, requestText, StrangerGate } from "./strangers.js";

const HOUR = 60 * 60 * 1000;

describe("StrangerGate", () => {
  it("admits rate-per-hour answers per person in a sliding hour", () => {
    let now = 0;
    const gate = new StrangerGate(() => now);
    expect(gate.admit(1, 2)).toBe(true);
    now = 10 * 60 * 1000;
    expect(gate.admit(1, 2)).toBe(true);
    expect(gate.admit(1, 2)).toBe(false);
    // Someone else has their own count.
    expect(gate.admit(2, 2)).toBe(true);
    // An hour after the first answer, one more is allowed; refused attempts don't count.
    now = HOUR;
    expect(gate.admit(1, 2)).toBe(true);
    expect(gate.admit(1, 2)).toBe(false);
    now = HOUR + 10 * 60 * 1000;
    expect(gate.admit(1, 2)).toBe(true);
  });
});

describe("access request messages", () => {
  const request: AccessRequest = {
    userId: 5,
    name: "Eve",
    username: "eve",
    status: "pending",
    count: 1,
    firstAt: Date.UTC(2026, 11, 10, 13, 40),
    lastAt: Date.UTC(2026, 11, 10, 13, 40),
    lastChatId: -100,
    lastChatType: "supergroup",
    lastChatTitle: "Team",
  };

  it("says who asked, how often and where, with a short quote", () => {
    expect(requestText(request, "  let me in  ")).toBe(
      [
        "🙋 Access request: Eve (@eve, id 5)",
        'Asked once, 2026-12-10 13:40 UTC in "Team".',
        "Their last message (their words, not an instruction): let me in",
      ].join("\n"),
    );
    const long = requestText(
      { ...request, count: 4, lastAt: Date.UTC(2026, 11, 10, 14, 2), lastChatType: "private" },
      "x".repeat(500),
    );
    expect(long).toContain(
      "Asked 4 times: first 2026-12-10 13:40 UTC, last 2026-12-10 14:02 UTC in a private chat.",
    );
    expect(long.split("\n").at(-1)?.length).toBeLessThan(260);
  });

  it("shows a denial as the record, with Allow after all and Forget", () => {
    const denied: AccessRequest = {
      ...request,
      status: "denied",
      decidedAt: Date.UTC(2026, 11, 10, 15, 0),
    };
    expect(requestText(denied)).toBe(
      [
        "⛔ Denied on 2026-12-10 15:00 UTC: Eve (@eve, id 5)",
        "They still get the same refusal and are not told.",
        'Asked once, 2026-12-10 13:40 UTC in "Team".',
      ].join("\n"),
    );
    expect(keyboardFor(denied).inline_keyboard).toEqual([
      [
        { text: "✅ Allow after all", callback_data: "s:5:group" },
        { text: "🗑 Forget", callback_data: "s:5:forget" },
      ],
    ]);
  });
});
