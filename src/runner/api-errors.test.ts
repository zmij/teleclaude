import { describe, expect, it } from "vitest";
import {
  apiErrorHint,
  apiErrorInfoOf,
  apiName,
  MAX_ERROR_MESSAGE,
  saidLine,
  transientWhat,
} from "./api-errors.js";

const NOW = 1_800_000_000_000;

/** claude's assistant record for an API error: its text, and the fields recent claude adds. */
const apiError = (text: string, extra: Record<string, unknown> = {}) => ({
  type: "assistant",
  error: "rate_limit",
  message: { role: "assistant", content: [{ type: "text", text }] },
  ...extra,
});

describe("apiErrorInfoOf", () => {
  it("reads the Codex proxy's refusal while it cools down after a usage limit", () => {
    const body = JSON.stringify({
      type: "error",
      error: {
        type: "rate_limit_error",
        message:
          "All credentials for model gpt-6.3-astra are cooling down via provider codex (last error: usage_limit_reached: The usage limit has been reached) (retry after 2h22m16s)",
      },
    });
    const info = apiErrorInfoOf(apiError(`API Error: 429 ${body}`), NOW);
    expect(info).toEqual({
      status: 429,
      type: "rate_limit_error",
      message: expect.stringMatching(/^All credentials for model gpt-6\.3-astra are cooling down/),
      retryAt: NOW + (2 * 3600 + 22 * 60 + 16) * 1000,
      limit: "the plan's usage limit",
      usage: true,
    });
  });

  it("reads OpenAI's usage limit, passed through as it came", () => {
    const body = JSON.stringify({
      error: {
        type: "usage_limit_reached",
        message: "The usage limit has been reached",
        plan_type: "plus",
        resets_at: 1_800_009_454,
        limit_window_minutes: 300,
        resets_in_seconds: 9454,
      },
    });
    const info = apiErrorInfoOf(apiError(`API Error: 429 ${body}`), NOW);
    expect(info).toMatchObject({
      status: 429,
      type: "usage_limit_reached",
      message: "The usage limit has been reached",
      retryAt: NOW + 9_454_000,
      limit: "the plus plan's usage limit",
      usage: true,
    });
  });

  it("reads an upstream body a proxy wrapped in its own message", () => {
    const upstream = JSON.stringify({
      error: {
        type: "tokens",
        message:
          "Rate limit reached for gpt-6 on tokens per min (TPM): Limit 30000, Used 29000, Requested 2000. Please try again in 1m30s.",
      },
    });
    const body = JSON.stringify({
      type: "error",
      error: { type: "rate_limit_error", message: upstream },
    });
    const info = apiErrorInfoOf(apiError(`API Error: 429 ${body}`), NOW);
    expect(info).toMatchObject({
      status: 429,
      type: "tokens",
      message: expect.stringMatching(/^Rate limit reached for gpt-6 on tokens per min/),
      retryAt: NOW + 90_000,
      limit: "tokens per minute",
    });
    expect(info.usage).toBeUndefined();
  });

  it("takes claude's own fields over the text, and a Retry-After the text carries", () => {
    const info = apiErrorInfoOf(
      apiError("API Error: Request rejected. Retry-After: 120", {
        api_error_status: 429,
        api_error_type: "rate_limit_error",
        api_error_origin: "first_party",
      }),
      NOW,
    );
    expect(info).toEqual({
      status: 429,
      type: "rate_limit_error",
      origin: "first_party",
      message: "Request rejected. Retry-After: 120",
      retryAt: NOW + 120_000,
    });
  });

  it("trims a long message to one line, and knows nothing from a plain text", () => {
    const info = apiErrorInfoOf(apiError(`API Error: 500 ${"x ".repeat(400)}\n\nmore`), NOW);
    expect(info.status).toBe(500);
    expect(info.message).toHaveLength(MAX_ERROR_MESSAGE);
    expect(info.message?.endsWith("…")).toBe(true);
    expect(info.retryAt).toBeUndefined();
    expect(apiErrorInfoOf({ type: "assistant", error: "unknown" }, NOW)).toEqual({});
  });

  it("ignores a reset in the past or absurdly far off", () => {
    const past = apiErrorInfoOf(apiError('API Error: 429 {"error":{"resets_at":1000}}'), NOW);
    expect(past.retryAt).toBeUndefined();
  });
});

describe("the provider's name and the texts", () => {
  it("names OpenAI's API for a session on Codex, unless Anthropic's own API answered", () => {
    expect(apiName("codex", {})).toBe("OpenAI's API (Codex)");
    expect(apiName("codex", { origin: "first_party" })).toBe("Claude's API");
    expect(apiName("anthropic", {})).toBe("Claude's API");
    expect(apiName(undefined, undefined)).toBe("Claude's API");
  });

  it("names the limit, and Claude's short one when none is known", () => {
    expect(transientWhat("rate_limit", "Claude's API", {})).toBe(
      "Claude's API is rate limiting (a short limit, not the usage limit)",
    );
    expect(transientWhat("rate_limit", "OpenAI's API (Codex)", {})).toBe(
      "OpenAI's API (Codex) is rate limiting",
    );
    expect(
      transientWhat("rate_limit", "OpenAI's API (Codex)", { limit: "requests per minute" }),
    ).toBe("OpenAI's API (Codex) is rate limiting (requests per minute)");
    expect(
      transientWhat("rate_limit", "OpenAI's API (Codex)", {
        usage: true,
        limit: "the plan's usage limit",
      }),
    ).toBe("the plan's usage limit on OpenAI's API (Codex) is reached");
    expect(transientWhat("server_error", "Claude's API", { status: 500 })).toBe(
      "The connection to Claude's API failed (500)",
    );
    expect(transientWhat("overloaded", "Claude's API", {})).toBe("Claude's API is overloaded");
  });

  it("gives Codex's own hints, and the error's words on a line", () => {
    expect(apiErrorHint("authentication_failed", "OpenAI's API (Codex)")).toMatch(
      /teleclaude proxy login/,
    );
    expect(apiErrorHint("authentication_failed", "Claude's API")).toMatch(/claude \/login/);
    expect(apiErrorHint("something_new", "Claude's API")).toBe("retrying won't help.");
    expect(saidLine("Claude's API", { message: "Overloaded" })).toBe(
      "\nClaude's API said: Overloaded",
    );
    expect(saidLine("Claude's API", {})).toBe("");
  });
});
