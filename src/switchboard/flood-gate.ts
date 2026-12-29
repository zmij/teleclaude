/**
 * Telegram's flood control, kept to: when the Bot API answers 429 with a
 * `retry_after`, nothing more of that kind goes to that chat until then. The
 * calls made meanwhile fail here, at once, with the same 429 and the time
 * still left, and never reach Telegram: calls made into a running flood wait
 * only prolong the trouble (a bot that keeps calling through short waits gets
 * long ones, hours long).
 *
 * What a wait covers is what Telegram was seen to hold apart: chat actions
 * (`sendChatAction`) and drafts (`sendMessageDraft`) went on while a chat's
 * messages and edits were held for hours, so each is held apart, per chat. A
 * call that names no chat is held by its method alone. `getUpdates` is never
 * held: polling is how the switchboard hears anything at all.
 *
 * Pure but for the clock it is given.
 */

import { clockText } from "../shared/clock.js";

/** One flood wait Telegram asked for. */
export interface FloodHold {
  /** What it holds: `<family>:<chat>`, or `method:<name>` for a call that names no chat. */
  key: string;
  /** The method Telegram refused. */
  method: string;
  /** The chat it was for, as the call named it, if any. */
  chatId?: string;
  /** The `retry_after` Telegram gave, in seconds. */
  retryAfterS: number;
  /** When it lifts, ms since epoch. */
  until: number;
}

/** Which of a chat's calls a flood wait holds together. */
export type FloodFamily = "action" | "draft" | "message";

export function floodFamily(method: string): FloodFamily {
  if (method === "sendChatAction") {
    return "action";
  }
  if (method === "sendMessageDraft") {
    return "draft";
  }
  return "message";
}

/** The chat a call names (`chat_id`), as text; undefined when it names none. */
export function chatOf(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== "object") {
    return undefined;
  }
  const chat = (payload as { chat_id?: unknown }).chat_id;
  return typeof chat === "number" || (typeof chat === "string" && chat !== "")
    ? String(chat)
    : undefined;
}

/** What a call is held by; undefined for the calls never held (`getUpdates`). */
export function floodKey(method: string, payload: unknown): string | undefined {
  if (method === "getUpdates") {
    return undefined;
  }
  const chat = chatOf(payload);
  return chat === undefined ? `method:${method}` : `${floodFamily(method)}:${chat}`;
}

export class FloodGate {
  readonly #now: () => number;
  readonly #holds = new Map<string, FloodHold>();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** What still holds a call, if anything: the hold, and the seconds left (at least 1). */
  check(method: string, payload: unknown): { hold: FloodHold; leftS: number } | undefined {
    const key = floodKey(method, payload);
    if (key === undefined) {
      return undefined;
    }
    const hold = this.#holds.get(key);
    if (hold === undefined) {
      return undefined;
    }
    const left = hold.until - this.#now();
    if (left <= 0) {
      this.#holds.delete(key);
      return undefined;
    }
    return { hold, leftS: Math.max(1, Math.ceil(left / 1000)) };
  }

  /**
   * Notes Telegram's 429 for a call; returns the hold, or undefined for a call
   * never held or a `retry_after` that isn't a positive number. A later wait
   * that ends sooner than the one held doesn't shorten it.
   */
  refused(method: string, payload: unknown, retryAfter: unknown): FloodHold | undefined {
    const key = floodKey(method, payload);
    if (key === undefined || typeof retryAfter !== "number" || !(retryAfter > 0)) {
      return undefined;
    }
    const until = this.#now() + retryAfter * 1000;
    const held = this.#holds.get(key);
    if (held !== undefined && held.until >= until) {
      return held;
    }
    const chatId = chatOf(payload);
    const hold: FloodHold = {
      key,
      method,
      ...(chatId !== undefined && { chatId }),
      retryAfterS: retryAfter,
      until,
    };
    this.#holds.set(key, hold);
    return hold;
  }

  /** The holds in force now. */
  active(): FloodHold[] {
    const now = this.#now();
    return [...this.#holds.values()].filter((hold) => hold.until > now);
  }
}

/**
 * When a long flood wait is worth telling the owner about through another
 * channel: once per hold, and again only when Telegram lengthens it by more
 * than the threshold. `threshold` is the bot's alert cooldown (`alerts.cooldown`):
 * a shorter wait ends before the bot could send its next alert anyway, a
 * longer one leaves the owner without one for longer than they chose.
 */
export class FloodNotices {
  readonly #thresholdMs: number;
  readonly #now: () => number;
  /** Per hold key, the end of the wait last told. */
  readonly #told = new Map<string, number>();

  constructor(thresholdMs: number, now: () => number = Date.now) {
    this.#thresholdMs = thresholdMs;
    this.#now = now;
  }

  /** Whether this hold is to be told now (and notes it as told). */
  shouldTell(hold: FloodHold): boolean {
    if (hold.until - this.#now() <= this.#thresholdMs) {
      return false;
    }
    const told = this.#told.get(hold.key);
    if (told !== undefined && told > this.#now() && hold.until - told <= this.#thresholdMs) {
      return false;
    }
    this.#told.set(hold.key, hold.until);
    return true;
  }
}

/**
 * The owner's notice, sent by another bot (`alerts.via`), that Telegram's
 * flood control mutes `bot` until `until`.
 */
export function botMutedText(bot: string, until: number, detail: string, now: number): string {
  return `⚠️ @${bot} is muted by Telegram's flood control until ${clockText(until, now)} (${detail}). It holds its messages until then; this note comes through this bot instead.`;
}
