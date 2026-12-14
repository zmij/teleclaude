import { describe, expect, it } from "vitest";
import {
  checkRoles,
  DEFAULT_ROLES,
  effectiveRoles,
  FRONT_DESK_INSTRUCTIONS,
  guidanceFor,
  instructionFiles,
  parseRoleList,
  type RolesConfig,
  rolesText,
} from "./roles.js";

const DESIGNER: RolesConfig = {
  default: "designer",
  defined: new Map([
    ["front-desk", { dispatch: "one-active" }],
    ["designer", { dispatch: "all" }],
  ]),
};

describe("roles", () => {
  it("holds the set roles, else (none set or cleared) the bot's default", () => {
    expect(effectiveRoles(undefined)).toEqual([]);
    expect(effectiveRoles(undefined, DESIGNER)).toEqual(["designer"]);
    expect(effectiveRoles([], DESIGNER)).toEqual(["designer"]);
    expect(effectiveRoles(["front-desk"], DESIGNER)).toEqual(["front-desk"]);
  });

  it("splits given roles into defined and undefined ones, dropping generic and repeats", () => {
    expect(checkRoles(["front-desk", "generic", "coder", "front-desk"], DEFAULT_ROLES)).toEqual({
      kept: ["front-desk"],
      undefinedRoles: ["coder"],
    });
  });

  it("shows no role as generic", () => {
    expect(rolesText([])).toBe("generic");
    expect(rolesText(["front-desk", "designer"])).toBe("front-desk, designer");
  });

  it("parses a comma-separated list, refusing what is not a role's name", () => {
    expect(parseRoleList("")).toEqual([]);
    expect(parseRoleList("front-desk, designer")).toEqual(["front-desk", "designer"]);
    expect(() => parseRoleList("Front Desk")).toThrow(/is not a role name/);
  });

  describe("guidance (#255)", () => {
    const CONFIGURED: RolesConfig = {
      default: "generic",
      instructions: { text: "Be brief." },
      defined: new Map([
        ["front-desk", { dispatch: "one-active" }],
        [
          "designer",
          {
            dispatch: "all",
            instructions: { file: "/cfg/designer.md" },
            tools: { allow: ["Read", "Bash(git status:*)"], deny: ["WebFetch"] },
          },
        ],
        [
          "coder",
          {
            dispatch: "all",
            instructions: { text: "Write tests." },
            tools: { allow: ["Read"], deny: ["Bash(git push:*)"] },
          },
        ],
      ]),
    };
    const files: Record<string, string> = { "/cfg/designer.md": "Draw first." };
    const read = (file: string): string => {
      const text = files[file];
      if (text === undefined) {
        throw new Error("no such file");
      }
      return text;
    };

    it("gives generic only the bot-wide instructions", () => {
      expect(guidanceFor([], CONFIGURED, read)).toEqual({
        instructions: "Be brief.",
        roles: [],
        tools: { allow: [], deny: [] },
      });
    });

    it("adds each role's instructions in order, and their tool rules together", () => {
      expect(guidanceFor(["designer", "coder"], CONFIGURED, read)).toEqual({
        instructions: "Be brief.",
        roles: [
          { role: "designer", instructions: "Draw first." },
          { role: "coder", instructions: "Write tests." },
        ],
        tools: {
          allow: ["Read", "Bash(git status:*)"],
          deny: ["WebFetch", "Bash(git push:*)"],
        },
      });
    });

    it("gives the front desk built-in instructions unless the config has its own", () => {
      expect(guidanceFor(["front-desk"], DEFAULT_ROLES, read)).toEqual({
        roles: [{ role: "front-desk", instructions: FRONT_DESK_INSTRUCTIONS }],
        tools: { allow: [], deny: [] },
      });
      const own: RolesConfig = {
        default: "generic",
        defined: new Map([
          ["front-desk", { dispatch: "one-active", instructions: { text: "Triage only." } }],
        ]),
      };
      expect(guidanceFor(["front-desk"], own, read).roles).toEqual([
        { role: "front-desk", instructions: "Triage only." },
      ]);
    });

    it("leaves out a file it can't read, naming it", () => {
      const missing: RolesConfig = { ...CONFIGURED, instructions: { file: "/cfg/gone.md" } };
      const guidance = guidanceFor(["coder"], missing, read);
      expect(guidance.instructions).toBeUndefined();
      expect(guidance.problems).toEqual(["/cfg/gone.md: no such file"]);
    });

    it("lists the instruction files the roles name", () => {
      expect(instructionFiles(CONFIGURED)).toEqual(["/cfg/designer.md"]);
      expect(instructionFiles(DEFAULT_ROLES)).toEqual([]);
    });
  });
});
