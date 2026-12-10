import { describe, expect, it } from "vitest";
import {
  appendText,
  DRAFT_INTERVAL_MS,
  DRAFT_MAX_TEXT,
  DRAFT_MIN_GROWTH,
  DRAFT_REFRESH_MS,
  draftDue,
  draftIdFor,
  draftText,
  newDraft,
  promptMatches,
  startStep,
} from "../hooks/drafts.js";

const target = { bot: "test_bot", chatId: 41 };

/** A draft as the plugin keeps it after sending `text` at `at`. */
function sent(text: string, at: number) {
  const state = newDraft("turn-1", target);
  appendText(state, text);
  state.sentText = text;
  state.sentAt = at;
  return state;
}

describe("draft streaming", () => {
  it("names a turn's draft with a stable positive 32-bit id", () => {
    const id = draftIdFor("turn-1");
    expect(id).toBe(draftIdFor("turn-1"));
    expect(id).not.toBe(draftIdFor("turn-2"));
    for (const turn of ["", "a", "turn-1", "x".repeat(500)]) {
      const value = draftIdFor(turn);
      expect(value).toBeGreaterThan(0);
      expect(value).toBeLessThanOrEqual(2 ** 31 - 1);
    }
  });

  it("sends the first text at once, nothing while there is none", () => {
    const state = newDraft("turn-1", target);
    expect(draftDue(state, 1_000_000)).toBe(false);
    appendText(state, "   ");
    expect(draftDue(state, 1_000_000)).toBe(false);
    appendText(state, "reading");
    expect(draftDue(state, 1_000_000)).toBe(true);
  });

  it("throttles updates: at most one per interval, and only on meaningful growth", () => {
    const now = 1_000_000;
    const state = sent("reading store.ts", now);
    appendText(state, "x".repeat(DRAFT_MIN_GROWTH));
    // Too soon, however much was added.
    expect(draftDue(state, now + DRAFT_INTERVAL_MS - 1)).toBe(false);
    expect(draftDue(state, now + DRAFT_INTERVAL_MS)).toBe(true);

    const small = sent("reading store.ts", now);
    appendText(small, " ok");
    expect(draftDue(small, now + DRAFT_INTERVAL_MS)).toBe(false);
    // A finished line, or the end of a step, sends what there is.
    expect(draftDue(small, now + DRAFT_INTERVAL_MS, true)).toBe(true);
    appendText(small, "\n");
    expect(draftDue(small, now + DRAFT_INTERVAL_MS)).toBe(true);
  });

  it("refreshes an unchanged draft before Telegram drops it", () => {
    const now = 1_000_000;
    const state = sent("running the tests", now);
    expect(draftDue(state, now + DRAFT_REFRESH_MS - 1)).toBe(false);
    expect(draftDue(state, now + DRAFT_REFRESH_MS)).toBe(true);
  });

  it("sends nothing once stopped or while an update is on its way", () => {
    const state = newDraft("turn-1", target);
    appendText(state, "working");
    state.inFlight = true;
    expect(draftDue(state, 1_000_000)).toBe(false);
    state.inFlight = false;
    state.stopped = true;
    expect(draftDue(state, 1_000_000, true)).toBe(false);
  });

  it("starts each step's text on a new paragraph", () => {
    const state = newDraft("turn-1", target);
    startStep(state);
    expect(state.text).toBe("");
    appendText(state, "reading store.ts\n");
    startStep(state);
    appendText(state, "running the tests");
    expect(state.text).toBe("reading store.ts\n\nrunning the tests");
    startStep(state);
    startStep(state);
    expect(state.text).toBe("reading store.ts\n\nrunning the tests\n\n");
  });

  it("keeps the tail of text longer than Telegram takes", () => {
    expect(draftText("  short  ")).toBe("short");
    const long = `${"a".repeat(DRAFT_MAX_TEXT)}END`;
    const shown = draftText(long);
    expect(shown.length).toBe(DRAFT_MAX_TEXT);
    expect(shown.startsWith("…")).toBe(true);
    expect(shown.endsWith("END")).toBe(true);
  });

  it("matches the turn to the Telegram prompt the plugin submitted", () => {
    const prompt = "Telegram message to @test_bot from Ann (owner) in a private chat:\n\nhi";
    expect(promptMatches(prompt, prompt)).toBe(true);
    expect(promptMatches(`queued before\n\n${prompt}`, prompt)).toBe(true);
    expect(promptMatches("something the person typed", prompt)).toBe(false);
    expect(promptMatches("", "")).toBe(false);
  });
});
