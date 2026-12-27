import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { mcpCall, mcpCommand, mcpList } from "./main.js";

describe("mcpCommand", () => {
  it("serves the session until stdin closes", async () => {
    const input = new PassThrough();
    const out: string[] = [];
    const done = mcpCommand({
      env: { CLAUDE_CODE_SESSION_ID: "s" },
      cwd: "/p",
      version: "1.0.0",
      ctl: () => async () => ({ ok: true }),
      input,
      write: (line) => out.push(line),
      err: () => {},
    });
    input.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
    expect(await done).toBe(0);
    const [reply] = out.map((line) => JSON.parse(line));
    expect(reply.id).toBe(1);
    expect(reply.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "send",
      "send_media",
      "edit",
      "forward",
      "poll",
      "session_send",
      "spawn",
      "sessions",
      "session_name",
      "status",
      "manage_group",
      "manage_members",
      "manage_topics",
      "tag_watch",
      "topic_watch",
      "widget_handler",
      "widget_create",
      "widget_update",
      "widgets",
      "app_publish",
      "app_link",
      "app_discard",
      "apps",
      "delegate",
      "inline",
      "all_watch",
      "claim",
      "doctor",
      "command_answer",
      "welcome_post",
      "widget_answer",
      "app_answer",
      "app_push",
      "reply",
      "escalate",
      "contacts",
      "topics",
      "info",
      "history",
      "history_count",
      "pins",
      "jobs",
      "usage",
      "logs",
      "polls",
      "poll_results",
      "poll_close",
      "unsend",
      "transcribe",
      "download",
      "react",
      "subscribe_reactions",
      "chat_action",
      "access",
      "bots",
      "bot_profile",
      "sticker_create",
      "sticker_pack",
      "upload_link",
      "secret_link",
      "keep",
      "secretary",
      "button_presses",
      "timer",
      "request_user",
    ]);
  });

  it("acts for the session the runner's file names, read at each call", async () => {
    const file = path.join(await mkdtemp(path.join(tmpdir(), "tc-mcp-")), "session.json");
    const input = new PassThrough();
    const out: string[] = [];
    const sessions: unknown[] = [];
    const done = mcpCommand({
      env: { TELECLAUDE_SESSION_FILE: file, TELECLAUDE_NAME: "main" },
      cwd: "/p",
      version: "1.0.0",
      ctl: (session) => async (args) => {
        // Not the extension tools' asking (`bots`), which follows a call until a bot answers.
        if (args[0] === "topics") {
          sessions.push(session);
        }
        return { ok: true, topics: { chatId: -1, topics: [] } };
      },
      input,
      write: (line) => out.push(line),
      err: () => {},
    });
    const call = (id: number) =>
      `${JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "topics", arguments: { bot: "b", chat_id: -1 } },
      })}\n`;
    input.write(call(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await writeFile(file, JSON.stringify({ sessionId: "thread-1" }));
    input.end(call(2));
    expect(await done).toBe(0);
    const replies = out.map((line) => JSON.parse(line));
    expect(replies[0].result.isError).toBe(true);
    expect(replies[0].result.content[0].text).toContain("the session has not started yet");
    expect(replies[1].result.isError).toBeUndefined();
    expect(sessions).toEqual([{ id: "thread-1", project: "/p", name: "main" }]);
  });

  it("refuses to run outside a session", async () => {
    const errs: string[] = [];
    const code = await mcpCommand({
      env: {},
      cwd: "/p",
      version: "1.0.0",
      ctl: () => async () => ({ ok: true }),
      input: new PassThrough(),
      write: () => {},
      err: (line) => errs.push(line),
    });
    expect(code).toBe(2);
    expect(errs[0]).toContain("no session to act for");
  });
});

describe("mcpList and mcpCall", () => {
  it("lists the tools' definitions", () => {
    const out: string[] = [];
    expect(mcpList((line) => out.push(line))).toBe(0);
    const reply = JSON.parse(out[0] ?? "{}");
    expect(reply.ok).toBe(true);
    expect(reply.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "send",
      "send_media",
      "edit",
      "forward",
      "poll",
      "session_send",
      "spawn",
      "sessions",
      "session_name",
      "status",
      "manage_group",
      "manage_members",
      "manage_topics",
      "tag_watch",
      "topic_watch",
      "widget_handler",
      "widget_create",
      "widget_update",
      "widgets",
      "app_publish",
      "app_link",
      "app_discard",
      "apps",
      "delegate",
      "inline",
      "all_watch",
      "claim",
      "doctor",
      "command_answer",
      "welcome_post",
      "widget_answer",
      "app_answer",
      "app_push",
      "reply",
      "escalate",
      "contacts",
      "topics",
      "info",
      "history",
      "history_count",
      "pins",
      "jobs",
      "usage",
      "logs",
      "polls",
      "poll_results",
      "poll_close",
      "unsend",
      "transcribe",
      "download",
      "react",
      "subscribe_reactions",
      "chat_action",
      "access",
      "bots",
      "bot_profile",
      "sticker_create",
      "sticker_pack",
      "upload_link",
      "secret_link",
      "keep",
      "secretary",
      "button_presses",
      "timer",
      "request_user",
    ]);
    expect(reply.tools[0].inputSchema.type).toBe("object");
  });

  it("makes one call for a session, and refuses what isn't one", async () => {
    const out: string[] = [];
    const ctlCalls: string[][] = [];
    const deps = (input: string) => ({
      ctl: () => async (args: string[]) => {
        ctlCalls.push(args);
        return { ok: true, topics: { chatId: -1, topics: [] } };
      },
      readInput: async () => input,
      write: (line: string) => out.push(line),
    });
    const session = { id: "s", project: "/p" };
    expect(await mcpCall({ tool: "topics", session }, deps('{"bot":"b","chat_id":-1}'))).toBe(0);
    expect(JSON.parse(out.at(-1) ?? "")).toEqual({
      ok: true,
      text: "@b has seen no topics in chat -1.",
    });
    expect(ctlCalls).toEqual([["topics", "--chat=-1"]]);
    expect(await mcpCall({ tool: "nope", session }, deps("{}"))).toBe(1);
    expect(await mcpCall({ tool: "topics", session }, deps("[1]"))).toBe(1);
    expect(await mcpCall({ tool: "topics", session }, deps("{bad"))).toBe(1);
  });

  it("makes its call in a span, the ctl runs inside it, never the arguments", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const contexts: (string | undefined)[] = [];
    const deps = {
      ctl: () => async () => {
        contexts.push(tracer.currentContext()?.traceparent);
        return { ok: false, error: "not-attached", message: "no" };
      },
      readInput: async () => '{"bot":"b","chat_id":-1,"secret":"sk-ant-x"}',
      write: () => {},
      tracer,
    };
    expect(await mcpCall({ tool: "topics", session: { id: "s", project: "/p" } }, deps)).toBe(0);
    expect(spans.map((span) => [span.name, span.kind, span.error, span.attributes])).toEqual([
      [
        "tools/call topics",
        "server",
        "tool_error",
        {
          "mcp.method.name": "tools/call",
          "network.transport": "pipe",
          "gen_ai.tool.name": "topics",
          "gen_ai.operation.name": "execute_tool",
          "error.type": "tool_error",
        },
      ],
    ]);
    expect(contexts).toEqual([`00-${spans[0]?.traceId}-${spans[0]?.spanId}-01`]);
    expect(JSON.stringify(spans)).not.toMatch(/sk-ant/);
  });

  it("answers the latest chat it is given, in place of the session's", async () => {
    const out: string[] = [];
    const ctlCalls: { args: string[]; bot?: string; stdin?: string }[] = [];
    const deps = {
      ctl:
        () =>
        async (args: string[], options: { bot?: string } = {}) => {
          ctlCalls.push({ args, ...options });
          return { ok: true, sent: { messageIds: [2] } };
        },
      readInput: async () => '{"text":"hi"}',
      write: (line: string) => out.push(line),
    };
    const session = { id: "s", project: "/p" };
    const latest = JSON.stringify({ bot: "b", chatId: -3, threadId: 4 });
    expect(await mcpCall({ tool: "reply", session, latest }, deps)).toBe(0);
    expect(ctlCalls).toEqual([
      { args: ["send", "--chat=-3", "--thread=4"], bot: "b", stdin: "hi" },
    ]);
    expect(JSON.parse(out.at(-1) ?? "").text).toBe("Sent (message #2).");
    expect(await mcpCall({ tool: "reply", session, latest: '{"bot":1}' }, deps)).toBe(1);
  });

  it("carries the session's meter on a send, and says how the send went", async () => {
    const out: string[] = [];
    const ctlCalls: string[][] = [];
    let answer: Record<string, unknown> = { ok: true, bot: "b", sent: { messageIds: [5] } };
    const deps = {
      ctl: () => async (args: string[]) => {
        ctlCalls.push(args);
        return answer as { ok: boolean };
      },
      readInput: async () => '{"text":"hi","bot":"b","chat_id":-1}',
      write: (line: string) => out.push(line),
    };
    const session = { id: "s", project: "/p" };
    expect(await mcpCall({ tool: "send", session, meter: '{"in":1}' }, deps)).toBe(0);
    expect(ctlCalls).toEqual([["send", "--chat=-1", '--meter={"in":1}']]);
    expect(JSON.parse(out.at(-1) ?? "")).toEqual({
      ok: true,
      text: "Sent to Telegram via b (message #5).",
      metered: { bot: "b" },
    });
    answer = { ok: false, error: "not-running", message: "no switchboard" };
    await mcpCall({ tool: "send", session, meter: '{"in":1}' }, deps);
    expect(JSON.parse(out.at(-1) ?? "")).toEqual({
      ok: true,
      text: "teleclaude: no switchboard",
      isError: true,
      metered: { bot: "b", error: "not-running" },
    });
    // A call that makes no message says nothing of the meter.
    await mcpCall({ tool: "jobs", session, meter: '{"in":1}' }, deps);
    expect(JSON.parse(out.at(-1) ?? "").metered).toBeUndefined();
  });
});
