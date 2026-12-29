import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppsConfig, DAY_MS } from "../shared/apps.js";
import { Secret } from "../shared/config.js";
import { Logger } from "../shared/telemetry/logger.js";
import { type MetricPoint, MetricsRegistry } from "../shared/telemetry/metrics.js";
import type { Attributes, Level, LogRecord } from "../shared/telemetry/otlp.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { AppsAccess, CLIENT_CLOSED, recordedPath } from "./apps-access.js";
import { AppsHttp } from "./apps-http.js";
import { AppsService, type LinkDelivery } from "./apps-service.js";
import { checkInitData, webAppKey } from "./init-data.js";
import { MessageStore } from "./store.js";
import { WebhookServer } from "./webhook-server.js";

const OWNER = 41;
const FRIEND = 42;
const STRANGER = 43;
const PUBLIC_URL = "https://apps.example.test/tlc";
const ORIGIN = "https://apps.example.test";
const KEY = webAppKey(new Secret("123456:TEST-not-a-real-token"));

interface Harness {
  root: string;
  store: MessageStore;
  service: AppsService;
  server: WebhookServer;
  base: string;
  links: LinkDelivery[];
  records: LogRecord[];
  spans: SpanRecord[];
  registry: MetricsRegistry;
}

let h: Harness;

async function harness(
  config: Partial<AppsConfig> = {},
  options: { includeUserIds?: boolean; root?: string; logLevel?: Level } = {},
): Promise<Harness> {
  const root = options.root ?? (await mkdtemp(path.join(tmpdir(), "apps-access-")));
  const store = MessageStore.open(path.join(root, `bot-${Date.now()}.sqlite`));
  store.grant({ id: FRIEND, name: "Friend" }, "dm");
  const records: LogRecord[] = [];
  const spans: SpanRecord[] = [];
  const registry = new MetricsRegistry();
  const links: LinkDelivery[] = [];
  const service = new AppsService({
    config: {
      publicUrl: PUBLIC_URL,
      maxApps: 5,
      maxAppBytes: 1024 * 1024,
      unusedAfterMs: 7 * DAY_MS,
      permanent: [],
      ...config,
    },
    basePath: "/tlc",
    dir: path.join(root, "apps"),
    store: store.apps,
    ownerId: OWNER,
    accessOf: (userId) => store.accessOf(userId, OWNER),
    standingOf: (userId) => store.standingOf(userId, OWNER),
    sendLink: async (link) => {
      links.push(link);
      return "in their private chat";
    },
    postShared: async () => {},
    botUsername: () => "test_bot",
    notifyOwner: async () => {},
    commandTaken: () => undefined,
    onCommandsChange: () => {},
    events: new Logger({
      level: options.logLevel ?? "info",
      sinks: [(record) => records.push(record)],
    }),
    home: path.join(root, "home"),
    checkInitData: (data, now) => checkInitData(data, KEY, now),
    tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }),
    metrics: registry,
    ...(options.includeUserIds !== undefined && { includeUserIds: options.includeUserIds }),
  });
  await service.start();
  const http = new AppsHttp(service);
  const server = new WebhookServer({
    config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
    events: new Logger({ level: "info", sinks: [] }),
    apps: (req, res, sub) => http.handle(req, res, sub),
  });
  await server.start();
  return {
    root,
    store,
    service,
    server,
    base: `http://127.0.0.1:${server.port}`,
    links,
    records,
    spans,
    registry,
  };
}

async function teardown(keepRoot = false): Promise<void> {
  h.service.stop();
  await h.server.close();
  h.store.close();
  if (!keepRoot) {
    await rm(h.root, { recursive: true, force: true });
  }
}

beforeEach(async () => {
  h = await harness();
});

afterEach(() => teardown());

async function folder(name: string, files: Record<string, string>): Promise<string> {
  const dir = path.join(h.root, "src", name);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content);
  }
  return dir;
}

/** A temporary app, as a session publishes it: `demo`, for people with DM access, for 2 days. */
async function publishDemo(extra: Record<string, unknown> = {}): Promise<void> {
  const dir = await folder("demo", {
    "index.html": "<h1>demo</h1>",
    "app.js": "console.log(1)",
    "diff.json": '{"lines":3}',
    "app.json": JSON.stringify({
      routes: { diff: { method: "GET", handler: { type: "static-json", file: "diff.json" } } },
    }),
  });
  await h.service.run(
    {
      kind: "publish",
      dir,
      access: { users: [], dm: true, group: false, chats: [] },
      expires: "2d",
      ...extra,
    },
    "session test",
  );
}

/** Opens an entry link: the session cookie and the link's URL. */
async function enter(userId = OWNER): Promise<{ cookie: string; url: string }> {
  await h.service.run({ kind: "link", app: "demo", userId }, "session test");
  const url = (h.links.at(-1) as LinkDelivery).url.replace(ORIGIN, h.base);
  const response = await answered(url, { redirect: "manual" });
  expect(response.status).toBe(200);
  const cookie = (response.headers.get("set-cookie") as string).split(";")[0] as string;
  return { cookie, url };
}

function initData(userId: number): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: "AAH",
    user: JSON.stringify({ id: userId, first_name: "Test" }),
  };
  const check = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join("\n");
  const hash = createHmac("sha256", KEY).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

/**
 * fetch, once the server recorded every request: a request is recorded when its response
 * finishes, which may come just after the client has it.
 */
async function answered(input: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  await settle();
  return response;
}

async function settle(): Promise<void> {
  await expect.poll(() => h.service.access.open).toBe(0);
}

/** The access log's records. */
function requests(): Attributes[] {
  return h.records.filter((record) => record.event === "apps.request").map((r) => r.attributes);
}

/** The access log's records since `from` (an index into requests()). */
function since(from: number): Attributes[] {
  return requests().slice(from);
}

function points(name: string): MetricPoint[] {
  return h.registry.collect().find((metric) => metric.name === name)?.points ?? [];
}

function count(name: string, attributes: Record<string, string>): number {
  return points(name)
    .filter((point) =>
      Object.entries(attributes).every(([key, value]) => point.attributes[key] === value),
    )
    .reduce((sum, point) => sum + (point.value ?? point.histogram?.count ?? 0), 0);
}

describe("the access log", () => {
  it("records a temporary app's file once, without the query, with who asked", async () => {
    await publishDemo();
    const { cookie, url } = await enter();
    const ticket = url.slice(url.lastIndexOf("/") + 1);
    const from = requests().length;
    const response = await answered(`${h.base}/tlc/apps/demo/app.js?token=hush&x=1`, {
      headers: { cookie },
    });
    expect(response.status).toBe(200);
    expect(since(from)).toEqual([
      {
        method: "GET",
        path: "/tlc/apps/demo/app.js",
        status: 200,
        kind: "file",
        app: "demo",
        app_kind: "temporary",
        isolation: "path",
        public: false,
        user_id: OWNER,
        access: "owner",
        ms: expect.any(Number),
        ttfb_ms: expect.any(Number),
        // console.log(1)
        bytes: 14,
      },
    ]);
    // The entry link's request: its ticket replaced, its sign-in counted.
    expect(requests()).toContainEqual(
      expect.objectContaining({
        path: "/tlc/_tc/enter/{ticket}",
        kind: "auth",
        app: "demo",
        status: 200,
      }),
    );
    const everything = JSON.stringify([h.records, h.spans]);
    expect(everything).not.toContain(ticket);
    expect(everything).not.toContain("hush");
    expect(everything).not.toContain(cookie.split("=")[1]);
    expect(
      count("teleclaude.apps.sign_ins", { app: "demo", method: "entry-link", outcome: "ok" }),
    ).toBe(1);
    expect(
      count("teleclaude.apps.requests", {
        app: "demo",
        app_kind: "temporary",
        kind: "file",
        status_class: "2xx",
      }),
    ).toBe(1);
    expect(count("teleclaude.apps.request.duration", { app: "demo", kind: "file" })).toBe(1);
    // A span of its own, named by its route.
    expect(h.spans.filter((span) => span.kind === "server").at(-1)).toMatchObject({
      name: "GET /tlc/apps/demo/{file}",
      attributes: {
        "http.request.method": "GET",
        "http.route": "/tlc/apps/demo/{file}",
        "http.response.status_code": 200,
        "http.response.body.size": 14,
        "teleclaude.app": "demo",
        "teleclaude.app.kind": "temporary",
        "teleclaude.app.request": "file",
        "teleclaude.app.access": "owner",
      },
    });
  });

  it("records a route's request with one span, the route's", async () => {
    await publishDemo();
    const { cookie } = await enter();
    const from = requests().length;
    const spansFrom = h.spans.length;
    const response = await answered(`${h.base}/tlc/apps/demo/_tc/api/diff?page=2`, {
      headers: { cookie },
    });
    expect(await response.json()).toEqual({ lines: 3 });
    expect(since(from)).toEqual([
      expect.objectContaining({
        path: "/tlc/apps/demo/_tc/api/diff",
        kind: "route",
        status: 200,
        app: "demo",
        user_id: OWNER,
        // {"lines":3}
        bytes: 11,
      }),
    ]);
    const added = h.spans.slice(spansFrom);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      kind: "server",
      name: "GET /tlc/apps/demo/_tc/api/diff",
      attributes: {
        "http.route": "/tlc/apps/demo/_tc/api/diff",
        "http.response.status_code": 200,
        "http.response.body.size": 11,
        "teleclaude.app": "demo",
        "teleclaude.app.route": "diff",
        "teleclaude.app.handler": "static-json",
        "teleclaude.app.chat_via": "none",
      },
    });
    expect(count("teleclaude.apps.requests", { kind: "route", status_class: "2xx" })).toBe(1);
  });

  it("records the client library's endpoints as sdk requests", async () => {
    await publishDemo();
    const { cookie } = await enter();
    const from = requests().length;
    await answered(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    await answered(`${h.base}/tlc/_tc/sdk/teleclaude.js`);
    expect(since(from)).toEqual([
      expect.objectContaining({ path: "/tlc/apps/demo/_tc/whoami", kind: "sdk", status: 200 }),
      expect.objectContaining({
        path: "/tlc/_tc/sdk/teleclaude.js",
        kind: "sdk",
        app: "none",
        access: "anonymous",
      }),
    ]);
  });

  it("records a public permanent app's anonymous visit", async () => {
    const site = await folder("site", { "index.html": "board" });
    const root = h.root;
    await teardown(true);
    h = await harness(
      { permanent: [{ id: "board", mount: "/board/", dir: site, access: "public" }] },
      { root },
    );
    const response = await answered(`${h.base}/tlc/board/?utm=1`);
    expect(await response.text()).toBe("board");
    expect(requests()).toEqual([
      expect.objectContaining({
        path: "/tlc/board/",
        status: 200,
        kind: "file",
        app: "board",
        app_kind: "permanent",
        public: true,
        access: "anonymous",
      }),
    ]);
    expect(requests()[0]).not.toHaveProperty("user_id");
    expect(
      count("teleclaude.apps.requests", { app: "board", app_kind: "permanent", kind: "file" }),
    ).toBe(1);
    // Anonymous visitors are no users.
    expect(points("teleclaude.apps.users")).toEqual([]);
  });

  it("records requests for unknown and discarded apps", async () => {
    const unknown = await answered(`${h.base}/tlc/apps/nope/index.html`);
    expect(unknown.status).toBe(404);
    await publishDemo();
    await h.service.run({ kind: "discard", app: "demo" }, "session test");
    const gone = await answered(`${h.base}/tlc/apps/demo/`);
    expect(gone.status).toBe(410);
    expect(requests()).toEqual([
      expect.objectContaining({
        path: "/tlc/apps/nope/index.html",
        status: 404,
        kind: "other",
        app: "none",
        app_kind: "none",
        access: "anonymous",
      }),
      expect.objectContaining({ path: "/tlc/apps/demo/", status: 410, kind: "other", app: "demo" }),
    ]);
    expect(count("teleclaude.apps.requests", { app: "none", status_class: "4xx" })).toBe(1);
    expect(count("teleclaude.apps.requests", { app: "demo", status_class: "4xx" })).toBe(1);
    // A span without a route is named by its method alone.
    expect(h.spans.find((span) => span.kind === "server")).toMatchObject({
      name: "GET",
      attributes: { "http.response.status_code": 404 },
    });
  });

  it("records refused sign-ins and counts them by method and outcome", async () => {
    await publishDemo();
    const launch = await answered(`${h.base}/tlc/apps/demo/_tc/auth`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-teleclaude": "1", origin: ORIGIN },
      body: JSON.stringify({ initData: initData(STRANGER) }),
    });
    expect(launch.status).toBe(403);
    const ticket = "A".repeat(43);
    const used = await answered(`${h.base}/tlc/_tc/enter/${ticket}`);
    expect(used.status).toBe(410);
    const anonymous = await answered(`${h.base}/tlc/apps/demo/`);
    expect(anonymous.status).toBe(401);
    expect(requests()).toEqual([
      expect.objectContaining({ path: "/tlc/apps/demo/_tc/auth", kind: "auth", status: 403 }),
      expect.objectContaining({ path: "/tlc/_tc/enter/{ticket}", kind: "auth", status: 410 }),
      expect.objectContaining({
        path: "/tlc/apps/demo/",
        kind: "file",
        status: 401,
        access: "anonymous",
      }),
    ]);
    expect(JSON.stringify([h.records, h.spans])).not.toContain(ticket);
    expect(
      count("teleclaude.apps.sign_ins", { app: "demo", method: "launch", outcome: "refused" }),
    ).toBe(1);
    expect(
      count("teleclaude.apps.sign_ins", { app: "none", method: "entry-link", outcome: "gone" }),
    ).toBe(1);
  });

  it("records a sandboxed app's files without the session's capability", async () => {
    await publishDemo({ isolation: "sandbox" });
    await h.service.run({ kind: "link", app: "demo", userId: FRIEND }, "session test");
    const url = (h.links.at(-1) as LinkDelivery).url.replace(ORIGIN, h.base);
    const html = await (await answered(url)).text();
    const page = (/location\.replace\("([^"#]+)#tc_token=/.exec(html) as RegExpExecArray)[1];
    const capability = (page as string).split("/_tc/s/")[1]?.split("/")[0] as string;
    const from = requests().length;
    expect((await answered(`${h.base}${page}`)).status).toBe(200);
    expect(since(from)).toEqual([
      expect.objectContaining({
        path: "/tlc/apps/demo/_tc/s/{capability}/",
        kind: "file",
        status: 200,
        isolation: "sandbox",
        user_id: FRIEND,
        access: "dm",
      }),
    ]);
    expect(JSON.stringify([h.records, h.spans])).not.toContain(capability);
  });
});

describe("the users gauge", () => {
  it("counts the distinct people per app since the last snapshot", async () => {
    await publishDemo();
    const owner = await enter(OWNER);
    const friend = await enter(FRIEND);
    for (const cookie of [owner.cookie, owner.cookie, friend.cookie]) {
      await answered(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    }
    expect(points("teleclaude.apps.users")).toEqual([{ attributes: { app: "demo" }, value: 2 }]);
    // Reset by the snapshot: nobody since.
    expect(points("teleclaude.apps.users")).toEqual([]);
    await answered(`${h.base}/tlc/apps/demo/`, { headers: { cookie: friend.cookie } });
    expect(points("teleclaude.apps.users")).toEqual([{ attributes: { app: "demo" }, value: 1 }]);
    // No ids on the metrics without include-user-ids.
    const all = h.registry.collect().flatMap((metric) => metric.points);
    expect(all.some((point) => "user" in point.attributes)).toBe(false);
  });

  it("puts people's ids on the request counter only with include-user-ids", async () => {
    const root = h.root;
    await teardown(true);
    h = await harness({}, { includeUserIds: true, root });
    await publishDemo();
    const { cookie } = await enter(FRIEND);
    await answered(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(count("teleclaude.apps.requests", { user: String(FRIEND), kind: "file" })).toBe(1);
    expect(count("teleclaude.apps.requests", { user: "anonymous", kind: "auth" })).toBe(1);
  });
});

describe("the access log's level", () => {
  it("writes the record at debug with access-log: debug; metrics and spans stay", async () => {
    await teardown();
    h = await harness({ accessLog: "debug" }, { logLevel: "debug" });
    await publishDemo();
    const { cookie } = await enter();
    await answered(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    const records = h.records.filter((record) => record.event === "apps.request");
    expect(records).toHaveLength(2);
    expect(records.every((record) => record.level === "debug")).toBe(true);
    expect(count("teleclaude.apps.requests", { app: "demo", kind: "file" })).toBe(1);
    expect(h.spans.filter((span) => span.kind === "server")).toHaveLength(2);
  });

  it("writes none with access-log: off, and a reload's level applies at once", async () => {
    await teardown();
    h = await harness({ accessLog: "off" }, { logLevel: "debug" });
    await publishDemo();
    const { cookie } = await enter();
    await answered(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(requests()).toEqual([]);
    expect(count("teleclaude.apps.requests", { app: "demo", kind: "file" })).toBe(1);
    expect(count("teleclaude.apps.request.duration", { app: "demo", kind: "file" })).toBe(1);
    expect(h.spans.filter((span) => span.kind === "server")).toHaveLength(2);
    h.service.access.level = "info";
    await answered(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(requests()).toEqual([
      expect.objectContaining({ path: "/tlc/apps/demo/", kind: "file" }),
    ]);
    expect(h.records.find((record) => record.event === "apps.request")?.level).toBe("info");
  });
});

describe("what was sent", () => {
  it("counts no body bytes for HEAD", async () => {
    await publishDemo();
    const { cookie } = await enter();
    const from = requests().length;
    await answered(`${h.base}/tlc/apps/demo/`, { method: "HEAD", headers: { cookie } });
    expect(since(from)).toEqual([expect.objectContaining({ status: 200, bytes: 0 })]);
  });

  it("records an event stream when it closes, over its whole life", async () => {
    await publishDemo();
    const { cookie } = await enter();
    const from = requests().length;
    const spansFrom = h.spans.length;
    // The page closes it.
    const controller = new AbortController();
    const response = await fetch(`${h.base}/tlc/apps/demo/_tc/events`, {
      headers: { cookie },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Open: not recorded yet.
    expect(since(from)).toEqual([]);
    expect(h.service.access.open).toBe(1);
    controller.abort();
    await settle();
    const [closed] = since(from);
    expect(closed).toMatchObject({
      path: "/tlc/apps/demo/_tc/events",
      kind: "sdk",
      status: 200,
      aborted: true,
      ttfb_ms: expect.any(Number),
    });
    expect(closed?.ms as number).toBeGreaterThanOrEqual(190);
    expect(closed?.bytes as number).toBeGreaterThan(0);
    expect(h.spans.slice(spansFrom)).toEqual([
      expect.objectContaining({
        name: "GET /tlc/apps/demo/_tc/events",
        attributes: expect.objectContaining({
          "teleclaude.app.aborted": true,
          "http.response.status_code": 200,
        }),
      }),
    ]);
    const span = h.spans.at(-1) as SpanRecord;
    expect(span.end - span.start).toBeGreaterThanOrEqual(190);

    // The server closes it (the app is discarded): not aborted.
    const second = await fetch(`${h.base}/tlc/apps/demo/_tc/events`, { headers: { cookie } });
    const body = (second.body as ReadableStream<Uint8Array>).getReader();
    await body.read();
    await h.service.run({ kind: "discard", app: "demo" }, "session test");
    while (!(await body.read()).done) {
      // Drained to its end.
    }
    await settle();
    const [ended] = since(from + 1);
    expect(ended).toMatchObject({ path: "/tlc/apps/demo/_tc/events", status: 200 });
    expect(ended).not.toHaveProperty("aborted");
  });
});

describe("AppsAccess on a bare server", () => {
  async function serve(
    handler: (req: IncomingMessage, res: ServerResponse, access: AppsAccess) => void,
  ): Promise<{
    url: string;
    access: AppsAccess;
    records: LogRecord[];
    spans: SpanRecord[];
    tracer: Tracer;
    close: () => Promise<void>;
  }> {
    const records: LogRecord[] = [];
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const access = new AppsAccess({
      events: new Logger({ level: "info", sinks: [(record) => records.push(record)] }),
      tracer,
    });
    const server = createServer((req, res) => handler(req, res, access));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${port}/x`,
      access,
      records,
      spans,
      tracer,
      close: async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      },
    };
  }

  it("records a request whose client went away before any answer as aborted, 499", async () => {
    let arrived: () => void = () => {};
    const came = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    const s = await serve((req, res, access) => {
      access.watch(access.begin(req.method ?? "GET", "/x"), res);
      arrived();
      // Never answers.
    });
    const controller = new AbortController();
    const asked = fetch(s.url, { signal: controller.signal }).catch(() => undefined);
    await came;
    controller.abort();
    await asked;
    await expect.poll(() => s.access.open).toBe(0);
    expect(s.records.map((record) => record.attributes)).toEqual([
      expect.objectContaining({ status: CLIENT_CLOSED, aborted: true, bytes: 0 }),
    ]);
    expect(s.records[0]?.attributes).not.toHaveProperty("ttfb_ms");
    expect(s.spans[0]?.attributes).toMatchObject({
      "http.response.status_code": CLIENT_CLOSED,
      "teleclaude.app.aborted": true,
    });
    await s.close();
  });

  it("counts the bytes of strings and buffers, and makes the handling's spans its children", async () => {
    const s = await serve((req, res, access) => {
      const note = access.begin(req.method ?? "GET", "/x");
      access.watch(note, res);
      void access.run(note, async () => {
        await s.tracer.withSpan("store read", {}, async () => {});
        res.statusCode = 201;
        res.write("é");
        res.end(Buffer.from([1, 2, 3]));
      });
    });
    const response = await fetch(s.url);
    expect(response.status).toBe(201);
    await response.arrayBuffer();
    await expect.poll(() => s.access.open).toBe(0);
    expect(s.records[0]?.attributes).toMatchObject({ status: 201, bytes: 5 });
    const root = s.spans.find((span) => span.kind === "server") as SpanRecord;
    const child = s.spans.find((span) => span.name === "store read") as SpanRecord;
    expect(root.parentSpanId).toBeUndefined();
    expect(root.attributes["http.response.body.size"]).toBe(5);
    expect(child).toMatchObject({ traceId: root.traceId, parentSpanId: root.spanId });
    await s.close();
  });

  it("starts a new trace, whatever span is current where the request comes in", () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const access = new AppsAccess({ events: new Logger({ level: "info", sinks: [] }), tracer });
    const outer = tracer.start("listener");
    const note = tracer.run(outer, () => access.begin("GET", "/x"));
    access.end(note, { status: 200 });
    expect(spans[0]?.traceId).not.toBe(outer.traceId);
    expect(spans[0]?.parentSpanId).toBeUndefined();
  });
});

describe("recordedPath", () => {
  it("replaces tickets and capabilities, and cuts long paths", () => {
    expect(recordedPath("/tlc/_tc/enter/abc")).toBe("/tlc/_tc/enter/{ticket}");
    expect(recordedPath("/tlc/apps/x/_tc/s/cap.sig/index.html")).toBe(
      "/tlc/apps/x/_tc/s/{capability}/index.html",
    );
    expect(recordedPath(`/${"a".repeat(400)}`)).toHaveLength(257);
  });
});
