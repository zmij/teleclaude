import { describe, expect, it } from "vitest";
import {
  type Guidance,
  guidanceText,
  handedRoleLine,
  hasGuidance,
  mergeTools,
  readGuidance,
  readRoleInstructions,
  roleStanding,
  ruleMatches,
  toolVerdict,
} from "../hooks/role-guidance.js";

const NONE = { allow: [], deny: [] };

describe("role guidance in the plugin (#255)", () => {
  it("reads the switchboard's guidance, dropping what is not", () => {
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

  it("reads the instructions of roles whose work was handed to a session, dropping what is not", () => {
    expect(readRoleInstructions(undefined).size).toBe(0);
    expect(readRoleInstructions("held").size).toBe(0);
    const found = readRoleInstructions({
      held: "Mind the tests.",
      "front-desk": "Answer.",
      Bad: "x",
      empty: "  ",
      number: 3,
      long: "y".repeat(30_000),
    });
    expect([...found.keys()]).toEqual(["held", "front-desk", "long"]);
    expect(found.get("long")).toHaveLength(20_000);
  });

  it("tells a held role with instructions from one without, and from one not held", () => {
    const guidance: Guidance = {
      roles: [{ role: "dev", instructions: "Ship it." }, { role: "bare" }],
      tools: NONE,
    };
    expect(roleStanding(guidance, "dev")).toBe("held");
    expect(roleStanding(guidance, "bare")).toBe("held-bare");
    expect(roleStanding(guidance, "reviewer")).toBe("handed");
    expect(roleStanding(undefined, "dev")).toBe("unknown");
  });

  it("names the role and its instructions on the first handed work", () => {
    const line = handedRoleLine("held", "Mind the tests.");
    expect(line).toContain("does not hold the held role");
    expect(line).toContain("Mind the tests.");
  });

  it("renders a handed role's instructions, but not a role the session holds, and no tool rules for it", () => {
    const guidance: Guidance = {
      roles: [{ role: "coder", instructions: "Code." }],
      tools: NONE,
      handed: [
        { role: "held", instructions: "Mind the tests." },
        { role: "coder", instructions: "Code again." },
      ],
    };
    expect(
      hasGuidance({ roles: [], tools: NONE, handed: [{ role: "held", instructions: "x" }] }),
    ).toBe(true);
    const text = guidanceText([["bot", guidance]]) ?? "";
    expect(text).toContain(
      'As the held role (as_role="held"), for its work handed to this session',
    );
    expect(text).toContain("Mind the tests.");
    expect(text).not.toContain("Code again.");
    expect(text).not.toContain("Tools");
  });
});
