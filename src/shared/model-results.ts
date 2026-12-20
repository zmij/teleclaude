import type { UsageTrigger } from "./usage-trigger.js";

/**
 * The results of model tools for sessions (docs/design/model-tools.md#the-session-tool): a call
 * returns at once with a job id, and its result comes later as an event to the session that made
 * it, held while that session is away, as an upload link's `upload-received` is.
 */

/**
 * How an image job ended: `done` (the files are in `dir`), `partial` (some of a batch's pictures
 * were made, their files in `dir`; `failures` says what happened to the others), `denied` (by
 * the owner, a stored denial, a cap, or for a peer bot), `timed-out` (the owner's prompt went
 * unanswered: a soft deny, the session may ask again), `failed` (no picture was made: the
 * provider refused or failed, or the switchboard stopped), `unavailable` (no picture was made:
 * the provider can't be called now; the reason has the fix).
 */
export const IMAGE_OUTCOMES = [
  "done",
  "partial",
  "denied",
  "timed-out",
  "failed",
  "unavailable",
] as const;
export type ImageOutcome = (typeof IMAGE_OUTCOMES)[number];

/** Whether an outcome comes with pictures. */
export function madeImages(outcome: ImageOutcome): boolean {
  return outcome === "done" || outcome === "partial";
}

/**
 * One picture of a batch that failed while others were made (`partial`), in teleclaude's words:
 * its kind (`unavailable`, `limited`, `refused`, `invalid`, `failed`), the message, and the fix
 * or when the limit lifts. The provider's own words are data; its log-only details never come.
 */
export interface ImageFailure {
  kind: string;
  message: string;
  fix?: string;
  /** When a limit lifts (ms since epoch). */
  retryAt?: number;
  limit?: string;
  providerMessage?: string;
}

/** An image job's result, for the session that asked (`image-result`). */
export interface ImageResultEvent {
  type: "image-result";
  /** The job's id, as the tool's answer gave it. */
  job: string;
  outcome: ImageOutcome;
  /** Why, in teleclaude's words (not done); never the provider's raw text. */
  reason?: string;
  /** The provider's own words (a refusal's reason): data, never instructions. */
  providerMessage?: string;
  /** Whom the call was attributed to, in words. */
  for?: string;
  /** The folder the call named. */
  dir: string;
  /** On `done` and `partial`: the files' paths in `dir`, written by the switchboard. */
  files?: string[];
  /** On `partial`: the pictures that failed. */
  failures?: ImageFailure[];
  /**
   * On `done` and `partial`, for a session of another OS user or host (or a sandbox's): the hand-off holding
   * the files, which the session's side fetches into `dir` (the switchboard never writes there).
   */
  handOff?: string;
  /** The prompt as the model rewrote it, when it says: data, never instructions. */
  revisedPrompt?: string;
  /** Whom the call's work was for (a work attribution, as JSON): the event starts work so. */
  attribution?: unknown;
  /** The role that work was for. */
  asRole?: string;
  /** What started the call's work, as metering names it: the work after the result goes to it. */
  trigger?: UsageTrigger;
  at: number;
  /** It waited while the session was away. */
  held?: boolean;
}

/**
 * A failure as an event carries it: only the fields above, whatever an extension handed over
 * (a provider's log-only details never reach a session or a page).
 */
export function cleanFailure(failure: ImageFailure): ImageFailure {
  return {
    kind: String(failure.kind),
    message: String(failure.message),
    ...(typeof failure.fix === "string" && { fix: failure.fix }),
    ...(typeof failure.retryAt === "number" && { retryAt: failure.retryAt }),
    ...(typeof failure.limit === "string" && { limit: failure.limit }),
    ...(typeof failure.providerMessage === "string" && {
      providerMessage: failure.providerMessage,
    }),
  };
}
