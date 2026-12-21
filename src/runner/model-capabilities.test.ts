import { describe, expect, it } from "vitest";
import type { PlanInfo } from "../shared/custody.js";
import type { ModelCapability } from "../shared/model-calls.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { ModelCapabilities, type ModelCapabilitiesDeps } from "./model-capabilities.js";

const RUNNER = "0123456789abcdef0123";

function capability(plan: string, ok = true): ModelCapability {
  return {
    capability: "images.generate",
    provider: "codex",
    harness: "codex",
    plan,
    models: [{ model: "gpt-image-2", edits: true, sizes: ["auto"] }],
    ready: ok ? { ok: true } : { ok: false, why: "Codex makes no images on the ChatGPT Free plan" },
  };
}

function setup(plans: () => Promise<PlanInfo[]>, tracer?: Tracer) {
  const asked: {
    plan: string;
    env: Readonly<Record<string, string | undefined>>;
    tracer?: Tracer | undefined;
  }[] = [];
  const logs: string[] = [];
  let changes = 0;
  const deps: ModelCapabilitiesDeps = {
    runner: RUNNER,
    adapters: {
      claude: {},
      codex: {
        provider: "codex",
        modelCapabilities: async (plan, env, lent) => {
          asked.push({ plan: plan.name, env, tracer: lent });
          return plan.name === "nocli" ? [] : [capability(plan.name, plan.name !== "free")];
        },
      },
    },
    plans,
    planEnv: async (plan) => ({ CODEX_HOME: `/custody/${plan.name}` }),
    ...(tracer !== undefined && { tracer: () => tracer }),
    log: (line) => logs.push(line),
  };
  const tools = new ModelCapabilities(deps, () => {
    changes += 1;
  });
  return { tools, asked, logs, changes: () => changes };
}

const plan = (name: string, extra: Partial<PlanInfo> = {}): PlanInfo => ({
  name,
  provider: "codex",
  kind: "codex-home",
  allow: ["images.generate"],
  ...extra,
});

describe("ModelCapabilities", () => {
  it("checks in a span of its own, lending the harnesses its tracer for their checks", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { tools, asked } = setup(async () => [plan("chatgpt"), plan("free")], tracer);
    await tools.check("spawn");
    expect(spans).toEqual([
      expect.objectContaining({
        name: "model capabilities",
        kind: "internal",
        attributes: {
          "teleclaude.reason": "spawn",
          "teleclaude.capabilities": 2,
          "teleclaude.ready": 1,
        },
      }),
    ]);
    expect(asked.map((entry) => entry.tracer)).toEqual([tracer, tracer]);
  });

  it("asks each harness that serves model tools about each plan that allows some, in the plan's environment", async () => {
    const { tools, asked, changes } = setup(async () => [
      plan("chatgpt"),
      plan("free"),
      { name: "quiet", provider: "codex", kind: "codex-home" },
      plan("sfp", { provider: "claude", kind: "setup-token" }),
      plan("nocli"),
      plan("broken", { problem: "there is no /custody/broken/auth.json" }),
    ]);
    await tools.check("start");
    expect(asked.map((entry) => [entry.plan, entry.env.CODEX_HOME])).toEqual([
      ["chatgpt", "/custody/chatgpt"],
      ["free", "/custody/free"],
      ["nocli", "/custody/nocli"],
    ]);
    expect(tools.facts).toEqual({
      runner: RUNNER,
      harnesses: ["codex"],
      capabilities: [capability("chatgpt"), capability("free", false)],
    });
    expect(changes()).toBe(1);
  });

  it("reports only a change, and keeps the facts when the custodian doesn't answer", async () => {
    let answer: () => Promise<PlanInfo[]> = async () => [plan("chatgpt")];
    const { tools, logs, changes } = setup(() => answer());
    await tools.check("start");
    await tools.check("spawn");
    expect(changes()).toBe(1);
    answer = async () => {
      throw new Error("the custodian did not answer in time");
    };
    await tools.check("spawn");
    expect(tools.facts?.capabilities).toEqual([capability("chatgpt")]);
    expect(logs.at(-1)).toBe(
      "checking the model tools (spawn) failed: the custodian did not answer in time",
    );
    answer = async () => [];
    await tools.check("spawn");
    expect(tools.facts).toEqual({ runner: RUNNER, harnesses: [], capabilities: [] });
    expect(changes()).toBe(2);
  });

  it("takes a newer check's facts over an older one that ends later", async () => {
    const answers: ((plans: PlanInfo[]) => void)[] = [];
    const { tools } = setup(
      () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    );
    const older = tools.check("start");
    const newer = tools.check("spawn");
    answers[1]?.([plan("new")]);
    await newer;
    answers[0]?.([plan("old")]);
    await older;
    expect(tools.facts?.capabilities.map((entry) => entry.plan)).toEqual(["new"]);
  });
});
