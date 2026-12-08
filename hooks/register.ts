import type { EngineInterface, Register } from "claude-code";

/**
 * The teleclaude mod: the Claude Code side of the Telegram bridge.
 *
 * At session start it spawns the bundled bridge (dist/bridge.mjs), which keeps
 * the session registered with its bot's sidecar and streams events as JSON
 * lines. Telegram messages become a toast plus a prompt submitted once the
 * current turn ends. `/teleclaude …` and the `send` tool run the bundled ctl
 * (dist/ctl.mjs) for one request each. Mods have no sockets of their own,
 * hence the two helper processes.
 */

interface Chat {
  id: number;
  type: string;
  title?: string;
  threadId?: number;
}

interface Sender {
  id: number;
  name?: string;
  username?: string;
}

type SessionEvent =
  | { type: "attached" }
  | { type: "detached"; reason: string; by?: string }
  | { type: "message"; text: string; chat: Chat; from: Sender }
  | { type: "polling-stopped"; reason: string; message?: string }
  | { type: "polling-resumed" };

type BridgeOutput =
  | { type: "ready"; bot: string; reconnect: boolean }
  | { type: "event"; event: SessionEvent }
  | { type: "sidecar-lost" }
  | { type: "error"; message: string };

interface CtlResult {
  ok: boolean;
  error?: string;
  message?: string;
  bot?: string;
  running?: boolean;
  status?: { registered: boolean; attached: boolean; attachedLabel?: string; polling?: boolean };
}

const COMMAND = "teleclaude";
const TOOL = "send";
const TOOL_NAME = "mcp__teleclaude__send";
const MAX_BRIDGE_RESTARTS = 5;

// Module state: a reload starts it over, and the bridge (killed with the old
// module) comes back unattached, as after any reconnect.
let root = "";
let sessionId = "";
let projectDir = "";
let bot = "";
let attached = false;
let lastChat: { chatId: number; threadId?: number } | undefined;
// The bridge starts on the first /teleclaude connect, so sessions that never
// connect never start a sidecar (and never poll Telegram).
let bridgeStarted = false;
let ready = false;
const readyWaiters: (() => void)[] = [];
const READY_TIMEOUT_MS = 20_000;

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const started = await next(e);
    const env = await $.process.hookEnv();
    root = env.CLAUDE_PLUGIN_ROOT ?? "";
    sessionId = env.CLAUDE_CODE_SESSION_ID ?? "";
    projectDir = env.CLAUDE_PROJECT_DIR ?? e.cwd;
    if (root === "" || sessionId === "") {
      return started;
    }

    await $.command.register({
      name: COMMAND,
      description:
        "Telegram bridge: connect this session, disconnect, show status, or resume polling",
      argumentHint: "[connect|disconnect|status|resume]",
    });
    await $.tool.register({
      name: TOOL,
      description:
        "Send a text message to Telegram through this session's teleclaude bot. Only works while " +
        "the session is connected (/teleclaude connect). Without chat_id it replies to the chat " +
        "(and thread) of the latest Telegram message, or to the bot owner if there is none. Use it " +
        "to answer messages that arrived from Telegram.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "The message text (plain text)." },
          chat_id: {
            type: "integer",
            description: "Telegram chat to send to; defaults to the latest one.",
          },
          thread_id: {
            type: "integer",
            description: "Thread or forum topic in that chat, if any.",
          },
        },
        required: ["text"],
      },
      isDeferred: false,
    });

    return started;
  });

  on("command.run", { command: COMMAND }, async ($, e) => {
    const verb = e.args.trim().split(/\s+/)[0] || "status";
    switch (verb) {
      case "connect": {
        if (!bridgeStarted) {
          bridgeStarted = true;
          void superviseBridge($);
        }
        if (!(await waitForBridge($))) {
          return {
            text: "teleclaude: the bridge did not come up; check the toast or the sidecar log",
          };
        }
        const result = await ctl($, ["attach"]);
        return { text: result.ok ? `Connected to Telegram bot ${result.bot}.` : failure(result) };
      }
      case "disconnect": {
        const result = await ctl($, ["detach"]);
        return { text: result.ok ? "Disconnected from Telegram." : failure(result) };
      }
      case "resume": {
        const result = await ctl($, ["resume"]);
        return { text: result.ok ? "Telegram polling resumed." : failure(result) };
      }
      case "status": {
        const result = await ctl($, ["status"]);
        return { text: result.ok ? describeStatus(result) : failure(result) };
      }
      default:
        return { text: "Usage: /teleclaude connect | disconnect | status | resume" };
    }
  }).catch((_$, e, next) => (next.called ? next(e) : { text: "teleclaude: the command failed" }));

  on("tool.run", { tool: TOOL_NAME }, async ($, e) => {
    const input = e as unknown as { text?: unknown; chat_id?: unknown; thread_id?: unknown };
    const text = typeof input.text === "string" ? input.text : "";
    if (text.trim() === "") {
      return { deny: "text must not be empty" };
    }
    const args = ["send"];
    if (typeof input.chat_id === "number") {
      args.push("--chat", String(input.chat_id));
      if (typeof input.thread_id === "number") {
        args.push("--thread", String(input.thread_id));
      }
    } else if (lastChat !== undefined) {
      args.push("--chat", String(lastChat.chatId));
      if (lastChat.threadId !== undefined) {
        args.push("--thread", String(lastChat.threadId));
      }
    }
    const result = await ctl($, args, text);
    return result.ok ? { result: "Sent to Telegram." } : { deny: failure(result) };
  }).catch((_$, e, next) => (next.called ? next(e) : { deny: "teleclaude: sending failed" }));
};

/** Keeps the bridge running for the session's life, restarting it if it crashes. */
async function superviseBridge($: EngineInterface): Promise<void> {
  const label = `${projectDir.split("/").filter(Boolean).pop() ?? "session"} (${sessionId.slice(0, 8)})`;
  for (let restarts = 0; restarts <= MAX_BRIDGE_RESTARTS; restarts++) {
    try {
      const bridge = $.process.spawn({
        argv: [
          "node",
          `${root}/dist/bridge.mjs`,
          "--session",
          sessionId,
          "--label",
          label,
          "--project",
          projectDir,
        ],
      });
      let buffer = "";
      for await (const chunk of bridge) {
        if (chunk.stream !== "stdout") {
          continue;
        }
        buffer += chunk.text;
        let newline = buffer.indexOf("\n");
        while (newline !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          handleLine($, line);
          newline = buffer.indexOf("\n");
        }
      }
    } catch (error) {
      $.ui.toast(
        `teleclaude: cannot start the bridge (is Node.js 24 on PATH?): ${(error as Error).message}`,
      );
      $.ui.status("teleclaude: bridge failed");
      return;
    }
    attached = false;
    ready = false;
    $.ui.status("teleclaude: bridge stopped");
    await $.clock.sleep(2000 * (restarts + 1));
  }
  $.ui.toast("teleclaude: the bridge keeps stopping; see the sidecar log");
}

/** Waits until the bridge has registered with the sidecar; false on timeout. */
async function waitForBridge($: EngineInterface): Promise<boolean> {
  if (ready) {
    return true;
  }
  const registered = new Promise<boolean>((resolve) => readyWaiters.push(() => resolve(true)));
  const timeout = $.clock.sleep(READY_TIMEOUT_MS).then(() => false);
  return Promise.race([registered, timeout]);
}

function handleLine($: EngineInterface, line: string): void {
  let output: BridgeOutput;
  try {
    output = JSON.parse(line) as BridgeOutput;
  } catch {
    return;
  }
  switch (output.type) {
    case "ready":
      bot = output.bot;
      ready = true;
      for (const resolve of readyWaiters.splice(0)) {
        resolve();
      }
      if (output.reconnect && attached) {
        $.ui.toast("teleclaude: the sidecar restarted; run /teleclaude connect to attach again");
      }
      attached = false;
      $.ui.status(`teleclaude: @${bot} (not connected)`);
      return;
    case "sidecar-lost":
      ready = false;
      $.ui.status("teleclaude: reconnecting to the sidecar…");
      return;
    case "error":
      $.ui.toast(`teleclaude: ${output.message}`);
      return;
    case "event":
      handleEvent($, output.event);
  }
}

function handleEvent($: EngineInterface, event: SessionEvent): void {
  switch (event.type) {
    case "attached":
      attached = true;
      $.ui.status(`teleclaude: @${bot} connected`);
      return;
    case "detached":
      attached = false;
      $.ui.status(`teleclaude: @${bot} (not connected)`);
      $.ui.toast(
        event.reason === "taken-over"
          ? `teleclaude: ${event.by ?? "another session"} took over the Telegram bot`
          : "teleclaude: disconnected from Telegram",
      );
      return;
    case "polling-stopped":
      $.ui.status(`teleclaude: @${bot} polling stopped (${event.reason})`);
      $.ui.toast(
        event.reason === "conflict"
          ? "teleclaude: another program is polling this bot; Telegram messages are paused. Run /teleclaude resume to take it back."
          : `teleclaude: Telegram polling stopped (${event.message ?? event.reason}). Run /teleclaude resume to retry.`,
      );
      return;
    case "polling-resumed":
      $.ui.status(`teleclaude: @${bot} connected`);
      $.ui.toast("teleclaude: Telegram polling resumed");
      return;
    case "message": {
      lastChat = {
        chatId: event.chat.id,
        ...(event.chat.threadId !== undefined && { threadId: event.chat.threadId }),
      };
      const who =
        event.from.name ??
        (event.from.username ? `@${event.from.username}` : `user ${event.from.id}`);
      $.ui.toast(`Telegram · ${who}: ${event.text.slice(0, 80)}`);
      void $.prompt.submit({ text: formatMessage(event, who) });
    }
  }
}

function formatMessage(event: Extract<SessionEvent, { type: "message" }>, who: string): string {
  const where =
    event.chat.type === "private"
      ? "a private chat"
      : `the group "${event.chat.title ?? event.chat.id}"${event.chat.threadId !== undefined ? " (in a topic)" : ""}`;
  const ids = `chat_id ${event.chat.id}${event.chat.threadId !== undefined ? `, thread_id ${event.chat.threadId}` : ""}`;
  return (
    `Telegram message from ${who} in ${where}:\n\n${event.text}\n\n` +
    `(Reply with the ${TOOL_NAME} tool; it answers this chat by default. ${ids}.)`
  );
}

async function ctl($: EngineInterface, args: string[], stdin?: string): Promise<CtlResult> {
  const argv = [
    "node",
    `${root}/dist/ctl.mjs`,
    ...args,
    "--session",
    sessionId,
    "--project",
    projectDir,
  ];
  try {
    const run = await $.process.run(argv, stdin === undefined ? {} : { stdin });
    const line = String(run.stdout).trim().split("\n").pop() ?? "";
    return JSON.parse(line) as CtlResult;
  } catch (error) {
    return { ok: false, error: "failed", message: (error as Error).message };
  }
}

function failure(result: CtlResult): string {
  return `teleclaude: ${result.message ?? result.error ?? "request failed"}`;
}

function describeStatus(result: CtlResult): string {
  if (!result.running) {
    return `Telegram bot ${result.bot}: sidecar not running.`;
  }
  const status = result.status;
  const lines = [
    `Telegram bot ${result.bot}: sidecar running, polling ${status?.polling ? "on" : "stopped"}.`,
  ];
  if (status?.attached) {
    lines.push("This session is connected.");
  } else {
    lines.push(
      status?.attachedLabel
        ? `Connected session: ${status.attachedLabel}.`
        : "No session is connected.",
    );
    lines.push("Run /teleclaude connect to connect this session.");
  }
  return lines.join("\n");
}
