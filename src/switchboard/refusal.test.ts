import { describe, expect, it } from "vitest";
import {
  classifySendFailure,
  REFUSAL_FIRST_BACKOFF_MS,
  REFUSAL_RETRY_LIMIT_MS,
  REFUSAL_TEAPOT,
  REFUSAL_TEAPOT_FALLBACK,
  sendRefusal,
} from "./refusal.js";

/** A grammY-like API error. */
function apiError(code: number, description: string, retryAfter?: number): Error {
  return Object.assign(new Error(description), {
    error_code: code,
    description,
    ...(retryAfter !== undefined && { parameters: { retry_after: retryAfter } }),
  });
}

describe("classifySendFailure", () => {
  it("tells blocked, a gone reply target, rate limits and network errors apart", () => {
    expect(classifySendFailure(apiError(403, "Forbidden: bot was blocked by the user"))).toEqual({
      kind: "blocked",
    });
    expect(
      classifySendFailure(apiError(400, "Bad Request: message to be replied not found")),
    ).toEqual({ kind: "reply-gone" });
    expect(classifySendFailure(apiError(429, "Too Many Requests: retry after 7", 7))).toEqual({
      kind: "retry",
      afterMs: 7000,
    });
    expect(
      classifySendFailure(
        Object.assign(new Error("Network request failed"), { name: "HttpError" }),
      ),
    ).toEqual({ kind: "retry" });
    expect(classifySendFailure(Object.assign(new Error("read"), { code: "ECONNRESET" }))).toEqual({
      kind: "retry",
    });
    expect(classifySendFailure(apiError(502, "Bad Gateway"))).toEqual({ kind: "retry" });
    expect(classifySendFailure(apiError(418, "I'm a teapot"))).toEqual({ kind: "teapot" });
    expect(classifySendFailure(apiError(400, "Bad Request: chat not found"))).toEqual({
      kind: "other",
    });
    expect(classifySendFailure(apiError(403, "Forbidden: bot is not a member"))).toEqual({
      kind: "other",
    });
  });
});

describe("sendRefusal", () => {
  const run = (failures: unknown[], stopped = () => false) => {
    const attempts: { replyTo?: number; mention: boolean; instead?: string }[] = [];
    const waits: number[] = [];
    const retried: unknown[] = [];
    const outcome = sendRefusal({
      replyTo: 42,
      send: async (attempt) => {
        attempts.push(attempt);
        const failure = failures.shift();
        if (failure !== undefined) {
          throw failure;
        }
      },
      onRetry: (failure) => retried.push(failure),
      log: () => {},
      stopped,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    return { outcome, attempts, waits, retried };
  };

  it("sends as a reply", async () => {
    const { outcome, attempts } = run([]);
    expect(await outcome).toBe("sent");
    expect(attempts).toEqual([{ replyTo: 42, mention: false }]);
  });

  it("drops it when the person blocked the bot: no retry, no fallback", async () => {
    const { outcome, attempts, waits } = run([
      apiError(403, "Forbidden: bot was blocked by the user"),
    ]);
    expect(await outcome).toBe("blocked");
    expect(attempts).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it("sends again without the reply, naming the person, when their message is gone", async () => {
    const { outcome, attempts } = run([
      apiError(400, "Bad Request: message to be replied not found"),
    ]);
    expect(await outcome).toBe("sent");
    expect(attempts).toEqual([{ replyTo: 42, mention: false }, { mention: true }]);
  });

  it("tries again with exponential backoff, waiting at least retry_after", async () => {
    const network = Object.assign(new Error("fetch failed"), { name: "HttpError" });
    const { outcome, attempts, waits, retried } = run([
      network,
      network,
      apiError(429, "Too Many Requests: retry after 30", 30),
      network,
    ]);
    expect(await outcome).toBe("sent");
    expect(attempts).toHaveLength(5);
    expect(waits).toEqual([
      REFUSAL_FIRST_BACKOFF_MS,
      REFUSAL_FIRST_BACKOFF_MS * 2,
      30_000,
      REFUSAL_FIRST_BACKOFF_MS * 8,
    ]);
    // Told once, before the first wait.
    expect(retried).toHaveLength(1);
  });

  it("retries a server error like a rate limit", async () => {
    const { outcome, attempts } = run([apiError(500, "Internal Server Error")]);
    expect(await outcome).toBe("sent");
    expect(attempts).toHaveLength(2);
  });

  it("sends a teapot instead on a 418, and a teacup if that fails", async () => {
    const teapot = apiError(418, "I'm a teapot");
    const first = run([teapot]);
    expect(await first.outcome).toBe("sent");
    expect(first.attempts).toEqual([
      { replyTo: 42, mention: false },
      { replyTo: 42, mention: false, instead: REFUSAL_TEAPOT },
    ]);
    const second = run([teapot, apiError(400, "Bad Request"), apiError(400, "Bad Request")]);
    expect(await second.outcome).toBe("failed");
    expect(second.attempts.map((attempt) => attempt.instead)).toEqual([
      undefined,
      REFUSAL_TEAPOT,
      REFUSAL_TEAPOT_FALLBACK,
    ]);
    const third = run([teapot, teapot]);
    expect(await third.outcome).toBe("sent");
    expect(third.attempts.at(-1)?.instead).toBe(REFUSAL_TEAPOT_FALLBACK);
  });

  it("gives up when the retry time is over, the last wait ending at the limit", async () => {
    let clock = 0;
    const waits: number[] = [];
    let attempts = 0;
    const network = Object.assign(new Error("fetch failed"), { name: "HttpError" });
    const outcome = await sendRefusal({
      replyTo: 42,
      send: async () => {
        attempts += 1;
        throw network;
      },
      log: () => {},
      stopped: () => false,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    expect(outcome).toBe("failed");
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(REFUSAL_RETRY_LIMIT_MS);
    expect(attempts).toBe(waits.length + 1);
    // A retry_after beyond the limit gives up at once.
    clock = 0;
    const tooLate = await sendRefusal({
      send: async () => {
        throw apiError(429, "Too Many Requests", REFUSAL_RETRY_LIMIT_MS / 1000 + 1);
      },
      log: () => {},
      stopped: () => false,
      now: () => clock,
      sleep: async () => {},
    });
    expect(tooLate).toBe("failed");
  });

  it("fails at once on another error, and stops when the switchboard closes", async () => {
    expect(await run([apiError(400, "Bad Request: chat not found")]).outcome).toBe("failed");
    let closing = false;
    const network = Object.assign(new Error("fetch failed"), { name: "HttpError" });
    const stopping = run([network, network, network], () => closing);
    closing = true;
    expect(await stopping.outcome).toBe("stopped");
  });
});
