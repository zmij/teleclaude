import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/**
 * Single-use links (docs/one-shot-links.md): a random token in a URL under
 * the bot's base path, bound to one person, for one use before it expires.
 * The upload and secret pages (drops.ts) are built on them; anything else
 * that needs a link a person uses once can be.
 *
 * Only the token's SHA-256 is stored; the token itself is never stored or
 * logged (logs show {@link shortHash}). A link is `open`, `busy` while a use
 * is under way (a second use meanwhile answers 409), then `used`; a failed
 * use puts it back to `open`. Rows stay a while after they end, so a used
 * link answers 409 and an expired one 410 rather than 404.
 */

/** Schema 65: the one-shot links (a step after the baseline, in store.ts). */
export const ONE_SHOT_LINKS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS one_shot_links (
    token_hash  TEXT    PRIMARY KEY,
    kind        TEXT    NOT NULL,     -- upload | secret
    user_id     INTEGER NOT NULL,     -- the person it is for
    chat_id     INTEGER,              -- where it was sent (a group: ephemerally)
    identity    TEXT,                 -- the session that asked (its identity), told on use
    label       TEXT    NOT NULL,
    spec        TEXT    NOT NULL,     -- JSON: the kind's own settings (a size cap, a target)
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    state       TEXT    NOT NULL,     -- open | busy | used
    used_at     INTEGER
  );
  CREATE INDEX IF NOT EXISTS one_shot_links_by_expiry ON one_shot_links (expires_at);
`;

/**
 * Schema 66: where a link's button went (the message to take it off once the
 * link is used). A link handed back to the session has none.
 */
export const ONE_SHOT_LINKS_SENT_STEP = `
  ALTER TABLE one_shot_links ADD COLUMN sent_chat_id INTEGER;
  ALTER TABLE one_shot_links ADD COLUMN sent_message_id INTEGER;
  ALTER TABLE one_shot_links ADD COLUMN sent_ephemeral_id INTEGER;
`;
/** `envoy`: the page of a question of an envoy login (Drops.mintEnvoy), for the bot's owner only. */
/** `envoy`: the page of an envoy login's question (envoy-pages in drops.ts), the bot's owner's only. */
export type OneShotKind = "upload" | "secret" | "envoy";

/** The message that carries a link's button: a message id, or an ephemeral id in a group. */
export type LinkPlace =
  | { chatId: number; messageId: number }
  | { chatId: number; ephemeralId: number; receiverId: number };

export interface OneShotLink {
  kind: OneShotKind;
  userId: number;
  chatId?: number;
  identity?: string;
  label: string;
  spec: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
  state: "open" | "busy" | "used";
  usedAt?: number;
  /** Where its button went (none when the URL was handed back). */
  sent?: LinkPlace;
}

/** A token's stored hash. */
export function hashLinkToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** What logs show of a token: the first 8 hex digits of its hash. */
export function shortHash(token: string): string {
  return hashLinkToken(token).slice(0, 8);
}

/** A new token: 32 random bytes, base64url (43 characters). */
export function newLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What a token looks like; anything else is not looked up. */
export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

interface Row {
  kind: string;
  user_id: number;
  chat_id: number | null;
  identity: string | null;
  label: string;
  spec: string;
  created_at: number;
  expires_at: number;
  state: string;
  used_at: number | null;
  sent_chat_id: number | null;
  sent_message_id: number | null;
  sent_ephemeral_id: number | null;
}

export class OneShotLinkStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  add(hash: string, link: Omit<OneShotLink, "state" | "usedAt">): void {
    this.#db
      .prepare(
        "INSERT INTO one_shot_links (token_hash, kind, user_id, chat_id, identity, label, spec, created_at, expires_at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')",
      )
      .run(
        hash,
        link.kind,
        link.userId,
        link.chatId ?? null,
        link.identity ?? null,
        link.label,
        JSON.stringify(link.spec),
        link.createdAt,
        link.expiresAt,
      );
  }

  get(hash: string): OneShotLink | undefined {
    const row = this.#db
      .prepare(
        `SELECT kind, user_id, chat_id, identity, label, spec, created_at, expires_at, state, used_at,
                sent_chat_id, sent_message_id, sent_ephemeral_id
         FROM one_shot_links WHERE token_hash = ?`,
      )
      .get(hash) as Row | undefined;
    if (row === undefined) {
      return undefined;
    }
    let spec: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.spec) as unknown;
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        spec = parsed as Record<string, unknown>;
      }
    } catch {
      spec = {};
    }
    return {
      kind: row.kind === "secret" || row.kind === "envoy" ? row.kind : "upload",
      userId: row.user_id,
      ...(row.chat_id !== null && { chatId: row.chat_id }),
      ...(row.identity !== null && { identity: row.identity }),
      label: row.label,
      spec,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      state: row.state === "used" ? "used" : row.state === "busy" ? "busy" : "open",
      ...(row.used_at !== null && { usedAt: row.used_at }),
      ...(row.sent_chat_id !== null &&
        row.sent_ephemeral_id !== null && {
          sent: {
            chatId: row.sent_chat_id,
            ephemeralId: row.sent_ephemeral_id,
            receiverId: row.user_id,
          },
        }),
      ...(row.sent_chat_id !== null &&
        row.sent_message_id !== null && {
          sent: { chatId: row.sent_chat_id, messageId: row.sent_message_id },
        }),
    };
  }

  /**
   * Links that expired unused and still have a message with their button,
   * the oldest first.
   */
  expiredPlaced(now: number, limit: number): { hash: string; link: OneShotLink }[] {
    const rows = this.#db
      .prepare(
        `SELECT token_hash FROM one_shot_links
         WHERE state = 'open' AND expires_at <= ? AND sent_chat_id IS NOT NULL
         ORDER BY expires_at LIMIT ?`,
      )
      .all(now, limit) as { token_hash: string }[];
    return rows.flatMap(({ token_hash: hash }) => {
      const link = this.get(hash);
      return link === undefined ? [] : [{ hash, link }];
    });
  }

  /** Forgets the message of a link's button (it was edited, or can't be). */
  unplace(hash: string): void {
    this.#db
      .prepare(
        "UPDATE one_shot_links SET sent_chat_id = NULL, sent_message_id = NULL, sent_ephemeral_id = NULL WHERE token_hash = ?",
      )
      .run(hash);
  }

  /** Records where the link's button went. */
  placed(hash: string, place: LinkPlace): void {
    this.#db
      .prepare(
        "UPDATE one_shot_links SET sent_chat_id = ?, sent_message_id = ?, sent_ephemeral_id = ? WHERE token_hash = ?",
      )
      .run(
        place.chatId,
        "messageId" in place ? place.messageId : null,
        "ephemeralId" in place ? place.ephemeralId : null,
        hash,
      );
  }

  /** Takes an open, unexpired link for a use: whether this caller got it. */
  claim(hash: string, now: number): boolean {
    const result = this.#db
      .prepare(
        "UPDATE one_shot_links SET state = 'busy' WHERE token_hash = ? AND state = 'open' AND expires_at > ?",
      )
      .run(hash, now);
    return Number(result.changes) === 1;
  }

  /** A use failed: the link is open again. */
  release(hash: string): void {
    this.#db
      .prepare("UPDATE one_shot_links SET state = 'open' WHERE token_hash = ? AND state = 'busy'")
      .run(hash);
  }

  /** A use succeeded: the link is used up. */
  finish(hash: string, now: number): void {
    this.#db
      .prepare("UPDATE one_shot_links SET state = 'used', used_at = ? WHERE token_hash = ?")
      .run(now, hash);
  }

  /** Forgets a link (it could not be sent). */
  remove(hash: string): void {
    this.#db.prepare("DELETE FROM one_shot_links WHERE token_hash = ?").run(hash);
  }

  /** Uses cut off by a restart: those links are open again. */
  reopenBusy(): void {
    this.#db.prepare("UPDATE one_shot_links SET state = 'open' WHERE state = 'busy'").run();
  }

  /** Links minted for a person since a time (the rate limit). */
  countSince(userId: number, since: number): number {
    const row = this.#db
      .prepare("SELECT count(*) AS n FROM one_shot_links WHERE user_id = ? AND created_at > ?")
      .get(userId, since) as { n: number };
    return row.n;
  }

  /** Forgets links that ended (expired or used) before `before`; returns how many. */
  prune(before: number): number {
    const result = this.#db
      .prepare(
        "DELETE FROM one_shot_links WHERE (expires_at <= ? AND state != 'busy') OR (state = 'used' AND used_at <= ?)",
      )
      .run(before, before);
    return Number(result.changes);
  }
}
