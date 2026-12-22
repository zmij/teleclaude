/**
 * Screening marks (docs/design/spam-filter.md#where-it-is-kept): what the
 * bot's screener (the knowledge extension's spam filter) said of a message, as
 * the store keeps it on the message's row and as events and reads carry it. A
 * message with no mark was not screened, which is not the same as clean.
 */

/** The screener's verdict on a message. */
export const SCREEN_VERDICTS = ["spam", "unsure", "clean", "untrained"] as const;
export type ScreenVerdict = (typeof SCREEN_VERDICTS)[number];

/** The small model's label of a message (step 5 of the design gives them). */
export const SCREEN_MODEL_LABELS = ["spam", "ham", "unsure"] as const;
export type ScreenModelLabel = (typeof SCREEN_MODEL_LABELS)[number];

/** A person's label: the owner's or a group administrator's. */
export const SCREEN_LABELS = ["spam", "ham"] as const;
export type ScreenLabel = (typeof SCREEN_LABELS)[number];

/** A message's mark. */
export interface ScreenMark {
  verdict: ScreenVerdict;
  /** From 0 (clean) to 1 (spam). */
  score: number;
  /** The small model's label, once it gave one. */
  model?: ScreenModelLabel;
  /** A person's label, once someone gave one. */
  label?: ScreenLabel;
}

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

/**
 * A mark from an extension (untrusted shape): undefined when it isn't one. The
 * score is clamped into 0..1; a score that isn't a finite number refuses it.
 */
export function parseScreenMark(value: unknown): ScreenMark | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (!isOneOf(SCREEN_VERDICTS, record.verdict)) {
    return undefined;
  }
  if (typeof record.score !== "number" || !Number.isFinite(record.score)) {
    return undefined;
  }
  if (record.model !== undefined && !isOneOf(SCREEN_MODEL_LABELS, record.model)) {
    return undefined;
  }
  if (record.label !== undefined && !isOneOf(SCREEN_LABELS, record.label)) {
    return undefined;
  }
  return {
    verdict: record.verdict,
    score: Math.min(1, Math.max(0, record.score)),
    ...(record.model !== undefined && { model: record.model }),
    ...(record.label !== undefined && { label: record.label }),
  };
}

/** The mark's columns, as `messages` and `business_messages` keep them (schema 82 on). */
export interface ScreenColumns {
  screen: string | null;
  screen_score: number | null;
  screen_model: string | null;
  screen_label: string | null;
}

/** The mark a row's columns hold; undefined when not screened (or unreadable). */
export function markOfColumns(row: Partial<ScreenColumns>): ScreenMark | undefined {
  if (row.screen === null || row.screen === undefined) {
    return undefined;
  }
  return parseScreenMark({
    verdict: row.screen,
    score: row.screen_score ?? 0,
    ...(row.screen_model !== null && row.screen_model !== undefined && { model: row.screen_model }),
    ...(row.screen_label !== null && row.screen_label !== undefined && { label: row.screen_label }),
  });
}

/** A mark as its columns' values (screen, screen_score, screen_model, screen_label). */
export function columnsOfMark(
  mark: ScreenMark | undefined,
): [string | null, number | null, string | null, string | null] {
  return mark === undefined
    ? [null, null, null, null]
    : [mark.verdict, mark.score, mark.model ?? null, mark.label ?? null];
}

/**
 * Whether a mark says spam, the heaviest word first: a person's label, else
 * the model's (when it isn't unsure), else the verdict.
 */
export function markSaysSpam(mark: ScreenMark | undefined): boolean {
  if (mark === undefined) {
    return false;
  }
  if (mark.label !== undefined) {
    return mark.label === "spam";
  }
  if (mark.model === "spam" || mark.model === "ham") {
    return mark.model === "spam";
  }
  return mark.verdict === "spam";
}

/**
 * Where a held message would have been handed to a model (the `path` attribute of the design's
 * metrics): a message for the bot (`addressed`: private messages, mentions, replies, commands),
 * a watched tag, a watched topic, a triage or delegate helper of `dms:` (`helpers`), a routed
 * secretary chat.
 */
export const SCREEN_PATHS = [
  "addressed",
  "tags",
  "topic-watches",
  "helpers",
  "secretary-routes",
] as const;
export type ScreenPath = (typeof SCREEN_PATHS)[number];
