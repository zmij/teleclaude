import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildLabel, readBuild } from "./version.js";

describe("readBuild", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-version-"));
    await mkdir(path.join(dir, ".claude-plugin"));
    await mkdir(path.join(dir, "dist"));
    await writeFile(path.join(dir, ".claude-plugin", "plugin.json"), '{"version":"0.1.42"}');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("reads a checkout's version, from dist/ or deeper", () => {
    expect(readBuild(path.join(dir, "dist", "switchboard.mjs"))).toEqual({ version: "0.1.42" });
  });

  it("adds a release's source commit", async () => {
    await writeFile(
      path.join(dir, "RELEASE"),
      "teleclaude plugin 0.1.42\nbuilt from 253031570ea1476e4f02b4025203afb1001f1fbdb9b1d152e19a961829c0cc53\n",
    );
    const build = readBuild(path.join(dir, "dist", "switchboard.mjs"));
    expect(build).toEqual({ version: "0.1.42", source: "253031570ea1" });
    expect(buildLabel(build)).toBe("0.1.42 (253031570ea1)");
  });

  it("says unknown without a manifest", async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), "teleclaude-noversion-"));
    try {
      expect(readBuild(path.join(elsewhere, "x.mjs"))).toEqual({ version: "unknown" });
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });
});
