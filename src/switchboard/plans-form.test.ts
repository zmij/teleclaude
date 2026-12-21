import { describe, expect, it } from "vitest";
import type { PlanInfo } from "../shared/custody.js";
import type { Capability } from "../shared/grants.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";
import type { PlanFact } from "./plan-facts.js";
import {
  type PlansInput,
  type PlansState,
  plansForm,
  shortDuration,
  usageText,
  windowText,
} from "./plans-form.js";
import type { FormRunnerLink, QueryLink } from "./spawn-query.js";

const OWNER = 7;
const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

function linkOf(name: string, connection: number, over: Partial<FormRunnerLink> = {}) {
  return {
    connection,
    hosted: `h-${name}`,
    identity: `id-${name}`,
    name,
    host: "box",
    user: "me",
    spawnProtocol: 7,
    owner: true,
    sessions: [name],
    extensions: [],
    ...over,
  } satisfies FormRunnerLink;
}

interface FakeCustodian {
  link: FormRunnerLink;
  plans: PlanInfo[];
  error?: string;
}

function setup(options: {
  custodians: FakeCustodian[];
  list: string[] | undefined;
  facts?: PlanFact[];
  otherBots?: Record<string, string[]>;
}) {
  const { custodians } = options;
  let list = options.list;
  const otherBots = { ...options.otherBots };
  const facts = [...(options.facts ?? [])];
  const calls: string[] = [];
  const messages = new Map<number, FormMessage>();
  let next = 100;
  const port: FormPort = {
    ownerId: OWNER,
    send: async (_chat, _thread, message) => {
      const id = next++;
      messages.set(id, message);
      return id;
    },
    edit: async (_chat, id, message) => {
      messages.set(id, message);
    },
    prompt: async () => next++,
    delete: async (_chat, id) => {
      messages.delete(id);
    },
    dialog: () => 1,
    endDialog: () => {},
    removeButtons: async () => {},
    log: () => {},
  };
  const custodianOf = (link: QueryLink): FakeCustodian => {
    const found = custodians.find((entry) => entry.link.connection === link.connection);
    if (found === undefined) {
      throw new Error("no such runner");
    }
    return found;
  };
  const engine = new FormEngine<PlansState, PlansInput>(
    plansForm({
      runners: () => custodians.map((entry) => entry.link),
      queries: {
        custodyPlans: async (link) => {
          const custodian = custodianOf(link);
          if (custodian.error !== undefined) {
            throw new Error(custodian.error);
          }
          return { plans: custodian.plans, warnings: [] };
        },
        custodyDelete: async (link, plan) => {
          calls.push(`delete ${link.name} ${plan}`);
          const custodian = custodianOf(link);
          custodian.plans = custodian.plans.filter((entry) => entry.name !== plan);
        },
        custodyAllow: async (link, plan, capability: Capability, on) => {
          calls.push(`allow ${link.name} ${plan} ${capability} ${on}`);
          const custodian = custodianOf(link);
          const info = custodian.plans.find((entry) => entry.name === plan) as PlanInfo;
          info.allow = on ? [capability] : [];
          if (!on) {
            delete info.allow;
          }
          return info.allow ?? [];
        },
      },
      botPlans: async () => list,
      setBotPlans: async (plans) => {
        calls.push(`set ${plans.join(",")}`);
        list = plans;
      },
      botsListing: async (plan) => [
        ...(list?.includes(plan) === true ? ["thisbot"] : []),
        ...Object.entries(otherBots)
          .filter(([, plans]) => plans.includes(plan))
          .map(([name]) => name),
      ],
      detachEverywhere: async (plan) => {
        calls.push(`detach-all ${plan}`);
        const detached: string[] = [];
        if (list?.includes(plan) === true) {
          list = list.filter((name) => name !== plan);
          detached.push("thisbot");
        }
        for (const [name, plans] of Object.entries(otherBots)) {
          if (plans.includes(plan)) {
            otherBots[name] = plans.filter((entry) => entry !== plan);
            detached.push(name);
          }
        }
        return { detached, failed: [] };
      },
      facts: (custodian, plan) =>
        facts.find((fact) => fact.custodian === custodian && fact.plan === plan),
      forgetFacts: (custodian, plan) => {
        calls.push(`forget ${custodian} ${plan}`);
      },
      now: () => NOW,
    }),
    port,
  );
  const form = (): FormMessage => messages.get(Math.max(...messages.keys())) as FormMessage;
  const text = (): string => form().html;
  const buttons = (): string[] => (form().rows ?? []).flat().map((button) => button.text);
  const press = async (label: string): Promise<void> => {
    const button = (form().rows ?? []).flat().find((candidate) => candidate.text === label);
    if (button === undefined) {
      throw new Error(`no button ${label}: ${buttons().join(" | ")}`);
    }
    engine.press(button.data, OWNER);
    await engine.idle();
  };
  const open = async (): Promise<void> => {
    await engine.open({ chatId: OWNER, threadId: undefined, input: {} });
    await engine.idle();
  };
  return { open, press, text, buttons, calls, list: () => list, otherBots };
}

const claude = (name: string, over: Partial<PlanInfo> = {}): PlanInfo => ({
  name,
  provider: "claude",
  kind: "setup-token",
  ...over,
});

const reading = (plan: string, over: Partial<PlanFact> = {}): PlanFact => ({
  custodian: "me@box",
  plan,
  windows: [
    { kind: "five_hour", percentUsed: 42, resetsAt: NOW + 2 * HOUR + 10 * 60_000 },
    { kind: "seven_day", percentUsed: 6.4, resetsAt: NOW + 4 * 24 * HOUR + 3 * HOUR },
  ],
  limited: false,
  readAt: NOW - 5 * 60_000,
  ...over,
});

describe("usage text", () => {
  it("shows the windows with their resets and the reading's age, or that there is none", () => {
    expect(shortDuration(45 * 60_000)).toBe("45m");
    expect(shortDuration(2 * HOUR)).toBe("2h");
    expect(shortDuration(26 * HOUR)).toBe("1d 2h");
    expect(usageText(reading("max"), NOW)).toBe(
      "5h 42% (resets in 2h 10m) · week 6% (resets in 4d 3h) · <i>read 5m ago</i>",
    );
    expect(usageText(undefined, NOW)).toBe("<i>no reading yet</i>");
    expect(windowText({ kind: "five_hour", percentUsed: 90, resetsAt: NOW - 1 }, NOW)).toBe(
      "5h reset since",
    );
    expect(
      usageText(reading("max", { limited: true, resetsAt: NOW + HOUR, windows: [] }), NOW),
    ).toBe("⛔ out of usage for 1h · <i>read 5m ago</i>");
  });
});

describe("/plans", () => {
  it("lists the bot's plans with their usage; a plan with no reading says so", async () => {
    const plans = setup({
      custodians: [
        {
          link: linkOf("main", 1),
          plans: [
            claude("max"),
            claude("pro"),
            { name: "chatgpt", provider: "codex", kind: "codex-home", allow: ["images.generate"] },
            claude("other"),
          ],
        },
      ],
      list: ["max", "pro", "chatgpt", "gone"],
      facts: [reading("max")],
    });
    await plans.open();
    const text = plans.text();
    expect(text).toContain("🟢 <b>max</b> · claude setup-token\n      5h 42% (resets in 2h 10m)");
    expect(text).toContain("🟢 <b>pro</b> · claude setup-token\n      <i>no reading yet</i>");
    expect(text).toContain("<b>chatgpt</b> · codex codex-home · 🧰 images.generate");
    expect(text).toContain("❔ <b>gone</b> · <i>no custodian reached has it</i>");
    // Only the bot's plans: another of the custodian's isn't listed (attaching is for later).
    expect(text).not.toContain("other");
    // One custodian: not named.
    expect(text).not.toContain("me@box");
    expect(plans.buttons()).toEqual([
      "🟢 max",
      "🟢 pro",
      "🟢 chatgpt",
      "❔ gone",
      "↻ Refresh",
      "✖️ Cancel",
    ]);
  });

  it("names the custodians when there are several, one runner each", async () => {
    const plans = setup({
      custodians: [
        { link: linkOf("main", 1), plans: [claude("max")] },
        { link: linkOf("spawn", 2), plans: [claude("max")] },
        { link: linkOf("svc", 3, { user: "svc" }), plans: [claude("max")] },
        { link: linkOf("old", 4, { user: "old", spawnProtocol: 6 }), plans: [], error: "x" },
      ],
      list: ["max"],
    });
    await plans.open();
    expect(plans.buttons()).toContain("🟢 max · me@box");
    expect(plans.buttons()).toContain("🟢 max · svc@box");
    expect(plans.text()).toContain("⚠️ old@box: x");
  });

  it("shows a plan's details and turns its model tools on and off", async () => {
    const plans = setup({
      custodians: [{ link: linkOf("main", 1), plans: [claude("max", { created: "2026-12-16" })] }],
      list: ["max"],
      facts: [reading("max")],
    });
    await plans.open();
    await plans.press("🟢 max");
    expect(plans.text()).toContain("<b>Plan</b>: claude setup-token, made 2026-12-16");
    expect(plans.text()).toContain("<b>State</b>: ready");
    expect(plans.buttons()).toEqual(["⬜ images.generate", "🔌 Detach", "🗑 Delete", "⬅️ Plans"]);
    await plans.press("⬜ images.generate");
    expect(plans.calls).toEqual(["allow main max images.generate true"]);
    expect(plans.buttons()[0]).toBe("✅ images.generate");
    expect(plans.text()).toContain("may be spent on <code>images.generate</code> now");
    await plans.press("✅ images.generate");
    expect(plans.calls.at(-1)).toBe("allow main max images.generate false");
    expect(plans.buttons()[0]).toBe("⬜ images.generate");
  });

  it("detaches a plan from this bot's list only, after confirming", async () => {
    const plans = setup({
      custodians: [{ link: linkOf("main", 1), plans: [claude("max"), claude("pro")] }],
      list: ["max", "pro"],
    });
    await plans.open();
    await plans.press("🟢 pro");
    await plans.press("🔌 Detach");
    expect(plans.text()).toContain("Detach pro?");
    await plans.press("🔌 Yes, detach it");
    expect(plans.calls).toEqual(["set max"]);
    expect(plans.text()).toContain("🔌 <code>pro</code> is detached from this bot.");
    expect(plans.buttons()).toEqual(["🟢 max", "↻ Refresh", "✖️ Cancel"]);
  });

  it("deletes a plan, naming the bots that list it first, and detaches it from them", async () => {
    const plans = setup({
      custodians: [{ link: linkOf("main", 1), plans: [claude("max"), claude("pro")] }],
      list: ["max", "pro"],
      otherBots: { family: ["pro"], work: ["max"] },
    });
    await plans.open();
    await plans.press("🟢 pro");
    await plans.press("🗑 Delete");
    expect(plans.text()).toContain("Delete pro?");
    expect(plans.text()).toContain(
      "Bots whose config lists it, and that lose it: <code>thisbot</code>, <code>family</code>.",
    );
    await plans.press("🗑 Yes, delete it");
    expect(plans.calls).toEqual(["delete main pro", "forget me@box pro", "detach-all pro"]);
    expect(plans.list()).toEqual(["max"]);
    expect(plans.otherBots.family).toEqual([]);
    expect(plans.otherBots.work).toEqual(["max"]);
    expect(plans.text()).toContain("🗑 <code>pro</code> is deleted from me@box.");
    expect(plans.text()).toContain("Detached from <code>thisbot</code>, <code>family</code>.");
  });

  it("keeps the bots' lists when another custodian still has a plan by the name", async () => {
    const plans = setup({
      custodians: [
        { link: linkOf("main", 1), plans: [claude("max")] },
        { link: linkOf("svc", 2, { user: "svc" }), plans: [claude("max")] },
      ],
      list: ["max"],
    });
    await plans.open();
    await plans.press("🟢 max · svc@box");
    await plans.press("🗑 Delete");
    await plans.press("🗑 Yes, delete it");
    expect(plans.calls).toEqual(["delete svc max", "forget svc@box max"]);
    expect(plans.list()).toEqual(["max"]);
    expect(plans.text()).toContain("Another custodian has a plan by that name");
  });

  it("says when the bot has no list, or no plans", async () => {
    const none = setup({ custodians: [], list: undefined });
    await none.open();
    expect(none.text()).toContain("This bot has no plan list");
    expect(none.text()).toContain("No runner is attached");
    const empty = setup({ custodians: [{ link: linkOf("main", 1), plans: [] }], list: [] });
    await empty.open();
    expect(empty.text()).toContain("No plans");
  });
});
