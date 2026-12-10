/**
 * Buttons under a bot message (Telegram's inline keyboard), as a session asks
 * for them. A callback button carries the session's own label; Telegram only
 * ever sees a short id the sidecar maps back to it, so a press can never pass
 * the session text it did not write.
 */

/**
 * Whose presses of a callback button count: `access` (anyone with access to
 * the bot, the default) or `owner` (only the bot's owner; anyone else's press
 * is answered with a notice, recorded, and not passed on).
 */
export type ButtonWho = "owner" | "access";

export const BUTTON_WHO: readonly ButtonWho[] = ["owner", "access"];

/** Validates a `who` value; throws an Error naming what is wrong. */
export function parseButtonWho(value: unknown, what = "who"): ButtonWho {
  if (typeof value !== "string" || !(BUTTON_WHO as readonly string[]).includes(value)) {
    throw new Error(`${what} must be ${BUTTON_WHO.join(" or ")}`);
  }
  return value as ButtonWho;
}

/** One button: a callback (the default), a link, or a copy-to-clipboard button. */
export type ButtonSpec =
  | {
      text: string;
      /** What the session gets back when it is pressed; defaults to the text. */
      label?: string;
      /** A short notice shown to the person who pressed it. */
      toast?: string;
      /**
       * A message sent privately (ephemerally) to the person who pressed it,
       * shown only to them, in any chat (Bot API 10.4).
       */
      reply?: string;
      /** Whose presses count; overrides the message's `who` for this button. */
      who?: ButtonWho;
    }
  | { text: string; url: string }
  | { text: string; copy: string };

/** Rows of buttons, top to bottom. */
export type ButtonRows = ButtonSpec[][];

export const BUTTON_LIMITS = {
  /** Buttons in one row. */
  perRow: 8,
  /** Buttons under one message. */
  total: 100,
  text: 64,
  label: 256,
  /** Telegram's limit for answerCallbackQuery text. */
  toast: 200,
  /** A private reply to a press: one message. */
  reply: 4096,
  url: 2048,
  /** Telegram's limit for copy_text. */
  copy: 256,
} as const;

/** A press of a callback button, as the store keeps it and the session reads it. */
export interface ButtonPress {
  /** The button's text and the session's label for it. */
  text: string;
  label: string;
  user: { id: number; name?: string; username?: string };
  /** Whether the person has access to the bot (only their presses reach the session). */
  allowed: boolean;
  /**
   * Set when the press was refused although the person has access: the button
   * was for the owner only (`who: owner`), so it did not reach the session.
   */
  refused?: "owner-only";
  /** When it was pressed, ms since epoch. */
  at: number;
}

/** Validates buttons from a request; throws an Error naming what is wrong. */
export function parseButtons(value: unknown): ButtonRows {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("buttons must be a list of rows, each a list of buttons");
  }
  let total = 0;
  const rows = value.map((row, r): ButtonSpec[] => {
    if (!Array.isArray(row) || row.length === 0) {
      throw new Error(`buttons row ${r + 1} must be a non-empty list of buttons`);
    }
    if (row.length > BUTTON_LIMITS.perRow) {
      throw new Error(`buttons row ${r + 1} has more than ${BUTTON_LIMITS.perRow} buttons`);
    }
    total += row.length;
    return row.map((button, b) => parseButton(button, `button ${b + 1} of row ${r + 1}`));
  });
  if (total > BUTTON_LIMITS.total) {
    throw new Error(`at most ${BUTTON_LIMITS.total} buttons under one message`);
  }
  return rows;
}

function parseButton(value: unknown, where: string): ButtonSpec {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be an object with a text`);
  }
  const button = value as Record<string, unknown>;
  const known = ["text", "label", "toast", "reply", "who", "url", "copy"];
  const unknown = Object.keys(button).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    throw new Error(`${where}: unknown field(s) ${unknown.join(", ")}`);
  }
  const text = textField(button.text, `${where} text`, BUTTON_LIMITS.text);
  const kinds = ["url", "copy"].filter((key) => button[key] !== undefined);
  if (kinds.length > 1) {
    throw new Error(`${where}: a button is a link (url) or a copy button (copy), not both`);
  }
  if (button.url !== undefined) {
    if (callbackOnly(button)) {
      throw new Error(`${where}: label, toast, reply and who are for callback buttons, not links`);
    }
    const url = textField(button.url, `${where} url`, BUTTON_LIMITS.url);
    if (!/^(https:\/\/|tg:\/\/)/i.test(url)) {
      throw new Error(`${where}: url must start with https:// or tg://`);
    }
    return { text, url };
  }
  if (button.copy !== undefined) {
    if (callbackOnly(button)) {
      throw new Error(
        `${where}: label, toast, reply and who are for callback buttons, not copy buttons`,
      );
    }
    return { text, copy: textField(button.copy, `${where} copy`, BUTTON_LIMITS.copy) };
  }
  const label =
    button.label === undefined
      ? undefined
      : textField(button.label, `${where} label`, BUTTON_LIMITS.label);
  const toast =
    button.toast === undefined
      ? undefined
      : textField(button.toast, `${where} toast`, BUTTON_LIMITS.toast);
  const reply =
    button.reply === undefined
      ? undefined
      : textField(button.reply, `${where} reply`, BUTTON_LIMITS.reply);
  const who = button.who === undefined ? undefined : parseButtonWho(button.who, `${where} who`);
  return {
    text,
    ...(label !== undefined && { label }),
    ...(toast !== undefined && { toast }),
    ...(reply !== undefined && { reply }),
    ...(who !== undefined && { who }),
  };
}

/** Whether a button sets a field only callback buttons take. */
function callbackOnly(button: Record<string, unknown>): boolean {
  return ["label", "toast", "reply", "who"].some((key) => button[key] !== undefined);
}

function textField(value: unknown, what: string, max: number): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new Error(`${what} must be a non-empty text of up to ${max} characters`);
  }
  return value;
}

/** Whether a button is a callback button (it reports presses). */
export function isCallbackButton(
  button: ButtonSpec,
): button is Extract<ButtonSpec, { label?: string }> {
  return !("url" in button) && !("copy" in button);
}
