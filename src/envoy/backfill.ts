/**
 * A backfill (docs/design/user-login.md#1-history-backfill-of-private-chats): the owner's private
 * chats' history read through the account and told to the bot's switchboard page by page, on the
 * owner's word only (an `envoy-history` event from the bot's `/envoy`).
 *
 * The cache comes first: what an earlier backfill fetched (for this bot or another) is told from
 * it, then only what lies outside the chat's fetched span is asked of Telegram, newer messages
 * first, then older ones down to `since` or the chat's start. The span grows as pages come, so a
 * run cut short goes on where it stopped. A flood wait is told and waited out (Telegram's own
 * number of seconds), then the same page is asked again. A page goes once the switchboard took
 * the one before (its answer), so a slow bot slows the fetch.
 *
 * A lazy run's chat whose peer the account's session doesn't have takes one lookup first, by the
 * person's message that started the run (`messages.getMessages` by its id, as a block and
 * report's), once per chat ever (for the account's login), its answer kept in the account's
 * database: the owner's amended ruling of 2027-01-01
 * (docs/design/user-login.md#the-backfill-as-built). A chat looked up before fails with what that
 * lookup answered, without a call. The owner's runs look nobody up.
 *
 * Never a message's text in a log line, a span or the audit log: ids and counts only.
 */

import type { HistoryMessage, HistoryStep } from "../shared/envoy.js";
import { DEFAULT_MAX_LINE_LENGTH } from "../shared/ndjson.js";
import type { HistoryCache, LookupRecord } from "./cache.js";
import {
  type HistoryPage,
  TelegramCallError,
  type TelegramClient,
  telegramCode,
  UNKNOWN_PEER,
  UnknownPeerError,
} from "./telegram.js";

/** How many messages a page asks Telegram for: its documented most ("between 1 and 100"). */
export const HISTORY_PAGE = 100;

/** A told page's most characters: half an IPC line's, so it always fits in one. */
const STEP_BUDGET = DEFAULT_MAX_LINE_LENGTH / 2;

/** What a backfill did with Telegram, for the audit log (ids and counts only). */
export interface BackfillAction {
  chatId: number;
  count: number;
  /** The oldest and newest message ids of the page. */
  range?: [number, number];
  /** `done`, `flood-waited`, or Telegram's error code. */
  outcome: string;
}

/** A lazy run's lookups of the chats whose peer the account's session doesn't have. */
export interface BackfillLookup {
  client: Pick<TelegramClient, "knowsUser" | "resolveByMessage">;
  /** The run's chats with the person's message that started each. */
  messages: ReadonlyMap<number, number>;
  /** Records a call of `messages.getMessages` in the audit log. */
  audit(call: { chatId: number; messageId: number; outcome: string }): Promise<void>;
  /** Told how each lookup went: `ok` (the peer is stored now), else `failed` and why. */
  lookedUp?(chatId: number, outcome: "ok" | "failed", reason?: string): void;
  /** Told of a chat not looked up again: an earlier lookup's record. */
  lookedUpBefore?(record: LookupRecord): void;
}

/** A lookup's recorded outcomes besides Telegram's error codes. */
export const LOOKUP_FOUND = "found";
export const LOOKUP_NOT_FOUND = "not-found";

export interface BackfillDeps {
  client: Pick<TelegramClient, "history">;
  cache: HistoryCache;
  /** Tells a step to the switchboard; rejects when it isn't taken (the run ends). */
  tell(step: HistoryStep): Promise<void>;
  /** Records a call of `messages.getHistory` in the audit log. */
  audit(action: BackfillAction): Promise<void>;
  /** Waits; rejects when the signal aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  /** Told of each flood wait (its seconds), for the span. */
  floodWait?(seconds: number): void;
  /** Told of each chat that couldn't be read, with its reason, for the log and the span. */
  chatFailed?(failure: ChatFailure): void;
  /** A lazy run's lookups; none: nobody is looked up. */
  lookup?: BackfillLookup;
  signal: AbortSignal;
  now(): number;
}

/** A chat a backfill couldn't read, and why. */
export interface ChatFailure {
  chatId: number;
  /**
   * Why, short: Telegram's error code (`PEER_ID_INVALID`), {@link UNKNOWN_PEER} for a chat whose
   * peer the account's session doesn't have, else the error's message. Never a message's text.
   */
  reason: string;
}

export interface BackfillOutcome {
  cached: number;
  fetched: number;
  failedChats: number;
  /** The chats that couldn't be read, in order. */
  failures: ChatFailure[];
}

/** How many failed chats a log line names; the rest are counted. */
const LISTED_FAILURES = 10;

/** The failed chats for a summary line, `: 123 UNKNOWN_PEER, 456 PEER_ID_INVALID`; none: empty. */
export function failedList(failures: readonly ChatFailure[]): string {
  if (failures.length === 0) {
    return "";
  }
  const named = failures.slice(0, LISTED_FAILURES).map((f) => `${f.chatId} ${f.reason}`);
  const more = failures.length - named.length;
  return `: ${named.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** A failed chat's short reason: Telegram's code, the envoy's own, else the error's message. */
export function failureReason(error: unknown): string {
  if (error instanceof UnknownPeerError) {
    return UNKNOWN_PEER;
  }
  return telegramCode(error) ?? (error as Error).message;
}

/** Telegram's error codes that end the whole run, not just a chat (the account's login is gone). */
export const FATAL =
  /^(AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|AUTH_KEY_INVALID|USER_DEACTIVATED(_BAN)?|FROZEN_.*)$/;

/** A flood wait's seconds, when Telegram's code is one. */
export function floodSeconds(code: string | undefined): number | undefined {
  const match = code === undefined ? null : /^(?:FLOOD_WAIT|FLOOD_PREMIUM_WAIT)_(\d+)$/.exec(code);
  return match === null ? undefined : Number(match[1]);
}

/** The messages in pieces that each fit in one IPC line. */
function pieces(messages: readonly HistoryMessage[]): HistoryMessage[][] {
  const out: HistoryMessage[][] = [];
  let piece: HistoryMessage[] = [];
  let size = 0;
  for (const message of messages) {
    const length = JSON.stringify(message).length;
    if (piece.length > 0 && size + length > STEP_BUDGET) {
      out.push(piece);
      piece = [];
      size = 0;
    }
    piece.push(message);
    size += length;
  }
  if (piece.length > 0) {
    out.push(piece);
  }
  return out;
}

class Cancelled extends Error {
  override name = "Cancelled";
}

/** A step the switchboard didn't take: the run ends. */
class Untold extends Error {
  override name = "Untold";
}

/** Runs a backfill of these chats; the steps are told as it goes, `done` or `failed` last. */
export async function runBackfill(
  deps: BackfillDeps,
  chats: readonly number[],
  since: number | undefined,
): Promise<BackfillOutcome> {
  const outcome: BackfillOutcome = { cached: 0, fetched: 0, failedChats: 0, failures: [] };
  const check = (): void => {
    if (deps.signal.aborted) {
      throw new Cancelled("the backfill was cancelled");
    }
  };
  const tell = async (step: HistoryStep): Promise<void> => {
    try {
      await deps.tell(step);
    } catch (error) {
      throw new Untold(`the bot didn't take a step (${(error as Error).message})`);
    }
  };
  const tellMessages = async (
    chatId: number,
    messages: readonly HistoryMessage[],
    cached: boolean,
  ): Promise<void> => {
    const shown = since === undefined ? messages : messages.filter((m) => m.at >= since);
    for (const piece of pieces(shown)) {
      check();
      await tell({ kind: "messages", chatId, messages: piece, cached });
    }
  };
  /** One page from Telegram, flood waits waited out. */
  const page = async (
    chatId: number,
    query: { beforeId?: number; afterId?: number },
  ): Promise<HistoryPage> => {
    for (;;) {
      check();
      try {
        const got = await deps.client.history(chatId, { ...query, limit: HISTORY_PAGE });
        const ids = got.messages.map((message) => message.messageId);
        await deps.audit({
          chatId,
          count: got.messages.length,
          ...(ids.length > 0 && { range: [Math.min(...ids), Math.max(...ids)] }),
          outcome: "done",
        });
        deps.cache.put(got.messages, deps.now());
        return got;
      } catch (error) {
        const code = telegramCode(error);
        const seconds = floodSeconds(code);
        if (seconds === undefined) {
          if (code !== undefined) {
            await deps.audit({ chatId, count: 0, outcome: code });
          }
          throw error;
        }
        await deps.audit({ chatId, count: 0, outcome: "flood-waited" });
        deps.floodWait?.(seconds);
        await tell({ kind: "flood-wait", seconds });
        await deps.sleep(seconds * 1000, deps.signal).catch(() => check());
      }
    }
  };
  /**
   * A lazy run's one lookup of a chat whose peer the session doesn't have, by the message that
   * started it; a flood wait waited out once. Only an answer is recorded (found, not found, or
   * Telegram's error code), in the account's database, and a chat with a record is never looked
   * up again: it fails with what was answered, without a call. A call that got no answer (a
   * flood wait still on after the wait, a run cancelled, a connection lost, an account-wide
   * code) records nothing, so the chat keeps its one lookup.
   */
  const lookUp = async (chatId: number): Promise<void> => {
    const lookup = deps.lookup;
    const messageId = lookup?.messages.get(chatId);
    if (lookup === undefined || messageId === undefined) {
      return;
    }
    if (await lookup.client.knowsUser(chatId)) {
      return;
    }
    const before = deps.cache.lookup(chatId);
    if (before !== undefined) {
      lookup.lookedUpBefore?.(before);
      if (before.outcome === LOOKUP_FOUND || before.outcome === LOOKUP_NOT_FOUND) {
        throw new UnknownPeerError(chatId);
      }
      throw new TelegramCallError(before.outcome);
    }
    const record = (outcome: string): void =>
      deps.cache.setLookup({ chatId, messageId, at: deps.now(), outcome });
    let waited = false;
    for (;;) {
      check();
      try {
        const found = await lookup.client.resolveByMessage(chatId, messageId);
        record(found ? LOOKUP_FOUND : LOOKUP_NOT_FOUND);
        await lookup.audit({ chatId, messageId, outcome: "done" });
        if (found) {
          lookup.lookedUp?.(chatId, "ok");
        } else {
          lookup.lookedUp?.(chatId, "failed", "not-this-chat");
        }
        return;
      } catch (error) {
        const code = telegramCode(error);
        const seconds = floodSeconds(code);
        if (seconds !== undefined && !waited) {
          waited = true;
          await lookup.audit({ chatId, messageId, outcome: "flood-waited" });
          deps.floodWait?.(seconds);
          await tell({ kind: "flood-wait", seconds });
          await deps.sleep(seconds * 1000, deps.signal).catch(() => check());
          continue;
        }
        if (code !== undefined && seconds === undefined && !FATAL.test(code)) {
          record(code);
        }
        await lookup.audit({ chatId, messageId, outcome: code ?? "failed" });
        lookup.lookedUp?.(chatId, "failed", failureReason(error));
        throw error;
      }
    }
  };
  const chat = async (chatId: number): Promise<{ cached: number; fetched: number }> => {
    await lookUp(chatId);
    let cached = 0;
    let fetched = 0;
    let span = deps.cache.span(chatId);
    if (span !== undefined) {
      // What the cache holds, from its oldest.
      let after = span.oldestId - 1;
      for (;;) {
        const messages = deps.cache.after(chatId, after, HISTORY_PAGE, {
          throughId: span.newestId,
          since,
        });
        if (messages.length === 0) {
          break;
        }
        await tellMessages(chatId, messages, true);
        cached += messages.length;
        after = messages.at(-1)?.messageId ?? after;
      }
      // Newer than the span: from the newest down to it.
      let newest = span.newestId;
      let beforeId: number | undefined;
      for (;;) {
        const got = await page(chatId, {
          afterId: span.newestId,
          ...(beforeId !== undefined && { beforeId }),
        });
        await tellMessages(chatId, got.messages, false);
        fetched += got.messages.length;
        for (const message of got.messages) {
          newest = Math.max(newest, message.messageId);
        }
        if (!got.more || got.oldestId === undefined) {
          break;
        }
        beforeId = got.oldestId;
      }
      span = { ...span, newestId: newest };
      deps.cache.setSpan(chatId, span);
    }
    // Older than the span (or all of it, the first time): down to `since` or the chat's start.
    for (;;) {
      if (
        span?.start === true ||
        (since !== undefined && span !== undefined && span.oldestAt < since)
      ) {
        break;
      }
      const got = await page(chatId, span === undefined ? {} : { beforeId: span.oldestId });
      await tellMessages(chatId, got.messages, false);
      fetched += got.messages.length;
      if (got.oldestId === undefined || got.oldestAt === undefined) {
        // Nothing more: the chat's start (or an empty chat).
        if (span !== undefined) {
          span = { ...span, start: true };
          deps.cache.setSpan(chatId, span);
        }
        break;
      }
      const newestId =
        span?.newestId ?? Math.max(got.oldestId, ...got.messages.map((m) => m.messageId));
      span = { newestId, oldestId: got.oldestId, oldestAt: got.oldestAt, start: !got.more };
      deps.cache.setSpan(chatId, span);
      if (!got.more) {
        break;
      }
    }
    return { cached, fetched };
  };
  try {
    for (const chatId of chats) {
      check();
      try {
        const done = await chat(chatId);
        outcome.cached += done.cached;
        outcome.fetched += done.fetched;
        await tell({ kind: "chat-done", chatId, ...done });
      } catch (error) {
        const code = telegramCode(error);
        if (
          error instanceof Cancelled ||
          error instanceof Untold ||
          (code !== undefined && FATAL.test(code))
        ) {
          throw error;
        }
        if (deps.signal.aborted) {
          throw new Cancelled("the backfill was cancelled");
        }
        outcome.failedChats += 1;
        const failure = { chatId, reason: failureReason(error) };
        outcome.failures.push(failure);
        deps.chatFailed?.(failure);
        await tell({
          kind: "chat-failed",
          chatId,
          error: code ?? (error as Error).message,
        });
      }
    }
    await tell({ kind: "done" });
    return outcome;
  } catch (error) {
    const code = telegramCode(error);
    await deps
      .tell({ kind: "failed", error: code ?? (error as Error).message })
      .catch(() => undefined);
    throw error;
  }
}
