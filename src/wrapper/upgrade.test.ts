import { describe, expect, it } from "vitest";
import {
  entryOf,
  followsUpdates,
  installedRoot,
  type UpgradeFiles,
  upgradeTarget,
} from "./upgrade.js";

const CONFIG = "/home/u/.claude";
const LIST = `${CONFIG}/plugins/installed_plugins.json`;
const cache = (version: string) => `${CONFIG}/plugins/cache/teleclaude/teleclaude/${version}`;

/** A plugin list and the wrapper entry points that exist. */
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

  it("skips an install without the wrapper, and copes with a missing or broken list", () => {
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

  it("leaves a wrapper alone that doesn't run from the plugin cache", () => {
    expect(followsUpdates("/home/u/src/teleclaude", CONFIG)).toBe(false);
    expect(followsUpdates(cache("0.1.143"), CONFIG)).toBe(true);
    expect(upgradeTarget("/home/u/src/teleclaude", CONFIG, fs)).toBeUndefined();
  });
});
