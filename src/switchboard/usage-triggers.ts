import type { MessagePayload, RoutedEvent, SenderRef } from "../shared/protocol.js";
import type { WorkAttribution } from "../shared/session-trust.js";
import {
  MAX_TRIGGER_ID,
  type MeterWork,
  UNKNOWN_TRIGGER,
  type UsageTrigger,
} from "../shared/usage-trigger.js";
import type { PeopleLookup } from "./work-attribution.js";

/**
 * What started a session's metered work (docs/metering.md#what-started-it):
 * the switchboard looks at each event it delivers to a session, as it does for
 * whom the work is for (work-attribution.ts), and a meter the session sends is
 * put down to the latest event that started work. A message the session holds
 * while it is in a turn (queued-messages) starts nothing until it is released.
 * Side work the plugin meters on its own (a recap, an inline pick, a role
 * pick, an edit judged) is put down to the latest such event instead. Pure.
 */

/** How an event delivered to a session bears on its metered work. */
export interface TriggerStart {
  trigger: UsageTrigger;
  /** The side work it is for: it starts no work of the session's own. */
  side?: Exclude<MeterWork, "recap">;
  /** The messages it hands over (`chat:message`), so holding them takes it back. */
  keys?: string[];
}

/** The key of a message, as queue requests name it. */
export function messageKey(chatId: number, messageId: number): string {
  return `${chatId}:${messageId}`;
}

function cut(id: string): string {
  return id.length > MAX_TRIGGER_ID ? id.slice(0, MAX_TRIGGER_ID) : id;
}

/** Where an event came from, where it says: its chat and topic. */
function place(chatId: unknown, threadId?: unknown): Pick<UsageTrigger, "chatId" | "threadId"> {
  return {
    ...(typeof chatId === "number" && Number.isSafeInteger(chatId) && { chatId }),
    ...(typeof chatId === "number" &&
      typeof threadId === "number" &&
      Number.isSafeInteger(threadId) && { threadId }),
  };
}

/** A person as a trigger: the owner, a creator, or anyone else. */
function personTrigger(id: number | undefined, people: PeopleLookup): UsageTrigger {
  if (typeof id !== "number") {
    return { kind: "unknown" };
  }
  if (id === people.ownerId) {
    return { kind: "owner", user: id };
  }
  return { kind: people.isCreator(id) ? "creator" : "user", user: id };
}

function senderTrigger(ref: SenderRef | undefined, people: PeopleLookup): UsageTrigger {
  if (ref?.peer === true) {
    return { kind: "peer-bot", id: String(ref.id) };
  }
  return personTrigger(ref?.id, people);
}

/** The person behind another session's work, as the switchboard stamped it. */
function personBehind(attribution: WorkAttribution | undefined): Pick<UsageTrigger, "user"> {
  return attribution?.kind === "person" ? { user: attribution.id } : {};
}

function messageStart(message: MessagePayload, people: PeopleLookup): TriggerStart {
  return {
    trigger: {
      ...senderTrigger(message.from, people),
      ...place(message.chat?.id, message.chat?.threadId),
    },
    ...(message.messageId !== undefined &&
      message.chat !== undefined && { keys: [messageKey(message.chat.id, message.messageId)] }),
  };
}

/**
 * What an event delivered to a session does to its metered work: a trigger
 * that starts work, one that starts side work only (`side`), or undefined
 * when it starts nothing (a notice, a plugin's own request, a role's
 * collected answers). Never reads message text.
 */
export function triggerOf(event: RoutedEvent, people: PeopleLookup): TriggerStart | undefined {
  switch (event.type) {
    case "message":
      return messageStart(event, people);
    case "held-messages": {
      // Read as a whole: the latest of them is the instruction they end with.
      const last = event.messages?.at(-1);
      if (last === undefined) {
        return undefined;
      }
      const keys = event.messages.flatMap((message) =>
        message.messageId === undefined || message.chat === undefined
          ? []
          : [messageKey(message.chat.id, message.messageId)],
      );
      return { trigger: messageStart(last, people).trigger, keys };
    }
    case "message-edit":
      // Judged by the plugin's small model first: side work until it is passed on.
      return { trigger: messageStart(event.message, people).trigger, side: "message-edit" };
    case "session-message": {
      if (event.collected !== undefined) {
        return undefined;
      }
      const behind = personBehind(event.attribution);
      if (event.role !== undefined) {
        return { trigger: { kind: "role", id: cut(event.role), ...behind } };
      }
      if (event.multicast !== undefined) {
        return { trigger: { kind: "multicast", id: cut(event.multicast.target), ...behind } };
      }
      return { trigger: { kind: "session", id: cut(event.from.name), ...behind } };
    }
    case "poll-vote":
      return {
        trigger: {
          ...senderTrigger(event.voter, people),
          ...place(event.poll.chatId, event.poll.threadId),
        },
      };
    case "reaction":
      return {
        trigger: {
          ...(event.user === undefined
            ? { kind: "telegram", id: "reaction" }
            : senderTrigger(event.user, people)),
          ...place(event.chatId),
        },
      };
    case "button-press":
      return {
        trigger: { ...senderTrigger(event.user, people), ...place(event.chatId, event.threadId) },
      };
    case "users-shared":
      return { trigger: { ...senderTrigger(event.user, people), ...place(event.chatId) } };
    case "widget-query":
      return { trigger: senderTrigger(event.user, people) };
    case "app-request":
      return {
        trigger: { kind: "app", id: cut(event.app.id), ...personUser(event.user?.id) },
      };
    case "command-request":
      if (event.side === true) {
        // An extension's side task: put down to the extension, never to what the session works on.
        return { trigger: { kind: "command", id: cut(event.command) }, side: "extension" };
      }
      return {
        trigger: {
          kind: "command",
          id: cut(event.command),
          ...personUser(event.user?.id),
          ...place(event.chat?.id, event.thread),
        },
      };
    case "inline-discover":
      return { trigger: { kind: "inline" }, side: "inline-discover" };
    case "role-pick":
      return { trigger: { kind: "role", id: cut(event.role) }, side: "role-pick" };
    case "welcome-request":
      return { trigger: { ...personTrigger(event.joiner?.id, people), ...place(event.chatId) } };
    case "guard-request":
      return { trigger: { ...personTrigger(event.applicant?.id, people), ...place(event.chatId) } };
    case "join-request":
      return { trigger: { ...senderTrigger(event.user, people), ...place(event.chatId) } };
    case "member-change":
      return {
        trigger: { ...senderTrigger(event.by ?? event.user, people), ...place(event.chatId) },
      };
    case "bot-membership":
      return {
        trigger: {
          ...(event.by === undefined
            ? { kind: "telegram", id: "bot-membership" }
            : personTrigger(event.by.id, people)),
          ...place(event.chatId),
        },
      };
    case "topic-watch-event":
      return {
        trigger: {
          ...(event.by === undefined
            ? { kind: "telegram", id: "topic" }
            : personTrigger(event.by.id, people)),
          ...place(event.chatId, event.threadId),
        },
      };
    case "managed-bot":
      return { trigger: { kind: "telegram", id: "managed-bot" } };
    case "watch-event":
      return {
        trigger: { kind: "watch", id: cut(`${event.watch.source}:${event.watch.target}`) },
      };
    case "watch-backlog":
      return { trigger: { kind: "watch" } };
    case "poll-closed":
      return {
        trigger: {
          kind: "telegram",
          id: "poll-closed",
          ...place(event.poll?.chatId, event.poll?.threadId),
        },
      };
    case "timer":
      return { trigger: { kind: "timer", id: cut(event.id) } };
    case "image-result":
      // What started the call: the work after its result is metered to the same.
      return event.trigger === undefined ? undefined : { trigger: event.trigger };
    default:
      return undefined;
  }
}

/** The person behind an app's or a command's request (owner, creator or not: the kind says what). */
function personUser(id: number | undefined): Pick<UsageTrigger, "user"> {
  return typeof id === "number" && Number.isSafeInteger(id) ? { user: id } : {};
}

/** At most this many work starts kept per session (the latest win). */
const MAX_STACK = 16;
/** At most this many handed-over messages remembered per session, for their release. */
const MAX_KEYS = 64;
/** At most this many sessions tracked (the least recently active go). */
const MAX_SESSIONS = 256;

interface SessionTriggers {
  /** Work starts, oldest first; the last is what the session works on. */
  stack: { trigger: UsageTrigger; keys?: string[] }[];
  /** Handed-over messages' triggers, by key, for their release. */
  byKey: Map<string, UsageTrigger>;
  /** The latest side work's trigger, by kind of work. */
  side: Map<string, UsageTrigger>;
}

/**
 * The triggers of each session's work, as the switchboard delivered it.
 * Bounded: a few starts and messages per session, a few hundred sessions.
 */
export class UsageTriggers {
  readonly #sessions = new Map<string, SessionTriggers>();

  #of(sessionId: string): SessionTriggers {
    let entry = this.#sessions.get(sessionId);
    if (entry === undefined) {
      entry = { stack: [], byKey: new Map(), side: new Map() };
    } else {
      this.#sessions.delete(sessionId);
    }
    this.#sessions.set(sessionId, entry);
    while (this.#sessions.size > MAX_SESSIONS) {
      const oldest = this.#sessions.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#sessions.delete(oldest);
    }
    return entry;
  }

  /** An event was delivered to a session: what it starts, if anything. */
  delivered(sessionId: string, start: TriggerStart | undefined): void {
    if (start === undefined) {
      return;
    }
    const entry = this.#of(sessionId);
    if (start.side !== undefined) {
      entry.side.set(start.side, start.trigger);
      return;
    }
    entry.stack.push({
      trigger: start.trigger,
      ...(start.keys !== undefined && { keys: start.keys }),
    });
    if (entry.stack.length > MAX_STACK) {
      entry.stack.splice(0, entry.stack.length - MAX_STACK);
    }
    for (const key of start.keys ?? []) {
      entry.byKey.delete(key);
      entry.byKey.set(key, start.trigger);
    }
    while (entry.byKey.size > MAX_KEYS) {
      const oldest = entry.byKey.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      entry.byKey.delete(oldest);
    }
  }

  /**
   * The session holds these messages while it is in a turn: they start
   * nothing yet, and the work goes on being what came before them.
   */
  held(sessionId: string, keys: readonly string[]): void {
    const entry = this.#sessions.get(sessionId);
    if (entry === undefined || keys.length === 0) {
      return;
    }
    const held = new Set(keys);
    entry.stack = entry.stack.filter(
      (start) => start.keys === undefined || !start.keys.every((key) => held.has(key)),
    );
  }

  /** The session gives these held messages to the model now: they start its work. */
  released(sessionId: string, keys: readonly string[]): void {
    const entry = this.#sessions.get(sessionId);
    if (entry === undefined) {
      return;
    }
    for (const key of keys) {
      const trigger = entry.byKey.get(key);
      if (trigger !== undefined) {
        entry.stack.push({ trigger, keys: [key] });
      }
    }
    if (entry.stack.length > MAX_STACK) {
      entry.stack.splice(0, entry.stack.length - MAX_STACK);
    }
  }

  /** What started the work a meter is for: its side work's, the runner's, or the latest start. */
  of(sessionId: string, work?: MeterWork): UsageTrigger {
    if (work === "recap") {
      return { kind: "runner", id: "recap" };
    }
    const entry = this.#sessions.get(sessionId);
    if (work !== undefined) {
      return entry?.side.get(work) ?? UNKNOWN_TRIGGER;
    }
    return entry?.stack.at(-1)?.trigger ?? UNKNOWN_TRIGGER;
  }

  /** A session gone for good: nothing kept for it. */
  forget(sessionId: string): void {
    this.#sessions.delete(sessionId);
  }
}
