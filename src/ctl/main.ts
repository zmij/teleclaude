// One-shot client for the mod's commands and send tool. Prints one JSON line:
// `{"ok":true,...}` or `{"ok":false,"error":...,"message":...}`.
//
//   node ctl.mjs attach|detach|status|resume --session <id> [--project <dir>] [--bot <name>]
//   node ctl.mjs send --session <id> [--project <dir>] [--bot <name>] [--chat <id>] [--thread <id>]  < text
//   node ctl.mjs info --session <id> [--project <dir>] [--bot <name>] [--chat <id>]
//   node ctl.mjs bots [--project <dir>]   (bot names and the default; never tokens)
import { parseArgs } from "node:util";
import { SidecarConnection, SidecarError } from "../shared/client.js";
import type { RequestBody } from "../shared/protocol.js";
import { listBots, resolveTarget } from "../shared/sidecar.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    session: { type: "string" },
    project: { type: "string" },
    bot: { type: "string" },
    chat: { type: "string" },
    thread: { type: "string" },
  },
});

const print = (result: Record<string, unknown>): void => {
  process.stdout.write(`${JSON.stringify(result)}\n`);
};

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function integer(name: string, value: string | undefined): number | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`--${name} must be an integer`);
  }
  return parsed;
}

async function request(verb: string, sessionId: string): Promise<RequestBody> {
  switch (verb) {
    case "attach":
    case "detach":
    case "status":
      return { type: verb, sessionId };
    case "resume":
      return { type: "resume-polling", sessionId };
    case "info": {
      const chatId = integer("chat", values.chat);
      return { type: "info", sessionId, ...(chatId !== undefined && { chatId }) };
    }
    case "send": {
      const text = await readStdin();
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      return {
        type: "send",
        sessionId,
        text,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
      };
    }
    default:
      throw new Error(
        `unknown command "${verb}"; use attach, detach, status, resume, send, info or bots`,
      );
  }
}

async function main(): Promise<number> {
  const [verb = ""] = positionals;
  if (verb === "bots") {
    print({ ok: true, ...(await listBots(values.project)) });
    return 0;
  }
  const sessionId = values.session;
  if (!sessionId) {
    throw new Error("--session is required");
  }
  const body = await request(verb, sessionId);
  const target = await resolveTarget(values.project, values.bot);

  let connection: SidecarConnection;
  try {
    connection = await SidecarConnection.connect(target.paths.socket);
  } catch {
    if (verb === "status") {
      print({ ok: true, bot: target.bot.name, running: false });
      return 0;
    }
    print({
      ok: false,
      error: "not-running",
      message: `no sidecar is running for bot ${target.bot.name}; is the session's bridge up?`,
    });
    return 1;
  }
  try {
    const reply = await connection.request(body);
    print({ ok: true, bot: target.bot.name, running: true, ...reply });
    return 0;
  } catch (error) {
    if (error instanceof SidecarError) {
      print({ ok: false, error: error.code, message: error.message });
      return 1;
    }
    throw error;
  } finally {
    connection.close();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    print({ ok: false, error: "failed", message: (error as Error).message });
    process.exit(1);
  },
);
