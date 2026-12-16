/**
 * A folder's earlier Claude Code conversations, for continuing one in a spawn
 * (docs/design/spawning.md#continuing-a-session): Claude Code keeps each in
 * `<config>/projects/<folder, every character but letters and digits a dash>/<id>.jsonl`.
 * The runner lists them for the spawn form, most recent first, and checks the
 * one a spawn names. What a conversation says stays on the runner's host but
 * for a short opening line, which only the owner sees.
 */
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { ChoiceItem, ChoicePage } from "../runner-sdk/index.js";
import { SPAWN_RESUME } from "../shared/spawn.js";

/** How much of a conversation's file is read for its opening line. */
const HEAD_BYTES = 64 * 1024;

/** Claude Code's folder of conversations for a working folder. */
export function conversationsDir(folder: string, configDir?: string): string {
  const base = configDir ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude");
  return path.join(base, "projects", folder.replace(/[^A-Za-z0-9]/g, "-"));
}

/** The first thing the person typed in a conversation, from the head of its file. */
export function openingLine(head: string): string | undefined {
  for (const line of head.split("\n")) {
    if (line.trim() === "") {
      continue;
    }
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry === null || typeof entry !== "object") {
      continue;
    }
    const record = entry as { type?: unknown; isMeta?: unknown; message?: { content?: unknown } };
    if (record.type !== "user" || record.isMeta === true) {
      continue;
    }
    const content = record.message?.content;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content
              .map((part: unknown) =>
                part !== null &&
                typeof part === "object" &&
                (part as { type?: unknown }).type === "text" &&
                typeof (part as { text?: unknown }).text === "string"
                  ? (part as { text: string }).text
                  : "",
              )
              .join(" ")
          : "";
    const plain = text.replace(/\s+/g, " ").trim();
    // Commands and the harness's own notes are tagged; they say nothing of the work.
    if (plain !== "" && !plain.startsWith("<")) {
      return plain;
    }
  }
  return undefined;
}

async function headOf(file: string): Promise<string> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

/** When a time was, for a label: `2026-12-15 14:02` (UTC). */
function when(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

export interface ConversationsDeps {
  /** The session that runs a conversation now, by its id, if one does. */
  inUse(id: string): string | undefined;
  configDir?: string;
}

/** The conversation files of a folder, most recent first. */
async function conversationFiles(
  folder: string,
  deps: ConversationsDeps,
): Promise<{ id: string; file: string; mtime: number }[]> {
  const dir = conversationsDir(folder, deps.configDir);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const found = await Promise.all(
    names
      .filter((name) => name.endsWith(".jsonl") && SPAWN_RESUME.test(name.slice(0, -6)))
      .map(async (name) => {
        const file = path.join(dir, name);
        try {
          const info = await stat(file);
          return info.isFile() ? { id: name.slice(0, -6), file, mtime: info.mtimeMs } : undefined;
        } catch {
          return undefined;
        }
      }),
  );
  return found
    .filter((entry): entry is { id: string; file: string; mtime: number } => entry !== undefined)
    .sort((a, b) => b.mtime - a.mtime);
}

/** A page of a folder's conversations, most recent first; those running now are locked. */
export async function listConversations(
  folder: string,
  page: { offset: number; limit: number },
  deps: ConversationsDeps,
): Promise<ChoicePage> {
  const files = await conversationFiles(folder, deps);
  const items: ChoiceItem[] = [];
  for (const entry of files.slice(page.offset, page.offset + page.limit)) {
    let opening: string | undefined;
    try {
      opening = openingLine(await headOf(entry.file));
    } catch {
      opening = undefined;
    }
    const who = deps.inUse(entry.id);
    items.push({
      id: entry.id,
      label: when(entry.mtime),
      detail: opening === undefined ? entry.id : opening.slice(0, 200),
      ...(who !== undefined && { unavailable: `running in ${who}` }),
    });
  }
  return { items, more: page.offset + page.limit < files.length, total: files.length };
}

/** Why a spawn can't continue a conversation in a folder, or undefined when it can. */
export async function resumeProblem(
  folder: string,
  id: string,
  deps: ConversationsDeps,
): Promise<string | undefined> {
  if (!SPAWN_RESUME.test(id)) {
    return "that is not a conversation's id";
  }
  const found = (await conversationFiles(folder, deps)).some((entry) => entry.id === id);
  if (!found) {
    return `${folder} has no conversation ${id}`;
  }
  const who = deps.inUse(id);
  return who === undefined ? undefined : `the conversation ${id} is running in ${who}`;
}
