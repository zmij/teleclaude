import type { CodexProcess } from "../../src/bridge/budget.js";
import { Secret } from "../../src/shared/config.js";

/**
 * The Codex CLI's sign-in, as `codex app-server` gives it to a client: `getAuthStatus` with
 * `includeToken` answers the sign-in's method and its access token. The CLI owns the sign-in and
 * its refresh: before it answers, it refreshes a token that is about to expire, as for its own
 * calls (`AuthManager::auth`, codex-rs/login). Nothing here reads `~/.codex/auth.json` or
 * refreshes a token behind the CLI's back.
 *
 * The token stays in a {@link Secret}; it is never logged, shown or returned past the adapter.
 */

/** What the CLI says of its sign-in. */
export type CodexSignInState =
  | { state: "signed-in"; method: string; token?: Secret; accountId?: string }
  | { state: "signed-out" }
  /** Signed in another way than with ChatGPT (an API key, a cloud's keys). */
  | { state: "other"; method: string }
  /** `codex` isn't on PATH. */
  | { state: "not-installed" };

/** The sign-in methods that are a ChatGPT account (`AuthMode`, app-server's protocol). */
const CHATGPT_METHODS = new Set(["chatgpt", "chatgptAuthTokens"]);

/** The claim of an OpenAI access token that names the account. */
const AUTH_CLAIM = "https://api.openai.com/auth";

type Json = Record<string, unknown>;

const record = (value: unknown): Json | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : undefined;

/**
 * Asks a fresh `codex app-server` for its sign-in: `initialize`, the `initialized` notification,
 * then `getAuthStatus`. With `token`, the answer carries the access token. Only the caller's signal
 * ends it early: the process is killed and the signal's reason thrown.
 */
export function readCodexSignIn(
  start: () => CodexProcess,
  options: { token: boolean },
  signal: AbortSignal,
): Promise<CodexSignInState> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const codex = start();
    let done = false;
    const finish = (error: unknown, result?: CodexSignInState): void => {
      if (done) {
        return;
      }
      done = true;
      signal.removeEventListener("abort", onAbort);
      codex.kill();
      if (result === undefined) {
        reject(error);
      } else {
        resolve(result);
      }
    };
    const onAbort = (): void => finish(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    codex.onExit((error) => {
      if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
        finish(undefined, { state: "not-installed" });
        return;
      }
      finish(new Error(`codex app-server ended${error === undefined ? "" : `: ${error.message}`}`));
    });
    codex.onLine((line) => {
      let message: Json | undefined;
      try {
        message = record(JSON.parse(line));
      } catch {
        return;
      }
      if (message === undefined) {
        return;
      }
      if (message.id === 0) {
        if (message.error !== undefined) {
          finish(new Error(`codex app-server refused initialize: ${errorText(message.error)}`));
          return;
        }
        codex.write(JSON.stringify({ method: "initialized" }));
        codex.write(
          JSON.stringify({
            id: 1,
            method: "getAuthStatus",
            params: { includeToken: options.token, refreshToken: false },
          }),
        );
      } else if (message.id === 1) {
        if (message.error !== undefined) {
          finish(new Error(`codex app-server: ${errorText(message.error)}`));
          return;
        }
        finish(undefined, signInOf(message.result));
      }
    });
    codex.write(
      JSON.stringify({
        id: 0,
        method: "initialize",
        params: { clientInfo: { name: "teleclaude", version: "1" } },
      }),
    );
  });
}

/** `getAuthStatus`'s result as a state. */
export function signInOf(result: unknown): CodexSignInState {
  const answer = record(result) ?? {};
  const method = typeof answer.authMethod === "string" ? answer.authMethod : undefined;
  if (method === undefined) {
    return { state: "signed-out" };
  }
  if (!CHATGPT_METHODS.has(method)) {
    return { state: "other", method };
  }
  const token =
    typeof answer.authToken === "string" && answer.authToken !== "" ? answer.authToken : undefined;
  if (token === undefined) {
    return { state: "signed-in", method };
  }
  const accountId = accountIdOf(token);
  return {
    state: "signed-in",
    method,
    token: new Secret(token),
    ...(accountId !== undefined && { accountId }),
  };
}

/**
 * The ChatGPT account an access token is for: its `chatgpt_account_id` claim, which Codex sends as
 * the `chatgpt-account-id` header. Read, not verified: the backend verifies the token.
 */
export function accountIdOf(token: string): string | undefined {
  const payload = token.split(".")[1];
  if (payload === undefined) {
    return undefined;
  }
  try {
    const claims = record(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    const id = record(claims?.[AUTH_CLAIM])?.chatgpt_account_id;
    return typeof id === "string" && /^[\w-]{1,128}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

function errorText(error: unknown): string {
  const message = record(error)?.message;
  return typeof message === "string" ? message.slice(0, 200) : "an error";
}
