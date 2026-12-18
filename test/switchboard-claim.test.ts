import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import type { Formatted } from "../src/shared/format.js";
import type {
  OwnMessageOutcome,
  Request,
  SendMediaRequest,
  SessionEvent,
} from "../src/shared/protocol.js";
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
 * The one response policy (docs/design/fan-out.md, step 6): a role's holders
 * claim what reached them all, and only the holder of the claim answers.
 */

const OWNER_CHAT = 1001;
const GROUP = -500;

interface Posted {
  chatId: number;
  text: string;
  threadId: number | undefined;
  replyTo?: number | undefined;
  format?: string | undefined;
  /** Set on the switchboard's combined replies: their text and entities. */
  formatted?: Formatted | undefined;
  messageId: number;
}

class FakeMessenger implements Messenger {
  readonly sent: Posted[] = [];
  #next = 900;

  async send(
    chatId: number,
    text: string,
    threadId: number | undefined,
    _from: "session" | "switchboard",
    extras?: { replyTo?: number },
  ): Promise<number[]> {
    const messageId = ++this.#next;
    this.sent.push({ chatId, text, threadId, replyTo: extras?.replyTo, messageId });
    return [messageId];
  }

  async sendStyled(
    chatId: number,
    text: string,
    threadId: number | undefined,
    extras: AttributionOption & PreformattedOption & { replyTo?: number; format?: string },
  ) {
    const messageId = ++this.#next;
    this.sent.push({
      chatId,
      text,
      threadId,
      replyTo: extras.replyTo,
      format: extras.format,
      formatted: extras.formatted,
      messageId,
    });
    return { messageIds: [messageId] };
  }
}

const ROLES: RolesConfig = {
  default: "generic",
  defined: new Map([
    ["front-desk", { dispatch: "one-active" }],
    ["triager", { dispatch: "all", response: "one" }],
    ["oncall", { dispatch: "all", response: "one", claimExpiry: 60_000 }],
    ["coder", { dispatch: "all" }],
  ]),
};

type SessionMessage = Extract<SessionEvent, { type: "session-message" }>;
type Message = Extract<SessionEvent, { type: "message" }>;
type Claimed = Extract<SessionEvent, { type: "fan-out-claim" }>;

interface Session {
  id: string;
  bridge: SwitchboardConnection;
  events: SessionEvent[];
  identity: string;
}

describe("switchboard: the one response policy (fan-out step 6)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let messenger: FakeMessenger;
  let server: SwitchboardServer;
  let edits: (Extract<Request, { type: "edit" }> & AttributionOption & PreformattedOption)[];
  let media: (SendMediaRequest & { chatId: number; replyTo?: number } & AttributionOption)[];
  const open: SwitchboardConnection[] = [];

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

  async function attach(
    id: string,
    name: string,
    roles?: string[],
    options: { model?: string; identity?: string } = {},
  ): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: id });
    const reply = await ctl({
      type: "attach",
      sessionId: id,
      identity: { ...(options.identity !== undefined && { id: options.identity }), name },
      ...(roles !== undefined && { roles }),
      ...(options.model !== undefined && { model: options.model }),
      // This build's plugin: it receives hand-offs.
      features: ["hand-offs"],
    });
    return { id, bridge, events, identity: reply.identity?.id ?? "" };
  }

  const messages = (session: Session): Message[] =>
    session.events.filter((event): event is Message => event.type === "message");
  const peerMessages = (session: Session): SessionMessage[] =>
    session.events.filter((event): event is SessionMessage => event.type === "session-message");

  function owner(text: string, chatId = OWNER_CHAT): IncomingMessage {
    return {
      text,
      chat: { id: chatId, type: chatId === OWNER_CHAT ? "private" : "supergroup", threadId: 1 },
      from: { id: OWNER_CHAT, name: "Owner", access: "owner" },
      messageId: 42,
    };
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-claim-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    messenger = new FakeMessenger();
    edits = [];
    media = [];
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
      canSendTo: (chatId) => chatId === OWNER_CHAT || chatId === GROUP,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessions: store.sessions,
      roles: ROLES,
      ownMessages,
      handOffsDir: path.join(dir, "hand-offs"),
      media: {
        download: async () => {
          throw new Error("no downloads here");
        },
        send: async (request) => {
          media.push(request);
          return { messageIds: [800 + media.length] };
        },
      },
    });
    await server.listen(socketPath);
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const claims = (session: Session): Claimed[] =>
    session.events.filter((event): event is Claimed => event.type === "fan-out-claim");

  it("lets the first holder to claim @all:<role> answer; the others are told and refused", async () => {
    const a = await attach("a", "alpha", ["triager"]);
    const b = await attach("b", "beta", ["triager"]);
    await server.deliverMessage(owner("@all:triager who takes #12?"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    const fanOut = messages(a)[0]?.fanOut;
    expect(fanOut).toMatchObject({ label: "@all:triager", response: "one" });
    expect(fanOut?.claimExpiry).toBeUndefined();
    const id = fanOut?.id ?? "";

    // No answer before a claim.
    expect(await refusal(ctl({ type: "send", sessionId: "a", text: "mine", fanOut: id }))).toMatch(
      /claim it first/,
    );

    const first = await ctl({ type: "claim", sessionId: "a", target: id });
    expect(first.claim).toEqual({
      target: id,
      role: "triager",
      status: "claimed",
      answered: false,
    });
    await vi.waitFor(() => expect(claims(b)).toHaveLength(1));
    expect(claims(b)[0]).toEqual({
      type: "fan-out-claim",
      target: id,
      role: "triager",
      state: "claimed",
      by: "alpha",
    });
    expect(claims(a)).toEqual([]);

    const second = await ctl({ type: "claim", sessionId: "b", target: id });
    expect(second.claim).toMatchObject({ status: "taken", by: "alpha" });
    expect(await refusal(ctl({ type: "send", sessionId: "b", text: "me", fanOut: id }))).toMatch(
      /claimed by alpha/,
    );

    const before = messenger.sent.length;
    await ctl({ type: "send", sessionId: "a", text: "on it", fanOut: id });
    expect(messenger.sent.length).toBe(before + 1);
    expect(messenger.sent.at(-1)).toMatchObject({ text: "on it", replyTo: 42 });
    expect((await ctl({ type: "claim", sessionId: "b", target: id })).claim).toMatchObject({
      status: "taken",
      answered: true,
    });
  });

  it("refuses a claim on what is not answered by one holder, or not sent to the session", async () => {
    const a = await attach("a", "alpha", ["coder"]);
    await attach("b", "beta", ["coder"]);
    const t = await attach("t", "tee", ["triager"]);
    await server.deliverMessage(owner("@all:coder report"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    expect(await refusal(ctl({ type: "claim", sessionId: "a", target: id }))).toMatch(
      /not answered by one holder/,
    );
    expect(
      await refusal(ctl({ type: "claim", sessionId: "a", target: "fo-0123456789ab" })),
    ).toMatch(/no claim on fo-0123456789ab/);
    await server.deliverMessage(owner("@all:triager who?"));
    await vi.waitFor(() => expect(messages(t)).toHaveLength(1));
    const other = messages(t)[0]?.fanOut?.id ?? "";
    expect(await refusal(ctl({ type: "claim", sessionId: "a", target: other }))).toMatch(
      /was not sent to this session/,
    );
  });

  it("releases an unanswered claim at the role's claim-expiry, for another holder", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const a = await attach("a", "alpha", ["oncall"]);
    const b = await attach("b", "beta", ["oncall"]);
    await server.deliverMessage(owner("@all:oncall the site is down"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const fanOut = messages(a)[0]?.fanOut;
    expect(fanOut).toMatchObject({ response: "one", claimExpiry: 60_000 });
    const id = fanOut?.id ?? "";
    const claimed = await ctl({ type: "claim", sessionId: "a", target: id });
    expect(claimed.claim?.expiresAt).toBeGreaterThan(Date.now());
    await vi.advanceTimersByTimeAsync(60_001);
    await vi.waitFor(() => expect(claims(a)).toHaveLength(1));
    expect(claims(a)[0]).toMatchObject({ state: "expired", by: "alpha", mine: true });
    await vi.waitFor(() => expect(claims(b)).toHaveLength(2));
    expect(claims(b)[1]).toMatchObject({ state: "expired", by: "alpha" });
    expect(claims(b)[1]?.mine).toBeUndefined();
    expect((await ctl({ type: "claim", sessionId: "b", target: id })).claim?.status).toBe(
      "claimed",
    );
    expect(await refusal(ctl({ type: "send", sessionId: "a", text: "late", fanOut: id }))).toMatch(
      /claimed by beta/,
    );
  });

  it("keeps an answered claim past its expiry", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const a = await attach("a", "alpha", ["oncall"]);
    const b = await attach("b", "beta", ["oncall"]);
    await server.deliverMessage(owner("@all:oncall the site is down"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    await ctl({ type: "claim", sessionId: "a", target: id });
    await ctl({ type: "send", sessionId: "a", text: "looking", fanOut: id });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(claims(b).map((claim) => claim.state)).toEqual(["claimed"]);
    expect((await ctl({ type: "claim", sessionId: "b", target: id })).claim).toMatchObject({
      status: "taken",
      by: "alpha",
      answered: true,
    });
  });

  it("makes a one role's all dispatch a fan-out its holders claim", async () => {
    const a = await attach("a", "alpha", ["triager"]);
    const b = await attach("b", "beta", ["triager"]);
    await server.deliverMessage(owner("please look", GROUP), { role: "triager" });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    const fanOut = messages(a)[0]?.fanOut;
    expect(fanOut).toMatchObject({ label: "role:triager", response: "one" });
    expect(messages(b)[0]?.fanOut?.id).toBe(fanOut?.id);
    const id = fanOut?.id ?? "";
    await ctl({ type: "claim", sessionId: "b", target: id });
    await vi.waitFor(() => expect(claims(a)).toHaveLength(1));
    await ctl({ type: "send", sessionId: "b", text: "mine", fanOut: id });
    expect(messenger.sent.at(-1)).toMatchObject({ chatId: GROUP, text: "mine", replyTo: 42 });
  });

  it("lets only the claimer answer a multicast to a one role", async () => {
    const lead = await attach("l", "lead");
    const a = await attach("a", "alpha", ["triager"]);
    const b = await attach("b", "beta", ["triager"]);
    const sent = await ctl({
      type: "session-send",
      sessionId: "l",
      to: { roles: ["triager"] },
      text: "who takes the flaky test?",
    });
    const multicast = sent.sessionSend?.multicast;
    expect(multicast?.line).toContain("answers with one holder");
    const id = multicast?.id ?? "";
    await vi.waitFor(() => expect(peerMessages(a)).toHaveLength(1));
    expect(peerMessages(a)[0]?.multicast?.response).toBe("one");
    expect(
      await refusal(ctl({ type: "session-send", sessionId: "a", replyTo: id, text: "me" })),
    ).toMatch(/claim it first/);
    expect((await ctl({ type: "claim", sessionId: "a", target: id })).claim?.status).toBe(
      "claimed",
    );
    await vi.waitFor(() => expect(claims(b)).toHaveLength(1));
    expect(
      await refusal(ctl({ type: "session-send", sessionId: "b", replyTo: id, text: "me" })),
    ).toMatch(/claimed by alpha/);
    const answer = await ctl({ type: "session-send", sessionId: "a", replyTo: id, text: "mine" });
    expect(answer.sessionSend?.status).toBe("delivered");
    await vi.waitFor(() => expect(peerMessages(lead)).toHaveLength(1));
    expect(peerMessages(lead)[0]).toMatchObject({ text: "mine", replyTo: id });
  });
});
