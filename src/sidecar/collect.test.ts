import { describe, expect, it } from "vitest";
import { Collection } from "./collect.js";

const recipients = [
  { sessionId: "s-a", identity: "id-a", name: "alpha" },
  { sessionId: "s-b", identity: "id-b", name: "beta" },
  { sessionId: "s-c", identity: "id-c", name: "qa" },
];

describe("Collection", () => {
  it("keeps answers, passes and skips, and counts them in the last line", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    expect(c.progressLine()).toBe("0 of 3 answered; waiting for alpha, beta, qa.");
    expect(c.answer({ sessionId: "s-a", model: "opus-x" }, "looks good")).toBe("kept");
    expect(c.answer({ sessionId: "s-b" }, "  ")).toBe("passed");
    expect(c.progressLine()).toBe("2 of 3 answered; beta passed; waiting for qa.");
    expect(c.complete).toBe(false);
    expect(c.skip("s-c", "away")).toBe(true);
    expect(c.complete).toBe(true);
    expect(c.progressLine()).toBe("2 of 3 answered; beta passed; qa skipped (away).");
    expect(c.answer({ sessionId: "s-x" }, "hi")).toBe("not-a-recipient");
  });

  it("says all answered once everyone did", () => {
    const c = new Collection("fo-1", "reviewer", recipients.slice(0, 2));
    c.answer({ sessionId: "s-a" }, "one");
    c.answer({ sessionId: "s-b" }, "two");
    expect(c.progressLine()).toBe("All 2 answered.");
  });

  it("finds a holder by identity under another harness session, and takes a skipped one back", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    c.skip("s-c", "out of usage");
    expect(c.answer({ sessionId: "s-c2", identity: "id-c" }, "back")).toBe("kept");
    expect(c.progressLine()).toBe("1 of 3 answered; waiting for alpha, beta.");
  });

  it("adds a holder's second answer to its first, and ignores a pass after an answer", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    c.answer({ sessionId: "s-a" }, "first");
    c.answer({ sessionId: "s-a" }, "");
    c.answer({ sessionId: "s-a" }, "second");
    expect(c.text()).toBe("alpha\nfirst\n\nsecond\n\n1 of 3 answered; waiting for beta, qa.");
  });

  it("renders each answer under its attribution, in the order they came, as plain text and HTML", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    c.answer({ sessionId: "s-b", model: "sonnet-y" }, "a <b> & c");
    c.answer({ sessionId: "s-a" }, "ok");
    const [only, ...rest] = c.render();
    expect(rest).toEqual([]);
    expect(only?.plain).toBe(
      "beta · sonnet-y\na <b> & c\n\nalpha\nok\n\n2 of 3 answered; waiting for qa.",
    );
    expect(only?.html).toBe(
      "<i>beta · sonnet-y</i>\na &lt;b&gt; &amp; c\n\n<i>alpha</i>\nok\n\n2 of 3 answered; waiting for qa.",
    );
  });

  it("goes on in another message past the length limit, splitting a long answer", () => {
    const c = new Collection("fo-1", "reviewer", recipients);
    c.answer({ sessionId: "s-a" }, "x".repeat(60));
    c.answer({ sessionId: "s-b" }, `${"y".repeat(50)}\n${"z".repeat(50)}`);
    const chunks = c.render(100);
    for (const chunk of chunks) {
      expect(chunk.plain.length).toBeLessThanOrEqual(100);
    }
    const joined = chunks.map((chunk) => chunk.plain).join("");
    expect(joined).toContain("x".repeat(60));
    expect(joined).toContain("y".repeat(50));
    expect(joined).toContain("z".repeat(50));
    expect(chunks.at(-1)?.plain.endsWith("2 of 3 answered; waiting for qa.")).toBe(true);
    // The first message keeps its text as later answers come.
    const first = chunks[0]?.plain;
    c.answer({ sessionId: "s-c" }, "late");
    expect(c.render(100)[0]?.plain).toBe(first);
  });
});
