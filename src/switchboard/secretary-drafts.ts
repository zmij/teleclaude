import { randomBytes } from "node:crypto";
import type { TgEntity } from "../shared/format.js";
import type { CallbackPress, TelegramPort } from "./telegram.js";

/**
 * Reply drafts for the owner's chats (docs/secretary.md#compose-reply). The owner presses
 * "Compose reply" on a chat's Manage bot card; that opens a request for the chat and asks the
 * secretary role for a draft. The role answers with the `secretary` tool's `draft` (only while
 * the chat's request is open, once), and the draft is shown to the owner in their private chat
 * with the bot as a code block, with **Send** and **Edit**:
 *
 * - **Send** (the owner's press, used once) sends it into the chat as the owner, through the same
 *   path as the tool's `reply`: only where the chat's reply switch is on and Telegram's 24-hour
 *   window is open by the record; Telegram's refusal is explained as for `reply`. Where it can't
 *   be sent, the draft comes without Send and a line says why: it is for copying.
 * - **Edit** asks for the corrected text (ForceReply); the owner's reply to that prompt, or to the
 *   draft itself, replaces the draft, shown again with its buttons.
 *
 * Drafts stay pressable 24 hours (the owner's decision for drafts, docs/design/envoy-send.md), a
 * request as long; then the buttons go. Everything lives in memory: a restart forgets it, and a
 * press on a draft it no longer knows only takes the buttons off. No model call: the role drafts.
 */

/** How long a draft stays pressable, and a request open (the owner's decision for drafts). */
export const DRAFT_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** Telegram's limit on a text message: the draft and its header must fit. */
const MAX_TEXT = 4096;

/** The chat a draft is for, as the owner is shown it. */
export interface DraftChat {
  id: number;
  name?: string;
  username?: string;
}

export interface SecretaryDraftsDeps {
  telegram: Pick<TelegramPort, "send" | "answerCallback" | "removeButtons" | "callApi">;
  ownerId: number;
  /** The chat as the record knows it (its name for the draft's header). */
  chat(chatId: number): DraftChat;
  /** Why a draft can't be sent into the chat now (reply off, window closed); undefined: it can. */
  cannotSend(chatId: number): string | undefined;
  /** Sends a text into the chat as the owner (the `secretary` tool's reply path); its message id. */
  reply(chatId: number, text: string): Promise<number>;
  log(line: string): void;
  now?: () => number;
  /** A timer (tests fake it); the drafts' expiry. */
  setTimer?: (ms: number, run: () => void) => { cancel(): void };
}

interface Draft {
  id: number;
  nonce: string;
  chatId: number;
  text: string;
  /** The owner's message showing it. */
  messageId: number;
  /** The Edit prompt, while one is open. */
  promptId?: number;
  expiresAt: number;
  timer: { cancel(): void };
  /** Sent, replaced by a corrected one, or expired: no longer pressable. */
  done?: "sent" | "replaced" | "expired";
}

export class SecretaryDrafts {
  readonly #deps: SecretaryDraftsDeps;
  readonly #now: () => number;
  readonly #setTimer: NonNullable<SecretaryDraftsDeps["setTimer"]>;
  /** Open requests: chat id → when the request lapses. */
  readonly #requests = new Map<number, number>();
  readonly #drafts = new Map<number, Draft>();
  #nextId = 1;

  constructor(deps: SecretaryDraftsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#setTimer =
      deps.setTimer ??
      ((ms, run) => {
        const timer = setTimeout(run, ms);
        timer.unref?.();
        return { cancel: () => clearTimeout(timer) };
      });
  }

  /** Opens a request for a draft of the chat (the owner pressed Compose reply). */
  ask(chatId: number): void {
    this.#requests.set(chatId, this.#now() + DRAFT_LIFETIME_MS);
    this.#deps.log(`a reply draft for chat ${chatId} was asked of the secretary`);
  }

  /** Drops an open request (nobody could be asked). */
  cancel(chatId: number): void {
    this.#requests.delete(chatId);
  }

  /** Whether a request for the chat is open. */
  open(chatId: number): boolean {
    const until = this.#requests.get(chatId);
    if (until !== undefined && until <= this.#now()) {
      this.#requests.delete(chatId);
      return false;
    }
    return until !== undefined;
  }

  /**
   * The role's draft for a chat: shown to the owner, the request closed. Throws when no request
   * for the chat is open, or the draft can't be shown.
   */
  async take(chatId: number, text: string): Promise<{ sendable: boolean }> {
    if (!this.open(chatId)) {
      throw new Error(
        `no reply draft for chat ${chatId} is asked for: the owner asks with Compose reply on the chat's Manage bot card`,
      );
    }
    const trimmed = text.trim();
    if (trimmed === "") {
      throw new Error("the draft is empty");
    }
    const shown = await this.#show(chatId, trimmed);
    this.#requests.delete(chatId);
    return { sendable: shown };
  }

  /**
   * A press on a draft's button (`sd:<id>:<nonce>:s|e`); returns whether it was one. Only the
   * owner's press on the draft's message counts.
   */
  async onPress(press: CallbackPress): Promise<boolean> {
    const match = /^sd:(\d{1,15}):([A-Za-z0-9_-]{8}):([se])$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const answer = async (text: string, alert = false): Promise<void> => {
      try {
        await this.#deps.telegram.answerCallback(press.id, text, alert);
      } catch (error) {
        this.#deps.log(`answering a draft press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== this.#deps.ownerId) {
      await answer("Only the bot's owner can use this draft.");
      return true;
    }
    const draft = this.#drafts.get(Number(match[1]));
    const onItsMessage =
      press.message === undefined ||
      (press.message.chat.id === this.#deps.ownerId &&
        press.message.message_id === draft?.messageId);
    if (
      draft === undefined ||
      draft.nonce !== match[2] ||
      !onItsMessage ||
      draft.done !== undefined
    ) {
      await answer(draft?.done === "sent" ? "Sent already." : "This draft is no longer pending.");
      if (press.message !== undefined && press.message.message_id !== 0) {
        await this.#removeButtons(press.message.chat.id, press.message.message_id);
      }
      return true;
    }
    if (match[3] === "e") {
      await answer("Send the corrected text as a reply.");
      await this.#askEdit(draft);
      return true;
    }
    const reason = this.#deps.cannotSend(draft.chatId);
    if (reason !== undefined) {
      await answer(`Not sent: ${reason}`, true);
      return true;
    }
    // Used once: a second press while this one sends is told so.
    draft.done = "sent";
    try {
      const messageId = await this.#deps.reply(draft.chatId, draft.text);
      draft.timer.cancel();
      this.#drafts.delete(draft.id);
      await answer("Sent.");
      this.#deps.log(`reply draft ${draft.id} sent into chat ${draft.chatId} (${messageId})`);
      await this.#edit(draft, `✅ Sent as you to ${this.#who(draft.chatId)}:`, false);
    } catch (error) {
      // Not sent: the draft stays, Send pressable again. Telegram's refusal out of its 24-hour
      // window comes explained (the reply path's BUSINESS_PEER_USAGE_MISSING text). The envoy's
      // fallback, sending as the owner's own account (docs/design/envoy-send.md), would hook in
      // here; it isn't built yet.
      delete draft.done;
      const message = (error as Error).message;
      this.#deps.log(`sending reply draft ${draft.id} failed: ${message}`);
      await answer("Not sent.");
      await this.#deps.telegram.send(this.#deps.ownerId, `❌ The draft wasn't sent: ${message}`, {
        replyTo: draft.messageId,
      });
    }
    return true;
  }

  /**
   * The owner's text in their private chat with the bot, replying to a draft or its Edit prompt:
   * the corrected draft, shown again with its buttons. Returns whether it was one.
   */
  async onMessage(message: {
    chatId: number;
    fromId: number | undefined;
    replyTo: number | undefined;
    text: string | undefined;
  }): Promise<boolean> {
    if (
      message.chatId !== this.#deps.ownerId ||
      message.fromId !== this.#deps.ownerId ||
      message.replyTo === undefined ||
      message.text === undefined
    ) {
      return false;
    }
    const draft = [...this.#drafts.values()].find(
      (each) =>
        each.done === undefined &&
        (each.messageId === message.replyTo || each.promptId === message.replyTo),
    );
    if (draft === undefined) {
      return false;
    }
    const text = message.text.trim();
    if (text === "") {
      return true;
    }
    draft.done = "replaced";
    draft.timer.cancel();
    this.#drafts.delete(draft.id);
    await this.#removeButtons(this.#deps.ownerId, draft.messageId);
    await this.#show(draft.chatId, text, true);
    return true;
  }

  /** Shows a draft to the owner; whether it can be sent now. */
  async #show(chatId: number, text: string, edited = false): Promise<boolean> {
    const reason = this.#deps.cannotSend(chatId);
    const head = `✍️ ${edited ? "Your corrected draft" : "A reply draft from the secretary"} for ${this.#who(chatId)}:`;
    const foot =
      reason === undefined
        ? "Send sends it as you; Edit, or a reply to this message, corrects it."
        : `It can't be sent from here: ${reason}. Copy it, or correct it with Edit.`;
    const whole = `${head}\n\n${text}\n\n${foot}`;
    if (whole.length > MAX_TEXT) {
      throw new Error(
        `the draft is too long to show (Telegram's ${MAX_TEXT} characters, with its header)`,
      );
    }
    const id = this.#nextId++;
    const nonce = randomBytes(6).toString("base64url");
    const buttons = [
      ...(reason === undefined ? [{ text: "📤 Send", callback_data: `sd:${id}:${nonce}:s` }] : []),
      { text: "✏️ Edit", callback_data: `sd:${id}:${nonce}:e` },
    ];
    const entities: TgEntity[] = [{ type: "pre", offset: head.length + 2, length: text.length }];
    const [messageId] = await this.#deps.telegram.send(this.#deps.ownerId, whole, {
      entities,
      replyMarkup: { inline_keyboard: [buttons] },
    });
    if (messageId === undefined) {
      throw new Error("Telegram returned no message for the draft");
    }
    const draft: Draft = {
      id,
      nonce,
      chatId,
      text,
      messageId,
      expiresAt: this.#now() + DRAFT_LIFETIME_MS,
      timer: this.#setTimer(DRAFT_LIFETIME_MS, () => {
        void this.#expire(id);
      }),
    };
    this.#drafts.set(id, draft);
    this.#deps.log(`reply draft ${id} for chat ${chatId} shown to the owner`);
    return reason === undefined;
  }

  async #expire(id: number): Promise<void> {
    const draft = this.#drafts.get(id);
    if (draft === undefined) {
      return;
    }
    draft.done = "expired";
    this.#drafts.delete(id);
    await this.#removeButtons(this.#deps.ownerId, draft.messageId);
  }

  async #askEdit(draft: Draft): Promise<void> {
    try {
      const [promptId] = await this.#deps.telegram.send(
        this.#deps.ownerId,
        `✏️ Send the corrected draft for ${this.#who(draft.chatId)} as a reply to this message.`,
        { replyTo: draft.messageId, forceReply: { placeholder: "The corrected text" } },
      );
      if (promptId !== undefined) {
        draft.promptId = promptId;
      }
    } catch (error) {
      this.#deps.log(`asking for a corrected draft failed: ${(error as Error).message}`);
    }
  }

  #who(chatId: number): string {
    const chat = this.#deps.chat(chatId);
    return chat.name ?? (chat.username === undefined ? `chat ${chatId}` : `@${chat.username}`);
  }

  /** The draft's message as sent, buttons gone, with a new first line. */
  async #edit(draft: Draft, head: string, keepButtons: boolean): Promise<void> {
    try {
      await this.#deps.telegram.callApi("editMessageText", {
        chat_id: this.#deps.ownerId,
        message_id: draft.messageId,
        text: `${head}\n\n${draft.text}`,
        entities: [{ type: "pre", offset: head.length + 2, length: draft.text.length }],
        ...(!keepButtons && { reply_markup: { inline_keyboard: [] } }),
      });
    } catch (error) {
      this.#deps.log(`editing a draft failed: ${(error as Error).message}`);
      await this.#removeButtons(this.#deps.ownerId, draft.messageId);
    }
  }

  async #removeButtons(chatId: number, messageId: number): Promise<void> {
    try {
      await this.#deps.telegram.removeButtons(chatId, messageId);
    } catch (error) {
      this.#deps.log(`removing a draft's buttons failed: ${(error as Error).message}`);
    }
  }
}
