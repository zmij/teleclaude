import { chmod, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { botPaths, ensureRuntimeDir, runtimeDir } from "./paths.js";

describe("runtimeDir", () => {
  it("uses XDG_RUNTIME_DIR when set", () => {
    expect(runtimeDir({ XDG_RUNTIME_DIR: "/run/user/1000" })).toBe("/run/user/1000/teleclaude");
  });

  it("falls back to a per-user directory in the temp dir", () => {
    expect(runtimeDir({})).toBe(path.join(tmpdir(), `teleclaude-${process.getuid?.() ?? "user"}`));
  });
});

describe("botPaths", () => {
  it("names files after the bot", () => {
    expect(botPaths("my_bot", "/run/t")).toEqual({
      socket: "/run/t/my_bot.sock",
      lock: "/run/t/my_bot.lock",
      log: "/run/t/my_bot.log",
    });
  });

  it("hashes the socket name when the path would be too long for a Unix socket", () => {
    const dir = `/${"d".repeat(60)}`;
    const paths = botPaths("b".repeat(64), dir);
    expect(path.dirname(paths.socket)).toBe(dir);
    expect(path.basename(paths.socket)).toMatch(/^[0-9a-f]{16}\.sock$/);
    expect(paths.lock).toBe(path.join(dir, `${"b".repeat(64)}.lock`));
  });
});

describe.skipIf(process.platform === "win32")("ensureRuntimeDir", () => {
  let base: string;

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), "teleclaude-paths-"));
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("creates a private directory", async () => {
    const dir = await ensureRuntimeDir(path.join(base, "rt"));
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
  });

  it("closes an existing directory to other users", async () => {
    const dir = path.join(base, "rt");
    await ensureRuntimeDir(dir);
    await chmod(dir, 0o755);
    await ensureRuntimeDir(dir);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
  });
});
