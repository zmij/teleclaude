import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import type { RolesConfig } from "../src/shared/roles.js";
import {
  type IncomingMessage,
  type Messenger,
  type ReplyOption,
  SwitchboardServer,
} from "../src/switchboard/server.js";

const OWNER_CHAT = 1001;
const GROUP = -500;

interface Sent {
  chatId: number;
  text: string;
  threadId: number | undefined;
  from: "session" | "switchboard";
  replyTo?: number | undefined;
  silent?: boolean | undefined;
}

class FakeMessenger implements Messenger {
  readonly sent: Sent[] = [];

  async send(
    chatId: number,
    text: string,
    threadId: number | undefined,
    from: "session" | "switchboard",
    extras?: ReplyOption & { silent?: boolean },
  ): Promise<number[]> {
    this.sent.push({
      chatId,
      text,
      threadId,
      from,
      replyTo: extras?.replyTo,
      silent: extras?.silent,
    });
    return [900 + this.sent.length];
  }
}

const ROLES: RolesConfig = {
  default: "generic",
  defined: new Map([
    ["front-desk", { dispatch: "one-active" }],
    ["coder", { dispatch: "first-available" }],
    ["design", { dispatch: "first-available" }],
  ]),
};

function owner(text: string, extra: Partial<IncomingMessage> = {}): IncomingMessage {
  return {
    text,
    chat: { id: OWNER_CHAT, type: "private", threadId: 77 },
    from: { id: OWNER_CHAT, name: "Owner", access: "owner" },
    messageId: 42,
    ...extra,
  };
}

interface Session {
  id: string;
  bridge: SwitchboardConnection;
  events: SessionEvent[];
}

const messages = (events: SessionEvent[]) =>
  events.filter((event): event is Extract<SessionEvent, { type: "message" }> => {
    return event.type === "message";
  });

describe("switchboard: fan-out of the owner's @all (docs/design/fan-out.md, step 1)", () => {
  let dir: string;
  let socketPath: string;
  let messenger: FakeMessenger;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function session(id: string, roles?: string[]): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: id });
    await ctl({
      type: "attach",
      sessionId: id,
      identity: { name: id },
      ...(roles !== undefined && { roles }),
    });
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

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-fan-out-"));
    socketPath = path.join(dir, "bot.sock");
    messenger = new FakeMessenger();
    server = new SwitchboardServer({
      messenger,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT || chatId === GROUP,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      roles: ROLES,
    });
    await server.listen(socketPath);
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("sends @all to every attached session and tells the owner who got it", async () => {
    const a = await session("alpha", ["coder"]);
    const b = await session("beta");
    expect(await server.deliverMessage(owner("@all status, please"))).toBe(true);
    for (const s of [a, b]) {
      await vi.waitFor(() => expect(messages(s.events)).toHaveLength(1));
      const copy = messages(s.events)[0];
      expect(copy?.text).toBe("status, please");
      expect(copy?.fanOut).toMatchObject({ label: "@all", skipped: [] });
      expect([...(copy?.fanOut?.recipients ?? [])].sort()).toEqual(["alpha", "beta"]);
      expect(copy?.fanOut?.id).toMatch(/^fo-[0-9a-f]{12}$/);
      expect(copy?.role).toBeUndefined();
    }
    expect(messenger.sent.filter((sent) => sent.text.startsWith("Sent to"))).toEqual([
      {
        chatId: OWNER_CHAT,
        text: expect.stringMatching(/^Sent to 2: (alpha, beta|beta, alpha)\.$/),
        threadId: 77,
        from: "switchboard",
        replyTo: 42,
        silent: true,
      },
    ]);
  });

  it("sends @all:<role> to its holders, as that role, and @all:generic to sessions with none", async () => {
    const a = await session("alpha", ["coder"]);
    const b = await session("beta", ["design"]);
    const c = await session("gamma");
    await server.deliverMessage(owner("@all:coder fix the build"));
    await vi.waitFor(() => expect(messages(a.events)).toHaveLength(1));
    expect(messages(a.events)[0]).toMatchObject({ text: "fix the build", role: "coder" });
    expect(messenger.sent.at(-1)?.text).toBe("Sent to 1: alpha.");

    await server.deliverMessage(owner("@all:generic hello"));
    await vi.waitFor(() => expect(messages(c.events)).toHaveLength(1));
    expect(messages(c.events)[0]?.role).toBeUndefined();

    await server.deliverMessage(owner("@all:coder,design both"));
    await vi.waitFor(() => expect(messages(b.events)).toHaveLength(1));
    expect(messages(a.events)).toHaveLength(2);
    // Two roles named: neither is the copy's role.
    expect(messages(b.events)[0]?.role).toBeUndefined();
    expect(messages(c.events)).toHaveLength(1);
  });

  it("fans out to nobody on an unknown role, naming the roles defined", async () => {
    const a = await session("alpha");
    expect(await server.deliverMessage(owner("@all:qa run it"))).toBe(false);
    expect(messenger.sent.at(-1)?.text).toBe(
      "Sent to nobody: no role named qa. Roles here: generic, front-desk, coder, design.",
    );
    expect(messages(a.events)).toEqual([]);
  });

  it("skips sessions out of usage, with when they reset", async () => {
    const a = await session("alpha");
    await session("beta");
    const resetsAt = Date.now() + 2 * 60 * 60 * 1000;
    await ctl({
      type: "limits",
      sessionId: "beta",
      windows: [{ kind: "five_hour", percentUsed: 100, resetsAt }],
      limited: true,
      resetsAt,
    });
    await server.deliverMessage(owner("@all hi"));
    await vi.waitFor(() => expect(messages(a.events)).toHaveLength(1));
    expect(messenger.sent.at(-1)?.text).toMatch(
      /^Sent to 1: alpha\. Skipped: beta \(out of usage until (\w{3} )?\d\d:\d\d\)\.$/,
    );
    expect(messages(a.events)[0]?.fanOut?.skipped[0]).toMatch(/^beta \(out of usage until /);
  });

  it("treats @all from anyone else, in a group, or mid-text as ordinary text", async () => {
    const a = await session("alpha");
    await session("beta");
    await server.deliverMessage(owner("tell @all hi"));
    await server.deliverMessage({
      text: "@all hi",
      chat: { id: GROUP, type: "group" },
      from: { id: 5, name: "Someone" },
    });
    await server.deliverMessage({
      text: "@all hi",
      chat: { id: 5, type: "private" },
      from: { id: 5, name: "Someone" },
    });
    await vi.waitFor(() => expect(messages(a.events)).toHaveLength(3));
    expect(messages(a.events).every((event) => event.fanOut === undefined)).toBe(true);
    expect(messenger.sent.filter((sent) => sent.text.startsWith("Sent to"))).toEqual([]);
  });

  it("sends answers naming the fan-out to where it came from, and only from recipients", async () => {
    const a = await session("alpha", ["coder"]);
    const b = await session("beta");
    await server.deliverMessage(owner("@all:coder report"));
    await vi.waitFor(() => expect(messages(a.events)).toHaveLength(1));
    const id = messages(a.events)[0]?.fanOut?.id ?? "";

    await ctl({ type: "send", sessionId: "alpha", text: "done", fanOut: id });
    expect(messenger.sent.at(-1)).toMatchObject({
      chatId: OWNER_CHAT,
      text: "done",
      threadId: 77,
      from: "session",
      replyTo: 42,
    });

    // Elsewhere, when the session names the chat: not a reply.
    await ctl({ type: "send", sessionId: "alpha", text: "fyi", fanOut: id, chatId: GROUP });
    expect(messenger.sent.at(-1)).toMatchObject({ chatId: GROUP, text: "fyi" });
    expect(messenger.sent.at(-1)?.replyTo).toBeUndefined();

    await expect(ctl({ type: "send", sessionId: "beta", text: "x", fanOut: id })).rejects.toThrow(
      /was not sent to this session/,
    );
    await expect(
      ctl({ type: "send", sessionId: "alpha", text: "x", fanOut: "fo-000000000000" }),
    ).rejects.toThrow(/no fan-out fo-000000000000 is known/);
    // The answer is a plain send: nothing reached the other session.
    expect(messages(b.events)).toEqual([]);
  });

  it("does nothing on a bare @all", async () => {
    const a = await session("alpha");
    const before = messenger.sent.length;
    expect(await server.deliverMessage(owner("@all"))).toBe(false);
    expect(await server.deliverMessage(owner("  @all:coder  "))).toBe(false);
    expect(messenger.sent.slice(before)).toEqual([]);
    expect(messages(a.events)).toEqual([]);
  });

  it("gives a runner session its copy as an event on its bridge, even from its own topic", async () => {
    const a = await session("alpha");
    const runner = await SwitchboardConnection.connect(socketPath);
    open.push(runner);
    const hosted: SessionEvent[] = [];
    runner.onEvent((event) => hosted.push(event));
    await runner.request({ type: "runner", sessionId: "alpha", name: "alpha" });
    // The owner's plain message in the topic goes to the runner; an @all to the bridge.
    await server.deliverMessage(owner("@all report"));
    await vi.waitFor(() => expect(messages(a.events)).toHaveLength(1));
    expect(messages(a.events)[0]?.fanOut?.recipients).toEqual(["alpha"]);
    expect(messages(hosted)).toEqual([]);
  });
});
