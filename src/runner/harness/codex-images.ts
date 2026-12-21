import { type CodexProcess, spawnCodex } from "../../bridge/budget.js";
import {
  callFailureOf,
  formatMime,
  type GeneratedImage,
  ImageError,
  type ImageModelInfo,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
  type ProviderHealth,
  sniffMime,
} from "../../shared/images.js";
import {
  IMAGES_CAPABILITY,
  type ModelCapability,
  type ModelReady,
} from "../../shared/model-calls.js";
import { errorBodyInfoOf } from "../api-errors.js";
import {
  type CodexEndpoint,
  type CodexImageAccess,
  readCodexImageAccess,
} from "./codex-image-access.js";
import type { ModelCallJob } from "./events.js";

/**
 * The Codex adapter (docs/design/model-tools.md#the-codex-adapter): Codex's own image endpoints,
 * called as Codex's built-in image tool calls them (`codex-rs/ext/image-generation`,
 * `codex-rs/codex-api/src/endpoint/images.rs`), with the Codex CLI's sign-in, for the sign-ins
 * and providers Codex makes images with (./codex-image-access.ts): `POST <base>/images/generations`
 * and `<base>/images/edits`, JSON both, `<base>` the provider's
 * (`https://chatgpt.com/backend-api/codex` unless the config moves it). No proxy in between.
 *
 * What the endpoint keeps, as checked (2026-12-20, `gpt-image-2`, codex-cli 0.179.0):
 *
 * - **One image a call:** `n` is not kept (`n: 2` answered one, also on an edit); Codex sends
 *   none. A request for several makes one call per image, one after another.
 * - **No size:** the endpoint picks it (`1024x1024` and `1024x1536` both came back `1536x1024`);
 *   Codex sends `auto`. A size other than `auto` is refused as `invalid`, never dropped silently.
 * - `quality` and `output_format` are echoed; the answer carries `usage`.
 *
 * Calls carry no timeout of their own: an image takes a while, and only the caller's signal ends
 * one early.
 */

export const CODEX_PROVIDER = "codex";

/** The image model when the config names none: the one Codex's own tool uses. */
export const CODEX_DEFAULT_MODEL = "gpt-image-2";

/** The only size the endpoint keeps to: its own choice. */
export const CODEX_SIZES = ["auto"] as const;

/** What the adapter starts and calls: the system's, or fakes in tests. */
export interface CodexImageDeps {
  /** Starts `codex app-server` (src/bridge/budget.ts's `spawnCodex`). */
  startCodex: () => CodexProcess;
  /** The environment `codex app-server` runs with (it inherits the switchboard's). */
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  now: () => number;
}

export interface CodexImageOptions {
  /** The image model; default {@link CODEX_DEFAULT_MODEL}. */
  model?: string;
  /** The most images one request may ask for (`max-count`); undefined: any number. */
  maxCount?: number;
}

/** Error codes the OpenAI images API answers a content-policy refusal with. */
const REFUSAL_CODES = new Set(["moderation_blocked", "content_policy_violation"]);

const FIX_LOGIN = "codex login";

export class CodexImageProvider implements ImageProvider {
  readonly name = CODEX_PROVIDER;
  readonly #deps: CodexImageDeps;
  readonly #model: string;
  readonly #maxCount: number | undefined;

  constructor(deps: CodexImageDeps, options: CodexImageOptions = {}) {
    this.#deps = deps;
    this.#model = options.model ?? CODEX_DEFAULT_MODEL;
    this.#maxCount = options.maxCount;
  }

  async health(): Promise<ProviderHealth> {
    const access = await readCodexImageAccess(
      this.#deps.startCodex,
      { token: false, env: this.#deps.env },
      new AbortController().signal,
    );
    return access.ok
      ? { ok: true }
      : { ok: false, why: access.why, ...(access.fix !== undefined && { fix: access.fix }) };
  }

  async models(): Promise<ImageModelInfo[]> {
    return [
      {
        model: this.#model,
        edits: true,
        sizes: [...CODEX_SIZES],
        ...(this.#maxCount !== undefined && { maxCount: this.#maxCount }),
      },
    ];
  }

  async generate(request: ImageRequest, signal: AbortSignal): Promise<ImageResult> {
    this.#check(request, false);
    return this.#run(request, "/images/generations", signal);
  }

  async edit(request: ImageRequest, signal: AbortSignal): Promise<ImageResult> {
    this.#check(request, true);
    return this.#run(request, "/images/edits", signal);
  }

  /** What the adapter refuses before calling. */
  #check(request: ImageRequest, edit: boolean): void {
    if (request.prompt.trim() === "") {
      throw new ImageError("invalid", "the prompt is empty");
    }
    if (!Number.isSafeInteger(request.count) || request.count < 1) {
      throw new ImageError("invalid", "the count must be a whole number from 1");
    }
    if (this.#maxCount !== undefined && request.count > this.#maxCount) {
      throw new ImageError(
        "invalid",
        `at most ${this.#maxCount} ${this.#maxCount === 1 ? "image" : "images"} a call (max-count); ${request.count} were asked`,
      );
    }
    if (request.size !== undefined && request.size !== "auto") {
      throw new ImageError(
        "invalid",
        `Codex's image endpoint picks the size itself; ${request.size} can't be asked (only auto)`,
      );
    }
    const inputs = request.inputs?.length ?? 0;
    if (edit && inputs === 0) {
      throw new ImageError("invalid", "an edit needs at least one input image");
    }
    if (!edit && inputs > 0) {
      throw new ImageError("invalid", "input images go to an edit, not a new image");
    }
  }

  /**
   * One call per image asked for, one after another; their images and usage together. A call
   * that fails fails alone: the others still run, and the result lists it under `failures`. The
   * request fails only when every call failed, with the first call's error.
   */
  async #run(request: ImageRequest, route: string, signal: AbortSignal): Promise<ImageResult> {
    const endpoint = await this.#endpoint(signal);
    const body = JSON.stringify(requestBody(request));
    const images: GeneratedImage[] = [];
    const errors: ImageError[] = [];
    let revisedPrompt: string | undefined;
    let usage: Record<string, number> | undefined;
    for (let made = 0; made < request.count; made++) {
      if (signal.aborted) {
        throw signal.reason;
      }
      let result: ImageResult;
      try {
        const response = await this.#post(endpoint, route, body, signal);
        result = await this.#result(response, request, signal);
      } catch (error) {
        if (signal.aborted || !(error instanceof ImageError)) {
          throw error;
        }
        errors.push(error);
        continue;
      }
      images.push(...result.images);
      revisedPrompt ??= result.revisedPrompt;
      usage = addUsage(usage, result.usage);
    }
    const [first] = errors;
    if (first !== undefined && errors.length === request.count) {
      throw first;
    }
    return {
      images,
      ...(revisedPrompt !== undefined && { revisedPrompt }),
      ...(usage !== undefined && { usage }),
      ...(errors.length > 0 && { failures: errors.map(callFailureOf) }),
    };
  }

  /** Where to call and with what, as Codex would; `unavailable` when Codex makes no images. */
  async #endpoint(signal: AbortSignal): Promise<CodexEndpoint> {
    let access: CodexImageAccess;
    try {
      access = await readCodexImageAccess(
        this.#deps.startCodex,
        { token: true, env: this.#deps.env },
        signal,
      );
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }
      throw new ImageError("unavailable", "the Codex CLI didn't say how to make images", {
        fix: FIX_LOGIN,
        detail: (error as Error).message,
      });
    }
    if (!access.ok) {
      throw new ImageError("unavailable", access.why, {
        ...(access.fix !== undefined && { fix: access.fix }),
      });
    }
    return access.endpoint;
  }

  async #post(
    endpoint: CodexEndpoint,
    route: string,
    body: string,
    signal: AbortSignal,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.#deps.fetch(`${endpoint.baseUrl}${route}`, {
        method: "POST",
        headers: {
          ...endpoint.headers,
          "content-type": "application/json",
          ...(endpoint.token !== undefined && {
            authorization: `Bearer ${endpoint.token.reveal()}`,
          }),
        },
        body,
        signal,
      });
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      throw new ImageError("failed", "Codex's image endpoint couldn't be reached", {
        detail: cause ?? (error as Error).message,
      });
    }
    if (!response.ok) {
      throw errorOf(response.status, await response.text(), response.headers, this.#deps.now());
    }
    return response;
  }

  async #result(
    response: Response,
    request: ImageRequest,
    signal: AbortSignal,
  ): Promise<ImageResult> {
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }
      throw new ImageError("failed", "Codex's image endpoint answered something not JSON", {
        detail: (error as Error).message,
      });
    }
    return parseImagesAnswer(body, request.format, signal, this.#deps.fetch);
  }
}

/**
 * The JSON body, as Codex's `ImageGenerationRequest` and `ImageEditRequest` have it: no `n`, the
 * size `auto`, the inputs as data URLs in `images`.
 */
export function requestBody(request: ImageRequest): Record<string, unknown> {
  return {
    model: request.model,
    prompt: request.prompt,
    ...(request.inputs !== undefined &&
      request.inputs.length > 0 && {
        images: request.inputs.map((input) => ({
          image_url: `data:${input.mime};base64,${Buffer.from(input.bytes).toString("base64")}`,
        })),
      }),
    size: "auto",
    ...(request.quality !== undefined && { quality: request.quality }),
    ...(request.background !== undefined && { background: request.background }),
    ...(request.format !== undefined && { output_format: request.format }),
  };
}

/** Two calls' usage added up, by name. */
export function addUsage(
  total: Record<string, number> | undefined,
  more: Record<string, number> | undefined,
): Record<string, number> | undefined {
  if (more === undefined) {
    return total;
  }
  const sum = { ...total };
  for (const [name, value] of Object.entries(more)) {
    sum[name] = (sum[name] ?? 0) + value;
  }
  return sum;
}

/**
 * The OpenAI images API's answer: `data` of `{ b64_json }` or `{ url }` (fetched with the
 * call's signal), each with `revised_prompt` when the model rewrote the prompt, and `usage`.
 */
export async function parseImagesAnswer(
  body: unknown,
  format: string | undefined,
  signal: AbortSignal,
  fetcher: typeof fetch,
): Promise<ImageResult> {
  if (body === null || typeof body !== "object") {
    throw new ImageError("failed", "the provider's answer has no images", {
      detail: "not an object",
    });
  }
  const answer = body as Record<string, unknown>;
  const data = Array.isArray(answer.data) ? answer.data : [];
  const outputFormat = typeof answer.output_format === "string" ? answer.output_format : format;
  const images: GeneratedImage[] = [];
  let revisedPrompt: string | undefined;
  for (const item of data) {
    if (item === null || typeof item !== "object") {
      continue;
    }
    const { b64_json: b64, url, revised_prompt: revised } = item as Record<string, unknown>;
    let bytes: Uint8Array | undefined;
    let served: string | undefined;
    if (typeof b64 === "string" && b64 !== "") {
      bytes = new Uint8Array(Buffer.from(b64, "base64"));
    } else if (typeof url === "string" && /^https?:\/\//i.test(url)) {
      ({ bytes, mime: served } = await fetchImage(url, signal, fetcher));
    }
    if (bytes === undefined || bytes.length === 0) {
      continue;
    }
    const mime = sniffMime(bytes) ?? formatMime(outputFormat) ?? served;
    if (mime === undefined || !mime.startsWith("image/")) {
      throw new ImageError("failed", "the provider answered an image of an unknown type", {
        detail: `type ${mime ?? "unknown"}`,
      });
    }
    images.push({ bytes, mime });
    if (revisedPrompt === undefined && typeof revised === "string" && revised.trim() !== "") {
      revisedPrompt = revised;
    }
  }
  if (images.length === 0) {
    throw new ImageError("failed", "the provider's answer has no images", {
      detail: `${data.length} items, none an image`,
    });
  }
  const usage = flattenUsage(answer.usage);
  return {
    images,
    ...(revisedPrompt !== undefined && { revisedPrompt }),
    ...(usage !== undefined && { usage }),
  };
}

async function fetchImage(
  url: string,
  signal: AbortSignal,
  fetcher: typeof fetch,
): Promise<{ bytes: Uint8Array; mime?: string }> {
  let response: Response;
  try {
    response = await fetcher(url, { signal });
  } catch (error) {
    if (signal.aborted) {
      throw signal.reason;
    }
    throw new ImageError("failed", "the provider's image couldn't be fetched", {
      detail: (error as Error).message,
    });
  }
  if (!response.ok) {
    throw new ImageError("failed", "the provider's image couldn't be fetched", {
      detail: `HTTP ${response.status}`,
    });
  }
  const type = response.headers.get("content-type")?.split(";")[0]?.trim();
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    ...(type !== undefined && type !== "" && { mime: type }),
  };
}

/** `usage`'s numbers, nested ones by a dotted path; undefined when it has none. */
export function flattenUsage(value: unknown): Record<string, number> | undefined {
  const usage: Record<string, number> = {};
  const walk = (node: unknown, prefix: string, depth: number): void => {
    if (node === null || typeof node !== "object" || Array.isArray(node) || depth > 3) {
      return;
    }
    for (const [key, entry] of Object.entries(node)) {
      if (!/^[A-Za-z0-9_]{1,64}$/.test(key)) {
        continue;
      }
      const name = prefix === "" ? key : `${prefix}.${key}`;
      if (typeof entry === "number" && Number.isFinite(entry)) {
        usage[name] = entry;
      } else {
        walk(entry, name, depth + 1);
      }
    }
  };
  walk(value, "", 0);
  return Object.keys(usage).length === 0 ? undefined : usage;
}

/**
 * The model tools Codex serves on a custody plan (docs/design/model-tools.md#capabilities-as-facts):
 * image generation, on a Codex plan that allows it. The check is Codex's own gates, asked of a
 * `codex app-server` started in the plan's environment (`env`, its `CODEX_HOME` the plan's
 * sign-in) without the token. None when the Codex CLI isn't installed here. It has no timeout and
 * nothing watches it (owner's decision): the runner doesn't wait on it.
 */
export async function codexModelCapabilities(
  plan: { name: string; provider: string; allow: readonly string[] },
  env: Readonly<Record<string, string | undefined>>,
  start: (env: NodeJS.ProcessEnv) => CodexProcess = spawnCodex,
): Promise<ModelCapability[]> {
  if (plan.provider !== CODEX_PROVIDER || !plan.allow.includes(IMAGES_CAPABILITY)) {
    return [];
  }
  let ready: ModelReady;
  try {
    const access = await readCodexImageAccess(
      () => start({ ...env }),
      { token: false, env },
      new AbortController().signal,
    );
    if (!access.ok && access.missing === true) {
      return [];
    }
    ready = access.ok
      ? { ok: true }
      : { ok: false, why: access.why, ...(access.fix !== undefined && { fix: access.fix }) };
  } catch (error) {
    ready = {
      ok: false,
      why: `the Codex CLI didn't say how to make images (${(error as Error).message.slice(0, 200)})`,
      fix: FIX_LOGIN,
    };
  }
  return [
    {
      capability: IMAGES_CAPABILITY,
      provider: CODEX_PROVIDER,
      harness: "codex",
      plan: plan.name,
      models: [{ model: CODEX_DEFAULT_MODEL, edits: true, sizes: [...CODEX_SIZES] }],
      ready,
    },
  ];
}

/**
 * One image call the switchboard gave the runner (docs/design/model-tools.md#the-wire): one
 * picture, made by the adapter in the plan's environment (`env`, its `CODEX_HOME` the plan's
 * sign-in), an edit when it has inputs. Rejects with an {@link ImageError}.
 */
export async function codexModelCall(
  call: ModelCallJob,
  env: Readonly<Record<string, string | undefined>>,
  signal: AbortSignal,
  deps: { start?: (env: NodeJS.ProcessEnv) => CodexProcess; fetch?: typeof fetch } = {},
): Promise<ImageResult> {
  if (call.capability !== IMAGES_CAPABILITY) {
    throw new ImageError("unavailable", `Codex serves no ${call.capability}`);
  }
  if (call.plan.provider !== CODEX_PROVIDER || !call.plan.allow.includes(IMAGES_CAPABILITY)) {
    throw new ImageError("unavailable", `plan ${call.plan.name} doesn't allow images.generate`);
  }
  const start = deps.start ?? spawnCodex;
  const provider = new CodexImageProvider(
    {
      startCodex: () => start({ ...env }),
      env,
      fetch: deps.fetch ?? ((input, init) => fetch(input, init)),
      now: Date.now,
    },
    { model: call.model },
  );
  const request: ImageRequest = {
    model: call.model,
    prompt: call.prompt,
    ...(call.inputs.length > 0 && { inputs: call.inputs }),
    ...(call.size !== undefined && { size: call.size }),
    count: 1,
    ...(call.quality !== undefined && { quality: call.quality }),
    ...(call.background !== undefined && { background: call.background }),
    ...(call.format !== undefined && { format: call.format }),
  };
  return call.inputs.length > 0
    ? await provider.edit(request, signal)
    : await provider.generate(request, signal);
}

/** The typed error for an answer that isn't 2xx. */
export function errorOf(status: number, text: string, headers: Headers, now: number): ImageError {
  const info = errorBodyInfoOf(status, text, now);
  const codes = errorCodes(text);
  const providerMessage = info.message;
  const said = providerMessage === undefined ? {} : { providerMessage };
  if (codes.some((code) => REFUSAL_CODES.has(code))) {
    return new ImageError("refused", "the provider refused the prompt by its content policy", said);
  }
  if (status === 429 || info.usage === true) {
    const header = Number(headers.get("retry-after"));
    const retryAt =
      info.retryAt ??
      (Number.isFinite(header) && header > 0 ? now + Math.round(header * 1000) : undefined);
    return new ImageError("limited", "the plan's limit for images is reached", {
      ...(retryAt !== undefined && { retryAt }),
      ...(info.limit !== undefined && { limit: info.limit }),
      ...said,
    });
  }
  if (status === 401 || status === 403) {
    return new ImageError("unavailable", "Codex's image endpoint refused the sign-in", {
      fix: FIX_LOGIN,
      detail: `HTTP ${status}${info.type === undefined ? "" : ` ${info.type}`}`,
    });
  }
  if (status === 400 || status === 404 || status === 413 || status === 415 || status === 422) {
    return new ImageError("invalid", "the provider refused the request as invalid", said);
  }
  return new ImageError("failed", "the image call failed", {
    detail: `HTTP ${status}${info.type === undefined ? "" : ` ${info.type}`}${
      providerMessage === undefined ? "" : `: ${providerMessage}`
    }`,
  });
}

/** The error's `code` and `type`, at the top or in `error`. */
function errorCodes(text: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (value === null || typeof value !== "object") {
    return [];
  }
  const body = value as Record<string, unknown>;
  const error =
    body.error !== null && typeof body.error === "object"
      ? (body.error as Record<string, unknown>)
      : body;
  return [error.code, error.type].filter((code): code is string => typeof code === "string");
}
