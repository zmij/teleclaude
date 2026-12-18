import { describe, expect, it } from "vitest";
import type { MessagePayload, RoutedEvent } from "../shared/protocol.js";
import { messageKey, triggerOf, UsageTriggers } from "./usage-triggers.js";

const OWNER = 1;
const CREATOR = 7;
const people = { ownerId: OWNER, isCreator: (id: number) => id === CREATOR };

const message = (from: number, messageId: number, chatId = from, threadId?: number) =>
  ({
    text: "never read",
    chat: { id: chatId, type: chatId > 0 ? "private" : "supergroup", threadId },
    from: { id: from },
    messageId,
  }) as MessagePayload;

const deliver = (from: number, messageId: number, chatId = from, threadId?: number): RoutedEvent =>
  ({ type: "message", ...message(from, messageId, chatId, threadId) }) as RoutedEvent;

describe("triggerOf", () => {
  it("tells the owner, creators and other people apart, with their chat and topic", () => {
    expect(triggerOf(deliver(OWNER, 5), people)).toEqual({
      trigger: { kind: "owner", user: OWNER, chatId: OWNER },
      keys: [messageKey(OWNER, 5)],
    });
    expect(triggerOf(deliver(CREATOR, 6, -100, 4), people)?.trigger).toEqual({
      kind: "creator",
      user: CREATOR,
      chatId: -100,
      threadId: 4,
    });
    expect(triggerOf(deliver(42, 7), people)?.trigger).toEqual({
      kind: "user",
      user: 42,
      chatId: 42,
    });
    const peer = {
      type: "message",
      ...message(99, 8, -100),
      from: { id: 99, peer: true },
    } as RoutedEvent;
    expect(triggerOf(peer, people)?.trigger).toEqual({ kind: "peer-bot", id: "99", chatId: -100 });
  });

  it("reads held messages as a whole: the latest is what starts the work", () => {
    const held = {
      type: "held-messages",
      messages: [message(OWNER, 1), message(42, 2)],
    } as RoutedEvent;
    expect(triggerOf(held, people)).toEqual({
      trigger: { kind: "user", user: 42, chatId: 42 },
      keys: [messageKey(OWNER, 1), messageKey(42, 2)],
    });
  });

  it("puts another session's work down to the role, multicast or session, with its person", () => {
    const from = { identity: "id-a", name: "alpha" };
    const base = { type: "session-message", from, text: "never read", sentAt: 0 };
    const person = { kind: "person", id: CREATOR, access: "both", creator: true } as const;
    expect(triggerOf({ ...base, attribution: person } as RoutedEvent, people)?.trigger).toEqual({
      kind: "session",
      id: "alpha",
      user: CREATOR,
    });
    expect(triggerOf({ ...base, role: "coder" } as RoutedEvent, people)?.trigger).toEqual({
      kind: "role",
      id: "coder",
    });
    const multicast = { id: "m1", target: "@all", recipients: [], skipped: [] };
    expect(triggerOf({ ...base, multicast } as RoutedEvent, people)?.trigger).toEqual({
      kind: "multicast",
      id: "@all",
    });
    const collected = { ...base, collected: { role: "coder", line: "2 answered" } };
    expect(triggerOf(collected as RoutedEvent, people)).toBeUndefined();
  });

  it("names timers, watches, apps and commands", () => {
    expect(triggerOf({ type: "timer", id: "tm-0a" } as RoutedEvent, people)?.trigger).toEqual({
      kind: "timer",
      id: "tm-0a",
    });
    const watch = {
      type: "watch-event",
      watch: { source: "github", target: "o/r", route: "agent" },
      event: {},
    };
    expect(triggerOf(watch as RoutedEvent, people)?.trigger).toEqual({
      kind: "watch",
      id: "github:o/r",
    });
    const app = { type: "app-request", app: { id: "board" }, user: { id: 42, access: "dm" } };
    expect(triggerOf(app as RoutedEvent, people)?.trigger).toEqual({
      kind: "app",
      id: "board",
      user: 42,
    });
    const command = {
      type: "command-request",
      command: "deploy",
      chat: { id: -100, type: "supergroup" },
      thread: 3,
      user: { id: OWNER, access: "owner" },
    };
    expect(triggerOf(command as RoutedEvent, people)?.trigger).toEqual({
      kind: "command",
      id: "deploy",
      user: OWNER,
      chatId: -100,
      threadId: 3,
    });
    const closed = { type: "poll-closed", poll: { chatId: -100 } };
    expect(triggerOf(closed as RoutedEvent, people)?.trigger).toEqual({
      kind: "telegram",
      id: "poll-closed",
      chatId: -100,
    });
  });

  it("marks side work, and starts nothing for notices", () => {
    expect(triggerOf({ type: "inline-discover" } as RoutedEvent, people)).toEqual({
      trigger: { kind: "inline" },
      side: "inline-discover",
    });
    const pick = { type: "role-pick", role: "coder" } as RoutedEvent;
    expect(triggerOf(pick, people)?.side).toBe("role-pick");
    const edit = { type: "message-edit", message: message(42, 3) } as RoutedEvent;
    expect(triggerOf(edit, people)).toEqual({
      trigger: { kind: "user", user: 42, chatId: 42 },
      side: "message-edit",
    });
    expect(triggerOf({ type: "attached" } as RoutedEvent, people)).toBeUndefined();
    const side = { type: "command-request", command: "knowledge", side: true, user: { id: OWNER } };
    expect(triggerOf(side as unknown as RoutedEvent, people)).toEqual({
      trigger: { kind: "command", id: "knowledge" },
      side: "extension",
    });
  });
});

describe("UsageTriggers", () => {
  const start = (event: RoutedEvent) => triggerOf(event, people);

  it("puts work down to the latest start, and to unknown before any", () => {
    const triggers = new UsageTriggers();
    expect(triggers.of("s")).toEqual({ kind: "unknown" });
    triggers.delivered("s", start(deliver(OWNER, 1)));
    triggers.delivered("s", start({ type: "timer", id: "tm-1" } as RoutedEvent));
    expect(triggers.of("s")).toEqual({ kind: "timer", id: "tm-1" });
    expect(triggers.of("other")).toEqual({ kind: "unknown" });
  });

  it("leaves a held message out until it is released", () => {
    const triggers = new UsageTriggers();
    triggers.delivered("s", start(deliver(OWNER, 1)));
    triggers.delivered("s", start(deliver(42, 2)));
    triggers.delivered("s", start(deliver(CREATOR, 3)));
    triggers.held("s", [messageKey(42, 2), messageKey(CREATOR, 3)]);
    expect(triggers.of("s").kind).toBe("owner");
    triggers.released("s", [messageKey(42, 2)]);
    expect(triggers.of("s")).toEqual({ kind: "user", user: 42, chatId: 42 });
    triggers.released("s", [messageKey(5, 5)]);
    expect(triggers.of("s").kind).toBe("user");
  });

  it("keeps side work apart from the session's own", () => {
    const triggers = new UsageTriggers();
    triggers.delivered("s", start(deliver(OWNER, 1)));
    triggers.delivered("s", start({ type: "role-pick", role: "coder" } as RoutedEvent));
    expect(triggers.of("s").kind).toBe("owner");
    expect(triggers.of("s", "role-pick")).toEqual({ kind: "role", id: "coder" });
    expect(triggers.of("s", "inline-discover")).toEqual({ kind: "unknown" });
    expect(triggers.of("s", "recap")).toEqual({ kind: "runner", id: "recap" });
    triggers.forget("s");
    expect(triggers.of("s")).toEqual({ kind: "unknown" });
  });
});
