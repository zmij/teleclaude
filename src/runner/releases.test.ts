import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checksumOf,
  currentTarget,
  type InstallDeps,
  installRelease,
  latestOf,
  newer,
  ownRelease,
  ReleaseWatch,
  type ReleaseWatchDeps,
  sha256,
} from "./releases.js";

const HOME = "/home/u/.local/share/teleclaude";

describe("a runner installed on its own", () => {
  it("knows its release by where it runs from", () => {
    expect(ownRelease(`${HOME}/releases/1.2.3`, HOME)).toBe("1.2.3");
    expect(ownRelease("/home/u/.claude/plugins/cache/teleclaude/1.2.3", HOME)).toBeUndefined();
    expect(ownRelease("/src/teleclaude", HOME)).toBeUndefined();
  });

  it("follows current to another release that holds the runner", () => {
    const files = (link: string | undefined, has: string[]) => ({
      readLink: (file: string) => (file === path.join(HOME, "current") ? link : undefined),
      exists: (file: string) => has.includes(file),
    });
    const own = `${HOME}/releases/1.2.3`;
    const next = `${HOME}/releases/1.2.4`;
    expect(currentTarget(own, HOME, files("releases/1.2.4", [`${next}/dist/teleclaude.mjs`]))).toBe(
      next,
    );
    // Its own, a broken release, no link, or a runner that isn't the installation's.
    expect(currentTarget(own, HOME, files("releases/1.2.3", [`${own}/dist/teleclaude.mjs`]))).toBe(
      undefined,
    );
    expect(currentTarget(own, HOME, files("releases/1.2.4", []))).toBeUndefined();
    expect(currentTarget(own, HOME, files(undefined, []))).toBeUndefined();
    expect(
      currentTarget(
        "/src/teleclaude",
        HOME,
        files("releases/1.2.4", [`${next}/dist/teleclaude.mjs`]),
      ),
    ).toBeUndefined();
  });

  it("compares versions and reads GitHub's answers", () => {
    expect(newer("1.2.10", "1.2.9")).toBe(true);
    expect(newer("1.3.0", "1.2.9")).toBe(true);
    expect(newer("1.2.9", "1.2.9")).toBe(false);
    expect(newer("1.2.8", "1.2.9")).toBe(false);
    expect(newer("garbage", "1.2.9")).toBe(false);
    expect(latestOf("https://github.com/zmij/teleclaude/releases/tag/v0.1.280")).toBe("0.1.280");
    expect(latestOf(null)).toBeUndefined();
    expect(checksumOf(`${"a".repeat(64)}  teleclaude.tar.gz\n`)).toBe("a".repeat(64));
    expect(checksumOf("nope")).toBeUndefined();
  });
});

/** An installation in memory: what was done to it, in order. */
function fakeInstall(archive: Uint8Array, sum: string, manifest = '{"version":"1.2.4"}') {
  const done: string[] = [];
  let locked = false;
  const deps: InstallDeps = {
    download: async (url) =>
      url.endsWith(".sha256") ? new TextEncoder().encode(`${sum}  teleclaude.tar.gz\n`) : archive,
    workDir: async (installation) => `${installation}/.install-x`,
    writeFile: async (file) => {
      done.push(`write ${path.basename(file)}`);
    },
    readFile: async (file) => (file.endsWith("plugin.json") ? manifest : undefined),
    untar: async () => {
      done.push("untar");
    },
    exists: (file) => file.endsWith("dist/teleclaude.mjs"),
    mkdir: async () => {},
    replace: async (from, to) => {
      done.push(`replace ${path.basename(from)} -> ${path.relative(HOME, to)}`);
    },
    link: async (target, link) => {
      done.push(`link ${path.basename(link)} -> ${target}`);
    },
    releases: async () => ["1.2.4", "1.2.3", "1.2.2", "1.2.1", "1.2.0"],
    remove: async (dir) => {
      done.push(`remove ${path.relative(HOME, dir)}`);
    },
    lock: async () => {
      if (locked) {
        return undefined;
      }
      locked = true;
      return async () => {
        locked = false;
        done.push("unlock");
      };
    },
  };
  return { deps, done };
}

describe("installing a release", () => {
  const archive = new TextEncoder().encode("the archive");

  it("checks the archive, unpacks it, moves current and keeps the two releases before", async () => {
    const { deps, done } = fakeInstall(archive, sha256(archive));
    expect(await installRelease("1.2.4", HOME, deps)).toBe("1.2.4");
    expect(done).toEqual([
      "write teleclaude.tar.gz",
      "untar",
      "replace release -> releases/1.2.4",
      "link current -> releases/1.2.4",
      "remove releases/1.2.1",
      "remove releases/1.2.0",
      "remove .install-x",
      "unlock",
    ]);
  });

  it("installs nothing when the archive doesn't match its checksum", async () => {
    const { deps, done } = fakeInstall(archive, "0".repeat(64));
    await expect(installRelease("1.2.4", HOME, deps)).rejects.toThrow(/checksum/);
    expect(done).toEqual(["remove .install-x", "unlock"]);
  });

  it("waits for no other runner: one installing at a time", async () => {
    const { deps } = fakeInstall(archive, sha256(archive));
    const release = await deps.lock(HOME);
    await expect(installRelease("1.2.4", HOME, deps)).rejects.toThrow(/another runner/);
    await release?.();
  });
});

describe("ReleaseWatch", () => {
  const watch = (mode: ReleaseWatchDeps["mode"], latest: string | undefined, offered = false) => {
    const sent: { text: string; buttons?: unknown }[] = [];
    const installs: string[] = [];
    let restarts = 0;
    const releases = new ReleaseWatch({
      mode,
      version: "1.2.3",
      latest: async () => latest,
      install: async (version) => {
        installs.push(version);
        return version;
      },
      offered: async () => offered,
      send: async (text, options) => {
        sent.push({ text, ...(options.buttons !== undefined && { buttons: options.buttons }) });
      },
      installed: () => {
        restarts += 1;
      },
      log: () => {},
    });
    return { releases, sent, installs, restarts: () => restarts };
  };

  it("ask: offers a newer release once, and installs it on the press", async () => {
    const { releases, sent, installs, restarts } = watch("ask", "1.2.4");
    await releases.check();
    expect(sent).toEqual([
      {
        text: "⬆️ teleclaude 1.2.4 is out (this runner runs 1.2.3). Install it? The runner restarts on it once its sessions are idle.",
        buttons: [[{ text: "Install 1.2.4", label: "release:1.2.4:install" }]],
      },
    ]);
    expect(installs).toEqual([]);
    expect(releases.onPress("release:1.2.4:install")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(installs).toEqual(["1.2.4"]);
    expect(restarts()).toBe(1);
    expect(releases.onPress("codex:1:retry")).toBe(false);
  });

  it("ask: says nothing about a release offered before, or not newer", async () => {
    const offered = watch("ask", "1.2.4", true);
    await offered.releases.check();
    expect(offered.sent).toEqual([]);
    const same = watch("ask", "1.2.3");
    await same.releases.check();
    expect(same.sent).toEqual([]);
  });

  it("auto: installs a newer release by itself; manual: never looks", async () => {
    const auto = watch("auto", "1.2.4");
    await auto.releases.check();
    expect(auto.installs).toEqual(["1.2.4"]);
    expect(auto.restarts()).toBe(1);
    const manual = watch("manual", "1.2.4");
    await manual.releases.check();
    expect(manual.installs).toEqual([]);
    expect(manual.sent).toEqual([]);
  });
});
