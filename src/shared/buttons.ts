/**
 * Buttons under a bot message (Telegram's inline keyboard), as a session asks
 * for them. A callback button carries the session's own label; Telegram only
 * ever sees a short id the switchboard maps back to it, so a press can never pass
 * the session text it did not write.
 */

import { CUSTOM_EMOJI_ID } from "./format.js";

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

/**
 * What an Approve button the core sent before GitHub moved into its extension
 * approves (a stored button's label): pull request `pr` of `repo` at `sha`,
 * through the GitHub sign-in made in `app`. Its presses go to the GitHub
 * extension; new ones are that extension's own (`github_post_approve`).
 */
export interface ApproveTarget {
  /** owner/name, lower-case. */
  repo: string;
  pr: number;
  app: string;
  sha: string;
}

/**
 * A button's colour, as Telegram takes it (Bot API 9.4): `danger` (red),
 * `success` (green) or `primary` (blue); none leaves the app's own.
 */
export type ButtonStyle = "danger" | "success" | "primary";

export const BUTTON_STYLES: readonly ButtonStyle[] = ["danger", "success", "primary"];

/**
 * How a button looks, on any kind of button: a custom emoji shown before its
 * text (`icon`, the emoji's id) and its colour (`style`). Telegram shows the
 * icon only for bots with a username bought on Fragment, or in messages the
 * bot sends itself when its owner has Telegram Premium.
 */
export interface ButtonLook {
  /** A custom emoji's id (digits), shown before the text. */
  icon?: string;
  style?: ButtonStyle;
}

/**
 * Validates a button's `icon` and `style` (either may be absent); throws an
 * Error naming what is wrong. `where` names the button.
 */
export function parseButtonLook(button: Record<string, unknown>, where: string): ButtonLook {
  const look: ButtonLook = {};
  if (button.icon !== undefined) {
    if (typeof button.icon !== "string" || !CUSTOM_EMOJI_ID.test(button.icon)) {
      throw new Error(`${where}: icon must be a custom emoji's id, its digits as text`);
    }
    look.icon = button.icon;
  }
  if (button.style !== undefined) {
    if (
      typeof button.style !== "string" ||
      !(BUTTON_STYLES as readonly string[]).includes(button.style)
    ) {
      throw new Error(`${where}: style must be ${BUTTON_STYLES.join(", ")}`);
    }
    look.style = button.style as ButtonStyle;
  }
  return look;
}

/** A button's look as Telegram's InlineKeyboardButton fields. */
export function buttonLookFields(look: ButtonLook): {
  icon_custom_emoji_id?: string;
  style?: ButtonStyle;
} {
  return {
    ...(look.icon !== undefined && { icon_custom_emoji_id: look.icon }),
    ...(look.style !== undefined && { style: look.style }),
  };
}

/**
 * One button: a callback (the default), a link, a copy-to-clipboard button, or
 * an app button (`app`: an app's id), which opens that Mini App. Any of them
 * may have an icon and a style.
 */
export type ButtonSpec = ButtonLook &
  (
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
    | { text: string; copy: string }
    | { text: string; app: string }
  );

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
  const known = ["text", "label", "toast", "reply", "who", "url", "copy", "app", "icon", "style"];
  const unknown = Object.keys(button).filter((key) => !known.includes(key));
  if (button.approve !== undefined) {
    throw new Error(`${where}: Approve buttons are posted by the GitHub extension's post_approve`);
  }
  if (unknown.length > 0) {
    throw new Error(`${where}: unknown field(s) ${unknown.join(", ")}`);
  }
  const text = textField(button.text, `${where} text`, BUTTON_LIMITS.text);
  const look = parseButtonLook(button, where);
  const kinds = ["url", "copy", "app"].filter((key) => button[key] !== undefined);
  if (kinds.length > 1) {
    throw new Error(
      `${where}: a button is one of a link (url), a copy button (copy) or an app button (app)`,
    );
  }
  if (button.app !== undefined) {
    if (callbackOnly(button)) {
      throw new Error(
        `${where}: label, toast, reply and who are for callback buttons, not app buttons`,
      );
    }
    if (typeof button.app !== "string" || !APP_ID.test(button.app)) {
      throw new Error(`${where}: app must be an app's id (3-40 of a-z, 0-9 and -)`);
    }
    return { text, app: button.app, ...look };
  }
  if (button.url !== undefined) {
    if (callbackOnly(button)) {
      throw new Error(`${where}: label, toast, reply and who are for callback buttons, not links`);
    }
    const url = textField(button.url, `${where} url`, BUTTON_LIMITS.url);
    if (!/^(https:\/\/|tg:\/\/)/i.test(url)) {
      throw new Error(`${where}: url must start with https:// or tg://`);
    }
    return { text, url, ...look };
  }
  if (button.copy !== undefined) {
    if (callbackOnly(button)) {
      throw new Error(
        `${where}: label, toast, reply and who are for callback buttons, not copy buttons`,
      );
    }
    return {
      text,
      copy: textField(button.copy, `${where} copy`, BUTTON_LIMITS.copy),
      ...look,
    };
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
    ...look,
  };
}

/**
 * An Approve button's target as the store keeps it (the button's label):
 * `approve:<app>:<owner/name>#<pr>@<sha>`.
 */
export function approveLabel(target: ApproveTarget): string {
  return `approve:${target.app}:${target.repo}#${target.pr}@${target.sha}`;
}

/** Reads back {@link approveLabel}; undefined for anything else. */
export function parseApproveLabel(label: string): ApproveTarget | undefined {
  const match =
    /^approve:([a-z][a-z0-9-]{2,39}):([a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100})#([1-9][0-9]{0,9})@([0-9a-f]{40}|[0-9a-f]{64})$/.exec(
      label,
    );
  if (match === null) {
    return undefined;
  }
  const [, app = "", repo = "", pr = "", sha = ""] = match;
  return { app, repo, pr: Number(pr), sha };
}

/** An app's id, as `checkAppId` (shared/apps.ts) takes it. */
const APP_ID = /^[a-z][a-z0-9-]{2,39}$/;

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
  return !("url" in button) && !("copy" in button) && !("app" in button);
}

/** Whether a button is an app button (it opens a Mini App). */
export function isAppButton(button: ButtonSpec): button is Extract<ButtonSpec, { app: string }> {
  return "app" in button;
}
