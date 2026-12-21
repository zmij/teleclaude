import { describe, expect, it } from "vitest";
import { modelCallTokens } from "../shared/model-call-tokens.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { SwitchboardTelemetry } from "./telemetry.js";

describe("a model call's tokens", () => {
  it("reads OpenAI's image usage, its totals and their split by modality", () => {
    expect(
      modelCallTokens({
        input_tokens: 60,
        output_tokens: 1300,
        total_tokens: 1360,
        "input_tokens_details.text_tokens": 40,
        "input_tokens_details.image_tokens": 10,
        "input_tokens_details.cached_tokens": 30,
        "output_tokens_details.image_tokens": 1300,
      }),
    ).toEqual({
      input: 60,
      output: 1300,
      cacheRead: 30,
      inputText: 40,
      inputImage: 10,
      outputText: 0,
      outputImage: 1300,
    });
  });

  it("sums a total left out from its split, and holds a split within its total", () => {
    expect(
      modelCallTokens({
        "output_tokens_details.text_tokens": 5,
        "output_tokens_details.image_tokens": 20,
        input_tokens: 10,
        "input_tokens_details.image_tokens": 50,
        "input_tokens_details.text_tokens": 50,
      }),
    ).toMatchObject({ input: 10, inputImage: 10, inputText: 0, output: 25, outputImage: 20 });
  });

  it("reads nothing from no usage, no tokens, or nonsense", () => {
    expect(modelCallTokens(undefined)).toBeUndefined();
    expect(modelCallTokens({ credits: 3 })).toBeUndefined();
    expect(modelCallTokens({ input_tokens: -1, output_tokens: 1.5 })).toBeUndefined();
    expect(modelCallTokens({ input_tokens: 0, output_tokens: 0 })).toBeUndefined();
  });
});

describe("a model call's span", () => {
  const request = { capability: "images.generate", provider: "codex", model: "gpt-image-2" };
  const made = {
    ok: true as const,
    images: [],
    model: "gpt-image-2",
    runner: "pics",
    plan: "work",
    source: { runner: "runner-id", plan: "work" },
  };

  it("is the child of the span current when it is made, with the cache and no empty parts", async () => {
    const spans: SpanRecord[] = [];
    const telemetry = new SwitchboardTelemetry({
      tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }),
    });
    await telemetry.tracer.withSpan("ipc images", { kind: "server" }, () =>
      telemetry.modelCall(request, async () => ({
        ...made,
        usage: {
          input_tokens: 20,
          output_tokens: 100,
          "input_tokens_details.cached_tokens": 5,
        },
      })),
    );
    const [call, ipc] = spans;
    expect(call).toMatchObject({
      name: "generate_content gpt-image-2",
      kind: "client",
      parentSpanId: ipc?.spanId,
      traceId: ipc?.traceId,
      attributes: {
        "gen_ai.request.model": "gpt-image-2",
        "teleclaude.capability": "images.generate",
        "teleclaude.provider": "codex",
        "teleclaude.runner": "runner-id",
        "gen_ai.usage.input_tokens": 20,
        "gen_ai.usage.cache_read.input_tokens": 5,
        "gen_ai.usage.output_tokens": 100,
      },
    });
    expect(call?.attributes["gen_ai.usage.image.output_tokens"]).toBeUndefined();
  });

  it("starts a trace of its own with nothing current, and fails when the call throws", async () => {
    const spans: SpanRecord[] = [];
    const telemetry = new SwitchboardTelemetry({
      tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }),
    });
    await expect(
      telemetry.modelCall({ capability: "images.generate", provider: "codex" }, async () => {
        throw new Error("broken");
      }),
    ).rejects.toThrow("broken");
    expect(spans).toEqual([
      expect.objectContaining({
        name: "generate_content",
        error: "broken",
        attributes: expect.objectContaining({ "error.type": "exception" }),
      }),
    ]);
    expect(spans[0]?.parentSpanId).toBeUndefined();
  });

  it("counts a cache read as of no known modality on the cache counter", () => {
    const telemetry = new SwitchboardTelemetry();
    telemetry.meteredModelCall({
      route: "images.generate",
      provider: "codex",
      model: "gpt-image-2",
      caller: { kind: "app", name: "board" },
      trigger: { kind: "app", id: "board" },
      tokens: {
        input: 20,
        output: 0,
        cacheRead: 5,
        inputText: 20,
        inputImage: 0,
        outputText: 0,
        outputImage: 0,
      },
    });
    const points = (name: string) =>
      telemetry.snapshot().find((metric) => metric.name === `gen_ai.client.inference.usage.${name}`)
        ?.points ?? [];
    expect(points("cache_read.input_tokens")).toEqual([
      expect.objectContaining({
        value: 5,
        attributes: expect.objectContaining({
          "gen_ai.token.modality": "unknown",
          "teleclaude.app": "board",
          "teleclaude.caller": "app",
          "teleclaude.trigger.name": "board",
        }),
      }),
    ]);
    expect(
      points("input_tokens").map((point) => point.attributes["gen_ai.token.modality"]),
    ).toEqual(["text"]);
    expect(points("output_tokens")).toEqual([]);
  });
});
