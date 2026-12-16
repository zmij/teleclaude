import { describe, expect, it } from "vitest";
import type { CustodianReply, CustodianRequest } from "../shared/custody.js";
import { parseArgs } from "./args.js";
import {
  type CustodyChoice,
  claudeCredentials,
  currentPlan,
  custodian,
  OAUTH_TOKEN_ENV,
  plansFor,
} from "./custody.js";

const CHOICE: CustodyChoice = {
  plans: ["sfp", "work"],
  sessions: new Map([
    ["docs", ["work"]],
    ["connectors", []],
  ]),
};

describe("plansFor", () => {
  it("is undefined without custody, whatever a spawn inherited", () => {
    expect(plansFor(undefined, "a")).toBeUndefined();
    expect(plansFor(undefined, "a", ["sfp"])).toBeUndefined();
  });

  it("takes the session's own, else what it inherits, else the wrapper's", () => {
    expect(plansFor(CHOICE, "main")).toEqual(["sfp", "work"]);
    expect(plansFor(CHOICE, "docs")).toEqual(["work"]);
    expect(plansFor(CHOICE, "spawned", ["work"])).toEqual(["work"]);
    expect(plansFor(CHOICE, "docs", ["sfp"])).toEqual(["work"]);
    // An empty list: the session runs without custody, and so do its spawns.
    expect(plansFor(CHOICE, "connectors")).toEqual([]);
    expect(plansFor(CHOICE, "spawned", [])).toEqual([]);
  });

  it("runs a session on the first of its plans", () => {
    expect(currentPlan(["work", "sfp"])).toBe("work");
    expect(currentPlan([])).toBeUndefined();
    expect(currentPlan(undefined)).toBeUndefined();
  });
});

describe("claudeCredentials", () => {
  it("makes the plan's token claude's CLAUDE_CODE_OAUTH_TOKEN, as a secret", async () => {
    const asked: CustodianRequest[] = [];
    const env = await claudeCredentials("sfp", async (request) => {
      asked.push(request);
      return {
        id: request.id,
        ok: true,
        type: "credentials",
        plan: "sfp",
        provider: "claude",
        token: "fake-token",
      };
    });
    expect(asked).toMatchObject([{ type: "credentials", plan: "sfp" }]);
    expect(Object.keys(env)).toEqual([OAUTH_TOKEN_ENV]);
    expect(env[OAUTH_TOKEN_ENV]?.reveal()).toBe("fake-token");
    expect(`${env[OAUTH_TOKEN_ENV]}`).toBe("[redacted]");
  });

  it("rejects with the custodian's reason, or an answer for another plan", async () => {
    await expect(
      claudeCredentials("sfp", async (request) => ({
        id: request.id,
        ok: false,
        error: "no file",
      })),
    ).rejects.toThrow("no file");
    await expect(
      claudeCredentials("sfp", async (request) => ({
        id: request.id,
        ok: true,
        type: "credentials",
        plan: "other",
        provider: "claude",
        token: "fake-token",
      })),
    ).rejects.toThrow(/something else/);
  });
});

describe("teleclaude custodian", () => {
  it("parses its actions", () => {
    expect(parseArgs(["custodian", "status"])).toEqual({ kind: "custodian", action: "status" });
    expect(parseArgs(["custodian", "run"])).toEqual({ kind: "custodian", action: "run" });
    expect(parseArgs(["custodian", "--help"])).toMatchObject({ kind: "help" });
    expect(parseArgs(["custodian"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["custodian", "stop", "now"])).toMatchObject({ kind: "error" });
  });

  const deps = (answer: (request: CustodianRequest) => Promise<CustodianReply>) => {
    const out: string[] = [];
    const err: string[] = [];
    return {
      out,
      err,
      deps: {
        ask: answer,
        run: async () => 0,
        out: (line: string) => out.push(line),
        err: (line: string) => err.push(line),
      },
    };
  };

  it("status lists the plans and what is wrong with them", async () => {
    const t = deps(async (request) => ({
      id: request.id,
      ok: true,
      type: "plans",
      plans: [
        { name: "sfp", provider: "claude", kind: "setup-token", created: "2026-12-16" },
        { name: "spare", provider: "claude", kind: "setup-token", problem: "there is no x" },
      ],
      warnings: ["custody.yaml: unknown key poll, ignored"],
    }));
    expect(await custodian("status", t.deps)).toBe(1);
    expect(t.out).toEqual([
      "the custodian is running",
      "warning: custody.yaml: unknown key poll, ignored",
      "  sfp: claude setup-token, made 2026-12-16: ready",
      "  spare: claude setup-token: there is no x",
    ]);
  });

  it("status and stop say when it isn't running", async () => {
    const down = async (): Promise<CustodianReply> => {
      throw new Error("connect ENOENT");
    };
    const status = deps(down);
    expect(await custodian("status", status.deps)).toBe(1);
    expect(status.out[0]).toMatch(/isn't running/);
    const stop = deps(down);
    expect(await custodian("stop", stop.deps)).toBe(0);
    expect(stop.out).toEqual(["the custodian isn't running"]);
  });
});
