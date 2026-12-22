/**
 * The spam classifier (docs/design/spam-filter.md#the-classifier): one per
 * bot, a naive Bayes over hashed features with weighted labels from three
 * sources. Its counts are held in memory, so a screening is arithmetic only;
 * every change is written through to its storage first.
 */

import { FeatureHasher } from "./hash.js";
import {
  type ClassCounts,
  type Clue,
  clues,
  DEFAULT_SCORE_OPTIONS,
  featureProbability,
  fisher,
  type ScoreOptions,
} from "./score.js";
import {
  applyDelta,
  EPSILON,
  LABEL_SOURCES,
  type LabelSource,
  type SpamClass,
  type SpamStorage,
  type StoredLabel,
} from "./storage.js";

/** The classifier's word on a message (docs/design/spam-filter.md#words). */
export type Verdict = "spam" | "unsure" | "clean" | "untrained";

/** What a verdict is read against; per project, so given with each screening. */
export interface VerdictPolicy {
  /** A score at or above `spam` is spam, at or below `clean` clean, between them unsure. */
  thresholds: { spam: number; clean: number };
  /** Weighted labels of each class the classifier must hold before its verdicts count. */
  minLabels: number;
}

/** The design's starting values (decisions 5 and 9); step 2's measurement moves them. */
export const DEFAULT_POLICY: Readonly<VerdictPolicy> = {
  thresholds: { spam: 0.9, clean: 0.2 },
  minLabels: 50,
};

export interface ClassifierOptions {
  score: ScoreOptions;
  /** What a label of each source adds to its class, when the label names no weight. */
  weights: Readonly<Record<LabelSource, number>>;
  /**
   * How many labels from sources other than the owner (the model's and
   * administrators') one sender's messages in one chat may hold; more are not
   * learned, so a flood can't retrain the classifier alone (decision 14).
   */
  senderBound: number;
  /** How many of the most telling features a screening names. */
  explain: number;
}

/**
 * The design's starting weights (decisions 5 and 12); the sender bound is a
 * starting guess, measured in step 2.
 */
export const DEFAULT_CLASSIFIER_OPTIONS: Readonly<ClassifierOptions> = {
  score: DEFAULT_SCORE_OPTIONS,
  weights: { model: 0.5, admin: 0.75, owner: 1 },
  senderBound: 10,
  explain: 5,
};

/** One screening's result. */
export interface Screening {
  verdict: Verdict;
  /** From 0 (clean) to 1 (spam); computed even while untrained. */
  score: number;
  /** The features that weighed most, the most telling first: for words on a flag, never stored. */
  clues: Clue<string>[];
}

/** A label to learn. */
export interface LabelInput {
  chat: number;
  message: number;
  sender: number;
  source: LabelSource;
  label: SpamClass;
  /**
   * The message's features (as `features()` gives them); hashed before anything keeps them.
   * Already hashed (by {@link SpamClassifier.hashes}) with `hashed`.
   */
  features: readonly string[];
  /** The features are this classifier's hashes already (kept by a flag, never as text). */
  hashed?: boolean;
  /** Overrides the source's weight from the options. */
  weight?: number;
  /** Who gave it: an owner's or administrator's id. */
  by?: number;
  /** When, in ms. */
  at: number;
}

/** A message a label is about. */
export interface MessageRef {
  chat: number;
  message: number;
}

/** What a label did. */
export interface LabelOutcome {
  /**
   * `added`: a new label; `replaced`: it took the place of the message's earlier
   * one (a relabel, or a heavier source); `kept`: a heavier source's label
   * stands, nothing changed; `bounded`: the sender's bound is full, nothing changed.
   */
  outcome: "added" | "replaced" | "kept" | "bounded";
  /** The message's earlier label, when there was one. */
  previous?: { source: LabelSource; label: SpamClass };
  /**
   * The model's labels of the same sender in the same chat taken out because
   * the owner disagreed with them; their messages wait for the owner.
   */
  withdrawn: MessageRef[];
}

/** The classifier's state, for the status. */
export interface ClassifierStats {
  /** Weighted labels per class. */
  totals: ClassCounts;
  /** Labels per source and class (a count, not weighted). */
  labels: Record<LabelSource, ClassCounts>;
  /** Distinct features with counts. */
  features: number;
}

function rank(source: LabelSource): number {
  return LABEL_SOURCES.indexOf(source);
}

/** Collects changes to the counts before they are written. */
class Delta {
  readonly features = new Map<string, ClassCounts>();
  readonly totals: ClassCounts = { spam: 0, ham: 0 };

  add(label: { label: SpamClass; weight: number; features: readonly string[] }, sign: 1 | -1) {
    const amount = sign * label.weight;
    this.totals[label.label] += amount;
    for (const feature of label.features) {
      const counts = this.features.get(feature) ?? { spam: 0, ham: 0 };
      counts[label.label] += amount;
      this.features.set(feature, counts);
    }
  }
}

export class SpamClassifier {
  readonly #storage: SpamStorage;
  readonly #options: ClassifierOptions;
  readonly #hasher: FeatureHasher;
  readonly #counts = new Map<string, ClassCounts>();
  readonly #totals: ClassCounts = { spam: 0, ham: 0 };

  constructor(storage: SpamStorage, options: Partial<ClassifierOptions> = {}) {
    this.#storage = storage;
    this.#options = { ...DEFAULT_CLASSIFIER_OPTIONS, ...options };
    this.#hasher = new FeatureHasher(storage.key());
    for (const [feature, counts] of storage.counts()) {
      this.#counts.set(feature, { ...counts });
    }
    for (const label of storage.labels({})) {
      this.#totals[label.label] += label.weight;
    }
  }

  /** Whether the classifier holds enough labels of each class for its verdicts to count. */
  trained(policy: VerdictPolicy = DEFAULT_POLICY): boolean {
    return this.#totals.spam >= policy.minLabels && this.#totals.ham >= policy.minLabels;
  }

  /** Scores a message's features and reads the score against the policy. */
  screen(features: readonly string[], policy: VerdictPolicy = DEFAULT_POLICY): Screening {
    const scored: Clue<string>[] = [];
    const seen = new Set<string>();
    for (const feature of [...features].sort()) {
      if (seen.has(feature)) {
        continue;
      }
      seen.add(feature);
      const counts = this.#counts.get(this.#hasher.hash(feature)) ?? { spam: 0, ham: 0 };
      scored.push({
        feature,
        probability: featureProbability(counts, this.#totals, this.#options.score),
      });
    }
    const used = clues(scored, this.#options.score);
    const score = fisher(used.map((clue) => clue.probability));
    return {
      verdict: verdictOf(score, this.trained(policy), policy),
      score,
      clues: used.slice(0, this.#options.explain),
    };
  }

  /**
   * Learns a label. A label from a source at least as heavy as the message's
   * earlier one replaces it (its contribution taken out, the new one put in);
   * a lighter one changes nothing. An owner label takes out the model's labels
   * of the same sender in the chat that disagree with it.
   */
  label(input: LabelInput): LabelOutcome {
    const weight = input.weight ?? this.#options.weights[input.source];
    if (!(weight > 0) || !Number.isFinite(weight)) {
      throw new RangeError(`a label's weight must be positive, not ${weight}`);
    }
    const existing = this.#storage.label(input.chat, input.message);
    const previous =
      existing === undefined ? undefined : { source: existing.source, label: existing.label };
    if (existing !== undefined && rank(existing.source) > rank(input.source)) {
      return { outcome: "kept", previous: previous as NonNullable<typeof previous>, withdrawn: [] };
    }
    if (existing === undefined && input.source !== "owner") {
      const held = this.#storage
        .labels({ chat: input.chat, sender: input.sender })
        .filter((label) => label.source !== "owner").length;
      if (held >= this.#options.senderBound) {
        return { outcome: "bounded", withdrawn: [] };
      }
    }

    const stored: StoredLabel = {
      chat: input.chat,
      message: input.message,
      sender: input.sender,
      source: input.source,
      label: input.label,
      weight,
      at: input.at,
      features:
        input.hashed === true ? [...new Set(input.features)].sort() : this.hashes(input.features),
    };
    if (input.by !== undefined) {
      stored.by = input.by;
    }

    const delta = new Delta();
    if (existing !== undefined) {
      delta.add(existing, -1);
    }
    delta.add(stored, 1);

    const withdrawn: StoredLabel[] =
      input.source === "owner"
        ? this.#storage
            .labels({ chat: input.chat, sender: input.sender, source: "model" })
            .filter((label) => label.message !== input.message && label.label !== input.label)
        : [];
    for (const label of withdrawn) {
      delta.add(label, -1);
    }

    this.#commit(delta, () => {
      this.#storage.putLabel(stored);
      for (const label of withdrawn) {
        this.#storage.deleteLabel(label.chat, label.message);
      }
    });
    const outcome: LabelOutcome = {
      outcome: existing === undefined ? "added" : "replaced",
      withdrawn: withdrawn.map(({ chat, message }) => ({ chat, message })),
    };
    if (previous !== undefined) {
      outcome.previous = previous;
    }
    return outcome;
  }

  /**
   * A message's features as this classifier keeps them (keyed hashes, each once): what a flag may
   * keep to learn its label later, holding no text.
   */
  hashes(features: readonly string[]): string[] {
    return this.#hasher.hashAll(features);
  }

  /** Takes one message's label out. False when it had none. */
  unlabel(chat: number, message: number): boolean {
    const label = this.#storage.label(chat, message);
    if (label === undefined) {
      return false;
    }
    this.#remove([label]);
    return true;
  }

  /** Takes out the model's labels of a sender in a chat (but `except`); their messages, for the owner. */
  withdrawModelLabels(chat: number, sender: number, except?: number): MessageRef[] {
    const labels = this.#storage
      .labels({ chat, sender, source: "model" })
      .filter((label) => label.message !== except);
    this.#remove(labels);
    return labels.map((label) => ({ chat: label.chat, message: label.message }));
  }

  /** Forgets a chat: its labels' contributions out of the counts. How many labels went. */
  forgetChat(chat: number): number {
    const labels = this.#storage.labels({ chat });
    this.#remove(labels);
    return labels.length;
  }

  /** Forgets a sender, in one chat or in all. How many labels went. */
  forgetSender(sender: number, chat?: number): number {
    const labels = this.#storage.labels(chat === undefined ? { sender } : { sender, chat });
    this.#remove(labels);
    return labels.length;
  }

  /** Drops every count and label. */
  reset(): void {
    this.#storage.transaction(() => this.#storage.clear());
    this.#counts.clear();
    this.#totals.spam = 0;
    this.#totals.ham = 0;
  }

  /** Whether the owner gave any of a sender's messages in a chat this label. */
  ownerLabelled(chat: number, sender: number, label: SpamClass): boolean {
    return this.#storage
      .labels({ chat, sender, source: "owner" })
      .some((stored) => stored.label === label);
  }

  /** The label a message holds, if any. */
  labelOf(chat: number, message: number): StoredLabel | undefined {
    return this.#storage.label(chat, message);
  }

  stats(): ClassifierStats {
    const labels: Record<LabelSource, ClassCounts> = {
      model: { spam: 0, ham: 0 },
      admin: { spam: 0, ham: 0 },
      owner: { spam: 0, ham: 0 },
    };
    for (const label of this.#storage.labels({})) {
      labels[label.source][label.label]++;
    }
    return { totals: { ...this.#totals }, labels, features: this.#counts.size };
  }

  #remove(labels: readonly StoredLabel[]): void {
    if (labels.length === 0) {
      return;
    }
    const delta = new Delta();
    for (const label of labels) {
      delta.add(label, -1);
    }
    this.#commit(delta, () => {
      for (const label of labels) {
        this.#storage.deleteLabel(label.chat, label.message);
      }
    });
  }

  /** Writes a change to storage, then (once it is written) to the counts in memory. */
  #commit(delta: Delta, write: () => void): void {
    this.#storage.transaction(() => {
      this.#storage.adjust({ features: delta.features });
      write();
    });
    applyDelta(this.#counts, { features: delta.features });
    for (const label of ["spam", "ham"] as const) {
      const next = this.#totals[label] + delta.totals[label];
      this.#totals[label] = Math.abs(next) < EPSILON ? 0 : next;
    }
  }
}

/** A score read against a policy. */
export function verdictOf(score: number, trained: boolean, policy: VerdictPolicy): Verdict {
  if (!trained) {
    return "untrained";
  }
  if (score >= policy.thresholds.spam) {
    return "spam";
  }
  if (score <= policy.thresholds.clean) {
    return "clean";
  }
  return "unsure";
}
