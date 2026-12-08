import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireLock, processExists } from "./lock.js";

describe("acquireLock", () => {
  let dir: string;
  let lockPath: string;

  const ago = (ms: number) => new Date(Date.now() - ms);
  const age = (ms: number) => utimes(lockPath, ago(ms), ago(ms));

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-lock-"));
    lockPath = path.join(dir, "bot.lock");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("takes a free lock and records the PID", async () => {
    const lock = await acquireLock(lockPath, { pid: 4242 });
    expect(lock).toBeDefined();
    expect(await readFile(lockPath, "utf8")).toBe("4242\n");
  });

  it("yields to a live holder that serves the socket", async () => {
    await writeFile(lockPath, "100\n");
    await age(60_000);
    const lock = await acquireLock(lockPath, {
      pid: 200,
      isAlive: () => true,
      isServing: async () => true,
    });
    expect(lock).toBeUndefined();
    expect(await readFile(lockPath, "utf8")).toBe("100\n");
  });

  it("yields to a holder that is still starting up", async () => {
    await writeFile(lockPath, "100\n");
    const lock = await acquireLock(lockPath, {
      pid: 200,
      isAlive: () => true,
      isServing: async () => false,
    });
    expect(lock).toBeUndefined();
  });

  it("yields to a lock created but not yet written", async () => {
    await writeFile(lockPath, "");
    expect(await acquireLock(lockPath, { pid: 200 })).toBeUndefined();
  });

  it("replaces the lock of a dead process", async () => {
    await writeFile(lockPath, "100\n");
    const lock = await acquireLock(lockPath, { pid: 200, isAlive: (pid) => pid !== 100 });
    expect(lock).toBeDefined();
    expect(await readFile(lockPath, "utf8")).toBe("200\n");
  });

  it("replaces an old lock whose PID was reused by a process serving nothing", async () => {
    await writeFile(lockPath, "100\n");
    await age(60_000);
    const lock = await acquireLock(lockPath, {
      pid: 200,
      isAlive: () => true,
      isServing: async () => false,
    });
    expect(lock).toBeDefined();
  });

  it("replaces an old empty or garbled lock", async () => {
    await writeFile(lockPath, "garbage");
    await age(60_000);
    expect(await acquireLock(lockPath, { pid: 200 })).toBeDefined();
  });

  it("clears a break file abandoned by a crashed process", async () => {
    await writeFile(lockPath, "100\n");
    const breakPath = `${lockPath}.break`;
    await writeFile(breakPath, "300\n");
    await utimes(breakPath, ago(60_000), ago(60_000));
    const lock = await acquireLock(lockPath, { pid: 200, isAlive: (pid) => pid === 200 });
    expect(lock).toBeDefined();
  });

  it("releases only its own lock", async () => {
    const lock = await acquireLock(lockPath, { pid: 4242 });
    await writeFile(lockPath, "999\n");
    await lock?.release();
    expect(await readFile(lockPath, "utf8")).toBe("999\n");

    await writeFile(lockPath, "4242\n");
    await lock?.release();
    await expect(readFile(lockPath, "utf8")).rejects.toThrow();
  });

  it("lets exactly one of many concurrent contenders replace a stale lock", async () => {
    await writeFile(lockPath, "100\n");
    const contenders = Array.from({ length: 12 }, (_, i) => 1000 + i);
    // Every contender is alive, the dead holder is not, and nobody serves yet,
    // so a winner's fresh lock must still count as live (start-up grace).
    const isAlive = (pid: number) => pid !== 100;
    const results = await Promise.all(
      contenders.map((pid) =>
        acquireLock(lockPath, { pid, isAlive, isServing: async () => false }),
      ),
    );

    expect(results.filter((lock) => lock !== undefined)).toHaveLength(1);
    const winner = Number.parseInt(await readFile(lockPath, "utf8"), 10);
    expect(contenders).toContain(winner);
  });
});

describe("processExists", () => {
  it("knows this process exists and a nonsense PID does not", () => {
    expect(processExists(process.pid)).toBe(true);
    expect(processExists(2 ** 22 + 12345)).toBe(false);
  });
});
