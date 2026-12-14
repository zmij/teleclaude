import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type {
  AppContext,
  AppPageDefinition,
  AppPerson,
  AppRouteAnswer,
} from "../extension-sdk/index.js";
import {
  type AppRoute,
  AUTH_RATE,
  appCsp,
  checkAppId,
  contentTypeOf,
  EVENTS_CONNECT_RATE,
  type GithubActionNotify,
  MAX_ROUTE_INSTRUCTIONS,
  type ModelHandler,
  REQUEST_ID,
  REQUESTS_POLL_RATE,
  type RouteAccess,
  SESSION_MAX_MS,
  STORAGE_API_RATE,
  STORAGE_WRITES,
  type StorageOp,
  type StorageRight,
  TC_SEGMENT,
} from "../shared/apps.js";
import { routeNames } from "../shared/routes.js";
import { type AppAnswer, answerResponse } from "./app-requests.js";
import { SDK_DTS, SDK_JS } from "./app-sdk.js";
import type { StorageRequest } from "./app-storage.js";
import type { AppRecord } from "./app-store.js";
import { bearerOf } from "./app-tokens.js";
import { type AppsService, hashToken, type OpenerAccess } from "./apps-service.js";
import type { ApproveFailure } from "./github-users.js";

/**
 * Serves the apps on the webhook listener, under its base path:
 *
 * - `/_tc/sdk/teleclaude.js` (and `.d.ts`): the client library;
 * - `/_tc/launch`: the bot's Mini App for direct links (`t.me/<bot>?startapp=`
 *   or a shared `/newapp` one), which signs the person in to the app the
 *   launch names and opens it; `/_tc/launch/<app>`: an app's own launcher
 *   (the Web App URL of its `/newapp` link), where the path names the app;
 * - `/_tc/enter/<ticket>`: redeems an entry link with a small page that sets
 *   the app's session cookie and then navigates to the app (not a redirect:
 *   a SameSite=Strict cookie isn't sent on a redirect a cross-site click
 *   started);
 * - `<mount>...`: the app's files, and `<mount>_tc/{whoami,version,logout,api/<route>,
 *   storage/<ns>, requests/<id>, events}` (events: the live stream, #157);
 * - for sandboxed apps (#160), `<mount>_tc/s/<capability>/...`: the app's
 *   files for one session, and `<mount>_tc/token`: a fresh bearer token. Their
 *   pages run in an opaque origin, so the API takes `Authorization: Bearer`
 *   (never the cookie) and answers cross-origin requests (CORS).
 *
 * Files are looked up in the version's file list (never a filesystem path
 * built from the request). Request paths not in normal form are refused
 * before matching. Nothing under a mount redirects. Tickets, cookies and
 * bodies are never logged.
 */

/** Telegram's Mini App script (the launcher loads it for the theme and safe areas). */
const TELEGRAM_SCRIPT = "https://telegram.org/js/telegram-web-app.js";

/** Requests per minute an unidentified visitor (a public app) may make, per address. */
export const PUBLIC_REQUESTS_PER_MINUTE = 600;

const REQUEST_PATH = /^(\/[A-Za-z0-9._~-]+)*\/?$/;
const TICKET = /^[A-Za-z0-9_-]{43}$/;

interface Person {
  userId?: number;
  access: OpenerAccess | "public";
  param?: string;
  /** The session's hash, to check the person again while a stream is open. */
  hash?: string;
  /** Signed in from a Telegram Mini App launch. */
  telegram?: boolean;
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
const STALE_ALLOWED = new Set(["version", "whoami", "token", "events", "logout"]);

export class AppsHttp {
  readonly #apps: AppsService;
  readonly #visits = new Map<string, { count: number; start: number }>();
  /** Requests per person (or address) per route and to the storage API, in the current window. */
  readonly #rates = new Map<string, { count: number; start: number }>();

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
   * returns false when it isn't (the listener then answers 404).
   */
  async handle(req: IncomingMessage, res: ServerResponse, sub: string): Promise<boolean> {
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
        await this.#app(req, res, app, sub.slice(app.mount.length));
        return true;
      }
      if (`${sub}/` === app.mount) {
        // Outside the mount: add the slash, so relative links resolve.
        res.writeHead(308, { location: `${base}${app.mount}`, "cache-control": "no-store" });
        res.end();
        return true;
      }
    }
    // A discarded app's mount answers 410 for a while (unless another app took it).
    if (this.#apps.discarded().some((app) => sub.startsWith(app.mount))) {
      plain(res, 410, "This app was discarded.");
      return true;
    }
    return false;
  }

  async #global(req: IncomingMessage, res: ServerResponse, rest: string): Promise<void> {
    const method = req.method ?? "GET";
    if (rest === "sdk/teleclaude.js" || rest === "sdk/teleclaude.d.ts") {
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
      await this.#enter(req, res, rest.slice("enter/".length));
      return;
    }
    if (rest === "launch") {
      await this.#directLaunch(req, res);
      return;
    }
    if (rest.startsWith("launch/")) {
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
      json(res, 200, headers, { choose: outcome.choose, user: { id: outcome.userId } });
      return;
    }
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
    const message = `${app.title} needs an entry link: ask the bot (or its session) to send you one.`;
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
      `<p id="m" style="font:16px system-ui;margin:2em">${escapeHtml(message)}</p>${script}`;
    res.writeHead(401, {
      ...headers,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src ${this.#publicUrl}${app.mount}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors https://web.telegram.org https://*.telegram.org`,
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
    if (rest === `${TC_SEGMENT}/auth`) {
      await this.#auth(req, res, app, headers);
      return;
    }
    if (rest === `${TC_SEGMENT}/github/callback`) {
      this.#githubCallback(req, res, app);
      return;
    }
    const openPage = this.#pageAt(rest.startsWith(`${TC_SEGMENT}/`) ? rest.slice(4) : "");
    if (openPage !== undefined && !openPage.session) {
      await this.#extensionPage(req, res, app, openPage, undefined, headers);
      return;
    }
    if (sandbox && rest.startsWith(`${TC_SEGMENT}/s/`)) {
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
          ...(identified.session.param !== undefined && { param: identified.session.param }),
          hash: identified.hash,
          ...(identified.session.telegram === true && { telegram: true }),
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
          ...(identified.session.param !== undefined && { param: identified.session.param }),
          hash: identified.hash,
          ...(identified.session.telegram === true && { telegram: true }),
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
    if (person === undefined) {
      if (api || method !== "GET") {
        json(res, 401, headers, error("unauthorized", "no session: ask the bot for an entry link"));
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
  ): Promise<void> {
    const file = app.files[rel];
    const type = contentType ?? contentTypeOf(rel);
    const root = this.#apps.versionDir(app);
    const absolute = path.join(root, rel);
    if (file === undefined || type === undefined || !absolute.startsWith(`${root}${path.sep}`)) {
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
    res.writeHead(200, { ...headers, ...extra, "content-length": String(data.length) });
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
    if (sub === "storage" || sub.startsWith("storage/")) {
      await this.#storageApi(req, res, app, sub.slice("storage/".length), person, headers);
      return;
    }
    if (sub === "github/finish") {
      await this.#githubFinish(req, res, app, person, headers);
      return;
    }
    const page = this.#pageAt(sub);
    if (page?.session === true) {
      await this.#extensionPage(req, res, app, page, person, headers);
      return;
    }
    if (sub.startsWith("api/")) {
      const [name = "", ...restPath] = sub.slice("api/".length).split("/");
      const route = app.spec.routes[name];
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
        route.handler.type !== "github-user" &&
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
      if (!routeAllows(route.access, person)) {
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
      switch (route.handler.type) {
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
        case "storage":
          await this.#storageRoute(req, res, app, route, restPath, person, headers);
          return;
        case "github":
          await this.#githubRoute(req, res, route.handler.repo, restPath, headers);
          return;
        case "github-user":
          await this.#githubUserRoute(req, res, app, route.handler, restPath, person, headers);
          return;
        case "extension":
          await this.#extensionRoute(req, res, app, name, route, restPath, person, headers);
          return;
        default:
          await this.#modelRoute(req, res, app, name, route, restPath, person, headers);
          return;
      }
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

  /**
   * A `github` route (#186): `_tc/api/<route>/<path>?<query>`, one read-only
   * GitHub REST read of the route's repository, asked with the bot's token
   * (which never reaches the page). Without a token: 503, so the page can
   * fall back to asking GitHub itself.
   */
  async #githubRoute(
    req: IncomingMessage,
    res: ServerResponse,
    repo: string,
    restPath: string[],
    headers: Record<string, string>,
  ): Promise<void> {
    const proxy = this.#apps.github;
    if (proxy === undefined) {
      json(res, 503, headers, error("unavailable", "the bot has no GitHub token configured"));
      return;
    }
    const raw = req.headers["if-none-match"];
    const answer = await proxy.get(
      repo,
      restPath.filter((part, at) => !(part === "" && at === restPath.length - 1)),
      queryOf(req),
      typeof raw === "string" ? raw : undefined,
    );
    if (answer.status === 304) {
      res.writeHead(304, { ...headers, ...answer.headers });
      res.end();
      return;
    }
    if (answer.status === 200) {
      res.writeHead(200, {
        ...headers,
        ...answer.headers,
        "content-type": "application/json; charset=utf-8",
        "content-length": String(answer.body.length),
      });
      res.end(req.method === "HEAD" ? undefined : answer.body);
      return;
    }
    json(res, answer.status, headers, error(answer.code, answer.message), answer.headers);
  }

  /**
   * A `github-user` route (docs/design/github-user-sign-in.md):
   * `GET me` (the person's sign-in and write permission on the route's
   * repository), `POST start` (`{ "return"?: a path inside the mount }`:
   * GitHub's authorize URL, to navigate to), `POST signout` and
   * `POST pulls/<n>/approve` (`{ "sha": the head the page showed }`). The
   * person's tokens stay in the sidecar.
   */
  async #githubUserRoute(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    handler: { repo: string; notify?: GithubActionNotify },
    restPath: string[],
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    const repo = handler.repo;
    const users = this.#apps.githubUsers;
    if (users === undefined) {
      json(res, 503, headers, error("unavailable", "the bot has no GitHub sign-in configured"));
      return;
    }
    if (app.spec.isolation === "sandbox") {
      json(
        res,
        404,
        headers,
        error("not_found", "GitHub sign-in isn't available to sandboxed apps yet"),
      );
      return;
    }
    if (person.userId === undefined || person.hash === undefined) {
      json(res, 403, headers, error("forbidden", "sign in to the app first"));
      return;
    }
    if (!(this.#apps.github?.allows(repo) ?? false)) {
      json(res, 403, headers, error("forbidden", "the bot doesn't allow apps that repository"));
      return;
    }
    const method = req.method === "HEAD" ? "GET" : (req.method ?? "GET");
    const action = restPath.join("/");
    if (action === "me") {
      if (method !== "GET") {
        json(res, 405, headers, error("bad_request", "me answers GET"));
        return;
      }
      json(res, 200, headers, await users.me(person.userId, repo));
      return;
    }
    if (action === "start" || action === "signout") {
      if (method !== "POST") {
        json(res, 405, headers, error("bad_request", `${action} answers POST`));
        return;
      }
    }
    if (action === "start") {
      const body = await readJson(req, 4096);
      if (!body.ok) {
        json(res, body.status, headers, error(body.code, body.message));
        return;
      }
      const mountPath = `${this.#apps.basePath}${app.mount}`;
      const asked = (body.value as { return?: unknown } | null | undefined)?.return;
      const returnTo = asked === undefined ? mountPath : returnPathOf(asked, mountPath);
      if (returnTo === undefined) {
        json(
          res,
          400,
          headers,
          error("bad_request", `return must be a path inside ${mountPath}, without a fragment`),
        );
        return;
      }
      const started = users.start({
        userId: person.userId,
        app: app.id,
        sessionHash: person.hash,
        redirectUri: `${this.#publicUrl}${app.mount}${TC_SEGMENT}/github/callback`,
        returnTo,
      });
      json(res, 200, headers, { url: started.url });
      return;
    }
    if (action === "signout") {
      await users.signOut(person.userId);
      this.#apps.channels.push(app.id, {
        channel: "user",
        type: "github.signed-out",
        data: {},
        audience: { userId: person.userId },
      });
      json(res, 200, headers, { signedIn: false });
      return;
    }
    const approve = /^pulls\/([1-9][0-9]{0,9})\/approve$/.exec(action);
    if (approve !== null) {
      if (method !== "POST") {
        json(res, 405, headers, error("bad_request", "approve answers POST"));
        return;
      }
      const body = await readJson(req, 1024);
      if (!body.ok) {
        json(res, body.status, headers, error(body.code, body.message));
        return;
      }
      const sha = (body.value as { sha?: unknown } | null | undefined)?.sha;
      if (typeof sha !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) {
        json(
          res,
          400,
          headers,
          error("bad_request", "sha must be the pull request's head commit the page showed"),
        );
        return;
      }
      const number = Number(approve[1]);
      const result = await users.approve({
        userId: person.userId,
        app: app.id,
        repo,
        number,
        sha: sha.toLowerCase(),
      });
      if (!result.ok) {
        const [status, text] = APPROVE_REFUSALS[result.reason];
        json(
          res,
          status,
          headers,
          error(result.reason, text),
          result.retryAfter !== undefined ? { "retry-after": String(result.retryAfter) } : {},
        );
        return;
      }
      if (handler.notify !== undefined) {
        await this.#apps.notifyGithubAction(
          handler.notify,
          `✅ ${result.login} approved ${repo}#${number}${result.title === "" ? "" : ` "${result.title}"`} in ${app.spec.title}${result.url === undefined ? "" : `\n${result.url}`}`,
        );
      }
      json(res, 200, headers, {
        approved: true,
        login: result.login,
        ...(result.url !== undefined && { url: result.url }),
      });
      return;
    }
    json(
      res,
      404,
      headers,
      error("not_found", "github-user routes answer me, start, signout and pulls/<n>/approve"),
    );
  }

  /**
   * `<mount>_tc/github/callback?code=&state=`: where GitHub sends the person
   * back. Answered without a session check by a small page that posts the
   * code and state to `_tc/github/finish` from the app's own origin, so the
   * app's session cookie (even a SameSite=Strict one, which a cross-site
   * redirect wouldn't carry) goes along, and the sign-in is checked against
   * the session that started it. The code is taken out of the address first.
   */
  #githubCallback(req: IncomingMessage, res: ServerResponse, app: AppRecord): void {
    if (req.method !== "GET") {
      plain(res, 405, "GET only");
      return;
    }
    const mountPath = `${this.#apps.basePath}${app.mount}`;
    const finish = `${mountPath}${TC_SEGMENT}/github/finish`;
    const nonce = randomBytes(16).toString("base64");
    const script =
      `<script nonce="${nonce}">(function(){` +
      `var p=document.getElementById("m"),q=new URLSearchParams(location.search);` +
      `var body={state:q.get("state")||""};` +
      `if(q.get("code"))body.code=q.get("code");if(q.get("error"))body.error=q.get("error");` +
      `try{history.replaceState(null,"",location.pathname);}catch(e){}` +
      `var home=${JSON.stringify(mountPath)};` +
      `function back(to,reason){location.replace((to||home)+(reason?"#github=failed:"+reason:""));}` +
      `if(!body.state){back(home,"expired");return;}` +
      `fetch(${JSON.stringify(finish)},{method:"POST",credentials:"same-origin",` +
      `headers:{"Content-Type":"application/json","X-Teleclaude":"1"},body:JSON.stringify(body)})` +
      `.then(function(r){return r.json().then(function(b){` +
      `if(r.ok&&b&&b.return){back(b.return);}` +
      `else if(r.status===401){p.textContent="The app's session ended. Open the app again from Telegram and sign in to GitHub once more.";}` +
      `else{back(b&&b.return,(b&&b.reason)||"github");}});})` +
      `.catch(function(){p.textContent="Signing in failed; go back to the app and try again.";});})();</script>`;
    const body =
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
      `<meta name="referrer" content="no-referrer"><title>${escapeHtml(app.title)}</title>` +
      `<p id="m" style="font:16px system-ui;margin:2em">Signing in to GitHub…</p>${script}`;
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src ${this.#origin}${finish}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors https://web.telegram.org https://*.telegram.org`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  }

  /** `_tc/github/finish`: the callback page's POST, with the app session. */
  async #githubFinish(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    const users = this.#apps.githubUsers;
    if (req.method !== "POST") {
      json(res, 405, headers, error("bad_request", "POST only"));
      return;
    }
    if (users === undefined || person.userId === undefined || person.hash === undefined) {
      json(res, 404, headers, error("not_found", "no GitHub sign-in here"));
      return;
    }
    const wait = this.#limit(`${app.id}:github-finish`, req, person, AUTH_RATE);
    if (wait !== undefined) {
      json(res, 429, headers, error("rate_limited", "too many sign-ins"), {
        "retry-after": String(wait),
      });
      return;
    }
    const body = await readJson(req, 4096);
    if (!body.ok) {
      json(res, body.status, headers, error(body.code, body.message));
      return;
    }
    const value = (body.value ?? {}) as { state?: unknown; code?: unknown; error?: unknown };
    const text = (field: unknown): string | undefined =>
      typeof field === "string" && /^[A-Za-z0-9._~-]{1,512}$/.test(field) ? field : undefined;
    const state = text(value.state);
    if (state === undefined) {
      json(res, 400, headers, { reason: "expired" });
      return;
    }
    const code = text(value.code);
    const refused = value.error === undefined ? undefined : (text(value.error) ?? "error");
    const outcome = await users.finish({
      state,
      ...(code !== undefined && { code }),
      ...(refused !== undefined && { error: refused }),
      userId: person.userId,
      app: app.id,
      sessionHash: person.hash,
    });
    if (!outcome.ok) {
      json(
        res,
        outcome.reason === "unavailable" || outcome.reason === "github" ? 502 : 400,
        headers,
        {
          reason: outcome.reason,
          ...(outcome.returnTo !== undefined && { return: outcome.returnTo }),
        },
      );
      return;
    }
    this.#apps.channels.push(app.id, {
      channel: "user",
      type: "github.signed-in",
      data: { login: outcome.login },
      audience: { userId: person.userId },
    });
    json(res, 200, headers, { return: outcome.returnTo, login: outcome.login });
  }

  /**
   * `_tc/storage/<ns>[/<key>]`: GET a key, or list the namespace (`?prefix=`,
   * `?limit=`); PUT a key's value (the body is the JSON value); DELETE a key;
   * POST `{"op": "incr", "by"}` or `{"op": "append", "value"}` to a key.
   * Within the namespace's read and write rights; per person in `user` scope.
   */
  async #storageApi(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    rest: string,
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    const method = req.method === "HEAD" ? "GET" : (req.method ?? "GET");
    const [ns = "", key, ...more] = rest.split("/");
    const spec = app.spec.storage[ns];
    if (spec === undefined || more.length > 0 || key === "") {
      json(res, 404, headers, error("not_found", `no storage namespace ${ns}`));
      return;
    }
    if (person.userId === undefined) {
      json(res, 403, headers, error("forbidden", "public visitors have no storage"));
      return;
    }
    let request: StorageRequest | undefined;
    const query = queryOf(req);
    if (key === undefined) {
      if (method === "GET") {
        request = {
          op: "list",
          ...(query.has("prefix") && { prefix: query.get("prefix") }),
          ...(query.has("limit") && { limit: Number(query.get("limit")) }),
        };
      }
    } else if (method === "GET") {
      request = { op: "get", key };
    } else if (method === "DELETE") {
      request = { op: "delete", key };
    } else if (method === "PUT" || method === "POST") {
      const body = await readJson(req, spec.maxValue + 1024);
      if (!body.ok) {
        json(res, body.status, headers, error(body.code, body.message));
        return;
      }
      if (method === "PUT") {
        request = { op: "set", key, value: body.value };
      } else {
        const fields = (body.value ?? {}) as Record<string, unknown>;
        if (fields.op !== "incr" && fields.op !== "append") {
          json(res, 400, headers, error("bad_request", 'POST takes {"op": "incr" or "append"}'));
          return;
        }
        request = { op: fields.op, key, by: fields.by, value: fields.value };
      }
    }
    if (request === undefined) {
      json(res, 405, headers, error("bad_request", "GET, PUT, DELETE or POST"));
      return;
    }
    const writing = STORAGE_WRITES.includes(request.op);
    if (!rightAllows(writing ? spec.write : spec.read, person)) {
      json(
        res,
        403,
        headers,
        error("forbidden", `you may not ${writing ? "write" : "read"} ${ns}`),
      );
      return;
    }
    const wait = this.#limit(`${app.id}:storage`, req, person, STORAGE_API_RATE);
    if (wait !== undefined) {
      json(res, 429, headers, error("rate_limited", "too many requests"), {
        "retry-after": String(wait),
      });
      return;
    }
    this.#answerStorage(res, app, ns, spec.scope, person, request, headers);
  }

  /** A route whose handler is a storage operation: the key from the path, the body or the query. */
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
      const read = await readJson(req, route.limits.bodyBytes);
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
    };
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
      const read = await readJson(req, 4096);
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

  async #storageRoute(
    req: IncomingMessage,
    res: ServerResponse,
    app: AppRecord,
    route: AppRoute,
    restPath: string[],
    person: Person,
    headers: Record<string, string>,
  ): Promise<void> {
    const handler = route.handler as { type: "storage"; ns: string; op: StorageOp };
    const spec = app.spec.storage[handler.ns];
    if (spec === undefined || restPath.length > 1) {
      json(res, 404, headers, error("not_found", "not found"));
      return;
    }
    let fields: Record<string, unknown> = {};
    if (route.method === "POST") {
      const body = await readJson(req, route.limits.bodyBytes);
      if (!body.ok) {
        json(res, body.status, headers, error(body.code, body.message));
        return;
      }
      if (body.value !== undefined && body.value !== null) {
        if (typeof body.value !== "object" || Array.isArray(body.value)) {
          json(res, 400, headers, error("bad_request", "the body must be a JSON object"));
          return;
        }
        fields = body.value as Record<string, unknown>;
      }
    } else {
      const query = queryOf(req);
      for (const name of ["key", "prefix"]) {
        if (query.has(name)) {
          fields[name] = query.get(name);
        }
      }
      if (query.has("limit")) {
        fields.limit = Number(query.get("limit"));
      }
    }
    const key = restPath[0] ?? fields.key;
    const writing = STORAGE_WRITES.includes(handler.op);
    if (!rightAllows(writing ? spec.write : spec.read, person)) {
      json(
        res,
        403,
        headers,
        error("forbidden", `you may not ${writing ? "write" : "read"} ${handler.ns}`),
      );
      return;
    }
    this.#answerStorage(
      res,
      app,
      handler.ns,
      spec.scope,
      person,
      {
        op: handler.op,
        ...(key !== undefined && { key }),
        ...(fields.value !== undefined && { value: fields.value }),
        ...(fields.by !== undefined && { by: fields.by }),
        ...(fields.prefix !== undefined && { prefix: fields.prefix }),
        ...(fields.limit !== undefined && { limit: fields.limit }),
      },
      headers,
    );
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
    let body: unknown;
    if (route.method === "POST") {
      const read = await readJson(req, route.limits.bodyBytes);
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
    const opened = this.#apps.channels.subscribe(
      {
        app: app.id,
        person: {
          ...(person.userId !== undefined && { userId: person.userId }),
          access: person.access,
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

  #answerStorage(
    res: ServerResponse,
    app: AppRecord,
    ns: string,
    scope: "app" | "user",
    person: Person,
    request: StorageRequest,
    headers: Record<string, string>,
  ): void {
    const scopeKey = scope === "user" ? String(person.userId) : "";
    const answer = this.#apps.storage(app, ns, scopeKey, request);
    if (!answer.ok) {
      json(res, answer.status, headers, error(answer.code, answer.message));
      return;
    }
    const { found: _found, ...result } = answer.result;
    json(res, 200, headers, result);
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
function clientAddress(req: IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? "";
  const loopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
  const forwarded = req.headers["x-forwarded-for"];
  return loopback && typeof forwarded === "string" && forwarded !== ""
    ? (forwarded.split(",")[0] as string).trim()
    : remote;
}

/** Whether a route's access lets the person in (on top of the app's, already checked). */
function routeAllows(access: RouteAccess, person: Person): boolean {
  if (access === "app") {
    return true;
  }
  if (person.access === "owner") {
    return true;
  }
  return access !== "owner" && person.userId !== undefined && access.includes(person.userId);
}

/** Whether a namespace's read or write right lets the person in. */
function rightAllows(right: StorageRight, person: Person): boolean {
  if (person.userId === undefined || right === "none") {
    return false;
  }
  return right === "access" || person.access === "owner";
}

/**
 * A page's return path after a GitHub sign-in: inside the app's mount, a
 * plain path with an optional query, no fragment (the outcome goes there).
 */
function returnPathOf(value: unknown, mountPath: string): string | undefined {
  if (typeof value !== "string" || value.length > 1024 || !value.startsWith(mountPath)) {
    return undefined;
  }
  const [pathPart = "", query, ...more] = value.split("?");
  if (
    more.length > 0 ||
    !REQUEST_PATH.test(pathPart) ||
    pathPart.split("/").some((part) => part === "." || part === "..") ||
    (query !== undefined && !/^[A-Za-z0-9._~=&%+-]*$/.test(query))
  ) {
    return undefined;
  }
  return value;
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

/** The status and text for each reason an approval is refused; the reason is the error code. */
const APPROVE_REFUSALS: Record<ApproveFailure, [number, string]> = {
  not_allowed: [403, "the bot doesn't allow apps to approve (github.user-auth.actions)"],
  not_signed_in: [401, "sign in to GitHub first"],
  expired: [401, "the GitHub sign-in ran out: sign in again"],
  rate_limited: [429, "too many approvals: wait a minute"],
  not_found: [404, "no such pull request"],
  closed: [409, "the pull request isn't open"],
  stale_head: [409, "the pull request changed since it was shown: reload it"],
  own_pr: [409, "GitHub doesn't let you approve your own pull request"],
  no_permission: [403, "you can't push to this repository"],
  github: [502, "GitHub refused the approval or didn't answer"],
};

function error(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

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
