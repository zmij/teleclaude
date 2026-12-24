import type { HealthCheck, HealthReport, HealthStatus, WebhookState } from "../shared/protocol.js";

/**
 * The switchboard's view of its own health: what it last heard from Telegram,
 * its recent API errors, and a classification of the whole (ok, degraded,
 * down) from a set of named checks. Pure apart from the clock it is given.
 */

/** grammY's long poll waits up to this long for updates. */
export const LONG_POLL_SECONDS = 30;
/** A heartbeat older than this means polling is stuck. */
export const HEARTBEAT_STALE_MS = (2 * LONG_POLL_SECONDS + 15) * 1000;
/** Telegram API errors are counted over this window. */
export const ERROR_WINDOW_MS = 5 * 60 * 1000;
/** This many errors in the window make the switchboard degraded. */
export const ERROR_THRESHOLD = 5;
/** Event-loop delay (p99) above this makes the switchboard degraded. */
export const EVENT_LOOP_DELAY_LIMIT_MS = 1000;

export interface ApiError {
  at: number;
  /** The Bot API method, or another place it happened. */
  where: string;
  /** Telegram's description or the error's message; never message content. */
  message: string;
}

export interface ActivitySnapshot {
  lastPollOkAt?: number;
  lastUpdateAt?: number;
  lastError?: ApiError;
  /** Errors within the error window, as of the snapshot. */
  recentErrors: number;
}

/** Records what the switchboard hears from Telegram: polls, updates and API errors. */
export class ApiActivity {
  readonly #now: () => number;
  #lastPollOkAt: number | undefined;
  #lastUpdateAt: number | undefined;
  #lastError: ApiError | undefined;
  #errorTimes: number[] = [];

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  pollOk(): void {
    this.#lastPollOkAt = this.#now();
  }

  update(): void {
    this.#lastUpdateAt = this.#now();
  }

  error(where: string, message: string): void {
    const at = this.#now();
    this.#lastError = { at, where, message: message.slice(0, 300) };
    this.#errorTimes.push(at);
    this.#prune(at);
  }

  snapshot(): ActivitySnapshot {
    const now = this.#now();
    this.#prune(now);
    return {
      ...(this.#lastPollOkAt !== undefined && { lastPollOkAt: this.#lastPollOkAt }),
      ...(this.#lastUpdateAt !== undefined && { lastUpdateAt: this.#lastUpdateAt }),
      ...(this.#lastError !== undefined && { lastError: this.#lastError }),
      recentErrors: this.#errorTimes.length,
    };
  }

  #prune(now: number): void {
    const from = now - ERROR_WINDOW_MS;
    while (this.#errorTimes.length > 0 && (this.#errorTimes[0] as number) < from) {
      this.#errorTimes.shift();
    }
  }
}

export interface HealthInput {
  now: number;
  startedAt: number;
  polling: boolean;
  activity: ActivitySnapshot;
  /**
   * By webhook (`telegram.updates: webhook`): the subscription as Telegram
   * reports it, or why it couldn't be read. There is no heartbeat then.
   */
  webhook?: WebhookState | { error: string };
  /** Whether the store answered a trivial query. */
  storeOk: boolean;
  /** The transcription state, as status reports it. */
  transcription?: string;
  /** Event-loop delay, p99, in milliseconds. */
  eventLoopDelayMs?: number;
}

const RANK: Record<HealthStatus, number> = { ok: 0, degraded: 1, down: 2 };

/** Classifies the switchboard's health; the worst check decides. */
export function evaluateHealth(input: HealthInput): HealthReport {
  const checks: HealthCheck[] = [];
  const add = (name: string, status: HealthStatus, detail: string) =>
    checks.push({ name, status, detail });

  if (input.webhook !== undefined) {
    add(
      "updates",
      input.polling ? "ok" : "down",
      input.polling
        ? "receiving Telegram updates by webhook"
        : "not subscribed to Telegram's updates (webhook)",
    );
    const webhook = input.webhook;
    if ("error" in webhook) {
      add("webhook", "degraded", `Telegram's webhook info could not be read: ${webhook.error}`);
    } else if (!webhook.subscribed) {
      add("webhook", "down", "Telegram delivers the bot's updates elsewhere, or nowhere");
    } else {
      const pending = `${webhook.pending} update(s) waiting at Telegram`;
      const failed =
        webhook.lastError !== undefined && input.now - webhook.lastError.at <= ERROR_WINDOW_MS;
      add(
        "webhook",
        failed ? "degraded" : "ok",
        failed && webhook.lastError !== undefined
          ? `a delivery failed ${ago(input.now - webhook.lastError.at)} ago: ${webhook.lastError.message}; ${pending}`
          : pending,
      );
    }
  } else {
    add(
      "polling",
      input.polling ? "ok" : "down",
      input.polling ? "receiving Telegram updates" : "not polling Telegram",
    );
  }

  if (input.polling && input.webhook === undefined) {
    const since = input.activity.lastPollOkAt ?? input.startedAt;
    const age = input.now - since;
    add(
      "heartbeat",
      age > HEARTBEAT_STALE_MS ? "degraded" : "ok",
      input.activity.lastPollOkAt === undefined
        ? `no successful poll yet (${ago(age)} since start)`
        : `last successful poll ${ago(age)} ago`,
    );
  }

  const errors = input.activity.recentErrors;
  const last = input.activity.lastError;
  add(
    "telegram-errors",
    errors >= ERROR_THRESHOLD ? "degraded" : "ok",
    errors === 0
      ? "no Telegram errors in the last 5 minutes"
      : `${errors} Telegram error(s) in the last 5 minutes` +
          (last !== undefined ? `; last: ${last.where}: ${last.message}` : ""),
  );

  add(
    "store",
    input.storeOk ? "ok" : "down",
    input.storeOk ? "the store answers" : "the store does not answer",
  );

  if (input.transcription !== undefined && input.transcription !== "not-configured") {
    const failed = input.transcription.startsWith("failed");
    add("transcription", failed ? "degraded" : "ok", input.transcription);
  }

  if (input.eventLoopDelayMs !== undefined) {
    const slow = input.eventLoopDelayMs > EVENT_LOOP_DELAY_LIMIT_MS;
    add(
      "event-loop",
      slow ? "degraded" : "ok",
      `event-loop delay ${Math.round(input.eventLoopDelayMs)} ms (p99)`,
    );
  }

  const status = checks.reduce<HealthStatus>(
    (worst, check) => (RANK[check.status] > RANK[worst] ? check.status : worst),
    "ok",
  );
  return { status, checks };
}

/** Exit code for `ctl health`: 0 ok, 1 degraded, 2 down. */
export function healthExitCode(status: HealthStatus): number {
  return RANK[status];
}

/** A short duration: 42s, 5m, 3h, 2d. */
export function ago(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) {
    return `${seconds}s`;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}
