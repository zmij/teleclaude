import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import type { CodexProcess } from "../../src/bridge/budget.js";
import {
  addUsage,
  CODEX_BASE_URL,
  CODEX_DEFAULT_MODEL,
  type CodexImageDeps,
  CodexImageProvider,
  errorOf,
  flattenUsage,
} from "./codex.js";
import { accountIdOf, readCodexSignIn, signInOf } from "./codex-sign-in.js";
import { ImageError, type ImageRequest } from "./provider.js";

const ACCOUNT = "acct-fake-0001";
/** A fake access token: a JWT's shape, with the account claim Codex's tokens carry. */
const TOKEN = [
  Buffer.from('{"alg":"none"}').toString("base64url"),
  Buffer.from(
    JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: ACCOUNT } }),
  ).toString("base64url"),
  "fakesignaturefakesignature",
].join(".");
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
const NOW = 1_800_000_000_000;

interface Call {
  url: string;
  init: RequestInit | undefined;
}

type Answer = Response | Error | ((call: Call) => Response | Promise<Response>);

/** How the fake `codex app-server` answers `getAuthStatus`. */
type AuthAnswer =
  | { result: Record<string, unknown> }
  | { error: { message: string } }
  | { exit: NodeJS.ErrnoException | undefined }
  | "silent";

interface FakeCodex {
  start: () => CodexProcess;
  /** What each started process was sent, a list of messages per process. */
  sent: Record<string, unknown>[][];
  killed: number;
}

function fakeCodex(auth: AuthAnswer): FakeCodex {
  const fake: FakeCodex = { start: () => undefined as never, sent: [], killed: 0 };
  fake.start = () => {
    const sent: Record<string, unknown>[] = [];
    fake.sent.push(sent);
    let onLine: ((line: string) => void) | undefined;
    let onExit: ((error?: Error) => void) | undefined;
    const answer = (message: unknown) => queueMicrotask(() => onLine?.(JSON.stringify(message)));
    return {
      write: (line) => {
        const message = JSON.parse(line) as Record<string, unknown>;
        sent.push(message);
        if (message.method === "initialize") {
          if (typeof auth === "object" && "exit" in auth) {
            queueMicrotask(() => onExit?.(auth.exit));
            return;
          }
          answer({ id: 0, result: {} });
        } else if (message.method === "getAuthStatus" && auth !== "silent") {
          answer({ id: 1, ...auth });
        }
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

const SIGNED_IN: AuthAnswer = {
  result: { authMethod: "chatgpt", authToken: TOKEN, requiresOpenaiAuth: true },
};

function fakeDeps(options: { auth?: AuthAnswer; answers?: Answer[] } = {}) {
  const calls: Call[] = [];
  const answers = [...(options.answers ?? [])];
  const codex = fakeCodex(options.auth ?? SIGNED_IN);
  const deps: CodexImageDeps = {
    startCodex: codex.start,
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
  it("generates at Codex's endpoint with the CLI's sign-in and reads the base64 answer", async () => {
    const { deps, calls, codex } = fakeDeps({ answers: [json(ANSWER)] });
    const result = await new CodexImageProvider(deps).generate(REQUEST, signal());
    // The sign-in comes from codex app-server: initialize, initialized, getAuthStatus.
    expect(codex.sent).toEqual([
      [
        {
          id: 0,
          method: "initialize",
          params: { clientInfo: { name: "teleclaude", version: "1" } },
        },
        { method: "initialized" },
        {
          id: 1,
          method: "getAuthStatus",
          params: { includeToken: true, refreshToken: false },
        },
      ],
    ]);
    expect(codex.killed).toBe(1);
    expect(calls).toHaveLength(1);
    const call = calls[0] as Call;
    expect(call.url).toBe(`${CODEX_BASE_URL}/images/generations`);
    expect(call.url).toBe("https://chatgpt.com/backend-api/codex/images/generations");
    expect(call.init?.method).toBe("POST");
    expect(call.init?.headers).toEqual({
      "content-type": "application/json",
      originator: "teleclaude",
      authorization: `Bearer ${TOKEN}`,
      "chatgpt-account-id": ACCOUNT,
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

  it("stops at the first failing call of several", async () => {
    const { deps, calls } = fakeDeps({
      answers: [json(ANSWER), json({ error: { message: "boom" } }, 500), json(ANSWER)],
    });
    const error = await refusal(
      new CodexImageProvider(deps).generate({ ...REQUEST, count: 3 }, signal()),
    );
    expect(error.kind).toBe("failed");
    expect(calls).toHaveLength(2);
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
    expect(calls[0]?.url).toBe(`${CODEX_BASE_URL}/images/edits`);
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

  it("refuses without a usable sign-in, naming the fix, and calls nothing", async () => {
    for (const [auth, why, fix] of [
      [
        { result: { authMethod: null, authToken: null, requiresOpenaiAuth: true } },
        "the Codex CLI isn't signed in",
        "codex login",
      ],
      [
        { result: { authMethod: "apikey", authToken: "sk-fake", requiresOpenaiAuth: true } },
        "the Codex CLI is signed in with apikey, not a ChatGPT account",
        "codex login",
      ],
      [
        { exit: Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" }) },
        "the Codex CLI isn't installed",
        "install the Codex CLI, then codex login",
      ],
      [
        // A sign-in whose refresh failed for good: the CLI gives no token.
        { result: { authMethod: "chatgpt", authToken: null, requiresOpenaiAuth: true } },
        "the Codex CLI's ChatGPT sign-in has no token to use",
        "codex login",
      ],
      [
        { error: { message: "unknown method" } },
        "the Codex CLI didn't give its sign-in",
        "codex login",
      ],
    ] as [AuthAnswer, string, string][]) {
      const { deps, calls } = fakeDeps({ auth });
      const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
      expect(error).toMatchObject({ kind: "unavailable", message: why, fix });
      expect(calls).toEqual([]);
    }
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

  it("passes the caller's abort on as it is, from the call and from the sign-in", async () => {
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

    const waiting = new AbortController();
    const silent = fakeDeps({ auth: "silent" });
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

  it("reports the model, the one size, the max count, and the sign-in's health", async () => {
    expect(
      await new CodexImageProvider(fakeDeps().deps, { model: "gpt-image-2.5" }).models(),
    ).toEqual([{ model: "gpt-image-2.5", edits: true, sizes: ["auto"] }]);
    expect(await new CodexImageProvider(fakeDeps().deps, { maxCount: 4 }).models()).toEqual([
      { model: "gpt-image-2", edits: true, sizes: ["auto"], maxCount: 4 },
    ]);
    const healthy = fakeDeps();
    expect(await new CodexImageProvider(healthy.deps).health()).toEqual({ ok: true });
    // Health asks without the token.
    expect(healthy.codex.sent[0]?.[2]).toEqual({
      id: 1,
      method: "getAuthStatus",
      params: { includeToken: false, refreshToken: false },
    });
    expect(
      await new CodexImageProvider(
        fakeDeps({ auth: { result: { authMethod: null, authToken: null } } }).deps,
      ).health(),
    ).toEqual({ ok: false, why: "the Codex CLI isn't signed in", fix: "codex login" });
    expect(
      await new CodexImageProvider(
        fakeDeps({ auth: { exit: Object.assign(new Error("ENOENT"), { code: "ENOENT" }) } }).deps,
      ).health(),
    ).toEqual({
      ok: false,
      why: "the Codex CLI isn't installed",
      fix: "install the Codex CLI, then codex login",
    });
  });

  it("never shows the token in what it throws", async () => {
    const { deps } = fakeDeps({ answers: [json({ error: { message: "boom" } }, 500)] });
    const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
    expect(error.kind).toBe("failed");
    expect(error.detail).toBe("HTTP 500: boom");
    expect(`${inspect(error)} ${JSON.stringify(error)}`).not.toContain(TOKEN);
  });
});

describe("the Codex CLI's sign-in", () => {
  it("keeps the token secret and reads the account from it", async () => {
    const state = signInOf(SIGNED_IN.result);
    expect(state).toMatchObject({ state: "signed-in", method: "chatgpt", accountId: ACCOUNT });
    expect(`${inspect(state)} ${JSON.stringify(state)}`).not.toContain(TOKEN);
    expect(signInOf({ authMethod: "chatgptAuthTokens", authToken: TOKEN })).toMatchObject({
      state: "signed-in",
    });
  });

  it("has no account for a token that isn't a JWT or names none", () => {
    expect(accountIdOf("opaque-token")).toBeUndefined();
    expect(accountIdOf("a.not-base64-json.c")).toBeUndefined();
    const other = `x.${Buffer.from('{"sub":"u"}').toString("base64url")}.y`;
    expect(accountIdOf(other)).toBeUndefined();
  });

  it("reports an app-server that ends before answering", async () => {
    const codex = fakeCodex({ exit: new Error("crashed") });
    await expect(readCodexSignIn(codex.start, { token: false }, signal())).rejects.toThrow(
      "codex app-server ended: crashed",
    );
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
