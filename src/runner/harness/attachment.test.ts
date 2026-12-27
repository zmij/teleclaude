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

  it("attaches the session as headless, with the harness and model it named", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "attachment-"));
    const calls: { args: string[]; env?: Readonly<Record<string, string>> }[] = [];
    let attached!: () => void;
    const attachedOnce = new Promise<void>((resolve) => {
      attached = resolve;
    });
    const attachment = runnerAttachment({
      cwd: "/p",
      name: "main",
      bundle: "/dist/teleclaude.mjs",
      bots: [
        {
          bot: "one",
          roles: [],
          // A switchboard that takes the registration and stays.
          connect: async () => ({
            request: async () => ({ type: "response", id: 1, ok: true }) as never,
            onEvent: () => {},
            onClose: () => {},
            close: () => {},
          }),
        },
      ],
      ctl: () => async (args, options) => {
        calls.push({ args, ...(options?.env !== undefined && { env: options.env }) });
        if (args[0] === "attach") {
          attached();
        }
        return { ok: true };
      },
      deliver: () => {},
      keepLatest: async () => {},
      env: {},
      log: () => {},
      debug: () => {},
      sessionFile: path.join(dir, "s.session.json"),
    });
    await attachment.started("thread-1");
    // What the harness says right after naming the session, before the switchboard answers.
    attachment.observe({ type: "session", id: "thread-1", harness: "codex 0.179.0", model: "a" });
    await attachedOnce;
    // Its answer taken: attached.
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual([
      {
        args: ["attach", "--model=a"],
        env: { TELECLAUDE_RUNNER: "1", TELECLAUDE_HARNESS: "codex 0.179.0" },
      },
    ]);
    // A model switch: told at the next turn's start.
    attachment.observe({ type: "init", model: "b" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls[1]?.args).toEqual(["session-model", "--model=b"]);
    attachment.stop();
  });
});
