/**
 * The envoy's audit log (docs/design/user-login.md#audit): one JSON line per action on an account,
 * in the account's folder (`audit.jsonl`, mode 600). Ids, methods and outcomes only: never a
 * message's text, a phone number, a code, a password or a key.
 */

/** Who asked for an action. */
export type AuditBy =
  /** The owner on the host: `teleclaude envoy` in a terminal. */
  | { kind: "host" }
  /** The envoy itself (an account's start, a revocation it saw). */
  | { kind: "envoy" }
  /**
   * A bot, for its owner or one of its sessions (the uses, later). `press` and `userId`: the
   * owner's press a spam flag's block and report came from (a callback query's id, and who).
   */
  | {
      kind: "bot";
      bot: string;
      identity?: string;
      role?: string;
      press?: string;
      userId?: number;
    };

export interface AuditEntry {
  /** ISO time. */
  at: string;
  account: string;
  /** What was done: `login`, `logout`, `revoked`, `add`, `add-bot`, `rename`, `merge`, or an MTProto method (`messages.getHistory`). */
  action: string;
  /** A rename's or a merge's account names: the old one, and the new one (or the one merged into). */
  from?: string;
  to?: string;
  /** How a login went: `qr` or `phone`. */
  method?: string;
  /** A chat's id and the message ids, for reads and writes; a read's count and id range. */
  chatId?: number;
  messageIds?: number[];
  count?: number;
  range?: [number, number];
  by: AuditBy;
  /** `done`, `refused`, `flood-waited`, `cancelled`, `failed`, or Telegram's error code. */
  outcome: string;
}

/** Appends one entry to a file (made mode 600). */
export type AuditAppend = (file: string, line: string) => Promise<void>;

/** One line of the log. */
export function auditLine(entry: AuditEntry): string {
  return `${JSON.stringify(entry)}\n`;
}
