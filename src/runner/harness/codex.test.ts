import { describe, expect, it } from "vitest";
import type { CodexProcess } from "../../bridge/budget.js";
import {
  answerOf,
  apiErrorOf,
  bareCommand,
  CodexConnection,
  codexAdapter,
  codexPlanLimits,
  controlRequestOf,
  limitsOf,
  threadSandbox,
  toolCallOf,
} from "./codex.js";
import type { HarnessEvent, HarnessLaunch } from "./events.js";

const THREAD = "0190a000-0000-7000-8000-000000000001";
const TURN = "0190a000-0000-7000-8000-000000000002";

function open(launch: Partial<HarnessLaunch> = {}) {
  const written: Record<string, unknown>[] = [];
  const logs: string[] = [];
  const connection = new CodexConnection(
    (line) => written.push(JSON.parse(line)),
    { now: () => 0, log: (line) => logs.push(line), debug: () => {} },
    { executable: "codex", ...launch },
  );
  const read = (message: Record<string, unknown>): HarnessEvent[] =>
    connection.read(JSON.stringify(message));
  return { connection, written, logs, read };
}

/** A connection whose thread is started: the handshake answered. */
function started(launch: Partial<HarnessLaunch> = {}) {
  const session = open(launch);
  session.read({ id: 1, result: { userAgent: "x" } });
  const events = session.read({ id: 2, result: { thread: { id: THREAD }, model: "gpt-x" } });
  return { ...session, events };
}

const item = (method: string, value: Record<string, unknown>) => ({
  method,
  params: { threadId: THREAD, turnId: TURN, item: value },
});

describe("the Codex connection", () => {
  it("initializes, then starts a thread with the runner's instructions", () => {
    const { written, events } = started({ instructions: "Be brief." });
    expect(written.slice(0, 3)).toEqual([
      {
        id: 1,
        method: "initialize",
        params: {
          clientInfo: { name: "teleclaude", title: "teleclaude", version: "1" },
          capabilities: null,
        },
      },
      { method: "initialized" },
      {
        id: 2,
        method: "thread/start",
        params: { sandbox: "workspace-write", developerInstructions: "Be brief." },
      },
    ]);
    // "x" names no version: Codex by name alone.
    expect(events).toEqual([{ type: "session", id: THREAD, harness: "codex", model: "gpt-x" }]);
  });

  it("names Codex's version, from its user agent, and the thread's model with the session", () => {
    const { read } = open();
    read({ id: 1, result: { userAgent: "teleclaude/0.179.0 (Ubuntu 26.4.0; x86_64) xterm" } });
    expect(read({ id: 2, result: { thread: { id: THREAD }, model: "gpt-5.5-codex" } })).toEqual([
      { type: "session", id: THREAD, harness: "codex 0.179.0", model: "gpt-5.5-codex" },
    ]);
  });

  it("gives the thread the runner's MCP servers", () => {
    const server = {
      command: "/usr/bin/node",
      args: ["/x/teleclaude.mjs", "mcp"],
      env: { A: "b" },
    };
    const { written } = started({
      mcpServers: { teleclaude: { ...server, trusted: true }, other: server },
    });
    expect(written[2]).toEqual({
      id: 2,
      method: "thread/start",
      params: {
        sandbox: "workspace-write",
        config: {
          mcp_servers: {
            teleclaude: { ...server, default_tools_approval_mode: "approve" },
            other: server,
          },
        },
      },
    });
  });

  it("leaves the sandbox to the runner config's arguments when they choose one", () => {
    expect(threadSandbox({ executable: "codex" })).toBe("workspace-write");
    for (const configArgs of [
      ["-c", "sandbox_mode=danger-full-access"],
      ["-csandbox_mode=read-only"],
      ["--config=sandbox_mode=read-only"],
    ]) {
      expect(threadSandbox({ executable: "codex", configArgs })).toBeUndefined();
    }
    expect(threadSandbox({ executable: "codex", extraArgs: ["--sandbox", "read-only"] })).toBe(
      undefined,
    );
    expect(threadSandbox({ executable: "codex", configArgs: ["-c", "model=gpt-x"] })).toBe(
      "workspace-write",
    );
    const { written } = started({ configArgs: ["-c", "sandbox_mode=read-only"] });
    expect(written[2]).toEqual({ id: 2, method: "thread/start", params: {} });
  });

  it("resumes a thread, and starts a new one when the resume fails", () => {
    const { written, read, logs } = open({ resume: "old" });
    read({ id: 1, result: {} });
    expect(written[2]).toEqual({
      id: 2,
      method: "thread/resume",
      params: { threadId: "old", sandbox: "workspace-write" },
    });
    expect(read({ id: 2, error: { code: -1, message: "no such thread" } })).toEqual([]);
    expect(written[3]).toEqual({
      id: 3,
      method: "thread/start",
      params: { sandbox: "workspace-write" },
    });
    expect(logs).toContain("codex could not resume thread old; starting a new one");
    expect(read({ id: 3, result: { thread: { id: THREAD } } })).toEqual([
      { type: "session", id: THREAD, harness: "codex" },
    ]);
  });

  it("holds input until the thread is up, then sends it as one turn", () => {
    const session = open();
    session.connection.send("one");
    session.connection.send("two");
    session.read({ id: 1, result: {} });
    session.read({ id: 2, result: { thread: { id: THREAD } } });
    expect(session.written.at(-1)).toEqual({
      id: 3,
      method: "turn/start",
      params: {
        threadId: THREAD,
        input: [{ type: "text", text: "one\n\ntwo", text_elements: [] }],
      },
    });
  });

  it("plays a turn: the text as it is written, a command, the answer, the end", () => {
    const { connection, read, written } = started();
    connection.send("cat a.txt");
    read({ id: 3, result: { turn: { id: TURN, status: "inProgress", items: [] } } });
    const events = [
      { method: "turn/started", params: { threadId: THREAD, turn: { id: TURN } } },
      item("item/started", {
        type: "userMessage",
        id: "u1",
        content: [{ type: "text", text: "cat a.txt", text_elements: [] }],
      }),
      { method: "item/agentMessage/delta", params: { itemId: "m1", delta: "I’ll run" } },
      item("item/completed", { type: "agentMessage", id: "m1", text: "I’ll run `cat a.txt`." }),
      item("item/started", {
        type: "commandExecution",
        id: "exec-1",
        command: "/bin/bash -lc 'cat a.txt'",
        commandActions: [{ type: "read", command: "cat a.txt", name: "a.txt", path: "/w/a.txt" }],
        status: "inProgress",
      }),
      item("item/completed", {
        type: "commandExecution",
        id: "exec-1",
        command: "/bin/bash -lc 'cat a.txt'",
        status: "completed",
        exitCode: 0,
      }),
      {
        method: "account/rateLimits/updated",
        params: {
          rateLimits: {
            primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1_800_000_000 },
            secondary: { usedPercent: 3, windowDurationMins: 10_080, resetsAt: 1_800_500_000 },
            rateLimitReachedType: null,
          },
        },
      },
      item("item/completed", { type: "agentMessage", id: "m2", text: "hello" }),
      {
        method: "turn/completed",
        params: { threadId: THREAD, turn: { id: TURN, status: "completed", error: null } },
      },
    ].flatMap((message) => read(message));
    expect(events).toEqual([
      { type: "init", model: "gpt-x" },
      { type: "taken", text: "cat a.txt" },
      { type: "delta", text: "I’ll run" },
      { type: "message" },
      { type: "text", text: "I’ll run `cat a.txt`." },
      {
        type: "tool",
        call: {
          id: "exec-1",
          name: "command",
          title: "▶️ cat a.txt",
          pace: "quick",
          background: false,
          command: "cat a.txt",
        },
      },
      { type: "results", ids: ["exec-1"] },
      {
        type: "limits",
        reading: {
          windows: [
            { kind: "five_hour", percentUsed: 12, resetsAt: 1_800_000_000_000 },
            { kind: "seven_day", percentUsed: 3, resetsAt: 1_800_500_000_000 },
          ],
          limited: false,
        },
        near: false,
      },
      { type: "message" },
      { type: "text", text: "hello" },
      { type: "turn-end", end: { outcome: "ok", text: "hello", answered: true } },
    ]);
    // Input after the turn ended: a new turn, not a steer.
    connection.send("next");
    expect(written.at(-1)).toMatchObject({ method: "turn/start" });
  });

  it("steers the running turn; input it can't take waits for the next turn", () => {
    const { connection, read, written } = started();
    connection.send("first");
    read({ id: 3, result: { turn: { id: TURN } } });
    connection.send("more");
    expect(written.at(-1)).toEqual({
      id: 4,
      method: "turn/steer",
      params: {
        threadId: THREAD,
        input: [{ type: "text", text: "more", text_elements: [] }],
        expectedTurnId: TURN,
      },
    });
    connection.send("late");
    read({ id: 5, error: { code: -1, message: "turn ended" } });
    read({ method: "turn/completed", params: { turn: { id: TURN, status: "completed" } } });
    expect(written.at(-1)).toMatchObject({
      method: "turn/start",
      params: { input: [{ type: "text", text: "late" }] },
    });
  });

  it("interrupts the running turn, and takes a model for the next one", () => {
    const { connection, read, written } = started();
    connection.interrupt();
    expect(written).toHaveLength(3);
    connection.send("go");
    read({ id: 3, result: { turn: { id: TURN } } });
    connection.interrupt();
    expect(written.at(-1)).toEqual({
      id: 4,
      method: "turn/interrupt",
      params: { threadId: THREAD, turnId: TURN },
    });
    read({ method: "turn/completed", params: { turn: { id: TURN, status: "interrupted" } } });
    connection.setModel("gpt-y");
    connection.send("again");
    expect(written.at(-1)).toMatchObject({ method: "turn/start", params: { model: "gpt-y" } });
  });

  it("relays approvals, answers them, and drops the ones Codex withdrew", () => {
    const { connection, read, written } = started();
    const [control] = read({
      id: 0,
      method: "item/commandExecution/requestApproval",
      params: { command: "/bin/bash -lc 'rm -rf build'", cwd: "/w", reason: "clean the build" },
    });
    expect(control).toEqual({
      type: "control",
      request: {
        kind: "permission",
        id: "0",
        tool: "command",
        displayName: "Run a command",
        description: "clean the build",
        command: "rm -rf build",
        input: { command: "rm -rf build", cwd: "/w" },
      },
    });
    connection.answer("0", { kind: "allow" });
    expect(written.at(-1)).toEqual({ id: 0, result: { decision: "accept" } });
    // Resolved after the answer: nothing to cancel.
    expect(read({ method: "serverRequest/resolved", params: { requestId: 0 } })).toEqual([]);
    read({ id: 7, method: "item/fileChange/requestApproval", params: {} });
    expect(read({ method: "serverRequest/resolved", params: { requestId: 7 } })).toEqual([
      { type: "control-cancelled", id: "7" },
    ]);
    const [other] = read({ id: 8, method: "item/tool/requestUserInput", params: {} });
    expect(other).toEqual({
      type: "control",
      request: { kind: "other", id: "8", what: "item/tool/requestUserInput" },
    });
    connection.answer("8", { kind: "unhandled", message: "not here" });
    expect(written.at(-1)).toEqual({ id: 8, error: { code: -32601, message: "not here" } });
  });

  it("ends a failed turn with its API error", () => {
    const { connection, read } = started();
    connection.send("go");
    read({ id: 3, result: { turn: { id: TURN } } });
    expect(
      read({
        method: "turn/completed",
        params: {
          turn: {
            id: TURN,
            status: "failed",
            error: {
              message: "You've hit your usage limit.",
              codexErrorInfo: "usageLimitExceeded",
            },
          },
        },
      }),
    ).toEqual([
      {
        type: "api-error",
        kind: "rate_limit",
        info: {
          message: "You've hit your usage limit.",
          usage: true,
          limit: "the plan's usage limit",
        },
        usageLimit: {},
      },
      {
        type: "turn-end",
        end: {
          outcome: "failed",
          reason: "failed",
          text: "You've hit your usage limit.",
          answered: false,
        },
      },
    ]);
  });

  it("lists the models it offers", () => {
    const { connection, read, written } = started();
    connection.listCommands();
    expect(written.at(-1)).toEqual({ id: 3, method: "model/list", params: {} });
    expect(
      read({
        id: 3,
        result: {
          data: [
            { id: "a", model: "gpt-a", hidden: false },
            { id: "b", model: "gpt-b", hidden: true },
          ],
        },
      }),
    ).toEqual([{ type: "commands", commands: [], models: ["gpt-a"] }]);
  });

  it("passes over what it does not read", () => {
    const { read, connection } = started();
    expect(read({ method: "skills/changed", params: {} })).toEqual([{ type: "activity" }]);
    expect(connection.read("not json")).toEqual([{ type: "activity" }]);
    expect(connection.read("")).toEqual([]);
  });
});

describe("the pieces", () => {
  it("unwraps the shell Codex runs a command in", () => {
    expect(bareCommand("/bin/bash -lc 'git status'")).toBe("git status");
    expect(bareCommand("/bin/zsh -lc 'echo '\\''hi'\\'''")).toBe("echo 'hi'");
    expect(bareCommand("ls -la")).toBe("ls -la");
  });

  it("names tool calls by their kind", () => {
    expect(
      toolCallOf({
        type: "fileChange",
        id: "f",
        changes: [{ path: "/w/src/a.ts" }, { path: "/w/b" }],
      }),
    ).toMatchObject({ name: "edit", title: "✏️ a.ts +1", pace: "quick" });
    expect(
      toolCallOf({ type: "mcpToolCall", id: "m", server: "teleclaude", tool: "send" }),
    ).toMatchObject({ name: "mcp__teleclaude__send", pace: "slow" });
    expect(toolCallOf({ type: "commandExecution", id: "c", command: "make" })).toMatchObject({
      pace: "slow",
    });
    expect(toolCallOf({ type: "reasoning", id: "r" })).toBeUndefined();
  });

  it("reads a reached limit, and when it lifts", () => {
    expect(
      limitsOf({
        primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 100 },
        secondary: { usedPercent: 95, windowDurationMins: 10_080, resetsAt: 50 },
        rateLimitReachedType: "rateLimitReached",
      }),
    ).toEqual({
      reading: {
        windows: [
          { kind: "five_hour", percentUsed: 100, resetsAt: 100_000 },
          { kind: "seven_day", percentUsed: 95, resetsAt: 50_000 },
        ],
        limited: true,
        resetsAt: 100_000,
      },
      near: true,
    });
    expect(limitsOf({ primary: null, secondary: null })).toBeUndefined();
  });

  it("maps Codex's errors to the runner's kinds", () => {
    expect(apiErrorOf({ message: "busy", codexErrorInfo: "serverOverloaded" }).kind).toBe(
      "overloaded",
    );
    expect(
      apiErrorOf({
        message: "x",
        codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } },
      }),
    ).toEqual({ kind: "server_error", info: { status: 502, message: "x" } });
    expect(apiErrorOf({ codexErrorInfo: "somethingNew" })).toEqual({
      kind: "unknown",
      info: { type: "somethingNew" },
    });
  });

  it("answers permission requests by what was asked", () => {
    const asked = { permissions: { network: { enabled: true } } };
    expect(answerOf("item/permissions/requestApproval", asked, { kind: "allow" })).toEqual({
      result: { permissions: { network: { enabled: true } }, scope: "turn" },
    });
    expect(
      answerOf("item/fileChange/requestApproval", {}, { kind: "deny", message: "no" }),
    ).toEqual({ result: { decision: "decline" } });
    expect(controlRequestOf("3", "item/permissions/requestApproval", asked)).toMatchObject({
      kind: "permission",
      tool: "permissions",
      input: { network: { enabled: true } },
    });
  });

  it("names its provider, and has the stall checks' processes and the limits' readings", () => {
    expect(codexAdapter.provider).toBe("codex");
    expect(codexAdapter.processes).toBeDefined();
    const limits = codexAdapter.limits?.(
      () => ({}),
      60_000,
      () => {},
    );
    expect(limits?.budget).toBeDefined();
  });

  it("reads no other source's limits", async () => {
    const limits = codexAdapter.limits?.(
      () => ({}),
      60_000,
      () => {},
    );
    expect(await limits?.limits("claude", 1000)).toBeUndefined();
  });

  it("starts codex app-server with the config's arguments", () => {
    expect(
      codexAdapter.args({
        executable: "/x/codex",
        configArgs: ["--enable", "f"],
        extraArgs: ["-c", "k=v"],
      }),
    ).toEqual(["/x/codex", "app-server", "--enable", "f", "-c", "k=v"]);
    expect(codexAdapter.connect(["bot"])).toEqual([]);
  });
});

/** A `codex app-server` that answers `initialize`, then `account/rateLimits/read` with `read`. */
function fakeAppServer(read: Record<string, unknown>) {
  const sent: Record<string, unknown>[] = [];
  const envs: NodeJS.ProcessEnv[] = [];
  let killed = 0;
  const start = (env: NodeJS.ProcessEnv): CodexProcess => {
    envs.push(env);
    let onLine: ((line: string) => void) | undefined;
    return {
      write: (line) => {
        const message = JSON.parse(line) as Record<string, unknown>;
        sent.push(message);
        const answer =
          message.method === "initialize"
            ? { result: { userAgent: "codex/0.179.0" } }
            : message.method === "account/rateLimits/read"
              ? read
              : undefined;
        if (message.id !== undefined && answer !== undefined) {
          queueMicrotask(() => onLine?.(JSON.stringify({ id: message.id, ...answer })));
        }
      },
      onLine: (listener) => {
        onLine = listener;
      },
      onExit: () => {},
      kill: () => {
        killed++;
      },
    };
  };
  return { start, sent, envs, killed: () => killed };
}

describe("a Codex plan's limits, as the custodian reads them", () => {
  const PLAN = { name: "pics", kind: "codex-home", folder: "/custody/pics" };

  it("reads account/rateLimits/read in the plan's environment, and nothing else", async () => {
    const fake = fakeAppServer({
      // As codex app-server answers (app-server/tests/suite/v2/rate_limits.rs).
      result: {
        ordinaryUsageAllowed: true,
        rateLimits: {
          limitId: "codex",
          primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1_800_000_000 },
          secondary: { usedPercent: 5, windowDurationMins: 10_080, resetsAt: 1_800_100_000 },
          rateLimitReachedType: null,
        },
        rateLimitsByLimitId: null,
      },
    });
    const reading = await codexPlanLimits(PLAN, () => {}, fake.start);
    expect(reading).toEqual({
      windows: [
        { kind: "five_hour", percentUsed: 42, resetsAt: 1_800_000_000_000 },
        { kind: "seven_day", percentUsed: 5, resetsAt: 1_800_100_000_000 },
      ],
      limited: false,
    });
    expect(fake.envs.map((env) => env.CODEX_HOME)).toEqual(["/custody/pics"]);
    expect(fake.sent.map((each) => each.method)).toEqual([
      "initialize",
      "initialized",
      "account/rateLimits/read",
    ]);
    expect(fake.killed()).toBe(1);
  });

  it("reads a reached limit, and nothing from an error or a snapshot without windows", async () => {
    const limited = await codexPlanLimits(
      PLAN,
      () => {},
      fakeAppServer({
        result: {
          rateLimits: {
            primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1_800_000_000 },
            rateLimitReachedType: "rateLimitReached",
          },
        },
      }).start,
    );
    expect(limited).toMatchObject({ limited: true, resetsAt: 1_800_000_000_000 });
    const lines: string[] = [];
    expect(
      await codexPlanLimits(
        PLAN,
        (line) => lines.push(line),
        fakeAppServer({ error: { message: "not signed in" } }).start,
      ),
    ).toBeUndefined();
    expect(lines.join("\n")).toContain("plan pics");
    expect(
      await codexPlanLimits(
        PLAN,
        () => {},
        fakeAppServer({ result: { rateLimits: { primary: null, secondary: null } } }).start,
      ),
    ).toBeUndefined();
  });

  it("reads no access-token plan's (its sessions report their own)", async () => {
    const fake = fakeAppServer({ result: {} });
    expect(
      await codexPlanLimits({ ...PLAN, kind: "access-token" }, () => {}, fake.start),
    ).toBeUndefined();
    expect(fake.envs).toEqual([]);
  });

  it("is the Codex custody adapter's, not the harness adapter's", () => {
    expect(codexAdapter.custody?.readLimits).toBeTypeOf("function");
    expect(codexAdapter).not.toHaveProperty("modelCallReading");
  });
});
