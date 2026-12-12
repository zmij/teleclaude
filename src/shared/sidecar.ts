import { fileURLToPath } from "node:url";
import { SidecarConnection } from "./client.js";
import {
  type BotConfig,
  type Config,
  ConfigError,
  DEFAULT_DELEGATE_MODEL,
  type DelegateMode,
  loadConfig,
  resolveBot,
} from "./config.js";
import { connectOrStart } from "./launcher.js";
import { type BotPaths, botPaths, ensureRuntimeDir } from "./paths.js";
import { parseProjectFile } from "./project.js";
import { canUseScope, sidecarScopeUnit } from "./scope.js";
import { sidecarEnv } from "./sidecar-env.js";
import { DEFAULT_WIDGETS_CONFIG, type WidgetsConfig } from "./widgets.js";

/**
 * How the plugin side (bridge and ctl) finds a bot's sidecar: the bot named
 * explicitly, or the project's default bot; then connect to its socket,
 * starting the sidecar if needed. A session may use several bots.
 */

export interface SidecarTarget {
  bot: BotConfig;
  paths: BotPaths;
  /** Unknown keys the config files had, ignored (paths only). */
  configWarnings: readonly string[];
}

export async function resolveTarget(
  projectDir: string | undefined,
  botName?: string | undefined,
): Promise<SidecarTarget> {
  const config = await loadConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  await ensureRuntimeDir();
  return { bot, paths: botPaths(bot.fileKey), configWarnings: config.warnings ?? [] };
}

/** The configured bot names and the project's default, without anything secret. */
export async function listBots(projectDir: string | undefined): Promise<{
  bots: string[];
  default: string | null;
  /** Bots on Telegram's test server (canonical names). */
  test: string[];
  /** Bots with no owner-id yet, which only tell people their id. */
  setup: string[];
}> {
  const config = await loadConfig();
  let defaultBot: string | null = null;
  try {
    defaultBot = resolveBot(config, { projectDir }).name;
  } catch (error) {
    if (!(error instanceof ConfigError)) {
      throw error;
    }
  }
  const all = [...config.bots.values()];
  return {
    bots: all.map((bot) => bot.name),
    default: defaultBot,
    test: all.filter((bot) => bot.environment === "test").map((bot) => bot.name),
    setup: all.filter((bot) => bot.setupMode).map((bot) => bot.name),
  };
}

/** One helper's settings for the plugin: its model, and its instructions when any. */
export interface HelperSettings {
  model: string;
  /**
   * The instructions: the bot's configured ones for this helper, then the
   * project file's (as the plugin read it), each when present.
   */
  instructions?: string;
}

/** A bot's delegation defaults for the plugin: mode, and each helper's model and instructions; nothing secret. */
export interface DelegateSettings {
  bot: string;
  mode: DelegateMode;
  /** Whether the config sets delegation defaults for this bot. */
  configured: boolean;
  triage: HelperSettings;
  delegate: HelperSettings;
  /** Where the instructions came from, for display. */
  instructionSources: string[];
}

/** Instruction files larger than this are refused (they go into prompts). */
const MAX_INSTRUCTIONS_BYTES = 64 * 1024;

/** The bot's defaults for handling widget requests (who answers them). */
export async function widgetSettings(
  projectDir: string | undefined,
  botName?: string | undefined,
): Promise<{ bot: string; widgets: WidgetsConfig }> {
  const config = await loadConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  return { bot: bot.name, widgets: bot.widgets ?? DEFAULT_WIDGETS_CONFIG };
}

export async function delegateSettings(
  projectDir: string | undefined,
  botName?: string | undefined,
  projectFile?: { text: string; where: string },
): Promise<DelegateSettings> {
  const config = await loadConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  const delegation = bot.delegate;
  const sources: string[] = [];
  let project: string | undefined;
  if (projectFile !== undefined) {
    const { instructions } = parseProjectFile(projectFile.text, projectFile.where, projectDir);
    if (instructions !== undefined && instructions.trim() !== "") {
      project = instructions.trim();
    }
  }
  const helper = (name: "triage" | "delegate"): HelperSettings => {
    const own = delegation?.[name];
    const configured = own?.instructions !== undefined ? cleanInstructions(own.instructions) : "";
    if (configured !== "") {
      sources.push(`the bot's config (delegation.${name})`);
    }
    const instructions = [configured, project ?? ""].filter(Boolean).join("\n\n");
    if (Buffer.byteLength(instructions) > MAX_INSTRUCTIONS_BYTES) {
      throw new ConfigError(`the ${name} instructions are larger than 64 KiB`);
    }
    return {
      model: own?.model ?? DEFAULT_DELEGATE_MODEL,
      ...(instructions !== "" && { instructions }),
    };
  };
  const triage = helper("triage");
  const delegate = helper("delegate");
  if (project !== undefined && projectFile !== undefined) {
    sources.push(projectFile.where);
  }
  return {
    bot: bot.name,
    mode: delegation?.mode ?? "delegate",
    configured: delegation !== undefined,
    triage,
    delegate,
    instructionSources: sources,
  };
}

/** HTML comments are notes for people, not instructions for the model. */
function cleanInstructions(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "").trim();
}

function namedBot(config: Config, name: string): BotConfig {
  const bot = config.bots.get(name);
  if (bot === undefined) {
    throw new ConfigError(
      `no bot "${name}" is configured; configured: ${[...config.bots.keys()].join(", ")}`,
    );
  }
  return bot;
}

/** The bundled sidecar, next to the bundle that imports this module (`dist/`). */
export function sidecarScript(): string {
  return fileURLToPath(new URL("./sidecar.mjs", import.meta.url));
}

/**
 * Connects to the target's sidecar, starting it in the background if none
 * runs: in its own systemd scope where that works (unless the config turns it
 * off), with only the environment it needs.
 */
export function connectOrStartSidecar(target: SidecarTarget): Promise<SidecarConnection> {
  const useScope = target.bot.sidecarScope && canUseScope();
  return connectOrStart({
    connect: () => SidecarConnection.connect(target.paths.socket),
    command: [process.execPath, "--no-deprecation", sidecarScript(), "--bot", target.bot.name],
    logPath: target.paths.log,
    env: sidecarEnv(),
    ...(useScope && { scopeUnit: sidecarScopeUnit(target.bot.name) }),
  });
}
