import type { DetachReason, SessionEvent } from "../shared/protocol.js";
import { hasHeadroom, type UsageReading, untilText } from "./limits.js";
import type { NoticeKind } from "./notices.js";

/**
 * Session registry and attachment: the sidecar's sole authority over which
 * sessions talk to the Telegram owner.
 *
 * Several sessions can be attached at once (#225, step 2). They are kept in
 * the order they attached, except that the first is always the front desk,
 * which gets every update that is not routed to a particular session. A
 * session attaching never detaches another one, except the one it replaces
 * on purpose (the same identity taken over); taking over the front desk
 * (`front`) only moves a session to the head.
 *
 * Choosing the front desk (#225, step 5): a session may declare itself
 * front-desk capable. The front desk is picked among the attached, capable
 * sessions when there is none and when the current one leaves; a capable
 * session attaching while one that is not capable stands in takes the role.
 * Without any capable session the oldest attached stands in, as before. The
 * role never switches back by itself: a former front desk that returns is an
 * ordinary session until it is picked again, or the owner chooses it
 * (`/frontdesk`, {@link Attachments.makeFront}). The owner's choice outlives
 * a reconnect: the server keeps it and gives the role back when the chosen
 * session attaches again by itself (see SidecarServer).
 *
 * Sessions of other OS users (the shared socket, #225 step 12) never take the
 * role by themselves: not as a stand-in, not as the oldest, not on failover.
 * Only the owner's `/frontdesk` gives it to one, and it keeps it only while it
 * holds it. With only such sessions attached there is no front desk.
 *
 * Pure state, no I/O. Every operation returns the effects it implies (events
 * for connected bridges, notices for the owner) and the caller delivers them.
 * Registrations are keyed by connection, so attachment always belongs to a
 * live bridge connection; when that connection goes away, so does attachment.
 */

/** Identifies one bridge connection to the sidecar. */
export type ConnectionId = number;

export type Effect =
  | { kind: "session"; connection: ConnectionId; event: SessionEvent }
  /**
   * A notice for the owner; `notice` picks how it is sent (see NOTICE_POLICY).
   * `why` is set when the front desk moved with it: the reason alone, for
   * the sessions told about the move.
   */
  | { kind: "owner"; notice: NoticeKind; text: string; why?: string };

export interface Registration {
  connection: ConnectionId;
  sessionId: string;
  label: string;
}

/** An attached session, as {@link Attachments.attachedAll} lists them. */
export interface AttachedRegistration extends Registration {
  /** When it attached, ms since epoch. */
  attachedAt: number;
}

/**
 * Picks the front desk among the capable candidates (attached sessions, in
 * attach order); returns the session id of one of them. The default takes the
 * oldest. The candidates come in order of preference: those with headroom
 * (not out of usage limits), least used first, then the rest (#225, step 6).
 */
export type FrontDeskPicker = (candidates: readonly AttachedRegistration[]) => string | undefined;

export type MakeFrontResult =
  | { ok: true; changed: false; effects: [] }
  | { ok: true; changed: true; previous?: Registration; effects: Effect[] }
  | { ok: false; error: "not-attached"; effects: [] };

export type AttachResult =
  | { ok: true; effects: Effect[] }
  | { ok: false; error: "not-registered"; effects: [] };

export interface AttachOptions {
  /**
   * Attaching again by itself (after a sidecar restart, or a resume): the
   * owner is told it reconnected rather than attached.
   */
  ifUnattached?: boolean;
  /** Make it the front desk: it goes to the head of the order. */
  front?: boolean;
  /**
   * The session it replaces on purpose (the same identity taken over): that
   * one is detached, and the new one takes its place in the order.
   */
  replacing?: string;
  /** When it attached, ms since epoch (defaults to now). */
  at?: number;
  /** Whether it declared itself front-desk capable (unchanged when left out). */
  capable?: boolean;
}

export interface Status {
  registered: boolean;
  attached: boolean;
  /** Label of the front desk (the oldest attached session), if any session is attached. */
  attachedLabel?: string;
}

interface Entry {
  connection: ConnectionId;
  at: number;
}

export class Attachments {
  readonly #byConnection = new Map<ConnectionId, Registration>();
  readonly #bySession = new Map<string, ConnectionId>();
  /** Attached connections, oldest first, except the first, which is the front desk. */
  readonly #attached: Entry[] = [];
  /** Connections that declared themselves front-desk capable. */
  readonly #capable = new Set<ConnectionId>();
  /** Connections of other OS users' sessions (the shared socket). */
  readonly #foreign = new Set<ConnectionId>();
  /** Other users' sessions the owner made the front desk (`/frontdesk`), while they hold it. */
  readonly #chosen = new Set<ConnectionId>();
  readonly #pick: FrontDeskPicker;
  /** The latest usage reading of each connection that reported one (#225, step 6). */
  readonly #readings = new Map<ConnectionId, UsageReading>();
  readonly #now: () => number;
  readonly #timeZone: string | undefined;
  /** A session's name as `sessions` shows it, when known; else its label is used. */
  readonly #nameOf: (sessionId: string) => string | undefined;

  constructor(
    options: {
      pick?: FrontDeskPicker;
      now?: () => number;
      timeZone?: string;
      nameOf?: (sessionId: string) => string | undefined;
    } = {},
  ) {
    this.#pick = options.pick ?? ((candidates) => candidates[0]?.sessionId);
    this.#nameOf = options.nameOf ?? (() => undefined);
    this.#now = options.now ?? Date.now;
    this.#timeZone = options.timeZone;
  }

  /**
   * Registers a bridge connection for a session. A newer registration for the
   * same session replaces the older one; if the older one was attached, the
   * attachment is cleared, not inherited.
   */
  register(
    connection: ConnectionId,
    sessionId: string,
    label: string,
    options: { foreign?: boolean } = {},
  ): Effect[] {
    if (this.#byConnection.has(connection)) {
      throw new Error(`connection ${connection} is already registered`);
    }
    const effects: Effect[] = [];
    const previous = this.#bySession.get(sessionId);
    if (previous !== undefined) {
      effects.push(...this.#remove(previous, "replaced"));
    }
    this.#byConnection.set(connection, { connection, sessionId, label });
    this.#bySession.set(sessionId, connection);
    if (options.foreign === true) {
      this.#foreign.add(connection);
    }
    return effects;
  }

  /** Forgets a connection that closed. Clears its attachment if it had one. */
  unregister(connection: ConnectionId): Effect[] {
    return this.#byConnection.has(connection) ? this.#remove(connection) : [];
  }

  /**
   * Attaches a session alongside the ones already attached: last in the
   * order, or first with `front`. Attaching an attached session does nothing,
   * unless `front` moves it to the head.
   */
  attach(sessionId: string, options: AttachOptions = {}): AttachResult {
    const connection = this.#bySession.get(sessionId);
    if (connection === undefined) {
      return { ok: false, error: "not-registered", effects: [] };
    }
    if (options.capable !== undefined) {
      this.#setCapableFlag(connection, options.capable);
    }
    const label = this.#label(connection);
    const index = this.#index(connection);
    if (index >= 0) {
      if (options.front !== true || index === 0 || !this.#eligible(connection)) {
        return { ok: true, effects: [] };
      }
      this.#toHead(index);
      return { ok: true, effects: [this.#switched(connection, "taken over")] };
    }
    const effects: Effect[] = [];
    const entry: Entry = { connection, at: options.at ?? Date.now() };
    const replaced =
      options.replacing === undefined ? undefined : this.#bySession.get(options.replacing);
    const replacedIndex = replaced === undefined ? -1 : this.#index(replaced);
    const head = this.#attached[0]?.connection;
    const front = this.#frontConnection();
    const eligible = this.#eligible(connection);
    let standIn: ConnectionId | undefined;
    let limitedFront: ConnectionId | undefined;
    /** Why it took the role on attaching, when it took it from another session. */
    let took: string | undefined;
    if (replaced !== undefined && replacedIndex >= 0) {
      // It takes the replaced session's place, front desk included (the
      // owner's choice of it carries over: it is the same identity).
      this.#attached.splice(replacedIndex, 1, entry);
      if (this.#chosen.delete(replaced)) {
        this.#chosen.add(connection);
      }
      effects.push(this.#detachedEvent(replaced, "taken-over", label));
      if (replacedIndex === 0) {
        took = `it took over ${this.#label(replaced)}`;
      }
    } else if (options.front === true && eligible) {
      this.#attached.unshift(entry);
      if (head !== undefined) {
        took = "taken over";
      }
    } else if (head !== undefined && front === undefined && eligible) {
      // Only other users' sessions are attached: the owner's takes the role.
      this.#attached.unshift(entry);
      took = "only other OS users' sessions were attached";
    } else if (
      front !== undefined &&
      eligible &&
      !this.#capable.has(front) &&
      this.#capable.has(connection)
    ) {
      // A capable session takes the role from one standing in for want of any.
      this.#attached.unshift(entry);
      standIn = front;
    } else if (
      front !== undefined &&
      eligible &&
      this.#capable.has(connection) &&
      !this.#headroom(front) &&
      this.#headroom(connection)
    ) {
      // A capable session with headroom takes the role from one out of limits.
      this.#attached.unshift(entry);
      limitedFront = front;
    } else {
      this.#attached.push(entry);
    }
    effects.push({ kind: "session", connection, event: { type: "attached" } });
    const note =
      standIn === undefined && limitedFront === undefined ? this.#frontDeskNote(connection) : "";
    effects.push(
      options.ifUnattached === true
        ? {
            kind: "owner",
            notice: "reattached",
            text: `Attached to ${label} (reconnected).${note}`,
            ...(took !== undefined && { why: took }),
          }
        : {
            kind: "owner",
            notice: "attached",
            text: `Attached to ${label}.${note}`,
            ...(took !== undefined && { why: took }),
          },
    );
    if (standIn !== undefined) {
      effects.push(this.#switched(connection, `${this.#label(standIn)} was standing in`));
    }
    if (limitedFront !== undefined) {
      effects.push(this.#switched(connection, this.#outOfLimits(limitedFront)));
    }
    return { ok: true, effects };
  }

  /**
   * The owner's choice (`/frontdesk`): makes an attached session the front
   * desk. Watches stay where they are; the caller offers to carry them over.
   * `why` is the reason the owner is told (the choice restored after the
   * session reconnected says so).
   */
  makeFront(sessionId: string, why = "the owner's /frontdesk"): MakeFrontResult {
    const connection = this.#bySession.get(sessionId);
    const index = connection === undefined ? -1 : this.#index(connection);
    if (connection === undefined || index < 0) {
      return { ok: false, error: "not-attached", effects: [] };
    }
    if (index === 0) {
      return { ok: true, changed: false, effects: [] };
    }
    const first = this.#frontConnection();
    const previous = first === undefined ? undefined : this.#byConnection.get(first);
    if (this.#foreign.has(connection)) {
      // The one way another user's session gets the role.
      this.#chosen.add(connection);
    }
    this.#toHead(index);
    return {
      ok: true,
      changed: true,
      ...(previous !== undefined && { previous }),
      effects: [this.#switched(connection, why)],
    };
  }

  /**
   * A session declares (or stops declaring) itself front-desk capable. A
   * capable session takes the role from a stand-in that is not; a front desk
   * that stops being capable hands it to a capable one, if one is attached.
   */
  setCapable(sessionId: string, capable: boolean): Effect[] {
    const connection = this.#bySession.get(sessionId);
    if (connection === undefined || this.#capable.has(connection) === capable) {
      return [];
    }
    this.#setCapableFlag(connection, capable);
    const index = this.#index(connection);
    const front = this.#frontConnection();
    if (index < 0 || front === undefined) {
      return [];
    }
    if (capable && index > 0 && !this.#capable.has(front) && this.#eligible(connection)) {
      this.#toHead(index);
      return [this.#switched(connection, `${this.#label(front)} was standing in`)];
    }
    if (!capable && index === 0) {
      const rest = this.#attached.slice(1).filter((entry) => this.#capable.has(entry.connection));
      const next = this.#pickFrom(rest, true);
      if (next !== undefined) {
        this.#toHead(this.#index(next));
        return [this.#switched(next, `${this.#label(connection)} is no longer capable`)];
      }
    }
    return [];
  }

  /**
   * A session's usage reading (#225, step 6). When the front desk is out of
   * limits, the role fails over to a capable session with headroom; when none
   * has any, the owner is told messages are held. Nothing switches back when
   * a limit lifts.
   */
  setUsage(sessionId: string, reading: UsageReading): Effect[] {
    const connection = this.#bySession.get(sessionId);
    if (connection === undefined) {
      return [];
    }
    const before = this.#readings.get(connection);
    this.#readings.set(connection, reading);
    const front = this.#frontConnection();
    if (front === undefined || this.#index(connection) < 0 || this.#headroom(front)) {
      return [];
    }
    // The same limit again from the front desk: the owner was told already.
    const wasLimited = !hasHeadroom(before, this.#now());
    if (connection === front && wasLimited && before?.resetsAt === reading.resetsAt) {
      return [];
    }
    // Another session still out of limits changes nothing.
    if (connection !== front && !this.#headroom(connection)) {
      return [];
    }
    return this.failOver();
  }

  /**
   * When the front desk is out of limits: hands the role to a capable session
   * with headroom, or says messages are held when none has any. Also run when
   * a limit lifts, so a session whose limit lifted first takes over.
   */
  failOver(): Effect[] {
    const front = this.#frontConnection();
    if (front === undefined || this.#headroom(front)) {
      return [];
    }
    const rest = this.#attached
      .slice(1)
      .filter((entry) => this.#capable.has(entry.connection) && this.#headroom(entry.connection));
    const next = this.#pickFrom(rest, true);
    if (next !== undefined) {
      this.#toHead(this.#index(next));
      return [this.#switched(next, this.#outOfLimits(front))];
    }
    return [
      {
        kind: "owner",
        notice: "front-desk",
        text: `No front desk: messages are held (${this.#outOfLimits(front)}).`,
      },
    ];
  }

  /** The latest usage reading of a session, if it reported one. */
  usage(sessionId: string): UsageReading | undefined {
    const connection = this.#bySession.get(sessionId);
    return connection === undefined ? undefined : this.#readings.get(connection);
  }

  /** Whether a session can take messages: it is not out of usage limits. */
  hasHeadroom(sessionId: string): boolean {
    const connection = this.#bySession.get(sessionId);
    return connection === undefined || this.#headroom(connection);
  }

  /** Whether the front desk is out of limits now (messages to it are held). */
  frontLimited(): boolean {
    const front = this.#frontConnection();
    return front !== undefined && !this.#headroom(front);
  }

  /** The earliest time an attached session's limit lifts, for a timer. */
  nextReset(): number | undefined {
    const now = this.#now();
    let next: number | undefined;
    for (const { connection } of this.#attached) {
      const reading = this.#readings.get(connection);
      const at = reading?.limited === true ? reading.resetsAt : undefined;
      if (at !== undefined && at > now && (next === undefined || at < next)) {
        next = at;
      }
    }
    return next;
  }

  /** Whether a session declared itself front-desk capable. */
  isCapable(sessionId: string): boolean {
    const connection = this.#bySession.get(sessionId);
    return connection !== undefined && this.#capable.has(connection);
  }

  /** Detaches a session if it is attached; otherwise does nothing. */
  detach(sessionId: string): Effect[] {
    const connection = this.#bySession.get(sessionId);
    const index = connection === undefined ? -1 : this.#index(connection);
    if (connection === undefined || index < 0) {
      return [];
    }
    this.#attached.splice(index, 1);
    return [
      this.#detachedEvent(connection, "requested"),
      this.#leftNotice(connection, index, "detached"),
    ];
  }

  /** Whether a session may act for the bot: any attached session may. */
  canSend(sessionId: string): boolean {
    const connection = this.#bySession.get(sessionId);
    return connection !== undefined && this.#index(connection) >= 0;
  }

  /**
   * The front desk, which gets every unrouted update; none while only other
   * users' sessions (that the owner did not choose) are attached.
   */
  get attached(): Registration | undefined {
    const front = this.#frontConnection();
    return front === undefined ? undefined : this.#byConnection.get(front);
  }

  /** Whether sessions are attached but none may be the front desk (only other users'). */
  get noFrontDesk(): boolean {
    return this.#attached.length > 0 && this.#frontConnection() === undefined;
  }

  /** Whether a session is another OS user's (registered from the shared socket). */
  isForeign(sessionId: string): boolean {
    const connection = this.#bySession.get(sessionId);
    return connection !== undefined && this.#foreign.has(connection);
  }

  /** Every attached session, oldest first (the first is the front desk). */
  attachedAll(): AttachedRegistration[] {
    const all: AttachedRegistration[] = [];
    for (const { connection, at } of this.#attached) {
      const registration = this.#byConnection.get(connection);
      if (registration !== undefined) {
        all.push({ ...registration, attachedAt: at });
      }
    }
    return all;
  }

  /** The registration of an attached session; undefined when it is not attached. */
  attachedSession(sessionId: string): Registration | undefined {
    return this.canSend(sessionId) ? this.bySession(sessionId) : undefined;
  }

  /** The registration of a connection, if it registered. */
  registration(connection: ConnectionId): Registration | undefined {
    return this.#byConnection.get(connection);
  }

  /** Every registered connection. */
  registrations(): Registration[] {
    return [...this.#byConnection.values()];
  }

  /** The registration of a session, if its bridge is connected. */
  bySession(sessionId: string): Registration | undefined {
    const connection = this.#bySession.get(sessionId);
    return connection === undefined ? undefined : this.#byConnection.get(connection);
  }

  /** Number of registered connections (for idle shutdown). */
  get size(): number {
    return this.#byConnection.size;
  }

  status(sessionId: string): Status {
    const attached = this.attached;
    return {
      registered: this.#bySession.has(sessionId),
      attached: this.canSend(sessionId),
      ...(attached && { attachedLabel: attached.label }),
    };
  }

  #index(connection: ConnectionId): number {
    return this.#attached.findIndex((entry) => entry.connection === connection);
  }

  /** What the owner is told about the front desk when a session attached (none when alone). */
  #frontDeskNote(connection: ConnectionId): string {
    const others = this.#attached.length - 1;
    const first = this.#frontConnection();
    if (first === undefined) {
      return this.#foreign.has(connection)
        ? " Sessions of other OS users don't take the front desk by themselves: messages are held."
        : "";
    }
    if (others === 0) {
      return "";
    }
    return first === connection
      ? ` It is the front desk; ${others} other session(s) attached.`
      : ` ${this.#label(first)} stays the front desk.`;
  }

  /**
   * The owner's notice about a session that left from `index` (already
   * removed); when it was the front desk, it picks the next one and says so.
   */
  #leftNotice(
    connection: ConnectionId,
    index: number,
    notice: "detached" | "disconnected",
  ): Effect {
    const label = this.#label(connection);
    if (index !== 0) {
      return { kind: "owner", notice, text: `${label} ${notice}.` };
    }
    this.#chosen.delete(connection);
    const next = this.#pickFrom(this.#attached);
    if (next === undefined) {
      if (this.#attached.length > 0) {
        return {
          kind: "owner",
          notice,
          text: `${label} ${notice}. No front desk: only sessions of other OS users are attached, and they don't take it by themselves; messages are held.`,
        };
      }
      // Only worth a word where sessions declare the role.
      const none = this.#capable.has(connection) ? " No front desk: no session is attached." : "";
      return { kind: "owner", notice, text: `${label} ${notice}.${none}` };
    }
    this.#toHead(this.#index(next));
    return {
      kind: "owner",
      notice,
      text: `Front desk is now ${this.#label(next)} (${label} ${notice}).`,
      why: `${label} ${notice}`,
    };
  }

  /**
   * The next front desk among `entries`: a capable one the picker chooses,
   * else (unless `capableOnly`) the oldest. Other users' sessions are never
   * picked: only the owner gives them the role.
   */
  #pickFrom(entries: readonly Entry[], capableOnly = false): ConnectionId | undefined {
    const owned = entries.filter((entry) => !this.#foreign.has(entry.connection));
    const candidates: AttachedRegistration[] = [];
    for (const { connection, at } of owned) {
      const registration = this.#byConnection.get(connection);
      if (registration !== undefined && this.#capable.has(connection)) {
        candidates.push({ ...registration, attachedAt: at });
      }
    }
    if (candidates.length > 0) {
      // With headroom first, least used first; the sort is stable, so attach order breaks ties.
      const rank = (candidate: AttachedRegistration) =>
        this.#headroom(candidate.connection)
          ? (this.#readings.get(candidate.connection)?.percentUsed ?? 0)
          : Number.POSITIVE_INFINITY;
      candidates.sort((a, b) => rank(a) - rank(b));
      const picked = this.#pick(candidates);
      const chosen =
        candidates.find((candidate) => candidate.sessionId === picked) ?? candidates[0];
      return chosen?.connection;
    }
    if (capableOnly) {
      return undefined;
    }
    let oldest: Entry | undefined;
    for (const entry of owned) {
      if (oldest === undefined || entry.at < oldest.at) {
        oldest = entry;
      }
    }
    return oldest?.connection;
  }

  /** Moves the entry at `index` to the head: it becomes the front desk. */
  #toHead(index: number): void {
    if (index <= 0) {
      return;
    }
    const [entry] = this.#attached.splice(index, 1);
    if (entry !== undefined) {
      const before = this.#attached[0]?.connection;
      if (before !== undefined) {
        // Another user's session the owner chose keeps the role only while it holds it.
        this.#chosen.delete(before);
      }
      this.#attached.unshift(entry);
    }
  }

  /** The front desk's connection: the head, unless it is another user's the owner did not choose. */
  #frontConnection(): ConnectionId | undefined {
    const head = this.#attached[0]?.connection;
    return head !== undefined && this.#eligible(head) ? head : undefined;
  }

  /** Whether a connection may hold the role: the owner's own, or another user's the owner chose. */
  #eligible(connection: ConnectionId): boolean {
    return !this.#foreign.has(connection) || this.#chosen.has(connection);
  }

  /** Whether a connection can take messages: not out of usage limits. */
  #headroom(connection: ConnectionId): boolean {
    return hasHeadroom(this.#readings.get(connection), this.#now());
  }

  /** "X is out of limits until 14:05". */
  #outOfLimits(connection: ConnectionId): string {
    const until = untilText(this.#readings.get(connection)?.resetsAt, this.#now(), this.#timeZone);
    return `${this.#label(connection)} is out of limits${until}`;
  }

  #setCapableFlag(connection: ConnectionId, capable: boolean): void {
    if (capable) {
      this.#capable.add(connection);
    } else {
      this.#capable.delete(connection);
    }
  }

  /** The owner's notice that the front desk moved to `connection`, and why. */
  #switched(connection: ConnectionId, why: string): Effect {
    return {
      kind: "owner",
      notice: "front-desk",
      text: `Front desk is now ${this.#label(connection)} (${why}).`,
      why,
    };
  }

  #remove(connection: ConnectionId, reason?: DetachReason): Effect[] {
    const registration = this.#byConnection.get(connection);
    if (registration === undefined) {
      return [];
    }
    const effects: Effect[] = [];
    const index = this.#index(connection);
    if (index >= 0) {
      this.#attached.splice(index, 1);
      // A replaced connection is still open and is told why; a closed one is not.
      if (reason !== undefined) {
        effects.push(this.#detachedEvent(connection, reason));
      }
      effects.push(this.#leftNotice(connection, index, "disconnected"));
    }
    this.#capable.delete(connection);
    this.#foreign.delete(connection);
    this.#chosen.delete(connection);
    this.#readings.delete(connection);
    this.#byConnection.delete(connection);
    if (this.#bySession.get(registration.sessionId) === connection) {
      this.#bySession.delete(registration.sessionId);
    }
    return effects;
  }

  #detachedEvent(connection: ConnectionId, reason: DetachReason, by?: string): Effect {
    return {
      kind: "session",
      connection,
      event: { type: "detached", reason, ...(by !== undefined && { by }) },
    };
  }

  /** How notices name a session: its name, else the label it registered with. */
  #label(connection: ConnectionId): string {
    const registration = this.#byConnection.get(connection);
    if (registration === undefined) {
      return "unknown session";
    }
    return this.#nameOf(registration.sessionId) ?? registration.label;
  }
}
