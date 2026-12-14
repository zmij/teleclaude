import { link, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { measureDirSize, measureDisk, measureLoad } from "./measure-facts.js";

describe("measuring periodic facts", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-measure-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("reads the load and the CPUs sharing it", () => {
    const load = measureLoad(42);
    expect(load.at).toBe(42);
    expect(load.cpus).toBeGreaterThanOrEqual(1);
    expect(load.avg5).toBeGreaterThanOrEqual(0);
  });

  it("reads the free disk of the directory's filesystem", async () => {
    const disk = await measureDisk(dir, 7);
    expect(disk.at).toBe(7);
    expect(disk.total).toBeGreaterThan(0);
    expect(disk.free).toBeLessThanOrEqual(disk.total);
  });

  it("counts a directory's size, hard links once", async () => {
    const empty = await measureDirSize(dir, { budgetMs: 60_000 });
    await mkdir(path.join(dir, "sub"));
    await writeFile(path.join(dir, "sub", "a"), Buffer.alloc(64 * 1024, 1));
    const filled = await measureDirSize(dir, { budgetMs: 60_000 });
    expect(filled.complete).toBe(true);
    expect(filled.unreadable).toBe(0);
    expect(filled.bytes - empty.bytes).toBeGreaterThanOrEqual(64 * 1024);
    await link(path.join(dir, "sub", "a"), path.join(dir, "b"));
    const linked = await measureDirSize(dir, { budgetMs: 60_000 });
    expect(linked.bytes).toBe(filled.bytes);
  });

  it("stops at the time budget with a lower bound, and says so", async () => {
    await mkdir(path.join(dir, "sub"));
    await writeFile(path.join(dir, "sub", "a"), "x");
    let tick = 0;
    // The clock runs out right after the walk starts.
    const result = await measureDirSize(dir, { budgetMs: 1, clock: () => tick++ });
    expect(result).toMatchObject({ complete: false, timedOut: true });
  });

  it("counts a directory it cannot read as unreadable, never as nothing", async () => {
    const result = await measureDirSize(path.join(dir, "missing"), { budgetMs: 60_000 });
    expect(result).toMatchObject({ bytes: 0, complete: false, unreadable: 1 });
  });
});
