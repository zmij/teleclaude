import { randomBytes } from "node:crypto";
import type { DatabaseSync, StatementSync } from "node:sqlite";

/**
 * Interactive inline cards (docs/inline.md#interactive-cards): callback
 * buttons under a message a code command's inline result posted, in any chat,
 * the bot a member of it or not.
 *
 * A press on such a message carries only its `inline_message_id` and the
 * button's callback data: no chat, no message. When the answer is given, the
 * result isn't posted yet and has no `inline_message_id` (and feedback,
 * which would tell it, may be off), so the callback data itself names the
 * button: an opaque random token, looked up here, that says which command, with
 * which label, for whose card. Telegram input is untrusted, so the token
 * can't be made up: 128 random bits, nothing derived from what it stands for.
 *
 * The card itself (by its `inline_message_id`) is tied to its command and
 * poster on its first press or its inline-chosen run, whichever comes first;
 * a token of another command or another poster is refused on it after that,
 * so a token copied off one card can't drive another.
 *
 * Schema 87.
 */
export const INLINE_CARDS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS inline_buttons (
    token      TEXT PRIMARY KEY,   -- the callback data, without its prefix
    command    TEXT NOT NULL,
    label      TEXT NOT NULL,      -- the handler's label (default its text)
    text       TEXT NOT NULL,
    toast      TEXT NOT NULL DEFAULT '',
    poster     INTEGER NOT NULL,   -- whose query the answer was: who posts the card
    result     TEXT NOT NULL DEFAULT '', -- the inline result's id ('' for none)
    created_at INTEGER NOT NULL,
    used_at    INTEGER NOT NULL    -- last answered with or pressed: kept for the retention from it
  );
  CREATE UNIQUE INDEX IF NOT EXISTS inline_buttons_by_meaning
    ON inline_buttons (command, poster, result, label, text, toast);
  CREATE TABLE IF NOT EXISTS inline_cards (
    inline_message_id TEXT PRIMARY KEY,
    command    TEXT NOT NULL,
    poster     INTEGER NOT NULL,
    result     TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    used_at    INTEGER NOT NULL
  );
`;

/** The callback data prefix of an inline card's button. */
export const INLINE_CARD_PREFIX = "ic:";

/** 16 random bytes, base64url: 22 characters. */
const TOKEN_PATTERN = /^ic:([A-Za-z0-9_-]{22})$/;

/** A callback button under an inline card, as kept. */
export interface InlineCardButton {
  token: string;
  command: string;
  label: string;
  text: string;
  toast?: string;
  poster: number;
  result?: string;
}

/** A posted card, tied to its command and poster. */
export interface InlineCard {
  inlineMessageId: string;
  command: string;
  poster: number;
  result?: string;
}

/** What a button stands for, when it is minted. */
export interface InlineButtonMeaning {
  command: string;
  label: string;
  text: string;
  toast?: string;
  poster: number;
  result?: string;
}

interface ButtonRow {
  token: string;
  command: string;
  label: string;
  text: string;
  toast: string;
  poster: number;
  result: string;
}

interface CardRow {
  inline_message_id: string;
  command: string;
  poster: number;
  result: string;
}

export class InlineCardStore {
  readonly #find: StatementSync;
  readonly #insert: StatementSync;
  readonly #touchButton: StatementSync;
  readonly #button: StatementSync;
  readonly #card: StatementSync;
  readonly #bind: StatementSync;
  readonly #touchCard: StatementSync;
  readonly #pruneButtons: StatementSync;
  readonly #pruneCards: StatementSync;

  constructor(db: DatabaseSync) {
    this.#find = db.prepare(
      `SELECT token FROM inline_buttons
       WHERE command = ? AND poster = ? AND result = ? AND label = ? AND text = ? AND toast = ?`,
    );
    this.#insert = db.prepare(
      `INSERT INTO inline_buttons (token, command, label, text, toast, poster, result, created_at,
                                   used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.#touchButton = db.prepare("UPDATE inline_buttons SET used_at = ? WHERE token = ?");
    this.#button = db.prepare(
      "SELECT token, command, label, text, toast, poster, result FROM inline_buttons WHERE token = ?",
    );
    this.#card = db.prepare(
      "SELECT inline_message_id, command, poster, result FROM inline_cards WHERE inline_message_id = ?",
    );
    this.#bind = db.prepare(
      `INSERT INTO inline_cards (inline_message_id, command, poster, result, created_at, used_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (inline_message_id) DO UPDATE SET used_at = excluded.used_at`,
    );
    this.#touchCard = db.prepare("UPDATE inline_cards SET used_at = ? WHERE inline_message_id = ?");
    this.#pruneButtons = db.prepare("DELETE FROM inline_buttons WHERE used_at < ?");
    this.#pruneCards = db.prepare("DELETE FROM inline_cards WHERE used_at < ?");
  }

  /**
   * The callback data for a button: the same token for the same meaning (an
   * answer is given again on every keystroke), a new random one otherwise.
   */
  mint(meaning: InlineButtonMeaning, at = Date.now()): string {
    const key = [
      meaning.command,
      meaning.poster,
      meaning.result ?? "",
      meaning.label,
      meaning.text,
      meaning.toast ?? "",
    ] as const;
    const found = this.#find.get(...key) as { token: string } | undefined;
    if (found !== undefined) {
      this.#touchButton.run(at, found.token);
      return `${INLINE_CARD_PREFIX}${found.token}`;
    }
    const token = randomBytes(16).toString("base64url");
    this.#insert.run(
      token,
      meaning.command,
      meaning.label,
      meaning.text,
      meaning.toast ?? "",
      meaning.poster,
      meaning.result ?? "",
      at,
      at,
    );
    return `${INLINE_CARD_PREFIX}${token}`;
  }

  /** The button a press's callback data names; undefined for anything else (data is untrusted). */
  button(data: string | undefined, at = Date.now()): InlineCardButton | undefined {
    const match = TOKEN_PATTERN.exec(data ?? "");
    if (match === null) {
      return undefined;
    }
    const row = this.#button.get(match[1] as string) as ButtonRow | undefined;
    if (row === undefined) {
      return undefined;
    }
    this.#touchButton.run(at, row.token);
    return {
      token: row.token,
      command: row.command,
      label: row.label,
      text: row.text,
      ...(row.toast !== "" && { toast: row.toast }),
      poster: row.poster,
      ...(row.result !== "" && { result: row.result }),
    };
  }

  /** A posted card, once tied to its command. */
  card(inlineMessageId: string): InlineCard | undefined {
    const row = this.#card.get(inlineMessageId) as CardRow | undefined;
    return row === undefined
      ? undefined
      : {
          inlineMessageId: row.inline_message_id,
          command: row.command,
          poster: row.poster,
          ...(row.result !== "" && { result: row.result }),
        };
  }

  /**
   * Ties a card to its command and poster, unless it is tied already (then
   * only its use is noted); returns the card as kept.
   */
  bind(card: InlineCard, at = Date.now()): InlineCard {
    this.#bind.run(card.inlineMessageId, card.command, card.poster, card.result ?? "", at, at);
    return this.card(card.inlineMessageId) ?? card;
  }

  /** Notes a card's use, so it is kept for the retention from now. */
  touch(inlineMessageId: string, at = Date.now()): void {
    this.#touchCard.run(at, inlineMessageId);
  }

  /** Forgets buttons and cards nobody used since `before`. */
  pruneBefore(before: number): void {
    this.#pruneButtons.run(before);
    this.#pruneCards.run(before);
  }
}
