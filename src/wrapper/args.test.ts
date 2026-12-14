import { describe, expect, it } from "vitest";
import { findOnPath, parseArgs, projectKey } from "./args.js";

describe("parseArgs", () => {
  it("knows help and version", () => {
    expect(parseArgs([])).toEqual({ kind: "help" });
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["--version"])).toEqual({ kind: "version" });
    expect(parseArgs(["run", "--help"])).toEqual({ kind: "help" });
  });

  it("parses run's options, in both forms, and passes what follows -- to claude", () => {
    expect(
      parseArgs([
        "run",
        "--bot",
        "test:my_bot",
        "--permission-mode=acceptEdits",
        "--claude",
        "/opt/claude",
        "--stop-timeout",
        "90",
        "--debug",
        "--",
        "--model",
        "opus",
        "--bot",
      ]),
    ).toEqual({
      kind: "run",
      run: {
        bot: "test:my_bot",
        permissionMode: "acceptEdits",
        claude: "/opt/claude",
        stopTimeoutMs: 90_000,
        keepShell: false,
        roles: [],
        debug: true,
        extraArgs: ["--model", "opus", "--bot"],
      },
    });
  });

  it("takes a shell or keeps the current one, not both", () => {
    expect(parseArgs(["run", "--shell", "/bin/zsh"])).toMatchObject({
      kind: "run",
      run: { shell: "/bin/zsh", keepShell: false },
    });
    expect(parseArgs(["run", "--keep-shell"])).toMatchObject({ run: { keepShell: true } });
    expect(parseArgs(["run", "--keep-shell", "--shell=/bin/sh"])).toMatchObject({ kind: "error" });
  });

  it("takes --role, repeatable, and no longer --front-desk (roles)", () => {
    expect(
      parseArgs(["run", "--role", "front-desk", "--role=designer", "--role", "designer"]),
    ).toMatchObject({ run: { roles: ["front-desk", "designer"] } });
    expect(parseArgs(["run"])).toMatchObject({ run: { roles: [] } });
    expect(parseArgs(["run", "--role", "Designer"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["run", "--role", "generic"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["run", "--front-desk"])).toMatchObject({ kind: "error" });
  });

  it("takes --config, the wrapper config's path as given", () => {
    expect(parseArgs(["run", "--config", "../w.yaml"])).toMatchObject({
      run: { config: "../w.yaml" },
    });
    expect(parseArgs(["run", "--config=w.yaml"])).toMatchObject({ run: { config: "w.yaml" } });
    expect(parseArgs(["run", "--config"])).toMatchObject({ kind: "error" });
  });

  it("takes the progress level and the session's topic name", () => {
    expect(parseArgs(["run", "--progress=each", "--name", "my project"])).toMatchObject({
      kind: "run",
      run: { progress: "each", name: "my project" },
    });
    expect(parseArgs(["run", "--progress", "loud"])).toMatchObject({ kind: "error" });
  });

  it("turns drafts off with --no-drafts, and leaves them to the config otherwise", () => {
    expect(parseArgs(["run", "--no-drafts"])).toMatchObject({
      kind: "run",
      run: { drafts: false },
    });
    const parsed = parseArgs(["run"]);
    expect(parsed.kind === "run" && parsed.run.drafts).toBeUndefined();
  });

  it("turns plugin updates off with --no-updates, and leaves them to the config otherwise", () => {
    expect(parseArgs(["run", "--no-updates"])).toMatchObject({
      kind: "run",
      run: { updates: false },
    });
    const parsed = parseArgs(["run"]);
    expect(parsed.kind === "run" && parsed.run.updates).toBeUndefined();
  });

  it("reads the stall checks' switch and thresholds", () => {
    expect(
      parseArgs(["run", "--no-stall-checks", "--stall-model=90s", "--stall-tool", "1h"]),
    ).toMatchObject({
      kind: "run",
      run: { stallChecks: false, stallModelMs: 90_000, stallToolMs: 3_600_000 },
    });
    const parsed = parseArgs(["run"]);
    expect(parsed.kind === "run" && parsed.run.stallChecks).toBeUndefined();
    expect(parseArgs(["run", "--stall-tool=soon"])).toEqual({
      kind: "error",
      message: "--stall-tool takes a duration such as 90s, 2m or 1h",
    });
  });

  it("refuses unknown commands, unknown options and missing values", () => {
    expect(parseArgs(["start"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["run", "--model", "x"])).toMatchObject({
      kind: "error",
      message: expect.stringContaining("after --"),
    });
    expect(parseArgs(["run", "--bot"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["run", "--stop-timeout", "soon"])).toMatchObject({ kind: "error" });
  });
});

describe("findOnPath", () => {
  it("finds the first executable in PATH order", () => {
    const executables = new Set(["/usr/local/bin/bash", "/bin/bash"]);
    expect(findOnPath("bash", "/nope::/usr/local/bin/:/bin", (file) => executables.has(file))).toBe(
      "/usr/local/bin/bash",
    );
    expect(findOnPath("bash", undefined, () => true)).toBeUndefined();
  });
});

describe("projectKey", () => {
  it("is the folder's name and a short hash of its path", () => {
    expect(projectKey("/home/me/my project/", () => "0123456789abcdef")).toBe(
      "my_project-0123456789",
    );
    expect(projectKey("/", () => "ffffffffffff")).toBe("root-ffffffffff");
  });
});
