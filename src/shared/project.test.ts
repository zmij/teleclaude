import { describe, expect, it } from "vitest";
import { parseProjectFile } from "./project.js";

describe("parseProjectFile", () => {
  it("reads commands from the frontmatter and instructions from the body", () => {
    const text = [
      "---",
      "commands:",
      "  deploy:",
      "    description: Deploy the staging build",
      "  hours:",
      "    description: When the developer is around",
      "    response: Usually 10 to 18 CET.",
      "---",
      "<!-- a note for people -->",
      "- Greetings: answer briefly.",
      "",
    ].join("\n");

    expect(parseProjectFile(text, "teleclaude.md")).toEqual({
      commands: {
        deploy: { description: "Deploy the staging build" },
        hours: { description: "When the developer is around", response: "Usually 10 to 18 CET." },
      },
      instructions: "- Greetings: answer briefly.",
    });
  });

  it("treats a file without frontmatter as instructions only", () => {
    expect(parseProjectFile("Be brief.\n", "f")).toEqual({
      commands: {},
      instructions: "Be brief.",
    });
    expect(parseProjectFile("<!-- only notes -->\n", "f")).toEqual({ commands: {} });
  });

  it("accepts empty frontmatter", () => {
    expect(parseProjectFile("---\n---\nHi\n", "f")).toEqual({ commands: {}, instructions: "Hi" });
  });

  it("refuses bad frontmatter with the file named", () => {
    expect(() => parseProjectFile("---\nmodel: haiku\n---\n", "f")).toThrow(
      /f: unknown frontmatter key\(s\): model/,
    );
    expect(() =>
      parseProjectFile("---\ncommands:\n  status:\n    description: x\n---\n", "f"),
    ).toThrow(/\/status is one of teleclaude's own commands/);
    expect(() =>
      parseProjectFile("---\ncommands:\n  Bad-Name: {description: x}\n---\n", "f"),
    ).toThrow(/command names/);
    expect(() => parseProjectFile("---\n[unclosed\n---\n", "f")).toThrow(/not valid YAML/);
    expect(() => parseProjectFile("x".repeat(70 * 1024), "f")).toThrow(/larger than 64 KiB/);
  });
});
