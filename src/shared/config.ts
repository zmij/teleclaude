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
 *     owner-id: 123456789   # numeric Telegram user ID of the only accepted sender
 * default-bot: my_bot       # optional; needed only with several bots
 * retention: 1w             # optional; how long messages are kept (also per bot)
 *
 * A bot may also set defaults for delegating its messages (see `DelegateConfig`):
 *     delegate:
 *       model: haiku
 *       instructions: ~/.config/teleclaude/agents/my_bot.md
 *       mode: agent+triage
 * projects:                 # optional; which bot a project (and its worktrees) uses
 *   ~/src/some-project: my_bot
 * ```
 *
 * The file holds bot tokens, so it must be readable by its owner only.
 */

/** Allowed bot names; a name is also used in socket and lock file names. */
export const BOT_NAME = /^[A-Za-z0-9_-]{1,64}$/;

const TOKEN = /^\d+:[A-Za-z0-9_-]{20,}$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Message retention when the config sets none. */
export const DEFAULT_RETENTION_MS = 7 * DAY_MS;

const DURATION_UNITS: Record<string, number> = {
  h: 60 * 60 * 1000,
  d: DAY_MS,
  w: 7 * DAY_MS,
  m: 30 * DAY_MS, // months, approximated as 30 days
  y: 365 * DAY_MS,
};

/** Parses a duration such as `12h`, `1d`, `1w`, `2m` (months) or `1y` into milliseconds. */
export function parseDuration(value: unknown, where = "duration"): number {
  const match = typeof value === "string" ? /^\s*(\d+)\s*([hdwmy])\s*$/i.exec(value) : null;
  const amount = Number(match?.[1]);
  const unit = DURATION_UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (unit === undefined || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ConfigError(`${where} must be a duration such as 12h, 1d, 1w, 2m (months) or 1y`);
  }
  return amount * unit;
}

/** Formats milliseconds in the largest config unit that divides them exactly (e.g. `1w`). */
export function formatDuration(ms: number): string {
  for (const unit of ["y", "m", "w", "d", "h"]) {
    const size = DURATION_UNITS[unit] as number;
    if (ms >= size && ms % size === 0) {
      return `${ms / size}${unit}`;
    }
  }
  return `${Math.round(ms / 1000)}s`;
}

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
  /** How long received messages are kept, in milliseconds. */
  retentionMs: number;
  /** Defaults for delegating the bot's messages, if configured. */
  delegate?: DelegateConfig;
  /** Telegram commands for the bot's menu, by name (without the slash). */
  commands: ReadonlyMap<string, CommandConfig>;
}

/** A Telegram command of the bot (not a Claude Code command). */
export interface CommandConfig {
  /** Shown in Telegram's command menu. */
  description: string;
  /** If set, the sidecar answers with this text; otherwise the command goes to the session. */
  response?: string;
}

/** Telegram allows lowercase letters, digits and underscores, up to 32 characters. */
export const COMMAND_NAME = /^[a-z0-9_]{1,32}$/;

/** Names teleclaude's own commands use; the config cannot redefine them. */
export const RESERVED_COMMANDS: readonly string[] = ["status", "allow", "revoke", "users", "info"];

const DEFAULT_START_DESCRIPTION = "Start talking to the bot";

/** How a session may hand a bot's routine messages to cheaper helpers. */
export type DelegateMode = "off" | "triage" | "agent" | "agent+triage";

export const DELEGATE_MODES: readonly DelegateMode[] = ["off", "triage", "agent", "agent+triage"];

export interface DelegateConfig {
  /** Model for the delegate agent and the triage step (an alias such as `haiku`, or an id). */
  model: string;
  /** Mode used when delegation is switched on without naming one. */
  mode: DelegateMode;
  /** File with instructions on what may be handled without the main session. */
  instructionsFile?: string;
}

export const DEFAULT_DELEGATE_MODEL = "haiku";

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
  rejectUnknownKeys(root, ["telegram", "default-bot", "projects", "retention"], source);
  const defaultRetentionMs =
    root.retention === undefined
      ? DEFAULT_RETENTION_MS
      : parseDuration(root.retention, `${source}: retention`);

  const telegram = expectMap(root.telegram, `${source}: telegram`);
  const bots = new Map<string, BotConfig>();
  for (const [name, value] of Object.entries(telegram)) {
    const where = `${source}: telegram.${name}`;
    if (!BOT_NAME.test(name)) {
      throw new ConfigError(`${where}: bot names may contain only letters, digits, _ and -`);
    }
    const bot = expectMap(value, where);
    rejectUnknownKeys(bot, ["api-key", "owner-id", "retention", "delegate", "commands"], where);
    const token = bot["api-key"];
    if (typeof token !== "string" || !TOKEN.test(token.trim())) {
      throw new ConfigError(`${where}: api-key must be a bot token as issued by BotFather`);
    }
    const ownerId = bot["owner-id"];
    if (typeof ownerId !== "number" || !Number.isSafeInteger(ownerId) || ownerId <= 0) {
      throw new ConfigError(`${where}: owner-id must be your numeric Telegram user ID`);
    }
    const retentionMs =
      bot.retention === undefined
        ? defaultRetentionMs
        : parseDuration(bot.retention, `${where}: retention`);
    const delegate =
      bot.delegate === undefined ? undefined : parseDelegate(bot.delegate, `${where}.delegate`);
    const commands = parseCommands(bot.commands, `${where}.commands`);
    bots.set(name, {
      name,
      token: new Secret(token.trim()),
      ownerId,
      retentionMs,
      ...(delegate !== undefined && { delegate }),
      commands,
    });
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

function parseCommands(value: unknown, where: string): ReadonlyMap<string, CommandConfig> {
  const commands = parseCommandEntries(value, where);
  // /start is always in the menu; without a response it goes to the session.
  if (!commands.has("start")) {
    commands.set("start", { description: DEFAULT_START_DESCRIPTION });
  }
  return commands;
}

/**
 * Telegram commands as the config and project files declare them: a map of
 * name to `{description, response?}` (`null` allowed for `start`).
 */
export function parseCommandEntries(value: unknown, where: string): Map<string, CommandConfig> {
  const commands = new Map<string, CommandConfig>();
  const entries = value === undefined ? {} : expectMap(value, where);
  for (const [name, spec] of Object.entries(entries)) {
    const at = `${where}.${name}`;
    if (!COMMAND_NAME.test(name)) {
      throw new ConfigError(
        `${at}: command names may contain only lowercase letters, digits and _ (up to 32)`,
      );
    }
    if (RESERVED_COMMANDS.includes(name)) {
      throw new ConfigError(`${at}: /${name} is one of teleclaude's own commands`);
    }
    const map = spec === null ? {} : expectMap(spec, at);
    rejectUnknownKeys(map, ["description", "response"], at);
    const description =
      map.description ?? (name === "start" ? DEFAULT_START_DESCRIPTION : undefined);
    if (typeof description !== "string" || description.trim() === "" || description.length > 256) {
      throw new ConfigError(`${at}.description must be a text of up to 256 characters`);
    }
    if (
      map.response !== undefined &&
      (typeof map.response !== "string" || map.response.trim() === "")
    ) {
      throw new ConfigError(`${at}.response must be a non-empty text`);
    }
    commands.set(name, {
      description: description.trim(),
      ...(typeof map.response === "string" && { response: map.response }),
    });
  }
  return commands;
}

function parseDelegate(value: unknown, where: string): DelegateConfig {
  const map = expectMap(value, where);
  rejectUnknownKeys(map, ["model", "mode", "instructions"], where);
  const model = map.model ?? DEFAULT_DELEGATE_MODEL;
  if (typeof model !== "string" || model.trim() === "") {
    throw new ConfigError(`${where}.model must be a model name such as haiku`);
  }
  const mode = map.mode ?? "agent";
  if (typeof mode !== "string" || !DELEGATE_MODES.includes(mode as DelegateMode)) {
    throw new ConfigError(`${where}.mode must be one of ${DELEGATE_MODES.join(", ")}`);
  }
  let instructionsFile: string | undefined;
  if (map.instructions !== undefined) {
    if (typeof map.instructions !== "string" || map.instructions === "") {
      throw new ConfigError(`${where}.instructions must be the path of a file`);
    }
    instructionsFile = normaliseDir(map.instructions, `${where}.instructions`);
  }
  return {
    model: model.trim(),
    mode: mode as DelegateMode,
    ...(instructionsFile !== undefined && { instructionsFile }),
  };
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
    throw new ConfigError(`${where}: paths must be absolute or start with ~/`);
  }
  return path.resolve(expanded);
}

function botList(config: Config): string {
  return [...config.bots.keys()].join(", ");
}
