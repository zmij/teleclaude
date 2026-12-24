/**
 * The app rooms' relay (docs/design/app-rooms.md#the-relay-switchboard): a
 * generic WebSocket endpoint at `<mount>_tc/relay` that carries messages
 * between an app's pages. The app's server code admits a person to a
 * **group** (an opaque name) with a short-lived, single-use ticket; the page
 * sends the ticket as its socket's first message; the relay then carries
 * messages between connections of the same group, and nothing else.
 *
 * Everything here is memory only: tickets, connections, their groups. What
 * pages send (`d`) is relayed as is, never looked into, logged or stored;
 * only counts are. The room semantics (members, meta, lifetime) are the
 * SDK's, in the app's own database.
 */
import { randomBytes } from "node:crypto";
import type { Duplex } from "node:stream";
import type { RelayLimits } from "../shared/apps.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { Counter, MetricsRegistry } from "../shared/telemetry/metrics.js";
import { CLOSE, WebSocketConnection } from "./websocket.js";

/** A group's name: what the app's code chose (a room's), a-z, 0-9 and `-`. */
export const GROUP_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * What one delivery counts against the bytes-a-second budgets at the least:
 * the load test found a delivery's cost is mostly per message, not per byte,
 * below 64KiB (docs/design/app-rooms.md#as-built).
 */
export const MIN_DELIVERY_BYTES = 2048;

/** How often sockets are pinged, and their people checked again (the event stream's interval). */
export const RELAY_KEEPALIVE_MS = 25_000;

export class RelayError extends Error {
  override name = "RelayError";
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface Ticket {
  app: string;
  user: number;
  session: string;
  group: string;
  expiresAt: number;
}

interface Connection {
  id: string;
  app: string;
  ws: WebSocketConnection;
  /** Set by the first valid ticket: every later one must name the same person and session. */
  user?: number;
  session?: string;
  /** Its groups, and since when. */
  groups: Map<string, number>;
  tokens: number;
  refilledAt: number;
  /** When it was last told it is over its rate (told at most once a second). */
  toldAt: number;
  admitTimer?: NodeJS.Timeout;
}

/** A connection in a group, as pages and the app's code see it. */
export interface RelayPeer {
  user: number;
  conn: string;
  since: number;
}

export interface RelayDeps {
  /** The limits now (the config's, which a reload may change). */
  limits: () => RelayLimits;
  events: Logger;
  /** Whether a session may still open the app (and the app is still served). */
  alive: (app: string, session: string) => Promise<boolean>;
  now?: () => number;
  keepAliveMs?: number;
  metrics?: MetricsRegistry;
}

interface Bucket {
  tokens: number;
  at: number;
}

/** Counts, for status and the load test. */
export interface RelayStats {
  connections: number;
  groups: number;
  tickets: number;
  messages: number;
  bytes: number;
}

/** A delivery's charge against the bytes-a-second budgets. */
function deliveryCost(text: string): number {
  return Math.max(MIN_DELIVERY_BYTES, Buffer.byteLength(text));
}

export class Relay {
  readonly #deps: RelayDeps;
  readonly #now: () => number;
  readonly #tickets = new Map<string, Ticket>();
  readonly #connections = new Map<string, Connection>();
  /** Connections by app and group (`app\0group`). */
  readonly #groups = new Map<string, Set<Connection>>();
  readonly #admissions = new Map<string, { count: number; start: number }>();
  readonly #appBytes = new Map<string, Bucket>();
  #botBytes: Bucket;
  #timer: NodeJS.Timeout | undefined;
  #closed = false;
  #messages = 0;
  #bytes = 0;
  readonly #metrics:
    | {
        messages: Counter;
        bytes: Counter;
        admissions: Counter;
        refusals: Counter;
        closures: Counter;
      }
    | undefined;

  constructor(deps: RelayDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#botBytes = { tokens: deps.limits().botBytesPerSecond, at: this.#now() };
    const r = deps.metrics;
    this.#metrics =
      r === undefined
        ? undefined
        : {
            messages: r.counter({
              name: "teleclaude.relay.messages",
              description: "Messages the app rooms' relay delivered, by app",
              unit: "{message}",
            }),
            bytes: r.counter({
              name: "teleclaude.relay.bytes",
              description: "Bytes the app rooms' relay delivered, by app",
              unit: "By",
            }),
            admissions: r.counter({
              name: "teleclaude.relay.admissions",
              description: "Connections admitted to a group, by app",
              unit: "{admission}",
            }),
            refusals: r.counter({
              name: "teleclaude.relay.refusals",
              description: "Pages' messages the relay refused, by app and reason",
              unit: "{message}",
            }),
            closures: r.counter({
              name: "teleclaude.relay.closures",
              description: "Relay sockets closed, by reason",
              unit: "{socket}",
            }),
          };
    r?.gauge(
      {
        name: "teleclaude.relay.connections",
        description: "Open relay sockets",
        unit: "{socket}",
      },
      () => this.#connections.size,
    );
    this.#timer = setInterval(() => this.#keepAlive(), deps.keepAliveMs ?? RELAY_KEEPALIVE_MS);
    this.#timer.unref?.();
  }

  get #limits(): RelayLimits {
    return this.#deps.limits();
  }

  stats(): RelayStats {
    return {
      connections: this.#connections.size,
      groups: this.#groups.size,
      tickets: this.#tickets.size,
      messages: this.#messages,
      bytes: this.#bytes,
    };
  }

  /**
   * A ticket for a person's session to join a group of an app: random, single
   * use, good for `ticketTtlMs`. The caller has checked that the person may
   * open the app; the relay holds the ticket in memory only.
   */
  admit(ticket: Omit<Ticket, "expiresAt">): { ticket: string; expiresAt: number } {
    if (this.#closed) {
      throw new RelayError("unavailable", "the relay is shutting down");
    }
    if (!GROUP_NAME.test(ticket.group)) {
      throw new RelayError(
        "bad_request",
        "a group is 1-64 of a-z, 0-9 and -, starting with a letter or digit",
      );
    }
    const now = this.#now();
    const key = `${ticket.app}\0${ticket.user}`;
    const seen = this.#admissions.get(key);
    if (seen === undefined || now - seen.start >= 60_000) {
      if (this.#admissions.size > 10_000) {
        this.#admissions.clear();
      }
      this.#admissions.set(key, { count: 1, start: now });
    } else if (++seen.count > this.#limits.admissionsPerMinute) {
      this.#refused(ticket.app, "admissions");
      throw new RelayError("rate_limited", "too many admissions for this person: try again later");
    }
    if (this.#tickets.size > 1000) {
      for (const [id, held] of this.#tickets) {
        if (held.expiresAt <= now) {
          this.#tickets.delete(id);
        }
      }
    }
    const id = randomBytes(24).toString("base64url");
    const expiresAt = now + this.#limits.ticketTtlMs;
    this.#tickets.set(id, { ...ticket, expiresAt });
    return { ticket: id, expiresAt };
  }

  /** Takes an upgraded socket of an app; it signs in with its first message (a ticket). */
  accept(socket: Duplex, head: Buffer, app: string): void {
    const id = `c${randomBytes(6).toString("base64url")}`;
    const now = this.#now();
    const connection: Connection = {
      id,
      app,
      groups: new Map(),
      tokens: this.#limits.burst,
      refilledAt: now,
      toldAt: 0,
      // Set just below: the socket's events need the connection.
      ws: undefined as unknown as WebSocketConnection,
    };
    connection.ws = new WebSocketConnection(socket, head, {
      maxMessageBytes: this.#limits.maxMessageBytes,
      maxBufferedBytes: this.#limits.sendBufferBytes,
      onText: (text) => this.#receive(connection, text),
      onClose: (code, reason) => this.#gone(connection, code, reason),
    });
    this.#connections.set(id, connection);
    connection.admitTimer = setTimeout(() => {
      if (connection.user === undefined) {
        this.#close(connection, CLOSE.unauthorized, "no ticket");
      }
    }, this.#limits.admitTimeoutMs);
    connection.admitTimer.unref?.();
    if (this.#closed) {
      this.#close(connection, CLOSE.restart, "restart");
    }
  }

  /** Closes a person's connections to a group (or all the group's), with `evicted`. */
  evict(app: string, group: string, user?: number): number {
    let count = 0;
    for (const connection of [...(this.#groups.get(`${app}\0${group}`) ?? [])]) {
      if (user === undefined || connection.user === user) {
        this.#leave(connection, group, "evicted");
        count += 1;
      }
    }
    return count;
  }

  /** An app's connections (in one group, or all), for a lobby. */
  connections(app: string, group?: string): (RelayPeer & { group: string })[] {
    const out: (RelayPeer & { group: string })[] = [];
    for (const [key, members] of this.#groups) {
      const [owner, name] = key.split("\0") as [string, string];
      if (owner !== app || (group !== undefined && name !== group)) {
        continue;
      }
      for (const connection of members) {
        out.push({
          group: name,
          user: connection.user as number,
          conn: connection.id,
          since: connection.groups.get(name) as number,
        });
      }
    }
    return out;
  }

  /** A message from the app's own code (`from: {app: true}`): to the group, one person, or one connection. */
  sendAsApp(
    app: string,
    group: string,
    data: unknown,
    target: { to?: number; conn?: string } = {},
  ): number {
    const members = this.#groups.get(`${app}\0${group}`);
    if (members === undefined) {
      return 0;
    }
    const text = JSON.stringify({ t: "msg", group, from: { app: true }, d: data ?? null });
    if (Buffer.byteLength(text) > this.#limits.maxMessageBytes) {
      throw new RelayError(
        "too_large",
        `the message is over ${this.#limits.maxMessageBytes} bytes`,
      );
    }
    const targets = [...members].filter(
      (connection) =>
        (target.to === undefined || connection.user === target.to) &&
        (target.conn === undefined || connection.id === target.conn),
    );
    if (!this.#spend(app, deliveryCost(text) * targets.length)) {
      throw new RelayError("rate_limited", "the relay is over its rate for this app");
    }
    this.#deliver(app, targets, text);
    return targets.length;
  }

  /** Closes an app's sockets (discarded, moved): `access`. */
  closeApp(app: string): void {
    for (const connection of [...this.#connections.values()]) {
      if (connection.app === app) {
        this.#closeAll(connection, "access", CLOSE.access);
      }
    }
  }

  /** Checks the people of an app's sockets (or all) again; those who lost access are closed. */
  async recheck(app?: string): Promise<void> {
    const checks = new Map<string, Promise<boolean>>();
    await Promise.all(
      [...this.#connections.values()]
        .filter((connection) => app === undefined || connection.app === app)
        .map(async (connection) => {
          if (connection.session === undefined) {
            return;
          }
          const key = `${connection.app}\0${connection.session}`;
          let check = checks.get(key);
          if (check === undefined) {
            check = this.#deps.alive(connection.app, connection.session).catch(() => false);
            checks.set(key, check);
          }
          if (!(await check)) {
            this.#closeAll(connection, "access", CLOSE.access);
          }
        }),
    );
  }

  /** The switchboard stops: every socket closes with `restart`, and nothing more is taken. */
  close(): void {
    this.#closed = true;
    clearInterval(this.#timer);
    for (const connection of [...this.#connections.values()]) {
      this.#closeAll(connection, "restart", CLOSE.restart);
    }
    this.#tickets.clear();
  }

  #keepAlive(): void {
    for (const connection of [...this.#connections.values()]) {
      if (connection.ws.pendingPings > 0) {
        // No pong since the last ping: the peer is gone.
        this.#count("closures", { reason: "timeout" });
        connection.ws.terminate(CLOSE.timeout, "no pong");
        continue;
      }
      connection.ws.ping();
    }
    void this.recheck();
  }

  #receive(connection: Connection, text: string): void {
    if (!this.#take(connection)) {
      this.#refused(connection.app, "rate_limited");
      const now = this.#now();
      if (now - connection.toldAt >= 1000) {
        connection.toldAt = now;
        this.#reply(connection, { t: "error", code: "rate_limited" });
      }
      return;
    }
    let envelope: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("not an object");
      }
      envelope = parsed as Record<string, unknown>;
    } catch {
      this.#refuse(connection, "bad_request", undefined, connection.user === undefined);
      return;
    }
    if (connection.user === undefined && envelope.t !== "admit") {
      // The first message is a ticket, or the socket goes.
      this.#refuse(connection, "not_admitted", undefined, true);
      return;
    }
    switch (envelope.t) {
      case "admit":
        this.#admitSocket(connection, envelope.ticket);
        return;
      case "leave": {
        const group = typeof envelope.group === "string" ? envelope.group : "";
        if (!connection.groups.has(group)) {
          this.#refuse(connection, "not_admitted", group);
          return;
        }
        this.#leave(connection, group, "left");
        return;
      }
      case "send":
        this.#send(connection, envelope);
        return;
      default:
        this.#refuse(connection, "bad_request");
    }
  }

  #admitSocket(connection: Connection, raw: unknown): void {
    const first = connection.user === undefined;
    const ticket = typeof raw === "string" ? this.#tickets.get(raw) : undefined;
    if (typeof raw === "string") {
      // Single use, whatever comes of it.
      this.#tickets.delete(raw);
    }
    const now = this.#now();
    if (
      ticket === undefined ||
      ticket.expiresAt <= now ||
      ticket.app !== connection.app ||
      (!first && (ticket.user !== connection.user || ticket.session !== connection.session))
    ) {
      this.#refuse(connection, "bad_ticket", undefined, first);
      return;
    }
    if (first) {
      const open = [...this.#connections.values()].filter(
        (other) => other.app === connection.app && other.user === ticket.user,
      ).length;
      if (open >= this.#limits.socketsPerPerson) {
        this.#refused(connection.app, "too_many");
        this.#reply(connection, { t: "error", code: "too_many" });
        this.#close(connection, CLOSE.policy, "too many sockets");
        return;
      }
      connection.user = ticket.user;
      connection.session = ticket.session;
      clearTimeout(connection.admitTimer);
    }
    const key = `${connection.app}\0${ticket.group}`;
    let members = this.#groups.get(key);
    if (!connection.groups.has(ticket.group)) {
      if (connection.groups.size >= this.#limits.groupsPerSocket) {
        this.#refuse(connection, "too_many", ticket.group);
        return;
      }
      if ((members?.size ?? 0) >= this.#limits.connectionsPerGroup) {
        this.#refuse(connection, "full", ticket.group);
        return;
      }
      if (members === undefined) {
        members = new Set();
        this.#groups.set(key, members);
      }
      members.add(connection);
      connection.groups.set(ticket.group, now);
      this.#count("admissions", { app: connection.app });
      this.#deps.events.info("apps.relay_admitted", "a page joined a relay group", {
        app: connection.app,
        group: ticket.group,
        connections: members.size,
      });
    }
    const peers = this.#peers(members as Set<Connection>, ticket.group);
    this.#reply(connection, {
      t: "admitted",
      group: ticket.group,
      conn: connection.id,
      user: connection.user,
      connections: peers,
      limits: {
        maxMessageBytes: this.#limits.maxMessageBytes,
        rate: this.#limits.rate,
        burst: this.#limits.burst,
      },
    });
    this.#presence(connection.app, ticket.group, connection, { joined: connection });
  }

  #send(connection: Connection, envelope: Record<string, unknown>): void {
    const group = typeof envelope.group === "string" ? envelope.group : "";
    if (!connection.groups.has(group)) {
      this.#refuse(connection, "not_admitted", group);
      return;
    }
    const to = envelope.to;
    const conn = envelope.conn;
    if (
      (to !== undefined && (typeof to !== "number" || !Number.isSafeInteger(to))) ||
      (conn !== undefined && typeof conn !== "string") ||
      !("d" in envelope)
    ) {
      this.#refuse(connection, "bad_request", group);
      return;
    }
    const members = this.#groups.get(`${connection.app}\0${group}`) as Set<Connection>;
    const targets = [...members].filter(
      (other) =>
        other !== connection &&
        (to === undefined || other.user === to) &&
        (conn === undefined || other.id === conn),
    );
    if ((to !== undefined || conn !== undefined) && targets.length === 0) {
      this.#refuse(connection, "no_target", group);
      return;
    }
    // `from` is the switchboard's, never the sender's say; `d` goes as it came.
    const text = JSON.stringify({
      t: "msg",
      group,
      from: { user: connection.user, conn: connection.id },
      d: envelope.d,
    });
    if (!this.#spend(connection.app, deliveryCost(text) * targets.length)) {
      this.#refuse(connection, "rate_limited", group);
      return;
    }
    this.#deliver(connection.app, targets, text);
  }

  #deliver(app: string, targets: Connection[], text: string): void {
    const bytes = Buffer.byteLength(text);
    for (const target of targets) {
      const sent = target.ws.send(text);
      if (sent === "closed") {
        continue;
      }
      this.#messages += 1;
      this.#bytes += bytes;
      if (sent === "slow") {
        // No silent gaps: a receiver that can't keep up is closed, and rejoins.
        this.#closeAll(target, "slow", CLOSE.slow);
      }
    }
    this.#count("messages", { app }, targets.length);
    this.#count("bytes", { app }, bytes * targets.length);
  }

  /** Takes a message from a connection's bucket; false when it is over its rate. */
  #take(connection: Connection): boolean {
    const now = this.#now();
    const { rate, burst } = this.#limits;
    connection.tokens = Math.min(
      burst,
      connection.tokens + ((now - connection.refilledAt) / 1000) * rate,
    );
    connection.refilledAt = now;
    if (connection.tokens < 1) {
      return false;
    }
    connection.tokens -= 1;
    return true;
  }

  /** Spends delivery bytes from the app's and the bot's buckets (a second's worth each). */
  #spend(app: string, bytes: number): boolean {
    const now = this.#now();
    const refill = (bucket: Bucket, perSecond: number) => {
      bucket.tokens = Math.min(perSecond, bucket.tokens + ((now - bucket.at) / 1000) * perSecond);
      bucket.at = now;
    };
    let appBucket = this.#appBytes.get(app);
    if (appBucket === undefined) {
      appBucket = { tokens: this.#limits.appBytesPerSecond, at: now };
      this.#appBytes.set(app, appBucket);
    }
    refill(appBucket, this.#limits.appBytesPerSecond);
    refill(this.#botBytes, this.#limits.botBytesPerSecond);
    if (appBucket.tokens < bytes || this.#botBytes.tokens < bytes) {
      return false;
    }
    appBucket.tokens -= bytes;
    this.#botBytes.tokens -= bytes;
    return true;
  }

  #leave(connection: Connection, group: string, reason: string): void {
    if (!connection.groups.delete(group)) {
      return;
    }
    const key = `${connection.app}\0${group}`;
    const members = this.#groups.get(key);
    members?.delete(connection);
    if (members !== undefined && members.size === 0) {
      this.#groups.delete(key);
    }
    this.#reply(connection, { t: "closed", group, reason });
    this.#presence(connection.app, group, undefined, { left: connection });
  }

  /** Closes a connection's groups with a reason, then the socket. */
  #closeAll(connection: Connection, reason: string, code: number): void {
    for (const group of [...connection.groups.keys()]) {
      this.#leave(connection, group, reason);
    }
    this.#close(connection, code, reason);
  }

  #close(connection: Connection, code: number, reason: string): void {
    if (connection.ws.open) {
      this.#count("closures", { reason });
    }
    connection.ws.close(code, reason);
  }

  /** The socket is gone: its groups hear it left. */
  #gone(connection: Connection, code: number, _reason: string): void {
    clearTimeout(connection.admitTimer);
    this.#connections.delete(connection.id);
    for (const group of [...connection.groups.keys()]) {
      connection.groups.delete(group);
      const key = `${connection.app}\0${group}`;
      const members = this.#groups.get(key);
      members?.delete(connection);
      if (members !== undefined && members.size === 0) {
        this.#groups.delete(key);
      }
      this.#presence(connection.app, group, undefined, { left: connection });
    }
    if (code === 1006) {
      this.#count("closures", { reason: "dropped" });
    }
  }

  #peers(members: Set<Connection>, group: string): RelayPeer[] {
    return [...members].map((member) => ({
      user: member.user as number,
      conn: member.id,
      since: member.groups.get(group) as number,
    }));
  }

  /** Tells a group's other connections who is in it now. */
  #presence(
    app: string,
    group: string,
    except: Connection | undefined,
    change: { joined?: Connection; left?: Connection },
  ): void {
    const members = this.#groups.get(`${app}\0${group}`);
    if (members === undefined) {
      return;
    }
    const who = change.joined ?? change.left;
    const text = JSON.stringify({
      t: "presence",
      group,
      connections: this.#peers(members, group),
      ...(change.joined !== undefined && { joined: { user: who?.user, conn: who?.id } }),
      ...(change.left !== undefined && { left: { user: who?.user, conn: who?.id } }),
    });
    for (const member of [...members]) {
      if (member !== except && member.ws.send(text) === "slow") {
        this.#closeAll(member, "slow", CLOSE.slow);
      }
    }
  }

  #reply(connection: Connection, message: Record<string, unknown>): void {
    if (connection.ws.send(JSON.stringify(message)) === "slow") {
      this.#closeAll(connection, "slow", CLOSE.slow);
    }
  }

  /** Refuses a page's message: an error frame, and on a socket not signed in yet, the end of it. */
  #refuse(connection: Connection, code: string, group?: string, fatal = false): void {
    this.#refused(connection.app, code);
    this.#reply(connection, { t: "error", code, ...(group !== undefined && { group }) });
    if (fatal) {
      this.#close(connection, CLOSE.unauthorized, code);
    }
  }

  #refused(app: string, reason: string): void {
    this.#count("refusals", { app, reason });
  }

  #count(
    name: "messages" | "bytes" | "admissions" | "refusals" | "closures",
    attributes: Record<string, string>,
    value = 1,
  ): void {
    if (value > 0) {
      this.#metrics?.[name].add(value, attributes);
    }
  }
}
