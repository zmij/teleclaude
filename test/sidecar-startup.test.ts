import { mkdtemp, readFile, rm } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectOrStart } from "../src/shared/launcher.js";
import { processExists } from "../src/sidecar/lock.js";

/**
 * Concurrent lazy start-up with real processes: many clients find no sidecar
 * and each starts one; the lock must leave exactly one running.
 */
describe.skipIf(process.platform === "win32")("concurrent sidecar start-up", () => {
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
    await rm(dir, { recursive: true, force: true });
  });

  it("leaves exactly one sidecar when many clients start one at once", async () => {
    await Promise.all(Array.from({ length: 8 }, start));

    const won = await winners();
    expect(won).toHaveLength(1);
    expect(processExists(won[0] as number)).toBe(true);
  }, 30_000);

  it("connects to the running sidecar without starting another", async () => {
    await start();
    expect(await winners()).toHaveLength(1);
  });

  it("recovers from a crashed sidecar's stale lock and socket", async () => {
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
