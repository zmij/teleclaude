import { randomBytes } from "node:crypto";
import {
  type AnswerStatus,
  type AppRequestEvent,
  ASYNC_ANSWER_TTL_MS,
  MAX_PENDING,
  MAX_PENDING_PER_APP,
  type ModelRouteType,
} from "../shared/apps.js";

/**
 * Requests to apps' model routes (#156) waiting for their answer. The
 * switchboard hands each to the attached session as an `app-request` event;
 * whoever answers it (triage, a helper agent or the session) calls
 * `app_answer` with its id. A `sync` request's HTTP response waits for the
 * answer until its deadline (then 504); an `async` one is answered 202 at
 * once; the answer reaches the asker's open pages as an event (#157), and
 * the page can also collect it by its id, as long as it is kept.
 */

export interface AppAnswer {
  /** A model's statuses; the switchboard's own requests (openOwn) may also end in 500 or 503. */
  status: AnswerStatus | 500 | 503;
  body?: unknown;
}

interface Pending {
  id: string;
  app: string;
  userId: number;
  mode: "sync" | "async";
  /** Answers are refused after this; async answers are kept until then too. */
  deadline: number;
  answer?: AppAnswer;
  /** A sync request's waiting response. */
  resolve?: (answer: AppAnswer | undefined) => void;
  /** Opened by the switchboard for itself (openOwn): no session answers it, no route's limits count it. */
  own?: true;
  timer?: ReturnType<typeof setTimeout>;
}

export type OpenResult =
  | { ok: true; id: string; answer: Promise<AppAnswer | undefined> }
  | { ok: false; status: 429 | 503; code: string; message: string };

export interface AppRequestsDeps {
  /** Hands the event to the attached session; false when none is attached. */
  notify: (event: AppRequestEvent) => boolean;
  now: () => number;
  /** For the logs: who answered, how long it took (never the body). */
  answered?: (info: { app: string; by: ModelRouteType | "unknown"; ms: number }) => void;
  /** An async request was answered: the asker's open pages get it as an event (#157). */
  asyncAnswered?: (info: { id: string; app: string; userId: number; answer: AppAnswer }) => void;
}

const ANSWER_CODES: Record<number, string> = {
  400: "bad_request",
  403: "forbidden",
  404: "not_found",
  422: "unprocessable",
  503: "unavailable",
};

/**
 * A model's answer as the page gets it: 200 with its body as is; another
 * status with an error object (the model's own, if its body has one; else
 * one made from the status, the body kept under `body`).
 */
export function answerResponse(answer: AppAnswer): { status: number; body: unknown } {
  if (answer.status === 200) {
    return { status: 200, body: answer.body ?? null };
  }
  const own = answer.body as { error?: { code?: unknown; message?: unknown } } | undefined;
  const ownError =
    own !== null && typeof own === "object" && own.error !== null && typeof own.error === "object"
      ? own.error
      : undefined;
  const code = ANSWER_CODES[answer.status] ?? "server";
  return {
    status: answer.status,
    body: {
      error: {
        code: typeof ownError?.code === "string" ? ownError.code : code,
        message:
          typeof ownError?.message === "string"
            ? ownError.message
            : typeof answer.body === "string"
              ? answer.body
              : code,
      },
      ...(ownError === undefined && answer.body !== undefined && { body: answer.body }),
    },
  };
}

export class AppRequests {
  readonly #deps: AppRequestsDeps;
  readonly #pending = new Map<string, Pending & { opened: number }>();

  constructor(deps: AppRequestsDeps) {
    this.#deps = deps;
  }

  /** How many wait (or, async, keep their answer). */
  get size(): number {
    this.#prune();
    return this.#pending.size;
  }

  /**
   * Opens a request and hands it to the session. `timeoutMs` bounds a sync
   * request; an async one may be answered (and collected) for
   * ASYNC_ANSWER_TTL_MS. The promise settles with the answer, or undefined
   * when a sync request timed out (an async one's settles at once).
   */
  open(
    event: Omit<AppRequestEvent, "type" | "request" | "deadline">,
    timeoutMs: number,
  ): OpenResult {
    this.#prune();
    const routed = [...this.#pending.values()].filter((entry) => entry.own !== true);
    if (routed.length >= MAX_PENDING) {
      return {
        ok: false,
        status: 429,
        code: "rate_limited",
        message: "too many requests are waiting for an answer",
      };
    }
    let forApp = 0;
    for (const entry of routed) {
      if (entry.app === event.app.id && entry.answer === undefined) {
        forApp += 1;
      }
    }
    if (forApp >= MAX_PENDING_PER_APP) {
      return {
        ok: false,
        status: 429,
        code: "rate_limited",
        message: "too many of this app's requests are waiting for an answer",
      };
    }
    const now = this.#deps.now();
    const id = `r${randomBytes(12).toString("base64url")}`;
    const deadline = now + (event.mode === "async" ? ASYNC_ANSWER_TTL_MS : timeoutMs);
    const entry: Pending & { opened: number } = {
      id,
      app: event.app.id,
      userId: event.user.id,
      mode: event.mode,
      deadline,
      opened: now,
    };
    const answer = new Promise<AppAnswer | undefined>((resolve) => {
      if (event.mode === "sync") {
        entry.resolve = resolve;
        entry.timer = setTimeout(() => {
          this.#pending.delete(id);
          resolve(undefined);
        }, timeoutMs);
      } else {
        resolve(undefined);
      }
    });
    this.#pending.set(id, entry);
    const delivered = this.#deps.notify({ type: "app-request", request: id, deadline, ...event });
    if (!delivered) {
      this.#drop(id);
      return {
        ok: false,
        status: 503,
        code: "unavailable",
        message: "nobody is there to answer this route now",
      };
    }
    return { ok: true, id, answer };
  }

  /**
   * Opens a request the switchboard answers itself (an extension's model call,
   * docs/design/model-tools.md#the-app-method): async, handed to no session, and
   * waiting for its answer as long as that takes; once answered, the answer is
   * kept for collection for ASYNC_ANSWER_TTL_MS, as an async route's is.
   */
  openOwn(app: string, userId: number): string {
    const now = this.#deps.now();
    const id = `r${randomBytes(12).toString("base64url")}`;
    this.#pending.set(id, {
      id,
      app,
      userId,
      mode: "async",
      deadline: Number.POSITIVE_INFINITY,
      opened: now,
      own: true,
    });
    return id;
  }

  /** Records an answer; throws with why it can't be (unknown, too late, answered). */
  answer(id: string, answer: AppAnswer, by?: ModelRouteType): string {
    this.#prune();
    const entry = this.#pending.get(id);
    if (entry === undefined) {
      throw new Error(
        `request ${id} is not waiting for an answer: unknown, already timed out (the page got 504) or expired`,
      );
    }
    if (entry.answer !== undefined) {
      throw new Error(`request ${id} was already answered`);
    }
    entry.answer = answer;
    if (entry.own === true) {
      // Kept for collection from now on, as an async route's answer is.
      entry.deadline = this.#deps.now() + ASYNC_ANSWER_TTL_MS;
      this.#deps.asyncAnswered?.({ id, app: entry.app, userId: entry.userId, answer });
      return `answered request ${id} (${answer.status})`;
    }
    this.#deps.answered?.({
      app: entry.app,
      by: by ?? "unknown",
      ms: this.#deps.now() - entry.opened,
    });
    if (entry.mode === "sync") {
      if (entry.timer !== undefined) {
        clearTimeout(entry.timer);
      }
      this.#pending.delete(id);
      entry.resolve?.(answer);
      return `answered request ${id} (${answer.status})`;
    }
    this.#deps.asyncAnswered?.({ id, app: entry.app, userId: entry.userId, answer });
    return `answered request ${id} (${answer.status}); the asker's open page gets it`;
  }

  /**
   * An async request's state, for the person who made it: the answer,
   * "pending", or undefined (unknown, someone else's, or expired).
   */
  collect(id: string, app: string, userId: number): AppAnswer | "pending" | undefined {
    this.#prune();
    const entry = this.#pending.get(id);
    if (
      entry === undefined ||
      entry.mode !== "async" ||
      entry.app !== app ||
      entry.userId !== userId
    ) {
      return undefined;
    }
    return entry.answer ?? "pending";
  }

  /** Ends every wait (the switchboard stops): sync requests answer 504. */
  stop(): void {
    for (const id of [...this.#pending.keys()]) {
      this.#drop(id);
    }
  }

  #drop(id: string): void {
    const entry = this.#pending.get(id);
    if (entry === undefined) {
      return;
    }
    this.#pending.delete(id);
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
    }
    entry.resolve?.(undefined);
  }

  #prune(): void {
    const now = this.#deps.now();
    for (const [id, entry] of this.#pending) {
      if (entry.mode === "async" && entry.deadline <= now) {
        this.#pending.delete(id);
      }
    }
  }
}
