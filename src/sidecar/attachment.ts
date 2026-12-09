import type { DetachReason, SessionEvent } from "../shared/protocol.js";
import type { NoticeKind } from "./notices.js";

/**
 * Session registry and exclusive attachment: the sidecar's sole authority over
 * which session talks to the Telegram owner.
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

export type AttachResult =
  | { ok: true; effects: Effect[] }
  | { ok: false; error: "not-registered" | "taken"; effects: []; attachedLabel?: string };

export interface AttachOptions {
  /**
   * Re-attach after a sidecar restart: succeed only while no other session is
   * attached, so a session that took the bot over meanwhile keeps it.
   */
  ifUnattached?: boolean;
}

export interface Status {
  registered: boolean;
  attached: boolean;
  /** Label of the attached session, if any session is attached. */
  attachedLabel?: string;
}

export class Attachments {
  readonly #byConnection = new Map<ConnectionId, Registration>();
  readonly #bySession = new Map<string, ConnectionId>();
  #attached: ConnectionId | undefined;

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

  /** Forgets a connection that closed. Clears the attachment if it held it. */
  unregister(connection: ConnectionId): Effect[] {
    return this.#byConnection.has(connection) ? this.#remove(connection) : [];
  }

  /** Attaches a session, atomically detaching whichever session was attached. */
  attach(sessionId: string, options: AttachOptions = {}): AttachResult {
    const connection = this.#bySession.get(sessionId);
    if (connection === undefined) {
      return { ok: false, error: "not-registered", effects: [] };
    }
    if (this.#attached === connection) {
      return { ok: true, effects: [] };
    }
    if (options.ifUnattached === true && this.#attached !== undefined) {
      return {
        ok: false,
        error: "taken",
        effects: [],
        attachedLabel: this.#label(this.#attached),
      };
    }
    const label = this.#label(connection);
    const effects: Effect[] = [];
    if (this.#attached !== undefined) {
      effects.push(this.#detachedEvent(this.#attached, "taken-over", label));
    }
    this.#attached = connection;
    effects.push(
      { kind: "session", connection, event: { type: "attached" } },
      options.ifUnattached === true
        ? { kind: "owner", notice: "reattached", text: `Attached to ${label} (reconnected).` }
        : { kind: "owner", notice: "attached", text: `Attached to ${label}.` },
    );
    return { ok: true, effects };
  }

  /** Detaches a session if it is the attached one; otherwise does nothing. */
  detach(sessionId: string): Effect[] {
    const connection = this.#bySession.get(sessionId);
    if (connection === undefined || this.#attached !== connection) {
      return [];
    }
    this.#attached = undefined;
    return [
      this.#detachedEvent(connection, "requested"),
      { kind: "owner", notice: "detached", text: `${this.#label(connection)} detached.` },
    ];
  }

  /** Whether a session may send to the owner: only the attached session may. */
  canSend(sessionId: string): boolean {
    return this.#attached !== undefined && this.#bySession.get(sessionId) === this.#attached;
  }

  /** The connection incoming owner messages go to, if a session is attached. */
  get attached(): Registration | undefined {
    return this.#attached === undefined ? undefined : this.#byConnection.get(this.#attached);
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
    const connection = this.#bySession.get(sessionId);
    const attached = this.attached;
    return {
      registered: connection !== undefined,
      attached: connection !== undefined && connection === this.#attached,
      ...(attached && { attachedLabel: attached.label }),
    };
  }

  #remove(connection: ConnectionId, reason?: DetachReason): Effect[] {
    const registration = this.#byConnection.get(connection);
    if (registration === undefined) {
      return [];
    }
    const effects: Effect[] = [];
    if (this.#attached === connection) {
      this.#attached = undefined;
      // A replaced connection is still open and is told why; a closed one is not.
      if (reason !== undefined) {
        effects.push(this.#detachedEvent(connection, reason));
      }
      effects.push({
        kind: "owner",
        notice: "disconnected",
        text: `${registration.label} disconnected.`,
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
