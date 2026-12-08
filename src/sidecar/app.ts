import type { BotConfig, CommandConfig } from "../shared/config.js";
import {
  type InfoResult,
  MAX_HISTORY_MESSAGES,
  type PollingStopReason,
} from "../shared/protocol.js";
import { answerCommand, RECENT_FORWARD_MS } from "./commands.js";
import { mediaOf, toDescription } from "./media.js";
import { downloadMedia, sendMedia } from "./media-service.js";
import { PollManager } from "./polls.js";
import {
  BOT_COMMANDS,
  REFUSAL,
  route,
  senderName,
  type TgMessage,
  type UserCommand,
} from "./routing.js";
import { SidecarServer } from "./server.js";
import type { MessageStore } from "./store.js";
import type { MenuCommand, PollingEnd, TelegramPort } from "./telegram.js";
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
  /** Forward grouping timings (tests shorten them); defaults to {@link FORWARD_GROUPING}. */
  forwardGrouping?: Partial<ForwardGrouping>;
  /** The clock, in ms since epoch (tests set it). */
  now?: () => number;
}

/**
 * How forwarded messages are attached to the message they go with.
 *
 * Forwarded with a comment, Telegram sends the comment first and then each
 * forwarded message, as separate updates with consecutive message ids and
 * the same `date` (whole seconds), some 50-150 ms apart. So a message for the
 * session waits while such forwards keep coming, and they are attached to
 * it. Forwards sent first and the instruction typed after them are attached
 * when they are recent.
 */
export interface ForwardGrouping {
  /** Deliver once no forward of the group arrived for this long. */
  idleMs: number;
  /** Deliver after this long at most, however many forwards keep coming. */
  maxMs: number;
  /**
   * Earlier forwards (sent before the instruction) are attached only if they
   * arrived this recently; older ones stay collected and readable in history.
   */
  recentMs: number;
}

export const FORWARD_GROUPING: ForwardGrouping = {
  idleMs: 700,
  maxMs: 5000,
  recentMs: 2 * 60 * 1000,
};

/** A message routed to the session, waiting for forwarded messages sent with it. */
interface Pending {
  message: TgMessage;
  decision: { text: string; command?: UserCommand | undefined };
  /** Forwarded messages attached to it (Telegram ids, oldest first). */
  forwarded: number[];
  /** The message id the next forward of the group must have. */
  nextId: number;
  /** When it started waiting. */
  since: number;
  timer: NodeJS.Timeout;
}

export interface Sidecar {
  server: SidecarServer;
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
    const row = store.record(message, decision, now());
    // Anything but a forward ends a group waiting in this chat: deliver it first.
    if (decision.action !== "collect") {
      await flush(chatKey(message));
    }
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
      // Sent with a message that is still waiting (same second, next id): attach
      // it and wait a little longer. Any other forward ends that group.
      const key = chatKey(message);
      const pending = pendingByChat.get(key);
      if (pending !== undefined) {
        if (message.date === pending.message.date && message.message_id === pending.nextId) {
          pending.forwarded.push(message.message_id);
          pending.nextId++;
          clearTimeout(pending.timer);
          pending.timer = setTimeout(
            () => void flush(key),
            Math.max(0, Math.min(grouping.idleMs, pending.since + grouping.maxMs - now())),
          );
        } else {
          await flush(key);
        }
      }
      return;
    }
    if (decision.action === "refuse") {
      log(`refused a private message from user ${message.from?.id}`);
      await telegram.send(message.chat.id, REFUSAL, threadOf(message));
      return;
    }
    const { chat } = message;
    if (decision.action !== "forward" || chat.type === "channel") {
      return;
    }
    // A message in this chat still waiting goes first; this one waits in its place.
    await flush(chatKey(message));
    const key = chatKey(message);
    const at = now();
    pendingByChat.set(key, {
      message,
      decision,
      forwarded: store.collectedIds(chat.id, row, at - grouping.recentMs),
      nextId: message.message_id + 1,
      since: at,
      timer: setTimeout(() => void flush(key), grouping.idleMs),
    });
  };

  // Messages for the session wait briefly, per chat (and thread), so that
  // forwarded messages sent with them are attached instead of left behind.
  const grouping: ForwardGrouping = { ...FORWARD_GROUPING, ...deps.forwardGrouping };
  const now = deps.now ?? Date.now;
  const pendingByChat = new Map<string, Pending>();
  const chatKey = (message: TgMessage): string => `${message.chat.id}:${threadOf(message) ?? ""}`;

  const flush = async (key: string): Promise<void> => {
    const pending = pendingByChat.get(key);
    if (pending === undefined) {
      return;
    }
    pendingByChat.delete(key);
    clearTimeout(pending.timer);
    await deliver(pending);
  };

  const deliver = async ({ message, decision, forwarded }: Pending): Promise<void> => {
    const { chat, from } = message;
    if (chat.type === "channel") {
      return;
    }
    const name = senderName(from);
    const threadId = threadOf(message);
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
      ...(forwarded.length > 0 && { forwarded }),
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
    history: (query) => store.history({ ...query, limit: MAX_HISTORY_MESSAGES }),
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
    idleTimeoutMs: deps.idleTimeoutMs,
    onIdle: deps.onIdle,
    log,
  });

  await server.listen(deps.socketPath);
  updateMenus();
  await menus;
  polls.restore();
  startPolling();

  return {
    server,
    async stop() {
      clearInterval(pruneTimer);
      for (const key of [...pendingByChat.keys()]) {
        await flush(key);
      }
      typing.stopAll();
      polls.stopAll();
      await menus;
      await telegram.stopPolling();
      await server.close();
    },
  };
}
