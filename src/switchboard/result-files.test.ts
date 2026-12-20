import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeResultFiles } from "./result-files.js";

describe("writing a model result's files into a session's folder", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-result-files-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes new files by their base names, readable by their owner only", async () => {
    const paths = await writeResultFiles(dir, [
      { bytes: new Uint8Array([1]), name: "img-1-1.png" },
      { bytes: new Uint8Array([2]), name: "../img-1-2.png" },
    ]);
    expect(paths).toEqual([path.join(dir, "img-1-1.png"), path.join(dir, "img-1-2.png")]);
    expect(await readFile(paths[1] as string)).toEqual(Buffer.from([2]));
    expect(((await stat(paths[0] as string)).mode & 0o777).toString(8)).toBe("600");
  });

  it("never writes over a file or through a link, nor into a folder that isn't there", async () => {
    await writeFile(path.join(dir, "taken.png"), "mine");
    await expect(
      writeResultFiles(dir, [{ bytes: new Uint8Array([1]), name: "taken.png" }]),
    ).rejects.toThrow();
    expect(await readFile(path.join(dir, "taken.png"), "utf8")).toBe("mine");
    await symlink(path.join(dir, "elsewhere.png"), path.join(dir, "link.png"));
    await expect(
      writeResultFiles(dir, [{ bytes: new Uint8Array([1]), name: "link.png" }]),
    ).rejects.toThrow();
    await expect(stat(path.join(dir, "elsewhere.png"))).rejects.toThrow();
    await expect(writeResultFiles(path.join(dir, "gone"), [])).rejects.toThrow(/not a directory/);
    await expect(writeResultFiles("relative", [])).rejects.toThrow(/absolute/);
    await expect(
      writeResultFiles(dir, [{ bytes: new Uint8Array([1]), name: ".hidden" }]),
    ).rejects.toThrow();
  });
});
