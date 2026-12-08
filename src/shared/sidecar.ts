import { readFile } from "node:fs/promises";
import path from "node:path";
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

/**
 * How the plugin side (bridge and ctl) finds a bot's sidecar: the bot named
 * explicitly, or the project's default bot; then connect to its socket,
 * starting the sidecar if needed. A session may use several bots.
 */

export interface SidecarTarget {
  bot: BotConfig;
  paths: BotPaths;
}

export async function resolveTarget(
  projectDir: string | undefined,
  botName?: string | undefined,
): Promise<SidecarTarget> {
  const config = await loadConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  await ensureRuntimeDir();
  return { bot, paths: botPaths(bot.name) };
}

/** The configured bot names and the project's default, without anything secret. */
export async function listBots(
  projectDir: string | undefined,
): Promise<{ bots: string[]; default: string | null }> {
  const config = await loadConfig();
  let defaultBot: string | null = null;
  try {
    defaultBot = resolveBot(config, { projectDir }).name;
  } catch (error) {
    if (!(error instanceof ConfigError)) {
      throw error;
    }
  }
  return { bots: [...config.bots.keys()], default: defaultBot };
}

/** A bot's delegation defaults for the plugin: model, mode and instruction text, nothing secret. */
export interface DelegateSettings {
  bot: string;
  model: string;
  mode: DelegateMode;
  /** Whether the config sets delegation defaults for this bot. */
  configured: boolean;
  /**
   * The instructions: the bot's configured instruction file, then the project's
   * `.claude/teleclaude.md`, each when present.
   */
  instructions?: string;
  /** Where the instructions came from, for display. */
  instructionSources: string[];
}

/** Project-level delegation instructions, relative to the project directory. */
export const PROJECT_INSTRUCTIONS = path.join(".claude", "teleclaude.md");

/** Instruction files larger than this are refused (they go into prompts). */
const MAX_INSTRUCTIONS_BYTES = 64 * 1024;

export async function delegateSettings(
  projectDir: string | undefined,
  botName?: string | undefined,
): Promise<DelegateSettings> {
  const config = await loadConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  const delegate = bot.delegate;
  const parts: string[] = [];
  const sources: string[] = [];
  if (delegate?.instructionsFile !== undefined) {
    // A configured file must be readable: a typo should not go unnoticed.
    parts.push(await readInstructions(delegate.instructionsFile, true));
    sources.push(delegate.instructionsFile);
  }
  if (projectDir !== undefined) {
    const projectFile = path.join(projectDir, PROJECT_INSTRUCTIONS);
    const text = await readInstructions(projectFile, false);
    if (text !== "") {
      parts.push(text);
      sources.push(projectFile);
    }
  }
  const instructions = parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
  return {
    bot: bot.name,
    model: delegate?.model ?? DEFAULT_DELEGATE_MODEL,
    mode: delegate?.mode ?? "agent",
    configured: delegate !== undefined,
    ...(instructions !== "" && { instructions }),
    instructionSources: sources,
  };
}

/** Reads an instruction file; a missing optional file reads as empty. */
async function readInstructions(file: string, required: boolean): Promise<string> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (!required && (error as NodeJS.ErrnoException).code === "ENOENT") {
      return "";
    }
    throw new ConfigError(
      `cannot read the delegate instructions ${file}: ${(error as Error).message}`,
    );
  }
  if (Buffer.byteLength(text) > MAX_INSTRUCTIONS_BYTES) {
    throw new ConfigError(`${file} is larger than 64 KiB`);
  }
  // HTML comments are notes for people, not instructions for the model.
  return text.replace(/<!--[\s\S]*?-->/g, "");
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

/** Connects to the target's sidecar, starting it in the background if none runs. */
export function connectOrStartSidecar(target: SidecarTarget): Promise<SidecarConnection> {
  return connectOrStart({
    connect: () => SidecarConnection.connect(target.paths.socket),
    command: [process.execPath, "--no-deprecation", sidecarScript(), "--bot", target.bot.name],
    logPath: target.paths.log,
  });
}
