/**
 * The client library apps load from `<public>/_tc/sdk/teleclaude.js` (an ES
 * module, no dependencies) and its types (`teleclaude.d.ts`): `connect`,
 * `api.call` (async model routes answered on the `user` event channel, with
 * `_tc/requests` as the fallback, #156), `events` over one
 * `_tc/events` stream and `reload: "auto"` on `version` events (#157), with
 * `_tc/version` polled while the stream is down. Sandboxed apps (#160) take a
 * bearer token from the URL fragment, keep it in memory only, send it on
 * every request and renew it through `_tc/token`. `signIn` starts "Log In with
 * Telegram" (#289) from any element the page draws, by redirect or in a popup
 * (told back over a BroadcastChannel), and `signIn.telegramButton` is the
 * default look. See docs/apps.md.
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

/** The BroadcastChannel a popup sign-in reports on (the switchboard's callback page posts to it). */
const SIGN_IN_CHANNEL = "tc-sign-in";
/** How long a popup sign-in is waited for: as long as the switchboard keeps a started one (10 minutes). */
const SIGN_IN_WAIT_MS = 10 * 60 * 1000;
let signInInfo;
/** The page's app and how a person may sign in to it (<mount>_tc/sign-in, no session needed). */
function signInMethods() {
  if (!signInInfo) {
    signInInfo = (async () => {
      const probe = await fetch(location.pathname, { method: "HEAD", credentials: "same-origin", cache: "no-store" });
      const mount = probe.headers.get("x-teleclaude-mount");
      if (!mount) throw new AppError("not_found", probe.status, "not a teleclaude app page");
      const info = await request(mount + "_tc/sign-in");
      return { mount, ...(info || {}) };
    })();
    signInInfo.catch(() => { signInInfo = undefined; });
  }
  return signInInfo;
}

/**
 * The default button's look, with zero specificity (:where), so any rule of
 * the page's own wins without !important.
 */
const TELEGRAM_LOGIN_CSS =
  ":where(.tc-telegram-login) { font: 500 16px system-ui, sans-serif; color: #fff; background: #2AABEE; border: 0; border-radius: 22px; padding: 10px 22px; cursor: pointer; }\\n" +
  ":where(.tc-telegram-login-error) { color: #c62828; font: 14px system-ui, sans-serif; }";
let telegramLoginStyled = false;
/**
 * Adds the default look to the document once: a constructed stylesheet, which
 * the app's CSP doesn't govern (its style-src may refuse inline styles), else
 * a <style data-tc-telegram-login> element.
 */
function styleTelegramLogin() {
  if (telegramLoginStyled) return;
  telegramLoginStyled = true;
  if (typeof CSSStyleSheet === "function" && "adoptedStyleSheets" in document) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(TELEGRAM_LOGIN_CSS);
      document.adoptedStyleSheets = [sheet, ...document.adoptedStyleSheets];
      return;
    } catch {}
  }
  const style = document.createElement("style");
  style.setAttribute("data-tc-telegram-login", "");
  style.textContent = TELEGRAM_LOGIN_CSS;
  (document.head || document.documentElement).prepend(style);
}

/** The parts of a location's fragment (after "#", split at "&"). */
function hashParts(hash) {
  return String(hash || "").replace(/^#/, "").split("&").filter((part) => part !== "");
}

/**
 * Why the last "Log In with Telegram" was refused, when the switchboard sent
 * the page back with telegram=failed:<code> in its fragment (an app's own
 * sign-in page): denied, expired, browser or failed. Read once, at load; that
 * part of the fragment then leaves the address (history.replaceState), the
 * rest of it stays.
 */
function takeTelegramFailure() {
  if (typeof location === "undefined") return undefined;
  const parts = hashParts(location.hash);
  const failed = parts.map((part) => /^telegram=failed:([a-z]+)$/.exec(part)).find(Boolean);
  if (!failed) return undefined;
  const rest = parts.filter((part) => !part.startsWith("telegram=failed:"));
  if (typeof history !== "undefined" && history.replaceState) {
    try {
      history.replaceState(history.state, "", location.pathname + (location.search || "") + (rest.length ? "#" + rest.join("&") : ""));
    } catch {}
  }
  return failed[1];
}
const telegramFailure = takeTelegramFailure();

/** This page as a sign-in's place to come back to: its path and fragment (without a sign-in failure). */
function thisPage() {
  const rest = hashParts(location.hash).filter((part) => !part.startsWith("telegram=failed:"));
  return location.pathname + (rest.length ? "#" + rest.join("&") : "");
}

/** Hears popup sign-ins to this page's app (any window of it); returns a function that stops. */
function hearSignIns(app, callback) {
  if (typeof BroadcastChannel !== "function") return () => {};
  const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
  channel.onmessage = (event) => {
    const data = event.data || {};
    if (data.app === app) callback(data);
  };
  return () => channel.close();
}

export const signIn = {
  /**
   * Why the last redirect sign-in was refused, read from the address at load
   * (telegram=failed:<code>): denied, expired, browser or failed; undefined
   * when it wasn't.
   */
  lastError: telegramFailure,
  /** How a person may sign in here: { telegram: boolean }. */
  async methods() {
    const info = await signInMethods();
    return { telegram: Boolean(info.telegram) };
  },
  /**
   * Starts "Log In with Telegram". By default the page goes to Telegram and
   * comes back to returnTo (default: this page, its fragment too) signed in;
   * the promise never settles. With popup: true it opens a window instead and
   * resolves with the person (as whoami says) once they signed in there, or
   * rejects with an AppError (unauthorized: refused, with reason denied,
   * expired, browser or failed; timeout: never came back). A blocked popup,
   * or a sandboxed app, falls back to the redirect.
   */
  async telegram(options = {}) {
    const info = await signInMethods();
    if (!info.telegram) throw new AppError("unavailable", 404, "Log In with Telegram isn't offered here");
    const url = info.telegram.start + "&return=" + encodeURIComponent(options.returnTo || thisPage());
    const popup = options.popup === true && info.telegram.popup && typeof BroadcastChannel === "function";
    if (!popup) {
      location.assign(url);
      return new Promise(() => {});
    }
    return new Promise((resolve, reject) => {
      let stop = () => {};
      const timer = setTimeout(() => { stop(); reject(new AppError("timeout", 0, "the sign-in didn't come back")); }, SIGN_IN_WAIT_MS);
      stop = hearSignIns(info.app, (data) => {
        clearTimeout(timer);
        stop();
        if (data.ok) {
          request(info.mount + "_tc/whoami").then((who) => resolve(who.user), reject);
        } else {
          const refused = new AppError("unauthorized", 401, data.message || "the sign-in was refused");
          refused.reason = data.code || "failed";
          reject(refused);
        }
      });
      const opened = window.open(url + "&popup=1", "tc-sign-in", "popup,width=520,height=680");
      if (!opened) {
        clearTimeout(timer);
        stop();
        location.assign(url);
      }
    });
  },
  /**
   * Calls back with { ok, code?, message? } whenever a popup sign-in to this
   * page's app ends, in any of its windows (code: why it was refused, as
   * lastError); resolves to a function that stops.
   */
  async onSignIn(callback) {
    const info = await signInMethods();
    return hearSignIns(info.app, callback);
  },
  /**
   * The default "Log In with Telegram" button, put in element (replacing what
   * it holds); returns the button. options: popup, returnTo, text, style
   * (false: no default look, only the classes), and onSignIn(user) for a
   * popup sign-in (default: reload the page). It sets no inline styles: its
   * look is a zero-specificity stylesheet on the classes tc-telegram-login and
   * tc-telegram-login-error, which the page's own CSS overrides.
   */
  telegramButton(element, options = {}) {
    if (options.style !== false) styleTelegramLogin();
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tc-telegram-login";
    button.textContent = options.text || "Log in with Telegram";
    const note = document.createElement("p");
    note.className = "tc-telegram-login-error";
    button.addEventListener("click", () => {
      note.textContent = "";
      button.disabled = true;
      signIn.telegram({ popup: options.popup, returnTo: options.returnTo }).then(
        (user) => {
          button.disabled = false;
          if (options.onSignIn) options.onSignIn(user);
          else location.reload();
        },
        (error) => {
          button.disabled = false;
          note.textContent = error.message || "Signing in failed.";
        },
      );
    });
    element.replaceChildren(button, note);
    // Hidden until it is known that the bot offers it here.
    button.hidden = true;
    signInMethods().then((info) => { button.hidden = !info.telegram; }, () => {});
    return button;
  },
};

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
        comment(number, body) {
          return request(base + "issues/" + encodeURIComponent(String(number)) + "/comments", jsonBody("POST", { body }));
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
  // Rooms (docs/apps.md#rooms): one WebSocket to the relay (_tc/relay) for
  // every room the page joined. A room's ticket comes from the app's rooms
  // route; the socket reconnects by itself and rejoins through that route.
  const relayUrl = () => {
    const url = new URL(mount + "_tc/relay", location.href);
    url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
    return url.href;
  };
  // relay.current is the socket being opened or open: events from any other
  // (an old one still closing) are ignored.
  const relay = { ws: undefined, current: undefined, opening: undefined, rooms: new Map(), queue: Promise.resolve(), pending: undefined, backoff: 1000, limits: undefined };
  const RTC_KEY = "_tc_rtc";
  const byteLength = (text) => new TextEncoder().encode(text).length;
  const relayOpen = () => {
    if (relay.ws && relay.ws.readyState === 1) return Promise.resolve(relay.ws);
    if (relay.opening) return relay.opening;
    // The open socket is going (its close event not here yet): it ends now,
    // for the rooms on it to rejoin over the next one.
    if (relay.ws) relayClosed(relay.ws, 1006, "dropped");
    const ws = new WebSocket(relayUrl());
    relay.current = ws;
    relay.opening = new Promise((resolve, reject) => {
      ws.onopen = () => {
        if (relay.current !== ws) return;
        relay.ws = ws;
        relay.opening = undefined;
        relay.backoff = 1000;
        resolve(ws);
      };
      ws.onerror = () => {};
      ws.onclose = (event) => {
        if (relay.current !== ws) {
          // Replaced while opening: its promise is no one's any more.
          reject(new AppError("unavailable", 0, "the relay connection was replaced"));
          return;
        }
        if (relay.ws !== ws) {
          relay.current = undefined;
          relay.opening = undefined;
          reject(new AppError("unavailable", 0, "the relay refused the connection"));
          return;
        }
        relayClosed(ws, event.code, event.reason);
      };
      ws.onmessage = (event) => {
        if (relay.current !== ws) return;
        let message;
        try { message = JSON.parse(event.data); } catch (_error) { return; }
        relayMessage(message);
      };
    });
    relay.opening.catch(() => {});
    return relay.opening;
  };
  const relayMessage = (message) => {
    const room = message.group !== undefined ? relay.rooms.get(message.group) : undefined;
    const pending = relay.pending;
    if (message.t === "admitted") {
      if (message.limits) relay.limits = message.limits;
      if (pending && pending.group === message.group) {
        relay.pending = undefined;
        pending.resolve(message);
      }
      return;
    }
    if (message.t === "error") {
      if (pending && ["bad_ticket", "too_many", "full", "not_admitted", "bad_request"].includes(message.code) && (message.group === undefined || message.group === pending.group)) {
        relay.pending = undefined;
        pending.reject(new AppError(message.code, 0, message.code));
        return;
      }
      if (room) room._state("error", { code: message.code });
      else for (const each of relay.rooms.values()) each._state("error", { code: message.code });
      return;
    }
    if (!room) return;
    if (message.t === "msg") room._message(message);
    else if (message.t === "presence") room._presence(message.connections);
    else if (message.t === "closed") room._closed(message.reason);
  };
  // The socket went: every room still wanted rejoins (after a back-off), but
  // for the reasons that end it (the app gone, access lost). A room still
  // joining is left to its own admission, which this closing refuses.
  const relayClosed = (ws, code, reason) => {
    if (relay.ws !== ws) return;
    relay.ws = undefined;
    if (relay.current === ws) relay.current = undefined;
    if (relay.pending) {
      relay.pending.reject(new AppError("unavailable", 0, "the relay connection closed"));
      relay.pending = undefined;
    }
    const final = code === 4003;
    const joined = [...relay.rooms.values()].filter((room) => room.state !== "connecting");
    for (const room of joined) {
      if (final) room._closed(reason || "access");
      else room._state("reconnecting", { reason: reason || "dropped" });
    }
    if (!final && joined.length > 0) {
      const wait = relay.backoff;
      relay.backoff = Math.min(relay.backoff * 2, 30000);
      setTimeout(() => {
        for (const room of joined) room._rejoin();
      }, wait);
    }
  };
  // One admission at a time on the socket: its answer is the next admitted (or refusal).
  const relayAdmit = (group, ticket) => {
    const run = relay.queue.then(async () => {
      const ws = await relayOpen();
      return new Promise((resolve, reject) => {
        relay.pending = { group, resolve, reject };
        ws.send(JSON.stringify({ t: "admit", ticket }));
      });
    });
    relay.queue = run.catch(() => {});
    return run;
  };
  const openRoom = (name, joinOptions) => {
    const messageListeners = new Set();
    const presenceListeners = new Set();
    const stateListeners = new Set();
    // direct(): the running attempts by the peer's connection, and what a
    // peer signalled before direct() was called for it (its latest offer and
    // what followed it, one slot per peer, gone with the peer's connection),
    // and, offering, how the last attempt with each peer ended.
    const rtc = { attempts: new Map(), pending: new Map(), decided: new Map() };
    const call =(listeners, ...args) => {
      for (const listener of [...listeners]) {
        try { listener(...args); } catch (_error) { /* a listener's own failure */ }
      }
    };
    const ask = () => app.api.call(joinOptions.route || "rooms", joinOptions.body || { op: "join", room: name });
    let wanted = true;
    let rejoining = false;
    const room = {
      name,
      self: undefined,
      members: [],
      meta: undefined,
      connected: [],
      state: "connecting",
      send(data, target = {}) {
        if ((room.state !== "open" && room.state !== "rejoined") || !relay.ws) {
          room._state("error", { code: "not_connected" });
          return false;
        }
        const envelope = { t: "send", group: name, d: data === undefined ? null : data };
        if (target.to !== undefined) envelope.to = target.to;
        if (target.conn !== undefined) envelope.conn = target.conn;
        const text = JSON.stringify(envelope);
        if (relay.limits && byteLength(text) > relay.limits.maxMessageBytes) {
          room._state("error", { code: "too_large" });
          return false;
        }
        relay.ws.send(text);
        return true;
      },
      onMessage(callback) {
        messageListeners.add(callback);
        return () => messageListeners.delete(callback);
      },
      onPresence(callback) {
        presenceListeners.add(callback);
        return () => presenceListeners.delete(callback);
      },
      onState(callback) {
        stateListeners.add(callback);
        return () => stateListeners.delete(callback);
      },
      close() {
        if (!wanted) return;
        wanted = false;
        relay.rooms.delete(name);
        if (relay.ws && relay.ws.readyState === 1) relay.ws.send(JSON.stringify({ t: "leave", group: name }));
        room._state("closed", { reason: "left" });
        if (relay.rooms.size === 0 && relay.current) {
          // Done with the socket: it is no one's from now, whatever it still says.
          const ws = relay.current;
          relay.ws = undefined;
          relay.current = undefined;
          relay.opening = undefined;
          ws.close(1000, "done");
        }
      },
      // A direct WebRTC connection to one of the room's connections, signalled
      // through the room; the relay when it doesn't connect in time.
      direct(peer, directOptions = {}) {
        const running = rtc.attempts.get(peer);
        if (running) return running.promise;
        return direct(room, peer, directOptions, rtc);
      },
      // The room's connections as the relay lists them ({user, conn, since}).
      _connections: [],
      _message(message) {
        const data = message.d;
        const from = message.from;
        if (data && typeof data === "object" && data[RTC_KEY] !== undefined && from && from.conn) {
          const payload = data[RTC_KEY];
          const attempt = rtc.attempts.get(from.conn);
          if (payload && typeof payload === "object" && payload.ask) answerAsk(room, rtc, payload, from);
          else if (attempt) attempt.handle(payload, from);
          else keepSignal(rtc.pending, payload, from);
          return;
        }
        call(messageListeners, data, from);
      },
      _presence(connections) {
        room._connections = connections || [];
        for (const kept of [rtc.pending, rtc.decided]) {
          for (const conn of [...kept.keys()]) {
            if (!room._connections.some((each) => each.conn === conn)) kept.delete(conn);
          }
        }
        room.connected = peopleOf(connections);
        call(presenceListeners, room.connected);
      },
      _state(state, detail) {
        if (state !== "error") room.state = state;
        call(stateListeners, state, detail || {});
      },
      _closed(reason) {
        if (reason === "slow" || reason === "restart") {
          // Not an end: the room rejoins and resyncs.
          room._state("reconnecting", { reason });
          setTimeout(() => room._rejoin(), 1000);
          return;
        }
        wanted = false;
        relay.rooms.delete(name);
        room._state("closed", { reason });
      },
      async _rejoin() {
        if (!wanted || rejoining) return;
        rejoining = true;
        try {
          await admit(await ask());
          room._state("rejoined");
        } catch (error) {
          if (error && ["not_member", "no_room", "forbidden", "unauthorized", "not_found", "gone"].includes(error.code)) {
            room._closed(error.code);
          } else {
            room._state("reconnecting", { reason: "retry" });
            setTimeout(() => room._rejoin(), relay.backoff);
            relay.backoff = Math.min(relay.backoff * 2, 30000);
          }
        } finally {
          rejoining = false;
        }
      },
    };
    const admit = async (answer) => {
      if (!answer || typeof answer.ticket !== "string") throw new AppError("server", 0, "the rooms route gave no ticket");
      room.members = answer.members || [];
      room.meta = answer.meta;
      relay.rooms.set(name, room);
      const admitted = await relayAdmit(name, answer.ticket);
      room.self = { user: admitted.user, conn: admitted.conn };
      // Signalling kept for the old connection is for no one now.
      rtc.pending.clear();
      rtc.decided.clear();
      room._connections = admitted.connections || [];
      room.connected = peopleOf(admitted.connections);
      room.state = "open";
      call(presenceListeners, room.connected);
    };
    return { room, ask, admit };
  };
  const peopleOf = (connections) => {
    const people = new Map();
    for (const connection of connections || []) {
      const seen = people.get(connection.user);
      if (seen) {
        seen.conns.push(connection.conn);
        seen.since = Math.min(seen.since, connection.since);
      } else {
        people.set(connection.user, { user: connection.user, conns: [connection.conn], since: connection.since });
      }
    }
    return [...people.values()];
  };
  // direct() (docs/apps.md#rooms). The smaller connection id offers, and it
  // alone decides: webrtc when its data channel opens within timeoutMs, told
  // as the channel's first frame; the relay otherwise, told through the room.
  // The other side follows; it never decides by its own clock once it heard an
  // offer, and asks again every timeoutMs while no decision came. Signalling:
  // {id, description}, {id, candidate}, {id, decide: "relay"}, {id, ask: true}.
  // The channel's frames: {c: "webrtc"} (the decision), {d: data}.
  const keepSignal = (pending, payload, from) => {
    if (!payload || typeof payload !== "object" || typeof payload.id !== "string") return;
    const slot = pending.get(from.conn);
    if (payload.description && payload.description.type === "offer") {
      pending.set(from.conn, { id: payload.id, from, items: [payload] });
    } else if (slot && slot.id === payload.id) {
      if (payload.decide !== undefined) pending.delete(from.conn);
      else if (payload.candidate) slot.items.push(payload);
    }
  };
  // The answering side asks for a decision it never got (lost, say, to a rate
  // limit): an attempt that is over was the relay unless its channel opened.
  const answerAsk = (room, rtc, payload, from) => {
    if (typeof payload.id !== "string") return;
    const running = rtc.attempts.get(from.conn);
    if (running && running.id === payload.id) return;
    const last = rtc.decided.get(from.conn);
    if (last && last.id === payload.id && last.kind === "webrtc") return;
    quietSend(room, { [RTC_KEY]: { id: payload.id, decide: "relay" } }, from.conn);
  };
  // Signalling goes only while it can (no error states for the app's onState).
  const quietSend = (room, data, conn) => {
    if (room.state !== "open" && room.state !== "rejoined") return false;
    if (!room._connections.some((each) => each.conn === conn)) return false;
    return room.send(data, { conn });
  };
  const attemptId = () =>
    globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  // A transport's end, told once to its onClose listeners (later ones hear it at once).
  const endings = () => {
    const listeners = new Set();
    let reason;
    const tell = (callback) => {
      try { callback({ reason }); } catch (_error) { /* a listener's own failure */ }
    };
    return {
      get ended() { return reason !== undefined; },
      on(callback) {
        if (reason !== undefined) {
          queueMicrotask(() => tell(callback));
          return () => {};
        }
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
      end(why, quiet) {
        if (reason !== undefined) return;
        reason = why;
        const all = [...listeners];
        listeners.clear();
        if (!quiet) for (const callback of all) tell(callback);
      },
    };
  };
  // The relay to the peer's page; when that page reconnects (a new connection
  // id), to its person's newest connection in the room.
  const relayTransport = (room, peer, peerUser) => {
    const ends = endings();
    const listeners = new Set();
    let conn = peer;
    const here = (each) => room._connections.some((connection) => connection.conn === each);
    const follow = () => {
      if (peerUser === undefined || here(conn)) return;
      let newest;
      for (const connection of room._connections) {
        if (connection.user === peerUser && (!newest || connection.since > newest.since)) newest = connection;
      }
      if (newest) conn = newest.conn;
    };
    const stops = [
      room.onMessage((data, from) => {
        if (!from || from.conn === undefined) return;
        if (from.conn !== conn) {
          if (peerUser === undefined || from.user !== peerUser || here(conn)) return;
          conn = from.conn;
        }
        for (const listener of [...listeners]) {
          try { listener(data); } catch (_error) { /* a listener's own failure */ }
        }
      }),
      room.onPresence(follow),
      room.onState((state, detail) => {
        if (state === "closed") end(detail.reason || "closed");
      }),
    ];
    const end = (reason, quiet) => {
      if (ends.ended) return;
      for (const stop of stops) stop();
      listeners.clear();
      ends.end(reason, quiet);
    };
    if (room.state === "closed") end("closed");
    return {
      kind: "relay",
      get open() { return !ends.ended; },
      get peer() { return conn; },
      send(data) {
        if (ends.ended) return false;
        follow();
        return room.send(data, { conn });
      },
      onMessage(callback) { listeners.add(callback); return () => listeners.delete(callback); },
      onClose(callback) { return ends.on(callback); },
      close() { end("local", true); },
    };
  };
  // A data channel: its end (closed, the connection failed, a send that
  // failed) is told on onClose; send never throws.
  const channelTransport = (pc, channel, peer, onControl) => {
    const ends = endings();
    const listeners = new Set();
    const end = (reason, quiet) => {
      if (ends.ended) return;
      listeners.clear();
      try { pc.close(); } catch (_error) { /* closed already */ }
      ends.end(reason, quiet);
    };
    channel.onmessage = (event) => {
      let frame;
      try { frame = JSON.parse(event.data); } catch (_error) { return; }
      if (!frame || typeof frame !== "object") return;
      if (frame.c !== undefined) {
        onControl(frame.c);
        return;
      }
      if (!("d" in frame)) return;
      for (const listener of [...listeners]) {
        try { listener(frame.d); } catch (_error) { /* a listener's own failure */ }
      }
    };
    channel.onclose = () => end("closed");
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") end("failed");
      else if (pc.connectionState === "closed") end("closed");
    };
    const sendFrame = (frame) => {
      if (ends.ended) return false;
      if (channel.readyState !== "open") {
        end("closed");
        return false;
      }
      let text;
      try { text = JSON.stringify(frame); } catch (_error) { return false; }
      try {
        channel.send(text);
        return true;
      } catch (_error) {
        end("send_failed");
        return false;
      }
    };
    return {
      sendFrame,
      end,
      ends,
      api: {
        kind: "webrtc",
        get open() { return !ends.ended; },
        get peer() { return peer; },
        send: (data) => sendFrame({ d: data === undefined ? null : data }),
        onMessage(callback) { listeners.add(callback); return () => listeners.delete(callback); },
        onClose(callback) { return ends.on(callback); },
        close() { end("local", true); },
      },
    };
  };
  const direct = (room, peer, directOptions, rtc) => {
    let handle = () => {};
    let id;
    const attempt = {
      get id() { return id; },
      handle: (payload, from) => handle(payload, from),
    };
    attempt.promise = new Promise((resolve) => {
      const seen = room._connections.find((connection) => connection.conn === peer);
      let peerUser = seen ? seen.user : undefined;
      const Peer = globalThis.RTCPeerConnection;
      if (!Peer || !room.self || !seen) {
        // No WebRTC here, or the peer isn't in the room: the other side, if
        // it offers, gets no answer and decides for the relay at its deadline.
        resolve(relayTransport(room, peer, peerUser));
        return;
      }
      const offering = room.self.conn < peer;
      const timeoutMs = directOptions.timeoutMs || 5000;
      let pc;
      let ops = Promise.resolve();
      let settled = false;
      let channelOpen = false;
      let timer;
      const stops = [];
      const signal = (payload) => quietSend(room, { [RTC_KEY]: { id, ...payload } }, peer);
      const finish = (transport) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rtc.attempts.delete(peer);
        if (offering) rtc.decided.set(peer, { id, kind: transport.kind });
        for (const stop of stops) stop();
        resolve(transport);
      };
      const closePc = () => {
        if (pc) {
          try { pc.close(); } catch (_error) { /* closed already */ }
        }
      };
      const toRelay = () => {
        if (settled) return;
        closePc();
        finish(relayTransport(room, peer, peerUser));
      };
      // The offerer's decision for the relay, told to the other side.
      const decideRelay = () => {
        if (settled) return;
        signal({ decide: "relay" });
        toRelay();
      };
      // Steps on one connection, in order (a candidate needs the description first).
      const run = (step) => {
        const current = pc;
        ops = ops.then(() => (current === pc && !settled ? step(current) : undefined)).catch(() => {});
      };
      // A connection's own candidates go after its description (the other
      // side can't add one before it).
      const makePc = () => {
        const made = new Peer({ iceServers: directOptions.iceServers || [] });
        const early = [];
        made.described = (description) => {
          if (made !== pc || settled) return;
          signal({ description });
          made.described = undefined;
          for (const candidate of early.splice(0)) signal({ candidate });
        };
        made.onicecandidate = (event) => {
          if (!event.candidate || made !== pc || settled) return;
          if (made.described) early.push(event.candidate);
          else signal({ candidate: event.candidate });
        };
        return made;
      };
      const useChannel = (channel, owner) => {
        const transport = channelTransport(owner, channel, peer, (control) => {
          if (!offering && control === "webrtc" && owner === pc) finish(transport.api);
        });
        // Closed before the decision: the relay (the offerer decided so, or will).
        transport.ends.on(() => {
          if (owner !== pc) return;
          if (offering) decideRelay();
          else toRelay();
        });
        channel.onopen = () => {
          if (settled || owner !== pc) {
            transport.end("superseded", true);
            return;
          }
          if (!offering) {
            channelOpen = true;
            return;
          }
          if (transport.sendFrame({ c: "webrtc" })) finish(transport.api);
          else decideRelay();
        };
      };
      // Answering, once an offer came: asks again every timeoutMs until decided.
      const askLater = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (settled) return;
          signal({ ask: true });
          askLater();
        }, timeoutMs);
      };
      handle = (payload, from) => {
        if (!payload || typeof payload !== "object" || typeof payload.id !== "string") return;
        if (from && from.user !== undefined) peerUser = from.user;
        if (offering) {
          if (payload.id !== id) return;
          if (payload.description && payload.description.type === "answer") {
            run((current) => current.setRemoteDescription(payload.description));
          } else if (payload.candidate) {
            run((current) => current.addIceCandidate(payload.candidate));
          }
          return;
        }
        if (payload.description && payload.description.type === "offer") {
          if (payload.id !== id) {
            // A new offer (the first, or the offerer started again).
            closePc();
            id = payload.id;
            channelOpen = false;
            pc = makePc();
            const owner = pc;
            owner.ondatachannel = (event) => useChannel(event.channel, owner);
            askLater();
          }
          run(async (current) => {
            await current.setRemoteDescription(payload.description);
            await current.setLocalDescription(await current.createAnswer());
            if (current.described) current.described(current.localDescription);
          });
          return;
        }
        if (payload.id !== id) return;
        if (payload.candidate) run((current) => current.addIceCandidate(payload.candidate));
        else if (payload.decide === "relay") toRelay();
      };
      rtc.attempts.set(peer, attempt);
      // The peer's page went, or this one lost the relay: the relay (which
      // follows the peer's next connection). The other side sees this one go
      // and does the same. A channel already open waits for the decision on it.
      stops.push(
        room.onPresence(() => {
          if (!room._connections.some((connection) => connection.conn === peer)) toRelay();
        }),
        room.onState((state) => {
          if (state === "closed" || (state === "reconnecting" && !channelOpen)) toRelay();
        }),
      );
      if (offering) {
        id = attemptId();
        rtc.pending.delete(peer);
        timer = setTimeout(decideRelay, timeoutMs);
        pc = makePc();
        const owner = pc;
        useChannel(owner.createDataChannel("tc"), owner);
        owner
          .createOffer()
          .then((offer) => owner.setLocalDescription(offer))
          .then(() => {
            if (owner.described) owner.described(owner.localDescription);
          })
          .catch(() => decideRelay());
      } else {
        timer = setTimeout(toRelay, timeoutMs);
        const slot = rtc.pending.get(peer);
        rtc.pending.delete(peer);
        if (slot) for (const item of slot.items) handle(item, slot.from);
      }
    });
    return attempt.promise;
  };
  app.rooms = {
    async join(name, joinOptions = {}) {
      const existing = relay.rooms.get(name);
      if (existing) return existing;
      const { room, ask, admit } = openRoom(name, joinOptions);
      try {
        await admit(await ask());
      } catch (error) {
        relay.rooms.delete(name);
        throw error;
      }
      return room;
    },
    async mine(mineOptions = {}) {
      const answer = await app.api.call(mineOptions.route || "rooms", { op: "mine" });
      return (answer && answer.rooms) || [];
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
  /** Why a popup sign-in was refused (signIn.telegram): as SignIn.lastError. */
  readonly reason?: TelegramSignInFailure;
}

export interface TeleclaudeApp extends AppContext {
  api: { call<T = unknown>(route: string, body?: unknown, options?: CallOptions): Promise<T> };
  /**
   * Live events (_tc/events): "app" (everyone who may open the app), "user"
   * (this person only: async answers, the server code's events for them), "_version"
   * and the named channels sessions and the app's server code push to. One stream serves every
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
  /**
   * Rooms (docs/apps.md#rooms): pages of the people the app's server code
   * put in a room, talking through the switchboard's relay (one WebSocket
   * for all the page's rooms). join asks the app's rooms route (default
   * "rooms", a code route that answers with tc.rooms.serve()) for a ticket;
   * refusals reject with an AppError (not_member, no_room, ...).
   */
  rooms: {
    join(name: string, options?: { route?: string; body?: unknown }): Promise<AppRoom>;
    /** The rooms this person is in (after a reload, say). */
    mine(options?: { route?: string }): Promise<RoomInfo[]>;
  };
}

/** A person's open pages in a room. */
export interface RoomPresence {
  user: number;
  conns: string[];
  since: number;
}

export interface RoomInfo {
  name: string;
  members: number[];
  meta: unknown;
  expires: number | null;
  connected: RoomPresence[];
}

/** Who sent a room's message: a page (its person and connection), or the app's server code. */
export type RoomSender = { user: number; conn: string } | { app: true };

/**
 * open; reconnecting (dropped, slow, a restart: it rejoins by itself); rejoined (resync
 * your state); closed (detail.reason: left, evicted, access, not_member, no_room, ...);
 * error (detail.code: rate_limited, too_large, not_connected, no_target, ...: nothing was sent).
 */
export type RoomState = "open" | "reconnecting" | "rejoined" | "closed" | "error";

/**
 * A transport to one connection of a room: WebRTC when it connected, the relay
 * otherwise. Both sides always get the same kind: the side with the smaller
 * connection id decides, and the other follows.
 */
export interface DirectChannel {
  readonly kind: "webrtc" | "relay";
  /** False once it ended (onClose told why): send then returns false. */
  readonly open: boolean;
  /** The peer's connection now: the relay follows the peer's page when it reconnects. */
  readonly peer: string;
  /** Never throws: false when it can't go (a relay send also says why on the room's onState). */
  send(data: unknown): boolean;
  onMessage(callback: (data: unknown) => void): () => void;
  /**
   * Once, when it ends by itself: webrtc with closed (either side closed it,
   * or the network went), failed (the connection failed) or send_failed; relay
   * when the room closes for the page (the room's reason). Not for close().
   * Call direct() again for a new one.
   */
  onClose(callback: (detail: { reason: string }) => void): () => void;
  close(): void;
}

export interface AppRoom {
  readonly name: string;
  readonly self: { user: number; conn: string };
  readonly members: number[];
  readonly meta: unknown;
  /** Who is connected now, from the relay. */
  readonly connected: RoomPresence[];
  readonly state: "connecting" | "open" | "reconnecting" | "rejoined" | "closed";
  /**
   * Any JSON value, to everyone else in the room, one person's pages (to) or
   * one connection (conn). Never throws: false, with an "error" state, when
   * it can't go (too large, not connected).
   */
  send(data: unknown, target?: { to?: number; conn?: string }): boolean;
  /** What others sent: another person's input, so validate it and show it as text. */
  onMessage(callback: (data: unknown, from: RoomSender) => void): () => void;
  onPresence(callback: (connected: RoomPresence[]) => void): () => void;
  onState(callback: (state: RoomState, detail: { reason?: string; code?: string }) => void): () => void;
  /** Leaves the room (it stays, for the app's code to close). */
  close(): void;
  /**
   * A direct WebRTC data channel to one of the room's connections, signalled
   * through the room, with STUN servers of the app's choosing (iceServers:
   * none unless given); the relay when it doesn't connect within timeoutMs
   * (default 5000) or the WebView has no WebRTC. Both pages call it for each
   * other, early: an offer that came first waits for the call.
   */
  direct(conn: string, options?: { iceServers?: RTCIceServer[]; timeoutMs?: number }): Promise<DirectChannel>;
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
  /**
   * Comments \`body\` on issue or pull request \`number\` as the person, when the
   * bot allows it: \`body\` must equal one of the bot's
   * extensions.github.user-auth.comments exactly. Ask the person first.
   * Refusals reject with an AppError whose code says why: not_allowed,
   * body_not_allowed, not_signed_in, expired, rate_limited, not_found, closed,
   * no_permission, github. \`url\` is the comment's page on GitHub.
   */
  comment(number: number, body: string): Promise<{ commented: true; login: string; url?: string }>;
}

export interface SignInOptions {
  /** Open Telegram in a popup and resolve with the person, instead of leaving the page. */
  popup?: boolean;
  /** A page of the app to come back to (a path under its mount, may have a #fragment); default: this page and its fragment. */
  returnTo?: string;
}

/**
 * Why "Log In with Telegram" was refused: denied (no access to the app),
 * expired (unknown, used or expired sign-in), browser (started in another
 * browser, or its cookie wasn't kept), failed (anything else).
 */
export type TelegramSignInFailure = "denied" | "expired" | "browser" | "failed";

export interface SignIn {
  /**
   * Why the last redirect sign-in was refused, when the switchboard sent the
   * page back with telegram=failed:<code> in its fragment (apps with their own
   * sign-in page); read at load, and that part of the fragment is cleared.
   */
  readonly lastError?: TelegramSignInFailure;
  /** How a person may sign in here. */
  methods(): Promise<{ telegram: boolean }>;
  /**
   * Starts "Log In with Telegram": by redirect (never settles), or with popup the
   * person once signed in; rejects with an AppError (unavailable; unauthorized,
   * with its reason; timeout).
   */
  telegram(options?: SignInOptions): Promise<AppUser>;
  /** Hears popup sign-ins to this app ending, in any of its windows. */
  onSignIn(
    callback: (result: { ok: boolean; code?: TelegramSignInFailure; message?: string }) => void,
  ): Promise<() => void>;
  /**
   * The default button, in element; onSignIn defaults to reloading the page.
   * Its look has zero specificity: the page's own CSS on its classes wins.
   */
  telegramButton(
    element: Element,
    options?: SignInOptions & {
      text?: string;
      /** false: no default look, only the classes tc-telegram-login and tc-telegram-login-error. */
      style?: boolean;
      onSignIn?: (user: AppUser) => void;
    },
  ): HTMLButtonElement;
}

/** Signing in without a session (docs/apps.md#log-in-with-telegram); works before connect(). */
export declare const signIn: SignIn;

export declare function connect(options?: {
  reload?: "auto" | "manual";
  onVersion?: (version: number) => void;
}): Promise<TeleclaudeApp>;
`;
