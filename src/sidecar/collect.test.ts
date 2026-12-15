import { describe, expect, it } from "vitest";
import type { Formatted } from "../shared/format.js";
import { answerText, Collection, splitKeepingEntities } from "./collect.js";

const recipients = [
  { sessionId: "s-a", identity: "id-a", name: "alpha" },
  { sessionId: "s-b", identity: "id-b", name: "beta" },
  { sessionId: "s-c", identity: "id-c", name: "qa" },
];

const plain = (text: string, files?: string[]) => ({
  formatted: { text, entities: [] },
  ...(files !== undefined && { files }),
});

describe("Collection", () => {
  it("keeps answers, passes and skips, and counts them in the last line", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    expect(c.progressLine()).toBe("0 of 3 answered; waiting for alpha, beta, qa.");
    expect(c.answer({ sessionId: "s-a", model: "opus-x" }, plain("looks good"))).toBe("kept");
    expect(c.answer({ sessionId: "s-b" }, plain("  "))).toBe("passed");
    expect(c.progressLine()).toBe("2 of 3 answered; beta passed; waiting for qa.");
    expect(c.complete).toBe(false);
    expect(c.skip("s-c", "away")).toBe(true);
    expect(c.complete).toBe(true);
    expect(c.progressLine()).toBe("2 of 3 answered; beta passed; qa skipped (away).");
    expect(c.answer({ sessionId: "s-x" }, plain("hi"))).toBe("not-a-recipient");
  });

  it("says all answered once everyone did", () => {
    const c = new Collection("fo-1", "reviewer", recipients.slice(0, 2));
    c.answer({ sessionId: "s-a" }, plain("one"));
    c.answer({ sessionId: "s-b" }, plain("two"));
    expect(c.progressLine()).toBe("All 2 answered.");
  });

  it("names the holders that did not answer by the deadline", () => {
    const c = new Collection("mc-1", "reviewer", recipients);
    c.answer({ sessionId: "s-a" }, plain("ok"));
    expect(c.expire()).toEqual(["beta", "qa"]);
    expect(c.complete).toBe(true);
    expect(c.progressLine()).toBe("1 of 3 answered; beta, qa did not answer in time.");
    expect(c.skip("s-b", "detached")).toBe(false);
  });

  it("finds a holder by identity under another harness session, and takes a skipped one back", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    c.skip("s-c", "out of usage");
    expect(c.answer({ sessionId: "s-c2", identity: "id-c" }, plain("back"))).toBe("kept");
    expect(c.progressLine()).toBe("1 of 3 answered; waiting for alpha, beta.");
  });

  it("adds a holder's second answer to its first, and ignores a pass after an answer", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    c.answer({ sessionId: "s-a" }, plain("first"));
    c.answer({ sessionId: "s-a" }, plain(""));
    c.answer({ sessionId: "s-a" }, plain("second"));
    expect(c.text()).toBe("alpha\nfirst\n\nsecond\n\n1 of 3 answered; waiting for beta, qa.");
  });

  it("counts an answer with files only, and names the files under its entry", () => {
    const c = new Collection("mc-1", "reviewer", recipients);
    expect(c.answer({ sessionId: "s-a" }, plain("", ["report.pdf"]))).toBe("kept");
    c.answer({ sessionId: "s-b" }, plain("see these", ["a.png", "b.png"]));
    c.renameFiles("s-b", ["a.png", "b (2).png"]);
    expect(c.text()).toBe(
      "alpha\nFiles: report.pdf\n\nbeta\nsee these\nFiles: a.png, b (2).png\n\n2 of 3 answered; waiting for qa.",
    );
  });

  it("keeps each answer's own formatting as entities, behind the italic attribution", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    c.answer(
      { sessionId: "s-b", model: "sonnet-y" },
      { formatted: answerText("a **b** <c>", "markdown") },
    );
    c.answer({ sessionId: "s-a" }, { formatted: answerText("<i>ok</i> &amp; done", "html") });
    const [only, ...rest] = c.render();
    expect(rest).toEqual([]);
    expect(only?.text).toBe(
      "beta · sonnet-y\na b <c>\n\nalpha\nok & done\n\n2 of 3 answered; waiting for qa.",
    );
    const at = (text: string) => only?.text.indexOf(text) ?? -1;
    expect(only?.entities).toEqual([
      { type: "italic", offset: 0, length: "beta · sonnet-y".length },
      { type: "bold", offset: at("b <c>"), length: 1 },
      { type: "italic", offset: at("alpha"), length: "alpha".length },
      { type: "italic", offset: at("ok &"), length: 2 },
    ]);
  });

  it("falls back to the text of formatting that is not valid", () => {
    expect(answerText("<b>open", "html")).toEqual({ text: "open", entities: [] });
  });

  it("goes on in another message past the length limit, and the first stays as answers come", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    c.answer({ sessionId: "s-a" }, plain("x".repeat(60)));
    c.answer({ sessionId: "s-b" }, plain(`${"y".repeat(50)}\n${"z".repeat(50)}`));
    const chunks = c.render(100);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(100);
    }
    const joined = chunks.map((chunk) => chunk.text).join("");
    expect(joined).toContain("x".repeat(60));
    expect(joined).toContain("y".repeat(50));
    expect(joined).toContain("z".repeat(50));
    expect(chunks.at(-1)?.text.endsWith("2 of 3 answered; waiting for qa.")).toBe(true);
    const first = chunks[0]?.text;
    c.answer({ sessionId: "s-c" }, plain("late"));
    expect(c.render(100)[0]?.text).toBe(first);
  });
});

describe("splitKeepingEntities", () => {
  it("breaks outside entities, even where a closer line end would cut one", () => {
    // A bold run over a line end, near the limit: the break goes before it.
    const text = `${"a".repeat(30)} ${"b".repeat(10)}\n${"c".repeat(10)} ${"d".repeat(30)}`;
    const bold = text.indexOf("b");
    const formatted: Formatted = {
      text,
      entities: [{ type: "bold", offset: bold, length: 21 }],
    };
    const parts = splitKeepingEntities(formatted, 50);
    for (const part of parts) {
      expect(part.text.length).toBeLessThanOrEqual(50);
      for (const entity of part.entities) {
        expect(entity.offset + entity.length).toBeLessThanOrEqual(part.text.length);
      }
    }
    expect(parts[0]?.text).toBe("a".repeat(30));
    expect(parts[1]?.entities).toEqual([{ type: "bold", offset: 0, length: 21 }]);
  });

  it("cuts an entity longer than a message into two that keep its formatting", () => {
    const formatted: Formatted = {
      text: "x".repeat(150),
      entities: [{ type: "code", offset: 0, length: 150 }],
    };
    const parts = splitKeepingEntities(formatted, 100);
    expect(parts.map((part) => part.text.length)).toEqual([100, 50]);
    expect(parts.map((part) => part.entities)).toEqual([
      [{ type: "code", offset: 0, length: 100 }],
      [{ type: "code", offset: 0, length: 50 }],
    ]);
  });
});
