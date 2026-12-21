/**
 * Model calls in runners (docs/design/model-tools.md#where-model-calls-run): what a runner's
 * harness hosts can call, reported as facts on the runner's links. A capability is a fact of a
 * harness and a custody plan: the plan allows it (`allow:` in `custody.yaml`), the harness is
 * installed on the runner's host, and the adapter's own check says whether it can be called now.
 * Pure: the runner checks them (src/runner/model-capabilities.ts), the switchboard keeps them and
 * picks runners by them.
 */
import { PLAN_NAME } from "./custody.js";
import { type Capability, isCapability } from "./grants.js";
import type { ImageModelInfo } from "./images.js";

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
