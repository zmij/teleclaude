import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SidecarConnection, SidecarError } from "../src/shared/client.js";
import type { OwnMessageOutcome, Request, SessionEvent } from "../src/shared/protocol.js";
import type { RolesConfig } from "../src/shared/roles.js";
import {
  type AttributionOption,
  type IncomingMessage,
  type Messenger,
  type OwnMessages,
  SidecarServer,
} from "../src/sidecar/server.js";
import { MessageStore } from "../src/sidecar/store.js";

/**
 * The collect response policy (docs/design/fan-out.md, step 4): the answers
 * of a role's holders to its `all` dispatch, to `@all:<role>` and to a
 * multicast to it, gathered into one reply.
 */

const OWNER_CHAT = 1001;
const GROUP = -500;

interface Posted {
  chatId: number;
  text: string;
  threadId: number | undefined;
  replyTo?: number | undefined;
  format?: string | undefined;
  messageId: number;
}

class FakeMessenger implements Messenger {
  readonly sent: Posted[] = [];
  #next = 900;

  async send(
    chatId: number,
    text: string,
    threadId: number | undefined,
    _from: "session" | "sidecar",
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
    extras: AttributionOption & { replyTo?: number; format?: string },
  ) {
    const messageId = ++this.#next;
    this.sent.push({
      chatId,
      text,
      threadId,
      replyTo: extras.replyTo,
      format: extras.format,
      messageId,
    });
    return { messageIds: [messageId] };
  }
}

const ROLES: RolesConfig = {
  default: "generic",
  defined: new Map([
    ["front-desk", { dispatch: "one-active" }],
    ["reviewer", { dispatch: "all", response: "collect" }],
    ["coder", { dispatch: "all" }],
  ]),
};

type SessionMessage = Extract<SessionEvent, { type: "session-message" }>;
type Message = Extract<SessionEvent, { type: "message" }>;

interface Session {
  id: string;
  bridge: SidecarConnection;
  events: SessionEvent[];
  identity: string;
}

describe("sidecar: the collect response policy (fan-out step 4)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let messenger: FakeMessenger;
  let server: SidecarServer;
  let edits: (Extract<Request, { type: "edit" }> & AttributionOption)[];
  const open: SidecarConnection[] = [];

  async function ctl(body: Parameters<SidecarConnection["request"]>[0]): Promise<Reply> {
    const connection = await SidecarConnection.connect(socketPath);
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
      if (error instanceof SidecarError) {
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
    const bridge = await SidecarConnection.connect(socketPath);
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

  async function outOfUsage(sessionId: string): Promise<void> {
    const resetsAt = Date.now() + 2 * 60 * 60 * 1000;
    await ctl({
      type: "limits",
      sessionId,
      windows: [{ kind: "five_hour", percentUsed: 100, resetsAt }],
      limited: true,
      resetsAt,
    });
  }

  /** The combined reply's text now: the first post, with its edits. */
  function reply(index = 0): string | undefined {
    const posts = messenger.sent.filter((post) => post.format === "html");
    const post = posts[index];
    if (post === undefined) {
      return undefined;
    }
    const edited = edits.filter((edit) => edit.messageId === post.messageId).at(-1);
    return edited?.text ?? post.text;
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-collect-"));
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
    server = new SidecarServer({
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

  it("collects the answers to @all:<role> into one reply, edited in place as they come", async () => {
    const a = await attach("a", "alpha", ["reviewer"], { model: "opus-x" });
    const b = await attach("b", "beta", ["reviewer"]);
    await attach("c", "qa", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer review #12"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const fanOut = messages(a)[0]?.fanOut;
    expect(fanOut).toMatchObject({ label: "@all:reviewer", response: "collect" });
    expect(messages(a)[0]?.role).toBe("reviewer");
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    const id = fanOut?.id ?? "";
    const recipientsLines = messenger.sent.length;

    // The first answer: kept, and posted as the combined reply to the @all.
    const first = await ctl({ type: "send", sessionId: "a", text: "LGTM <ship it>", fanOut: id });
    expect(first.sent).toMatchObject({
      messageIds: [],
      collected: "1 of 3 answered; waiting for beta, qa.",
    });
    await vi.waitFor(() => expect(reply()).toBeDefined());
    const post = messenger.sent[recipientsLines];
    expect(post).toMatchObject({ chatId: OWNER_CHAT, threadId: 1, replyTo: 42, format: "html" });
    expect(reply()).toBe(
      "<i>alpha · opus-x</i>\nLGTM &lt;ship it&gt;\n\n1 of 3 answered; waiting for beta, qa.",
    );

    // A pass (empty answer): counted, nothing posted on its own.
    const pass = await ctl({ type: "send", sessionId: "b", text: "", fanOut: id });
    expect(pass.sent?.collected).toBe("2 of 3 answered; beta passed; waiting for qa.");
    await vi.waitFor(() =>
      expect(reply()).toBe(
        "<i>alpha · opus-x</i>\nLGTM &lt;ship it&gt;\n\n2 of 3 answered; beta passed; waiting for qa.",
      ),
    );

    await ctl({ type: "send", sessionId: "c", text: "one nit", fanOut: id });
    await vi.waitFor(() =>
      expect(reply()).toBe(
        "<i>alpha · opus-x</i>\nLGTM &lt;ship it&gt;\n\n<i>qa</i>\none nit\n\nAll 3 answered; beta passed.",
      ),
    );
    // One post, edited: no answer went out on its own.
    expect(messenger.sent.length).toBe(recipientsLines + 1);
    expect(
      edits.every((edit) => edit.messageId === post?.messageId && edit.format === "html"),
    ).toBe(true);
  });

  it("answers as each for a role without collect, bare @all and several roles", async () => {
    const a = await attach("a", "alpha", ["reviewer", "coder"]);
    await attach("b", "beta", ["coder"]);
    await server.deliverMessage(owner("@all:coder report"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    expect(messages(a)[0]?.fanOut?.response).toBeUndefined();
    await server.deliverMessage(owner("@all report"));
    await server.deliverMessage(owner("@all:reviewer,coder report"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(3));
    expect(messages(a).map((message) => message.fanOut?.response)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    const id = messages(a)[0]?.fanOut?.id ?? "";
    const before = messenger.sent.length;
    await ctl({ type: "send", sessionId: "a", text: "done", fanOut: id });
    expect(messenger.sent.length).toBe(before + 1);
    expect(messenger.sent.at(-1)).toMatchObject({ text: "done", replyTo: 42 });
    // An empty answer passes only under collect.
    expect(await refusal(ctl({ type: "send", sessionId: "a", text: "", fanOut: id }))).toContain(
      "an empty answer is a pass",
    );
  });

  it("collects the answers to a collect role's all dispatch where the message came from", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    const b = await attach("b", "beta", ["reviewer"]);
    await server.deliverMessage(owner("please review", GROUP), { role: "reviewer" });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    const fanOut = messages(a)[0]?.fanOut;
    expect(fanOut).toMatchObject({
      label: "role:reviewer",
      recipients: ["alpha", "beta"],
      response: "collect",
    });
    expect(messages(b)[0]?.fanOut?.id).toBe(fanOut?.id);
    const id = fanOut?.id ?? "";
    await ctl({ type: "send", sessionId: "b", text: "fine by me", fanOut: id });
    await ctl({ type: "send", sessionId: "a", text: "two issues", fanOut: id });
    await vi.waitFor(() =>
      expect(reply()).toBe(
        "<i>beta</i>\nfine by me\n\n<i>alpha</i>\ntwo issues\n\nAll 2 answered.",
      ),
    );
    expect(messenger.sent.find((post) => post.format === "html")).toMatchObject({
      chatId: GROUP,
      replyTo: 42,
    });
  });

  it("gives a lone holder of a collect role its work as usual", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    await server.deliverMessage(owner("please review", GROUP), { role: "reviewer" });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    expect(messages(a)[0]?.fanOut).toBeUndefined();
  });

  it("counts a holder that detaches or runs out of usage as skipped", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    const b = await attach("b", "beta", ["reviewer"]);
    await attach("c", "qa", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer check"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    await ctl({ type: "send", sessionId: "a", text: "ok", fanOut: id });
    await vi.waitFor(() => expect(reply()).toContain("waiting for beta, qa"));
    b.bridge.close();
    await vi.waitFor(() => expect(reply()).toContain("waiting for qa; beta skipped (detached)."));
    await outOfUsage("c");
    await vi.waitFor(() =>
      expect(reply()).toBe(
        "<i>alpha</i>\nok\n\n1 of 3 answered; beta skipped (detached); qa skipped (out of usage).",
      ),
    );
  });

  it("posts a line when every holder passed or was skipped, with no answer", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    await attach("b", "beta", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer anything?"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    await ctl({ type: "send", sessionId: "a", text: "", fanOut: id });
    // Waiting on beta, nothing answered: nothing posted yet.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reply()).toBeUndefined();
    await ctl({ type: "send", sessionId: "b", text: "  ", fanOut: id });
    await vi.waitFor(() => expect(reply()).toBe("All 2 answered; alpha, beta passed."));
  });

  it("continues the reply in a second message past Telegram's length", async () => {
    const a = await attach("a", "alpha", ["reviewer"]);
    await attach("b", "beta", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer long reviews please"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const id = messages(a)[0]?.fanOut?.id ?? "";
    await ctl({ type: "send", sessionId: "a", text: "a".repeat(3000), fanOut: id });
    await ctl({ type: "send", sessionId: "b", text: "b".repeat(3000), fanOut: id });
    await vi.waitFor(() => expect(reply(1)).toBeDefined());
    expect(reply(0)).toContain("a".repeat(3000));
    expect(reply(1)).toContain("b".repeat(3000));
    expect(reply(1)?.endsWith("All 2 answered.")).toBe(true);
    // The second message replies to the @all too.
    expect(messenger.sent.filter((post) => post.format === "html")[1]?.replyTo).toBe(42);
  });

  it("forgets a collection after a week: an answer then posts on its own", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = await attach("a", "alpha", ["reviewer"]);
    await attach("b", "beta", ["reviewer"]);
    await server.deliverMessage(owner("@all:reviewer first"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    const old = messages(a)[0]?.fanOut?.id ?? "";
    vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000);
    // A new collection starts and drops the week-old one.
    await server.deliverMessage(owner("@all:reviewer second"));
    await vi.waitFor(() => expect(messages(a)).toHaveLength(2));
    const before = messenger.sent.length;
    const sent = await ctl({ type: "send", sessionId: "a", text: "late answer", fanOut: old });
    expect(sent.sent?.collected).toBeUndefined();
    expect(messenger.sent.length).toBe(before + 1);
    expect(messenger.sent.at(-1)).toMatchObject({ text: "late answer", replyTo: 42 });
  });

  it("sends the sender of a multicast to a collect role one combined answer", async () => {
    const lead = await attach("l", "lead");
    await attach("a", "alpha", ["reviewer"], { model: "opus-x" });
    await attach("b", "beta", ["reviewer"]);
    const c = await attach("c", "qa", ["reviewer"]);
    await outOfUsage("c");
    const sent = await ctl({
      type: "session-send",
      sessionId: "l",
      to: { roles: ["reviewer"] },
      text: "review my branch",
    });
    const multicast = sent.sessionSend?.multicast;
    expect(multicast?.line).toContain("collects its answers");
    const id = multicast?.id ?? "";

    const answer = await ctl({ type: "session-send", sessionId: "a", replyTo: id, text: "ok" });
    expect(answer.sessionSend).toMatchObject({
      status: "collected",
      replyTo: id,
      collected: "1 of 3 answered; waiting for beta; qa skipped (out of usage).",
    });
    expect(peerMessages(lead)).toEqual([]);
    // Files can't be collected.
    const notes = path.join(dir, "notes.md");
    await writeFile(notes, "x");
    expect(
      await refusal(
        ctl({
          type: "session-send",
          sessionId: "b",
          replyTo: id,
          text: "see file",
          files: [{ path: notes }],
        }),
      ),
    ).toContain("collects the answers");
    const pass = await ctl({ type: "session-send", sessionId: "b", replyTo: id, text: "" });
    expect(pass.sessionSend?.status).toBe("collected");
    await vi.waitFor(() => expect(peerMessages(lead)).toHaveLength(1));
    expect(peerMessages(lead)[0]).toMatchObject({
      from: { name: "role:reviewer" },
      replyTo: id,
      text: "alpha · opus-x\nok\n\n2 of 3 answered; beta passed; qa skipped (out of usage).",
      collected: {
        role: "reviewer",
        line: "2 of 3 answered; beta passed; qa skipped (out of usage).",
      },
    });

    // After it was sent, an answer goes to the sender on its own.
    // qa had the message held; it gets it once it has usage again.
    await ctl({
      type: "limits",
      sessionId: "c",
      windows: [{ kind: "five_hour", percentUsed: 10, resetsAt: Date.now() + 60_000 }],
      limited: false,
    });
    await vi.waitFor(() => expect(peerMessages(c)).toHaveLength(1));
    expect(peerMessages(c)[0]?.multicast?.response).toBe("collect");
    const late = await ctl({ type: "session-send", sessionId: "c", replyTo: id, text: "late" });
    expect(late.sessionSend?.status).toBe("delivered");
    await vi.waitFor(() => expect(peerMessages(lead)).toHaveLength(2));
    expect(peerMessages(lead)[1]).toMatchObject({ text: "late", replyTo: id });
  });

  it("sends the combined answer once the last waited-on holder detaches", async () => {
    const lead = await attach("l", "lead");
    await attach("a", "alpha", ["reviewer"]);
    const b = await attach("b", "beta", ["reviewer"]);
    const sent = await ctl({
      type: "session-send",
      sessionId: "l",
      to: { roles: ["reviewer"] },
      text: "thoughts?",
    });
    const id = sent.sessionSend?.multicast?.id ?? "";
    await ctl({ type: "session-send", sessionId: "a", replyTo: id, text: "yes" });
    b.bridge.close();
    await vi.waitFor(() => expect(peerMessages(lead)).toHaveLength(1));
    expect(peerMessages(lead)[0]?.text).toBe(
      "alpha\nyes\n\n1 of 2 answered; beta skipped (detached).",
    );
  });

  it("multicasts to a list or several roles as each", async () => {
    const lead = await attach("l", "lead");
    await attach("a", "alpha", ["reviewer"]);
    await attach("b", "beta", ["reviewer"]);
    const sent = await ctl({
      type: "session-send",
      sessionId: "l",
      to: { sessions: ["alpha", "beta"] },
      text: "hi",
    });
    const id = sent.sessionSend?.multicast?.id ?? "";
    const answer = await ctl({ type: "session-send", sessionId: "a", replyTo: id, text: "hello" });
    expect(answer.sessionSend?.status).toBe("delivered");
    await vi.waitFor(() => expect(peerMessages(lead)).toHaveLength(1));
    expect(
      await refusal(ctl({ type: "session-send", sessionId: "b", replyTo: id, text: "" })),
    ).toContain("an empty answer is a pass");
  });
});
