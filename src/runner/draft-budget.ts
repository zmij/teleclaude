/**
 * The chat's draft budget, shared fairly by a runner's sessions (docs/design/spawning.md#streaming).
 *
 * Telegram limits the edits and messages a bot sends to one chat, and every session of a runner
 * streams its answers as drafts into the owner's private chat (each in its own topic). The budget
 * gives out one draft update per {@link DRAFT_INTERVAL_MS} for the whole chat, round robin among
 * the sessions that have one waiting: with one session streaming, its drafts update as before
 * (about once a second); with several, each updates less often. Only drafts go through it:
 * finished messages are never held back or dropped.
 */

import { DRAFT_INTERVAL_MS, type Timer } from "./conversion.js";

/** What a session's conversation asks of the budget. */
export interface DraftSlots {
  /**
   * Asks for the next draft update: `go` runs once it is this session's turn. Asking again
   * while it waits keeps its place in the line (the latest `go` runs).
   */
  request(key: object, go: () => void): void;
  /** Gives up the place in the line, if it has one: the turn's drafts ended. */
  cancel(key: object): void;
}

/** The draft budget of one chat: a line of the sessions waiting for a draft update. */
export class DraftBudget implements DraftSlots {
  readonly #now: () => number;
  readonly #setTimer: (ms: number, run: () => void) => Timer;
  readonly #interval: number;
  /** The sessions waiting, in the order they asked (a Map keeps insertion order). */
  readonly #waiting = new Map<object, () => void>();
  /** When the latest update was given out. */
  #lastAt = Number.NEGATIVE_INFINITY;
  #timer: Timer | undefined;

  constructor(options: {
    now: () => number;
    setTimer: (ms: number, run: () => void) => Timer;
    intervalMs?: number;
  }) {
    this.#now = options.now;
    this.#setTimer = options.setTimer;
    this.#interval = options.intervalMs ?? DRAFT_INTERVAL_MS;
  }

  /** How many sessions wait for a draft update now. */
  get waiting(): number {
    return this.#waiting.size;
  }

  request(key: object, go: () => void): void {
    // A session already in line keeps its place.
    this.#waiting.set(key, go);
    this.#pump();
  }

  cancel(key: object): void {
    this.#waiting.delete(key);
    if (this.#waiting.size === 0) {
      this.#timer?.cancel();
      this.#timer = undefined;
    }
  }

  /** Gives the next update out when the chat's pace allows, else waits for it. */
  #pump(): void {
    if (this.#timer !== undefined) {
      return;
    }
    const next = this.#waiting.entries().next();
    if (next.done === true) {
      return;
    }
    const wait = Math.max(0, this.#lastAt + this.#interval - this.#now());
    if (wait > 0) {
      this.#timer = this.#setTimer(wait, () => {
        this.#timer = undefined;
        this.#pump();
      });
      return;
    }
    const [key, go] = next.value;
    // Out of the line: asking again puts it at the end, behind the others.
    this.#waiting.delete(key);
    this.#lastAt = this.#now();
    go();
    this.#pump();
  }
}
