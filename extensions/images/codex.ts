import { errorBodyInfoOf } from "../../src/runner/api-errors.js";
import {
  isCodexSignIn,
  type ProxyDeps,
  type ProxyPaths,
  proxyHealth,
  readProxySettings,
} from "../../src/runner/proxy.js";
import { Secret } from "../../src/shared/config.js";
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
 * The Codex adapter (docs/design/model-tools.md#the-codex-adapter): the local Codex proxy's
 * (CLIProxyAPI, docs/codex.md) `/v1/images/generations` and `/v1/images/edits`, on
 * `127.0.0.1:<port>` with the proxy's local key, both read from the OS user's `proxy.json`. The
 * switchboard runs as that user; the key stays here, in a {@link Secret}, and is never logged or
 * returned. Without the proxy a call is refused with the fix; nothing falls back.
 *
 * Calls carry no timeout of their own: an image takes a while, and only the caller's signal ends
 * one early.
 */

export const CODEX_PROVIDER = "codex";

/** The image model when the config names none. */
export const CODEX_DEFAULT_MODEL = "gpt-image-2";

/**
 * How many images one call returns. Checked against the proxy (CLIProxyAPI 8.1.27, 2026-12-20):
 * `n: 2` answered one image, so a call asks for one.
 */
export const CODEX_MAX_COUNT = 1;

/** What the adapter reads and calls: the system's, or fakes in tests. */
export interface CodexImageDeps {
  paths: ProxyPaths;
  readFile: ProxyDeps["readFile"];
  listDir: ProxyDeps["listDir"];
  /** GET /v1/models with the key: whether the proxy answers (the runner's probe). */
  probe: ProxyDeps["probe"];
  fetch: typeof fetch;
  now: () => number;
}

/** Error codes the OpenAI images API answers a content-policy refusal with. */
const REFUSAL_CODES = new Set(["moderation_blocked", "content_policy_violation"]);

const FIX_INSTALL = "teleclaude proxy install";
const FIX_LOGIN = "teleclaude proxy login";
const FIX_DOWN = "teleclaude proxy status";

/** The proxy's address and key, for one call. */
interface Target {
  base: string;
  key: Secret;
}

export class CodexImageProvider implements ImageProvider {
  readonly name = CODEX_PROVIDER;
  readonly #deps: CodexImageDeps;
  readonly #model: string;

  constructor(deps: CodexImageDeps, model: string = CODEX_DEFAULT_MODEL) {
    this.#deps = deps;
    this.#model = model;
  }

  async health(): Promise<ProviderHealth> {
    const health = await proxyHealth(this.#deps, this.#deps.paths);
    switch (health.state) {
      case "ready":
        return { ok: true };
      case "not-installed":
        return { ok: false, why: "the Codex proxy isn't installed", fix: FIX_INSTALL };
      case "signed-out":
        return { ok: false, why: "the Codex proxy isn't signed in to ChatGPT", fix: FIX_LOGIN };
      case "down":
        return { ok: false, why: `the Codex proxy doesn't answer (${health.why})`, fix: FIX_DOWN };
    }
  }

  async models(): Promise<ImageModelInfo[]> {
    // The proxy's /v1/models names models without their capabilities; this is what was found.
    return [{ model: this.#model, edits: true, maxCount: CODEX_MAX_COUNT }];
  }

  async generate(request: ImageRequest, signal: AbortSignal): Promise<ImageResult> {
    checkRequest(request, false);
    const target = await this.#target();
    const body: Record<string, unknown> = {
      model: request.model,
      prompt: request.prompt,
      n: request.count,
      ...(request.size !== undefined && { size: request.size }),
      ...(request.quality !== undefined && { quality: request.quality }),
      ...(request.background !== undefined && { background: request.background }),
      ...(request.format !== undefined && { output_format: request.format }),
    };
    const response = await this.#post(
      target,
      "/v1/images/generations",
      {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      signal,
    );
    return this.#result(response, request, signal);
  }

  async edit(request: ImageRequest, signal: AbortSignal): Promise<ImageResult> {
    checkRequest(request, true);
    const target = await this.#target();
    const form = new FormData();
    form.set("model", request.model);
    form.set("prompt", request.prompt);
    form.set("n", String(request.count));
    for (const [key, value] of [
      ["size", request.size],
      ["quality", request.quality],
      ["background", request.background],
      ["output_format", request.format],
    ] as const) {
      if (value !== undefined) {
        form.set(key, value);
      }
    }
    const inputs = request.inputs ?? [];
    // As OpenAI's images API takes them: `image` for one, `image[]` for several.
    const field = inputs.length === 1 ? "image" : "image[]";
    inputs.forEach((input, index) => {
      const blob = new Blob([new Uint8Array(input.bytes)], { type: input.mime });
      form.append(field, blob, input.name ?? `input-${index + 1}`);
    });
    const response = await this.#post(target, "/v1/images/edits", { body: form }, signal);
    return this.#result(response, request, signal);
  }

  /** The proxy's address and key; `unavailable` when it isn't installed or signed in. */
  async #target(): Promise<Target> {
    const settings = await readProxySettings(this.#deps, this.#deps.paths);
    if (settings === undefined) {
      throw new ImageError("unavailable", "the Codex proxy isn't installed", { fix: FIX_INSTALL });
    }
    const signedIn = (await this.#deps.listDir(this.#deps.paths.auth)).some(isCodexSignIn);
    if (!signedIn) {
      throw new ImageError("unavailable", "the Codex proxy isn't signed in to ChatGPT", {
        fix: FIX_LOGIN,
      });
    }
    return { base: `http://127.0.0.1:${settings.port}`, key: new Secret(settings.key) };
  }

  async #post(
    target: Target,
    route: string,
    init: { headers?: Record<string, string>; body: string | FormData },
    signal: AbortSignal,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.#deps.fetch(`${target.base}${route}`, {
        method: "POST",
        headers: { ...init.headers, authorization: `Bearer ${target.key.reveal()}` },
        body: init.body,
        signal,
      });
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      throw new ImageError(
        "unavailable",
        `the Codex proxy doesn't answer (${cause ?? (error as Error).message})`,
        { fix: FIX_DOWN },
      );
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
      throw new ImageError("failed", "the Codex proxy's answer isn't JSON", {
        detail: (error as Error).message,
      });
    }
    return parseImagesAnswer(body, request.format, signal, this.#deps.fetch);
  }
}

/** What the adapter refuses before calling: what no provider could answer. */
function checkRequest(request: ImageRequest, edit: boolean): void {
  if (request.prompt.trim() === "") {
    throw new ImageError("invalid", "the prompt is empty");
  }
  if (!Number.isSafeInteger(request.count) || request.count < 1) {
    throw new ImageError("invalid", "the count must be a whole number from 1");
  }
  if (request.count > CODEX_MAX_COUNT) {
    throw new ImageError(
      "invalid",
      `the Codex proxy makes ${CODEX_MAX_COUNT} image a call; ${request.count} were asked`,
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
    return new ImageError("unavailable", "the Codex proxy refused the call's sign-in", {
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
