/**
 * A budget per chat for the Bot API calls the switchboard makes to it, shared
 * by all its topics: a token bucket (`telegram.budget`, by default 20 calls a
 * minute with a burst of 5). Telegram's own guidance is about one message a
 * second in a chat and 20 a minute in a group; its real thresholds are not
 * published, and these defaults are not measured ones.
 *
 * Within the budget every call goes at once. Over it, by what the call is:
 *
 * - "typing…" and the other chat actions go first: they are dropped (they
 *   only go while more than half the burst is left, so they never take the
 *   room a message needs);
 * - drafts (`sendMessageDraft`) next: an intermediate draft is skipped, the
 *   next one shows the text so far, and the answer comes as a message anyway;
 * - edits wait in the chat's line, and a newer edit of a message whose edit
 *   still waits takes that one's place: only the latest text is sent, and
 *   every caller gets its answer;
 * - everything else (messages, media, polls, deletions, …) waits in the line
 *   and is never dropped: its caller's promise settles when it is sent.
 *
 * A dropped or skipped call answers as Telegram would have (`true`), so its
 * caller goes on. Reads (`get…`) and calls that name no chat are not counted.
 *
 * Telegram's own flood waits (flood-gate.ts) come first: a call into one fails
 * at once, before the budget; a call waiting in the line when a wait starts
 * goes out at once to fail the same way (no caller waits out an hours-long
 * hold); and the chat's bucket is emptied and, for a hold of its messages,
 * stays empty until the hold ends.
 *
 * Pure but for the clock and the timers it is given.
 */

import { DEFAULT_TELEGRAM_BUDGET } from "../shared/config.js";
import { chatOf } from "./flood-gate.js";

/** A bot's per-chat budget (`telegram.budget`). */
export interface ChatBudgetSettings {
  /** Calls a minute, sustained. */
  perMinute: number;
  /** The most calls that may go at once after a quiet spell. */
  burst: number;
}

/** 20 calls a minute, 5 at once: Telegram's guidance, not a measured threshold. */
export const DEFAULT_CHAT_BUDGET: ChatBudgetSettings = DEFAULT_TELEGRAM_BUDGET;

/** What a call is to the budget, in the order dropped first to never dropped. */
export type BudgetKind = "action" | "draft" | "edit" | "message";

/** What the budget did with a call it did not send at once. */
export type BudgetOutcome = "queued" | "coalesced" | "skipped";

/** How long a chat stays over its budget (its line not empty) before a warning. */
export const OVER_BUDGET_WARN_MS = 60_000;
/** How long a chat's line must stay empty for an over-budget spell to be over. */
export const OVER_BUDGET_QUIET_MS = 30_000;

/** The kind of a Bot API call, or undefined for one the budget doesn't count. */
export function budgetKind(method: string): BudgetKind | undefined {
  if (method === "getUpdates" || method.startsWith("get")) {
    return undefined;
  }
  if (method === "sendChatAction") {
    return "action";
  }
  if (method === "sendMessageDraft") {
    return "draft";
  }
  if (method.startsWith("editMessage")) {
    return "edit";
  }
  return "message";
}

export interface ChatBudgetEvents {
  /** A call not sent at once (metrics). */
  counted?(kind: BudgetKind, outcome: BudgetOutcome): void;
  /** A detail worth a debug line. */
  debug?(line: string, attributes: Record<string, string | number>): void;
  /** A chat stayed over its budget for {@link OVER_BUDGET_WARN_MS}: once per spell. */
  over?(chatId: string, forMs: number, waiting: number): void;
  /** A spell that was warned about ended. */
  recovered?(chatId: string, forMs: number): void;
}

export interface ChatBudgetDeps {
  now?: () => number;
  setTimer?: (ms: number, fn: () => void) => { cancel(): void };
  events?: ChatBudgetEvents;
  /** Whether Telegram's flood wait holds this call now (flood-gate.ts). */
  held?: (method: string, payload: unknown) => boolean;
}

/** One call waiting in a chat's line (several callers, for coalesced edits). */
interface Waiting {
  method: string;
  kind: BudgetKind;
  payload: unknown;
  send: (payload: unknown) => Promise<unknown>;
  /** For an edit: what makes two edits the same message's. */
  editKey: string | undefined;
  waiters: { resolve(value: unknown): void; reject(error: unknown): void }[];
}

interface ChatState {
  tokens: number;
  /** When `tokens` was last brought up to date. */
  at: number;
  /** No refill before this (a flood wait of the chat's messages). */
  pausedUntil: number;
  line: Waiting[];
  timer: { cancel(): void } | undefined;
  /** The current over-budget spell: since when, and whether warned. */
  overSince: number | undefined;
  warned: boolean;
  /** Ends the spell once the line stays empty for a while. */
  quietTimer: { cancel(): void } | undefined;
}

/** The chats kept beyond which idle ones are forgotten. */
const SWEEP_AT = 512;

export class ChatBudget {
  readonly #perMs: number;
  readonly #burst: number;
  /** Tokens an action needs left over: half the burst. */
  readonly #actionReserve: number;
  /** Tokens a draft needs left over. */
  readonly #draftReserve: number;
  readonly #now: () => number;
  readonly #setTimer: (ms: number, fn: () => void) => { cancel(): void };
  readonly #events: ChatBudgetEvents;
  readonly #held: (method: string, payload: unknown) => boolean;
  readonly #chats = new Map<string, ChatState>();

  constructor(settings: ChatBudgetSettings, deps: ChatBudgetDeps = {}) {
    this.#perMs = settings.perMinute / 60_000;
    this.#burst = Math.max(1, settings.burst);
    this.#actionReserve = Math.floor(this.#burst / 2);
    this.#draftReserve = this.#burst > 1 ? 1 : 0;
    this.#now = deps.now ?? Date.now;
    this.#setTimer =
      deps.setTimer ??
      ((ms, fn) => {
        const timer = setTimeout(fn, ms);
        timer.unref();
        return { cancel: () => clearTimeout(timer) };
      });
    this.#events = deps.events ?? {};
    this.#held = deps.held ?? (() => false);
  }

  /**
   * Sends a call through the chat's budget: at once, after a wait in the
   * chat's line, merged into a waiting edit of the same message, or not at all
   * (an action or a draft over the budget: `skipped()` is its answer).
   */
  run<R>(
    method: string,
    payload: unknown,
    send: (payload: unknown) => Promise<R>,
    skipped: () => R,
  ): Promise<R> {
    const kind = budgetKind(method);
    const chatId = chatOf(payload);
    if (kind === undefined || chatId === undefined) {
      return send(payload);
    }
    const chat = this.#chat(chatId);
    this.#refill(chat);
    const free = chat.line.length === 0;
    if (kind === "action" || kind === "draft") {
      const reserve = kind === "action" ? this.#actionReserve : this.#draftReserve;
      if (free && chat.tokens >= 1 + reserve) {
        chat.tokens -= 1;
        return send(payload);
      }
      this.#count(kind, "skipped", chatId);
      return Promise.resolve(skipped());
    }
    if (free && chat.tokens >= 1) {
      chat.tokens -= 1;
      return send(payload);
    }
    const editKey = kind === "edit" ? editKeyOf(method, payload) : undefined;
    const merged =
      editKey === undefined ? undefined : chat.line.find((entry) => entry.editKey === editKey);
    const promise = new Promise<R>((resolve, reject) => {
      const waiter = { resolve: resolve as (value: unknown) => void, reject };
      if (merged !== undefined) {
        // The latest text wins: the waiting edit sends this one's payload, for both callers.
        merged.payload = payload;
        merged.send = send;
        merged.waiters.push(waiter);
        return;
      }
      chat.line.push({ method, kind, payload, send, editKey, waiters: [waiter] });
    });
    this.#count(kind, merged === undefined ? "queued" : "coalesced", chatId);
    this.#overSpell(chatId, chat);
    this.#pump(chatId, chat);
    return promise;
  }

  /**
   * Telegram asked for a flood wait in a chat: its bucket is emptied, and for
   * a hold of its messages (`until`) refills only from then; what waits in its
   * line and is now held goes out at once, to fail as held.
   */
  pause(chatId: string, until?: number): void {
    const chat = this.#chat(chatId);
    const now = this.#now();
    chat.tokens = 0;
    chat.at = now;
    if (until !== undefined && until > chat.pausedUntil) {
      chat.pausedUntil = until;
    }
    chat.timer?.cancel();
    chat.timer = undefined;
    this.#pump(chatId, chat);
  }

  /** The calls waiting in a chat's line now. */
  waiting(chatId: number | string): number {
    return this.#chats.get(String(chatId))?.line.length ?? 0;
  }

  /** The calls waiting in all chats' lines now. */
  get waitingTotal(): number {
    let total = 0;
    for (const chat of this.#chats.values()) {
      total += chat.line.length;
    }
    return total;
  }

  #chat(chatId: string): ChatState {
    let chat = this.#chats.get(chatId);
    if (chat === undefined) {
      if (this.#chats.size >= SWEEP_AT) {
        this.#sweep();
      }
      chat = {
        tokens: this.#burst,
        at: this.#now(),
        pausedUntil: 0,
        line: [],
        timer: undefined,
        overSince: undefined,
        warned: false,
        quietTimer: undefined,
      };
      this.#chats.set(chatId, chat);
    }
    return chat;
  }

  /** Forgets the chats with nothing waiting whose bucket is full again. */
  #sweep(): void {
    for (const [chatId, chat] of this.#chats) {
      this.#refill(chat);
      if (
        chat.line.length === 0 &&
        chat.tokens >= this.#burst &&
        chat.overSince === undefined &&
        chat.pausedUntil <= this.#now()
      ) {
        this.#chats.delete(chatId);
      }
    }
  }

  #refill(chat: ChatState): void {
    const now = this.#now();
    const from = Math.max(chat.at, chat.pausedUntil);
    if (now > from) {
      chat.tokens = Math.min(this.#burst, chat.tokens + (now - from) * this.#perMs);
    }
    chat.at = Math.max(now, chat.at);
  }

  /** Sends what the chat's budget allows from the head of its line, and waits for the rest. */
  #pump(chatId: string, chat: ChatState): void {
    for (;;) {
      const head = chat.line[0];
      if (head === undefined) {
        this.#lineEmpty(chatId, chat);
        return;
      }
      if (this.#held(head.method, head.payload)) {
        // Held by Telegram's flood wait: out at once, to fail as held, without a token.
        this.#dispatch(chat);
        continue;
      }
      this.#refill(chat);
      if (chat.tokens >= 1) {
        chat.tokens -= 1;
        this.#dispatch(chat);
        continue;
      }
      if (chat.timer === undefined) {
        const now = this.#now();
        const start = Math.max(now, chat.pausedUntil);
        const wait = start - now + Math.ceil((1 - chat.tokens) / this.#perMs);
        chat.timer = this.#setTimer(Math.max(1, wait), () => {
          chat.timer = undefined;
          this.#pump(chatId, chat);
        });
      }
      this.#overSpell(chatId, chat);
      return;
    }
  }

  #dispatch(chat: ChatState): void {
    const entry = chat.line.shift();
    if (entry === undefined) {
      return;
    }
    let sent: Promise<unknown>;
    try {
      sent = entry.send(entry.payload);
    } catch (error) {
      sent = Promise.reject(error);
    }
    sent.then(
      (value) => {
        for (const waiter of entry.waiters) {
          waiter.resolve(value);
        }
      },
      (error: unknown) => {
        for (const waiter of entry.waiters) {
          waiter.reject(error);
        }
      },
    );
  }

  #count(kind: BudgetKind, outcome: BudgetOutcome, chatId: string): void {
    this.#events.counted?.(kind, outcome);
    this.#events.debug?.(`over budget in chat ${chatId}: ${kind} ${outcome}`, {
      chat: chatId,
      kind,
      outcome,
    });
  }

  /** The line is waiting: an over-budget spell starts or goes on, and is warned about once. */
  #overSpell(chatId: string, chat: ChatState): void {
    const now = this.#now();
    chat.quietTimer?.cancel();
    chat.quietTimer = undefined;
    if (chat.overSince === undefined) {
      chat.overSince = now;
      chat.warned = false;
    }
    if (!chat.warned && now - chat.overSince >= OVER_BUDGET_WARN_MS) {
      chat.warned = true;
      this.#events.over?.(chatId, now - chat.overSince, chat.line.length);
    }
  }

  /** The line is empty: the spell ends once it stays so for a while. */
  #lineEmpty(chatId: string, chat: ChatState): void {
    chat.timer?.cancel();
    chat.timer = undefined;
    if (chat.overSince === undefined || chat.quietTimer !== undefined) {
      return;
    }
    const lastBusy = this.#now();
    chat.quietTimer = this.#setTimer(OVER_BUDGET_QUIET_MS, () => {
      chat.quietTimer = undefined;
      const since = chat.overSince;
      if (since === undefined || chat.line.length > 0) {
        return;
      }
      if (chat.warned) {
        this.#events.recovered?.(chatId, lastBusy - since);
      }
      chat.overSince = undefined;
      chat.warned = false;
    });
  }
}

/** What makes two edits the same message's: the method, the chat and the message. */
function editKeyOf(method: string, payload: unknown): string | undefined {
  if (payload === null || typeof payload !== "object") {
    return undefined;
  }
  const { chat_id: chat, message_id: message } = payload as {
    chat_id?: unknown;
    message_id?: unknown;
  };
  if (typeof message !== "number") {
    return undefined;
  }
  return `${method}:${String(chat)}:${message}`;
}
