import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { EndpointDefinition } from "../extension-sdk/index.js";
import { Secret } from "../shared/config.js";
import type { Logger } from "../shared/telemetry/logger.js";
import {
  GITHUB_WEBHOOK_PATH,
  HEALTH_PATH,
  MAX_WEBHOOK_BODY_BYTES,
  type WebhooksConfig,
} from "../shared/webhooks.js";
import { GITHUB_WEBHOOK_EVENTS } from "./watch-github.js";

/**
 * The webhook listener (`webhooks:`): a small HTTP server in one bot's
 * sidecar, usually on 127.0.0.1 behind a tunnel. It takes GitHub's
 * deliveries at `<base-path>/webhooks/github`:
 *
 * - refused without a usable secret (403: none configured, or its
 *   `secret-file` is missing, empty, or readable by group or others), and when the
 *   `X-Hub-Signature-256` HMAC of the raw body doesn't match (401);
 * - JSON only (415), at most 1 MiB (413);
 * - a delivery id seen before is answered and not handled again;
 * - `ping` answers 200; issue and pull request events answer 202 and are
 *   handled after the answer; anything else is answered 204 and ignored.
 *
 * Bodies are never logged: titles and texts are written by people on GitHub.
 */

export interface WebhookServerDeps {
  config: WebhooksConfig;
  events: Logger;
  /** A verified GitHub delivery to handle (called after the answer went out). */
  onGithub: (event: string, payload: unknown) => Promise<unknown>;
  /**
   * Other paths under the base path (Mini Apps, `apps:`), given the path after
   * the base; resolves false when it isn't theirs (answered 404).
   */
  apps?: (req: IncomingMessage, res: ServerResponse, path: string) => Promise<boolean>;
  /** An extension's endpoint at a path under the base path (docs/design/extensions.md). */
  endpoint?: (path: string) => EndpointDefinition | undefined;
  now?: () => number;
}

/** How many delivery ids are remembered, to answer GitHub's redeliveries once. */
export const REMEMBERED_DELIVERIES = 1000;

export class WebhookServer {
  readonly #deps: WebhookServerDeps;
  readonly #now: () => number;
  readonly #seen = new Set<string>();
  #server: Server | undefined;
  #listening = false;
  #error: string | undefined;
  #refused = 0;
  #lastDeliveryAt: number | undefined;
  #warnedNoSecret = false;
  #secret: Secret | undefined;
  /** Why the configured secret can't be used, for status. */
  #secretError: string | undefined;

  constructor(deps: WebhookServerDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** Starts listening; never rejects (a failure is logged and shown in status). */
  async start(): Promise<void> {
    await this.#loadSecret();
    const { host, port } = this.#deps.config;
    const server = createServer((req, res) => {
      this.#handle(req, res).catch((error: unknown) => {
        this.#deps.events.warn("webhook.failed", "handling a webhook request failed", {
          error: (error as Error).message,
        });
        if (!res.headersSent) {
          answer(res, 500, "error");
        }
      });
    });
    // Slow clients don't hold the listener up.
    server.requestTimeout = 30_000;
    server.headersTimeout = 15_000;
    this.#server = server;
    await new Promise<void>((resolve) => {
      server.once("error", (error) => {
        this.#error = (error as Error).message;
        this.#deps.events.warn("webhook.listen_failed", "the webhook listener could not start", {
          error: this.#error,
          host,
          port,
        });
        resolve();
      });
      server.listen(port, host, () => {
        this.#listening = true;
        this.#deps.events.info("webhook.listening", "the webhook listener is up", {
          host,
          port: this.port ?? port,
          base_path: this.#deps.config.basePath,
        });
        resolve();
      });
    });
  }

  /**
   * The secret: inline, or read from `secret-file`, which must be a file only
   * its owner can read. Its contents never reach a log or status.
   */
  async #loadSecret(): Promise<void> {
    const github = this.#deps.config.github;
    if (github === undefined) {
      return;
    }
    if (github.secret !== undefined) {
      this.#secret = github.secret;
      return;
    }
    const file = github.secretFile;
    try {
      const info = await stat(file);
      if (!info.isFile()) {
        throw new Error("it is not a file");
      }
      if ((info.mode & 0o077) !== 0) {
        throw new Error("group or others can read it; chmod 600 it");
      }
      const value = (await readFile(file, "utf8")).trim();
      if (value.length < 16) {
        throw new Error("it holds no secret of at least 16 characters");
      }
      this.#secret = new Secret(value);
    } catch (error) {
      const reason =
        (error as NodeJS.ErrnoException).code === "ENOENT"
          ? "it does not exist"
          : (error as Error).message;
      this.#secretError = `secret-file ${file} refused: ${reason}`;
      this.#deps.events.warn(
        "webhook.secret_refused",
        "the webhook secret file can't be used: GitHub deliveries are refused",
        { file, reason },
      );
    }
  }

  /** The bound port (tests listen on port 0). */
  get port(): number | undefined {
    const address = this.#server?.address();
    return address !== null && typeof address === "object"
      ? (address as AddressInfo).port
      : undefined;
  }

  async close(): Promise<void> {
    const server = this.#server;
    this.#server = undefined;
    this.#listening = false;
    if (server === undefined) {
      return;
    }
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** One line for status. */
  describe(): string {
    const { host, port, basePath } = this.#deps.config;
    const where = `${host}:${this.port ?? port}${basePath}`;
    if (!this.#listening) {
      return `webhooks: not listening on ${where}${this.#error !== undefined ? ` (${this.#error})` : ""}`;
    }
    const parts = [`webhooks: listening on ${where}`];
    if (this.#secretError !== undefined) {
      parts.push(`${this.#secretError}, deliveries refused`);
    } else if (this.#secret === undefined) {
      parts.push("no GitHub secret, deliveries refused");
    } else if (this.#lastDeliveryAt !== undefined) {
      const minutes = Math.max(0, Math.round((this.#now() - this.#lastDeliveryAt) / 60_000));
      parts.push(`last GitHub delivery ${minutes} min ago`);
    } else {
      parts.push("no GitHub delivery yet");
    }
    if (this.#refused > 0) {
      parts.push(`${this.#refused} refused (bad signature)`);
    }
    return parts.join("; ");
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const base = this.#deps.config.basePath;
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    if (path === `${base}${HEALTH_PATH}`) {
      answer(res, req.method === "GET" || req.method === "HEAD" ? 200 : 405, "ok");
      return;
    }
    if (path !== `${base}${GITHUB_WEBHOOK_PATH}`) {
      const apps = this.#deps.apps;
      const sub = path.slice(base.length);
      const endpoint = path.startsWith(base) ? this.#deps.endpoint?.(sub) : undefined;
      if (endpoint !== undefined) {
        await this.#endpoint(req, res, endpoint, sub);
        return;
      }
      if (
        apps !== undefined &&
        path.startsWith(base) &&
        sub.startsWith("/") &&
        !sub.startsWith("/webhooks/") &&
        (await apps(req, res, sub))
      ) {
        return;
      }
      answer(res, 404, "not found");
      return;
    }
    if (req.method !== "POST") {
      answer(res, 405, "POST only");
      return;
    }
    const log = this.#deps.events;
    const secret = this.#secret;
    if (secret === undefined) {
      if (!this.#warnedNoSecret) {
        this.#warnedNoSecret = true;
        log.warn(
          "webhook.no_secret",
          "a GitHub delivery came, but there is no usable webhook secret: refused",
        );
      }
      answer(res, 403, "not configured");
      return;
    }
    const type = req.headers["content-type"] ?? "";
    if (!/^application\/json\b/i.test(type)) {
      answer(res, 415, "application/json only");
      return;
    }
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BODY_BYTES) {
      answer(res, 413, "too large");
      req.resume();
      return;
    }
    const body = await readBody(req, MAX_WEBHOOK_BODY_BYTES);
    if (body === undefined) {
      answer(res, 413, "too large");
      return;
    }
    if (!signatureMatches(secret.reveal(), body, header(req, "x-hub-signature-256"))) {
      this.#refused += 1;
      log.warn("webhook.bad_signature", "a GitHub delivery's signature does not match: refused", {
        refused: this.#refused,
      });
      answer(res, 401, "bad signature");
      return;
    }
    const event = header(req, "x-github-event") ?? "";
    const delivery = header(req, "x-github-delivery");
    if (delivery !== undefined && this.#seen.has(delivery)) {
      answer(res, 200, "already delivered");
      return;
    }
    if (delivery !== undefined) {
      this.#remember(delivery);
    }
    this.#lastDeliveryAt = this.#now();
    if (event === "ping") {
      log.info("webhook.ping", "GitHub pinged the webhook");
      answer(res, 200, "pong");
      return;
    }
    if (!GITHUB_WEBHOOK_EVENTS.includes(event)) {
      log.debug("webhook.ignored", "a GitHub event no watch takes", { event });
      answer(res, 204, "");
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(body.toString("utf8"));
    } catch {
      answer(res, 400, "unreadable JSON");
      return;
    }
    answer(res, 202, "accepted");
    log.info("webhook.received", "a GitHub delivery came", { event });
    await this.#deps.onGithub(event, payload);
  }

  /**
   * An extension's endpoint: its methods and body cap are checked here, the
   * rest (a signature, the payload) is the extension's. Its `after` work runs
   * once the answer went out.
   */
  async #endpoint(
    req: IncomingMessage,
    res: ServerResponse,
    endpoint: EndpointDefinition,
    sub: string,
  ): Promise<void> {
    const method = req.method ?? "GET";
    const methods = endpoint.methods ?? ["POST"];
    if (!(methods as readonly string[]).includes(method)) {
      answer(res, 405, `${methods.join(", ")} only`);
      req.resume();
      return;
    }
    const cap = endpoint.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > cap) {
      answer(res, 413, "too large");
      req.resume();
      return;
    }
    const body = await readBody(req, cap);
    if (body === undefined) {
      answer(res, 413, "too large");
      return;
    }
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      headers[name] = Array.isArray(value) ? value.join(", ") : value;
    }
    const url = new URL(req.url ?? "/", "http://listener");
    const result = await endpoint.handle({
      method,
      path: sub,
      query: url.searchParams,
      headers,
      body,
    });
    res.writeHead(result.status, {
      "content-type": result.contentType ?? "text/plain; charset=utf-8",
      ...result.headers,
    });
    res.end(result.body);
    await result.after?.();
  }

  #remember(delivery: string): void {
    this.#seen.add(delivery);
    if (this.#seen.size > REMEMBERED_DELIVERIES) {
      const oldest = this.#seen.values().next().value;
      if (oldest !== undefined) {
        this.#seen.delete(oldest);
      }
    }
  }
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
}

function answer(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text === "" ? undefined : `${text}\n`);
}

/** The body, or undefined once it grows past the cap (the rest is drained, not kept). */
async function readBody(req: IncomingMessage, cap: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  let over = false;
  for await (const chunk of req) {
    const data = chunk as Buffer;
    size += data.length;
    if (size > cap) {
      over = true;
      continue;
    }
    chunks.push(data);
  }
  return over ? undefined : Buffer.concat(chunks);
}

/** Whether `sha256=<hex>` is the HMAC-SHA256 of the body with the secret, compared in constant time. */
export function signatureMatches(
  secret: string,
  body: Buffer,
  signature: string | undefined,
): boolean {
  if (signature === undefined || !signature.startsWith("sha256=")) {
    return false;
  }
  const given = Buffer.from(signature.slice("sha256=".length), "hex");
  const expected = createHmac("sha256", secret).update(body).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}
