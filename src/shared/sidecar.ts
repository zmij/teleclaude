import { fileURLToPath } from "node:url";
import { SidecarConnection } from "./client.js";
import { type BotConfig, type Config, ConfigError, loadConfig, resolveBot } from "./config.js";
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
