/**
 * Why the small model calls a message spam (docs/design/spam-filter.md#combined-with-extraction):
 * a fixed list, never free text, so a label's reason can be shown and counted without carrying
 * anyone's words.
 */
export const SPAM_REASONS = [
  "ad",
  "scam",
  "phishing",
  "crypto",
  "adult",
  "impersonation",
  "flood",
  "other",
] as const;
export type SpamReason = (typeof SPAM_REASONS)[number];
