/**
 * Edits of messages a session got (#214, docs/design/queued-messages.md#edits),
 * opt-in with the bot's `deliver-edits`. Every edit of a kept message is
 * stored (history shows the current text, marked edited); only some are passed on:
 *
 * - an edit of a message still queued (held by its session while it is in a
 *   turn) goes to the holder at once and replaces the text it will deliver;
 * - an edit of a delivered message goes to the session that got it, once
 *   the message has been quiet for the debounce (the last edit wins); the
 *   session's plugin has a small model judge whether it changes the meaning,
 *   and only then gives it to the model;
 * - edits of forwarded messages, of messages over a day old, of messages no
 *   session got, and by people without access are stored only.
 */
import type { DeliverEditsConfig } from "../shared/config.js";

/** Messages older than this when edited: their edits are stored only. */
export const OLD_MESSAGE_MS = 24 * 60 * 60 * 1000;

/** An edit, as the switchboard passes it on. */
export interface EditInfo {
  chatId: number;
  messageId: number;
  /** When the message was first sent (ms). */
  sentAt: number;
  /** Who edited it (its sender). */
  fromId: number;
  /** It was forwarded: someone else's words, never passed on. */
  forwarded: boolean;
  /** The new text (a caption for media). */
  text: string;
  /** The text before this edit, as the store had it; undefined when it kept none. */
  previous: string | undefined;
}

export interface EditRelayDeps {
  config(): DeliverEditsConfig | undefined;
  /** Whether the editor has access to the bot (the owner always). */
  allowed(userId: number): boolean;
  /** The holder of a queued message, if it is queued. */
  queuedBy(chatId: number, messageId: number): string | undefined;
  /** The session the message was handed to, while remembered. */
  handedTo(chatId: number, messageId: number): string | undefined;
  /** Gives the holder the new text (the message as it is now); false when it can't be reached. */
  replaceQueued(holder: string, edit: EditInfo): Promise<boolean>;
  /** Passes a delivered message's edit on to its session, for its plugin to judge. */
  deliver(sessionId: string, edit: EditInfo, previous: string, model: string): Promise<boolean>;
  now(): number;
  setTimer(ms: number, run: () => void): { cancel(): void };
  log(line: string): void;
}

/** What happened to an edit, for tests and logs. */
export type EditOutcome =
  | "off"
  | "stored"
  | "forwarded"
  | "old"
  | "no-access"
  | "not-delivered"
  | "queued"
  | "debounced";

interface Pending {
  edit: EditInfo;
  /** The text the session last got: the first edit's `previous` in this burst. */
  previous: string;
  sessionId: string;
  timer: { cancel(): void };
}

export class EditRelay {
  readonly #deps: EditRelayDeps;
  readonly #pending = new Map<string, Pending>();

  constructor(deps: EditRelayDeps) {
    this.#deps = deps;
  }

  /** An edit the store has already taken: passed on, or not, by the rules above. */
  async onEdit(edit: EditInfo): Promise<EditOutcome> {
    const config = this.#deps.config();
    if (config === undefined) {
      return "off";
    }
    if (edit.forwarded) {
      return "forwarded";
    }
    // Past the retention (the store kept no text), or over a day old: stored only.
    if (edit.previous === undefined || this.#deps.now() - edit.sentAt > OLD_MESSAGE_MS) {
      return "old";
    }
    if (!this.#deps.allowed(edit.fromId)) {
      return "no-access";
    }
    const key = `${edit.chatId}:${edit.messageId}`;
    const holder = this.#deps.queuedBy(edit.chatId, edit.messageId);
    if (holder !== undefined) {
      // Not delivered yet: the holder delivers the latest text, no need to judge it.
      this.#pending.get(key)?.timer.cancel();
      this.#pending.delete(key);
      if (!(await this.#deps.replaceQueued(holder, edit))) {
        this.#deps.log(`the session holding message ${edit.messageId} could not take its edit`);
      }
      return "queued";
    }
    const sessionId = this.#deps.handedTo(edit.chatId, edit.messageId);
    if (sessionId === undefined) {
      return "not-delivered";
    }
    const earlier = this.#pending.get(key);
    earlier?.timer.cancel();
    const previous = earlier?.previous ?? edit.previous;
    const timer = this.#deps.setTimer(config.debounceMs, () => {
      const pending = this.#pending.get(key);
      if (pending?.timer !== timer) {
        return;
      }
      this.#pending.delete(key);
      if (previous === pending.edit.text) {
        // Edited back to what the session got: nothing changed for it.
        return;
      }
      void this.#deps
        .deliver(pending.sessionId, pending.edit, pending.previous, config.model)
        .then((delivered) => {
          if (!delivered) {
            this.#deps.log(
              `the session that got message ${edit.messageId} is gone: its edit is stored only`,
            );
          }
        });
    });
    this.#pending.set(key, { edit, previous, sessionId, timer });
    return "debounced";
  }

  /** Edits waiting for their debounce (for tests and status). */
  get waiting(): number {
    return this.#pending.size;
  }

  /** Drops what waits (the switchboard is stopping). */
  stop(): void {
    for (const pending of this.#pending.values()) {
      pending.timer.cancel();
    }
    this.#pending.clear();
  }
}
