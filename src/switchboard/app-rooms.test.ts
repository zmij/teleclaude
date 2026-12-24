import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DAY_MS, DEFAULT_RELAY_LIMITS, DIRECT_LINK_MAIN } from "../shared/apps.js";
import { Logger } from "../shared/telemetry/logger.js";
import { SDK_JS } from "./app-sdk.js";
import { AppsHttp } from "./apps-http.js";
import { AppsService, type LinkDelivery } from "./apps-service.js";
import { CodeCommands } from "./code-commands.js";
import { MessageStore } from "./store.js";
import { WebhookServer } from "./webhook-server.js";

/**
 * App rooms end to end (docs/design/app-rooms.md): the app's server code on
 * the real command SDK (bundled here, as the build does) keeps rooms in its
 * own database and admits people through the relay; pages join over a real
 * listener with Node.js's own WebSocket client, one of them through the page
 * library.
 */

const OWNER = 41;
const FRIEND = 42;
const STRANGER = 43;
const PUBLIC_URL = "https://apps.example.test/tlc";
const ORIGIN = "https://apps.example.test";

/** The real fetch: one test puts the page library's in its place. */
const httpFetch = globalThis.fetch;

let sdkDir: string;
let sdkPath: string;

beforeAll(async () => {
  sdkDir = await mkdtemp(path.join(tmpdir(), "rooms-sdk-"));
  sdkPath = path.join(sdkDir, "command-sdk.mjs");
  await build({
    entryPoints: ["src/command-sdk/main.ts"],
    outfile: sdkPath,
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    logLevel: "silent",
  });
});

afterAll(async () => {
  await rm(sdkDir, { recursive: true, force: true });
});

interface Harness {
  root: string;
  store: MessageStore;
  service: AppsService;
  server: WebhookServer;
  base: string;
  links: LinkDelivery[];
}

let h: Harness;
const sockets: WebSocket[] = [];

beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "app-rooms-"));
  const store = MessageStore.open(path.join(root, "bot.sqlite"));
  store.grant({ id: FRIEND, name: "Friend" }, "dm");
  store.grant({ id: STRANGER, name: "Stranger" }, "dm");
  const quiet = new Logger({ level: "info", sinks: [] });
  const code = new CodeCommands({
    ownerId: OWNER,
    stateRoot: path.join(root, "commands"),
    events: quiet,
    sdkPath,
    host: {
      send: async () => ({ messages: [1] }),
      edit: async () => "edited",
      react: async () => {},
      media: async () => ({ messages: [2] }),
      delete: async () => "deleted",
      history: async () => [],
      notifySession: () => false,
      sendAnswer: async () => {},
    },
  });
  const links: LinkDelivery[] = [];
  const service = new AppsService({
    config: {
      publicUrl: PUBLIC_URL,
      maxApps: 5,
      maxAppBytes: 1024 * 1024,
      unusedAfterMs: 7 * DAY_MS,
      permanent: [],
      directLink: DIRECT_LINK_MAIN,
      relay: { ...DEFAULT_RELAY_LIMITS },
    },
    botUsername: () => "game_bot",
    postShared: async () => {},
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
    notifyOwner: async () => {},
    commandTaken: () => undefined,
    onCommandsChange: () => {},
    events: quiet,
    home: path.join(root, "home"),
    code,
  });
  await service.start();
  const http = new AppsHttp(service);
  const server = new WebhookServer({
    config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
    events: quiet,
    apps: (req, res, sub) => http.handle(req, res, sub),
    upgrade: (req, socket, head, sub) => http.upgrade(req, socket, head, sub),
  });
  await server.start();
  h = { root, store, service, server, base: `http://127.0.0.1:${server.port}`, links };
});

afterEach(async () => {
  for (const ws of sockets.splice(0)) {
    ws.close();
  }
  h.service.stop();
  await h.server.close();
  h.store.close();
  await rm(h.root, { recursive: true, force: true });
});

/** The app's server code: rooms on the SDK, and the ready-made rooms route. */
const SERVER = `
const { run } = await import(process.env.TELECLAUDE_SDK);
await run({
  appRequest: async (tc) => {
    const body = tc.invocation.app.body ?? {};
    switch (body.op) {
      case "create":
        return tc.rooms.create(body.room, { members: body.members, meta: { mode: "blitz" } });
      case "kick":
        return tc.rooms.remove(body.room, [body.user]);
      case "close":
        return { closed: await tc.rooms.close(body.room) };
      case "list":
        return { rooms: await tc.rooms.list() };
      case "say":
        return { delivered: await tc.rooms.send(body.room, body.data) };
      case "forge":
        // A ticket for someone else is refused: the run's own person only.
        return tc.app.relay.admit({ group: body.room, user: body.user });
      default:
        return tc.rooms.serve();
    }
  },
});
`;

async function publishGame(manifest: Record<string, unknown> = {}) {
  const dir = path.join(h.root, "src", "game");
  const files = {
    "index.html": "<h1>duel</h1>",
    "app.json": JSON.stringify({
      title: "Duel",
      access: { users: [FRIEND, STRANGER] },
      routes: { rooms: { handler: { type: "code", run: "server/main.mjs" } } },
      ...manifest,
    }),
    "server/main.mjs": SERVER,
  };
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content);
  }
  return h.service.run({ kind: "publish", dir, id: "game" }, "session test", { operator: true });
}

async function enter(userId: number): Promise<string> {
  await h.service.run({ kind: "link", app: "game", userId }, "session test");
  const link = h.links.at(-1) as LinkDelivery;
  const response = await fetch(link.url.replace(ORIGIN, h.base), { redirect: "manual" });
  expect(response.status).toBe(200);
  return (response.headers.get("set-cookie") as string).split(";")[0] as string;
}

async function rooms(cookie: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const response = await httpFetch(`${h.base}/tlc/apps/game/_tc/api/rooms`, {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "x-teleclaude": "1", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

interface Page {
  ws: WebSocket;
  next(t: string): Promise<Record<string, unknown>>;
  closed: Promise<number>;
}

async function socket(origin = ORIGIN): Promise<Page> {
  const ws = new WebSocket(`${h.base.replace("http", "ws")}/tlc/apps/game/_tc/relay`, {
    headers: { origin },
  } as unknown as string[]);
  sockets.push(ws);
  const got: Record<string, unknown>[] = [];
  const waiting: [string, (m: Record<string, unknown>) => void][] = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as Record<string, unknown>;
    const at = waiting.findIndex(([t]) => t === message.t);
    if (at >= 0) {
      waiting.splice(at, 1)[0]?.[1](message);
    } else {
      got.push(message);
    }
  };
  const closed = new Promise<number>((resolve) => {
    ws.onclose = (event) => resolve(event.code);
  });
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("refused"));
  });
  return {
    ws,
    closed,
    next: (t) => {
      const at = got.findIndex((m) => m.t === t);
      if (at >= 0) {
        return Promise.resolve(got.splice(at, 1)[0] as Record<string, unknown>);
      }
      return new Promise((resolve) => waiting.push([t, resolve]));
    },
  };
}

describe("app rooms end to end", () => {
  it("keeps rooms in the app's database, admits members only, relays between their pages", async () => {
    await publishGame();
    const owner = await enter(OWNER);
    const friend = await enter(FRIEND);
    const stranger = await enter(STRANGER);
    const created = await rooms(owner, { op: "create", room: "duel-1", members: [OWNER, FRIEND] });
    expect(created).toMatchObject({
      status: 200,
      body: { name: "duel-1", members: [OWNER, FRIEND], meta: { mode: "blitz" } },
    });
    // A third person who opens the duel gets no ticket.
    expect(await rooms(stranger, { op: "join", room: "duel-1" })).toEqual({
      status: 403,
      body: { error: { code: "not_member", message: "you are not in duel-1" } },
    });
    expect(await rooms(stranger, { op: "join", room: "nope" })).toMatchObject({
      status: 404,
      body: { error: { code: "no_room" } },
    });
    expect(await rooms(friend, { op: "forge", room: "duel-1", user: OWNER })).toMatchObject({
      status: 500,
    });

    const ownerTicket = (await rooms(owner, { op: "join", room: "duel-1" })).body as {
      ticket: string;
      members: number[];
    };
    expect(ownerTicket.members).toEqual([OWNER, FRIEND]);
    const friendTicket = (await rooms(friend, { op: "join", room: "duel-1" })).body as {
      ticket: string;
    };
    const a = await socket();
    a.ws.send(JSON.stringify({ t: "admit", ticket: ownerTicket.ticket }));
    expect(await a.next("admitted")).toMatchObject({ group: "duel-1", user: OWNER });
    const b = await socket();
    b.ws.send(JSON.stringify({ t: "admit", ticket: friendTicket.ticket }));
    expect(await b.next("admitted")).toMatchObject({ user: FRIEND });
    expect(await a.next("presence")).toMatchObject({ joined: { user: FRIEND } });

    a.ws.send(JSON.stringify({ t: "send", group: "duel-1", d: { x: 1 } }));
    expect(await b.next("msg")).toMatchObject({ from: { user: OWNER }, d: { x: 1 } });

    // The lobby: who is where, from the app's code.
    const listed = (await rooms(owner, { op: "list" })).body as {
      rooms: { name: string; connected: { user: number }[] }[];
    };
    expect(listed.rooms[0]?.connected.map((c) => c.user).sort()).toEqual([OWNER, FRIEND]);
    expect(await rooms(owner, { op: "mine" })).toMatchObject({
      body: { rooms: [{ name: "duel-1" }] },
    });

    // The app's own message, then removal: the friend's page is evicted.
    expect((await rooms(owner, { op: "say", room: "duel-1", data: "round 2" })).body).toEqual({
      delivered: 2,
    });
    expect(await b.next("msg")).toMatchObject({ from: { app: true }, d: "round 2" });
    await rooms(owner, { op: "kick", room: "duel-1", user: FRIEND });
    expect(await b.next("closed")).toMatchObject({ reason: "evicted" });
    expect(await rooms(friend, { op: "join", room: "duel-1" })).toMatchObject({ status: 403 });

    // Closing the room evicts everyone; discarding the app closes the sockets.
    await rooms(owner, { op: "close", room: "duel-1" });
    expect(await a.next("closed")).toMatchObject({ reason: "evicted" });
    await h.service.run({ kind: "discard", app: "game" }, "session test");
    expect(await a.closed).toBe(4003);
    expect(await b.closed).toBe(4003);
  });

  it("checks the upgrade: the app's relay path, its Origin, WebSocket 13", async () => {
    await publishGame();
    const owner = await enter(OWNER);
    const csp = (
      await fetch(`${h.base}/tlc/apps/game/`, { headers: { cookie: owner } })
    ).headers.get("content-security-policy");
    expect(csp).toContain(
      `connect-src ${PUBLIC_URL}/apps/game/ wss://apps.example.test/tlc/apps/game/_tc/relay`,
    );
    await expect(socket("https://evil.test")).rejects.toThrow(/refused/);
    const wrong = new WebSocket(`${h.base.replace("http", "ws")}/tlc/apps/nope/_tc/relay`);
    await new Promise((resolve) => {
      wrong.onerror = resolve;
    });
    const plain = await fetch(`${h.base}/tlc/apps/game/_tc/relay`, {
      headers: { upgrade: "websocket", connection: "Upgrade", "sec-websocket-version": "8" },
    }).catch(() => undefined);
    // Node's fetch won't upgrade; whatever it got, the relay took no socket.
    expect(plain === undefined || plain.status !== 101).toBe(true);
    expect(h.service.relay.stats().connections).toBe(0);
  });

  it("joins a room through the page library, and rejoins after the socket drops", async () => {
    await publishGame();
    const owner = await enter(OWNER);
    const friend = await enter(FRIEND);
    await rooms(owner, { op: "create", room: "duel-2", members: [OWNER, FRIEND] });
    const file = path.join(h.root, "teleclaude-rooms.mjs");
    await writeFile(file, SDK_JS);
    const sdk = (await import(file)) as {
      connect: () => Promise<{
        rooms: {
          join(name: string): Promise<{
            self: { user: number; conn: string };
            connected: { user: number }[];
            send(data: unknown, target?: { to?: number }): boolean;
            onMessage(cb: (data: unknown, from: unknown) => void): () => void;
            onPresence(cb: (connected: { user: number }[]) => void): () => void;
            onState(cb: (state: string, detail: Record<string, unknown>) => void): () => void;
            close(): void;
          }>;
          mine(): Promise<{ name: string }[]>;
        };
      }>;
    };
    const realFetch = globalThis.fetch;
    const RealSocket = globalThis.WebSocket;
    const g = globalThis as Record<string, unknown>;
    g.location = { pathname: "/tlc/apps/game/", href: `${h.base}/tlc/apps/game/` };
    globalThis.fetch = ((url: string, init: RequestInit = {}) =>
      realFetch(`${h.base}${url}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), cookie: owner, origin: ORIGIN },
      })) as typeof fetch;
    globalThis.WebSocket = class extends RealSocket {
      constructor(url: string | URL) {
        super(url, { headers: { origin: ORIGIN } } as unknown as string[]);
        sockets.push(this);
      }
    } as typeof WebSocket;
    try {
      const app = await sdk.connect();
      const duel = await app.rooms.join("duel-2");
      expect(duel.self.user).toBe(OWNER);
      expect(duel.connected.map((c) => c.user)).toEqual([OWNER]);
      expect(await app.rooms.mine()).toMatchObject([{ name: "duel-2" }]);
      const presence = new Promise<{ user: number }[]>((resolve) =>
        duel.onPresence((connected) => connected.length === 2 && resolve(connected)),
      );
      const heard = new Promise<[unknown, unknown]>((resolve) =>
        duel.onMessage((data, from) => resolve([data, from])),
      );
      // The friend joins by hand.
      const ticket = (
        (await rooms(friend, { op: "join", room: "duel-2" })).body as { ticket: string }
      ).ticket;
      const b = await socket();
      b.ws.send(JSON.stringify({ t: "admit", ticket }));
      const admitted = await b.next("admitted");
      expect((await presence).map((c) => c.user).sort()).toEqual([OWNER, FRIEND]);
      expect(duel.send({ move: "e4" })).toBe(true);
      expect(await b.next("msg")).toMatchObject({ d: { move: "e4" }, from: { user: OWNER } });
      b.ws.send(JSON.stringify({ t: "send", group: "duel-2", d: "e5" }));
      expect(await heard).toEqual(["e5", { user: FRIEND, conn: admitted.conn }]);
      // Too large is refused on the page, before it goes.
      const errors: unknown[] = [];
      duel.onState((state, detail) => state === "error" && errors.push(detail));
      expect(duel.send("x".repeat(DEFAULT_RELAY_LIMITS.maxMessageBytes))).toBe(false);
      expect(errors).toEqual([{ code: "too_large" }]);
      // An eviction ends the room for the page: it doesn't come back by itself.
      const ended = new Promise<unknown>((resolve) =>
        duel.onState((state, detail) => state === "closed" && resolve(detail)),
      );
      h.service.relay.evict("game", "duel-2", OWNER);
      expect(await ended).toEqual({ reason: "evicted" });
      expect(h.service.relay.connections("game", "duel-2").map((c) => c.user)).toEqual([FRIEND]);
      const again = await app.rooms.join("duel-2");
      expect(again.self.user).toBe(OWNER);
      // A dropped socket (a network change) rejoins.
      const ownerSockets = sockets.filter((ws) => ws !== b.ws && ws.readyState === RealSocket.OPEN);
      for (const ws of ownerSockets) {
        ws.close(4100, "network change");
      }
      const back = new Promise<void>((resolve) =>
        again.onState((state) => state === "rejoined" && resolve()),
      );
      await back;
      expect(
        h.service.relay
          .connections("game", "duel-2")
          .map((c) => c.user)
          .sort(),
      ).toEqual([OWNER, FRIEND]);
      again.close();
    } finally {
      globalThis.fetch = realFetch;
      globalThis.WebSocket = RealSocket;
      delete g.location;
    }
  });
});
