import { describe, expect, it } from "vitest";
import { parseModelCallEvent, parseModelFacts, sameModelFacts } from "./model-calls.js";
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

describe("model calls on the wire", () => {
  const CALL = "mc-0123456789abcdef01234567";
  const EVENT = {
    type: "model-call",
    call: CALL,
    capability: "images.generate",
    provider: "codex",
    harness: "codex",
    plan: "work",
    request: {
      model: "gpt-image-2",
      prompt: "a cat",
      inputs: [{ transfer: "0123456789abcdef", size: 9, mime: "image/png", name: "in.png" }],
    },
  };

  it("takes a model-call event as the runner gets it, and nothing else", () => {
    expect(parseModelCallEvent(EVENT)).toEqual(EVENT);
    expect(parseModelCallEvent({ ...EVENT, call: "img-1" })).toBeUndefined();
    expect(parseModelCallEvent({ ...EVENT, capability: "shell.run" })).toBeUndefined();
    expect(
      parseModelCallEvent({
        ...EVENT,
        request: { ...EVENT.request, inputs: [{ transfer: "../x", size: 9, mime: "image/png" }] },
      }),
    ).toBeUndefined();
  });

  it("takes a result with pictures or an error, never both or neither", () => {
    const base = { id: 1, type: "model-call-result", sessionId: "s", call: CALL };
    const images = [{ upload: "0123456789abcdef", mime: "image/png" }];
    expect(parseRequest({ ...base, images, usage: { output_tokens: 3 } })).toEqual({
      ...base,
      images,
      usage: { output_tokens: 3 },
    });
    const error = { kind: "limited", message: "the limit", retryAt: 5 };
    expect(parseRequest({ ...base, error })).toEqual({ ...base, error });
    expect(() => parseRequest(base)).toThrow(/pictures or an error/);
    expect(() => parseRequest({ ...base, images, error })).toThrow(/pictures or an error/);
    expect(() => parseRequest({ ...base, error: { kind: "boom", message: "x" } })).toThrow(
      /kind and a message/,
    );
    expect(() => parseRequest({ ...base, call: "x" })).toThrow(/model call's id/);
  });

  it("takes the plan's reading with a result, and leaves it out when there is none", () => {
    const base = { id: 1, type: "model-call-result", sessionId: "s", call: CALL };
    const error = { kind: "limited", message: "the limit" };
    const reading = {
      windows: [{ kind: "five_hour", percentUsed: 100, resetsAt: 5 }],
      limited: true,
      resetsAt: 5,
    };
    expect(parseRequest({ ...base, error, reading })).toEqual({ ...base, error, reading });
    expect(parseRequest({ ...base, error })).not.toHaveProperty("reading");
    expect(() => parseRequest({ ...base, error, reading: { windows: [] } })).toThrow(
      /reading\.limited/,
    );
    expect(() =>
      parseRequest({
        ...base,
        error,
        reading: { windows: [{ kind: "x", percentUsed: -1 }], limited: false },
      }),
    ).toThrow(/percentUsed/);
  });
});
