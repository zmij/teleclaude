import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig, Secret } from "../shared/config.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { parseArgs, SETUP_USAGE } from "./args.js";
import { parseRunnerConfig } from "./runner-config.js";
import type { ServiceArgs } from "./service.js";
import { SERVICE_MARKER } from "./service.js";
import {
  configWithBot,
  runnerConfigPath,
  runnerConfigText,
  SETUP_MARKER,
  type SetupArgs,
  type SetupDeps,
  type SetupUpdate,
  setup,
  TelegramCallError,
  tracedSetupTelegram,
} from "./setup.js";

const HOME = "/home/alice";
const CONFIG = `${HOME}/.config/teleclaude/config.yaml`;
const PROJECT = `${HOME}/src/project`;
const TOKEN = "123456789:AAfake-token-for-tests-only_xyz";
const UNIT = `${HOME}/.config/systemd/user/teleclaude-project.service`;
const RUNNER = runnerConfigPath(CONFIG, "project");

interface Fake {
  deps: SetupDeps;
  files: Map<string, { text: string; mode: number }>;
  output: () => string;
  questions: string[];
  services: ServiceArgs[];
  pluginCalls: string[][];
  telegramCalls: string[];
  backups: string[];
}

/**
 * A fake system: files in a map, answers given in order by the question they
 * start with (a missing answer fails the test), a fake Bot API and plugin CLI.
 */
function fake(options: {
  files?: Record<string, string | { text: string; mode: number }>;
  answers?: [string, string][];
  token?: string;
  updates?: SetupUpdate[][];
  plugins?: { id: string; version: string; enabled: boolean }[];
  marketplaces?: string[];
  trusted?: boolean;
  launcher?: "current" | "outdated" | "missing" | "foreign";
  updatesError?: TelegramCallError;
}): Fake {
  const files = new Map<string, { text: string; mode: number }>();
  for (const [file, value] of Object.entries(options.files ?? {})) {
    files.set(file, typeof value === "string" ? { text: value, mode: 0o100600 } : value);
  }
  const answers = [...(options.answers ?? [])];
  const questions: string[] = [];
  const services: ServiceArgs[] = [];
  const pluginCalls: string[][] = [];
  const telegramCalls: string[] = [];
  const backups: string[] = [];
  const updates = [...(options.updates ?? [])];
  let plugins = [...(options.plugins ?? [])];
  let trusted = options.trusted ?? true;
  let launcher = options.launcher ?? "current";
  let out = "";
  const answer = async (question: string) => {
    questions.push(question);
    const next = answers.shift();
    if (next === undefined || !question.startsWith(next[0])) {
      throw new Error(`unexpected question: ${question} (next answer: ${next?.[0]})`);
    }
    return next[1];
  };
  const deps: SetupDeps = {
    platform: "linux",
    home: HOME,
    cwd: PROJECT,
    nodeVersion: "24.3.0",
    configFile: CONFIG,
    readFile: async (file) => files.get(file),
    isDir: async (dir) => dir === PROJECT || dir === `${HOME}/src/other`,
    createPrivate: async (file, text) => {
      if (files.has(file)) {
        throw new Error("exists");
      }
      files.set(file, { text, mode: 0o100600 });
    },
    editConfig: async ({ file, original, mode, text }) => {
      parseConfig(text, file);
      const backup = `${file}.bak-1`;
      files.set(backup, { text: original, mode: 0o100600 });
      files.set(file, { text, mode });
      backups.push(backup);
      return backup;
    },
    writeFile: async (file, text) => {
      files.set(file, { text, mode: 0o100644 });
    },
    removeFile: async (file) => {
      files.delete(file);
    },
    listDir: async (dir) =>
      [...files.keys()]
        .filter((file) => path.dirname(file) === dir)
        .map((file) => path.basename(file)),
    chmod: async (file, mode) => {
      const entry = files.get(file);
      if (entry !== undefined) {
        entry.mode = 0o100000 | mode;
      }
    },
    parseConfig: (text, file) => parseConfig(text, file),
    claudePath: async () => `${HOME}/.local/bin/claude`,
    plugins: {
      run: async (args) => {
        pluginCalls.push(args);
        if (args.join(" ") === "plugin list --json") {
          return { code: 0, stdout: JSON.stringify(plugins), stderr: "" };
        }
        if (args.join(" ") === "plugin marketplace list --json") {
          return {
            code: 0,
            stdout: JSON.stringify((options.marketplaces ?? []).map((name) => ({ name }))),
            stderr: "",
          };
        }
        if (args[1] === "install") {
          plugins = [{ id: args[2] as string, version: "0.2.0", enabled: true }];
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    },
    isTrusted: async () => trusted,
    openClaude: async () => {
      trusted = true;
      return 0;
    },
    launcherState: async () => launcher,
    installLauncher: async () => {
      launcher = "current";
      return { ok: true, path: `${HOME}/.local/bin/teleclaude`, changed: true, onPath: true };
    },
    service: async (args) => {
      services.push(args);
      if (args.action === "install") {
        files.set(UNIT, { text: `# ${SERVICE_MARKER}\n[Unit]\n`, mode: 0o100644 });
      }
      if (args.action === "uninstall") {
        files.delete(UNIT);
      }
      return 0;
    },
    telegram: {
      getMe: async (token: Secret) => {
        telegramCalls.push("getMe");
        if (token.reveal() !== (options.token ?? TOKEN)) {
          throw new TelegramCallError("Call to 'getMe' failed! (401: Unauthorized)", 401);
        }
        return { username: "alice_bot" };
      },
      getUpdates: async (_token, offset, timeout) => {
        telegramCalls.push(`getUpdates ${offset ?? "-"} ${timeout}`);
        if (options.updatesError !== undefined) {
          throw options.updatesError;
        }
        if (timeout === 0) {
          return [];
        }
        const next = updates.shift();
        if (next === undefined) {
          throw new Error("the test ran out of updates");
        }
        return next;
      },
    },
    sleep: async () => {},
    io: {
      line: answer,
      secret: answer,
      out: (text) => {
        out += text;
      },
      err: (line) => {
        out += `ERR ${line}\n`;
      },
    },
  };
  return {
    deps,
    files,
    output: () => out,
    questions,
    services,
    pluginCalls,
    telegramCalls,
    backups,
  };
}

function start(id: number, from: { id: number; first_name: string; username?: string }) {
  return {
    update_id: id,
    message: { text: "/start", chat: { id: from.id, type: "private" }, from },
  };
}

const INSTALL: SetupArgs = { action: "install" };

describe("teleclaude setup's arguments", () => {
  it("parses the actions and options", () => {
    expect(parseArgs(["setup"])).toEqual({ kind: "setup", setup: { action: "install" } });
    expect(parseArgs(["setup", "--dir", "~/src/x", "--name=x"])).toEqual({
      kind: "setup",
      setup: { action: "install", dir: "~/src/x", name: "x" },
    });
    expect(parseArgs(["setup", "status"])).toEqual({ kind: "setup", setup: { action: "status" } });
    expect(parseArgs(["setup", "uninstall", "x"])).toEqual({
      kind: "setup",
      setup: { action: "uninstall", name: "x" },
    });
    expect(parseArgs(["setup", "--help"])).toEqual({ kind: "help", usage: SETUP_USAGE });
    expect(parseArgs(["setup", "status", "--dir", "x"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["setup", "nonsense"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["setup", "--dir"])).toMatchObject({ kind: "error" });
  });
});

describe("the config edit", () => {
  it("writes a new config with the bot", () => {
    const text = configWithBot(undefined, {
      name: "alice_bot",
      token: new Secret(TOKEN),
      ownerId: 42,
    });
    const config = parseConfig(text, CONFIG);
    const bot = config.bots.get("alice_bot");
    expect(bot?.token.reveal()).toBe(TOKEN);
    expect(bot?.ownerId).toBe(42);
  });

  it("adds a bot keeping the comments and the other bots", () => {
    const original = '# my bots\ntelegram:\n  other: { api-key: "1:x", owner-id: 7 } # keep\n';
    const text = configWithBot(original, { name: "alice_bot", ownerId: 42 });
    expect(text).toContain("# my bots");
    expect(text).toContain("# keep");
    expect(text).toContain("alice_bot:");
  });
});

describe("the runner config setup writes", () => {
  it("loads as a runner config for the folder and the bot", () => {
    const text = runnerConfigText({
      name: "project",
      dir: PROJECT,
      bot: "alice_bot",
      permissionMode: "acceptEdits",
    });
    expect(text.startsWith(SETUP_MARKER)).toBe(true);
    const config = parseRunnerConfig(text, RUNNER, HOME);
    expect(config.dir).toBe(PROJECT);
    expect([...config.bots.keys()]).toEqual(["alice_bot"]);
    expect(config.args).toEqual(["--permission-mode", "acceptEdits"]);
  });
});

describe("teleclaude setup", () => {
  it("sets everything up from nothing, never printing the token", async () => {
    const f = fake({
      launcher: "missing",
      trusted: false,
      updates: [
        [],
        [
          start(10, { id: 99, first_name: "Mallory" }),
          start(11, { id: 42, first_name: "Alice", username: "alice" }),
        ],
      ],
      answers: [
        ["The bot's token", TOKEN],
        ["/start came from Mallory", "n"],
        ["/start came from Alice (@alice)", ""],
        ["Install the teleclaude plugin", ""],
        ["Put the teleclaude command", "y"],
        ["The project's folder", ""],
        ["Permission mode", "auto"],
        ["Open Claude Code there", ""],
      ],
    });
    expect(await setup(INSTALL, f.deps)).toBe(0);
    const config = f.files.get(CONFIG);
    expect(config?.mode).toBe(0o100600);
    const bot = parseConfig(config?.text ?? "", CONFIG).bots.get("alice_bot");
    expect(bot?.token.reveal()).toBe(TOKEN);
    expect(bot?.ownerId).toBe(42);
    expect(f.pluginCalls).toContainEqual(["plugin", "marketplace", "add", "zmij/teleclaude"]);
    expect(f.pluginCalls).toContainEqual(["plugin", "install", "teleclaude@teleclaude"]);
    const runner = parseRunnerConfig(f.files.get(RUNNER)?.text ?? "", RUNNER, HOME);
    expect(runner.args).toEqual(["--permission-mode", "auto"]);
    expect(f.services).toEqual([
      {
        action: "install",
        name: "project",
        config: RUNNER,
        remoteControl: false,
        dryRun: false,
        codex: false,
        extraArgs: [],
      },
    ]);
    // The /start is marked read after the owner said yes.
    expect(f.telegramCalls).toContain("getUpdates 12 0");
    expect(f.output()).not.toContain(TOKEN);
    expect(f.questions.join("\n")).not.toContain(TOKEN);
    expect(f.output()).toContain(UNIT);
  });

  it("changes nothing on a second run when all is right", async () => {
    const files = {
      [CONFIG]: `telegram:\n  alice_bot: { api-key: "${TOKEN}", owner-id: 42 }\n`,
      [RUNNER]: runnerConfigText({
        name: "project",
        dir: PROJECT,
        bot: "alice_bot",
        permissionMode: "acceptEdits",
      }),
      [UNIT]: `# ${SERVICE_MARKER}\n[Unit]\n`,
    };
    const f = fake({
      files,
      plugins: [{ id: "teleclaude@teleclaude", version: "0.2.0", enabled: true }],
      answers: [
        ["Use @alice_bot", ""],
        ["The project's folder", ""],
        ["The service project is installed already", ""],
      ],
    });
    expect(await setup(INSTALL, f.deps)).toBe(0);
    expect(f.telegramCalls).toEqual([]);
    expect(f.services).toEqual([]);
    expect(f.backups).toEqual([]);
    expect(f.pluginCalls).toEqual([["plugin", "list", "--json"]]);
    expect(Object.fromEntries([...f.files].map(([file, { text }]) => [file, text]))).toEqual(files);
    expect(f.output()).toContain("nothing changed");
  });

  it("adds a new bot to an existing config, with a backup, and asks its owner", async () => {
    const original = `# mine\ntelegram:\n  other_bot: { api-key: "222:AAother-token-other-token-ot", owner-id: 7 }\n`;
    const f = fake({
      files: { [CONFIG]: original },
      plugins: [{ id: "teleclaude@teleclaude", version: "0.2.0", enabled: true }],
      updates: [[start(5, { id: 42, first_name: "Alice" })]],
      answers: [
        ["Use @other_bot", "n"],
        ["The bot's token", "not a token"],
        ["The bot's token", "123456789:AAwrong-token-but-well-formed"],
        ["The bot's token", TOKEN],
        ["/start came from Alice", "y"],
        ["The project's folder", "~/src/other"],
        ["Permission mode", ""],
      ],
    });
    expect(await setup(INSTALL, f.deps)).toBe(0);
    expect(f.backups).toEqual([`${CONFIG}.bak-1`]);
    const text = f.files.get(CONFIG)?.text ?? "";
    expect(text).toContain("# mine");
    const config = parseConfig(text, CONFIG);
    expect(config.bots.get("other_bot")?.ownerId).toBe(7);
    expect(config.bots.get("alice_bot")?.ownerId).toBe(42);
    expect(f.output()).toContain("Telegram doesn't know this token");
    expect(f.services[0]?.name).toBe("other");
    expect(f.output()).not.toContain(TOKEN);
  });

  it("asks before replacing a bot's token, and keeps it on no", async () => {
    const original = `telegram:\n  alice_bot: { api-key: "123456789:AAold-token-old-token-old", owner-id: 42 }\n  b: { api-key: "333:AAbbbb-token-bbbb-token-bbbb" }\n`;
    const f = fake({
      files: { [CONFIG]: original },
      plugins: [{ id: "teleclaude@teleclaude", version: "0.2.0", enabled: true }],
      answers: [
        ["Which one?", ""],
        ["The bot's token", TOKEN],
        ["/home/alice/.config/teleclaude/config.yaml has @alice_bot with another token", ""],
        ["The project's folder", ""],
        ["Permission mode", ""],
      ],
    });
    expect(await setup(INSTALL, f.deps)).toBe(0);
    expect(f.files.get(CONFIG)?.text).toBe(original);
    expect(f.backups).toEqual([]);
  });

  it("stops when something else reads the bot's updates", async () => {
    const f = fake({
      updatesError: new TelegramCallError("Conflict", 409),
      answers: [["The bot's token", TOKEN]],
    });
    expect(await setup(INSTALL, f.deps)).toBe(1);
    expect(f.output()).toContain("Something else is reading @alice_bot's messages");
    expect(f.files.has(CONFIG)).toBe(false);
  });

  it("offers to close a config others can read", async () => {
    const f = fake({
      files: {
        [CONFIG]: {
          text: `telegram:\n  alice_bot: { api-key: "${TOKEN}", owner-id: 42 }\n`,
          mode: 0o100644,
        },
      },
      answers: [["Make it readable by you only", "n"]],
    });
    expect(await setup(INSTALL, f.deps)).toBe(1);
    expect(f.files.get(CONFIG)?.mode).toBe(0o100644);
  });

  it("leaves a runner config it didn't write alone", async () => {
    const f = fake({
      files: {
        [CONFIG]: `telegram:\n  alice_bot: { api-key: "${TOKEN}", owner-id: 42 }\n`,
        [RUNNER]: "dir: /elsewhere\n",
      },
      plugins: [{ id: "teleclaude@teleclaude", version: "0.2.0", enabled: true }],
      answers: [
        ["Use @alice_bot", ""],
        ["The project's folder", ""],
      ],
    });
    expect(await setup(INSTALL, f.deps)).toBe(1);
    expect(f.files.get(RUNNER)?.text).toBe("dir: /elsewhere\n");
    expect(f.services).toEqual([]);
  });

  it("shows the status without a token", async () => {
    const f = fake({
      files: {
        [CONFIG]: `telegram:\n  alice_bot: { api-key: "${TOKEN}" }\n`,
        [RUNNER]: runnerConfigText({
          name: "project",
          dir: PROJECT,
          bot: "alice_bot",
          permissionMode: "acceptEdits",
        }),
      },
      plugins: [{ id: "teleclaude@teleclaude", version: "0.2.0", enabled: true }],
    });
    expect(await setup({ action: "status" }, f.deps)).toBe(0);
    expect(f.output()).toContain("@alice_bot: no owner set");
    expect(f.output()).toContain("teleclaude@teleclaude 0.2.0");
    expect(f.output()).toContain("project (no service)");
    expect(f.output()).not.toContain(TOKEN);
    expect(f.services.map((args) => args.action)).toEqual(["list"]);
  });

  it("uninstalls the service and its runner config after asking", async () => {
    const f = fake({
      files: {
        [RUNNER]: runnerConfigText({
          name: "project",
          dir: PROJECT,
          bot: "alice_bot",
          permissionMode: "acceptEdits",
        }),
        [UNIT]: `# ${SERVICE_MARKER}\n[Unit]\n`,
      },
      answers: [
        ["Stop the service project", ""],
        ["Remove its session config", "y"],
      ],
    });
    expect(await setup({ action: "uninstall" }, f.deps)).toBe(0);
    expect(f.services.map((args) => [args.action, args.name])).toEqual([["uninstall", "project"]]);
    expect(f.files.has(RUNNER)).toBe(false);
  });
});

describe("setup's Bot API calls", () => {
  it("go in client spans as the switchboard's, a refusal by its code, never the token", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const api = tracedSetupTelegram(() => tracer, {
      getMe: async () => ({ username: "my_bot" }),
      getUpdates: async () => {
        throw new TelegramCallError(`Unauthorized for ${TOKEN}`, 401);
      },
    });
    const token = new Secret(TOKEN);
    expect(await api.getMe(token)).toEqual({ username: "my_bot" });
    await expect(api.getUpdates(token, undefined, 1)).rejects.toThrow(TelegramCallError);
    expect(spans.map((span) => [span.name, span.kind, span.error, span.attributes])).toEqual([
      ["telegram getMe", "client", undefined, { "telegram.method": "getMe" }],
      [
        "telegram getUpdates",
        "client",
        "401",
        { "telegram.method": "getUpdates", "telegram.error_code": 401, "error.type": "401" },
      ],
    ]);
    expect(JSON.stringify(spans)).not.toContain(TOKEN);
  });
});
