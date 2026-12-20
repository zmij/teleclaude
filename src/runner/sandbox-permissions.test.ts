import { describe, expect, it } from "vitest";
import { type Reply, SwitchboardError } from "../shared/client.js";
import type { PermissionAction, PermissionState } from "../shared/permission.js";
import type { SandboxRunnerAction } from "../shared/protocol.js";
import { ClaudeConnection } from "./harness/claude.js";
import { DENIALS, permissionPreview, SandboxPermissions } from "./sandbox-permissions.js";

/** A sandbox session's prompts, relayed over the link: denied whenever the owner can't allow them. */

function setup(answer: (action: PermissionAction) => Promise<Reply>) {
  const actions: PermissionAction[] = [];
  const written: { request_id: string; response?: { behavior: string; message?: string } }[] = [];
  const controller = new AbortController();
  // claude's side: its control requests read as events, the answers written as its stdin.
  const claude = new ClaudeConnection((line) => written.push(JSON.parse(line).response), {
    now: () => 0,
    log: () => {},
    debug: () => {},
  });
  const permissions = new SandboxPermissions({
    ask: async (action: SandboxRunnerAction) => {
      if (action.kind !== "permission") {
        throw new Error(`unexpected ${action.kind}`);
      }
      expect(action.session).toBe("s-1");
      actions.push(action.action);
      return answer(action.action);
    },
    answer: (id, answer) => claude.answer(id, answer),
    session: () => "s-1",
    log: () => {},
    debug: () => {},
    signal: controller.signal,
  });
  const ask = (requestId: string, request: Record<string, unknown>): void => {
    for (const event of claude.events({
      type: "control_request",
      request_id: requestId,
      request,
    })) {
      if (event.type === "control") {
        permissions.onControlRequest(event.request);
      }
    }
  };
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 20; round++) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  };
  return { permissions, actions, written, ask, settle, controller };
}

const BASH = { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } };

function waits(...states: PermissionState[]) {
  return async (action: PermissionAction): Promise<Reply> => {
    if (action.kind === "ask") {
      return { permission: { kind: "asked", requestId: 3, timeoutMs: 1000 } };
    }
    if (action.kind === "wait") {
      const state = states.shift();
      if (state === undefined) {
        // Pending: the switchboard holds the wait a while.
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      return { permission: { kind: "state", requestId: 3, state: state ?? "pending" } };
    }
    return { permission: { kind: "state", requestId: 3, state: "closed" } };
  };
}

describe("SandboxPermissions", () => {
  it("denies with the reason when the owner did not answer in time", async () => {
    const { written, ask, settle } = setup(waits("timed-out"));
    ask("r1", BASH);
    await settle();
    expect(written).toEqual([
      {
        subtype: "success",
        request_id: "r1",
        response: { behavior: "deny", message: DENIALS["timed-out"] },
      },
    ]);
  });

  it("denies when the switchboard refuses to ask", async () => {
    const { written, ask, settle } = setup(async () => {
      throw new SwitchboardError("sandbox-refused", "not one this runner named");
    });
    ask("r1", BASH);
    await settle();
    expect(written[0]?.response).toEqual({ behavior: "deny", message: DENIALS.failed });
  });

  it("denies AskUserQuestion and refuses other control requests without asking", async () => {
    const { written, actions, ask, settle } = setup(waits("allowed"));
    ask("q1", { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: {} });
    ask("x1", { subtype: "mcp_message" });
    await settle();
    expect(actions).toEqual([]);
    expect(written[0]?.response?.behavior).toBe("deny");
    expect(written[1]).toMatchObject({ subtype: "error", request_id: "x1" });
  });

  it("closes what waits when claude exits, and answers nothing", async () => {
    const { permissions, written, actions, ask, settle } = setup(waits());
    ask("r1", BASH);
    await settle();
    expect(permissions.waiting).toBe(true);
    permissions.dropAll();
    await settle();
    expect(permissions.waiting).toBe(false);
    expect(actions.at(-1)).toEqual({ kind: "close", requestId: 3, reason: "ended" });
    expect(written).toEqual([]);
  });

  it("shows the command, the file or the input, and a path outside the sandbox", () => {
    expect(permissionPreview({ input: { command: "make" } })).toBe("make");
    expect(permissionPreview({ input: { file_path: "/etc/hosts", content: "x" } })).toBe(
      "/etc/hosts",
    );
    expect(permissionPreview({ input: { a: 1 }, blockedPath: "/home" })).toBe(
      '{"a":1}\nOutside the allowed folders: /home',
    );
  });
});
