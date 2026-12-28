import { describe, expect, it } from "vitest";
import type { CustodianReply, CustodianRequest } from "../shared/custody.js";
import { parseArgs } from "./args.js";
import {
  answerCustodyQuery,
  CLAUDE_CUSTODY,
  CODEX_HOME_ENV,
  CustodianClient,
  type CustodyChoice,
  claudeCredentials,
  codexCredentials,
  currentPlan,
  custodian,
  custodyPlans,
  keyWarning,
  nextPlan,
  nextPlans,
  OAUTH_TOKEN_ENV,
  PlanLimitsReader,
  PlanReadings,
  planButtons,
  planCredentials,
  planProblem,
  plansFor,
  planText,
  readPlanLimits,
  sendReading,
  takesPlan,
  withBotPlans,
} from "./custody.js";
import { codexAdapter } from "./harness/codex.js";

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

  it("takes the session's own, else what it inherits, else the runner's", () => {
    expect(plansFor(CHOICE, "main")).toEqual(["sfp", "work"]);
    expect(plansFor(CHOICE, "docs")).toEqual(["work"]);
    expect(plansFor(CHOICE, "spawned", ["work"])).toEqual(["work"]);
    expect(plansFor(CHOICE, "docs", ["sfp"])).toEqual(["work"]);
    // An empty list: the session runs without custody, and so do its spawns.
    expect(plansFor(CHOICE, "connectors")).toEqual([]);
    expect(plansFor(CHOICE, "spawned", [])).toEqual([]);
  });

  it("takes the bot's list in place of the runner's, its sessions' lists kept to it", () => {
    const bot = withBotPlans(CHOICE, ["max", "work", "chatgpt"], new Set(["max", "work", "sfp"]));
    // A plan the sessions' harness doesn't take (a Codex one, for claude) is no plan for sessions.
    expect(bot?.plans).toEqual(["max", "work"]);
    expect(plansFor(bot, "main")).toEqual(["max", "work"]);
    expect(plansFor(bot, "docs")).toEqual(["work"]);
    expect(plansFor(bot, "spawned", ["sfp", "max"])).toEqual(["max"]);
    expect(plansFor(bot, "connectors")).toEqual([]);
    // No list on the bot: the runner's own, as before.
    expect(withBotPlans(CHOICE, undefined)).toBe(CHOICE);
    // A runner without custody: the bot's list alone.
    expect(plansFor(withBotPlans(undefined, ["max"]), "main")).toEqual(["max"]);
    // The runner's custody.on-limit stays with the bot's list.
    expect(withBotPlans({ ...CHOICE, onLimit: "switch" }, ["max"])?.onLimit).toBe("switch");
    // A host whose custodian keeps no plans (no custody.yaml): none, so the host's own login.
    expect(plansFor(withBotPlans(undefined, ["sf-codex"], new Set()), "main")).toEqual([]);
  });

  it("runs a session on the first of its plans", () => {
    expect(currentPlan(["work", "sfp"])).toBe("work");
    expect(currentPlan([])).toBeUndefined();
    expect(currentPlan(undefined)).toBeUndefined();
  });

  it("runs it on the plan the owner chose while that is in its list", () => {
    expect(currentPlan(["work", "sfp"], "sfp")).toBe("sfp");
    expect(currentPlan(["work", "sfp"], "gone")).toBe("work");
    expect(currentPlan(["work", "sfp"], 3)).toBe("work");
    expect(currentPlan(undefined, "sfp")).toBeUndefined();
  });
});

describe("switching among a session's plans", () => {
  it("offers the next plan of the list, going round, never the one that ran out", () => {
    expect(nextPlan(["a", "b", "c"], "a")).toBe("b");
    expect(nextPlan(["a", "b", "c"], "c")).toBe("a");
    expect(nextPlan(["a"], "a")).toBeUndefined();
    expect(nextPlan(["a", "b"], "gone")).toBe("a");
  });

  it("shows the plan, a pending switch and a button per other plan", () => {
    expect(planText(["a", "b"], "a")).toBe("Plan: a. This session's plans: a, b.");
    expect(planText(["a", "b"], "a", "b")).toBe(
      "Plan: a, switching to b at the end of the turn. This session's plans: a, b.",
    );
    expect(planText(["a"], "a")).toBe("Plan: a. This session has no other plan.");
    expect(planButtons(["a", "b", "c"], "b")).toEqual([
      [{ text: "🔀 a", label: "plan:a" }],
      [{ text: "🔀 c", label: "plan:c" }],
    ]);
  });

  it("asks the custodian whether a plan can be used, never for its token", async () => {
    const asked: CustodianRequest[] = [];
    const ask = async (request: CustodianRequest): Promise<CustodianReply> => {
      asked.push(request);
      return {
        id: request.id,
        ok: true,
        type: "plans",
        warnings: [],
        plans: [
          { name: "sfp", provider: "claude", kind: "setup-token" },
          { name: "loose", provider: "claude", kind: "setup-token", problem: "mode 644" },
          { name: "gpt", provider: "codex", kind: "legacy" },
        ],
      };
    };
    expect(await planProblem("sfp", ask)).toBeUndefined();
    expect(await planProblem("loose", ask)).toBe("mode 644");
    expect(await planProblem("gpt", ask)).toBe(
      "it is a codex legacy plan, not one of claude's (setup-token)",
    );
    expect(await planProblem("gpt", ask, codexAdapter.custody)).toBe(
      "it is a codex legacy plan, not one of codex's (access-token, codex-home)",
    );
    expect(await planProblem("sfp", ask, codexAdapter.custody)).toBe(
      "it is a claude setup-token plan, not one of codex's (access-token, codex-home)",
    );
    expect(await planProblem("none", ask)).toBe("custody.yaml has no such plan");
    expect(asked.every((request) => request.type === "plans")).toBe(true);
    expect(
      await planProblem("sfp", async (request) => ({
        id: request.id,
        ok: false,
        error: "custody.yaml: not valid YAML",
      })),
    ).toBe("custody.yaml: not valid YAML");
  });
});

describe("planCredentials", () => {
  const reply =
    (provider: "claude" | "codex", kind: string) =>
    async (request: CustodianRequest): Promise<CustodianReply> => ({
      id: request.id,
      ok: true,
      type: "credentials",
      plan: "work",
      provider,
      kind,
      token: "fake-token",
    });
  const codexCustody = () => {
    const custody = codexAdapter.custody;
    if (custody === undefined) {
      throw new Error("the Codex adapter has no custody");
    }
    return custody;
  };

  it("puts a Codex access token in CODEX_ACCESS_TOKEN for a session in Codex", async () => {
    const env = await planCredentials(
      "work",
      reply("codex", "access-token"),
      codexCustody(),
      "codex",
    );
    expect(Object.keys(env)).toEqual(["CODEX_ACCESS_TOKEN"]);
    expect(env.CODEX_ACCESS_TOKEN?.reveal()).toBe("fake-token");
  });

  it("refuses a plan of another provider or kind than the harness takes", async () => {
    await expect(
      planCredentials("work", reply("claude", "setup-token"), codexCustody(), "codex"),
    ).rejects.toThrow(
      "plan work is a claude setup-token plan; a session in codex runs on codex plans (access-token, codex-home)",
    );
    await expect(
      planCredentials("work", reply("codex", "access-token"), CLAUDE_CUSTODY, "claude"),
    ).rejects.toThrow(/a session in claude runs on claude plans \(setup-token\)/);
  });

  const signInReply = async (request: CustodianRequest): Promise<CustodianReply> => ({
    id: request.id,
    ok: true,
    type: "credentials",
    plan: "work",
    provider: "codex",
    codexHome: "/home/u/.config/teleclaude/custody/work",
  });

  it("gives a session in Codex the environment its sign-in makes for a Codex sign-in plan", async () => {
    const folders: string[] = [];
    const env = await planCredentials(
      "work",
      signInReply,
      codexCustody(),
      "codex",
      async (folder) => {
        folders.push(folder);
        return { CODEX_HOME: "/home/u/.local/state/teleclaude/codex-home-x" };
      },
    );
    expect(folders).toEqual(["/home/u/.config/teleclaude/custody/work"]);
    expect(Object.keys(env)).toEqual(["CODEX_HOME"]);
    expect(env.CODEX_HOME?.reveal()).toBe("/home/u/.local/state/teleclaude/codex-home-x");
  });

  it("refuses a Codex sign-in plan for a session in claude, or with no way to link it", async () => {
    const signIn = async () => ({ CODEX_HOME: "/nowhere" });
    await expect(
      planCredentials("work", signInReply, CLAUDE_CUSTODY, "claude", signIn),
    ).rejects.toThrow(
      "plan work is a Codex sign-in (codex-home); a session in claude runs on claude plans (setup-token)",
    );
    await expect(planCredentials("work", signInReply, codexCustody(), "codex")).rejects.toThrow(
      /is a Codex sign-in \(codex-home\)/,
    );
  });
});

describe("takesPlan", () => {
  it("takes a Codex sign-in or access token for Codex's sessions, neither for claude's", () => {
    const codex = codexAdapter.custody;
    expect(takesPlan(codex, { provider: "codex", kind: "codex-home" })).toBe(true);
    expect(takesPlan(codex, { provider: "codex", kind: "access-token" })).toBe(true);
    expect(takesPlan(codex, { provider: "claude", kind: "setup-token" })).toBe(false);
    expect(takesPlan(CLAUDE_CUSTODY, { provider: "codex", kind: "codex-home" })).toBe(false);
    expect(takesPlan(CLAUDE_CUSTODY, { provider: "claude", kind: "setup-token" })).toBe(true);
    expect(takesPlan(undefined, { provider: "claude", kind: "setup-token" })).toBe(false);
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
        kind: "setup-token",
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
        kind: "setup-token",
        token: "fake-token",
      })),
    ).rejects.toThrow(/something else/);
  });
});

describe("codexCredentials", () => {
  const codexReply = (id: number): CustodianReply => ({
    id,
    ok: true,
    type: "credentials",
    plan: "images",
    provider: "codex",
    codexHome: "/home/u/.config/teleclaude/custody/images",
  });

  it("makes a Codex plan's sign-in folder the CODEX_HOME of its calls; a Claude plan's call refuses it", async () => {
    expect(await codexCredentials("images", async (request) => codexReply(request.id))).toEqual({
      [CODEX_HOME_ENV]: "/home/u/.config/teleclaude/custody/images",
    });
    await expect(
      claudeCredentials("images", async (request) => codexReply(request.id)),
    ).rejects.toThrow(
      "plan images is a Codex sign-in (codex-home); a session in claude runs on claude plans (setup-token)",
    );
    await expect(
      codexCredentials("sfp", async (request) => ({
        id: request.id,
        ok: true,
        type: "credentials",
        plan: "sfp",
        provider: "claude",
        kind: "setup-token",
        token: "fake-token",
      })),
    ).rejects.toThrow("plan sfp is a claude setup-token plan, not a Codex sign-in (codex-home)");
  });

  it("lists the plans with the model tools they allow", async () => {
    const plans = await custodyPlans(async (request) => ({
      id: request.id,
      ok: true,
      type: "plans",
      plans: [
        { name: "images", provider: "codex", kind: "codex-home", allow: ["images.generate"] },
      ],
      warnings: [],
    }));
    expect(plans).toEqual([
      { name: "images", provider: "codex", kind: "codex-home", allow: ["images.generate"] },
    ]);
    await expect(
      custodyPlans(async (request) => ({ id: request.id, ok: false, error: "no custody.yaml" })),
    ).rejects.toThrow("no custody.yaml");
  });
});

describe("keyWarning", () => {
  it("warns about a key that overrides the plan's token, once per condition, never its value", () => {
    const env = { ANTHROPIC_API_KEY: "sk-ant-api-FAKE" };
    const first = keyWarning("sfp", env, undefined);
    expect(first.condition).toBe("sfp:ANTHROPIC_API_KEY");
    expect(first.text).toMatch(
      /plan sfp, but ANTHROPIC_API_KEY is set in the runner's environment/,
    );
    expect(first.text).not.toContain("sk-ant-api-FAKE");
    // Told already: kept, not told again.
    expect(keyWarning("sfp", env, first.condition)).toEqual({ condition: "sfp:ANTHROPIC_API_KEY" });
    // Another key, or another plan: a new condition.
    const both = keyWarning("sfp", { ...env, ANTHROPIC_AUTH_TOKEN: "x" }, first.condition);
    expect(both.condition).toBe("sfp:ANTHROPIC_AUTH_TOKEN,ANTHROPIC_API_KEY");
    expect(both.text).toMatch(/ANTHROPIC_AUTH_TOKEN and ANTHROPIC_API_KEY are set/);
    expect(keyWarning("work", env, first.condition).text).toBeDefined();
  });

  it("says nothing without a plan or a key; an empty value is no key", () => {
    expect(keyWarning(undefined, { ANTHROPIC_API_KEY: "k" }, undefined)).toEqual({});
    expect(keyWarning("sfp", { ANTHROPIC_API_KEY: "" }, "sfp:ANTHROPIC_API_KEY")).toEqual({});
  });
});

describe("CustodianClient", () => {
  function fake(options: {
    version?: string;
    /** The version question fails (a custodian too old to know it closes the connection). */
    closesOnVersion?: boolean;
    running?: boolean[];
  }) {
    const calls: string[] = [];
    const running = [...(options.running ?? [])];
    const logs: string[] = [];
    const client = new CustodianClient({
      ask: async (request, start) => {
        calls.push(`${request.type}${start ? "" : " (no start)"}`);
        if (request.type === "version") {
          if (options.closesOnVersion === true) {
            throw new Error("the custodian closed the connection");
          }
          return { id: request.id, ok: true, type: "version", version: options.version ?? "2.0.0" };
        }
        if (request.type === "stop") {
          return { id: request.id, ok: true, type: "stop" };
        }
        return { id: request.id, ok: true, type: "plans", plans: [], warnings: [] };
      },
      running: async () => {
        calls.push("running?");
        return running.shift() ?? false;
      },
      version: "2.0.0",
      sleep: async () => {},
      log: (line) => logs.push(line),
    });
    return { client, calls, logs };
  }

  it("asks the version once, and leaves a custodian of its own version alone", async () => {
    const t = fake({ version: "2.0.0" });
    await t.client.ask({ id: 1, type: "plans" });
    await t.client.ask({ id: 2, type: "plans" });
    expect(t.calls).toEqual(["version", "plans", "plans"]);
  });

  it("stops a custodian of another version, waits until it's gone, then starts its own", async () => {
    const t = fake({ version: "1.0.0", running: [true, true, false] });
    await t.client.ask({ id: 1, type: "plans" });
    expect(t.calls).toEqual([
      "version",
      "stop (no start)",
      "running?",
      "running?",
      "running?",
      "plans",
    ]);
    expect(t.logs[0]).toMatch(/runs 1.0.0, this runner 2.0.0: restarting it/);
    // Once per runner: no ping-pong with a runner of another version.
    await t.client.ask({ id: 2, type: "plans" });
    expect(t.calls.filter((call) => call === "version")).toHaveLength(1);
  });

  it("restarts one that runs but doesn't know the question", async () => {
    const t = fake({ closesOnVersion: true, running: [true, false] });
    await t.client.ask({ id: 1, type: "plans" });
    expect(t.calls).toEqual(["version", "running?", "stop (no start)", "running?", "plans"]);
  });

  it("fails as the start failed when none runs", async () => {
    const t = fake({ closesOnVersion: true, running: [false] });
    await expect(t.client.ask({ id: 1, type: "plans" })).rejects.toThrow(/closed the connection/);
  });

  it("sends one request at a time: the check is never beside another request", async () => {
    let inFlight = 0;
    let most = 0;
    const client = new CustodianClient({
      ask: async (request) => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return request.type === "version"
          ? { id: request.id, ok: true, type: "version", version: "1.0.0" }
          : request.type === "stop"
            ? { id: request.id, ok: true, type: "stop" }
            : { id: request.id, ok: true, type: "plans", plans: [], warnings: [] };
      },
      running: async () => false,
      version: "2.0.0",
      sleep: async () => {},
      log: () => {},
    });
    await Promise.all([1, 2, 3].map((id) => client.ask({ id, type: "plans" })));
    expect(most).toBe(1);
  });
});

describe("answering the /plans dialogue for the custodian", () => {
  const asked: CustodianRequest[] = [];
  const ask = async (request: CustodianRequest): Promise<CustodianReply> => {
    asked.push(request);
    switch (request.type) {
      case "plans":
        return {
          id: request.id,
          ok: true,
          type: "plans",
          plans: [{ name: "max", provider: "claude", kind: "setup-token" }],
          warnings: ["w"],
        };
      case "delete":
        return request.plan === "max"
          ? { id: request.id, ok: true, type: "deleted", plan: "max" }
          : { id: request.id, ok: false, error: "there is no plan nope" };
      case "allow":
        return {
          id: request.id,
          ok: true,
          type: "allowed",
          plan: request.plan,
          allow: request.on ? [request.capability] : [],
        };
      default:
        return { id: request.id, ok: false, error: "?" };
    }
  };

  it("lists the plans, none without a custody.yaml (no custodian started)", async () => {
    expect(
      await answerCustodyQuery(
        { what: "custody-plans" },
        { ask, wait: ask, hasCustody: async () => false },
      ),
    ).toEqual({ plans: [], warnings: [] });
    expect(asked).toEqual([]);
    expect(
      await answerCustodyQuery(
        { what: "custody-plans" },
        { ask, wait: ask, hasCustody: async () => true },
      ),
    ).toEqual({
      plans: [{ name: "max", provider: "claude", kind: "setup-token" }],
      warnings: ["w"],
    });
  });

  it("deletes a plan and turns a model tool on, or says why not", async () => {
    const deps = { ask, wait: ask, hasCustody: async () => true };
    expect(await answerCustodyQuery({ what: "custody-delete", plan: "max" }, deps)).toEqual({
      ok: true,
    });
    await expect(
      answerCustodyQuery({ what: "custody-delete", plan: "nope" }, deps),
    ).rejects.toThrow("there is no plan nope");
    expect(
      await answerCustodyQuery(
        { what: "custody-allow", plan: "max", capability: "images.generate", on: true },
        deps,
      ),
    ).toEqual({ allow: ["images.generate"] });
  });

  it("runs a login: its start and end without a deadline, its code and cancel as usual", async () => {
    const quick: string[] = [];
    const long: string[] = [];
    const reply = async (request: CustodianRequest): Promise<CustodianReply> => {
      switch (request.type) {
        case "login-start":
          return {
            id: request.id,
            ok: true,
            type: "login",
            login: request.login,
            url: "https://auth.example/device",
            code: "ABCD-1234",
          };
        case "login-wait":
          return {
            id: request.id,
            ok: true,
            type: "login-done",
            login: request.login,
            plan: "chat",
            provider: "codex",
          };
        case "login-code":
          return { id: request.id, ok: true, type: "login-code", login: request.login };
        case "login-cancel":
          return { id: request.id, ok: false, error: "that login is over" };
        default:
          return { id: request.id, ok: false, error: "?" };
      }
    };
    const deps = {
      ask: async (request: CustodianRequest) => {
        quick.push(request.type);
        return reply(request);
      },
      wait: async (request: CustodianRequest) => {
        long.push(request.type);
        return reply(request);
      },
      hasCustody: async () => true,
    };
    expect(
      await answerCustodyQuery(
        { what: "custody-login-start", login: "l1", provider: "codex", plan: "chat" },
        deps,
      ),
    ).toEqual({ url: "https://auth.example/device", code: "ABCD-1234" });
    expect(
      await answerCustodyQuery({ what: "custody-login-code", login: "l1", code: "x#y" }, deps),
    ).toEqual({ ok: true });
    expect(await answerCustodyQuery({ what: "custody-login-wait", login: "l1" }, deps)).toEqual({
      plan: "chat",
      provider: "codex",
    });
    await expect(
      answerCustodyQuery({ what: "custody-login-cancel", login: "l1" }, deps),
    ).rejects.toThrow("that login is over");
    expect(long).toEqual(["login-start", "login-wait"]);
    expect(quick).toEqual(["login-code", "login-cancel"]);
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

describe("plan readings", () => {
  it("passes over used-up plans when picking the next", () => {
    const out = (plan: string) => plan === "b";
    expect(nextPlans(["a", "b", "c", "d"], "c", out)).toEqual(["d", "a"]);
    expect(nextPlans(["a", "b"], "a", out)).toEqual([]);
  });

  it("keeps the newest reading of a plan, sends the sessions' own, and says until when it is out", () => {
    const sent: string[] = [];
    const readings = new PlanReadings((plan, reading) => sent.push(`${plan}@${reading.at}`));
    readings.report("sfp", { limited: true, resetsAt: 5000, at: 100 });
    expect(readings.out("sfp", 200)).toEqual({ limited: true, resetsAt: 5000, at: 100 });
    // The reset passed: not out any more.
    expect(readings.out("sfp", 6000)).toBeUndefined();
    // An older one doesn't win, and isn't sent.
    readings.report("sfp", { limited: false, at: 50 });
    expect(readings.out("sfp", 200)).toBeDefined();
    expect(sent).toEqual(["sfp@100"]);
    // The custodian's newer reading, from another runner, does.
    readings.merge([
      {
        name: "sfp",
        provider: "claude",
        kind: "setup-token",
        reading: { limited: false, at: 300 },
      },
    ]);
    expect(readings.out("sfp", 400)).toBeUndefined();
    // Limited with no reset named: out until a newer reading says otherwise.
    readings.report("max2", { limited: true, at: 10 });
    expect(readings.out("max2", 1e12)).toBeDefined();
  });

  it("refuses a switch to a plan a reading says is used up, and takes the custodian's readings", async () => {
    const readings = new PlanReadings();
    const ask = async (request: CustodianRequest): Promise<CustodianReply> => ({
      id: request.id,
      ok: true,
      type: "plans",
      warnings: [],
      plans: [
        {
          name: "max2",
          provider: "claude",
          kind: "setup-token",
          reading: { limited: true, resetsAt: Date.UTC(2026, 11, 21, 18, 30), at: 1 },
        },
      ],
    });
    expect(
      await planProblem("max2", ask, undefined, { plans: readings, now: Date.UTC(2026, 11, 21) }),
    ).toBe("its usage limit was reached until 2026-12-21 18:30 UTC");
    expect(readings.out("max2", Date.UTC(2026, 11, 21))).toBeDefined();
  });

  it("sends a reading to the custodian", async () => {
    const asked: CustodianRequest[] = [];
    await sendReading("sfp", { limited: true, at: 1 }, async (request) => {
      asked.push(request);
      return { id: request.id, ok: true, type: "reading" };
    });
    expect(asked).toMatchObject([
      { type: "reading", plan: "sfp", reading: { limited: true, at: 1 } },
    ]);
    await expect(
      sendReading("sfp", { limited: true, at: 1 }, async (request) => ({
        id: request.id,
        ok: false,
        error: "no",
      })),
    ).rejects.toThrow("no");
  });

  it("asks the custodian to read a plan's limits, and learns them without sending them back", async () => {
    const LIMITS = {
      windows: [{ kind: "five_hour", percentUsed: 42 }],
      limited: false,
      at: 5,
    };
    const asked: CustodianRequest[] = [];
    expect(
      await readPlanLimits("images", async (request) => {
        asked.push(request);
        return { id: request.id, ok: true, type: "limits", plan: "images", limits: LIMITS };
      }),
    ).toEqual(LIMITS);
    expect(asked).toMatchObject([{ type: "read-limits", plan: "images" }]);
    expect(asked[0]).not.toHaveProperty("traceparent");
    // The runner's span of the read, for the custodian's span of it.
    const trace = { traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01` };
    await readPlanLimits(
      "images",
      async (request) => {
        asked.push(request);
        return { id: request.id, ok: true, type: "limits", plan: "images" };
      },
      trace,
    );
    expect(asked[1]).toMatchObject({ type: "read-limits", ...trace });
    expect(
      await readPlanLimits("images", async (request) => ({
        id: request.id,
        ok: true,
        type: "limits",
        plan: "images",
      })),
    ).toBeUndefined();
    await expect(
      readPlanLimits("images", async (request) => ({ id: request.id, ok: true, type: "reading" })),
    ).rejects.toThrow("something else");
    const sent: string[] = [];
    const readings = new PlanReadings((plan) => sent.push(plan));
    readings.learn("images", { limited: true, resetsAt: 10, at: 1 });
    expect(readings.out("images", 5)).toBeDefined();
    expect(sent).toEqual([]);
  });

  it("reads no limits from an older custodian, logged once until a read works", async () => {
    const logs: string[] = [];
    let answer: (request: CustodianRequest) => CustodianReply = (request) => ({
      id: request.id,
      ok: false,
      error: "this custodian doesn't know the request read-limits",
    });
    const reader = new PlanLimitsReader(
      async (request) => answer(request),
      (line) => logs.push(line),
    );
    expect(await reader.read("images")).toBeUndefined();
    answer = () => {
      // As a custodian from before unknown requests were answered: the connection closes.
      throw new Error("the custodian closed the connection");
    };
    expect(await reader.read("images")).toBeUndefined();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("doesn't know the request read-limits");
    answer = (request) => ({ id: request.id, ok: true, type: "limits", plan: "images" });
    expect(await reader.read("images")).toBeUndefined();
    answer = () => {
      throw new Error("the custodian closed the connection");
    };
    expect(await reader.read("images")).toBeUndefined();
    expect(logs).toHaveLength(2);
  });
});
