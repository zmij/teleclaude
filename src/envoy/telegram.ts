/**
 * The envoy's narrow view of an MTProto client (docs/design/user-login.md#the-library): what it
 * asks of one account's connection to Telegram. The real one is mtcute's (mtcute.ts), loaded
 * only in the envoy's process; tests give a fake, so nothing here reaches Telegram.
 *
 * Secrets (the api_hash, the phone number, a login code, the 2FA password) pass in as
 * {@link Secret}s and are revealed only to the library. Errors carry Telegram's error code
 * (`SESSION_REVOKED`, `FLOOD_WAIT_30`), never what was sent.
 */
import type { Secret } from "../shared/config.js";
import type { HistoryMessage, LoginAsk } from "../shared/envoy.js";

/** The account's own user. */
export interface TelegramUser {
  id: number;
  /** Its username, when it has one: the account is named after it once logged in. */
  username?: string;
}

/** A call Telegram answered with an error: its code only (`SESSION_PASSWORD_NEEDED`, `FLOOD_WAIT_30`). */
export class TelegramCallError extends Error {
  override name = "TelegramCallError";

  constructor(readonly code: string) {
    super(`Telegram answered ${code}`);
  }
}

/** The code a peer that can't be used fails with (a block and report's, a backfill's chat). */
export const UNKNOWN_PEER = "UNKNOWN_PEER";

/**
 * A chat whose peer (its access hash) the library's session storage doesn't have: the chat can't
 * be read, and nothing is fetched to learn it (docs/envoy.md#backfill).
 */
export class UnknownPeerError extends Error {
  override name = "UnknownPeerError";

  constructor(readonly chatId: number) {
    super(
      `the account's session doesn't know chat ${chatId} yet (no access hash stored), and the envoy looks nobody up: open the chat in the account's Telegram app, or have the person write, then try again`,
    );
  }
}

/** Telegram's error code of a failure, when it is one ({@link TelegramCallError}). */
export function telegramCode(error: unknown): string | undefined {
  return error instanceof TelegramCallError ? error.code : undefined;
}

/** What a login asks of the person, through the envoy (no code passes a chat). */
export interface LoginPrompts {
  /** Show this `tg://login` link as a QR code until `expires` (ms since the epoch). */
  qr(url: string, expires: number): void;
  /**
   * Ask the person: the phone number, the code Telegram sent (`hint`: how it was sent), the 2FA
   * password (`hint`: its hint). `retry`: the last answer was wrong.
   */
  ask(ask: Exclude<LoginAsk, "api-hash">, hint?: string, retry?: boolean): Promise<Secret>;
  /** Aborted when the login is cancelled. */
  signal: AbortSignal;
}

/**
 * One MTProto call as the envoy traces it: begun before the call goes out, told of the flood
 * waits the library sleeps through, ended with its outcome (`ok`, or Telegram's error code).
 */
export interface CallRecord {
  floodWait(seconds: number): void;
  end(outcome: string): void;
}

/** Traces each MTProto call (`method`: the TL method's name, such as `users.getFullUser`). */
export type CallTracer = (method: string) => CallRecord;

/** A synchronous SQLite database, as better-sqlite3 and node:sqlite both are. */
export interface SqlDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqlStatement;
}

export interface SqlStatement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

/** Which page of a chat's history: see {@link TelegramClient.history}. */
export interface HistoryPageQuery {
  beforeId?: number;
  afterId?: number;
  /** How many messages Telegram is asked for. */
  limit: number;
}

/** A page of a chat's history. */
export interface HistoryPage {
  /** Newest first, without service messages. */
  messages: HistoryMessage[];
  /** The oldest message id of the page, service messages counted; none: an empty page. */
  oldestId?: number;
  /** When it was sent, ms since the epoch. */
  oldestAt?: number;
  /** Telegram has more after this page. */
  more: boolean;
}

/** One account's MTProto client. */
export interface TelegramClient {
  /**
   * The user it is logged in as (`users.getFullUser` of itself); rejects with a
   * {@link TelegramCallError} when Telegram refuses (`AUTH_KEY_UNREGISTERED` when it isn't
   * logged in or the session was ended).
   */
  me(): Promise<TelegramUser>;
  /** The QR login flow; resolves once logged in. */
  loginQr(prompts: LoginPrompts): Promise<TelegramUser>;
  /** The phone, code and (if the account has one) 2FA password flow; never signs up a new account. */
  loginPhone(prompts: LoginPrompts): Promise<TelegramUser>;
  /** `auth.logOut`: the session ends on Telegram's side. */
  logOut(): Promise<void>;
  /**
   * A page of a private chat's history (`messages.getHistory`), newest first: older than
   * `beforeId` (none: from the newest), newer than `afterId` (none: down to the first). The chat
   * is the other user's id, its peer taken from the library's own session storage only: a peer
   * it doesn't have rejects with {@link UnknownPeerError}, and nothing is fetched to learn it.
   * Service messages are left out of `messages`.
   */
  history(chatId: number, page: HistoryPageQuery): Promise<HistoryPage>;
  /**
   * Downloads a message's file into `file`, created (never replaced) mode 600: its photo (the
   * largest size), document, video, audio, voice or video note, animation or sticker; rejects
   * when the message has none such. Resolves to its MIME type and file name as Telegram reports
   * them (the name for display only, never a path).
   */
  downloadMedia(
    chatId: number,
    messageId: number,
    file: string,
  ): Promise<{ mime?: string; fileName?: string }>;
  /**
   * Whether the library's own session storage has a user's peer (its access hash), with no call
   * to Telegram: what a block and report needs (docs/design/spam-filter.md#the-request).
   */
  knowsUser(userId: number): Promise<boolean>;
  /**
   * `messages.getMessages` of one message by its id alone (`inputMessageID`: a private chat's
   * message ids are the account's own, the ids chat automation gives the bot): true when it is a
   * message of the private chat with this user, whose peer the library then stores from the
   * answer's users; false when it is no such message (nothing is stored). The first lookup
   * decision 23 of docs/design/spam-filter.md allows, by the flagged message, for a block and
   * report's chat the session doesn't know.
   */
  resolveByMessage(userId: number, messageId: number): Promise<boolean>;
  /**
   * `contacts.resolveUsername`: the id of the user the username belongs to now (the library
   * stores its peer), or undefined when it names no user. The lookup decision 23 of
   * docs/design/spam-filter.md allows where no flagged message finds the user.
   */
  resolveUsername(username: string): Promise<number | undefined>;
  /**
   * The rest act on the owner's private chat with a user, its peer from the library's storage
   * only (a peer it doesn't have rejects with {@link UnknownPeerError}; one that isn't a user's
   * rejects too).
   *
   * `messages.getPeerSettings`: whether Telegram still offers a spam report for the chat
   * (`report_spam`: a new incoming chat).
   */
  peerSettings(userId: number): Promise<{ reportSpam: boolean }>;
  /** `messages.reportSpam`: reports a new incoming chat for spam. */
  reportSpam(userId: number): Promise<void>;
  /** `account.reportPeer` with `inputReportReasonSpam` and an empty comment. */
  reportPeerSpam(userId: number): Promise<void>;
  /** `contacts.block`. */
  block(userId: number): Promise<void>;
  /** `contacts.unblock`. */
  unblock(userId: number): Promise<void>;
  /** `messages.deleteHistory` of the whole chat (`max_id` 0); `revoke`: for both sides. */
  deleteHistory(userId: number, revoke: boolean): Promise<void>;
  /** The account's database (the library's own): the envoy's cache keeps its tables there. */
  database(): Promise<SqlDatabase>;
  /** Closes the connection and the database. */
  close(): Promise<void>;
}

export interface TelegramClientOptions {
  apiId: number;
  apiHash: Secret;
  /** The account's SQLite database file. */
  database: string;
  calls: CallTracer;
  log(line: string): void;
}

/** Makes an account's client: the library, loaded. */
export interface TelegramLibrary {
  open(options: TelegramClientOptions): TelegramClient;
}
