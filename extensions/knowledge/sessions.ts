import type { ObservedSession } from "../../src/extension-sdk/index.js";
import type { Party } from "./core/model.js";

/** Sessions as knowledge names them: parties, and the `agent:` conversations between them. */

/** The `agent:` conversation of a session message: its sender and recipients, or its roles. */
export function agentConversation(
  from: ObservedSession,
  to: readonly ObservedSession[],
  roles?: readonly string[],
): string {
  return roles !== undefined && roles.length > 0
    ? `agent:${from.identity}|role:${[...roles].sort().join(",")}`
    : `agent:${[from.identity, ...to.map((session) => session.identity)].sort().join("|")}`;
}

/** The parties of a session message: its sender, its recipients and the roles it went to. */
export function sessionMessageParties(
  from: ObservedSession,
  to: readonly ObservedSession[],
  roles?: readonly string[],
): Party[] {
  return [
    sessionParty(from),
    ...to.map(sessionParty),
    ...(roles ?? []).map((role) => ({ kind: "role", id: role })),
  ];
}

/** A stored session message's id for the registry, as the live path names it. */
export function storedSessionMessageId(message: { from: ObservedSession; at: number }): string {
  return `session:${message.from.identity}@${message.at}`;
}

export function sessionParty(session: ObservedSession): Party {
  return {
    kind: "session",
    id: session.identity,
    ...(session.name !== undefined && { name: session.name }),
  };
}
