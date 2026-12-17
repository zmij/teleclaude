import { randomBytes } from "node:crypto";
import type { CallbackPress, TelegramPort } from "./telegram.js";

/**
 * Requests that need the owner (docs/design/sandboxes.md): a sandbox session
 * asks for something its profile lacks (another repository, a chat, more
 * apps, a settings change). The owner alone decides, in their DM, with Allow
 * and Deny; the creator's DM (the sandbox's terminal) shows the request
 * waiting for the owner's approval and is updated with the outcome. Nothing a
 * creator writes or presses decides it: only the owner's press on the
 * owner's message counts.
 *
 * Requests live in memory: a switchboard restart forgets them, and a press on
 * one it no longer knows only takes the buttons off.
 */

/** How long a decided request is remembered, so a late press is told it was decided. */
export const DECIDED_KEPT_MS = 60 * 60 * 1000;
/** The most requests waiting at once; the oldest undecided is dropped past it. */
export const MAX_PENDING = 200;

export interface OwnerAsk {
  sessionId: string;
  /** The session's name. */
  label: string;
  profile: string;
  creator?: { id: number; name: string };
  text: string;
  /** Called once, with the owner's decision. */
  answer: (allowed: boolean) => void;
}

export interface OwnerRequestsDeps {
  telegram: Pick<TelegramPort, "send" | "answerCallback" | "removeButtons" | "callApi">;
  ownerId: number;
  log: (line: string) => void;
  now?: () => number;
  /**
   * The thread of the owner's DM a session's requests go to: its own topic
   * (docs/design/multi-session.md). Undefined: the owner's active topic or General.
   */
  ownerThread?: (sessionId: string) => Promise<number | undefined>;
}

interface Pending {
  id: number;
  nonce: string;
  ask: OwnerAsk;
  /** The owner's message, with the buttons. */
  messageId: number;
  /** The note in the creator's terminal, when it could be sent. */
  terminal?: { chatId: number; messageId: number };
  decided?: { allowed: boolean; at: number };
}

const OWNER_TEXT_MAX = 3500;

function shorten(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= OWNER_TEXT_MAX ? trimmed : `${trimmed.slice(0, OWNER_TEXT_MAX - 1)}…`;
}

export class OwnerRequests {
  readonly #deps: OwnerRequestsDeps;
  readonly #now: () => number;
  readonly #requests = new Map<number, Pending>();
  #nextId = 1;

  constructor(deps: OwnerRequestsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** Requests waiting for the owner. */
  get pending(): number {
    return [...this.#requests.values()].filter((request) => request.decided === undefined).length;
  }

  /** Puts a sandbox's request to the owner; resolves with its id once the owner was asked. */
  async ask(ask: OwnerAsk): Promise<number> {
    if (this.#deps.ownerId <= 0) {
      throw new Error("the bot has no owner to ask");
    }
    this.#forgetOld();
    const id = this.#nextId++;
    const nonce = randomBytes(6).toString("base64url");
    const who =
      ask.creator === undefined
        ? `sandbox ${ask.profile} (${ask.label})`
        : `${ask.creator.name}'s sandbox (${ask.profile}, ${ask.label})`;
    // The sandbox's words, shown as its words: the owner decides on them.
    const text = `🙋 ${who} asks:\n\n${shorten(ask.text)}\n\nAllow it?`;
    const threadId = await this.#deps.ownerThread?.(ask.sessionId);
    const [messageId] = await this.#deps.telegram.send(this.#deps.ownerId, text, {
      ...(threadId !== undefined && { threadId }),
      replyMarkup: {
        inline_keyboard: [
          [
            { text: "✅ Allow", callback_data: `o:${id}:${nonce}:y` },
            { text: "❌ Deny", callback_data: `o:${id}:${nonce}:n` },
          ],
        ],
      },
    });
    if (messageId === undefined) {
      throw new Error("Telegram returned no message for the request");
    }
    const pending: Pending = { id, nonce, ask, messageId };
    this.#requests.set(id, pending);
    if (ask.creator !== undefined) {
      try {
        const [noteId] = await this.#deps.telegram.send(
          ask.creator.id,
          `⏳ Waiting for the owner's approval:\n${shorten(ask.text)}`,
          { silent: true },
        );
        if (noteId !== undefined) {
          pending.terminal = { chatId: ask.creator.id, messageId: noteId };
        }
      } catch (error) {
        this.#deps.log(
          `showing an owner request in the creator's DM failed: ${(error as Error).message}`,
        );
      }
    }
    this.#deps.log(`owner request ${id} from session ${ask.sessionId} (${ask.profile}) asked`);
    return id;
  }

  /**
   * A press on a request's button (`o:<id>:<nonce>:y|n`); returns whether it
   * was one. Only the owner's press on the owner's message counts.
   */
  async onPress(press: CallbackPress): Promise<boolean> {
    const match = /^o:(\d{1,15}):([A-Za-z0-9_-]{8}):([yn])$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const answer = async (text: string): Promise<void> => {
      try {
        await this.#deps.telegram.answerCallback(press.id, text);
      } catch (error) {
        this.#deps.log(`answering an owner request press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== this.#deps.ownerId) {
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
          this.#deps.log(`removing stale request buttons failed: ${(error as Error).message}`);
        }
      }
      return true;
    }
    if (request.decided !== undefined) {
      await answer("Already decided.");
      return true;
    }
    const allowed = match[3] === "y";
    request.decided = { allowed, at: this.#now() };
    await answer(allowed ? "Allowed." : "Denied.");
    this.#deps.log(
      `owner request ${request.id} from session ${request.ask.sessionId} ${allowed ? "allowed" : "denied"}`,
    );
    request.ask.answer(allowed);
    const verdict = allowed ? "✅ Allowed by the owner" : "❌ Denied by the owner";
    await this.#edit(
      this.#deps.ownerId,
      request.messageId,
      `${verdict}: ${request.ask.creator?.name ?? request.ask.profile}'s request\n\n${shorten(request.ask.text)}`,
    );
    if (request.terminal !== undefined) {
      await this.#edit(
        request.terminal.chatId,
        request.terminal.messageId,
        `${verdict}:\n${shorten(request.ask.text)}`,
      );
    }
    return true;
  }

  async #edit(chatId: number, messageId: number, text: string): Promise<void> {
    try {
      await this.#deps.telegram.callApi("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        reply_markup: { inline_keyboard: [] },
      });
    } catch (error) {
      this.#deps.log(`updating an owner request's message failed: ${(error as Error).message}`);
    }
  }

  #forgetOld(): void {
    const before = this.#now() - DECIDED_KEPT_MS;
    for (const [id, request] of this.#requests) {
      if (request.decided !== undefined && request.decided.at < before) {
        this.#requests.delete(id);
      }
    }
    const waiting = [...this.#requests.values()].filter((request) => request.decided === undefined);
    for (const request of waiting.slice(0, Math.max(0, waiting.length - MAX_PENDING + 1))) {
      this.#requests.delete(request.id);
    }
  }
}
