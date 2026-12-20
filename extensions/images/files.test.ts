import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeImageFiles } from "./files.js";

describe("writeImageFiles", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-images-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes each image by its type, readable by its user only", async () => {
    const png = Uint8Array.from([1, 2, 3]);
    const jpeg = Uint8Array.from([4, 5]);
    const paths = await writeImageFiles(
      [
        { bytes: png, mime: "image/png" },
        { bytes: jpeg, mime: "image/jpeg" },
      ],
      dir,
      "job-1",
    );
    expect(paths).toEqual([path.join(dir, "job-1-1.png"), path.join(dir, "job-1-2.jpg")]);
    expect(new Uint8Array(await readFile(paths[0] as string))).toEqual(png);
    expect((await stat(paths[1] as string)).mode & 0o777).toBe(0o600);
  });

  it("never writes over a file, nor outside the folder", async () => {
    const image = { bytes: Uint8Array.from([1]), mime: "image/png" };
    await writeImageFiles([image], dir, "same");
    await expect(writeImageFiles([image], dir, "same")).rejects.toThrow(/EEXIST/);
    await expect(writeImageFiles([image], dir, "../up")).rejects.toThrow(/stem/);
    await expect(writeImageFiles([image], path.join(dir, "missing"), "x")).rejects.toThrow(
      /ENOENT/,
    );
  });
});
