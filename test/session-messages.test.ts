import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SidecarConnection, SidecarError } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { type Messenger, SidecarServer } from "../src/sidecar/server.js";
import { SESSION_MESSAGE_LIMIT } from "../src/sidecar/session-messages.js";
import { MessageStore } from "../src/sidecar/store.js";

/**
 * Messages between a bot's sessions (#225, step 11): a session names another
 * by identity or name; the sidecar delivers it as an event, or holds it while
 * the other is away.
 */

const OWNER_CHAT = 1001;

class Quiet implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

interface Session {
  bridge: SidecarConnection;
  events: SessionEvent[];
  identity: string;
}

describe("sidecar IPC: messages between sessions (#225, step 11)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let server: SidecarServer;
  const open: SidecarConnection[] = [];

  async function ctl(body: Parameters<SidecarConnection["request"]>[0]): Promise<Reply> {
    const connection = await SidecarConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  async function refusal(promise: Promise<Reply>): Promise<{ code: string; message: string }> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof SidecarError) {
        return { code: error.code, message: error.message };
      }
      throw error;
    }
    return { code: "accepted", message: "" };
  }

  async function attach(sessionId: string, name: string, id?: string): Promise<Session> {
    const bridge = await SidecarConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId, label: `project-${sessionId}` });
    const reply = await ctl({
      type: "attach",
      sessionId,
      identity: { ...(id !== undefined && { id }), name, project: `/work/${name}`, host: "box" },
    });
    return { bridge, events, identity: reply.identity?.id ?? "" };
  }

  const messages = (session: Session) =>
    session.events.filter(
      (event): event is Extract<SessionEvent, { type: "session-message" }> =>
        event.type === "session-message",
    );

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-peers-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    server = new SidecarServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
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

  it("delivers a message by name, with who sent it, and the answer by identity", async () => {
    const a = await attach("a", "teleclaude");
    const b = await attach("b", "poc");
    const sent = await ctl({ type: "session-send", sessionId: "a", to: "POC", text: "hi" });
    expect(sent.sessionSend).toEqual({
      status: "delivered",
      to: { identity: b.identity, name: "poc" },
    });
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    expect(messages(b)[0]).toMatchObject({
      text: "hi",
      from: { identity: a.identity, name: "teleclaude", project: "/work/teleclaude", host: "box" },
    });
    expect(messages(b)[0]?.from.otherUser).toBeUndefined();
    expect(messages(b)[0]?.held).toBeUndefined();

    await ctl({ type: "session-send", sessionId: "b", to: a.identity, text: "hello back" });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    expect(messages(a)[0]).toMatchObject({ text: "hello back", from: { name: "poc" } });
  });

  it("refuses an unknown name, listing the sessions, and the sender itself", async () => {
    await attach("a", "teleclaude");
    const b = await attach("b", "poc");
    const c = await attach("c", "poc");
    const unknown = await refusal(
      ctl({ type: "session-send", sessionId: "a", to: "nobody", text: "x" }),
    );
    expect(unknown.code).toBe("session-send-failed");
    expect(unknown.message).toContain(`poc (${b.identity})`);
    expect(unknown.message).not.toContain("teleclaude (");

    // Attached sessions' names are unique (#231): the second poc is poc-2.
    expect(unknown.message).toContain(`poc-2 (${c.identity})`);
    const first = await ctl({ type: "session-send", sessionId: "a", to: "poc", text: "x" });
    expect(first.sessionSend?.to).toEqual({ identity: b.identity, name: "poc" });

    const self = await refusal(
      ctl({ type: "session-send", sessionId: "a", to: "teleclaude", text: "x" }),
    );
    expect(self.message).toMatch(/itself/);
  });

  it("refuses a session that is not attached", async () => {
    await attach("a", "teleclaude");
    const bridge = await SidecarConnection.connect(socketPath);
    open.push(bridge);
    await bridge.request({ type: "register", sessionId: "z", label: "loose" });
    expect(
      (await refusal(ctl({ type: "session-send", sessionId: "z", to: "teleclaude", text: "x" })))
        .code,
    ).toBe("not-attached");
  });

  it("holds a message for a session that is away and delivers it when it comes back", async () => {
    await attach("a", "teleclaude");
    const b = await attach("b", "poc");
    b.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(1));

    // Away: by identity (no topic of its own to name it by).
    const refused = await refusal(
      ctl({ type: "session-send", sessionId: "a", to: b.identity, text: "x", hold: false }),
    );
    expect(refused.code).toBe("session-send-failed");
    expect(refused.message).toMatch(/away/);
    const held = await ctl({ type: "session-send", sessionId: "a", to: b.identity, text: "later" });
    expect(held.sessionSend).toEqual({
      status: "held",
      to: { identity: b.identity, name: "poc" },
    });

    const back = await attach("b2", "poc", b.identity);
    expect(back.identity).toBe(b.identity);
    await vi.waitFor(() => expect(messages(back)).toHaveLength(1));
    expect(messages(back)[0]).toMatchObject({ text: "later", held: true });
    // Taken, not delivered again.
    expect(store.sessions.takeHeld(b.identity)).toEqual([]);
  });

  it("limits how many messages a session sends others in a short time", async () => {
    await attach("a", "teleclaude");
    const b = await attach("b", "poc");
    for (let i = 0; i < SESSION_MESSAGE_LIMIT; i++) {
      await ctl({ type: "session-send", sessionId: "a", to: "poc", text: `n${i}` });
    }
    const over = await refusal(ctl({ type: "session-send", sessionId: "a", to: "poc", text: "x" }));
    expect(over.code).toBe("rate-limited");
    expect(over.message).toMatch(/ask the owner/);
    await vi.waitFor(() => expect(messages(b)).toHaveLength(SESSION_MESSAGE_LIMIT));
    // The other session still may answer.
    await ctl({ type: "session-send", sessionId: "b", to: "teleclaude", text: "stop" });
  });
});
