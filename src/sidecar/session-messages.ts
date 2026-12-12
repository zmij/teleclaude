/**
 * Messages between a bot's sessions (#225, step 11): which session a
 * `session-send` names, and how often a session may send.
 *
 * A session names another by its identity (a UUID) or by its name, when
 * exactly one session goes by it. Attached sessions come first; a session
 * that is away can still be named, by identity or by the name of its own
 * topic, and then gets the message when it attaches again.
 *
 * Two sessions that answer each other can loop: each answer is a turn, and
 * nothing in the turn knows the exchange started as a loop. So every sender
 * gets a small sliding window, whoever it is (the owner's sessions and other
 * OS users' alike): enough for a working exchange, too little for a loop to
 * run for long.
 */

export { MAX_SESSION_MESSAGE } from "../shared/protocol.js";

/** Messages one session may send others in {@link SESSION_MESSAGE_WINDOW_MS}. */
export const SESSION_MESSAGE_LIMIT = 20;
/** The sliding window of the send limit. */
export const SESSION_MESSAGE_WINDOW_MS = 10 * 60_000;

/** A session a message can go to. */
export interface PeerCandidate {
  /** Its identity, when it has one (a plugin from before identities has none). */
  identity?: string;
  name: string;
  /** The harness session, when it is attached. */
  sessionId?: string;
}

export type PeerTarget =
  | { kind: "attached"; target: PeerCandidate & { sessionId: string } }
  | { kind: "away"; target: PeerCandidate & { identity: string } }
  | { kind: "ambiguous"; candidates: PeerCandidate[] }
  | { kind: "unknown"; candidates: PeerCandidate[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The session `to` names, among the attached ones and those away (known
 * identities). By identity first; else by name, case-insensitively, attached
 * sessions before away ones. `knownIdentity` answers for an identity that is
 * neither attached nor in `away` (the store's), with its name.
 */
export function resolvePeer(
  to: string,
  attached: readonly (PeerCandidate & { sessionId: string })[],
  away: readonly (PeerCandidate & { identity: string })[],
  knownIdentity?: (id: string) => string | undefined,
): PeerTarget {
  const wanted = to.trim();
  if (UUID.test(wanted)) {
    const id = wanted.toLowerCase();
    const live = attached.find((session) => session.identity?.toLowerCase() === id);
    if (live !== undefined) {
      return { kind: "attached", target: live };
    }
    const gone = away.find((session) => session.identity.toLowerCase() === id);
    if (gone !== undefined) {
      return { kind: "away", target: gone };
    }
    const name = knownIdentity?.(id);
    if (name !== undefined) {
      return { kind: "away", target: { identity: id, name } };
    }
    return { kind: "unknown", candidates: candidates(attached, away) };
  }
  const key = wanted.toLowerCase();
  const live = attached.filter((session) => session.name.toLowerCase() === key);
  if (live.length === 1 && live[0] !== undefined) {
    return { kind: "attached", target: live[0] };
  }
  if (live.length > 1) {
    return { kind: "ambiguous", candidates: live };
  }
  const gone = away.filter((session) => session.name.toLowerCase() === key);
  if (gone.length === 1 && gone[0] !== undefined) {
    return { kind: "away", target: gone[0] };
  }
  if (gone.length > 1) {
    return { kind: "ambiguous", candidates: gone };
  }
  return { kind: "unknown", candidates: candidates(attached, away) };
}

function candidates(
  attached: readonly PeerCandidate[],
  away: readonly PeerCandidate[],
): PeerCandidate[] {
  return [...attached, ...away].map((session) => ({
    ...(session.identity !== undefined && { identity: session.identity }),
    name: session.name,
    ...(session.sessionId !== undefined && { sessionId: session.sessionId }),
  }));
}

/** "poc (0195…), teleclaude (0196…)": candidates for a refusal. */
export function describeCandidates(list: readonly PeerCandidate[]): string {
  if (list.length === 0) {
    return "no other session is known";
  }
  return list
    .map((session) =>
      session.identity === undefined ? session.name : `${session.name} (${session.identity})`,
    )
    .join(", ");
}

/** A sliding window per sender: at most `limit` sends in `windowMs`. */
export class SendWindow {
  readonly #sent = new Map<string, number[]>();

  constructor(
    readonly limit = SESSION_MESSAGE_LIMIT,
    readonly windowMs = SESSION_MESSAGE_WINDOW_MS,
  ) {}

  /**
   * Counts a send by `sender` at `now` when the window has room: undefined
   * then; else how long until it has room again (ms), counting nothing.
   */
  admit(sender: string, now: number): number | undefined {
    const since = now - this.windowMs;
    const recent = (this.#sent.get(sender) ?? []).filter((at) => at > since);
    if (recent.length >= this.limit) {
      this.#sent.set(sender, recent);
      const oldest = recent[0] ?? now;
      return Math.max(1, oldest + this.windowMs - now);
    }
    recent.push(now);
    this.#sent.set(sender, recent);
    return undefined;
  }
}
