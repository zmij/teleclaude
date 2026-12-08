import type { EngineInterface, Register } from "claude-code";

/**
 * The teleclaude mod: the Claude Code side of the Telegram bridge.
 *
 * A session can talk to any bot in the configuration, several at once. For
 * each bot it connects to, the mod spawns a bridge (dist/bridge.mjs) that keeps
 * the session registered with that bot's sidecar and streams events as JSON
 * lines. Telegram messages become a toast plus a prompt submitted once the
 * current turn ends. `/teleclaude …` and the `send` tool run the bundled ctl
 * (dist/ctl.mjs) for one request each. Mods have no sockets of their own,
 * hence the helper processes.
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
  bots?: string[];
  default?: string | null;
  info?: InfoResult;
}

interface GroupRef {
  id: number;
  title?: string;
  type: string;
}

interface GroupInfo extends GroupRef {
  status: string;
  rights: string[];
  isForum: boolean;
  joinToSend: boolean;
  memberPermissions: string[];
}

type InfoResult =
  | {
      kind: "bot";
      info: {
        bot: {
          id: number;
          username: string;
          canJoinGroups: boolean;
          canReadAllGroupMessages: boolean;
          topicsEnabled: boolean;
          canManageBots: boolean;
        };
        polling: boolean;
        attachedLabel?: string;
        retentionMs: number;
        grants: { dm: number; group: number };
        groups: GroupRef[];
      };
    }
  | { kind: "group"; group: GroupInfo | GroupRef; error?: string };

/** Per-bot state within this session. */
interface BotState {
  bridgeStarted: boolean;
  ready: boolean;
  readyWaiters: (() => void)[];
  attached: boolean;
  polling: boolean;
}

const COMMAND = "teleclaude";
const TOOL = "send";
const TOOL_NAME = "mcp__teleclaude__send";
const INFO_TOOL = "info";
const INFO_TOOL_NAME = "mcp__teleclaude__info";
const MAX_BRIDGE_RESTARTS = 5;
const READY_TIMEOUT_MS = 20_000;
const USAGE =
  "Usage: /teleclaude connect|disconnect|status|resume|info [bot], /teleclaude group <chat id or title> [bot], or /teleclaude bots";

// Module state: a reload starts it over, and bridges (killed with the old
// module) come back unattached, as after any reconnect. Bridges start on the
// first connect to a bot, so a session that never connects starts nothing.
let root = "";
let sessionId = "";
let projectDir = "";
const bots = new Map<string, BotState>();
let lastChat: { bot: string; chatId: number; threadId?: number } | undefined;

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
        "Telegram bridge: connect, disconnect, status, resume, info [bot]; group <id|title>; bots",
      argumentHint: "[connect|disconnect|status|resume|info|group|bots] [bot]",
    });
    await $.tool.register({
      name: TOOL,
      description:
        "Send a text message to Telegram through a teleclaude bot this session is connected to " +
        "(/teleclaude connect). Without chat_id it replies to the chat (and thread) of the latest " +
        "Telegram message, through the bot it came from; without any message yet, to the owner of " +
        "the default bot. Use it to answer messages that arrived from Telegram.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "The message text (plain text)." },
          bot: { type: "string", description: "Bot to send through; defaults to the latest one." },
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
    await $.tool.register({
      name: INFO_TOOL,
      description:
        "Read-only: a teleclaude bot's settings (privacy mode, groups, threads, polling, retention) " +
        "and the groups it knows, or, with chat_id, its role and admin rights in that group and the " +
        "group's settings. Use it to check what the bot may do in a group before relying on it.",
      inputSchema: {
        type: "object",
        properties: {
          bot: {
            type: "string",
            description: "Bot to ask; defaults to the latest one, else the default bot.",
          },
          chat_id: { type: "integer", description: "A group chat id, for that group's details." },
        },
      },
      isDeferred: false,
    });
    return started;
  });

  on("command.run", { command: COMMAND }, async ($, e) => {
    const [verb = "status", named] = e.args.trim().split(/\s+/).filter(Boolean);
    if (verb === "bots") {
      return { text: await describeBots($) };
    }
    if (verb === "group") {
      return { text: await describeGroupCommand($, e.args.trim().split(/\s+/).slice(1)) };
    }
    if (!["connect", "disconnect", "status", "resume", "info"].includes(verb)) {
      return { text: USAGE };
    }
    const bot = named ?? (await defaultBot($));
    if (bot === undefined) {
      return {
        text: "teleclaude: no default bot for this project; name one (see /teleclaude bots)",
      };
    }
    switch (verb) {
      case "connect": {
        const state = stateOf(bot);
        if (!state.bridgeStarted) {
          state.bridgeStarted = true;
          void superviseBridge($, bot);
        }
        if (!(await waitForBridge($, state))) {
          return {
            text: `teleclaude: the bridge for ${bot} did not come up; check the toast or the sidecar log`,
          };
        }
        const result = await ctl($, ["attach"], bot);
        return { text: result.ok ? `Connected to Telegram bot ${result.bot}.` : failure(result) };
      }
      case "disconnect": {
        const result = await ctl($, ["detach"], bot);
        return { text: result.ok ? `Disconnected from Telegram bot ${bot}.` : failure(result) };
      }
      case "resume": {
        const result = await ctl($, ["resume"], bot);
        return { text: result.ok ? `Telegram polling resumed for ${bot}.` : failure(result) };
      }
      case "info": {
        const result = await ctl($, ["info"], bot);
        return { text: result.ok && result.info ? formatInfo(result.info) : failure(result) };
      }
      default: {
        const result = await ctl($, ["status"], bot);
        return { text: result.ok ? describeStatus(result) : failure(result) };
      }
    }
  }).catch((_$, e, next) => (next.called ? next(e) : { text: "teleclaude: the command failed" }));

  on("tool.run", { tool: TOOL_NAME }, async ($, e) => {
    const input = e as unknown as {
      text?: unknown;
      bot?: unknown;
      chat_id?: unknown;
      thread_id?: unknown;
    };
    const text = typeof input.text === "string" ? input.text : "";
    if (text.trim() === "") {
      return { deny: "text must not be empty" };
    }
    const args = ["send"];
    let bot = typeof input.bot === "string" && input.bot !== "" ? input.bot : undefined;
    if (typeof input.chat_id === "number") {
      args.push(`--chat=${input.chat_id}`);
      if (typeof input.thread_id === "number") {
        args.push(`--thread=${input.thread_id}`);
      }
    } else if (lastChat !== undefined && (bot === undefined || bot === lastChat.bot)) {
      bot = lastChat.bot;
      args.push(`--chat=${lastChat.chatId}`);
      if (lastChat.threadId !== undefined) {
        args.push(`--thread=${lastChat.threadId}`);
      }
    }
    bot ??= lastChat?.bot ?? (await defaultBot($));
    const result = await ctl($, args, bot, text);
    return result.ok
      ? { result: `Sent to Telegram via ${result.bot}.` }
      : { deny: failure(result) };
  }).catch((_$, e, next) => (next.called ? next(e) : { deny: "teleclaude: sending failed" }));

  on("tool.run", { tool: INFO_TOOL_NAME }, async ($, e) => {
    const input = e as unknown as { bot?: unknown; chat_id?: unknown };
    const bot =
      typeof input.bot === "string" && input.bot !== ""
        ? input.bot
        : (lastChat?.bot ?? (await defaultBot($)));
    const args = ["info"];
    if (typeof input.chat_id === "number") {
      args.push(`--chat=${input.chat_id}`);
    }
    const result = await ctl($, args, bot);
    return result.ok && result.info
      ? { result: formatInfo(result.info) }
      : { deny: failure(result) };
  }).catch((_$, e, next) => (next.called ? next(e) : { deny: "teleclaude: info failed" }));
};

/** `/teleclaude group <chat id or title words…> [bot]`: the last word names a bot if it is one. */
async function describeGroupCommand($: EngineInterface, words: string[]): Promise<string> {
  if (words.length === 0) {
    return "Usage: /teleclaude group <chat id or title> [bot]";
  }
  const listing = await ctl($, ["bots"]);
  const known = listing.bots ?? [];
  const last = words.at(-1) ?? "";
  const bot = words.length > 1 && known.includes(last) ? last : (listing.default ?? undefined);
  const query = (bot === last && words.length > 1 ? words.slice(0, -1) : words).join(" ");
  if (bot === undefined) {
    return "teleclaude: no default bot for this project; name one (see /teleclaude bots)";
  }
  let chatId = /^-?\d+$/.test(query) ? Number(query) : undefined;
  if (chatId === undefined) {
    const overview = await ctl($, ["info"], bot);
    if (!overview.ok || overview.info?.kind !== "bot") {
      return failure(overview);
    }
    const needle = query.toLowerCase();
    const match = overview.info.info.groups.filter((group) =>
      (group.title ?? "").toLowerCase().includes(needle),
    );
    if (match.length !== 1) {
      return match.length === 0
        ? `teleclaude: ${bot} knows no group matching "${query}"; see /teleclaude info ${bot}`
        : `teleclaude: several groups match "${query}": ${match.map((g) => g.title).join(", ")}`;
    }
    chatId = match[0]?.id;
  }
  const result = await ctl($, ["info", `--chat=${chatId}`], bot);
  return result.ok && result.info ? formatInfo(result.info) : failure(result);
}

function formatInfo(info: InfoResult): string {
  if (info.kind === "bot") {
    const b = info.info;
    const yes = (on: boolean) => (on ? "yes" : "no");
    const lines = [
      `Telegram bot @${b.bot.username} (${b.bot.id})`,
      `• Polling: ${b.polling ? "on" : "stopped"}; session: ${b.attachedLabel ?? "none connected"}`,
      `• Privacy mode: ${b.bot.canReadAllGroupMessages ? "off (sees all group messages)" : "on (sees mentions and commands only)"}`,
      `• Can be added to groups: ${yes(b.bot.canJoinGroups)}; threads in private chats: ${yes(b.bot.topicsEnabled)}; manages bots: ${yes(b.bot.canManageBots)}`,
      `• Messages kept for ${Math.round(b.retentionMs / 86_400_000)} day(s); access granted: ${b.grants.dm} DM, ${b.grants.group} group`,
    ];
    if (b.groups.length > 0) {
      lines.push("• Groups seen recently:");
      for (const group of b.groups) {
        lines.push(`  – ${group.title ?? "(untitled)"} (${group.type}, chat_id ${group.id})`);
      }
    }
    return lines.join("\n");
  }
  const g = info.group;
  const name = `${g.title ?? "(untitled)"} (chat_id ${g.id})`;
  if (info.error !== undefined || !("status" in g)) {
    return `Group ${name}: cannot be inspected (${info.error ?? "unknown"}). The bot may have left or been removed.`;
  }
  const words = (list: string[]) =>
    list.length === 0
      ? "none"
      : list.map((r) => r.replace(/^can_/, "").replaceAll("_", " ")).join(", ");
  return [
    `Group ${name}, ${g.type}${g.isForum ? " with topics" : ""}`,
    `• The bot is: ${g.status}`,
    `• Its admin rights: ${words(g.rights)}`,
    `• Members must join before writing: ${g.joinToSend ? "yes" : "no"}`,
    `• Members may by default: ${words(g.memberPermissions)}`,
  ].join("\n");
}

function stateOf(bot: string): BotState {
  let state = bots.get(bot);
  if (state === undefined) {
    state = {
      bridgeStarted: false,
      ready: false,
      readyWaiters: [],
      attached: false,
      polling: true,
    };
    bots.set(bot, state);
  }
  return state;
}

/** Keeps a bot's bridge running for the session's life, restarting it if it crashes. */
async function superviseBridge($: EngineInterface, bot: string): Promise<void> {
  const state = stateOf(bot);
  const label = `${projectDir.split("/").filter(Boolean).pop() ?? "session"} (${sessionId.slice(0, 8)})`;
  for (let restarts = 0; restarts <= MAX_BRIDGE_RESTARTS; restarts++) {
    try {
      const bridge = $.process.spawn({
        argv: [
          "node",
          `${root}/dist/bridge.mjs`,
          `--session=${sessionId}`,
          `--label=${label}`,
          `--project=${projectDir}`,
          `--bot=${bot}`,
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
          handleLine($, bot, line);
          newline = buffer.indexOf("\n");
        }
      }
    } catch (error) {
      $.ui.toast(
        `teleclaude: cannot start the bridge for ${bot} (is Node.js 24 on PATH?): ${(error as Error).message}`,
      );
      state.bridgeStarted = false;
      updateStatus($);
      return;
    }
    state.attached = false;
    state.ready = false;
    updateStatus($);
    await $.clock.sleep(2000 * (restarts + 1));
  }
  state.bridgeStarted = false;
  $.ui.toast(`teleclaude: the bridge for ${bot} keeps stopping; see the sidecar log`);
}

/** Waits until a bot's bridge has registered with its sidecar; false on timeout. */
async function waitForBridge($: EngineInterface, state: BotState): Promise<boolean> {
  if (state.ready) {
    return true;
  }
  const registered = new Promise<boolean>((resolve) =>
    state.readyWaiters.push(() => resolve(true)),
  );
  const timeout = $.clock.sleep(READY_TIMEOUT_MS).then(() => false);
  return Promise.race([registered, timeout]);
}

function handleLine($: EngineInterface, bot: string, line: string): void {
  let output: BridgeOutput;
  try {
    output = JSON.parse(line) as BridgeOutput;
  } catch {
    return;
  }
  const state = stateOf(bot);
  switch (output.type) {
    case "ready":
      state.ready = true;
      for (const resolve of state.readyWaiters.splice(0)) {
        resolve();
      }
      if (output.reconnect && state.attached) {
        $.ui.toast(
          `teleclaude: the ${bot} sidecar restarted; run /teleclaude connect ${bot} to attach again`,
        );
      }
      state.attached = false;
      updateStatus($);
      return;
    case "sidecar-lost":
      state.ready = false;
      updateStatus($);
      return;
    case "error":
      $.ui.toast(`teleclaude (${bot}): ${output.message}`);
      return;
    case "event":
      handleEvent($, bot, output.event);
  }
}

function handleEvent($: EngineInterface, bot: string, event: SessionEvent): void {
  const state = stateOf(bot);
  switch (event.type) {
    case "attached":
      state.attached = true;
      updateStatus($);
      return;
    case "detached":
      state.attached = false;
      updateStatus($);
      $.ui.toast(
        event.reason === "taken-over"
          ? `teleclaude: ${event.by ?? "another session"} took over ${bot}`
          : `teleclaude: disconnected from ${bot}`,
      );
      return;
    case "polling-stopped":
      state.polling = false;
      updateStatus($);
      $.ui.toast(
        event.reason === "conflict"
          ? `teleclaude: another program is polling ${bot}; its messages are paused. Run /teleclaude resume ${bot} to take it back.`
          : `teleclaude: polling stopped for ${bot} (${event.message ?? event.reason}). Run /teleclaude resume ${bot} to retry.`,
      );
      return;
    case "polling-resumed":
      state.polling = true;
      updateStatus($);
      $.ui.toast(`teleclaude: polling resumed for ${bot}`);
      return;
    case "message": {
      lastChat = {
        bot,
        chatId: event.chat.id,
        ...(event.chat.threadId !== undefined && { threadId: event.chat.threadId }),
      };
      const who =
        event.from.name ??
        (event.from.username ? `@${event.from.username}` : `user ${event.from.id}`);
      $.ui.toast(`Telegram · ${bot} · ${who}: ${event.text.slice(0, 80)}`);
      void $.prompt.submit({ text: formatMessage(bot, event, who) });
    }
  }
}

/** One status line entry per bot this session uses. */
function updateStatus($: EngineInterface): void {
  const parts = [...bots.entries()]
    .filter(([, state]) => state.bridgeStarted)
    .map(([bot, state]) => {
      if (!state.ready) {
        return `@${bot} (reconnecting)`;
      }
      if (!state.polling) {
        return `@${bot} (polling stopped)`;
      }
      return state.attached ? `@${bot} ✓` : `@${bot} (not connected)`;
    });
  $.ui.status(parts.length === 0 ? undefined : `teleclaude: ${parts.join(", ")}`);
}

function formatMessage(
  bot: string,
  event: Extract<SessionEvent, { type: "message" }>,
  who: string,
): string {
  const where =
    event.chat.type === "private"
      ? "a private chat"
      : `the group "${event.chat.title ?? event.chat.id}"${event.chat.threadId !== undefined ? " (in a topic)" : ""}`;
  const ids = `bot ${bot}, chat_id ${event.chat.id}${event.chat.threadId !== undefined ? `, thread_id ${event.chat.threadId}` : ""}`;
  return (
    `Telegram message to @${bot} from ${who} in ${where}:\n\n${event.text}\n\n` +
    `(Reply with the ${TOOL_NAME} tool; it answers this chat through this bot by default. ${ids}.)`
  );
}

async function defaultBot($: EngineInterface): Promise<string | undefined> {
  const result = await ctl($, ["bots"]);
  return result.ok && result.default ? result.default : undefined;
}

async function describeBots($: EngineInterface): Promise<string> {
  const result = await ctl($, ["bots"]);
  if (!result.ok) {
    return failure(result);
  }
  const lines = (result.bots ?? []).map((bot) => {
    const marks = [
      bot === result.default ? "default" : "",
      stateOf(bot).attached ? "connected" : "",
    ]
      .filter(Boolean)
      .join(", ");
    return `• ${bot}${marks ? ` (${marks})` : ""}`;
  });
  return ["Configured Telegram bots:", ...lines].join("\n");
}

async function ctl(
  $: EngineInterface,
  args: string[],
  bot?: string,
  stdin?: string,
): Promise<CtlResult> {
  // Values go in --key=value form: chat ids are negative for groups, and a bot
  // name or folder may start with "-", which a separate argument would turn
  // into an option.
  const argv = [
    "node",
    `${root}/dist/ctl.mjs`,
    ...args,
    `--session=${sessionId}`,
    `--project=${projectDir}`,
  ];
  if (bot !== undefined) {
    argv.push(`--bot=${bot}`);
  }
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
    lines.push(`Run /teleclaude connect ${result.bot} to connect this session.`);
  }
  return lines.join("\n");
}
