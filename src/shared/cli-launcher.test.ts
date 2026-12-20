import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installLauncher,
  isTransientDir,
  LAUNCHER_MARKER,
  launcherPath,
  launcherScript,
  reexecNodePath,
  removeLauncher,
  stableNodePath,
  wellKnownNodeDirs,
} from "./cli-launcher.js";

const run = promisify(execFile);

describe("the node the launcher names", () => {
  const cellar = "/opt/homebrew/Cellar/node/25.2.0/bin/node";
  const links: Record<string, string> = {
    [cellar]: cellar,
    "/opt/homebrew/bin/node": cellar,
    "/usr/local/bin/node": "/usr/local/Cellar/node/24.0.0/bin/node",
  };
  const resolve = async (file: string): Promise<string> => {
    const target = links[file];
    if (target === undefined) {
      throw new Error("ENOENT");
    }
    return target;
  };
  const executable = async (file: string): Promise<void> => {
    if (links[file] === undefined) {
      throw new Error("ENOENT");
    }
  };

  it("takes the link on PATH to the same node, which survives an upgrade", async () => {
    expect(
      await stableNodePath(
        cellar,
        "/usr/local/bin:/nope:/opt/homebrew/bin:/usr/bin",
        resolve,
        executable,
      ),
    ).toBe("/opt/homebrew/bin/node");
  });

  it("keeps the given path when no node on PATH is the same one", async () => {
    expect(await stableNodePath(cellar, "/usr/local/bin:/usr/bin", resolve, executable)).toBe(
      cellar,
    );
    expect(await stableNodePath(cellar, undefined, resolve, executable)).toBe(cellar);
  });

  it("keeps the given path when it can't be resolved", async () => {
    expect(await stableNodePath("/gone/node", "/opt/homebrew/bin", resolve, executable)).toBe(
      "/gone/node",
    );
  });

  it("finds the link in a well-known folder when PATH has no node", async () => {
    expect(
      await stableNodePath(
        cellar,
        "/usr/bin:/bin",
        resolve,
        executable,
        wellKnownNodeDirs("/Users/alice"),
      ),
    ).toBe("/opt/homebrew/bin/node");
  });

  it("never takes a per-shell folder, such as fnm's multishells", async () => {
    const real = "/home/a/.local/share/fnm/node-versions/v24.1.0/installation/bin/node";
    const shell = "/run/user/1000/fnm_multishells/4242_1700000000000/bin/node";
    const alias = "/home/a/.local/share/fnm/aliases/default/bin/node";
    const fnm: Record<string, string> = { [real]: real, [shell]: real, [alias]: real };
    const fnmResolve = async (file: string) => {
      const target = fnm[file];
      if (target === undefined) {
        throw new Error("ENOENT");
      }
      return target;
    };
    const fnmExecutable = async (file: string) => {
      if (fnm[file] === undefined) {
        throw new Error("ENOENT");
      }
    };
    expect(
      await stableNodePath(
        real,
        "/run/user/1000/fnm_multishells/4242_1700000000000/bin:/usr/bin",
        fnmResolve,
        fnmExecutable,
        wellKnownNodeDirs("/home/a"),
      ),
    ).toBe(alias);
  });

  it("knows per-shell, per-boot and temporary folders", () => {
    expect(isTransientDir("/run/user/1000/fnm_multishells/1_2/bin")).toBe(true);
    expect(
      isTransientDir("/var/run/com.apple.security.cryptexd/codex.system/bootstrap/usr/bin"),
    ).toBe(true);
    expect(isTransientDir("/private/tmp/x")).toBe(true);
    expect(isTransientDir("/opt/homebrew/bin")).toBe(false);
    expect(isTransientDir("/home/a/.local/bin")).toBe(false);
    // Only the folders themselves, not names that start the same.
    expect(isTransientDir("/runtime/bin")).toBe(false);
  });
});

describe("the node the runner runs again with after updating itself", () => {
  const cellar = "/opt/homebrew/Cellar/node/25.2.0/bin/node";
  const upgraded = "/opt/homebrew/Cellar/node/25.3.0/bin/node";
  const fake = (links: Record<string, string>) => ({
    resolve: async (file: string): Promise<string> => {
      const target = links[file];
      if (target === undefined) {
        throw new Error("ENOENT");
      }
      return target;
    },
    executable: async (file: string): Promise<void> => {
      if (links[file] === undefined) {
        throw new Error("ENOENT");
      }
    },
  });

  it("takes Homebrew's link, not the Cellar folder the running node resolves to", async () => {
    const { resolve, executable } = fake({ [cellar]: cellar, "/opt/homebrew/bin/node": cellar });
    expect(
      await reexecNodePath(cellar, "/opt/homebrew/bin:/usr/bin", [], resolve, executable),
    ).toEqual({ node: "/opt/homebrew/bin/node", replaced: false });
  });

  it("takes any node there is when the running one's folder went with an upgrade", async () => {
    // brew upgrade node: the old Cellar folder is gone, the link points at the new one.
    const { resolve, executable } = fake({
      [upgraded]: upgraded,
      "/opt/homebrew/bin/node": upgraded,
    });
    expect(
      await reexecNodePath(
        cellar,
        "/run/user/1000/fnm_multishells/1_2/bin:/usr/bin",
        wellKnownNodeDirs("/Users/alice"),
        resolve,
        executable,
      ),
    ).toEqual({ node: "/opt/homebrew/bin/node", replaced: true });
  });

  it("keeps the running node when nothing better is there", async () => {
    const { resolve, executable } = fake({ [cellar]: cellar });
    expect(await reexecNodePath(cellar, "/usr/bin", [], resolve, executable)).toEqual({
      node: cellar,
      replaced: false,
    });
  });

  it("keeps the running node's path when no node can be found at all", async () => {
    const { resolve, executable } = fake({});
    expect(await reexecNodePath(cellar, "/usr/bin", [], resolve, executable)).toEqual({
      node: cellar,
      replaced: false,
    });
  });
});

describe("the teleclaude launcher", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(path.join(tmpdir(), "teleclaude-cli-"));
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  /** A fake Claude Code config with teleclaude installed at `version`, holding a stand-in executable. */
  async function installPlugin(version: string, scope = "user"): Promise<string> {
    const root = path.join(
      home,
      ".claude",
      "plugins",
      "cache",
      "teleclaude",
      "teleclaude",
      version,
    );
    await mkdir(path.join(root, "dist"), { recursive: true });
    await writeFile(
      path.join(root, "dist", "teleclaude.mjs"),
      `console.log(JSON.stringify({ version: ${JSON.stringify(version)}, args: process.argv.slice(2) }));\n`,
    );
    const list = path.join(home, ".claude", "plugins", "installed_plugins.json");
    await writeFile(
      list,
      JSON.stringify({
        version: 2,
        plugins: { "teleclaude@teleclaude": [{ scope, installPath: root, version }] },
      }),
    );
    return root;
  }

  const runLauncher = (args: string[]) =>
    run("/bin/sh", [launcherPath(home), ...args], {
      env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude") },
    });

  it("runs whichever version Claude Code has installed now, with the arguments", async () => {
    await installLauncher({ home, nodePath: process.execPath, pathList: "" });
    await installPlugin("0.1.200");
    const first = await runLauncher(["run", "--bot", "x y"]);
    expect(JSON.parse(first.stdout)).toEqual({ version: "0.1.200", args: ["run", "--bot", "x y"] });

    await installPlugin("0.1.201");
    const second = await runLauncher(["--version"]);
    expect(JSON.parse(second.stdout).version).toBe("0.1.201");
  });

  it("falls back to node on PATH when the recorded one is gone", async () => {
    await installLauncher({ home, nodePath: path.join(home, "no-such-node"), pathList: "" });
    await installPlugin("0.1.200");
    const result = await run("/bin/sh", [launcherPath(home), "--help"], {
      env: {
        ...process.env,
        PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ""}`,
        CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
      },
    });
    expect(JSON.parse(result.stdout).args).toEqual(["--help"]);
  });

  it("says so when nothing is installed", async () => {
    await installLauncher({ home, nodePath: process.execPath, pathList: "" });
    await expect(runLauncher([])).rejects.toMatchObject({
      stderr: expect.stringContaining("no teleclaude installed"),
    });
  });

  it("runs the installation script's version without the plugin; the plugin's with it", async () => {
    await installLauncher({ home, nodePath: process.execPath, pathList: "" });
    const current = path.join(home, ".local", "share", "teleclaude", "current");
    await mkdir(path.join(current, "dist"), { recursive: true });
    await writeFile(
      path.join(current, "dist", "teleclaude.mjs"),
      'console.log(JSON.stringify({ version: "standalone", args: process.argv.slice(2) }));\n',
    );
    expect(JSON.parse((await runLauncher(["run"])).stdout)).toEqual({
      version: "standalone",
      args: ["run"],
    });
    await installPlugin("0.1.200");
    expect(JSON.parse((await runLauncher([])).stdout).version).toBe("0.1.200");
  });

  it("is idempotent, executable, and reports whether its folder is on PATH", async () => {
    const bin = path.join(home, ".local", "bin");
    const first = await installLauncher({ home, nodePath: "/n/node", pathList: `/usr/bin:${bin}` });
    expect(first).toEqual({
      ok: true,
      path: path.join(bin, "teleclaude"),
      changed: true,
      onPath: true,
    });
    expect((await stat(launcherPath(home))).mode & 0o777).toBe(0o755);
    const again = await installLauncher({ home, nodePath: "/n/node", pathList: "/usr/bin" });
    expect(again).toMatchObject({ ok: true, changed: false, onPath: false });
    const newNode = await installLauncher({ home, nodePath: "/m/node", pathList: "" });
    expect(newNode).toMatchObject({ changed: true });
    expect(await readFile(launcherPath(home), "utf8")).toContain("node='/m/node'");
  });

  it("leaves a file it did not write alone, on install and on remove", async () => {
    await mkdir(path.join(home, ".local", "bin"), { recursive: true });
    await writeFile(launcherPath(home), "#!/bin/sh\necho mine\n");
    expect(await installLauncher({ home, nodePath: "/n", pathList: "" })).toMatchObject({
      ok: false,
      error: "foreign",
    });
    expect(await removeLauncher({ home })).toMatchObject({ ok: false, error: "foreign" });
    expect(await readFile(launcherPath(home), "utf8")).toBe("#!/bin/sh\necho mine\n");
  });

  it("removes its own launcher, and is fine when there is none", async () => {
    await installLauncher({ home, nodePath: "/n", pathList: "" });
    expect(await removeLauncher({ home })).toMatchObject({ ok: true, changed: true });
    expect(await removeLauncher({ home })).toMatchObject({ ok: true, changed: false });
  });

  it("quotes the node path for the shell", () => {
    const text = launcherScript("/opt/it's node/bin/node");
    expect(text).toContain(`node='/opt/it'\\''s node/bin/node'`);
    expect(text).toContain(LAUNCHER_MARKER);
  });
});
