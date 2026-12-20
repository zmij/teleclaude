import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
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
      "sticker_create",
      "sticker_pack",
      "upload_link",
      "secret_link",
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
      ctl: (session) => async () => {
        sessions.push(session);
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
      "sticker_create",
      "sticker_pack",
      "upload_link",
      "secret_link",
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
});
