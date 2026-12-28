/**
 * The envoy's MTProto client on mtcute (`@mtcute/node`, docs/design/user-login.md#the-library):
 * its SQLite storage in the account's database, no update stream (the live feed is deferred), and
 * a middleware that traces each call (its method, its outcome as Telegram's error code, the flood
 * waits the library slept through) before the library's own (flood waiter, internal errors) with
 * their defaults.
 *
 * Not covered by tests (they never reach Telegram): the fake in envoy.test.ts stands in for it.
 * Secrets are revealed only here, into the library's calls.
 */
import { open, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { Message, Peer, tl } from "@mtcute/node";
import type { HistoryMessage, HistoryNote } from "../shared/envoy.js";
import type { MtcuteModule } from "./library.js";
import {
  type CallRecord,
  type HistoryPage,
  type HistoryPageQuery,
  type LoginPrompts,
  type SqlDatabase,
  TelegramCallError,
  type TelegramClient,
  type TelegramClientOptions,
  type TelegramLibrary,
  type TelegramUser,
  UnknownPeerError,
} from "./telegram.js";

/** Telegram's error code without its number (`FLOOD_WAIT_30`: `FLOOD_WAIT`), for a span. */
export function errorCodeName(message: string): string {
  return (
    message
      .replace(/_\d+$/, "")
      .replace(/[^A-Z0-9_]/g, "")
      .slice(0, 64) || "UNKNOWN"
  );
}

/** The seconds of a `FLOOD_WAIT_X` (and its kin); undefined for other errors. */
export function floodWaitSeconds(message: string): number | undefined {
  const match =
    /^(?:FLOOD_WAIT|FLOOD_PREMIUM_WAIT|FLOOD_TEST_PHONE_WAIT|SLOWMODE_WAIT)_(\d+)$/.exec(message);
  return match === null ? undefined : Number(match[1]);
}

/** The fields mtcute moves a code's number into, by the `%d` it leaves in the text. */
const NUMBER_FIELDS = ["seconds", "newDc", "dc", "codeLength", "duration"] as const;

/**
 * An mtcute RPC error's code, by its shape (`code`, `text`): the class isn't shared across
 * bundles. mtcute rewrites a code with a number in it (`FLOOD_WAIT_28`) to a pattern
 * (`FLOOD_WAIT_%d`) and keeps the number in a field (`seconds`): the number goes back in, so the
 * code reads as Telegram sent it. One whose number is missing reads `X` there, never `%d`.
 */
export function rpcText(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const fields = error as Record<string, unknown>;
  const { code, text } = fields;
  if (typeof code !== "number" || typeof text !== "string") {
    return undefined;
  }
  if (!text.includes("%d")) {
    return text;
  }
  const number = NUMBER_FIELDS.map((field) => fields[field]).find(
    (value): value is number => typeof value === "number" && Number.isSafeInteger(value),
  );
  return text.replaceAll("%d", number === undefined ? "X" : String(number));
}

/** A library failure as the envoy knows it: Telegram's code, or the error as it was. */
function mapped(error: unknown): unknown {
  const text = rpcText(error);
  return text === undefined ? error : new TelegramCallError(text);
}

function isRpcErrorResult(value: unknown): value is { errorMessage: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { _?: unknown })._ === "mt_rpc_error" &&
    typeof (value as { errorMessage?: unknown }).errorMessage === "string"
  );
}

/** A user's peer, as a message names it: its name, username and bot flag. */
function userOf(peer: Peer): { name?: string; username?: string; bot?: boolean } {
  const name = peer.displayName;
  const username = peer.username;
  return {
    ...(name !== "" && { name }),
    ...(username !== null && { username }),
    ...(peer.type === "user" && { bot: peer.isBot }),
  };
}

/** The account's own user: its id, and its username when it has one (the account's name). */
function userOfMe(user: { id: number; username: string | null }): TelegramUser {
  return { id: user.id, ...(user.username !== null && { username: user.username }) };
}

/** A message's kind, as secretary mode names kinds (MESSAGE_KINDS), from its media. */
export function kindOfMedia(
  media: { type: string; isRound?: boolean; isAnimation?: boolean } | null,
): string {
  if (media === null || media.type === "webpage") {
    return "text";
  }
  switch (media.type) {
    case "video":
      return media.isRound === true
        ? "video_note"
        : media.isAnimation === true
          ? "animation"
          : "video";
    case "live_location":
      return "location";
    case "todo":
      return "checklist";
    case "photo":
    case "voice":
    case "audio":
    case "document":
    case "sticker":
    case "location":
    case "venue":
    case "contact":
    case "poll":
    case "dice":
    case "story":
      return media.type;
    default:
      return "other";
  }
}

/** A fetched message of a private chat, as the envoy tells it. */
function historyMessageOf(chatId: number, message: Message): HistoryMessage {
  const media = message.media;
  const kind = kindOfMedia(media as Parameters<typeof kindOfMedia>[0]);
  const chat = userOf(message.chat);
  const sender = message.sender;
  const edited = message.editDate;
  let note: HistoryNote | undefined;
  if (media !== null && (kind === "voice" || kind === "video_note")) {
    const file = media as { duration?: number; fileSize?: number; mimeType?: string };
    note = {
      kind,
      ...(typeof file.duration === "number" && { duration: Math.round(file.duration) }),
      ...(typeof file.fileSize === "number" && { size: file.fileSize }),
      ...(typeof file.mimeType === "string" && file.mimeType !== "" && { mime: file.mimeType }),
    };
  }
  return {
    chatId,
    messageId: message.id,
    at: message.date.getTime(),
    outgoing: message.isOutgoing,
    ...(chat.name !== undefined && { chatName: chat.name }),
    ...(chat.username !== undefined && { chatUsername: chat.username }),
    ...(chat.bot !== undefined && { chatBot: chat.bot }),
    from: { id: sender.id, ...userOf(sender) },
    kind,
    text: message.text,
    ...(edited !== null && { editedAt: edited.getTime() }),
    ...(note !== undefined && { note }),
  };
}

class MtcuteClient implements TelegramClient {
  readonly #tg: InstanceType<MtcuteModule["TelegramClient"]>;
  readonly #storage: InstanceType<MtcuteModule["SqliteStorage"]>;
  #connected: Promise<void> | undefined;
  constructor(mtcute: MtcuteModule, options: TelegramClientOptions) {
    const records = new WeakMap<object, CallRecord>();
    const trace = async (
      ctx: { request: { _: string } },
      next: (ctx: { request: { _: string } }) => Promise<unknown>,
    ): Promise<unknown> => {
      const record = options.calls(ctx.request._);
      records.set(ctx, record);
      try {
        const result = await next(ctx);
        if (isRpcErrorResult(result)) {
          const seconds = floodWaitSeconds(result.errorMessage);
          if (seconds !== undefined) {
            record.floodWait(seconds);
          }
          record.end(errorCodeName(result.errorMessage));
        } else {
          record.end("ok");
        }
        return result;
      } catch (error) {
        record.end((error as Error).name ?? "Error");
        throw error;
      }
    };
    this.#storage = new mtcute.SqliteStorage(options.database);
    this.#tg = new mtcute.TelegramClient({
      apiId: options.apiId,
      apiHash: options.apiHash.reveal(),
      storage: this.#storage,
      // The live feed of the account's updates is deferred (docs/design/user-login.md#decided).
      disableUpdates: true,
      network: {
        middlewares: [
          trace as never,
          ...mtcute.networkMiddlewares.basic({
            floodWaiter: {
              // The wait goes on the call's span (and not to the console).
              onBeforeWait: (ctx, seconds) => records.get(ctx)?.floodWait(seconds),
            },
          }),
        ],
      },
    });
  }

  #connect(): Promise<void> {
    this.#connected ??= this.#tg.connect().catch((error: unknown) => {
      this.#connected = undefined;
      throw mapped(error);
    });
    return this.#connected;
  }

  async me(): Promise<TelegramUser> {
    await this.#connect();
    try {
      const user = await this.#tg.getMe();
      return userOfMe(user);
    } catch (error) {
      throw mapped(error);
    }
  }

  async #password(prompts: LoginPrompts, retry: boolean): Promise<string> {
    const hint = await this.#tg.getPasswordHint().catch(() => null);
    const answer = await prompts.ask("password", hint ?? undefined, retry);
    return answer.reveal();
  }

  async loginQr(prompts: LoginPrompts): Promise<TelegramUser> {
    await this.#connect();
    let retry = false;
    try {
      const user = await this.#tg.signInQr({
        onUrlUpdated: (url, expires) => prompts.qr(url, expires.getTime()),
        password: () => this.#password(prompts, retry),
        invalidPasswordCallback: () => {
          retry = true;
        },
        abortSignal: prompts.signal,
      });
      return userOfMe(user);
    } catch (error) {
      throw mapped(error);
    }
  }

  async loginPhone(prompts: LoginPrompts): Promise<TelegramUser> {
    await this.#connect();
    const signal = prompts.signal;
    const phone = (await prompts.ask("phone")).reveal();
    const sent = await this.#tg.sendCode({ phone, abortSignal: signal }).catch((error: unknown) => {
      throw mapped(error);
    });
    if (!("phoneCodeHash" in sent)) {
      // Logged in already by a future auth token.
      return userOfMe(sent);
    }
    let retry = false;
    for (;;) {
      const code = (await prompts.ask("code", sent.type, retry)).reveal();
      try {
        const user = await this.#tg.signIn({
          phone,
          phoneCodeHash: sent.phoneCodeHash,
          phoneCode: code,
          abortSignal: signal,
        });
        return userOfMe(user);
      } catch (error) {
        const text = rpcText(error);
        if (text === "PHONE_CODE_INVALID") {
          retry = true;
          continue;
        }
        if (text === "SESSION_PASSWORD_NEEDED") {
          break;
        }
        throw mapped(error);
      }
    }
    retry = false;
    for (;;) {
      const password = await this.#password(prompts, retry);
      try {
        const user = await this.#tg.checkPassword({ password, abortSignal: signal });
        return userOfMe(user);
      } catch (error) {
        if (rpcText(error) === "PASSWORD_HASH_INVALID") {
          retry = true;
          continue;
        }
        throw mapped(error);
      }
    }
  }

  async logOut(): Promise<void> {
    await this.#connect();
    try {
      await this.#tg.logOut();
    } catch (error) {
      throw mapped(error);
    }
  }

  /**
   * The chat's peer from the library's own session storage, with no call to Telegram: what the
   * account met before (a chat, a message, a contact the library stored). A peer it doesn't have
   * fails the chat ({@link UnknownPeerError}); nothing is fetched to learn it (no chat list, no
   * `users.getUsers`, no username lookup). A block and report's one targeted lookup is a call of
   * its own ({@link resolveByMessage}, {@link resolveUsername}), made before this.
   */
  async #peer(chatId: number): Promise<tl.TypeInputPeer> {
    let peer: tl.TypeInputPeer | null;
    try {
      peer = await this.#tg.storage.peers.getById(chatId);
    } catch (error) {
      throw mapped(error);
    }
    if (peer === null) {
      throw new UnknownPeerError(chatId);
    }
    return peer;
  }

  async history(chatId: number, query: HistoryPageQuery): Promise<HistoryPage> {
    await this.#connect();
    const peer = await this.#peer(chatId);
    try {
      const page = await this.#tg.getHistory(peer, {
        limit: query.limit,
        ...(query.beforeId !== undefined && { offset: { id: query.beforeId, date: 0 } }),
        ...(query.afterId !== undefined && { minId: query.afterId }),
      });
      const oldest = page.at(-1);
      return {
        messages: page
          .filter((message) => message.action === null)
          .map((message) => historyMessageOf(chatId, message)),
        ...(oldest !== undefined && { oldestId: oldest.id, oldestAt: oldest.date.getTime() }),
        more: page.length > 0 && page.next !== undefined,
      };
    } catch (error) {
      throw mapped(error);
    }
  }

  async downloadMedia(
    chatId: number,
    messageId: number,
    file: string,
  ): Promise<{ mime?: string; fileName?: string }> {
    await this.#connect();
    const peer = await this.#peer(chatId);
    let media: Message["media"];
    try {
      const [message] = await this.#tg.getMessages(peer, [messageId]);
      media = message?.media ?? null;
    } catch (error) {
      throw mapped(error);
    }
    if (
      media === null ||
      !(
        media.type === "photo" ||
        media.type === "document" ||
        media.type === "video" ||
        media.type === "audio" ||
        media.type === "voice" ||
        media.type === "sticker"
      )
    ) {
      throw new Error(`message ${messageId} in chat ${chatId} has no file to download`);
    }
    // A photo downloads as its largest size; Telegram gives photos no MIME type.
    const described = media as { mimeType?: unknown; fileName?: unknown };
    const mime =
      media.type === "photo"
        ? "image/jpeg"
        : typeof described.mimeType === "string" && described.mimeType !== ""
          ? described.mimeType
          : undefined;
    const fileName =
      typeof described.fileName === "string" && described.fileName !== ""
        ? described.fileName
        : undefined;
    // Created, never replaced (a file already there, a link included, refuses).
    const out = await open(file, "wx", 0o600);
    try {
      await pipeline(this.#tg.downloadAsNodeStream(media), out.createWriteStream());
    } catch (error) {
      await rm(file, { force: true });
      throw mapped(error);
    } finally {
      await out.close().catch(() => undefined);
    }
    return {
      ...(mime !== undefined && { mime }),
      ...(fileName !== undefined && { fileName }),
    };
  }

  /** A user's peer from the library's storage only (see {@link #peer}); another kind is refused. */
  async #userPeer(userId: number): Promise<tl.TypeInputPeer> {
    const peer = await this.#peer(userId);
    if (peer._ !== "inputPeerUser") {
      throw new Error(`chat ${userId} is not a private chat with a user`);
    }
    return peer;
  }

  /** A raw call, its error mapped to Telegram's code. */
  async #call<T>(work: () => Promise<T>): Promise<T> {
    await this.#connect();
    try {
      return await work();
    } catch (error) {
      throw mapped(error);
    }
  }

  async knowsUser(userId: number): Promise<boolean> {
    await this.#connect();
    try {
      const peer = await this.#tg.storage.peers.getById(userId);
      return peer?._ === "inputPeerUser";
    } catch (error) {
      throw mapped(error);
    }
  }

  async resolveByMessage(userId: number, messageId: number): Promise<boolean> {
    return this.#call(async () => {
      // No peer: a private chat's message is asked by its id in the account's own message box.
      const got = await this.#tg.call({
        _: "messages.getMessages",
        id: [{ _: "inputMessageID", id: messageId }],
      });
      if (got._ === "messages.messagesNotModified") {
        return false;
      }
      const message = got.messages.find((each) => each.id === messageId);
      if (
        message === undefined ||
        message._ === "messageEmpty" ||
        message.peerId?._ !== "peerUser" ||
        message.peerId.userId !== userId
      ) {
        // Another chat's message (or none): its users are not taken.
        return false;
      }
      // Stored as the library stores what it meets, so the calls after it find the peer.
      await this.#tg.storage.peers.updatePeersFrom(got);
      const peer = await this.#tg.storage.peers.getById(userId);
      return peer?._ === "inputPeerUser";
    });
  }

  async resolveUsername(username: string): Promise<number | undefined> {
    return this.#call(async () => {
      const resolved = await this.#tg.call({ _: "contacts.resolveUsername", username });
      // Stored as the library stores what it meets, so the calls after it find the peer.
      await this.#tg.storage.peers.updatePeersFrom(resolved);
      return resolved.peer._ === "peerUser" ? resolved.peer.userId : undefined;
    });
  }

  async peerSettings(userId: number): Promise<{ reportSpam: boolean }> {
    const peer = await this.#userPeer(userId);
    return this.#call(async () => {
      const got = await this.#tg.call({ _: "messages.getPeerSettings", peer });
      return { reportSpam: got.settings.reportSpam === true };
    });
  }

  async reportSpam(userId: number): Promise<void> {
    const peer = await this.#userPeer(userId);
    await this.#call(() => this.#tg.call({ _: "messages.reportSpam", peer }));
  }

  async reportPeerSpam(userId: number): Promise<void> {
    const peer = await this.#userPeer(userId);
    await this.#call(() =>
      this.#tg.call({
        _: "account.reportPeer",
        peer,
        reason: { _: "inputReportReasonSpam" },
        message: "",
      }),
    );
  }

  async block(userId: number): Promise<void> {
    const peer = await this.#userPeer(userId);
    await this.#call(() => this.#tg.call({ _: "contacts.block", id: peer }));
  }

  async unblock(userId: number): Promise<void> {
    const peer = await this.#userPeer(userId);
    await this.#call(() => this.#tg.call({ _: "contacts.unblock", id: peer }));
  }

  async deleteHistory(userId: number, revoke: boolean): Promise<void> {
    const peer = await this.#userPeer(userId);
    // The library's own call pages through Telegram's `offset` until the whole chat is gone.
    await this.#call(() =>
      this.#tg.deleteHistory(peer, { mode: revoke ? "revoke" : "delete", maxId: 0 }),
    );
  }

  async database(): Promise<SqlDatabase> {
    await this.#connect();
    return this.#storage.driver.db as unknown as SqlDatabase;
  }

  async close(): Promise<void> {
    await this.#tg.destroy();
  }
}

/** mtcute, loaded, as the envoy's {@link TelegramLibrary}. */
export function mtcuteLibrary(mtcute: MtcuteModule): TelegramLibrary {
  return { open: (options) => new MtcuteClient(mtcute, options) };
}
