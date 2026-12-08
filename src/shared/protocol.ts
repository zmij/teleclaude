/**
 * Messages exchanged between the sidecar and its clients over the IPC socket,
 * one JSON value per line (see `ndjson.ts`).
 *
 * A bridge opens a long-lived connection and sends `register` once; the
 * sidecar then pushes `event` messages to it. A ctl client opens a connection
 * per request. Every request carries an `id` that its response echoes.
 */

/** Upper bounds for request fields, in UTF-16 code units. */
export const LIMITS = {
  sessionId: 256,
  label: 256,
  text: 64 * 1024,
} as const;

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
  | { type: "detached"; reason: DetachReason; by?: string }
  /** A message from the Telegram owner, for the attached session. */
  | { type: "message"; text: string };

export type Request =
  | { id: number; type: "register"; sessionId: string; label: string }
  | { id: number; type: "attach"; sessionId: string }
  | { id: number; type: "detach"; sessionId: string }
  | { id: number; type: "status"; sessionId: string }
  | { id: number; type: "send"; sessionId: string; text: string };

export type RequestType = Request["type"];

/** A request as a client composes it; the connection assigns the id. */
export type RequestBody = Request extends infer R
  ? R extends Request
    ? Omit<R, "id">
    : never
  : never;

export type ErrorCode =
  /** The request was malformed. */
  | "bad-request"
  /** The session has no live bridge registered. */
  | "not-registered"
  /** Only the attached session may do this. */
  | "not-attached"
  /** Telegram did not accept the message. */
  | "send-failed";

export interface StatusResult {
  registered: boolean;
  attached: boolean;
  /** Label of the session attached to this bot, if any. */
  attachedLabel?: string;
}

export type Response =
  | { type: "response"; id: number; ok: true; status?: StatusResult }
  | { type: "response"; id: number; ok: false; error: ErrorCode; message: string };

export type ServerMessage = Response | { type: "event"; event: SessionEvent };

export class ProtocolError extends Error {
  override name = "ProtocolError";
}

/** Validates a decoded value as a request. Throws {@link ProtocolError}. */
export function parseRequest(value: unknown): Request {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("request must be an object");
  }
  const record = value as Record<string, unknown>;
  const { id, type } = record;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    throw new ProtocolError("request id must be an integer");
  }
  const sessionId = field(record, "sessionId", LIMITS.sessionId);
  switch (type) {
    case "register":
      return { id, type, sessionId, label: field(record, "label", LIMITS.label) };
    case "attach":
    case "detach":
    case "status":
      return { id, type, sessionId };
    case "send":
      return { id, type, sessionId, text: field(record, "text", LIMITS.text) };
    default:
      throw new ProtocolError(`unknown request type: ${String(type).slice(0, 32)}`);
  }
}

/** Validates a decoded value as a message from the sidecar. Throws {@link ProtocolError}. */
export function parseServerMessage(value: unknown): ServerMessage {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ProtocolError("message must be an object");
  }
  const message = value as { type?: unknown; id?: unknown; ok?: unknown; event?: unknown };
  if (message.type === "response" && typeof message.id === "number") {
    if (typeof message.ok !== "boolean") {
      throw new ProtocolError("response must say whether it succeeded");
    }
    return value as Response;
  }
  if (message.type === "event" && message.event !== null && typeof message.event === "object") {
    return value as ServerMessage;
  }
  throw new ProtocolError("unknown message from sidecar");
}

function field(record: Record<string, unknown>, name: string, maxLength: number): string {
  const value = record[name];
  if (typeof value !== "string" || value === "") {
    throw new ProtocolError(`${name} must be a non-empty string`);
  }
  if (value.length > maxLength) {
    throw new ProtocolError(`${name} exceeds ${maxLength} characters`);
  }
  return value;
}
