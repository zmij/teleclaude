import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Secret } from "../src/shared/config.js";
import { Logger } from "../src/shared/telemetry/logger.js";
import type { TgMessage } from "../src/switchboard/routing.js";
import { Telegram } from "../src/switchboard/telegram.js";

/**
 * A tenant's switchboard (docs/design/tenants.md, step 2) talks to its router as it would to
 * Telegram: every call to `<api-root>/bot<key>/<method>`, every file to
 * `<api-root>/file/bot<key>/<path>`. A small local server plays the router (the Bot API's
 * shape); the real Telegram is never called.
 */
const KEY = `t_acme_${"Kq7-_x".repeat(8)}`;
const FILE_BYTES = "file contents";

interface Recorded {
  method: string;
  path: string;
}

/** A fake Bot API on loopback, answering for one key; anything else is 401 or 404. */
class FakeBotApi {
  readonly requests: Recorded[] = [];
  #server: Server | undefined;
  #updatesServed = false;
  root = "";

  async start(): Promise<void> {
    this.#server = createServer((req, res) => {
      void this.#answer(req, res);
    });
    await new Promise<void>((resolve) => this.#server?.listen(0, "127.0.0.1", resolve));
    const { port } = this.#server.address() as AddressInfo;
    this.root = `http://127.0.0.1:${port}/router`;
  }

  async stop(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise<void>((resolve) => this.#server?.close(() => resolve()));
  }

  paths(): string[] {
    return this.requests.map((request) => request.path);
  }

  async #answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? "";
    this.requests.push({ method: req.method ?? "", path: url });
    // Drain the body (grammY posts JSON).
    for await (const _chunk of req) {
      // nothing
    }
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const ok = (result: unknown) => json(200, { ok: true, result });
    const file = /^\/router\/file\/bot([^/]+)\/(.+)$/.exec(url);
    if (file !== null) {
      if (file[1] !== KEY) {
        json(401, { ok: false, error_code: 401, description: "Unauthorized" });
        return;
      }
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(FILE_BYTES);
      return;
    }
    const call = /^\/router\/bot([^/]+)\/(?:test\/)?([A-Za-z]+)$/.exec(url);
    if (call === null) {
      json(404, { ok: false, error_code: 404, description: "Not Found" });
      return;
    }
    if (call[1] !== KEY) {
      json(401, { ok: false, error_code: 401, description: "Unauthorized" });
      return;
    }
    switch (call[2]) {
      case "getMe":
        ok({ id: 4242, is_bot: true, first_name: "Tenant", username: "tenant_bot" });
        return;
      case "deleteWebhook":
      case "setWebhook":
        ok(true);
        return;
      case "getUpdates":
        if (!this.#updatesServed) {
          this.#updatesServed = true;
          ok([
            {
              update_id: 1,
              message: {
                message_id: 7,
                date: Math.floor(Date.now() / 1000),
                chat: { id: 1001, type: "private", first_name: "Owner" },
                from: { id: 1001, is_bot: false, first_name: "Owner" },
                text: "hello tenant",
              },
            },
          ]);
          return;
        }
        // The long poll: nothing more; answered after a pause (or the connection closes first).
        setTimeout(() => {
          if (!res.writableEnded) {
            ok([]);
          }
        }, 500);
        return;
      case "sendMessage":
        ok({
          message_id: 8,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 1001, type: "private", first_name: "Owner" },
          text: "hi",
        });
        return;
      case "getFile":
        ok({
          file_id: "F1",
          file_unique_id: "U1",
          file_size: FILE_BYTES.length,
          file_path: "docs/a.txt",
        });
        return;
      default:
        json(404, { ok: false, error_code: 404, description: "Not Found: method not found" });
    }
  }
}

describe("a tenant's switchboard at its api root", () => {
  const api = new FakeBotApi();
  let dir: string;
  const lines: string[] = [];
  const records: string[] = [];
  /** The switchboard's own logger, as main.ts makes it: the key is one of its secrets. */
  const logger = new Logger({
    level: "debug",
    secrets: [KEY],
    sinks: [(record) => records.push(JSON.stringify(record))],
  });
  const log = (line: string) => {
    lines.push(line);
    logger.info("telegram", line);
  };

  beforeAll(async () => {
    await api.start();
    dir = await mkdtemp(path.join(tmpdir(), "tenant-"));
  });

  afterAll(async () => {
    await api.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const tenant = () => new Telegram(new Secret(KEY), log, { apiRoot: api.root });

  it("identifies itself, sends and downloads through the root, with the key", async () => {
    const telegram = tenant();
    expect(await telegram.identify()).toEqual({
      id: 4242,
      username: "tenant_bot",
      firstName: "Tenant",
    });
    expect(await telegram.send(1001, "hi")).toEqual([8]);
    const destination = path.join(dir, "a.txt");
    expect(await telegram.downloadFile("F1", destination)).toBe(FILE_BYTES.length);
    expect(await readFile(destination, "utf8")).toBe(FILE_BYTES);
    expect(api.paths()).toEqual([
      `/router/bot${KEY}/getMe`,
      `/router/bot${KEY}/sendMessage`,
      `/router/bot${KEY}/getFile`,
      `/router/file/bot${KEY}/docs/a.txt`,
    ]);
  });

  it("takes its updates by the long poll from the root", async () => {
    const telegram = tenant();
    const got: TgMessage[] = [];
    const ended: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no update within 10 s")), 10_000);
      telegram.startPolling(
        async (message) => {
          got.push(message);
          clearTimeout(timer);
          resolve();
        },
        (end) => ended.push(end.kind),
      );
    });
    await telegram.stopPolling();
    expect(got.map((message) => message.text)).toEqual(["hello tenant"]);
    const polled = api.paths().filter((p) => p.includes("/getUpdates"));
    expect(polled.length).toBeGreaterThan(0);
    expect(polled.every((p) => p === `/router/bot${KEY}/getUpdates`)).toBe(true);
    // grammY clears a webhook left set before it polls: at the root too.
    expect(api.paths()).toContain(`/router/bot${KEY}/deleteWebhook`);
  });

  it("subscribes to its webhook at the root", async () => {
    const telegram = tenant();
    telegram.setUpdatesSource({
      kind: "webhook",
      url: "https://tenant.example.test/webhooks/telegram",
      secret: new Secret("s".repeat(32)),
    });
    const before = api.requests.length;
    telegram.startPolling(
      async () => {},
      () => {},
    );
    const deadline = Date.now() + 10_000;
    while (!api.paths().slice(before).includes(`/router/bot${KEY}/setWebhook`)) {
      if (Date.now() > deadline) {
        throw new Error("no setWebhook within 10 s");
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await telegram.stopPolling();
    expect(api.paths().slice(before)).toContain(`/router/bot${KEY}/setWebhook`);
  });

  it("puts the test server's prefix after the key", async () => {
    const before = api.requests.length;
    await new Telegram(new Secret(KEY), log, {
      apiRoot: api.root,
      environment: "test",
    }).identify();
    expect(api.paths().slice(before)).toEqual([`/router/bot${KEY}/test/getMe`]);
  });

  it("names no key in a refusal, and never logs it", async () => {
    const wrong = `t_other_${"z".repeat(43)}`;
    const error = await new Telegram(new Secret(wrong), log, { apiRoot: api.root })
      .identify()
      .catch((caught: unknown) => caught as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/401/);
    expect((error as Error).message).not.toContain(wrong);
    logger.error("telegram", `request to ${api.root}/bot${KEY}/getMe failed: ${KEY}`);
    for (const text of [...lines, ...records]) {
      expect(text).not.toContain(KEY);
    }
    expect(records.at(-1)).toContain("[token]");
  });
});
