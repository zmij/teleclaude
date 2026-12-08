/**
 * Messages exchanged between the sidecar and its clients over the IPC socket.
 * Only the parts needed so far are defined; the protocol grows with the code.
 */

/** Why a session stopped being attached. */
export type DetachReason =
  /** The session asked to detach. */
  | "requested"
  /** Another session attached in its place. */
  | "taken-over"
  /** A newer bridge connection registered for the same session. */
  | "replaced";

/** Events the sidecar pushes to a session's bridge. */
export type SessionEvent =
  | { type: "attached" }
  | { type: "detached"; reason: DetachReason; by?: string };
