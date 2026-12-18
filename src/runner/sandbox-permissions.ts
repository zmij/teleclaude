/**
 * A sandbox session's permission prompts, put to the bot's owner
 * (docs/design/sandboxes.md, "Escalation and oversight"). Its claude runs with
 * `--permission-prompt-tool stdio`, so whatever its permission mode (auto)
 * leaves to a person comes out as a `can_use_tool` control request instead of
 * being denied at once. The sandbox runner passes each one to the switchboard
 * over its link (`sandbox-runner` `permission`), which asks the owner in the
 * session's own topic of their DM, with Allow and Deny, and shows the creator
 * that one waits. Only the owner's press decides; the runner waits on it in
 * short steps and answers claude. A request nobody can answer (the owner did
 * not in time, the link or the session went away) is denied, with the reason,
 * so the model goes on instead of hanging.
 *
 * Nothing here logs what was asked.
 */
import type { Reply } from "../shared/client.js";
import { MAX_PREVIEW_LENGTH, MAX_WAIT_MS, type PermissionState } from "../shared/permission.js";
import type { SandboxRunnerAction } from "../shared/protocol.js";
import { controlError, controlResponse } from "./asks.js";

export interface SandboxPermissionDeps {
  /** Asks the switchboard over the sandbox link (SandboxLink.ask). */
  ask(action: SandboxRunnerAction, signal: AbortSignal): Promise<Reply>;
  /** Writes a line to claude's stdin (the control response). */
  respond(line: string): void;
  /** The session id the runner named for the running claude. */
  session(): string | undefined;
  log(line: string): void;
  debug(line: string): void;
  /** The runner's (or the session's) signal: aborting it ends every wait. */
  signal: AbortSignal;
}

/** One step of waiting for the owner, within the switchboard's limit. */
export const WAIT_STEP_MS = Math.min(20_000, MAX_WAIT_MS);
/** Failed steps in a row after which a request is denied. */
export const MAX_FAILURES = 3;

/** What claude is told for each way a request ends without the owner's Allow. */
export const DENIALS = {
  denied: "The owner denied this in Telegram.",
  "timed-out": "The owner did not answer in time, so it was denied.",
  closed: "The request to the owner was closed before an answer, so it was denied.",
  unknown: "The switchboard forgot the request (it restarted), so it was denied.",
  failed: "The owner could not be asked, so it was denied.",
} as const;

/** What the owner is shown of a call: the command, the file, the URL, or the input as JSON. */
export function permissionPreview(request: Record<string, unknown>): string {
  const input = (
    request.input !== null && typeof request.input === "object" ? request.input : {}
  ) as Record<string, unknown>;
  const str = (key: string): string | undefined =>
    typeof input[key] === "string" && (input[key] as string).trim() !== ""
      ? (input[key] as string)
      : undefined;
  let preview =
    str("command") ??
    str("file_path") ??
    str("notebook_path") ??
    str("url") ??
    str("path") ??
    (() => {
      try {
        return Object.keys(input).length === 0 ? "" : JSON.stringify(input);
      } catch {
        return "";
      }
    })();
  if (typeof request.blocked_path === "string" && request.blocked_path !== "") {
    preview += `\nOutside the allowed folders: ${request.blocked_path}`;
  }
  return preview.length > MAX_PREVIEW_LENGTH
    ? `${preview.slice(0, MAX_PREVIEW_LENGTH - 1)}…`
    : preview;
}

interface Pending {
  /** The switchboard's request, once asked. */
  relayId?: number;
  session: string;
  /** Stops the wait (claude cancelled it, or exited). */
  controller: AbortController;
  /** Why it was given up, for a close that has to wait for the switchboard's id. */
  givenUp?: "cancelled" | "ended";
}

export class SandboxPermissions {
  readonly #deps: SandboxPermissionDeps;
  /** By claude's request id. */
  readonly #pending = new Map<string, Pending>();

  constructor(deps: SandboxPermissionDeps) {
    this.#deps = deps;
  }

  /** Whether a request waits for the owner. */
  get waiting(): boolean {
    return this.#pending.size > 0;
  }

  /** A control request from claude's stdout. */
  onControlRequest(record: Record<string, unknown>): void {
    const requestId = record.request_id;
    const request = record.request;
    if (typeof requestId !== "string" || request === null || typeof request !== "object") {
      this.#deps.log("a malformed control request from claude; ignored");
      return;
    }
    const body = request as Record<string, unknown>;
    if (body.subtype !== "can_use_tool") {
      this.#deps.debug(`control request ${String(body.subtype)}: not handled`);
      this.#deps.respond(controlError(requestId, "not handled by the teleclaude sandbox runner"));
      return;
    }
    const tool = typeof body.tool_name === "string" ? body.tool_name.trim() : "";
    if (body.tool_name === "AskUserQuestion") {
      this.#deny(requestId, "Ask in the chat with the teleclaude tools, not with AskUserQuestion.");
      return;
    }
    const session = this.#deps.session();
    if (tool === "" || session === undefined) {
      this.#deny(requestId, DENIALS.failed);
      return;
    }
    const input = (
      body.input !== null && typeof body.input === "object" ? body.input : {}
    ) as Record<string, unknown>;
    const controller = new AbortController();
    const pending: Pending = { session, controller };
    this.#pending.set(requestId, pending);
    this.#deps.log(`a permission request for the owner (${tool})`);
    void this.#relay(requestId, pending, tool.slice(0, 200), permissionPreview(body), input);
  }

  /** claude no longer needs an answer (the turn was interrupted). */
  onCancel(requestId: string): void {
    const pending = this.#pending.get(requestId);
    if (pending !== undefined) {
      this.#giveUp(requestId, pending, "cancelled");
    }
  }

  /** claude exited: nothing it asked can be answered any more. */
  dropAll(): void {
    for (const [requestId, pending] of [...this.#pending]) {
      this.#giveUp(requestId, pending, "ended");
    }
  }

  #giveUp(requestId: string, pending: Pending, reason: "cancelled" | "ended"): void {
    this.#pending.delete(requestId);
    pending.givenUp = reason;
    pending.controller.abort();
    this.#close(pending, reason);
  }

  async #relay(
    requestId: string,
    pending: Pending,
    tool: string,
    preview: string,
    input: Record<string, unknown>,
  ): Promise<void> {
    const signal = AbortSignal.any([this.#deps.signal, pending.controller.signal]);
    const ask = (action: Extract<SandboxRunnerAction, { kind: "permission" }>["action"]) =>
      this.#deps.ask({ kind: "permission", session: pending.session, action }, signal);
    let state: PermissionState | "failed";
    try {
      const asked = (await ask({ kind: "ask", tool, preview })).permission;
      if (asked?.kind !== "asked") {
        throw new Error(asked?.kind === "off" ? asked.reason : "the switchboard did not ask");
      }
      pending.relayId = asked.requestId;
      if (pending.givenUp !== undefined) {
        // Given up while the owner was being asked: the question is closed now.
        this.#close(pending, pending.givenUp);
        return;
      }
      state = "pending";
      let failures = 0;
      while (state === "pending" && !signal.aborted) {
        try {
          const waited = (
            await ask({ kind: "wait", requestId: asked.requestId, waitMs: WAIT_STEP_MS })
          ).permission;
          state = waited?.kind === "state" ? waited.state : "unknown";
          failures = 0;
        } catch (error) {
          if (signal.aborted) {
            break;
          }
          failures += 1;
          this.#deps.debug(`waiting on the owner failed: ${(error as Error).message}`);
          if (failures >= MAX_FAILURES) {
            state = "failed";
          }
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        this.#deps.log(`asking the owner about a permission failed: ${(error as Error).message}`);
      }
      state = "failed";
    }
    if (pending.givenUp !== undefined) {
      // Cancelled or dropped: claude asks no more, and the request was closed.
      return;
    }
    this.#pending.delete(requestId);
    if (state === "allowed") {
      this.#deps.log("the owner allowed it");
      this.#deps.respond(controlResponse(requestId, { behavior: "allow", updatedInput: input }));
      return;
    }
    if (state === "pending") {
      // The runner is stopping: claude goes with it.
      this.#close(pending, "ended");
      state = "closed";
    } else if (state === "failed") {
      this.#close(pending, "ended");
    }
    this.#deps.log(`the permission request ended: ${state}`);
    this.#deny(requestId, DENIALS[state]);
  }

  #deny(requestId: string, message: string): void {
    this.#deps.respond(controlResponse(requestId, { behavior: "deny", message }));
  }

  /** Closes the switchboard's request, when there is one; its outcome is then the switchboard's. */
  #close(pending: Pending, reason: "cancelled" | "ended"): void {
    if (pending.relayId === undefined) {
      return;
    }
    this.#deps
      .ask(
        {
          kind: "permission",
          session: pending.session,
          action: { kind: "close", requestId: pending.relayId, reason },
        },
        this.#deps.signal,
      )
      .catch((error: unknown) => {
        this.#deps.debug(`closing a permission request failed: ${(error as Error).message}`);
      });
  }
}
