/**
 * Sending the refusal of a hand-off to an unavailable role (`unavailable:` in
 * `delegation.triage.handoff`), as the owner decided what a failed send does:
 *
 * - the person blocked the bot (403): dropped, nothing more;
 * - their message is gone (the reply target is not found): sent again
 *   without the reply, mentioning them;
 * - Telegram's rate limit (429) or a network error: tried again with
 *   exponential backoff, waiting at least Telegram's `retry_after`.
 *
 * Anything else fails at once. Pure but for the `send` and `sleep` it is given.
 */

/** Why a send failed, as far as the refusal's policy cares. */
export type SendFailure =
  | { kind: "blocked" }
  | { kind: "reply-gone" }
  | { kind: "retry"; afterMs?: number }
  | { kind: "other" };

/** The first wait before trying again; each later one doubles. */
export const REFUSAL_FIRST_BACKOFF_MS = 1000;

const NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENOTFOUND",
  "ENETUNREACH",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** Classifies a send's error: grammY's (`error_code`, `description`, `parameters`) or a network one. */
export function classifySendFailure(error: unknown): SendFailure {
  const record = (error ?? {}) as {
    error_code?: unknown;
    description?: unknown;
    message?: unknown;
    name?: unknown;
    code?: unknown;
    parameters?: { retry_after?: unknown };
    error?: unknown;
    cause?: unknown;
  };
  const text = String(record.description ?? record.message ?? "");
  if (record.error_code === 403 && /blocked by the user/i.test(text)) {
    return { kind: "blocked" };
  }
  if (record.error_code === 400 && /(message to be replied|reply message) not found/i.test(text)) {
    return { kind: "reply-gone" };
  }
  if (record.error_code === 429) {
    const after = record.parameters?.retry_after;
    return typeof after === "number" && after > 0
      ? { kind: "retry", afterMs: after * 1000 }
      : { kind: "retry" };
  }
  if (record.error_code !== undefined) {
    return { kind: "other" };
  }
  // grammY wraps network failures in an HttpError (its `error` the cause).
  const cause = (record.error ?? record.cause) as { code?: unknown } | undefined;
  const code = typeof record.code === "string" ? record.code : cause?.code;
  if (
    record.name === "HttpError" ||
    (typeof code === "string" && NETWORK_CODES.has(code)) ||
    /fetch failed|network|socket hang up/i.test(text)
  ) {
    return { kind: "retry" };
  }
  return { kind: "other" };
}

/** What became of a refusal: sent, dropped (blocked), failed, or stopped (the switchboard closed). */
export type RefusalOutcome = "sent" | "blocked" | "failed" | "stopped";

export interface RefusalSend {
  /** Sends the refusal: as a reply to `replyTo`, or, without one, with `mention` before it. */
  send: (attempt: { replyTo?: number; mention: boolean }) => Promise<void>;
  /** The person's message it answers, if any. */
  replyTo?: number;
  /** Told once, before the first wait to try again. */
  onRetry?: (failure: SendFailure) => void;
  /** Logs each failure (never the text). */
  log: (line: string) => void;
  /** Stops trying again (the switchboard is closing). */
  stopped: () => boolean;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });

/**
 * Sends a refusal under the policy above. There is no bound on the attempts
 * (the owner's to set): it tries again until it is sent, fails otherwise, or
 * `stopped` says so.
 */
export async function sendRefusal(options: RefusalSend): Promise<RefusalOutcome> {
  const sleep = options.sleep ?? defaultSleep;
  let replyTo = options.replyTo;
  let mention = false;
  let backoff = REFUSAL_FIRST_BACKOFF_MS;
  let toldRetry = false;
  for (;;) {
    try {
      await options.send({ ...(replyTo !== undefined && { replyTo }), mention });
      return "sent";
    } catch (error) {
      const failure = classifySendFailure(error);
      options.log(
        `sending a hand-off refusal failed (${failure.kind}): ${(error as Error).message}`,
      );
      if (failure.kind === "blocked") {
        return "blocked";
      }
      if (failure.kind === "reply-gone" && replyTo !== undefined) {
        // Their message is gone: again, without the reply, naming them.
        replyTo = undefined;
        mention = true;
        continue;
      }
      if (failure.kind !== "retry") {
        return "failed";
      }
      if (options.stopped()) {
        return "stopped";
      }
      if (!toldRetry) {
        toldRetry = true;
        options.onRetry?.(failure);
      }
      await sleep(Math.max(backoff, failure.afterMs ?? 0));
      backoff *= 2;
      if (options.stopped()) {
        return "stopped";
      }
    }
  }
}
