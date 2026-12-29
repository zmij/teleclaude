import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";
import type {
  AppContext,
  AppPageDefinition,
  AppPerson,
  AppRouteAnswer,
} from "../extension-sdk/index.js";
import {
  type AnswerStatus,
  type AppRoute,
  AUTH_RATE,
  appCsp,
  checkAppId,
  contentTypeOf,
  EVENTS_CONNECT_RATE,
  isServerFile,
  isSignInFile,
  MAX_ROUTE_INSTRUCTIONS,
  type ModelHandler,
  REQUEST_ID,
  REQUESTS_POLL_RATE,
  type RouteAccess,
  SESSION_MAX_MS,
  TC_SEGMENT,
} from "../shared/apps.js";
import { isMemberStanding, type Standing, standingMayUseModels } from "../shared/protocol.js";
import { routeNames } from "../shared/routes.js";
import { type AppAnswer, answerResponse } from "./app-requests.js";
import { SDK_DTS, SDK_JS } from "./app-sdk.js";
import type { AppLaunchChat, AppRecord } from "./app-store.js";
import { bearerOf } from "./app-tokens.js";
import type { AppAccessNote } from "./apps-access.js";
import { type AppsService, hashToken, type OpenerAccess } from "./apps-service.js";
import { LOGIN_FLOW_TTL_MS, type LoginTarget } from "./telegram-login.js";
import { bodyProgress } from "./webhook-server.js";
import { checkHandshake, handshakeResponse, refuseUpgrade } from "./websocket.js";

/**
 * Serves the apps on the webhook listener, under its base path:
 *
 * - `/_tc/sdk/teleclaude.js` (and `.d.ts`): the client library;
 * - `/_tc/launch`: the bot's Mini App for direct links (`t.me/<bot>?startapp=`
 *   or a shared `/newapp` one), which signs the person in to the app the
 *   launch names and opens it; `/_tc/launch/<app>`: an app's own launcher
 *   (the Web App URL of its `/newapp` link), where the path names the app;
 * - `/_tc/auth/telegram?app=<id>`: starts "Log In with Telegram" (Telegram's
 *   OpenID Connect flow, #289) and `/_tc/auth/telegram/callback`, where it comes
 *   back: the same app session an entry link gives, set by a small page as
 *   `enter` does;
 * - `/_tc/enter/<ticket>`: redeems an entry link with a small page that sets
 *   the app's session cookie and then navigates to the app (not a redirect:
 *   a SameSite=Strict cookie isn't sent on a redirect a cross-site click
 *   started);
 * - `<mount>...`: the app's files, and `<mount>_tc/{whoami,version,logout,api/<route>,
 *   requests/<id>, events}` (events: the live stream, #157); `<mount>_tc/sign-in`
 *   says how a person without a session may sign in;
 * - `<mount>_tc/relay`: the app rooms' relay, a WebSocket (docs/design/app-rooms.md),
 *   taken from the listener's `upgrade` event (`upgrade` below);
 * - for sandboxed apps (#160), `<mount>_tc/s/<capability>/...`: the app's
 *   files for one session, and `<mount>_tc/token`: a fresh bearer token. Their
 *   pages run in an opaque origin, so the API takes `Authorization: Bearer`
 *   (never the cookie) and answers cross-origin requests (CORS).
 *
 * Files are looked up in the version's file list (never a filesystem path
 * built from the request). Request paths not in normal form are refused
 * before matching. Nothing under a mount redirects. Tickets, cookies and
 * bodies are never logged.
 *
 * Every request is recorded (apps-access.ts): one `apps.request` record, the
 * apps' metrics and a server span. The handlers note on it what the request
 * was as they find it out (`#mark`).
 */

/** Telegram's Mini App script (the launcher loads it for the theme and safe areas). */
const TELEGRAM_SCRIPT = "https://telegram.org/js/telegram-web-app.js";

/** Requests per minute an unidentified visitor (a public app) may make, per address. */
export const PUBLIC_REQUESTS_PER_MINUTE = 600;

const REQUEST_PATH = /^(\/[A-Za-z0-9._~-]+)*\/?$/;
const TICKET = /^[A-Za-z0-9_-]{43}$/;
/** A "Log In with Telegram" flow's state (telegram-login.ts: 32 random bytes, base64url). */
const LOGIN_STATE = /^[A-Za-z0-9_-]{43}$/;
/** The BroadcastChannel a popup sign-in tells the page that opened it on. */
const SIGN_IN_CHANNEL = "tc-sign-in";
/**
 * A sign-in's `return` page may keep a fragment (an app routing by hash comes
 * back to the same view): URL fragment characters only, nothing a page could
 * read as markup, at most 1024 of them.
 */
const RETURN_FRAGMENT = /^[A-Za-z0-9\-._~!$&'()*+,;=:@/?%]{1,1024}$/;
/** Why a Telegram sign-in was refused, as an app's own sign-in page is told (`#telegram=failed:<code>`). */
export type TelegramSignInFailure = "denied" | "expired" | "browser" | "failed";

interface Person {
  userId?: number;
  access: OpenerAccess | "public";
  /** Their standing with the bot (identified people only; docs/apps.md#standing). */
  standing?: Standing;
  param?: string;
  /** The session's hash, to check the person again while a stream is open. */
  hash?: string;
  /** Signed in from a Telegram Mini App launch. */
  telegram?: boolean;
  /** Where that launch opened the app from, as far as its link or Telegram said. */
  launch?: AppLaunchChat;
  /** A sandboxed app's bearer token: the version it was issued for. */
  version?: number;
}

/** What a sandboxed app's page may send cross-origin (its origin is opaque). */
const PREFLIGHT = {
  "access-control-allow-methods": "GET, HEAD, POST, PUT, DELETE",
  "access-control-allow-headers":
    "authorization, content-type, x-teleclaude, last-event-id, accept",
  "access-control-max-age": "600",
};

/** What a page on a stale bearer token may still ask: enough to move to the new version. */
const STALE_ALLOWED = new Set(["version", "whoami", "token", "events", "logout", "files"]);

/**
 * The extensions whose app pages are model tools a manifest declares (docs/design/model-tools.md#the-app-method):
 * on a bot where the extension is off, their pages answer 503.
 */
const MODEL_TOOL_PAGES: Readonly<Record<string, string>> = { images: "image generation" };

export class AppsHttp {
  readonly #apps: AppsService;
  readonly #visits = new Map<string, { count: number; start: number }>();
  /** Requests per person (or address) per route, in the current window. */
  readonly #rates = new Map<string, { count: number; start: number }>();
  /** What each request in flight was, for its record. */
  readonly #notes = new WeakMap<ServerResponse, AppAccessNote>();

  constructor(apps: AppsService) {
    this.#apps = apps;
  }

  get #publicUrl(): string {
    return this.#apps.config.publicUrl;
  }

  get #origin(): string {
    return new URL(this.#publicUrl).origin;
  }

  /**
   * Handles a request whose path (after the base path) may be the apps';
   * returns false when it isn't (the listener then answers 404). Each one is
   * recorded, the ones it isn't too (docs/observability.md#app-requests).
   */
  async handle(req: IncomingMessage, res: ServerResponse, sub: string): Promise<boolean> {
    const access = this.#apps.access;
    const note = access.begin(req.method ?? "GET", `${this.#apps.basePath}${sub}`);
    this.#notes.set(res, note);
    // Recorded when the response ends or its connection closes: unhandled, the listener's 404;
    // a failure, its 500 unless the answer had started (webhook-server.ts).
    access.watch(note, res);
    try {
      return await access.run(note, () => this.#handle(req, res, sub));
    } catch (cause) {
      note.error = (cause as Error).message ?? String(cause);
      throw cause;
    }
  }

  /** Notes what a request was, for its record (apps-access.ts). */
  #mark(res: ServerResponse, fields: Partial<Omit<AppAccessNote, "method" | "path">>): void {
    const note = this.#notes.get(res);
    if (note !== undefined) {
      Object.assign(note, fields);
    }
  }

  async #handle(req: IncomingMessage, res: ServerResponse, sub: string): Promise<boolean> {
    if (sub.startsWith(`/${TC_SEGMENT}/`)) {
      await this.#global(req, res, sub.slice(TC_SEGMENT.length + 2));
      return true;
    }
    if (!REQUEST_PATH.test(sub) || sub.split("/").some((part) => part === "." || part === "..")) {
      plain(res, 400, "bad path");
      return true;
    }
    const base = this.#apps.basePath;
    for (const app of this.#apps.live()) {
      if (sub.startsWith(app.mount)) {
        this.#mark(res, { app });
        await this.#app(req, res, app, sub.slice(app.mount.length));
        return true;
      }
      if (`${sub}/` === app.mount) {
        this.#mark(res, { app });
        // Outside the mount: add the slash, so relative links resolve.
        res.writeHead(308, { location: `${base}${app.mount}`, "cache-control": "no-store" });
        res.end();
        return true;
      }
    }
    // A discarded app's mount answers 410 for a while (unless another app took it).
    const discarded = this.#apps.discarded().find((app) => sub.startsWith(app.mount));
    if (discarded !== undefined) {
      this.#mark(res, { app: discarded });
      plain(res, 410, "This app was discarded.");
      return true;
    }
    return false;
  }

  /**
   * A WebSocket upgrade under the base path: `<mount>_tc/relay`, the app rooms'
   * relay (docs/design/app-rooms.md#the-socket). The path and the app are
   * checked as for any `_tc/` request, and the Origin (the app's own, or
   * `null` for a sandboxed app) against cross-site hijacking; the socket then
   * signs in with a ticket as its first message, never in the URL. False
   * when the path isn't the relay's (the listener answers 404).
   */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, sub: string): boolean {
    const app = this.#apps
      .live()
      .find((candidate) => sub === `${candidate.mount}${TC_SEGMENT}/relay`);
    if (app === undefined) {
      return false;
    }
    // Recorded as any request: the socket's people sign in inside it (relay.ts).
    const access = this.#apps.access;
    const path = `${this.#apps.basePath}${sub}`;
    const note = access.begin(req.method ?? "GET", path);
    Object.assign(note, { kind: "relay", app, route: path });
    const origin = req.headers.origin;
    const sandbox = app.spec.isolation === "sandbox";
    if (!(origin === this.#origin || (sandbox && origin === "null"))) {
      refuseUpgrade(socket, 403, "a foreign Origin");
      access.end(note, { status: 403 });
      return true;
    }
    const check = checkHandshake(req.method, req.headers);
    if (!check.ok) {
      refuseUpgrade(socket, check.status, check.message, check.headers);
      access.end(note, { status: check.status });
      return true;
    }
    socket.write(handshakeResponse(check.key));
    // The upgrade's span is current while the relay takes the socket; the request is recorded
    // once it is taken (the socket's life after is the relay's, docs/design/app-rooms.md).
    access.run(note, () => this.#apps.relay.accept(socket, head, app.id));
    access.end(note, { status: 101 });
    return true;
  }

  async #global(req: IncomingMessage, res: ServerResponse, rest: string): Promise<void> {
    const method = req.method ?? "GET";
    const global = `${this.#apps.basePath}/${TC_SEGMENT}`;
    if (rest === "sdk/teleclaude.js" || rest === "sdk/teleclaude.d.ts") {
      this.#mark(res, { kind: "sdk", route: `${global}/${rest}` });
      if (method !== "GET" && method !== "HEAD") {
        plain(res, 405, "GET only");
        return;
      }
      const js = rest.endsWith(".js");
      const body = js ? SDK_JS : SDK_DTS;
      res.writeHead(200, {
        "content-type": js ? "text/javascript; charset=utf-8" : "text/plain; charset=utf-8",
        "cache-control": "no-cache",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        // Sandboxed apps (an opaque origin) load it as a module, a CORS request.
        "access-control-allow-origin": "*",
        "content-length": Buffer.byteLength(body),
      });
      res.end(method === "HEAD" ? undefined : body);
      return;
    }
    if (rest.startsWith("enter/")) {
      this.#mark(res, { kind: "auth", route: `${global}/enter/{ticket}` });
      await this.#enter(req, res, rest.slice("enter/".length));
      return;
    }
    if (rest === "auth/telegram") {
      this.#mark(res, { kind: "auth", route: `${global}/${rest}` });
      this.#telegramLoginStart(req, res);
      return;
    }
    if (rest === "auth/telegram/callback") {
      this.#mark(res, { kind: "auth", route: `${global}/${rest}` });
      await this.#telegramLoginCallback(req, res);
      return;
    }
    if (rest === "launch") {
      this.#mark(res, { kind: "launch", route: `${global}/launch` });
      await this.#directLaunch(req, res);
      return;
    }
    if (rest.startsWith("launch/")) {
      this.#mark(res, { kind: "launch", route: `${global}/launch/{app}` });
      const via = rest.slice("launch/".length);
      if (checkAppId(via) !== undefined) {
        plain(res, 404, "not found");
        return;
      }
      await this.#directLaunch(req, res, via);
      return;
    }
    plain(res, 404, "not found");
  }

  /**
   * `/_tc/launch`: the bot's Mini App (BotFather's Web App URL), which
   * direct links `t.me/<bot>/<name>?startapp=<app>` open. GET is a small
   * page that posts Telegram's launch data back here; POST checks it (the
   * signed start_param names the app, the person is checked against the
   * app's access), sets that app's session cookie and answers with the
   * app's address, which the page then opens with the launch fragment kept.
   * A sandboxed app gets no cookie: the answer is the session's page and a
   * bearer token, which the page passes on in the fragment.
   */
  async #directLaunch(req: IncomingMessage, res: ServerResponse, via?: string): Promise<void> {
    const method = req.method ?? "GET";
    const base = `${this.#apps.basePath}/${TC_SEGMENT}/launch${via === undefined ? "" : `/${via}`}`;
    if (method === "GET" || method === "HEAD") {
      if (!this.#apps.launches) {
        page(res, 404, "Mini App launches are not set up for this bot.");
        return;
      }
      const nonce = randomBytes(16).toString("base64");
      // The launch data comes in the fragment. A launch naming no app (the
      // main Mini App opened from the bot's profile or menu) gets the apps
      // this person may open, listed with textContent (titles are data).
      const script =
        `<script nonce="${nonce}">(function(){` +
        `var tg=window.Telegram&&window.Telegram.WebApp;if(tg){try{tg.ready();}catch(e){}}` +
        `var p=document.getElementById("m"),l=document.getElementById("l");` +
        `var m=/[#&]tgWebAppData=([^&]*)/.exec(location.hash);` +
        `if(!m){p.textContent="Open this from a link in Telegram.";return;}` +
        `var data=decodeURIComponent(m[1]);` +
        `function go(app){p.textContent="Opening…";l.textContent="";` +
        `fetch(${JSON.stringify(base)},{method:"POST",credentials:"same-origin",` +
        `headers:{"Content-Type":"application/json","X-Teleclaude":"1"},` +
        `body:JSON.stringify(app?{initData:data,app:app}:{initData:data})})` +
        `.then(function(r){return r.json().then(function(b){` +
        `if(r.ok&&b&&typeof b.url==="string"){` +
        // A sandboxed app: its token goes along in the fragment (it gets no cookie).
        `location.replace(b.url+(b.token?(location.hash?location.hash+"&":"#")+"tc_token="+encodeURIComponent(b.token):location.hash));}` +
        `else if(r.ok&&b&&Array.isArray(b.choose)){choose(b.choose);}` +
        `else{p.textContent=(b&&b.error&&b.error.message)||"Opening the app failed.";}});})` +
        `.catch(function(){p.textContent="Opening the app failed; try again.";});}` +
        `function choose(apps){if(!apps.length){p.textContent="Nothing to open here yet.";return;}` +
        `p.textContent="Open an app:";apps.forEach(function(a){` +
        `var b=document.createElement("button");b.textContent=a.title;` +
        `b.onclick=function(){go(a.id);};var i=document.createElement("li");i.appendChild(b);l.appendChild(i);});}` +
        `go();})();</script>`;
      // Fullscreen Mini Apps have Telegram's own buttons over the top of the
      // page: keep clear of the safe areas telegram-web-app.js sets.
      const inset = (side: string, fallback: string) =>
        `calc(var(--tg-safe-area-inset-${side},${fallback}) + var(--tg-content-safe-area-inset-${side},0px) + 1em)`;
      const style =
        `body{margin:0;font:16px system-ui,sans-serif;` +
        `padding:${inset("top", "env(safe-area-inset-top,0px)")} ${inset("right", "0px")} ` +
        `${inset("bottom", "env(safe-area-inset-bottom,0px)")} ${inset("left", "0px")};` +
        `background:var(--tg-theme-bg-color,#fff);color:var(--tg-theme-text-color,#000)}` +
        `ul{list-style:none;margin:0;padding:0}` +
        `button{display:block;width:100%;margin:.4em 0;padding:.8em;font:inherit;border:0;border-radius:8px;` +
        `background:var(--tg-theme-button-color,#2481cc);color:var(--tg-theme-button-text-color,#fff)}`;
      const body =
        `<!doctype html><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">` +
        `<meta name="referrer" content="no-referrer"><title>Apps</title><style>${style}</style>` +
        `<script nonce="${nonce}" src="${TELEGRAM_SCRIPT}"></script>` +
        `<p id="m">Opening…</p><ul id="l"></ul>${script}`;
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}' ${TELEGRAM_SCRIPT}; connect-src ${this.#origin}${base}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors https://web.telegram.org https://*.telegram.org`,
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      });
      res.end(method === "HEAD" ? undefined : body);
      return;
    }
    const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
    if (method !== "POST") {
      json(res, 405, headers, error("bad_request", "GET or POST only"));
      return;
    }
    this.#mark(res, { signIn: "launch" });
    if (req.headers["x-teleclaude"] !== "1" || req.headers.origin !== this.#origin) {
      json(
        res,
        403,
        headers,
        error("forbidden", "missing X-Teleclaude header or a foreign Origin"),
      );
      return;
    }
    const wait = this.#limit("launch", req, { access: "public" }, AUTH_RATE);
    if (wait !== undefined) {
      json(res, 429, headers, error("rate_limited", "too many sign-ins"), {
        "retry-after": String(wait),
      });
      return;
    }
    const body = await readJson(req, 8192);
    if (!body.ok) {
      json(res, body.status, headers, error(body.code, body.message));
      return;
    }
    const value = body.value as { initData?: unknown; app?: unknown } | undefined;
    const initData = value?.initData;
    const chosen = value?.app;
    if (
      typeof initData !== "string" ||
      (chosen !== undefined && (typeof chosen !== "string" || checkAppId(chosen) !== undefined))
    ) {
      json(
        res,
        400,
        headers,
        error("bad_request", 'expected {"initData": string, "app"?: an app id}'),
      );
      return;
    }
    const outcome = await this.#apps.launchByLink(initData, chosen, via);
    if ("status" in outcome) {
      json(res, outcome.status, headers, error(outcome.code, outcome.message));
      return;
    }
    if ("choose" in outcome) {
      // Nobody signed in yet: the person picks an app, and that is the sign-in.
      const note = this.#notes.get(res);
      if (note !== undefined) {
        delete note.signIn;
      }
      this.#mark(res, { userId: outcome.userId });
      json(res, 200, headers, { choose: outcome.choose, user: { id: outcome.userId } });
      return;
    }
    this.#mark(res, { app: outcome.app, userId: outcome.userId });
    if (outcome.app.spec.isolation === "sandbox") {
      const hash = hashToken(outcome.token);
      const bearer = this.#apps.bearer(outcome.app, hash);
      json(res, 200, headers, {
        url: this.#apps.sandboxPage(outcome.app, hash),
        token: bearer.token,
        expiresAt: bearer.expiresAt,
        user: { id: outcome.userId },
      });
      return;
    }
    const target = `${this.#apps.basePath}${outcome.app.mount}`;
    json(
      res,
      200,
      headers,
      { url: target, user: { id: outcome.userId } },
      {
        "set-cookie": `tc_${outcome.app.id}=${outcome.token}; Path=${target}; Max-Age=${Math.floor(SESSION_MAX_MS / 1000)}; HttpOnly; Secure; SameSite=None; Partitioned`,
      },
    );
  }

  /**
   * `/_tc/auth/telegram?app=<id>[&return=<path>][&popup=1]`: starts "Log In
   * with Telegram" for an app. Remembers the flow, binds it to this browser
   * with a short cookie (SameSite=Lax, so it comes back with Telegram's
   * top-level redirect to the callback, and only there), and sends the browser
   * to Telegram. `return` is a page of the app to come back to; `popup` makes
   * the callback tell the page that opened the window instead (not for
   * sandboxed apps, whose token never goes to other pages).
   */
  #telegramLoginStart(req: IncomingMessage, res: ServerResponse): void {
    const login = this.#apps.telegramLogin;
    if (req.method !== "GET") {
      plain(res, 405, "GET only");
      return;
    }
    if (login === undefined) {
      page(res, 404, "Log In with Telegram isn't set up for this bot.");
      return;
    }
    const query = queryOf(req);
    const app = this.#apps.live().find((candidate) => candidate.id === query.get("app"));
    if (app === undefined || !this.#apps.offersTelegramLogin(app)) {
      page(res, 404, "There is no such app to sign in to (any more).");
      return;
    }
    const wait = this.#limit("telegram-login", req, { access: "public" }, AUTH_RATE);
    if (wait !== undefined) {
      page(res, 429, `Too many sign-ins; try again in ${wait} s.`, { "retry-after": String(wait) });
      return;
    }
    const returnTo = appReturnTo(query.get("return"), `${this.#apps.basePath}${app.mount}`);
    const popup = query.get("popup") === "1" && app.spec.isolation !== "sandbox";
    const started = login.start({
      app: app.id,
      ...(returnTo !== undefined && { returnTo }),
      popup,
    });
    // The cookie also names the app and the mode, for a callback whose flow is
    // gone (used, expired, or the switchboard restarted) to still answer there.
    res.writeHead(302, {
      location: started.url,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "set-cookie": `${loginCookie(started.state)}=${started.binding}.${app.id}${popup ? ".p" : ""}; Path=${this.#apps.basePath}/${TC_SEGMENT}/auth/telegram/callback; Max-Age=${Math.floor(LOGIN_FLOW_TTL_MS / 1000)}; HttpOnly; Secure; SameSite=Lax`,
    });
    res.end();
  }

  /**
   * `/_tc/auth/telegram/callback`: where Telegram sends the browser back with
   * the code. The flow is taken by its state (once) and must have started in
   * this browser (its cookie); the code is exchanged and the ID token checked
   * (telegram-login.ts); access is decided as for an entry link. A small page
   * then sets the app session (as `enter` does) and goes to the app, or, for a
   * popup, tells the page that opened it and closes. A refusal is told the
   * same way: a popup posts its code and closes; a redirect to an app with its
   * own sign-in page goes back to that page with `#telegram=failed:<code>`
   * (refusedTo); otherwise the switchboard's own page says why. Codes, tokens
   * and the client secret are never logged.
   */
  async #telegramLoginCallback(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const login = this.#apps.telegramLogin;
    if (req.method !== "GET") {
      plain(res, 405, "GET only");
      return;
    }
    this.#mark(res, { signIn: "telegram-login" });
    if (login === undefined) {
      page(res, 404, "Log In with Telegram isn't set up for this bot.");
      return;
    }
    const wait = this.#limit("telegram-login", req, { access: "public" }, AUTH_RATE);
    if (wait !== undefined) {
      page(res, 429, `Too many sign-ins; try again in ${wait} s.`, { "retry-after": String(wait) });
      return;
    }
    const query = queryOf(req);
    const state = query.get("state") ?? "";
    if (!LOGIN_STATE.test(state)) {
      page(res, 400, "This sign-in link is broken. Start signing in again.");
      return;
    }
    const cookieName = loginCookie(state);
    const clear = `${cookieName}=; Path=${this.#apps.basePath}/${TC_SEGMENT}/auth/telegram/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
    // `<binding>.<app>[.p]` (see the start); older cookies are the binding alone.
    const [binding, hintApp, hintMode] = (cookie(req, cookieName) ?? "").split(".");
    const finished = await login.finish({
      state,
      code: query.get("code") ?? undefined,
      error: query.get("error") ?? undefined,
      binding: binding === "" ? undefined : binding,
    });
    if (!finished.ok) {
      this.#apps.events.info("apps.telegram_login_refused", "a Telegram sign-in was refused", {
        ...(finished.target !== undefined && { app: finished.target.app }),
        reason: finished.reason,
      });
      const failure: TelegramSignInFailure =
        finished.reason === "another browser"
          ? "browser"
          : finished.reason === "unknown or used state" || finished.reason === "expired"
            ? "expired"
            : "failed";
      const message =
        failure === "browser"
          ? "This sign-in was started in another browser, or the browser didn't keep its cookie. Start signing in again."
          : failure === "expired"
            ? "This sign-in has expired or was already used. Start signing in again."
            : "Signing in with Telegram failed. Start signing in again.";
      // The flow's own target; when the flow is gone, the app and mode its
      // cookie names (taken only when it names a live app).
      const hinted = this.#apps.live().find((one) => one.id === hintApp);
      const target: Partial<LoginTarget> = finished.target ?? {
        ...(hinted !== undefined && { app: hinted.id }),
        popup: hintMode === "p",
      };
      this.#refuseSignIn(res, 401, { message, clear, failure, ...target });
      return;
    }
    const { target, user } = finished;
    const known = this.#apps.live().find((one) => one.id === target.app);
    this.#mark(res, { userId: user.userId, ...(known !== undefined && { app: known }) });
    const outcome = await this.#apps.signInWithTelegram(target.app, user);
    if ("status" in outcome) {
      this.#refuseSignIn(res, outcome.status, {
        message: outcome.message,
        clear,
        failure: outcome.status === 403 ? "denied" : "failed",
        ...target,
      });
      return;
    }
    const { app, token } = outcome;
    const mount = `${this.#apps.basePath}${app.mount}`;
    if (app.spec.isolation === "sandbox") {
      // As an entry link: no cookie, the session's page with its token in the fragment.
      const hash = hashToken(token);
      const to = `${this.#apps.sandboxPage(app, hash)}#tc_token=${this.#apps.bearer(app, hash).token}`;
      this.#signInPage(res, 200, { message: `Opening ${app.title}…`, clear, to });
      return;
    }
    this.#signInPage(res, 200, {
      message: target.popup ? "Signed in. You can close this window." : `Opening ${app.title}…`,
      clear,
      popup: target.popup,
      app: app.id,
      ok: true,
      ...(!target.popup && { to: target.returnTo ?? mount }),
      session: `tc_${app.id}=${token}; Path=${mount}; Max-Age=${Math.floor(SESSION_MAX_MS / 1000)}; HttpOnly; Secure; SameSite=Strict`,
    });
  }

  /**
   * A refused Telegram sign-in's answer. A popup posts the failure's code to
   * the page that opened it and closes; a redirect to an app with its own
   * sign-in page goes back there (refusedTo); anything else gets the
   * switchboard's page with the message.
   */
  #refuseSignIn(
    res: ServerResponse,
    status: number,
    options: Partial<LoginTarget> & {
      message: string;
      clear: string;
      failure: TelegramSignInFailure;
    },
  ): void {
    const { message, clear, failure, app, popup, returnTo } = options;
    if (popup === true && app !== undefined) {
      this.#signInPage(res, status, { message, clear, popup: true, app, failure });
      return;
    }
    const to = popup === true ? undefined : this.#refusedTo(app, returnTo, failure);
    this.#signInPage(res, status, { message, clear, ...(to !== undefined && { to }) });
  }

  /**
   * Where a refused redirect sign-in goes back to: for a live app with its own
   * sign-in page, the sign-in's `return` page (else the app's mount) with
   * `telegram=failed:<code>` added to its fragment; undefined for any other app
   * (the switchboard's page says why).
   */
  #refusedTo(
    appId: string | undefined,
    returnTo: string | undefined,
    failure: TelegramSignInFailure,
  ): string | undefined {
    const app = appId === undefined ? undefined : this.#apps.live().find((one) => one.id === appId);
    if (
      app === undefined ||
      app.spec.signIn?.page === undefined ||
      app.spec.isolation === "sandbox"
    ) {
      return undefined;
    }
    const mount = `${this.#apps.basePath}${app.mount}`;
    return withSignInFailure(appReturnTo(returnTo, mount) ?? mount, failure);
  }

  /**
   * The callback's answer: a small page that sets the cookies, then goes on
   * (`to`, with location.replace, so the callback's address leaves the
   * history) or, for a popup, tells the page that opened it over a
   * BroadcastChannel (the opener may be cut off by Cross-Origin-Opener-Policy)
   * and closes.
   */
  #signInPage(
    res: ServerResponse,
    status: number,
    options: {
      message: string;
      clear: string;
      to?: string;
      popup?: boolean;
      app?: string;
      ok?: boolean;
      failure?: TelegramSignInFailure;
      session?: string;
    },
  ): void {
    const nonce = randomBytes(16).toString("base64");
    const told = {
      app: options.app,
      ok: options.ok === true,
      ...(options.ok !== true && {
        code: options.failure ?? "failed",
        message: options.message,
      }),
    };
    const script = options.popup
      ? `try{var c=new BroadcastChannel(${JSON.stringify(SIGN_IN_CHANNEL)});` +
        `c.postMessage(${JSON.stringify(told)});c.close();}catch(e){}` +
        "setTimeout(function(){window.close();},100);"
      : options.to !== undefined
        ? `location.replace(${JSON.stringify(options.to)});`
        : "";
    const link =
      options.to !== undefined ? ` <a href="${escapeHtml(options.to)}">Continue</a>` : "";
    const body =
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
      `<meta name="referrer" content="no-referrer"><title>Log in with Telegram</title>` +
      `<p style="font:16px system-ui;margin:2em">${escapeHtml(options.message)}${link}</p>` +
      (script === "" ? "" : `<script nonce="${nonce}">${script}</script>`);
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "set-cookie": [options.clear, ...(options.session !== undefined ? [options.session] : [])],
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  }

  async #enter(req: IncomingMessage, res: ServerResponse, ticket: string): Promise<void> {
    if (req.method === "HEAD") {
      // Link checkers must not use the ticket up.
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end();
      return;
    }
    if (req.method !== "GET") {
      plain(res, 405, "GET only");
      return;
    }
    this.#mark(res, { signIn: "entry-link" });
    if (!TICKET.test(ticket)) {
      page(res, 410, "This link was already used or has expired. Ask the bot for a new one.");
      return;
    }
    const outcome = await this.#apps.enter(ticket);
    if ("status" in outcome) {
      page(res, outcome.status, outcome.message);
      return;
    }
    const { app, token } = outcome;
    this.#mark(res, { app });
    const sandbox = app.spec.isolation === "sandbox";
    // A sandboxed app gets no cookie: its files are under the session's
    // capability, and the page takes its bearer token from the fragment.
    const target = sandbox
      ? `${this.#apps.sandboxPage(app, hashToken(token))}#tc_token=${this.#apps.bearer(app, hashToken(token)).token}`
      : `${this.#apps.basePath}${app.mount}`;
    const nonce = randomBytes(16).toString("base64");
    const body =
      `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">` +
      `<title>${escapeHtml(app.title)}</title>` +
      `<p>Opening ${escapeHtml(app.title)}… <a href="${escapeHtml(target)}">Continue</a></p>` +
      `<script nonce="${nonce}">location.replace(${JSON.stringify(target)});</script>`;
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...(!sandbox && {
        "set-cookie": `tc_${app.id}=${token}; Path=${target}; Max-Age=${Math.floor(SESSION_MAX_MS / 1000)}; HttpOnly; Secure; SameSite=Strict`,
      }),
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  }

  /**
   * `<mount>_tc/auth`: signs a person in from a Telegram Mini App launch.
   * POST `{"initData": "..."}` (Telegram.WebApp.initData) with `X-Teleclaude: 1`
   * from the app's own origin; answers with the session cookie. Sessions
   * from a launch use `SameSite=None; Partitioned`, since Telegram Web opens
   * Mini Apps in a frame; writes still need the header and the Origin.
   * A sandboxed app gets no cookie: the answer carries a bearer token and the
   * session's page instead, and its own (opaque, "null") origin may ask.
   */
  async #auth(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    headers: Record<string, string>,
  ): Promise<void> {
    if (req.method !== "POST") {
      json(res, 405, headers, error("bad_request", "POST only"));
      return;
    }
    this.#mark(res, { signIn: "launch" });
    const sandbox = app.spec.isolation === "sandbox";
    const origin = req.headers.origin;
    if (
      req.headers["x-teleclaude"] !== "1" ||
      !(origin === this.#origin || (sandbox && origin === "null"))
    ) {
      json(
        res,
        403,
        headers,
        error("forbidden", "missing X-Teleclaude header or a foreign Origin"),
      );
      return;
    }
    const wait = this.#limit(`${app.id}:auth`, req, { access: "public" }, AUTH_RATE);
    if (wait !== undefined) {
      json(res, 429, headers, error("rate_limited", "too many sign-ins"), {
        "retry-after": String(wait),
      });
      return;
    }
    const body = await readJson(req, 8192);
    if (!body.ok) {
      json(res, body.status, headers, error(body.code, body.message));
      return;
    }
    const initData = (body.value as { initData?: unknown } | undefined)?.initData;
    if (typeof initData !== "string") {
      json(res, 400, headers, error("bad_request", 'expected {"initData": string}'));
      return;
    }
    const outcome = await this.#apps.launch(app, initData);
    if ("status" in outcome) {
      json(res, outcome.status, headers, error(outcome.code, outcome.message));
      return;
    }
    this.#mark(res, { userId: outcome.userId });
    const target = `${this.#apps.basePath}${app.mount}`;
    if (sandbox) {
      const hash = hashToken(outcome.token);
      const bearer = this.#apps.bearer(app, hash);
      json(res, 200, headers, {
        user: { id: outcome.userId },
        token: bearer.token,
        expiresAt: bearer.expiresAt,
        page: this.#apps.sandboxPage(app, hash),
      });
      return;
    }
    json(
      res,
      200,
      headers,
      { user: { id: outcome.userId } },
      {
        "set-cookie": `tc_${app.id}=${outcome.token}; Path=${target}; Max-Age=${Math.floor(SESSION_MAX_MS / 1000)}; HttpOnly; Secure; SameSite=None; Partitioned`,
      },
    );
  }

  /**
   * The page a person without a session gets. Opened as a Telegram Mini App
   * (the launch data is in the URL fragment as `tgWebAppData`), it signs in
   * through `_tc/auth` and reloads, keeping the fragment for the app's own
   * telegram-web-app.js; anywhere else it asks for an entry link.
   */
  #launchPage(res: ServerResponse, app: AppRecord, headers: Record<string, string>): void {
    const target = `${this.#apps.basePath}${app.mount}`;
    const nonce = randomBytes(16).toString("base64");
    const telegramLogin = this.#apps.offersTelegramLogin(app);
    const message = telegramLogin
      ? `${app.title} needs you to sign in: log in with Telegram, or ask the bot (or its session) for an entry link.`
      : `${app.title} needs an entry link: ask the bot (or its session) to send you one.`;
    const sdk = `${this.#apps.basePath}/${TC_SEGMENT}/sdk/teleclaude.js`;
    // The default button is the client library's (signIn.telegramButton), as an
    // app's own page would use it; not inside Telegram, where launch data signs in.
    const loginScript = telegramLogin
      ? `<div id="login" style="margin:0 2em"></div>` +
        `<script type="module" nonce="${nonce}">import { signIn } from ${JSON.stringify(sdk)};` +
        `if (!/[#&]tgWebAppData=/.test(location.hash)) signIn.telegramButton(document.getElementById("login"));</script>`
      : "";
    const script = this.#apps.launches
      ? `<script nonce="${nonce}">(function(){` +
        `var m=/[#&]tgWebAppData=([^&]*)/.exec(location.hash);if(!m)return;` +
        `var p=document.getElementById("m"),k="tc_auth_"+${JSON.stringify(app.id)};` +
        `var tried=Number(sessionStorage.getItem(k)||0);` +
        `if(Date.now()-tried<15000){p.textContent="This browser didn't keep the app's sign-in. Open it in the Telegram app, or ask the bot for an entry link.";return;}` +
        `p.textContent="Opening "+${JSON.stringify(app.title)}+"…";` +
        `fetch(${JSON.stringify(`${target}_tc/auth`)},{method:"POST",credentials:"same-origin",` +
        `headers:{"Content-Type":"application/json","X-Teleclaude":"1"},` +
        `body:JSON.stringify({initData:decodeURIComponent(m[1])})})` +
        `.then(function(r){return r.json().then(function(b){if(r.ok){sessionStorage.setItem(k,String(Date.now()));` +
        // A sandboxed app: on to the session's page, the token in the fragment.
        `if(b.page){location.replace(b.page+(location.hash?location.hash+"&":"#")+"tc_token="+encodeURIComponent(b.token));}else{location.reload();}}` +
        `else{p.textContent=(b&&b.error&&b.error.message)||"Sign-in failed.";}});})` +
        `.catch(function(){p.textContent="Sign-in failed; try again.";});})();</script>`
      : "";
    const body =
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
      `<meta name="referrer" content="no-referrer"><title>${escapeHtml(app.title)}</title>` +
      `<p id="m" style="font:16px system-ui;margin:2em">${escapeHtml(message)}</p>${loginScript}${script}`;
    res.writeHead(401, {
      ...headers,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'${telegramLogin ? ` ${this.#publicUrl}/${TC_SEGMENT}/sdk/` : ""}; connect-src ${this.#publicUrl}${app.mount}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors https://web.telegram.org https://*.telegram.org`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  }

  async #app(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    rest: string,
  ): Promise<void> {
    const method = req.method ?? "GET";
    const headers = this.#headers(app);
    const sandbox = app.spec.isolation === "sandbox";
    if (sandbox && method === "OPTIONS") {
      // A CORS preflight from the app's opaque origin; it carries no credentials.
      res.writeHead(204, { ...headers, ...PREFLIGHT });
      res.end();
      return;
    }
    const mount = `${this.#apps.basePath}${app.mount}`;
    if (rest === `${TC_SEGMENT}/auth`) {
      this.#mark(res, { kind: "auth", route: `${mount}${TC_SEGMENT}/auth` });
      await this.#auth(req, res, app, headers);
      return;
    }
    if (rest === `${TC_SEGMENT}/sign-in`) {
      this.#mark(res, { kind: "sdk", route: `${mount}${TC_SEGMENT}/sign-in` });
      // How a person without a session may sign in (anyone may ask).
      if (method !== "GET" && method !== "HEAD") {
        json(res, 405, headers, error("bad_request", "GET only"));
        return;
      }
      json(res, 200, headers, {
        app: app.id,
        ...(this.#apps.offersTelegramLogin(app) && {
          telegram: {
            start: `${this.#apps.basePath}/${TC_SEGMENT}/auth/telegram?app=${app.id}`,
            popup: !sandbox,
          },
        }),
      });
      return;
    }
    const openPage = this.#pageAt(rest.startsWith(`${TC_SEGMENT}/`) ? rest.slice(4) : "");
    if (openPage !== undefined && !openPage.session) {
      this.#markPage(res, mount, rest);
      await this.#extensionPage(req, res, app, openPage, undefined, headers);
      return;
    }
    if (sandbox && rest.startsWith(`${TC_SEGMENT}/s/`)) {
      this.#mark(res, { kind: "file", route: `${mount}${TC_SEGMENT}/s/{capability}/{file}` });
      await this.#sandboxFile(req, res, app, rest.slice(TC_SEGMENT.length + 3), headers);
      return;
    }
    let person: Person | undefined;
    if (sandbox) {
      // Only the bearer token: a cookie would be sent by other apps' pages too.
      const raw = bearerOf(req.headers.authorization);
      const bearer = raw === undefined ? undefined : this.#apps.readBearer(app, raw);
      const identified =
        bearer === undefined ? undefined : await this.#apps.identifyHash(app, bearer.session);
      if (identified !== undefined && bearer !== undefined) {
        person = {
          userId: identified.session.userId,
          access: identified.access,
          standing: identified.standing,
          ...(identified.session.param !== undefined && { param: identified.session.param }),
          hash: identified.hash,
          ...(identified.session.telegram === true && { telegram: true }),
          ...(identified.session.launch !== undefined && { launch: identified.session.launch }),
          version: bearer.version,
        };
      }
    } else {
      const token = cookie(req, `tc_${app.id}`);
      const identified = token === undefined ? undefined : await this.#apps.identify(app, token);
      if (identified !== undefined) {
        person = {
          userId: identified.session.userId,
          access: identified.access,
          standing: identified.standing,
          ...(identified.session.param !== undefined && { param: identified.session.param }),
          hash: identified.hash,
          ...(identified.session.telegram === true && { telegram: true }),
          ...(identified.session.launch !== undefined && { launch: identified.session.launch }),
        };
      }
    }
    if (person === undefined && app.spec.access === "public") {
      if (!this.#admitVisitor(req)) {
        json(res, 429, headers, error("rate_limited", "too many requests"), {
          "retry-after": "60",
        });
        return;
      }
      person = { access: "public" };
    }
    const api = rest.startsWith(`${TC_SEGMENT}/`);
    this.#mark(
      res,
      api
        ? { kind: "sdk", route: `${mount}${TC_SEGMENT}/{endpoint}` }
        : { kind: "file", route: `${mount}{file}` },
    );
    if (person?.userId !== undefined) {
      this.#mark(res, { userId: person.userId, access: person.access });
    }
    if (person === undefined) {
      const signInPage = app.spec.signIn?.page;
      if (api || (method !== "GET" && method !== "HEAD")) {
        json(res, 401, headers, error("unauthorized", "no session: ask the bot for an entry link"));
      } else if (rest !== "" && isSignInFile(app.spec, rest) && rest !== signInPage) {
        // The files the app's own sign-in page needs.
        await this.#serveFile(req, res, app, rest, headers);
      } else if (signInPage !== undefined && app.files[signInPage] !== undefined) {
        // The app's own sign-in page, at whatever page was asked for.
        await this.#serveFile(req, res, app, signInPage, headers, undefined, 401);
      } else if (method === "HEAD") {
        res.writeHead(401, { ...headers, "cache-control": "no-store" });
        res.end();
      } else {
        this.#launchPage(res, app, headers);
      }
      return;
    }
    if (method !== "GET" && method !== "HEAD") {
      // A sandboxed page's origin is opaque ("null"); its bearer token, which
      // no other page has, stands in for the Origin check.
      const origin = req.headers.origin;
      const fromApp = origin === this.#origin || (sandbox && person.hash !== undefined);
      if (req.headers["x-teleclaude"] !== "1" || !fromApp) {
        json(
          res,
          403,
          headers,
          error("forbidden", "missing X-Teleclaude header or a foreign Origin"),
        );
        return;
      }
    }
    if (api && person.version !== undefined && person.version !== app.version) {
      const sub = rest.slice(TC_SEGMENT.length + 1).split("/")[0] ?? "";
      if (!STALE_ALLOWED.has(sub)) {
        json(res, 410, headers, error("gone", "the app has a newer version: reload"));
        return;
      }
    }
    this.#apps.touch(app);
    if (api) {
      await this.#tc(req, res, app, rest.slice(TC_SEGMENT.length + 1), person, headers);
      return;
    }
    if (method !== "GET" && method !== "HEAD") {
      json(res, 405, headers, error("bad_request", "files answer GET only"));
      return;
    }
    const rel = rest === "" ? app.spec.entry : rest;
    const file = app.files[rel];
    if (file === undefined) {
      json(res, 404, headers, error("not_found", "no such file"));
      return;
    }
    await this.#serveFile(req, res, app, rel, headers);
  }

  /**
   * `<mount>_tc/s/<capability>/<file>`: a sandboxed app's files for the
   * session the capability names (the entry when no file). Read-only: the
   * API needs the bearer token. The capability is in the address, so it is
   * only ever shown to that person.
   */
  async #sandboxFile(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    rest: string,
    headers: Record<string, string>,
  ): Promise<void> {
    if (req.method !== "GET" && req.method !== "HEAD") {
      json(res, 405, headers, error("bad_request", "files answer GET only"));
      return;
    }
    const slash = rest.indexOf("/");
    const hash = slash < 0 ? undefined : this.#apps.readCapability(app, rest.slice(0, slash));
    const identified = hash === undefined ? undefined : await this.#apps.identifyHash(app, hash);
    if (identified === undefined) {
      page(
        res,
        401,
        `This page of ${app.title} has ended (or the link was wrong). Ask the bot for a new link.`,
      );
      return;
    }
    this.#mark(res, { userId: identified.session.userId, access: identified.access });
    const file = rest.slice(slash + 1);
    const rel = file === "" ? app.spec.entry : file;
    if (app.files[rel] === undefined || rel.startsWith(TC_SEGMENT)) {
      json(res, 404, headers, error("not_found", "no such file"));
      return;
    }
    this.#apps.touch(app);
    await this.#serveFile(req, res, app, rel, headers);
  }

  async #serveFile(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    rel: string,
    headers: Record<string, string>,
    contentType?: string,
    status = 200,
  ): Promise<void> {
    const file = app.files[rel];
    const type = contentType ?? contentTypeOf(rel);
    const root = this.#apps.versionDir(app);
    const absolute = path.join(root, rel);
    if (
      file === undefined ||
      type === undefined ||
      !absolute.startsWith(`${root}${path.sep}`) ||
      // The server code's files are published with the app, never served.
      isServerFile(app.spec, rel)
    ) {
      json(res, 404, headers, error("not_found", "no such file"));
      return;
    }
    const etag = `"${file.sha256.slice(0, 32)}"`;
    const extra: Record<string, string> = { "content-type": type };
    if (app.kind === "config") {
      extra.etag = etag;
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, { ...headers, ...extra });
        res.end();
        return;
      }
    }
    let data: Buffer;
    try {
      data = await readFile(absolute);
    } catch {
      // A version replaced a moment ago: the page reloads into the new one.
      json(res, 404, headers, error("gone", "this version was replaced; reload"));
      return;
    }
    res.writeHead(status, { ...headers, ...extra, "content-length": String(data.length) });
    res.end(req.method === "HEAD" ? undefined : data);
  }

  async #tc(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    sub: string,
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    const method = req.method ?? "GET";
    const tc = `${this.#apps.basePath}${app.mount}${TC_SEGMENT}`;
    const endpoint = ENDPOINT_ROUTES[sub.split("/")[0] ?? ""];
    if (endpoint !== undefined) {
      this.#mark(res, { kind: "sdk", route: `${tc}/${endpoint}` });
    }
    if (sub === "version" || sub === "whoami") {
      if (method !== "GET" && method !== "HEAD") {
        json(res, 405, headers, error("bad_request", "GET only"));
        return;
      }
      if (sub === "version") {
        json(res, 200, headers, { version: app.version });
        return;
      }
      json(res, 200, headers, {
        app: app.id,
        mount: `${this.#apps.basePath}${app.mount}`,
        version: app.version,
        user: {
          ...(person.userId !== undefined && { id: person.userId }),
          ...(person.userId !== undefined && this.#apps.nameOf(person.userId)),
          access: person.access,
          ...(person.standing !== undefined && { standing: person.standing }),
        },
        ...(person.param !== undefined && { param: person.param }),
        telegram: person.telegram === true,
        isolation: app.spec.isolation,
      });
      return;
    }
    if (sub === "token") {
      // A sandboxed page renews its bearer token (for the current version).
      if (method !== "POST") {
        json(res, 405, headers, error("bad_request", "POST only"));
        return;
      }
      if (app.spec.isolation !== "sandbox" || person.hash === undefined) {
        json(res, 404, headers, error("not_found", "only sandboxed apps' sessions have tokens"));
        return;
      }
      const bearer = this.#apps.bearer(app, person.hash);
      json(res, 200, headers, {
        token: bearer.token,
        expiresAt: bearer.expiresAt,
        version: app.version,
      });
      return;
    }
    if (sub === "logout") {
      if (method !== "POST") {
        json(res, 405, headers, error("bad_request", "POST only"));
        return;
      }
      if (person.hash !== undefined) {
        this.#apps.endSession(person.hash);
      }
      json(
        res,
        200,
        headers,
        {},
        app.spec.isolation === "sandbox"
          ? {}
          : {
              "set-cookie": `tc_${app.id}=; Path=${this.#apps.basePath}${app.mount}; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
            },
      );
      return;
    }
    const page = this.#pageAt(sub);
    const tool = MODEL_TOOL_PAGES[sub.split("/")[0] ?? ""];
    if (tool !== undefined && sub.includes("/") && !this.#mayUseModels(person)) {
      // A model tool (image generation): never for app-level people and below.
      json(res, 403, headers, AI_NOT_ALLOWED);
      return;
    }
    if (page?.session === true) {
      this.#markPage(res, `${this.#apps.basePath}${app.mount}`, `${TC_SEGMENT}/${sub}`);
      await this.#extensionPage(req, res, app, page, person, headers);
      return;
    }
    if (page === undefined && tool !== undefined && sub.includes("/")) {
      json(res, 503, headers, error("unavailable", `${tool} is not on for this bot`));
      return;
    }
    if (sub.startsWith("files/")) {
      await this.#modelFile(req, res, app, sub.slice("files/".length), person, headers);
      return;
    }
    if (sub.startsWith("api/")) {
      const [name = "", ...restPath] = sub.slice("api/".length).split("/");
      const route = app.spec.routes[name];
      this.#mark(res, {
        kind: "route",
        route: route === undefined ? `${tc}/api/{route}` : `${tc}/api/${name}`,
      });
      if (route === undefined) {
        json(res, 404, headers, error("not_found", `no route ${name}`));
        return;
      }
      const asked = method === "HEAD" ? "GET" : method;
      // An extension's route type answers every method it lists.
      const extensionMethods =
        route.handler.type === "extension"
          ? this.#apps.extensionRoutes?.types().get(route.handler.routeType)?.methods
          : undefined;
      if (
        asked !== route.method &&
        !(extensionMethods?.includes(asked as "GET" | "POST") ?? false)
      ) {
        json(res, 405, headers, error("bad_request", `${name} answers ${route.method}`));
        return;
      }
      const staticRead = route.handler.type === "static-json" && route.method === "GET";
      if (person.access === "public" && !staticRead) {
        json(res, 403, headers, error("forbidden", "public visitors may only read"));
        return;
      }
      if (!routeAllows(route.access, person, () => this.#standing(person))) {
        json(res, 403, headers, error("forbidden", `${name} is not open to you`));
        return;
      }
      const wait = this.#limit(`${app.id}:api:${name}`, req, person, route.limits.rate);
      if (wait !== undefined) {
        json(res, 429, headers, error("rate_limited", "too many requests"), {
          "retry-after": String(wait),
        });
        return;
      }
      // The request's server span (docs/observability.md#traces) is the route's: a code
      // route's run is its child.
      this.#notes.get(res)?.span.setAttributes({
        "teleclaude.app.route": name,
        "teleclaude.app.handler":
          route.handler.type === "extension" ? route.handler.routeType : route.handler.type,
        // Where the run's chat came from: a link token, Telegram's launch data, or none.
        "teleclaude.app.chat_via": person.launch?.chatVia ?? "none",
      });
      await this.#route(req, res, app, name, route, restPath, person, headers);
      return;
    }
    if (sub === "events") {
      this.#events(req, res, app, person, headers);
      return;
    }
    if (sub.startsWith("requests/")) {
      this.#collect(req, res, app, sub.slice("requests/".length), person, headers);
      return;
    }
    json(res, 404, headers, error("not_found", "not found"));
  }

  /** Answers a request to one of an app's routes, by its handler's type. */
  async #route(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    name: string,
    route: AppRoute,
    restPath: string[],
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    switch (route.handler.type) {
      case "code":
        await this.#codeRoute(req, res, app, name, route, restPath, person, headers);
        return;
      case "static-json":
        if (restPath.length > 0) {
          json(res, 404, headers, error("not_found", `${name} takes no path`));
          return;
        }
        await this.#serveFile(
          req,
          res,
          app,
          route.handler.file,
          headers,
          "application/json; charset=utf-8",
        );
        return;
      case "extension":
        await this.#extensionRoute(req, res, app, name, route, restPath, person, headers);
        return;
      default:
        await this.#modelRoute(req, res, app, name, route, restPath, person, headers);
        return;
    }
  }

  /**
   * A route the app's server code answers (docs/apps.md#server-code): a run
   * of its `run` file with the request (the verified person, where Telegram
   * said the app was opened from, what the page sent), whose answer is the
   * response. A run that fails answers 500, one that is stopped 504; the
   * reasons go to the switchboard's log, never to the page.
   */
  async #codeRoute(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    name: string,
    route: AppRoute,
    restPath: string[],
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    if (person.userId === undefined) {
      json(res, 403, headers, error("forbidden", "public visitors may only read"));
      return;
    }
    let body: unknown;
    if (route.method === "POST") {
      const read = await readJson(req, this.#apps.bodyCap(route));
      if (!read.ok) {
        json(res, read.status, headers, error(read.code, read.message));
        return;
      }
      body = read.value;
    }
    const query = Object.fromEntries(queryOf(req));
    const request = `r${randomBytes(12).toString("base64url")}`;
    const outcome = await this.#apps.runCode(app, name, route, {
      request,
      method: route.method,
      ...(restPath.length > 0 && { path: restPath.join("/") }),
      ...(Object.keys(query).length > 0 && { query }),
      ...(body !== undefined && { body }),
      userId: person.userId,
      ...(person.hash !== undefined && { session: person.hash }),
      access: person.access as OpenerAccess,
      ...(person.standing !== undefined && { standing: person.standing }),
      ...(person.param !== undefined && { param: person.param }),
      ...(person.launch !== undefined && { launch: person.launch }),
    });
    if (outcome === undefined) {
      json(res, 503, headers, error("unavailable", "server code can't run on this switchboard"));
      return;
    }
    if (!outcome.ok) {
      this.#apps.events.warn("apps.code_failed", "an app's server code gave no answer", {
        app: app.id,
        route: name,
        request,
        reason: outcome.reason,
        error: outcome.error,
      });
      if (outcome.reason === "busy") {
        json(res, 503, headers, error("unavailable", "too much is running; try again"), {
          "retry-after": "5",
        });
      } else if (outcome.reason === "timeout") {
        json(res, 504, headers, error("timeout", "the server code took too long"));
      } else {
        json(res, 500, headers, error("internal", "the server code failed"));
      }
      return;
    }
    sendAnswer(res, headers, { status: outcome.status as AnswerStatus, body: outcome.body });
  }

  /**
   * A route of a type an extension registered: the request goes to the
   * extension's handler, and its answer back as JSON. An extension that is off
   * (or failed to load) answers 503.
   */
  async #extensionRoute(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    name: string,
    route: AppRoute,
    restPath: string[],
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    const handler = route.handler as {
      type: "extension";
      routeType: string;
      params: Record<string, unknown>;
    };
    const routes = this.#apps.extensionRoutes;
    if (routes?.types().has(handler.routeType) !== true) {
      json(res, 503, headers, error("unavailable", `${handler.routeType} is not on for this bot`));
      return;
    }
    let body: unknown;
    if (req.method === "POST") {
      const read = await readJson(req, this.#apps.bodyCap(route));
      if (!read.ok) {
        json(res, read.status, headers, error(read.code, read.message));
        return;
      }
      body = read.value;
    }
    try {
      const answer = await routes.handle(handler.routeType, {
        app: this.#appContext(app),
        route: { name, params: handler.params },
        method: req.method === "HEAD" ? "GET" : (req.method ?? "GET"),
        path: restPath,
        query: queryOf(req),
        headers: headersOf(req),
        ...(body !== undefined && { body }),
        ...this.#personOf(person),
      });
      sendExtensionAnswer(req, res, headers, answer);
    } catch (cause) {
      this.#apps.events.warn("apps.extension_route_failed", "an extension route failed", {
        app: app.id,
        route: name,
        type: handler.routeType,
        error: cause instanceof Error ? cause.message : String(cause),
      });
      json(res, 500, headers, error("internal", "the extension failed"));
    }
  }

  /** The app as an extension sees it. */
  #appContext(app: AppRecord): AppContext {
    return {
      id: app.id,
      title: app.spec.title,
      mountPath: `${this.#apps.basePath}${app.mount}`,
      url: `${this.#publicUrl}${app.mount}`,
      isolation: app.spec.isolation,
      ...(app.spec.images === true && { images: true }),
    };
  }

  /**
   * Whether a person may use the bot's models through an app (model routes, image generation):
   * not app-level people and below, however they got in (docs/apps.md#no-ai). Unidentified
   * visitors are refused by those routes themselves.
   */
  #mayUseModels(person: Person): boolean {
    if (person.userId === undefined) {
      return true;
    }
    return standingMayUseModels(this.#standing(person));
  }

  /** An identified person's standing with the bot (public visitors: none). */
  #standing(person: Person): Standing {
    if (person.userId === undefined) {
      return "none";
    }
    return person.standing ?? this.#apps.standingOf(person.userId);
  }

  #personOf(person: Person | undefined): { person?: AppPerson } {
    return person?.userId === undefined
      ? {}
      : {
          person: {
            userId: person.userId,
            ...(person.hash !== undefined && { session: person.hash }),
          },
        };
  }

  /** Notes a request for an extension's page (`<mount>_tc/<extension>/<path>`). */
  #markPage(res: ServerResponse, mount: string, rest: string): void {
    const sub = rest.slice(TC_SEGMENT.length + 1);
    this.#mark(res, {
      kind: "page",
      route: `${mount}${rest}`,
      extension: sub.slice(0, sub.indexOf("/")),
    });
  }

  /** An extension's app page at `<extension>/<path>` (after `_tc/`), if one is registered. */
  #pageAt(sub: string): AppPageDefinition | undefined {
    const slash = sub.indexOf("/");
    if (slash <= 0) {
      return undefined;
    }
    return this.#apps.extensionRoutes?.page?.(sub.slice(0, slash), sub.slice(slash + 1));
  }

  /** `_tc/<extension>/<path>`: an extension's page, with the app session when it asks for one. */
  async #extensionPage(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    page: AppPageDefinition,
    person: Person | undefined,
    headers: Record<string, string>,
  ): Promise<void> {
    const method = req.method === "HEAD" ? "GET" : (req.method ?? "GET");
    const methods: readonly string[] = page.methods ?? ["GET"];
    if (!methods.includes(method)) {
      json(res, 405, headers, error("bad_request", `${methods.join(" or ")} only`));
      return;
    }
    if (page.rate !== undefined) {
      const wait = this.#limit(
        `${app.id}:page:${page.path}`,
        req,
        person ?? { access: "public" },
        page.rate,
      );
      if (wait !== undefined) {
        json(res, 429, headers, error("rate_limited", "too many requests"), {
          "retry-after": String(wait),
        });
        return;
      }
    }
    let body: unknown;
    if (method === "POST") {
      const cap = typeof page.maxBodyBytes === "function" ? page.maxBodyBytes() : page.maxBodyBytes;
      const read = await readJson(req, cap ?? 4096);
      if (!read.ok) {
        json(res, read.status, headers, error(read.code, read.message));
        return;
      }
      body = read.value;
    }
    try {
      const answer = await page.handle({
        app: this.#appContext(app),
        method,
        query: queryOf(req),
        headers: headersOf(req),
        ...(body !== undefined && { body }),
        ...(page.session ? this.#personOf(person) : {}),
      });
      sendExtensionAnswer(req, res, headers, answer);
    } catch (cause) {
      this.#apps.events.warn("apps.extension_page_failed", "an extension's app page failed", {
        app: app.id,
        page: page.path,
        error: cause instanceof Error ? cause.message : String(cause),
      });
      json(res, 500, headers, error("internal", "the extension failed"));
    }
  }

  /**
   * `_tc/files/<result id>/<n>.<ext>`: a model tool's result kept for the app
   * (docs/design/model-tools.md#results-for-apps-files-and-retention), for whoever may open
   * the app, with its session; gone once its keep ran out.
   */
  async #modelFile(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    rest: string,
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      json(res, 405, headers, error("bad_request", "GET only"));
      return;
    }
    const [id = "", name = "", ...more] = rest.split("/");
    const file =
      person.userId === undefined || more.length > 0
        ? undefined
        : this.#apps.files?.file(app.id, id, name);
    if (file === undefined) {
      json(res, 404, headers, error("not_found", "no such file (or it is no longer kept)"));
      return;
    }
    let data: Buffer;
    try {
      data = await readFile(file.path);
    } catch {
      json(res, 404, headers, error("not_found", "no such file (or it is no longer kept)"));
      return;
    }
    res.writeHead(200, {
      ...headers,
      "content-type": file.mime,
      "cache-control": "private, no-store",
      "content-length": String(data.length),
    });
    res.end(method === "HEAD" ? undefined : data);
  }

  /**
   * A route a model answers (#156): the request goes to the attached session
   * as an app-request event (the body and query as the person's data, the
   * route's instructions from the manifest). Sync: waits for the answer up to
   * the route's timeout (then 504). Async: 202 with the request id at once.
   */
  async #modelRoute(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    name: string,
    route: AppRoute,
    restPath: string[],
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    const handler = route.handler as ModelHandler;
    if (person.userId === undefined) {
      json(res, 403, headers, error("forbidden", "public visitors may only read"));
      return;
    }
    if (!this.#mayUseModels(person)) {
      json(res, 403, headers, AI_NOT_ALLOWED);
      return;
    }
    let body: unknown;
    if (route.method === "POST") {
      const read = await readJson(req, this.#apps.bodyCap(route));
      if (!read.ok) {
        json(res, read.status, headers, error(read.code, read.message));
        return;
      }
      body = read.value;
    }
    const query = Object.fromEntries(queryOf(req));
    let instructions = handler.instructions;
    if (handler.instructionsFile !== undefined) {
      instructions = await this.#readInstructions(app, handler.instructionsFile);
      if (instructions === undefined) {
        json(res, 503, headers, error("unavailable", "the route's instructions can't be read"));
        return;
      }
    }
    const opened = this.#apps.requests.open(
      {
        app: {
          id: app.id,
          title: app.title,
          mount: `${this.#apps.basePath}${app.mount}`,
          url: this.#apps.url(app),
          version: app.version,
        },
        route: name,
        handler: handler.type,
        ...(handler.model !== undefined && { model: handler.model }),
        ...(instructions !== undefined && { instructions }),
        mode: handler.mode,
        method: route.method,
        ...(restPath.length > 0 && { path: restPath.join("/") }),
        ...(Object.keys(query).length > 0 && { query }),
        user: { id: person.userId, access: person.access },
        ...(body !== undefined && { body }),
        ...routeNames(handler),
      },
      route.limits.timeoutMs,
    );
    if (!opened.ok) {
      json(res, opened.status, headers, error(opened.code, opened.message));
      return;
    }
    if (handler.mode === "async") {
      json(
        res,
        202,
        headers,
        { request: opened.id, pending: true },
        {
          "x-teleclaude-request": opened.id,
        },
      );
      return;
    }
    const answer = await opened.answer;
    if (answer === undefined) {
      json(res, 504, headers, error("timeout", "no answer in time"));
      return;
    }
    sendAnswer(res, headers, answer);
  }

  /**
   * `_tc/events`: the app's live event stream (server-sent events) for this
   * person, the events they may see. `?channels=a,b` narrows it;
   * `Last-Event-ID` (header, or `?last=`) replays what came after it. The
   * person is checked again with every keep-alive; the stream ends when
   * their session or access does, or the app goes.
   */
  #events(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    person: Person,
    headers: Record<string, string>,
  ): void {
    if ((req.method ?? "GET") !== "GET") {
      json(res, 405, headers, error("bad_request", "GET only"));
      return;
    }
    const wait = this.#limit(`${app.id}:events`, req, person, EVENTS_CONNECT_RATE);
    if (wait !== undefined) {
      json(res, 429, headers, error("rate_limited", "too many connections"), {
        "retry-after": String(wait),
      });
      return;
    }
    const query = queryOf(req);
    const asked = query.get("channels");
    const channels =
      asked === null || asked === ""
        ? undefined
        : new Set(asked.split(",").filter((name) => /^_?[a-z][a-z0-9-]{0,39}$/.test(name)));
    const header = req.headers["last-event-id"];
    const lastEventId = typeof header === "string" ? header : (query.get("last") ?? undefined);
    const key = person.userId !== undefined ? `u${person.userId}` : `a${clientAddress(req)}`;
    let open = true;
    let started = false;
    const userId = person.userId;
    const opened = this.#apps.channels.subscribe(
      {
        app: app.id,
        person: {
          ...(person.userId !== undefined && { userId: person.userId }),
          access: person.access,
          // Asked as each event goes out, not as the stream opens (access can change).
          ...(userId !== undefined && { standing: () => this.#apps.standingOf(userId) }),
        },
        key,
        ...(channels !== undefined && { channels }),
        write: (text) => {
          if (!open || res.writableEnded || res.destroyed) {
            return false;
          }
          if (!started) {
            // The stream's headers go out with its first lines (a refusal is plain JSON).
            started = true;
            res.writeHead(200, {
              ...headers,
              "content-type": "text/event-stream; charset=utf-8",
              "cache-control": "no-store",
              "x-accel-buffering": "no",
            });
          }
          res.write(text);
          return true;
        },
        end: () => {
          open = false;
          if (!res.writableEnded) {
            res.end();
          }
        },
        alive: async () => {
          const current = this.#apps.get(app.id);
          if (
            current === undefined ||
            current.discardedAt !== undefined ||
            current.mount !== app.mount
          ) {
            return false;
          }
          if (person.hash === undefined) {
            return current.spec.access === "public";
          }
          return (await this.#apps.identifyHash(current, person.hash)) !== undefined;
        },
      },
      lastEventId,
    );
    if (!opened.ok) {
      json(res, opened.status, headers, error(opened.code, opened.message), {
        ...(opened.status === 429 && { "retry-after": "30" }),
      });
      return;
    }
    res.on("close", () => {
      open = false;
      opened.close();
    });
  }

  /** `_tc/requests/<id>`: an async request's answer, for the person who made it. */
  #collect(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    id: string,
    person: Person,
    headers: Record<string, string>,
  ): void {
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      json(res, 405, headers, error("bad_request", "GET only"));
      return;
    }
    if (person.userId === undefined || !REQUEST_ID.test(id)) {
      json(res, 404, headers, error("not_found", "no such request"));
      return;
    }
    const wait = this.#limit(`${app.id}:requests`, req, person, REQUESTS_POLL_RATE);
    if (wait !== undefined) {
      json(res, 429, headers, error("rate_limited", "too many requests"), {
        "retry-after": String(wait),
      });
      return;
    }
    const state = this.#apps.requests.collect(id, app.id, person.userId);
    if (state === undefined) {
      json(res, 404, headers, error("not_found", "no such request (or its answer expired)"));
      return;
    }
    if (state === "pending") {
      json(res, 202, headers, { request: id, pending: true }, { "x-teleclaude-request": id });
      return;
    }
    sendAnswer(res, headers, state);
  }

  /** A route's instructions file, from the version served; undefined when it can't be read. */
  async #readInstructions(app: AppRecord, rel: string): Promise<string | undefined> {
    const root = this.#apps.versionDir(app);
    const absolute = path.join(root, rel);
    if (app.files[rel] === undefined || !absolute.startsWith(`${root}${path.sep}`)) {
      return undefined;
    }
    try {
      const text = (await readFile(absolute, "utf8")).trim();
      return text === "" ? undefined : text.slice(0, MAX_ROUTE_INSTRUCTIONS);
    } catch {
      return undefined;
    }
  }

  /** Counts a request against a rate; seconds to wait when over it. */
  #limit(
    scope: string,
    req: IncomingMessage,
    person: Person,
    rate: { count: number; windowMs: number },
  ): number | undefined {
    const now = this.#apps.now();
    const who = person.userId !== undefined ? `u${person.userId}` : `a${clientAddress(req)}`;
    const key = `${scope}:${who}`;
    const entry = this.#rates.get(key);
    if (entry === undefined || now - entry.start >= rate.windowMs) {
      if (this.#rates.size > 20_000) {
        this.#rates.clear();
      }
      this.#rates.set(key, { count: 1, start: now });
      return undefined;
    }
    entry.count += 1;
    if (entry.count <= rate.count) {
      return undefined;
    }
    return Math.max(1, Math.ceil((entry.start + rate.windowMs - now) / 1000));
  }

  #headers(app: AppRecord): Record<string, string> {
    const sandbox = app.spec.isolation === "sandbox";
    return {
      "cache-control": app.kind === "scratch" ? "no-store" : "no-cache",
      "x-teleclaude-app-version": String(app.version),
      "x-teleclaude-mount": `${this.#apps.basePath}${app.mount}`,
      "content-security-policy": appCsp(
        this.#publicUrl,
        app.mount,
        app.spec.csp,
        app.spec.isolation,
      ),
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      // A sandboxed page's origin is opaque, so its own files and API calls
      // are cross-origin. Nothing of it is ever sent with a cookie: files
      // need the session's capability, the API its bearer token.
      ...(sandbox
        ? {
            "cross-origin-resource-policy": "cross-origin",
            "access-control-allow-origin": "*",
            "access-control-expose-headers":
              "x-teleclaude-mount, x-teleclaude-app-version, x-teleclaude-request, retry-after",
          }
        : { "cross-origin-resource-policy": "same-origin" }),
      "cross-origin-opener-policy": "same-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
    };
  }

  /** Counts an unidentified visitor's request; false once over the per-minute limit. */
  #admitVisitor(req: IncomingMessage): boolean {
    const now = this.#apps.now();
    const address = clientAddress(req);
    const entry = this.#visits.get(address);
    if (entry === undefined || now - entry.start >= 60_000) {
      if (this.#visits.size > 10_000) {
        this.#visits.clear();
      }
      this.#visits.set(address, { count: 1, start: now });
      return true;
    }
    entry.count += 1;
    return entry.count <= PUBLIC_REQUESTS_PER_MINUTE;
  }
}

/** The visitor's address: the tunnel's X-Forwarded-For when the connection is from loopback. */
/** The client library's endpoints under `<mount>_tc/`, as their routes are recorded. */
const ENDPOINT_ROUTES: Readonly<Record<string, string>> = {
  version: "version",
  whoami: "whoami",
  token: "token",
  logout: "logout",
  events: "events",
  requests: "requests/{id}",
  files: "files/{id}/{file}",
};

function clientAddress(req: IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? "";
  const loopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
  const forwarded = req.headers["x-forwarded-for"];
  return loopback && typeof forwarded === "string" && forwarded !== ""
    ? (forwarded.split(",")[0] as string).trim()
    : remote;
}

/**
 * Whether a route's access lets the person in (on top of the app's, already checked): `members`,
 * people whose standing goes beyond app-level access.
 */
function routeAllows(access: RouteAccess, person: Person, standing: () => Standing): boolean {
  if (access === "app") {
    return true;
  }
  if (person.access === "owner") {
    return true;
  }
  if (person.userId === undefined || access === "owner") {
    return false;
  }
  return access === "members" ? isMemberStanding(standing()) : access.includes(person.userId);
}

function queryOf(req: IncomingMessage): URLSearchParams {
  const url = req.url ?? "";
  const at = url.indexOf("?");
  return new URLSearchParams(at < 0 ? "" : url.slice(at + 1));
}

/** The request's JSON body (undefined when empty), within a size. */
async function readJson(
  req: IncomingMessage,
  cap: number,
): Promise<
  { ok: true; value: unknown } | { ok: false; status: number; code: string; message: string }
> {
  const tooLarge = {
    ok: false as const,
    status: 413,
    code: "too_large",
    message: `the body is over ${cap} bytes`,
  };
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > cap) {
    req.resume(); // drained, not kept, so the answer can still be written
    return tooLarge;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const data = chunk as Buffer;
    // A large body may take long; the listener drops one that stalls (webhook-server.ts).
    bodyProgress(req);
    size += data.length;
    if (size <= cap) {
      chunks.push(data);
    }
  }
  if (size > cap) {
    return tooLarge;
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (text === "") {
    return { ok: true, value: undefined };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, code: "bad_request", message: "the body must be JSON" };
  }
}

/**
 * A sign-in's `return` page, when it is a page of the app at `mount` (no `.`
 * or `..` segments, no other site); its fragment is kept when it is plain URL
 * fragment text (RETURN_FRAGMENT), else dropped.
 */
export function appReturnTo(asked: string | null | undefined, mount: string): string | undefined {
  if (asked === null || asked === undefined) {
    return undefined;
  }
  const hashAt = asked.indexOf("#");
  const pathPart = hashAt < 0 ? asked : asked.slice(0, hashAt);
  const fragment = hashAt < 0 ? "" : asked.slice(hashAt + 1);
  if (
    !pathPart.startsWith(mount) ||
    !REQUEST_PATH.test(pathPart) ||
    pathPart.split("/").some((part) => part === "." || part === "..")
  ) {
    return undefined;
  }
  return RETURN_FRAGMENT.test(fragment) ? `${pathPart}#${fragment}` : pathPart;
}

/**
 * A page address with `telegram=failed:<code>` in its fragment, after what the
 * fragment held (`#view&telegram=failed:denied`), in place of an earlier one.
 */
export function withSignInFailure(to: string, failure: TelegramSignInFailure): string {
  const hashAt = to.indexOf("#");
  const base = hashAt < 0 ? to : to.slice(0, hashAt);
  const kept = hashAt < 0 ? [] : to.slice(hashAt + 1).split("&");
  const parts = kept.filter((part) => part !== "" && !part.startsWith("telegram=failed:"));
  return `${base}#${[...parts, `telegram=failed:${failure}`].join("&")}`;
}

/** The cookie binding a "Log In with Telegram" flow to its browser, named by its state. */
function loginCookie(state: string): string {
  return `tc_tgl_${state.slice(0, 16)}`;
}

function cookie(req: IncomingMessage, name: string): string | undefined {
  const header = req.headers.cookie;
  if (header === undefined) {
    return undefined;
  }
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) {
      return value.join("=");
    }
  }
  return undefined;
}

/** A model's answer as the HTTP response (see answerResponse). */
function sendAnswer(res: ServerResponse, headers: Record<string, string>, answer: AppAnswer): void {
  const { status, body } = answerResponse(answer);
  json(res, status, headers, body);
}

function error(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

/** The answer to an app-level person (or one with no access) asking for a model (docs/apps.md#no-ai). */
const AI_NOT_ALLOWED = error(
  "ai_not_allowed",
  "the bot's AI is only for people with access to the bot, not for this app's other users",
);

function json(
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  body: unknown,
  extra: Record<string, string> = {},
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...headers,
    ...extra,
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(text)),
  });
  res.end(text);
}

function plain(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(`${text}\n`);
}

function page(
  res: ServerResponse,
  status: number,
  message: string,
  headers: Record<string, string> = {},
): void {
  const body =
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<title>teleclaude</title><p style="font:16px system-ui;margin:2em">${escapeHtml(message)}</p>`;
  res.writeHead(status, {
    ...headers,
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** A request's headers as an extension sees them (lower-case names, one value each). */
function headersOf(req: IncomingMessage): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(req.headers).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.join(", ") : value,
    ]),
  );
}

/** Sends an extension's answer: JSON, or a raw body; a 304 has none, a HEAD gets headers only. */
function sendExtensionAnswer(
  req: IncomingMessage,
  res: ServerResponse,
  headers: Record<string, string>,
  answer: AppRouteAnswer,
): void {
  if (answer.status === 304) {
    res.writeHead(304, { ...headers, ...answer.headers });
    res.end();
    return;
  }
  if (answer.body === undefined) {
    json(res, answer.status, headers, answer.json ?? null, answer.headers);
    return;
  }
  const raw = typeof answer.body === "string" ? Buffer.from(answer.body) : answer.body;
  res.writeHead(answer.status, {
    ...headers,
    ...answer.headers,
    "content-type": answer.contentType ?? "application/octet-stream",
    "content-length": String(raw.length),
  });
  res.end(req.method === "HEAD" ? undefined : raw);
}
