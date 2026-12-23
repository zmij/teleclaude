/**
 * The client library apps load from `<public>/_tc/sdk/teleclaude.js` (an ES
 * module, no dependencies) and its types (`teleclaude.d.ts`): `connect`,
 * `api.call` (async model routes answered on the `user` event channel, with
 * `_tc/requests` as the fallback, #156), `storage` (#155), `events` over one
 * `_tc/events` stream and `reload: "auto"` on `version` events (#157), with
 * `_tc/version` polled while the stream is down. Sandboxed apps (#160) take a
 * bearer token from the URL fragment, keep it in memory only, send it on
 * every request and renew it through `_tc/token`. See docs/apps.md.
 */

export const SDK_JS = `// teleclaude Mini Apps SDK. Served by the teleclaude switchboard; see docs/apps.md.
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

function errorFrom(status, body, retryAfter, statusText) {
  const error = (body && body.error) || {};
  const retry = retryAfter || error.retry_after;
  return new AppError(
    error.code || CODES[status] || "server",
    status,
    error.message || statusText || CODES[status] || "server",
    retry || undefined,
    body && body.body,
  );
}

/**
 * Reads a server-sent event stream from a fetch body, calling onFrame with
 * each frame's { id, event, data } until the stream ends.
 */
async function readFrames(body, onFrame) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true }).split("\\r\\n").join("\\n");
    for (let end = buffer.indexOf("\\n\\n"); end >= 0; end = buffer.indexOf("\\n\\n")) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const frame = { data: "" };
      for (const line of block.split("\\n")) {
        if (line === "" || line[0] === ":") continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        let text = colon < 0 ? "" : line.slice(colon + 1);
        if (text[0] === " ") text = text.slice(1);
        if (field === "data") frame.data += (frame.data ? "\\n" : "") + text;
        else if (field === "id" || field === "event") frame[field] = text;
      }
      onFrame(frame);
    }
  }
}

// A sandboxed app (#160) runs in an opaque origin without cookies: its bearer
// token arrives in the URL fragment (tc_token=...), is taken out of the
// address at once and lives in memory only.
let bearer;
let bearerExpires = 0;
function expiryOf(token) {
  try {
    const payload = token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    return Number(JSON.parse(atob(payload)).e) || 0;
  } catch (_error) {
    return 0;
  }
}
function fragmentWithout() {
  return location.hash.slice(1).split("&").filter((part) => part && !part.startsWith("tc_token=")).join("&");
}
function takeToken() {
  const match = /[#&]tc_token=([A-Za-z0-9_.-]+)/.exec(location.hash);
  if (!match) return;
  bearer = match[1];
  bearerExpires = expiryOf(bearer);
  const rest = fragmentWithout();
  try {
    history.replaceState(history.state, "", location.pathname + location.search + (rest ? "#" + rest : ""));
  } catch (_error) {
    // The token stays in the address; it still works.
  }
}
const withBearer = (headers) => (bearer ? { ...headers, Authorization: "Bearer " + bearer } : headers);

function base64Of(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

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
      headers: withBearer({ "X-Teleclaude": "1", ...(init && init.headers) }),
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
    throw errorFrom(response.status, body, Number(response.headers.get("retry-after")), response.statusText);
  }
  const pending = response.status === 202 && response.headers.get("x-teleclaude-request");
  if (pending && onAccepted) return onAccepted(pending);
  return body;
}

/** Connects the page to its app: who is asking, the app's version, its routes. */
export async function connect(options = {}) {
  takeToken();
  const probe = await fetch(location.pathname, { method: "HEAD", credentials: "same-origin", cache: "no-store" });
  const mount = probe.headers.get("x-teleclaude-mount");
  if (!mount) {
    throw new AppError(probe.status === 401 ? "unauthorized" : "not_found", probe.status, "not a teleclaude app page");
  }
  const sandboxed = globalThis.origin === "null";
  if (probe.status === 401 || (sandboxed && !bearer)) {
    // Opened as a Telegram Mini App without a session (or, sandboxed, without
    // a token, e.g. after a reload): sign in with the launch data.
    const tg = globalThis.Telegram && globalThis.Telegram.WebApp;
    if (tg && tg.initData) {
      const signed = await request(mount + "_tc/auth", {
        method: "POST",
        body: JSON.stringify({ initData: tg.initData }),
        headers: { "Content-Type": "application/json" },
      });
      if (signed && signed.token) {
        bearer = signed.token;
        bearerExpires = signed.expiresAt || expiryOf(bearer);
      }
    }
  }
  const context = await request(mount + "_tc/whoami");
  // A sandboxed app's token lasts 15 minutes: renewed 5 minutes before it ends.
  const renew = async () => {
    const fresh = await request(mount + "_tc/token", { method: "POST" });
    bearer = fresh.token;
    bearerExpires = fresh.expiresAt;
    return fresh;
  };
  const scheduleRenewal = () => {
    if (!bearer) return;
    setTimeout(() => {
      renew().then(scheduleRenewal, () => {
        if (Date.now() < bearerExpires) setTimeout(scheduleRenewal, 30000);
      });
    }, Math.max(5000, bearerExpires - Date.now() - 5 * 60 * 1000));
  };
  if (context.isolation === "sandbox") scheduleRenewal();
  // A reload loses a sandboxed page's token, so it goes back into the fragment
  // (renewed for the new version) for the reloaded page to take.
  const reloadPage = async () => {
    if (bearer) {
      try { await renew(); } catch (_error) { /* the old token may still do */ }
      const rest = fragmentWithout();
      history.replaceState(history.state, "", location.pathname + location.search + "#" + (rest ? rest + "&" : "") + "tc_token=" + bearer);
    }
    location.reload();
  };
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
  // One event stream per page (_tc/events), open while anything listens:
  // fetch streaming, resumed with Last-Event-ID, retried after 1-30 s.
  const listeners = new Set();
  let streamState = "closed";
  let streamRunning = false;
  let streamRefused = false;
  let lastEventId;
  let streamAbort;
  const notify = (state, only) => {
    for (const listener of only ? [only] : [...listeners]) {
      if (listener.onState) {
        try { listener.onState(state); } catch (_error) { /* a listener's own failure */ }
      }
    }
  };
  const setState = (state) => {
    if (state === streamState) return;
    streamState = state;
    notify(state);
  };
  const dispatch = (event) => {
    for (const listener of [...listeners]) {
      if (listener.channels && !listener.channels.has(event.channel)) continue;
      try { listener.onEvent(event); } catch (_error) { /* a listener's own failure */ }
    }
  };
  const runStream = async () => {
    streamRunning = true;
    let backoff = 1000;
    while (listeners.size > 0) {
      const controller = new AbortController();
      streamAbort = controller;
      try {
        const headers = withBearer({ "X-Teleclaude": "1", Accept: "text/event-stream" });
        if (lastEventId) headers["Last-Event-ID"] = lastEventId;
        const response = await fetch(mount + "_tc/events", { credentials: "same-origin", cache: "no-store", headers, signal: controller.signal });
        if ([401, 403, 404, 410].includes(response.status)) {
          streamRefused = true;
          break;
        }
        if (response.ok && response.body) {
          setState("open");
          backoff = 1000;
          await readFrames(response.body, (frame) => {
            if (frame.id) lastEventId = frame.id;
            if (frame.event === "reset") {
              notify("reset");
              return;
            }
            if (!frame.data) return;
            let parsed;
            try { parsed = JSON.parse(frame.data); } catch (_error) { return; }
            dispatch({ id: frame.id, channel: parsed.channel, type: parsed.type, data: parsed.data });
          });
        }
      } catch (_error) {
        // Dropped: reconnect below.
      }
      if (listeners.size === 0) break;
      setState("reconnecting");
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 30000);
    }
    streamRunning = false;
    streamAbort = undefined;
    setState("closed");
  };
  const listen = (channels, onEvent, onState) => {
    const listener = { channels: channels === "all" ? undefined : new Set(channels), onEvent, onState };
    if (streamRefused) {
      notify("closed", listener);
      return () => {};
    }
    listeners.add(listener);
    if (!streamRunning) runStream();
    else if (streamState !== "closed") notify(streamState, listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && streamAbort) streamAbort.abort();
    };
  };
  // An async request answers 202 with a request id. The answer comes as an
  // "answer" event on the person's "user" channel; asking _tc/requests/<id>
  // is the fallback: every 1-5 s while the stream is down, every 15 s while
  // it is open. limitMs bounds the wait (none: until the answer or signal).
  const collect = (id, limitMs, signal) =>
          new Promise((resolve, reject) => {
            let done = false;
            let stop = () => {};
            const finish = (settle, value) => {
              if (done) return;
              done = true;
              stop();
              settle(value);
            };
            stop = listen(["user"], (event) => {
              const data = event.data;
              if (event.type !== "answer" || !data || data.request !== id) return;
              if (data.status >= 200 && data.status < 300) finish(resolve, data.body);
              else finish(reject, errorFrom(data.status, data.body));
            });
            const poll = async () => {
              const until = limitMs === undefined ? Infinity : Date.now() + limitMs;
              for (let wait = 1000; !done; wait = streamState === "open" ? 15000 : Math.min(wait + 1000, 5000)) {
                if (Date.now() + wait > until) throw new AppError("timeout", 504, "no answer in time");
                await sleep(wait, signal);
                if (done) return undefined;
                const answer = await request(mount + "_tc/requests/" + encodeURIComponent(id), { method: "GET" }, undefined, signal, () => undefined);
                if (answer !== undefined) return answer;
              }
              return undefined;
            };
            poll().then(
              (answer) => finish(resolve, answer),
              (error) => finish(reject, error),
            );
          });
  const storage = {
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
    // A room's view of a namespace: its keys prefixed with the launch's param
    // ("<param>~"), or "~" for a launch without one. A param has no "~", so
    // rooms' keys never meet. Convenience only: it isolates nothing.
    room(ns) {
      const param = context.param || undefined;
      const prefix = param === undefined ? "~" : param + "~";
      const full = (key) => prefix + key;
      return {
        ns,
        param,
        prefix,
        key: full,
        local: (key) => (typeof key === "string" && key.startsWith(prefix) ? key.slice(prefix.length) : undefined),
        get: (key) => storage.get(ns, full(key)),
        set: (key, value) => storage.set(ns, full(key), value),
        delete: (key) => storage.delete(ns, full(key)),
        async list(listOptions = {}) {
          const items = await storage.list(ns, { ...listOptions, prefix: prefix + (listOptions.prefix || "") });
          return items.map((item) => ({ ...item, key: item.key.slice(prefix.length) }));
        },
        incr: (key, by) => storage.incr(ns, full(key), by),
        append: (key, value) => storage.append(ns, full(key), value),
      };
    },
  };
  const app = {
    ...context,
    api: {
      call(route, body, callOptions = {}) {
        const method = callOptions.method || (body === undefined ? "GET" : "POST");
        const path = callOptions.path ? "/" + String(callOptions.path).replace(/^\\/+/, "") : "";
        return request(
          mount + "_tc/api/" + encodeURIComponent(route) + path,
          method === "GET"
            ? { method }
            : { method, body: JSON.stringify(body === undefined ? null : body), headers: { "Content-Type": "application/json" } },
          callOptions.timeoutMs,
          callOptions.signal,
          (id) => collect(id, Math.min(callOptions.timeoutMs || ASYNC_WAIT_MS, ASYNC_WAIT_MS), callOptions.signal),
        );
      },
    },
    // Image generation as the person (app.json "images": true, docs/apps.md).
    // The answer waits as long as the model and the owner's permission take:
    // no time limit, only the signal.
    images: {
      async generate(generateOptions = {}) {
        const inputs = [];
        for (const input of generateOptions.inputs || []) {
          if (input && typeof input.result === "string") {
            inputs.push({ result: input.result, index: input.index || 0 });
          } else if (input && typeof input.arrayBuffer === "function") {
            inputs.push({ data: base64Of(new Uint8Array(await input.arrayBuffer())), ...(input.name && { name: input.name }) });
          } else {
            throw new AppError("bad_request", 400, "each input is a Blob or File, or { result, index }");
          }
        }
        const body = { prompt: generateOptions.prompt, inputs };
        if (generateOptions.size !== undefined) body.size = generateOptions.size;
        if (generateOptions.count !== undefined) body.count = generateOptions.count;
        if (generateOptions.keep !== undefined) body.keep = generateOptions.keep;
        const signal = generateOptions.signal;
        return request(mount + "_tc/images/generate", jsonBody("POST", body), undefined, signal, (id) => collect(id, undefined, signal));
      },
    },
    storage,
    events: {
      subscribe(channels, onEvent, onState) {
        return listen(channels, onEvent, onState);
      },
    },
    // GitHub sign-in as the person, through a github-user route (docs/apps.md).
    github(route) {
      const base = mount + "_tc/api/" + encodeURIComponent(route) + "/";
      const failed = /[#&]github=failed:([a-z]+)/.exec(location.hash);
      return {
        lastError: failed ? failed[1] : undefined,
        me() {
          return request(base + "me");
        },
        async signIn(signInOptions = {}) {
          const body = {};
          if (signInOptions.returnTo) body.return = signInOptions.returnTo;
          if (signInOptions.githubApp) body.githubApp = signInOptions.githubApp;
          const { url } = await request(base + "start", jsonBody("POST", body));
          location.assign(url);
        },
        async signOut() {
          await request(base + "signout", { method: "POST" });
        },
        approve(number, sha) {
          return request(base + "pulls/" + encodeURIComponent(String(number)) + "/approve", jsonBody("POST", { sha }));
        },
      };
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
    // A new version arrives as a "version" event on the "_version" channel;
    // while the stream is down, _tc/version is asked every 3 s instead.
    let current = context.version;
    const seen = (version) => {
      if (!(version > current)) return;
      current = version;
      if (options.onVersion) options.onVersion(version);
      else reloadPage();
    };
    listen(["_version"], (event) => {
      if (event.type === "version" && event.data) seen(event.data.version);
    });
    const poll = async () => {
      const page = globalThis.document;
      if (streamState !== "open" && (!page || page.visibilityState === "visible")) {
        try {
          const { version } = await request(mount + "_tc/version");
          seen(version);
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
/** How the person got into the app. */
export type Access =
  | "owner"
  | "dm"
  | "group"
  | "both"
  | "app"
  | "chat"
  | "user"
  | "any"
  | "public";

/**
 * The person's standing with the bot, however they got into the app. "app" and "none" get
 * no AI: model routes and image generation answer 403 ai_not_allowed.
 */
export type Standing = "owner" | "creator" | "dm" | "group" | "both" | "app" | "none";

export interface AppUser {
  id?: number;
  firstName?: string;
  username?: string;
  access: Access;
  /** Identified people only (not public visitors). */
  standing?: Standing;
}

export interface AppContext {
  readonly app: string;
  readonly mount: string;
  readonly version: number;
  readonly user: AppUser;
  readonly param?: string;
  readonly telegram: boolean;
  /** "sandbox": the page runs in an opaque origin and the SDK holds its bearer token. */
  readonly isolation: "path" | "sandbox";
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
  | "ai_not_allowed"
  | "server";

export declare class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryAfter?: number;
  /** What a model route answered with an error status (its own body, when not an error object). */
  readonly body?: unknown;
}

/** app.storage.room(ns): the namespace's keys of this launch's room (its param). */
export interface StorageRoom {
  readonly ns: string;
  /** The launch's param; undefined for a launch without one. */
  readonly param?: string;
  /** What the room's keys start with in the namespace: "<param>~", or "~". */
  readonly prefix: string;
  /** The full key in the namespace for a room key. */
  key(key: string): string;
  /** The room key of a full key (a storage event's), or undefined when it is another room's. */
  local(key: string): string | undefined;
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** The room's keys only, without the prefix. */
  list<T = unknown>(options?: { prefix?: string; limit?: number }): Promise<Array<{ key: string; value: T }>>;
  incr(key: string, by?: number): Promise<number>;
  append(key: string, value: unknown): Promise<number>;
}

export interface TeleclaudeApp extends AppContext {
  api: { call<T = unknown>(route: string, body?: unknown, options?: CallOptions): Promise<T> };
  /**
   * The app's storage namespaces (app.json "storage"), within their read and
   * write rights; per person in "user" scope, per chat opened from in "chat" scope (403 when
   * opened from no chat). get resolves undefined for a
   * key that isn't set.
   */
  storage: {
    get<T = unknown>(ns: string, key: string): Promise<T | undefined>;
    set(ns: string, key: string, value: unknown): Promise<void>;
    delete(ns: string, key: string): Promise<void>;
    list<T = unknown>(ns: string, options?: { prefix?: string; limit?: number }): Promise<Array<{ key: string; value: T }>>;
    incr(ns: string, key: string, by?: number): Promise<number>;
    append(ns: string, key: string, value: unknown): Promise<number>;
    /**
     * A room's view of a namespace, for games and the like: every key is prefixed with the
     * launch's param ("<param>~<key>"), or "~<key>" when the app was opened without one.
     * Client-side convenience only: it does not keep one room from another's keys (use the
     * namespace's rights, such as "members", to keep people out of data).
     */
    room(ns: string): StorageRoom;
  };
  /**
   * Live events (_tc/events): "app" (everyone who may open the app), "user"
   * (this person only: async answers, per-person storage notify), "chat" (pages opened
   * from the same chat: per-chat storage notify), "_version"
   * and the named channels sessions push to. One stream serves every
   * subscription; it reconnects by itself and resumes where it left off, or
   * reports "reset" when events were missed (read the state again then).
   * "closed" for good when the server refuses the stream. Returns unsubscribe.
   */
  events: {
    subscribe<T = unknown>(
      channels: string[] | "all",
      onEvent: (event: AppEvent<T>) => void,
      onState?: (state: "open" | "reconnecting" | "reset" | "closed") => void,
    ): () => void;
  };
  /**
   * GitHub sign-in as the person through a github-user route of the app
   * (its name in app.json). The person's tokens stay in the switchboard.
   * "github.signed-in" and "github.signed-out" arrive on the "user" channel.
   */
  github(route: string): GithubSignIn;
  /**
   * Image generation as the person, for apps whose app.json says
   * "images": true (403 otherwise; 503 when the bot has no image
   * generation). Every call asks the person's grant (or the owner); the
   * promise waits for that and the model, with no time limit (use signal).
   * Refusals reject with an AppError: forbidden (denied, timed_out),
   * unavailable, server (failed).
   */
  images: {
    generate(options: ImageGenerateOptions): Promise<ImageGenerateResult>;
  };
  ui: {
    ready(): void;
    theme(): Record<string, string>;
    onTheme(callback: () => void): () => void;
  };
}

export interface ImageGenerateOptions {
  prompt: string;
  /** Images to edit or draw from: Blobs or Files, or an earlier result's image. */
  inputs?: Array<Blob | { result: string; index?: number }>;
  /** One of the model's sizes, such as "1024x1024" or "auto". */
  size?: string;
  count?: number;
  /** How long the result's files are kept: a duration such as "7d" (default) or "forever", within the bot's max-keep. */
  keep?: string;
  signal?: AbortSignal;
}

export interface ImageGenerateResult {
  /** The result's id, for inputs of a later call. */
  id: string;
  /** The images, served under the app's own access rules. */
  images: Array<{ url: string; mime: string; width?: number; height?: number }>;
  revisedPrompt?: string;
  /** Some of a batch's pictures failed: \`images\` has the ones made, \`failures\` the others. */
  partial?: true;
  failures?: Array<{ kind: string; message: string; fix?: string; retryAt?: number; limit?: string; providerMessage?: string }>;
  /** When the files go (ISO time), or null when kept for ever. */
  expires: string | null;
}

export interface GithubMe {
  signedIn: boolean;
  login?: string;
  avatar?: string;
  /** The person may push to the route's repository (signed in only). */
  canWrite?: boolean;
  /** The sign-in ran out: sign in again. */
  expired?: boolean;
}

export interface GithubSignIn {
  /** Why the last sign-in failed, from the address after the return: denied, expired, mismatch, github, unavailable. */
  readonly lastError?: string;
  me(): Promise<GithubMe>;
  /**
   * Navigates the page to GitHub's sign-in; it comes back to returnTo (default:
   * the app's start page). githubApp names which of the bot's GitHub Apps
   * (extensions.github.apps) to sign in through; it may be left out only when
   * the bot has one App people can sign in through.
   */
  signIn(options?: { returnTo?: string; githubApp?: string }): Promise<void>;
  signOut(): Promise<void>;
  /**
   * Approves pull request \`number\` as the person, at \`sha\` (its head commit as
   * the page showed it), when the bot allows it. Ask the person first
   * (Telegram.WebApp.showConfirm). Refusals reject with an AppError whose code
   * says why: not_allowed, not_signed_in, expired, rate_limited, not_found,
   * closed, stale_head (reload the pull request), own_pr, no_permission, github.
   */
  approve(number: number, sha: string): Promise<{ approved: true; login: string; url?: string }>;
}

export declare function connect(options?: {
  reload?: "auto" | "manual";
  onVersion?: (version: number) => void;
}): Promise<TeleclaudeApp>;
`;
