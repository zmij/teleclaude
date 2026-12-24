/**
 * The client library apps load from `<public>/_tc/sdk/teleclaude.js` (an ES
 * module, no dependencies) and its types (`teleclaude.d.ts`): `connect`,
 * `api.call` (async model routes answered on the `user` event channel, with
 * `_tc/requests` as the fallback, #156), `events` over one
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
  const relay = { ws: undefined, opening: undefined, rooms: new Map(), queue: Promise.resolve(), pending: undefined, backoff: 1000, limits: undefined };
  const RTC_KEY = "_tc_rtc";
  const byteLength = (text) => new TextEncoder().encode(text).length;
  const relayOpen = () => {
    if (relay.ws && relay.ws.readyState === 1) return Promise.resolve(relay.ws);
    if (relay.opening) return relay.opening;
    relay.opening = new Promise((resolve, reject) => {
      const ws = new WebSocket(relayUrl());
      ws.onopen = () => {
        relay.ws = ws;
        relay.opening = undefined;
        relay.backoff = 1000;
        resolve(ws);
      };
      ws.onerror = () => {};
      ws.onclose = (event) => {
        if (relay.opening && relay.ws !== ws) {
          relay.opening = undefined;
          reject(new AppError("unavailable", 0, "the relay refused the connection"));
          return;
        }
        relayClosed(ws, event.code, event.reason);
      };
      ws.onmessage = (event) => {
        let message;
        try { message = JSON.parse(event.data); } catch (_error) { return; }
        relayMessage(message);
      };
    });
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
  // for the reasons that end it (the app gone, access lost).
  const relayClosed = (ws, code, reason) => {
    if (relay.ws !== ws) return;
    relay.ws = undefined;
    if (relay.pending) {
      relay.pending.reject(new AppError("unavailable", 0, "the relay connection closed"));
      relay.pending = undefined;
    }
    const final = code === 4003;
    for (const room of [...relay.rooms.values()]) {
      if (final) room._closed(reason || "access");
      else room._state("reconnecting", { reason: reason || "dropped" });
    }
    if (!final && relay.rooms.size > 0) {
      const wait = relay.backoff;
      relay.backoff = Math.min(relay.backoff * 2, 30000);
      setTimeout(() => {
        for (const room of [...relay.rooms.values()]) room._rejoin();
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
    const rtcListeners = new Set();
    const call = (listeners, ...args) => {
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
        if (room.state !== "open" || !relay.ws) {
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
        if (relay.rooms.size === 0 && relay.ws) relay.ws.close(1000, "done");
      },
      // A direct WebRTC connection to one of the room's connections, signalled
      // through the room; falls back to the relay when it doesn't connect in time.
      direct(peer, directOptions = {}) {
        return direct(room, peer, directOptions, rtcListeners);
      },
      _message(message) {
        const data = message.d;
        if (data && typeof data === "object" && data[RTC_KEY] !== undefined && message.from && message.from.conn) {
          call(rtcListeners, data[RTC_KEY], message.from);
          return;
        }
        call(messageListeners, data, message.from);
      },
      _presence(connections) {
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
  // WebRTC through the room's signalling, with the relay as the fallback: the
  // smaller connection id offers; both sides agree on the same transport.
  const direct = (room, peer, directOptions, rtcListeners) =>
    new Promise((resolve) => {
      const viaRelay = () => {
        const listeners = new Set();
        const stop = room.onMessage((data, from) => {
          if (from && from.conn === peer) for (const listener of [...listeners]) listener(data);
        });
        return {
          kind: "relay",
          send: (data) => room.send(data, { conn: peer }),
          onMessage(callback) { listeners.add(callback); return () => listeners.delete(callback); },
          close() { stop(); listeners.clear(); },
        };
      };
      const Peer = globalThis.RTCPeerConnection;
      if (!Peer || !room.self) {
        resolve(viaRelay());
        return;
      }
      const pc = new Peer({ iceServers: directOptions.iceServers || [] });
      const offering = room.self.conn < peer;
      let settled = false;
      const signal = (payload) => room.send({ [RTC_KEY]: payload }, { conn: peer });
      const listener = (payload, from) => {
        if (from.conn !== peer) return;
        (async () => {
          if (payload.description) {
            await pc.setRemoteDescription(payload.description);
            if (payload.description.type === "offer") {
              await pc.setLocalDescription(await pc.createAnswer());
              signal({ description: pc.localDescription });
            }
          } else if (payload.candidate) {
            await pc.addIceCandidate(payload.candidate);
          }
        })().catch(() => {});
      };
      rtcListeners.add(listener);
      const finish = (transport) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rtcListeners.delete(listener);
        if (transport.kind === "relay") {
          try { pc.close(); } catch (_error) { /* closed already */ }
        }
        resolve(transport);
      };
      const timer = setTimeout(() => finish(viaRelay()), directOptions.timeoutMs || 5000);
      pc.onicecandidate = (event) => {
        if (event.candidate) signal({ candidate: event.candidate });
      };
      const useChannel = (channel) => {
        channel.onopen = () => {
          const listeners = new Set();
          channel.onmessage = (event) => {
            let data;
            try { data = JSON.parse(event.data); } catch (_error) { return; }
            for (const each of [...listeners]) each(data);
          };
          finish({
            kind: "webrtc",
            send: (data) => { channel.send(JSON.stringify(data)); return true; },
            onMessage(callback) { listeners.add(callback); return () => listeners.delete(callback); },
            close() { listeners.clear(); try { pc.close(); } catch (_error) { /* closed already */ } },
          });
        };
      };
      if (offering) {
        useChannel(pc.createDataChannel("tc"));
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => signal({ description: pc.localDescription }))
          .catch(() => finish(viaRelay()));
      } else {
        pc.ondatachannel = (event) => useChannel(event.channel);
      }
    });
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

/** A transport to one connection of a room: WebRTC when it connected, the relay otherwise. */
export interface DirectChannel {
  readonly kind: "webrtc" | "relay";
  send(data: unknown): boolean;
  onMessage(callback: (data: unknown) => void): () => void;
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
   * through the room, with STUN servers of the app's choosing; the relay when it
   * doesn't connect within timeoutMs (default 5000) or the WebView has no WebRTC.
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
}

export declare function connect(options?: {
  reload?: "auto" | "manual";
  onVersion?: (version: number) => void;
}): Promise<TeleclaudeApp>;
`;
