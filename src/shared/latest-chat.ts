/**
 * Where a session's replies go by default: the chat (and thread) of the latest Telegram message
 * handed to it, through which bot, and its sender and ephemeral id when that message was
 * ephemeral (the reply goes back ephemerally). Whoever hands the session its messages keeps it
 * (the plugin's mod for an interactive session, the runner for a headless one); the MCP server
 * reads it to fill in a tool call that names no chat (docs/design/harness-adapters.md#the-mcp-server).
 *
 * It is a file per session in the runtime folder, private to the user: the switchboard can't keep
 * it, since it delivers more than the session takes (triage, holds, helpers), and a session's
 * bots each have a switchboard of their own.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { runtimeDir } from "./paths.js";

export interface LatestChat {
  bot: string;
  chatId: number;
  threadId?: number;
  ephemeral?: { userId: number; id: number };
}

/** The file of a session's latest chat: `<runtime>/sessions/<a hash of the session id>.json`. */
export function latestChatPath(sessionId: string, dir = runtimeDir()): string {
  // A hash, so no session id (it comes from the environment) names a path of its own choosing.
  const key = createHash("sha256").update(sessionId).digest("hex").slice(0, 32);
  return path.join(dir, "sessions", `${key}.json`);
}

/** A latest chat as far as it is sound; undefined otherwise. */
export function latestChatOf(value: unknown): LatestChat | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.bot !== "string" || raw.bot === "" || !Number.isSafeInteger(raw.chatId)) {
    return undefined;
  }
  const ephemeral = raw.ephemeral as Record<string, unknown> | undefined;
  return {
    bot: raw.bot,
    chatId: raw.chatId as number,
    ...(Number.isSafeInteger(raw.threadId) && { threadId: raw.threadId as number }),
    ...(ephemeral !== null &&
      typeof ephemeral === "object" &&
      Number.isSafeInteger(ephemeral.userId) &&
      Number.isSafeInteger(ephemeral.id) && {
        ephemeral: { userId: ephemeral.userId as number, id: ephemeral.id as number },
      }),
  };
}

/** The session's latest chat, or undefined when none was kept (or the file is not one). */
export async function readLatestChat(file: string): Promise<LatestChat | undefined> {
  try {
    return latestChatOf(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return undefined;
  }
}

/** Keeps the session's latest chat; replaced whole, so a reader never sees half of it. */
export async function writeLatestChat(file: string, chat: LatestChat): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(chat)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}
