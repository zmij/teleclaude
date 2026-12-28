import { describe, expect, it } from "vitest";
import {
  ClaudeConnection,
  claudeAdapter,
  claudeArgs,
  controlRequestOf,
  GATE_CALLBACK,
  GATE_HOOKS,
  toolCallOf,
  toolGateOf,
  turnEndOf,
  userLine,
} from "./claude.js";
import type { HarnessEvent } from "./events.js";

function connection() {
  const stdin: string[] = [];
  const logs: string[] = [];
  const claude = new ClaudeConnection((line) => stdin.push(line), {
    now: () => 1_000,
    log: (line) => logs.push(line),
    debug: () => {},
  });
  return { claude, stdin, logs };
}

describe("claudeArgs", () => {
  it("runs claude headless with JSON in and out, the teleclaude tools allowed", () => {
    expect(
      claudeArgs({
        executable: "/bin/claude",
        resume: "abc",
        extraArgs: ["--permission-mode", "auto", "--model", "x"],
        streaming: true,
        promptsToRunner: true,
      }),
    ).toEqual([
      "/bin/claude",
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--allowedTools",
      "mcp__teleclaude__*",
      "--verbose",
      "--replay-user-messages",
      "--include-partial-messages",
      "--permission-prompt-tool",
      "stdio",
      "--resume",
      "abc",
      "--permission-mode",
      "auto",
      "--model",
      "x",
    ]);
  });

  it("puts the runner config's arguments ahead of a flag of its own, before the ones after --", () => {
    const args = claudeArgs({
      executable: "/bin/claude",
      configArgs: ["--disallowedTools", "Bash", "WebFetch", "--model", "opus"],
      extraArgs: ["--effort", "low"],
    });
    const at = args.indexOf("--disallowedTools");
    expect(args.slice(at, at + 6)).toEqual([
      "--disallowedTools",
      "Bash",
      "WebFetch",
      "--model",
      "opus",
      "--verbose",
    ]);
    expect(args.slice(-2)).toEqual(["--effort", "low"]);
  });

  it("names a new session, appends the runner's instructions", () => {
    const args = claudeArgs({ executable: "claude", fresh: "s-new", instructions: "be brief" });
    expect(args).toEqual(expect.arrayContaining(["--session-id", "s-new"]));
    expect(args.slice(-2)).toEqual(["--append-system-prompt", "be brief"]);
    expect(claudeArgs({ executable: "claude", resume: "s", fresh: "x" })).not.toContain(
      "--session-id",
    );
  });
});

describe("the adapter", () => {
  it("connects each bot with the plugin's command", () => {
    expect(claudeAdapter.connect([undefined, "side_bot"])).toEqual([
      "/teleclaude connect",
      "/teleclaude connect side_bot",
    ]);
  });
});

describe("ClaudeConnection.read", () => {
  it("reads a line's record as events; nothing from a line that is no record", () => {
    const { claude } = connection();
    expect(
      claude.read(
        JSON.stringify({ type: "system", subtype: "init", session_id: "s1", model: "m" }),
      ),
    ).toEqual([
      { type: "session", id: "s1" },
      { type: "init", model: "m" },
    ]);
    expect(claude.read("not json")).toEqual([]);
    expect(claude.read("  ")).toEqual([]);
    expect(claude.read("[1]")).toEqual([]);
  });
});

describe("ClaudeConnection.events", () => {
  it("reads an assistant message: its text and tool calls, under their subagent", () => {
    const { claude } = connection();
    expect(
      claude.events({
        type: "assistant",
        parent_tool_use_id: "agent-1",
        message: {
          content: [
            { type: "text", text: "hi" },
            { type: "tool_use", id: "t1", name: "Read", input: { file_path: "/a/b.ts" } },
          ],
        },
      }),
    ).toEqual<HarnessEvent[]>([
      { type: "message", agent: "agent-1" },
      { type: "text", text: "hi", agent: "agent-1" },
      {
        type: "tool",
        call: {
          id: "t1",
          name: "Read",
          title: "📖 b.ts",
          pace: "quick",
          background: false,
          agent: "agent-1",
        },
      },
    ]);
  });

  it("reads an API error on the main thread instead of its text", () => {
    const { claude } = connection();
    const events = claude.events({
      type: "assistant",
      parent_tool_use_id: null,
      error: "rate_limit",
      message: { content: [{ type: "text", text: "Claude AI usage limit reached|1700000000" }] },
    });
    expect(events[0]).toEqual({ type: "message" });
    expect(events[1]).toMatchObject({
      type: "api-error",
      kind: "rate_limit",
      usageLimit: { resetsAt: 1_700_000_000_000 },
    });
    expect(events).toHaveLength(2);
  });

  it("reads tool results and a replayed message", () => {
    const { claude } = connection();
    expect(
      claude.events({
        type: "user",
        isReplay: true,
        message: { content: "hello" },
      }),
    ).toEqual([
      { type: "taken", text: "hello" },
      { type: "results", ids: [] },
    ]);
    expect(
      claude.events({
        type: "user",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] },
      }),
    ).toEqual([{ type: "results", ids: ["t1"] }]);
  });

  it("reads Claude Code's notes, limits, keep-alives and anything else", () => {
    const { claude } = connection();
    expect(
      claude.events({
        type: "system",
        subtype: "post_turn_summary",
        recent_action: "Drew a map",
        needs_action: "Pick a colour",
      }),
    ).toEqual([
      { type: "note", kind: "turn", needsAction: "Pick a colour", summary: "Drew a map" },
    ]);
    expect(claude.events({ type: "system", subtype: "hook_response" })).toEqual([
      { type: "note", kind: "other" },
    ]);
    expect(
      claude.events({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning" } }),
    ).toEqual([{ type: "limits", reading: { windows: [], limited: false }, near: true }]);
    expect(claude.events({ type: "keep_alive" })).toEqual([{ type: "keep-alive" }]);
    expect(claude.events({ type: "something_new", parent_tool_use_id: "a" })).toEqual([
      { type: "activity", agent: "a" },
    ]);
  });

  it("reads the subagents Agent and SendMessage results name, and a subagent's own record", () => {
    const { claude } = connection();
    const events = claude.events({
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "a1",
            content: [
              { type: "text", text: "Async agent launched successfully.\nagentId: a9a9 (x)" },
            ],
          },
          {
            type: "tool_result",
            tool_use_id: "m1",
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  success: true,
                  resumedAgentId: "a9a9",
                  pin: { id: "a9a9", name: "researcher" },
                }),
              },
            ],
          },
          { type: "tool_result", tool_use_id: "r1", content: "plain output" },
        ],
      },
    });
    expect(events).toEqual([
      {
        type: "results",
        ids: ["a1", "m1", "r1"],
        agents: [
          { call: "a1", id: "a9a9" },
          { call: "m1", id: "a9a9", name: "researcher" },
        ],
      },
    ]);
    const [call] = claude
      .events({
        type: "assistant",
        parent_tool_use_id: "a1",
        agent_id: "a9a9",
        subagent_type: "Explore",
        task_description: "Survey the docs",
        message: {
          role: "assistant",
          content: [{ type: "tool_use", id: "s1", name: "Read", input: {} }],
        },
      })
      .filter((event) => event.type === "tool");
    expect(call).toMatchObject({
      call: { agent: "a1", subagent: { id: "a9a9", title: "🤖 Explore: Survey the docs" } },
    });
    const [message] = claude
      .events({
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          role: "assistant",
          content: [
            { type: "tool_use", id: "m2", name: "SendMessage", input: { to: "researcher" } },
          ],
        },
      })
      .filter((event) => event.type === "tool");
    expect(message).toMatchObject({ call: { to: "researcher", title: "✉️ researcher" } });
  });

  it("reads background tasks' starts and ends from Claude Code's task notes", () => {
    const { claude } = connection();
    const base = { type: "system", session_id: "s", uuid: "u" };
    expect(
      claude.events({
        ...base,
        subtype: "task_started",
        task_id: "t1",
        tool_use_id: "toolu_1",
        description: "Survey the docs",
        task_type: "local_agent",
        is_backgrounded: true,
      }),
    ).toEqual([
      {
        type: "note",
        kind: "other",
        task: { state: "started", id: "t1", toolUseId: "toolu_1", background: true },
      },
    ]);
    expect(
      claude.events({
        ...base,
        subtype: "task_notification",
        task_id: "t1",
        tool_use_id: "toolu_1",
        status: "completed",
        output_file: "/tmp/out",
        summary: "Done",
      }),
    ).toEqual([
      { type: "note", kind: "other", task: { state: "ended", id: "t1", toolUseId: "toolu_1" } },
    ]);
    // Without the call's id, and as an update to an end state.
    expect(
      claude.events({ ...base, subtype: "task_notification", task_id: "t2", status: "stopped" }),
    ).toEqual([{ type: "note", kind: "other", task: { state: "ended", id: "t2" } }]);
    expect(
      claude.events({
        ...base,
        subtype: "task_updated",
        task_id: "t3",
        patch: { status: "killed" },
      }),
    ).toEqual([{ type: "note", kind: "other", task: { state: "ended", id: "t3" } }]);
    expect(
      claude.events({
        ...base,
        subtype: "task_updated",
        task_id: "t3",
        patch: { status: "running" },
      }),
    ).toEqual([{ type: "note", kind: "other" }]);
    expect(claude.events({ ...base, subtype: "task_progress", task_id: "t1" })).toEqual([
      { type: "note", kind: "other" },
    ]);
    // The whole list of the background work that runs now.
    expect(
      claude.events({
        ...base,
        subtype: "background_tasks_changed",
        tasks: [
          { task_id: "a1", task_type: "local_agent" },
          { task_id: "b2", task_type: "local_bash" },
        ],
      }),
    ).toEqual([{ type: "note", kind: "other", background: ["a1", "b2"] }]);
    expect(claude.events({ ...base, subtype: "background_tasks_changed", tasks: [] })).toEqual([
      { type: "note", kind: "other", background: [] },
    ]);
  });

  it("answers a permission request with the input it asked with", () => {
    const { claude, stdin } = connection();
    const events = claude.events({
      type: "control_request",
      request_id: "r1",
      request: {
        subtype: "can_use_tool",
        tool_name: "Bash",
        input: { command: "ls", description: "List" },
      },
    });
    expect(events).toEqual([
      {
        type: "control",
        request: {
          kind: "permission",
          id: "r1",
          tool: "Bash",
          command: "ls",
          input: { command: "ls", description: "List" },
        },
      },
    ]);
    claude.answer("r1", { kind: "allow" });
    expect(JSON.parse(stdin[0] ?? "")).toEqual({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "r1",
        response: { behavior: "allow", updatedInput: { command: "ls", description: "List" } },
      },
    });
  });

  it("answers a question with its answers in the input", () => {
    const { claude, stdin } = connection();
    const questions = [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }];
    const [event] = claude.events({
      type: "control_request",
      request_id: "q1",
      request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions } },
    });
    expect(event).toEqual({
      type: "control",
      request: {
        kind: "question",
        id: "q1",
        questions: [
          { question: "Which?", options: [{ label: "A" }, { label: "B" }], multiSelect: false },
        ],
      },
    });
    claude.answer("q1", { kind: "answers", answers: { "Which?": "B" } });
    expect(JSON.parse(stdin[0] ?? "").response.response).toEqual({
      behavior: "allow",
      updatedInput: { questions, answers: { "Which?": "B" } },
    });
  });

  it("refuses a control request it doesn't handle, and drops a malformed one", () => {
    const { claude, stdin, logs } = connection();
    expect(
      claude.events({ type: "control_request", request_id: "h1", request: { subtype: "hook" } }),
    ).toEqual([{ type: "control", request: { kind: "other", id: "h1", what: "hook" } }]);
    claude.answer("h1", { kind: "unhandled", message: "no" });
    expect(JSON.parse(stdin[0] ?? "").response).toEqual({
      subtype: "error",
      request_id: "h1",
      error: "no",
    });
    expect(claude.events({ type: "control_request", request: {} })).toEqual([]);
    expect(logs).toEqual(["a malformed control request from claude; ignored"]);
  });

  it("answers only the latest commands request, and the model switch", () => {
    const { claude, stdin } = connection();
    claude.listCommands();
    claude.listCommands();
    const [first, second] = stdin.map((line) => JSON.parse(line).request_id as string);
    const response = (id: string | undefined, extra: Record<string, unknown> = {}) => ({
      type: "control_response",
      response: { subtype: "success", request_id: id, response: { commands: [] }, ...extra },
    });
    expect(claude.events(response(first))).toEqual([]);
    expect(claude.events(response(second))).toEqual([{ type: "commands", commands: [] }]);
    // Answered once: the same answer again is stale.
    expect(claude.events(response(second))).toEqual([]);
    claude.setModel("opus");
    const model = JSON.parse(stdin.at(-1) ?? "");
    expect(model.request).toEqual({ subtype: "set_model", model: "opus" });
    expect(
      claude.events({
        type: "control_response",
        response: { subtype: "error", request_id: model.request_id, error: "not found" },
      }),
    ).toEqual([{ type: "model-set", ok: false, error: "not found" }]);
  });

  it("writes user messages and interrupts", () => {
    const { claude, stdin } = connection();
    claude.send("hi");
    claude.interrupt();
    expect(stdin[0]).toBe(userLine("hi"));
    expect(JSON.parse(stdin[1] ?? "")).toEqual({
      type: "control_request",
      request_id: "teleclaude-stop-1",
      request: { subtype: "interrupt" },
    });
  });
});

describe("toolCallOf", () => {
  it("paces subagents, quick tools and the rest; keeps Bash's command and background", () => {
    expect(toolCallOf("Agent", "a", { description: "Find" }, undefined).pace).toBe("agent");
    expect(toolCallOf("Grep", "g", { pattern: "x" }, undefined).pace).toBe("quick");
    expect(
      toolCallOf("Bash", "b", { command: "make", run_in_background: true }, undefined),
    ).toMatchObject({ pace: "slow", command: "make", background: true });
    expect(toolCallOf("WebFetch", "w", { command: "x" }, undefined).command).toBeUndefined();
  });
});

describe("controlRequestOf", () => {
  it("leaves a question out when it is not in AskUserQuestion's form", () => {
    expect(
      controlRequestOf("q", { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: {} }),
    ).toEqual({ kind: "question", id: "q" });
  });
});

describe("turnEndOf", () => {
  it("reads the outcome, the reason, the text and whether the model answered", () => {
    expect(
      turnEndOf({
        type: "result",
        subtype: "success",
        is_error: false,
        result: " done ",
        usage: { output_tokens: 3 },
      }),
    ).toEqual({ outcome: "ok", text: "done", answered: true });
    expect(turnEndOf({ type: "result", subtype: "error_during_execution" })).toEqual({
      outcome: "failed",
      reason: "error_during_execution",
      answered: false,
    });
    expect(
      turnEndOf({
        type: "result",
        subtype: "success",
        is_error: true,
        usage: { output_tokens: 3 },
      }),
    ).toEqual({ outcome: "failed", answered: false });
  });
});

describe("the Claude adapter's host specifics", () => {
  it("reads no budget nor limits where there is no subscription to read", async () => {
    const limits = claudeAdapter.limits?.(
      () => ({ ANTHROPIC_API_KEY: "fake" }),
      60_000,
      () => {},
    );
    expect(limits?.budget).toBeUndefined();
    expect(await limits?.limits("claude", 60_000)).toBeUndefined();
  });

  it("finds and kills commands among claude's processes", () => {
    const processes = claudeAdapter.processes?.();
    expect(typeof processes?.find).toBe("function");
    expect(typeof processes?.kill).toBe("function");
  });
});

describe("the tool-call gate", () => {
  /** Claude Code's `hook_callback` for the gate, as 2.1.341 sends it. */
  const hookCallback = (extra: Record<string, unknown> = {}) => ({
    type: "control_request",
    request_id: "h1",
    request: {
      subtype: "hook_callback",
      callback_id: GATE_CALLBACK,
      input: {
        session_id: "s",
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "echo hi", description: "Say hi" },
        tool_use_id: "toolu_1",
        ...extra,
      },
      tool_use_id: "toolu_1",
    },
  });

  it("registers its PreToolUse hook first, and with every initialize after", () => {
    const stdin: string[] = [];
    const claude = new ClaudeConnection(
      (line) => stdin.push(line),
      { now: () => 0, log: () => {}, debug: () => {} },
      { gate: true },
    );
    expect(claude.gatesTools).toBe(true);
    claude.listCommands();
    const requests = stdin.map((line) => JSON.parse(line).request);
    expect(requests).toEqual([
      { subtype: "initialize", hooks: GATE_HOOKS },
      { subtype: "initialize", hooks: GATE_HOOKS },
    ]);
    expect(GATE_HOOKS.PreToolUse[0]).toMatchObject({
      matcher: ".*",
      hookCallbackIds: [GATE_CALLBACK],
    });
  });

  it("registers nothing without the gate", () => {
    const { claude, stdin } = connection();
    expect(claude.gatesTools).toBe(false);
    claude.listCommands();
    expect(JSON.parse(stdin[0] ?? "{}").request).toEqual({ subtype: "initialize" });
  });

  it("reads a gated call, a subagent's with its agent, and lets it run with an empty answer", () => {
    const { claude, stdin } = connection();
    expect(claude.events(hookCallback())).toEqual([
      {
        type: "tool-gate",
        gate: {
          id: "h1",
          tool: "Bash",
          input: { command: "echo hi", description: "Say hi" },
          toolUseId: "toolu_1",
        },
      },
    ]);
    const [event] = claude.events(hookCallback({ agent_id: "a7", agent_type: "general-purpose" }));
    expect(event).toMatchObject({ type: "tool-gate", gate: { agent: "a7" } });
    claude.pass("h1");
    expect(JSON.parse(stdin.at(-1) ?? "{}")).toEqual({
      type: "control_response",
      response: { subtype: "success", request_id: "h1", response: {} },
    });
  });

  it("lets a gate call it can't read go on at once", () => {
    const { claude, stdin } = connection();
    expect(
      claude.events({
        type: "control_request",
        request_id: "h2",
        request: { subtype: "hook_callback", callback_id: GATE_CALLBACK, input: "nonsense" },
      }),
    ).toEqual([]);
    expect(JSON.parse(stdin.at(-1) ?? "{}").response.request_id).toBe("h2");
    expect(toolGateOf("h3", { subtype: "hook_callback", callback_id: "other" })).toBeUndefined();
  });
});
