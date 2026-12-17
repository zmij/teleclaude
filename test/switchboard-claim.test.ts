import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import type { OwnMessageOutcome, Request, SessionEvent } from "../src/shared/protocol.js";
import type { RolesConfig } from "../src/shared/roles.js";
import {
  type IncomingMessage,
  type Messenger,
  type OwnMessages,
  SwitchboardServer,
} from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * The one response policy (docs/design/fan-out.md, step 6): what reaches
 * every holder of a role (`@all:<role>`, its `all` dispatch, a multicast to
 * it) is answered by one of them, the first to claim it.
 */

const OWNER_CHAT = 1001;
const GROUP = -500;

interface Posted {
  chatId: number;
  text: string;
  threadId: number | undefined;
  replyTo?: number | undefined;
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
}

const ROLES: RolesConfig = {
  default: "generic",
  defined: new Map([
    ["front-desk", { dispatch: "one-active" }],
    ["reviewer", { dispatch: "all", response: "one", claim: 60_000 }],
    ["coder", { dispatch: "all", response: "one" }],
  ]),
};

type Message = Extract<SessionEvent, { type: "message" }>;
type SessionMessage = Extract<SessionEvent, { type: "session-message" }>;
type ClaimNotice = Extract<SessionEvent, { type: "claim" }>;

interface Session {
  id: string;
  bridge: SwitchboardConnection;
  events: SessionEvent[];
}

describe("switchboard: the one response policy and claims (fan-out step 6)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let messenger: FakeMessenger;
  let server: SwitchboardServer;
  let edits: Extract<Request, { type: "edit" }>[];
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

  async function attach(id: string, name: string, roles?: string[]): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: id });
    await ctl({
      type: "attach",
      sessionId: id,
      identity: { name },
      ...(roles !== undefined && { roles }),
    });
    return { id, bridge, events };
  }

  const messages = (session: Session): Message[] =>
    session.events.filter((event): event is Message => event.type === "message");
  const peerMessages = (session: Session): SessionMessage[] =>
    session.events.filter((event): event is SessionMessage => event.type === "session-message");
  const notices = (session: Session): ClaimNotice[] =>
    session.events.filter((event): event is ClaimNotice => event.type === "claim");

  function owner(text: string, chatId = OWNER_CHAT): IncomingMessage {
    return {
      text,
      chat: { id: chatId, type: chatId === OWNER_CHAT ? "private" : "supergroup", threadId: 1 },
      from: { id: OWNER_CHAT, name: "Owner", access: "owner" },
      messageId: 42,
    };
  }

  /** The recipients line the owner got, as it reads now (with its edits). */
  function line(): string | undefined {
    const post = messenger.sent.find((sent) => sent.text.startsWith("Sent to"));
    if (post === undefined) {
      return undefined;
    }
    return edits.filter((edit) => edit.messageId === post.messageId).at(-1)?.text ?? post.text;
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-claim-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    messenger = new FakeMessenger();
    edits = [];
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

  it("gives @all:<role> to the first holder to claim it; the others are told and refused", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    const b = await attach("b", "beta", ["reviewer"]);
    const c = await attach("c", "qa", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer review #12"));
    await vi.waitFor(() => expect(messages(c)).toHaveLength(1));
    const fanOut = messages(a)[0]?.fanOut;
    expect(fanOut).toMatchObject({ label: "@all:reviewer", response: "one", claimFor: 60_000 });
    const id = fanOut?.id ?? "";
    await vi.waitFor(() =>
      expect(line()).toBe(
        "Sent to 3: alpha, beta, qa. One of them answers: the first to claim it.",
      ),
    );

    const claimed = await ctl({ type: "claim", sessionId: "b", target: id, action: "claim" });
    expect(claimed.claim).toMatchObject({ id, status: "claimed" });
    expect(claimed.claim?.until).toBeGreaterThan(Date.now());
    // The others are told who took it; the holder is not.
    await vi.waitFor(() => expect(notices(a)).toHaveLength(1));
    expect(notices(a)[0]).toEqual({
      type: "claim",
      id,
      state: "claimed",
      by: "beta",
      role: "reviewer",
    });
    await vi.waitFor(() => expect(notices(c)).toHaveLength(1));
    expect(notices(b)).toEqual([]);
    await vi.waitFor(() => expect(line()).toContain("Claimed by beta."));

    // A second claim is told it is taken; an answer from another holder is refused.
    const second = await ctl({ type: "claim", sessionId: "a", target: id, action: "claim" });
    expect(second.claim).toEqual({ id, status: "taken", by: "beta", answered: false });
    expect(
      await refusal(ctl({ type: "send", sessionId: "a", text: "me too", fanOut: id })),
    ).toMatch(/beta claimed fo-[0-9a-f]{12}: one holder of the reviewer role answers it/);
    const before = messenger.sent.length;
    await ctl({ type: "send", sessionId: "b", text: "two issues", fanOut: id });
    expect(messenger.sent.slice(before)).toMatchObject([
      { chatId: OWNER_CHAT, text: "two issues", replyTo: 42 },
    ]);
    await vi.waitFor(() =>
      expect(line()).toBe(
        "Sent to 3: alpha, beta, qa. One of them answers: the first to claim it. Answered by beta.",
      ),
    );
    // The holder answers again as it likes; the others still can't.
    await ctl({ type: "send", sessionId: "b", text: "and a nit", fanOut: id });
    expect(await refusal(ctl({ type: "send", sessionId: "c", text: "x", fanOut: id }))).toMatch(
      /beta answered/,
    );
    const late = await ctl({ type: "claim", sessionId: "c", target: id, action: "claim" });
    expect(late.claim).toEqual({ id, status: "taken", by: "beta", answered: true });
  });

  it("lets an answer while nobody holds the claim claim it", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    const b = await attach("b", "beta", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer quick one"));
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    await ctl({ type: "send", sessionId: "a", text: "done", fanOut: id });
    await vi.waitFor(() => expect(notices(b)).toHaveLength(1));
    expect(notices(b)[0]).toMatchObject({ state: "claimed", by: "alpha" });
    await vi.waitFor(() => expect(line()).toContain("Answered by alpha."));
    expect(await refusal(ctl({ type: "send", sessionId: "b", text: "also", fanOut: id }))).toMatch(
      /alpha answered/,
    );
  });

  it("lapses an unanswered claim at its time; the holder and the others are told", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const a = await attach("a", "alpha", ["reviewer"]);
    const b = await attach("b", "beta", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer slow one"));
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    await ctl({ type: "claim", sessionId: "a", target: id, action: "claim" });
    await vi.waitFor(() => expect(notices(b)).toHaveLength(1));

    vi.advanceTimersByTime(59_000);
    expect(notices(a)).toEqual([]);
    vi.advanceTimersByTime(1000);
    await vi.waitFor(() => expect(notices(a)).toHaveLength(1));
    expect(notices(a)[0]).toEqual({
      type: "claim",
      id,
      state: "open",
      by: "alpha",
      reason: "expired",
      role: "reviewer",
      yours: true,
    });
    await vi.waitFor(() => expect(notices(b)).toHaveLength(2));
    expect(notices(b)[1]).toMatchObject({ state: "open", by: "alpha", reason: "expired" });
    expect(notices(b)[1]?.yours).toBeUndefined();
    await vi.waitFor(() => expect(line()).not.toContain("Claimed"));

    // Open again: another holder takes it.
    const taken = await ctl({ type: "claim", sessionId: "b", target: id, action: "claim" });
    expect(taken.claim?.status).toBe("claimed");
    await vi.waitFor(() => expect(line()).toContain("Claimed by beta."));
  });

  it("gives a claim back on release, and lapses it when its holder detaches", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    const b = await attach("b", "beta", ["reviewer"]);
    const c = await attach("c", "qa", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer look"));
    await vi.waitFor(() => expect(messages(c)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    expect(
      await refusal(ctl({ type: "claim", sessionId: "a", target: id, action: "release" })),
    ).toBe(`nobody holds the claim on ${id}`);
    await ctl({ type: "claim", sessionId: "a", target: id, action: "claim" });
    expect(
      await refusal(ctl({ type: "claim", sessionId: "b", target: id, action: "release" })),
    ).toBe(`alpha holds the claim on ${id}, not this session`);
    const released = await ctl({ type: "claim", sessionId: "a", target: id, action: "release" });
    expect(released.claim).toEqual({ id, status: "released" });
    await vi.waitFor(() => expect(notices(b)).toHaveLength(2));
    expect(notices(b)[1]).toMatchObject({ state: "open", reason: "released", by: "alpha" });

    await ctl({ type: "claim", sessionId: "b", target: id, action: "claim" });
    await vi.waitFor(() => expect(notices(c)).toHaveLength(3));
    b.bridge.close();
    await vi.waitFor(() => expect(notices(c)).toHaveLength(4));
    expect(notices(c)[3]).toMatchObject({ state: "open", reason: "detached", by: "beta" });
    expect(
      (await ctl({ type: "claim", sessionId: "c", target: id, action: "claim" })).claim,
    ).toMatchObject({ status: "claimed" });
  });

  it("refuses claims that name no such message, or come from a session it did not reach", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    await attach("b", "beta", ["reviewer"]);
    await attach("x", "outsider", ["coder"]);
    expect(
      await refusal(
        ctl({ type: "claim", sessionId: "a", target: "fo-0123456789ab", action: "claim" }),
      ),
    ).toMatch(/is not a message one holder answers/);
    await server.deliverMessage(owner("@all:reviewer look"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    expect(await refusal(ctl({ type: "claim", sessionId: "x", target: id, action: "claim" }))).toBe(
      `${id} was not sent to this session`,
    );
  });

  it("answers as each for bare @all and several roles", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    await attach("b", "beta", ["coder"]);
    await server.deliverMessage(owner("@all:reviewer,coder status"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    expect(messages(a)[0]?.fanOut?.response).toBeUndefined();
    const id = messages(a)[0]?.fanOut?.id ?? "";
    expect(
      await refusal(ctl({ type: "claim", sessionId: "a", target: id, action: "claim" })),
    ).toMatch(/is not a message one holder answers/);
  });

  it("makes a one role's all dispatch a claimable fan-out where it came from", async () => {
    const a = await attach("a", "alpha", ["coder"]);
    const b = await attach("b", "beta", ["coder"]);
    await server.deliverMessage(owner("fix the build", GROUP), { role: "coder" });
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    const fanOut = messages(a)[0]?.fanOut;
    expect(fanOut).toMatchObject({
      label: "role:coder",
      recipients: ["alpha", "beta"],
      response: "one",
      claimFor: 5 * 60_000,
    });
    const id = fanOut?.id ?? "";
    await ctl({ type: "claim", sessionId: "b", target: id, action: "claim" });
    await vi.waitFor(() => expect(notices(a)).toHaveLength(1));
    expect(await refusal(ctl({ type: "send", sessionId: "a", text: "on it", fanOut: id }))).toMatch(
      /beta claimed/,
    );
    const before = messenger.sent.length;
    await ctl({ type: "send", sessionId: "b", text: "fixed", fanOut: id });
    expect(messenger.sent.slice(before)).toMatchObject([
      { chatId: GROUP, text: "beta reply\nfixed", replyTo: 42 },
    ]);
  });

  it("gives a lone holder of a one role its work as usual", async () => {
    const a = await attach("a", "alpha", ["coder"]);
    await server.deliverMessage(owner("fix the build", GROUP), { role: "coder" });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    expect(messages(a)[0]?.fanOut).toBeUndefined();
  });

  it("lets one holder answer a multicast to a one role; the others are refused", async () => {
    const lead = await attach("l", "lead");
    const a = await attach("a", "alpha", ["reviewer"]);
    const b = await attach("b", "beta", ["reviewer"]);
    const sent = await ctl({
      type: "session-send",
      sessionId: "l",
      to: { roles: ["reviewer"] },
      text: "review my branch",
    });
    const multicast = sent.sessionSend?.multicast;
    expect(multicast?.line).toContain(
      "The reviewer role answers one: the first of its holders to claim it answers you.",
    );
    const id = multicast?.id ?? "";
    await vi.waitFor(() => expect(peerMessages(b)).toHaveLength(1));
    expect(peerMessages(a)[0]?.multicast).toMatchObject({ response: "one", claimFor: 60_000 });

    await ctl({ type: "claim", sessionId: "a", target: id, action: "claim" });
    await vi.waitFor(() => expect(notices(b)).toHaveLength(1));
    expect(notices(lead)).toEqual([]);
    expect(
      await refusal(ctl({ type: "session-send", sessionId: "b", replyTo: id, text: "me" })),
    ).toMatch(/alpha claimed mc-[0-9a-f]{12}/);
    const answer = await ctl({ type: "session-send", sessionId: "a", replyTo: id, text: "LGTM" });
    expect(answer.sessionSend?.status).toBe("delivered");
    await vi.waitFor(() => expect(peerMessages(lead)).toHaveLength(1));
    expect(peerMessages(lead)[0]).toMatchObject({ text: "LGTM", replyTo: id });
  });
});
