import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import type { OwnMessageOutcome, SessionEvent } from "../src/shared/protocol.js";
import type { RolesConfig } from "../src/shared/roles.js";
import {
  type AttributionOption,
  type IncomingMessage,
  type Messenger,
  type OwnMessages,
  type PreformattedOption,
  SwitchboardServer,
} from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * The group watch (docs/design/fan-out.md, step 5): the owner's `@all` fans
 * out in a group only where the group watch is on; the recipients line is a
 * quiet reply there, the answers reply to the `@all` with their attribution,
 * and collect works as in the owner's chat.
 */

const OWNER_CHAT = 1001;
const WATCHED = -500;
const CONFIGURED = -600;
const OTHER_GROUP = -700;
const SOMEONE = 5;

interface Posted {
  chatId: number;
  text: string;
  threadId: number | undefined;
  replyTo?: number | undefined;
  silent?: boolean | undefined;
  attribution?: string | undefined;
  formatted?: PreformattedOption["formatted"];
}

class FakeMessenger implements Messenger {
  readonly sent: Posted[] = [];

  async send(
    chatId: number,
    text: string,
    threadId: number | undefined,
    _from: "session" | "switchboard",
    extras?: { replyTo?: number; silent?: boolean },
  ): Promise<number[]> {
    this.sent.push({ chatId, text, threadId, replyTo: extras?.replyTo, silent: extras?.silent });
    return [900 + this.sent.length];
  }

  async sendStyled(
    chatId: number,
    text: string,
    threadId: number | undefined,
    extras: AttributionOption & PreformattedOption & { replyTo?: number },
  ) {
    this.sent.push({
      chatId,
      text,
      threadId,
      replyTo: extras.replyTo,
      attribution: extras.attribution,
      formatted: extras.formatted,
    });
    return { messageIds: [900 + this.sent.length] };
  }
}

const ROLES: RolesConfig = {
  default: "generic",
  defined: new Map([
    ["front-desk", { dispatch: "one-active" }],
    ["reviewer", { dispatch: "all", response: "collect" }],
  ]),
};

type Message = Extract<SessionEvent, { type: "message" }>;

describe("switchboard: the group watch (fan-out step 5)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let messenger: FakeMessenger;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];
  /** The groups the bot can't read (privacy mode on, not an admin); undefined: not asked. */
  let unreadable: number[] | undefined;

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  async function refusal(promise: Promise<Reply>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof SwitchboardError) {
        return error.message;
      }
      throw error;
    }
    return "accepted";
  }

  async function attach(id: string, roles?: string[], model?: string) {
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
      ...(model !== undefined && { model }),
    });
    return { id, events };
  }

  const messages = (session: { events: SessionEvent[] }): Message[] =>
    session.events.filter((event): event is Message => event.type === "message");

  function inGroup(text: string, chatId = WATCHED, from = OWNER_CHAT): IncomingMessage {
    return {
      text,
      chat: { id: chatId, type: "supergroup", threadId: 3 },
      from: { id: from, name: from === OWNER_CHAT ? "Owner" : "Someone" },
      messageId: 42,
    };
  }

  async function start(): Promise<void> {
    const ownMessages: OwnMessages = {
      edit: async (): Promise<OwnMessageOutcome> => ({ summary: "edited" }),
      delete: async () => ({ summary: "deleted" }),
    };
    server = new SwitchboardServer({
      messenger,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT || chatId < 0,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      roles: ROLES,
      ownMessages,
      sessions: store.sessions,
      allWatch: { config: [CONFIGURED], keeper: store.allWatches },
      groupTitle: (chatId) => (chatId === WATCHED ? "Team" : undefined),
      ...(unreadable !== undefined && {
        readsGroups: async (chatIds: readonly number[]) =>
          new Map(chatIds.map((chatId) => [chatId, !(unreadable ?? []).includes(chatId)])),
      }),
    });
    await server.listen(socketPath);
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-group-watch-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    messenger = new FakeMessenger();
    unreadable = undefined;
    await start();
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("is off unless set: the owner's @all in a group is ordinary text", async () => {
    const a = await attach("alpha");
    await server.deliverMessage(inGroup("@all hi", OTHER_GROUP));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    expect(messages(a)[0]?.fanOut).toBeUndefined();
    expect(messages(a)[0]?.text).toBe("@all hi");
    expect(messenger.sent.filter((sent) => sent.text.startsWith("Sent to"))).toEqual([]);
  });

  it("lists, adds and removes groups; the config's are on until removed", async () => {
    await attach("alpha");
    const listed = await ctl({ type: "all-watch", sessionId: "alpha", action: "list" });
    expect(listed.allWatch).toEqual({
      watched: [{ chatId: CONFIGURED, source: "config" }],
      off: [],
    });
    const added = await ctl({
      type: "all-watch",
      sessionId: "alpha",
      action: "add",
      chatId: WATCHED,
    });
    expect(added.allWatch?.watched).toEqual([
      { chatId: CONFIGURED, source: "config" },
      { chatId: WATCHED, source: "tool", title: "Team" },
    ]);
    const removed = await ctl({
      type: "all-watch",
      sessionId: "alpha",
      action: "remove",
      chatId: CONFIGURED,
    });
    expect(removed.allWatch).toEqual({
      watched: [{ chatId: WATCHED, source: "tool", title: "Team" }],
      off: [{ chatId: CONFIGURED, source: "config" }],
    });
    expect(server.watchesAll(WATCHED)).toBe(true);
    expect(server.watchesAll(CONFIGURED)).toBe(false);

    // Kept in the bot's store: a new switchboard over it has the same watch.
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await start();
    expect(server.watchesAll(WATCHED)).toBe(true);
    expect(server.watchesAll(CONFIGURED)).toBe(false);
    // Adding a configured group back drops the change: the config decides again.
    await attach("alpha");
    await ctl({ type: "all-watch", sessionId: "alpha", action: "add", chatId: CONFIGURED });
    expect(store.allWatches.list()).toEqual([{ chatId: WATCHED, watched: true }]);
  });

  it("says when the bot can't read a group: in add's result, and to the owner once per group", async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    unreadable = [WATCHED, CONFIGURED];
    await start();
    const told = () =>
      messenger.sent.filter(
        (sent) => sent.chatId === OWNER_CHAT && sent.text.includes("can't read"),
      );
    await attach("alpha");
    const added = await ctl({
      type: "all-watch",
      sessionId: "alpha",
      action: "add",
      chatId: WATCHED,
    });
    expect(added.allWatch?.watched).toEqual([
      { chatId: CONFIGURED, source: "config", unreadable: true },
      { chatId: WATCHED, source: "tool", title: "Team", unreadable: true },
    ]);
    // The configured group and the added one, each told once.
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    expect(told()[0]?.text).toContain(`Team (${WATCHED})`);
    expect(told()[0]?.text).toContain(`(${CONFIGURED})`);
    await ctl({ type: "all-watch", sessionId: "alpha", action: "list" });
    expect(told()).toHaveLength(1);
    // Turned off and on again: told again, for that group alone.
    await ctl({ type: "all-watch", sessionId: "alpha", action: "remove", chatId: WATCHED });
    await ctl({ type: "all-watch", sessionId: "alpha", action: "add", chatId: WATCHED });
    await vi.waitFor(() => expect(told()).toHaveLength(2));
    expect(told()[1]?.text).not.toContain(`(${CONFIGURED})`);
  });

  it("changes only from the attached session; anyone registered may list", async () => {
    await attach("alpha");
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    await bridge.request({ type: "register", sessionId: "beta", label: "beta" });
    expect(
      await refusal(ctl({ type: "all-watch", sessionId: "beta", action: "add", chatId: WATCHED })),
    ).toMatch(/only the attached session/);
    const listed = await ctl({ type: "all-watch", sessionId: "beta", action: "list" });
    expect(listed.allWatch?.watched).toHaveLength(1);
  });

  it("fans out the owner's @all in a watched group, with a quiet recipients line there", async () => {
    const a = await attach("alpha", undefined, "opus-x");
    const b = await attach("beta");
    await ctl({ type: "all-watch", sessionId: "alpha", action: "add", chatId: WATCHED });
    expect(await server.deliverMessage(inGroup("@all status?"))).toBe(true);
    for (const s of [a, b]) {
      await vi.waitFor(() => expect(messages(s)).toHaveLength(1));
      expect(messages(s)[0]).toMatchObject({ text: "status?", chat: { id: WATCHED } });
      expect(messages(s)[0]?.fanOut?.label).toBe("@all");
    }
    expect(messenger.sent.filter((sent) => sent.text.startsWith("Sent to"))).toEqual([
      {
        chatId: WATCHED,
        text: expect.stringMatching(/^Sent to 2: /),
        threadId: 3,
        replyTo: 42,
        silent: true,
      },
    ]);

    // The answers reply to the @all, attributed.
    const id = messages(a)[0]?.fanOut?.id ?? "";
    await ctl({ type: "send", sessionId: "alpha", text: "all good", fanOut: id });
    expect(messenger.sent.at(-1)).toMatchObject({
      chatId: WATCHED,
      threadId: 3,
      replyTo: 42,
      attribution: "alpha · opus-x reply",
    });
    // A session's other posts in the group stay as they are.
    await ctl({ type: "send", sessionId: "alpha", text: "by the way", chatId: WATCHED });
    expect(messenger.sent.at(-1)?.attribution).toBeUndefined();
  });

  it("fans out only the owner's @all: from anyone else it is ordinary text", async () => {
    const a = await attach("alpha");
    await attach("beta");
    await server.deliverMessage(inGroup("@all hi", CONFIGURED, SOMEONE));
    await server.deliverMessage({
      ...inGroup("@all hi", CONFIGURED),
      from: { id: 77, name: "peer", peer: true },
    });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(2));
    expect(messages(a).every((message) => message.fanOut === undefined)).toBe(true);
    expect(messenger.sent.filter((sent) => sent.text.startsWith("Sent to"))).toEqual([]);
  });

  it("collects a collect role's answers into one reply in the group", async () => {
    const a = await attach("alpha", ["reviewer"]);
    await attach("beta", ["reviewer"]);
    await server.deliverMessage(inGroup("@all:reviewer look at #12", CONFIGURED));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const fanOut = messages(a)[0]?.fanOut;
    expect(fanOut).toMatchObject({ label: "@all:reviewer", response: "collect" });
    const answer = await ctl({
      type: "send",
      sessionId: "alpha",
      text: "LGTM",
      fanOut: fanOut?.id ?? "",
    });
    expect(answer.sent?.collected).toBe("1 of 2 answered; waiting for beta.");
    await vi.waitFor(() =>
      expect(messenger.sent.find((sent) => sent.formatted !== undefined)).toMatchObject({
        chatId: CONFIGURED,
        threadId: 3,
        replyTo: 42,
      }),
    );
  });
});
