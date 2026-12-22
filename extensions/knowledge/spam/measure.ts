/**
 * The learning curve (docs/design/spam-filter.md#steps, step 2): how the
 * classifier's verdicts agree with a labelled sample as it learns from more of
 * it. Run on the owner's sample once there is one, to set `min-labels`, the
 * weights and the thresholds, and to keep prefixes, bigrams or a per-chat prior
 * only where they help. In memory; nothing is kept.
 */

import { DEFAULT_POLICY, SpamClassifier, type VerdictPolicy } from "./classifier.js";
import {
  DEFAULT_FEATURE_OPTIONS,
  type FeatureOptions,
  features,
  type MessageInput,
} from "./features.js";
import { type LabelSource, MemorySpamStorage, type SpamClass } from "./storage.js";

/** One labelled message of the sample. */
export interface Sample {
  input: MessageInput;
  label: SpamClass;
  /** Where it came from; defaults keep every message its own chat and sender. */
  chat?: number;
  sender?: number;
}

export interface CurveOptions {
  /** The training sizes to measure at (messages, taken in order from the shuffled sample). */
  sizes: readonly number[];
  /** The share of the sample held out to test on. */
  holdOut: number;
  /** The source the training labels count as. */
  source: LabelSource;
  features: FeatureOptions;
  policy: VerdictPolicy;
  /** Seeds the shuffle, so a run can be repeated. */
  seed: number;
}

export const DEFAULT_CURVE_OPTIONS: Readonly<CurveOptions> = {
  sizes: [25, 50, 100, 200, 400, 800],
  holdOut: 0.25,
  source: "owner",
  features: DEFAULT_FEATURE_OPTIONS,
  policy: { ...DEFAULT_POLICY, minLabels: 0 },
  seed: 1,
};

/** The verdicts on the held-out messages after training on `size` messages. */
export interface CurvePoint {
  size: number;
  /** Spam called spam, ham called spam (the costly mistake), and so on. */
  spamAsSpam: number;
  spamAsUnsure: number;
  spamAsClean: number;
  hamAsSpam: number;
  hamAsUnsure: number;
  hamAsClean: number;
  /** Decided right among those decided (not unsure). */
  accuracy: number;
}

/** A small deterministic generator (mulberry32), so a shuffle can be repeated. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Measures the learning curve of a labelled sample. */
export function learningCurve(
  sample: readonly Sample[],
  options: Partial<CurveOptions> = {},
): CurvePoint[] {
  const opts = { ...DEFAULT_CURVE_OPTIONS, ...options };
  const next = random(opts.seed);
  const shuffled = sample.map((entry, index) => ({ entry, index }));
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [shuffled[i], shuffled[j]] = [
      shuffled[j] as (typeof shuffled)[number],
      shuffled[i] as (typeof shuffled)[number],
    ];
  }
  const testCount = Math.round(shuffled.length * opts.holdOut);
  const test = shuffled.slice(0, testCount);
  const train = shuffled.slice(testCount);
  const featured = new Map(
    shuffled.map(({ entry, index }) => [index, features(entry.input, opts.features)]),
  );

  const points: CurvePoint[] = [];
  for (const size of opts.sizes) {
    if (size > train.length) {
      break;
    }
    const classifier = new SpamClassifier(new MemorySpamStorage(), { senderBound: Infinity });
    for (const { entry, index } of train.slice(0, size)) {
      classifier.label({
        chat: entry.chat ?? index,
        message: index,
        sender: entry.sender ?? index,
        source: opts.source,
        label: entry.label,
        features: featured.get(index) ?? [],
        at: 0,
      });
    }
    const point: CurvePoint = {
      size,
      spamAsSpam: 0,
      spamAsUnsure: 0,
      spamAsClean: 0,
      hamAsSpam: 0,
      hamAsUnsure: 0,
      hamAsClean: 0,
      accuracy: 0,
    };
    for (const { entry, index } of test) {
      const { verdict } = classifier.screen(featured.get(index) ?? [], opts.policy);
      const as = verdict === "spam" ? "Spam" : verdict === "clean" ? "Clean" : "Unsure";
      point[`${entry.label}As${as}`]++;
    }
    const decided = point.spamAsSpam + point.spamAsClean + point.hamAsSpam + point.hamAsClean;
    point.accuracy = decided === 0 ? 0 : (point.spamAsSpam + point.hamAsClean) / decided;
    points.push(point);
  }
  return points;
}
