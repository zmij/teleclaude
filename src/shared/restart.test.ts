import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SwitchboardConnection } from "./client.js";
import { lockPid, RestartError, restartSwitchboard } from "./restart.js";

describe("restartSwitchboard", () => {
  let dir: string;
  let lock: string;
  let target: { socket: string; lock: string };
  let killed: [number, string][];
  let alive: Set<number>;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-restart-"));
    lock = path.join(dir, "bot.lock");
    target = { socket: path.join(dir, "bot.sock"), lock };
    killed = [];
    alive = new Set();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const base = {
    sessionId: "s1",
    timeoutMs: 300,
    sleep: () => new Promise<void>((resolve) => setTimeout(resolve, 5)),
    ownProcessAlive: (pid: number) => alive.has(pid),
    kill: (pid: number, signal: NodeJS.Signals) => {
      killed.push([pid, signal]);
      alive.delete(pid);
    },
  };

  /** A switchboard that answers shutdown by releasing its lock. */
  const answering = (requests: unknown[]) => async () =>
    ({
      request: async (body: unknown) => {
        requests.push(body);
        await unlink(lock);
        alive.clear();
        return {};
      },
      close: () => {},
    }) as unknown as SwitchboardConnection;

  it("asks the switchboard to shut down and waits for its lock to go", async () => {
    await writeFile(lock, "4242\n");
    alive.add(4242);
    const requests: unknown[] = [];
    const outcome = await restartSwitchboard(target, { ...base, connect: answering(requests) });
    expect(outcome).toEqual({ stopped: "requested", pid: 4242 });
    expect(requests).toEqual([{ type: "shutdown", sessionId: "s1" }]);
    expect(killed).toEqual([]);
  });

  it("passes the reason on to the switchboard", async () => {
    await writeFile(lock, "4242\n");
    alive.add(4242);
    const requests: unknown[] = [];
    await restartSwitchboard(target, {
      ...base,
      reason: "updating to 0.1.59",
      connect: answering(requests),
    });
    expect(requests).toEqual([{ type: "shutdown", sessionId: "s1", reason: "updating to 0.1.59" }]);
  });

  it("signals the process the lock names when the switchboard does not answer", async () => {
    await writeFile(lock, "4242\n");
    alive.add(4242);
    const outcome = await restartSwitchboard(target, {
      ...base,
      connect: async () => Promise.reject(new Error("ECONNREFUSED")),
    });
    expect(outcome).toMatchObject({ stopped: "signalled", pid: 4242 });
    expect(killed).toEqual([[4242, "SIGTERM"]]);
  });

  it("never signals a process that is not this user's or no longer runs", async () => {
    await writeFile(lock, "4242\n");
    const outcome = await restartSwitchboard(target, {
      ...base,
      connect: async () => Promise.reject(new Error("ECONNREFUSED")),
    });
    expect(outcome).toEqual({ stopped: "requested", pid: 4242 });
    expect(killed).toEqual([]);
  });

  it("reports nothing running without a lock or a socket", async () => {
    const outcome = await restartSwitchboard(target, {
      ...base,
      connect: async () => Promise.reject(new Error("ENOENT")),
    });
    expect(outcome).toEqual({ stopped: "not-running" });
  });

  it("gives up when the process outlives SIGTERM", async () => {
    await writeFile(lock, "4242\n");
    alive.add(4242);
    await expect(
      restartSwitchboard(target, {
        ...base,
        kill: (pid, signal) => killed.push([pid, signal]),
        connect: async () => Promise.reject(new Error("ECONNREFUSED")),
      }),
    ).rejects.toThrow(RestartError);
  });

  it("reads the lock's PID", async () => {
    await writeFile(lock, "77\n");
    expect(await lockPid(lock)).toBe(77);
    expect(await lockPid(path.join(dir, "missing"))).toBeUndefined();
  });
});
