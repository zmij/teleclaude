import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { type AddressInfo, connect as connectTcp, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_RELAY_LIMITS, type RelayLimits } from "../shared/apps.js";
import { Logger } from "../shared/telemetry/logger.js";
import { MetricsRegistry } from "../shared/telemetry/metrics.js";
import { Relay } from "./relay.js";
import { checkHandshake, handshakeResponse } from "./websocket.js";

/**
 * The relay (docs/design/app-rooms.md#the-relay-switchboard) on a real
 * listener, with Node.js's own WebSocket client as the pages.
 */

const ANN = 41;
const BOB = 42;
const CID = 43;

interface Harness {
  relay: Relay;
  server: Server;
  url: string;
  port: number;
  now: { value: number };
  alive: Set<string>;
  metrics: MetricsRegistry;
}

let h: Harness | undefined;
const open: WebSocket[] = [];

async function start(limits: Partial<RelayLimits> = {}, keepAliveMs = 60_000): Promise<Harness> {
  const now = { value: Date.now() };
  const alive = new Set<string>(["s-ann", "s-bob", "s-cid", "s-ann2"]);
  const metrics = new MetricsRegistry();
  const relay = new Relay({
    limits: () => ({ ...DEFAULT_RELAY_LIMITS, ...limits }),
    events: new Logger({ level: "info", sinks: [] }),
    now: () => now.value,
    keepAliveMs,
    metrics,
    alive: async (_app, session) => alive.has(session),
  });
  const server = createServer();
  server.on("upgrade", (req, socket, head) => {
    const check = checkHandshake(req.method, req.headers);
    if (!check.ok) {
      socket.destroy();
      return;
    }
    socket.write(handshakeResponse(check.key));
    // The path names the app, as the mount does in the switchboard.
    relay.accept(socket, head, (req.url ?? "/").slice(1));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  h = { relay, server, url: `ws://127.0.0.1:${port}`, port, now, alive, metrics };
  return h;
}

afterEach(async () => {
  for (const ws of open.splice(0)) {
    ws.close();
  }
  if (h !== undefined) {
    h.relay.close();
    h.server.closeAllConnections();
    await new Promise((resolve) => h?.server.close(resolve));
    h = undefined;
  }
});

interface Page {
  ws: WebSocket;
  got: Record<string, unknown>[];
  closed: Promise<{ code: number; reason: string }>;
  send(message: unknown): void;
  next(predicate: (message: Record<string, unknown>) => boolean): Promise<Record<string, unknown>>;
}

async function page(app = "game"): Promise<Page> {
  const ws = new WebSocket(`${(h as Harness).url}/${app}`);
  open.push(ws);
  const got: Record<string, unknown>[] = [];
  const waiters: {
    predicate: (m: Record<string, unknown>) => boolean;
    resolve: (m: Record<string, unknown>) => void;
  }[] = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as Record<string, unknown>;
    got.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.predicate(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  };
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    ws.onclose = (event) => resolve({ code: event.code, reason: event.reason });
  });
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("could not connect"));
  });
  return {
    ws,
    got,
    closed,
    send: (message) => ws.send(typeof message === "string" ? message : JSON.stringify(message)),
    next: (predicate) => {
      const seen = got.find(predicate);
      if (seen !== undefined) {
        got.splice(got.indexOf(seen), 1);
        return Promise.resolve(seen);
      }
      return new Promise((resolve) =>
        waiters.push({
          predicate,
          resolve: (message) => {
            got.splice(got.indexOf(message), 1);
            resolve(message);
          },
        }),
      );
    },
  };
}

const ticket = (user: number, group: string, app = "game", session = `s-${name(user)}`) =>
  (h as Harness).relay.admit({ app, user, session, group }).ticket;

function name(user: number): string {
  return user === ANN ? "ann" : user === BOB ? "bob" : "cid";
}

/** A page admitted to a group. */
async function joined(user: number, group: string, app = "game"): Promise<Page> {
  const p = await page(app);
  p.send({ t: "admit", ticket: ticket(user, group, app) });
  await p.next((m) => m.t === "admitted" && m.group === group);
  return p;
}

const is =
  (t: string, extra: Record<string, unknown> = {}) =>
  (m: Record<string, unknown>) =>
    m.t === t && Object.entries(extra).every(([key, value]) => m[key] === value);

describe("admission", () => {
  it("admits a page with a ticket, and tells it who is there", async () => {
    await start();
    const ann = await page();
    ann.send({ t: "admit", ticket: ticket(ANN, "duel-1") });
    const admitted = await ann.next(is("admitted"));
    expect(admitted).toMatchObject({
      group: "duel-1",
      user: ANN,
      connections: [{ user: ANN }],
      limits: { maxMessageBytes: DEFAULT_RELAY_LIMITS.maxMessageBytes },
    });
    const bob = await page();
    bob.send({ t: "admit", ticket: ticket(BOB, "duel-1") });
    const second = await bob.next(is("admitted"));
    expect((second.connections as unknown[]).length).toBe(2);
    const presence = await ann.next(is("presence"));
    expect(presence).toMatchObject({ group: "duel-1", joined: { user: BOB, conn: second.conn } });
    expect(
      h?.relay
        .connections("game", "duel-1")
        .map((c) => c.user)
        .sort(),
    ).toEqual([ANN, BOB]);
  });

  it("takes a ticket once only", async () => {
    await start();
    const once = ticket(ANN, "duel-1");
    const first = await page();
    first.send({ t: "admit", ticket: once });
    await first.next(is("admitted"));
    const again = await page();
    again.send({ t: "admit", ticket: once });
    expect(await again.next(is("error"))).toMatchObject({ code: "bad_ticket" });
    expect((await again.closed).code).toBe(4001);
  });

  it("refuses an expired ticket, another app's, and another person's on a signed-in socket", async () => {
    await start({ ticketTtlMs: 1000 });
    const old = ticket(ANN, "duel-1");
    (h as Harness).now.value += 1001;
    const late = await page();
    late.send({ t: "admit", ticket: old });
    expect(await late.next(is("error"))).toMatchObject({ code: "bad_ticket" });
    expect((await late.closed).code).toBe(4001);

    const wrongApp = await page("other");
    wrongApp.send({ t: "admit", ticket: ticket(ANN, "duel-1", "game") });
    expect(await wrongApp.next(is("error"))).toMatchObject({ code: "bad_ticket" });
    expect((await wrongApp.closed).code).toBe(4001);

    // A signed-in socket takes more tickets only for the same person and session.
    const ann = await joined(ANN, "duel-1");
    ann.send({ t: "admit", ticket: ticket(BOB, "duel-2") });
    expect(await ann.next(is("error"))).toMatchObject({ code: "bad_ticket" });
    ann.send({ t: "admit", ticket: ticket(ANN, "duel-3", "game", "s-ann2") });
    expect(await ann.next(is("error"))).toMatchObject({ code: "bad_ticket" });
    // Not fatal there: the socket is still in its group, and takes a good one.
    ann.send({ t: "admit", ticket: ticket(ANN, "duel-2") });
    expect(await ann.next(is("admitted"))).toMatchObject({ group: "duel-2" });
  });

  it("closes a socket whose first message isn't a ticket, or that sends none in time", async () => {
    await start({ admitTimeoutMs: 100 });
    const chatty = await page();
    chatty.send({ t: "send", group: "duel-1", d: 1 });
    expect(await chatty.next(is("error"))).toMatchObject({ code: "not_admitted" });
    expect((await chatty.closed).code).toBe(4001);
    const silent = await page();
    expect(await silent.closed).toEqual({ code: 4001, reason: "no ticket" });
  });

  it("refuses bad group names and too many admissions a minute", async () => {
    await start({ admissionsPerMinute: 2 });
    expect(() => ticket(ANN, "Duel!")).toThrow(/a group is/);
    ticket(ANN, "a");
    ticket(ANN, "b");
    expect(() => ticket(ANN, "c")).toThrow(/too many admissions/);
    (h as Harness).now.value += 60_000;
    expect(ticket(ANN, "c")).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it("caps sockets per person, groups per socket and connections per group", async () => {
    await start({ socketsPerPerson: 1, groupsPerSocket: 1, connectionsPerGroup: 1 });
    const ann = await joined(ANN, "a");
    const second = await page();
    second.send({ t: "admit", ticket: ticket(ANN, "b") });
    expect(await second.next(is("error"))).toMatchObject({ code: "too_many" });
    expect((await second.closed).code).toBe(1008);
    ann.send({ t: "admit", ticket: ticket(ANN, "b") });
    expect(await ann.next(is("error"))).toMatchObject({ code: "too_many", group: "b" });
    const bob = await page();
    bob.send({ t: "admit", ticket: ticket(BOB, "a") });
    expect(await bob.next(is("error"))).toMatchObject({ code: "full", group: "a" });
  });
});

describe("relaying", () => {
  it("relays to everyone else, to one person, to one connection; never outside the group", async () => {
    await start();
    const ann = await joined(ANN, "duel-1");
    const bob = await joined(BOB, "duel-1");
    const bob2 = await joined(BOB, "duel-1");
    const cid = await joined(CID, "duel-2");
    const annConn = h?.relay.connections("game", "duel-1").find((c) => c.user === ANN)?.conn;
    ann.send({ t: "send", group: "duel-1", d: { move: "e4" } });
    for (const p of [bob, bob2]) {
      expect(await p.next(is("msg"))).toEqual({
        t: "msg",
        group: "duel-1",
        from: { user: ANN, conn: annConn },
        d: { move: "e4" },
      });
    }
    bob.send({ t: "send", group: "duel-1", to: ANN, d: "hi ann" });
    expect(await ann.next(is("msg"))).toMatchObject({ d: "hi ann", from: { user: BOB } });
    const bob2Conn = h?.relay
      .connections("game", "duel-1")
      .filter((c) => c.user === BOB)
      .at(-1)?.conn;
    ann.send({ t: "send", group: "duel-1", conn: bob2Conn, d: "only you" });
    expect(await bob2.next(is("msg"))).toMatchObject({ d: "only you" });
    // A sender can't reach a group it isn't in, or someone who isn't in its group.
    cid.send({ t: "send", group: "duel-1", d: "let me in" });
    expect(await cid.next(is("error"))).toMatchObject({ code: "not_admitted", group: "duel-1" });
    ann.send({ t: "send", group: "duel-1", to: CID, d: "x" });
    expect(await ann.next(is("error"))).toMatchObject({ code: "no_target" });
    // A sender's own say about who it is never counts.
    ann.send({ t: "send", group: "duel-1", to: BOB, from: { user: CID }, d: "forged" });
    expect(await bob.next(is("msg"))).toMatchObject({ from: { user: ANN }, d: "forged" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(bob.got.filter((m) => m.t === "msg")).toEqual([]);
    expect(cid.got.filter((m) => m.t === "msg")).toEqual([]);
  });

  it("refuses envelopes that don't parse", async () => {
    await start();
    const ann = await joined(ANN, "duel-1");
    ann.send("not json");
    expect(await ann.next(is("error"))).toMatchObject({ code: "bad_request" });
    ann.send({ t: "send", group: "duel-1" });
    expect(await ann.next(is("error"))).toMatchObject({ code: "bad_request" });
    ann.send({ t: "dance" });
    expect(await ann.next(is("error"))).toMatchObject({ code: "bad_request" });
  });

  it("sends the app's own messages", async () => {
    await start();
    const ann = await joined(ANN, "duel-1");
    const bob = await joined(BOB, "duel-1");
    expect(h?.relay.sendAsApp("game", "duel-1", { round: 2 })).toBe(2);
    expect(await ann.next(is("msg"))).toEqual({
      t: "msg",
      group: "duel-1",
      from: { app: true },
      d: { round: 2 },
    });
    expect(h?.relay.sendAsApp("game", "duel-1", "you won", { to: BOB })).toBe(1);
    expect(await bob.next((m) => m.t === "msg" && m.d === "you won")).toBeDefined();
    expect(h?.relay.sendAsApp("other", "duel-1", 1)).toBe(0);
  });

  it("refuses a sender over its rate, and over the message cap closes it", async () => {
    await start({ rate: 1, burst: 3, maxMessageBytes: 200 });
    const ann = await joined(ANN, "duel-1");
    const bob = await joined(BOB, "duel-1");
    // The admission took one: two more go.
    for (let i = 0; i < 3; i++) {
      ann.send({ t: "send", group: "duel-1", d: i });
    }
    expect(await ann.next(is("error"))).toMatchObject({ code: "rate_limited" });
    expect(await bob.next(is("msg", { d: 1 }))).toBeDefined();
    (h as Harness).now.value += 1000;
    ann.send({ t: "send", group: "duel-1", d: "x".repeat(300) });
    expect((await ann.closed).code).toBe(1009);
    const left = await bob.next(is("presence"));
    expect(left).toMatchObject({ left: { user: ANN } });
  });

  it("refuses an app over its bytes a second", async () => {
    await start({ appBytesPerSecond: 300 });
    const ann = await joined(ANN, "duel-1");
    await joined(BOB, "duel-1");
    ann.send({ t: "send", group: "duel-1", d: "x".repeat(200) });
    ann.send({ t: "send", group: "duel-1", d: "x".repeat(200) });
    expect(await ann.next(is("error"))).toMatchObject({ code: "rate_limited", group: "duel-1" });
  });
});

describe("leaving, eviction and closing", () => {
  it("evicts a person from a group, and the group hears it", async () => {
    await start();
    const ann = await joined(ANN, "duel-1");
    const bob = await joined(BOB, "duel-1");
    expect(h?.relay.evict("game", "duel-1", BOB)).toBe(1);
    expect(await bob.next(is("closed"))).toEqual({
      t: "closed",
      group: "duel-1",
      reason: "evicted",
    });
    expect(await ann.next((m) => m.t === "presence" && m.left !== undefined)).toMatchObject({
      left: { user: BOB },
      connections: [{ user: ANN }],
    });
    bob.send({ t: "send", group: "duel-1", d: 1 });
    expect(await bob.next(is("error"))).toMatchObject({ code: "not_admitted" });
    // The socket stays: it may be admitted again.
    expect(bob.ws.readyState).toBe(WebSocket.OPEN);
    ann.send({ t: "leave", group: "duel-1" });
    expect(await ann.next(is("closed"))).toMatchObject({ reason: "left" });
    expect(h?.relay.connections("game")).toEqual([]);
  });

  it("closes the sockets of people who lost access, and of a discarded app", async () => {
    await start();
    const ann = await joined(ANN, "duel-1");
    const bob = await joined(BOB, "duel-1");
    const other = await joined(CID, "x", "other");
    h?.alive.delete("s-bob");
    await h?.relay.recheck("game");
    expect(await bob.next(is("closed"))).toMatchObject({ reason: "access" });
    expect((await bob.closed).code).toBe(4003);
    h?.relay.closeApp("game");
    expect(await ann.next(is("closed"))).toMatchObject({ reason: "access" });
    expect((await ann.closed).code).toBe(4003);
    expect(other.ws.readyState).toBe(WebSocket.OPEN);
    h?.relay.close();
    expect(await other.next(is("closed"))).toMatchObject({ reason: "restart" });
    expect((await other.closed).code).toBe(1012);
  });

  it("pings, and closes a socket that never answers", async () => {
    await start({}, 50);
    const ann = await joined(ANN, "duel-1");
    // Node's client answers pings: still open after several rounds.
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(ann.ws.readyState).toBe(WebSocket.OPEN);
    const raw = await rawPage();
    raw.socket.write(maskedText(JSON.stringify({ t: "admit", ticket: ticket(BOB, "duel-1") })));
    // It reads but never pongs: gone within two rounds.
    await new Promise((resolve) => raw.socket.once("close", resolve));
    expect(await ann.next((m) => m.t === "presence" && m.left !== undefined)).toMatchObject({
      left: { user: BOB },
    });
  });

  it("closes a receiver that doesn't keep up, with slow, instead of skipping", async () => {
    await start({
      sendBufferBytes: 64 * 1024,
      rate: 1_000_000,
      burst: 1_000_000,
      maxMessageBytes: 70_000,
    });
    const ann = await joined(ANN, "duel-1");
    const raw = await rawPage();
    raw.socket.write(maskedText(JSON.stringify({ t: "admit", ticket: ticket(BOB, "duel-1") })));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The receiver stops reading.
    raw.socket.pause();
    const big = "x".repeat(60_000);
    const left = ann.next((m) => m.t === "presence" && m.left !== undefined);
    for (let i = 0; i < 400 && (h?.relay.connections("game", "duel-1").length ?? 0) > 1; i++) {
      ann.send({ t: "send", group: "duel-1", d: big });
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(await left).toMatchObject({ left: { user: BOB } });
    const counted = h?.metrics.collect().find((m) => m.name === "teleclaude.relay.closures");
    expect(counted?.points.some((p) => p.attributes.reason === "slow")).toBe(true);
    raw.socket.destroy();
  });
});

/** A client by hand, which can stop reading and never answers pings. */
async function rawPage(app = "game"): Promise<{ socket: Socket }> {
  const socket = connectTcp((h as Harness).port, "127.0.0.1");
  await new Promise((resolve) => socket.once("connect", resolve));
  const key = randomBytes(16).toString("base64");
  socket.write(
    `GET /${app} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n\r\n`,
  );
  await new Promise((resolve) => socket.once("data", resolve));
  socket.on("error", () => {});
  return { socket };
}

function maskedText(text: string): Buffer {
  const data = Buffer.from(text);
  const key = randomBytes(4);
  const header =
    data.length < 126
      ? Buffer.from([0x81, 0x80 | data.length])
      : Buffer.from([0x81, 0x80 | 126, data.length >> 8, data.length & 0xff]);
  const body = Buffer.from(data.map((byte, i) => byte ^ (key[i & 3] as number)));
  return Buffer.concat([header, key, body]);
}
