import { SwitchboardConnection } from "../shared/client.js";
import type { BotConfig } from "../shared/config.js";
import { botPaths } from "../shared/paths.js";

/**
 * `alerts.via`: another bot of the same OS user that tells the owner what
 * this bot can't (Telegram's flood control mutes it). Its switchboard is asked
 * over its own socket (`bot-alert`), as any local client asks it; this
 * switchboard never touches that bot's token, and never starts its switchboard.
 */

export interface BotAlert {
  bot: string;
  until: number;
  detail: string;
}

/** The part of a switchboard connection this uses (a fake in tests). */
export interface AlertConnection {
  request(body: {
    type: "bot-alert";
    sessionId: string;
    bot: string;
    until: number;
    detail: string;
  }): Promise<unknown>;
  close(): void;
}

/**
 * How the owner is told through `via`, or why not: it must name another bot
 * of this config, served on this machine by this OS user (a shared or remote
 * bot's switchboard takes no other bot's alerts).
 */
export function alertVia(
  self: BotConfig,
  bots: ReadonlyMap<string, BotConfig>,
  connect: (socket: string) => Promise<AlertConnection> = (socket) =>
    SwitchboardConnection.connect(socket),
): { send: (alert: BotAlert) => Promise<void> } | { problem: string } | undefined {
  const name = self.alerts.via;
  if (name === undefined) {
    return undefined;
  }
  const via = bots.get(name);
  if (via === undefined || via.name === self.name) {
    return { problem: `alerts.via names "${name}", which is not another configured bot` };
  }
  if (via.remote !== undefined) {
    return {
      problem: `alerts.via names "${name}", another user's or host's bot: it takes no alerts of this one`,
    };
  }
  const socket = botPaths(via.fileKey).socket;
  return {
    send: async (alert) => {
      const connection = await connect(socket);
      try {
        await connection.request({ type: "bot-alert", sessionId: "switchboard", ...alert });
      } finally {
        connection.close();
      }
    },
  };
}
