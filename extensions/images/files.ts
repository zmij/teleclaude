import { writeFile } from "node:fs/promises";
import path from "node:path";
import { type GeneratedImage, mimeExtension } from "../../src/shared/images.js";

/**
 * Writes a result's images as files in `dir`, which must exist (as for `download`):
 * `<stem>-<n>.<ext>`, readable by the switchboard's user only, never over a file that is there.
 * Returns their paths, in order.
 */
export async function writeImageFiles(
  images: readonly GeneratedImage[],
  dir: string,
  stem: string,
): Promise<string[]> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(stem)) {
    throw new Error(`${stem} is not a file name's stem (A-Z, a-z, 0-9, - and _)`);
  }
  const paths: string[] = [];
  for (const [index, image] of images.entries()) {
    const file = path.join(dir, `${stem}-${index + 1}.${mimeExtension(image.mime)}`);
    await writeFile(file, image.bytes, { flag: "wx", mode: 0o600 });
    paths.push(file);
  }
  return paths;
}
