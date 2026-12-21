/**
 * A model call's tokens, read from what its provider reported spending (`usage`, its numbers by
 * name, nested ones by a dotted path: `output_tokens_details.image_tokens`), for the token
 * roll-up and the GenAI metrics and spans (docs/design/model-tools.md#metering). OpenAI's image
 * endpoint (Codex's `gpt-image-*`) reports `input_tokens` and `output_tokens`, each with
 * `*_tokens_details.text_tokens` and `.image_tokens`: image tokens are a kind of their own, priced
 * apart from text, so the split is kept. Whatever a total holds beyond its split is of no known
 * modality.
 */
import { MAX_METER_TOKENS } from "../shared/protocol.js";

export interface ModelCallTokens {
  /** Every input token, cached ones included (as the GenAI conventions count them). */
  input: number;
  output: number;
  /** Input tokens served from the provider's cache (part of `input`). */
  cacheRead: number;
  /** Input and output tokens by modality: parts of `input` and `output`. */
  inputText: number;
  inputImage: number;
  outputText: number;
  outputImage: number;
}

/** A whole, non-negative token count the provider reported under `key`; undefined: none. */
function count(usage: Readonly<Record<string, number>>, key: string): number | undefined {
  const value = usage[key];
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_METER_TOKENS
    ? value
    : undefined;
}

/**
 * The tokens a call's `usage` reports; undefined when it reports none (an old runner, a provider
 * that reports no tokens). A total the provider left out is the sum of its split; a split is
 * held within its total.
 */
export function modelCallTokens(
  usage: Readonly<Record<string, number>> | undefined,
): ModelCallTokens | undefined {
  if (usage === undefined) {
    return undefined;
  }
  const side = (name: "input" | "output") => {
    const text = count(usage, `${name}_tokens_details.text_tokens`) ?? 0;
    const image = count(usage, `${name}_tokens_details.image_tokens`) ?? 0;
    const total = count(usage, `${name}_tokens`) ?? text + image;
    const heldImage = Math.min(image, total);
    return { total, image: heldImage, text: Math.min(text, total - heldImage) };
  };
  const input = side("input");
  const output = side("output");
  if (input.total === 0 && output.total === 0) {
    return undefined;
  }
  return {
    input: input.total,
    output: output.total,
    cacheRead: Math.min(count(usage, "input_tokens_details.cached_tokens") ?? 0, input.total),
    inputText: input.text,
    inputImage: input.image,
    outputText: output.text,
    outputImage: output.image,
  };
}
