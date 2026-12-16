/**
 * Permission relay: Claude Code's own permission prompts, put to the bot's
 * owner in Telegram as well, while the prompt in the app stays open. The
 * first answer counts, from either side.
 *
 * The plugin's `PermissionRequest` hook asks the switchboard (`ask`), then waits
 * in short steps (`wait`), and closes the request when the app answered
 * first, the call was abandoned, or the session went away (`close`). The
 * switchboard sends the message, takes the owner's press, times the request out,
 * and replaces the message with the verdict, buttons removed.
 */

/** Longest tool name taken. */
export const MAX_TOOL_LENGTH = 200;
/** Longest input preview taken from the plugin; the message shows less. */
export const MAX_PREVIEW_LENGTH = 4000;
/** Longest agent description (a subagent's type). */
export const MAX_AGENT_LENGTH = 100;
/** Longest wait one `wait` request may ask for; the plugin waits in steps. */
export const MAX_WAIT_MS = 25_000;

/** How the plugin closes a request the owner did not answer in Telegram. */
export type PermissionCloseReason =
  /** The prompt in the app was answered first. */
  | "app"
  /** The call was abandoned (the person interrupted). */
  | "cancelled"
  /** The session detached, ended, or the plugin stopped waiting. */
  | "ended";

export const PERMISSION_CLOSE_REASONS: readonly PermissionCloseReason[] = [
  "app",
  "cancelled",
  "ended",
];

export type PermissionAction =
  | {
      kind: "ask";
      /** The tool, as the model names it (`Bash`, `mcp__server__tool`). */
      tool: string;
      /** What the call does, shortened by the plugin (a command, a path, the input as JSON). */
      preview: string;
      /** Set when a subagent makes the call: its type. */
      agent?: string;
    }
  | { kind: "wait"; requestId: number; waitMs: number }
  | { kind: "close"; requestId: number; reason: PermissionCloseReason };

/**
 * Where a request stands: waiting; answered in Telegram (allowed, denied);
 * timed out; closed by the plugin; or unknown (never asked, or forgotten by a
 * restarted switchboard).
 */
export type PermissionState = "pending" | "allowed" | "denied" | "timed-out" | "closed" | "unknown";

export type PermissionOutcome =
  /** The relay is off for this bot (or nobody can be asked): leave the prompt to the app. */
  | { kind: "off"; reason: string }
  /** The owner was asked; wait on `requestId`. */
  | { kind: "asked"; requestId: number; timeoutMs: number }
  | { kind: "state"; requestId: number; state: PermissionState };

export class PermissionActionError extends Error {
  override name = "PermissionActionError";
}

function requestIdOf(record: Record<string, unknown>): number {
  const requestId = record.requestId;
  if (typeof requestId !== "number" || !Number.isSafeInteger(requestId) || requestId <= 0) {
    throw new PermissionActionError("requestId must be a positive integer");
  }
  return requestId;
}

/** Validates a permission action from a request. Throws {@link PermissionActionError}. */
export function parsePermissionAction(value: unknown): PermissionAction {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new PermissionActionError("action must be an object");
  }
  const record = value as Record<string, unknown>;
  switch (record.kind) {
    case "ask": {
      const { tool, preview, agent } = record;
      if (typeof tool !== "string" || tool.trim() === "" || tool.length > MAX_TOOL_LENGTH) {
        throw new PermissionActionError(
          `tool must be a tool name of at most ${MAX_TOOL_LENGTH} characters`,
        );
      }
      if (typeof preview !== "string" || preview.length > MAX_PREVIEW_LENGTH) {
        throw new PermissionActionError(
          `preview must be a string of at most ${MAX_PREVIEW_LENGTH} characters`,
        );
      }
      if (agent !== undefined && (typeof agent !== "string" || agent.length > MAX_AGENT_LENGTH)) {
        throw new PermissionActionError(
          `agent must be a string of at most ${MAX_AGENT_LENGTH} characters`,
        );
      }
      return {
        kind: "ask",
        tool: tool.trim(),
        preview,
        ...(typeof agent === "string" && agent.trim() !== "" && { agent: agent.trim() }),
      };
    }
    case "wait": {
      const requestId = requestIdOf(record);
      const waitMs = record.waitMs ?? 0;
      if (
        typeof waitMs !== "number" ||
        !Number.isSafeInteger(waitMs) ||
        waitMs < 0 ||
        waitMs > MAX_WAIT_MS
      ) {
        throw new PermissionActionError(`waitMs must be 0 to ${MAX_WAIT_MS} milliseconds`);
      }
      return { kind: "wait", requestId, waitMs };
    }
    case "close": {
      const requestId = requestIdOf(record);
      const reason = record.reason;
      if (
        typeof reason !== "string" ||
        !PERMISSION_CLOSE_REASONS.includes(reason as PermissionCloseReason)
      ) {
        throw new PermissionActionError(
          `reason must be one of ${PERMISSION_CLOSE_REASONS.join(", ")}`,
        );
      }
      return { kind: "close", requestId, reason: reason as PermissionCloseReason };
    }
    default:
      throw new PermissionActionError("kind must be ask, wait or close");
  }
}
