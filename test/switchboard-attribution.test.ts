import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection } from "../src/shared/client.js";
import type { OwnMessageOutcome, Request, SessionEvent } from "../src/shared/protocol.js";
import {
  type AttributionOption,
  type IncomingMessage,
  type Messenger,
  type OwnMessages,
  type SessionTopics,
  SwitchboardServer,
} from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

const OWNER_CHAT = 1001;
const OTHER_PERSON = 5;
const GENERAL = 1;

interface Sent {
  chatId: number;
  text: string;
  threadId: number | undefined;
  attribution?: string | undefined;
}

/** A messenger with the styled send, as the real one: the attribution comes as an option. */
class FakeMessenger implements Messenger {
  readonly sent: Sent[] = [];

  async send(chatId: number, text: string, threadId: number | undefined): Promise<number[]> {
    this.sent.push({ chatId, text, threadId });
    return [900 + this.sent.length];
  }

  async sendStyled(
    chatId: number,
    text: string,
    threadId: number | undefined,
    extras: AttributionOption,
  ) {
    this.sent.push({ chatId, text, threadId, attribution: extras.attribution });
    return { messageIds: [900 + this.sent.length] };
  }
}

const messages = (events: SessionEvent[]) =>
  events.filter((event): event is Extract<SessionEvent, { type: "message" }> => {
    return event.type === "message";
  });

describe("switchboard: attribution of sessions' posts (docs/design/fan-out.md, step 2)", () => {
  let dir: string;
  let socketPath: string;
  let messenger: FakeMessenger;
  let server: SwitchboardServer;
  let store: MessageStore;
  let edits: (Extract<Request, { type: "edit" }> & AttributionOption)[];
  /** Each identity's own topic in the owner's chat. */
  let topics: Map<string, number>;
  const open: SwitchboardConnection[] = [];

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  /** Attaches a session; with `topic`, it has that own topic in the owner's chat. */
  async function session(id: string, options: { model?: string; topic?: number } = {}) {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: id });
    const reply = await ctl({
      type: "attach",
      sessionId: id,
      identity: { name: id },
      ...(options.model !== undefined && { model: options.model }),
    });
    const identity = reply.identity?.id ?? "";
    if (options.topic !== undefined) {
      topics.set(identity, options.topic);
    }
    return { id, events };
  }

  function owner(text: string, threadId: number): IncomingMessage {
    return {
      text,
      chat: { id: OWNER_CHAT, type: "private", threadId },
      from: { id: OWNER_CHAT, name: "Owner", access: "owner" },
      messageId: 42,
    };
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-attribution-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    messenger = new FakeMessenger();
    edits = [];
    topics = new Map();
    const sessionTopics: SessionTopics = {
      enable: async () => true,
      ensure: async (identity) => topics.get(identity),
      known: (identity) => topics.get(identity),
      identityOf: (threadId) => [...topics].find(([, thread]) => thread === threadId)?.[0],
      status: async () => undefined,
      adopt: (identity, threadId) => {
        topics.set(identity, threadId);
      },
    };
    const ownMessages: OwnMessages = {
      edit: async (_chatId, request): Promise<OwnMessageOutcome> => {
        edits.push(request);
        return { summary: "edited" };
      },
      delete: async () => ({ summary: "deleted" }),
    };
    server = new SwitchboardServer({
      messenger,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT || chatId === OTHER_PERSON,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessionTopics,
      ownMessages,
      sessions: store.sessions,
    });
    await server.listen(socketPath);
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("marks posts outside the session's own topic with its name and model, none in its topic", async () => {
    await session("alpha", { model: "opus-x", topic: 10 });
    // Its own topic (where a send without a thread goes): no line.
    await ctl({ type: "send", sessionId: "alpha", text: "in my topic" });
    expect(messenger.sent.at(-1)).toMatchObject({ threadId: 10, attribution: undefined });
    // General, answering nothing: the name and model.
    await ctl({ type: "send", sessionId: "alpha", text: "notice", threadId: GENERAL });
    expect(messenger.sent.at(-1)).toMatchObject({
      threadId: GENERAL,
      text: "notice",
      attribution: "alpha · opus-x",
    });
    // Another session's topic too.
    await ctl({ type: "send", sessionId: "alpha", text: "hi", threadId: 20 });
    expect(messenger.sent.at(-1)?.attribution).toBe("alpha · opus-x");
  });

  it("says reply for a post where the session was handed a message, once", async () => {
    const a = await session("alpha", { model: "opus-x", topic: 10 });
    await server.deliverMessage(owner("what's up?", GENERAL));
    await vi.waitFor(() => expect(messages(a.events)).toHaveLength(1));
    await ctl({ type: "send", sessionId: "alpha", text: "all good", threadId: GENERAL });
    expect(messenger.sent.at(-1)?.attribution).toBe("alpha · opus-x reply");
    // The next post there answers nothing new.
    await ctl({ type: "send", sessionId: "alpha", text: "also", threadId: GENERAL });
    expect(messenger.sent.at(-1)?.attribution).toBe("alpha · opus-x");
  });

  it("names the session only while its model is unknown, and the new one once it reports it", async () => {
    await session("alpha", { topic: 10 });
    await ctl({ type: "send", sessionId: "alpha", text: "one", threadId: GENERAL });
    expect(messenger.sent.at(-1)?.attribution).toBe("alpha");
    await ctl({ type: "session-model", sessionId: "alpha", model: "sonnet-y" });
    await ctl({ type: "send", sessionId: "alpha", text: "two", threadId: GENERAL });
    expect(messenger.sent.at(-1)?.attribution).toBe("alpha · sonnet-y");
  });

  it("marks answers to the owner's @all", async () => {
    const a = await session("alpha", { model: "opus-x", topic: 10 });
    await session("beta", { topic: 11 });
    await server.deliverMessage(owner("@all roll call", GENERAL));
    await vi.waitFor(() => expect(messages(a.events)).toHaveLength(1));
    const fanOut = messages(a.events)[0]?.fanOut?.id ?? "";
    await ctl({ type: "send", sessionId: "alpha", text: "here", fanOut });
    expect(messenger.sent.at(-1)).toMatchObject({
      threadId: GENERAL,
      attribution: "alpha · opus-x reply",
    });
  });

  it("never marks posts in other people's private chats, nor without session topics", async () => {
    await session("alpha", { model: "opus-x" });
    await ctl({ type: "send", sessionId: "alpha", text: "hello", chatId: OTHER_PERSON });
    expect(messenger.sent.at(-1)?.attribution).toBeUndefined();
    // No own topic (one session, no topics in the owner's chat): no line.
    await ctl({ type: "send", sessionId: "alpha", text: "hello", threadId: GENERAL });
    expect(messenger.sent.at(-1)?.attribution).toBeUndefined();
  });

  it("keeps the line through an edit of the post", async () => {
    await session("alpha", { model: "opus-x", topic: 10 });
    await ctl({ type: "send", sessionId: "alpha", text: "draft", threadId: GENERAL });
    const messageId = 900 + messenger.sent.length;
    await ctl({ type: "edit", sessionId: "alpha", messageId, text: "final" });
    expect(edits.at(-1)).toMatchObject({ text: "final", attribution: "alpha · opus-x" });
    // A post without one is edited as it is.
    await ctl({ type: "send", sessionId: "alpha", text: "mine" });
    await ctl({
      type: "edit",
      sessionId: "alpha",
      messageId: 900 + messenger.sent.length,
      text: "x",
    });
    expect(edits.at(-1)?.attribution).toBeUndefined();
  });

  it("refuses a model report from a session that is not attached", async () => {
    await expect(
      ctl({ type: "session-model", sessionId: "nobody", model: "opus-x" }),
    ).rejects.toThrow(/not attached/);
  });
});
