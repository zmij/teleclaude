import type { DetachReason, SessionEvent } from "../shared/protocol.js";
import type { NoticeKind } from "./notices.js";

/**
 * Session registry and attachment: the sidecar's sole authority over which
 * sessions talk to the Telegram owner.
 *
 * Several sessions can be attached at once (#225, step 2). They are kept in
 * the order they attached; the first is the front desk, which gets every
 * update that is not routed to a particular session. When it detaches, the
 * next oldest takes its place. A session attaching never detaches another
 * one, except the one it replaces on purpose (the same identity taken over);
 * taking over the front desk (`front`) only moves a session to the head.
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
  /** A notice for the owner; `notice` picks how it is sent (see NOTICE_POLICY). */
  | { kind: "owner"; notice: NoticeKind; text: string };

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
  /** Attached connections, oldest first: the first is the front desk. */
  readonly #attached: Entry[] = [];

  /**
   * Registers a bridge connection for a session. A newer registration for the
   * same session replaces the older one; if the older one was attached, the
   * attachment is cleared, not inherited.
   */
  register(connection: ConnectionId, sessionId: string, label: string): Effect[] {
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
    const label = this.#label(connection);
    const index = this.#index(connection);
    if (index >= 0) {
      if (options.front !== true || index === 0) {
        return { ok: true, effects: [] };
      }
      const [entry] = this.#attached.splice(index, 1);
      if (entry !== undefined) {
        this.#attached.unshift(entry);
      }
      return {
        ok: true,
        effects: [{ kind: "owner", notice: "attached", text: `${label} is now the front desk.` }],
      };
    }
    const effects: Effect[] = [];
    const entry: Entry = { connection, at: options.at ?? Date.now() };
    const replaced =
      options.replacing === undefined ? undefined : this.#bySession.get(options.replacing);
    const replacedIndex = replaced === undefined ? -1 : this.#index(replaced);
    if (replaced !== undefined && replacedIndex >= 0) {
      // It takes the replaced session's place, front desk included.
      this.#attached.splice(replacedIndex, 1, entry);
      effects.push(this.#detachedEvent(replaced, "taken-over", label));
    } else if (options.front === true) {
      this.#attached.unshift(entry);
    } else {
      this.#attached.push(entry);
    }
    effects.push({ kind: "session", connection, event: { type: "attached" } });
    const note = this.#frontDeskNote(connection);
    effects.push(
      options.ifUnattached === true
        ? {
            kind: "owner",
            notice: "reattached",
            text: `Attached to ${label} (reconnected).${note}`,
          }
        : { kind: "owner", notice: "attached", text: `Attached to ${label}.${note}` },
    );
    return { ok: true, effects };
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
      {
        kind: "owner",
        notice: "detached",
        text: `${this.#label(connection)} detached.${this.#nextFrontDesk(index)}`,
      },
    ];
  }

  /** Whether a session may act for the bot: any attached session may. */
  canSend(sessionId: string): boolean {
    const connection = this.#bySession.get(sessionId);
    return connection !== undefined && this.#index(connection) >= 0;
  }

  /** The front desk: the oldest attached session, which gets every unrouted update. */
  get attached(): Registration | undefined {
    const first = this.#attached[0];
    return first === undefined ? undefined : this.#byConnection.get(first.connection);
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
    const first = this.#attached[0];
    if (others === 0 || first === undefined) {
      return "";
    }
    return first.connection === connection
      ? ` It is the front desk; ${others} other session(s) attached.`
      : ` ${this.#label(first.connection)} stays the front desk.`;
  }

  /** Who has the front desk now, when the session that was at `index` (now gone) had it. */
  #nextFrontDesk(index: number): string {
    const next = this.#attached[0];
    return index === 0 && next !== undefined
      ? ` ${this.#label(next.connection)} is now the front desk.`
      : "";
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
      effects.push({
        kind: "owner",
        notice: "disconnected",
        text: `${registration.label} disconnected.${this.#nextFrontDesk(index)}`,
      });
    }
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

  #label(connection: ConnectionId): string {
    return this.#byConnection.get(connection)?.label ?? "unknown session";
  }
}
