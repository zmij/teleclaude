import type { BotConfig } from "../shared/config.js";
import type { PollingStopReason } from "../shared/protocol.js";
import {
  BOT_COMMANDS,
  type BotCommand,
  REFUSAL,
  route,
  senderName,
  type TgMessage,
} from "./routing.js";
import { SidecarServer } from "./server.js";
import type { MessageStore } from "./store.js";
import type { PollingEnd, TelegramPort } from "./telegram.js";

/**
 * The thread to answer in: set only for topic messages (forum topics and
 * private-chat threads), since Telegram rejects a thread id elsewhere.
 */
export function threadOf(message: TgMessage): number | undefined {
  return message.is_topic_message ? message.message_thread_id : undefined;
}

export interface SidecarDeps {
  bot: BotConfig;
  telegram: TelegramPort;
  store: MessageStore;
  socketPath: string;
  idleTimeoutMs: number;
  /** Called when the sidecar has been idle long enough to exit. */
  onIdle: () => void;
  log: (line: string) => void;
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

  const handle = async (message: TgMessage): Promise<void> => {
    const decision = route(message, identity, store.access(bot.ownerId));
    store.record(message, decision);
    if (decision.action === "ignore" && message.chat.type !== "private") {
      // Entity types only, never text: enough to see why a mention was not recognised.
      const entities = (message.entities ?? message.caption_entities ?? []).map((e) => e.type);
      log(
        `ignored a ${message.chat.type} message (${decision.reason}); entities: [${entities.join(", ")}]`,
      );
    }
    if (decision.action === "command") {
      await telegram.send(message.chat.id, answerCommand(decision.command), threadOf(message));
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
    await server.deliverMessage({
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
    });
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

  const answerCommand = (command: BotCommand): string => {
    switch (command) {
      case "status": {
        const label = server.attachedLabel;
        return label === undefined
          ? "No Claude session is connected."
          : `Connected to Claude session: ${label}`;
      }
    }
  };

  const startPolling = (): void => telegram.startPolling(handle, onEnd);

  const server = new SidecarServer({
    messenger: telegram,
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
    idleTimeoutMs: deps.idleTimeoutMs,
    onIdle: deps.onIdle,
    log,
  });

  await server.listen(deps.socketPath);
  try {
    await telegram.setCommands(
      Object.entries(BOT_COMMANDS).map(([command, description]) => ({ command, description })),
    );
  } catch (error) {
    log(`publishing the bot's commands failed: ${(error as Error).message}`);
  }
  startPolling();

  return {
    server,
    async stop() {
      await telegram.stopPolling();
      await server.close();
    },
  };
}
