import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError } from "./config.js";
import {
  type InstallPlaces,
  installedRoots,
  newerBuildNote,
  newerInstalledBuild,
  newestSwitchboard,
  switchboardScriptIn,
} from "./installed-builds.js";
import { withNewerBuildNote } from "./switchboard.js";

describe("the build that starts a switchboard", () => {
  let dir: string;
  let places: InstallPlaces;

  /** A build's folder with its manifest and switchboard, as a release has them. */
  const plugin = async (root: string, version: string): Promise<string> => {
    await mkdir(path.join(root, ".claude-plugin"), { recursive: true });
    await writeFile(path.join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ version }));
    await mkdir(path.join(root, "dist"), { recursive: true });
    await writeFile(switchboardScriptIn(root), "");
    return root;
  };
  const cached = (version: string) =>
    path.join(places.claudeConfigDir, "plugins", "cache", "market", "teleclaude", version);
  const install = async (...roots: string[]) => {
    await writeFile(
      path.join(places.claudeConfigDir, "plugins", "installed_plugins.json"),
      JSON.stringify({
        version: 2,
        plugins: {
          "teleclaude@market": roots.map((installPath) => ({ scope: "user", installPath })),
          "other@market": [{ scope: "user", installPath: "/elsewhere" }],
        },
      }),
    );
  };
  const own = (root: string, version: string) => ({
    script: switchboardScriptIn(root),
    build: { version },
  });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-builds-"));
    places = {
      claudeConfigDir: path.join(dir, "claude"),
      installation: path.join(dir, "teleclaude"),
    };
    await mkdir(path.join(places.claudeConfigDir, "plugins"), { recursive: true });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("looks where the build came from: Claude Code's plugin, the installation, else nowhere", async () => {
    await install(cached("0.1.283"));
    expect(installedRoots(cached("0.1.281"), places)).toEqual([cached("0.1.283")]);
    const release = path.join(places.installation, "releases", "0.1.281");
    expect(installedRoots(release, places)).toEqual([path.join(places.installation, "current")]);
    expect(installedRoots(path.join(dir, "checkout"), places)).toEqual([]);
  });

  it("starts the newest installed build when it is newer than the caller's", async () => {
    const older = await plugin(cached("0.1.281"), "0.1.281");
    const newer = await plugin(cached("0.1.283"), "0.1.283");
    await install(newer);
    const chosen = newerInstalledBuild(own(older, "0.1.281"), older, places);
    expect(chosen).toEqual({
      script: switchboardScriptIn(newer),
      build: { version: "0.1.283" },
    });
  });

  it("never starts an older or equal installed build in the caller's place", async () => {
    const caller = await plugin(cached("0.1.283"), "0.1.283");
    const older = await plugin(cached("0.1.281"), "0.1.281");
    const same = await plugin(cached("0.1.283-copy"), "0.1.283");
    await install(older, same);
    expect(newerInstalledBuild(own(caller, "0.1.283"), caller, places)).toBeUndefined();
    const self = own(caller, "0.1.283");
    expect(newestSwitchboard(self, [older, same])).toBe(self);
  });

  it("skips an installed folder without a switchboard", async () => {
    const caller = await plugin(cached("0.1.281"), "0.1.281");
    const broken = cached("0.1.283");
    await mkdir(broken, { recursive: true });
    await install(broken);
    expect(newerInstalledBuild(own(caller, "0.1.281"), caller, places)).toBeUndefined();
  });

  it("leaves a checkout on its own build", async () => {
    const checkout = await plugin(path.join(dir, "checkout"), "0.1.0");
    await install(await plugin(cached("0.1.283"), "0.1.283"));
    expect(newerInstalledBuild(own(checkout, "0.1.0"), checkout, places)).toBeUndefined();
  });

  it("names the newer installed build in a config error", () => {
    const newer = { script: "/x/dist/switchboard.mjs", build: { version: "9.9.9" } };
    const error = withNewerBuildNote(new ConfigError("bad key"), () => newer);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toMatch(
      /^bad key; teleclaude 9\.9\.9 is installed, newer than this session's .*restart this session/,
    );
    const plain = new ConfigError("bad key");
    expect(withNewerBuildNote(plain, () => undefined)).toBe(plain);
    const other = new Error("not a config error");
    expect(withNewerBuildNote(other, () => newer)).toBe(other);
    expect(newerBuildNote({ version: "0.1.281" }, { version: "0.1.283", source: "abc" })).toMatch(
      /^teleclaude 0\.1\.283 \(abc\) is installed, newer than this session's 0\.1\.281/,
    );
  });
});
