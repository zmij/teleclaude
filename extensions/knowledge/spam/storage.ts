/**
 * Where the classifier keeps its counts and labels (docs/design/spam-filter.md#where-it-is-kept):
 * a narrow interface, an in-memory implementation for tests and measurement,
 * and the SQLite one in `sqlite.ts`. Nothing here holds text: features are
 * hashes, labels ids and fixed values.
 */

import { newKey } from "./hash.js";
import type { ClassCounts } from "./score.js";

/** A label's class. `unsure` trains nothing, so it is never stored. */
export type SpamClass = "spam" | "ham";

/** Who gave a label, lightest first. */
export const LABEL_SOURCES = ["model", "admin", "owner"] as const;
export type LabelSource = (typeof LABEL_SOURCES)[number];

/** A label as it is kept: the message's ids, never its text. */
export interface StoredLabel {
  chat: number;
  message: number;
  /** The sender: a user's id, or the chat's for a message sent on behalf of a chat. */
  sender: number;
  source: LabelSource;
  label: SpamClass;
  /** What it adds to its class's counts. */
  weight: number;
  /** Who gave it (an owner's or an administrator's id), for an owner or admin label. */
  by?: number;
  /** When, in ms. */
  at: number;
  /** The message's features, hashed, each once: what is taken out when the label goes. */
  features: readonly string[];
}

/** Which labels to read or delete; every field given must match. */
export interface LabelFilter {
  chat?: number;
  sender?: number;
  source?: LabelSource;
}

/** A change to the counts: added to each feature's class, and to the totals. */
export interface CountsDelta {
  features: ReadonlyMap<string, ClassCounts>;
}

export interface SpamStorage {
  /** The bot's feature key: made on first use, then the same. */
  key(): Uint8Array;
  /** Every feature's counts, for the classifier to hold in memory. */
  counts(): Iterable<[string, ClassCounts]>;
  /** Adds the delta to the features' counts; a count that reaches zero in both classes goes. */
  adjust(delta: CountsDelta): void;
  label(chat: number, message: number): StoredLabel | undefined;
  /** Stores a label, replacing the message's earlier one. */
  putLabel(label: StoredLabel): void;
  deleteLabel(chat: number, message: number): void;
  /** The labels that match, ordered by chat and message. */
  labels(filter: LabelFilter): StoredLabel[];
  /** Drops every count and label (the key stays). */
  clear(): void;
  /** Runs `fn` so that its writes land together or not at all. */
  transaction<T>(fn: () => T): T;
}

/** Counts this close to zero are zero (weights that aren't binary fractions leave dust). */
export const EPSILON = 1e-9;

function matches(label: StoredLabel, filter: LabelFilter): boolean {
  return (
    (filter.chat === undefined || label.chat === filter.chat) &&
    (filter.sender === undefined || label.sender === filter.sender) &&
    (filter.source === undefined || label.source === filter.source)
  );
}

function labelKey(chat: number, message: number): string {
  return `${chat}:${message}`;
}

/** Applies a delta to counts held in a map. */
export function applyDelta(counts: Map<string, ClassCounts>, delta: CountsDelta): void {
  for (const [feature, change] of delta.features) {
    const had = counts.get(feature) ?? { spam: 0, ham: 0 };
    const next = { spam: had.spam + change.spam, ham: had.ham + change.ham };
    if (Math.abs(next.spam) < EPSILON) next.spam = 0;
    if (Math.abs(next.ham) < EPSILON) next.ham = 0;
    if (next.spam === 0 && next.ham === 0) {
      counts.delete(feature);
    } else {
      counts.set(feature, next);
    }
  }
}

/** In memory: for tests and for measuring on a sample. */
export class MemorySpamStorage implements SpamStorage {
  readonly #key: Uint8Array;
  readonly #counts = new Map<string, ClassCounts>();
  readonly #labels = new Map<string, StoredLabel>();

  constructor(key: Uint8Array = newKey()) {
    this.#key = key;
  }

  key(): Uint8Array {
    return this.#key;
  }

  counts(): Iterable<[string, ClassCounts]> {
    return [...this.#counts].map(([feature, counts]) => [feature, { ...counts }]);
  }

  adjust(delta: CountsDelta): void {
    applyDelta(this.#counts, delta);
  }

  label(chat: number, message: number): StoredLabel | undefined {
    return this.#labels.get(labelKey(chat, message));
  }

  putLabel(label: StoredLabel): void {
    this.#labels.set(labelKey(label.chat, label.message), { ...label });
  }

  deleteLabel(chat: number, message: number): void {
    this.#labels.delete(labelKey(chat, message));
  }

  labels(filter: LabelFilter): StoredLabel[] {
    return [...this.#labels.values()]
      .filter((label) => matches(label, filter))
      .sort((a, b) => a.chat - b.chat || a.message - b.message);
  }

  clear(): void {
    this.#counts.clear();
    this.#labels.clear();
  }

  transaction<T>(fn: () => T): T {
    return fn();
  }
}
