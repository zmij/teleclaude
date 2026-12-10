/**
 * Draft streaming (#57): the session's working text, shown in the private
 * chat it is answering as a Telegram draft (`sendMessageDraft`) until its reply
 * replaces it. Pure state and decisions; the plugin does the I/O.
 *
 * Telegram keeps a draft for about 30 s unless it is refreshed, shows it in
 * private chats only, and drops it once the bot sends a message there.
 */

/** At most one draft update this often (ms). */
export const DRAFT_INTERVAL_MS = 1500;
/** An update waits for at least this much new text, unless a line ended or it is old. */
export const DRAFT_MIN_GROWTH = 24;
/** An unchanged draft is sent again after this long (ms), before Telegram drops it (~30 s). */
export const DRAFT_REFRESH_MS = 20_000;
/** Telegram's limit for a draft's text, in characters. */
export const DRAFT_MAX_TEXT = 4096;

/** Where a turn's draft goes: the private chat of the Telegram message it answers. */
export interface DraftTarget {
  bot: string;
  chatId: number;
  threadId?: number;
}

/** One turn's draft. */
export interface DraftState {
  turnId: string;
  target: DraftTarget;
  draftId: number;
  /** All the working text so far. */
  text: string;
  /** The text of the last update sent, and when (ms; 0 = never). */
  sentText: string;
  sentAt: number;
  /** An update is on its way. */
  inFlight: boolean;
  /** No more updates this turn: the session answered, or the bot refused. */
  stopped: boolean;
}

export function newDraft(turnId: string, target: DraftTarget): DraftState {
  return {
    turnId,
    target,
    draftId: draftIdFor(turnId),
    text: "",
    sentText: "",
    sentAt: 0,
    inFlight: false,
    stopped: false,
  };
}

/** A positive 32-bit draft id from the turn's id (FNV-1a), so a turn's updates animate. */
export function draftIdFor(turnId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < turnId.length; i++) {
    hash ^= turnId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % 0x7fffffff) + 1;
}

/** Adds a piece of the model's text. */
export function appendText(state: DraftState, piece: string): void {
  state.text += piece;
}

/** A new step of the turn (after a tool call): its text starts a new paragraph. */
export function startStep(state: DraftState): void {
  if (state.text.trim() !== "" && !state.text.endsWith("\n\n")) {
    state.text = `${state.text.replace(/\n*$/, "")}\n\n`;
  }
}

/** Whether an update should go now. `final` is the end of a step: send what is left. */
export function draftDue(state: DraftState, now: number, final = false): boolean {
  if (state.stopped || state.inFlight || state.text.trim() === "") {
    return false;
  }
  const age = now - state.sentAt;
  if (state.text === state.sentText) {
    return state.sentAt > 0 && age >= DRAFT_REFRESH_MS;
  }
  if (age < DRAFT_INTERVAL_MS) {
    return false;
  }
  if (final || state.sentAt === 0 || age >= DRAFT_REFRESH_MS) {
    return true;
  }
  const added = state.text.slice(state.sentText.length);
  return (
    !state.text.startsWith(state.sentText) ||
    added.length >= DRAFT_MIN_GROWTH ||
    added.includes("\n")
  );
}

/** The text to show: all of it, or its tail when it is longer than Telegram takes. */
export function draftText(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= DRAFT_MAX_TEXT
    ? trimmed
    : `…${trimmed.slice(trimmed.length - (DRAFT_MAX_TEXT - 1))}`;
}

/**
 * Whether a turn's prompt is the Telegram message the plugin submitted: the
 * same text, or the queued prompt the engine made of it and others.
 */
export function promptMatches(turnText: string, submitted: string): boolean {
  if (submitted === "") {
    return false;
  }
  return turnText === submitted || turnText.includes(submitted.slice(0, 200));
}
