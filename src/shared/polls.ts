import type { SenderRef } from "./protocol.js";

/**
 * Telegram polls a session asks through the switchboard. The switchboard builds the
 * Bot API call, stores the poll and every vote, and closes it when a close
 * condition is met. Limits follow the Bot API (10.5) `sendPoll`.
 */

export const POLL_LIMITS = {
  question: 300,
  options: 12,
  option: 100,
  explanation: 200,
  description: 1024,
  /** Telegram's longest open period (about 30 days), in seconds. */
  closeAfterSeconds: 2_628_000,
} as const;

/** What a poll-create request carries; optional switches use Telegram's defaults when absent. */
export interface PollSpec {
  question: string;
  options: string[];
  chatId?: number;
  threadId?: number;
  /** Default false: votes say who voted for what. */
  anonymous?: boolean;
  /** Default regular. */
  type?: "regular" | "quiz";
  multipleAnswers?: boolean;
  /** Whether voters may change their vote; Telegram's default is yes for regular polls, no for quizzes. */
  revoting?: boolean;
  shuffleOptions?: boolean;
  /** Voters may add options (not for anonymous polls or quizzes). */
  allowAddingOptions?: boolean;
  hideResultsUntilClosed?: boolean;
  /** Quiz only: the 0-based indexes of the correct options (required for quizzes). */
  correctOptions?: number[];
  /** Quiz only: shown after a wrong answer. */
  explanation?: string;
  description?: string;
  silent?: boolean;
  protectContent?: boolean;
  /** Close this long after creation, in milliseconds. */
  closeAfterMs?: number;
  /** Close once this many people have voted. */
  minAnswers?: number;
  /** Deliver each vote to the session as it comes, not just the final result. */
  notifyVotes?: boolean;
}

export class PollSpecError extends Error {
  override name = "PollSpecError";
}

/** Validates a poll spec from the wire. Throws {@link PollSpecError}. */
export function parsePollSpec(value: unknown): PollSpec {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new PollSpecError("poll must be an object");
  }
  const raw = value as Record<string, unknown>;
  const known = new Set([
    "question",
    "options",
    "chatId",
    "threadId",
    "anonymous",
    "type",
    "multipleAnswers",
    "revoting",
    "shuffleOptions",
    "allowAddingOptions",
    "hideResultsUntilClosed",
    "correctOptions",
    "explanation",
    "description",
    "silent",
    "protectContent",
    "closeAfterMs",
    "minAnswers",
    "notifyVotes",
  ]);
  const unknown = Object.keys(raw).filter((key) => !known.has(key));
  if (unknown.length > 0) {
    throw new PollSpecError(`unknown poll setting(s): ${unknown.join(", ")}`);
  }
  const question = text(raw.question, "question", 1, POLL_LIMITS.question);
  if (!Array.isArray(raw.options) || raw.options.length < 1) {
    throw new PollSpecError("options must be a list of 1 to 12 texts");
  }
  if (raw.options.length > POLL_LIMITS.options) {
    throw new PollSpecError(`a poll has at most ${POLL_LIMITS.options} options`);
  }
  const options = raw.options.map((option, index) =>
    text(option, `option ${index + 1}`, 1, POLL_LIMITS.option),
  );
  const type = raw.type ?? "regular";
  if (type !== "regular" && type !== "quiz") {
    throw new PollSpecError("type must be regular or quiz");
  }
  const spec: PollSpec = { question, options, type };
  for (const key of ["chatId", "threadId"] as const) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== "number" || !Number.isSafeInteger(raw[key])) {
        throw new PollSpecError(`${key} must be an integer`);
      }
      spec[key] = raw[key];
    }
  }
  for (const key of [
    "anonymous",
    "multipleAnswers",
    "revoting",
    "shuffleOptions",
    "allowAddingOptions",
    "hideResultsUntilClosed",
    "silent",
    "protectContent",
    "notifyVotes",
  ] as const) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== "boolean") {
        throw new PollSpecError(`${key} must be true or false`);
      }
      spec[key] = raw[key];
    }
  }
  if (raw.description !== undefined) {
    spec.description = text(raw.description, "description", 0, POLL_LIMITS.description);
  }
  if (raw.explanation !== undefined) {
    spec.explanation = text(raw.explanation, "explanation", 0, POLL_LIMITS.explanation);
    if ((spec.explanation.match(/\n/g) ?? []).length > 2) {
      throw new PollSpecError("explanation may have at most 2 line breaks");
    }
  }
  if (raw.correctOptions !== undefined) {
    if (
      !Array.isArray(raw.correctOptions) ||
      raw.correctOptions.length === 0 ||
      !raw.correctOptions.every(
        (index) => Number.isSafeInteger(index) && index >= 0 && index < options.length,
      )
    ) {
      throw new PollSpecError("correct options must be indexes of the options (0-based)");
    }
    spec.correctOptions = [...new Set(raw.correctOptions as number[])].sort((a, b) => a - b);
  }
  if (raw.closeAfterMs !== undefined) {
    const ms = raw.closeAfterMs;
    if (
      typeof ms !== "number" ||
      !Number.isSafeInteger(ms) ||
      ms < 5000 ||
      ms > POLL_LIMITS.closeAfterSeconds * 1000
    ) {
      throw new PollSpecError("close_after must be between 5 seconds and about 30 days");
    }
    spec.closeAfterMs = ms;
  }
  if (raw.minAnswers !== undefined) {
    if (
      typeof raw.minAnswers !== "number" ||
      !Number.isSafeInteger(raw.minAnswers) ||
      raw.minAnswers < 1
    ) {
      throw new PollSpecError("min_answers must be a positive integer");
    }
    spec.minAnswers = raw.minAnswers;
  }

  if (spec.type === "quiz") {
    if (spec.correctOptions === undefined) {
      throw new PollSpecError("a quiz needs its correct option(s)");
    }
    if (spec.correctOptions.length > 1 && spec.multipleAnswers !== true) {
      throw new PollSpecError("several correct options need multiple_answers");
    }
  } else if (spec.correctOptions !== undefined || spec.explanation !== undefined) {
    throw new PollSpecError("correct options and explanation are for quizzes only");
  }
  if (spec.allowAddingOptions === true && (spec.anonymous === true || spec.type === "quiz")) {
    throw new PollSpecError("adding options is not possible in anonymous polls or quizzes");
  }
  if (spec.notifyVotes === true && spec.anonymous === true) {
    throw new PollSpecError("anonymous polls report totals only, not individual votes");
  }
  if (options.length < 2 && spec.allowAddingOptions !== true) {
    throw new PollSpecError("a poll needs at least 2 options, unless voters may add options");
  }
  return spec;
}

function text(value: unknown, name: string, min: number, max: number): string {
  if (typeof value !== "string") {
    throw new PollSpecError(`${name} must be a text`);
  }
  const trimmed = value.trim();
  if ([...trimmed].length < min || [...trimmed].length > max) {
    throw new PollSpecError(
      min > 0
        ? `${name} must be ${min} to ${max} characters`
        : `${name} must be at most ${max} characters`,
    );
  }
  return trimmed;
}

const SPAN = /^\s*(\d+)\s*(s|sec|m|min|h|d|w)\s*$/i;
const SPAN_UNITS: Record<string, number> = {
  s: 1000,
  sec: 1000,
  m: 60_000,
  min: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

/** A poll duration such as `90s`, `30m` (minutes), `2h`, `3d`, `1w`, in milliseconds. */
export function parsePollDuration(value: string): number {
  const match = SPAN.exec(value);
  if (match === null) {
    throw new PollSpecError("close_after must be a span such as 30m, 2h or 3d");
  }
  return Number(match[1]) * (SPAN_UNITS[(match[2] ?? "").toLowerCase()] as number);
}

/** The poll tool's input (snake_case, durations as text) as a validated spec. */
export function pollSpecFromTool(input: Record<string, unknown>): PollSpec {
  const map: Record<string, string> = {
    question: "question",
    options: "options",
    chat_id: "chatId",
    thread_id: "threadId",
    anonymous: "anonymous",
    type: "type",
    multiple_answers: "multipleAnswers",
    revoting: "revoting",
    shuffle_options: "shuffleOptions",
    allow_adding_options: "allowAddingOptions",
    hide_results_until_closed: "hideResultsUntilClosed",
    correct_options: "correctOptions",
    explanation: "explanation",
    description: "description",
    silent: "silent",
    protect_content: "protectContent",
    min_answers: "minAnswers",
    notify_votes: "notifyVotes",
  };
  const spec: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || key === "bot") {
      continue;
    }
    if (key === "close_after") {
      if (typeof value !== "string" && typeof value !== "number") {
        throw new PollSpecError("close_after must be a span such as 30m, 2h or 3d");
      }
      // A bare number is seconds.
      spec.closeAfterMs =
        typeof value === "number" ? value * 1000 : parsePollDuration(String(value));
      continue;
    }
    const name = map[key];
    if (name === undefined) {
      throw new PollSpecError(`unknown poll setting: ${key}`);
    }
    spec[name] = value;
  }
  return parsePollSpec(spec);
}

/** How a poll came to be closed. */
export type PollCloseReason = "timer" | "min-answers" | "session" | "telegram";

export interface PollOptionState {
  /** 0-based index, as votes refer to it. */
  index: number;
  text: string;
  /** Telegram's id for the option, stable when options are added. */
  persistentId?: string;
  /** Votes for the option (Telegram's count; may be 0 when unknown). */
  votes: number;
  /** Set on options voters added. */
  addedBy?: SenderRef;
  /** Messages replying to this option (Telegram's reply to a poll option), oldest first. */
  comments?: PollComment[];
}

/** A message replying to one option of a poll: a comment on it. */
export interface PollComment {
  /** Telegram's id of the comment message. */
  messageId: number;
  from: SenderRef;
  at: number;
  /** The text, cut to {@link POLL_COMMENT_CHARS} characters. */
  text: string;
  /** Set when the text was cut. */
  truncated?: true;
  /** Whether the author has access to the bot (only theirs reach the session as messages). */
  allowed: boolean;
}

/** Comments in poll results are cut to this many characters. */
export const POLL_COMMENT_CHARS = 300;

export interface PollVoter {
  voter: SenderRef;
  /** Whether the voter has access to the bot (owner or granted); others' votes are counted but marked. */
  allowed: boolean;
  /** Their current choice; empty when they retracted it. */
  optionIds: number[];
  at: number;
  /** Every vote and change, oldest first. */
  history: { optionIds: number[]; at: number }[];
}

export interface PollState {
  id: string;
  chatId: number;
  threadId?: number;
  messageId: number;
  question: string;
  type: "regular" | "quiz";
  anonymous: boolean;
  multipleAnswers: boolean;
  options: PollOptionState[];
  correctOptions?: number[];
  /** People who voted (Telegram's count). */
  totalVoters: number;
  createdAt: number;
  closesAt?: number;
  minAnswers?: number;
  notifyVotes: boolean;
  closedAt?: number;
  closedBy?: PollCloseReason;
  /** Who voted for what (non-anonymous polls only). */
  voters: PollVoter[];
  /** On a create that was to reply: why it went without the reply link. */
  replyFallback?: string;
}

/** A poll in a list: no voters. */
export type PollSummary = Omit<PollState, "voters">;
