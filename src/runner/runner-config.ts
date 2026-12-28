/**
 * The runner config (docs/design/roles.md#runner-config): the settings of one runner
 * session, the harness's and teleclaude's, in a file that lives wherever its user wants.
 * `teleclaude run --config <path>` names it; without it `.teleclaude.yaml` in the launch
 * folder is read when there is one. Parsed and checked here without side effects; the
 * options of `teleclaude run` win over it, key by key.
 */
import path from "node:path";
import { parse } from "yaml";
import { BOT_NAME } from "../shared/config.js";
import { PLAN_NAME } from "../shared/custody.js";
import { GENERIC_ROLE, ROLE_NAME } from "../shared/roles.js";
import { parseCapabilities } from "../shared/session-facts.js";
import { SSH_DESTINATION } from "../shared/share.js";
import { SPAWN_EXTENSION, SPAWN_LIFETIMES, type SpawnLifetime } from "../shared/spawn.js";
import type { RunArgs } from "./args.js";
import { type CustodyChoice, ON_LIMIT, type OnLimit } from "./custody.js";
import type { RunnerExtensionSection } from "./extensions.js";
import { TELECLAUDE_TOOLS } from "./harness/claude.js";
import { flagNames, ownedFlag, withoutFlags } from "./harness-args.js";
import { MODEL_PATTERN, type ModelFilter } from "./models.js";
import { type MenuChoice, menuName } from "./session-commands.js";

/** The file read when `--config` is not given, in the launch folder. */
export const DEFAULT_RUNNER_CONFIG = ".teleclaude.yaml";

/** claude's `--effort` levels. */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];

/** `harness.name`: the harness the session runs in (docs/design/harness-adapters.md). */
export const HARNESSES = ["claude", "codex"] as const;
export type HarnessName = (typeof HARNESSES)[number];

/** `model.provider`: who answers the session (docs/codex.md). */
export const MODEL_PROVIDERS = ["anthropic", "codex"] as const;
export type ModelProvider = (typeof MODEL_PROVIDERS)[number];

/** `model.tiers`: the models claude's opus, sonnet and haiku stand for (Codex only). */
export interface ModelTiers {
  opus?: string;
  sonnet?: string;
  haiku?: string;
}

export interface RunnerConfig {
  /** The file it was read from. */
  file: string;
  /** `dir`: the session's working folder. */
  dir?: string;
  /** `name`: the session's name (its topic's, too); `--name` wins. Default: the folder's. */
  name?: string;
  /**
   * `session: false`: the runner runs no session of its own; it links to its bots, answers
   * `/plans` and `/sessions`, and starts the sessions spawned on it. Absent: true.
   */
  session?: boolean;
  /** `add-dirs`: more folders the session may access (claude's --add-dir). */
  addDirs: string[];
  /** `claude`: the harness, when not the one on PATH. */
  claude?: string;
  /** `harness.name`: Claude Code (the default) or Codex (`codex app-server`). */
  harness?: HarnessName;
  /** `harness.plugins`: plugin folders (claude's --plugin-dir). */
  plugins: string[];
  /**
   * `harness.settings`: claude's --settings, a settings file (its path, resolved) or the
   * settings themselves (a mapping, passed on as JSON).
   */
  settings?: string | Record<string, unknown>;
  /** `harness.tools.allow` / `deny`: claude's --allowedTools / --disallowedTools. */
  allowTools: string[];
  denyTools: string[];
  /**
   * `harness.args`: claude's arguments as they are, after the ones the keys above give; a
   * flag given after `--` replaces the same flag here.
   */
  args: string[];
  /** `model.name`, `model.effort`: claude's --model and --effort. */
  model?: string;
  effort?: Effort;
  /** `model.provider`: Anthropic (the default) or Codex through the proxy. */
  provider?: ModelProvider;
  /** `model.tiers`: with Codex, the models for claude's opus, sonnet and haiku. */
  tiers?: ModelTiers;
  /** `teleclaude.bots`: the bots to attach to, in order, with the session's roles on each. */
  bots: Map<string, { roles: string[] }>;
  /** `spawn.root`: where spawned sessions get their new folders (docs/design/spawning.md). */
  spawnRoot?: string;
  /** `spawn.default`: a spawn's lifetime when the request names none. */
  spawnDefault?: SpawnLifetime;
  /**
   * `spawn.models`: per provider, glob filters on the discovered models a spawn may
   * name (docs/design/runner-extensions.md); a provider without one offers them all.
   */
  spawnModels: Map<string, ModelFilter>;
  /**
   * `extensions`: the extensions whose runner parts this runner runs, each with its
   * section, checked by the part itself when it starts (docs/design/runner-extensions.md).
   */
  extensions: Map<string, RunnerExtensionSection>;
  /**
   * `extension-paths`: extensions whose runner parts load from a folder the
   * owner names (`<folder>/runner.mjs`) instead of the bundled ones.
   */
  extensionPaths: Map<string, string>;
  /**
   * `capabilities`: what this instance has at hand (`codex`, `xcode`;
   * docs/design/session-metadata.md), reported with the session's facts.
   */
  capabilities?: string[];
  /**
   * `custody`: the plans its sessions run on (docs/design/credential-custody.md), with a
   * session's own list by its name; undefined: no custody, the harness's own login.
   */
  custody?: CustodyChoice;
  /**
   * `commands`: the Claude Code commands and skills the owner's menu offers as `h_` entries
   * (docs/design/headless-runner.md#harness-commands), with a session's own list by its name;
   * undefined: none.
   */
  menu?: MenuChoice;
  /**
   * The sandbox profile it runs (`sandbox`, `bot`, `socket`, `ssh`, `workspace`;
   * docs/design/sandboxes.md), usually inside the profile's container.
   */
  sandbox?: RunnerSandboxConfig;
}

/** A sandbox runner's keys in its config (`teleclaude run --sandbox`). */
export interface RunnerSandboxConfig {
  /** `sandbox`: the profile's name. */
  profile?: string;
  /** `bot`: the bot whose profile it is. */
  bot?: string;
  /** `socket`: the profile's socket, as mounted. */
  socket?: string;
  /** `ssh`, `ssh-command`: the switchboard's host, reached through `teleclaude relay --sandbox`. */
  ssh?: { destination: string; command?: string };
  /** `workspace`: where each creator's folder goes. */
  workspace?: string;
  /** `creator`: the one creator of a `per: creator` profile whose session it runs. */
  creator?: number;
  /**
   * `contents`: a shared contents checkout; each creator's working folder is a git
   * worktree of it, on a branch of their own, instead of a folder of its own.
   */
  contents?: string;
  /** `worktrees`: where the creators' worktrees go (default `<contents>/../<name>.wt`). */
  worktrees?: string;
}

export class RunnerConfigError extends Error {}

const TOP_KEYS = [
  "dir",
  "name",
  "session",
  "add-dirs",
  "claude",
  "harness",
  "model",
  "spawn",
  "teleclaude",
  "capabilities",
  "custody",
  "commands",
  "extensions",
  "extension-paths",
  "sandbox",
  "bot",
  "socket",
  "ssh",
  "ssh-command",
  "workspace",
  "creator",
  "contents",
  "worktrees",
];

/** Parses a runner config's text; paths are taken relative to the file's folder. */
export function parseRunnerConfig(text: string, file: string, home: string): RunnerConfig {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new RunnerConfigError(`${file}: not valid YAML: ${(error as Error).message}`);
  }
  const fail = (message: string): never => {
    throw new RunnerConfigError(`${file}: ${message}`);
  };
  const config: RunnerConfig = {
    file,
    addDirs: [],
    plugins: [],
    allowTools: [],
    denyTools: [],
    args: [],
    bots: new Map(),
    extensions: new Map(),
    extensionPaths: new Map(),
    spawnModels: new Map(),
  };
  if (raw === null || raw === undefined) {
    return config;
  }
  const top = mapping(raw, "the file", fail);
  known(top, TOP_KEYS, "", fail);
  const base = path.dirname(file);
  const place = (value: unknown, where: string): string =>
    resolvePlace(text_(value, where, fail), base, home);

  if (top.dir !== undefined) {
    config.dir = place(top.dir, "dir");
  }
  if (top.name !== undefined) {
    const name = text_(top.name, "name", fail).trim();
    if (name === "" || /[\n\r\0]/.test(name)) {
      fail("name must be a name on one line");
    }
    config.name = name;
  }
  if (top.session !== undefined) {
    if (typeof top.session !== "boolean") {
      fail("session must be true or false");
    }
    config.session = top.session as boolean;
  }
  const sandbox: RunnerSandboxConfig = {};
  if (top.sandbox !== undefined) {
    const profile = text_(top.sandbox, "sandbox", fail);
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(profile)) {
      fail(`sandbox: "${profile}" is not a sandbox profile's name`);
    }
    sandbox.profile = profile;
  }
  if (top.bot !== undefined) {
    const bot = text_(top.bot, "bot", fail);
    if (!BOT_NAME.test(bot.replace(/^test:/, ""))) {
      fail(`bot: "${bot}" is not a bot name (letters, digits, _ and -)`);
    }
    sandbox.bot = bot;
  }
  if (top.socket !== undefined) {
    sandbox.socket = place(top.socket, "socket");
  }
  if (top.ssh !== undefined) {
    const destination = text_(top.ssh, "ssh", fail);
    if (!SSH_DESTINATION.test(destination)) {
      fail("ssh: give ssh's destination, [user@]host");
    }
    sandbox.ssh = {
      destination,
      ...(top["ssh-command"] !== undefined && {
        command: text_(top["ssh-command"], "ssh-command", fail),
      }),
    };
  } else if (top["ssh-command"] !== undefined) {
    fail("ssh-command goes with ssh");
  }
  if (top.workspace !== undefined) {
    sandbox.workspace = place(top.workspace, "workspace");
  }
  if (top.creator !== undefined) {
    const id = top.creator;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
      fail("creator: give the creator's Telegram user id");
    }
    sandbox.creator = id as number;
  }
  if (top.contents !== undefined) {
    sandbox.contents = place(top.contents, "contents");
  }
  if (top.worktrees !== undefined) {
    if (top.contents === undefined) {
      fail("worktrees goes with contents: they are worktrees of the contents checkout");
    }
    sandbox.worktrees = place(top.worktrees, "worktrees");
  }
  if (Object.keys(sandbox).length > 0) {
    if (sandbox.profile === undefined) {
      fail(
        "bot, socket, ssh, workspace, creator, contents and worktrees are a sandbox runner's: name its profile (sandbox)",
      );
    }
    if (sandbox.socket !== undefined && sandbox.ssh !== undefined) {
      fail("give socket (the profile's socket, mounted) or ssh (another host), not both");
    }
    config.sandbox = sandbox;
  }
  if (top.capabilities !== undefined && top.capabilities !== null) {
    try {
      const capabilities = parseCapabilities(top.capabilities, "capabilities");
      if (capabilities.length > 0) {
        config.capabilities = capabilities;
      }
    } catch (error) {
      fail((error as Error).message);
    }
  }
  if (top["add-dirs"] !== undefined) {
    config.addDirs = list(top["add-dirs"], "add-dirs", fail).map((value, index) =>
      place(value, `add-dirs[${index}]`),
    );
  }
  if (top.claude !== undefined) {
    config.claude = place(top.claude, "claude");
  }
  if (top.harness !== undefined) {
    const harness = mapping(top.harness, "harness", fail);
    known(harness, ["name", "plugins", "settings", "tools", "args"], "harness.", fail);
    if (harness.name !== undefined) {
      const name = text_(harness.name, "harness.name", fail);
      if (!(HARNESSES as readonly string[]).includes(name)) {
        fail(`harness.name takes ${HARNESSES.join(", ")}, not "${name}"`);
      }
      config.harness = name as HarnessName;
    }
    if (harness.plugins !== undefined) {
      config.plugins = list(harness.plugins, "harness.plugins", fail).map((value, index) =>
        place(value, `harness.plugins[${index}]`),
      );
    }
    if (harness.settings !== undefined) {
      // A path, or the settings inline: their contents are claude's business.
      config.settings =
        typeof harness.settings === "string"
          ? place(harness.settings, "harness.settings")
          : typeof harness.settings === "object" &&
              harness.settings !== null &&
              !Array.isArray(harness.settings)
            ? (harness.settings as Record<string, unknown>)
            : fail("harness.settings must be a path or a mapping of settings");
    }
    if (harness.args !== undefined) {
      config.args = list(harness.args, "harness.args", fail).map((value, index) =>
        typeof value === "number" || typeof value === "boolean"
          ? String(value)
          : text_(value, `harness.args[${index}]`, fail),
      );
      const owned = config.harness === "codex" ? undefined : ownedFlag(config.args);
      if (owned !== undefined) {
        fail(`harness.args: ${owned.flag} can't go to claude here: ${owned.reason}`);
      }
    }
    if (harness.tools !== undefined) {
      const tools = mapping(harness.tools, "harness.tools", fail);
      known(tools, ["allow", "deny"], "harness.tools.", fail);
      if (tools.allow !== undefined) {
        config.allowTools = list(tools.allow, "harness.tools.allow", fail).map((value, index) =>
          text_(value, `harness.tools.allow[${index}]`, fail),
        );
      }
      if (tools.deny !== undefined) {
        config.denyTools = list(tools.deny, "harness.tools.deny", fail).map((value, index) =>
          text_(value, `harness.tools.deny[${index}]`, fail),
        );
      }
    }
  }
  if (top.model !== undefined) {
    const model = mapping(top.model, "model", fail);
    known(model, ["name", "effort", "provider", "tiers"], "model.", fail);
    if (model.name !== undefined) {
      config.model = text_(model.name, "model.name", fail);
    }
    if (model.effort !== undefined) {
      const effort = text_(model.effort, "model.effort", fail);
      if (!(EFFORT_LEVELS as readonly string[]).includes(effort)) {
        fail(`model.effort takes ${EFFORT_LEVELS.join(", ")}, not "${effort}"`);
      }
      config.effort = effort as Effort;
    }
    if (model.provider !== undefined) {
      const provider = text_(model.provider, "model.provider", fail);
      if (!(MODEL_PROVIDERS as readonly string[]).includes(provider)) {
        fail(`model.provider takes ${MODEL_PROVIDERS.join(", ")}, not "${provider}"`);
      }
      config.provider = provider as ModelProvider;
    }
    if (model.tiers !== undefined) {
      const tiers = mapping(model.tiers, "model.tiers", fail);
      known(tiers, ["opus", "sonnet", "haiku"], "model.tiers.", fail);
      const parsed: ModelTiers = {};
      for (const tier of ["opus", "sonnet", "haiku"] as const) {
        if (tiers[tier] !== undefined) {
          parsed[tier] = text_(tiers[tier], `model.tiers.${tier}`, fail);
        }
      }
      if (config.provider !== "codex") {
        fail("model.tiers is for model.provider: codex");
      }
      config.tiers = parsed;
    }
  }
  if (top.spawn !== undefined) {
    const spawn = top.spawn === null ? {} : mapping(top.spawn, "spawn", fail);
    known(spawn, ["root", "default", "models"], "spawn.", fail);
    if (spawn.root !== undefined) {
      config.spawnRoot = place(spawn.root, "spawn.root");
    }
    if (spawn.default !== undefined) {
      const lifetime = text_(spawn.default, "spawn.default", fail);
      if (!(SPAWN_LIFETIMES as readonly string[]).includes(lifetime)) {
        fail(`spawn.default takes ${SPAWN_LIFETIMES.join(", ")}, not "${lifetime}"`);
      }
      config.spawnDefault = lifetime as SpawnLifetime;
    }
    if (spawn.models !== undefined && spawn.models !== null) {
      const providers = mapping(spawn.models, "spawn.models", fail);
      known(providers, MODEL_PROVIDERS, "spawn.models.", fail);
      for (const [provider, value] of Object.entries(providers)) {
        const where = `spawn.models.${provider}`;
        const filter = value === null ? {} : mapping(value, where, fail);
        known(filter, ["allow", "deny"], `${where}.`, fail);
        const patterns = (key: "allow" | "deny"): string[] | undefined => {
          if (filter[key] === undefined) {
            return undefined;
          }
          return list(filter[key], `${where}.${key}`, fail).map((item, index) => {
            const pattern = text_(item, `${where}.${key}[${index}]`, fail);
            if (!MODEL_PATTERN.test(pattern)) {
              fail(
                `${where}.${key}: "${pattern}" is not a model pattern (a model name's letters, digits, ., -, _, :, [ and ], with * and ?)`,
              );
            }
            return pattern;
          });
        };
        const allow = patterns("allow");
        const deny = patterns("deny");
        config.spawnModels.set(provider, {
          ...(allow !== undefined && { allow }),
          ...(deny !== undefined && { deny }),
        });
      }
    }
  }
  if (top.extensions !== undefined && top.extensions !== null) {
    // Each section is its extension's to check; only the names are checked here.
    for (const [name, value] of Object.entries(mapping(top.extensions, "extensions", fail))) {
      if (!SPAWN_EXTENSION.test(name)) {
        fail(`extensions: "${name}" is not an extension's name (a-z, 0-9 and -)`);
      }
      config.extensions.set(name, { value, where: `${file}: extensions.${name}`, baseDir: base });
    }
  }
  if (top["extension-paths"] !== undefined && top["extension-paths"] !== null) {
    // Folders holding an extension's built runner part, relative to this file's folder.
    const paths = mapping(top["extension-paths"], "extension-paths", fail);
    for (const [name, value] of Object.entries(paths)) {
      if (!SPAWN_EXTENSION.test(name)) {
        fail(`extension-paths: "${name}" is not an extension's name (a-z, 0-9 and -)`);
      }
      config.extensionPaths.set(name, place(value, `extension-paths.${name}`));
    }
  }
  if (top.custody !== undefined) {
    const custody = top.custody === null ? {} : mapping(top.custody, "custody", fail);
    known(custody, ["plans", "sessions", "on-limit"], "custody.", fail);
    const plans = (value: unknown, where: string): string[] => {
      const names: string[] = [];
      for (const [index, item] of (value === null ? [] : list(value, where, fail)).entries()) {
        const plan = text_(item, `${where}[${index}]`, fail);
        if (!PLAN_NAME.test(plan)) {
          fail(`${where}: "${plan}" is not a plan name (letters, digits, _ and -)`);
        }
        if (!names.includes(plan)) {
          names.push(plan);
        }
      }
      return names;
    };
    const choice: CustodyChoice = {
      plans: custody.plans === undefined ? [] : plans(custody.plans, "custody.plans"),
      sessions: new Map(),
    };
    if (custody.sessions !== undefined && custody.sessions !== null) {
      for (const [session, value] of Object.entries(
        mapping(custody.sessions, "custody.sessions", fail),
      )) {
        choice.sessions.set(session, plans(value, `custody.sessions.${session}`));
      }
    }
    const onLimit = custody["on-limit"];
    if (onLimit !== undefined && onLimit !== null) {
      if (typeof onLimit !== "string" || !(ON_LIMIT as readonly string[]).includes(onLimit)) {
        fail(`custody.on-limit takes ${ON_LIMIT.join(", ")}, not ${JSON.stringify(onLimit)}`);
      }
      choice.onLimit = onLimit as OnLimit;
    }
    config.custody = choice;
  }
  if (top.commands !== undefined) {
    const commands = top.commands === null ? {} : mapping(top.commands, "commands", fail);
    known(commands, ["menu", "sessions"], "commands.", fail);
    const names = (value: unknown, where: string): string[] => {
      const listed: string[] = [];
      for (const [index, item] of (value === null ? [] : list(value, where, fail)).entries()) {
        const name = text_(item, `${where}[${index}]`, fail);
        if (name.startsWith("/")) {
          fail(`${where}: "${name}": name it without the /, as Claude Code does`);
        }
        if (/\s/.test(name)) {
          fail(`${where}: "${name}" is not a command name`);
        }
        if (menuName(name) === undefined) {
          fail(`${where}: "${name}" is too long for Telegram's menu (h_ and 30 characters)`);
        }
        if (!listed.includes(name)) {
          listed.push(name);
        }
      }
      return listed;
    };
    const choice: MenuChoice = {
      menu: commands.menu === undefined ? [] : names(commands.menu, "commands.menu"),
      sessions: new Map(),
    };
    if (commands.sessions !== undefined && commands.sessions !== null) {
      for (const [session, value] of Object.entries(
        mapping(commands.sessions, "commands.sessions", fail),
      )) {
        choice.sessions.set(session, names(value, `commands.sessions.${session}`));
      }
    }
    config.menu = choice;
  }
  if (top.teleclaude !== undefined) {
    const teleclaude = mapping(top.teleclaude, "teleclaude", fail);
    known(teleclaude, ["bots"], "teleclaude.", fail);
    if (teleclaude.bots !== undefined) {
      const bots = mapping(teleclaude.bots, "teleclaude.bots", fail);
      for (const [bot, value] of Object.entries(bots)) {
        const where = `teleclaude.bots.${bot}`;
        if (!BOT_NAME.test(bot)) {
          fail(`${where}: "${bot}" is not a bot name (letters, digits, _ and -)`);
        }
        const entry = value === null ? {} : mapping(value, where, fail);
        known(entry, ["roles"], `${where}.`, fail);
        const roles: string[] = [];
        if (entry.roles !== undefined) {
          for (const [index, item] of list(entry.roles, `${where}.roles`, fail).entries()) {
            const role = text_(item, `${where}.roles[${index}]`, fail);
            if (!ROLE_NAME.test(role) || role === GENERIC_ROLE) {
              fail(
                `${where}.roles: "${role}" is not a role (lowercase letters, digits and dashes; generic is no role)`,
              );
            }
            if (!roles.includes(role)) {
              roles.push(role);
            }
          }
        }
        config.bots.set(bot, { roles });
      }
    }
  }
  if (config.harness === "codex") {
    // What only claude takes: refused rather than left out unseen.
    const claudeOnly = [
      ["add-dirs", config.addDirs.length > 0],
      ["claude", config.claude !== undefined],
      ["harness.plugins", config.plugins.length > 0],
      ["harness.settings", config.settings !== undefined],
      ["harness.tools", config.allowTools.length > 0 || config.denyTools.length > 0],
      ["model", config.model !== undefined || config.effort !== undefined],
      ["model.provider", config.provider !== undefined],
      ["commands", config.menu !== undefined],
    ] as const;
    for (const [key, given] of claudeOnly) {
      if (given) {
        fail(`${key} is for harness.name: claude; a Codex session doesn't take it yet`);
      }
    }
  }
  return config;
}

/**
 * Finds and parses the runner config: the file `--config` names (it must exist), else
 * `.teleclaude.yaml` in the launch folder when there is one, else none. `read` gives a
 * file's text, or undefined when there is no such file.
 */
export function findRunnerConfig(
  given: string | undefined,
  launchDir: string,
  home: string,
  read: (file: string) => string | undefined,
): RunnerConfig | undefined {
  if (given !== undefined) {
    const file = resolvePlace(given, launchDir, home);
    const text = read(file);
    if (text === undefined) {
      throw new RunnerConfigError(`--config: there is no ${file}`);
    }
    return parseRunnerConfig(text, file, home);
  }
  const file = path.join(launchDir, DEFAULT_RUNNER_CONFIG);
  const text = read(file);
  return text === undefined ? undefined : parseRunnerConfig(text, file, home);
}

/** What `teleclaude run` uses: its options, and the config where they say nothing. */
export interface EffectiveRun {
  /** The session's working folder. */
  cwd: string;
  /** The session's name: `--name`, else the config's `name`; undefined: the folder's. */
  name?: string;
  /** Whether the runner runs a session of its own (`session`, default true). */
  session: boolean;
  /** The claude executable asked for, if any (else the one on PATH). */
  claude?: string;
  /**
   * The runner's own bot, whose owner's private chat is the session's terminal: `--bot`,
   * else the first in `teleclaude.bots`; undefined: the project's bot.
   */
  bot?: string;
  /** The session's roles on the runner's own bot. */
  roles: string[];
  /** The other bots the session attaches to, with its roles on each. */
  others: { bot: string; roles: string[] }[];
  /**
   * claude arguments from the config, ahead of the ones after `--`: the keys' (a list key's
   * add up with the same flag after `--`, a single value's gives way to it), then
   * `harness.args` without the flags given after `--`.
   */
  configArgs: string[];
  /**
   * Spawning (docs/design/spawning.md): the folder new spawned sessions get their folders
   * under (`spawn.root`, else `spawns` next to the session's folder), and a spawn's
   * lifetime when the request names none (`spawn.default`, else persistent).
   */
  spawn: { root: string; lifetime: SpawnLifetime; models: ReadonlyMap<string, ModelFilter> };
  /** Who answers: `--codex`, else `model.provider`, else Anthropic. */
  provider: ModelProvider;
  /** `harness.name`, else Claude Code. */
  harness: HarnessName;
  /** `model.name`, for the Codex models' defaults (claude gets it as --model too). */
  model?: string;
  /** `model.tiers`, with Codex. */
  tiers?: ModelTiers;
  /** `capabilities`: reported with the session's facts (TELECLAUDE_CAPABILITIES). */
  capabilities?: string[];
  /** `custody`: the plans the sessions run on; undefined: no custody. */
  custody?: CustodyChoice;
  /** `commands`: the `h_` entries the owner's menu offers; undefined: none. */
  menu?: MenuChoice;
  /** `extensions`: the extensions' sections, for their runner parts. */
  extensions: ReadonlyMap<string, RunnerExtensionSection>;
  /** `extension-paths`: runner parts loaded from the owner's folders instead of the bundled ones. */
  extensionPaths: ReadonlyMap<string, string>;
}

/**
 * Merges `teleclaude run`'s options with the runner config: the command line wins for
 * every key. The session attaches to every bot in `teleclaude.bots`, and to `--bot`'s;
 * `--bot` picks the runner's own bot (else the first listed), and `--role` replaces the
 * config's roles on that bot only.
 */
export function effectiveRun(
  run: RunArgs,
  config: RunnerConfig | undefined,
  launchDir: string,
): EffectiveRun {
  const cwd = config?.dir ?? launchDir;
  const listed = config === undefined ? [] : [...config.bots.entries()];
  const bot = run.bot ?? listed[0]?.[0];
  const configured = bot === undefined ? undefined : config?.bots.get(bot);
  const roles = run.roles.length > 0 ? run.roles : (configured?.roles ?? []);
  const others = listed
    .filter(([name]) => name !== bot)
    .map(([name, entry]) => ({ bot: name, roles: entry.roles }));
  const claude = run.claude ?? config?.claude;
  const provider: ModelProvider = run.codex ? "codex" : (config?.provider ?? "anthropic");
  const given = flagNames(run.extraArgs);
  const configArgs: string[] = [];
  if (config !== undefined) {
    for (const dir of config.addDirs) {
      configArgs.push("--add-dir", dir);
    }
    for (const dir of config.plugins) {
      configArgs.push("--plugin-dir", dir);
    }
    if (config.settings !== undefined && !given.has("--settings")) {
      configArgs.push(
        "--settings",
        typeof config.settings === "string" ? config.settings : JSON.stringify(config.settings),
      );
    }
    // The runner always allows teleclaude's own tools (claudeArgs); naming them again is noise.
    const allowTools = config.allowTools.filter((tool) => tool !== TELECLAUDE_TOOLS);
    if (allowTools.length > 0) {
      configArgs.push("--allowedTools", ...allowTools);
    }
    if (config.denyTools.length > 0) {
      configArgs.push("--disallowedTools", ...config.denyTools);
    }
    if (config.model !== undefined && !given.has("--model")) {
      configArgs.push("--model", config.model);
    }
    if (config.effort !== undefined && !given.has("--effort")) {
      configArgs.push("--effort", config.effort);
    }
    configArgs.push(...withoutFlags(config.args, given));
  }
  const name = run.name ?? config?.name;
  return {
    cwd,
    ...(name !== undefined && { name }),
    session: config?.session ?? true,
    ...(claude !== undefined && { claude }),
    ...(bot !== undefined && { bot }),
    roles,
    others,
    configArgs,
    spawn: {
      root: config?.spawnRoot ?? path.join(path.dirname(cwd), "spawns"),
      lifetime: config?.spawnDefault ?? "persistent",
      models: config?.spawnModels ?? new Map(),
    },
    provider,
    harness: config?.harness ?? "claude",
    ...(config?.model !== undefined && { model: config.model }),
    ...(config?.tiers !== undefined && { tiers: config.tiers }),
    ...(config?.capabilities !== undefined && { capabilities: config.capabilities }),
    ...(config?.custody !== undefined && { custody: config.custody }),
    ...(config?.menu !== undefined && { menu: config.menu }),
    extensions: config?.extensions ?? new Map(),
    extensionPaths: config?.extensionPaths ?? new Map(),
  };
}

function resolvePlace(value: string, base: string, home: string): string {
  if (value === "~" || value.startsWith("~/")) {
    return path.join(home, value.slice(1));
  }
  return path.resolve(base, value);
}

function mapping(
  value: unknown,
  where: string,
  fail: (message: string) => never,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail(`${where} must be a mapping`);
  }
  return value as Record<string, unknown>;
}

function list(value: unknown, where: string, fail: (message: string) => never): unknown[] {
  if (!Array.isArray(value)) {
    return fail(`${where} must be a list`);
  }
  return value;
}

function text_(value: unknown, where: string, fail: (message: string) => never): string {
  if (typeof value !== "string" || value === "") {
    return fail(`${where} must be a non-empty string`);
  }
  return value;
}

function known(
  value: Record<string, unknown>,
  keys: readonly string[],
  prefix: string,
  fail: (message: string) => never,
): void {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      fail(`unknown key ${prefix}${key} (known: ${keys.map((k) => prefix + k).join(", ")})`);
    }
  }
}
