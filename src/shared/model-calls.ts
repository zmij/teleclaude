/**
 * Model calls in runners (docs/design/model-tools.md#where-model-calls-run): what a runner's
 * harness hosts can call, reported as facts on the runner's links. A capability is a fact of a
 * harness and a custody plan: the plan allows it (`allow:` in `custody.yaml`), the harness is
 * installed on the runner's host, and the adapter's own check says whether it can be called now.
 * Pure: the runner checks them (src/runner/model-capabilities.ts), the switchboard keeps them and
 * picks runners by them.
 *
 * Then the calls themselves (docs/design/model-tools.md#the-wire): the switchboard gives one to a
 * runner's link as a `model-call` event, the runner fetches its inputs and uploads its pictures as
 * the existing transfers, and answers `model-call-result`; `model-call-cancel` ends one early.
 */
import { PLAN_NAME } from "./custody.js";
import { type Capability, isCapability } from "./grants.js";
import {
  IMAGE_ERROR_KINDS,
  IMAGE_FORMATS,
  type ImageErrorKind,
  type ImageFormat,
  type ImageModelInfo,
} from "./images.js";
import { traceContextFields } from "./telemetry/traces.js";

/** Whether a capability can be called now, and why not, with the fix: `status` and `doctor` show it. */
export type ModelReady = { ok: true } | { ok: false; why: string; fix?: string };

/** One way a runner can make a model call: a capability through one harness and plan. */
export interface ModelCapability {
  /** The grant's capability: `images.generate`. */
  capability: Capability;
  /** The provider adapter (`codex`). */
  provider: string;
  /** The harness whose installation and sign-in it uses. */
  harness: string;
  /** The custody plan it calls on. */
  plan: string;
  /** What the adapter's models offer. */
  models: ImageModelInfo[];
  ready: ModelReady;
}

/** What a runner reports of its model calls, in its `runner` claim and `model-capabilities`. */
export interface ModelFacts {
  /** The runner's process, by a random id: the facts its several links carry are one runner's. */
  runner: string;
  /**
   * The harnesses installed on its host whose adapters make model calls: a capability found by
   * another runner of the same OS user, through one of these, can run here too.
   */
  harnesses: string[];
  capabilities: ModelCapability[];
}

/** A runner's id in its facts: random hex. */
export const MODEL_RUNNER_ID = /^[0-9a-f]{16,64}$/;
/** A harness's or a provider adapter's name. */
const ADAPTER_NAME = /^[a-z][a-z0-9-]{0,31}$/;
/** A model's name as its provider knows it. */
const MODEL_NAME = /^[\w.:-]{1,64}$/;

// Bounds of what one report may carry: the wire's sanity, not a policy.
const MAX_CAPABILITIES = 64;
const MAX_MODELS = 16;
const MAX_SIZES = 32;
const MAX_TEXT = 500;
const MAX_PICTURES = 16;
const MAX_USAGE_KEYS = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max = MAX_TEXT): string | undefined {
  return typeof value === "string" && value !== "" ? value.slice(0, max) : undefined;
}

function modelInfoOf(value: unknown): ImageModelInfo | undefined {
  if (!isRecord(value) || typeof value.model !== "string" || !MODEL_NAME.test(value.model)) {
    return undefined;
  }
  const count = (key: string): number | undefined => {
    const n = value[key];
    return typeof n === "number" && Number.isSafeInteger(n) && n >= 1 ? n : undefined;
  };
  const sizes = Array.isArray(value.sizes)
    ? value.sizes
        .filter((size): size is string => typeof size === "string" && /^[\w-]{1,32}$/.test(size))
        .slice(0, MAX_SIZES)
    : undefined;
  const maxCount = count("maxCount");
  const maxInputs = count("maxInputs");
  return {
    model: value.model,
    edits: value.edits === true,
    ...(sizes !== undefined && { sizes }),
    ...(maxCount !== undefined && { maxCount }),
    ...(maxInputs !== undefined && { maxInputs }),
  };
}

function readyOf(value: unknown): ModelReady | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  if (value.ok === true) {
    return { ok: true };
  }
  const why = text(value.why);
  if (value.ok !== false || why === undefined) {
    return undefined;
  }
  const fix = text(value.fix, 200);
  return { ok: false, why, ...(fix !== undefined && { fix }) };
}

/** One capability off the wire; undefined when it is not one. */
export function parseModelCapability(value: unknown): ModelCapability | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { capability, provider, harness, plan } = value;
  const ready = readyOf(value.ready);
  if (
    !isCapability(capability) ||
    typeof provider !== "string" ||
    !ADAPTER_NAME.test(provider) ||
    typeof harness !== "string" ||
    !ADAPTER_NAME.test(harness) ||
    typeof plan !== "string" ||
    !PLAN_NAME.test(plan) ||
    !Array.isArray(value.models) ||
    ready === undefined
  ) {
    return undefined;
  }
  const models = value.models
    .map(modelInfoOf)
    .filter((model): model is ImageModelInfo => model !== undefined)
    .slice(0, MAX_MODELS);
  return { capability, provider, harness, plan, models, ready };
}

/** A runner's facts off the wire; undefined when they are not facts (a bad entry is dropped). */
export function parseModelFacts(value: unknown): ModelFacts | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { runner, harnesses, capabilities } = value;
  if (
    typeof runner !== "string" ||
    !MODEL_RUNNER_ID.test(runner) ||
    !Array.isArray(harnesses) ||
    !Array.isArray(capabilities)
  ) {
    return undefined;
  }
  return {
    runner,
    harnesses: [
      ...new Set(
        harnesses.filter(
          (name): name is string => typeof name === "string" && ADAPTER_NAME.test(name),
        ),
      ),
    ],
    capabilities: capabilities
      .slice(0, MAX_CAPABILITIES)
      .map(parseModelCapability)
      .filter((entry): entry is ModelCapability => entry !== undefined),
  };
}

/** Whether two reports say the same (the runner reports again only on a change). */
export function sameModelFacts(a: ModelFacts | undefined, b: ModelFacts | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The capability image calls need (docs/design/model-tools.md#grants-and-denials). */
export const IMAGES_CAPABILITY: Capability = "images.generate";

/** A call's id: random, made by the switchboard. */
export const MODEL_CALL_ID = /^mc-[0-9a-f]{24}$/;
/** A transfer's or an upload's id (as the switchboard's transfers make them). */
const TRANSFER_ID = /^[0-9a-f]{16,64}$/;
const IMAGE_MIME = /^image\/[a-z0-9.+-]{1,32}$/;
const BACKGROUNDS = ["transparent", "opaque", "auto"] as const;

/** An input picture of a call, held by the switchboard as a transfer the runner fetches. */
export interface ModelCallInput {
  transfer: string;
  size: number;
  mime: string;
  name?: string;
}

/** What one call asks for: one picture. */
export interface ModelCallSpec {
  model: string;
  /** The person's words: data, never instructions. */
  prompt: string;
  size?: string;
  quality?: string;
  background?: (typeof BACKGROUNDS)[number];
  format?: ImageFormat;
  /** Pictures to edit or draw from: an edit. */
  inputs?: ModelCallInput[];
}

/** A call, switchboard to runner (an event on the runner's link). */
export interface ModelCallEvent {
  type: "model-call";
  call: string;
  capability: Capability;
  provider: string;
  harness: string;
  plan: string;
  request: ModelCallSpec;
  /**
   * The W3C trace context of the switchboard's span of the call (docs/observability.md#traces),
   * when it writes traces: the runner's span of it is that span's child. Absent from older
   * switchboards; older runners ignore it.
   */
  traceparent?: string;
  tracestate?: string;
}

/** Why a call failed, as the runner answers it: the provider error's kinds, no log-only detail. */
export interface ModelCallError {
  kind: ImageErrorKind;
  /** Ours, for the person. */
  message: string;
  fix?: string;
  retryAt?: number;
  limit?: string;
  /** The provider's own words: data. */
  providerMessage?: string;
}

/** A picture of a call's result: an upload on the call's link. */
export interface ModelCallPicture {
  upload: string;
  mime: string;
}

/** Checks a `model-call` event as the runner gets it; undefined when it is not one. */
export function parseModelCallEvent(value: unknown): ModelCallEvent | undefined {
  if (!isRecord(value) || value.type !== "model-call") {
    return undefined;
  }
  const { call, capability, provider, harness, plan, request } = value;
  if (
    typeof call !== "string" ||
    !MODEL_CALL_ID.test(call) ||
    !isCapability(capability) ||
    typeof provider !== "string" ||
    !ADAPTER_NAME.test(provider) ||
    typeof harness !== "string" ||
    !ADAPTER_NAME.test(harness) ||
    typeof plan !== "string" ||
    !PLAN_NAME.test(plan) ||
    !isRecord(request)
  ) {
    return undefined;
  }
  const { model, prompt, size, quality, background, format, inputs } = request;
  if (
    typeof model !== "string" ||
    !MODEL_NAME.test(model) ||
    typeof prompt !== "string" ||
    (size !== undefined && (typeof size !== "string" || !/^[\w-]{1,32}$/.test(size))) ||
    (quality !== undefined && (typeof quality !== "string" || !/^[\w-]{1,32}$/.test(quality))) ||
    (background !== undefined && !(BACKGROUNDS as readonly unknown[]).includes(background)) ||
    (format !== undefined && !(IMAGE_FORMATS as readonly unknown[]).includes(format)) ||
    (inputs !== undefined && !Array.isArray(inputs))
  ) {
    return undefined;
  }
  const parsedInputs: ModelCallInput[] = [];
  for (const input of (inputs as unknown[] | undefined) ?? []) {
    if (
      !isRecord(input) ||
      typeof input.transfer !== "string" ||
      !TRANSFER_ID.test(input.transfer) ||
      typeof input.size !== "number" ||
      !Number.isSafeInteger(input.size) ||
      input.size < 1 ||
      typeof input.mime !== "string" ||
      !IMAGE_MIME.test(input.mime) ||
      (input.name !== undefined && typeof input.name !== "string")
    ) {
      return undefined;
    }
    parsedInputs.push({
      transfer: input.transfer,
      size: input.size,
      mime: input.mime,
      ...(typeof input.name === "string" && { name: input.name.slice(0, 255) }),
    });
  }
  return {
    type: "model-call",
    call,
    capability,
    provider,
    harness,
    plan,
    ...traceContextFields(value),
    request: {
      model,
      prompt,
      ...(typeof size === "string" && { size }),
      ...(typeof quality === "string" && { quality }),
      ...(background !== undefined && {
        background: background as NonNullable<ModelCallSpec["background"]>,
      }),
      ...(format !== undefined && { format: format as ImageFormat }),
      ...(parsedInputs.length > 0 && { inputs: parsedInputs }),
    },
  };
}

/** A call's error off the wire; undefined when it is not one. */
export function parseModelCallError(value: unknown): ModelCallError | undefined {
  if (!isRecord(value) || !(IMAGE_ERROR_KINDS as readonly unknown[]).includes(value.kind)) {
    return undefined;
  }
  const message = text(value.message);
  if (message === undefined) {
    return undefined;
  }
  const fix = text(value.fix, 200);
  const limit = text(value.limit, 100);
  const providerMessage = text(value.providerMessage, 1000);
  const retryAt =
    typeof value.retryAt === "number" && Number.isSafeInteger(value.retryAt) && value.retryAt > 0
      ? value.retryAt
      : undefined;
  return {
    kind: value.kind as ImageErrorKind,
    message,
    ...(fix !== undefined && { fix }),
    ...(retryAt !== undefined && { retryAt }),
    ...(limit !== undefined && { limit }),
    ...(providerMessage !== undefined && { providerMessage }),
  };
}

/** A result's pictures off the wire; undefined when they are not pictures. */
export function parseModelCallPictures(value: unknown): ModelCallPicture[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_PICTURES) {
    return undefined;
  }
  const pictures: ModelCallPicture[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.upload !== "string" ||
      !TRANSFER_ID.test(entry.upload) ||
      typeof entry.mime !== "string" ||
      !IMAGE_MIME.test(entry.mime)
    ) {
      return undefined;
    }
    pictures.push({ upload: entry.upload, mime: entry.mime });
  }
  return pictures;
}

/** What a provider reported spending, off the wire: numbers by name. */
export function parseModelCallUsage(value: unknown): Record<string, number> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const usage: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value).slice(0, MAX_USAGE_KEYS)) {
    if (/^[\w.]{1,128}$/.test(key) && typeof entry === "number" && Number.isFinite(entry)) {
      usage[key] = entry;
    }
  }
  return Object.keys(usage).length === 0 ? undefined : usage;
}
