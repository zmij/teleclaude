import { fileURLToPath } from "node:url";
import { SidecarConnection } from "./client.js";
import { type BotConfig, loadConfig, resolveBot } from "./config.js";
import { connectOrStart } from "./launcher.js";
import { type BotPaths, botPaths, ensureRuntimeDir } from "./paths.js";

/**
 * How the plugin side (bridge and ctl) finds its bot's sidecar: resolve the bot
 * for the project, then connect to its socket, starting the sidecar if needed.
 */

export interface SidecarTarget {
  bot: BotConfig;
  paths: BotPaths;
}

export async function resolveTarget(projectDir: string | undefined): Promise<SidecarTarget> {
  const config = await loadConfig();
  const bot = resolveBot(config, { projectDir });
  await ensureRuntimeDir();
  return { bot, paths: botPaths(bot.name) };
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
