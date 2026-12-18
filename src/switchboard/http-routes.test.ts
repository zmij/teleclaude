import { connect } from "node:net";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Logger } from "../shared/telemetry/logger.js";
import {
  BodyTooLarge,
  HttpRoutes,
  limitBody,
  routeProblem,
  type StreamRouteDefinition,
} from "./http-routes.js";
import { WebhookServer } from "./webhook-server.js";

async function drain(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

describe("routeProblem", () => {
  it("keeps /_tc/ and /health for the core", () => {
    expect(routeProblem("/_tc/drop", "core")).toBeUndefined();
    expect(routeProblem("/_tc/drop", { extension: "x" })).toMatch(/teleclaude's own/);
    expect(routeProblem("/_tc", { extension: "x" })).toMatch(/teleclaude's own/);
    expect(routeProblem("/health", { extension: "x" })).toMatch(/teleclaude's own/);
    expect(routeProblem("/webhooks/x", { extension: "x" })).toBeUndefined();
    expect(routeProblem("relative", "core")).toMatch(/starts with \//);
    expect(routeProblem("/a/../b", "core")).toMatch(/\.\./);
    expect(routeProblem("/a b", "core")).toMatch(/segments/);
  });
});

describe("HttpRoutes", () => {
  const stream = (path: string): StreamRouteDefinition => ({
    body: "stream",
    path,
    under: true,
    methods: ["POST"],
    maxBodyBytes: 10,
    handle: async () => ({ status: 200 }),
  });

  it("matches exact paths and one segment under a route that takes them", () => {
    const routes = new HttpRoutes();
    routes.register("core", stream("/_tc/drop"));
    expect(routes.match("/_tc/drop")?.path).toBe("/_tc/drop");
    expect(routes.match("/_tc/drop/abc_DEF-1")?.path).toBe("/_tc/drop");
    expect(routes.match("/_tc/drop/a/b")).toBeUndefined();
    expect(routes.match("/_tc/drop/a.b")).toBeUndefined();
    expect(routes.match("/_tc/other")).toBeUndefined();
  });

  it("refuses reserved paths, taken paths, and streams from others", () => {
    const routes = new HttpRoutes();
    routes.register("core", stream("/_tc/drop"));
    expect(() => routes.register("core", stream("/_tc/drop"))).toThrow(/registered already/);
    expect(() =>
      routes.register(
        { extension: "x" },
        { path: "/_tc/mine", handle: async () => ({ status: 200 }) },
      ),
    ).toThrow(/teleclaude's own/);
    expect(() => routes.register({ extension: "x" }, stream("/hooks/x"))).toThrow(
      /only teleclaude itself/,
    );
    routes.register(
      { extension: "x" },
      { path: "/hooks/x", handle: async () => ({ status: 200 }) },
    );
    expect(routes.match("/hooks/x")?.path).toBe("/hooks/x");
  });
});

describe("limitBody", () => {
  it("passes a body within its cap", async () => {
    const body = await drain(limitBody(Readable.from([Buffer.from("hello")]), 10, 5));
    expect(body.toString()).toBe("hello");
  });

  it("fails past the cap while streaming", async () => {
    const source = Readable.from([Buffer.alloc(6), Buffer.alloc(6)]);
    await expect(drain(limitBody(source, 10))).rejects.toBeInstanceOf(BodyTooLarge);
  });

  it("fails past the declared length, and short of it", async () => {
    await expect(drain(limitBody(Readable.from([Buffer.alloc(8)]), 100, 4))).rejects.toBeInstanceOf(
      BodyTooLarge,
    );
    await expect(drain(limitBody(Readable.from([Buffer.alloc(2)]), 100, 4))).rejects.toThrow(
      /ended before/,
    );
  });
});

describe("the listener's streamed routes", () => {
  const servers: WebhookServer[] = [];
  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await server.close();
    }
  });

  async function start(extra: Partial<StreamRouteDefinition> = {}): Promise<{
    base: string;
    port: number;
    got: { size?: number; error?: string }[];
  }> {
    const got: { size?: number; error?: string }[] = [];
    const routes = new HttpRoutes();
    routes.register("core", {
      body: "stream",
      path: "/_tc/up",
      under: true,
      methods: ["POST"],
      maxBodyBytes: 1000,
      requireLength: true,
      handle: async (request) => {
        try {
          const body = await drain(request.body(100));
          got.push({ size: body.length });
          return { status: 200, body: `got ${body.length}` };
        } catch (error) {
          got.push({ error: (error as Error).name });
          return { status: 413, body: "too large" };
        }
      },
      ...extra,
    });
    const server = new WebhookServer({
      config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
      events: new Logger({ level: "info", sinks: [] }),
      routes,
      endpoint: (path) =>
        path === "/app/hook" ? { path, handle: async () => ({ status: 202 }) } : undefined,
      appHolds: (path) => path.startsWith("/app/"),
      apps: async (_req, res, path) => {
        if (!path.startsWith("/app/")) {
          return false;
        }
        res.writeHead(200);
        res.end("app");
        return true;
      },
    });
    servers.push(server);
    await server.start();
    return { base: `http://127.0.0.1:${server.port}/tlc`, port: server.port as number, got };
  }

  it("streams a body to its handler under the handler's own cap", async () => {
    const { base, got } = await start();
    const ok = await fetch(`${base}/_tc/up/x`, { method: "POST", body: "a".repeat(50) });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("got 50");
    const over = await fetch(`${base}/_tc/up/x`, { method: "POST", body: "a".repeat(500) });
    expect(over.status).toBe(413);
    expect(got.at(-1)).toEqual({ error: "BodyTooLarge" });
  });

  it("refuses a declared length over the route's most, and a body without a length", async () => {
    const { base, got } = await start();
    const over = await fetch(`${base}/_tc/up/x`, { method: "POST", body: "a".repeat(2000) });
    expect(over.status).toBe(413);
    const chunked = await fetch(`${base}/_tc/up/x`, {
      method: "POST",
      body: Readable.toWeb(Readable.from([Buffer.from("abc")])) as ReadableStream,
      duplex: "half",
    } as RequestInit);
    expect(chunked.status).toBe(411);
    expect((await fetch(`${base}/_tc/up/x`)).status).toBe(405);
    expect(got).toEqual([]);
  });

  it("drops a body that stalls", async () => {
    const { port, got } = await start({ idleMs: 100 });
    const closed = await new Promise<string>((resolve) => {
      const socket = connect(port, "127.0.0.1", () => {
        socket.write("POST /tlc/_tc/up/x HTTP/1.1\r\nHost: x\r\nContent-Length: 50\r\n\r\nabc");
      });
      let text = "";
      socket.on("data", (chunk) => {
        text += chunk.toString();
      });
      socket.on("close", () => resolve(text));
    });
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(got[0]?.error).toBeDefined();
    expect(closed).not.toMatch(/got/);
  });

  it("serves no extension endpoint where an app's mount is", async () => {
    const { base } = await start();
    const answer = await fetch(`${base}/app/hook`, { method: "POST", body: "x" });
    expect(await answer.text()).toBe("app");
  });
});
