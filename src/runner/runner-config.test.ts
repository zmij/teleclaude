import { describe, expect, it } from "vitest";
import { parseArgs, type RunArgs } from "./args.js";
import {
  effectiveRun,
  findRunnerConfig,
  parseRunnerConfig,
  type RunnerConfig,
  RunnerConfigError,
} from "./runner-config.js";

const FILE = "/etc/wrap/proj.yaml";
const HOME = "/home/u";

const parse = (text: string): RunnerConfig => parseRunnerConfig(text, FILE, HOME);

function run(...args: string[]): RunArgs {
  const parsed = parseArgs(["run", ...args]);
  if (parsed.kind !== "run") {
    throw new Error(`not a run: ${JSON.stringify(parsed)}`);
  }
  return parsed.run;
}

const FULL = `
dir: ../src/project
add-dirs: [~/src/shared-lib, /opt/lib]
claude: ~/.local/bin/claude
harness:
  plugins: [plugins/mine]
  settings: settings.json
  tools: { allow: ["Bash(git *)"], deny: [WebFetch, WebSearch] }
  args: [--permission-mode, auto, --max-turns, 5]
model:
  name: opus
  effort: high
spawn: {}
teleclaude:
  bots:
    my_bot: { roles: [designer, reviewer, designer] }
`;

describe("parseRunnerConfig", () => {
  it("reads capabilities, reported with the session's facts", () => {
    expect(parse("capabilities: [Codex, xcode]").capabilities).toEqual(["codex", "xcode"]);
    expect(parse("capabilities: codex, gpu").capabilities).toEqual(["codex", "gpu"]);
    expect(parse("dir: .").capabilities).toBeUndefined();
    expect(() => parse("capabilities: [has space]")).toThrow(/is not a capability/);
    expect(effectiveRun(run(), parse("capabilities: [codex]"), "/w").capabilities).toEqual([
      "codex",
    ]);
  });

  it("reads every key; paths relative to the file's folder, ~ to home", () => {
    expect(parse(FULL)).toEqual({
      file: FILE,
      dir: "/etc/src/project",
      addDirs: ["/home/u/src/shared-lib", "/opt/lib"],
      claude: "/home/u/.local/bin/claude",
      plugins: ["/etc/wrap/plugins/mine"],
      settings: "/etc/wrap/settings.json",
      allowTools: ["Bash(git *)"],
      denyTools: ["WebFetch", "WebSearch"],
      args: ["--permission-mode", "auto", "--max-turns", "5"],
      model: "opus",
      effort: "high",
      bots: new Map([["my_bot", { roles: ["designer", "reviewer"] }]]),
      extensions: new Map(),
      extensionPaths: new Map(),
      spawnModels: new Map(),
    });
  });

  it("takes an empty file, and a bot without roles", () => {
    const empty = {
      file: FILE,
      addDirs: [],
      plugins: [],
      allowTools: [],
      denyTools: [],
      args: [],
    };
    expect(parse("")).toEqual({
      ...empty,
      bots: new Map(),
      extensions: new Map(),
      extensionPaths: new Map(),
      spawnModels: new Map(),
    });
    expect(parse("# nothing\n")).toEqual({
      ...empty,
      bots: new Map(),
      extensions: new Map(),
      extensionPaths: new Map(),
      spawnModels: new Map(),
    });
    expect(parse("teleclaude: { bots: { a: , b: {} } }\nspawn:\n").bots).toEqual(
      new Map([
        ["a", { roles: [] }],
        ["b", { roles: [] }],
      ]),
    );
  });

  it("refuses what it doesn't know, naming the file and the key", () => {
    const refuses = (text: string, message: RegExp) =>
      expect(() => parse(text)).toThrowError(message);
    refuses("dri: x", /^\/etc\/wrap\/proj\.yaml: unknown key dri \(known: dir, /);
    refuses("harness: { tools: { block: [] } }", /unknown key harness\.tools\.block/);
    refuses("model: { name: opus, temperature: 1 }", /unknown key model\.temperature/);
    refuses("teleclaude: { bots: { a: { role: x } } }", /unknown key teleclaude\.bots\.a\.role/);
    refuses("- a list", /the file must be a mapping/);
    refuses("dir: 3", /dir must be a non-empty string/);
    refuses("dir: ''", /dir must be a non-empty string/);
    refuses("add-dirs: /one", /add-dirs must be a list/);
    refuses("add-dirs: [a, 1]", /add-dirs\[1\] must be a non-empty string/);
    refuses("model: { effort: extreme }", /model\.effort takes low, medium, high, xhigh, max/);
    refuses("model: { provider: openai }", /model\.provider takes anthropic, codex/);
    refuses("model: { tiers: { opus: x } }", /model\.tiers is for model\.provider: codex/);
    refuses("model: { provider: codex, tiers: { large: x } }", /unknown key model\.tiers\.large/);
    refuses("spawn: { siblings: 2 }", /unknown key spawn\.siblings/);
    refuses("spawn: { default: forever }", /spawn\.default takes persistent, transient/);
    refuses("spawn: { root: '' }", /spawn\.root must be a non-empty string/);
    refuses("teleclaude: { bots: [a] }", /teleclaude\.bots must be a mapping/);
    refuses("teleclaude: { bots: { a: { roles: [Designer] } } }", /"Designer" is not a role/);
    refuses("teleclaude: { bots: { a: { roles: [generic] } } }", /"generic" is not a role/);
    refuses("teleclaude: { bots: { 'a b': } }", /"a b" is not a bot name/);
    refuses("harness: { settings: [a] }", /harness\.settings must be a path or a mapping/);
    refuses("harness: { settings: 3 }", /harness\.settings must be a path or a mapping/);
    refuses("harness: { settings: '' }", /harness\.settings must be a non-empty string/);
    refuses("dir: [unclosed", /^\/etc\/wrap\/proj\.yaml: not valid YAML/);
    expect(() => parse("dri: x")).toThrowError(RunnerConfigError);
  });
});

describe("name", () => {
  it("names the session from the config; --name wins; none: left to the folder", () => {
    const config = parse("name: qtd-dev");
    expect(config.name).toBe("qtd-dev");
    expect(effectiveRun(run(), config, "/launch").name).toBe("qtd-dev");
    expect(effectiveRun(run("--name", "other"), config, "/launch").name).toBe("other");
    expect(effectiveRun(run(), parse("dir: /x"), "/launch").name).toBeUndefined();
  });

  it("refuses an empty name or one over several lines", () => {
    expect(() => parse('name: ""')).toThrow(/name must be/);
    expect(() => parse('name: "a\\nb"')).toThrow(/name must be a name on one line/);
  });
});

describe("session", () => {
  it("runs a session of its own unless session: false; a bot with no session is a valid config", () => {
    expect(effectiveRun(run(), parse("teleclaude: { bots: { b: {} } }"), "/launch").session).toBe(
      true,
    );
    const config = parse("session: false\nteleclaude: { bots: { b: {} } }");
    expect(config.session).toBe(false);
    const effective = effectiveRun(run(), config, "/launch");
    expect(effective.session).toBe(false);
    expect(effective.bot).toBe("b");
  });

  it("refuses a session that isn't true or false", () => {
    expect(() => parse("session: none")).toThrow(/session must be true or false/);
  });
});

describe("Codex models", () => {
  it("reads model.provider and model.tiers, and --codex wins over the config", () => {
    const config = parse(
      "model: { provider: codex, name: gpt-6.3-astra, tiers: { haiku: gpt-6-luna } }",
    );
    expect(config.provider).toBe("codex");
    expect(config.tiers).toEqual({ haiku: "gpt-6-luna" });
    expect(effectiveRun(run(), config, "/launch")).toMatchObject({
      provider: "codex",
      model: "gpt-6.3-astra",
      tiers: { haiku: "gpt-6-luna" },
    });
    expect(effectiveRun(run("--codex"), undefined, "/launch").provider).toBe("codex");
    expect(
      effectiveRun(run("--codex"), parse("model: { provider: anthropic }"), "/l").provider,
    ).toBe("codex");
  });
});

describe("custody", () => {
  it("is absent without the key: no custody", () => {
    expect(parse("dir: .").custody).toBeUndefined();
    expect(effectiveRun(run(), parse("dir: ."), "/l").custody).toBeUndefined();
  });

  it("reads the runner's plans and a session's own, without repeats", () => {
    const config = parse(`
custody:
  plans: [sfp, work, sfp]
  sessions:
    docs: [work]
    connectors: []
`);
    expect(config.custody).toEqual({
      plans: ["sfp", "work"],
      sessions: new Map([
        ["docs", ["work"]],
        ["connectors", []],
      ]),
    });
    expect(effectiveRun(run(), config, "/l").custody).toBe(config.custody);
    expect(parse("custody:").custody).toEqual({ plans: [], sessions: new Map() });
  });

  it("refuses what is not a plan name, and keys it doesn't know", () => {
    expect(() => parse("custody: { plans: [../etc] }")).toThrow(
      /custody.plans: "..\/etc" is not a plan name/,
    );
    expect(() => parse("custody: { plans: sfp }")).toThrow(/custody.plans must be a list/);
    expect(() => parse("custody: { sessions: { a: [b c] } }")).toThrow(/is not a plan name/);
    expect(() => parse("custody: { plan: [sfp] }")).toThrow(/unknown key custody.plan/);
  });
});

describe("commands", () => {
  it("is absent without the key: the menu offers no h_ commands", () => {
    expect(parse("dir: .").menu).toBeUndefined();
    expect(effectiveRun(run(), parse("dir: ."), "/l").menu).toBeUndefined();
    expect(parse("commands:").menu).toEqual({ menu: [], sessions: new Map() });
  });

  it("reads the menu in its order and a session's own, without repeats", () => {
    const config = parse(`
commands:
  menu: [compact, code-review, teleclaude:telegram, compact]
  sessions:
    research: [usage]
    quiet: []
`);
    expect(config.menu).toEqual({
      menu: ["compact", "code-review", "teleclaude:telegram"],
      sessions: new Map([
        ["research", ["usage"]],
        ["quiet", []],
      ]),
    });
    expect(effectiveRun(run(), config, "/l").menu).toBe(config.menu);
  });

  it("refuses what can't be a menu entry, and keys it doesn't know", () => {
    expect(() => parse("commands: { menu: compact }")).toThrow(/commands.menu must be a list/);
    expect(() => parse('commands: { menu: ["/compact"] }')).toThrow(
      /commands.menu: "\/compact": name it without the \//,
    );
    expect(() => parse('commands: { menu: ["code review"] }')).toThrow(/is not a command name/);
    expect(() => parse(`commands: { menu: [${"a".repeat(31)}] }`)).toThrow(/too long/);
    expect(() => parse("commands: { menu: [''] }")).toThrow(/must be a non-empty string/);
    expect(() => parse("commands: { sessions: { a: [1] } }")).toThrow(
      /commands.sessions.a\[0\] must be a non-empty string/,
    );
    expect(() => parse("commands: { list: [compact] }")).toThrow(/unknown key commands.list/);
  });
});

describe("findRunnerConfig", () => {
  const files = new Map([
    ["/launch/.teleclaude.yaml", "model: { name: sonnet }"],
    ["/elsewhere/w.yaml", "model: { name: opus }"],
  ]);
  const read = (file: string) => files.get(file);

  it("reads the file --config names, relative to the launch folder", () => {
    expect(findRunnerConfig("../elsewhere/w.yaml", "/launch", HOME, read)).toMatchObject({
      file: "/elsewhere/w.yaml",
      model: "opus",
    });
  });

  it("without --config, reads .teleclaude.yaml in the launch folder when there is one", () => {
    expect(findRunnerConfig(undefined, "/launch", HOME, read)).toMatchObject({ model: "sonnet" });
    expect(findRunnerConfig(undefined, "/other", HOME, read)).toBeUndefined();
  });

  it("refuses a --config that isn't there", () => {
    expect(() => findRunnerConfig("nope.yaml", "/launch", HOME, read)).toThrowError(
      "--config: there is no /launch/nope.yaml",
    );
  });
});

describe("effectiveRun", () => {
  it("without a config: the launch folder, the options as given, no arguments", () => {
    expect(effectiveRun(run("--bot", "b", "--role", "x"), undefined, "/launch")).toEqual({
      cwd: "/launch",
      session: true,
      bot: "b",
      roles: ["x"],
      others: [],
      configArgs: [],
      spawn: { root: "/spawns", lifetime: "persistent", models: new Map() },
      provider: "anthropic",
      harness: "claude",
      extensions: new Map(),
      extensionPaths: new Map(),
    });
    expect(effectiveRun(run(), undefined, "/work/launch")).toEqual({
      cwd: "/work/launch",
      session: true,
      roles: [],
      others: [],
      configArgs: [],
      spawn: { root: "/work/spawns", lifetime: "persistent", models: new Map() },
      provider: "anthropic",
      harness: "claude",
      extensions: new Map(),
      extensionPaths: new Map(),
    });
  });

  it("takes spawn.root and spawn.default", () => {
    expect(
      effectiveRun(run(), parse("spawn: { root: ~/work/spawns, default: transient }"), "/launch")
        .spawn,
    ).toEqual({
      root: "/home/u/work/spawns",
      lifetime: "transient",
      models: new Map(),
    });
    expect(effectiveRun(run(), parse("spawn: { root: spawned }"), "/launch").spawn).toEqual({
      root: "/etc/wrap/spawned",
      lifetime: "persistent",
      models: new Map(),
    });
  });

  it("takes spawn.models: allow and deny patterns per provider", () => {
    const models = effectiveRun(
      run(),
      parse(
        "spawn:\n  models:\n    anthropic: { allow: ['claude-*', opus], deny: ['*haiku*'] }\n    codex: { deny: ['gpt-?-mini'] }\n",
      ),
      "/l",
    ).spawn.models;
    expect(models).toEqual(
      new Map([
        ["anthropic", { allow: ["claude-*", "opus"], deny: ["*haiku*"] }],
        ["codex", { deny: ["gpt-?-mini"] }],
      ]),
    );
    expect(parse("spawn: { models: { codex: } }").spawnModels).toEqual(new Map([["codex", {}]]));
    expect(() => parse("spawn: { models: { openai: {} } }")).toThrow(
      /unknown key spawn\.models\.openai/,
    );
    expect(() => parse("spawn: { models: [opus] }")).toThrow(/spawn\.models must be a mapping/);
    expect(() => parse("spawn: { models: { anthropic: { only: [x] } } }")).toThrow(
      /unknown key spawn\.models\.anthropic\.only/,
    );
    expect(() => parse("spawn: { models: { anthropic: { deny: ['rm -rf'] } } }")).toThrow(
      /is not a model pattern/,
    );
  });

  it("keeps each extension's section for its runner part, checking only the names", () => {
    const config = parse(
      "extensions:\n  github: { repo: zmij/teleclaude, checkout: ~/src }\n  other:\n",
    );
    expect(config.extensions).toEqual(
      new Map([
        [
          "github",
          {
            value: { repo: "zmij/teleclaude", checkout: "~/src" },
            where: "/etc/wrap/proj.yaml: extensions.github",
            baseDir: "/etc/wrap",
          },
        ],
        [
          "other",
          { value: null, where: "/etc/wrap/proj.yaml: extensions.other", baseDir: "/etc/wrap" },
        ],
      ]),
    );
    expect(effectiveRun(run(), config, "/l").extensions).toBe(config.extensions);
    expect(() => parse("extensions: { Bad_Name: {} }")).toThrow(/is not an extension's name/);
    expect(() => parse("extensions: [github]")).toThrow(/extensions must be a mapping/);
    expect(parse("extensions:").extensions).toEqual(new Map());
  });

  it("reads extension-paths: the folders runner parts load from, relative to the file", () => {
    const config = parse(
      "extension-paths:\n  mine: parts/mine\n  home: ~/ext/home\n  abs: /opt/x\n",
    );
    expect(config.extensionPaths).toEqual(
      new Map([
        ["mine", "/etc/wrap/parts/mine"],
        ["home", "/home/u/ext/home"],
        ["abs", "/opt/x"],
      ]),
    );
    expect(effectiveRun(run(), config, "/l").extensionPaths).toBe(config.extensionPaths);
    expect(() => parse("extension-paths: { Bad_Name: /x }")).toThrow(/is not an extension's name/);
  });

  it("takes the config's folder, claude, bot, roles and claude arguments", () => {
    expect(effectiveRun(run(), parse(FULL), "/launch")).toEqual({
      cwd: "/etc/src/project",
      session: true,
      claude: "/home/u/.local/bin/claude",
      bot: "my_bot",
      roles: ["designer", "reviewer"],
      others: [],
      configArgs: [
        "--add-dir",
        "/home/u/src/shared-lib",
        "--add-dir",
        "/opt/lib",
        "--plugin-dir",
        "/etc/wrap/plugins/mine",
        "--settings",
        "/etc/wrap/settings.json",
        "--allowedTools",
        "Bash(git *)",
        "--disallowedTools",
        "WebFetch",
        "WebSearch",
        "--model",
        "opus",
        "--effort",
        "high",
        "--permission-mode",
        "auto",
        "--max-turns",
        "5",
      ],
      spawn: {
        root: "/etc/src/spawns",
        lifetime: "persistent",
        models: new Map(),
      },
      provider: "anthropic",
      harness: "claude",
      model: "opus",
      extensions: new Map(),
      extensionPaths: new Map(),
    });
  });

  it("doesn't allow teleclaude's tools a second time: the runner always allows them", () => {
    const only = effectiveRun(
      run(),
      parse("harness: { tools: { allow: [mcp__teleclaude__*] } }"),
      "/launch",
    );
    expect(only.configArgs).not.toContain("--allowedTools");
    const more = effectiveRun(
      run(),
      parse("harness: { tools: { allow: [mcp__teleclaude__*, Read] } }"),
      "/launch",
    );
    expect(more.configArgs).toEqual(["--allowedTools", "Read"]);
  });

  it("lets the command line win, key by key", () => {
    const effective = effectiveRun(
      run(
        "--claude",
        "/usr/bin/claude",
        "--role",
        "lead",
        "--",
        "--model=sonnet",
        "--effort",
        "low",
        "--settings",
        "{}",
      ),
      parse(FULL),
      "/launch",
    );
    expect(effective).toMatchObject({ claude: "/usr/bin/claude", bot: "my_bot", roles: ["lead"] });
    expect(effective.configArgs).not.toContain("--model");
    expect(effective.configArgs).not.toContain("--effort");
    expect(effective.configArgs).not.toContain("--settings");
    // Lists add up: claude takes them from both.
    expect(effective.configArgs).toContain("--add-dir");
  });

  it("with --bot naming a bot the config doesn't: that one is the runner's, the listed ones attach too", () => {
    expect(effectiveRun(run("--bot", "other"), parse(FULL), "/launch")).toMatchObject({
      bot: "other",
      roles: [],
      others: [{ bot: "my_bot", roles: ["designer", "reviewer"] }],
    });
  });

  it("attaches to every listed bot: the first (or --bot's) is the runner's own", () => {
    const config = parse("teleclaude: { bots: { a: { roles: [x] }, b: { roles: [y, z] }, c: } }");
    expect(effectiveRun(run(), config, "/launch")).toMatchObject({
      bot: "a",
      roles: ["x"],
      others: [
        { bot: "b", roles: ["y", "z"] },
        { bot: "c", roles: [] },
      ],
    });
    expect(effectiveRun(run("--bot", "b"), config, "/launch")).toMatchObject({
      bot: "b",
      roles: ["y", "z"],
      others: [
        { bot: "a", roles: ["x"] },
        { bot: "c", roles: [] },
      ],
    });
    // --role replaces the roles on the runner's own bot only.
    expect(effectiveRun(run("--bot", "b", "--role", "lead"), config, "/launch")).toMatchObject({
      bot: "b",
      roles: ["lead"],
      others: [
        { bot: "a", roles: ["x"] },
        { bot: "c", roles: [] },
      ],
    });
  });

  it("lets a flag after -- replace the same flag of harness.args", () => {
    const config = parse("harness: { args: [--permission-mode, auto, --max-turns, 5] }");
    expect(effectiveRun(run("--", "--permission-mode=plan"), config, "/launch").configArgs).toEqual(
      ["--max-turns", "5"],
    );
    expect(effectiveRun(run("--", "--max-turns", "9"), config, "/launch").configArgs).toEqual([
      "--permission-mode",
      "auto",
    ]);
  });

  it("refuses in harness.args the flags the runner sets itself", () => {
    expect(() => parse("harness: { args: [--model, opus, --resume, abc] }")).toThrowError(
      "harness.args: --resume can't go to claude here",
    );
    expect(() => parse("harness: { args: [--output-format=json] }")).toThrowError(
      RunnerConfigError,
    );
    expect(() => parse("harness: { args: --model }")).toThrowError("harness.args must be a list");
  });

  it("passes inline harness settings to claude as JSON", () => {
    const config = parse(
      "harness:\n  settings:\n    permissions: { allow: [Read] }\n    env: { A: '1' }\n",
    );
    expect(config.settings).toEqual({ permissions: { allow: ["Read"] }, env: { A: "1" } });
    expect(effectiveRun(run(), config, "/launch").configArgs).toEqual([
      "--settings",
      JSON.stringify({ permissions: { allow: ["Read"] }, env: { A: "1" } }),
    ]);
    // The command line still wins.
    expect(effectiveRun(run("--", "--settings", "x.json"), config, "/launch").configArgs).toEqual(
      [],
    );
  });
});

describe("a sandbox runner's config", () => {
  it("names the profile, its bot, its socket and the workspace", () => {
    expect(
      parse("sandbox: playground\nbot: mybot\nsocket: /run/teleclaude/p.sock\nworkspace: ./ws\n")
        .sandbox,
    ).toEqual({
      profile: "playground",
      bot: "mybot",
      socket: "/run/teleclaude/p.sock",
      workspace: "/etc/wrap/ws",
    });
    expect(parse("sandbox: playground\nssh: me@host\nssh-command: /opt/tc\n").sandbox).toEqual({
      profile: "playground",
      ssh: { destination: "me@host", command: "/opt/tc" },
    });
  });

  it("takes one creator, and a shared contents checkout with its worktrees", () => {
    expect(
      parse("sandbox: playground\ncreator: 2001\ncontents: ./contents\nworktrees: /trees\n")
        .sandbox,
    ).toEqual({
      profile: "playground",
      creator: 2001,
      contents: "/etc/wrap/contents",
      worktrees: "/trees",
    });
  });

  it.each([
    ["a socket without a profile", "socket: /run/p.sock\n", /name its profile/],
    ["socket and ssh", "sandbox: p\nsocket: /x.sock\nssh: me@host\n", /not both/],
    ["ssh-command alone", "sandbox: p\nssh-command: x\n", /goes with ssh/],
    ["a bad profile name", "sandbox: P Q\n", /not a sandbox profile's name/],
    ["a creator that is no user id", "sandbox: p\ncreator: alice\n", /Telegram user id/],
    ["worktrees without contents", "sandbox: p\nworktrees: /w\n", /goes with contents/],
  ])("refuses %s", (_what, text, error) => {
    expect(() => parse(text)).toThrow(error);
  });
});

describe("harness.name", () => {
  it("picks Codex, whose arguments go to codex app-server as they are", () => {
    const config = parse("harness:\n  name: codex\n  args: [--enable, some-feature]");
    expect(config.harness).toBe("codex");
    const effective = effectiveRun(run(), config, "/launch");
    expect(effective.harness).toBe("codex");
    expect(effective.configArgs).toEqual(["--enable", "some-feature"]);
    expect(effectiveRun(run(), parse("dir: /p"), "/launch").harness).toBe("claude");
  });

  it("refuses an unknown harness, and claude's keys with Codex", () => {
    expect(() => parse("harness: { name: gemini }")).toThrow(
      'harness.name takes claude, codex, not "gemini"',
    );
    for (const [text, key] of [
      ["harness: { name: codex, plugins: [p] }", "harness.plugins"],
      ["harness: { name: codex }\nmodel: { name: gpt-x }", "model"],
      ["harness: { name: codex }\nadd-dirs: [/x]", "add-dirs"],
      ["harness: { name: codex, tools: { deny: [Bash] } }", "harness.tools"],
    ]) {
      expect(() => parse(text as string)).toThrow(
        `${key} is for harness.name: claude; a Codex session doesn't take it yet`,
      );
    }
  });

  it("takes custody.on-limit: offer or switch", () => {
    expect(parse("custody: { plans: [a], on-limit: switch }").custody?.onLimit).toBe("switch");
    expect(parse("custody: { plans: [a] }").custody?.onLimit).toBeUndefined();
    expect(() => parse("custody: { on-limit: wait }")).toThrow(
      'custody.on-limit takes offer, switch, not "wait"',
    );
  });

  it("takes custody with Codex: its sessions run on Codex plans", () => {
    expect(parse("harness: { name: codex }\ncustody: { plans: [work] }").custody).toEqual({
      plans: ["work"],
      sessions: new Map(),
    });
  });
});
