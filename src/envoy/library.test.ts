import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Secret } from "../shared/config.js";
import { installLibrary, LIBRARY_PACKAGES, libraryDir, loadLibrary } from "./library.js";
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

  it("names Telegram's errors without their numbers, and reads a flood wait's seconds", () => {
    expect(errorCodeName("FLOOD_WAIT_30")).toBe("FLOOD_WAIT");
    expect(errorCodeName("SESSION_REVOKED")).toBe("SESSION_REVOKED");
    expect(floodWaitSeconds("FLOOD_WAIT_30")).toBe(30);
    expect(floodWaitSeconds("FLOOD_PREMIUM_WAIT_5")).toBe(5);
    expect(floodWaitSeconds("PHONE_CODE_INVALID")).toBe(undefined);
  });
});
