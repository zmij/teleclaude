/**
 * The owner's action messages for kept work (#261, answer 3): when a role had
 * holders and none is available now (offline or out of usage limits), its
 * messages are kept, and the owner gets one message per role in the Status
 * topic of their private chat, with the count (edited in place as it
 * changes) and buttons to hand the kept messages over to an attached session
 * or discard them. Presses are the owner's only.
 */

import type { CallbackPress } from "./telegram.js";

/** What the board needs of Telegram. */
export interface KeptBoardTelegram {
  send(
    chatId: number,
    text: string,
    options: { threadId?: number; replyMarkup?: InlineKeyboard },
  ): Promise<number[]>;
  callApi(method: string, params: Record<string, unknown>): Promise<unknown>;
  answerCallback(callbackId: string, text?: string): Promise<void>;
}

/** What the board needs of the switchboard server. */
export interface KeptBoardServer {
  handOverTargets(): { sessionId: string; name: string }[];
  handOverKept(
    role: string,
    sessionId: string,
  ): { ok: true; count: number; name: string } | { ok: false; reason: string };
  discardKept(role: string): number;
}

interface InlineKeyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

export interface KeptBoardOptions {
  telegram: KeptBoardTelegram;
  server: () => KeptBoardServer;
  ownerId: number;
  /** The Status topic of the owner's chat; undefined without topics (the chat itself then). */
  statusThread: () => Promise<number | undefined>;
  /** Records a message the switchboard sent (for history). */
  recordSent?: (sent: {
    chatId: number;
    threadId?: number;
    messageIds: number[];
    text: string;
  }) => void;
  log: (line: string) => void;
}

/** Callback data prefix: `kq:<action>:<board id>[:<target>]`. */
const PREFIX = "kq:";

/** How the owner reads a role's name. */
function roleText(role: string): string {
  return role === "front-desk" ? "the front desk" : `role ${role}`;
}

/** The action message's text for a role's kept count. */
export function keptText(role: string, count: number): string {
  if (count === 0) {
    return `Nothing is kept for ${roleText(role)} now.`;
  }
  return `${count} message(s) kept for ${roleText(role)}: no session holding it is available. They go to one when it is; or hand them over, or discard them.`;
}

export class KeptBoard {
  readonly #options: KeptBoardOptions;
  /** Per role: its board id (in the buttons), and its message once sent. */
  readonly #boards = new Map<string, { id: number; messageId?: number; threadId?: number }>();
  readonly #roles = new Map<number, string>();
  /** Session choices offered under a board's message: board id → session ids. */
  readonly #choices = new Map<number, string[]>();
  /** Updates run one at a time, so a message is sent once. */
  #queue: Promise<void> = Promise.resolve();
  #nextId = 1;

  constructor(options: KeptBoardOptions) {
    this.#options = options;
  }

  /** A role's kept count changed: its action message is sent, or edited in place. */
  update(role: string, count: number): Promise<void> {
    this.#queue = this.#queue.then(
      () => this.#update(role, count),
      () => this.#update(role, count),
    );
    return this.#queue;
  }

  async #update(role: string, count: number): Promise<void> {
    let board = this.#boards.get(role);
    if (board === undefined) {
      if (count === 0) {
        return;
      }
      board = { id: this.#nextId++ };
      this.#boards.set(role, board);
      this.#roles.set(board.id, role);
    }
    const text = keptText(role, count);
    const keyboard: InlineKeyboard =
      count === 0 ? { inline_keyboard: [] } : this.#actions(board.id);
    this.#choices.delete(board.id);
    const { telegram, ownerId, log } = this.#options;
    if (board.messageId !== undefined) {
      try {
        await telegram.callApi("editMessageText", {
          chat_id: ownerId,
          message_id: board.messageId,
          text,
          reply_markup: keyboard,
        });
        if (count === 0) {
          // Done: the next kept message for the role gets a new one.
          this.#boards.delete(role);
          this.#roles.delete(board.id);
        }
        return;
      } catch (error) {
        log(`editing the kept message for ${role} failed: ${(error as Error).message}`);
        if (count === 0) {
          this.#boards.delete(role);
          this.#roles.delete(board.id);
          return;
        }
      }
    }
    let threadId: number | undefined;
    try {
      threadId = await this.#options.statusThread();
    } catch (error) {
      log(`finding the Status topic failed: ${(error as Error).message}`);
    }
    try {
      const messageIds = await telegram.send(ownerId, text, {
        ...(threadId !== undefined && { threadId }),
        replyMarkup: keyboard,
      });
      const sentId = messageIds.at(-1);
      if (sentId !== undefined) {
        board.messageId = sentId;
      }
      if (threadId !== undefined) {
        board.threadId = threadId;
      }
      this.#options.recordSent?.({
        chatId: ownerId,
        ...(threadId !== undefined && { threadId }),
        messageIds,
        text,
      });
    } catch (error) {
      log(`sending the kept message for ${role} failed: ${(error as Error).message}`);
    }
  }

  #actions(id: number): InlineKeyboard {
    return {
      inline_keyboard: [
        [
          { text: "Hand over…", callback_data: `${PREFIX}h:${id}` },
          { text: "Discard", callback_data: `${PREFIX}d:${id}` },
        ],
      ],
    };
  }

  /** A press on an action message's button; returns whether it was one. Owner only. */
  async onPress(press: CallbackPress): Promise<boolean> {
    const match = /^kq:([hdtc]):(\d+)(?::(\d+))?$/.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    const [, action, idText, targetText] = match;
    const { telegram, log } = this.#options;
    const answer = async (text: string): Promise<void> => {
      try {
        await telegram.answerCallback(press.id, text);
      } catch (error) {
        log(`answering a kept message press failed: ${(error as Error).message}`);
      }
    };
    if (press.from.id !== this.#options.ownerId) {
      await answer("Only the bot's owner can do this.");
      return true;
    }
    const id = Number(idText);
    const role = this.#roles.get(id);
    if (role === undefined) {
      await answer("This message is out of date.");
      return true;
    }
    const server = this.#options.server();
    switch (action) {
      case "d": {
        const count = server.discardKept(role);
        await answer(`Discarded ${count} message(s).`);
        return true;
      }
      case "h": {
        const targets = server.handOverTargets();
        if (targets.length === 0) {
          await answer("No session is attached to hand them to.");
          return true;
        }
        this.#choices.set(
          id,
          targets.map((target) => target.sessionId),
        );
        await this.#setKeyboard(press, {
          inline_keyboard: [
            ...targets.map((target, index) => [
              { text: target.name, callback_data: `${PREFIX}t:${id}:${index}` },
            ]),
            [{ text: "Cancel", callback_data: `${PREFIX}c:${id}` }],
          ],
        });
        await answer("Pick the session to hand them to.");
        return true;
      }
      case "c": {
        this.#choices.delete(id);
        await this.#setKeyboard(press, this.#actions(id));
        await answer("Cancelled.");
        return true;
      }
      default: {
        const sessionId = this.#choices.get(id)?.[Number(targetText)];
        if (sessionId === undefined) {
          await answer("This choice is out of date.");
          return true;
        }
        const result = server.handOverKept(role, sessionId);
        await answer(
          result.ok ? `Handed ${result.count} message(s) to ${result.name}.` : result.reason,
        );
        return true;
      }
    }
  }

  async #setKeyboard(press: CallbackPress, keyboard: InlineKeyboard): Promise<void> {
    const message = press.message;
    if (message === undefined || message.message_id === 0) {
      return;
    }
    try {
      await this.#options.telegram.callApi("editMessageReplyMarkup", {
        chat_id: message.chat.id,
        message_id: message.message_id,
        reply_markup: keyboard,
      });
    } catch (error) {
      this.#options.log(`changing the kept message's buttons failed: ${(error as Error).message}`);
    }
  }
}
