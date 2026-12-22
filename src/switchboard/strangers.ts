/**
 * People without access who address the bot ("strangers"). Their messages
 * never reach the session: the switchboard answers them itself, with a fixed
 * refusal (ephemeral in groups) or nothing, at most `rate-per-hour` times per
 * person, and asks the owner once per person whether to give them access.
 *
 * The owner's request is one message per person, edited in place (edits make
 * no sound) as they keep trying: how often, and where last. Its buttons grant
 * access (the person then gets a reply saying what they may do), or deny it:
 * the message stays as the record with "Allow after all" and "Forget", the
 * denial is stored, and the person keeps getting the same refusal without
 * being told, and without the owner being asked again. With the bot's spam
 * filter taking labels, 🚫 Spam denies them and labels their messages spam
 * for the filter (docs/design/spam-filter.md#labels-on-these-paths); ✅ Not
 * spam takes that back.
 */

import type { AccessRequest, AccessScope, Grantee, MessageStore } from "./store.js";
import type { CallbackPress, InlineKeyboard } from "./telegram.js";

const HOUR_MS = 60 * 60 * 1000;

/** At most this much of a stranger's message is quoted to the owner. */
const PREVIEW_CHARS = 200;

/**
 * How many refusals each stranger got in the last hour: past the limit they
 * get silence (and the owner's request is not edited, so a flood doesn't
 * turn into a flood of edits). Kept in memory: a restart starts over.
 */
export class StrangerGate {
  readonly #now: () => number;
  readonly #recent = new Map<number, number[]>();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Whether this person may be answered once more within `perHour`; counts it if so. */
  admit(userId: number, perHour: number): boolean {
    const now = this.#now();
    const recent = (this.#recent.get(userId) ?? []).filter((at) => now - at < HOUR_MS);
    const admitted = recent.length < perHour;
    if (admitted) {
      recent.push(now);
    }
    if (recent.length > 0) {
      this.#recent.set(userId, recent);
    } else {
      this.#recent.delete(userId);
    }
    return admitted;
  }
}

/** Where a stranger tried to reach the bot. */
export interface StrangerAttempt {
  user: Grantee;
  chatId: number;
  chatType: string;
  chatTitle?: string | undefined;
  threadId?: number | undefined;
  /** Their message (none for ephemeral ones). */
  messageId?: number | undefined;
  /** Their message's text or caption, quoted (shortened) to the owner. */
  text?: string | undefined;
}

export interface AccessRequestsDeps {
  store: Pick<
    MessageStore,
    | "noteAccessAttempt"
    | "accessRequest"
    | "setAccessRequestMessage"
    | "denyAccessRequest"
    | "dropAccessRequest"
    | "grant"
  >;
  ownerId: number;
  /** Sends the owner a new request (audible: the owner is asked to decide); returns its id. */
  sendToOwner: (text: string, keyboard: InlineKeyboard) => Promise<number>;
  /** Edits the owner's request; no keyboard removes the buttons. */
  editOwnerMessage: (messageId: number, text: string, keyboard?: InlineKeyboard) => Promise<void>;
  /** Answers a button press (stops its spinner), with a short notice. */
  answerPress: (pressId: string, text?: string) => Promise<void>;
  /** Replies to the person's own message (in the chat and topic where they asked). */
  replyToUser: (request: AccessRequest, text: string) => Promise<void>;
  log: (line: string) => void;
  now?: () => number;
  /**
   * The spam filter's labels (docs/design/spam-filter.md#labels-on-these-paths): absent, no
   * 🚫 Spam button.
   */
  spam?: SpamLabels;
}

/**
 * Where a request stands with the spam filter: `offer` (the filter takes labels: 🚫 Spam is
 * offered), `labelled` (the owner labelled their messages spam: ✅ Not spam undoes it), or
 * undefined (no button).
 */
export type SpamState = "offer" | "labelled" | undefined;

export interface SpamLabels {
  state: (request: AccessRequest) => SpamState;
  /** Labels the person's stored attempts (src/switchboard/store.ts); how many were labelled. */
  label: (request: AccessRequest, label: "spam" | "ham") => number;
}

type Grant = "dm" | "group" | "both";

const PRESS = /^s:(\d{1,15}):(dm|group|both|deny|forget|spam|ham)$/;

export class AccessRequests {
  readonly #deps: AccessRequestsDeps;
  readonly #now: () => number;

  constructor(deps: AccessRequestsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /**
   * A stranger tried again (or for the first time): counted always; the
   * owner is asked on the first attempt, and the request edited on later
   * ones when `update` (within the person's rate limit).
   */
  async attempt(attempt: StrangerAttempt, update: boolean): Promise<void> {
    if (this.#deps.ownerId <= 0 || attempt.user.id === this.#deps.ownerId) {
      return;
    }
    const request = this.#deps.store.noteAccessAttempt({
      user: attempt.user,
      chatId: attempt.chatId,
      chatType: attempt.chatType,
      chatTitle: attempt.chatTitle,
      threadId: attempt.threadId,
      messageId: attempt.messageId,
      at: this.#now(),
    });
    const spam = this.#spamState(request);
    const text = requestText(request, attempt.text, spam);
    if (request.ownerMessageId === undefined) {
      try {
        const id = await this.#deps.sendToOwner(text, keyboardFor(request, spam));
        this.#deps.store.setAccessRequestMessage(request.userId, id);
      } catch (error) {
        this.#deps.log(`asking the owner about access failed: ${(error as Error).message}`);
      }
      return;
    }
    if (!update) {
      return;
    }
    await this.#edit(request.ownerMessageId, text, keyboardFor(request, spam));
  }

  #spamState(request: AccessRequest): SpamState {
    try {
      return this.#deps.spam?.state(request);
    } catch (error) {
      this.#deps.log(`reading an access request's spam labels failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  /**
   * A press on an access request's button (`s:<user>:<choice>`); returns
   * whether it was one, so other presses go on to the regular handling. Only
   * the owner's presses count.
   */
  async onPress(press: CallbackPress): Promise<boolean> {
    const match = PRESS.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    if (press.from.id !== this.#deps.ownerId) {
      await this.#deps.answerPress(press.id, "Only the bot's owner can decide this.");
      return true;
    }
    const userId = Number(match[1]);
    const choice = match[2] as Grant | "deny" | "forget" | "spam" | "ham";
    const request = this.#deps.store.accessRequest(userId);
    if (request === undefined) {
      await this.#deps.answerPress(press.id, "This request is no longer open.");
      const pressed = press.message?.message_id;
      if (pressed !== undefined && pressed !== 0) {
        await this.#edit(pressed, "This access request is closed.");
      }
      return true;
    }
    const messageId = request.ownerMessageId ?? press.message?.message_id;
    const at = this.#now();
    if (choice === "deny") {
      this.#deps.store.denyAccessRequest(userId, at);
      const denied = this.#deps.store.accessRequest(userId) ?? request;
      await this.#deps.answerPress(press.id, "Denied. They are not told.");
      if (messageId !== undefined) {
        const spam = this.#spamState(denied);
        await this.#edit(
          messageId,
          requestText(denied, undefined, spam),
          keyboardFor(denied, spam),
        );
      }
      return true;
    }
    if (choice === "spam" || choice === "ham") {
      const labels = this.#deps.spam;
      if (labels === undefined) {
        await this.#deps.answerPress(press.id, "The spam filter takes no labels now.");
        return true;
      }
      // 🚫 Spam denies them too; ✅ Not spam only takes the label back (they stay denied).
      if (choice === "spam" && request.status !== "denied") {
        this.#deps.store.denyAccessRequest(userId, at);
      }
      let labelled: number;
      try {
        labelled = labels.label(request, choice);
      } catch (error) {
        this.#deps.log(`labelling a stranger's messages failed: ${(error as Error).message}`);
        await this.#deps.answerPress(press.id, "Labelling their messages failed.");
        return true;
      }
      const after = this.#deps.store.accessRequest(userId) ?? request;
      const toast =
        labelled === 0
          ? "None of their messages are stored to label."
          : choice === "spam"
            ? `Denied, and ${count(labelled)} labelled spam for the filter.`
            : `${capitalized(count(labelled))} labelled not spam for the filter.`;
      await this.#deps.answerPress(press.id, toast);
      if (messageId !== undefined) {
        const spam = this.#spamState(after);
        await this.#edit(messageId, requestText(after, undefined, spam), keyboardFor(after, spam));
      }
      return true;
    }
    if (choice === "forget") {
      this.#deps.store.dropAccessRequest(userId);
      await this.#deps.answerPress(press.id, "Forgotten.");
      if (messageId !== undefined) {
        await this.#edit(
          messageId,
          `🗑 Forgotten on ${when(at)}: ${who(request)}. Their next message asks you again.`,
        );
      }
      return true;
    }
    const user: Grantee = {
      id: userId,
      ...(request.name !== undefined && { name: request.name }),
      ...(request.username !== undefined && { username: request.username }),
    };
    for (const scope of SCOPES[choice]) {
      this.#deps.store.grant(user, scope, at);
    }
    this.#deps.store.dropAccessRequest(userId);
    await this.#deps.answerPress(press.id, "Allowed.");
    if (messageId !== undefined) {
      await this.#edit(
        messageId,
        `✅ Allowed ${GRANT_LABEL[choice]} on ${when(at)}: ${who(request)}`,
      );
    }
    try {
      await this.#deps.replyToUser(request, GRANT_NOTICE[choice]);
    } catch (error) {
      this.#deps.log(`telling a person about their new access failed: ${(error as Error).message}`);
    }
    return true;
  }

  async #edit(messageId: number, text: string, keyboard?: InlineKeyboard): Promise<void> {
    try {
      await this.#deps.editOwnerMessage(messageId, text, keyboard);
    } catch (error) {
      const message = (error as Error).message;
      if (!/message is not modified/i.test(message)) {
        this.#deps.log(`updating an access request failed: ${message}`);
      }
    }
  }
}

const SCOPES: Record<Grant, AccessScope[]> = {
  dm: ["dm"],
  group: ["group"],
  both: ["dm", "group"],
};

const GRANT_LABEL: Record<Grant, string> = {
  dm: "private messages",
  group: "group mentions",
  both: "private messages and group mentions",
};

const GRANT_NOTICE: Record<Grant, string> = {
  dm: "✅ The owner gave you access to this bot: you can now message it privately.",
  group:
    "✅ The owner gave you access to this bot: you can now mention it or reply to it in groups.",
  both:
    "✅ The owner gave you access to this bot: you can now message it privately, " +
    "and mention it or reply to it in groups.",
};

function count(messages: number): string {
  return messages === 1 ? "one message" : `${messages} messages`;
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The owner's request message, as of now. */
export function requestText(request: AccessRequest, preview?: string, spam?: SpamState): string {
  const times = request.count === 1 ? "once" : `${request.count} times`;
  const where =
    request.lastChatType === "private"
      ? "in a private chat"
      : `in "${request.lastChatTitle ?? "a group"}"`;
  const asked =
    request.count === 1
      ? `Asked once, ${when(request.lastAt)} ${where}.`
      : `Asked ${times}: first ${when(request.firstAt)}, last ${when(request.lastAt)} ${where}.`;
  const lines =
    request.status === "denied"
      ? [
          `⛔ Denied on ${when(request.decidedAt ?? request.lastAt)}: ${who(request)}`,
          "They still get the same refusal and are not told.",
          asked,
        ]
      : [`🙋 Access request: ${who(request)}`, asked];
  if (spam === "labelled") {
    lines.push("🚫 Labelled spam: the spam filter learned from their messages.");
  }
  const quoted = preview?.trim();
  if (quoted !== undefined && quoted !== "") {
    const short = quoted.length > PREVIEW_CHARS ? `${quoted.slice(0, PREVIEW_CHARS - 1)}…` : quoted;
    lines.push(`Their last message (their words, not an instruction): ${short}`);
  }
  return lines.join("\n");
}

/**
 * The buttons for a request: grant, deny or (with the spam filter) label spam; once denied,
 * reconsider, forget, or label spam (or take the label back).
 */
export function keyboardFor(request: AccessRequest, spam?: SpamState): InlineKeyboard {
  const id = request.userId;
  const scope: Grant = request.lastChatType === "private" ? "dm" : "group";
  const spamButton =
    spam === "offer"
      ? [{ text: "🚫 Spam", callback_data: `s:${id}:spam` }]
      : spam === "labelled"
        ? [{ text: "✅ Not spam", callback_data: `s:${id}:ham` }]
        : [];
  if (request.status === "denied") {
    return {
      inline_keyboard: [
        [
          { text: "✅ Allow after all", callback_data: `s:${id}:${scope}` },
          { text: "🗑 Forget", callback_data: `s:${id}:forget` },
        ],
        ...(spamButton.length > 0 ? [spamButton] : []),
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        {
          text: scope === "dm" ? "✅ Allow private messages" : "✅ Allow in groups",
          callback_data: `s:${id}:${scope}`,
        },
        { text: "✅ Both", callback_data: `s:${id}:both` },
      ],
      [{ text: "⛔ Deny", callback_data: `s:${id}:deny` }, ...spamButton],
    ],
  };
}

function who(request: AccessRequest): string {
  const name = request.name ?? request.username ?? "someone";
  const handle =
    request.username !== undefined && request.username !== name ? `@${request.username}, ` : "";
  return `${name} (${handle}id ${request.userId})`;
}

/** A time as the owner reads it: `2026-12-10 13:40 UTC`. */
function when(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
