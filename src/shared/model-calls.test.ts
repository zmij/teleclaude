import { describe, expect, it } from "vitest";
import { parseModelFacts, sameModelFacts } from "./model-calls.js";
import { parseRequest } from "./protocol.js";

const RUNNER = "0123456789abcdef";

const FACTS = {
  runner: RUNNER,
  harnesses: ["codex"],
  capabilities: [
    {
      capability: "images.generate",
      provider: "codex",
      harness: "codex",
      plan: "chatgpt",
      models: [{ model: "gpt-image-2", edits: true, sizes: ["auto"] }],
      ready: { ok: true },
    },
    {
      capability: "images.generate",
      provider: "codex",
      harness: "codex",
      plan: "free",
      models: [{ model: "gpt-image-2", edits: true }],
      ready: { ok: false, why: "Codex makes no images on the ChatGPT Free plan" },
    },
  ],
};

describe("parseModelFacts", () => {
  it("takes a runner's facts, dropping an entry that isn't one", () => {
    expect(parseModelFacts(FACTS)).toEqual(FACTS);
    const facts = parseModelFacts({
      ...FACTS,
      harnesses: ["codex", "codex", "Bad Name"],
      capabilities: [
        ...FACTS.capabilities,
        { ...FACTS.capabilities[0], capability: "video.generate" },
        { ...FACTS.capabilities[0], plan: "../x" },
        { ...FACTS.capabilities[0], ready: { ok: false } },
      ],
    });
    expect(facts?.harnesses).toEqual(["codex"]);
    expect(facts?.capabilities).toEqual(FACTS.capabilities);
    expect(parseModelFacts({ ...FACTS, runner: "x" })).toBeUndefined();
    expect(parseModelFacts({ runner: RUNNER })).toBeUndefined();
    expect(sameModelFacts(parseModelFacts(FACTS), FACTS as never)).toBe(true);
  });

  it("rides the runner's claim and model-capabilities", () => {
    expect(
      parseRequest({ id: 1, type: "runner", sessionId: "s", name: "main", modelFacts: FACTS }),
    ).toMatchObject({ modelFacts: FACTS });
    expect(
      parseRequest({ id: 2, type: "model-capabilities", sessionId: "s", facts: FACTS }),
    ).toEqual({ id: 2, type: "model-capabilities", sessionId: "s", facts: FACTS });
    expect(() =>
      parseRequest({ id: 3, type: "model-capabilities", sessionId: "s", facts: {} }),
    ).toThrow(/facts must be a runner's model facts/);
    expect(() =>
      parseRequest({ id: 4, type: "runner", sessionId: "s", name: "main", modelFacts: 1 }),
    ).toThrow(/modelFacts must be/);
  });
});
