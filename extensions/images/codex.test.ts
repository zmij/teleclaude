import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { proxyPaths } from "../../src/runner/proxy.js";
import {
  CODEX_DEFAULT_MODEL,
  type CodexImageDeps,
  CodexImageProvider,
  errorOf,
  flattenUsage,
} from "./codex.js";
import { ImageError, type ImageRequest } from "./provider.js";

const KEY = "tc-fakefakefakefakefakefakefake0123";
const PORT = 18317;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
const NOW = 1_800_000_000_000;

interface Call {
  url: string;
  init: RequestInit | undefined;
}

type Answer = Response | Error | ((call: Call) => Response | Promise<Response>);

function fakeDeps(options: {
  settings?: string | undefined;
  signedIn?: boolean;
  answers?: Answer[];
  probe?: { ok: true } | { ok: false; why: string };
}) {
  const paths = proxyPaths("/home/someone");
  const calls: Call[] = [];
  const answers = [...(options.answers ?? [])];
  const settings =
    "settings" in options
      ? options.settings
      : JSON.stringify({ binary: "/usr/bin/cli-proxy-api", port: PORT, key: KEY });
  const deps: CodexImageDeps = {
    paths,
    readFile: async (file) => (file === paths.settings ? settings : undefined),
    listDir: async (dir) =>
      dir === paths.auth && options.signedIn !== false ? ["codex-someone@example.com.json"] : [],
    probe: async () => options.probe ?? { ok: true },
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
  return { deps, calls };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** The shape the real proxy answered with (CLIProxyAPI 8.1.27), images shortened. */
const ANSWER = {
  created: 1797785337,
  background: "opaque",
  data: [{ b64_json: b64(PNG), encrypted_edit_state: "opaque", generation_id: "g-1" }],
  model: "gpt-image-2-codex",
  output_format: "png",
  quality: "low",
  safety_identifier: null,
  size: "1536x1024",
  usage: {
    input_tokens: 14,
    input_tokens_details: { image_tokens: 0, text_tokens: 14 },
    output_tokens: 343,
    output_tokens_details: { image_tokens: 343, text_tokens: 0 },
    total_tokens: 357,
  },
};

const REQUEST: ImageRequest = {
  model: CODEX_DEFAULT_MODEL,
  prompt: "A red circle",
  count: 1,
  size: "1024x1024",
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
  it("generates through the proxy's route with its key and reads the base64 answer", async () => {
    const { deps, calls } = fakeDeps({ answers: [json(ANSWER)] });
    const result = await new CodexImageProvider(deps).generate(REQUEST, signal());
    expect(calls).toHaveLength(1);
    const call = calls[0] as Call;
    expect(call.url).toBe(`http://127.0.0.1:${PORT}/v1/images/generations`);
    expect(call.init?.method).toBe("POST");
    expect(call.init?.headers).toMatchObject({
      authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
    });
    expect(JSON.parse(String(call.init?.body))).toEqual({
      model: "gpt-image-2",
      prompt: "A red circle",
      n: 1,
      size: "1024x1024",
      quality: "low",
      output_format: "png",
    });
    expect(result.images).toEqual([{ bytes: PNG, mime: "image/png" }]);
    expect(result.revisedPrompt).toBeUndefined();
    expect(result.usage).toEqual({
      input_tokens: 14,
      "input_tokens_details.image_tokens": 0,
      "input_tokens_details.text_tokens": 14,
      output_tokens: 343,
      "output_tokens_details.image_tokens": 343,
      "output_tokens_details.text_tokens": 0,
      total_tokens: 357,
    });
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

  it("edits with the inputs as multipart: image for one, image[] for several", async () => {
    const { deps, calls } = fakeDeps({ answers: [json(ANSWER), json(ANSWER)] });
    const provider = new CodexImageProvider(deps);
    const input = { bytes: PNG, mime: "image/png", name: "sketch.png" };
    await provider.edit({ ...REQUEST, inputs: [input] }, signal());
    await provider.edit(
      { ...REQUEST, inputs: [input, { bytes: JPEG, mime: "image/jpeg" }] },
      signal(),
    );
    expect(calls.map((call) => call.url)).toEqual([
      `http://127.0.0.1:${PORT}/v1/images/edits`,
      `http://127.0.0.1:${PORT}/v1/images/edits`,
    ]);
    const one = calls[0]?.init?.body as FormData;
    expect(one).toBeInstanceOf(FormData);
    expect(one.get("model")).toBe("gpt-image-2");
    expect(one.get("prompt")).toBe("A red circle");
    expect(one.get("n")).toBe("1");
    expect(one.get("size")).toBe("1024x1024");
    expect(one.get("output_format")).toBe("png");
    const file = one.get("image") as File;
    expect(file.name).toBe("sketch.png");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG);
    expect(calls[0]?.init?.headers).toEqual({ authorization: `Bearer ${KEY}` });
    const several = calls[1]?.init?.body as FormData;
    expect(several.getAll("image[]").map((entry) => (entry as File).name)).toEqual([
      "sketch.png",
      "input-2",
    ]);
    expect(several.get("image")).toBeNull();
  });

  it("refuses without the proxy, naming the fix, and calls nothing", async () => {
    const missing = fakeDeps({ settings: undefined });
    const notInstalled = await refusal(
      new CodexImageProvider(missing.deps).generate(REQUEST, signal()),
    );
    expect(notInstalled.kind).toBe("unavailable");
    expect(notInstalled.fix).toBe("teleclaude proxy install");
    expect(missing.calls).toEqual([]);

    const signedOut = fakeDeps({ signedIn: false });
    const notSignedIn = await refusal(
      new CodexImageProvider(signedOut.deps).generate(REQUEST, signal()),
    );
    expect(notSignedIn.kind).toBe("unavailable");
    expect(notSignedIn.fix).toBe("teleclaude proxy login");
    expect(signedOut.calls).toEqual([]);
  });

  it("is unavailable when the proxy doesn't answer", async () => {
    const down = Object.assign(new TypeError("fetch failed"), {
      cause: { code: "ECONNREFUSED" },
    });
    const { deps } = fakeDeps({ answers: [down] });
    const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
    expect(error.kind).toBe("unavailable");
    expect(error.message).toContain("ECONNREFUSED");
    expect(error.fix).toBe("teleclaude proxy status");
  });

  it("passes the caller's abort on as it is", async () => {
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
  });

  it("refuses what no call could answer, before calling", async () => {
    const { deps, calls } = fakeDeps({});
    const provider = new CodexImageProvider(deps);
    for (const [request, edit] of [
      [{ ...REQUEST, prompt: "  " }, false],
      [{ ...REQUEST, count: 0 }, false],
      [{ ...REQUEST, count: 2 }, false],
      [{ ...REQUEST, inputs: [{ bytes: PNG, mime: "image/png" }] }, false],
      [REQUEST, true],
    ] as [ImageRequest, boolean][]) {
      const error = await refusal(
        edit ? provider.edit(request, signal()) : provider.generate(request, signal()),
      );
      expect(error.kind).toBe("invalid");
    }
    expect(calls).toEqual([]);
  });

  it("fails an answer with no images", async () => {
    const { deps } = fakeDeps({ answers: [json({ data: [] })] });
    const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
    expect(error.kind).toBe("failed");
  });

  it("reports the model it uses, one image a call, and the proxy's health", async () => {
    expect(await new CodexImageProvider(fakeDeps({}).deps, "gpt-image-2.5").models()).toEqual([
      { model: "gpt-image-2.5", edits: true, maxCount: 1 },
    ]);
    expect(await new CodexImageProvider(fakeDeps({}).deps).health()).toEqual({ ok: true });
    expect(await new CodexImageProvider(fakeDeps({ settings: undefined }).deps).health()).toEqual({
      ok: false,
      why: "the Codex proxy isn't installed",
      fix: "teleclaude proxy install",
    });
    expect(await new CodexImageProvider(fakeDeps({ signedIn: false }).deps).health()).toEqual({
      ok: false,
      why: "the Codex proxy isn't signed in to ChatGPT",
      fix: "teleclaude proxy login",
    });
    expect(
      await new CodexImageProvider(
        fakeDeps({ probe: { ok: false, why: "ECONNREFUSED" } }).deps,
      ).health(),
    ).toEqual({
      ok: false,
      why: "the Codex proxy doesn't answer (ECONNREFUSED)",
      fix: "teleclaude proxy status",
    });
  });

  it("never shows the key in what it throws", async () => {
    const { deps } = fakeDeps({ answers: [json({ error: { message: "boom" } }, 500)] });
    const error = await refusal(new CodexImageProvider(deps).generate(REQUEST, signal()));
    expect(error.kind).toBe("failed");
    expect(error.detail).toBe("HTTP 500: boom");
    expect(`${inspect(error)} ${JSON.stringify(error)}`).not.toContain(KEY);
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
      fix: "teleclaude proxy login",
    });
    expect(errorOf(502, "upstream", headers(), NOW)).toMatchObject({
      kind: "failed",
      detail: "HTTP 502: upstream",
    });
  });
});

describe("flattenUsage", () => {
  it("keeps numbers by their dotted path and nothing else", () => {
    expect(flattenUsage({ a: 1, b: { c: 2, d: "x" }, e: [3] })).toEqual({ a: 1, "b.c": 2 });
    expect(flattenUsage(undefined)).toBeUndefined();
    expect(flattenUsage({})).toBeUndefined();
  });
});
