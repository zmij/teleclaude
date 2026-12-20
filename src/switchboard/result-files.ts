import { stat, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Writes a model result's files into a session's folder (the switchboard's own user's session:
 * docs/design/model-tools.md#the-session-tool). The folder must exist, as for `download`; each
 * file is new (never over one that is there, never through a link), readable by its owner only.
 * Returns their paths, in order.
 */
export async function writeResultFiles(
  dir: string,
  files: readonly { bytes: Uint8Array; name: string }[],
): Promise<string[]> {
  if (!path.isAbsolute(dir)) {
    throw new Error(`${dir} is not an absolute path`);
  }
  const info = await stat(dir).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    throw new Error(`${dir} is not a directory (any more)`);
  }
  const paths: string[] = [];
  for (const file of files) {
    const name = path.basename(file.name);
    if (name === "" || name.startsWith(".")) {
      throw new Error(`${JSON.stringify(file.name)} is not a file's name`);
    }
    const target = path.join(dir, name);
    await writeFile(target, file.bytes, { flag: "wx", mode: 0o600 });
    paths.push(target);
  }
  return paths;
}
