import { afterEach, describe, expect, it } from "vitest";
import { type ExecFile, ownerToolEnv, pluginCli, SESSION_MARKERS } from "./plugin-cli.js";

/** A fake execFile: records what the CLI would get, answers at once. Never runs claude. */
function fakeExec(answer: { error?: Error & { code?: number }; stdout?: string } = {}) {
  const runs: {
    file: string;
    args: string[];
    env: Record<string, string | undefined>;
    cwd: string;
    stdin?: string;
  }[] = [];
  const exec: ExecFile = (file, args, options, callback) => {
    const run: (typeof runs)[number] = { file, args, env: options.env, cwd: options.cwd };
    runs.push(run);
    queueMicrotask(() => callback(answer.error ?? null, answer.stdout ?? "", ""));
    return {
      stdin: {
        on: () => {},
        end: (data: string) => {
          run.stdin = data;
        },
      },
    };
  };
  return { exec, runs };
}

describe("the plugin CLI as the owner's tool", () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, saved);
  });

  it("runs claude without the markers of a Claude Code session, keeping the configuration", async () => {
    // As if the wrapper itself had been started from a session's shell.
    process.env.CLAUDECODE = "1";
    process.env.CLAUDE_CODE_CHILD_SESSION = "1";
    process.env.CLAUDE_CODE_ENTRYPOINT = "cli";
    process.env.CLAUDE_CODE_SESSION_ID = "s-1";
    process.env.CLAUDE_PID = "4242";
    process.env.CLAUDE_CONFIG_DIR = "/home/owner/.claude-work";
    const { exec, runs } = fakeExec({ stdout: "{}" });
    const cli = pluginCli(
      "/usr/bin/claude",
      "/work",
      { ANTHROPIC_BASE_URL: "http://proxy", CLAUDECODE: "1" },
      exec,
    );
    await cli.run(["plugin", "install", "x@y", "--json", "--accept-command", "a".repeat(64)]);
    const env = runs[0]?.env ?? {};
    for (const marker of SESSION_MARKERS) {
      expect(env).not.toHaveProperty(marker);
    }
    expect(env.CLAUDE_CONFIG_DIR).toBe("/home/owner/.claude-work");
    expect(env.ANTHROPIC_BASE_URL).toBe("http://proxy");
    expect(runs[0]?.file).toBe("/usr/bin/claude");
    expect(runs[0]?.cwd).toBe("/work");
  });

  it("puts input on stdin, never in the arguments, and always closes stdin", async () => {
    const { exec, runs } = fakeExec({ stdout: '{"saved":["k"]}' });
    const cli = pluginCli("claude", "/work", undefined, exec);
    const result = await cli.run(
      ["plugin", "configure", "x@y", "--values-stdin", "--json"],
      '{"k":"sk-FAKE"}',
    );
    expect(result).toEqual({ code: 0, stdout: '{"saved":["k"]}', stderr: "" });
    expect(runs[0]?.stdin).toBe('{"k":"sk-FAKE"}');
    expect(runs[0]?.args.join(" ")).not.toContain("sk-FAKE");
    await cli.run(["plugin", "list", "--json"]);
    expect(runs[1]?.stdin).toBe("");
  });

  it("reports the exit code of a failed run", async () => {
    const error = Object.assign(new Error("Command failed"), { code: 3 });
    const { exec } = fakeExec({ error });
    const result = await pluginCli("claude", "/work", undefined, exec).run(["plugin", "list"]);
    expect(result).toEqual({ code: 3, stdout: "", stderr: "Command failed" });
  });

  it("leaves every other variable as it is", () => {
    expect(ownerToolEnv({ CLAUDECODE: "1", PATH: "/bin", HOME: "/home/o", X: undefined })).toEqual({
      PATH: "/bin",
      HOME: "/home/o",
    });
  });
});
