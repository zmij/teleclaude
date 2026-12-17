import { randomInt } from "node:crypto";
import type { SharedUserRef, UsersRequestSpec } from "../shared/user-requests.js";

/**
 * The request-users keyboard (Telegram's `KeyboardButtonRequestUsers`) and
 * its answers (`users_shared`): the markup, reading an answer, and the open
 * requests, matched by `request_id`. Kept in memory: a switchboard restart
 * forgets open requests, and their answers are then told the request is no
 * longer open.
 */

/** Telegram's `KeyboardButton` with `request_users`. */
export interface RequestUsersButton {
  text: string;
  request_users: {
    request_id: number;
    user_is_bot?: boolean;
    user_is_premium?: boolean;
    max_quantity?: number;
    request_name?: boolean;
    request_username?: boolean;
  };
}

/** Telegram's `ReplyKeyboardMarkup`, with request-users buttons only. */
export interface ReplyKeyboardMarkup {
  keyboard: RequestUsersButton[][];
  one_time_keyboard: true;
  resize_keyboard: true;
  input_field_placeholder?: string;
}

/** Telegram's `ReplyKeyboardRemove`. */
export interface ReplyKeyboardRemove {
  remove_keyboard: true;
}

export const REMOVE_KEYBOARD: ReplyKeyboardRemove = { remove_keyboard: true };

/** A button's default label. */
export function defaultButtonText(spec: UsersRequestSpec): string {
  if (spec.bots === true) {
    return (spec.quantity ?? 1) > 1 ? "Pick bots" : "Pick a bot";
  }
  return (spec.quantity ?? 1) > 1 ? "Pick people" : "Pick a person";
}

/** One request-users button for a spec; names and usernames are asked for unless turned off. */
export function requestUsersButton(requestId: number, spec: UsersRequestSpec): RequestUsersButton {
  const quantity = spec.quantity ?? 1;
  return {
    text: spec.button ?? defaultButtonText(spec),
    request_users: {
      request_id: requestId,
      ...(spec.bots !== undefined && { user_is_bot: spec.bots }),
      ...(spec.premium !== undefined && { user_is_premium: spec.premium }),
      ...(quantity !== 1 && { max_quantity: quantity }),
      ...(spec.name !== false && { request_name: true }),
      ...(spec.username !== false && { request_username: true }),
    },
  };
}

/**
 * A reply keyboard of request-users buttons, one per row. One-time: it hides
 * once used; the answer's acknowledgement removes it.
 */
export function requestUsersKeyboard(
  buttons: RequestUsersButton[],
  placeholder?: string,
): ReplyKeyboardMarkup {
  return {
    keyboard: buttons.map((button) => [button]),
    one_time_keyboard: true,
    resize_keyboard: true,
    ...(placeholder !== undefined && { input_field_placeholder: placeholder.slice(0, 64) }),
  };
}

/** A `users_shared` service message, read and checked. */
export interface UsersShared {
  requestId: number;
  users: SharedUserRef[];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Reads Telegram's `UsersShared`; undefined when it is not one. */
export function parseUsersShared(raw: unknown): UsersShared | undefined {
  if (typeof raw !== "object" || raw === null) {
    return undefined;
  }
  const { request_id: requestId, users } = raw as { request_id?: unknown; users?: unknown };
  if (typeof requestId !== "number" || !Number.isInteger(requestId) || !Array.isArray(users)) {
    return undefined;
  }
  const shared: SharedUserRef[] = [];
  for (const user of users) {
    if (typeof user !== "object" || user === null) {
      continue;
    }
    const record = user as Record<string, unknown>;
    const id = record.user_id;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
      continue;
    }
    const firstName = text(record.first_name);
    const lastName = text(record.last_name);
    const username = text(record.username);
    shared.push({
      id,
      ...(firstName !== undefined && { firstName }),
      ...(lastName !== undefined && { lastName }),
      ...(username !== undefined && { username }),
    });
  }
  return { requestId, users: shared };
}

/** How long an open request waits for its answer. */
export const USERS_REQUEST_TTL_MS = 24 * 60 * 60 * 1000;
/** At most this many open requests are kept; the oldest go first. */
export const MAX_OPEN_USERS_REQUESTS = 256;

interface Open<T> {
  chatId: number;
  data: T;
  at: number;
  /** The requests sent on the same keyboard: one answer closes them all. */
  group: number[];
}

/**
 * Open requests by `request_id`: each knows its private chat and what it is
 * for. An answer takes its request (and the others on the same keyboard);
 * an answer from another chat, or after the request expired, finds nothing.
 */
export class UserRequests<T> {
  readonly #open = new Map<number, Open<T>>();
  readonly #ttlMs: number;
  readonly #now: () => number;
  readonly #nextId: () => number;

  constructor(options: { ttlMs?: number; now?: () => number; nextId?: () => number } = {}) {
    this.#ttlMs = options.ttlMs ?? USERS_REQUEST_TTL_MS;
    this.#now = options.now ?? Date.now;
    // Signed 32-bit, as Telegram takes it; positive, so it reads plainly.
    this.#nextId = options.nextId ?? (() => randomInt(1, 2 ** 31 - 1));
  }

  /** Opens requests sent together in one chat (one keyboard); their ids, in order. */
  open(chatId: number, data: T[]): number[] {
    this.#prune();
    const ids: number[] = [];
    for (let i = 0; i < data.length; i++) {
      let id = this.#nextId();
      while (this.#open.has(id) || ids.includes(id)) {
        id = this.#nextId();
      }
      ids.push(id);
    }
    const at = this.#now();
    ids.forEach((id, i) => {
      this.#open.set(id, { chatId, data: data[i] as T, at, group: ids });
    });
    while (this.#open.size > MAX_OPEN_USERS_REQUESTS) {
      const oldest = this.#open.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#open.delete(oldest);
    }
    return ids;
  }

  /** Takes an answered request: its data, closing the others on its keyboard. */
  take(chatId: number, requestId: number): T | undefined {
    this.#prune();
    const open = this.#open.get(requestId);
    if (open === undefined || open.chatId !== chatId) {
      return undefined;
    }
    for (const id of open.group) {
      this.#open.delete(id);
    }
    return open.data;
  }

  /** Forgets requests that failed to go out. */
  cancel(ids: number[]): void {
    for (const id of ids) {
      this.#open.delete(id);
    }
  }

  get size(): number {
    return this.#open.size;
  }

  #prune(): void {
    const cutoff = this.#now() - this.#ttlMs;
    for (const [id, open] of this.#open) {
      if (open.at >= cutoff) {
        break;
      }
      this.#open.delete(id);
    }
  }
}

/** The message a session's request-users keyboard comes with when it gives none. */
export function defaultRequestText(spec: UsersRequestSpec): string {
  const what =
    spec.bots === true
      ? (spec.quantity ?? 1) > 1
        ? "the bots"
        : "a bot"
      : (spec.quantity ?? 1) > 1
        ? "the people"
        : "a person";
  return `Please pick ${what} with the button below.`;
}
