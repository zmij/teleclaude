import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MCP_SERVER_ENV, mcpServerEnv, runnerAttachment } from "./attachment.js";

describe("the MCP server's environment", () => {
  it("passes on the runner's variables it finds the switchboards by, and names the session", () => {
    const env = mcpServerEnv(
      {
        XDG_RUNTIME_DIR: "/run/user/1000",
        TELECLAUDE_BOT: "bot",
        TELECLAUDE_CONFIG: "/c/config.yaml",
        XDG_STATE_HOME: "",
        OPENAI_API_KEY: "sk-fake",
        HOME: "/home/u",
      },
      "/run/user/1000/teleclaude/sessions/x.session.json",
      "main",
    );
    expect(env).toEqual({
      XDG_RUNTIME_DIR: "/run/user/1000",
      TELECLAUDE_BOT: "bot",
      TELECLAUDE_CONFIG: "/c/config.yaml",
      TELECLAUDE_SESSION_FILE: "/run/user/1000/teleclaude/sessions/x.session.json",
      TELECLAUDE_NAME: "main",
    });
  });

  it("forwards the runtime directory, which the switchboard's socket is under", () => {
    expect(MCP_SERVER_ENV).toContain("XDG_RUNTIME_DIR");
    expect(MCP_SERVER_ENV).toContain("TELECLAUDE_BOT");
  });
});

describe("the runner's attachment", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("gives the harness teleclaude's MCP server, and names the session to it once it starts", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "attachment-"));
    const sessionFile = path.join(dir, "sessions", "s.session.json");
    const attachment = runnerAttachment({
      cwd: "/p",
      name: "main",
      bundle: "/dist/teleclaude.mjs",
      bots: [],
      ctl: () => async () => ({ ok: true }),
      deliver: () => {},
      keepLatest: async () => {},
      env: { XDG_RUNTIME_DIR: "/run/user/1000" },
      log: () => {},
      debug: () => {},
      sessionFile,
      node: "/usr/bin/node",
    });
    expect(attachment.mcpServers).toEqual({
      teleclaude: {
        command: "/usr/bin/node",
        args: ["/dist/teleclaude.mjs", "mcp"],
        env: {
          XDG_RUNTIME_DIR: "/run/user/1000",
          TELECLAUDE_SESSION_FILE: sessionFile,
          TELECLAUDE_NAME: "main",
        },
        trusted: true,
      },
    });
    await attachment.started("thread-1");
    expect(JSON.parse(await readFile(sessionFile, "utf8"))).toEqual({ sessionId: "thread-1" });
    attachment.stop();
  });
});
