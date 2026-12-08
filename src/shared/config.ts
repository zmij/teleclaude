import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { inspect } from "node:util";
import { parse } from "yaml";

/**
 * User-level configuration: `~/.config/teleclaude/config.yaml`.
 *
 * ```yaml
 * telegram:
 *   my_bot:                 # bot name: letters, digits, _ and -
 *     api-key: "123:ABC…"   # token from BotFather
 *     owner-id: 123456789   # numeric Telegram user ID of the owner
 *     group-users: [234567] # optional; others who may address the session from groups
 * default-bot: my_bot       # optional; needed only with several bots
 * projects:                 # optional; which bot a project (and its worktrees) uses
 *   ~/src/some-project: my_bot
 * ```
 *
 * The file holds bot tokens, so it must be readable by its owner only.
 */

/** Allowed bot names; a name is also used in socket and lock file names. */
export const BOT_NAME = /^[A-Za-z0-9_-]{1,64}$/;

const TOKEN = /^\d+:[A-Za-z0-9_-]{20,}$/;

export class ConfigError extends Error {
  override name = "ConfigError";
}

/** Holds a secret value so it is never printed, logged or serialised by accident. */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  /** The secret itself. Pass it straight to the API that needs it. */
  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return "[redacted]";
  }

  toJSON(): string {
    return "[redacted]";
  }

  [inspect.custom](): string {
    return "Secret([redacted])";
  }
}

export interface BotConfig {
  name: string;
  token: Secret;
  ownerId: number;
  /** Users besides the owner who may address the session from groups. */
  groupUsers: readonly number[];
}

export interface Config {
  bots: ReadonlyMap<string, BotConfig>;
  defaultBot?: string;
  /** Absolute project directory → bot name. */
  projects: ReadonlyMap<string, string>;
}

/** `$TELECLAUDE_CONFIG`, else `$XDG_CONFIG_HOME/teleclaude/config.yaml`, else `~/.config/…`. */
export function defaultConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TELECLAUDE_CONFIG) {
    return env.TELECLAUDE_CONFIG;
  }
  const base = env.XDG_CONFIG_HOME || path.join(homedir(), ".config");
  return path.join(base, "teleclaude", "config.yaml");
}

/** Reads and validates the config file, refusing one that others can read. */
export async function loadConfig(file = defaultConfigPath()): Promise<Config> {
  let text: string;
  try {
    const info = await stat(file);
    if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
      throw new ConfigError(
        `${file} is accessible by other users; restrict it with: chmod 600 ${file}`,
      );
    }
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof ConfigError) {
      throw error;
    }
    throw new ConfigError(`cannot read ${file}: ${(error as Error).message}`);
  }
  return parseConfig(text, file);
}

/** Parses and validates config text. Error messages never include secret values. */
export function parseConfig(text: string, source = "config"): Config {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new ConfigError(`${source}: invalid YAML: ${(error as Error).message}`);
  }
  const root = expectMap(raw, source);
  rejectUnknownKeys(root, ["telegram", "default-bot", "projects"], source);

  const telegram = expectMap(root.telegram, `${source}: telegram`);
  const bots = new Map<string, BotConfig>();
  for (const [name, value] of Object.entries(telegram)) {
    const where = `${source}: telegram.${name}`;
    if (!BOT_NAME.test(name)) {
      throw new ConfigError(`${where}: bot names may contain only letters, digits, _ and -`);
    }
    const bot = expectMap(value, where);
    rejectUnknownKeys(bot, ["api-key", "owner-id", "group-users"], where);
    const token = bot["api-key"];
    if (typeof token !== "string" || !TOKEN.test(token.trim())) {
      throw new ConfigError(`${where}: api-key must be a bot token as issued by BotFather`);
    }
    const ownerId = bot["owner-id"];
    if (!isUserId(ownerId)) {
      throw new ConfigError(`${where}: owner-id must be your numeric Telegram user ID`);
    }
    const groupUsers = bot["group-users"] ?? [];
    if (!Array.isArray(groupUsers) || !groupUsers.every(isUserId)) {
      throw new ConfigError(`${where}: group-users must be a list of numeric Telegram user IDs`);
    }
    bots.set(name, { name, token: new Secret(token.trim()), ownerId, groupUsers });
  }
  if (bots.size === 0) {
    throw new ConfigError(`${source}: telegram must configure at least one bot`);
  }

  const defaultBot = root["default-bot"];
  if (defaultBot !== undefined) {
    expectBot(defaultBot, bots, `${source}: default-bot`);
  }

  const projects = new Map<string, string>();
  if (root.projects !== undefined) {
    for (const [dir, bot] of Object.entries(expectMap(root.projects, `${source}: projects`))) {
      const where = `${source}: projects.${dir}`;
      expectBot(bot, bots, where);
      projects.set(normaliseDir(dir, where), bot);
    }
  }

  return {
    bots,
    ...(typeof defaultBot === "string" && { defaultBot }),
    projects,
  };
}

/**
 * Picks the bot for a project: `TELECLAUDE_BOT`, else the most specific
 * `projects` entry containing the project directory, else `default-bot`, else
 * the only configured bot.
 */
export function resolveBot(
  config: Config,
  options: { projectDir?: string | undefined; env?: NodeJS.ProcessEnv } = {},
): BotConfig {
  const { projectDir, env = process.env } = options;
  const choose = (name: string, why: string): BotConfig => {
    const bot = config.bots.get(name);
    if (bot === undefined) {
      throw new ConfigError(`${why} names unknown bot "${name}"; configured: ${botList(config)}`);
    }
    return bot;
  };

  if (env.TELECLAUDE_BOT) {
    return choose(env.TELECLAUDE_BOT, "TELECLAUDE_BOT");
  }
  if (projectDir !== undefined) {
    const dir = path.resolve(projectDir);
    let best: string | undefined;
    for (const candidate of config.projects.keys()) {
      const contains = dir === candidate || dir.startsWith(candidate + path.sep);
      if (contains && (best === undefined || candidate.length > best.length)) {
        best = candidate;
      }
    }
    if (best !== undefined) {
      return choose(config.projects.get(best) as string, `projects.${best}`);
    }
  }
  if (config.defaultBot !== undefined) {
    return choose(config.defaultBot, "default-bot");
  }
  if (config.bots.size === 1) {
    return config.bots.values().next().value as BotConfig;
  }
  throw new ConfigError(
    `several bots are configured (${botList(config)}); set default-bot, ` +
      "map this project under projects, or set TELECLAUDE_BOT",
  );
}

function isUserId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function expectMap(value: unknown, where: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknownKeys(map: Record<string, unknown>, known: string[], where: string): void {
  for (const key of Object.keys(map)) {
    if (!known.includes(key)) {
      throw new ConfigError(`${where}: unknown key "${key}" (expected: ${known.join(", ")})`);
    }
  }
}

function expectBot(
  value: unknown,
  bots: ReadonlyMap<string, BotConfig>,
  where: string,
): asserts value is string {
  if (typeof value !== "string" || !bots.has(value)) {
    throw new ConfigError(`${where} must name a bot configured under telegram`);
  }
}

function normaliseDir(dir: string, where: string): string {
  const expanded = dir === "~" || dir.startsWith("~/") ? path.join(homedir(), dir.slice(1)) : dir;
  if (!path.isAbsolute(expanded)) {
    throw new ConfigError(`${where}: project directories must be absolute or start with ~/`);
  }
  return path.resolve(expanded);
}

function botList(config: Config): string {
  return [...config.bots.keys()].join(", ");
}
