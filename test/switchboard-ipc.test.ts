import { mkdtemp, rm, stat } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import { ChannelError } from "../src/shared/extension-channel.js";
import { isUuid } from "../src/shared/identity.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import type { RoleDefinition } from "../src/shared/roles.js";
import type { BusinessMessageEvent, SecretaryHistoryPage } from "../src/shared/secretary.js";
import { type SpanRecord, type TraceContext, Tracer } from "../src/shared/telemetry/traces.js";
import {
  type DraftRequest,
  frontDeskLimitWarning,
  GoneTopicError,
  HANDOFF_WINDOW_MS,
  type IncomingMessage,
  type Messenger,
  NO_SESSION_REPLY,
  offlineReply,
  type PollingControl,
  type SessionTopics,
  SwitchboardServer,
  statusTopicName,
} from "../src/switchboard/server.js";

describe("statusTopicName", () => {
  it("puts the status mark after the name, within Telegram's 128 characters", () => {
    expect(statusTopicName("waiting", "project")).toBe("project ⏳");
    const long = statusTopicName("offline", "x".repeat(200));
    expect(Array.from(long)).toHaveLength(128);
    expect(long.endsWith("x 🔴")).toBe(true);
  });
});

import { MessageStore } from "../src/switchboard/store.js";
import { SwitchboardTelemetry } from "../src/switchboard/telemetry.js";

const OWNER_CHAT = 1001;
const GROUP_CHAT = -100500;
const STRANGER = 4242;

/** Records what the switchboard sends over Telegram. */
class FakeOwner implements Messenger {
  /** Texts sent to the owner's private chat. */
  readonly sent: string[] = [];
  /** Everything sent, to any chat. */
  readonly all: { chatId: number; text: string; threadId?: number; replyTo?: number }[] = [];
  failNext = false;
  /** Errors the next sends throw, in order (Telegram's, as grammY gives them). */
  readonly failures: unknown[] = [];

  async send(
    chatId: number,
    text: string,
    threadId?: number,
    _from?: "session" | "switchboard",
    extras?: { replyTo?: number },
  ): Promise<number[]> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("telegram is down");
    }
    const failure = this.failures.shift();
    if (failure !== undefined) {
      throw failure;
    }
    this.all.push({
      chatId,
      text,
      ...(threadId !== undefined && { threadId }),
      ...(extras?.replyTo !== undefined && { replyTo: extras.replyTo }),
    });
    if (chatId === OWNER_CHAT) {
      this.sent.push(text);
    }
    return [this.all.length];
  }
}

/** A forwarded message from the owner's private chat (or another chat). */
function incoming(text: string, chatId = OWNER_CHAT): IncomingMessage {
  return {
    text,
    chat: chatId === OWNER_CHAT ? { id: chatId, type: "private" } : { id: chatId, type: "group" },
    from: { id: OWNER_CHAT, name: "Owner" },
  };
}

const messageEvent = (text: string, chatId = OWNER_CHAT): SessionEvent => ({
  type: "message",
  ...incoming(text, chatId),
});

/** A simulated plugin instance: a registered bridge connection collecting events. */
interface Session {
  id: string;
  bridge: SwitchboardConnection;
  events: SessionEvent[];
}

describe("switchboard IPC with several sessions", () => {
  let dir: string;
  let socketPath: string;
  let owner: FakeOwner;
  let server: SwitchboardServer;
  let shutdowns: string[];
  let allowedChats: Set<number>;
  let polling: PollingControl & { active: boolean; resumes: number; failResume: boolean };
  const open: SwitchboardConnection[] = [];

  async function startServer(): Promise<void> {
    server = new SwitchboardServer({
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT || allowedChats.has(chatId),
      polling,
      onShutdown: (by) => shutdowns.push(by),
    });
    await server.listen(socketPath);
  }

  async function session(id: string): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return { id, bridge, events };
  }

  /** A one-shot ctl request on its own connection, as the plugin's commands do it. */
  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ipc-"));
    socketPath = path.join(dir, "bot.sock");
    owner = new FakeOwner();
    shutdowns = [];
    allowedChats = new Set();
    polling = {
      active: true,
      resumes: 0,
      failResume: false,
      async resume() {
        if (this.failResume) {
          throw new Error("still conflicting");
        }
        this.resumes++;
        this.active = true;
      },
    };
    await startServer();
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it.skipIf(process.platform === "win32")("creates a socket only its owner can use", async () => {
    expect((await stat(socketPath)).mode & 0o777).toBe(0o600);
  });

  it("delivers owner messages to the attached session only", async () => {
    const a = await session("a");
    const b = await session("b");

    await ctl({ type: "attach", sessionId: "a" });
    await server.deliverMessage(incoming("hello a"));

    await vi.waitFor(() =>
      expect(a.events).toEqual([{ type: "attached" }, messageEvent("hello a")]),
    );
    expect(b.events).toEqual([]);
    expect(owner.sent).toEqual(["Attached to project-a."]);
  });

  it("attaches a second session beside the first, which stays the front desk", async () => {
    const a = await session("a");
    const b = await session("b");

    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "attach", sessionId: "b" });
    await server.deliverMessage(incoming("for the front desk"));

    await vi.waitFor(() =>
      expect(a.events).toEqual([{ type: "attached" }, messageEvent("for the front desk")]),
    );
    expect(b.events).toEqual([{ type: "attached" }]);
    expect(owner.sent).toEqual([
      "Attached to project-a.",
      "Attached to project-b. project-a stays the front desk.",
    ]);
    const listed = [
      {
        name: "project-a",
        label: "project-a",
        attachedAt: expect.any(Number),
        frontDesk: true,
        roles: [],
        facts: { via: "local", reportedAt: expect.any(Number) },
      },
      {
        name: "project-b",
        label: "project-b",
        attachedAt: expect.any(Number),
        frontDesk: false,
        roles: [],
        self: true,
        facts: { via: "local", reportedAt: expect.any(Number) },
      },
    ];
    const status = await ctl({ type: "status", sessionId: "b" });
    expect(status.status).toEqual({
      registered: true,
      attached: true,
      attachedLabel: "project-a",
      attachedSessions: listed,
      facts: { via: "local", reportedAt: expect.any(Number) },
      pid: process.pid,
      polling: true,
      connections: 3,
      sessions: 2,
    });
    // The sessions list also says whether each is available (within its usage limits).
    expect((await ctl({ type: "sessions", sessionId: "b" })).sessions).toEqual(
      listed.map((session) => ({ ...session, available: true })),
    );
    // Both may act: each request is checked against the session that sent it.
    await ctl({ type: "send", sessionId: "b", text: "from b" });
    expect(owner.sent.at(-1)).toBe("from b");
  });

  it("hands the front desk to the next oldest session when it leaves", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "attach", sessionId: "b" });

    a.bridge.close();
    await vi.waitFor(() =>
      expect(owner.sent).toContain("Front desk is now project-b (project-a disconnected)."),
    );
    await server.deliverMessage(incoming("for b now"));
    await vi.waitFor(() =>
      expect(b.events).toEqual([
        { type: "attached" },
        {
          type: "front-desk",
          front: true,
          note: "Front desk is now project-b (project-a disconnected).",
          reason: "project-a disconnected",
          from: { session: "a", name: "project-a" },
          to: { session: "b", name: "project-b" },
        },
        messageEvent("for b now"),
      ]),
    );
  });

  it("fails the front desk over when it is out of usage limits (#225, step 6)", async () => {
    // Both hold the front-desk role: what the front desk gets says it came through it (#255).
    const asFront = (text: string) => ({ ...messageEvent(text), role: "front-desk" });
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a", roles: ["front-desk"] });
    await ctl({ type: "attach", sessionId: "b", roles: ["front-desk"] });
    const resetsAt = Date.now() + 2 * 60 * 60 * 1000;
    // b is busier, but has headroom.
    await ctl({
      type: "limits",
      sessionId: "b",
      windows: [{ kind: "five_hour", percentUsed: 80 }],
      limited: false,
    });
    await server.deliverMessage(incoming("unanswered by a"));
    await vi.waitFor(() => expect(a.events).toContainEqual(asFront("unanswered by a")));

    await ctl({
      type: "limits",
      sessionId: "a",
      windows: [{ kind: "five_hour", percentUsed: 100, resetsAt }],
      limited: true,
      resetsAt,
    });
    await vi.waitFor(() =>
      expect(owner.sent.at(-1)).toMatch(
        /^Front desk is now project-b \(project-a is out of limits until (\w{3} )?\d\d:\d\d\)\.$/,
      ),
    );
    await server.deliverMessage(incoming("for b now"));
    // What a got as the front desk and did not answer moves to b, marked.
    await vi.waitFor(() =>
      expect(b.events).toContainEqual({
        ...asFront("unanswered by a"),
        meantFor: { session: "project-a", reason: "offline" },
      }),
    );
    await vi.waitFor(() => expect(b.events).toContainEqual(asFront("for b now")));
    expect(a.events).not.toContainEqual(asFront("for b now"));
    // b is told it holds the role; a, out of limits, is not told it lost it.
    expect(b.events).toContainEqual(
      expect.objectContaining({
        type: "front-desk",
        front: true,
        from: { session: "a", name: "project-a" },
      }),
    );
    expect(a.events.filter((event) => event.type === "front-desk")).toEqual([]);

    // No switching back when a's limit lifts.
    await ctl({ type: "limits", sessionId: "a", windows: [], limited: false });
    await server.deliverMessage(incoming("still b"));
    await vi.waitFor(() => expect(b.events).toContainEqual(asFront("still b")));
  });

  it("holds the front desk's messages while no session has headroom", async () => {
    const a = await session("a");
    await ctl({ type: "attach", sessionId: "a", roles: ["front-desk"] });
    const resetsAt = Date.now() + 60 * 60 * 1000;
    await ctl({ type: "limits", sessionId: "a", windows: [], limited: true, resetsAt });
    await vi.waitFor(() =>
      expect(owner.sent.at(-1)).toMatch(
        /^No front desk: messages are held \(project-a is out of limits until (\w{3} )?\d\d:\d\d\)\.$/,
      ),
    );
    expect(await server.deliverMessage(incoming("held"))).toBe(false);
    expect(a.events).not.toContainEqual(messageEvent("held"));

    await ctl({
      type: "limits",
      sessionId: "a",
      windows: [{ kind: "five_hour", percentUsed: 0 }],
      limited: false,
    });
    await vi.waitFor(() => expect(a.events).toContainEqual(messageEvent("held")));
  });

  it("refuses a usage reading from a session that is not attached", async () => {
    await session("a");
    await expect(
      ctl({ type: "limits", sessionId: "a", windows: [], limited: false }),
    ).rejects.toMatchObject({ code: "not-attached" });
  });

  it("routes a press or a vote to the session that made the message or poll", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "attach", sessionId: "b" });
    const sent = await ctl({
      type: "send",
      sessionId: "b",
      text: "pick one",
      buttons: [[{ text: "Yes", label: "yes" }]],
    });
    const messageId = sent.sent?.messageIds[0] as number;
    const press = (id: number) =>
      ({
        type: "button-press",
        chatId: OWNER_CHAT,
        messageId: id,
        text: "Yes",
        label: "yes",
        user: { id: OWNER_CHAT, name: "Owner", access: "owner" },
      }) as const;

    server.buttonPressed(press(messageId));
    await vi.waitFor(() => expect(b.events).toContainEqual(press(messageId)));
    expect(a.events).not.toContainEqual(press(messageId));

    // A press under a message nobody remembers making goes to the front desk.
    server.buttonPressed(press(9999));
    await vi.waitFor(() => expect(a.events).toContainEqual(press(9999)));

    // Once the maker is gone, the front desk gets its presses too.
    b.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(1));
    server.buttonPressed(press(messageId));
    await vi.waitFor(() => expect(a.events).toContainEqual(press(messageId)));
  });

  it("routes a reply to the session that sent the message it answers", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "attach", sessionId: "b" });
    allowedChats.add(GROUP_CHAT);
    const inDm = (await ctl({ type: "send", sessionId: "b", text: "plain, no buttons" })).sent
      ?.messageIds[0] as number;
    const inGroup = (await ctl({ type: "send", sessionId: "b", chatId: GROUP_CHAT, text: "hi" }))
      .sent?.messageIds[0] as number;
    const reply = (text: string, to: number, chatId = OWNER_CHAT): IncomingMessage => ({
      ...incoming(text, chatId),
      replyTo: to,
    });

    // The owner's reply in their DM, and anyone's in a group, go to b.
    await server.deliverMessage(reply("to b", inDm));
    await server.deliverMessage({
      ...reply("to b in the group", inGroup, GROUP_CHAT),
      from: { id: 4242, name: "Someone" },
    });
    // A reply to something nobody remembers sending goes to the front desk.
    await server.deliverMessage(reply("to nobody", 9999));
    // Someone else's DM goes to the front desk, whatever it replies to.
    await server.deliverMessage({
      text: "a stranger's reply",
      chat: { id: OWNER_CHAT + 1, type: "private" },
      from: { id: OWNER_CHAT + 1 },
      replyTo: inDm,
    });

    await vi.waitFor(() => expect(b.events).toHaveLength(3));
    expect(b.events.slice(1)).toMatchObject([{ text: "to b" }, { text: "to b in the group" }]);
    await vi.waitFor(() => expect(a.events).toHaveLength(3));
    expect(a.events.slice(1)).toMatchObject([
      { text: "to nobody" },
      { text: "a stranger's reply" },
    ]);

    // Once b is gone, replies to it go to the front desk.
    b.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(1));
    await server.deliverMessage(reply("b is gone", inDm));
    await vi.waitFor(() => expect(a.events.at(-1)).toMatchObject({ text: "b is gone" }));
  });

  it("tells every attached session that polling stopped", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "attach", sessionId: "b" });

    server.notifyAttached({ type: "polling-resumed" });
    await vi.waitFor(() => expect(a.events).toContainEqual({ type: "polling-resumed" }));
    await vi.waitFor(() => expect(b.events).toContainEqual({ type: "polling-resumed" }));
  });

  it("makes a session the front desk when it takes over on purpose", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "attach", sessionId: "b", takeover: true });
    await server.deliverMessage(incoming("for b"));

    const moved = {
      type: "front-desk",
      note: "Front desk is now project-b.",
      reason: "taken over",
      from: { session: "a", name: "project-a" },
      to: { session: "b", name: "project-b" },
    };
    await vi.waitFor(() =>
      expect(b.events).toEqual([
        { type: "attached" },
        { ...moved, front: true },
        messageEvent("for b"),
      ]),
    );
    // a stays attached, no longer the front desk.
    expect(a.events).toEqual([{ type: "attached" }, { ...moved, front: false }]);
    expect((await ctl({ type: "status", sessionId: "a" })).status?.attached).toBe(true);
  });

  it("lets only the attached session send, enforced by the switchboard", async () => {
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a" });

    await ctl({ type: "send", sessionId: "a", text: "reply from a" });
    await expect(ctl({ type: "send", sessionId: "b", text: "sneaky" })).rejects.toMatchObject({
      code: "not-attached",
    });
    expect(owner.sent).toEqual(["Attached to project-a.", "reply from a"]);
  });

  it("reports a failed send to the session", async () => {
    await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    owner.failNext = true;

    await expect(ctl({ type: "send", sessionId: "a", text: "x" })).rejects.toMatchObject({
      code: "send-failed",
      message: "telegram is down",
    });
  });

  it("re-attaches beside another session, and says it reconnected", async () => {
    const a = await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "b" });

    await ctl({ type: "attach", sessionId: "a", ifUnattached: true });

    await vi.waitFor(() => expect(a.events).toEqual([{ type: "attached" }]));
    expect(owner.sent.at(-1)).toBe(
      "Attached to project-a (reconnected). project-b stays the front desk.",
    );
  });

  it("refuses to attach a session without a live bridge", async () => {
    const error = await ctl({ type: "attach", sessionId: "ghost" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SwitchboardError);
    expect(error).toMatchObject({ code: "not-registered" });
  });

  it("clears attachment when the attached session terminates, and tells the owner", async () => {
    const a = await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a" });

    a.bridge.close();
    await vi.waitFor(() => expect(owner.sent).toContain("project-a disconnected."));
    await server.deliverMessage(incoming("anyone there?"));

    expect(owner.sent.at(-1)).toBe(NO_SESSION_REPLY);
    expect((await ctl({ type: "status", sessionId: "b" })).status?.attachedLabel).toBeUndefined();
  });

  it("keeps attachment when a detached session terminates", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });

    b.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(1));
    await server.deliverMessage(incoming("still here"));

    await vi.waitFor(() => expect(a.events.at(-1)).toEqual(messageEvent("still here")));
  });

  it("does not restore attachment when a session reconnects", async () => {
    const a = await session("a");
    await ctl({ type: "attach", sessionId: "a" });

    a.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(0));
    const again = await session("a");
    await server.deliverMessage(incoming("hello?"));

    expect(owner.sent.at(-1)).toBe(NO_SESSION_REPLY);
    expect(again.events).toEqual([]);
  });

  it("answers the owner when no session is attached", async () => {
    await session("a");
    await server.deliverMessage(incoming("hi"));
    expect(owner.sent).toEqual([NO_SESSION_REPLY]);
  });

  it("shuts down on request, telling every session and the owner first", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });

    expect(await ctl({ type: "shutdown", sessionId: "b" })).toEqual({});
    await vi.waitFor(() => expect(shutdowns).toEqual(["project-b"]));
    for (const each of [a, b]) {
      await vi.waitFor(() =>
        expect(each.events).toContainEqual({ type: "restarting", by: "project-b" }),
      );
    }
    expect(owner.sent.at(-1)).toBe("Restarting (requested by project-b).");

    // A ctl connection that never registered is named as such.
    await ctl({ type: "shutdown", sessionId: "ctl" });
    await vi.waitFor(() => expect(shutdowns).toEqual(["project-b", "teleclaude ctl"]));
  });

  it("says why when a newer build replaces it", async () => {
    const a = await session("a");
    await ctl({ type: "shutdown", sessionId: "a", reason: "updating to 0.1.59" });
    await vi.waitFor(() =>
      expect(a.events).toContainEqual({
        type: "restarting",
        by: "project-a",
        reason: "updating to 0.1.59",
      }),
    );
    expect(owner.sent.at(-1)).toBe("Restarting: updating to 0.1.59 (requested by project-a).");
  });

  it("rejects malformed requests without dropping the connection", async () => {
    const connection = await SwitchboardConnection.connect(socketPath);
    open.push(connection);
    await expect(
      connection.request({ type: "attach", sessionId: "" } as never),
    ).rejects.toMatchObject({ code: "bad-request" });
    expect((await connection.request({ type: "status", sessionId: "a" })).status).toEqual({
      registered: false,
      attached: false,
      pid: process.pid,
      polling: true,
      connections: 1,
      sessions: 0,
    });
  });

  it("replies only to the owner and to chats the switchboard allows", async () => {
    await session("a");
    await ctl({ type: "attach", sessionId: "a" });

    await expect(
      ctl({ type: "send", sessionId: "a", text: "to group", chatId: GROUP_CHAT }),
    ).rejects.toMatchObject({ code: "chat-not-allowed" });

    allowedChats.add(GROUP_CHAT);
    await ctl({ type: "send", sessionId: "a", text: "to group", chatId: GROUP_CHAT });
    await ctl({ type: "send", sessionId: "a", text: "to owner" });

    expect(owner.all.slice(-2)).toEqual([
      { chatId: GROUP_CHAT, text: "to group" },
      { chatId: OWNER_CHAT, text: "to owner" },
    ]);
  });

  it("forwards a group message with its chat so the session can reply there", async () => {
    const a = await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    await server.deliverMessage(incoming("@bot hi", GROUP_CHAT));
    await vi.waitFor(() => expect(a.events.at(-1)).toEqual(messageEvent("@bot hi", GROUP_CHAT)));
  });

  it("answers in the source chat when no session is attached", async () => {
    await server.deliverMessage(incoming("@bot anyone?", GROUP_CHAT));
    expect(owner.all).toEqual([{ chatId: GROUP_CHAT, text: NO_SESSION_REPLY }]);
  });

  it("tells only the attached session about polling changes", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });

    server.notifyAttached({ type: "polling-stopped", reason: "conflict" });

    await vi.waitFor(() =>
      expect(a.events.at(-1)).toEqual({ type: "polling-stopped", reason: "conflict" }),
    );
    expect(b.events).toEqual([]);
  });

  it("resumes polling on request and reports failures", async () => {
    polling.active = false;
    expect((await ctl({ type: "status", sessionId: "a" })).status?.polling).toBe(false);

    await ctl({ type: "resume-polling", sessionId: "a" });
    expect(polling.resumes).toBe(1);
    await ctl({ type: "resume-polling", sessionId: "a" });
    expect(polling.resumes).toBe(1); // already polling: nothing to do

    polling.active = false;
    polling.failResume = true;
    await expect(ctl({ type: "resume-polling", sessionId: "a" })).rejects.toMatchObject({
      code: "polling-failed",
      message: "still conflicting",
    });
  });

  it("records the attached session's delegation for status, until it closes", async () => {
    const a = await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "delegation", sessionId: "a", mode: "delegate+triage", model: "haiku" });

    expect((await ctl({ type: "status", sessionId: "x" })).status?.delegation).toEqual({
      mode: "delegate+triage",
      model: "haiku",
    });
    await ctl({ type: "delegation", sessionId: "a", mode: "off" });
    expect((await ctl({ type: "status", sessionId: "x" })).status?.delegation).toBeUndefined();

    await ctl({ type: "delegation", sessionId: "a", mode: "triage" });
    a.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(0));
    const again = await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    expect((await ctl({ type: "status", sessionId: "a" })).status?.delegation).toBeUndefined();
    again.bridge.close();
  });

  it("refuses delegation for a session without a bridge", async () => {
    await expect(
      ctl({ type: "delegation", sessionId: "ghost", mode: "delegate" }),
    ).rejects.toMatchObject({
      code: "not-registered",
    });
  });

  it("drops a connection that sends garbage", async () => {
    const raw = connect(socketPath);
    const closed = new Promise<void>((resolve) => raw.on("close", () => resolve()));
    raw.on("error", () => {});
    raw.write("this is not json\n");
    await closed;
  });

  describe("a runner session (teleclaude run)", () => {
    /** The runner's own connection, collecting the events it gets. */
    async function runner(sessionId: string) {
      const connection = await SwitchboardConnection.connect(socketPath);
      open.push(connection);
      const events: SessionEvent[] = [];
      connection.onEvent((event) => events.push(event));
      const reply = await connection.request({ type: "runner", sessionId, name: "project" });
      return { connection, events, reply };
    }

    it("gets the owner's private messages instead of the bridge, and the rest still goes to the bridge", async () => {
      const a = await session("a");
      await ctl({ type: "attach", sessionId: "a" });
      const hosted = await runner("a");
      expect(hosted.reply.runner).toEqual({ chatId: OWNER_CHAT, attached: true });

      await server.deliverMessage(incoming("from the owner"));
      allowedChats.add(GROUP_CHAT);
      await server.deliverMessage(incoming("in a group", GROUP_CHAT));
      await server.deliverMessage({
        text: "someone else",
        chat: { id: OWNER_CHAT + 1, type: "private" },
        from: { id: OWNER_CHAT + 1 },
      });

      await vi.waitFor(() => expect(hosted.events).toEqual([messageEvent("from the owner")]));
      await vi.waitFor(() => expect(a.events).toHaveLength(3));
      expect(a.events[0]).toEqual({ type: "attached" });
      expect(a.events[1]).toEqual(messageEvent("in a group", GROUP_CHAT));
      expect(a.events[2]).toMatchObject({ type: "message", text: "someone else" });
    });

    it("takes only its topic when the owner's chat has topics", async () => {
      await server.close();
      server = new SwitchboardServer({
        messenger: owner,
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT,
        runnerTopic: async (name) => (name === "project" ? 77 : undefined),
      });
      await server.listen(socketPath);
      const a = await session("a");
      await ctl({ type: "attach", sessionId: "a" });
      const hosted = await runner("a");
      expect(hosted.reply.runner).toEqual({ chatId: OWNER_CHAT, threadId: 77, attached: true });

      const inTopic = (threadId: number): IncomingMessage => ({
        ...incoming(`thread ${threadId}`),
        chat: { id: OWNER_CHAT, type: "private", threadId },
      });
      await server.deliverMessage(inTopic(77));
      await server.deliverMessage(inTopic(5));

      await vi.waitFor(() => expect(hosted.events).toHaveLength(1));
      expect(hosted.events[0]).toMatchObject({ text: "thread 77" });
      await vi.waitFor(() => expect(a.events).toHaveLength(2));
      expect(a.events[1]).toMatchObject({ text: "thread 5" });
    });

    it("gets the owner's messages in its topic even when another session is the front desk", async () => {
      await server.close();
      server = new SwitchboardServer({
        messenger: owner,
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT,
        runnerTopic: async () => 77,
      });
      await server.listen(socketPath);
      const a = await session("a");
      await session("b");
      await ctl({ type: "attach", sessionId: "a" });
      await ctl({ type: "attach", sessionId: "b" });
      const hosted = await runner("b");

      await server.deliverMessage({
        ...incoming("for b's topic"),
        chat: { id: OWNER_CHAT, type: "private", threadId: 77 },
      });
      await server.deliverMessage(incoming("for the front desk"));

      await vi.waitFor(() => expect(hosted.events).toHaveLength(1));
      expect(hosted.events[0]).toMatchObject({ text: "for b's topic" });
      await vi.waitFor(() =>
        expect(a.events).toEqual([{ type: "attached" }, messageEvent("for the front desk")]),
      );
      const listed = await ctl({ type: "sessions", sessionId: "a" });
      expect(listed.sessions?.map((s) => [s.label, s.frontDesk, s.hosted ?? false])).toEqual([
        ["project-a", true, false],
        ["project-b", false, true],
      ]);
    });

    it("leaves a reply to a message no session wrote in General to the front desk", async () => {
      await server.close();
      server = new SwitchboardServer({
        messenger: owner,
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT,
        runnerTopic: async () => 77,
      });
      await server.listen(socketPath);
      const a = await session("a");
      await session("b");
      await ctl({ type: "attach", sessionId: "a" });
      await ctl({ type: "attach", sessionId: "b" });
      const hosted = await runner("b");
      // b, hosted, sends in its topic; the owner then replies in General
      // (thread 5) to a message the switchboard wrote (General's creation, 4153).
      await hosted.connection.request({ type: "send", sessionId: "b", text: "from b" });
      const inGeneral: IncomingMessage = {
        ...incoming("replying to General's first message"),
        chat: { id: OWNER_CHAT, type: "private", threadId: 5 },
        replyTo: 4153,
      };
      await server.deliverMessage(inGeneral);

      await vi.waitFor(() =>
        expect(a.events).toEqual([{ type: "attached" }, { type: "message", ...inGeneral }]),
      );
      expect(hosted.events).toEqual([]);
    });

    it("keeps its topic's messages even when they reply to another session's", async () => {
      await server.close();
      server = new SwitchboardServer({
        messenger: owner,
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT,
        runnerTopic: async () => 77,
      });
      await server.listen(socketPath);
      const a = await session("a");
      await session("b");
      await ctl({ type: "attach", sessionId: "a" });
      await ctl({ type: "attach", sessionId: "b" });
      const hosted = await runner("b");
      const fromA = (await ctl({ type: "send", sessionId: "a", text: "from a" })).sent
        ?.messageIds[0] as number;

      // The topic binding wins over the reply.
      await server.deliverMessage({
        ...incoming("in b's topic, replying to a"),
        chat: { id: OWNER_CHAT, type: "private", threadId: 77 },
        replyTo: fromA,
      });

      await vi.waitFor(() => expect(hosted.events).toHaveLength(1));
      expect(hosted.events[0]).toMatchObject({ text: "in b's topic, replying to a" });
      expect(a.events).toEqual([{ type: "attached" }]);
    });

    it("hands the owner's messages back to the bridge once the runner is gone", async () => {
      const a = await session("a");
      await ctl({ type: "attach", sessionId: "a" });
      const hosted = await runner("a");
      hosted.connection.close();
      await new Promise((resolve) => setTimeout(resolve, 50));

      await server.deliverMessage(incoming("back to the bridge"));
      await vi.waitFor(() =>
        expect(a.events).toEqual([{ type: "attached" }, messageEvent("back to the bridge")]),
      );
      expect(hosted.events).toEqual([]);
    });

    it("only counts for the attached session", async () => {
      const a = await session("a");
      await session("b");
      await ctl({ type: "attach", sessionId: "a" });
      const hosted = await runner("b");

      await server.deliverMessage(incoming("for a"));
      await vi.waitFor(() =>
        expect(a.events).toEqual([{ type: "attached" }, messageEvent("for a")]),
      );
      expect(hosted.events).toEqual([]);
    });

    it("lets the runner stream drafts with a Stop button, and routes the press back to it", async () => {
      await server.close();
      const drafts: DraftRequest[] = [];
      server = new SwitchboardServer({
        messenger: owner,
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT,
        runnerTopic: async () => 77,
        draft: async (request) => {
          drafts.push(request);
        },
      });
      await server.listen(socketPath);
      const a = await session("a");
      await ctl({ type: "attach", sessionId: "a" });
      const hosted = await runner("a");

      // stream-drafts is off: the session itself may not, the runner may.
      await expect(
        a.bridge.request({ type: "draft", sessionId: "a", draftId: 3, text: "x" }),
      ).rejects.toMatchObject({ code: "disabled" });
      await hosted.connection.request({
        type: "draft",
        sessionId: "a",
        draftId: 3,
        text: "Hi **there**",
        markdown: true,
        canStop: true,
      });
      expect(drafts).toEqual([
        {
          chatId: OWNER_CHAT,
          threadId: 77,
          draftId: 3,
          text: "Hi **there**",
          markdown: true,
          canStop: true,
        },
      ]);
      // Only into its own topic of the owner's chat.
      await expect(
        hosted.connection.request({
          type: "draft",
          sessionId: "a",
          threadId: 5,
          draftId: 3,
          text: "x",
        }),
      ).rejects.toMatchObject({ code: "chat-not-allowed" });

      // A press in someone else's chat, or under a draft nobody streams, goes nowhere.
      expect(server.draftStopped(OWNER_CHAT + 1, 3)).toBe(false);
      expect(server.draftStopped(OWNER_CHAT, 4)).toBe(false);
      expect(server.draftStopped(OWNER_CHAT, 3)).toBe(true);
      await vi.waitFor(() =>
        expect(hosted.events).toEqual([{ type: "draft-stopped", draftId: 3 }]),
      );
      // Once only.
      expect(server.draftStopped(OWNER_CHAT, 3)).toBe(false);
      expect(a.events).toEqual([{ type: "attached" }]);
    });

    it("tells its runner whether the session attached, and the owner when asked", async () => {
      const b = await session("b");
      const hosted = await runner("b");
      expect(hosted.reply.runner).toEqual({ chatId: OWNER_CHAT, attached: false });
      const quiet = await hosted.connection.request({ type: "runner-check", sessionId: "b" });
      expect(quiet.attached).toBe(false);
      expect(owner.sent).toEqual([]);
      const told = await hosted.connection.request({
        type: "runner-check",
        sessionId: "b",
        notify: true,
      });
      expect(told.attached).toBe(false);
      expect(owner.sent).toEqual([expect.stringMatching(/has not attached to the bot/)]);
      // Only the runner asks.
      await expect(
        b.bridge.request({ type: "runner-check", sessionId: "b" }),
      ).rejects.toMatchObject({
        code: "not-attached",
      });
      await ctl({ type: "attach", sessionId: "b" });
      const later = await hosted.connection.request({
        type: "runner-check",
        sessionId: "b",
        notify: true,
      });
      expect(later.attached).toBe(true);
      // Attached now: no second notice.
      expect(owner.sent.filter((text) => text.includes("has not attached"))).toHaveLength(1);
    });

    it("routes presses under its questions to it, and only the owner's", async () => {
      const a = await session("a");
      await ctl({ type: "attach", sessionId: "a" });
      const hosted = await runner("a");
      const reply = await hosted.connection.request({
        type: "send",
        sessionId: "a",
        text: "Allow?",
        buttons: [[{ text: "Allow", label: "ask:1:allow" }]],
        who: "owner",
      });
      const messageId = reply.sent?.messageIds[0] as number;
      const press = (
        id: number,
        user: number,
      ): Extract<SessionEvent, { type: "button-press" }> => ({
        type: "button-press",
        chatId: OWNER_CHAT,
        messageId: id,
        text: "Allow",
        label: "ask:1:allow",
        user: { id: user },
      });
      server.buttonPressed(press(messageId, OWNER_CHAT + 1));
      server.buttonPressed(press(messageId, OWNER_CHAT));
      // Under the session's own messages, presses go to the session as before.
      server.buttonPressed(press(messageId + 100, OWNER_CHAT + 1));
      await vi.waitFor(() => expect(hosted.events).toEqual([press(messageId, OWNER_CHAT)]));
      await vi.waitFor(() =>
        expect(a.events).toEqual([{ type: "attached" }, press(messageId + 100, OWNER_CHAT + 1)]),
      );
      // Once the runner is gone, its buttons reach nobody (never the bridge).
      hosted.connection.close();
      await new Promise((resolve) => setTimeout(resolve, 50));
      server.buttonPressed(press(messageId, OWNER_CHAT));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(a.events).toHaveLength(2);
    });

    it("shows the session's coarse status in its topic's name, on changes only", async () => {
      await server.close();
      const renames: [number, string][] = [];
      server = new SwitchboardServer({
        messenger: owner,
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT,
        runnerTopic: async () => 77,
        renameRunnerTopic: async (threadId, name) => {
          renames.push([threadId, name]);
        },
        topicStatusDelayMs: 30,
      });
      await server.listen(socketPath);
      const a = await session("a");
      await ctl({ type: "attach", sessionId: "a" });
      const hosted = await runner("a");
      await vi.waitFor(() => expect(renames).toEqual([[77, "project 🟢"]]));
      await hosted.connection.request({ type: "runner-status", sessionId: "a", status: "waiting" });
      await vi.waitFor(() => expect(renames.at(-1)).toEqual([77, "project ⏳"]));
      // Waiting and answered within the delay: no rename at all.
      await hosted.connection.request({ type: "runner-status", sessionId: "a", status: "online" });
      await hosted.connection.request({ type: "runner-status", sessionId: "a", status: "waiting" });
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(renames).toHaveLength(2);
      // Only the runner sets it.
      await expect(
        a.bridge.request({ type: "runner-status", sessionId: "a", status: "online" }),
      ).rejects.toMatchObject({ code: "not-attached" });
      hosted.connection.close();
      await vi.waitFor(() => expect(renames.at(-1)).toEqual([77, "project 🔴"]));
      expect(renames).toHaveLength(3);
    });

    it("keeps the Stop button for the runner", async () => {
      await server.close();
      server = new SwitchboardServer({
        messenger: owner,
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT,
        draft: async () => {},
        streamDrafts: true,
      });
      await server.listen(socketPath);
      const a = await session("a");
      await ctl({ type: "attach", sessionId: "a" });
      await a.bridge.request({ type: "draft", sessionId: "a", draftId: 3, text: "x" });
      await expect(
        a.bridge.request({ type: "draft", sessionId: "a", draftId: 3, text: "x", canStop: true }),
      ).rejects.toMatchObject({ code: "bad-request" });
    });

    describe("spawning (docs/design/spawning.md)", () => {
      const spawnEvent = async (events: SessionEvent[]) =>
        vi.waitFor(() => {
          const event = events.find((e) => e.type === "spawn");
          expect(event).toBeDefined();
          return event as Extract<SessionEvent, { type: "spawn" }>;
        });

      it("carries the owner's spawn to the only runner and passes its answer back", async () => {
        const a = await session("a");
        await ctl({ type: "attach", sessionId: "a" });
        const hosted = await runner("a");
        const asked = server.spawnForOwner(undefined, {
          folder: { kind: "root" },
          name: "fix-the-bug",
          message: "fix the bug",
        });
        const event = await spawnEvent(hosted.events);
        expect(event).toMatchObject({
          spec: { folder: { kind: "root" }, name: "fix-the-bug", message: "fix the bug" },
        });
        // Nothing names a session that asked: the owner did.
        expect(event).not.toHaveProperty("by");
        // Only the runner's link answers it.
        await expect(
          a.bridge.request({
            type: "spawn-answer",
            sessionId: "a",
            request: event.request,
            error: "not mine",
          }),
        ).rejects.toMatchObject({ code: "spawn-unknown" });
        await hosted.connection.request({
          type: "spawn-answer",
          sessionId: "a",
          request: event.request,
          started: {
            name: "fix-the-bug",
            folder: "/work/spawns/fix-the-bug",
            lifetime: "persistent",
          },
        });
        expect(await asked).toEqual({
          ok: true,
          spawn: {
            name: "fix-the-bug",
            folder: "/work/spawns/fix-the-bug",
            lifetime: "persistent",
            runner: "project",
          },
        });
        // Answered once only.
        await expect(
          hosted.connection.request({
            type: "spawn-answer",
            sessionId: "a",
            request: event.request,
            error: "again",
          }),
        ).rejects.toMatchObject({ code: "spawn-unknown" });
      });

      it("takes the runner of the session whose topic it was asked in; refuses the ambiguous", async () => {
        await server.close();
        const topics: Record<string, number> = { left: 100, right: 200 };
        server = new SwitchboardServer({
          messenger: owner,
          ownerChatId: OWNER_CHAT,
          canSendTo: (chatId) => chatId === OWNER_CHAT,
          runnerTopic: async (name) => topics[name],
        });
        await server.listen(socketPath);
        const wrapAs = async (sessionId: string, name: string) => {
          const connection = await SwitchboardConnection.connect(socketPath);
          open.push(connection);
          const events: SessionEvent[] = [];
          connection.onEvent((event) => events.push(event));
          await connection.request({ type: "runner", sessionId, name });
          return { connection, events };
        };
        const left = await wrapAs("l", "left");
        const right = await wrapAs("r", "right");
        const spec = { folder: { kind: "root" }, name: "x" } as const;
        expect(await server.spawnForOwner(undefined, spec)).toEqual({
          ok: false,
          reason: expect.stringMatching(/more than one runner runs \(left, right\)/),
        });
        expect(await server.spawnForOwner({ identity: "unwrapped", threadId: 300 }, spec)).toEqual({
          ok: false,
          reason: expect.stringMatching(/not run by a runner/),
        });
        const asked = server.spawnForOwner({ identity: "right-id", threadId: 200 }, spec);
        const event = await spawnEvent(right.events);
        expect(left.events.some((e) => e.type === "spawn")).toBe(false);
        await right.connection.request({
          type: "spawn-answer",
          sessionId: "r",
          request: event.request,
          error: "the name x is taken here",
        });
        expect(await asked).toEqual({ ok: false, reason: "the name x is taken here" });
      });

      it("passes the asking span's trace context with the spawn, while tracing", async () => {
        await server.close();
        const telemetry = new SwitchboardTelemetry({
          tracer: new Tracer({ enabled: true, sink: () => {} }),
        });
        server = new SwitchboardServer({
          messenger: owner,
          ownerChatId: OWNER_CHAT,
          canSendTo: (chatId) => chatId === OWNER_CHAT,
          telemetry,
        });
        await server.listen(socketPath);
        const hosted = await runner("w");
        let asking: { traceId: string; spanId: string } | undefined;
        const asked = telemetry.tracer.withSpan("ask", {}, async (span) => {
          asking = span;
          return server.spawnForOwner(undefined, { folder: { kind: "root" } });
        });
        const event = await spawnEvent(hosted.events);
        expect(event.traceparent).toBe(`00-${asking?.traceId}-${asking?.spanId}-01`);
        await hosted.connection.request({
          type: "spawn-answer",
          sessionId: "w",
          request: event.request,
          error: "no",
        });
        await asked;
        telemetry.close();
      });

      it("makes a request's span the child of the caller's, and passes its own with events", async () => {
        await server.close();
        const spans: SpanRecord[] = [];
        const telemetry = new SwitchboardTelemetry({
          tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }),
        });
        server = new SwitchboardServer({
          messenger: owner,
          ownerChatId: OWNER_CHAT,
          canSendTo: (chatId) => chatId === OWNER_CHAT,
          telemetry,
        });
        await server.listen(socketPath);
        const connection = await SwitchboardConnection.connect(socketPath);
        open.push(connection);
        const traced: { event: SessionEvent; trace: TraceContext | undefined }[] = [];
        connection.onEvent((event, trace) => traced.push({ event, trace }));
        const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
        await connection.request({
          type: "runner",
          sessionId: "w",
          name: "w",
          traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
        });
        await vi.waitFor(() => expect(spans.some((span) => span.name === "ipc runner")).toBe(true));
        expect(spans.find((span) => span.name === "ipc runner")).toMatchObject({
          kind: "server",
          traceId,
          parentSpanId: "00f067aa0ba902b7",
        });
        // A bad one is dropped, never the request: a trace of its own.
        await connection.request({ type: "status", sessionId: "w", traceparent: "garbage" });
        await vi.waitFor(() => expect(spans.some((span) => span.name === "ipc status")).toBe(true));
        expect(spans.find((span) => span.name === "ipc status")?.parentSpanId).toBeUndefined();
        // An event written in a span carries that span's context in its envelope.
        let asking: { traceId: string; spanId: string } | undefined;
        const asked = telemetry.tracer.withSpan("ask", {}, async (span) => {
          asking = span;
          return server.spawnForOwner(undefined, { folder: { kind: "root" } });
        });
        await vi.waitFor(() =>
          expect(traced.some(({ event }) => event.type === "spawn")).toBe(true),
        );
        const spawn = traced.find(({ event }) => event.type === "spawn");
        expect(spawn?.trace).toEqual({
          traceparent: `00-${asking?.traceId}-${asking?.spanId}-01`,
        });
        if (spawn?.event.type === "spawn") {
          await connection.request({
            type: "spawn-answer",
            sessionId: "w",
            request: spawn.event.request,
            error: "no",
          });
        }
        await asked;
        telemetry.close();
      });

      it("refuses without a runner", async () => {
        expect(await server.spawnForOwner(undefined, { folder: { kind: "same" } })).toEqual({
          ok: false,
          reason: expect.stringMatching(/no runner runs on this bot/),
        });
      });

      it("fails a spawn whose runner goes away before it answers", async () => {
        const hosted = await runner("w");
        const asked = server.spawnForOwner(undefined, { folder: { kind: "root" } });
        await spawnEvent(hosted.events);
        hosted.connection.close();
        expect(await asked).toEqual({
          ok: false,
          reason: expect.stringMatching(/disconnected/),
        });
      });

      it("carries a session's spawn for the user to its own runner, with no peer marking", async () => {
        const a = await session("a");
        await ctl({ type: "attach", sessionId: "a" });
        const hosted = await runner("a");
        const asked = ctl({
          type: "spawn",
          sessionId: "a",
          spec: { folder: { kind: "root" }, message: "fix the bug", lifetime: "transient" },
        });
        const event = await spawnEvent(hosted.events);
        expect(event.spec).toEqual({
          folder: { kind: "root" },
          message: "fix the bug",
          lifetime: "transient",
        });
        // The user's act: nothing names the session that carried it.
        expect(event).not.toHaveProperty("by");
        expect(a.events.some((e) => e.type === "spawn")).toBe(false);
        await hosted.connection.request({
          type: "spawn-answer",
          sessionId: "a",
          request: event.request,
          started: {
            name: "fix-the-bug",
            folder: "/work/spawns/fix-the-bug",
            lifetime: "transient",
          },
        });
        expect((await asked).spawn).toEqual({
          name: "fix-the-bug",
          folder: "/work/spawns/fix-the-bug",
          lifetime: "transient",
          runner: "project",
        });
      });

      it("refuses a session's spawn without a runner, and passes the runner's refusal on", async () => {
        await session("a");
        await ctl({ type: "attach", sessionId: "a" });
        const spawn = {
          type: "spawn",
          sessionId: "a",
          spec: { folder: { kind: "same" } },
        } as const;
        await expect(ctl(spawn)).rejects.toMatchObject({
          code: "spawn-failed",
          message: expect.stringMatching(/no runner runs on this bot/),
        });
        await expect(ctl({ ...spawn, runner: "elsewhere" })).rejects.toMatchObject({
          code: "spawn-failed",
          message: expect.stringMatching(/no runner session "elsewhere"/),
        });
        const hosted = await runner("w");
        const asked = ctl({ ...spawn, runner: "project" });
        const event = await spawnEvent(hosted.events);
        await hosted.connection.request({
          type: "spawn-answer",
          sessionId: "w",
          request: event.request,
          error: "the name x is taken here",
        });
        await expect(asked).rejects.toMatchObject({
          code: "spawn-failed",
          message: "the name x is taken here",
        });
      });

      it("sends an extension's folder or a model only to a runner that takes them", async () => {
        const wrapAs = async (sessionId: string, extra: Record<string, unknown>) => {
          const connection = await SwitchboardConnection.connect(socketPath);
          open.push(connection);
          const events: SessionEvent[] = [];
          connection.onEvent((event) => events.push(event));
          await connection.request({ type: "runner", sessionId, name: sessionId, ...extra });
          return { connection, events };
        };
        const old = await wrapAs("old", {});
        const worktree = {
          folder: {
            kind: "extension",
            extension: "github",
            spec: { option: "issue", number: 292 },
          },
        } as const;
        // Asked of the old runner: refused here, never sent to it.
        const a = await session("a");
        await ctl({ type: "attach", sessionId: "a" });
        await expect(
          ctl({ type: "spawn", sessionId: "a", runner: "old", spec: worktree }),
        ).rejects.toMatchObject({ message: expect.stringMatching(/older and takes no extension/) });
        await expect(
          ctl({
            type: "spawn",
            sessionId: "a",
            runner: "old",
            spec: { folder: { kind: "root" }, model: "opus" },
          }),
        ).rejects.toMatchObject({ message: expect.stringMatching(/older and takes no model/) });
        expect(old.events.some((e) => e.type === "spawn")).toBe(false);
        const plain = await wrapAs("plain", { spawnProtocol: 2, extensions: [] });
        await expect(
          ctl({ type: "spawn", sessionId: "a", runner: "plain", spec: worktree }),
        ).rejects.toMatchObject({ message: expect.stringMatching(/has no github extension/) });
        await expect(
          ctl({
            type: "spawn",
            sessionId: "a",
            runner: "plain",
            spec: { folder: { kind: "same" }, resume: "aaaaaaaa-1111" },
          }),
        ).rejects.toMatchObject({
          message: expect.stringMatching(/older and can't continue a conversation/),
        });
        expect(plain.events.some((e) => e.type === "spawn")).toBe(false);
        const able = await wrapAs("able", {
          spawnProtocol: 2,
          extensions: [{ name: "github", version: 1 }],
        });
        const asked = ctl({
          type: "spawn",
          sessionId: "a",
          runner: "able",
          spec: { ...worktree, model: "opus" },
        });
        const event = await spawnEvent(able.events);
        expect(event.spec).toEqual({ ...worktree, model: "opus" });
        await able.connection.request({
          type: "spawn-answer",
          sessionId: "able",
          request: event.request,
          started: {
            name: "issue-292",
            folder: "/work/spawns/issue-292",
            lifetime: "persistent",
            label: "worktree on feat/292",
          },
        });
        expect((await asked).spawn).toEqual({
          name: "issue-292",
          folder: "/work/spawns/issue-292",
          lifetime: "persistent",
          label: "worktree on feat/292",
          runner: "able",
        });
        expect(a.events.some((e) => e.type === "spawn")).toBe(false);
      });

      it("shares busy folders between the runners of one user on one host", async () => {
        const report = (instance: string, runner: string, seq: number, folders: string[]) => ({
          instance,
          runner,
          seq,
          folders: folders.map((folder) => ({ name: folder.split("/").pop() ?? "", folder })),
        });
        const wrapWith = async (sessionId: string, busy?: ReturnType<typeof report>) => {
          const connection = await SwitchboardConnection.connect(socketPath);
          open.push(connection);
          const events: SessionEvent[] = [];
          connection.onEvent((event) => events.push(event));
          await connection.request({
            type: "runner",
            sessionId,
            name: sessionId,
            spawnProtocol: 2,
            ...(busy !== undefined && { busy }),
          });
          return { connection, events };
        };
        const lastBusy = (events: SessionEvent[]) =>
          events.filter((e) => e.type === "busy-folders").at(-1);
        const front = await wrapWith("front", report("one", "front", 1, ["/w/front"]));
        // The same runner process's spawn: its own folders are never "another's".
        const spawned = await wrapWith(
          "fix-ci",
          report("one", "front", 2, ["/w/front", "/w/fix-ci"]),
        );
        const back = await wrapWith("back", report("two", "back", 1, ["/w/back"]));
        // An older runner reports nothing and hears nothing.
        const older = await wrapWith("older");
        await vi.waitFor(() =>
          expect(lastBusy(back.events)).toEqual({
            type: "busy-folders",
            folders: [
              { name: "front", folder: "/w/front", runner: "front" },
              { name: "fix-ci", folder: "/w/fix-ci", runner: "front" },
            ],
          }),
        );
        await vi.waitFor(() =>
          expect(lastBusy(front.events)).toEqual({
            type: "busy-folders",
            folders: [{ name: "back", folder: "/w/back", runner: "back" }],
          }),
        );
        expect(lastBusy(spawned.events)).toEqual(lastBusy(front.events));
        // A change is passed on.
        await back.connection.request({
          type: "busy-folders",
          sessionId: "back",
          busy: report("two", "back", 2, ["/w/back", "/w/review"]),
        });
        await vi.waitFor(() =>
          expect(lastBusy(front.events)).toMatchObject({
            folders: [
              { name: "back", folder: "/w/back" },
              { name: "review", folder: "/w/review" },
            ],
          }),
        );
        // Only from the runner's own link.
        await expect(
          front.connection.request({
            type: "busy-folders",
            sessionId: "back",
            busy: report("two", "back", 3, []),
          }),
        ).rejects.toMatchObject({ code: "not-attached" });
        // A runner that goes takes its folders with it.
        back.connection.close();
        await vi.waitFor(() =>
          expect(lastBusy(front.events)).toEqual({ type: "busy-folders", folders: [] }),
        );
        expect(older.events.some((e) => e.type === "busy-folders")).toBe(false);
      });

      it("keeps the models a runner offers, from runner and spawn-models", async () => {
        const models = [{ provider: "anthropic", available: true, models: ["opus"] }];
        const hosted = await SwitchboardConnection.connect(socketPath);
        open.push(hosted);
        await hosted.request({ type: "runner", sessionId: "m", name: "models", models });
        expect(server.spawnFormRunners(undefined).runners).toMatchObject([
          { name: "models", models },
        ]);
        const next = [
          { provider: "anthropic", available: true, models: ["opus", "sonnet"] },
          { provider: "codex", available: false, reason: "not signed in", models: [] },
        ];
        await hosted.request({ type: "spawn-models", sessionId: "m", models: next });
        expect(server.spawnFormRunners(undefined).runners).toMatchObject([
          { name: "models", models: next },
        ]);
        // Only from the runner's own link.
        const other = await SwitchboardConnection.connect(socketPath);
        open.push(other);
        await expect(
          other.request({ type: "spawn-models", sessionId: "m", models: [] }),
        ).rejects.toMatchObject({ code: "not-attached" });
      });

      it("keeps the model tools a runner serves, from runner and model-capabilities", async () => {
        const capability = (plan: string) => ({
          capability: "images.generate" as const,
          provider: "codex",
          harness: "codex",
          plan,
          models: [{ model: "gpt-image-2", edits: true, sizes: ["auto"] }],
          ready: { ok: true as const },
        });
        const runner = "0123456789abcdef";
        const hosted = await SwitchboardConnection.connect(socketPath);
        open.push(hosted);
        await hosted.request({
          type: "runner",
          sessionId: "img",
          name: "images",
          modelFacts: { runner, harnesses: ["codex"], capabilities: [capability("chatgpt")] },
        });
        expect(server.servableModels()).toMatchObject([
          { runner, name: "images", user: "local", capability: capability("chatgpt") },
        ]);
        // A spawn of the same runner reports on its own link: still one runner.
        const spawn = await SwitchboardConnection.connect(socketPath);
        open.push(spawn);
        await spawn.request({
          type: "runner",
          sessionId: "img-spawn",
          name: "spawn",
          modelFacts: { runner, harnesses: ["codex"], capabilities: [capability("chatgpt")] },
        });
        expect(server.servableModels()).toHaveLength(1);
        await hosted.request({
          type: "model-capabilities",
          sessionId: "img",
          facts: { runner, harnesses: ["codex"], capabilities: [capability("work")] },
        });
        // The newest report of each plan wins; the spawn's link still says chatgpt.
        expect(server.servableModels().map((entry) => entry.capability.plan)).toEqual([
          "chatgpt",
          "work",
        ]);
        // Only from the runner's own link.
        const other = await SwitchboardConnection.connect(socketPath);
        open.push(other);
        await expect(
          other.request({
            type: "model-capabilities",
            sessionId: "img",
            facts: { runner, harnesses: [], capabilities: [] },
          }),
        ).rejects.toMatchObject({ code: "not-attached" });
        hosted.close();
        spawn.close();
        await vi.waitFor(() => expect(server.servableModels()).toEqual([]));
      });

      it("carries calls and events between an extension's switchboard part and its runner parts", async () => {
        await server.close();
        const heard: unknown[] = [];
        server = new SwitchboardServer({
          messenger: owner,
          ownerChatId: OWNER_CHAT,
          canSendTo: (chatId) => chatId === OWNER_CHAT,
          parts: {
            bot: "tcldbot",
            head: () => ({
              has: (extension) => extension === "github",
              call: async (_extension, method, input, from) => {
                if (method !== "echo") {
                  throw new ChannelError("unknown-method", `no method ${method}`);
                }
                // The switchboard part may call the runner back while the runner's call waits.
                const back = await server.partChannel.call("github", from.runner, "ping", {});
                return { input, from, back };
              },
              event: (_extension, event, data, from) =>
                heard.push({ event, data, from: from.name }),
            }),
          },
        });
        await server.listen(socketPath);
        const hosted = await SwitchboardConnection.connect(socketPath);
        open.push(hosted);
        hosted.onEvent((event) => {
          if (event.type === "part-call") {
            void hosted.request({
              type: "part-call-answer",
              sessionId: "r",
              call: event.call,
              result: { pong: event.method, bot: event.bot },
            });
          }
        });
        await hosted.request({
          type: "runner",
          sessionId: "r",
          name: "front",
          spawnProtocol: 2,
          extensions: [{ name: "github", version: 2 }],
          busy: { instance: "one", runner: "front", seq: 1, folders: [] },
        });
        const reply = await hosted.request({
          type: "part-call",
          sessionId: "r",
          extension: "github",
          method: "echo",
          input: { n: 1 },
        });
        expect(reply.partCall).toEqual({
          result: {
            input: { n: 1 },
            from: {
              runner: "r",
              name: "front",
              host: expect.any(String),
              user: expect.any(String),
              owner: true,
              version: 2,
            },
            back: { pong: "ping", bot: "tcldbot" },
          },
        });
        const unknown = await hosted.request({
          type: "part-call",
          sessionId: "r",
          extension: "github",
          method: "nope",
          input: null,
        });
        expect(unknown.partCall).toMatchObject({ code: "unknown-method" });
        // An extension that is off on the bot, and one the runner did not report.
        await hosted.request({
          type: "runner",
          sessionId: "r",
          name: "front",
          spawnProtocol: 2,
          extensions: [
            { name: "github", version: 2 },
            { name: "gitlab", version: 1 },
          ],
        });
        const off = await hosted.request({
          type: "part-call",
          sessionId: "r",
          extension: "gitlab",
          method: "echo",
          input: null,
        });
        expect(off.partCall).toMatchObject({ code: "no-head" });
        const unreported = await hosted.request({
          type: "part-call",
          sessionId: "r",
          extension: "jira",
          method: "echo",
          input: null,
        });
        expect(unreported.partCall).toMatchObject({ code: "no-part" });
        await hosted.request({
          type: "part-event",
          sessionId: "r",
          extension: "github",
          event: "hello",
          data: { x: 1 },
        });
        expect(heard).toEqual([{ event: "hello", data: { x: 1 }, from: "front" }]);
        expect(server.partChannel.peers("github")).toHaveLength(1);
        expect(server.partChannel.peers("gitlab")).toHaveLength(1);
        hosted.close();
        await vi.waitFor(() => expect(server.partChannel.peers("github")).toEqual([]));
        await expect(server.partChannel.call("github", "r", "ping", {})).rejects.toMatchObject({
          code: "no-part",
        });
      });

      it("asks a runner the spawn form's queries and checks its answers", async () => {
        const hosted = await SwitchboardConnection.connect(socketPath);
        open.push(hosted);
        const page = {
          items: [{ id: "/w/a", label: "a", path: "/w/a" }],
          more: false,
          total: 1,
        };
        hosted.onEvent((event) => {
          if (event.type === "spawn-query") {
            const answer =
              event.query.what === "list"
                ? page
                : {
                    items: Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, label: "x" })),
                    more: false,
                  };
            void hosted.request({
              type: "spawn-query-answer",
              sessionId: "q",
              request: event.request,
              answer,
            });
          }
        });
        await hosted.request({ type: "runner", sessionId: "q", name: "front", spawnProtocol: 3 });
        const [link] = server.spawnQueryLinks();
        expect(link).toMatchObject({ hosted: "q", name: "front", spawnProtocol: 3 });
        if (link === undefined) {
          return;
        }
        expect(
          await server.spawnQueries.list(link, {
            extension: "github",
            kind: "worktree",
            option: "existing",
            offset: 0,
            limit: 8,
          }),
        ).toEqual(page);
        // An options answer that is not one is refused, not shown.
        await expect(server.spawnQueries.options(link)).rejects.toThrow();
        // Only the link it went to answers.
        await expect(
          hosted.request({
            type: "spawn-query-answer",
            sessionId: "q",
            request: "qunknown",
            error: "late",
          }),
        ).rejects.toMatchObject({ code: "spawn-unknown" });
      });

      it("takes spawns only from attached sessions", async () => {
        await session("a");
        await expect(
          ctl({ type: "spawn", sessionId: "a", spec: { folder: { kind: "root" } } }),
        ).rejects.toMatchObject({ code: "not-attached" });
      });
    });
  });
});

describe("switchboard IPC: resuming after a session restarts", () => {
  let dir: string;
  let socketPath: string;
  let owner: FakeOwner;
  let store: MessageStore;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function startServer(): Promise<void> {
    server = new SwitchboardServer({
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      sessions: store.sessions,
    });
    await server.listen(socketPath);
  }

  async function session(id: string): Promise<SwitchboardConnection> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return bridge;
  }

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-resume-"));
    socketPath = path.join(dir, "bot.sock");
    owner = new FakeOwner();
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    await startServer();
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("resumes a session whose connection dropped", async () => {
    const a = await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    a.close();
    await vi.waitFor(() => expect(store.sessions.resumable("a")).toBe(true));

    await session("a");
    await ctl({ type: "attach", sessionId: "a", resume: true });
    expect((await ctl({ type: "status", sessionId: "a" })).status?.attached).toBe(true);
    await vi.waitFor(() => expect(owner.sent.at(-1)).toBe("Attached to session (reconnected)."));
    expect(store.sessions.latest()).toMatchObject({ sessionId: "a" });
    expect(store.sessions.latest()?.ended).toBeUndefined();
  });

  it("resumes after the switchboard itself stopped under the session", async () => {
    await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    expect(store.sessions.resumable("a")).toBe(true);

    await startServer();
    await session("a");
    await ctl({ type: "attach", sessionId: "a", resume: true });
    expect((await ctl({ type: "status", sessionId: "a" })).status?.attached).toBe(true);
  });

  it("never resumes a deliberate detach", async () => {
    const a = await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "detach", sessionId: "a" });
    a.close();
    await vi.waitFor(() => expect(server.sessions).toBe(0));

    await session("a");
    await expect(ctl({ type: "attach", sessionId: "a", resume: true })).rejects.toMatchObject({
      code: "not-resumable",
    });
    expect(store.sessions.latest()).toMatchObject({ ended: "disconnected" });
  });

  it("resumes beside a session that attached meanwhile", async () => {
    const a = await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    a.close();
    await vi.waitFor(() => expect(store.sessions.resumable("a")).toBe(true));
    await session("b");
    await ctl({ type: "attach", sessionId: "b" });

    await session("a");
    await ctl({ type: "attach", sessionId: "a", resume: true });
    expect((await ctl({ type: "status", sessionId: "a" })).status?.attached).toBe(true);
    expect((await ctl({ type: "status", sessionId: "b" })).status?.attached).toBe(true);
    expect(owner.sent.at(-1)).toBe(
      "Attached to session-2 (reconnected). session stays the front desk.",
    );
  });

  it("records a takeover, so the session that lost its place does not take it back", async () => {
    const a = await session("a");
    const first = await ctl({ type: "attach", sessionId: "a" });
    // Another session takes over a's identity on purpose.
    await session("a2");
    await ctl({
      type: "attach",
      sessionId: "a2",
      identity: { id: first.identity?.id ?? "" },
      takeover: true,
    });
    a.close();
    await session("a");
    await expect(ctl({ type: "attach", sessionId: "a", resume: true })).rejects.toMatchObject({
      code: "taken",
    });
    // Its own attachment ended in the takeover, so it stays refused once a2 is gone too.
    await ctl({ type: "detach", sessionId: "a2" });
    await expect(ctl({ type: "attach", sessionId: "a", resume: true })).rejects.toMatchObject({
      code: "not-resumable",
    });
  });

  const SETTINGS = {
    tagOverrides: [{ tag: "bug", watch: { route: "triage" } }],
    offline: "hold",
  };

  it("gives a resumed session back the settings it recorded", async () => {
    const a = await session("a");
    const fresh = await ctl({ type: "attach", sessionId: "a" });
    expect(fresh.settings).toBeUndefined();
    await ctl({ type: "settings", sessionId: "a", settings: { tagOverrides: [] } });
    await ctl({ type: "settings", sessionId: "a", settings: SETTINGS });
    a.close();
    await vi.waitFor(() => expect(store.sessions.resumable("a")).toBe(true));

    await session("a");
    const resumed = await ctl({ type: "attach", sessionId: "a", resume: true });
    expect(resumed.settings).toEqual(SETTINGS);
  });

  it("routes replies and presses to who made the message, across a switchboard restart", async () => {
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a" });
    const bAttach = await ctl({ type: "attach", sessionId: "b" });
    const sent = await ctl({
      type: "send",
      sessionId: "b",
      text: "pick one",
      buttons: [[{ text: "Yes", label: "yes" }]],
    });
    const messageId = sent.sent?.messageIds[0] as number;
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();

    // After the restart b comes back as a new harness session under its identity.
    await startServer();
    const events = async (id: string) => {
      const bridge = await SwitchboardConnection.connect(socketPath);
      open.push(bridge);
      const seen: SessionEvent[] = [];
      bridge.onEvent((event) => seen.push(event));
      await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
      return seen;
    };
    const a = await events("a");
    await ctl({ type: "attach", sessionId: "a", resume: true });
    const b = await events("b2");
    await ctl({ type: "attach", sessionId: "b2", identity: { id: bAttach.identity?.id ?? "" } });

    await server.deliverMessage({ ...incoming("a reply to b"), replyTo: messageId });
    const press = {
      type: "button-press",
      chatId: OWNER_CHAT,
      messageId,
      text: "Yes",
      label: "yes",
      user: { id: OWNER_CHAT, name: "Owner", access: "owner" },
    } as const;
    server.buttonPressed(press);

    await vi.waitFor(() => expect(b).toHaveLength(3));
    expect(b.slice(1)).toMatchObject([{ type: "message", text: "a reply to b" }, press]);
    expect(a.filter((event) => event.type === "message")).toEqual([]);
  });

  it("keeps the settings across a switchboard restart", async () => {
    await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "settings", sessionId: "a", settings: SETTINGS });
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();

    await startServer();
    await session("a");
    const resumed = await ctl({ type: "attach", sessionId: "a", resume: true });
    expect(resumed.settings).toEqual(SETTINGS);
  });

  it("keeps a session's watches with its settings and restores them on attach", async () => {
    await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "tags", sessionId: "a", overrides: [{ tag: "bug" }] });
    // The plugin's settings keep the switchboard's watches.
    await ctl({ type: "settings", sessionId: "a", settings: SETTINGS });
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();

    await startServer();
    await session("a");
    const resumed = await ctl({ type: "attach", sessionId: "a", resume: true });
    expect(resumed.settings).toMatchObject(SETTINGS);
    const tags = await ctl({ type: "tags", sessionId: "a" });
    expect(tags.tags?.overrides).toEqual([{ tag: "bug" }]);

    // Dropping them drops them from the store too.
    await ctl({ type: "tags", sessionId: "a", overrides: [] });
    const identity = resumed.identity?.id ?? "";
    expect(JSON.parse(store.sessions.settings(identity) ?? "{}")).toEqual(SETTINGS);
  });

  it("keeps a setting the session's tools change, tells the session, and keeps it from settings", async () => {
    const a = await session("a");
    const events: unknown[] = [];
    a.onEvent((event) => events.push(event));
    const attached = await ctl({ type: "attach", sessionId: "a" });
    const identity = attached.identity?.id ?? "";
    const handlers = { "*": { route: "triage", instructions: "be brief" } };
    expect(
      (await ctl({ type: "session-setting", sessionId: "a", key: "widgetHandlers" })).setting,
    ).toBeNull();
    await ctl({ type: "session-setting", sessionId: "a", key: "widgetHandlers", value: handlers });
    await vi.waitFor(() =>
      expect(events).toContainEqual({ type: "setting", key: "widgetHandlers", value: handlers }),
    );
    // A settings write of the plugin's leaves it as it is.
    await ctl({
      type: "settings",
      sessionId: "a",
      settings: { ...SETTINGS, widgetHandlers: { "*": { route: "agent" } } },
    });
    expect(JSON.parse(store.sessions.settings(identity) ?? "{}")).toEqual({
      ...SETTINGS,
      widgetHandlers: handlers,
    });
    expect(
      (await ctl({ type: "session-setting", sessionId: "a", key: "widgetHandlers" })).setting,
    ).toEqual(handlers);
    await ctl({ type: "session-setting", sessionId: "a", key: "widgetHandlers", value: null });
    expect(JSON.parse(store.sessions.settings(identity) ?? "{}")).toEqual(SETTINGS);
  });

  it("records settings only from the attached session", async () => {
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a" });
    await expect(
      ctl({ type: "settings", sessionId: "b", settings: SETTINGS }),
    ).rejects.toMatchObject({ code: "not-attached" });
    expect(store.sessions.settings("b")).toBeUndefined();
  });

  it("forgets the settings on a deliberate detach", async () => {
    const a = await session("a");
    const attached = await ctl({ type: "attach", sessionId: "a" });
    const identity = attached.identity?.id ?? "";
    await ctl({ type: "settings", sessionId: "a", settings: SETTINGS });
    expect(store.sessions.settings(identity)).toBe(JSON.stringify(SETTINGS));
    await ctl({ type: "detach", sessionId: "a" });
    a.close();
    await vi.waitFor(() => expect(server.sessions).toBe(0));
    expect(store.sessions.settings(identity)).toBeUndefined();

    // A fresh attach afterwards starts with none.
    await session("a");
    expect((await ctl({ type: "attach", sessionId: "a" })).settings).toBeUndefined();
  });

  it("keeps the settings of a session that dropped while another stayed, for when it comes back", async () => {
    const a = await session("a");
    await session("b");
    const first = await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "settings", sessionId: "a", settings: SETTINGS });
    await ctl({ type: "attach", sessionId: "b" });
    a.close();
    await vi.waitFor(() => expect(store.sessions.resumable("a")).toBe(true));
    // Its harness restarted under a new session id, and presents its identity.
    await session("a2");
    const back = await ctl({
      type: "attach",
      sessionId: "a2",
      identity: { id: first.identity?.id ?? "" },
    });
    expect(back.identity).toEqual({ ...first.identity, fresh: false });
    expect(back.settings).toEqual(SETTINGS);
  });
});

describe("switchboard IPC: the owner's /frontdesk across a reconnect", () => {
  let dir: string;
  let socketPath: string;
  let owner: FakeOwner;
  let store: MessageStore;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];
  /** Each session's identity, by its name. */
  const ids = new Map<string, string>();

  async function startServer(): Promise<void> {
    server = new SwitchboardServer({
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      sessions: store.sessions,
    });
    await server.listen(socketPath);
  }

  async function restart(): Promise<void> {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await startServer();
  }

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  /**
   * Connects a front-desk capable session `name` and attaches it under its
   * identity: on purpose the first time, by itself (`ifUnattached`, as after a
   * switchboard restart) when `again`.
   */
  async function attach(name: string, again = false): Promise<void> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    await bridge.request({ type: "register", sessionId: name, label: `project-${name}` });
    const known = ids.get(name);
    const reply = await ctl({
      type: "attach",
      sessionId: name,
      identity: { ...(known !== undefined && { id: known }), name },
      roles: ["front-desk"],
      ...(again && { ifUnattached: true }),
    });
    ids.set(name, reply.identity?.id ?? "");
  }

  const front = () => server.attachedSessions().find((session) => session.frontDesk)?.name;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-front-choice-"));
    socketPath = path.join(dir, "bot.sock");
    owner = new FakeOwner();
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    ids.clear();
    await startServer();
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("gives the role back to the chosen session when it reconnects after a switchboard restart", async () => {
    await attach("a");
    await attach("b");
    await server.makeFrontDesk(ids.get("b") ?? "");
    expect(front()).toBe("b");

    await restart();
    // a comes back first and takes the role as usual; b gets it back when it reconnects.
    await attach("a", true);
    expect(front()).toBe("a");
    await attach("b", true);
    expect(front()).toBe("b");
    await vi.waitFor(() =>
      expect(owner.sent).toContain("Front desk is now b (the owner's /frontdesk, restored)."),
    );

    // The choice stands: the next restart gives it back again.
    await restart();
    await attach("a", true);
    await attach("b", true);
    expect(front()).toBe("b");
  });

  it("does not flip back once the owner chose another session", async () => {
    await attach("a");
    await attach("b");
    await server.makeFrontDesk(ids.get("b") ?? "");
    await restart();
    await attach("a", true);
    expect(await server.makeFrontDesk(ids.get("a") ?? "")).toMatchObject({ status: "already" });
    await attach("b", true);
    expect(front()).toBe("a");
    expect(store.sessions.frontDeskChoice()).toBe(ids.get("a"));
  });

  it("forgets the choice when the chosen session detaches on purpose", async () => {
    await attach("a");
    await attach("b");
    await server.makeFrontDesk(ids.get("b") ?? "");
    await ctl({ type: "detach", sessionId: "b" });
    expect(front()).toBe("a");
    expect(store.sessions.frontDeskChoice()).toBeUndefined();
    await restart();
    await attach("a", true);
    await attach("b", true);
    expect(front()).toBe("a");
  });

  it("forgets the choice when the role moves away while the chosen session is attached", async () => {
    await attach("a");
    await attach("b");
    await server.makeFrontDesk(ids.get("b") ?? "");
    // b stops being capable: the role goes to a, while b stays attached.
    await ctl({ type: "roles", sessionId: "b", roles: [] });
    expect(front()).toBe("a");
    expect(store.sessions.frontDeskChoice()).toBeUndefined();
  });

  it("gives the role to a session out of limits on the owner's word, and says until when", async () => {
    await attach("a");
    await attach("b");
    const resetsAt = Date.now() + 2 * 60 * 60 * 1000;
    await ctl({
      type: "limits",
      sessionId: "b",
      windows: [{ kind: "five_hour", percentUsed: 100, resetsAt }],
      limited: true,
      resetsAt,
    });
    const choice = await server.makeFrontDesk(ids.get("b") ?? "");
    expect(choice).toMatchObject({ status: "moved", name: "b", limited: { resetsAt } });
    // The owner's word holds: b is the front desk, its messages wait for the limit.
    expect(front()).toBe("b");
    const limited = choice.status === "moved" ? choice.limited : undefined;
    expect(limited?.until).toMatch(/^ until (\w{3} )?\d\d:\d\d$/);
    expect(frontDeskLimitWarning("b", limited)).toBe(
      ` ⚠️ b is out of its usage limits${limited?.until}: messages for the front desk are held until then.`,
    );
    expect(await server.makeFrontDesk(ids.get("b") ?? "")).toMatchObject({
      status: "already",
      limited: { resetsAt },
    });
    // A new limit report fails the role over to a (limits win), and forgets the choice.
    await ctl({ type: "limits", sessionId: "b", windows: [], limited: true });
    expect(front()).toBe("a");
    expect(store.sessions.frontDeskChoice()).toBeUndefined();
    // Chosen again, without a known reset time.
    const again = await server.makeFrontDesk(ids.get("b") ?? "");
    expect(again).toMatchObject({ status: "moved", name: "b", limited: { until: "" } });
    expect(again.status === "moved" && again.limited?.resetsAt).toBe(undefined);
    expect(front()).toBe("b");
    expect(frontDeskLimitWarning("b", { until: "" })).toBe(
      " ⚠️ b is out of its usage limits (reset time unknown): messages for the front desk are held until it has headroom again.",
    );
    expect(frontDeskLimitWarning("b", undefined)).toBe("");
  });

  it("keeps the choice while the chosen session's connection is gone", async () => {
    await attach("a");
    await attach("b");
    await server.makeFrontDesk(ids.get("b") ?? "");
    open[1]?.close();
    await vi.waitFor(() => expect(front()).toBe("a"));
    expect(store.sessions.frontDeskChoice()).toBe(ids.get("b"));
    await attach("b", true);
    expect(front()).toBe("b");
  });
});

describe("switchboard IPC: session identities (#225)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function session(id: string): Promise<SwitchboardConnection> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return bridge;
  }

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-identity-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    server = new SwitchboardServer({
      messenger: new FakeOwner(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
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

  it("gives a harness an identity on its first attach, and the same one when it comes back", async () => {
    const a = await session("a");
    const first = await ctl({
      type: "attach",
      sessionId: "a",
      identity: { name: "proj", project: "/work/proj", host: "box", user: "me" },
    });
    expect(first.identity).toMatchObject({ name: "proj", fresh: true });
    const id = first.identity?.id ?? "";
    expect(isUuid(id)).toBe(true);
    expect(store.sessions.identity(id)).toMatchObject({
      project: "/work/proj",
      host: "box",
      user: "me",
    });
    expect((await ctl({ type: "status", sessionId: "a" })).status?.attachedIdentity).toEqual({
      id,
      name: "proj",
    });
    await ctl({ type: "settings", sessionId: "a", settings: { offline: "hold" } });
    a.close();
    await vi.waitFor(() => expect(server.sessions).toBe(0));

    // The harness restarted (or `/clear`ed into a new session id) and presents it: it resumes.
    await session("b");
    const back = await ctl({
      type: "attach",
      sessionId: "b",
      resume: true,
      identity: { id, name: "proj" },
    });
    expect(back.identity).toEqual({ id, name: "proj", fresh: false });
    expect(back.settings).toEqual({ offline: "hold" });
  });

  it("gives model calls to capable runners in turn, and takes their pictures back", async () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const capability = (plan: string, ready = true) => ({
      capability: "images.generate" as const,
      provider: "codex",
      harness: "codex",
      plan,
      models: [{ model: "gpt-image-2", edits: true, sizes: ["auto"] }],
      ready: ready ? { ok: true as const } : { ok: false as const, why: "not signed in" },
    });
    const link = async (
      sessionId: string,
      runner: string,
      harnesses: string[],
      capabilities: ReturnType<typeof capability>[],
    ) => {
      const connection = await SwitchboardConnection.connect(socketPath);
      open.push(connection);
      const events: SessionEvent[] = [];
      connection.onEvent((event) => events.push(event));
      await connection.request({
        type: "runner",
        sessionId,
        name: sessionId,
        modelFacts: { runner, harnesses, capabilities },
      });
      return { connection, events, sessionId };
    };
    type Linked = Awaited<ReturnType<typeof link>>;
    const given = async (linked: Linked) => {
      await vi.waitFor(() =>
        expect(linked.events.some((event) => event.type === "model-call")).toBe(true),
      );
      const event = linked.events.find((each) => each.type === "model-call");
      linked.events.length = 0;
      if (event?.type !== "model-call") {
        throw new Error("no call");
      }
      return event;
    };
    const answer = async (linked: Linked, call: string) => {
      const upload = await linked.connection.request({
        type: "upload",
        sessionId: linked.sessionId,
        name: "picture.png",
        data: Buffer.from(PNG).toString("base64"),
      });
      return linked.connection.request({
        type: "model-call-result",
        sessionId: linked.sessionId,
        call,
        images: [{ upload: upload.transfer?.id ?? "", mime: "image/png" }],
        usage: { output_tokens: 7 },
      });
    };
    const request = { capability: "images.generate" as const, provider: "codex", prompt: "a cat" };
    // None linked: unavailable at once.
    expect(await server.callModel(request, new AbortController().signal)).toMatchObject({
      ok: false,
      failure: { kind: "unavailable" },
    });
    // One runner serves two plans of its user (a plan that isn't ready is no candidate); another
    // runs no harness that makes images.
    const first = await link(
      "one",
      "0123456789abcdef",
      ["codex"],
      [capability("work"), capability("home"), capability("spare", false)],
    );
    const second = await link("two", "fedcba9876543210", ["claude"], []);
    expect(server.modelServers("images.generate").map((each) => each.ready.ok)).toEqual([
      true,
      false,
      true,
    ]);
    // An edit: its input is a transfer the runner fetches.
    const pending = server.callModel(
      { ...request, inputs: [{ bytes: PNG, mime: "image/png", name: "in.png" }] },
      new AbortController().signal,
    );
    const event = await given(first);
    expect(event).toMatchObject({
      harness: "codex",
      plan: "home",
      request: { model: "gpt-image-2", prompt: "a cat", inputs: [{ size: PNG.length }] },
    });
    const transfer = event.request.inputs?.[0]?.transfer ?? "";
    const chunk = await first.connection.request({
      type: "fetch",
      sessionId: "one",
      transfer,
      offset: 0,
    });
    expect(Buffer.from(chunk.chunk?.data ?? "", "base64")).toEqual(Buffer.from(PNG));
    // Only the runner it was given answers it.
    await expect(answer(second, event.call)).rejects.toMatchObject({ code: "bad-request" });
    await answer(first, event.call);
    expect(await pending).toMatchObject({
      ok: true,
      images: [{ mime: "image/png" }],
      usage: { output_tokens: 7 },
      model: "gpt-image-2",
      runner: "0123456789abcdef",
      plan: "home",
      // The runner as the token meters name it: its session, here with no identity.
      source: { runner: "one", plan: "home" },
    });
    // The next goes to the other plan, in turn.
    const next = server.callModel(request, new AbortController().signal);
    const nextEvent = await given(first);
    expect(nextEvent.plan).toBe("work");
    // A picture that isn't one is not taken.
    const junk = await first.connection.request({
      type: "upload",
      sessionId: "one",
      name: "x.png",
      data: Buffer.from("not a picture").toString("base64"),
    });
    await first.connection.request({
      type: "model-call-result",
      sessionId: "one",
      call: nextEvent.call,
      images: [{ upload: junk.transfer?.id ?? "", mime: "image/png" }],
    });
    expect(await next).toMatchObject({
      ok: false,
      failure: { message: "the runner sent no picture" },
    });
    // A limit with a time it lifts takes that plan out until then.
    const limited = server.callModel(request, new AbortController().signal);
    const limitedEvent = await given(first);
    await first.connection.request({
      type: "model-call-result",
      sessionId: "one",
      call: limitedEvent.call,
      error: {
        kind: "limited",
        message: "the plan's limit is reached",
        retryAt: Date.now() + 3_600_000,
      },
    });
    expect(await limited).toMatchObject({ ok: false, failure: { kind: "limited" } });
    expect(limitedEvent.plan).toBe("home");
    for (let n = 0; n < 2; n++) {
      const call = server.callModel(request, new AbortController().signal);
      const each = await given(first);
      await answer(first, each.call);
      expect(await call).toMatchObject({ ok: true, plan: "work" });
    }
    // The caller ends a call: the runner is told.
    const abort = new AbortController();
    const ended = server.callModel(request, abort.signal);
    const endedEvent = await given(first);
    abort.abort();
    expect(await ended).toMatchObject({ ok: false, failure: { kind: "failed" } });
    await vi.waitFor(() =>
      expect(first.events).toContainEqual({ type: "model-call-cancel", call: endedEvent.call }),
    );
    first.events.length = 0;
    // Its runner goes away: the call fails alone, given to no other.
    const gone = server.callModel(request, new AbortController().signal);
    await given(first);
    first.connection.close();
    expect(await gone).toMatchObject({
      ok: false,
      failure: { message: "the runner making it went away" },
    });
    expect(second.events).toEqual([]);
  });

  it("gives an old plugin (no identity) the one its session attached under", async () => {
    const a = await session("a");
    const first = await ctl({ type: "attach", sessionId: "a" });
    a.close();
    await vi.waitFor(() => expect(server.sessions).toBe(0));
    await session("a");
    const again = await ctl({ type: "attach", sessionId: "a", resume: true });
    expect(again.identity).toEqual({ ...first.identity, fresh: false });
  });

  it("refuses a second live claim of an identity unless it takes over on purpose", async () => {
    await session("a");
    await session("b");
    const first = await ctl({ type: "attach", sessionId: "a", identity: { name: "proj" } });
    const id = first.identity?.id ?? "";
    await expect(
      ctl({ type: "attach", sessionId: "b", identity: { id, name: "proj" } }),
    ).rejects.toMatchObject({ code: "claimed" });
    expect((await ctl({ type: "status", sessionId: "a" })).status?.attached).toBe(true);

    const taken = await ctl({
      type: "attach",
      sessionId: "b",
      identity: { id, name: "proj" },
      takeover: true,
    });
    expect(taken.identity).toEqual({ id, name: "proj", fresh: false });
    expect((await ctl({ type: "status", sessionId: "b" })).status?.attached).toBe(true);
  });

  it("lets a different identity take over as before", async () => {
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a", identity: { name: "one" } });
    const other = await ctl({ type: "attach", sessionId: "b", identity: { name: "two" } });
    expect(other.identity?.fresh).toBe(true);
    expect((await ctl({ type: "status", sessionId: "b" })).status?.attached).toBe(true);
  });

  it("forgets an identity: detaches the session and drops what it held", async () => {
    await session("a");
    const first = await ctl({ type: "attach", sessionId: "a", identity: { name: "proj" } });
    const id = first.identity?.id ?? "";
    await ctl({ type: "settings", sessionId: "a", settings: { offline: "hold" } });
    const forgot = await ctl({ type: "forget", sessionId: "a", identity: id });
    expect(forgot.forgotten).toBe(true);
    expect((await ctl({ type: "status", sessionId: "a" })).status?.attached).toBe(false);
    expect(store.sessions.identity(id)).toBeUndefined();
    expect(store.sessions.settings(id)).toBeUndefined();

    // Presenting the forgotten id gets a new identity, with nothing held.
    const again = await ctl({ type: "attach", sessionId: "a", identity: { id, name: "proj" } });
    expect(again.identity?.fresh).toBe(true);
    expect(again.identity?.id).not.toBe(id);
    expect(again.settings).toBeUndefined();
  });

  it("refuses to forget an identity another live harness is attached under", async () => {
    await session("a");
    await session("b");
    const first = await ctl({ type: "attach", sessionId: "a", identity: { name: "proj" } });
    await expect(
      ctl({ type: "forget", sessionId: "b", identity: first.identity?.id ?? "" }),
    ).rejects.toMatchObject({ code: "claimed" });
  });
});

/** Sessions' own topics in the owner's chat, in memory (dm-topics.ts in the switchboard). */
class FakeTopics implements SessionTopics {
  enabled = false;
  enables = 0;
  #next = 500;
  readonly topics = new Map<string, number>();
  readonly names = new Map<number, string>();
  statusThread: number | undefined;

  async enable(): Promise<boolean> {
    if (!this.enabled) {
      this.enables++;
      this.enabled = true;
    }
    return true;
  }

  async ensure(identity: string, name: string): Promise<number | undefined> {
    if (!this.enabled) {
      return undefined;
    }
    let threadId = this.topics.get(identity);
    if (threadId === undefined) {
      threadId = this.#next++;
      this.topics.set(identity, threadId);
      this.names.set(threadId, name);
    }
    return threadId;
  }

  known(identity: string): number | undefined {
    return this.topics.get(identity);
  }

  othersKnown(identity: string): boolean {
    return [...this.topics.keys()].some((other) => other !== identity);
  }

  identityOf(threadId: number): string | undefined {
    for (const [identity, thread] of this.topics) {
      if (thread === threadId) {
        return identity;
      }
    }
    return undefined;
  }

  async status(): Promise<number | undefined> {
    if (!this.enabled) {
      return undefined;
    }
    this.statusThread ??= this.#next++;
    return this.statusThread;
  }

  adopt(identity: string, threadId: number): void {
    this.topics.set(identity, threadId);
  }

  /** Topics by name (`runnerTopic`), as dm-topics.ts keeps `topic:<name>`. */
  readonly byName = new Map<string, number>();

  /** A topic by name, made on first use (the server's `runnerTopic`). */
  async runnerTopic(name: string): Promise<number | undefined> {
    let threadId = this.byName.get(name);
    if (threadId === undefined) {
      threadId = this.#next++;
      this.byName.set(name, threadId);
      this.names.set(threadId, name);
    }
    return threadId;
  }

  named(name: string): number | undefined {
    return this.byName.get(name);
  }

  forgetNamed(threadId: number): void {
    for (const [name, thread] of this.byName) {
      if (thread === threadId) {
        this.byName.delete(name);
      }
    }
  }

  async recreate(identity: string): Promise<number | undefined> {
    const threadId = this.#next++;
    this.topics.set(identity, threadId);
    this.names.set(threadId, `remade ${identity}`);
    return threadId;
  }
}

/** The owner's own message in a thread of the owner's chat. */
function inThread(text: string, threadId?: number): IncomingMessage {
  return {
    text,
    chat: { id: OWNER_CHAT, type: "private", ...(threadId !== undefined && { threadId }) },
    from: { id: OWNER_CHAT, name: "Owner" },
  };
}

describe("switchboard IPC: threaded DMs per session (#225)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let owner: FakeOwner;
  let topics: FakeTopics;
  let renames: [number | undefined, string][];
  /** What renaming each topic fails with. */
  let renameFails: Map<number, Error>;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function session(id: string): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return { id, bridge, events };
  }

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  /** Attaches a session under a name; its identity's id. */
  async function attach(sessionId: string, name: string, id?: string): Promise<string> {
    const reply = await ctl({
      type: "attach",
      sessionId,
      identity: { ...(id !== undefined && { id }), name },
    });
    return reply.identity?.id ?? "";
  }

  const texts = (events: SessionEvent[]): string[] =>
    events.flatMap((event) => (event.type === "message" ? [event.text] : []));

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-dm-topics-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    owner = new FakeOwner();
    topics = new FakeTopics();
    renames = [];
    renameFails = new Map();
    server = new SwitchboardServer({
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT || chatId === STRANGER || chatId === GROUP_CHAT,
      sessionTopics: topics,
      renameRunnerTopic: async (threadId, name) => {
        const failure = renameFails.get(threadId);
        if (failure !== undefined) {
          throw failure;
        }
        renames.push([threadId, name]);
      },
      topicStatusDelayMs: 10,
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

  it("leaves a single session's chat as it was", async () => {
    const a = await session("a");
    await attach("a", "alpha");
    await server.deliverMessage(inThread("hi"));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["hi"]));
    expect(topics.enables).toBe(0);
    expect(topics.topics.size).toBe(0);
    expect(owner.all.every((sent) => sent.threadId === undefined)).toBe(true);
    await ctl({ type: "send", sessionId: "a", text: "answer" });
    expect(owner.all.at(-1)).toEqual({ chatId: OWNER_CHAT, text: "answer" });
  });

  it("turns topics on for a second session, with a topic each and the notices in Status", async () => {
    await session("a");
    await session("b");
    const alpha = await attach("a", "alpha");
    const beta = await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    expect(topics.enables).toBe(1);
    expect(topics.names.get(topics.known(alpha) ?? 0)).toBe("alpha");
    expect(topics.names.get(topics.known(beta) ?? 0)).toBe("beta");
    expect(topics.statusThread).toBeDefined();
    const notice = owner.all.find((sent) => sent.text.startsWith("Attached to beta"));
    expect(notice?.threadId).toBe(topics.statusThread);
    await vi.waitFor(() =>
      expect(renames).toEqual(
        expect.arrayContaining([
          [topics.known(alpha), "alpha 🟢"],
          [topics.known(beta), "beta 🟢"],
        ]),
      ),
    );
  });

  it("routes the owner's messages by topic; General and Status go to the front desk", async () => {
    const a = await session("a");
    const b = await session("b");
    const alpha = await attach("a", "alpha");
    const beta = await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    await server.deliverMessage(inThread("to beta", topics.known(beta)));
    await server.deliverMessage(inThread("to alpha", topics.known(alpha)));
    await server.deliverMessage(inThread("in general"));
    await server.deliverMessage(inThread("in status", topics.statusThread));
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["to beta"]));
    await vi.waitFor(() =>
      expect(texts(a.events)).toEqual(["to alpha", "in general", "in status"]),
    );
  });

  it("sends a session's messages to the owner into its own topic unless it names one", async () => {
    await session("a");
    await session("b");
    await attach("a", "alpha");
    const beta = await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    await ctl({ type: "send", sessionId: "b", text: "from beta" });
    expect(owner.all.at(-1)).toEqual({
      chatId: OWNER_CHAT,
      text: "from beta",
      threadId: topics.known(beta),
    });
    await ctl({ type: "send", sessionId: "b", text: "elsewhere", threadId: 9 });
    // Outside its own topic, the post starts with who wrote it (attribution; plain here).
    expect(owner.all.at(-1)).toEqual({
      chatId: OWNER_CHAT,
      text: "beta\nelsewhere",
      threadId: 9,
    });
  });

  it("marks a detached session's topic offline, holds its messages and delivers them on return", async () => {
    const a = await session("a");
    const b = await session("b");
    await attach("a", "alpha");
    const beta = await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    const thread = topics.known(beta);
    await ctl({ type: "detach", sessionId: "b" });
    await vi.waitFor(() => expect(renames).toContainEqual([thread, "beta 🔴"]));
    const detached = owner.all.find((sent) => sent.text.startsWith("beta detached"));
    expect(detached?.threadId).toBe(topics.statusThread);

    expect(await server.deliverMessage(inThread("first", thread))).toBe(false);
    expect(await server.deliverMessage(inThread("second", thread))).toBe(false);
    const replies = owner.all.filter((sent) => sent.text === offlineReply("beta"));
    expect(replies).toEqual([{ chatId: OWNER_CHAT, text: offlineReply("beta"), threadId: thread }]);
    expect(texts(a.events)).toEqual([]);
    expect(texts(b.events)).toEqual([]);

    await attach("b", "beta", beta);
    // Delivered together, in one batch (#225).
    await vi.waitFor(() =>
      expect(
        b.events.flatMap((event) =>
          event.type === "held-messages" ? [event.messages.map((m) => m.text)] : [],
        ),
      ).toEqual([["first", "second"]]),
    );
    expect(texts(b.events)).toEqual([]);
    await vi.waitFor(() => expect(renames.at(-1)).toEqual([thread, "beta 🟢"]));
    expect(texts(a.events)).toEqual([]);

    // Away again: the reply comes once more.
    await ctl({ type: "detach", sessionId: "b" });
    await vi.waitFor(() => expect(renames.at(-1)).toEqual([thread, "beta 🔴"]));
    await server.deliverMessage(inThread("third", thread));
    expect(owner.all.filter((sent) => sent.text === offlineReply("beta"))).toHaveLength(2);
  });

  it("makes a session's topic the owner deleted again when it comes back", async () => {
    await session("a");
    const b = await session("b");
    await attach("a", "alpha");
    const beta = await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    const thread = topics.known(beta) as number;
    await ctl({ type: "detach", sessionId: "b" });
    await vi.waitFor(() => expect(renames).toContainEqual([thread, "beta 🔴"]));
    // The owner deletes the topic in Telegram.
    renameFails.set(thread, new GoneTopicError(thread));
    await attach("b", "beta", beta);
    await vi.waitFor(() => expect(topics.known(beta)).not.toBe(thread));
    const remade = topics.known(beta) as number;
    await vi.waitFor(() => expect(renames.at(-1)).toEqual([remade, "beta 🟢"]));
    await server.deliverMessage(inThread("in the new topic", remade));
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["in the new topic"]));
    await ctl({ type: "send", sessionId: "b", text: "from beta" });
    expect(owner.all.at(-1)).toEqual({ chatId: OWNER_CHAT, text: "from beta", threadId: remade });
  });

  it("makes no topic again when renaming fails for another reason", async () => {
    await session("a");
    await session("b");
    await attach("a", "alpha");
    const beta = await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    const thread = topics.known(beta) as number;
    await vi.waitFor(() => expect(renames).toContainEqual([thread, "beta 🟢"]));
    renameFails.set(thread, new Error("Bad Request: not enough rights to manage topics"));
    await ctl({ type: "detach", sessionId: "b" });
    await attach("b", "beta", beta);
    await ctl({ type: "detach", sessionId: "b" });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(topics.known(beta)).toBe(thread);
    expect(topics.topics.size).toBe(2);
  });

  // A runner's session attaches on its own (Claude Code: the plugin, after the runner's connect
  // command; Codex: the runner, as it links): before its runner links, while, or after.
  it.each([
    "before its runner links",
    "while its runner links",
    "after its runner linked",
  ] as const)(
    "gives a runner's session attaching %s one topic, kept after a switchboard restart",
    async (order) => {
      await server.close();
      let made: ((threadId: number) => void) | undefined;
      const options = (runnerTopic: (name: string) => Promise<number | undefined>) => ({
        messenger: owner,
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId: number) => chatId === OWNER_CHAT,
        sessionTopics: topics,
        runnerTopic,
        renameRunnerTopic: async (threadId: number, name: string) => {
          renames.push([threadId, name]);
        },
        topicStatusDelayMs: 10,
        sessions: store.sessions,
      });
      server = new SwitchboardServer(
        options(
          (name) =>
            new Promise((resolve) => {
              made = (threadId) => {
                topics.names.set(threadId, name);
                resolve(threadId);
              };
            }),
        ),
      );
      await server.listen(socketPath);
      // Another session is attached: the sessions get topics of their own.
      await session("a");
      await attach("a", "alpha");
      await session("c");
      const link = await SwitchboardConnection.connect(socketPath);
      open.push(link);
      let codex = "";
      if (order === "before its runner links") {
        codex = await attach("c", "codex-chat");
        await vi.waitFor(() => expect(topics.known(codex)).toBeDefined());
      }
      const linked = link.request({ type: "runner", sessionId: "c", name: "codex-chat" });
      if (order !== "before its runner links") {
        await vi.waitFor(() => expect(made).toBeDefined());
      }
      if (order === "while its runner links") {
        codex = await attach("c", "codex-chat");
        // The topic sync runs meanwhile; it makes no topic of its own for the session.
        await vi.waitFor(() => expect(topics.enables).toBe(1));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(topics.known(codex)).toBeUndefined();
      }
      made?.(500);
      const thread = (await linked).runner?.threadId;
      expect(thread).toBeDefined();
      if (order === "after its runner linked") {
        codex = await attach("c", "codex-chat");
      }
      await vi.waitFor(() => expect(topics.known(codex)).toBe(thread));
      expect([...topics.names.values()].filter((name) => name === "codex-chat")).toHaveLength(1);

      // The switchboard restarts: the runner links again before the session attaches again.
      link.close();
      await server.close();
      server = new SwitchboardServer(options(async () => 501));
      await server.listen(socketPath);
      await session("c");
      const again = await SwitchboardConnection.connect(socketPath);
      open.push(again);
      const relinked = await again.request({ type: "runner", sessionId: "c", name: "codex-chat" });
      expect(relinked.runner?.threadId).toBe(thread);
      await ctl({ type: "attach", sessionId: "c", ifUnattached: true, identity: { id: codex } });
      expect(topics.known(codex)).toBe(thread);
    },
  );

  it("gives a second session with a taken name a free one (#231)", async () => {
    await session("a");
    await session("b");
    await session("c");
    await attach("a", "teleclaude");
    const second = await attach("b", "TeleClaude");
    const third = await attach("c", "teleclaude");
    expect(store.sessions.identity(second)?.name).toBe("TeleClaude-2");
    expect(store.sessions.identity(third)?.name).toBe("teleclaude-3");
    await vi.waitFor(() =>
      expect(topics.names.get(topics.known(second) ?? 0)).toBe("TeleClaude-2"),
    );
    // Back after a restart, the second keeps its name although the plain one is free.
    await ctl({ type: "detach", sessionId: "a" });
    await ctl({ type: "detach", sessionId: "b" });
    await attach("b", "TeleClaude", second);
    expect(store.sessions.identity(second)?.name).toBe("TeleClaude-2");
  });

  it("lets a session name itself; its topic follows, and the name outlives a reattach (#231)", async () => {
    const a = await session("a");
    await session("b");
    const alpha = await attach("a", "alpha");
    await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    const thread = topics.known(alpha);
    await vi.waitFor(() => expect(renames).toContainEqual([thread, "alpha 🟢"]));

    const reply = await ctl({ type: "rename", sessionId: "a", name: "  tlc  main 🟢" });
    expect(reply.identity).toEqual({ id: alpha, name: "tlc main", fresh: false });
    // Its own connection hears it too (the rename may come from its MCP server).
    await vi.waitFor(() =>
      expect(a.events).toContainEqual({ type: "renamed", name: "tlc main", by: "session" }),
    );
    await vi.waitFor(() => expect(renames.at(-1)).toEqual([thread, "tlc main 🟢"]));
    const listed = (await ctl({ type: "sessions", sessionId: "b" })).sessions ?? [];
    expect(listed.map((s) => s.name)).toContain("tlc main");

    // Taken (whatever the case), or not a name: refused.
    await expect(ctl({ type: "rename", sessionId: "a", name: "BETA" })).rejects.toThrow(
      /another attached session goes by beta/,
    );
    await expect(ctl({ type: "rename", sessionId: "a", name: "two\nlines" })).rejects.toThrow(
      /one line/,
    );
    // An unattached session names nothing.
    await session("c");
    await expect(ctl({ type: "rename", sessionId: "c", name: "gamma" })).rejects.toThrow(
      /not attached/,
    );

    // Attaching again with the folder's name keeps the chosen one.
    await ctl({ type: "detach", sessionId: "a" });
    await attach("a", "alpha", alpha);
    expect(store.sessions.identity(alpha)?.name).toBe("tlc main");
  });

  it("lets a runner's explicit name replace one the session gave itself before it started", async () => {
    await session("a");
    await session("b");
    const alpha = await attach("a", "alpha");
    await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    const thread = topics.known(alpha);
    await ctl({ type: "rename", sessionId: "a", name: "self-named" });
    const namedAt = store.sessions.identity(alpha)?.namedAt as number;
    expect(namedAt).toBeGreaterThan(0);

    // The same run starts claude again: its name given before the session named itself stays.
    await ctl({ type: "detach", sessionId: "a" });
    await ctl({
      type: "attach",
      sessionId: "a",
      identity: { id: alpha, name: "dev-mac", nameGivenAt: namedAt - 1000 },
    });
    expect(store.sessions.identity(alpha)?.name).toBe("self-named");
    // Without nameGivenAt (the folder's name): the self-given one stays too.
    await ctl({ type: "detach", sessionId: "a" });
    await attach("a", "alpha", alpha);
    expect(store.sessions.identity(alpha)?.name).toBe("self-named");

    // A new start with an explicit name: that name wins, and its topic follows.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const started = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await ctl({ type: "detach", sessionId: "a" });
    const reply = await ctl({
      type: "attach",
      sessionId: "a",
      identity: { id: alpha, name: "dev-mac", nameGivenAt: started },
    });
    expect(reply.identity).toMatchObject({ id: alpha, name: "dev-mac" });
    expect(store.sessions.identity(alpha)?.name).toBe("dev-mac");
    const listed = (await ctl({ type: "sessions", sessionId: "a" })).sessions ?? [];
    expect(listed.map((s) => s.name)).toContain("dev-mac");
    await vi.waitFor(() => expect(renames).toContainEqual([thread, "dev-mac 🟢"]));

    // Within that run, the session may name itself again, and keeps it on a relaunch.
    await ctl({ type: "rename", sessionId: "a", name: "again" });
    await ctl({ type: "detach", sessionId: "a" });
    await ctl({
      type: "attach",
      sessionId: "a",
      identity: { id: alpha, name: "dev-mac", nameGivenAt: started },
    });
    expect(store.sessions.identity(alpha)?.name).toBe("again");
  });

  it("renames a session for the owner, telling it, and puts a refused title back (#231)", async () => {
    const a = await session("a");
    await session("b");
    const alpha = await attach("a", "alpha");
    await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    const thread = topics.known(alpha);
    await vi.waitFor(() => expect(renames).toContainEqual([thread, "alpha 🟢"]));

    const done = server.renameSession(alpha, "renamed 🟢", {
      by: "owner",
      topicTitle: "renamed 🟢",
    });
    expect(done).toEqual({ ok: true, name: "renamed", previous: "alpha" });
    await vi.waitFor(() =>
      expect(a.events).toContainEqual({ type: "renamed", name: "renamed", by: "owner" }),
    );
    // The title the owner gave already shows the name and mark: no rename back.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const ofThread = () => renames.filter(([t]) => t === thread);
    expect(ofThread().at(-1)).toEqual([thread, "alpha 🟢"]);

    const refused = server.renameSession(alpha, "beta", { by: "owner", topicTitle: "beta" });
    expect(refused).toMatchObject({ ok: false, code: "name-taken" });
    await vi.waitFor(() => expect(ofThread().at(-1)).toEqual([thread, "renamed 🟢"]));
    expect(store.sessions.identity(alpha)?.name).toBe("renamed");
  });
});

describe("switchboard IPC: a runner session's new conversation keeps its topic", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let owner: FakeOwner;
  let topics: FakeTopics;
  let closed: number[];
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function connection(): Promise<SwitchboardConnection> {
    const made = await SwitchboardConnection.connect(socketPath);
    open.push(made);
    return made;
  }

  async function session(id: string): Promise<SwitchboardConnection> {
    const bridge = await connection();
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return bridge;
  }

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const once = await SwitchboardConnection.connect(socketPath);
    try {
      return await once.request(body);
    } finally {
      once.close();
    }
  }

  const texts = (events: SessionEvent[]): string[] =>
    events.flatMap((event) => (event.type === "message" ? [event.text] : []));

  /** A runner's link for a session: its connection, the events it got, and its place. */
  async function link(
    sessionId: string,
    extra: { identity?: string; placeEvents?: boolean } = {},
  ): Promise<{
    connection: SwitchboardConnection;
    events: SessionEvent[];
    threadId: number | undefined;
    closed: Promise<void>;
  }> {
    const made = await connection();
    const events: SessionEvent[] = [];
    made.onEvent((event) => events.push(event));
    const closed = new Promise<void>((resolve) => made.onClose(() => resolve()));
    const reply = await made.request({ type: "runner", sessionId, name: "site", ...extra });
    return { connection: made, events, threadId: reply.runner?.threadId, closed };
  }

  /** The first conversation: session s1 attached as "site", its runner in the identity's topic. */
  async function first(): Promise<{ identity: string; topic: number }> {
    const bridge = await session("s1");
    const reply = await ctl({ type: "attach", sessionId: "s1", identity: { name: "site" } });
    const identity = reply.identity?.id ?? "";
    const runner = await link("s1", { identity, placeEvents: true });
    const topic = topics.known(identity);
    expect(topic).toBeDefined();
    expect(runner.threadId).toBe(topic);
    // The harness starts over (another harness, a failed resume, /clear): s1 goes away.
    runner.connection.close();
    bridge.close();
    await vi.waitFor(async () => {
      const { sessions } = await ctl({ type: "sessions", sessionId: "x" });
      expect(sessions?.some((entry) => entry.identity === identity)).toBe(false);
    });
    return { identity, topic: topic as number };
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-runner-topic-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    owner = new FakeOwner();
    topics = new FakeTopics();
    // The owner's chat has topics already.
    topics.enabled = true;
    closed = [];
    server = new SwitchboardServer({
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      sessionTopics: topics,
      runnerTopic: (name) => topics.runnerTopic(name),
      renameRunnerTopic: async () => {},
      closeRunnerTopic: async (threadId) => {
        closed.push(threadId);
      },
      topicStatusDelayMs: 10,
      sessions: store.sessions,
    });
    await server.listen(socketPath);
  });

  afterEach(async () => {
    for (const each of open.splice(0)) {
      each.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("links a runner under a new session id in its identity's topic, before it attaches", async () => {
    const { identity, topic } = await first();
    await session("s2");
    const runner = await link("s2", { identity, placeEvents: true });
    expect(runner.threadId).toBe(topic);
    expect(topics.byName.size).toBe(0);
    await ctl({ type: "attach", sessionId: "s2", identity: { id: identity, name: "site" } });
    // The owner's messages in the topic reach the runner.
    await server.deliverMessage(inThread("hello", topic));
    await vi.waitFor(() => expect(texts(runner.events)).toEqual(["hello"]));
    expect(runner.events.some((event) => event.type === "runner-place")).toBe(false);
    expect(closed).toEqual([]);
  });

  it("gives an older runner, naming no identity, a topic by its name", async () => {
    await session("s1");
    const runner = await link("s1");
    expect(runner.threadId).toBeDefined();
    expect(topics.byName.get("site")).toBe(runner.threadId);
  });

  it("takes no identity the store doesn't know, nor one another live session holds", async () => {
    const { identity, topic } = await first();
    await session("s2");
    const unknown = await link("s2", { identity: "01a28ec4-2e0e-7934-9ac5-000000000000" });
    expect(unknown.threadId).not.toBe(topic);
    expect(unknown.threadId).toBe(topics.byName.get("site"));
    unknown.connection.close();
    // Another live session attached under the identity: its topic is not taken over.
    await session("s3");
    await ctl({ type: "attach", sessionId: "s3", identity: { id: identity, name: "site" } });
    const taken = await link("s2", { identity });
    expect(taken.threadId).not.toBe(topic);
  });

  it("moves a runner placed by name to its identity's topic when its session attaches", async () => {
    const { identity, topic } = await first();
    await session("s2");
    // A runner whose identity file holds none yet, say: placed by name.
    const runner = await link("s2", { placeEvents: true });
    const stray = runner.threadId;
    expect(stray).toBe(topics.byName.get("site"));
    await ctl({ type: "attach", sessionId: "s2", identity: { id: identity, name: "site" } });
    await vi.waitFor(() =>
      expect(runner.events).toContainEqual({
        type: "runner-place",
        chatId: OWNER_CHAT,
        threadId: topic,
      }),
    );
    // The stray topic made for it is closed and no longer a topic by name.
    await vi.waitFor(() => expect(closed).toEqual([stray]));
    expect(topics.byName.has("site")).toBe(false);
    expect(topics.known(identity)).toBe(topic);
    // The owner's messages in the identity's topic reach the runner, on the same link.
    await server.deliverMessage(inThread("hello", topic));
    await vi.waitFor(() => expect(texts(runner.events)).toEqual(["hello"]));
  });

  it("closes an older runner's link to move it; it links again in the identity's topic", async () => {
    const { identity, topic } = await first();
    await session("s2");
    const runner = await link("s2");
    const stray = runner.threadId;
    expect(stray).not.toBe(topic);
    await ctl({ type: "attach", sessionId: "s2", identity: { id: identity, name: "site" } });
    await runner.closed;
    await vi.waitFor(() => expect(closed).toEqual([stray]));
    // It links again, as runners do, still naming no identity: its session's is known now.
    const again = await link("s2");
    expect(again.threadId).toBe(topic);
  });

  it("leaves open a topic by name that was not made for the link", async () => {
    const { identity, topic } = await first();
    // A topic of that name from before (an earlier runner's, a code command's).
    const earlier = await topics.runnerTopic("site");
    await session("s2");
    const runner = await link("s2", { placeEvents: true });
    expect(runner.threadId).toBe(earlier);
    await ctl({ type: "attach", sessionId: "s2", identity: { id: identity, name: "site" } });
    await vi.waitFor(() =>
      expect(runner.events).toContainEqual({
        type: "runner-place",
        chatId: OWNER_CHAT,
        threadId: topic,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(closed).toEqual([]);
    expect(topics.byName.get("site")).toBe(earlier);
  });
});

describe("switchboard IPC: routing rules and the front desk (#225, step 4)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let owner: FakeOwner;
  let topics: FakeTopics;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function session(id: string): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return { id, bridge, events };
  }

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  async function attach(sessionId: string, name: string, id?: string): Promise<string> {
    const reply = await ctl({
      type: "attach",
      sessionId,
      identity: { ...(id !== undefined && { id }), name },
    });
    return reply.identity?.id ?? "";
  }

  /** A message a session sends; its Telegram id. */
  async function sent(sessionId: string, chatId: number, text: string): Promise<number> {
    const reply = await ctl({ type: "send", sessionId, chatId, text });
    return reply.sent?.messageIds[0] as number;
  }

  const messages = (events: SessionEvent[]) =>
    events.flatMap((event) => (event.type === "message" ? [event] : []));
  const texts = (events: SessionEvent[]) => messages(events).map((event) => event.text);

  const reply = (text: string, replyTo: number, threadId?: number): IncomingMessage => ({
    ...inThread(text, threadId),
    replyTo,
  });

  async function start(
    offlineRule?: "hold" | "front-desk",
    extra: Partial<ConstructorParameters<typeof SwitchboardServer>[0]> = {},
  ): Promise<void> {
    server = new SwitchboardServer({
      ...extra,
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT || chatId === STRANGER || chatId === GROUP_CHAT,
      sessionTopics: topics,
      tagWatches: [{ tag: "config", route: "agent", from: "all" }],
      ...(offlineRule !== undefined && { offlineRule }),
      sessions: store.sessions,
    });
    await server.listen(socketPath);
  }

  /** Two sessions: alpha (the front desk) and beta, each with its own topic. */
  async function two(): Promise<{ a: Session; b: Session; alpha: string; beta: string }> {
    const a = await session("a");
    const b = await session("b");
    const alpha = await attach("a", "alpha");
    const beta = await attach("b", "beta");
    await vi.waitFor(() => expect(topics.topics.size).toBe(2));
    return { a, b, alpha, beta };
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-routing-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    owner = new FakeOwner();
    topics = new FakeTopics();
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("does not tell a lone session it holds the front desk", async () => {
    await start();
    const a = await session("a");
    await attach("a", "alpha");
    await server.deliverMessage(inThread("hello"));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["hello"]));
    expect(a.events.filter((event) => event.type === "front-desk")).toEqual([]);
  });

  it("tells the first session to attach after a restart, once several had their topics", async () => {
    await start();
    const ids = await two();
    // The switchboard restarts; beta comes back first, alone for now.
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await start();
    const b = await session("b");
    const beta = await attach("b", "beta", ids.beta);
    await vi.waitFor(() =>
      expect(b.events.filter((event) => event.type === "front-desk")).toEqual([
        {
          type: "front-desk",
          front: true,
          note: "Front desk is now beta.",
          reason: "the first session attached",
          to: { session: beta, name: "beta" },
        },
      ]),
    );
    // alpha comes back later: the role stays with beta, and alpha is not told it has it.
    const a = await session("a");
    await attach("a", "alpha", ids.alpha);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(a.events.filter((event) => event.type === "front-desk")).toEqual([]);
  });

  it("tells a session that reattaches believing it held the front desk that it does not", async () => {
    await start();
    const ids = await two();
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await start();
    // alpha comes back first and takes the role; beta was last told it held it.
    const a = await session("a");
    const alpha = await attach("a", "alpha", ids.alpha);
    const b = await session("b");
    await ctl({
      type: "attach",
      sessionId: "b",
      identity: { id: ids.beta, name: "beta" },
      wasFront: true,
    });
    await vi.waitFor(() =>
      expect(b.events.filter((event) => event.type === "front-desk")).toEqual([
        {
          type: "front-desk",
          front: false,
          note: "Front desk is now alpha.",
          reason: "the switchboard restarted",
          to: { session: alpha, name: "alpha" },
        },
      ]),
    );
    // Told once: attaching again (already attached) believing nothing says nothing more.
    await ctl({ type: "attach", sessionId: "b", identity: { id: ids.beta, name: "beta" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(b.events.filter((event) => event.type === "front-desk")).toHaveLength(1);
    expect(a.events.filter((event) => event.type === "front-desk" && !event.front)).toEqual([]);
  });

  it("says nothing to a session that reattaches believing it holds the role and does", async () => {
    await start();
    const ids = await two();
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await start();
    const a = await session("a");
    await ctl({
      type: "attach",
      sessionId: "a",
      identity: { id: ids.alpha, name: "alpha" },
      wasFront: true,
    });
    // beta comes back too: the role matters now, and still nothing changed for alpha.
    const b = await session("b");
    await attach("b", "beta", ids.beta);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.attachedSessions().find((s) => s.frontDesk)?.name).toBe("alpha");
    expect(a.events.filter((event) => event.type === "front-desk")).toEqual([]);
    expect(b.events.filter((event) => event.type === "front-desk")).toEqual([]);
  });

  it("does not tell the front desk it took the role again each time it reconnects to it", async () => {
    await start();
    const { a, b, alpha, beta } = await two();
    // The owner makes beta the front desk: beta is told it took it, alpha that it lost it.
    await server.makeFrontDesk(beta);
    await vi.waitFor(() =>
      expect(b.events.filter((event) => event.type === "front-desk")).toMatchObject([
        { front: true },
      ]),
    );
    const alphaBefore = a.events.filter((event) => event.type === "front-desk");
    expect(alphaBefore).toMatchObject([{ front: false, to: { session: beta } }]);
    for (let round = 1; round <= 3; round++) {
      // beta's session restarts: it drops, and the role waits for it (the owner's choice).
      b.bridge.close();
      await vi.waitFor(() => expect(server.sessions).toBe(1));
      // It comes back by itself, last told it holds the role, and gets it back.
      const again = await session("b");
      await ctl({
        type: "attach",
        sessionId: "b",
        identity: { id: beta, name: "beta" },
        ifUnattached: true,
        wasFront: true,
      });
      await vi.waitFor(() =>
        expect(server.attachedSessions().find((s) => s.frontDesk)?.name).toBe("beta"),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      // Nothing changed for beta: it held the role when it left and holds it again.
      expect(again.events.filter((event) => event.type === "front-desk")).toEqual([]);
      b.bridge = again.bridge;
      // Nor for alpha, which never held it meanwhile.
      expect(a.events.filter((event) => event.type === "front-desk")).toEqual(alphaBefore);
    }
    expect(alpha).not.toBe(beta);
  });

  it("names every session by its identity in the log when the switchboard closes", async () => {
    const lines: string[] = [];
    await start(undefined, { log: (line: string) => lines.push(line) });
    const { alpha, beta } = await two();
    await server.close();
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await vi.waitFor(() =>
      expect(lines.filter((line) => line.startsWith("front desk: "))).toContainEqual(
        expect.stringMatching(new RegExp(`^front desk: (${alpha}|${beta}) -> none`)),
      ),
    );
    for (const line of lines.filter((line) => line.startsWith("front desk: "))) {
      expect(line).not.toMatch(/front desk: [ab] /);
      expect(line).not.toMatch(/-> [ab]:/);
    }
    await start();
  });

  it("rule 2: the owner's reply goes to the session that sent the message", async () => {
    await start();
    const { a, b } = await two();
    const id = await sent("b", OWNER_CHAT, "a question");
    await server.deliverMessage(reply("the answer", id));
    await server.deliverMessage(inThread("no reply"));
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["the answer"]));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["no reply"]));
  });

  it("puts the topic rule before the reply rule", async () => {
    await start();
    const { a, b, alpha } = await two();
    const id = await sent("b", OWNER_CHAT, "beta's");
    await server.deliverMessage(reply("in alpha's topic", id, topics.known(alpha)));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["in alpha's topic"]));
    expect(texts(b.events)).toEqual([]);
  });

  it("rule 3: the owner's press goes to the message's origin session, a vote to the poll's", async () => {
    await start();
    const { a, b } = await two();
    const id = await sent("b", OWNER_CHAT, "pick one");
    const press: SessionEvent = {
      type: "button-press",
      chatId: OWNER_CHAT,
      messageId: id,
      text: "Yes",
      label: "yes",
      user: { id: OWNER_CHAT },
    };
    server.notifyAttached(press);
    server.notifyAttached({ ...press, messageId: id + 100 });
    await vi.waitFor(() => expect(b.events).toContainEqual(press));
    await vi.waitFor(() => expect(a.events).toContainEqual({ ...press, messageId: id + 100 }));
  });

  it("sends anyone else's private chat to the front desk, naming the session", async () => {
    await start();
    const { a, b } = await two();
    const id = await sent("b", STRANGER, "hello stranger");
    const fromStranger: IncomingMessage = {
      text: "hi back",
      chat: { id: STRANGER, type: "private" },
      from: { id: STRANGER, name: "Someone" },
      replyTo: id,
    };
    await server.deliverMessage(fromStranger);
    await vi.waitFor(() =>
      expect(messages(a.events)).toEqual([
        expect.objectContaining({
          text: "hi back",
          meantFor: { session: "beta", reason: "not-owner" },
        }),
      ]),
    );
    server.notifyAttached({
      type: "button-press",
      chatId: STRANGER,
      messageId: id,
      text: "Yes",
      label: "yes",
      user: { id: STRANGER },
    });
    await vi.waitFor(() =>
      expect(a.events).toContainEqual(
        expect.objectContaining({
          type: "button-press",
          meantFor: { session: "beta", reason: "not-owner" },
        }),
      ),
    );
    expect(
      b.events.some((event) => event.type === "message" || event.type === "button-press"),
    ).toBe(false);
  });

  it("rule 4: a watched tag or topic goes to the session that set the watch", async () => {
    await start();
    const { a, b } = await two();
    await ctl({
      type: "tags",
      sessionId: "b",
      overrides: [{ tag: "bug", watch: { route: "agent", from: "all" } }] as never,
    });
    await ctl({
      type: "topic-watches",
      sessionId: "b",
      watches: [{ chat: GROUP_CHAT, topic: 7, route: "agent", from: "all" }],
    } as never);
    expect(server.tagWatches.map((watch) => watch.tag)).toEqual(["config", "bug"]);
    expect(server.topicWatches.map((watch) => watch.threadId)).toEqual([7]);
    const inGroup = (text: string, tag: IncomingMessage["tag"]): IncomingMessage => ({
      text,
      chat: { id: GROUP_CHAT, type: "supergroup" },
      from: { id: 555, name: "Member" },
      ...(tag !== undefined && { tag }),
    });
    await server.deliverMessage(inGroup("a #bug", { name: "bug", addressed: false }));
    await server.deliverMessage(
      inGroup("in the topic", { name: "topic", addressed: false, topic: { threadId: 7 } }),
    );
    await server.deliverMessage(inGroup("a #config", { name: "config", addressed: false }));
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["a #bug", "in the topic"]));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["a #config"]));

    // The topic closes: the session that watched it is told.
    const ended: SessionEvent = {
      type: "topic-watch-ended",
      chatId: GROUP_CHAT,
      threadId: 7,
      reason: "closed",
    };
    expect(server.endSessionTopicWatch(GROUP_CHAT, 7, ended)).toBe(true);
    await vi.waitFor(() => expect(b.events).toContainEqual(ended));
    expect(a.events).not.toContainEqual(ended);
    expect(server.topicWatches).toEqual([]);
  });

  it("holds a reply and a press for an away session, and delivers them on its return", async () => {
    await start();
    const { a, b, beta } = await two();
    const id = await sent("b", OWNER_CHAT, "a question");
    await ctl({ type: "detach", sessionId: "b" });
    expect(await server.deliverMessage(reply("held reply", id))).toBe(false);
    const press: SessionEvent = {
      type: "button-press",
      chatId: OWNER_CHAT,
      messageId: id,
      text: "Yes",
      label: "yes",
      user: { id: OWNER_CHAT },
    };
    server.notifyAttached(press);
    expect(owner.all.filter((m) => m.text === offlineReply("beta"))).toHaveLength(1);
    expect(texts(a.events)).toEqual([]);
    await attach("b", "beta", beta);
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["held reply"]));
    await vi.waitFor(() => expect(b.events).toContainEqual(press));
    expect(a.events.some((event) => event.type === "button-press")).toBe(false);
  });

  it("gives an away session's messages to the front desk when the bot's offline rule says so", async () => {
    await start("front-desk");
    const { a, b, beta } = await two();
    const id = await sent("b", OWNER_CHAT, "beta's");
    b.bridge.close();
    await vi.waitFor(() => expect(server.attachedSessions().length).toBe(1));
    await server.deliverMessage(inThread("in beta's topic", topics.known(beta)));
    await server.deliverMessage(reply("to beta's", id));
    await vi.waitFor(() =>
      expect(messages(a.events).map((m) => [m.text, m.meantFor])).toEqual([
        ["in beta's topic", { session: "beta", reason: "offline" }],
        ["to beta's", { session: "beta", reason: "offline" }],
      ]),
    );
    // Presses for an away origin session are held all the same.
    server.notifyAttached({
      type: "button-press",
      chatId: OWNER_CHAT,
      messageId: id,
      text: "Yes",
      label: "yes",
      user: { id: OWNER_CHAT },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(a.events.some((event) => event.type === "button-press")).toBe(false);
  });

  it("follows a session's own offline setting over the bot's", async () => {
    await start();
    const { a, b, beta } = await two();
    await ctl({ type: "settings", sessionId: "b", settings: { offline: "front-desk" } });
    // Dropped, not detached on purpose: its settings are kept.
    b.bridge.close();
    await vi.waitFor(() => expect(server.attachedSessions().length).toBe(1));
    expect(await server.deliverMessage(inThread("for beta", topics.known(beta)))).toBe(true);
    await vi.waitFor(() =>
      expect(messages(a.events)).toEqual([
        expect.objectContaining({
          text: "for beta",
          meantFor: { session: "beta", reason: "offline" },
        }),
      ]),
    );
  });

  it("sends what a route names (session:) to that session, by name, any case (#225)", async () => {
    await start();
    const { a, b, beta } = await two();
    const inGroup = (text: string, tag?: IncomingMessage["tag"]): IncomingMessage => ({
      text,
      chat: { id: GROUP_CHAT, type: "supergroup" },
      from: { id: 555, name: "Member" },
      ...(tag !== undefined && { tag }),
    });
    await server.deliverMessage(
      inGroup("a #config", { name: "config", addressed: false, session: "beta" }),
    );
    await server.deliverMessage(inThread("/plan"), { session: "BETA" });
    await server.deliverMessage(inThread("/other"), { session: "nobody" });
    const event: SessionEvent = {
      type: "topic-watch-event",
      chatId: GROUP_CHAT,
      threadId: 7,
      event: "topic-closed",
      at: 1,
      session: "beta",
    };
    server.notifyAttached(event);
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["a #config", "/plan"]));
    await vi.waitFor(() => expect(b.events).toContainEqual(event));
    // A name no session goes by: where it would go without one.
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["/other"]));
    expect(a.events).not.toContainEqual(event);

    // Away: held for it (the offline rule), events too, and delivered on its return.
    await ctl({ type: "detach", sessionId: "b" });
    expect(await server.deliverMessage(inThread("/plan later"), { session: "beta" })).toBe(false);
    server.notifyAttached({ ...event, at: 2 });
    expect(texts(a.events)).toEqual(["/other"]);
    await attach("b", "beta", beta);
    await vi.waitFor(() => expect(texts(b.events)).toContain("/plan later"));
    await vi.waitFor(() => expect(b.events).toContainEqual({ ...event, at: 2 }));
  });

  it("gives an away target's messages and events to the front desk with offline: front-desk", async () => {
    await start("front-desk");
    const { a, b } = await two();
    b.bridge.close();
    await vi.waitFor(() => expect(server.attachedSessions().length).toBe(1));
    await server.deliverMessage(inThread("/plan"), { session: "beta" });
    server.notifyAttached({
      type: "topic-watch-event",
      chatId: GROUP_CHAT,
      threadId: 7,
      event: "topic-closed",
      at: 1,
      session: "beta",
    });
    await vi.waitFor(() =>
      expect(messages(a.events).map((m) => [m.text, m.meantFor])).toEqual([
        ["/plan", { session: "beta", reason: "offline" }],
      ]),
    );
    await vi.waitFor(() =>
      expect(a.events).toContainEqual(expect.objectContaining({ type: "topic-watch-event" })),
    );
    expect(b.events.some((event) => event.type === "message")).toBe(false);
  });

  it("gives guard and welcome requests for an away target to the front desk at once", async () => {
    await start();
    const { a, b } = await two();
    b.bridge.close();
    await vi.waitFor(() => expect(server.attachedSessions().length).toBe(1));
    const guard: SessionEvent = {
      type: "guard-request",
      requestId: 1,
      chatId: GROUP_CHAT,
      route: "triage",
      level: "stranger",
      rejoin: false,
      source: "link",
      applicant: { id: 555 },
      instructions: "x",
      deadline: Date.now() + 10_000,
      session: "beta",
    } as unknown as SessionEvent;
    server.notifyAttached(guard);
    await vi.waitFor(() => expect(a.events).toContainEqual(guard));
  });

  it("routes other people's private chats by dms:, per user over everyone's (#225)", async () => {
    await start(undefined, {
      dmSession: (userId) => ({ session: userId === STRANGER ? "beta" : "alpha" }),
    });
    const { a, b } = await two();
    const fromStranger: IncomingMessage = {
      text: "hi",
      chat: { id: STRANGER, type: "private" },
      from: { id: STRANGER, name: "Someone" },
    };
    await server.deliverMessage(fromStranger);
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["hi"]));
    expect(texts(a.events)).toEqual([]);
    // Away: the offline rule, as for any target.
    await ctl({ type: "detach", sessionId: "b" });
    expect(await server.deliverMessage({ ...fromStranger, text: "later" })).toBe(false);
    expect(texts(a.events)).toEqual([]);
  });

  it("gives a command's session: precedence over dms: in other people's private chats", async () => {
    await start(undefined, { dmSession: () => ({ session: "beta" }) });
    const { a, b } = await two();
    const command: IncomingMessage = {
      text: "/plan x",
      chat: { id: STRANGER, type: "private" },
      from: { id: STRANGER, name: "Someone" },
      command: { name: "plan", args: "x" },
    };
    await server.deliverMessage(command, { session: "alpha" });
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["/plan x"]));
    // Without its own session, the command follows dms:.
    await server.deliverMessage({ ...command, text: "/plan y" });
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["/plan y"]));
    expect(texts(a.events)).toEqual(["/plan x"]);
  });

  it("lets the owner hand an away session's held messages to another, as one batch", async () => {
    await start();
    const { a, beta } = await two();
    await ctl({ type: "detach", sessionId: "b" });
    await server.deliverMessage(inThread("one", topics.known(beta)));
    await server.deliverMessage(inThread("two", topics.known(beta)));
    const reply = await ctl({ type: "handoff", sessionId: "a", from: "beta", to: "alpha" });
    expect(reply.handoff).toEqual({ count: 2, from: "beta", to: "alpha", delivered: true });
    await vi.waitFor(() =>
      expect(
        a.events.flatMap((event) =>
          event.type === "held-messages"
            ? [event.messages.map((m) => [m.text, m.meantFor?.reason])]
            : [],
        ),
      ).toEqual([
        [
          ["one", "handoff"],
          ["two", "handoff"],
        ],
      ]),
    );
    // Nothing is left for beta.
    expect(server.handOffHeld("beta", "alpha")).toMatchObject({ ok: true, count: 0 });
    expect(server.handOffHeld("nobody", "alpha")).toMatchObject({ ok: false });
    expect(server.handOffHeld("alpha", "alpha")).toMatchObject({ ok: false });
  });

  it("holds handed-off messages for a target that is away, until it attaches", async () => {
    await start();
    const { a, b, alpha, beta } = await two();
    await ctl({ type: "detach", sessionId: "b" });
    await server.deliverMessage(inThread("for beta", topics.known(beta)));
    await ctl({ type: "detach", sessionId: "a" });
    await session("c");
    await attach("c", "gamma");
    expect(server.handOffHeld("beta", "alpha")).toMatchObject({
      ok: true,
      count: 1,
      delivered: false,
    });
    await attach("a", "alpha", alpha);
    await vi.waitFor(() =>
      expect(messages(a.events).map((m) => [m.text, m.meantFor])).toEqual([
        ["for beta", { session: "beta", reason: "handoff" }],
      ]),
    );
    expect(texts(b.events)).toEqual([]);
  });

  it("names, in status, the targets no session goes by (#225)", async () => {
    await start(undefined, { configuredTargets: () => ["design", "alpha"] });
    await two();
    expect(server.unknownTargets()).toEqual(["design"]);
    await server.deliverMessage(inThread("x"), { session: "ghost" });
    expect(server.unknownTargets()).toEqual(["design", "ghost"]);
    const reply = await ctl({ type: "status", sessionId: "a" });
    expect(reply.status?.unknownTargets).toEqual(["design", "ghost"]);
  });

  /** Roles for routing by role (docs/design/roles.md, step 2). */
  const ROLES = {
    default: "generic",
    defined: new Map([
      ["front-desk", { dispatch: "one-active" as const }],
      ["turns", { dispatch: "round-robin" as const }],
      ["everyone", { dispatch: "all" as const }],
      ["lead", { dispatch: "one-active" as const }],
      ["held", { dispatch: "first-available" as const }],
      ["fd", { dispatch: "first-available" as const, offline: "front-desk" as const }],
    ]),
  };

  it("routes a role's work by its dispatch: round-robin, all (roles, step 2)", async () => {
    await start(undefined, { roles: ROLES });
    const { a, b } = await two();
    await ctl({ type: "roles", sessionId: "a", roles: ["turns", "everyone"] });
    await ctl({ type: "roles", sessionId: "b", roles: ["turns", "everyone"] });
    await server.deliverMessage(inThread("one"), { role: "turns" });
    await server.deliverMessage(inThread("two"), { role: "turns" });
    await server.deliverMessage(inThread("three"), { role: "turns" });
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["one", "three"]));
    expect(texts(b.events)).toEqual(["two"]);
    await server.deliverMessage(inThread("all of you"), { role: "everyone" });
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["two", "all of you"]));
    expect(texts(a.events)).toEqual(["one", "three", "all of you"]);
  });

  it("gives secretary mode's chats only to the secretary role (secretary)", async () => {
    const replies: [number, string][] = [];
    const mediaReplies: [number, unknown][] = [];
    const pages: [number, SecretaryHistoryPage][] = [];
    const transcribed: [number, number, boolean][] = [];
    const sets: [string, { route?: boolean; reply?: boolean }][] = [];
    await start(undefined, {
      roles: {
        default: "generic",
        defined: new Map([
          ["front-desk", { dispatch: "one-active" as const }],
          ["secretary", { dispatch: "first-available" as const }],
        ]),
      },
      secretary: {
        role: () => "secretary",
        connections: () => [],
        chats: () => [],
        history: (chatId, page) => {
          pages.push([chatId, page]);
          return { action: "history", chat: undefined, messages: [] };
        },
        reply: async (chatId, text) => {
          replies.push([chatId, text]);
          return 7;
        },
        replyMedia: async (chatId, media) => {
          mediaReplies.push([chatId, media]);
          return { action: "reply-media", messageIds: [8, 9] };
        },
        defaults: () => ({ route: false, reply: true }),
        set: (chat, change) => {
          sets.push([chat, change]);
          return { action: "set", chat, route: false, reply: true, source: "runtime" };
        },
        transcribe: async (chatId, messageId, retry) => {
          transcribed.push([chatId, messageId, retry]);
          return {
            action: "transcribe",
            chatId,
            messageId,
            kind: "voice",
            outgoing: false,
            text: "spoken",
            stored: false,
          };
        },
      },
    });
    const a = await session("a");
    await attach("a", "alpha");
    const event: BusinessMessageEvent = {
      type: "business-message",
      role: "secretary",
      chat: { id: 77 },
      message: { chatId: 77, messageId: 1, direction: "incoming", kind: "text", date: 1 },
      canReply: true,
    };
    // Nobody holds the role: kept for it, never the front desk's.
    server.deliverSecretary(event);
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "b", identity: { name: "beta" }, roles: ["secretary"] });
    await vi.waitFor(() => expect(JSON.stringify(b.events)).toContain('"business-message"'));
    server.deliverSecretary({ ...event, message: { ...event.message, messageId: 2 } });
    await vi.waitFor(() =>
      expect(b.events).toContainEqual(
        expect.objectContaining({ type: "business-message", asRole: "secretary" }),
      ),
    );
    expect(a.events.some((e) => e.type === "business-message")).toBe(false);
    // Connections for any session; the chats and replies for the role only.
    const listed = await ctl({ type: "secretary", sessionId: "a", action: "connections" });
    expect(listed.secretary).toEqual({ action: "connections", connections: [], configured: true });
    await expect(
      ctl({ type: "secretary", sessionId: "a", action: "reply", chatId: 77, text: "hi" }),
    ).rejects.toThrow(/for the secretary role only/);
    const sent = await ctl({
      type: "secretary",
      sessionId: "b",
      action: "reply",
      chatId: 77,
      text: "hi",
    });
    expect(sent.secretary).toEqual({ action: "reply", messageId: 7 });
    expect(replies).toEqual([[77, "hi"]]);
    // Files, the role's only too.
    await expect(
      ctl({ type: "secretary", sessionId: "a", action: "reply-media", chatId: 77, copy: [5] }),
    ).rejects.toThrow(/for the secretary role only/);
    const files = await ctl({
      type: "secretary",
      sessionId: "b",
      action: "reply-media",
      chatId: 77,
      files: [{ path: "/tmp/a.jpg", kind: "photo" }],
      caption: "look",
      format: "markdown",
    });
    expect(files.secretary).toEqual({ action: "reply-media", messageIds: [8, 9] });
    expect(mediaReplies).toEqual([
      [77, { files: [{ path: "/tmp/a.jpg", kind: "photo" }], caption: "look", format: "markdown" }],
    ]);
    // History's page and a note's transcript: the role's too; the page's limit at most 200.
    await expect(
      ctl({ type: "secretary", sessionId: "a", action: "history", chatId: 77 }),
    ).rejects.toThrow(/for the secretary role only/);
    await expect(
      ctl({ type: "secretary", sessionId: "a", action: "transcribe", chatId: 77, messageId: 5 }),
    ).rejects.toThrow(/for the secretary role only/);
    expect(transcribed).toEqual([]);
    await ctl({
      type: "secretary",
      sessionId: "b",
      action: "history",
      chatId: 77,
      limit: 5_000,
      before: 40,
      since: 1_000,
    });
    expect(pages).toEqual([[77, { limit: 200, before: 40, since: 1_000 }]]);
    const heard = await ctl({
      type: "secretary",
      sessionId: "b",
      action: "transcribe",
      chatId: 77,
      messageId: 5,
      retry: true,
    });
    expect(heard.secretary).toMatchObject({ action: "transcribe", text: "spoken" });
    expect(transcribed).toEqual([[77, 5, true]]);
    await expect(
      ctl({ type: "secretary", sessionId: "b", action: "transcribe", chatId: 77 }),
    ).rejects.toThrow(/transcribe needs messageId/);
    // set with `*`: the default of every chat not listed, passed on as such.
    const set = await ctl({
      type: "secretary",
      sessionId: "b",
      action: "set",
      chat: "*",
      reply: true,
    });
    expect(set.secretary).toEqual({
      action: "set",
      chat: "*",
      route: false,
      reply: true,
      source: "runtime",
    });
    expect(sets).toEqual([["*", { reply: true }]]);
    const chats = await ctl({ type: "secretary", sessionId: "b", action: "chats" });
    expect(chats.secretary).toEqual({
      action: "chats",
      chats: [],
      default: { route: false, reply: true },
    });
  });

  it("gives the owner's DM to the secretary role when one is attached, else the front desk", async () => {
    await start(undefined, {
      roles: {
        default: "generic",
        defined: new Map([
          ["front-desk", { dispatch: "one-active" as const }],
          ["secretary", { dispatch: "first-available" as const }],
        ]),
      },
      secretary: {
        role: () => "secretary",
        connections: () => [],
        chats: () => [],
        history: () => ({ action: "history", chat: undefined, messages: [] }),
        reply: async () => 1,
        set: () => ({ action: "set", chat: "1", route: false, reply: false, source: "config" }),
      },
    });
    const a = await session("a");
    await attach("a", "alpha");
    // No holder attached: the front desk keeps the owner's DM.
    await server.deliverMessage(incoming("before"));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["before"]));
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "b", identity: { name: "beta" }, roles: ["secretary"] });
    await server.deliverMessage(incoming("to the secretary"));
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["to the secretary"]));
    expect(
      b.events.flatMap((event) => (event.type === "message" ? [event.role ?? null] : [])),
    ).toEqual(["secretary"]);
    // Groups stay with the front desk.
    await server.deliverMessage(incoming("in a group", -100));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["before", "in a group"]));
    expect(texts(b.events)).toEqual(["to the secretary"]);
  });

  it("lists the secretary role's extension tools to its holders only, and tells the host who holds it", async () => {
    const callers: { tool: string; secretary: boolean }[] = [];
    await start(undefined, {
      roles: {
        default: "generic",
        defined: new Map([
          ["front-desk", { dispatch: "one-active" as const }],
          ["secretary", { dispatch: "first-available" as const }],
        ]),
      },
      secretary: {
        role: () => "secretary",
        connections: () => [],
        chats: () => [],
        history: () => ({ action: "history", chat: undefined, messages: [] }),
        reply: async () => 1,
        set: () => ({ action: "set", chat: "1", route: false, reply: false, source: "config" }),
      },
      extensions: {
        list: () => ({
          tools: ["knowledge_concern_find", "knowledge_spam_block_report"].map((name) => ({
            name,
            extension: "knowledge",
            description: name,
            inputSchema: { type: "object" },
          })),
          skill: "",
          extensions: ["knowledge"],
        }),
        call: async (tool, _input, caller) => {
          callers.push({ tool, secretary: caller.secretary === true });
          return { text: "called" };
        },
        command: async () => "",
        secretaryTool: (name) => name === "knowledge_spam_block_report",
      },
    });
    const names = async (sessionId: string) =>
      (await ctl({ type: "extensions", sessionId })).extensions?.tools.map((tool) => tool.name);
    await session("a");
    await attach("a", "alpha");
    await session("b");
    await ctl({ type: "attach", sessionId: "b", identity: { name: "beta" }, roles: ["secretary"] });
    expect(await names("a")).toEqual(["knowledge_concern_find"]);
    expect(await names("b")).toEqual(["knowledge_concern_find", "knowledge_spam_block_report"]);
    for (const sessionId of ["a", "b"]) {
      await ctl({
        type: "extension-call",
        sessionId,
        tool: "knowledge_spam_block_report",
        input: {},
      });
    }
    // The host refuses the one without the role (extensions.ts): it is told who holds it.
    expect(callers).toEqual([
      { tool: "knowledge_spam_block_report", secretary: false },
      { tool: "knowledge_spam_block_report", secretary: true },
    ]);
  });

  it("routes role: to the role's holder and session: to the session (roles, step 2)", async () => {
    await start(undefined, { roles: ROLES });
    const { a, b } = await two();
    await ctl({ type: "roles", sessionId: "b", roles: ["turns"] });
    await server.deliverMessage(inThread("for the role"), { role: "turns" });
    await server.deliverMessage(inThread("pinned"), { session: "alpha" });
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["for the role"]));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["pinned"]));
    // The role's work says which role it came through (#255); a session's does not.
    const roleOf = (events: SessionEvent[]) =>
      events.flatMap((event) => (event.type === "message" ? [event.role ?? null] : []));
    expect(roleOf(b.events)).toEqual(["turns"]);
    expect(roleOf(a.events)).toEqual([null]);
  });

  describe("triage hands a message to a role (delegation.triage.handoff)", () => {
    const HANDOFF_ROLES = {
      ...ROLES,
      defined: new Map([
        ...ROLES.defined,
        ["artist", { dispatch: "first-available" as const }],
        ["critic", { dispatch: "all" as const }],
      ]),
    };
    const withHandoff = {
      roles: HANDOFF_ROLES,
      botSettings: () => ({
        delegate: {
          mode: "triage",
          triage: {
            handoff: [
              { role: "artist", description: "Requests to draw a picture." },
              { role: "critic", description: "Requests for a review." },
            ],
          },
        },
      }),
    };
    const numbered = (text: string, messageId: number): IncomingMessage => ({
      ...inThread(text),
      messageId,
    });

    const thanksTo = (replyTo: number): IncomingMessage => ({ ...inThread("thanks"), replyTo });

    it("gives the message to the role's holder as the person's own; the session keeps nothing", async () => {
      await start(undefined, withHandoff);
      const { a, b } = await two();
      await ctl({ type: "roles", sessionId: "b", roles: ["artist"] });
      await server.deliverMessage(numbered("draw me a cat", 501));
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw me a cat"]));
      const reply = await ctl({
        type: "handoff-message",
        sessionId: "a",
        chatId: OWNER_CHAT,
        messageId: 501,
        role: "artist",
      });
      expect(reply.handedOff).toEqual({ role: "artist", to: ["beta"] });
      await vi.waitFor(() => expect(texts(b.events)).toEqual(["draw me a cat"]));
      expect(messages(b.events)[0]).toMatchObject({
        chat: { id: OWNER_CHAT, type: "private" },
        from: { id: OWNER_CHAT, name: "Owner" },
        messageId: 501,
        role: "artist",
        // Who handed it on travels with it.
        handedOffBy: { role: "artist", session: "alpha" },
      });
      expect(messages(b.events)[0]?.meantFor).toBeUndefined();
      // Handed once: it is beta's now, and beta holds the role.
      await expect(
        ctl({
          type: "handoff-message",
          sessionId: "a",
          chatId: OWNER_CHAT,
          messageId: 501,
          role: "artist",
        }),
      ).rejects.toThrow(/was not routed to this session, or it was answered already/);
      await expect(
        ctl({
          type: "handoff-message",
          sessionId: "b",
          chatId: OWNER_CHAT,
          messageId: 501,
          role: "artist",
        }),
      ).rejects.toThrow(/beta holds artist itself/);
      // The holder's answers are its own: a reply to one goes to it.
      const answer = await sent("b", OWNER_CHAT, "here is your cat");
      await server.deliverMessage(thanksTo(answer));
      await vi.waitFor(() => expect(texts(b.events)).toEqual(["draw me a cat", "thanks"]));
      expect(texts(a.events)).toEqual(["draw me a cat"]);
    });

    it("gives every holder a copy for an all role, as its dispatch does", async () => {
      await start(undefined, withHandoff);
      const { a, b } = await two();
      const c = await session("c");
      await attach("c", "gamma");
      await ctl({ type: "roles", sessionId: "b", roles: ["critic"] });
      await ctl({ type: "roles", sessionId: "c", roles: ["critic"] });
      await server.deliverMessage(numbered("review this", 502));
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["review this"]));
      const reply = await ctl({
        type: "handoff-message",
        sessionId: "a",
        chatId: OWNER_CHAT,
        messageId: 502,
        role: "critic",
      });
      expect(reply.handedOff).toEqual({ role: "critic", to: ["beta", "gamma"] });
      await vi.waitFor(() => expect(texts(b.events)).toEqual(["review this"]));
      await vi.waitFor(() => expect(texts(c.events)).toEqual(["review this"]));
    });

    it("refuses a role not in the bot's handoff:, a message not routed to the session, or one answered", async () => {
      await start(undefined, withHandoff);
      const { a, b } = await two();
      await ctl({ type: "roles", sessionId: "b", roles: ["artist", "turns"] });
      await server.deliverMessage(numbered("first", 503));
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["first"]));
      const handOff = (sessionId: string, messageId: number, role: string) =>
        ctl({ type: "handoff-message", sessionId, chatId: OWNER_CHAT, messageId, role });
      await expect(handOff("a", 503, "turns")).rejects.toThrow(
        /turns is not a role the bot's delegation.triage.handoff names/,
      );
      await expect(handOff("b", 503, "artist")).rejects.toThrow(/was not routed to this session/);
      await expect(handOff("a", 999, "artist")).rejects.toThrow(/was not routed to this session/);
      // The session answered in that chat: the message is its own.
      await sent("a", OWNER_CHAT, "on it");
      await expect(handOff("a", 503, "artist")).rejects.toThrow(/answered already/);
      expect(texts(b.events)).toEqual([]);
    });

    it("gives a follow-up to the holder triage names, when it holds the role and is available", async () => {
      await start(undefined, withHandoff);
      const { a, b } = await two();
      const c = await session("c");
      await attach("c", "gamma");
      await ctl({ type: "roles", sessionId: "b", roles: ["artist"] });
      await ctl({ type: "roles", sessionId: "c", roles: ["artist"] });
      const handOff = (messageId: number, holder?: string) =>
        ctl({
          type: "handoff-message",
          sessionId: "a",
          chatId: OWNER_CHAT,
          messageId,
          role: "artist",
          ...(holder !== undefined && { holder }),
        });
      await server.deliverMessage(numbered("make the cat blue", 510));
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["make the cat blue"]));
      // gamma drew it: the follow-up goes there, not to the role's first available holder.
      expect((await handOff(510, "Gamma")).handedOff?.to).toEqual(["gamma"]);
      await vi.waitFor(() => expect(texts(c.events)).toEqual(["make the cat blue"]));
      // A name that holds no such role (alpha itself, or nobody): the dispatch picks.
      await server.deliverMessage(numbered("and a dog", 511));
      await vi.waitFor(() => expect(texts(a.events)).toHaveLength(2));
      expect((await handOff(511, "alpha")).handedOff?.to).toEqual(["beta"]);
      await server.deliverMessage(numbered("and a bird", 512));
      await vi.waitFor(() => expect(texts(a.events)).toHaveLength(3));
      expect((await handOff(512, "nobody")).handedOff?.to).toEqual(["beta"]);
      expect(texts(b.events)).toEqual(["and a dog", "and a bird"]);
    });

    it("refuses a hand-off once the short window after arrival has passed", async () => {
      await start(undefined, withHandoff);
      const { b } = await two();
      await ctl({ type: "roles", sessionId: "b", roles: ["artist"] });
      await server.deliverMessage(numbered("draw later", 505));
      const arrived = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(arrived + HANDOFF_WINDOW_MS + 5_000);
      try {
        await expect(
          ctl({
            type: "handoff-message",
            sessionId: "a",
            chatId: OWNER_CHAT,
            messageId: 505,
            role: "artist",
          }),
        ).rejects.toThrow(/was not routed to this session, or it was answered already/);
      } finally {
        clock.mockRestore();
      }
      expect(texts(b.events)).toEqual([]);
    });

    describe("a role with unavailable: set", () => {
      const settings = (unavailable: { answer?: string; warnOwner?: boolean }) => ({
        roles: HANDOFF_ROLES,
        botSettings: () => ({
          delegate: {
            mode: "triage",
            triage: {
              handoff: [{ role: "artist", description: "Pictures.", unavailable }],
            },
          },
        }),
      });

      it("answers the person and warns the owner; the message goes nowhere", async () => {
        await start(undefined, settings({ answer: "No artist right now.", warnOwner: true }));
        const { a, b } = await two();
        const group: IncomingMessage = {
          ...numbered("draw a boat", 506),
          chat: { id: GROUP_CHAT, type: "supergroup", title: "Crew" },
        };
        await server.deliverMessage(group);
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw a boat"]));
        const reply = await ctl({
          type: "handoff-message",
          sessionId: "a",
          chatId: GROUP_CHAT,
          messageId: 506,
          role: "artist",
        });
        expect(reply.handedOff).toEqual({
          role: "artist",
          to: [],
          unavailable: { answered: true, ownerWarned: true },
        });
        expect(owner.all).toContainEqual({
          chatId: GROUP_CHAT,
          text: "No artist right now.",
          replyTo: 506,
        });
        await vi.waitFor(() =>
          expect(owner.sent.find((text) => text.includes("no holder of artist"))).toMatch(
            /alpha's triage handed a message to artist, but no holder of artist is available: none is attached\. From Owner, id \d+ in Crew \(-\d+\), message 506/,
          ),
        );
        // Nothing was given to a session or kept for the role; the message is no longer alpha's.
        await ctl({ type: "roles", sessionId: "b", roles: ["artist"] });
        await expect(
          ctl({
            type: "handoff-message",
            sessionId: "a",
            chatId: GROUP_CHAT,
            messageId: 506,
            role: "artist",
          }),
        ).rejects.toThrow(/was not routed to this session/);
        expect(texts(b.events)).toEqual([]);
      });

      it("only answers, or only warns, as set", async () => {
        await start(undefined, settings({ answer: "Not now." }));
        const { a } = await two();
        await server.deliverMessage(numbered("draw", 507));
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw"]));
        const before = owner.sent.length;
        const reply = await ctl({
          type: "handoff-message",
          sessionId: "a",
          chatId: OWNER_CHAT,
          messageId: 507,
          role: "artist",
        });
        expect(reply.handedOff?.unavailable).toEqual({ answered: true, ownerWarned: false });
        expect(owner.sent.slice(before)).toEqual(["Not now."]);
      });

      it("leaves the refusal to triage without an answer, and says so to the owner", async () => {
        await start(undefined, settings({ warnOwner: true }));
        const { a } = await two();
        await server.deliverMessage(numbered("draw", 509));
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw"]));
        const before = owner.all.length;
        const reply = await ctl({
          type: "handoff-message",
          sessionId: "a",
          chatId: OWNER_CHAT,
          messageId: 509,
          role: "artist",
        });
        expect(reply.handedOff?.unavailable).toEqual({
          answered: false,
          ownerWarned: true,
          triageAnswers: true,
        });
        // Only the owner's warning: the answer is triage's to write.
        await vi.waitFor(() => expect(owner.all.length).toBe(before + 1));
        expect(owner.all.at(-1)?.text).toMatch(
          /It went to no session; alpha's triage answers them\.$/,
        );
      });

      it("sends the refusal triage wrote, once, from the session whose hand-off it was", async () => {
        await start(undefined, settings({}));
        const { a } = await two();
        await server.deliverMessage(numbered("draw", 513));
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw"]));
        const refusal = (sessionId: string) =>
          ctl({
            type: "handoff-refusal",
            sessionId,
            chatId: OWNER_CHAT,
            messageId: 513,
            text: "Nobody can draw right now.",
          });
        // Not before its hand-off found the role unavailable.
        await expect(refusal("a")).rejects.toThrow(/no refusal is due from this session/);
        await ctl({
          type: "handoff-message",
          sessionId: "a",
          chatId: OWNER_CHAT,
          messageId: 513,
          role: "artist",
        });
        await expect(refusal("b")).rejects.toThrow(/no refusal is due from this session/);
        expect((await refusal("a")).refusal).toBe("sent");
        expect(owner.all.at(-1)).toEqual({
          chatId: OWNER_CHAT,
          text: "Nobody can draw right now.",
          replyTo: 513,
        });
        await expect(refusal("a")).rejects.toThrow(/no refusal is due from this session/);
      });

      it("gives the message to the front desk when triage writes no refusal, or none in time", async () => {
        const timers = vi.spyOn(globalThis, "setTimeout");
        await start(undefined, settings({}));
        const { a, b } = await two();
        await server.deliverMessage(numbered("draw", 516));
        await server.deliverMessage(numbered("paint", 517));
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw", "paint"]));
        const handOff = (messageId: number) =>
          ctl({
            type: "handoff-message",
            sessionId: "a",
            chatId: OWNER_CHAT,
            messageId,
            role: "artist",
          });
        await handOff(516);
        // Triage failed: the front desk (alpha) gets it as a message, at once.
        const reply = await ctl({
          type: "handoff-refusal",
          sessionId: "a",
          chatId: OWNER_CHAT,
          messageId: 516,
          failed: true,
        });
        expect(reply.refusal).toBe("front-desk");
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw", "paint", "draw"]));
        // Nothing within the wait: the same, when it runs out.
        timers.mockClear();
        await handOff(517);
        const wait = timers.mock.calls.find(([, ms]) => ms === HANDOFF_WINDOW_MS);
        timers.mockRestore();
        const fire = wait?.[0];
        if (typeof fire !== "function") {
          throw new Error("no wait for triage's refusal was set");
        }
        fire();
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw", "paint", "draw", "paint"]));
        await expect(
          ctl({
            type: "handoff-refusal",
            sessionId: "a",
            chatId: OWNER_CHAT,
            messageId: 517,
            text: "Too late.",
          }),
        ).rejects.toThrow(/no refusal is due from this session/);
        expect(texts(b.events)).toEqual([]);
      });

      it("drops the answer when the person blocked the bot, and resends it naming them when their message is gone", async () => {
        await start(undefined, settings({ answer: "Not now." }));
        const { a } = await two();
        const handOff = (messageId: number) =>
          ctl({
            type: "handoff-message",
            sessionId: "a",
            chatId: OWNER_CHAT,
            messageId,
            role: "artist",
          });
        const from = { id: OWNER_CHAT, name: "Owner", username: "someone" };
        await server.deliverMessage({ ...numbered("draw", 514), from });
        await server.deliverMessage({ ...numbered("paint", 515), from });
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw", "paint"]));
        const sentBefore = owner.all.length;
        owner.failures.push(
          Object.assign(new Error("Forbidden: bot was blocked by the user"), {
            error_code: 403,
            description: "Forbidden: bot was blocked by the user",
          }),
        );
        expect((await handOff(514)).handedOff?.unavailable).toEqual({
          answered: false,
          ownerWarned: false,
        });
        expect(owner.all.length).toBe(sentBefore);
        owner.failures.push(
          Object.assign(new Error("Bad Request: message to be replied not found"), {
            error_code: 400,
            description: "Bad Request: message to be replied not found",
          }),
        );
        expect((await handOff(515)).handedOff?.unavailable?.answered).toBe(true);
        expect(owner.all.at(-1)).toEqual({ chatId: OWNER_CHAT, text: "@someone Not now." });
      });

      it("still lets the session keep a message for a role it holds", async () => {
        await start(undefined, settings({ answer: "Not now.", warnOwner: true }));
        const { a } = await two();
        await ctl({ type: "roles", sessionId: "a", roles: ["front-desk", "artist"] });
        await server.deliverMessage(numbered("draw", 508));
        await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw"]));
        await expect(
          ctl({
            type: "handoff-message",
            sessionId: "a",
            chatId: OWNER_CHAT,
            messageId: 508,
            role: "artist",
          }),
        ).rejects.toThrow(/alpha holds artist itself/);
        expect(owner.all.map((sent) => sent.text)).not.toContain("Not now.");
      });
    });

    it("leaves the message with the session when no holder is available", async () => {
      await start(undefined, withHandoff);
      const { a, b } = await two();
      await server.deliverMessage(numbered("draw a dog", 504));
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["draw a dog"]));
      await expect(
        ctl({
          type: "handoff-message",
          sessionId: "a",
          chatId: OWNER_CHAT,
          messageId: 504,
          role: "artist",
        }),
      ).rejects.toThrow(/no holder of artist is available/);
      // Nothing was held for the role or given to anyone; it is still the session's to hand on.
      await ctl({ type: "roles", sessionId: "b", roles: ["artist"] });
      const reply = await ctl({
        type: "handoff-message",
        sessionId: "a",
        chatId: OWNER_CHAT,
        messageId: 504,
        role: "artist",
      });
      expect(reply.handedOff?.to).toEqual(["beta"]);
      await vi.waitFor(() => expect(texts(b.events)).toEqual(["draw a dog"]));
    });
  });

  it("keeps a one-active role with its holder; /role lead moves it, and lasts (roles, step 2)", async () => {
    await start(undefined, { roles: ROLES });
    const { a, b, beta } = await two();
    await ctl({ type: "roles", sessionId: "a", roles: ["lead"] });
    await ctl({ type: "roles", sessionId: "b", roles: ["lead"] });
    await server.deliverMessage(inThread("first"), { role: "lead" });
    await server.deliverMessage(inThread("second"), { role: "lead" });
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["first", "second"]));
    expect(server.leadProblem("lead")).toBeUndefined();
    expect(server.leadProblem("turns")).toMatch(/not one-active/);
    const choice = await server.makeRoleLead(beta, "lead");
    expect(choice).toMatchObject({ status: "moved", name: "beta" });
    await server.deliverMessage(inThread("third"), { role: "lead" });
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["third"]));
    expect(store.sessions.roleLead("lead")).toBe(beta);
    expect(await server.makeRoleLead(beta, "lead")).toMatchObject({ status: "already" });
    // Both leads were told of the move, as the front desk's are.
    const leads = (events: SessionEvent[]) =>
      events.flatMap((event) => (event.type === "role-lead" ? [[event.lead, event.reason]] : []));
    await vi.waitFor(() => expect(leads(b.events)).toEqual([[true, "the owner's /role lead"]]));
    expect(leads(a.events)).toEqual([
      [true, "the first session holding the role"],
      [false, "the owner's /role lead"],
    ]);
    // The lead leaves: the other holder takes it, and is told at once.
    await ctl({ type: "detach", sessionId: "b" });
    await vi.waitFor(() => expect(leads(a.events)).toContainEqual([true, "the lead left"]));
  });

  /** Closes every connection and starts the switchboard again over the same store. */
  async function restartSwitchboard(): Promise<void> {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await start(undefined, { roles: ROLES });
  }

  it("says nothing to a lead that reattaches to the role it led after a switchboard restart", async () => {
    await start(undefined, { roles: ROLES });
    const ids = await two();
    await ctl({ type: "roles", sessionId: "a", roles: ["lead"] });
    await server.deliverMessage(inThread("first"), { role: "lead" });
    await vi.waitFor(() => expect(texts(ids.a.events)).toEqual(["first"]));
    await restartSwitchboard();
    // beta (no role) comes back first, so the role matters when alpha takes it again.
    const b = await session("b");
    await attach("b", "beta", ids.beta);
    const a = await session("a");
    await ctl({
      type: "attach",
      sessionId: "a",
      identity: { id: ids.alpha, name: "alpha" },
      leads: ["lead"],
    });
    await server.deliverMessage(inThread("second"), { role: "lead" });
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["second"]));
    expect(a.events.filter((event) => event.type === "role-lead")).toEqual([]);
    expect(b.events.filter((event) => event.type === "role-lead")).toEqual([]);
  });

  it("tells a session that reattaches believing it led a role that it does not, once", async () => {
    await start(undefined, { roles: ROLES });
    const ids = await two();
    await ctl({ type: "roles", sessionId: "a", roles: ["lead"] });
    await ctl({ type: "roles", sessionId: "b", roles: ["lead"] });
    await server.deliverMessage(inThread("first"), { role: "lead" });
    await vi.waitFor(() => expect(texts(ids.a.events)).toEqual(["first"]));
    await restartSwitchboard();
    // beta comes back first and takes the role; alpha was last told it led it.
    const b = await session("b");
    await attach("b", "beta", ids.beta);
    const a = await session("a");
    await ctl({
      type: "attach",
      sessionId: "a",
      identity: { id: ids.alpha, name: "alpha" },
      leads: ["lead"],
    });
    await vi.waitFor(() =>
      expect(a.events.filter((event) => event.type === "role-lead")).toEqual([
        {
          type: "role-lead",
          lead: false,
          role: "lead",
          reason: "the switchboard restarted",
          to: { session: ids.beta, name: "beta" },
        },
      ]),
    );
    // Told once: attaching again (already attached) says nothing more.
    await ctl({ type: "attach", sessionId: "a", identity: { id: ids.alpha, name: "alpha" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(a.events.filter((event) => event.type === "role-lead")).toHaveLength(1);
    expect(b.events.filter((event) => event.type === "role-lead" && !event.lead)).toEqual([]);
  });

  it("has a stand-in take the work of a role nobody ever held, and tells the owner once (#261)", async () => {
    await start(undefined, { roles: ROLES });
    const { a, b } = await two();
    expect(await server.deliverMessage(inThread("one"), { role: "held" })).toBe(true);
    expect(await server.deliverMessage(inThread("two"), { role: "held" })).toBe(true);
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["one", "two"]));
    expect(texts(b.events)).toEqual([]);
    await vi.waitFor(() =>
      expect(owner.sent.filter((text) => text.includes("stands in for held"))).toEqual([
        "alpha stands in for held: no session ever held it.",
      ]),
    );
  });

  describe("pick roles: the chooser names the holder (docs/design/roles.md)", () => {
    const HANDLER = {
      handler: { type: "code" as const, dir: "/nowhere", run: "pick.mjs", args: [] },
      access: "owner" as const,
      limits: { rate: { count: 1, windowMs: 1000 }, timeoutMs: 1000, storageBytes: 1024 },
    };
    const picking = (pick?: RoleDefinition["pick"]) => ({
      default: "generic",
      defined: new Map<string, RoleDefinition>([
        ["front-desk", { dispatch: "one-active" }],
        ["coder", { dispatch: "pick", ...(pick !== undefined && { pick }) }],
      ]),
    });
    const misconfigured = () => owner.sent.filter((text) => text.includes("misconfiguration"));

    async function coders(): Promise<{ a: Session; b: Session }> {
      const { a, b } = await two();
      await ctl({ type: "roles", sessionId: "a", roles: ["coder"] });
      await ctl({ type: "roles", sessionId: "b", roles: ["coder"] });
      return { a, b };
    }

    it("runs the owner's handler with the work and the holders, and routes to its choice", async () => {
      const calls: unknown[] = [];
      let answer = "beta";
      await start(undefined, {
        roles: picking({ route: "deterministic", handler: HANDLER }),
        runPick: async (spec, call) => {
          calls.push({ spec, call });
          return answer;
        },
      });
      const { a, b } = await coders();
      await server.deliverMessage(inThread("review this"), { role: "coder" });
      await vi.waitFor(() => expect(texts(b.events)).toEqual(["review this"]));
      expect(calls).toEqual([
        {
          spec: HANDLER,
          call: {
            user: expect.objectContaining({ id: OWNER_CHAT }),
            pick: {
              role: "coder",
              holders: [
                { name: "alpha", roles: ["coder"] },
                { name: "beta", roles: ["coder"] },
              ],
              work: expect.objectContaining({ kind: "message", text: "review this" }),
            },
          },
        },
      ]);
      // A choice that is no holder: first-available, and the owner is told once.
      answer = "nobody";
      await server.deliverMessage(inThread("one"), { role: "coder" });
      await server.deliverMessage(inThread("two"), { role: "coder" });
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["one", "two"]));
      expect(misconfigured()).toEqual([
        'Routing misconfiguration: coder could not pick its holder by deterministic: it named "nobody", not one of alpha, beta. Its work goes to the first available holder until its pick works.',
      ]);
      // Working again, it is told again when it next fails.
      answer = "beta";
      await server.deliverMessage(inThread("three"), { role: "coder" });
      await vi.waitFor(() => expect(texts(b.events)).toEqual(["review this", "three"]));
      answer = "nobody";
      await server.deliverMessage(inThread("four"), { role: "coder" });
      await vi.waitFor(() => expect(misconfigured()).toHaveLength(2));
    });

    it("keeps a chat's messages in order while one waits for its pick; other chats go on", async () => {
      const asked: string[] = [];
      let release: (holder: string) => void = () => {};
      await start(undefined, {
        roles: picking({ route: "deterministic", handler: HANDLER }),
        runPick: (_spec, call) => {
          const text = call.pick.work.kind === "message" ? call.pick.work.text : "";
          asked.push(text);
          if (text === "slow") {
            return new Promise((resolve) => {
              release = resolve;
            });
          }
          return Promise.resolve("alpha");
        },
      });
      const { a, b } = await coders();
      const slow = server.deliverMessage(inThread("slow"), { role: "coder" });
      const next = server.deliverMessage(inThread("next"), { role: "coder" });
      // Another chat (thread) is another conversation: it does not wait.
      await server.deliverMessage(inThread("elsewhere", 4242), { role: "coder" });
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["elsewhere"]));
      expect(asked).toEqual(["slow", "elsewhere"]);
      // "next" waits for "slow", whose pick has not answered yet.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(asked).toEqual(["slow", "elsewhere"]);
      expect(texts(b.events)).toEqual([]);
      release("beta");
      expect(await slow).toBe(true);
      expect(await next).toBe(true);
      expect(asked).toEqual(["slow", "elsewhere", "next"]);
      await vi.waitFor(() => expect(texts(b.events)).toEqual(["slow"]));
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["elsewhere", "next"]));
    });

    it("picks for a watch's event routed to the role", async () => {
      const works: unknown[] = [];
      await start(undefined, {
        roles: picking({ route: "deterministic", handler: HANDLER }),
        runPick: async (_spec, call) => {
          works.push(call.pick.work);
          return "beta";
        },
      });
      const { a, b } = await coders();
      server.notifyAttached({
        type: "watch-event",
        watch: { source: "github", target: "o/r", route: "agent", role: "coder" },
        event: {
          source: "github",
          repo: "o/r",
          kind: "pr",
          action: "opened",
          number: 7,
          title: "Fix it",
          state: "open",
          labels: ["bug"],
          url: "https://github.com/o/r/pull/7",
          at: 1,
        },
      });
      await vi.waitFor(() =>
        expect(b.events.filter((event) => event.type === "watch-event")).toHaveLength(1),
      );
      expect(a.events.filter((event) => event.type === "watch-event")).toEqual([]);
      expect(works).toEqual([
        {
          kind: "event",
          source: "github",
          summary: "o/r pr #7 opened (open): Fix it [bug]",
          url: "https://github.com/o/r/pull/7",
        },
      ]);
    });

    it("tells the owner once when no chooser is configured, and routes first-available", async () => {
      const ran: unknown[] = [];
      await start(undefined, {
        roles: picking({ route: "deterministic" }),
        runPick: async (_spec, call) => {
          ran.push(call);
          return "beta";
        },
      });
      const { a } = await coders();
      await server.deliverMessage(inThread("one"), { role: "coder" });
      await server.deliverMessage(inThread("two"), { role: "coder" });
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["one", "two"]));
      expect(ran).toEqual([]);
      expect(misconfigured()).toEqual([
        "Routing misconfiguration: coder picks its holder by route deterministic but has no handler: to run. Routed as first-available.",
      ]);
    });

    it("asks an available holder's plugin to triage, and routes to the holder it answers", async () => {
      await start(undefined, {
        roles: picking({ route: "triage", instructions: "Reviews go to beta." }),
        pickTriageMs: 10_000,
      });
      const { a, b } = await coders();
      const delivered = server.deliverMessage(inThread("please review"), { role: "coder" });
      const asked = await vi.waitFor(() => {
        const event = a.events.find((e) => e.type === "role-pick");
        expect(event).toBeDefined();
        return event as Extract<SessionEvent, { type: "role-pick" }>;
      });
      expect(asked).toMatchObject({
        role: "coder",
        instructions: "Reviews go to beta.",
        holders: [
          { name: "alpha", roles: ["coder"] },
          { name: "beta", roles: ["coder"] },
        ],
        work: { kind: "message", text: "please review" },
      });
      // Only the session asked may answer.
      await expect(
        ctl({ type: "role-pick-answer", sessionId: "b", request: asked.request, holder: "beta" }),
      ).rejects.toThrow(/not waiting for this session's choice/);
      await ctl({
        type: "role-pick-answer",
        sessionId: "a",
        request: asked.request,
        holder: "beta",
      });
      expect(await delivered).toBe(true);
      await vi.waitFor(() => expect(texts(b.events)).toEqual(["please review"]));
      expect(texts(a.events)).toEqual([]);
      expect(misconfigured()).toEqual([]);
    });

    it("routes first-available when the triage fails or does not answer in time", async () => {
      await start(undefined, {
        roles: picking({ route: "triage", instructions: "Choose." }),
        pickTriageMs: 300,
      });
      const { a } = await coders();
      await server.deliverMessage(inThread("late"), { role: "coder" });
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["late"]));
      expect(misconfigured()).toEqual([
        "Routing misconfiguration: coder could not pick its holder by triage: no answer from alpha within 1 s. Its work goes to the first available holder until its pick works.",
      ]);
      const delivered = server.deliverMessage(inThread("failed"), { role: "coder" });
      const asked = await vi.waitFor(() => {
        const events = a.events.filter((e) => e.type === "role-pick");
        expect(events).toHaveLength(2);
        return events[1] as Extract<SessionEvent, { type: "role-pick" }>;
      });
      await ctl({
        type: "role-pick-answer",
        sessionId: "a",
        request: asked.request,
        error: "the model gave no answer (api-error)",
      });
      expect(await delivered).toBe(true);
      await vi.waitFor(() => expect(texts(a.events)).toEqual(["late", "failed"]));
      await vi.waitFor(() => expect(misconfigured()).toHaveLength(2));
    });
  });

  it("asks an attached session's plugin for an inline query's keyword, and takes only its answer (#422)", async () => {
    await start();
    const { a } = await two();
    const keywords = [{ keyword: "cat", description: "A cat sticker" }, { keyword: "link" }];
    const picked = server.inlineDiscover({ query: "kitty", keywords }, 10_000);
    const asked = await vi.waitFor(() => {
      const event = a.events.find((e) => e.type === "inline-discover");
      expect(event).toBeDefined();
      return event as Extract<SessionEvent, { type: "inline-discover" }>;
    });
    expect(asked).toMatchObject({ query: "kitty", keywords });
    // Never as a message: nothing reaches the session's model.
    expect(texts(a.events)).toEqual([]);
    await expect(
      ctl({
        type: "inline-discover-answer",
        sessionId: "b",
        request: asked.request,
        keyword: "cat",
      }),
    ).rejects.toThrow(/not waiting for this session's keyword/);
    await ctl({
      type: "inline-discover-answer",
      sessionId: "a",
      request: asked.request,
      keyword: "cat",
    });
    expect(await picked).toBe("cat");
    // None fits: neither field.
    const none = server.inlineDiscover({ query: "weather", keywords }, 10_000);
    const second = await vi.waitFor(() => {
      const events = a.events.filter((e) => e.type === "inline-discover");
      expect(events).toHaveLength(2);
      return events[1] as Extract<SessionEvent, { type: "inline-discover" }>;
    });
    await ctl({ type: "inline-discover-answer", sessionId: "a", request: second.request });
    expect(await none).toBeUndefined();
    // No answer in time.
    await expect(server.inlineDiscover({ query: "slow", keywords }, 100)).rejects.toThrow(
      /no answer within 100 ms/,
    );
  });

  it("refuses inline discovery when no session is attached (#422)", async () => {
    await start();
    await expect(
      server.inlineDiscover({ query: "kitty", keywords: [{ keyword: "cat" }] }, 1000),
    ).rejects.toThrow(/no available session/);
  });

  it("sends a role's instructions with its work to a session not holding the role, never to a holder (#255)", async () => {
    const withText = {
      ...ROLES,
      defined: new Map<string, RoleDefinition>([
        ...ROLES.defined,
        [
          "held",
          { dispatch: "first-available" as const, instructions: { text: "Mind the tests." } },
        ],
      ]),
    };
    await start(undefined, { roles: withText });
    const { a, b } = await two();
    // alpha stands in for a role nobody held: the work brings the role's instructions.
    expect(await server.deliverMessage(inThread("stand in"), { role: "held" })).toBe(true);
    await vi.waitFor(() =>
      expect(a.events).toContainEqual(
        expect.objectContaining({
          type: "message",
          text: "stand in",
          role: "held",
          roleInstructions: { held: "Mind the tests." },
        }),
      ),
    );
    // A holder has them in its guidance already: none come with its work.
    await ctl({ type: "roles", sessionId: "b", roles: ["held"] });
    expect(await server.deliverMessage(inThread("held work"), { role: "held" })).toBe(true);
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["held work"]));
    const work = messages(b.events).find((event) => event.text === "held work") as
      | Record<string, unknown>
      | undefined;
    expect(work?.role).toBe("held");
    expect(work?.roleInstructions).toBeUndefined();
  });

  it("keeps a role's work once it had holders and none is attached, and gives it to the first that takes the role", async () => {
    await start(undefined, { roles: ROLES });
    const { b } = await two();
    await ctl({ type: "roles", sessionId: "b", roles: ["held"] });
    await ctl({ type: "roles", sessionId: "b", roles: [] });
    expect(await server.deliverMessage(inThread("wait"), { role: "held" })).toBe(false);
    expect(owner.sent.some((text) => text.startsWith("No session holding held"))).toBe(true);
    // An event for the role is kept with it too.
    server.notifyAttached({
      type: "topic-watch-event",
      requestId: "g2",
      role: "held",
    } as unknown as SessionEvent);
    await ctl({ type: "roles", sessionId: "b", roles: ["held"] });
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["wait"]));
    // Both say which role they came through (#255).
    expect(messages(b.events)).toEqual([expect.objectContaining({ text: "wait", role: "held" })]);
    await vi.waitFor(() =>
      expect(b.events).toContainEqual({
        type: "topic-watch-event",
        requestId: "g2",
        role: "held",
        asRole: "held",
      }),
    );
  });

  it("keeps the front desk's messages once it had a holder and none is available; the owner hands them over (#261)", async () => {
    const kept: [string, number][] = [];
    await start(undefined, { roles: ROLES, onKept: (role, count) => kept.push([role, count]) });
    const { a, b } = await two();
    await ctl({ type: "roles", sessionId: "b", roles: ["front-desk"] });
    expect(server.attachedLabel).toBe("project-b");
    await ctl({ type: "detach", sessionId: "b" });
    // alpha does not stand in: a session held the role.
    expect(server.attachedLabel).toBeUndefined();
    expect(await server.deliverMessage(inThread("kept one"))).toBe(false);
    expect(await server.deliverMessage(inThread("kept two"))).toBe(false);
    await vi.waitFor(() => expect(kept.at(-1)).toEqual(["front-desk", 2]));
    expect(server.keptRoles()).toEqual([{ role: "front-desk", count: 2 }]);
    expect(server.handOverTargets().map((target) => target.name)).toEqual(["alpha"]);
    expect(server.handOverKept("front-desk", "a")).toEqual({ ok: true, count: 2, name: "alpha" });
    await vi.waitFor(() =>
      expect(a.events).toContainEqual(
        expect.objectContaining({
          type: "held-messages",
          messages: [
            expect.objectContaining({
              text: "kept one",
              meantFor: { session: "front-desk", role: "front-desk", reason: "handoff" },
              // The role's work says so (#255).
              role: "front-desk",
            }),
            expect.objectContaining({ text: "kept two", role: "front-desk" }),
          ],
          // alpha does not hold the front desk role: its instructions come with the work.
          roleInstructions: { "front-desk": expect.stringContaining("front desk") },
        }),
      ),
    );
    await vi.waitFor(() => expect(kept.at(-1)).toEqual(["front-desk", 0]));
    expect(texts(b.events)).toEqual([]);
    // Discarded instead.
    expect(await server.deliverMessage(inThread("dropped"))).toBe(false);
    expect(server.discardKept("front-desk")).toBe(1);
    expect(server.keptRoles()).toEqual([]);
  });

  it("keeps a role's work while every holder is out of limits, and gives it to the first with headroom (#261)", async () => {
    const kept: [string, number][] = [];
    await start(undefined, { roles: ROLES, onKept: (role, count) => kept.push([role, count]) });
    const { b } = await two();
    await ctl({ type: "roles", sessionId: "b", roles: ["held"] });
    const resetsAt = Date.now() + 2 * 60 * 60 * 1000;
    await ctl({
      type: "limits",
      sessionId: "b",
      windows: [{ kind: "five_hour", percentUsed: 100, resetsAt }],
      limited: true,
      resetsAt,
    });
    expect(await server.deliverMessage(inThread("later"), { role: "held" })).toBe(false);
    await vi.waitFor(() => expect(kept.at(-1)).toEqual(["held", 1]));
    expect(texts(b.events)).toEqual([]);
    await ctl({
      type: "limits",
      sessionId: "b",
      windows: [{ kind: "five_hour", percentUsed: 10 }],
      limited: false,
    });
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["later"]));
    expect(messages(b.events)).toEqual([expect.objectContaining({ role: "held" })]);
    await vi.waitFor(() => expect(kept.at(-1)).toEqual(["held", 0]));
  });

  it("gives a role's work to the front desk, marked, when its offline: is front-desk", async () => {
    await start(undefined, { roles: ROLES });
    const { a } = await two();
    expect(await server.deliverMessage(inThread("for fd"), { role: "fd" })).toBe(true);
    await vi.waitFor(() =>
      expect(messages(a.events)).toEqual([
        expect.objectContaining({
          text: "for fd",
          meantFor: { session: "fd", role: "fd", reason: "offline" },
        }),
      ]),
    );
  });

  it("refuses a session's watch naming a role the bot config does not define (roles, step 2)", async () => {
    await start(undefined, { roles: ROLES });
    await two();
    await expect(
      ctl({
        type: "tags",
        sessionId: "a",
        overrides: [{ tag: "x", watch: { from: "all", route: "agent", role: "nope" } }],
      } as never),
    ).rejects.toThrow(/does not define nope/);
    await expect(
      ctl({
        type: "topic-watches",
        sessionId: "a",
        watches: [{ chat: GROUP_CHAT, topic: 5, route: "agent", role: "nope" }],
      } as never),
    ).rejects.toThrow(/does not define nope/);
    const fine = await ctl({
      type: "tags",
      sessionId: "a",
      overrides: [{ tag: "x", watch: { from: "all", route: "agent", role: "turns" } }],
    } as never);
    expect(fine.tags?.overrides[0]?.watch?.role).toBe("turns");
  });

  it("ignores roles on a bot with one session", async () => {
    await start(undefined, { roles: ROLES });
    const a = await session("a");
    await attach("a", "alpha");
    expect(await server.deliverMessage(inThread("anyway"), { role: "held" })).toBe(true);
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["anyway"]));
    // It holds no role: nothing says one; once it holds the role, its work says so (#255).
    expect(messages(a.events)[0]?.role).toBeUndefined();
    await ctl({ type: "roles", sessionId: "a", roles: ["held"] });
    await server.deliverMessage(inThread("as held"), { role: "held" });
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["anyway", "as held"]));
    expect(messages(a.events)[1]?.role).toBe("held");
  });

  it("routes events a role's route names to its holder (roles, step 2)", async () => {
    await start(undefined, { roles: ROLES });
    const { a, b } = await two();
    await ctl({ type: "roles", sessionId: "a", roles: ["everyone"] });
    await ctl({ type: "roles", sessionId: "b", roles: ["everyone"] });
    const guard = {
      type: "guard-request",
      requestId: "g1",
      role: "everyone",
    } as unknown as SessionEvent;
    server.notifyAttached(guard);
    // It says which role it came through (#255).
    const asRole = { ...guard, asRole: "everyone" };
    await vi.waitFor(() => expect(a.events).toContainEqual(asRole));
    // A request needs one answer: only the first holder gets it.
    expect(b.events).not.toContainEqual(asRole);
  });

  it("marks what the front desk gets as the catch-all as the front-desk role's work (#255)", async () => {
    await start(undefined, { roles: ROLES });
    const { b } = await two();
    await ctl({ type: "roles", sessionId: "b", roles: ["front-desk"] });
    const app = { type: "topic-watch-event", threadId: 7 } as unknown as SessionEvent;
    server.notifyAttached(app);
    await vi.waitFor(() => expect(b.events).toContainEqual({ ...app, asRole: "front-desk" }));
  });

  it("sends a widget's requests where its maker's widget_handler names (#225)", async () => {
    await start();
    await two();
    const id = await sent("b", OWNER_CHAT, "a widget");
    await ctl({
      type: "session-setting",
      sessionId: "b",
      key: "widgetHandlers",
      value: { board: { route: "agent", session: "alpha" } },
    });
    const widget = { type: "board", chatId: OWNER_CHAT, messageId: id };
    expect(server.widgetTarget(widget, undefined)).toEqual({ session: "alpha" });
    expect(
      server.widgetTarget(
        { ...widget, type: "clock" },
        {
          default: { route: "agent", session: "gamma" },
          types: {},
        },
      ),
    ).toEqual({ session: "gamma" });
  });

  it("keeps each session's delegation to itself; the switchboard reports the front desk's", async () => {
    await start();
    await two();
    await ctl({ type: "delegation", sessionId: "b", mode: "triage" });
    expect(server.attachedDelegation).toBeUndefined();
    await ctl({ type: "delegation", sessionId: "a", mode: "delegate" });
    expect(server.attachedDelegation).toEqual({ mode: "delegate" });
  });

  it("merges every session's bot commands for the menu, the front desk's first", async () => {
    await start();
    await two();
    await ctl({
      type: "commands",
      sessionId: "b",
      commands: { deploy: { description: "beta's" }, both: { description: "beta's" } },
    } as never);
    await ctl({
      type: "commands",
      sessionId: "a",
      commands: { both: { description: "alpha's" } },
    } as never);
    expect(server.attachedCommands).toMatchObject({
      deploy: { description: "beta's" },
      both: { description: "alpha's" },
    });
  });

  it("reports a command two sessions' projects add in status: whose wins, whose is shadowed (#268)", async () => {
    await start();
    await two();
    await ctl({
      type: "commands",
      sessionId: "b",
      commands: { deploy: { description: "beta's" }, both: { description: "beta's" } },
    } as never);
    expect(server.commandClashes).toEqual([]);
    await ctl({
      type: "commands",
      sessionId: "a",
      commands: { both: { description: "alpha's" } },
    } as never);
    const clash = {
      command: "both",
      winner: { sessionId: "a", name: "alpha" },
      shadowed: [{ sessionId: "b", name: "beta" }],
    };
    expect(server.commandClashes).toEqual([clash]);
    const reply = await ctl({ type: "status", sessionId: "a" });
    expect(reply.status?.commandClashes).toEqual([clash]);
  });
});

describe("switchboard IPC: choosing the front desk (#225, step 5)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let owner: FakeOwner;
  let topics: FakeTopics;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function session(id: string): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return { id, bridge, events };
  }

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  /** Attaches a session under a name (front-desk capable or not); its identity's id. */
  async function attach(sessionId: string, frontDesk?: boolean): Promise<string> {
    const reply = await ctl({
      type: "attach",
      sessionId,
      identity: { name: sessionId },
      ...(frontDesk !== undefined && { roles: frontDesk ? ["front-desk"] : [] }),
    });
    return reply.identity?.id ?? "";
  }

  const texts = (events: SessionEvent[]): string[] =>
    events.flatMap((event) => (event.type === "message" ? [event.text] : []));
  const roles = (events: SessionEvent[]): boolean[] =>
    events.flatMap((event) => (event.type === "front-desk" ? [event.front] : []));

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-front-desk-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    owner = new FakeOwner();
    topics = new FakeTopics();
    server = new SwitchboardServer({
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT || chatId === STRANGER || chatId === GROUP_CHAT,
      sessionTopics: topics,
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

  it("gives the role to a capable session over an older one that is not, and tells both", async () => {
    const a = await session("a");
    const b = await session("b");
    await attach("a");
    await attach("b", true);
    expect(server.attachedLabel).toBe("project-b");
    await vi.waitFor(() =>
      expect(owner.sent).toContain("Front desk is now b (a was standing in)."),
    );
    await vi.waitFor(() => expect(roles(a.events)).toEqual([false]));
    expect(roles(b.events)).toEqual([true]);
    const status = await ctl({ type: "status", sessionId: "a" });
    expect(status.status?.attachedSessions?.map((s) => [s.label, s.frontDesk])).toEqual([
      ["project-b", true],
      ["project-a", false],
    ]);
  });

  it("keeps the oldest as the front desk when nobody is capable", async () => {
    await session("a");
    await session("b");
    await attach("a");
    await attach("b");
    expect(server.attachedLabel).toBe("project-a");
  });

  it("takes capability from the roles stored with the identity, and re-picks when they change", async () => {
    await session("a");
    const b = await session("b");
    await attach("a");
    const id = await attach("b");
    // b is given the front-desk role (as /teleclaude role add does): the role moves to it.
    await ctl({ type: "roles", sessionId: "b", roles: ["front-desk"] });
    expect(server.attachedLabel).toBe("project-b");
    // b's connection drops: a session held the role, so a does not stand in
    // (#261, answer 3); the front desk's messages are kept meanwhile.
    b.bridge.close();
    await vi.waitFor(() => expect(server.attachedLabel).toBeUndefined());
    expect(await server.deliverMessage(incoming("kept for b"))).toBe(false);
    // It comes back under its identity, which holds the role, and gets them.
    const b2 = await session("b2");
    await ctl({ type: "attach", sessionId: "b2", identity: { id, name: "b" } });
    expect(server.attachedLabel).toBe("project-b2");
    await vi.waitFor(() =>
      expect(b2.events).toContainEqual(expect.objectContaining({ text: "kept for b" })),
    );
  });

  it("does not switch back when a former front desk returns", async () => {
    await session("a");
    await session("b");
    await attach("a", true);
    await attach("b", true);
    await ctl({ type: "detach", sessionId: "a" });
    expect(server.attachedLabel).toBe("project-b");
    await attach("a", true);
    expect(server.attachedLabel).toBe("project-b");
  });

  it("moves what a leaving front desk got and did not answer, and keeps what it answered", async () => {
    const a = await session("a");
    const b = await session("b");
    await attach("a", true);
    await attach("b", true);
    await server.deliverMessage(inThread("answered"));
    await server.deliverMessage({
      text: "not answered",
      chat: { id: STRANGER, type: "private" },
      from: { id: STRANGER, name: "Someone" },
    });
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["answered", "not answered"]));
    await ctl({ type: "send", sessionId: "a", text: "done" });
    await ctl({ type: "detach", sessionId: "a" });
    await vi.waitFor(() => expect(texts(b.events)).toEqual(["not answered"]));
    expect(b.events.find((event) => event.type === "message")).toMatchObject({
      meantFor: { session: "a", reason: "offline" },
    });
  });

  it("leaves a session that is still attached its own unanswered messages", async () => {
    const a = await session("a");
    const b = await session("b");
    await attach("a", true);
    const bId = await attach("b", true);
    await server.deliverMessage(inThread("for the front desk"));
    await vi.waitFor(() => expect(texts(a.events)).toEqual(["for the front desk"]));
    await topics.enable();
    await topics.ensure(bId, "b");
    expect(await server.makeFrontDesk(bId)).toMatchObject({ status: "moved", name: "b" });
    expect(texts(b.events)).toEqual([]);
  });

  it("makes the session of a topic the front desk on the owner's choice, and carries watches on request", async () => {
    const a = await session("a");
    const b = await session("b");
    const aId = await attach("a", true);
    const bId = await attach("b");
    await ctl({
      type: "tags",
      sessionId: "a",
      overrides: [{ tag: "bug", watch: { route: "agent", from: "all" } }] as never,
    });
    await ctl({
      type: "topic-watches",
      sessionId: "a",
      watches: [{ chat: GROUP_CHAT, topic: 7, route: "agent", from: "all" }],
    } as never);
    await ctl({
      type: "tags",
      sessionId: "b",
      overrides: [{ tag: "bug" }] as never,
    });

    const choice = await server.makeFrontDesk(bId);
    expect(choice).toEqual({
      status: "moved",
      name: "b",
      sessionId: "b",
      previous: { sessionId: "a", name: "a", watches: 2 },
      roleAdded: true,
    });
    expect(server.attachedLabel).toBe("project-b");
    await vi.waitFor(() =>
      expect(owner.sent).toContain("Front desk is now b (the owner's /frontdesk)."),
    );
    // Both sessions are told, once each, who holds the role now and why.
    const moved = {
      type: "front-desk",
      note: "Front desk is now b (the owner's /frontdesk).",
      reason: "the owner's /frontdesk",
      // Identities, as `sessions` shows them and session_send takes them.
      from: { session: aId, name: "a" },
      to: { session: bId, name: "b" },
    };
    await vi.waitFor(() =>
      expect(a.events.filter((event) => event.type === "front-desk")).toEqual([
        { ...moved, front: false },
      ]),
    );
    await vi.waitFor(() =>
      expect(b.events.filter((event) => event.type === "front-desk")).toEqual([
        { ...moved, front: true },
      ]),
    );
    expect(await server.makeFrontDesk(bId)).toEqual({ status: "already", name: "b" });

    // The watches stay with a until the owner carries them over.
    expect(server.carryWatches("a", "b")).toBe(2);
    await vi.waitFor(() =>
      expect(a.events).toContainEqual({ type: "watches", tagOverrides: [], topicWatches: [] }),
    );
    const told = b.events.find((event) => event.type === "watches");
    // b's own change of #bug wins over a's.
    expect(told).toMatchObject({
      tagOverrides: [{ tag: "bug" }],
      topicWatches: [{ chatId: GROUP_CHAT, threadId: 7 }],
    });
    expect(server.carryWatches("a", "b")).toBe(0);
  });

  it("names a front desk that disconnected or detached by its identity and name", async () => {
    const a = await session("a");
    const b = await session("b");
    const c = await session("c");
    const aId = await attach("a", true);
    const bId = await attach("b", true);
    await attach("c", true);
    expect(server.attachedLabel).toBe("project-a");

    // a's bridge goes away: b is told, with a's identity and name, not its harness id or label.
    a.bridge.close();
    await vi.waitFor(() => expect(roles(b.events)).toEqual([true]));
    expect(b.events.find((event) => event.type === "front-desk")).toMatchObject({
      reason: "a disconnected",
      from: { session: aId, name: "a" },
      to: { session: bId, name: "b" },
    });
    expect(owner.sent).toContain("Front desk is now b (a disconnected).");

    // b detaches on purpose: the same for c.
    await ctl({ type: "detach", sessionId: "b" });
    await vi.waitFor(() => expect(roles(c.events)).toEqual([true]));
    expect(c.events.find((event) => event.type === "front-desk")).toMatchObject({
      reason: "b detached",
      from: { session: bId, name: "b" },
      to: { name: "c" },
    });
  });

  it("does nothing when the chosen session is not attached", async () => {
    await session("a");
    await attach("a", true);
    await session("b");
    const bId = await attach("b");
    await ctl({ type: "detach", sessionId: "b" });
    expect(await server.makeFrontDesk(bId)).toEqual({ status: "not-attached", name: "b" });
    expect(server.attachedLabel).toBe("project-a");
  });
});
