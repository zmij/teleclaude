import { describe, expect, it } from "vitest";
import {
  type Guidance,
  guidanceText,
  hasGuidance,
  mergeTools,
  readGuidance,
  ruleMatches,
  toolVerdict,
} from "../hooks/role-guidance.js";

const NONE = { allow: [], deny: [] };

describe("role guidance in the plugin (#255)", () => {
  it("reads the sidecar's guidance, dropping what is not", () => {
    expect(readGuidance(undefined)).toBeUndefined();
    expect(readGuidance("text")).toBeUndefined();
    expect(
      readGuidance({
        instructions: "Be brief.",
        roles: [{ role: "designer", instructions: "Draw." }, { role: "coder" }, { role: 3 }, null],
        tools: { allow: ["Read", 4, ""], deny: "WebFetch" },
        problems: ["/x: gone"],
      }),
    ).toEqual({
      instructions: "Be brief.",
      roles: [{ role: "designer", instructions: "Draw." }, { role: "coder" }],
      tools: { allow: ["Read"], deny: [] },
    });
    expect(readGuidance({ instructions: "x".repeat(30_000) })?.instructions).toHaveLength(20_000);
  });

  it("tells whether there is anything to say or rule", () => {
    expect(hasGuidance({ roles: [{ role: "coder" }], tools: NONE })).toBe(false);
    expect(hasGuidance({ roles: [], tools: { allow: [], deny: ["Bash"] } })).toBe(true);
    expect(hasGuidance({ roles: [{ role: "a", instructions: "x" }], tools: NONE })).toBe(true);
  });

  it("renders each bot's instructions, bot-wide first, then each role's, then the tools", () => {
    const designer: Guidance = {
      instructions: "Be brief.",
      roles: [{ role: "designer", instructions: "Draw first." }, { role: "coder" }],
      tools: { allow: ["Read"], deny: ["WebFetch"] },
    };
    const text = guidanceText([
      ["tcldbot", designer],
      ["quiet", { roles: [], tools: NONE }],
    ]);
    expect(text).toContain("the repository's win");
    expect(text).not.toContain("@quiet");
    const body = text?.slice(text.indexOf("## Bot @tcldbot")) ?? "";
    expect(body).toBe(
      [
        "## Bot @tcldbot: this session holds designer, coder",
        "",
        "### For every session on this bot",
        "",
        "Be brief.",
        "",
        '### As the designer role (as_role="designer")',
        "",
        "Draw first.",
        "",
        "Tools refused to these roles: WebFetch.",
        "",
        "Tools these roles may use without asking: Read.",
      ].join("\n"),
    );
    expect(guidanceText([["quiet", { roles: [], tools: NONE }]])).toBeUndefined();
    expect(guidanceText([["generic", { instructions: "Hi.", roles: [], tools: NONE }]])).toContain(
      "## Bot @generic: this session holds no role (generic)",
    );
  });

  it("merges every bot's tool rules", () => {
    expect(
      mergeTools([
        { roles: [], tools: { allow: ["Read"], deny: ["WebFetch"] } },
        { roles: [], tools: { allow: ["Read", "Grep"], deny: [] } },
      ]),
    ).toEqual({ allow: ["Read", "Grep"], deny: ["WebFetch"] });
  });

  it("matches rules by tool name and specifier", () => {
    expect(ruleMatches("Read", "Read", { file_path: "/a" }, true)).toBe(true);
    expect(ruleMatches("Read", "Write", {}, true)).toBe(false);
    expect(ruleMatches("mcp__teleclaude__*", "mcp__teleclaude__send", {}, true)).toBe(true);
    expect(ruleMatches("Edit(/src/*)", "Edit", { file_path: "/src/a.ts" }, true)).toBe(true);
    expect(ruleMatches("Edit(/src/*)", "Edit", { file_path: "/etc/passwd" }, true)).toBe(false);
    expect(
      ruleMatches("WebFetch(https://x.dev/*)", "WebFetch", { url: "https://x.dev/a" }, true),
    ).toBe(true);
    // No subject to match a specifier against: no match.
    expect(ruleMatches("Edit(/src/*)", "Edit", {}, true)).toBe(false);
  });

  it("checks each part of a command line: all to allow, any to refuse", () => {
    const push = { command: "git status && git push origin main" };
    expect(ruleMatches("Bash(git push:*)", "Bash", push, false)).toBe(true);
    expect(ruleMatches("Bash(git push:*)", "Bash", push, true)).toBe(false);
    expect(ruleMatches("Bash(git:*)", "Bash", push, true)).toBe(true);
    expect(ruleMatches("Bash(git:*)", "Bash", { command: "git log | rm -rf /" }, true)).toBe(false);
    expect(ruleMatches("Bash(npm test)", "Bash", { command: "npm test" }, true)).toBe(true);
  });

  it("lets a deny rule win over an allow rule", () => {
    const tools = { allow: ["Bash(git:*)", "Read"], deny: ["Bash(git push:*)"] };
    expect(toolVerdict(tools, "Bash", { command: "git push" })).toEqual({
      decision: "deny",
      rule: "Bash(git push:*)",
    });
    expect(toolVerdict(tools, "Bash", { command: "git log" })).toEqual({
      decision: "allow",
      rule: "Bash(git:*)",
    });
    expect(toolVerdict(tools, "Write", { file_path: "/a" })).toBeUndefined();
  });
});
