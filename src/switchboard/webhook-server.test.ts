import { connect } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../shared/config.js";
import { Logger } from "../shared/telemetry/logger.js";
import { bodyProgress, WebhookServer } from "./webhook-server.js";

const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SECRET = "a-webhook-secret-for-tests";

describe("WebhookServer", () => {
  let servers: WebhookServer[];

  beforeEach(() => {
    servers = [];
  });

  afterEach(async () => {
    for (const server of servers) {
      await server.close();
    }
  });

  async function start(port = 0): Promise<WebhookServer> {
    const server = new WebhookServer({
      config: { host: "127.0.0.1", port, basePath: "/tlc" },
      events: new Logger({ level: "info", sinks: [] }),
      endpoint: (path) =>
        path === "/hook"
          ? {
              path,
              maxBodyBytes: 10,
              handle: async (request) => ({
                status: 202,
                body: `got ${request.body.toString("utf8")}`,
                after: async () => {
                  after.push(request.path);
                },
              }),
            }
          : undefined,
    });
    servers.push(server);
    await server.start();
    return server;
  }
  const after: string[] = [];

  it("answers its health check, an extension's endpoint, and 404 elsewhere", async () => {
    const server = await start();
    const base = `http://127.0.0.1:${server.port}/tlc`;
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(`${base}/other`)).status).toBe(404);
    expect((await fetch(`${base}/hook`)).status).toBe(405);
    const answer = await fetch(`${base}/hook`, { method: "POST", body: "hi" });
    expect(answer.status).toBe(202);
    expect(await answer.text()).toBe("got hi");
    expect((await fetch(`${base}/hook`, { method: "POST", body: "x".repeat(11) })).status).toBe(
      413,
    );
    expect(after).toContain("/hook");
    expect(server.describe()).toMatch(/^webhooks: listening on 127\.0\.0\.1:\d+\/tlc$/);
  });

  it("reports a listener that could not start", async () => {
    const first = await start();
    const second = new WebhookServer({
      config: { host: "127.0.0.1", port: first.port as number, basePath: "" },
      events: new Logger({ level: "info", sinks: [] }),
    });
    servers.push(second);
    await second.start();
    expect(second.describe()).toMatch(/^webhooks: not listening on 127\.0\.0\.1:\d+ \(/);
  });

  describe("slow bodies", () => {
    // The deadline and the stall timeout, shortened: a body trickling in for longer than the
    // deadline, a byte every 100 ms, never stalls.
    const DEADLINE_MS = 200;
    const IDLE_MS = 1000;

    async function slow(): Promise<WebhookServer> {
      const server = new WebhookServer({
        config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
        events: new Logger({ level: "info", sinks: [] }),
        requestTimeoutMs: DEADLINE_MS,
        idleMs: IDLE_MS,
        endpoint: (path) =>
          path === "/hook"
            ? { path, handle: async () => ({ status: 202, body: "got" }) }
            : undefined,
        // As apps-http.ts reads a Mini App's body.
        apps: async (req, res) => {
          let size = 0;
          for await (const chunk of req) {
            bodyProgress(req);
            size += (chunk as Buffer).length;
          }
          res.end(`got ${size}`);
          return true;
        },
      });
      servers.push(server);
      await server.start();
      return server;
    }

    /** Sends a 10-byte body to `path`, `bytes` of it a byte at a time; the answer, if any. */
    function trickle(
      port: number,
      path: string,
      bytes: number,
    ): Promise<{ text: string; ms: number }> {
      const started = Date.now();
      return new Promise((resolve) => {
        const socket = connect(port, "127.0.0.1", () => {
          socket.write(`POST /tlc${path} HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n`);
          let sent = 0;
          const timer = setInterval(() => {
            if (sent === bytes || socket.destroyed) {
              clearInterval(timer);
              return;
            }
            sent += 1;
            socket.write("a");
          }, 100);
          socket.on("close", () => clearInterval(timer));
        });
        socket.on("error", () => {});
        let text = "";
        socket.on("data", (chunk) => {
          text += chunk.toString();
          if (/got/.test(text)) {
            socket.destroy();
          }
        });
        socket.on("close", () => resolve({ text, ms: Date.now() - started }));
      });
    }

    it("reads a Mini App's body whole while it keeps coming, past the deadline", async () => {
      const server = await slow();
      const { text, ms } = await trickle(server.port as number, "/app/route", 10);
      expect(text).toMatch(/got 10/);
      expect(ms).toBeGreaterThan(DEADLINE_MS);
    });

    it("drops a Mini App's body that stalls, after the stall timeout", async () => {
      const server = await slow();
      const { text, ms } = await trickle(server.port as number, "/app/route", 3);
      expect(text).not.toMatch(/got/);
      expect(ms).toBeGreaterThanOrEqual(IDLE_MS);
    });

    it("holds an extension's endpoint to the deadline, as before", async () => {
      const server = await slow();
      const { text } = await trickle(server.port as number, "/hook", 10);
      expect(text).not.toMatch(/got/);
    });
  });
});

describe("webhooks config", () => {
  const bot = (webhooks: string, watch = ""): string => `
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
${webhooks}
${watch}`;

  it("parses a listener with a secret, kept as a Secret", () => {
    const config = parseConfig(
      bot(`    webhooks:
      listen: 127.0.0.1:8470
      base-path: /tlc
      github: { secret: "${SECRET}" }`),
    );
    const webhooks = config.bots.get("alpha_bot")?.webhooks;
    expect(webhooks).toMatchObject({ host: "127.0.0.1", port: 8470, basePath: "/tlc" });
    expect(webhooks?.github?.secret?.reveal()).toBe(SECRET);
    expect(String(webhooks?.github?.secret)).toBe("[redacted]");
  });

  it("takes a secret-file instead, never both, and never in a settings file", () => {
    const config = parseConfig(
      bot(
        '    webhooks: { github: { secret-file: "~/.config/teleclaude/secrets/github-webhook" } }',
      ),
    );
    expect(config.bots.get("alpha_bot")?.webhooks?.github?.secretFile).toMatch(
      /\/\.config\/teleclaude\/secrets\/github-webhook$/,
    );
    expect(() =>
      parseConfig(bot(`    webhooks: { github: { secret: "${SECRET}", secret-file: /tmp/x } }`)),
    ).toThrow(/one of them/);
    expect(() =>
      parseConfig(
        `
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    settings: /settings/alpha.yaml
`,
        "/config.yaml",
        undefined,
        { readFile: () => "webhooks: { github: { secret-file: /tmp/x } }" },
      ),
    ).toThrow(/webhooks may not be in a settings file/);
  });

  it("refuses a public address without public: true, and a short secret", () => {
    expect(() => parseConfig(bot("    webhooks: { listen: 0.0.0.0:8470 }"))).toThrow(ConfigError);
    expect(() =>
      parseConfig(bot("    webhooks: { listen: 0.0.0.0:8470, public: true }")),
    ).not.toThrow();
    expect(() => parseConfig(bot('    webhooks: { github: { secret: "short" } }'))).toThrow(
      /at least 16 characters/,
    );
    expect(() => parseConfig(bot("    webhooks: { base-path: tlc/ }"))).toThrow(/base-path/);
  });

  it("needs a secret for a webhook repository, and keeps it out of the budget", () => {
    const watch = `    watch:
      github:
        interval: 1m
        repos:
          zmij/teleclaude: { source: webhook }`;
    expect(() => parseConfig(bot("", watch))).toThrow(/source webhook needs webhooks.github/);
    // 1 repo a minute would be 60 polls an hour, over the budget of 50: a webhook repo makes none.
    const config = parseConfig(bot(`    webhooks: { github: { secret: "${SECRET}" } }`, watch));
    expect(config.bots.get("alpha_bot")?.watch?.github?.repos[0]?.source).toBe("webhook");
  });

  it("refuses two bots listening on the same port", () => {
    expect(() =>
      parseConfig(`
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    webhooks: { listen: 127.0.0.1:8470 }
  beta_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    webhooks: { listen: 127.0.0.1:8470 }
`),
    ).toThrow(/one bot hosts the listener/);
  });
});
