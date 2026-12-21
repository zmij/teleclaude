/**
 * The logins' processes on this host (docs/design/credential-custody.md#adding-plans): `codex
 * login --device-auth` with the plan's folder as `CODEX_HOME`, and `claude setup-token` under a
 * pseudo-terminal (`script`, as it asks for the code interactively) with a throwaway
 * `CLAUDE_CONFIG_DIR`. Both are found on the custodian's `PATH` (the runner's that started it).
 * Each runs in a process group of its own, so a cancel ends all of it.
 */
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { LoginChild, LoginHost, LoginLaunch } from "./login.js";

/**
 * Claude's prompt: a wide terminal, so the sign-in address and the token aren't wrapped across
 * lines. A fixed text: nothing of the request goes into it.
 */
const CLAUDE_COMMAND = "stty cols 4000 rows 50 2>/dev/null; exec claude setup-token";

/**
 * The pause between the code and Enter: typed together they arrive as a paste and nothing is
 * submitted (found in checking the mechanics, step 1 of the design).
 */
const ENTER_PAUSE_MS = 500;

function command(launch: LoginLaunch): { file: string; args: string[]; env: NodeJS.ProcessEnv } {
  if (launch.provider === "codex") {
    return {
      file: "codex",
      args: ["login", "--device-auth"],
      env: { ...process.env, CODEX_HOME: launch.dir },
    };
  }
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: launch.dir };
  // A token in the environment would stand in for the login being made.
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  return process.platform === "darwin"
    ? { file: "script", args: ["-q", "/dev/null", "sh", "-c", CLAUDE_COMMAND], env }
    : { file: "script", args: ["-q", "-f", "-e", "-c", CLAUDE_COMMAND, "/dev/null"], env };
}

export const processLoginHost: LoginHost = {
  spawn(launch: LoginLaunch): LoginChild {
    const { file, args, env } = command(launch);
    const child = spawn(file, args, {
      env,
      cwd: launch.dir,
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });
    const listeners: ((text: string) => void)[] = [];
    const emit = (chunk: Buffer): void => {
      const text = chunk.toString("utf8");
      for (const listener of listeners) {
        listener(text);
      }
    };
    child.stdout.on("data", emit);
    child.stderr.on("data", emit);
    child.stdin.on("error", () => {});
    const exited = new Promise<number | null>((resolve) => {
      child.once("error", () => resolve(null));
      child.once("exit", (code) => resolve(code));
    });
    return {
      onOutput: (listener) => {
        listeners.push(listener);
      },
      write: (text) => {
        if (child.stdin.writable) {
          child.stdin.write(text);
        }
      },
      kill: () => {
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
          return;
        }
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
      },
      exited,
    };
  },
  throwaway: () => mkdtemp(path.join(tmpdir(), "teleclaude-login-")),
  pause: () => delay(ENTER_PAUSE_MS),
};
