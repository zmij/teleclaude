/**
 * The telemetry section a process that isn't a bot's switchboard writes its traces by, from the
 * OS user's bot config (docs/observability.md#traces): the custodian, and a sandbox runner, which
 * have no bot of their own or none they are sure of.
 */
import { existsSync } from "node:fs";
import { type Config, defaultConfigPath, loadConfig, type TelemetryConfig } from "../config.js";
import { tracingSection } from "./files.js";

/**
 * The section whose traces it writes: with `bot`, that bot's (which has the top-level one merged
 * in), else the top-level `telemetry:`; without, the top-level one or the first bot's that writes
 * traces. None when there is no config (a user whose sessions reach another user's switchboard,
 * a container with no config of its own) or it can't be read (`warn`ed).
 */
export async function configuredTracing(
  bot: string | undefined,
  warn: (line: string) => void,
  file: string = defaultConfigPath(),
): Promise<TelemetryConfig | undefined> {
  let config: Config;
  try {
    if (!existsSync(file)) {
      return undefined;
    }
    config = await loadConfig(file);
  } catch (error) {
    warn(`no traces: the config can't be read (${(error as Error).message})`);
    return undefined;
  }
  if (bot !== undefined) {
    const own = config.bots.get(bot);
    if (own !== undefined) {
      return tracingSection([own.telemetry]);
    }
    return tracingSection([config.telemetry]);
  }
  return tracingSection([
    config.telemetry,
    ...[...config.bots.values()].map((each) => each.telemetry),
  ]);
}
