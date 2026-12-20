import type { CodexProcess } from "../../src/bridge/budget.js";
import { errorBodyInfoOf } from "../../src/runner/api-errors.js";
import type { Secret } from "../../src/shared/config.js";
import { type CodexSignInState, readCodexSignIn } from "./codex-sign-in.js";
import {
  formatMime,
  type GeneratedImage,
  ImageError,
  type ImageModelInfo,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
  type ProviderHealth,
  sniffMime,
} from "./provider.js";

/**
 * The Codex adapter (docs/design/model-tools.md#the-codex-adapter): Codex's own image endpoints,
 * called as Codex's built-in image tool calls them (`codex-rs/ext/image-generation`,
 * `codex-rs/codex-api/src/endpoint/images.rs`), with the Codex CLI's ChatGPT sign-in:
 * `POST https://chatgpt.com/backend-api/codex/images/generations` and `.../images/edits`, JSON
 * both, the token from `codex app-server` (./codex-sign-in.ts). No proxy in between.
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

/** The base of Codex's endpoints for a ChatGPT sign-in (`CHATGPT_CODEX_BASE_URL`). */
export const CODEX_BASE_URL = "https://chatgpt.com/backend-api/codex";

/** The only size the endpoint keeps to: its own choice. */
export const CODEX_SIZES = ["auto"] as const;

/** Who the calls say they come from, as the runner names itself to `codex app-server`. */
const ORIGINATOR = "teleclaude";

/** What the adapter starts and calls: the system's, or fakes in tests. */
export interface CodexImageDeps {
  /** Starts `codex app-server` (src/bridge/budget.ts's `spawnCodex`). */
  startCodex: () => CodexProcess;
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
const FIX_INSTALL = "install the Codex CLI, then codex login";

/** The sign-in for one request's calls. */
interface Target {
  token: Secret;
  accountId?: string;
}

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
    const signIn = await readCodexSignIn(
      this.#deps.startCodex,
      { token: false },
      new AbortController().signal,
    );
    const problem = signInProblem(signIn);
    return problem === undefined ? { ok: true } : { ok: false, ...problem };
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

  /** One call per image asked for, one after another; their images and usage together. */
  async #run(request: ImageRequest, route: string, signal: AbortSignal): Promise<ImageResult> {
    const target = await this.#target(signal);
    const body = JSON.stringify(requestBody(request));
    const images: GeneratedImage[] = [];
    let revisedPrompt: string | undefined;
    let usage: Record<string, number> | undefined;
    for (let made = 0; made < request.count; made++) {
      if (signal.aborted) {
        throw signal.reason;
      }
      const response = await this.#post(target, route, body, signal);
      const result = await this.#result(response, request, signal);
      images.push(...result.images);
      revisedPrompt ??= result.revisedPrompt;
      usage = addUsage(usage, result.usage);
    }
    return {
      images,
      ...(revisedPrompt !== undefined && { revisedPrompt }),
      ...(usage !== undefined && { usage }),
    };
  }

  /** The CLI's sign-in with its token; `unavailable` when there is none to use. */
  async #target(signal: AbortSignal): Promise<Target> {
    let signIn: CodexSignInState;
    try {
      signIn = await readCodexSignIn(this.#deps.startCodex, { token: true }, signal);
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }
      throw new ImageError("unavailable", "the Codex CLI didn't give its sign-in", {
        fix: FIX_LOGIN,
        detail: (error as Error).message,
      });
    }
    const problem = signInProblem(signIn);
    if (problem !== undefined) {
      throw new ImageError("unavailable", problem.why, { fix: problem.fix });
    }
    if (signIn.state !== "signed-in" || signIn.token === undefined) {
      throw new ImageError("unavailable", "the Codex CLI's ChatGPT sign-in has no token to use", {
        fix: FIX_LOGIN,
      });
    }
    return {
      token: signIn.token,
      ...(signIn.accountId !== undefined && { accountId: signIn.accountId }),
    };
  }

  async #post(target: Target, route: string, body: string, signal: AbortSignal): Promise<Response> {
    let response: Response;
    try {
      response = await this.#deps.fetch(`${CODEX_BASE_URL}${route}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          originator: ORIGINATOR,
          authorization: `Bearer ${target.token.reveal()}`,
          ...(target.accountId !== undefined && { "chatgpt-account-id": target.accountId }),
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

/** Why the sign-in can't make images, and the fix; undefined when it can. */
function signInProblem(signIn: CodexSignInState): { why: string; fix: string } | undefined {
  switch (signIn.state) {
    case "signed-in":
      return undefined;
    case "signed-out":
      return { why: "the Codex CLI isn't signed in", fix: FIX_LOGIN };
    case "other":
      return {
        why: `the Codex CLI is signed in with ${signIn.method}, not a ChatGPT account`,
        fix: FIX_LOGIN,
      };
    case "not-installed":
      return { why: "the Codex CLI isn't installed", fix: FIX_INSTALL };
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
