import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { flushed } from "./exit.js";

describe("flushed", () => {
  it("waits for every stream's queued writes", async () => {
    const pending: (() => void)[] = [];
    const stream = {
      write(_chunk: string, callback: () => void): boolean {
        pending.push(callback);
        return false;
      },
    };
    let done = false;
    const wait = flushed([stream, stream]).then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    for (const callback of pending) {
      callback();
    }
    await wait;
    expect(done).toBe(true);
  });

  it("keeps output over a pipe's buffer when the process exits right after writing", async () => {
    const size = 300_000;
    const script = [
      `import { exitFlushed } from ${JSON.stringify(new URL("./exit.ts", import.meta.url).pathname)};`,
      `process.stdout.write("x".repeat(${size}));`,
      "await exitFlushed(0);",
    ].join("\n");
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--input-type=module", "-e", script],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    let received = 0;
    // A slow reader: the pipe fills before the child exits.
    child.stdout.pause();
    setTimeout(() => child.stdout.resume(), 200);
    child.stdout.on("data", (chunk: Buffer) => {
      received += chunk.length;
    });
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    expect(code).toBe(0);
    expect(received).toBe(size);
  });
});
