import { randomBytes } from "node:crypto";
import type { TgEntity } from "../shared/format.js";
import type {
  PermissionAction,
  PermissionCloseReason,
  PermissionOutcome,
  PermissionState,
} from "../shared/permission.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { CallbackPress, TelegramPort } from "./telegram.js";

/** The longest part of a call's input the owner is shown, collapsed under the question until tapped. */
export const PREVIEW_SHOWN = 400;
/** How long a decided request is remembered, so a late wait or press gets its outcome. */
export const DECIDED_KEPT_MS = 15 * 60 * 1000;

/** How a request ended, for logs and metrics. */
export type PermissionResolution =
  | "allowed"
  | "denied"
  | "timed-out"
  | `closed-${PermissionCloseReason}`;

export interface PermissionMetrics {
  asked(): void;
  resolved(outcome: PermissionResolution, seconds: number): void;
}

export interface PermissionRelayDeps {
  telegram: Pick<TelegramPort, "send" | "answerCallback" | "removeButtons" | "callApi">;
  ownerId: number;
  /** The bot's `permission-relay`: without it every ask is answered `off`. */
  enabled: boolean;
  /** The bot's `permission-relay-timeout`. */
  timeoutMs: number;
  log: (line: string) => void;
  /** Structured events (ids, tools, outcomes and timings; never a call's input). */
  events?: Logger;
  metrics?: PermissionMetrics;
  now?: () => number;
  /**
   * The chat that shows a session's requests waiting for the owner: a
   * sandbox's creator's DM (docs/design/sandboxes.md). Only shown there, and
   * updated with the outcome; the owner's press alone decides.
   */
  terminal?: (sessionId: string) => number | undefined;
  /**
   * The thread of the owner's DM a session's prompts go to: its own topic
   * (docs/design/multi-session.md). Undefined: the owner's active topic or General.
   */
  ownerThread?: (sessionId: string) => Promise<number | undefined>;
}

interface RelayRequest {
  id: number;
  /** Part of the button data, so a stale button from before a restart never matches a new request. */
  nonce: string;
  sessionId: string;
  /** A sandbox session's, from its runner: no app answers it, a timeout denies it. */
  sandbox: boolean;
  /** The first line of the verdict: who asked, for which tool. */
  toolLine: string;
  preview: string;
  messageId: number;
  /** The note in the session's terminal (a creator's DM), when there is one. */
  terminal?: { chatId: number; messageId: number };
  askedAt: number;
  state: PermissionState;
  decidedAt?: number;
  timer?: NodeJS.Timeout | undefined;
  waiters: Set<() => void>;
}

/** What the verdict says, as the first line of the message that replaces the question. */
const VERDICTS: Record<PermissionResolution, string> = {
  allowed: "✅ Allowed from Telegram",
  denied: "❌ Denied from Telegram",
  "timed-out": "⌛ Timed out; answer in the app",
  "closed-app": "Answered in the app",
  "closed-cancelled": "✖ Cancelled in the app",
  "closed-ended": "No longer waiting: the session detached or ended",
};

/** The verdicts that differ for a sandbox session's request, which has no app to answer it. */
const SANDBOX_VERDICTS: Partial<Record<PermissionResolution, string>> = {
  "timed-out": "⌛ Timed out; denied",
  "closed-cancelled": "✖ Cancelled: the session stopped waiting",
};

/** What a sandbox's terminal shows once a request is decided (the owner's message has more). */
const TERMINAL_VERDICTS: Record<PermissionResolution, string> = {
  allowed: "✅ Allowed by the owner",
  denied: "❌ Denied by the owner",
  "timed-out": "⌛ The owner did not answer in time",
  "closed-app": "No longer waiting: answered in the session",
  "closed-cancelled": "✖ Cancelled",
  "closed-ended": "No longer waiting: the session detached or ended",
};

/**
 * A bold head, an optional plain line, an optional collapsed quote (the
 * call's input, shown as data) and an optional tail, as Telegram's entities
 * mark them (UTF-16 offsets, which JavaScript string lengths are).
 */
function compose(lines: { head: string; line?: string; preview: string; tail?: string }): {
  text: string;
  entities: TgEntity[];
} {
  let text = lines.head;
  const entities: TgEntity[] = [{ type: "bold", offset: 0, length: lines.head.length }];
  if (lines.line !== undefined) {
    text += `\n${lines.line}`;
  }
  if (lines.preview !== "") {
    text += "\n";
    entities.push({
      type: "expandable_blockquote",
      offset: text.length,
      length: lines.preview.length,
    });
    text += lines.preview;
  }
  if (lines.tail !== undefined) {
    text += `\n${lines.tail}`;
  }
  return { text, entities };
}

function shorten(preview: string): string {
  const trimmed = preview.trim();
  return trimmed.length <= PREVIEW_SHOWN ? trimmed : `${trimmed.slice(0, PREVIEW_SHOWN - 1)}…`;
}

function minutes(ms: number): string {
  const value = Math.round(ms / 60000);
  return value >= 1 ? `${value} min` : `${Math.round(ms / 1000)} s`;
}

/**
 * Claude Code's permission prompts, put to the bot's owner in Telegram while
 * the prompt in the app stays open. The owner's press decides the request
 * (only the owner's counts); the plugin closes it when the app answered
 * first, the call was abandoned or it stopped waiting; the request times out
 * by itself; a session that detaches closes its requests. Each way, the
 * verdict replaces the question and the buttons go.
 *
 * Requests live in memory: one lasts at most the relay's timeout, and a
 * restarted switchboard can't be waited on by the hook's old connection anyway
 * (its next wait gets `unknown` and the prompt stays with the app). A press
 * on a request the switchboard no longer knows only takes the buttons off.
 */
export class PermissionRelay {
  readonly #deps: PermissionRelayDeps;
  readonly #now: () => number;
  readonly #events: Logger;
  readonly #requests = new Map<number, RelayRequest>();
  #nextId = 1;

  constructor(deps: PermissionRelayDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#events =
      deps.events ?? new Logger({ level: "info", sinks: [(record) => deps.log(record.body)] });
  }

  /** Requests waiting for an answer, for metrics. */
  get pending(): number {
    let count = 0;
    for (const request of this.#requests.values()) {
      if (request.state === "pending") {
        count++;
      }
    }
    return count;
  }

  stopAll(): void {
    for (const request of this.#requests.values()) {
      if (request.timer !== undefined) {
        clearTimeout(request.timer);
      }
      for (const wake of request.waiters) {
        wake();
      }
    }
    this.#requests.clear();
  }

  /** Handles a session's permission request (the attached session's; checked by the server). */
  async handle(
    sessionId: string,
    label: string,
    action: PermissionAction,
    options: { sandbox?: boolean } = {},
  ): Promise<PermissionOutcome> {
    switch (action.kind) {
      case "ask":
        return this.#ask(sessionId, label, action, options.sandbox === true);
      case "wait":
        return {
          kind: "state",
          requestId: action.requestId,
          state: await this.#wait(sessionId, action.requestId, action.waitMs),
        };
      case "close":
        return {
          kind: "state",
          requestId: action.requestId,
          state: await this.#close(sessionId, action.requestId, action.reason),
        };
    }
  }

  async #ask(
    sessionId: string,
    label: string,
    action: Extract<PermissionAction, { kind: "ask" }>,
    sandbox: boolean,
  ): Promise<PermissionOutcome> {
    // A sandbox's prompts always go to the owner: nobody else may answer them.
    if (!this.#deps.enabled && !sandbox) {
      return { kind: "off", reason: "permission-relay is off for this bot" };
    }
    if (this.#deps.ownerId <= 0) {
      return { kind: "off", reason: "the bot has no owner to ask" };
    }
    this.#forgetOld();
    const id = this.#nextId++;
    const nonce = randomBytes(6).toString("base64url");
    const who = action.agent === undefined ? label : `${label} (subagent ${action.agent})`;
    const toolLine = `${who}: ${action.tool}`;
    const preview = shorten(action.preview);
    const timeoutMs = this.#deps.timeoutMs;
    const question = compose({
      head: `🔐 ${toolLine}`,
      preview,
      tail: sandbox
        ? `Allow it? Only your answer counts. Waits ${minutes(timeoutMs)}, then it is denied.`
        : `Allow it? Answer here or in the app; the first answer counts. Waits ${minutes(timeoutMs)}.`,
    });
    let messageId: number | undefined;
    try {
      const threadId = await this.#deps.ownerThread?.(sessionId);
      // Audible: the owner is asked to act.
      [messageId] = await this.#deps.telegram.send(this.#deps.ownerId, question.text, {
        ...(threadId !== undefined && { threadId }),
        entities: question.entities,
        replyMarkup: {
          inline_keyboard: [
            [
              { text: "✅ Allow", callback_data: `p:${id}:${nonce}:y` },
              { text: "❌ Deny", callback_data: `p:${id}:${nonce}:n` },
            ],
          ],
        },
      });
    } catch (error) {
      this.#events.warn("permission.failed", "asking the owner about a permission prompt failed", {
        request_id: id,
        tool: action.tool,
        error: (error as Error).message,
      });
      throw new Error(`could not ask the owner: ${(error as Error).message}`);
    }
    if (messageId === undefined) {
      throw new Error("Telegram returned no message for the question");
    }
    const request: RelayRequest = {
      id,
      nonce,
      sessionId,
      sandbox,
      toolLine,
      preview,
      messageId,
      askedAt: this.#now(),
      state: "pending",
      waiters: new Set(),
    };
    const terminal = this.#deps.terminal?.(sessionId);
    if (terminal !== undefined) {
      try {
        const [noteId] = await this.#deps.telegram.send(
          terminal,
          `⏳ Waiting for the owner's approval: ${action.tool}`,
          { silent: true },
        );
        if (noteId !== undefined) {
          request.terminal = { chatId: terminal, messageId: noteId };
        }
      } catch (error) {
        this.#deps.log(
          `showing a permission prompt in its terminal failed: ${(error as Error).message}`,
        );
      }
    }
    request.timer = setTimeout(() => void this.#resolve(request, "timed-out"), timeoutMs);
    request.timer.unref();
    this.#requests.set(id, request);
    this.#events.info("permission.asked", "put a permission prompt to the owner", {
      request_id: id,
      tool: action.tool,
      ...(action.agent !== undefined && { agent: action.agent }),
      preview_chars: action.preview.length,
      timeout_ms: timeoutMs,
    });
    this.#deps.metrics?.asked();
    return { kind: "asked", requestId: id, timeoutMs };
  }

  #own(sessionId: string, requestId: number): RelayRequest | undefined {
    const request = this.#requests.get(requestId);
    return request?.sessionId === sessionId ? request : undefined;
  }

  async #wait(sessionId: string, requestId: number, waitMs: number): Promise<PermissionState> {
    const request = this.#own(sessionId, requestId);
    if (request === undefined) {
      return "unknown";
    }
    if (request.state !== "pending" || waitMs === 0) {
      return request.state;
    }
    await new Promise<void>((resolve) => {
      const wake = (): void => {
        clearTimeout(timer);
        request.waiters.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, waitMs);
      timer.unref();
      request.waiters.add(wake);
    });
    return request.state;
  }

  async #close(
    sessionId: string,
    requestId: number,
    reason: PermissionCloseReason,
  ): Promise<PermissionState> {
    const request = this.#own(sessionId, requestId);
    if (request === undefined) {
      return "unknown";
    }
    if (request.state === "pending") {
      await this.#resolve(request, `closed-${reason}`);
    }
    return request.state;
  }

  /** The attached session changed: requests of any other session are no longer waited on. */
  sessionChanged(attachedSessionId: string | undefined): void {
    this.sessionsChanged(attachedSessionId === undefined ? [] : [attachedSessionId]);
  }

  /** The attached sessions changed: requests of sessions no longer attached are not waited on. */
  sessionsChanged(attachedSessionIds: readonly string[]): void {
    const attached = new Set(attachedSessionIds);
    for (const request of this.#requests.values()) {
      if (request.state === "pending" && !attached.has(request.sessionId)) {
        void this.#resolve(request, "closed-ended");
      }
    }
  }

  /**
   * A press on a relay button (`p:<id>:<nonce>:y|n`); returns whether it was
   * one, so other presses go on to the other handlers. Only the owner's press
   * counts, and only on the message that asked.
   */
  async onPress(press: CallbackPress): Promise<boolean> {
    const match = /^p:(\d{1,15}):([A-Za-z0-9_-]{8}):([yn])$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const answer = async (text: string): Promise<void> => {
      try {
        await this.#deps.telegram.answerCallback(press.id, text);
      } catch (error) {
        this.#deps.log(`answering a permission press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== this.#deps.ownerId) {
      this.#events.info("permission.press_refused", "someone other than the owner pressed", {
        request_id: Number(match[1]),
        from_id: press.from.id,
      });
      await answer("Only the bot's owner can answer this.");
      return true;
    }
    const request = this.#requests.get(Number(match[1]));
    const onItsMessage =
      press.message === undefined ||
      (press.message.chat.id === this.#deps.ownerId &&
        press.message.message_id === request?.messageId);
    if (request === undefined || request.nonce !== match[2] || !onItsMessage) {
      await answer("This request is no longer pending.");
      if (press.message !== undefined && press.message.message_id !== 0) {
        try {
          await this.#deps.telegram.removeButtons(press.message.chat.id, press.message.message_id);
        } catch (error) {
          this.#deps.log(`removing stale permission buttons failed: ${(error as Error).message}`);
        }
      }
      return true;
    }
    if (request.state !== "pending") {
      this.#events.info("permission.press_late", "a press came after the request was decided", {
        request_id: request.id,
        state: request.state,
      });
      await answer("Already decided.");
      return true;
    }
    const allowed = match[3] === "y";
    await answer(allowed ? "Allowed." : "Denied.");
    await this.#resolve(request, allowed ? "allowed" : "denied");
    return true;
  }

  /** Decides a pending request once: wakes its waiters and replaces the question with the verdict. */
  async #resolve(request: RelayRequest, outcome: PermissionResolution): Promise<void> {
    if (request.state !== "pending") {
      return;
    }
    request.state =
      outcome === "allowed" || outcome === "denied" || outcome === "timed-out" ? outcome : "closed";
    request.decidedAt = this.#now();
    if (request.timer !== undefined) {
      clearTimeout(request.timer);
      request.timer = undefined;
    }
    for (const wake of [...request.waiters]) {
      wake();
    }
    const seconds = (request.decidedAt - request.askedAt) / 1000;
    this.#events.info("permission.resolved", "a relayed permission prompt was decided", {
      request_id: request.id,
      outcome,
      duration_ms: request.decidedAt - request.askedAt,
    });
    this.#deps.metrics?.resolved(outcome, seconds);
    if (request.terminal !== undefined) {
      try {
        await this.#deps.telegram.callApi("editMessageText", {
          chat_id: request.terminal.chatId,
          message_id: request.terminal.messageId,
          text: `${TERMINAL_VERDICTS[outcome]}: ${request.toolLine.slice(request.toolLine.lastIndexOf(": ") + 2)}`,
        });
      } catch (error) {
        this.#deps.log(
          `updating a permission prompt's terminal note failed: ${(error as Error).message}`,
        );
      }
    }
    // The tool line stays, so the owner knows which request it was.
    const verdict = compose({
      head: (request.sandbox ? SANDBOX_VERDICTS[outcome] : undefined) ?? VERDICTS[outcome],
      line: request.toolLine,
      preview: request.preview,
    });
    try {
      await this.#deps.telegram.callApi("editMessageText", {
        chat_id: this.#deps.ownerId,
        message_id: request.messageId,
        text: verdict.text,
        entities: verdict.entities,
        reply_markup: { inline_keyboard: [] },
      });
    } catch (error) {
      this.#events.warn(
        "permission.failed",
        "replacing a permission prompt with its verdict failed",
        {
          request_id: request.id,
          error: (error as Error).message,
        },
      );
      try {
        await this.#deps.telegram.removeButtons(this.#deps.ownerId, request.messageId);
      } catch {
        // Logged above; a press on what is left is refused as already decided.
      }
    }
  }

  /** Drops decided requests kept long enough for late waits and presses. */
  #forgetOld(): void {
    const before = this.#now() - DECIDED_KEPT_MS;
    for (const [id, request] of this.#requests) {
      if (request.state !== "pending" && (request.decidedAt ?? 0) < before) {
        this.#requests.delete(id);
      }
    }
  }
}
