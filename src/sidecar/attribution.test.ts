import { describe, expect, it } from "vitest";
import { formatText } from "../shared/format.js";
import { attributionLine, withAttribution, withAttributionPlain } from "./attribution.js";

describe("attributionLine", () => {
  it("names the session and model, with reply for an answer", () => {
    expect(attributionLine("design", "opus", true)).toBe("design · opus reply");
    expect(attributionLine("design", "opus", false)).toBe("design · opus");
  });

  it("names the session only without a model", () => {
    expect(attributionLine("design", undefined, true)).toBe("design reply");
    expect(attributionLine("design", "  ", false)).toBe("design");
  });

  it("keeps each part on one line and short", () => {
    expect(attributionLine("a\nb", "x\ty", false)).toBe("a b · x y");
    const long = "n".repeat(100);
    expect(attributionLine(long, undefined, false)).toBe(`${"n".repeat(63)}…`);
  });
});

describe("withAttribution", () => {
  it("puts the line in italics first and moves the text's entities past it", () => {
    const formatted = formatText("**bold** text", "markdown");
    const result = withAttribution(formatted, "alpha · opus reply");
    expect(result.text).toBe("alpha · opus reply\nbold text");
    expect(result.entities).toEqual([
      { type: "italic", offset: 0, length: "alpha · opus reply".length },
      { type: "bold", offset: "alpha · opus reply\n".length, length: 4 },
    ]);
  });

  it("is the same for html and plain posts, with no markup to escape", () => {
    const line = "a<b>_c_ · m";
    const html = withAttribution(formatText("<i>x</i>", "html"), line);
    expect(html.text).toBe(`${line}\nx`);
    expect(html.entities[0]).toEqual({ type: "italic", offset: 0, length: line.length });
    const plain = withAttribution(formatText("x", "plain"), line);
    expect(plain).toEqual({
      text: `${line}\nx`,
      entities: [{ type: "italic", offset: 0, length: line.length }],
    });
  });

  it("counts offsets in UTF-16 units, as Telegram does", () => {
    const line = "🤖 bot";
    const result = withAttribution(formatText("**x**", "markdown"), line);
    expect(result.entities[1]?.offset).toBe(line.length + 1);
    expect(line.length).toBe(6);
  });

  it("makes the line the whole text of an empty caption, and changes nothing without one", () => {
    expect(withAttribution({ text: "", entities: [] }, "a")).toEqual({
      text: "a",
      entities: [{ type: "italic", offset: 0, length: 1 }],
    });
    const formatted = formatText("x", "plain");
    expect(withAttribution(formatted, undefined)).toBe(formatted);
  });
});

describe("withAttributionPlain", () => {
  it("puts the line first in plain text", () => {
    expect(withAttributionPlain("hi", "a · m")).toBe("a · m\nhi");
    expect(withAttributionPlain("hi", undefined)).toBe("hi");
  });
});
