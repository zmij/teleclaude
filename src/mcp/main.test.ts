import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { mcpCommand } from "./main.js";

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
    expect(out.map((line) => JSON.parse(line))).toEqual([
      { jsonrpc: "2.0", id: 1, result: { tools: [] } },
    ]);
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
