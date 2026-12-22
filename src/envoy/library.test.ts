import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Secret } from "../shared/config.js";
import {
  installLibrary,
  LIBRARY_PACKAGES,
  LibraryLoadError,
  type LibraryLoaderDeps,
  libraryDir,
  libraryLoader,
  libraryMismatch,
  loadLibrary,
  type MtcuteModule,
} from "./library.js";
import { errorCodeName, floodWaitSeconds, mtcuteLibrary } from "./mtcute.js";

describe("the envoy's library", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-envoy-library-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("pins the versions package.json pins", async () => {
    const manifest = JSON.parse(await readFile("package.json", "utf8")) as {
      dependencies: Record<string, string>;
    };
    for (const [name, version] of Object.entries(LIBRARY_PACKAGES)) {
      expect(manifest.dependencies[name]).toBe(version);
    }
  });

  it("is installed under the user's data folder", () => {
    expect(libraryDir({}, "/home/me")).toBe("/home/me/.local/share/teleclaude/envoy-library");
    expect(libraryDir({ XDG_DATA_HOME: "/data" }, "/home/me")).toBe(
      "/data/teleclaude/envoy-library",
    );
  });

  // Telegram is never reached: the client is made and closed, never connected.
  it("loads on this Node from a checkout, native SQLite included, and makes a client", async () => {
    const mtcute = await loadLibrary(path.join(dir, "nothing-installed"));
    const calls: string[] = [];
    const client = mtcuteLibrary(mtcute).open({
      apiId: 1,
      apiHash: new Secret("0123456789abcdef0123456789abcdef"),
      database: path.join(dir, "session.sqlite"),
      calls: (method) => {
        calls.push(method);
        return { floodWait: () => {}, end: () => {} };
      },
      log: () => {},
    });
    await client.close();
    expect(calls).toEqual([]);
  });

  it("installs the pinned packages with npm into its folder, then loads them", async () => {
    const runs: { file: string; args: string[]; cwd: string }[] = [];
    const loaded: string[] = [];
    const target = path.join(dir, "envoy-library");
    await installLibrary({
      dir: target,
      npm: "npm",
      run: async (file, args, cwd) => {
        runs.push({ file, args, cwd });
        return 0;
      },
      load: async (at) => {
        loaded.push(at);
      },
      out: () => {},
    });
    expect(runs).toEqual([
      { file: "npm", args: ["install", "--omit=dev", "--no-audit", "--no-fund"], cwd: target },
    ]);
    expect(loaded).toEqual([target]);
    const manifest = JSON.parse(await readFile(path.join(target, "package.json"), "utf8"));
    expect(manifest.dependencies).toEqual(LIBRARY_PACKAGES);
    expect((await stat(target)).mode & 0o777).toBe(0o700);
    await expect(
      installLibrary({ dir: target, run: async () => 1, load: async () => {}, out: () => {} }),
    ).rejects.toThrow(/npm install .* failed \(exit 1\)/);
  });

  it("installs afresh a folder installed for another Node, and records the install", async () => {
    const target = path.join(dir, "envoy-library");
    const install = (node: string) =>
      installLibrary({
        dir: target,
        npm: "npm",
        node,
        run: async () => {
          await mkdir(path.join(target, "node_modules", "kept"), { recursive: true });
          return 0;
        },
        load: async () => {},
        out: () => {},
      });
    await install("137");
    const marker = JSON.parse(
      await readFile(path.join(target, ".teleclaude-install.json"), "utf8"),
    );
    expect(marker).toEqual({ node: "137", packages: LIBRARY_PACKAGES });
    await writeFile(path.join(target, "node_modules", "kept", "old"), "");
    await install("137");
    expect(existsSync(path.join(target, "node_modules", "kept", "old"))).toBe(true);
    await install("141");
    expect(existsSync(path.join(target, "node_modules", "kept", "old"))).toBe(false);
  });

  it("waits for another live install's lock", async () => {
    const target = path.join(dir, "envoy-library");
    await mkdir(target, { recursive: true });
    const lockFile = path.join(target, ".install.lock");
    await writeFile(lockFile, "424242\n");
    const lines: string[] = [];
    let alive = true;
    let ran = false;
    let sleeps = 0;
    await installLibrary({
      dir: target,
      npm: "npm",
      run: async () => {
        ran = true;
        return 0;
      },
      load: async () => {},
      out: (line) => lines.push(line),
      lock: { isAlive: (pid) => pid !== 424242 || alive },
      sleep: async () => {
        sleeps++;
        expect(ran).toBe(false);
        if (sleeps === 2) {
          // The other install ends.
          alive = false;
          await rm(lockFile, { force: true });
        }
      },
    });
    expect(sleeps).toBe(2);
    expect(ran).toBe(true);
    expect(lines[0]).toMatch(/another install .* is under way/);
    expect(existsSync(lockFile)).toBe(false);
  });

  it("finds an installed folder of other versions or for another Node", async () => {
    const target = path.join(dir, "envoy-library");
    const probe = async () => 0;
    expect(await libraryMismatch(target, { run: probe })).toBe(undefined);
    await mkdir(target, { recursive: true });
    await writeFile(path.join(target, "package.json"), "{}");
    expect(await libraryMismatch(target, { run: probe })).toMatch(/isn't installed/);
    for (const [name, version] of Object.entries(LIBRARY_PACKAGES)) {
      await mkdir(path.join(target, "node_modules", name), { recursive: true });
      await writeFile(
        path.join(target, "node_modules", name, "package.json"),
        JSON.stringify({ version: name === "better-sqlite3" ? "1.0.0" : version }),
      );
    }
    expect(await libraryMismatch(target, { run: probe })).toMatch(
      /holds better-sqlite3 1\.0\.0, not /,
    );
    await writeFile(
      path.join(target, "node_modules", "better-sqlite3", "package.json"),
      JSON.stringify({ version: LIBRARY_PACKAGES["better-sqlite3"] }),
    );
    expect(await libraryMismatch(target, { run: probe, node: "137" })).toBe(undefined);
    expect(await libraryMismatch(target, { run: async () => 1, node: "137" })).toMatch(
      /native part .* doesn't load/,
    );
    await writeFile(
      path.join(target, ".teleclaude-install.json"),
      JSON.stringify({ node: "127", packages: LIBRARY_PACKAGES }),
    );
    expect(await libraryMismatch(target, { run: probe, node: "137" })).toMatch(
      /another Node \(ABI 127, this one's 137\)/,
    );
  });

  describe("the envoy's loader", () => {
    const mtcute = {} as MtcuteModule;
    function fake(options: { loads: boolean[]; installs?: boolean; mismatch?: string }): {
      deps: LibraryLoaderDeps;
      calls: string[];
      lines: string[];
    } {
      const calls: string[] = [];
      const lines: string[] = [];
      return {
        calls,
        lines,
        deps: {
          load: async () => {
            calls.push("load");
            if (options.loads.shift() === true) {
              return mtcute;
            }
            throw new LibraryLoadError("Cannot find module 'better-sqlite3'");
          },
          mismatch: async () => {
            calls.push("mismatch");
            return options.mismatch;
          },
          install: async () => {
            calls.push("install");
            if (options.installs === false) {
              throw new Error("npm install in /lib failed (exit 1)");
            }
          },
          log: (line) => lines.push(line),
        },
      };
    }

    it("installs the library when it can't be loaded, then loads it", async () => {
      const { deps, calls, lines } = fake({ loads: [false, true] });
      expect(await libraryLoader(deps)()).toBe(mtcute);
      expect(calls).toEqual(["mismatch", "load", "install", "load"]);
      expect(lines).toEqual([
        "installing the envoy's library by itself: Cannot find module 'better-sqlite3'",
        "installed the envoy's library",
      ]);
    });

    it("loads a library that loads without installing it", async () => {
      const { deps, calls } = fake({ loads: [true] });
      expect(await libraryLoader(deps)()).toBe(mtcute);
      expect(calls).toEqual(["mismatch", "load"]);
    });

    it("installs before loading when the installed folder doesn't match", async () => {
      const { deps, calls, lines } = fake({ loads: [true], mismatch: "holds x 1, not 2" });
      expect(await libraryLoader(deps)()).toBe(mtcute);
      expect(calls).toEqual(["mismatch", "install", "load"]);
      expect(lines[0]).toBe("installing the envoy's library by itself: holds x 1, not 2");
    });

    it("reports a failed install with its error, and tries it once per start", async () => {
      const { deps, calls, lines } = fake({ loads: [false, false, false, true], installs: false });
      const load = libraryLoader(deps);
      await expect(load()).rejects.toThrow(
        "the envoy's library (mtcute) can't be loaded (Cannot find module 'better-sqlite3'), and installing it failed (npm install in /lib failed (exit 1)): run teleclaude envoy install",
      );
      expect(calls).toEqual(["mismatch", "load", "install", "load"]);
      expect(lines[1]).toBe(
        "installing the envoy's library failed: npm install in /lib failed (exit 1)",
      );
      calls.length = 0;
      // Not again: loaded again only (an install by hand counts).
      await expect(load()).rejects.toThrow(/installing it failed/);
      expect(await load()).toBe(mtcute);
      expect(calls).toEqual(["load", "load"]);
      // The next start tries again.
      const again = fake({ loads: [false, true] });
      expect(await libraryLoader(again.deps)()).toBe(mtcute);
      expect(again.calls).toContain("install");
    });
  });

  it("names Telegram's errors without their numbers, and reads a flood wait's seconds", () => {
    expect(errorCodeName("FLOOD_WAIT_30")).toBe("FLOOD_WAIT");
    expect(errorCodeName("SESSION_REVOKED")).toBe("SESSION_REVOKED");
    expect(floodWaitSeconds("FLOOD_WAIT_30")).toBe(30);
    expect(floodWaitSeconds("FLOOD_PREMIUM_WAIT_5")).toBe(5);
    expect(floodWaitSeconds("PHONE_CODE_INVALID")).toBe(undefined);
  });
});
