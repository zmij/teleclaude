/**
 * The client library apps load from `<public>/_tc/sdk/teleclaude.js` (an ES
 * module, no dependencies) and its types (`teleclaude.d.ts`): `connect`,
 * `api.call` (async model routes collected from `_tc/requests`, #156),
 * `storage` (#155) and `reload: "auto"` by polling `_tc/version`;
 * events (#157) report "closed" until that part lands. See docs/apps.md.
 */

export const SDK_JS = `// teleclaude Mini Apps SDK. Served by the teleclaude sidecar; see docs/apps.md.
export class AppError extends Error {
  constructor(code, status, message, retryAfter, body) {
    super(message || code);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
    if (body !== undefined) this.body = body;
  }
}

const CODES = {
  400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 410: "gone",
  413: "too_large", 422: "unprocessable", 429: "rate_limited", 501: "unavailable",
  503: "unavailable", 504: "timeout",
};

/** How long api.call waits for an async route's answer, and how often it asks. */
const ASYNC_WAIT_MS = 10 * 60 * 1000;
const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) signal.addEventListener("abort", () => { clearTimeout(timer); reject(new AppError("timeout", 0, "aborted")); }, { once: true });
  });

async function request(url, init, timeoutMs, signal, onAccepted) {
  const controller = new AbortController();
  const timer = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  if (signal) signal.addEventListener("abort", () => controller.abort(), { once: true });
  let response;
  try {
    response = await fetch(url, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers: { "X-Teleclaude": "1", ...(init && init.headers) },
      signal: controller.signal,
    });
  } catch (error) {
    throw new AppError(controller.signal.aborted ? "timeout" : "server", 0, String(error));
  } finally {
    if (timer) clearTimeout(timer);
  }
  const type = response.headers.get("content-type") || "";
  const body = type.includes("json") ? await response.json().catch(() => undefined) : undefined;
  if (!response.ok) {
    const error = (body && body.error) || {};
    const retry = Number(response.headers.get("retry-after")) || error.retry_after;
    throw new AppError(
      error.code || CODES[response.status] || "server",
      response.status,
      error.message || response.statusText,
      retry || undefined,
      body && body.body,
    );
  }
  const pending = response.status === 202 && response.headers.get("x-teleclaude-request");
  if (pending && onAccepted) return onAccepted(pending);
  return body;
}

/** Connects the page to its app: who is asking, the app's version, its routes. */
export async function connect(options = {}) {
  const probe = await fetch(location.pathname, { method: "HEAD", credentials: "same-origin", cache: "no-store" });
  const mount = probe.headers.get("x-teleclaude-mount");
  if (!mount) {
    throw new AppError(probe.status === 401 ? "unauthorized" : "not_found", probe.status, "not a teleclaude app page");
  }
  const context = await request(mount + "_tc/whoami");
  const storageUrl = (ns, key) =>
    mount + "_tc/storage/" + encodeURIComponent(ns) + "/" + encodeURIComponent(key);
  const jsonBody = (method, body) => ({
    method,
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
  const theme = () => {
    const tg = globalThis.Telegram && globalThis.Telegram.WebApp;
    if (tg && tg.themeParams) return { ...tg.themeParams };
    const dark = globalThis.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches;
    return { color_scheme: dark ? "dark" : "light" };
  };
  const app = {
    ...context,
    api: {
      call(route, body, callOptions = {}) {
        const method = callOptions.method || (body === undefined ? "GET" : "POST");
        const path = callOptions.path ? "/" + String(callOptions.path).replace(/^\\/+/, "") : "";
        // An async model route answers 202 with a request id: wait for the
        // answer by asking _tc/requests/<id>, every 1 s at first, then 5 s.
        const collect = async (id) => {
          const until = Date.now() + Math.min(callOptions.timeoutMs || ASYNC_WAIT_MS, ASYNC_WAIT_MS);
          for (let wait = 1000; ; wait = Math.min(wait + 1000, 5000)) {
            if (Date.now() + wait > until) throw new AppError("timeout", 504, "no answer in time");
            await sleep(wait, callOptions.signal);
            const answer = await request(mount + "_tc/requests/" + encodeURIComponent(id), { method: "GET" }, undefined, callOptions.signal, () => undefined);
            if (answer !== undefined) return answer;
          }
        };
        return request(
          mount + "_tc/api/" + encodeURIComponent(route) + path,
          method === "GET"
            ? { method }
            : { method, body: JSON.stringify(body === undefined ? null : body), headers: { "Content-Type": "application/json" } },
          callOptions.timeoutMs,
          callOptions.signal,
          collect,
        );
      },
    },
    storage: {
      async get(ns, key) {
        try {
          const { value } = await request(storageUrl(ns, key));
          return value;
        } catch (error) {
          if (error instanceof AppError && error.status === 404 && error.code === "not_found" && /^no key /.test(error.message)) return undefined;
          throw error;
        }
      },
      async set(ns, key, value) {
        await request(storageUrl(ns, key), jsonBody("PUT", value === undefined ? null : value));
      },
      async delete(ns, key) {
        await request(storageUrl(ns, key), { method: "DELETE" });
      },
      async list(ns, listOptions = {}) {
        const query = new URLSearchParams();
        if (listOptions.prefix) query.set("prefix", listOptions.prefix);
        if (listOptions.limit) query.set("limit", String(listOptions.limit));
        const suffix = query.toString() ? "?" + query.toString() : "";
        const { items } = await request(mount + "_tc/storage/" + encodeURIComponent(ns) + suffix);
        return items;
      },
      async incr(ns, key, by = 1) {
        const { value } = await request(storageUrl(ns, key), jsonBody("POST", { op: "incr", by }));
        return value;
      },
      async append(ns, key, value) {
        const { length } = await request(storageUrl(ns, key), jsonBody("POST", { op: "append", value }));
        return length;
      },
    },
    events: {
      subscribe(_channels, _onEvent, onState) {
        if (onState) onState("closed");
        return () => {};
      },
    },
    ui: {
      ready() {
        const tg = globalThis.Telegram && globalThis.Telegram.WebApp;
        if (tg) tg.ready();
      },
      theme,
      onTheme(callback) {
        const query = globalThis.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : undefined;
        if (query) query.addEventListener("change", callback);
        return () => query && query.removeEventListener("change", callback);
      },
    },
  };
  if (options.reload === "auto" || options.onVersion) {
    let current = context.version;
    const poll = async () => {
      if (document.visibilityState === "visible") {
        try {
          const { version } = await request(mount + "_tc/version");
          if (version > current) {
            current = version;
            if (options.onVersion) options.onVersion(version);
            else location.reload();
          }
        } catch (_error) {
          // The next poll tries again.
        }
      }
      setTimeout(poll, 3000);
    };
    setTimeout(poll, 3000);
  }
  return app;
}
`;

export const SDK_DTS = `// Types of the teleclaude Mini Apps SDK (teleclaude.js).
export type Access = "owner" | "dm" | "group" | "both" | "chat" | "user" | "public";

export interface AppUser {
  id?: number;
  firstName?: string;
  username?: string;
  access: Access;
}

export interface AppContext {
  readonly app: string;
  readonly mount: string;
  readonly version: number;
  readonly user: AppUser;
  readonly param?: string;
  readonly telegram: boolean;
}

export interface CallOptions {
  method?: "GET" | "POST";
  path?: string;
  /** How long to wait: one request, or (async model routes) the whole wait for the answer, at most 10 minutes. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface AppEvent<T = unknown> {
  id: string;
  channel: string;
  type: string;
  data: T;
}

export type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "gone"
  | "too_large"
  | "rate_limited"
  | "timeout"
  | "unavailable"
  | "bad_request"
  | "unprocessable"
  | "server";

export declare class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryAfter?: number;
  /** What a model route answered with an error status (its own body, when not an error object). */
  readonly body?: unknown;
}

export interface TeleclaudeApp extends AppContext {
  api: { call<T = unknown>(route: string, body?: unknown, options?: CallOptions): Promise<T> };
  /**
   * The app's storage namespaces (app.json "storage"), within their read and
   * write rights; per person in "user" scope. get resolves undefined for a
   * key that isn't set.
   */
  storage: {
    get<T = unknown>(ns: string, key: string): Promise<T | undefined>;
    set(ns: string, key: string, value: unknown): Promise<void>;
    delete(ns: string, key: string): Promise<void>;
    list<T = unknown>(ns: string, options?: { prefix?: string; limit?: number }): Promise<Array<{ key: string; value: T }>>;
    incr(ns: string, key: string, by?: number): Promise<number>;
    append(ns: string, key: string, value: unknown): Promise<number>;
  };
  /** Not available yet: subscribing reports "closed". */
  events: {
    subscribe<T = unknown>(
      channels: string[] | "all",
      onEvent: (event: AppEvent<T>) => void,
      onState?: (state: "open" | "reconnecting" | "closed") => void,
    ): () => void;
  };
  ui: {
    ready(): void;
    theme(): Record<string, string>;
    onTheme(callback: () => void): () => void;
  };
}

export declare function connect(options?: {
  reload?: "auto" | "manual";
  onVersion?: (version: number) => void;
}): Promise<TeleclaudeApp>;
`;
