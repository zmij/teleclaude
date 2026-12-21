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
import type { MtcuteModule } from "./library.js";
import {
  type CallRecord,
  type LoginPrompts,
  type SqlDatabase,
  TelegramCallError,
  type TelegramClient,
  type TelegramClientOptions,
  type TelegramLibrary,
  type TelegramUser,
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

/** An mtcute RPC error, by its shape (`code`, `text`): the class isn't shared across bundles. */
function rpcText(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const { code, text } = error as { code?: unknown; text?: unknown };
  return typeof code === "number" && typeof text === "string" ? text : undefined;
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
      return { id: user.id };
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
      return { id: user.id };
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
      return { id: sent.id };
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
        return { id: user.id };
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
        return { id: user.id };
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
