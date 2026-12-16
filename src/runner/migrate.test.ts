import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LegacyHost } from "../shared/legacy-names.js";
import {
  CENTRAL_KEYS,
  type MigrateArgs,
  migrate,
  parseMigrateArgs,
  renameKeys,
} from "./migrate.js";

const TOKEN = "123456:FAKE_TOKEN_abcdefghijklmnopqrstu";

const CENTRAL = `# my bots
sidecar: { scope: false } # no scopes here

telegram:
  main_bot:
    api-key: "${TOKEN}"
    owner-id: 1
    settings: SETTINGS
    # how runner sessions show
    wrapper:
      progress: each # every tool
  other:
    remote: { socket: /tmp/other.sock }
    "wrapper": { drafts: false }
projects:
  PROJECT: main_bot
`;

const SETTINGS = `# kept in git
sidecar:
  scope: true
retention: 7d
`;

const MANAGED = `telegram:
  made_bot:
    api-key: "${TOKEN}"
    owner-id: 1
    manager: main_bot
    wrapper: { updates: false }
`;

describe("teleclaude migrate", () => {
  let home: string;
  let central: string;
  let settings: string;
  let managed: string;
  let project: string;
  let runtime: string;
  let lines: string[];
  let errors: string[];
  let stopped: string[];

  beforeEach(async () => {
    home = await mkdtemp(path.join(tmpdir(), "teleclaude-migrate-"));
    central = path.join(home, ".config", "teleclaude", "config.yaml");
    settings = path.join(home, "settings", "main.yaml");
    managed = path.join(home, ".config", "teleclaude", "managed-bots.yaml");
    project = path.join(home, "project");
    runtime = path.join(home, "run");
    await mkdir(path.dirname(central), { recursive: true });
    await mkdir(path.dirname(settings), { recursive: true });
    await mkdir(project, { recursive: true });
    await mkdir(runtime, { recursive: true });
    await writeFile(central, CENTRAL.replace("SETTINGS", settings).replace("PROJECT", project), {
      mode: 0o600,
    });
    await writeFile(settings, SETTINGS);
    await writeFile(managed, MANAGED);
    await writeFile(path.join(project, ".teleclaude.yaml"), "dir: .\n");
    const state = path.join(home, ".local", "state", "teleclaude");
    await mkdir(state, { recursive: true });
    await writeFile(path.join(state, "wrapper-project-abc.json"), '{"sessionId":"s1"}');
    lines = [];
    errors = [];
    stopped = [];
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  const host = (over: Partial<LegacyHost> = {}): LegacyHost => ({
    commandLine: async () => ["node", "/old/dist/sidecar.mjs", "--bot", "main_bot"],
    cgroup: async () => undefined,
    alive: (pid) => pid === 777,
    stopScope: async (unit) => {
      stopped.push(unit);
      return true;
    },
    legacyScopes: async () => ["teleclaude-sidecar-made_bot.scope"],
    stop: async () => {
      stopped.push("main_bot's sidecar");
      return { stopped: "requested", pid: 777 };
    },
    ...over,
  });

  const run = (args: Partial<MigrateArgs> = {}, over: Partial<LegacyHost> = {}) =>
    migrate(
      { dryRun: false, stop: true, runnerConfigs: [], ...args },
      {
        env: { TELECLAUDE_CONFIG: central },
        home,
        out: (line) => lines.push(line),
        err: (line) => errors.push(line),
        now: () => Date.UTC(2026, 11, 16, 12, 0, 0),
        host: host(over),
        runtimeDir: runtime,
        serving: async () => false,
      },
    );

  it("parses its options", () => {
    expect(parseMigrateArgs(["--dry-run", "--no-stop", "--config", "a.yaml", "proj"])).toEqual({
      kind: "migrate",
      migrate: { dryRun: true, stop: false, runnerConfigs: ["a.yaml", "proj"] },
    });
    expect(parseMigrateArgs(["--bogus"])).toMatchObject({ kind: "error" });
    expect(parseMigrateArgs(["--help"])).toMatchObject({ kind: "help" });
  });

  it("renames only the keys' text, keeping comments, quotes and layout", () => {
    const { text, changes } = renameKeys(CENTRAL, CENTRAL_KEYS, "c.yaml");
    expect(text).toBe(
      CENTRAL.replace("sidecar: { scope", "switchboard: { scope")
        .replace("    wrapper:\n", "    runner:\n")
        .replace('"wrapper": { drafts', "runner: { drafts"),
    );
    expect(changes).toEqual([
      { path: "switchboard", from: "sidecar", line: 2 },
      { path: "telegram.main_bot.runner", from: "wrapper", line: 10 },
      { path: "telegram.other.runner", from: "wrapper", line: 14 },
    ]);
  });

  it("refuses a map with both the old and the new key", () => {
    expect(() => renameKeys("sidecar: {}\nswitchboard: {}\n", CENTRAL_KEYS, "c.yaml")).toThrow(
      "c.yaml: both sidecar and switchboard are set; merge them by hand",
    );
  });

  it("rewrites every config, with backups, moves state files and stops old sidecars", async () => {
    await writeFile(path.join(runtime, "main_bot.lock"), "777\n");
    await writeFile(path.join(runtime, "test.gone.lock"), "999\n");
    await writeFile(path.join(runtime, "made_bot.sock"), "");
    expect(await run()).toBe(0);
    expect(errors).toEqual([]);

    const centralText = await readFile(central, "utf8");
    expect(centralText).toContain("switchboard: { scope: false } # no scopes here");
    expect(centralText).toContain(
      "    # how runner sessions show\n    runner:\n      progress: each # every tool",
    );
    expect(centralText).not.toMatch(/sidecar|wrapper/);
    expect(await readFile(settings, "utf8")).toBe(SETTINGS.replace("sidecar:", "switchboard:"));
    expect(await readFile(managed, "utf8")).toBe(MANAGED.replace("wrapper:", "runner:"));
    expect(await readFile(path.join(project, ".teleclaude.yaml"), "utf8")).toBe("dir: .\n");

    // A backup of each file it changed, as it was.
    const backups = (await readdir(path.dirname(central))).filter((f) => f.includes(".bak-"));
    expect(backups.sort()).toEqual([
      "config.yaml.bak-20261216-120000",
      "managed-bots.yaml.bak-20261216-120000",
    ]);
    expect(await readFile(`${central}.bak-20261216-120000`, "utf8")).toContain("sidecar:");
    expect(await readFile(`${settings}.bak-20261216-120000`, "utf8")).toBe(SETTINGS);

    const state = path.join(home, ".local", "state", "teleclaude");
    expect(await readdir(state)).toEqual(["runner-project-abc.json"]);

    expect(stopped).toEqual(["main_bot's sidecar", "teleclaude-sidecar-made_bot.scope"]);
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /config\.yaml \(central config\): renamed sidecar → switchboard \(line 2\); wrapper → telegram\.main_bot\.runner \(line 10\); wrapper → telegram\.other\.runner \(line 14\); backup /,
        ),
        expect.stringMatching(/main\.yaml \(settings of main_bot\): renamed sidecar → switchboard/),
        expect.stringMatching(
          /managed-bots\.yaml \(managed bots\): renamed wrapper → telegram\.made_bot\.runner/,
        ),
        expect.stringMatching(/\.teleclaude\.yaml \(runner config\): nothing to change$/),
        expect.stringMatching(/wrapper-project-abc\.json: renamed to runner-project-abc\.json$/),
        "stopped the old sidecar of main_bot (pid 777) on request",
        "removed the stale socket of made_bot",
        "stopped teleclaude-sidecar-made_bot.scope",
        "Done.",
      ]),
    );
    expect(lines.some((line) => line.startsWith("note:"))).toBe(false);

    // Again: nothing left to do.
    lines = [];
    stopped = [];
    expect(
      await run(
        {},
        { legacyScopes: async () => [], commandLine: async () => ["node", "switchboard.mjs"] },
      ),
    ).toBe(0);
    expect(lines.filter((line) => !line.endsWith("nothing to change"))).toEqual(["Done."]);
    expect(stopped).toEqual([]);
  });

  it("shows the changes on a dry run, writing and stopping nothing", async () => {
    await writeFile(path.join(runtime, "main_bot.lock"), "777\n");
    expect(await run({ dryRun: true })).toBe(0);
    expect(await readFile(central, "utf8")).toContain("sidecar:");
    expect(await readFile(settings, "utf8")).toBe(SETTINGS);
    expect(await readdir(path.join(home, ".local", "state", "teleclaude"))).toEqual([
      "wrapper-project-abc.json",
    ]);
    expect(stopped).toEqual([]);
    expect(lines).toEqual(
      expect.arrayContaining([
        "Dry run: nothing is written or stopped.",
        expect.stringMatching(
          /config\.yaml \(central config\): would rename sidecar → switchboard/,
        ),
        expect.stringMatching(
          /wrapper-project-abc\.json: would rename to runner-project-abc\.json$/,
        ),
        "would stop the old sidecar of main_bot (pid 777)",
        "would stop teleclaude-sidecar-made_bot.scope",
        "Dry run done.",
      ]),
    );
    expect(lines.some((line) => line.startsWith("note:"))).toBe(false);
  });

  it("leaves processes alone with --no-stop, and checks runner configs it is given", async () => {
    const other = path.join(home, "elsewhere.yaml");
    await writeFile(other, "model: { name: opus }\n");
    expect(await run({ stop: false, runnerConfigs: [other, path.join(home, "missing")] })).toBe(1);
    expect(stopped).toEqual([]);
    expect(lines).toEqual(
      expect.arrayContaining([
        `${other} (runner config): nothing to change`,
        "Running processes left alone (--no-stop).",
      ]),
    );
    expect(errors).toEqual([
      `teleclaude migrate: ${path.join(home, "missing")}: no such runner config`,
    ]);
  });

  it("leaves a file with both keys alone and says so", async () => {
    await writeFile(settings, "sidecar: {}\nswitchboard: {}\n");
    expect(await run({ stop: false })).toBe(1);
    expect(await readFile(settings, "utf8")).toBe("sidecar: {}\nswitchboard: {}\n");
    expect(errors).toEqual([
      expect.stringContaining("both sidecar and switchboard are set; merge them by hand"),
    ]);
  });
});
