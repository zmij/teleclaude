import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { EndpointDefinition } from "../extension-sdk/index.js";
import type { Logger } from "../shared/telemetry/logger.js";
import { HEALTH_PATH, MAX_WEBHOOK_BODY_BYTES, type WebhooksConfig } from "../shared/webhooks.js";

/**
 * The webhook listener (`webhooks:`): a small HTTP server in one bot's
 * switchboard, usually on 127.0.0.1 behind a tunnel. Under its base path it
 * answers `/health`, the endpoints extensions register (GitHub's deliveries
 * at `/webhooks/github` among them: extensions/github/webhook.ts), and the
 * Mini Apps (`apps:`). An endpoint's method and body cap are checked here;
 * the rest (a signature, the payload) is the extension's.
 *
 * Bodies are never logged.
 */

export interface WebhookServerDeps {
  config: WebhooksConfig;
  events: Logger;
  /**
   * Other paths under the base path (Mini Apps, `apps:`), given the path after
   * the base; resolves false when it isn't theirs (answered 404).
   */
  apps?: (req: IncomingMessage, res: ServerResponse, path: string) => Promise<boolean>;
  /** An extension's endpoint at a path under the base path (docs/design/extensions.md). */
  endpoint?: (path: string) => EndpointDefinition | undefined;
  now?: () => number;
}

export class WebhookServer {
  readonly #deps: WebhookServerDeps;
  #server: Server | undefined;
  #listening = false;
  #error: string | undefined;

  constructor(deps: WebhookServerDeps) {
    this.#deps = deps;
  }

  /** Starts listening; never rejects (a failure is logged and shown in status). */
  async start(): Promise<void> {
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
    return `webhooks: listening on ${where}`;
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const base = this.#deps.config.basePath;
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    if (path === `${base}${HEALTH_PATH}`) {
      answer(res, req.method === "GET" || req.method === "HEAD" ? 200 : 405, "ok");
      return;
    }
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
