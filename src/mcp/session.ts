/**
 * Which session the MCP server acts for, and how it asks the switchboard: through `ctl`, as the
 * plugin's mod does, so the switchboard's checks are the same (only the attached session, only
 * chats it may send to).
 */

import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_PROJECT_FILE, MAX_PROJECT_FILE_BYTES } from "../shared/project.js";
import { traceContextEnv } from "../shared/telemetry/process.js";
import type { TraceContext } from "../shared/telemetry/traces.js";

/** The session the server acts for. */
export interface McpSession {
  /** The harness's session id. */
  id: string;
  /** The project folder: where the harness runs. */
  project: string;
  /** The session's name (the runner's --name), if it has one. */
  name?: string;
  /** The project's teleclaude file, when not the default (`.claude/teleclaude.md`). */
  projectFile?: string;
}

/**
 * The session from the environment the harness gives its MCP servers: Claude Code's session id,
 * or the one the runner sets for a harness that gives none. Undefined without either.
 */
export function sessionOf(
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
): McpSession | undefined {
  const id = env.CLAUDE_CODE_SESSION_ID || env.TELECLAUDE_SESSION_ID;
  if (id === undefined || id === "") {
    return undefined;
  }
  const name = env.TELECLAUDE_NAME;
  return { id, project: cwd, ...(name !== undefined && name !== "" && { name }) };
}

/**
 * The session from the file the runner names (`TELECLAUDE_SESSION_FILE`): a harness that gives
 * its MCP servers no session id, and starts them before its session has one (Codex starts them
 * with the thread), gets the id written there once the session is up. Read at each call;
 * undefined while there is none yet.
 */
export async function sessionFromFile(
  file: string,
  cwd: string,
  name: string | undefined,
  read: (file: string) => Promise<string> = (at) => readFile(at, "utf8"),
): Promise<McpSession | undefined> {
  let text: string;
  try {
    text = await read(file);
  } catch {
    return undefined;
  }
  let id: unknown;
  try {
    id = (JSON.parse(text) as { sessionId?: unknown } | null)?.sessionId;
  } catch {
    return undefined;
  }
  if (typeof id !== "string" || id === "") {
    return undefined;
  }
  return { id, project: cwd, ...(name !== undefined && name !== "" && { name }) };
}

/** One `ctl` answer: `ok`, and what the verb gives back. */
export type CtlReply = { ok: boolean; error?: string; message?: string } & Record<string, unknown>;

/** Runs a `ctl` verb (values as `--key=value`) as the session; resolves with its JSON line. */
export type CtlRunner = (
  args: string[],
  options?: { bot?: string; stdin?: string; env?: Readonly<Record<string, string>> },
) => Promise<CtlReply>;

/** The argv of a `ctl` call as the session: its id, project and name, and the bot when named. */
export function ctlArgv(
  ctl: string,
  session: McpSession,
  args: readonly string[],
  bot?: string,
): string[] {
  return [
    ctl,
    ...args,
    `--session=${session.id}`,
    `--project=${session.project}`,
    ...(session.name !== undefined ? [`--name=${session.name}`] : []),
    ...(bot !== undefined ? [`--bot=${bot}`] : []),
  ];
}

/** The last line of `ctl`'s output, as its reply; a failure when it isn't one. */
export function ctlReplyOf(stdout: string): CtlReply {
  const line = stdout.trim().split("\n").pop() ?? "";
  try {
    const reply = JSON.parse(line) as unknown;
    if (
      reply !== null &&
      typeof reply === "object" &&
      typeof (reply as CtlReply).ok === "boolean"
    ) {
      return reply as CtlReply;
    }
  } catch {
    // Below.
  }
  return { ok: false, error: "failed", message: "ctl gave no answer" };
}

/**
 * Runs `ctl` (the script at `ctl`, with this node) for `session`; `trace`: the span current at
 * each run, which ctl's span of it is the child of (`TRACEPARENT`, docs/observability.md#traces).
 */
export function ctlRunner(
  ctl: string,
  session: McpSession,
  trace?: () => TraceContext | undefined,
): CtlRunner {
  return (args, options = {}) =>
    new Promise((resolve) => {
      const context = trace?.();
      const child = spawn(process.execPath, ctlArgv(ctl, session, args, options.bot), {
        stdio: ["pipe", "pipe", "ignore"],
        ...((context !== undefined || options.env !== undefined) && {
          env: {
            ...process.env,
            ...options.env,
            ...(context !== undefined && traceContextEnv(context)),
          },
        }),
      });
      let stdout = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.once("error", (error) =>
        resolve({ ok: false, error: "failed", message: error.message }),
      );
      child.once("close", () => resolve(ctlReplyOf(stdout)));
      child.stdin.end(options.stdin ?? "");
    });
}

/** The project's teleclaude file: its path, its text when there is one, or why it can't be read. */
export interface ProjectFile {
  where: string;
  text?: string;
  error?: string;
}

/** Reads the session's project file (`projectFile`, relative to the project, or the default). */
export async function readProjectFile(session: McpSession): Promise<ProjectFile> {
  const where = path.resolve(session.project, session.projectFile ?? DEFAULT_PROJECT_FILE);
  try {
    const { size } = await stat(where);
    if (size > MAX_PROJECT_FILE_BYTES) {
      return { where, error: `${where} is larger than 64 KiB` };
    }
    return { where, text: await readFile(where, "utf8") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { where };
    }
    return { where, error: `cannot read ${where}: ${(error as Error).message}` };
  }
}
