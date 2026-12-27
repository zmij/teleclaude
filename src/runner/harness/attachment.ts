/**
 * The runner's own attachment of a session, for a harness with no plugin to attach it (Codex;
 * docs/design/harness-adapters.md): the runner registers the session with its bots' switchboards
 * and hands it their events (src/runner/delivery.ts), and gives it teleclaude's MCP server for its
 * tools, named to the session through its session file once the session has an id.
 */

import path from "node:path";
import type { CtlRunner } from "../../mcp/session.js";
import type { LatestChat } from "../../shared/latest-chat.js";
import {
  type DeliveryBot,
  SessionDelivery,
  sessionFilePath,
  writeSessionFile,
} from "../delivery.js";
import type { HarnessEvent, McpServerLaunch } from "./events.js";

/**
 * The variables of the runner's environment that teleclaude's MCP server finds the bots,
 * their switchboards and its config by. A harness may start its MCP servers with a bare
 * environment (Codex passes only a few variables of its own on): these go to it by name.
 */
export const MCP_SERVER_ENV = [
  "XDG_RUNTIME_DIR",
  "XDG_CONFIG_HOME",
  "XDG_STATE_HOME",
  "TELECLAUDE_BOT",
  "TELECLAUDE_CONFIG",
  "TELECLAUDE_HOME",
  "TELECLAUDE_SOCKET",
  "TELECLAUDE_SSH",
  "TELECLAUDE_SSH_COMMAND",
  "TELECLAUDE_LOG_LEVEL",
] as const;

/**
 * The environment of a session's MCP server: the runner's variables it needs (those set in
 * `env`), then the session's file and name.
 */
export function mcpServerEnv(
  env: Readonly<Record<string, string | undefined>>,
  sessionFile: string,
  name: string,
): Record<string, string> {
  const forwarded: Record<string, string> = {};
  for (const key of MCP_SERVER_ENV) {
    const value = env[key];
    if (value !== undefined && value !== "") {
      forwarded[key] = value;
    }
  }
  return { ...forwarded, TELECLAUDE_SESSION_FILE: sessionFile, TELECLAUDE_NAME: name };
}

/** What the attachment needs of the runner. */
export interface AttachmentOptions {
  /** The session's project and name. */
  cwd: string;
  name: string;
  /** The runner's bundle (`dist/teleclaude.mjs`): the MCP server is its `mcp`. */
  bundle: string;
  /** The bots the session is attached to. */
  bots: readonly DeliveryBot[];
  /** Runs ctl as the session. */
  ctl: (sessionId: string) => CtlRunner;
  /** Gives the session input (what the switchboards deliver). */
  deliver(text: string): void;
  /** Keeps the session's latest chat, for its tools' default. */
  keepLatest(sessionId: string, chat: LatestChat): Promise<void>;
  /** The runner's environment, with the session's own. */
  env: Readonly<Record<string, string | undefined>>;
  log(line: string): void;
  debug(line: string): void;
  /** Where the MCP server finds the session's id; by default keyed by its project and name. */
  sessionFile?: string;
  /** The Node executable that runs the MCP server. */
  node?: string;
}

/** A session attached by the runner. */
export interface RunnerAttachment {
  /** The MCP servers the harness starts for the session. */
  readonly mcpServers: Readonly<Record<string, McpServerLaunch>>;
  /** The session has its id: named to its MCP server, then attached to the bots. */
  started(sessionId: string): Promise<void>;
  /**
   * What the harness says, for the session's facts: its name and version (`codex 0.179.0`) and
   * the session's model, reported on attach and when the model changes.
   */
  observe(event: HarnessEvent): void;
  /** Its registrations close (the session ended). */
  stop(): void;
}

export function runnerAttachment(options: AttachmentOptions): RunnerAttachment {
  const sessionFile = options.sessionFile ?? sessionFilePath(options.cwd, options.name);
  // The harness as it named itself: ctl reports it with the session's facts on attach.
  let harness: string | undefined;
  const events = new SessionDelivery(
    {
      // ctl runs in the runner's environment, not the session's: these say what the session is
      // (the runner's, so headless, as TELECLAUDE_RUNNER marks claude's).
      ctl: (sessionId, args, bot) =>
        options.ctl(sessionId)(args, {
          bot,
          env: {
            TELECLAUDE_RUNNER: "1",
            ...(harness !== undefined && { TELECLAUDE_HARNESS: harness }),
          },
        }),
      deliver: (text) => options.deliver(text),
      keepLatest: (sessionId, chat) => options.keepLatest(sessionId, chat),
      log: options.log,
      debug: options.debug,
    },
    options.bots,
    options.name,
  );
  return {
    mcpServers: {
      teleclaude: {
        command: options.node ?? process.execPath,
        args: [path.resolve(options.bundle), "mcp"],
        env: mcpServerEnv(options.env, sessionFile, options.name),
        trusted: true,
      },
    },
    started: async (sessionId) => {
      // Named to its MCP server before it is attached, so its tools act as it at once.
      try {
        await writeSessionFile(sessionFile, sessionId);
      } catch (error) {
        options.log(`naming the session to its MCP server failed: ${(error as Error).message}`);
      }
      events.start(sessionId);
    },
    observe: (event) => {
      if (event.type === "session" && event.harness !== undefined) {
        harness = event.harness;
      }
      if ((event.type === "session" || event.type === "init") && event.model !== undefined) {
        events.setModel(event.model);
      }
    },
    stop: () => events.stop(),
  };
}
