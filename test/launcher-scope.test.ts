import { appendFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connectOrStart, type SpawnFn } from "../src/shared/launcher.js";

/**
 * The launcher with a fake spawn: the scoped start through systemd-run, the
 * fallback to a direct start, and an existing scope. No real systemd-run runs.
 */
describe("starting the switchboard in a systemd scope", () => {
  let dir: string;
  let logPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-scope-"));
    logPath = path.join(dir, "bot.log");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  interface Call {
    executable: string;
    args: readonly string[];
    env: NodeJS.ProcessEnv | undefined;
  }

  /** A spawn whose processes behave as `behave` says for each call (in order). */
  const fakeSpawn = (
    calls: Call[],
    behave: Array<{ output?: string; exit?: number; error?: string; serves?: boolean }>,
    state: { serving: boolean },
  ): SpawnFn =>
    ((executable: string, args: readonly string[], options: { env?: NodeJS.ProcessEnv }) => {
      const index = calls.length;
      calls.push({ executable, args, env: options.env });
      const plan = behave[index] ?? {};
      const listeners: {
        exit?: (code: number | null, signal: null) => void;
        error?: (e: Error) => void;
      } = {};
      setTimeout(() => {
        if (plan.output !== undefined) {
          appendFileSync(logPath, plan.output);
        }
        if (plan.error !== undefined) {
          listeners.error?.(new Error(plan.error));
          return;
        }
        if (plan.serves === true) {
          state.serving = true;
        }
        if (plan.exit !== undefined) {
          listeners.exit?.(plan.exit, null);
        }
      }, 5);
      return {
        on(event: "exit" | "error", listener: never) {
          listeners[event] = listener;
          return this;
        },
        unref() {},
      };
    }) as unknown as SpawnFn;

  const connector = (state: { serving: boolean }) => async () => {
    if (!state.serving) {
      throw new Error("ECONNREFUSED");
    }
    return "connected";
  };

  const command = ["/usr/bin/node", "switchboard.mjs", "--bot", "b"];

  it("starts through systemd-run in the scope, with the given environment", async () => {
    const calls: Call[] = [];
    const state = { serving: false };
    const result = await connectOrStart({
      connect: connector(state),
      command,
      logPath,
      env: { PATH: "/usr/bin" },
      scopeUnit: "teleclaude-switchboard-b.scope",
      spawn: fakeSpawn(calls, [{ serves: true, exit: 0 }], state),
      timeoutMs: 2000,
    });
    expect(result).toBe("connected");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.executable).toBe("systemd-run");
    expect(calls[0]?.args).toEqual([
      "--user",
      "--scope",
      "--unit=teleclaude-switchboard-b.scope",
      "--collect",
      "--quiet",
      "--",
      ...command,
    ]);
    expect(calls[0]?.env).toEqual({ PATH: "/usr/bin" });
  });

  it("starts directly without a scope", async () => {
    const calls: Call[] = [];
    const state = { serving: false };
    await connectOrStart({
      connect: connector(state),
      command,
      logPath,
      spawn: fakeSpawn(calls, [{ serves: true, exit: 0 }], state),
      timeoutMs: 2000,
    });
    expect(calls.map((call) => call.executable)).toEqual(["/usr/bin/node"]);
  });

  it("notes which build it starts, only when it starts one", async () => {
    const startNote = "starting the installed build 0.1.283, newer than this client's 0.1.281";
    const calls: Call[] = [];
    await connectOrStart({
      connect: connector({ serving: true }),
      command,
      logPath,
      startNote,
      spawn: fakeSpawn(calls, [], { serving: true }),
      timeoutMs: 2000,
    });
    expect(calls).toHaveLength(0);
    expect(await readFile(logPath, "utf8").catch(() => "")).not.toContain(startNote);
    const state = { serving: false };
    await connectOrStart({
      connect: connector(state),
      command,
      logPath,
      startNote,
      spawn: fakeSpawn(calls, [{ serves: true, exit: 0 }], state),
      timeoutMs: 2000,
    });
    expect(calls).toHaveLength(1);
    expect(await readFile(logPath, "utf8")).toContain(startNote);
  });

  const serviceStart = ["systemctl", "--user", "start", "teleclaude-switchboard-b.service"];

  it("starts the bot's service instead, when it has one, and connects once it serves", async () => {
    const calls: Call[] = [];
    const state = { serving: false };
    const result = await connectOrStart({
      connect: connector(state),
      command,
      logPath,
      scopeUnit: "teleclaude-switchboard-b.scope",
      serviceStart,
      spawn: fakeSpawn(calls, [{ exit: 0, serves: true }], state),
      timeoutMs: 2000,
    });
    expect(result).toBe("connected");
    expect(calls.map((call) => [call.executable, ...call.args])).toEqual([serviceStart]);
  });

  it("starts the switchboard itself when its service can't be started", async () => {
    const calls: Call[] = [];
    const state = { serving: false };
    const result = await connectOrStart({
      connect: connector(state),
      command,
      logPath,
      serviceStart,
      spawn: fakeSpawn(calls, [{ exit: 5 }, { serves: true, exit: 0 }], state),
      timeoutMs: 2000,
    });
    expect(result).toBe("connected");
    expect(calls.map((call) => call.executable)).toEqual(["systemctl", "/usr/bin/node"]);
    expect(await readFile(logPath, "utf8")).toContain(
      "could not start the switchboard through its service (systemctl exited with code 5)",
    );
  });

  it("falls back to a direct start when systemd-run is missing", async () => {
    const calls: Call[] = [];
    const state = { serving: false };
    await connectOrStart({
      connect: connector(state),
      command,
      logPath,
      scopeUnit: "teleclaude-switchboard-b.scope",
      spawn: fakeSpawn(
        calls,
        [{ error: "spawn systemd-run ENOENT" }, { serves: true, exit: 0 }],
        state,
      ),
      timeoutMs: 2000,
    });
    expect(calls.map((call) => call.executable)).toEqual(["systemd-run", "/usr/bin/node"]);
    expect(calls[1]?.args).toEqual(command.slice(1));
    expect(await readFile(logPath, "utf8")).toMatch(
      /could not start the switchboard in teleclaude-switchboard-b\.scope \(spawn systemd-run ENOENT\); starting it directly/,
    );
  });

  it("falls back to a direct start when systemd-run fails", async () => {
    const calls: Call[] = [];
    const state = { serving: false };
    await connectOrStart({
      connect: connector(state),
      command,
      logPath,
      scopeUnit: "teleclaude-switchboard-b.scope",
      spawn: fakeSpawn(
        calls,
        [
          {
            output: "Failed to connect to user scope bus via local transport: No medium found\n",
            exit: 1,
          },
          { serves: true, exit: 0 },
        ],
        state,
      ),
      timeoutMs: 2000,
    });
    expect(calls.map((call) => call.executable)).toEqual(["systemd-run", "/usr/bin/node"]);
    expect(await readFile(logPath, "utf8")).toMatch(
      /systemd-run exited with code 1\); starting it directly/,
    );
  });

  it("waits for the switchboard when its scope already exists", async () => {
    const calls: Call[] = [];
    const state = { serving: false };
    // Another client's switchboard comes up a little later.
    setTimeout(() => {
      state.serving = true;
    }, 150);
    const result = await connectOrStart({
      connect: connector(state),
      command,
      logPath,
      scopeUnit: "teleclaude-switchboard-b.scope",
      spawn: fakeSpawn(
        calls,
        [
          {
            output:
              "Failed to start transient scope unit: Unit teleclaude-switchboard-b.scope already exists.\n",
            exit: 1,
          },
        ],
        state,
      ),
      timeoutMs: 5000,
    });
    expect(result).toBe("connected");
    expect(calls.map((call) => call.executable)).toEqual(["systemd-run"]);
  });

  it("reports the switchboard's own failure in a scope as before", async () => {
    const calls: Call[] = [];
    const state = { serving: false };
    await expect(
      connectOrStart({
        connect: connector(state),
        command,
        logPath,
        scopeUnit: "teleclaude-switchboard-b.scope",
        spawn: fakeSpawn(calls, [{ output: "config: no bot named b\n", exit: 1 }], state),
        timeoutMs: 2000,
      }),
    ).rejects.toThrow(/the switchboard exited \(code 1\)/);
    expect(calls).toHaveLength(1);
  });

  it("reads only this start's output when classifying", async () => {
    // An old "already exists" line from an earlier start must not count.
    appendFileSync(
      logPath,
      "Failed to start transient scope unit: Unit teleclaude-switchboard-b.scope already exists.\n",
    );
    const calls: Call[] = [];
    const state = { serving: false };
    await expect(
      connectOrStart({
        connect: connector(state),
        command,
        logPath,
        scopeUnit: "teleclaude-switchboard-b.scope",
        spawn: fakeSpawn(calls, [{ output: "config: no bot named b\n", exit: 1 }], state),
        timeoutMs: 2000,
      }),
    ).rejects.toThrow(/the switchboard exited/);
  });
});
