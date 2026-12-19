/**
 * The real outside of `teleclaude setup` (src/runner/setup.ts): the terminal,
 * the Bot API (grammY, as the switchboard calls it), Claude Code's trust of a
 * folder, and the new private config file. Kept apart so setup.ts stays
 * testable with fakes.
 */
import { mkdir, open, readFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { GrammyError } from "grammy";
import type { Secret } from "../shared/config.js";
import { callApiAs, describeError } from "../switchboard/telegram.js";
import { type SetupIO, type SetupTelegram, type SetupUpdate, TelegramCallError } from "./setup.js";

/** Ctrl-C at a prompt: the setup stops, as it would anywhere else. */
function interrupted(): never {
  process.stdout.write("\n");
  process.exit(130);
}

/** A line from the terminal. */
function askLine(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on("SIGINT", interrupted);
  return new Promise<string>((resolve) => rl.question(question, resolve)).finally(() => rl.close());
}

/** A line from the terminal that isn't echoed: raw mode, so nothing typed or pasted shows. */
function askHidden(question: string): Promise<string> {
  const input = process.stdin;
  process.stdout.write(question);
  return new Promise<string>((resolve) => {
    let value = "";
    const done = () => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
      resolve(value);
    };
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") {
          input.setRawMode(false);
          interrupted();
        }
        if (char === "\r" || char === "\n" || char === "\u0004") {
          done();
          return;
        }
        if (char === "\u007f" || char === "\b") {
          value = value.slice(0, -1);
        } else if (char >= " ") {
          value += char;
        }
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

export const terminalIO: SetupIO = {
  line: askLine,
  secret: askHidden,
  out: (text) => process.stdout.write(text),
  err: (line) => process.stderr.write(`${line}\n`),
};

/** A Bot API error as setup reads it: Telegram's code, and a message without the token. */
function callError(error: unknown): TelegramCallError {
  return new TelegramCallError(
    describeError(error),
    error instanceof GrammyError ? error.error_code : undefined,
  );
}

/** The Bot API through grammY (production Telegram), as the switchboard calls it. */
export const botApi: SetupTelegram = {
  getMe: async (token: Secret) => {
    try {
      const me = (await callApiAs(token, "production", "getMe", {})) as { username?: string };
      if (typeof me.username !== "string") {
        throw new TelegramCallError("Telegram returned no username for the bot");
      }
      return { username: me.username };
    } catch (error) {
      throw error instanceof TelegramCallError ? error : callError(error);
    }
  },
  getUpdates: async (token, offset, timeout) => {
    try {
      return (await callApiAs(token, "production", "getUpdates", {
        ...(offset !== undefined && { offset }),
        timeout,
        allowed_updates: ["message"],
      })) as SetupUpdate[];
    } catch (error) {
      throw callError(error);
    }
  },
};

/**
 * Whether Claude Code trusts a folder: its trust prompt was accepted there or in a
 * folder above (`hasTrustDialogAccepted` in ~/.claude.json, or in
 * $CLAUDE_CONFIG_DIR/.claude.json).
 */
export async function claudeTrusts(
  dir: string,
  home: string,
  env: NodeJS.ProcessEnv,
): Promise<boolean> {
  const file = path.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  let projects: Record<string, { hasTrustDialogAccepted?: unknown }>;
  try {
    projects =
      (JSON.parse(await readFile(file, "utf8")) as { projects?: typeof projects }).projects ?? {};
  } catch {
    return false;
  }
  for (let folder = path.resolve(dir); ; folder = path.dirname(folder)) {
    if (projects[folder]?.hasTrustDialogAccepted === true) {
      return true;
    }
    if (path.dirname(folder) === folder) {
      return false;
    }
  }
}

/** Creates a new file readable by the user alone, in a folder only they can open when it is new. */
export async function createPrivate(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
  } finally {
    await handle.close();
  }
}
