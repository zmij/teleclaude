import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import type { CodexProcess } from "../../bridge/budget.js";
import { ImageError, type ImageRequest } from "../../shared/images.js";
import { accessOf, authClaimsOf, readCodexImageAccess } from "./codex-image-access.js";
import {
  addUsage,
  CODEX_DEFAULT_MODEL,
  type CodexImageDeps,
  CodexImageProvider,
  codexModelCall,
  codexModelCapabilities,
  errorOf,
  flattenUsage,
} from "./codex-images.js";

const ACCOUNT = "acct-fake-0001";

/** A fake access token: a JWT's shape, with the auth claims Codex's tokens carry. */
function fakeToken(claims: Record<string, unknown>): string {
  return [
    Buffer.from('{"alg":"none"}').toString("base64url"),
    Buffer.from(JSON.stringify({ "https://api.openai.com/auth": claims })).toString("base64url"),
    "fakesignaturefakesignature",
  ].join(".");
}

const TOKEN = fakeToken({ chatgpt_account_id: ACCOUNT });
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
const NOW = 1_800_000_000_000;
const USER_AGENT = "teleclaude/0.179.0 (Ubuntu 26.4.0; x86_64) xterm";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

type Answer = Response | Error | ((call: Call) => Response | Promise<Response>);

/** How the fake `codex app-server` answers one method: a result, an error, or nothing. */
type MethodAnswer = { result: unknown } | { error: { message: string } } | "silent";

/** The answers of a signed-in CLI on the OpenAI provider, as the real one gave (shapes). */
const DEFAULT_ANSWERS: Record<string, MethodAnswer> = {
  initialize: { result: { userAgent: USER_AGENT, codexHome: "/home/someone/.codex" } },
  getAuthStatus: {
    result: { authMethod: "chatgpt", authToken: TOKEN, requiresOpenaiAuth: true },
  },
  "account/read": {
    result: { account: { type: "chatgpt", email: null, planType: "plus" }, userId: null },
  },
  "modelProvider/list": {
    result: {
      data: [
        {
          id: "openai",
          name: "OpenAI",
          canEdit: false,
          baseUrl: null,
          settings: { type: "openai" },
        },
      ],
      defaultProviderId: "openai",
      canChangeDefault: true,
    },
  },
  "modelProvider/capabilities/read": { result: { imageGeneration: true, webSearch: true } },
  "experimentalFeature/list": {
    result: {
      data: [{ name: "view_image", enabled: true }],
      nextCursor: "page-2",
    },
  },
  "experimentalFeature/list#page-2": {
    result: { data: [{ name: "image_generation", enabled: true }], nextCursor: null },
  },
  "configRequirements/read": { result: { requirements: null } },
};

interface FakeCodex {
  start: () => CodexProcess;
  /** What each started process was sent, a list of messages per process. */
  sent: Record<string, unknown>[][];
  killed: number;
}

function fakeCodex(
  overrides: Record<string, MethodAnswer> = {},
  exit?: NodeJS.ErrnoException,
): FakeCodex {
  const answers = { ...DEFAULT_ANSWERS, ...overrides };
  const fake: FakeCodex = { start: () => undefined as never, sent: [], killed: 0 };
  fake.start = () => {
    const sent: Record<string, unknown>[] = [];
    fake.sent.push(sent);
    let onLine: ((line: string) => void) | undefined;
    let onExit: ((error?: Error) => void) | undefined;
    return {
      write: (line) => {
        const message = JSON.parse(line) as Record<string, unknown>;
        sent.push(message);
        if (message.id === undefined) {
          return;
        }
        if (exit !== undefined) {
          queueMicrotask(() => onExit?.(exit));
          return;
        }
        const cursor = (message.params as { cursor?: string } | undefined)?.cursor;
        const answer = answers[`${message.method}${cursor === undefined ? "" : `#${cursor}`}`];
        if (answer === undefined || answer === "silent") {
          return;
        }
        queueMicrotask(() => onLine?.(JSON.stringify({ id: message.id, ...answer })));
      },
      onLine: (listener) => {
        onLine = listener;
      },
      onExit: (listener) => {
        onExit = listener;
      },
      kill: () => {
        fake.killed++;
      },
    };
  };
  return fake;
}

function fakeDeps(
  options: {
    app?: Record<string, MethodAnswer>;
    exit?: NodeJS.ErrnoException;
    answers?: Answer[];
    env?: Record<string, string>;
  } = {},
) {
  const calls: Call[] = [];
  const answers = [...(options.answers ?? [])];
  const codex = fakeCodex(options.app, options.exit);
  const deps: CodexImageDeps = {
    startCodex: codex.start,
    env: options.env ?? {},
    fetch: async (input, init) => {
      const call = { url: String(input), init };
      calls.push(call);
      const answer = answers.shift();
      if (answer === undefined) {
        throw new Error(`unexpected call to ${call.url}`);
      }
      if (answer instanceof Error) {
        throw answer;
      }
      return typeof answer === "function" ? answer(call) : answer;
    },
    now: () => NOW,
  };
  return { deps, calls, codex };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** The shape Codex's image endpoint answered with (2026-12-20), the image shortened. */
const ANSWER = {
  created: 1797786678,
  background: "opaque",
  data: [{ b64_json: b64(PNG), encrypted_edit_state: "opaque", generation_id: "g-1" }],
  model: "gpt-image-2-codex",
  output_format: "png",
  quality: "low",
  safety_identifier: null,
  size: "1536x1024",
  usage: {
    input_tokens: 19,
    input_tokens_details: { image_tokens: 0, text_tokens: 19 },
    output_tokens: 343,
    output_tokens_details: { image_tokens: 343, text_tokens: 0 },
    total_tokens: 362,
  },
};

const USAGE = {
  input_tokens: 19,
  "input_tokens_details.image_tokens": 0,
  "input_tokens_details.text_tokens": 19,
  output_tokens: 343,
  "output_tokens_details.image_tokens": 343,
  "output_tokens_details.text_tokens": 0,
  total_tokens: 362,
};

const REQUEST: ImageRequest = {
  model: CODEX_DEFAULT_MODEL,
  prompt: "A red circle",
  count: 1,
  quality: "low",
  format: "png",
};

const signal = () => new AbortController().signal;

async function refusal(promise: Promise<unknown>): Promise<ImageError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ImageError);
  return error as ImageError;
}

describe("the Codex image adapter", () => {
  it("generates at Codex's endpoint with the CLI's sign-in and Codex's headers", async () => {
    const { deps, calls, codex } = fakeDeps({ answers: [json(ANSWER)] });
    const result = await new CodexImageProvider(deps).generate(REQUEST, signal());
    const sent = codex.sent[0] ?? [];
    expect(sent.slice(0, 3)).toEqual([
      { id: 0, method: "initialize", params: { clientInfo: { name: "teleclaude", version: "1" } } },
      { method: "initialized" },
      { id: 1, method: "getAuthStatus", params: { includeToken: true, refreshToken: false } },
    ]);
    expect(sent.map((message) => message.method).slice(3)).toEqual([
      "account/read",
      "modelProvider/list",
      "modelProvider/capabilities/read",
      "experimentalFeature/list",
      "configRequirements/read",
      "experimentalFeature/list",
    ]);
    expect(codex.sent).toHaveLength(1);
    expect(codex.killed).toBe(1);
    expect(calls).toHaveLength(1);
    const call = calls[0] as Call;
    expect(call.url).toBe("https://chatgpt.com/backend-api/codex/images/generations");
    expect(call.init?.method).toBe("POST");
    expect(call.init?.headers).toEqual({
      originator: "teleclaude",
      "user-agent": USER_AGENT,
      version: "0.179.0",
      "chatgpt-account-id": ACCOUNT,
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
    });
    // As Codex's own tool sends it: no n, the size auto.
    expect(JSON.parse(String(call.init?.body))).toEqual({
      model: "gpt-image-2",
      prompt: "A red circle",
      size: "auto",
      quality: "low",
      output_format: "png",
    });
    expect(result.images).toEqual([{ bytes: PNG, mime: "image/png" }]);
    expect(result.revisedPrompt).toBeUndefined();
    expect(result.usage).toEqual(USAGE);
  });

  it("calls the provider's base URL when Codex's config moves it, with its other headers", async () => {
    const { deps, calls } = fakeDeps({
      answers: [json(ANSWER)],
      env: { OPENAI_ORGANIZATION: "org-fake", OPENAI_PROJECT: "proj-fake" },
      app: {
        getAuthStatus: {
          result: {
            authMethod: "chatgptAuthTokens",
            authToken: fakeToken({ chatgpt_account_id: ACCOUNT, chatgpt_account_is_fedramp: true }),
          },
        },
        "modelProvider/list": {
          result: {
            data: [
              {
                id: "openai",
                baseUrl: "https://gateway.example/backend-api/codex/",
                settings: { type: "openai" },
              },
            ],
            defaultProviderId: "openai",
          },
        },
        "configRequirements/read": { result: { requirements: { enforceResidency: "us" } } },
      },
    });
    await new CodexImageProvider(deps).generate(REQUEST, signal());
    expect(calls[0]?.url).toBe("https://gateway.example/backend-api/codex/images/generations");
    expect(calls[0]?.init?.headers).toMatchObject({
      "OpenAI-Organization": "org-fake",
      "OpenAI-Project": "proj-fake",
      "x-openai-internal-codex-residency": "us",
      "X-OpenAI-Fedramp": "true",
      "chatgpt-account-id": ACCOUNT,
    });
  });

  it("makes several images with a call each, adding up their usage", async () => {
    const { deps, calls, codex } = fakeDeps({
      answers: [json(ANSWER), json({ ...ANSWER, data: [{ b64_json: b64(JPEG) }] }), json(ANSWER)],
    });
    const result = await new CodexImageProvider(deps).generate(
      { ...REQUEST, count: 3, size: "auto" },
      signal(),
    );
    expect(calls).toHaveLength(3);
    // One sign-in for the request.
    expect(codex.sent).toHaveLength(1);
    expect(new Set(calls.map((call) => call.init?.body)).size).toBe(1);
    expect(result.images).toEqual([
      { bytes: PNG, mime: "image/png" },
      { bytes: JPEG, mime: "image/jpeg" },
      { bytes: PNG, mime: "image/png" },
    ]);
    expect(result.usage).toEqual(
      Object.fromEntries(Object.entries(USAGE).map(([name, value]) => [name, value * 3])),
    );
  });

  it("returns the images of a batch's other calls when one fails, with that call's failure", async () => {
    const { deps, calls } = fakeDeps({
      answers: [json(ANSWER), json({ error: { message: "boom" } }, 500), json(ANSWER)],
    });
    const result = await new CodexImageProvider(deps).generate({ ...REQUEST, count: 3 }, signal());
    expect(calls).toHaveLength(3);
    expect(result.images).toHaveLength(2);
    expect(result.failures).toHaveLength(1);
    expect(result.failures?.[0]?.kind).toBe("failed");
    expect(result.failures?.[0]?.message).toEqual(expect.any(String));
  });

  it("fails the request with the first call's error only when every call failed", async () => {
    const { deps, calls } = fakeDeps({
      answers: [json({ error: { message: "no" } }, 403), json({ error: { message: "boom" } }, 500)],
    });
    const error = await refusal(
      new CodexImageProvider(deps).generate({ ...REQUEST, count: 2 }, signal()),
    );
    expect(calls).toHaveLength(2);
    expect(error.kind).toBe("unavailable");
  });

  it("has no failures when every call of a batch made its image", async () => {
    const { deps } = fakeDeps({ answers: [json(ANSWER), json(ANSWER)] });
    const result = await new CodexImageProvider(deps).generate({ ...REQUEST, count: 2 }, signal());
    expect(result.images).toHaveLength(2);
    expect(result).not.toHaveProperty("failures");
  });

  it("fetches an image answered by URL, and keeps the revised prompt", async () => {
    const { deps, calls } = fakeDeps({
      answers: [
        json({
          data: [{ url: "https://images.example/1.jpg", revised_prompt: "A crimson circle" }],
        }),
        new Response(JPEG, { headers: { "content-type": "image/jpeg" } }),
      ],
    });
    const result = await new CodexImageProvider(deps).generate(
      { model: REQUEST.model, prompt: REQUEST.prompt, count: 1 },
      signal(),
    );
    expect(calls[1]?.url).toBe("https://images.example/1.jpg");
    expect(result.images).toEqual([{ bytes: JPEG, mime: "image/jpeg" }]);
    expect(result.revisedPrompt).toBe("A crimson circle");
    expect(result.usage).toBeUndefined();
  });

  it("edits with the inputs as data URLs in images, as Codex's edit request has them", async () => {
    const { deps, calls } = fakeDeps({ answers: [json(ANSWER)] });
    await new CodexImageProvider(deps).edit(
      {
        ...REQUEST,
        background: "transparent",
        inputs: [
          { bytes: PNG, mime: "image/png", name: "sketch.png" },
          { bytes: JPEG, mime: "image/jpeg" },
        ],
      },
      signal(),
    );
    expect(calls[0]?.url).toBe("https://chatgpt.com/backend-api/codex/images/edits");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      model: "gpt-image-2",
      prompt: "A red circle",
      images: [
        { image_url: `data:image/png;base64,${b64(PNG)}` },
        { image_url: `data:image/jpeg;base64,${b64(JPEG)}` },
      ],
      size: "auto",
      quality: "low",
      background: "transparent",
      output_format: "png",
    });
  });

  it("refuses what Codex itself makes no images with, naming why, and calls nothing", async () => {
    const auth = (result: Record<string, unknown>): Record<string, MethodAnswer> => ({
      getAuthStatus: { result },
    });
    for (const [app, why, fix] of [
      [auth({ authMethod: null, authToken: null }), "the Codex CLI isn't signed in", "codex login"],
      [
        auth({ authMethod: "apikey", authToken: "sk-fake" }),
        "Codex makes no images with its apikey sign-in, only with a ChatGPT one",
        "codex login",
      ],
      [
        auth({ authMethod: "personalAccessToken", authToken: null }),
        "Codex makes images with its personalAccessToken sign-in, but codex app-server never gives that sign-in's credentials to a client",
        undefined,
      ],
      [
        auth({ authMethod: "chatgpt", authToken: null }),
        "the Codex CLI's ChatGPT sign-in has no token to use",
        "codex login",
      ],
      [
        { "account/read": { result: { account: { type: "chatgpt", planType: "free" } } } },
        "Codex makes no images on the ChatGPT Free plan",
        undefined,
      ],
      [
        {
          "experimentalFeature/list": {
            result: { data: [{ name: "image_generation", enabled: false }], nextCursor: null },
          },
        },
        "Codex's image_generation feature is off",
        "codex features enable image_generation",
      ],
      [
        { "modelProvider/capabilities/read": { result: { imageGeneration: false } } },
        "Codex's model provider doesn't offer image generation",
        undefined,
      ],
      [
        {
          "modelProvider/list": {
            result: {
              data: [{ id: "corp", baseUrl: null, settings: { type: "customGateway" } }],
              defaultProviderId: "corp",
            },
          },
        },
        "Codex's model provider is corp (customGateway); images are made only with the OpenAI provider, whose headers clients can see",
        undefined,
      ],
      [
        { getAuthStatus: { error: { message: "unknown method" } } },
        "the Codex CLI didn't say how to make images",
        "codex login",
      ],
    ] as [Record<string, MethodAnswer>, string, string | undefined][]) {
      const { deps, calls } = fakeDeps({ app });
      const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
      expect(error).toMatchObject({ kind: "unavailable", message: why });
      expect(error.fix).toBe(fix);
      expect(calls).toEqual([]);
    }
    const missing = fakeDeps({
      exit: Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" }),
    });
    const error = await refusal(new CodexImageProvider(missing.deps).generate(REQUEST, signal()));
    expect(error).toMatchObject({
      kind: "unavailable",
      message: "the Codex CLI isn't installed",
      fix: "install the Codex CLI, then codex login",
    });
  });

  it("fails when the endpoint can't be reached", async () => {
    const down = Object.assign(new TypeError("fetch failed"), {
      cause: { code: "ENOTFOUND" },
    });
    const { deps } = fakeDeps({ answers: [down] });
    const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
    expect(error.kind).toBe("failed");
    expect(error.detail).toBe("ENOTFOUND");
  });

  it("passes the caller's abort on as it is, from the call and from app-server", async () => {
    const controller = new AbortController();
    const { deps } = fakeDeps({
      answers: [
        () => {
          controller.abort(new Error("cancelled"));
          throw new DOMException("aborted", "AbortError");
        },
      ],
    });
    await expect(new CodexImageProvider(deps).generate(REQUEST, controller.signal)).rejects.toThrow(
      "cancelled",
    );

    const midBatch = new AbortController();
    const batch = fakeDeps({
      answers: [
        json(ANSWER),
        () => {
          midBatch.abort(new Error("stopped"));
          throw new DOMException("aborted", "AbortError");
        },
      ],
    });
    await expect(
      new CodexImageProvider(batch.deps).generate({ ...REQUEST, count: 3 }, midBatch.signal),
    ).rejects.toThrow("stopped");
    expect(batch.calls).toHaveLength(2);

    const waiting = new AbortController();
    const silent = fakeDeps({ app: { getAuthStatus: "silent" } });
    const pending = new CodexImageProvider(silent.deps).generate(REQUEST, waiting.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    waiting.abort(new Error("gone"));
    await expect(pending).rejects.toThrow("gone");
    expect(silent.codex.killed).toBe(1);
    expect(silent.calls).toEqual([]);
  });

  it("refuses what it can't make, before calling: a size, more than max-count", async () => {
    const { deps, calls, codex } = fakeDeps({});
    const provider = new CodexImageProvider(deps, { maxCount: 2 });
    for (const [request, edit, message] of [
      [{ ...REQUEST, prompt: "  " }, false, "the prompt is empty"],
      [{ ...REQUEST, count: 0 }, false, "the count must be a whole number from 1"],
      [{ ...REQUEST, count: 3 }, false, "at most 2 images a call (max-count); 3 were asked"],
      [
        { ...REQUEST, size: "1024x1024" },
        false,
        "Codex's image endpoint picks the size itself; 1024x1024 can't be asked (only auto)",
      ],
      [
        { ...REQUEST, inputs: [{ bytes: PNG, mime: "image/png" }] },
        false,
        "input images go to an edit, not a new image",
      ],
      [REQUEST, true, "an edit needs at least one input image"],
    ] as [ImageRequest, boolean, string][]) {
      const error = await refusal(
        edit ? provider.edit(request, signal()) : provider.generate(request, signal()),
      );
      expect(error).toMatchObject({ kind: "invalid", message });
    }
    expect(calls).toEqual([]);
    expect(codex.sent).toEqual([]);
  });

  it("without max-count takes any count", async () => {
    const answers = Array.from({ length: 5 }, () => json(ANSWER));
    const { deps, calls } = fakeDeps({ answers });
    const result = await new CodexImageProvider(deps).generate({ ...REQUEST, count: 5 }, signal());
    expect(result.images).toHaveLength(5);
    expect(calls).toHaveLength(5);
  });

  it("fails an answer with no images", async () => {
    const { deps } = fakeDeps({ answers: [json({ data: [] })] });
    const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
    expect(error.kind).toBe("failed");
  });

  it("reports the model, the one size, the max count, and Codex's gates as health", async () => {
    expect(
      await new CodexImageProvider(fakeDeps().deps, { model: "gpt-image-2.5" }).models(),
    ).toEqual([{ model: "gpt-image-2.5", edits: true, sizes: ["auto"] }]);
    expect(await new CodexImageProvider(fakeDeps().deps, { maxCount: 4 }).models()).toEqual([
      { model: "gpt-image-2", edits: true, sizes: ["auto"], maxCount: 4 },
    ]);
    const healthy = fakeDeps({ app: { getAuthStatus: { result: { authMethod: "chatgpt" } } } });
    expect(await new CodexImageProvider(healthy.deps).health()).toEqual({ ok: true });
    // Health asks without the token.
    expect(healthy.codex.sent[0]?.[2]).toEqual({
      id: 1,
      method: "getAuthStatus",
      params: { includeToken: false, refreshToken: false },
    });
    expect(
      await new CodexImageProvider(
        fakeDeps({ app: { getAuthStatus: { result: { authMethod: null } } } }).deps,
      ).health(),
    ).toEqual({ ok: false, why: "the Codex CLI isn't signed in", fix: "codex login" });
    expect(
      await new CodexImageProvider(
        fakeDeps({
          app: { "account/read": { result: { account: { type: "chatgpt", planType: "free" } } } },
        }).deps,
      ).health(),
    ).toEqual({ ok: false, why: "Codex makes no images on the ChatGPT Free plan" });
  });

  it("never shows the token in what it throws", async () => {
    const { deps } = fakeDeps({ answers: [json({ error: { message: "boom" } }, 500)] });
    const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
    expect(error.kind).toBe("failed");
    expect(error.detail).toBe("HTTP 500: boom");
    expect(`${inspect(error)} ${JSON.stringify(error)}`).not.toContain(TOKEN);
  });
});

describe("what Codex says about making images", () => {
  it("keeps the token secret", () => {
    const access = accessOf({
      method: "chatgpt",
      token: TOKEN,
      wantToken: true,
      account: { account: { type: "chatgpt", planType: "pro" } },
      providers: {
        data: [{ id: "openai", settings: { type: "openai" } }],
        defaultProviderId: "openai",
      },
      capabilities: { imageGeneration: true },
      featureEnabled: true,
      requirements: null,
      userAgent: USER_AGENT,
      env: {},
    });
    expect(access.ok).toBe(true);
    expect(`${inspect(access)} ${JSON.stringify(access)}`).not.toContain(TOKEN);
  });

  it("reads no claims from a token that isn't a JWT", () => {
    expect(authClaimsOf("opaque-token")).toBeUndefined();
    expect(authClaimsOf("a.not-base64-json.c")).toBeUndefined();
    expect(authClaimsOf(`x.${Buffer.from('{"sub":"u"}').toString("base64url")}.y`)).toBeUndefined();
  });

  it("reports an app-server that ends before answering", async () => {
    const codex = fakeCodex({}, new Error("crashed"));
    await expect(
      readCodexImageAccess(codex.start, { token: false, env: {} }, signal()),
    ).rejects.toThrow("crashed");
  });
});

describe("the images API's errors", () => {
  const headers = (entries: Record<string, string> = {}) => new Headers(entries);

  it("a content-policy refusal is refused, its message data", () => {
    const error = errorOf(
      400,
      JSON.stringify({
        error: {
          message: "Your request was rejected by the safety system.",
          type: "image_generation_user_error",
          code: "moderation_blocked",
        },
      }),
      headers(),
      NOW,
    );
    expect(error.kind).toBe("refused");
    expect(error.providerMessage).toBe("Your request was rejected by the safety system.");
  });

  it("the plan's limit is limited, with its reset", () => {
    const usage = errorOf(
      429,
      JSON.stringify({
        error: { type: "usage_limit_reached", message: "limit", resets_in_seconds: 600 },
      }),
      headers(),
      NOW,
    );
    expect(usage.kind).toBe("limited");
    expect(usage.retryAt).toBe(NOW + 600_000);
    expect(usage.limit).toBe("the plan's usage limit");
    const header = errorOf(429, "slow down", headers({ "retry-after": "30" }), NOW);
    expect(header.kind).toBe("limited");
    expect(header.retryAt).toBe(NOW + 30_000);
  });

  it("a bad request is invalid; a refused sign-in unavailable; the rest failed", () => {
    expect(errorOf(400, '{"error":{"message":"bad size"}}', headers(), NOW)).toMatchObject({
      kind: "invalid",
      providerMessage: "bad size",
    });
    expect(errorOf(401, "{}", headers(), NOW)).toMatchObject({
      kind: "unavailable",
      fix: "codex login",
    });
    expect(errorOf(502, "upstream", headers(), NOW)).toMatchObject({
      kind: "failed",
      detail: "HTTP 502: upstream",
    });
  });
});

describe("flattenUsage and addUsage", () => {
  it("keeps numbers by their dotted path and nothing else", () => {
    expect(flattenUsage({ a: 1, b: { c: 2, d: "x" }, e: [3] })).toEqual({ a: 1, "b.c": 2 });
    expect(flattenUsage(undefined)).toBeUndefined();
    expect(flattenUsage({})).toBeUndefined();
  });

  it("adds two calls' usage by name", () => {
    expect(addUsage(undefined, undefined)).toBeUndefined();
    expect(addUsage(undefined, { a: 1 })).toEqual({ a: 1 });
    expect(addUsage({ a: 1, b: 2 }, { a: 3, c: 4 })).toEqual({ a: 4, b: 2, c: 4 });
    expect(addUsage({ a: 1 }, undefined)).toEqual({ a: 1 });
  });
});

describe("codexModelCapabilities", () => {
  const PLAN = { name: "chatgpt", provider: "codex", allow: ["images.generate"] };
  const ENV = { CODEX_HOME: "/custody/chatgpt" };

  it("serves images on a Codex plan that allows them, ready by Codex's gates, asked without the token", async () => {
    const codex = fakeCodex();
    const envs: NodeJS.ProcessEnv[] = [];
    const found = await codexModelCapabilities(PLAN, ENV, (env) => {
      envs.push(env);
      return codex.start();
    });
    expect(found).toEqual([
      {
        capability: "images.generate",
        provider: "codex",
        harness: "codex",
        plan: "chatgpt",
        models: [{ model: CODEX_DEFAULT_MODEL, edits: true, sizes: ["auto"] }],
        ready: { ok: true },
      },
    ]);
    expect(envs).toEqual([ENV]);
    expect(codex.sent[0]).toContainEqual(
      expect.objectContaining({
        method: "getAuthStatus",
        params: expect.objectContaining({ includeToken: false }),
      }),
    );
    expect(codex.killed).toBe(1);
  });

  it("says why it isn't ready; nothing when the plan allows no images, isn't Codex's, or the CLI is missing", async () => {
    const free = fakeCodex({
      "account/read": { result: { account: { type: "chatgpt", planType: "free" } } },
    });
    expect((await codexModelCapabilities(PLAN, ENV, free.start))[0]?.ready).toEqual({
      ok: false,
      why: "Codex makes no images on the ChatGPT Free plan",
    });
    const unused = fakeCodex();
    expect(await codexModelCapabilities({ ...PLAN, allow: [] }, ENV, unused.start)).toEqual([]);
    expect(
      await codexModelCapabilities({ ...PLAN, provider: "claude" }, ENV, unused.start),
    ).toEqual([]);
    expect(unused.sent).toEqual([]);
    const missing = fakeCodex(
      {},
      Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" }),
    );
    expect(await codexModelCapabilities(PLAN, ENV, missing.start)).toEqual([]);
  });
});

describe("codexModelCall", () => {
  const PLAN = { name: "chatgpt", provider: "codex", allow: ["images.generate"] };
  const ENV = { CODEX_HOME: "/custody/chatgpt" };
  const CALL = {
    capability: "images.generate",
    plan: PLAN,
    model: CODEX_DEFAULT_MODEL,
    prompt: "a cat in a hat",
    inputs: [],
  };

  it("makes one picture in the plan's environment", async () => {
    const codex = fakeCodex();
    const envs: NodeJS.ProcessEnv[] = [];
    const posted: string[] = [];
    const result = await codexModelCall(CALL, ENV, new AbortController().signal, {
      start: (env) => {
        envs.push(env);
        return codex.start();
      },
      fetch: async (input) => {
        posted.push(String(input));
        return json(ANSWER);
      },
    });
    expect(result.images).toEqual([{ bytes: PNG, mime: "image/png" }]);
    expect(result.usage).toEqual(USAGE);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatch(/\/images\/generations$/);
    expect(envs).toEqual([ENV]);
  });

  it("refuses a capability or a plan it doesn't serve, before starting Codex", async () => {
    const codex = fakeCodex();
    const signal = new AbortController().signal;
    await expect(
      codexModelCall({ ...CALL, capability: "audio.speak" }, ENV, signal, { start: codex.start }),
    ).rejects.toMatchObject({ kind: "unavailable" });
    await expect(
      codexModelCall({ ...CALL, plan: { ...PLAN, allow: [] } }, ENV, signal, {
        start: codex.start,
      }),
    ).rejects.toBeInstanceOf(ImageError);
    expect(codex.sent).toEqual([]);
  });
});
