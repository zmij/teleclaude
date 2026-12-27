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
        "--claude",
        "/opt/claude",
        "--stop-timeout",
        "90",
        "--debug",
        "--",
        "--permission-mode",
        "auto",
        "--model",
        "opus",
        "--bot",
      ]),
    ).toEqual({
      kind: "run",
      run: {
        bot: "test:my_bot",
        claude: "/opt/claude",
        stopTimeoutMs: 90_000,
        keepShell: false,
        roles: [],
        debug: true,
        codex: false,
        extraArgs: ["--permission-mode", "auto", "--model", "opus", "--bot"],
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

  it("takes --config, the runner config's path as given", () => {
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

  it("has no --permission-mode of its own: claude's flags go after --", () => {
    expect(parseArgs(["run", "--permission-mode", "auto"])).toMatchObject({
      kind: "error",
      message: expect.stringContaining("after --"),
    });
  });

  it("refuses after -- the flags the runner sets itself", () => {
    for (const flag of [
      "-p",
      "--output-format=json",
      "--verbose",
      "--resume",
      "-c",
      "--session-id",
    ]) {
      expect(parseArgs(["run", "--", "--model", "x", flag])).toMatchObject({
        kind: "error",
        message: expect.stringContaining(`${flag.split("=")[0]} can't go to claude after --`),
      });
    }
    expect(parseArgs(["run", "--", "--permission-prompt-tool", "mcp__x__y"])).toMatchObject({
      kind: "error",
    });
    // A value that looks like one is still a value.
    expect(parseArgs(["run", "--", "--max-turns", "-1"])).toMatchObject({ kind: "run" });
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

  it("parses jobs, with --bot", () => {
    expect(parseArgs(["jobs"])).toEqual({ kind: "jobs" });
    expect(parseArgs(["jobs", "--bot=my_bot"])).toEqual({ kind: "jobs", bot: "my_bot" });
    expect(parseArgs(["jobs", "--bot", "my_bot"])).toEqual({ kind: "jobs", bot: "my_bot" });
    expect(parseArgs(["jobs", "now"])).toMatchObject({ kind: "error" });
  });

  it("parses jobs create, update and remove", () => {
    expect(
      parseArgs([
        "jobs",
        "create",
        "digest-chat",
        "--schedule",
        "0 9 * * *",
        "--program=job:digest",
        "--chat=-100",
        "--bot=my_bot",
      ]),
    ).toEqual({
      kind: "jobs",
      bot: "my_bot",
      action: {
        kind: "create",
        name: "digest-chat",
        spec: { schedule: "0 9 * * *", program: { kind: "job", name: "digest" }, chatId: -100 },
      },
    });
    expect(parseArgs(["jobs", "update", "d", "--timezone=UTC"])).toEqual({
      kind: "jobs",
      action: { kind: "update", name: "d", patch: { timezone: "UTC" } },
    });
    expect(parseArgs(["jobs", "remove", "d"])).toEqual({
      kind: "jobs",
      action: { kind: "remove", name: "d" },
    });
    expect(parseArgs(["jobs", "create", "d", "--schedule=0 9 * * *"])).toMatchObject({
      kind: "error",
      message: expect.stringMatching(/program is required/),
    });
    expect(parseArgs(["jobs", "remove", "d", "--schedule=1 * * * *"])).toMatchObject({
      kind: "error",
    });
    expect(parseArgs(["jobs", "--schedule=1 * * * *"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["jobs", "create", "d", "--chat=abc"])).toMatchObject({ kind: "error" });
  });

  it("parses settings and settings save, with --bot and --yes", () => {
    expect(parseArgs(["settings"])).toEqual({ kind: "settings", settings: { action: "list" } });
    expect(parseArgs(["settings", "--bot=my_bot"])).toEqual({
      kind: "settings",
      settings: { action: "list", bot: "my_bot" },
    });
    expect(parseArgs(["settings", "save", "--bot", "test:my_bot", "--yes"])).toEqual({
      kind: "settings",
      settings: { action: "save", bot: "test:my_bot", yes: true },
    });
    expect(parseArgs(["settings", "--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["settings", "--yes"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["settings", "load"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["settings", "save", "--force"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["settings", "--bot"])).toMatchObject({ kind: "error" });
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

describe("run --sandbox", () => {
  it("takes the profile, its socket and the workspace", () => {
    expect(
      parseArgs(["run", "--sandbox", "playground", "--socket=/run/p.sock", "--workspace", "/w"]),
    ).toMatchObject({
      kind: "run",
      run: { sandbox: "playground", socket: "/run/p.sock", workspace: "/w" },
    });
    expect(parseArgs(["run", "--sandbox", "Not A Profile"])).toMatchObject({ kind: "error" });
  });

  it("takes one creator to run alone", () => {
    expect(parseArgs(["run", "--sandbox", "playground", "--creator", "2001"])).toMatchObject({
      kind: "run",
      run: { sandbox: "playground", creator: 2001 },
    });
    expect(parseArgs(["run", "--sandbox", "playground", "--creator=alice"])).toMatchObject({
      kind: "error",
    });
  });
});

describe("parseArgs mcp", () => {
  it("serves, lists, or makes one call for a session", () => {
    expect(parseArgs(["mcp"])).toEqual({ kind: "mcp", mcp: { action: "serve" } });
    expect(parseArgs(["mcp", "list"])).toEqual({ kind: "mcp", mcp: { action: "list" } });
    expect(
      parseArgs(["mcp", "call", "topics", "--session=s", "--project=/p", "--name=-n"]),
    ).toEqual({
      kind: "mcp",
      mcp: { action: "call", tool: "topics", session: "s", project: "/p", name: "-n" },
    });
    expect(
      parseArgs(["mcp", "call", "reply", "--session=s", "--by=delegate", '--latest={"bot":"b"}']),
    ).toEqual({
      kind: "mcp",
      mcp: { action: "call", tool: "reply", session: "s", by: "delegate", latest: '{"bot":"b"}' },
    });
    expect(parseArgs(["mcp", "call", "topics"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["mcp", "call", "--session=s"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["mcp", "list", "x"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["mcp", "other"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["mcp", "--help"])).toMatchObject({ kind: "help" });
  });

  it("lists a bot's extension tools, and names the bots offering one in a call", () => {
    expect(
      parseArgs(["mcp", "extensions", "--bot=b", "--session=s", "--project=/p", "--name=n"]),
    ).toEqual({
      kind: "mcp",
      mcp: { action: "extensions", bot: "b", session: "s", project: "/p", name: "n" },
    });
    expect(parseArgs(["mcp", "extensions", "--session=s"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["mcp", "extensions", "--bot=b", "x"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["mcp", "call", "images_generate", "--session=s", "--bots=a,b"])).toEqual({
      kind: "mcp",
      mcp: { action: "call", tool: "images_generate", session: "s", bots: ["a", "b"] },
    });
    expect(parseArgs(["mcp", "call", "images_generate", "--session=s", "--bots="])).toEqual({
      kind: "mcp",
      mcp: { action: "call", tool: "images_generate", session: "s", bots: [] },
    });
  });
});
