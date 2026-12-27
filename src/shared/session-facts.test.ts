import { describe, expect, it } from "vitest";
import {
  ago,
  bytesText,
  collectFacts,
  factLines,
  factsSummary,
  parseCapabilities,
  parsePeriodicFacts,
  parseReportedFacts,
  parseStoredFacts,
  type SessionFacts,
} from "./session-facts.js";

const HOST = { platform: "linux", arch: "x64", release: "6.8.0-34-generic" };

describe("collectFacts", () => {
  it("reads the harness and its version, the mode and the service from the environment", () => {
    expect(
      collectFacts({
        ...HOST,
        env: {
          AI_AGENT: "claude-code_2-1-341_agent",
          CLAUDECODE: "1",
          CLAUDE_CODE_ENVIRONMENT_KIND: "bridge",
          INVOCATION_ID: "abc",
        },
      }),
    ).toEqual({
      os: "linux",
      arch: "x64",
      osVersion: "6.8.0-34-generic",
      harness: "claude-code 2.1.341",
      mode: "remote-control",
      service: "systemd",
    });
  });

  it("takes the version from the executable's path when AI_AGENT is missing", () => {
    expect(
      collectFacts({
        ...HOST,
        env: {
          CLAUDE_CODE_EXECPATH: "/home/u/.local/share/claude/versions/2.1.347",
          CLAUDECODE: "1",
        },
      }),
    ).toMatchObject({ harness: "claude-code 2.1.347", mode: "interactive" });
    expect(collectFacts({ ...HOST, env: { CLAUDECODE: "1" } }).harness).toBe("claude-code");
  });

  it("takes the harness the runner names for a session it attaches itself (Codex)", () => {
    expect(
      collectFacts({
        ...HOST,
        env: { TELECLAUDE_RUNNER: "1", TELECLAUDE_HARNESS: "codex 0.179.0", INVOCATION_ID: "x" },
      }),
    ).toMatchObject({ harness: "codex 0.179.0", mode: "headless", service: "systemd" });
  });

  it("knows the runner's sessions as headless, and the service teleclaude service wrote", () => {
    expect(
      collectFacts({
        ...HOST,
        env: {
          CLAUDECODE: "1",
          TELECLAUDE_RUNNER: "1",
          CLAUDE_CODE_ENVIRONMENT_KIND: "bridge",
          TELECLAUDE_SERVICE: "launchd",
        },
      }),
    ).toMatchObject({ mode: "headless", service: "launchd" });
  });

  it("tells launchd jobs from apps started in a GUI", () => {
    expect(collectFacts({ ...HOST, env: { XPC_SERVICE_NAME: "com.example.job" } }).service).toBe(
      "launchd",
    );
    expect(
      collectFacts({ ...HOST, env: { XPC_SERVICE_NAME: "application.com.apple.Terminal.1" } })
        .service,
    ).toBeUndefined();
    expect(collectFacts({ ...HOST, env: { XPC_SERVICE_NAME: "0" } }).service).toBeUndefined();
  });

  it("leaves out what it doesn't know", () => {
    expect(collectFacts({ ...HOST, env: {} })).toEqual({
      os: "linux",
      arch: "x64",
      osVersion: "6.8.0-34-generic",
    });
  });
});

describe("capabilities", () => {
  it("parses names separated by commas or a list: lower case, no repeats", () => {
    expect(parseCapabilities(" Codex, xcode,,codex ")).toEqual(["codex", "xcode"]);
    expect(parseCapabilities(["docker", "gpu"])).toEqual(["docker", "gpu"]);
    expect(() => parseCapabilities("has space")).toThrow(/is not a capability/);
    expect(() => parseCapabilities([1])).toThrow(/a list of names/);
    expect(() => parseCapabilities(Array.from({ length: 33 }, (_, i) => `c${i}`))).toThrow(
      /at most 32/,
    );
  });

  it("collects the runner's and the plugin option's, skipping what isn't a name", () => {
    expect(
      collectFacts({
        ...HOST,
        env: { TELECLAUDE_CAPABILITIES: "codex,bad name" },
        capabilities: "xcode, codex",
      }).capabilities,
    ).toEqual(["codex", "xcode"]);
    expect(collectFacts({ ...HOST, env: {}, capabilities: "" }).capabilities).toBeUndefined();
  });

  it("are reported, stored and shown with the facts", () => {
    expect(parseReportedFacts({ capabilities: ["codex"] })).toEqual({ capabilities: ["codex"] });
    expect(() => parseReportedFacts({ capabilities: ["a b"] })).toThrow(/is not a capability/);
    expect(parseStoredFacts(JSON.stringify({ os: "linux", capabilities: ["codex"] }))).toEqual({
      os: "linux",
      capabilities: ["codex"],
    });
    expect(parseStoredFacts(JSON.stringify({ capabilities: "a b" }))).toEqual({});
    const facts: SessionFacts = { os: "linux", capabilities: ["codex", "xcode"] };
    expect(factLines(facts, 0)).toContain("capabilities: codex, xcode");
    expect(factsSummary(facts)).toBe("linux · codex, xcode");
  });
});

describe("parsing facts", () => {
  it("takes known reported facts, short strings, and drops unknown keys", () => {
    expect(parseReportedFacts({ os: " linux ", mode: "headless", future: "x" })).toEqual({
      os: "linux",
      mode: "headless",
    });
    expect(() => parseReportedFacts({ os: "x".repeat(65) })).toThrow(/1-64 characters/);
    expect(() => parseReportedFacts({ mode: "dreaming" })).toThrow(/mode must be one of/);
    expect(() => parseReportedFacts("linux")).toThrow(/must be an object/);
  });

  it("takes periodic facts whole, each with when it was measured", () => {
    const facts = {
      load: { avg5: 0.5, cpus: 4, at: 10 },
      disk: { free: 1, total: 2, at: 10 },
      dirSize: { bytes: 3, complete: true, at: 10 },
    };
    expect(parsePeriodicFacts({ ...facts, other: 1 })).toEqual(facts);
    expect(() => parsePeriodicFacts({ load: { avg5: 1, cpus: 0, at: 1 } })).toThrow(/cpus/);
    expect(() => parsePeriodicFacts({ disk: { free: -1, total: 1, at: 1 } })).toThrow(/free/);
    expect(() => parsePeriodicFacts({ dirSize: { bytes: 1, at: 1 } })).toThrow(/complete/);
  });

  it("reads stored facts, leaving out what no longer parses", () => {
    expect(
      parseStoredFacts(
        JSON.stringify({
          os: "darwin",
          mode: "sleepwalking",
          via: "ssh",
          reportedAt: 5,
          load: { avg5: "high" },
          disk: { free: 1, total: 2, at: 3 },
        }),
      ),
    ).toEqual({ os: "darwin", via: "ssh", reportedAt: 5, disk: { free: 1, total: 2, at: 3 } });
    expect(parseStoredFacts("not json")).toEqual({});
  });
});

describe("showing facts", () => {
  const now = 10 * 60 * 60 * 1000;
  const facts: SessionFacts = {
    os: "linux",
    osVersion: "6.8.0",
    arch: "x64",
    harness: "claude-code 2.1.341",
    mode: "headless",
    service: "systemd",
    model: "opus-x",
    via: "local",
    load: { avg5: 2, cpus: 8, at: now - 4 * 60_000 },
    disk: { free: 10 * 2 ** 30, total: 100 * 2 ** 30, at: now - 4 * 60_000 },
    dirSize: { bytes: 3 * 2 ** 20, complete: false, at: now - 3 * 60 * 60_000 },
    reportedAt: now - 5_000,
  };

  it("as lines, the periodic ones with their age", () => {
    expect(factLines(facts, now)).toEqual([
      "os: linux 6.8.0 (x64)",
      "harness: claude-code 2.1.341",
      "mode: headless",
      "service: systemd",
      "model: opus-x",
      "via: local",
      "load: 2.00 over 5 min on 8 CPUs (25%), 4 min ago",
      "disk: 10.0 GiB free of 100.0 GiB, 4 min ago",
      "directory: at least 3.0 MiB (the count stopped short), 3 h ago",
      "reported: just now",
    ]);
  });

  it("on one line", () => {
    expect(factsSummary(facts)).toBe(
      "linux 6.8.0 x64 · claude-code 2.1.341 · headless · systemd · opus-x · load 25% · 10.0 GiB free",
    );
    expect(factsSummary({})).toBe("");
  });

  it("with the budget: its windows and age, and the fullest in lists", () => {
    const withBudget: SessionFacts = {
      budget: {
        source: "codex",
        windows: [
          { kind: "five_hour", percent: 23, resetsAt: now + 60 * 60_000 },
          { kind: "seven_day", percent: 41, resetsAt: now + 3 * 24 * 60 * 60_000 },
        ],
        limited: false,
        credits: { balance: "42" },
        at: now - 6 * 60_000,
      },
    };
    expect(factLines(withBudget, now, "UTC")).toEqual([
      "budget (codex): 5h 23% · week 41% (resets Sun 10:00) · credits 42, 6 min ago",
    ]);
    expect(factsSummary(withBudget, now, "UTC")).toBe("week 41%");
    const limited = {
      budget: { ...withBudget.budget, limited: true, resetsAt: now + 60 * 60_000 },
    } as SessionFacts;
    expect(factsSummary(limited, now, "UTC")).toBe("out of usage until 11:00");
    // Stored with the facts, and read back; one that no longer parses is left out.
    expect(parseStoredFacts(JSON.stringify(withBudget))).toEqual(withBudget);
    expect(parseStoredFacts(JSON.stringify({ os: "linux", budget: { source: "x" } }))).toEqual({
      os: "linux",
    });
  });

  it("in readable units", () => {
    expect(bytesText(512)).toBe("512 B");
    expect(bytesText(1536)).toBe("1.5 KiB");
    expect(ago(0, 30_000)).toBe("just now");
    expect(ago(0, 3 * 24 * 60 * 60_000)).toBe("3 d ago");
  });
});
