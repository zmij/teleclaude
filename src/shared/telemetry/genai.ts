/**
 * What a model call's spans have in common, wherever they are written (docs/observability.md#traces):
 * the switchboard's client span of it, and the server span of the runner that makes it. Both follow
 * the OpenTelemetry GenAI conventions with the same names.
 */
import type { ModelCallTokens } from "../model-call-tokens.js";

/**
 * The GenAI conventions' operation for a model call (docs/design/model-tools.md#metering): they
 * name none for image generation, so `generate_content` ("multimodal content generation"), with
 * `gen_ai.output.type` `image` on its span.
 */
export const MODEL_CALL_OPERATION = "generate_content";

/**
 * A bot's model provider as the GenAI conventions name providers: Codex's calls go to OpenAI;
 * one they don't list as it is.
 */
export function genAiProvider(provider: string): string {
  return provider === "codex" ? "openai" : provider;
}

/** A model call's span's name: the operation and, when known, the model. */
export function modelCallSpanName(model: string | undefined): string {
  return model === undefined ? MODEL_CALL_OPERATION : `${MODEL_CALL_OPERATION} ${model}`;
}

/**
 * A model call's tokens as span attributes: the totals and the parts by modality the provider
 * reported (`gen_ai.usage.{text,image}.*`), each only when it is not zero.
 */
export function modelCallTokenAttributes(tokens: ModelCallTokens): Record<string, number> {
  const all: [string, number][] = [
    ["gen_ai.usage.input_tokens", tokens.input],
    ["gen_ai.usage.output_tokens", tokens.output],
    ["gen_ai.usage.cache_read.input_tokens", tokens.cacheRead],
    ["gen_ai.usage.text.input_tokens", tokens.inputText],
    ["gen_ai.usage.image.input_tokens", tokens.inputImage],
    ["gen_ai.usage.text.output_tokens", tokens.outputText],
    ["gen_ai.usage.image.output_tokens", tokens.outputImage],
  ];
  return Object.fromEntries(all.filter(([, count]) => count > 0));
}
