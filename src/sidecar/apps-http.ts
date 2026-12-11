import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { appCsp, contentTypeOf, SESSION_MAX_MS, TC_SEGMENT } from "../shared/apps.js";
import { SDK_DTS, SDK_JS } from "./app-sdk.js";
import type { AppRecord } from "./app-store.js";
import type { AppsService, OpenerAccess } from "./apps-service.js";

/**
 * Serves the apps on the webhook listener, under its base path:
 *
 * - `/_tc/sdk/teleclaude.js` (and `.d.ts`): the client library;
 * - `/_tc/enter/<ticket>`: redeems an entry link with a small page that sets
 *   the app's session cookie and then navigates to the app (not a redirect:
 *   a SameSite=Strict cookie isn't sent on a redirect a cross-site click
 *   started);
 * - `<mount>...`: the app's files, and `<mount>_tc/{whoami,version,logout,api/<route>}`.
 *
 * Files are looked up in the version's file list (never a filesystem path
 * built from the request). Request paths not in normal form are refused
 * before matching. Nothing under a mount redirects. Tickets, cookies and
 * bodies are never logged.
 */

/** Requests per minute an unidentified visitor (a public app) may make, per address. */
export const PUBLIC_REQUESTS_PER_MINUTE = 600;

const REQUEST_PATH = /^(\/[A-Za-z0-9._~-]+)*\/?$/;
const TICKET = /^[A-Za-z0-9_-]{43}$/;

interface Person {
  userId?: number;
  access: OpenerAccess | "public";
  param?: string;
  hash?: string;
}

export class AppsHttp {
  readonly #apps: AppsService;
  readonly #visits = new Map<string, { count: number; start: number }>();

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
        "content-length": Buffer.byteLength(body),
      });
      res.end(method === "HEAD" ? undefined : body);
      return;
    }
    if (rest.startsWith("enter/")) {
      await this.#enter(req, res, rest.slice("enter/".length));
      return;
    }
    plain(res, 404, "not found");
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
    const target = `${this.#apps.basePath}${app.mount}`;
    const nonce = randomBytes(16).toString("base64");
    const body =
      `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">` +
      `<title>${escapeHtml(app.title)}</title>` +
      `<p>Opening ${escapeHtml(app.title)}… <a href="${escapeHtml(target)}">Continue</a></p>` +
      `<script nonce="${nonce}">location.replace(${JSON.stringify(target)});</script>`;
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "set-cookie": `tc_${app.id}=${token}; Path=${target}; Max-Age=${Math.floor(SESSION_MAX_MS / 1000)}; HttpOnly; Secure; SameSite=Strict`,
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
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
    const token = cookie(req, `tc_${app.id}`);
    const identified = token === undefined ? undefined : await this.#apps.identify(app, token);
    let person: Person | undefined;
    if (identified !== undefined) {
      person = {
        userId: identified.session.userId,
        access: identified.access,
        ...(identified.session.param !== undefined && { param: identified.session.param }),
        hash: identified.hash,
      };
    } else if (app.spec.access === "public") {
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
        page(
          res,
          401,
          `${app.title} needs an entry link: ask the bot (or its session) to send you one.`,
          headers,
        );
      }
      return;
    }
    if (method !== "GET" && method !== "HEAD") {
      if (req.headers["x-teleclaude"] !== "1" || req.headers.origin !== this.#origin) {
        json(
          res,
          403,
          headers,
          error("forbidden", "missing X-Teleclaude header or a foreign Origin"),
        );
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
        user: { ...(person.userId !== undefined && { id: person.userId }), access: person.access },
        ...(person.param !== undefined && { param: person.param }),
        telegram: false,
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
        {
          "set-cookie": `tc_${app.id}=; Path=${this.#apps.basePath}${app.mount}; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
        },
      );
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
      if (asked !== route.method) {
        json(res, 405, headers, error("bad_request", `${name} answers ${route.method}`));
        return;
      }
      if (route.handler.type !== "static-json") {
        json(
          res,
          501,
          headers,
          error("unavailable", `${route.handler.type} routes are not available yet`),
        );
        return;
      }
      if (restPath.length > 0) {
        json(res, 404, headers, error("not_found", `${name} takes no path`));
        return;
      }
      if (person.access === "public" && route.method !== "GET") {
        json(res, 403, headers, error("forbidden", "public visitors may only read"));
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
    }
    json(res, 404, headers, error("not_found", "not found"));
  }

  #headers(app: AppRecord): Record<string, string> {
    return {
      "cache-control": app.kind === "scratch" ? "no-store" : "no-cache",
      "x-teleclaude-app-version": String(app.version),
      "x-teleclaude-mount": `${this.#apps.basePath}${app.mount}`,
      "content-security-policy": appCsp(this.#publicUrl, app.mount, app.spec.csp),
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
      "cross-origin-opener-policy": "same-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
    };
  }

  /** Counts an unidentified visitor's request; false once over the per-minute limit. */
  #admitVisitor(req: IncomingMessage): boolean {
    const now = this.#apps.now();
    const remote = req.socket.remoteAddress ?? "";
    const loopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
    const forwarded = req.headers["x-forwarded-for"];
    const address =
      loopback && typeof forwarded === "string" && forwarded !== ""
        ? (forwarded.split(",")[0] as string).trim()
        : remote;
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
