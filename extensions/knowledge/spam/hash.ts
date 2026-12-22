/**
 * Features kept as keyed hashes, never as text (docs/design/spam-filter.md#privacy):
 * HMAC-SHA-256 with a key of the bot's, truncated to 64 bits, written as 16
 * hex digits.
 */

import { createHmac, randomBytes } from "node:crypto";

/** The length of a feature key in bytes. */
export const KEY_BYTES = 32;
/** The length of a hashed feature in bytes (64 bits). */
export const HASH_BYTES = 8;

/** A new random key, made on first use. */
export function newKey(): Uint8Array {
  return new Uint8Array(randomBytes(KEY_BYTES));
}

/** Hashes features with one key. */
export class FeatureHasher {
  readonly #key: Uint8Array;

  constructor(key: Uint8Array) {
    if (key.length < 16) {
      throw new Error("the spam filter's feature key is too short");
    }
    this.#key = key;
  }

  /** One feature's hash, as 16 hex digits. */
  hash(feature: string): string {
    return createHmac("sha256", this.#key)
      .update(feature, "utf8")
      .digest()
      .subarray(0, HASH_BYTES)
      .toString("hex");
  }

  /** The features' hashes, each once, sorted. */
  hashAll(features: readonly string[]): string[] {
    return [...new Set(features.map((feature) => this.hash(feature)))].sort();
  }
}

/** Hashes packed into bytes, 8 each, for storage. */
export function packHashes(hashes: readonly string[]): Uint8Array {
  return new Uint8Array(Buffer.from(hashes.join(""), "hex"));
}

/** Packed hashes back into hex strings. */
export function unpackHashes(bytes: Uint8Array): string[] {
  const hex = Buffer.from(bytes).toString("hex");
  const out: string[] = [];
  for (let at = 0; at + HASH_BYTES * 2 <= hex.length; at += HASH_BYTES * 2) {
    out.push(hex.slice(at, at + HASH_BYTES * 2));
  }
  return out;
}
