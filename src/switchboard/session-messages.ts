/**
 * Messages between a bot's sessions (#225, step 11): which session a
 * `session-send` names.
 *
 * A session names another by its identity (a UUID) or by its name, when
 * exactly one session goes by it. Attached sessions come first; a session
 * that is away can still be named, by identity or by the name of its own
 * topic, and then gets the message when it attaches again.
 */

export { MAX_SESSION_MESSAGE } from "../shared/protocol.js";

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
