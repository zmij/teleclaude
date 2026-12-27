import type { CodexProcess } from "../../bridge/budget.js";
import { Secret } from "../../shared/config.js";

/**
 * What the Codex CLI says about making images, asked of `codex app-server` the way Codex's own
 * image tool decides (`image_generation_available`, codex-rs/core/src/tools/spec_plan.rs; the
 * provider's base and headers, codex-rs/model-provider-info and codex-rs/model-provider), and the
 * sign-in to make them with.
 *
 * - The gates, from supported (v2) requests: the `image_generation` feature
 *   (`experimentalFeature/list`), the plan (`account/read`: none on Free), the model provider's
 *   capability (`modelProvider/capabilities/read`), and the provider and its base URL
 *   (`modelProvider/list`). Residency comes from `configRequirements/read`.
 * - The sign-in's method and token from `getAuthStatus` with `includeToken`. That request is
 *   marked deprecated in favour of `account/read` (codex-rs/app-server-protocol/src/protocol/
 *   common.rs, since openai/codex#6336), but `account/read` gives no token, and no other request
 *   gives Codex's own credentials to a client. The CLI owns the sign-in and its refresh: before it
 *   answers, it refreshes a token that is about to expire (`AuthManager::auth`, codex-rs/login).
 *   Nothing here reads `~/.codex/auth.json`.
 *
 * The token stays in a {@link Secret}; it is never logged, shown or returned past the adapter.
 */

/** Codex's base for the sign-ins on its backend (`CHATGPT_CODEX_BASE_URL`). */
export const CODEX_BACKEND_BASE_URL = "https://chatgpt.com/backend-api/codex";

/** Who the calls say they come from: the client name given to `codex app-server`. */
export const CODEX_CLIENT_NAME = "teleclaude";

/** Where and how to call, as Codex would for this sign-in. */
export interface CodexEndpoint {
  /** The provider's base URL, without a trailing slash. */
  baseUrl: string;
  /** The headers Codex adds, but the authorization: none of them secret. */
  headers: Record<string, string>;
  /** The bearer; only when asked for. */
  token?: Secret;
}

export type CodexImageAccess =
  | { ok: true; endpoint: CodexEndpoint }
  /** `missing`: the Codex CLI isn't installed, so the harness can't run here at all. */
  | { ok: false; why: string; fix?: string; missing?: true };

/** Sign-ins Codex makes images with whose token app-server gives (`getAuthStatus`). */
const EXPORTED_METHODS = new Set(["chatgpt", "chatgptAuthTokens"]);
/**
 * Sign-ins Codex makes images with (`AuthMode::uses_codex_backend`, codex-rs/protocol/src/auth.rs)
 * whose credentials app-server never gives a client ("host-owned and metadata-bearing credentials
 * are never exported", `get_auth_status_response`).
 */
const UNEXPORTED_METHODS = new Set(["headers", "agentIdentity", "personalAccessToken"]);

/** The claim of an OpenAI access token that names the account. */
const AUTH_CLAIM = "https://api.openai.com/auth";

const FIX_LOGIN = "codex login";
const FIX_INSTALL = "install the Codex CLI, then codex login";

type Json = Record<string, unknown>;

const record = (value: unknown): Json | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : undefined;

/** One `codex app-server`, asked requests one after another. */
class AppServer {
  readonly #codex: CodexProcess;
  readonly #pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  #next = 0;
  #ended: unknown;

  constructor(codex: CodexProcess) {
    this.#codex = codex;
    codex.onLine((line) => {
      let message: Json | undefined;
      try {
        message = record(JSON.parse(line));
      } catch {
        return;
      }
      const id = message?.id;
      if (typeof id !== "number" || message === undefined) {
        return;
      }
      const waiting = this.#pending.get(id);
      if (waiting === undefined) {
        return;
      }
      this.#pending.delete(id);
      if (message.error !== undefined) {
        waiting.reject(new Error(`codex app-server: ${errorText(message.error)}`));
      } else {
        waiting.resolve(message.result);
      }
    });
    codex.onExit((error) => this.end(error ?? new Error("codex app-server ended")));
  }

  request(method: string, params?: Json): Promise<unknown> {
    if (this.#ended !== undefined) {
      return Promise.reject(this.#ended);
    }
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#codex.write(JSON.stringify({ id, method, ...(params !== undefined && { params }) }));
    });
  }

  notify(method: string): void {
    this.#codex.write(JSON.stringify({ method }));
  }

  /** Ends every request still waiting with `reason`. */
  end(reason: unknown): void {
    this.#ended ??= reason;
    for (const waiting of this.#pending.values()) {
      waiting.reject(this.#ended);
    }
    this.#pending.clear();
  }
}

/**
 * Asks a fresh `codex app-server` whether Codex makes images with its sign-in, and where; with
 * `token`, also the bearer. Only the caller's signal ends it early: the process is killed and
 * the signal's reason thrown. `env` is the environment the process runs with (Codex reads
 * `OPENAI_ORGANIZATION` and `OPENAI_PROJECT` from it into headers).
 */
export async function readCodexImageAccess(
  start: () => CodexProcess,
  options: { token: boolean; env: Readonly<Record<string, string | undefined>> },
  signal: AbortSignal,
): Promise<CodexImageAccess> {
  if (signal.aborted) {
    throw signal.reason;
  }
  const codex = start();
  const server = new AppServer(codex);
  const onAbort = (): void => server.end(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    let initialized: unknown;
    try {
      initialized = await server.request("initialize", {
        clientInfo: { name: CODEX_CLIENT_NAME, version: "1" },
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, why: "the Codex CLI isn't installed", fix: FIX_INSTALL, missing: true };
      }
      throw error;
    }
    server.notify("initialized");
    const auth = record(
      await server.request("getAuthStatus", { includeToken: options.token, refreshToken: false }),
    );
    const method = typeof auth?.authMethod === "string" ? auth.authMethod : undefined;
    if (method === undefined) {
      return { ok: false, why: "the Codex CLI isn't signed in", fix: FIX_LOGIN };
    }
    const [account, providers, capabilities, enabled, requirements] = await Promise.all([
      server.request("account/read", {}),
      server.request("modelProvider/list", {}),
      server.request("modelProvider/capabilities/read", {}),
      featureEnabled(server, "image_generation"),
      server.request("configRequirements/read", {}),
    ]);
    return accessOf({
      method,
      token: typeof auth?.authToken === "string" ? auth.authToken : undefined,
      wantToken: options.token,
      account,
      providers,
      capabilities,
      featureEnabled: enabled,
      requirements,
      userAgent: record(initialized)?.userAgent,
      env: options.env,
    });
  } finally {
    signal.removeEventListener("abort", onAbort);
    server.end(new Error("done"));
    codex.kill();
  }
}

/** Whether a feature is on, by `experimentalFeature/list`, page by page. */
async function featureEnabled(server: AppServer, name: string): Promise<boolean | undefined> {
  let cursor: string | undefined;
  do {
    const page = record(
      await server.request("experimentalFeature/list", cursor === undefined ? {} : { cursor }),
    );
    const data = Array.isArray(page?.data) ? page.data : [];
    for (const feature of data) {
      const entry = record(feature);
      if (entry?.name === name) {
        return entry.enabled === true;
      }
    }
    cursor = typeof page?.nextCursor === "string" ? page.nextCursor : undefined;
  } while (cursor !== undefined);
  return undefined;
}

/** What app-server answered, as the adapter needs it. */
export interface AppServerAnswers {
  method: string;
  token: string | undefined;
  wantToken: boolean;
  account: unknown;
  providers: unknown;
  capabilities: unknown;
  /** The `image_generation` feature's state; undefined when the CLI doesn't list it. */
  featureEnabled: boolean | undefined;
  requirements: unknown;
  userAgent: unknown;
  env: Readonly<Record<string, string | undefined>>;
}

/** Codex's gates for its image tool, in its order, then the endpoint it would call. */
export function accessOf(answers: AppServerAnswers): CodexImageAccess {
  if (answers.featureEnabled === false) {
    return {
      ok: false,
      why: "Codex's image_generation feature is off",
      fix: "codex features enable image_generation",
    };
  }
  if (record(record(answers.account)?.account)?.planType === "free") {
    return { ok: false, why: "Codex makes no images on the ChatGPT Free plan" };
  }
  if (record(answers.capabilities)?.imageGeneration !== true) {
    return { ok: false, why: "Codex's model provider doesn't offer image generation" };
  }
  const list = record(answers.providers);
  const providerId = typeof list?.defaultProviderId === "string" ? list.defaultProviderId : "";
  const provider = (Array.isArray(list?.data) ? list.data : [])
    .map(record)
    .find((entry) => entry?.id === providerId);
  const type = record(provider?.settings)?.type;
  if (type !== "openai") {
    return {
      ok: false,
      why: `Codex's model provider is ${providerId || "unknown"} (${typeof type === "string" ? type : "unknown type"}); images are made only with the OpenAI provider, whose headers clients can see`,
    };
  }
  if (UNEXPORTED_METHODS.has(answers.method)) {
    return {
      ok: false,
      why: `Codex makes images with its ${answers.method} sign-in, but codex app-server never gives that sign-in's credentials to a client`,
    };
  }
  if (!EXPORTED_METHODS.has(answers.method)) {
    // ApiKey and the cloud sign-ins don't use Codex's backend, so Codex offers no image tool.
    return {
      ok: false,
      why: `Codex makes no images with its ${answers.method} sign-in, only with a ChatGPT one`,
      fix: FIX_LOGIN,
    };
  }
  const token = answers.token === undefined || answers.token === "" ? undefined : answers.token;
  if (answers.wantToken && token === undefined) {
    return {
      ok: false,
      why: "the Codex CLI's ChatGPT sign-in has no token to use",
      fix: FIX_LOGIN,
    };
  }
  const baseUrl = (
    typeof provider?.baseUrl === "string" ? provider.baseUrl : CODEX_BACKEND_BASE_URL
  )
    .trim()
    .replace(/\/+$/, "");
  const headers: Record<string, string> = { originator: CODEX_CLIENT_NAME };
  const userAgent = typeof answers.userAgent === "string" ? answers.userAgent : undefined;
  if (userAgent !== undefined) {
    headers["user-agent"] = userAgent;
    // The OpenAI provider's `version` header is Codex's own version.
    const version = codexVersionOf(userAgent);
    if (version !== undefined) {
      headers.version = version;
    }
  }
  for (const [header, variable] of [
    ["OpenAI-Organization", "OPENAI_ORGANIZATION"],
    ["OpenAI-Project", "OPENAI_PROJECT"],
  ] as const) {
    const value = answers.env[variable]?.trim();
    if (value !== undefined && value !== "") {
      headers[header] = value;
    }
  }
  if (record(record(answers.requirements)?.requirements)?.enforceResidency === "us") {
    headers["x-openai-internal-codex-residency"] = "us";
  }
  if (token !== undefined) {
    const claims = authClaimsOf(token);
    const accountId = claims?.chatgpt_account_id;
    if (typeof accountId === "string" && /^[\w-]{1,128}$/.test(accountId)) {
      headers["chatgpt-account-id"] = accountId;
    }
    if (claims?.chatgpt_account_is_fedramp === true) {
      headers["X-OpenAI-Fedramp"] = "true";
    }
  }
  return {
    ok: true,
    endpoint: { baseUrl, headers, ...(token !== undefined && { token: new Secret(token) }) },
  };
}

/**
 * The OpenAI auth claims of an access token (its account, whether it is FedRAMP's), which Codex
 * sends as `chatgpt-account-id` and `X-OpenAI-Fedramp`. Read, not verified: the backend
 * verifies the token.
 */
export function authClaimsOf(token: string): Json | undefined {
  const payload = token.split(".")[1];
  if (payload === undefined) {
    return undefined;
  }
  try {
    return record(
      record(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")))?.[AUTH_CLAIM],
    );
  } catch {
    return undefined;
  }
}

function errorText(error: unknown): string {
  const message = record(error)?.message;
  return typeof message === "string" ? message.slice(0, 200) : "an error";
}

/**
 * Codex's own version, which leads the user agent its app-server's `initialize` answers with
 * (`teleclaude/0.179.0 (Ubuntu 26.4.0; x86_64) xterm`); none when it doesn't.
 */
export function codexVersionOf(userAgent: string): string | undefined {
  return /^[^/\s]+\/(\S+)/.exec(userAgent)?.[1];
}
