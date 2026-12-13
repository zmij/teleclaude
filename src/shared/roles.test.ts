import { describe, expect, it } from "vitest";
import {
  checkRoles,
  DEFAULT_ROLES,
  effectiveRoles,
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
});
