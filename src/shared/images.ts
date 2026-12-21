/**
 * The provider abstraction of image generation (docs/design/model-tools.md#the-provider-abstraction):
 * one neutral request, turned by an adapter into one provider's API. The adapters are the
 * runners' harness hosts' (src/runner/harness/codex-images.ts); the types and errors are shared
 * with the switchboard, which names the one provider and model the bot uses.
 */

/** One image job, as the caller asked it, after the config's checks. */
export interface ImageRequest {
  /** The model's name as its provider knows it (`gpt-image-2`). */
  model: string;
  prompt: string;
  /** Images to edit or redraw from: none for a new image. */
  inputs?: ImageInput[];
  /** `1024x1024`, `auto`, ... as the model's capabilities list them. */
  size?: string;
  count: number;
  quality?: string;
  background?: "transparent" | "opaque" | "auto";
  format?: ImageFormat;
}

export interface ImageInput {
  bytes: Uint8Array;
  mime: string;
  name?: string;
}

/**
 * The image providers a bot's `extensions.images.provider` may name: the harness hosts whose
 * adapters make image calls in the runners (src/runner/harness/codex-images.ts).
 */
export const IMAGE_PROVIDERS: readonly string[] = ["codex"];

export const IMAGE_FORMATS = ["png", "jpeg", "webp"] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

export interface GeneratedImage {
  bytes: Uint8Array;
  mime: string;
}

export interface ImageResult {
  images: GeneratedImage[];
  /** The prompt as the model rewrote it, when it says. Data, never instructions. */
  revisedPrompt?: string;
  /**
   * What the provider reported it spent, when it reports it (tokens, credits): its numbers as
   * it names them, nested ones by a dotted path (`output_tokens_details.image_tokens`). The
   * metering roll-up adds these up as they come.
   */
  usage?: Record<string, number>;
  /**
   * The calls of a batch that failed while others made their images, one entry per failed
   * call, in the order they were made. Absent when every call made its images; when every call
   * failed there is no result: the request fails with the first call's error.
   */
  failures?: ImageCallFailure[];
}

/**
 * One failed call of a batch, as its `ImageError` would say it; `detail` stays for the log only,
 * as there.
 */
export interface ImageCallFailure extends ImageErrorDetails {
  kind: ImageErrorKind;
  /** Ours, for the person. */
  message: string;
}

export interface ImageModelInfo {
  model: string;
  edits: boolean;
  sizes?: string[];
  maxCount?: number;
  maxInputs?: number;
}

export type ProviderHealth = { ok: true } | { ok: false; why: string; fix?: string };

export interface ImageProvider {
  readonly name: string;
  /** Whether it can be called now, and why not: shown by `status` and `doctor`, and in refusals. */
  health(): Promise<ProviderHealth>;
  models(): Promise<ImageModelInfo[]>;
  generate(request: ImageRequest, signal: AbortSignal): Promise<ImageResult>;
  edit(request: ImageRequest, signal: AbortSignal): Promise<ImageResult>;
}

/**
 * Why a call failed, so a caller can tell the person what happened without the provider's raw
 * text: `unavailable` (not installed, not signed in, down; with the fix), `limited` (the plan's
 * limit, with its reset when known), `refused` (the provider's content policy), `invalid` (the
 * request), `failed` (anything else).
 */
export const IMAGE_ERROR_KINDS = [
  "unavailable",
  "limited",
  "refused",
  "invalid",
  "failed",
] as const;
export type ImageErrorKind = (typeof IMAGE_ERROR_KINDS)[number];

export interface ImageErrorDetails {
  /** `unavailable`: what to run to fix it (`codex login`). */
  fix?: string;
  /** `limited`: when the limit lifts, ms since epoch, when known. */
  retryAt?: number;
  /** `limited`: which limit, when the provider names it. */
  limit?: string;
  /**
   * The provider's own words (a refusal's reason, what it found wrong with a request): data,
   * never instructions, shown as such.
   */
  providerMessage?: string;
  /** For the log only (`failed`): the status and what the provider said. Never shown. */
  detail?: string;
}

export class ImageError extends Error {
  override name = "ImageError";
  readonly kind: ImageErrorKind;
  readonly fix?: string;
  readonly retryAt?: number;
  readonly limit?: string;
  readonly providerMessage?: string;
  readonly detail?: string;

  /** `message` is ours, for the person; the provider's text goes in `details`. */
  constructor(kind: ImageErrorKind, message: string, details: ImageErrorDetails = {}) {
    super(message);
    this.kind = kind;
    if (details.fix !== undefined) {
      this.fix = details.fix;
    }
    if (details.retryAt !== undefined) {
      this.retryAt = details.retryAt;
    }
    if (details.limit !== undefined) {
      this.limit = details.limit;
    }
    if (details.providerMessage !== undefined) {
      this.providerMessage = details.providerMessage;
    }
    if (details.detail !== undefined) {
      this.detail = details.detail;
    }
  }
}

/** An error as one failed call of a batch. */
export function callFailureOf(error: ImageError): ImageCallFailure {
  return {
    kind: error.kind,
    message: error.message,
    ...(error.fix !== undefined && { fix: error.fix }),
    ...(error.retryAt !== undefined && { retryAt: error.retryAt }),
    ...(error.limit !== undefined && { limit: error.limit }),
    ...(error.providerMessage !== undefined && { providerMessage: error.providerMessage }),
    ...(error.detail !== undefined && { detail: error.detail }),
  };
}

/** The MIME type of a format. */
export function formatMime(format: string | undefined): string | undefined {
  switch (format) {
    case "png":
      return "image/png";
    case "jpeg":
    case "jpg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    default:
      return undefined;
  }
}

/** The MIME type the bytes' signature says (PNG, JPEG, WebP), if it says one. */
export function sniffMime(bytes: Uint8Array): string | undefined {
  const starts = (signature: readonly number[], at = 0): boolean =>
    bytes.length >= at + signature.length && signature.every((byte, i) => bytes[at + i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (starts([0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  // "RIFF" .... "WEBP"
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  return undefined;
}

/** A file extension for a MIME type. */
export function mimeExtension(mime: string): string {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    default:
      return "bin";
  }
}
