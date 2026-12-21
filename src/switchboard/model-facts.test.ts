import { describe, expect, it } from "vitest";
import type { ModelCapability, ModelFacts } from "../shared/model-calls.js";
import { type LinkedFacts, servable } from "./model-facts.js";

function capability(plan: string, ok = true): ModelCapability {
  return {
    capability: "images.generate",
    provider: "codex",
    harness: "codex",
    plan,
    models: [{ model: "gpt-image-2", edits: true }],
    ready: ok ? { ok: true } : { ok: false, why: "signed out", fix: "codex login" },
  };
}

function linked(
  link: string,
  user: string,
  facts: Partial<ModelFacts> & { runner: string },
  at = 1,
): LinkedFacts<string> {
  return {
    link,
    name: `runner-${link}`,
    user,
    facts: { harnesses: ["codex"], capabilities: [], ...facts },
    at,
  };
}

describe("servable", () => {
  it("lists each runner once, with the capabilities its user's runners found through its harnesses", () => {
    const a = "a".repeat(16);
    const b = "b".repeat(16);
    const c = "c".repeat(16);
    const d = "d".repeat(16);
    const list = servable([
      linked("a1", "local", { runner: a, capabilities: [capability("chatgpt")] }),
      // A second link of the same runner: the same runner.
      linked("a2", "local", { runner: a, capabilities: [capability("chatgpt")] }),
      // Of the same user, checked before the plan was there: it can serve it too.
      linked("b1", "local", { runner: b, capabilities: [] }),
      // Another user's runner: its own plans only, whatever the user.
      linked("c1", "ann@", { runner: c, capabilities: [capability("work", false)] }),
      // The same user without the harness: nothing.
      linked("d1", "local", { runner: d, harnesses: [], capabilities: [] }),
    ]);
    expect(
      list.map((entry) => [entry.runner, entry.link, entry.user, entry.capability.plan]),
    ).toEqual([
      [a, "a1", "local", "chatgpt"],
      [b, "b1", "local", "chatgpt"],
      [c, "c1", "ann@", "work"],
    ]);
    expect(list[2]?.capability.ready).toEqual({ ok: false, why: "signed out", fix: "codex login" });
  });

  it("takes the newest report of a harness and plan among the user's runners", () => {
    const a = "a".repeat(16);
    const b = "b".repeat(16);
    const list = servable([
      linked("a1", "local", { runner: a, capabilities: [capability("chatgpt", true)] }, 10),
      linked("b1", "local", { runner: b, capabilities: [capability("chatgpt", false)] }, 20),
    ]);
    expect(list.map((entry) => [entry.runner, entry.capability.ready.ok])).toEqual([
      [a, false],
      [b, false],
    ]);
  });
});
