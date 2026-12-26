/**
 * Queued messages (#214, docs/design/queued-messages.md): a message handed
 * to a session while it is in a turn waits there (in its plugin, or its
 * runner's queue). The session tells the switchboard it holds it; the
 * switchboard marks the message (a ⏳ custom emoji where the chat allows one,
 * else ✍) and posts a silent message with Send now and Cancel, which only
 * the message's sender and the owner may press (none for a bot's message: the
 * mark alone). When the session gives the
 * message to the model, it asks first (`release`): a cancelled one is left
 * out, so a press and a delivery never both win. The delivered message gets
 * 👀, as any delivered message does, and the button message goes.
 *
 * Pure of Telegram and the server: both come in as {@link QueueMarkDeps}.
 */
import type { QueueAction, QueuedMessageRef } from "../shared/protocol.js";
import { type CustomEmojiInfo, customEmojiIdOf, customReaction } from "../shared/reactions.js";

/** The mark where the chat allows no custom ⏳: one of Telegram's standard reactions. */
export const FALLBACK_MARK = "✍";
/** The plain emoji a custom emoji must stand for to be taken as the ⏳ mark. */
export const HOURGLASSES: readonly string[] = ["⏳", "⌛"];
/** How long a chat's reaction limits are trusted before they are read again. */
export const CHAT_LIMITS_TTL_MS = 6 * 60 * 60 * 1000;
/** How many delivered or cancelled messages are remembered, so a late press gets the right answer. */
export const DONE_KEPT = 500;
/** How Telegram words a reaction the chat does not allow (REACTION_INVALID, REACTIONS_TOO_MANY). */
const REFUSED_REACTION = /REACTION/i;
/** Callback data of the buttons: `qm:<n|c>:<chat>:<message>`. */
const PRESS_DATA = /^qm:([nc]):(-?\d{1,20}):(\d{1,12})$/;

/** Whether callback data is one of a queued message's buttons (this bot's, or another teleclaude bot's). */
export function isQueueButtonData(data: unknown): boolean {
  return typeof data === "string" && PRESS_DATA.test(data);
}

export const QUEUED_TEXT = "⏳ Queued: the session is busy and reads this when its turn ends.";
export const SEND_NOW_LABEL = "Send now";
export const CANCEL_LABEL = "Cancel";
export const ANSWER_NOT_YOURS = "Only the message's sender or the bot's owner can do this.";
export const ANSWER_DELIVERED = "Already delivered to the session.";
export const ANSWER_CANCELLED = "Already cancelled: the session won't see it.";
export const ANSWER_GONE = "This message is no longer queued.";
export const ANSWER_CANCEL = "Cancelled: the session won't see it.";
export const ANSWER_SEND_NOW = "Interrupting the session's turn to deliver it.";
export const ANSWER_SENDING = "Already on its way.";
export const ANSWER_NO_SESSION = "The session holding it is not connected now.";

/** A chat's `available_reactions`, as `getChat` gives them; undefined: every standard one. */
export type ChatReactionList =
  | readonly (
      | { type: "emoji"; emoji: string }
      | { type: "custom_emoji"; custom_emoji_id: string }
    )[]
  | undefined;

/** The button message posted under a queued message. */
export interface QueueButtonMessage {
  messageId: number;
  /** Sent ephemerally to this user (only they see it). */
  ephemeralTo?: number;
}

/** A press on one of the buttons, as the switchboard sees it. */
export interface QueuePress {
  data: string;
  from: number;
  answer(text: string): Promise<void>;
}

export interface QueueMarkDeps {
  ownerId: number;
  /** Sets the bot's reaction on a message (undefined clears it); throws when Telegram refuses. */
  react(chatId: number, messageId: number, reaction: string | undefined): Promise<void>;
  /** The chat's allowed reactions (`getChat`'s `available_reactions`). */
  chatReactions(chatId: number): Promise<ChatReactionList>;
  describeCustomEmoji(ids: readonly string[]): Promise<CustomEmojiInfo[]>;
  /**
   * Whether the queued message was sent by a bot, as the switchboard saw it
   * (never the session's word): such a message gets its mark but no buttons.
   */
  senderIsBot(ref: QueuedMessageRef): boolean;
  /**
   * Posts the silent button message for a queued message: ephemerally to
   * `ephemeralTo` where it can, else in the chat as a reply.
   */
  postButtons(
    ref: QueuedMessageRef,
    text: string,
    keyboard: { text: string; callback_data: string }[][],
    ephemeralTo: number | undefined,
  ): Promise<QueueButtonMessage>;
  /** Deletes a button message. */
  deleteButtons(chatId: number, message: QueueButtonMessage): Promise<void>;
  /** A message went to the model: 👀 on it, and "typing…" in its chat. */
  delivered(ref: QueuedMessageRef): Promise<void>;
  /** Tells the holding session of a press; false when it can't be reached. */
  tell(holder: string, action: QueueAction, ref: QueuedMessageRef): boolean;
  now(): number;
  log(line: string): void;
}

interface Entry {
  ref: QueuedMessageRef;
  holder: string;
  /** The mark set on it, to clear on cancel. */
  mark?: string | undefined;
  buttons?: QueueButtonMessage | undefined;
  /** Send now was pressed: the holder was told. */
  sending?: boolean;
  /** The button message is being posted. */
  posting?: Promise<void>;
}

const keyOf = (chatId: number, messageId: number): string => `${chatId}:${messageId}`;

/** The mark a chat takes, from its allowed reactions: a custom ⏳, else ✍, else none. */
export async function chooseMark(
  allowed: ChatReactionList,
  describe: (ids: readonly string[]) => Promise<CustomEmojiInfo[]>,
): Promise<string | undefined> {
  if (allowed === undefined) {
    // Every standard reaction, and no custom ones for a bot.
    return FALLBACK_MARK;
  }
  const custom = allowed
    .filter((reaction) => reaction.type === "custom_emoji")
    .map((reaction) => reaction.custom_emoji_id);
  if (custom.length > 0) {
    const infos = await describe(custom);
    const hourglass = infos.find((info) => HOURGLASSES.includes(info.emoji ?? ""));
    if (hourglass !== undefined) {
      return customReaction(hourglass.id);
    }
  }
  return allowed.some((reaction) => reaction.type === "emoji" && reaction.emoji === FALLBACK_MARK)
    ? FALLBACK_MARK
    : undefined;
}

export class QueueMarks {
  readonly #deps: QueueMarkDeps;
  readonly #entries = new Map<string, Entry>();
  /** Delivered or cancelled messages, newest last. */
  readonly #done = new Map<string, "delivered" | "cancelled">();
  /** Each chat's mark, and when it was read. */
  readonly #limits = new Map<number, { mark: string | undefined; at: number }>();

  constructor(deps: QueueMarkDeps) {
    this.#deps = deps;
  }

  /** How many messages are queued now. */
  get size(): number {
    return this.#entries.size;
  }

  /** Whether the message is queued, and by whom. */
  holderOf(chatId: number, messageId: number): string | undefined {
    return this.#entries.get(keyOf(chatId, messageId))?.holder;
  }

  /**
   * The session `holder` holds these messages: each is marked and gets its
   * buttons. One already queued (by the same session) is left as it is.
   */
  async hold(holder: string, refs: readonly QueuedMessageRef[]): Promise<void> {
    await Promise.all(refs.map((ref) => this.#holdOne(holder, ref)));
  }

  async #holdOne(holder: string, ref: QueuedMessageRef): Promise<void> {
    const key = keyOf(ref.chatId, ref.messageId);
    if (this.#entries.has(key)) {
      return;
    }
    // Held again (a runner after a restart, say): it is queued once more.
    this.#done.delete(key);
    const entry: Entry = { ref, holder };
    this.#entries.set(key, entry);
    const mark = await this.#markFor(ref.chatId);
    if (mark !== undefined && this.#entries.get(key) === entry) {
      entry.mark = await this.#setMark(ref, mark);
    }
    if (this.#entries.get(key) !== entry) {
      // Released or cancelled while the mark went on.
      return;
    }
    if (this.#deps.senderIsBot(ref)) {
      // A bot can't press the buttons, and an ephemeral message can't go to one: posted in
      // the chat as a reply, they would address the bot, and a peer teleclaude bot whose
      // session is busy answers with its own, and so on back and forth. The mark is enough.
      return;
    }
    const posting = this.#post(entry);
    entry.posting = posting;
    await posting;
  }

  async #post(entry: Entry): Promise<void> {
    const { ref } = entry;
    const data = (kind: "n" | "c") => `qm:${kind}:${ref.chatId}:${ref.messageId}`;
    // In groups only the sender sees it, where Telegram allows; in a private chat it is theirs.
    const ephemeralTo = ref.chatId < 0 && ref.fromId !== undefined ? ref.fromId : undefined;
    try {
      entry.buttons = await this.#deps.postButtons(
        ref,
        QUEUED_TEXT,
        [
          [
            { text: SEND_NOW_LABEL, callback_data: data("n") },
            { text: CANCEL_LABEL, callback_data: data("c") },
          ],
        ],
        ephemeralTo,
      );
    } catch (error) {
      this.#deps.log(
        `posting the queued buttons under message ${ref.messageId} in chat ${ref.chatId} failed: ${(error as Error).message}`,
      );
      return;
    }
    if (this.#entries.get(keyOf(ref.chatId, ref.messageId)) !== entry) {
      // Released or cancelled while it was posted.
      await this.#removeButtons(entry);
    }
  }

  /**
   * The session is about to give these messages to the model: the answer is
   * the ones it may (not cancelled), each now marked delivered (👀) with its
   * buttons gone. A message this switchboard has no record of (it restarted)
   * is let through.
   */
  async release(holder: string, refs: readonly QueuedMessageRef[]): Promise<QueuedMessageRef[]> {
    const released: QueuedMessageRef[] = [];
    const done: Promise<void>[] = [];
    for (const ref of refs) {
      const key = keyOf(ref.chatId, ref.messageId);
      if (this.#done.get(key) === "cancelled") {
        continue;
      }
      const entry = this.#entries.get(key);
      released.push(ref);
      if (entry !== undefined && entry.holder !== holder) {
        // Another session holds it too (a copy): its mark and buttons are that one's.
        continue;
      }
      this.#entries.delete(key);
      this.#remember(key, "delivered");
      done.push(this.#afterDelivery(entry, ref));
    }
    await Promise.all(done);
    return released;
  }

  async #afterDelivery(entry: Entry | undefined, ref: QueuedMessageRef): Promise<void> {
    try {
      await this.#deps.delivered(ref);
    } catch (error) {
      this.#deps.log(
        `marking message ${ref.messageId} delivered failed: ${(error as Error).message}`,
      );
    }
    if (entry !== undefined) {
      await entry.posting;
      await this.#removeButtons(entry);
    }
  }

  /** The holding session went away: what it held is forgotten (its marks stay). */
  forget(holder: string): void {
    for (const [key, entry] of this.#entries) {
      if (entry.holder === holder) {
        this.#entries.delete(key);
        void this.#removeButtons(entry);
      }
    }
  }

  /** A press on the buttons; returns whether it was one of them. */
  async onPress(press: QueuePress): Promise<boolean> {
    const match = PRESS_DATA.exec(press.data);
    if (match === null) {
      return false;
    }
    const chatId = Number(match[2]);
    const messageId = Number(match[3]);
    const key = keyOf(chatId, messageId);
    const entry = this.#entries.get(key);
    if (entry === undefined) {
      const done = this.#done.get(key);
      await press.answer(
        done === "delivered"
          ? ANSWER_DELIVERED
          : done === "cancelled"
            ? ANSWER_CANCELLED
            : ANSWER_GONE,
      );
      return true;
    }
    if (press.from !== this.#deps.ownerId && press.from !== entry.ref.fromId) {
      await press.answer(ANSWER_NOT_YOURS);
      return true;
    }
    if (match[1] === "c") {
      this.#entries.delete(key);
      this.#remember(key, "cancelled");
      this.#deps.tell(entry.holder, "cancel", entry.ref);
      await press.answer(ANSWER_CANCEL);
      if (entry.mark !== undefined) {
        try {
          await this.#deps.react(chatId, messageId, undefined);
        } catch (error) {
          this.#deps.log(
            `clearing the queued mark on message ${messageId} failed: ${(error as Error).message}`,
          );
        }
      }
      await entry.posting;
      await this.#removeButtons(entry);
      return true;
    }
    if (entry.sending === true) {
      await press.answer(ANSWER_SENDING);
      return true;
    }
    if (!this.#deps.tell(entry.holder, "send-now", entry.ref)) {
      await press.answer(ANSWER_NO_SESSION);
      return true;
    }
    entry.sending = true;
    await press.answer(ANSWER_SEND_NOW);
    return true;
  }

  async #removeButtons(entry: Entry): Promise<void> {
    const buttons = entry.buttons;
    if (buttons === undefined) {
      return;
    }
    entry.buttons = undefined;
    try {
      await this.#deps.deleteButtons(entry.ref.chatId, buttons);
    } catch (error) {
      this.#deps.log(
        `deleting the queued buttons ${buttons.messageId} in chat ${entry.ref.chatId} failed: ${(error as Error).message}`,
      );
    }
  }

  #remember(key: string, state: "delivered" | "cancelled"): void {
    this.#done.delete(key);
    this.#done.set(key, state);
    while (this.#done.size > DONE_KEPT) {
      const oldest = this.#done.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#done.delete(oldest);
    }
  }

  /** The chat's mark, from its limits as last read (read again once they are old). */
  async #markFor(chatId: number): Promise<string | undefined> {
    const known = this.#limits.get(chatId);
    if (known !== undefined && this.#deps.now() - known.at < CHAT_LIMITS_TTL_MS) {
      return known.mark;
    }
    let mark: string | undefined;
    try {
      mark = await chooseMark(await this.#deps.chatReactions(chatId), (ids) =>
        this.#deps.describeCustomEmoji(ids),
      );
    } catch (error) {
      this.#deps.log(`reading chat ${chatId}'s reactions failed: ${(error as Error).message}`);
      mark = FALLBACK_MARK;
    }
    this.#limits.set(chatId, { mark, at: this.#deps.now() });
    return mark;
  }

  /**
   * Sets the mark; when Telegram refuses it, the next one down (custom ⏳,
   * then ✍, then none), remembered for the chat so the refusal is not met on
   * every message. Returns the mark set.
   */
  async #setMark(ref: QueuedMessageRef, mark: string): Promise<string | undefined> {
    let tried: string | undefined = mark;
    while (tried !== undefined) {
      try {
        await this.#deps.react(ref.chatId, ref.messageId, tried);
        return tried;
      } catch (error) {
        if (!REFUSED_REACTION.test((error as Error).message)) {
          // Not the chat's limits (the message is gone, the network failed): nothing to learn.
          this.#deps.log(
            `marking message ${ref.messageId} in chat ${ref.chatId} queued failed: ${(error as Error).message}`,
          );
          return undefined;
        }
        const next: string | undefined =
          customEmojiIdOf(tried) !== undefined ? FALLBACK_MARK : undefined;
        this.#deps.log(
          `the queued mark ${tried} in chat ${ref.chatId} was refused (${(error as Error).message})${next === undefined ? "" : `; using ${next}`}`,
        );
        this.#limits.set(ref.chatId, { mark: next, at: this.#deps.now() });
        tried = next;
      }
    }
    return undefined;
  }
}
