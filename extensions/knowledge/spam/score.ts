/**
 * The arithmetic of the classic spam filters (docs/design/spam-filter.md#the-classifier):
 * each feature's spam probability from its counts (Graham's ratio, smoothed
 * towards 0.5 by Robinson's), the most telling features combined by Fisher's
 * method, as SpamBayes does. Pure functions over numbers.
 */

/** Weighted counts: of the labelled messages that had a feature, or of all labelled messages. */
export interface ClassCounts {
  spam: number;
  ham: number;
}

export interface ScoreOptions {
  /** Robinson's strength `s` of the prior: how many messages' worth of 0.5 a feature starts with. */
  strength: number;
  /** Robinson's prior `x` for a feature not seen. */
  prior: number;
  /** A feature counts only when its probability is at least this far from 0.5. */
  minDistance: number;
  /** At most this many of the most telling features are combined. */
  maxClues: number;
}

/** SpamBayes's defaults. */
export const DEFAULT_SCORE_OPTIONS: Readonly<ScoreOptions> = {
  strength: 0.45,
  prior: 0.5,
  minDistance: 0.1,
  maxClues: 150,
};

/**
 * A feature's spam probability: the share of spam among the messages that had
 * it, each class normalised by its size, then smoothed towards the prior by
 * how much evidence there is.
 */
export function featureProbability(
  counts: ClassCounts,
  totals: ClassCounts,
  options: ScoreOptions = DEFAULT_SCORE_OPTIONS,
): number {
  const spamRatio = totals.spam > 0 ? counts.spam / totals.spam : 0;
  const hamRatio = totals.ham > 0 ? counts.ham / totals.ham : 0;
  const raw = spamRatio + hamRatio > 0 ? spamRatio / (spamRatio + hamRatio) : options.prior;
  const n = counts.spam + counts.ham;
  return (options.strength * options.prior + n * raw) / (options.strength + n);
}

/**
 * The chi-squared survival function for an even number of degrees of freedom:
 * the probability that a chi-squared variable with `freedom` degrees exceeds `x2`.
 */
export function chi2Q(x2: number, freedom: number): number {
  const m = x2 / 2;
  let term = Math.exp(-m);
  let sum = term;
  for (let i = 1; i < freedom / 2; i++) {
    term *= m / i;
    sum += term;
  }
  return Math.min(sum, 1);
}

/** Fisher's method over the clues' probabilities: 0 clean, 1 spam, 0.5 with nothing to go on. */
export function fisher(probabilities: readonly number[]): number {
  const n = probabilities.length;
  if (n === 0) {
    return 0.5;
  }
  let lnSpam = 0;
  let lnHam = 0;
  for (const p of probabilities) {
    lnSpam += Math.log(1 - p);
    lnHam += Math.log(p);
  }
  const s = 1 - chi2Q(-2 * lnSpam, 2 * n);
  const h = 1 - chi2Q(-2 * lnHam, 2 * n);
  return (s - h + 1) / 2;
}

/** A feature that took part in a score, with its probability. */
export interface Clue<T> {
  feature: T;
  probability: number;
}

/**
 * The clues: the features at least `minDistance` from 0.5, the most telling
 * first, at most `maxClues`. Ties keep the input order, so equal inputs give
 * equal scores.
 */
export function clues<T>(
  scored: readonly Clue<T>[],
  options: ScoreOptions = DEFAULT_SCORE_OPTIONS,
): Clue<T>[] {
  return scored
    .map((clue, index) => ({ clue, index, distance: Math.abs(clue.probability - 0.5) }))
    .filter((entry) => entry.distance >= options.minDistance)
    .sort((a, b) => b.distance - a.distance || a.index - b.index)
    .slice(0, options.maxClues)
    .map((entry) => entry.clue);
}
