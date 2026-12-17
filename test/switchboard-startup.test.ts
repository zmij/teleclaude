import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectOrStart } from "../src/shared/launcher.js";
import { processExists } from "../src/switchboard/lock.js";

/**
 * Concurrent lazy start-up with real processes: many clients find no switchboard
 * and each starts one; the lock must leave exactly one running.
 */
describe.skipIf(process.platform === "win32")("concurrent switchboard start-up", () => {
  let dir: string;
  let fixture: string;
  const sockets: Socket[] = [];

  const winners = async () =>
    (await readFile(path.join(dir, "winners"), "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .map(Number);

  const start = () =>
    connectOrStart({
      connect: () =>
        new Promise<Socket>((resolve, reject) => {
          const socket = connect(path.join(dir, "bot.sock"));
          socket.once("connect", () => {
            sockets.push(socket);
            resolve(socket);
          });
          socket.once("error", reject);
        }),
      command: [process.execPath, fixture, dir],
      logPath: path.join(dir, "bot.log"),
      timeoutMs: 15_000,
    });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-start-"));
    fixture = path.join(dir, "lock-holder.mjs");
    await build({
      entryPoints: [path.join(import.meta.dirname, "fixtures/lock-holder.ts")],
      outfile: fixture,
      bundle: true,
      platform: "node",
      format: "esm",
      logLevel: "silent",
    });
  });

  afterAll(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    for (const pid of await winners()) {
      if (processExists(pid)) {
        process.kill(pid, "SIGKILL");
      }
    }
    // Losing starters may still be writing their logs as they exit.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("leaves exactly one switchboard when many clients start one at once", async () => {
    await Promise.all(Array.from({ length: 8 }, start));

    const won = await winners();
    expect(won).toHaveLength(1);
    expect(processExists(won[0] as number)).toBe(true);
  }, 30_000);

  it("connects to the running switchboard without starting another", async () => {
    await start();
    expect(await winners()).toHaveLength(1);
  });

  it("recovers from a crashed switchboard's stale lock and socket", async () => {
    const [first] = await winners();
    process.kill(first as number, "SIGKILL");
    while (processExists(first as number)) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    await Promise.all(Array.from({ length: 4 }, start));

    const won = await winners();
    expect(won).toHaveLength(2);
    expect(won[1]).not.toBe(first);
    expect(processExists(won[1] as number)).toBe(true);
  }, 30_000);
});

/**
 * Hosts kill a plugin's helper process together with its descendants. The
 * switchboard is shared, so it must not be among them.
 */
describe.skipIf(process.platform === "win32")(
  "switchboard outlives the process that started it",
  () => {
    let dir: string;
    let holder: string;
    let starter: string;
    let winner: number | undefined;
    let starterPid: number | undefined;

    const descendants = (pid: number): number[] => {
      const children = (spawnSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).stdout ?? "")
        .split("\n")
        .filter(Boolean)
        .map(Number);
      return children.flatMap((child) => [child, ...descendants(child)]);
    };

    beforeAll(async () => {
      dir = await mkdtemp(path.join(tmpdir(), "teleclaude-detach-"));
      holder = path.join(dir, "lock-holder.mjs");
      starter = path.join(dir, "starter.mjs");
      for (const [name, outfile] of [
        ["lock-holder", holder],
        ["starter", starter],
      ] as const) {
        await build({
          entryPoints: [path.join(import.meta.dirname, `fixtures/${name}.ts`)],
          outfile,
          bundle: true,
          platform: "node",
          format: "esm",
          logLevel: "silent",
        });
      }
    });

    afterAll(async () => {
      for (const pid of [winner, starterPid]) {
        if (pid !== undefined && processExists(pid)) {
          process.kill(pid, "SIGKILL");
        }
      }
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });

    it("keeps running when the starter's whole process tree is killed", async () => {
      const child = spawn(process.execPath, [starter, dir, holder], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      starterPid = child.pid;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("the starter never connected")), 15_000);
        child.stdout.on("data", (chunk: Buffer) => {
          if (chunk.toString().includes("connected")) {
            clearTimeout(timer);
            resolve();
          }
        });
      });
      winner = Number((await readFile(path.join(dir, "winners"), "utf8")).trim());
      const tree = descendants(child.pid as number);
      expect(tree).not.toContain(winner);

      for (const pid of [child.pid as number, ...tree]) {
        process.kill(pid, "SIGKILL");
      }
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(processExists(winner)).toBe(true);
    }, 30_000);
  },
);
