import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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

  it("resolves a command's photo against the project directory", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-project-"));
    try {
      await writeFile(path.join(dir, "banner.png"), "png");
      const text = "---\ncommands:\n  start: { description: Hi, photo: banner.png }\n---\n";
      expect(parseProjectFile(text, "f", dir).commands.start).toEqual({
        description: "Hi",
        photo: path.join(dir, "banner.png"),
      });
      expect(() => parseProjectFile(text, "f")).toThrow(/must be an absolute path/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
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

  it("ignores unknown frontmatter keys with a warning", () => {
    expect(parseProjectFile("---\nmodel: haiku\n---\nHi\n", "f")).toEqual({
      commands: {},
      instructions: "Hi",
      warnings: ['f frontmatter: ignored unknown key "model" (written for a newer teleclaude?)'],
    });
  });

  it("refuses bad frontmatter with the file named", () => {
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
