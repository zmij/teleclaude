/**
 * The channel between an extension's switchboard part and its runner parts
 * (docs/design/runner-extensions.md#the-switchboard-part-and-its-runner-parts):
 * the link messages, their bounds and the reasons a call fails. The core
 * carries it without reading it: an extension's name, a method or event
 * name, and an opaque JSON payload.
 */

/** Method and event names. */
export const CHANNEL_NAME = /^[a-z][a-z0-9-]{0,39}$/;
/** The largest payload (an input, a result, an event's data), as JSON. */
export const MAX_CHANNEL_PAYLOAD = 64 * 1024;
/** The most calls in flight per extension and link, each way. */
export const MAX_CHANNEL_CALLS = 16;
/** A call's timeout, by default and at most. */
export const CHANNEL_TIMEOUT_MS = 10_000;
export const MAX_CHANNEL_TIMEOUT_MS = 60_000;
/** The longest error text a call's answer carries. */
export const MAX_CHANNEL_ERROR = 1000;

/**
 * Why a call failed, for the caller to act on: the extension is off on the
 * bot (or the switchboard is older), the runner does not run the part (or has
 * gone), the method is not registered, no answer in time, too many calls in
 * flight, a bad payload, or the handler threw (`failed`).
 */
export const CHANNEL_ERRORS = [
  "no-head",
  "no-part",
  "unknown-method",
  "timeout",
  "busy",
  "bad-payload",
  "failed",
] as const;
export type ChannelErrorCode = (typeof CHANNEL_ERRORS)[number];

/** A failed call, with its reason. */
export class ChannelError extends Error {
  readonly code: ChannelErrorCode;
  constructor(code: ChannelErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** A call's outcome as it travels: a result, or an error with its reason. */
export type ChannelAnswer = { result: unknown } | { error: string; code: ChannelErrorCode };

/** The extension's switchboard part, as its runner parts' handlers see it. */
export interface HeadPeer {
  /** The switchboard part is the bot's: one per bot. */
  bot: string;
}

/** A runner that runs an extension's part, as its switchboard part sees it. */
export interface RunnerPeer {
  /** The runner's identity (its own session's, else its link's session id). */
  runner: string;
  /** Its session's name. */
  name: string;
  host: string;
  /** The proven OS user. */
  user: string;
  /** The owner's account, or a trusted user's (`share.trusted`). */
  owner: boolean;
  /** Its part's `version`. */
  version: number;
}

/** switchboard → runner: a call of a method its runner part registered. */
export interface PartCallEvent {
  type: "part-call";
  call: string;
  extension: string;
  method: string;
  input: unknown;
  bot: string;
  /** When an answer is dropped (ms since epoch). */
  deadline: number;
}

/** switchboard → runner: an event for its runner part. */
export interface PartEventEvent {
  type: "part-event";
  extension: string;
  event: string;
  data: unknown;
  bot: string;
}

/** The size of a value as JSON, or undefined when it is not JSON. */
export function jsonLength(value: unknown): number | undefined {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : text.length;
  } catch {
    return undefined;
  }
}

/** Whether a payload is JSON within the bound (undefined counts as null). */
export function payloadFits(value: unknown): boolean {
  const size = jsonLength(value ?? null);
  return size !== undefined && size <= MAX_CHANNEL_PAYLOAD;
}

/** A call's timeout: the default, else the one asked for, at most the cap. */
export function channelTimeout(asked: number | undefined): number {
  if (asked === undefined || !Number.isFinite(asked) || asked <= 0) {
    return CHANNEL_TIMEOUT_MS;
  }
  return Math.min(Math.round(asked), MAX_CHANNEL_TIMEOUT_MS);
}

/** A call's id on the wire. */
export const CALL_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A channel error code off the wire, or `failed`. */
export function channelCode(value: unknown): ChannelErrorCode {
  return (CHANNEL_ERRORS as readonly unknown[]).includes(value)
    ? (value as ChannelErrorCode)
    : "failed";
}

/** An answer as an outcome: the result, or a thrown ChannelError. */
export function settle(answer: ChannelAnswer): unknown {
  if ("error" in answer) {
    throw new ChannelError(answer.code, answer.error);
  }
  return answer.result;
}

/** A handler's throw as an answer. */
export function failure(error: unknown): ChannelAnswer {
  if (error instanceof ChannelError) {
    return { error: error.message.slice(0, MAX_CHANNEL_ERROR), code: error.code };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { error: message.slice(0, MAX_CHANNEL_ERROR) || "the handler failed", code: "failed" };
}
