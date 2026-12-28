import { describe, expect, it } from "vitest";
import {
  entryOf,
  followsUpdates,
  installedRoot,
  RunnerRestart,
  type UpgradeFiles,
  upgradeTarget,
} from "./upgrade.js";

const CONFIG = "/home/u/.claude";
const LIST = `${CONFIG}/plugins/installed_plugins.json`;
const cache = (version: string) => `${CONFIG}/plugins/cache/teleclaude/teleclaude/${version}`;

/** A plugin list and the runner entry points that exist. */
function files(list: unknown, existing: string[]): UpgradeFiles {
  return {
    read: (file) => {
      if (file !== LIST || list === undefined) {
        throw new Error("ENOENT");
      }
      return typeof list === "string" ? list : JSON.stringify(list);
    },
    exists: (file) => existing.includes(file),
  };
}

describe("installedRoot", () => {
  it("reads teleclaude's install path, a user install first", () => {
    const list = {
      version: 2,
      plugins: {
        "other@x": [{ scope: "user", installPath: "/elsewhere" }],
        "teleclaude@teleclaude": [
          { scope: "project", installPath: cache("0.1.140") },
          { scope: "user", installPath: cache("0.1.144") },
        ],
      },
    };
    const fs = files(list, [entryOf(cache("0.1.140")), entryOf(cache("0.1.144"))]);
    expect(installedRoot(CONFIG, fs)).toBe(cache("0.1.144"));
  });

  it("skips an install without the runner, and copes with a missing or broken list", () => {
    const list = { plugins: { "teleclaude@t": { scope: "user", installPath: cache("0.1.1") } } };
    expect(installedRoot(CONFIG, files(list, []))).toBeUndefined();
    expect(installedRoot(CONFIG, files(list, [entryOf(cache("0.1.1"))]))).toBe(cache("0.1.1"));
    expect(installedRoot(CONFIG, files(undefined, []))).toBeUndefined();
    expect(installedRoot(CONFIG, files("{not json", []))).toBeUndefined();
    expect(installedRoot(CONFIG, files({ plugins: null }, []))).toBeUndefined();
  });
});

describe("upgradeTarget", () => {
  const list = {
    plugins: { "teleclaude@teleclaude": [{ scope: "user", installPath: cache("0.1.144") }] },
  };
  const fs = files(list, [entryOf(cache("0.1.144"))]);

  it("names the installed version when it isn't the running one", () => {
    expect(upgradeTarget(cache("0.1.143"), CONFIG, fs)).toBe(cache("0.1.144"));
    expect(upgradeTarget(cache("0.1.144"), CONFIG, fs)).toBeUndefined();
    expect(upgradeTarget(`${cache("0.1.144")}/`, CONFIG, fs)).toBeUndefined();
  });

  it("leaves a runner alone that doesn't run from the plugin cache", () => {
    expect(followsUpdates("/home/u/src/teleclaude", CONFIG)).toBe(false);
    expect(followsUpdates(cache("0.1.143"), CONFIG)).toBe(true);
    expect(upgradeTarget("/home/u/src/teleclaude", CONFIG, fs)).toBeUndefined();
  });
});

describe("RunnerRestart", () => {
  /** A restart with what it sees faked: the installed version, the sessions' idleness. */
  function restarting(start: { installed?: string; idle?: boolean } = {}) {
    const seen = {
      installed: start.installed as string | undefined,
      idle: start.idle ?? true,
      stopped: 0,
      drained: 0,
    };
    const lines: string[] = [];
    const restart = new RunnerRestart({
      ownRoot: cache("0.1.1"),
      installed: () => seen.installed,
      drain: () => {
        seen.drained++;
      },
      idle: () => seen.idle,
      stop: () => {
        seen.stopped++;
      },
      stopping: () => seen.stopped > 0,
      log: (line) => lines.push(line),
    });
    return { seen, lines, restart };
  }

  it("does nothing while nothing is installed or asked for", () => {
    const { seen, restart } = restarting();
    restart.check();
    expect(seen.stopped).toBe(0);
    expect(seen.drained).toBe(0);
    expect(restart.pending).toBe(false);
    expect(restart.root).toBeUndefined();
  });

  it("moves to a newly installed version once the sessions are at their edges", () => {
    const { seen, lines, restart } = restarting({ installed: cache("0.1.2"), idle: false });
    restart.check();
    restart.check();
    expect(seen.stopped).toBe(0);
    // The sessions drain once: no turn starts from now on.
    expect(seen.drained).toBe(1);
    expect(restart.pending).toBe(true);
    expect(lines).toEqual([
      `another plugin version is installed (${cache("0.1.2")}); restarting on it at every session's edge`,
    ]);
    seen.idle = true;
    restart.check();
    expect(seen.stopped).toBe(1);
    expect(restart.root).toBe(cache("0.1.2"));
  });

  it("restarts on request at once when idle, on its own version", () => {
    const { seen, restart } = restarting();
    expect(restart.ask("the owner")).toBe("now");
    expect(seen.stopped).toBe(1);
    expect(restart.root).toBe(cache("0.1.1"));
    expect(restart.ask("the owner")).toBe("stopping");
    expect(seen.stopped).toBe(1);
  });

  it("waits for the sessions when asked during a turn, then takes the installed version", () => {
    const { seen, lines, restart } = restarting({ idle: false });
    expect(restart.ask("SIGUSR2")).toBe("later");
    expect(seen.drained).toBe(1);
    expect(lines).toEqual([
      "SIGUSR2 asked for a restart: at every session's edge (its turn's end or its next tool call, once its background work ended)",
    ]);
    restart.check();
    expect(seen.stopped).toBe(0);
    seen.installed = cache("0.1.2");
    seen.idle = true;
    restart.check();
    expect(seen.stopped).toBe(1);
    expect(restart.root).toBe(cache("0.1.2"));
    expect(lines.at(-1)).toBe(
      `restarting, as SIGUSR2 asked, on the installed plugin version (${cache("0.1.2")})`,
    );
  });

  it("restarts now while a turn runs, once the answer is on its way, on the installed version", () => {
    const seen = { stopped: 0 };
    const lines: string[] = [];
    // The stop is deferred (setImmediate in the runner): the answer goes out first.
    const deferred: (() => void)[] = [];
    const restart = new RunnerRestart({
      ownRoot: cache("0.1.1"),
      installed: () => cache("0.1.2"),
      drain: () => {},
      idle: () => false,
      stop: () => {
        seen.stopped++;
      },
      stopping: () => seen.stopped > 0,
      defer: (run) => deferred.push(run),
      log: (line) => lines.push(line),
    });
    expect(restart.ask("session dev", true)).toBe("now");
    expect(restart.root).toBe(cache("0.1.2"));
    expect(seen.stopped).toBe(0);
    expect(lines).toEqual([
      `restarting now, as session dev asked, cutting any running turn, on the installed plugin version (${cache("0.1.2")})`,
    ]);
    // Asked again before it stopped: it is restarting already.
    expect(restart.ask("session dev", true)).toBe("stopping");
    expect(restart.ask("the owner")).toBe("stopping");
    for (const run of deferred) {
      run();
    }
    expect(seen.stopped).toBe(1);
  });

  it("restarts now on its own version, stopping at once without a defer", () => {
    const { seen, restart } = restarting({ idle: false });
    expect(restart.ask("session dev", true)).toBe("now");
    expect(seen.stopped).toBe(1);
    expect(restart.root).toBe(cache("0.1.1"));
    expect(restart.ask("session dev", true)).toBe("stopping");
  });

  it("goes on restarting once draining, even if the installed version went away", () => {
    const { seen, lines, restart } = restarting({ installed: cache("0.1.2"), idle: false });
    restart.check();
    expect(seen.drained).toBe(1);
    seen.installed = undefined;
    seen.idle = true;
    restart.check();
    expect(seen.stopped).toBe(1);
    expect(restart.root).toBe(cache("0.1.1"));
    expect(lines.at(-1)).toBe(
      "restarting at every session's edge (the installed plugin version went away meanwhile)",
    );
  });

  it("is too late to ask once the runner is stopping", () => {
    const { seen, restart } = restarting({ idle: false });
    seen.stopped = 1;
    expect(restart.ask("the owner")).toBe("stopping");
    expect(restart.root).toBeUndefined();
  });
});
