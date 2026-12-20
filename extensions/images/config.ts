import type { ConfigPlace } from "../../src/extension-sdk/index.js";
import { parseDuration, parseShortDuration } from "../../src/shared/config.js";

/**
 * The images extension's config section (docs/design/model-tools.md#config):
 *
 * ```yaml
 * extensions:
 *   images:
 *     provider: codex
 *     model: gpt-image-2
 *     max-count: 4
 *     permission-timeout: 5m
 *     max-keep: 30d
 * ```
 */
export interface ImagesConfig {
  /** The provider adapter, by name. */
  provider: string;
  /** The provider's image model; undefined for the adapter's default. */
  model?: string;
  /** The most images one call may ask for; undefined: any number. */
  maxCount?: number;
  /** How long a permission prompt waits for the owner (ms). */
  permissionTimeoutMs: number;
  /** The longest an app may keep a result (ms); undefined: no ceiling. */
  maxKeepMs?: number;
}

/** The design's default wait for the owner's answer: 5 minutes (owner's decision). */
export const DEFAULT_PERMISSION_TIMEOUT_MS = 5 * 60 * 1000;

const SECTION_KEYS = ["provider", "model", "max-count", "permission-timeout", "max-keep"];
const MODEL_NAME = /^[\w.:-]{1,64}$/;

function isMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Parses the section; a throw names what is wrong and leaves the extension off. */
export function parseImagesSection(
  section: unknown,
  place: ConfigPlace,
  providers: readonly string[],
): ImagesConfig {
  const where = place.where;
  if (!isMap(section)) {
    throw new Error(`${where} must be a map with provider (${providers.join(", ")})`);
  }
  for (const key of Object.keys(section)) {
    if (!SECTION_KEYS.includes(key)) {
      throw new Error(`${where}.${key} is not a key here (known: ${SECTION_KEYS.join(", ")})`);
    }
  }
  const { provider, model } = section;
  if (typeof provider !== "string" || !providers.includes(provider)) {
    throw new Error(`${where}.provider must be one of ${providers.join(", ")}`);
  }
  if (model !== undefined && (typeof model !== "string" || !MODEL_NAME.test(model))) {
    throw new Error(`${where}.model must be a model's name, such as gpt-image-2`);
  }
  const maxCount = section["max-count"];
  if (
    maxCount !== undefined &&
    (typeof maxCount !== "number" || !Number.isSafeInteger(maxCount) || maxCount < 1)
  ) {
    throw new Error(`${where}.max-count must be a whole number from 1`);
  }
  const permissionTimeoutMs =
    section["permission-timeout"] === undefined
      ? DEFAULT_PERMISSION_TIMEOUT_MS
      : parseShortDuration(section["permission-timeout"], `${where}.permission-timeout`);
  const maxKeep = section["max-keep"];
  let maxKeepMs: number | undefined;
  if (maxKeep !== undefined && maxKeep !== "forever") {
    try {
      maxKeepMs = parseDuration(maxKeep, `${where}.max-keep`);
    } catch {
      throw new Error(`${where}.max-keep must be a duration such as 7d, 1m (months), or forever`);
    }
  }
  return {
    provider,
    ...(model !== undefined && { model }),
    ...(maxCount !== undefined && { maxCount }),
    permissionTimeoutMs,
    ...(maxKeepMs !== undefined && { maxKeepMs }),
  };
}
