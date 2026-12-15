import { mkdir, mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sessionFiles } from "./contents.js";

describe("the files a session-send hands over (ctl's check)", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-contents-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("takes 1 to 10 regular files by absolute path", async () => {
    const a = path.join(dir, "a.txt");
    await writeFile(a, "a");
    expect(await sessionFiles(JSON.stringify([a, a]))).toEqual([a, a]);
    await expect(sessionFiles("[]")).rejects.toThrow(/1 to 10/);
    await expect(sessionFiles(JSON.stringify(Array(11).fill(a)))).rejects.toThrow(/1 to 10/);
    await expect(sessionFiles("not json")).rejects.toThrow(/JSON array/);
    await expect(sessionFiles(JSON.stringify(["a.txt"]))).rejects.toThrow(/absolute/);
  });

  it("refuses a folder with how to pack it, an empty file and one over 50 MB", async () => {
    const folder = path.join(dir, "work");
    await mkdir(folder);
    await expect(sessionFiles(JSON.stringify([folder]))).rejects.toThrow(/is a folder.*tar -czf/);
    const empty = path.join(dir, "empty");
    await writeFile(empty, "");
    await expect(sessionFiles(JSON.stringify([empty]))).rejects.toThrow(/empty/);
    const big = path.join(dir, "big");
    await writeFile(big, "");
    await truncate(big, 50 * 1024 * 1024 + 1);
    await expect(sessionFiles(JSON.stringify([big]))).rejects.toThrow(/50 MB/);
    await expect(sessionFiles(JSON.stringify([path.join(dir, "none")]))).rejects.toThrow(
      /does not exist/,
    );
  });
});
