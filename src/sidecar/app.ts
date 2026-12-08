import type { BotConfig, CommandConfig } from "../shared/config.js";
import {
  type InfoResult,
  MAX_HISTORY_MESSAGES,
  type PollingStopReason,
} from "../shared/protocol.js";
import type { InstallDeps } from "../shared/transcription-env.js";
import { answerCommand, RECENT_FORWARD_MS } from "./commands.js";
import { mediaOf, toDescription } from "./media.js";
import { downloadMedia, sendMedia } from "./media-service.js";
import { PollManager } from "./polls.js";
import { BOT_COMMANDS, REFUSAL, route, senderName, type TgMessage } from "./routing.js";
import { type HistoryLookup, SidecarServer } from "./server.js";
import type { MessageStore } from "./store.js";
import type { MenuCommand, PollingEnd, TelegramPort } from "./telegram.js";
import { Transcription } from "./transcription.js";
import { TypingIndicator } from "./typing.js";

/**
 * The thread to answer in: set only for topic messages (forum topics and
 * private-chat threads), since Telegram rejects a thread id elsewhere.
 */
export function threadOf(message: TgMessage): number | undefined {
  return message.is_topic_message ? message.message_thread_id : undefined;
}

/**
 * Command menus by target: everyone's private chats and groups list the
 * commands anyone with access may use; the owner's private chat lists all.
 * Menus are only a display; every command is checked when it runs.
 */
async function publishMenus(
  telegram: TelegramPort,
  bot: BotConfig,
  commands: ReadonlyMap<string, CommandConfig>,
  log: (line: string) => void,
): Promise<void> {
  // The bot's own commands (/start first), then teleclaude's.
  const configured: MenuCommand[] = [...commands]
    .sort(([a], [b]) => (a === "start" ? -1 : b === "start" ? 1 : 0))
    .map(([command, { description }]) => ({ command, description }));
  const entries = Object.entries(BOT_COMMANDS);
  const toMenu = (list: typeof entries): MenuCommand[] =>
    list.map(([command, { description }]) => ({ command, description }));
  const shared = [...configured, ...toMenu(entries.filter(([, spec]) => !spec.ownerOnly))];
  const owners = [...configured, ...toMenu(entries)];
  const menus = [
    { commands: shared, scope: { type: "all_private_chats" } as const },
    { commands: shared, scope: { type: "all_group_chats" } as const },
    { commands: owners, scope: { type: "chat", chat_id: bot.ownerId } as const },
  ];
  for (const { commands, scope } of menus) {
    try {
      await telegram.setCommands(commands, scope);
    } catch (error) {
      log(`publishing the ${scope.type} command menu failed: ${(error as Error).message}`);
    }
  }
}

/**
 * The bot's commands: the configured ones, then those the attached session's
 * project adds (a project's command replaces a configured one of that name).
 */
export function mergeCommands(
  configured: ReadonlyMap<string, CommandConfig>,
  project: Record<string, CommandConfig>,
): ReadonlyMap<string, CommandConfig> {
  return new Map([...configured, ...Object.entries(project)]);
}

/** The reaction a collected (forwarded, not delivered) message gets. */
export const COLLECTED_REACTION = "👀";
/** The reaction a forwarded message gets once the session has read it through history. */
export const READ_REACTION = "👌";

/**
 * A history request for what came after an instruction, made right after it,
 * waits for the forwards Telegram sends after a comment (one by one, some
 * 50-150 ms apart): until the chat has been quiet for `quietMs`, at most
 * `maxMs` after the instruction.
 */
export interface ForwardBurst {
  quietMs: number;
  maxMs: number;
}

export const FORWARD_BURST: ForwardBurst = { quietMs: 700, maxMs: 5000 };

/** How often the sidecar deletes messages past their retention. */
export const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

export interface SidecarDeps {
  bot: BotConfig;
  telegram: TelegramPort;
  store: MessageStore;
  socketPath: string;
  idleTimeoutMs: number;
  /** Called when the sidecar has been idle long enough to exit. */
  onIdle: () => void;
  log: (line: string) => void;
  /** How long "typing…" is shown without an answer; defaults to five minutes. */
  typingTimeoutMs?: number;
  /** How the managed transcription environment is installed (tests fake the programs). */
  transcriptionInstall?: InstallDeps;
  /** How long after-instruction history waits for forwards (tests shorten it). */
  forwardBurst?: Partial<ForwardBurst>;
}

export interface Sidecar {
  server: SidecarServer;
  transcription: Transcription;
  stop(): Promise<void>;
}

/**
 * Wires Telegram, the routing rules, the message store and the IPC server
 * together. Every received message is stored; forwarded ones go to the
 * attached session, and private messages from strangers are refused.
 */
export async function startSidecar(deps: SidecarDeps): Promise<Sidecar> {
  const { bot, telegram, store, log } = deps;
  const identity = await telegram.identify();
  log(`telegram bot @${identity.username} (${identity.id})`);

  const commands = () => mergeCommands(bot.commands, server.attachedCommands);
  // Menu updates run one at a time, so the last change wins.
  let menus = Promise.resolve();
  const updateMenus = (): void => {
    menus = menus.then(() => publishMenus(telegram, bot, commands(), log));
  };

  // The owner's latest forwarded message, so `/allow` can follow a forward.
  let recentForward: { message: TgMessage; at: number } | undefined;

  // "typing…" in a chat from the moment a message goes to the session until
  // the session answers there, or the time limit passes.
  const transcription = new Transcription(bot.transcribe, log, deps.transcriptionInstall);
  const typing = new TypingIndicator((chatId, threadId) => telegram.sendTyping(chatId, threadId), {
    ...(deps.typingTimeoutMs !== undefined && { timeoutMs: deps.typingTimeoutMs }),
    log,
  });

  const handle = async (message: TgMessage): Promise<void> => {
    if (
      message.forward_origin !== undefined &&
      message.chat.type === "private" &&
      message.from?.id === bot.ownerId
    ) {
      recentForward = { message, at: Date.now() };
    }
    const decision = route(message, identity, store.access(bot.ownerId), commands());
    store.record(message, decision);
    if (decision.action === "ignore" && message.chat.type !== "private") {
      // Entity types only, never text: enough to see why a mention was not recognised.
      const entities = (message.entities ?? message.caption_entities ?? []).map((e) => e.type);
      log(
        `ignored a ${message.chat.type} message (${decision.reason}); entities: [${entities.join(", ")}]`,
      );
    }
    if (decision.action === "command") {
      const recent =
        recentForward !== undefined && Date.now() - recentForward.at <= RECENT_FORWARD_MS
          ? recentForward.message
          : undefined;
      const reply = await answerCommand(decision.command, decision.args, message, {
        ownerId: bot.ownerId,
        store,
        attachedLabel: server.attachedLabel,
        delegation: server.attachedDelegation,
        recentForward: recent,
        describe,
        transcription: await transcription.state(),
      });
      await telegram.send(message.chat.id, reply, threadOf(message));
      return;
    }
    if (decision.action === "respond") {
      await telegram.send(message.chat.id, decision.text, threadOf(message));
      return;
    }
    if (decision.action === "collect") {
      // Not delivered: the reaction tells the sender it is kept for the next instruction.
      try {
        await telegram.react(message.chat.id, message.message_id, COLLECTED_REACTION);
      } catch (error) {
        log(`reacting to a forwarded message failed: ${(error as Error).message}`);
      }
      return;
    }
    if (decision.action === "refuse") {
      log(`refused a private message from user ${message.from?.id}`);
      await telegram.send(message.chat.id, REFUSAL, threadOf(message));
      return;
    }
    const { chat, from } = message;
    if (decision.action !== "forward" || chat.type === "channel") {
      return;
    }
    const name = senderName(from);
    const threadId = threadOf(message);
    const unread = store.unreadCount(chat.id, threadId);
    const replyTo = message.reply_to_message?.message_id;
    const media = mediaOf(message);
    const delivered = await server.deliverMessage({
      text: decision.text,
      chat: {
        id: chat.id,
        type: chat.type,
        ...(chat.title !== undefined && { title: chat.title }),
        ...(threadId !== undefined && { threadId }),
      },
      from: {
        id: from?.id ?? 0,
        ...(name !== undefined && { name }),
        ...(from?.username !== undefined && { username: from.username }),
      },
      ...(decision.command !== undefined && { command: decision.command }),
      ...(unread > 0 && { unread }),
      ...(replyTo !== undefined && { replyTo }),
      messageId: message.message_id,
      ...(media !== undefined && { media: toDescription(media) }),
    });
    if (delivered) {
      typing.start(chat.id, threadId);
    }
  };

  const onEnd = (end: PollingEnd): void => {
    if (end.kind === "stopped") {
      return;
    }
    const reason: PollingStopReason = end.kind;
    log(`polling stopped: ${end.kind === "error" ? end.message : end.kind}`);
    server.notifyAttached({
      type: "polling-stopped",
      reason,
      ...(end.kind === "error" && { message: end.message }),
    });
  };

  const describe = async (chatId?: number): Promise<InfoResult> => {
    if (chatId !== undefined) {
      const known = store.knownGroups().find((group) => group.id === chatId);
      try {
        return { kind: "group", group: await telegram.describeGroup(chatId, identity.id) };
      } catch (error) {
        return {
          kind: "group",
          group: known ?? { id: chatId, type: "unknown" },
          error: (error as Error).message,
        };
      }
    }
    const grants = store.grants();
    const label = server.attachedLabel;
    return {
      kind: "bot",
      info: {
        bot: await telegram.describeBot(),
        polling: telegram.polling,
        ...(label !== undefined && { attachedLabel: label }),
        ...(server.attachedDelegation !== undefined && { delegation: server.attachedDelegation }),
        transcription: await transcription.state(),
        retentionMs: bot.retentionMs,
        grants: {
          dm: grants.filter((grant) => grant.dm).length,
          group: grants.filter((grant) => grant.group).length,
        },
        groups: store.knownGroups(),
      },
    };
  };

  const polls = new PollManager({
    telegram,
    store: store.polls,
    isAllowed: (userId) => {
      const access = store.access(bot.ownerId);
      return userId === bot.ownerId || access.dmUsers.has(userId) || access.groupUsers.has(userId);
    },
    notify: (event) => server.notifyAttached(event),
    log,
  });

  const startPolling = (): void =>
    telegram.startPolling(handle, onEnd, async (update) => {
      try {
        await polls.onUpdate(update);
      } catch (error) {
        log(`handling a poll update failed: ${(error as Error).message}`);
      }
    });

  const prune = (): void => {
    const removed = store.pruneBefore(Date.now() - bot.retentionMs);
    if (removed > 0) {
      log(`deleted ${removed} message(s) past the retention period`);
    }
  };
  prune();
  const pruneTimer = setInterval(prune, PRUNE_INTERVAL_MS);
  pruneTimer.unref();

  const burst: ForwardBurst = { ...FORWARD_BURST, ...deps.forwardBurst };
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Waits for the forwards that may still follow the latest instruction in a chat. */
  const awaitBurst = async (chatId: number, threadId?: number): Promise<void> => {
    for (;;) {
      const { lastAt, instructionAt } = store.activity(chatId, threadId);
      const now = Date.now();
      if (instructionAt === undefined || lastAt === undefined) {
        return;
      }
      const deadline = instructionAt + burst.maxMs;
      const quietAt = lastAt + burst.quietMs;
      if (now >= deadline || now >= quietAt) {
        return;
      }
      await sleep(Math.min(quietAt, deadline) - now);
    }
  };

  /** History for the session: unread forwards it returns become read (👀 turns 👌). */
  const readHistory = async (query: HistoryLookup) => {
    if (query.range.kind === "after-instruction") {
      await awaitBurst(query.chatId, query.threadId);
    }
    const page = store.history({ ...query, limit: MAX_HISTORY_MESSAGES });
    const unread = page.messages.filter((message) => message.unread === true).map((m) => m.id);
    for (const messageId of store.markRead(query.chatId, unread)) {
      try {
        await telegram.react(query.chatId, messageId, READ_REACTION);
      } catch (error) {
        log(`marking a forwarded message read failed: ${(error as Error).message}`);
      }
    }
    return page;
  };

  const server = new SidecarServer({
    messenger: {
      // Any answer to a chat ends its "typing…", in every thread.
      send: async (chatId, text, threadId) => {
        typing.stop(chatId);
        await telegram.send(chatId, text, threadId);
      },
    },
    ownerChatId: bot.ownerId,
    canSendTo: (chatId) => store.canReplyTo(chatId, bot.ownerId),
    polling: {
      get active() {
        return telegram.polling;
      },
      async resume() {
        startPolling();
        log("polling resumed on request");
        server.notifyAttached({ type: "polling-resumed" });
      },
    },
    describe,
    polls: {
      create: (spec, chatId) => polls.create(spec, chatId),
      close: (id) => polls.close(id, "session"),
      results: (id) => polls.results(id),
      list: (openOnly) => polls.list(openOnly),
    },
    contacts: (kind, limit) => store.contacts(bot.ownerId, kind, limit),
    history: readHistory,
    historyCount: (query) => store.historyCount(query),
    media: {
      download: (request) => downloadMedia(store, telegram, request),
      send: async (request) => {
        // Sending is an answer, like a text reply: it ends "typing…".
        typing.stop(request.chatId);
        return sendMedia(telegram, request);
      },
    },
    onCommandsChange: (project) => {
      log(`menu: ${Object.keys(project).length} command(s) from the attached session's project`);
      updateMenus();
    },
    transcription: () => transcription.state(),
    idleTimeoutMs: deps.idleTimeoutMs,
    onIdle: deps.onIdle,
    log,
  });

  await server.listen(deps.socketPath);
  updateMenus();
  await menus;
  polls.restore();
  startPolling();
  // Never blocks start-up: a missing environment installs in the background.
  transcription.start().catch((error: unknown) => {
    log(`transcription: ${(error as Error).message}`);
  });

  return {
    server,
    transcription,
    async stop() {
      clearInterval(pruneTimer);
      typing.stopAll();
      polls.stopAll();
      await menus;
      await telegram.stopPolling();
      await server.close();
    },
  };
}
