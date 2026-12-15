import { describe, expect, it } from "vitest";
import type { SessionFacts } from "./session-facts.js";
import {
  conditionText,
  meets,
  parseFilter,
  roleFitIssues,
  roleFitKey,
  roleFitText,
} from "./session-filter.js";

const MAC: SessionFacts = {
  os: "darwin",
  arch: "arm64",
  harness: "claude-code 2.1.347",
  mode: "headless",
  service: "launchd",
  model: "claude-opus-5-5",
  capabilities: ["xcode"],
};

describe("parseFilter", () => {
  it("takes conditions separated by commas, or a list, with alternatives", () => {
    expect(parseFilter("os=darwin, capability=xcode", "f")).toEqual([
      { key: "os", values: ["darwin"] },
      { key: "capability", values: ["xcode"] },
    ]);
    expect(parseFilter(["OS=Linux|darwin", "mode=headless"], "f")).toEqual([
      { key: "os", values: ["linux", "darwin"] },
      { key: "mode", values: ["headless"] },
    ]);
    expect(conditionText({ key: "os", values: ["linux", "darwin"] })).toBe("os=linux|darwin");
  });

  it("refuses unknown keys, missing values and empty filters", () => {
    expect(() => parseFilter("cpu=fast", "roles.dev.require")).toThrow(
      /roles\.dev\.require: "cpu" is not a key/,
    );
    expect(() => parseFilter("os", "f")).toThrow(/is not a condition/);
    expect(() => parseFilter("os=", "f")).toThrow(/needs a value/);
    expect(() => parseFilter("os=a b", "f")).toThrow(/needs a value/);
    expect(() => parseFilter("", "f")).toThrow(/names no condition/);
    expect(() => parseFilter(3, "f")).toThrow(/must be conditions/);
  });
});

describe("meets", () => {
  it("compares facts without case, the harness also by its name alone", () => {
    expect(meets({ key: "os", values: ["darwin"] }, MAC)).toBe(true);
    expect(meets({ key: "os", values: ["linux"] }, MAC)).toBe(false);
    expect(meets({ key: "harness", values: ["claude-code"] }, MAC)).toBe(true);
    expect(meets({ key: "harness", values: ["claude-code 2.1.347"] }, MAC)).toBe(true);
    expect(meets({ key: "capability", values: ["codex", "xcode"] }, MAC)).toBe(true);
    expect(meets({ key: "capability", values: ["codex"] }, MAC)).toBe(false);
  });

  it("counts a fact the session doesn't report as not met", () => {
    expect(meets({ key: "service", values: ["systemd"] }, {})).toBe(false);
    expect(meets({ key: "os", values: ["linux"] }, undefined)).toBe(false);
  });
});

describe("roleFitIssues", () => {
  const roles = new Map([
    [
      "dev",
      {
        require: [{ key: "os" as const, values: ["linux"] }],
        prefer: [{ key: "capability" as const, values: ["codex"] }],
      },
    ],
    ["docs", { require: [{ key: "os" as const, values: ["darwin"] }] }],
  ]);

  it("lists what a holder's roles require and prefer that it doesn't have", () => {
    const issues = roleFitIssues(["dev", "docs", "generic"], roles, MAC);
    expect(issues.map(roleFitText)).toEqual([
      "dev requires os=linux (it reports os darwin)",
      "dev prefers capability=codex (it declares xcode)",
    ]);
    expect(issues.map(roleFitKey)).toEqual(["dev require os=linux", "dev prefer capability=codex"]);
  });

  it("says when a session reports nothing for a condition", () => {
    expect(roleFitIssues(["dev"], roles, {}).map(roleFitText)).toEqual([
      "dev requires os=linux (it reports no os)",
      "dev prefers capability=codex (it declares no capabilities)",
    ]);
  });

  it("finds nothing for a holder that fits, or roles without conditions", () => {
    expect(roleFitIssues(["docs"], roles, MAC)).toEqual([]);
    expect(roleFitIssues(["other"], roles, MAC)).toEqual([]);
  });
});
