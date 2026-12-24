import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SDK_JS } from "./app-sdk.js";

/**
 * The page library's rooms (docs/apps.md#rooms) against fakes: a relay that
 * speaks the relay's frames, WebSockets that deliver through it, and
 * RTCPeerConnections whose data channels the test connects when it chooses.
 * Two pages run in one process, each from its own connect().
 */

type Json = Record<string, unknown>;

// ---- the fake relay and its sockets ----

class FakeRelay {
  sockets: FakeSocket[] = [];
  /** Admissions by group: [{user, conn, socket, since}]. */
  groups = new Map<string, { user: number; conn: string; socket: FakeSocket; since: number }[]>();
  admits: { user: number; group: string }[] = [];
  /** Hold a client-side close's close event until released. */
  holdCloses = false;
  held: (() => void)[] = [];
  /** Hold new sockets' open events until released. */
  holdOpens = false;
  heldOpens: (() => void)[] = [];
  /** Drops relayed messages the predicate matches. */
  dropIf: ((message: Json) => boolean) | undefined;
  private next = 0;
  private clock = 0;

  receive(socket: FakeSocket, message: Json): void {
    if (message.t === "admit") {
      const [group, user] = String(message.ticket).split(":") as [string, string];
      const conn = `c${String(++this.next).padStart(3, "0")}`;
      const list = this.groups.get(group) ?? [];
      list.push({ user: Number(user), conn, socket, since: ++this.clock });
      this.groups.set(group, list);
      this.admits.push({ user: Number(user), group });
      socket.deliver({
        t: "admitted",
        group,
        user: Number(user),
        conn,
        connections: this.connections(group),
        limits: { maxMessageBytes: 16384 },
      });
      this.presence(group, socket);
      return;
    }
    if (message.t === "send") {
      const group = String(message.group);
      const list = this.groups.get(group) ?? [];
      const self = list.find((each) => each.socket === socket);
      if (!self) return;
      let targets = list.filter((each) => each !== self);
      if (message.conn !== undefined) targets = list.filter((each) => each.conn === message.conn);
      if (message.to !== undefined) targets = list.filter((each) => each.user === message.to);
      if (targets.length === 0) {
        socket.deliver({ t: "error", group, code: "no_target" });
        return;
      }
      const out = { t: "msg", group, from: { user: self.user, conn: self.conn }, d: message.d };
      if (this.dropIf?.(out)) return;
      for (const each of targets) each.socket.deliver(out);
      return;
    }
    if (message.t === "leave") {
      this.remove(socket, String(message.group));
    }
  }

  connections(group: string): Json[] {
    return (this.groups.get(group) ?? []).map(({ user, conn, since }) => ({ user, conn, since }));
  }

  presence(group: string, except?: FakeSocket): void {
    for (const each of this.groups.get(group) ?? []) {
      if (each.socket !== except) {
        each.socket.deliver({ t: "presence", group, connections: this.connections(group) });
      }
    }
  }

  remove(socket: FakeSocket, only?: string): void {
    for (const [group, list] of this.groups) {
      if (only !== undefined && group !== only) continue;
      const left = list.filter((each) => each.socket !== socket);
      if (left.length !== list.length) {
        this.groups.set(group, left);
        this.presence(group);
      }
    }
  }

  /** A connection's id in a group, by person. */
  connOf(group: string, user: number): string {
    const found = (this.groups.get(group) ?? []).filter((each) => each.user === user).at(-1);
    if (!found) throw new Error(`no connection of ${user} in ${group}`);
    return found.conn;
  }

  socketOf(group: string, user: number): FakeSocket {
    const found = (this.groups.get(group) ?? []).filter((each) => each.user === user).at(-1);
    if (!found) throw new Error(`no socket of ${user} in ${group}`);
    return found.socket;
  }
}

let relay: FakeRelay;

class FakeSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    relay.sockets.push(this);
    const open = () => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.();
    };
    if (relay.holdOpens) relay.heldOpens.push(open);
    else queueMicrotask(open);
  }

  send(text: string): void {
    if (this.readyState !== 1) throw new Error("not open");
    const message = JSON.parse(text) as Json;
    queueMicrotask(() => relay.receive(this, message));
  }

  deliver(message: Json): void {
    queueMicrotask(() => {
      if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(message) });
    });
  }

  /** The page closes it. */
  close(code = 1000, reason = ""): void {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    relay.remove(this);
    const fire = () => {
      this.readyState = 3;
      this.onclose?.({ code, reason });
    };
    if (relay.holdCloses) relay.held.push(fire);
    else queueMicrotask(fire);
  }

  /** The network or the relay ends it. */
  drop(code = 1006, reason = ""): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    relay.remove(this);
    queueMicrotask(() => this.onclose?.({ code, reason }));
  }
}

// ---- fake WebRTC ----

class FakeChannel {
  readyState: "connecting" | "open" | "closing" | "closed" = "connecting";
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  other: FakeChannel | undefined;
  sent: string[] = [];
  failSends = false;

  send(text: string): void {
    if (this.readyState !== "open" || this.failSends) {
      throw new DOMException("not open", "InvalidStateError");
    }
    this.sent.push(text);
    const other = this.other;
    queueMicrotask(() => {
      if (other && other.readyState === "open") other.onmessage?.({ data: text });
    });
  }

  open(): void {
    if (this.readyState !== "connecting") return;
    this.readyState = "open";
    this.onopen?.();
  }

  /** Both ends close, as SCTP does. */
  shut(): void {
    for (const end of [this, this.other]) {
      if (!end || end.readyState === "closed") continue;
      end.readyState = "closed";
      queueMicrotask(() => end.onclose?.());
    }
  }
}

class FakePc {
  static all: FakePc[] = [];
  readonly index: number;
  connectionState = "new";
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  candidates: unknown[] = [];
  channel: FakeChannel | undefined;
  closed = false;
  onicecandidate: ((event: { candidate: unknown }) => void) | null = null;
  ondatachannel: ((event: { channel: FakeChannel }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  constructor(readonly config: { iceServers: unknown[] }) {
    this.index = FakePc.all.push(this) - 1;
  }

  createDataChannel(): FakeChannel {
    this.channel = new FakeChannel();
    return this.channel;
  }
  async createOffer() {
    return { type: "offer", sdp: `pc${this.index}` };
  }
  async createAnswer() {
    return { type: "answer", sdp: `pc${this.index}` };
  }
  async setLocalDescription(description: { type: string; sdp: string }) {
    this.localDescription = description;
    queueMicrotask(() => this.onicecandidate?.({ candidate: { candidate: `cand-${this.index}` } }));
  }
  async setRemoteDescription(description: { type: string; sdp: string }) {
    this.remoteDescription = description;
  }
  async addIceCandidate(candidate: unknown) {
    if (!this.remoteDescription) throw new Error("no remote description");
    this.candidates.push(candidate);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.connectionState = "closed";
    this.channel?.shut();
  }
  /** The remote side's connection, from the descriptions exchanged. */
  get remote(): FakePc | undefined {
    const sdp = this.remoteDescription?.sdp;
    return sdp ? FakePc.all[Number(sdp.slice(2))] : undefined;
  }
}

/**
 * ICE succeeded between an offerer's connection and the answerer's: the
 * answerer gets its channel; open says which end's open event comes first.
 */
function link(offerer: FakePc): { offerSide: FakeChannel; answerSide: FakeChannel } {
  const answerer = offerer.remote;
  if (!answerer || answerer.remote !== offerer) throw new Error("not negotiated");
  const offerSide = offerer.channel as FakeChannel;
  const answerSide = new FakeChannel();
  offerSide.other = answerSide;
  answerSide.other = offerSide;
  answerer.channel = answerSide;
  answerer.ondatachannel?.({ channel: answerSide });
  return { offerSide, answerSide };
}

// ---- pages ----

interface Transport {
  kind: "webrtc" | "relay";
  open: boolean;
  peer: string;
  send(data: unknown): boolean;
  onMessage(callback: (data: unknown) => void): () => void;
  onClose(callback: (detail: { reason: string }) => void): () => void;
  close(): void;
}

interface Room {
  self: { user: number; conn: string };
  state: string;
  send(data: unknown, target?: { to?: number; conn?: string }): boolean;
  onMessage(callback: (data: unknown, from: unknown) => void): () => void;
  onState(callback: (state: string, detail: Json) => void): () => void;
  direct(
    conn: string,
    options?: { iceServers?: unknown[]; timeoutMs?: number },
  ): Promise<Transport>;
  close(): void;
}

interface App {
  rooms: { join(name: string, options?: { body?: unknown }): Promise<Room> };
}

let sdk: { connect: () => Promise<App> };
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "rooms-direct-"));
  const file = path.join(dir, "teleclaude.mjs");
  await writeFile(file, SDK_JS);
  sdk = (await import(file)) as typeof sdk;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const g = globalThis as Record<string, unknown>;
const saved = { fetch: g.fetch, WebSocket: g.WebSocket, RTCPeerConnection: g.RTCPeerConnection };

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "",
    headers: new Headers({ "content-type": "application/json", ...headers }),
    json: async () => body,
  };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  relay = new FakeRelay();
  FakePc.all = [];
  g.location = { pathname: "/app/", href: "https://apps.example.test/app/", hash: "", search: "" };
  g.fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "HEAD") return response(200, undefined, { "x-teleclaude-mount": "/app/" });
    if (url === "/app/_tc/whoami") return response(200, { version: 1 });
    if (url === "/app/_tc/api/rooms") {
      const body = JSON.parse(String(init.body)) as { room: string; user: number };
      return response(200, { ticket: `${body.room}:${body.user}`, members: [1, 2] });
    }
    return response(404, { error: { code: "not_found" } });
  };
  g.WebSocket = FakeSocket;
  g.RTCPeerConnection = FakePc;
});

afterEach(() => {
  vi.useRealTimers();
  g.fetch = saved.fetch;
  g.WebSocket = saved.WebSocket;
  g.RTCPeerConnection = saved.RTCPeerConnection;
  delete g.location;
});

/** Lets every queued step run (microtasks and timers due now). */
async function flush(): Promise<void> {
  for (let round = 0; round < 20; round++) await vi.advanceTimersByTimeAsync(0);
}

async function page(user: number, room = "duel"): Promise<Room> {
  const app = await sdk.connect();
  const joined = app.rooms.join(room, { body: { op: "join", room, user } });
  await flush();
  return joined;
}

/** Two pages in a room; a's connection id is the smaller, so a offers. */
async function pair(): Promise<{ a: Room; b: Room }> {
  const a = await page(1);
  const b = await page(2);
  await flush();
  expect(a.self.conn < b.self.conn).toBe(true);
  return { a, b };
}

/** The settled value of a promise, or "pending". */
function watch<T>(promise: Promise<T>): { value: T | "pending" } {
  const box: { value: T | "pending" } = { value: "pending" };
  promise.then((value) => {
    box.value = value;
  });
  return box;
}

function received(transport: Transport): unknown[] {
  const got: unknown[] = [];
  transport.onMessage((data) => got.push(data));
  return got;
}

describe("room.direct", () => {
  it("passes the app's iceServers, and none by default", async () => {
    const { a, b } = await pair();
    const left = watch(a.direct(b.self.conn, { iceServers: [{ urls: "stun:stun.example.test" }] }));
    watch(b.direct(a.self.conn));
    await flush();
    expect(FakePc.all.map((pc) => pc.config.iceServers)).toEqual([
      [{ urls: "stun:stun.example.test" }],
      [],
    ]);
    expect(left.value).toBe("pending");
  });

  it("connects both sides over WebRTC, and the offerer's decision comes first on the channel", async () => {
    const { a, b } = await pair();
    const left = watch(a.direct(b.self.conn));
    const right = watch(b.direct(a.self.conn));
    await flush();
    const [offerer, answerer] = FakePc.all as [FakePc, FakePc];
    expect(answerer.remoteDescription?.type).toBe("offer");
    expect(offerer.remoteDescription?.type).toBe("answer");
    // Candidates went after the descriptions, in order.
    expect(answerer.candidates).toEqual([{ candidate: "cand-0" }]);
    expect(offerer.candidates).toEqual([{ candidate: "cand-1" }]);
    const { offerSide, answerSide } = link(offerer);
    answerSide.open();
    await flush();
    // The answering side waits for the decision, not its own open channel.
    expect(right.value).toBe("pending");
    offerSide.open();
    await flush();
    const x = left.value as Transport;
    const y = right.value as Transport;
    expect([x.kind, y.kind]).toEqual(["webrtc", "webrtc"]);
    const gotY = received(y);
    const gotX = received(x);
    expect(x.send({ move: 1 })).toBe(true);
    expect(y.send("pong")).toBe(true);
    await flush();
    expect(gotY).toEqual([{ move: 1 }]);
    expect(gotX).toEqual(["pong"]);
  });

  it("reports a closed channel, never throws from send, and says when a send failed", async () => {
    const { a, b } = await pair();
    const left = watch(a.direct(b.self.conn));
    const right = watch(b.direct(a.self.conn));
    await flush();
    const { offerSide, answerSide } = link(FakePc.all[0] as FakePc);
    answerSide.open();
    offerSide.open();
    await flush();
    const x = left.value as Transport;
    const y = right.value as Transport;
    const endsX: unknown[] = [];
    const endsY: unknown[] = [];
    x.onClose((detail) => endsX.push(detail));
    y.onClose((detail) => endsY.push(detail));

    // A send that throws is caught and told.
    offerSide.failSends = true;
    expect(x.send("lost")).toBe(false);
    expect(x.open).toBe(false);
    expect(endsX).toEqual([{ reason: "send_failed" }]);
    // That closed the connection: the other side hears its channel close.
    await flush();
    expect(endsY).toEqual([{ reason: "closed" }]);
    expect(y.open).toBe(false);
    expect(y.send("late")).toBe(false);
    // A listener added after the end hears it too.
    const late: unknown[] = [];
    y.onClose((detail) => late.push(detail));
    await flush();
    expect(late).toEqual([{ reason: "closed" }]);
  });

  it("reports a channel found closed when sending, before its close event", async () => {
    const { a, b } = await pair();
    const left = watch(a.direct(b.self.conn));
    watch(b.direct(a.self.conn));
    await flush();
    const { offerSide, answerSide } = link(FakePc.all[0] as FakePc);
    answerSide.open();
    offerSide.open();
    await flush();
    const x = left.value as Transport;
    const ends: unknown[] = [];
    x.onClose((detail) => ends.push(detail));
    offerSide.readyState = "closing";
    expect(x.send("x")).toBe(false);
    expect(ends).toEqual([{ reason: "closed" }]);
    // close() of one's own is not told.
    const quiet: unknown[] = [];
    const { a: c, b: d } = await pair();
    const third = watch(c.direct(d.self.conn));
    watch(d.direct(c.self.conn));
    await flush();
    const channels = link(FakePc.all[2] as FakePc);
    channels.answerSide.open();
    channels.offerSide.open();
    await flush();
    (third.value as Transport).onClose((detail) => quiet.push(detail));
    (third.value as Transport).close();
    await flush();
    expect(quiet).toEqual([]);
  });

  it("agrees when the channel opens just before the offerer's deadline", async () => {
    const { a, b } = await pair();
    // The answering page calls first: its own clock would have run out first.
    const right = watch(b.direct(a.self.conn, { timeoutMs: 5000 }));
    await vi.advanceTimersByTimeAsync(3000);
    const left = watch(a.direct(b.self.conn, { timeoutMs: 5000 }));
    await flush();
    const channels = link(FakePc.all[0] as FakePc);
    // 4999 ms into the offerer's wait, 7999 into the answerer's.
    await vi.advanceTimersByTimeAsync(4990);
    expect(right.value).toBe("pending");
    channels.answerSide.open();
    channels.offerSide.open();
    await flush();
    expect((left.value as Transport).kind).toBe("webrtc");
    expect((right.value as Transport).kind).toBe("webrtc");
  });

  it("agrees on the relay when the deadline passes as the channel opens, and closes the channel", async () => {
    const { a, b } = await pair();
    const left = watch(a.direct(b.self.conn, { timeoutMs: 5000 }));
    await vi.advanceTimersByTimeAsync(2000);
    const right = watch(b.direct(a.self.conn, { timeoutMs: 5000 }));
    await flush();
    const offerer = FakePc.all[0] as FakePc;
    const channels = link(offerer);
    // The answerer's end opens; the offerer's deadline comes before its own open event.
    channels.answerSide.open();
    await vi.advanceTimersByTimeAsync(3000);
    channels.offerSide.open();
    await flush();
    const x = left.value as Transport;
    const y = right.value as Transport;
    expect([x.kind, y.kind]).toEqual(["relay", "relay"]);
    expect(FakePc.all.every((pc) => pc.closed)).toBe(true);
    expect(channels.answerSide.readyState).toBe("closed");
    const gotY = received(y);
    expect(x.send({ over: "relay" })).toBe(true);
    await flush();
    expect(gotY).toEqual([{ over: "relay" }]);
  });

  it("keeps an offer that came before direct() for the late answerer", async () => {
    const { a, b } = await pair();
    const left = watch(a.direct(b.self.conn, { timeoutMs: 5000 }));
    await vi.advanceTimersByTimeAsync(2000);
    // The offer and its candidate wait for b's call.
    expect(FakePc.all).toHaveLength(1);
    const right = watch(b.direct(a.self.conn, { timeoutMs: 5000 }));
    await flush();
    const answerer = FakePc.all[1] as FakePc;
    expect(answerer.remoteDescription?.type).toBe("offer");
    expect(answerer.candidates).toEqual([{ candidate: "cand-0" }]);
    const channels = link(FakePc.all[0] as FakePc);
    channels.answerSide.open();
    channels.offerSide.open();
    await flush();
    expect((left.value as Transport).kind).toBe("webrtc");
    expect((right.value as Transport).kind).toBe("webrtc");
  });

  it("keeps only the latest offer per peer, and none once the peer's connection goes", async () => {
    const { a, b } = await pair();
    const socketB = relay.socketOf("duel", 2);
    const offer = (id: string, sdp: string) =>
      socketB.deliver({
        t: "msg",
        group: "duel",
        from: { user: 1, conn: a.self.conn },
        d: { _tc_rtc: { id, description: { type: "offer", sdp } } },
      });
    const extra = new FakePc({ iceServers: [] }); // pc0: the other side of the older offer
    const newer = new FakePc({ iceServers: [] }); // pc1: of the newer
    offer("first", `pc${extra.index}`);
    offer("second", `pc${newer.index}`);
    await flush();
    watch(b.direct(a.self.conn));
    await flush();
    const answerers = FakePc.all.slice(2);
    expect(answerers).toHaveLength(1);
    expect(answerers[0]?.remoteDescription?.sdp).toBe("pc1");

    // A peer's offer is dropped when its connection leaves the room. The
    // peer here is a connection id smaller than b's, so b answers it.
    const entry = { user: 9, conn: "c000", socket: new FakeSocket("unused"), since: 0 };
    const groups = () => relay.groups.get("duel") ?? [];
    relay.groups.set("duel", [...groups(), entry]);
    relay.presence("duel");
    await flush();
    socketB.deliver({
      t: "msg",
      group: "duel",
      from: { user: 9, conn: "c000" },
      d: { _tc_rtc: { id: "gone", description: { type: "offer", sdp: "pc0" } } },
    });
    await flush();
    relay.groups.set(
      "duel",
      groups().filter((each) => each !== entry),
    );
    relay.presence("duel");
    await flush();
    // Back in the list (as only a fake allows): no offer is kept for it.
    relay.groups.set("duel", [...groups(), entry]);
    relay.presence("duel");
    await flush();
    const before = FakePc.all.length;
    const late = watch(b.direct("c000"));
    await flush();
    expect(FakePc.all.length).toBe(before);
    expect(late.value).toBe("pending");
  });

  it("asks for a decision it never got, and follows the offerer to the relay", async () => {
    const { a, b } = await pair();
    // The offerer's relay decisions are lost on the way (a rate limit, say).
    let lose = true;
    relay.dropIf = (message) => {
      const rtc = (message.d as Json | undefined)?._tc_rtc as Json | undefined;
      return lose && rtc?.decide === "relay";
    };
    const left = watch(a.direct(b.self.conn, { timeoutMs: 1000 }));
    const right = watch(b.direct(a.self.conn, { timeoutMs: 1000 }));
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect((left.value as Transport).kind).toBe("relay");
    // The answerer asked; that answer was lost too. It never decides alone.
    expect(right.value).toBe("pending");
    lose = false;
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect((right.value as Transport).kind).toBe("relay");
  });

  it("falls back at once without WebRTC, and the other side follows at its deadline", async () => {
    const { a, b } = await pair();
    const left = watch(a.direct(b.self.conn, { timeoutMs: 1000 }));
    await flush();
    delete g.RTCPeerConnection;
    const right = watch(b.direct(a.self.conn, { timeoutMs: 1000 }));
    await flush();
    expect((right.value as Transport).kind).toBe("relay");
    expect(left.value).toBe("pending");
    await vi.advanceTimersByTimeAsync(1000);
    expect((left.value as Transport).kind).toBe("relay");
  });

  it("keeps a relay transport working after the peer's page reconnects", async () => {
    delete g.RTCPeerConnection;
    const { a, b } = await pair();
    const x = (await a.direct(b.self.conn)) as Transport;
    const y = (await b.direct(a.self.conn)) as Transport;
    expect([x.kind, y.kind]).toEqual(["relay", "relay"]);
    const gotX = received(x);
    const gotY = received(y);
    const oldConn = b.self.conn;
    const errors: Json[] = [];
    a.onState((state, detail) => state === "error" && errors.push(detail));
    // b's socket drops; it rejoins with a new connection id.
    const rejoined = new Promise<void>((resolve) =>
      b.onState((state) => state === "rejoined" && resolve()),
    );
    relay.socketOf("duel", 2).drop(1006, "network");
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    await rejoined;
    expect(b.self.conn).not.toBe(oldConn);
    expect(x.send("to the new page")).toBe(true);
    await flush();
    expect(gotY).toEqual(["to the new page"]);
    expect(x.peer).toBe(b.self.conn);
    expect(y.send("back")).toBe(true);
    await flush();
    expect(gotX).toEqual(["back"]);
    expect(errors).toEqual([]);
  });
});

describe("the relay socket", () => {
  it("ignores an old socket's close while a new one opens", async () => {
    const app = await sdk.connect();
    const joiningOne = app.rooms.join("one", { body: { op: "join", room: "one", user: 1 } });
    await flush();
    const first = await joiningOne;
    relay.holdCloses = true;
    relay.holdOpens = true;
    first.close();
    await flush();
    // The page joins another room while the old socket is still closing,
    // and the old socket's close event comes while the new one opens.
    const joining = app.rooms.join("two", { body: { op: "join", room: "two", user: 1 } });
    await flush();
    expect(relay.sockets).toHaveLength(2);
    for (const fire of relay.held.splice(0)) fire();
    await flush();
    for (const open of relay.heldOpens.splice(0)) open();
    await flush();
    const second = await joining;
    const states: string[] = [];
    second.onState((state) => states.push(state));
    await vi.advanceTimersByTimeAsync(60000);
    await flush();
    expect(states).toEqual([]);
    expect(second.state).toBe("open");
    expect(relay.sockets).toHaveLength(2);
    expect(relay.admits.filter((each) => each.group === "two")).toHaveLength(1);
    expect(second.send("still here")).toBe(true);
  });
});
