/**
 * scripts/install.sh against a release served from a folder (file://): a stand-in release with
 * the files the script reads, a stand-in ctl that records the launcher request, and a stand-in
 * `claude` where Claude Code is to be installed.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { beforeEach, describe, expect, it } from "vitest";

const run = promisify(execFile);
const SCRIPT = path.resolve("scripts/install.sh");

let root: string;
let home: string;
let served: string;
let bin: string;

beforeEach(async () => {
  // Resolved: macOS's temporary folder is under a link (/var is /private/var).
  root = await realpath(await mkdtemp(path.join(tmpdir(), "tc-install-")));
  home = path.join(root, "home");
  served = path.join(root, "served");
  bin = path.join(root, "bin");
  await mkdir(home, { recursive: true });
  await mkdir(served, { recursive: true });
  await mkdir(bin, { recursive: true });
});

/** A release of `version` served from `served`, its checksum right unless `badSum`. */
async function release(version: string, badSum = false): Promise<void> {
  const tree = path.join(root, `tree-${version}`);
  await mkdir(path.join(tree, ".claude-plugin"), { recursive: true });
  await mkdir(path.join(tree, "dist"), { recursive: true });
  await writeFile(path.join(tree, ".claude-plugin", "plugin.json"), JSON.stringify({ version }));
  await writeFile(path.join(tree, "dist", "teleclaude.mjs"), "console.log('teleclaude');\n");
  // ctl install-cli: records that it ran, from where, and answers as ctl does.
  await writeFile(
    path.join(tree, "dist", "ctl.mjs"),
    [
      'import { appendFileSync } from "node:fs";',
      `appendFileSync(${JSON.stringify(path.join(root, "ctl.log"))}, process.argv.slice(2).join(" ") + " from " + import.meta.dirname + "\\n");`,
      'console.log(JSON.stringify({ ok: true, path: "x", changed: true, onPath: false, action: "install" }));',
    ].join("\n"),
  );
  const tarball = path.join(served, "teleclaude.tar.gz");
  await run("tar", ["-czf", tarball, "-C", tree, "."]);
  const sum = createHash("sha256")
    .update(await readFile(tarball))
    .digest("hex");
  await writeFile(`${tarball}.sha256`, `${badSum ? "0".repeat(64) : sum}  teleclaude.tar.gz\n`);
}

/** A stand-in `claude` that logs its arguments and knows the marketplace and plugin when told. */
async function fakeClaude(known: { marketplace: boolean; plugin: boolean }): Promise<void> {
  await writeFile(
    path.join(bin, "claude"),
    [
      "#!/bin/sh",
      `echo "$*" >> ${JSON.stringify(path.join(root, "claude.log"))}`,
      'case "$*" in',
      `  "plugin marketplace list --json") ${known.marketplace ? `echo '[{"name": "teleclaude"}]'` : "echo '[]'"} ;;`,
      `  "plugin list --json") ${known.plugin ? `echo '[{"id": "teleclaude@teleclaude"}]'` : "echo '[]'"} ;;`,
      "esac",
    ].join("\n"),
  );
  await chmod(path.join(bin, "claude"), 0o755);
}

async function install(args: string[] = []) {
  return run("/bin/bash", [SCRIPT, ...args], {
    env: {
      HOME: home,
      PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
      TELECLAUDE_RELEASE_URL: `file://${served}`,
      TMPDIR: root,
    },
  });
}

const lines = async (file: string) =>
  (await readFile(path.join(root, file), "utf8")).trim().split("\n");

describe("the installation script", () => {
  it("installs a release on its own without Claude Code, and writes the launcher", async () => {
    await release("0.1.300");
    const { stdout } = await install();
    const share = path.join(home, ".local", "share", "teleclaude");
    expect(await readlink(path.join(share, "current"))).toBe("releases/0.1.300");
    expect(await readFile(path.join(share, "current", "dist", "teleclaude.mjs"), "utf8")).toContain(
      "teleclaude",
    );
    expect(await lines("ctl.log")).toEqual([
      `install-cli from ${path.join(share, "releases", "0.1.300", "dist")}`,
    ]);
    expect(stdout).toContain("installed teleclaude 0.1.300");
    expect(stdout).toContain("~/.local/bin is not on your PATH");
    expect(stdout).toContain("teleclaude 0.1.300 is ready");
  });

  it("updates in place, keeping the two releases before", async () => {
    for (const version of ["0.1.1", "0.1.2", "0.1.3", "0.1.4"]) {
      await release(version);
      await install();
    }
    const share = path.join(home, ".local", "share", "teleclaude");
    expect(await readlink(path.join(share, "current"))).toBe("releases/0.1.4");
    expect((await readdir(path.join(share, "releases"))).sort()).toEqual([
      "0.1.2",
      "0.1.3",
      "0.1.4",
    ]);
  });

  it("installs nothing from a download that doesn't match its checksum", async () => {
    await release("0.1.300", true);
    await expect(install()).rejects.toMatchObject({
      stderr: expect.stringContaining("does not match its checksum"),
    });
    await expect(readdir(path.join(home, ".local", "share", "teleclaude"))).rejects.toThrow();
  });

  it("installs the plugin where Claude Code is, adding the marketplace", async () => {
    await release("0.1.300");
    await fakeClaude({ marketplace: false, plugin: false });
    await install();
    expect(await lines("claude.log")).toEqual([
      "plugin marketplace list --json",
      "plugin marketplace add zmij/teleclaude",
      "plugin list --json",
      "plugin install teleclaude@teleclaude",
    ]);
    // The plugin is the installation: nothing unpacked beside it.
    await expect(readdir(path.join(home, ".local", "share", "teleclaude"))).rejects.toThrow();
    expect((await lines("ctl.log"))[0]).toMatch(/^install-cli from .*teleclaude-install\./);
  });

  it("updates the plugin where it is installed, and leaves it out when asked", async () => {
    await release("0.1.300");
    await fakeClaude({ marketplace: true, plugin: true });
    await install();
    expect(await lines("claude.log")).toEqual([
      "plugin marketplace list --json",
      "plugin marketplace update teleclaude",
      "plugin list --json",
      "plugin update teleclaude@teleclaude",
    ]);
    await install(["--no-plugin"]);
    expect(await lines("claude.log")).toHaveLength(4);
    expect(await readlink(path.join(home, ".local", "share", "teleclaude", "current"))).toBe(
      "releases/0.1.300",
    );
  });

  it("refuses an unknown option", async () => {
    await expect(install(["--nope"])).rejects.toMatchObject({
      stderr: expect.stringContaining("unknown option --nope"),
    });
  });
});
