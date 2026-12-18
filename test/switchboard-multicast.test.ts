import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import { fetchHandOff } from "../src/shared/contents.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import type { RolesConfig } from "../src/shared/roles.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * Multicast between sessions (docs/design/fan-out.md, step 3): the `sessions`
 * role filter, `session_send` to a role or a list of sessions, and the loop
 * guard (an answer to a multicast goes to its sender only).
 */

const OWNER_CHAT = 1001;

class Quiet implements Messenger {
  async send(): Promise<number[]> {
    return [1];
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

interface Session {
  bridge: SwitchboardConnection;
  events: SessionEvent[];
  identity: string;
}

type SessionMessage = Extract<SessionEvent, { type: "session-message" }>;

describe("switchboard IPC: multicast between sessions (fan-out step 3)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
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
      if (error instanceof SwitchboardError) {
        return { code: error.code, message: error.message };
      }
      throw error;
    }
    return { code: "accepted", message: "" };
  }

  async function attach(
    sessionId: string,
    name: string,
    roles?: string[],
    id?: string,
    features: string[] = ["hand-offs"],
  ): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId, label: `project-${sessionId}` });
    const reply = await ctl({
      type: "attach",
      sessionId,
      identity: { ...(id !== undefined && { id }), name, project: `/work/${name}`, host: "box" },
      ...(roles !== undefined && { roles }),
      features,
    });
    return { bridge, events, identity: reply.identity?.id ?? "" };
  }

  const messages = (session: Session): SessionMessage[] =>
    session.events.filter((event): event is SessionMessage => event.type === "session-message");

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

  async function withUsage(sessionId: string): Promise<void> {
    await ctl({
      type: "limits",
      sessionId,
      windows: [{ kind: "five_hour", percentUsed: 10, resetsAt: Date.now() + 60_000 }],
      limited: false,
    });
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-multicast-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessions: store.sessions,
      sessionMessages: store.sessionMessages,
      roles: ROLES,
      handOffsDir: path.join(dir, "hand-offs"),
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

  it("lists a role's holders, or the generic sessions, each saying whether it is available", async () => {
    await attach("a", "lead");
    await attach("b", "alpha", ["coder"]);
    await attach("c", "beta", ["coder", "design"]);
    await outOfUsage("c");
    const coders = await ctl({ type: "sessions", sessionId: "a", role: "coder" });
    expect(coders.sessions?.map((s) => [s.name, s.available])).toEqual([
      ["alpha", true],
      ["beta", false],
    ]);
    const generic = await ctl({ type: "sessions", sessionId: "a", role: "generic" });
    expect(generic.sessions?.map((s) => s.name)).toEqual(["lead"]);
    const none = await ctl({ type: "sessions", sessionId: "a", role: "design" });
    expect(none.sessions?.map((s) => s.name)).toEqual(["beta"]);
  });

  it("multicasts to a role's holders, the sender excluded, holding it for those out of usage", async () => {
    const a = await attach("a", "lead", ["coder"]);
    const b = await attach("b", "alpha", ["coder"]);
    const c = await attach("c", "beta", ["coder"]);
    const d = await attach("d", "gamma", ["design"]);
    const e = await attach("e", "delta", ["coder"]);
    await outOfUsage("e");
    const sent = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { roles: ["coder"] },
      text: "who has the auth bug?",
    });
    const multicast = sent.sessionSend?.multicast;
    expect(sent.sessionSend?.status).toBe("multicast");
    expect(multicast?.id).toMatch(/^mc-[0-9a-f]{12}$/);
    expect(multicast?.target).toBe("role:coder");
    expect(multicast?.recipients).toEqual(["alpha", "beta"]);
    expect(multicast?.held?.[0]).toMatch(/^delta \(out of usage until /);
    expect(multicast?.skipped).toEqual([]);
    expect(multicast?.line).toMatch(/^Sent to 2: alpha, beta\. Held for: delta \(out of usage/);
    for (const s of [b, c]) {
      await vi.waitFor(() => expect(messages(s)).toHaveLength(1));
      expect(messages(s)[0]).toMatchObject({
        text: "who has the auth bug?",
        from: { identity: a.identity, name: "lead" },
        role: "coder",
        multicast: { id: multicast?.id, target: "role:coder", recipients: ["alpha", "beta"] },
      });
    }
    expect(messages(a)).toEqual([]);
    expect(messages(d)).toEqual([]);
    // Out of usage: nothing yet; it comes once the session has usage again.
    expect(messages(e)).toEqual([]);
    await withUsage("e");
    await vi.waitFor(() => expect(messages(e)).toHaveLength(1));
    expect(messages(e)[0]).toMatchObject({
      text: "who has the auth bug?",
      held: true,
      role: "coder",
      multicast: { id: multicast?.id, recipients: ["alpha", "beta"] },
    });
    // Its answer goes back to the sender.
    const answer = await ctl({
      type: "session-send",
      sessionId: "e",
      replyTo: multicast?.id ?? "",
      text: "mine",
    });
    expect(answer.sessionSend).toMatchObject({ status: "delivered", replyTo: multicast?.id });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    // Both are stored: the multicast as it was addressed, with whom it reached and is held
    // for, and the answer to its sender (docs/design/multi-session.md#messages-between-sessions).
    const stored = await ctl({
      type: "session-history",
      sessionId: "a",
      range: { kind: "last", count: 10 },
    });
    expect(stored.sessionHistory?.messages).toMatchObject([
      {
        from: { identity: a.identity, name: "lead" },
        to: [
          { identity: b.identity, name: "alpha" },
          { identity: c.identity, name: "beta" },
          { identity: e.identity, name: "delta", held: true },
        ],
        target: "role:coder",
        multicast: multicast?.id,
        text: "who has the auth bug?",
      },
      {
        from: { identity: e.identity, name: "delta" },
        to: [{ identity: a.identity, name: "lead" }],
        target: `answer to ${multicast?.id}`,
        replyTo: multicast?.id,
        text: "mine",
        trigger: { kind: "role", id: "coder" },
      },
    ]);
    // gamma neither sent nor got either; as one of the owner's sessions it reads them all.
    const theirs = await ctl({
      type: "session-history",
      sessionId: "d",
      range: { kind: "last", count: 10 },
      with: "delta",
    });
    expect(theirs.sessionHistory?.messages.map((m) => m.text)).toEqual([
      "who has the auth bug?",
      "mine",
    ]);
  });

  it("tells a multicast's sender nothing of its own when a recipient runs out of usage", async () => {
    // The multicast's line, or its collection's skip, already says so.
    const a = await attach("a", "lead");
    const b = await attach("b", "alpha");
    await ctl({ type: "session-send", sessionId: "a", to: { sessions: ["alpha"] }, text: "q" });
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    // A direct message alpha answers with a multicast that reaches the sender.
    await ctl({ type: "session-send", sessionId: "a", to: "alpha", text: "direct" });
    await vi.waitFor(() => expect(messages(b)).toHaveLength(2));
    await ctl({ type: "session-send", sessionId: "b", to: { sessions: ["lead"] }, text: "both" });
    await outOfUsage("b");
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(a.events.filter((event) => event.type === "session-message-failed")).toEqual([]);
  });

  it("skips the recipients out of usage instead with hold false", async () => {
    await attach("a", "lead", ["coder"]);
    const b = await attach("b", "alpha", ["coder"]);
    const e = await attach("e", "delta", ["coder"]);
    await outOfUsage("e");
    const sent = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { roles: ["coder"] },
      text: "now or never",
      hold: false,
    });
    const multicast = sent.sessionSend?.multicast;
    expect(multicast?.held).toBeUndefined();
    expect(multicast?.skipped[0]).toMatch(/^delta \(out of usage until /);
    expect(multicast?.line).toMatch(/^Sent to 1: alpha\. Skipped: delta \(out of usage/);
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    await withUsage("e");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(messages(e)).toEqual([]);
  });

  it("holds a role multicast for an away holder with its own topic, by its stored roles", async () => {
    // Sessions with their own topics: the away ones are known.
    await server.close();
    const topics = new Map<string, number>();
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessions: store.sessions,
      roles: ROLES,
      handOffsDir: path.join(dir, "hand-offs"),
      sessionTopics: {
        enable: async () => true,
        ensure: async (identity) => {
          const thread = topics.get(identity) ?? 100 + topics.size;
          topics.set(identity, thread);
          return thread;
        },
        known: (identity) => topics.get(identity),
        identityOf: (threadId) => [...topics].find(([, thread]) => thread === threadId)?.[0],
        status: async () => undefined,
        adopt: (identity, threadId) => {
          topics.set(identity, threadId);
        },
      },
    });
    await server.listen(socketPath);
    const a = await attach("a", "lead");
    await attach("b", "alpha", ["coder"]);
    const c = await attach("c", "beta", ["coder"]);
    const d = await attach("d", "gamma", ["design"]);
    await vi.waitFor(() => expect(topics.size).toBe(4));
    c.bridge.close();
    d.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(2));
    const sent = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { roles: ["coder"] },
      text: "review please",
    });
    // beta holds coder (stored): held for it; gamma does not: not named.
    expect(sent.sessionSend?.multicast).toMatchObject({
      recipients: ["alpha"],
      held: ["beta (away)"],
      skipped: [],
    });
    const back = await attach("c2", "beta", undefined, c.identity);
    await vi.waitFor(() => expect(messages(back)).toHaveLength(1));
    expect(messages(back)[0]).toMatchObject({ text: "review please", held: true, role: "coder" });
    expect(messages(a)).toEqual([]);
  });

  it("multicasts to several roles and to generic sessions, each session once and with no role", async () => {
    await attach("a", "lead");
    const b = await attach("b", "alpha", ["coder", "design"]);
    const c = await attach("c", "plain");
    const sent = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { roles: ["coder", "design", "generic"] },
      text: "hi",
    });
    expect(sent.sessionSend?.multicast?.recipients).toEqual(["alpha", "plain"]);
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    await vi.waitFor(() => expect(messages(c)).toHaveLength(1));
    // Several roles named: no one role to work as.
    expect(messages(b)[0]?.role).toBeUndefined();
  });

  it("refuses an unknown role, naming the roles defined", async () => {
    await attach("a", "lead");
    const refused = await refusal(
      ctl({ type: "session-send", sessionId: "a", to: { roles: ["qa"] }, text: "x" }),
    );
    expect(refused.code).toBe("session-send-failed");
    expect(refused.message).toContain("no role named qa");
    expect(refused.message).toContain("coder");
  });

  it("multicasts to a list of sessions, holding it for an away one until it attaches again", async () => {
    const a = await attach("a", "lead");
    const b = await attach("b", "alpha");
    const c = await attach("c", "beta");
    c.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(2));
    const sent = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { sessions: ["alpha", c.identity, "lead"] },
      text: "sync up",
    });
    const id = sent.sessionSend?.multicast?.id ?? "";
    expect(sent.sessionSend?.multicast).toMatchObject({
      target: "alpha, beta, lead",
      recipients: ["alpha"],
      held: ["beta (away)"],
      skipped: [],
      line: "Sent to 1: alpha. Held for: beta (away).",
    });
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    expect(messages(b)[0]?.multicast).toMatchObject({
      recipients: ["alpha"],
      held: ["beta (away)"],
    });
    expect(messages(a)).toEqual([]);
    // Away: held, delivered when it attaches again; its answer goes to the sender.
    const back = await attach("c2", "beta", undefined, c.identity);
    await vi.waitFor(() => expect(messages(back)).toHaveLength(1));
    expect(messages(back)[0]).toMatchObject({ text: "sync up", held: true, multicast: { id } });
    await ctl({ type: "session-send", sessionId: "c2", replyTo: id, text: "on it" });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    expect(messages(a)[0]).toMatchObject({ text: "on it", replyTo: id });

    // With hold false, an away one is skipped, as before.
    back.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(2));
    const skipped = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { sessions: ["alpha", c.identity] },
      text: "now only",
      hold: false,
    });
    expect(skipped.sessionSend?.multicast).toMatchObject({
      skipped: ["beta (away)"],
      line: "Sent to 1: alpha. Skipped: beta (away).",
    });
    expect(store.sessions.takeHeld(c.identity)).toEqual([]);

    const unknown = await refusal(
      ctl({
        type: "session-send",
        sessionId: "a",
        to: { sessions: ["alpha", "ghost"] },
        text: "x",
      }),
    );
    expect(unknown.code).toBe("session-send-failed");
    expect(unknown.message).toContain('no session "ghost"');
  });

  it("sends an answer to a multicast to its sender only, never fanned out again", async () => {
    const a = await attach("a", "lead", ["coder"]);
    const b = await attach("b", "alpha", ["coder"]);
    const c = await attach("c", "beta", ["coder"]);
    const d = await attach("d", "outsider");
    const sent = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { roles: ["coder"] },
      text: "status?",
    });
    const id = sent.sessionSend?.multicast?.id ?? "";
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));

    // An answer that names a role still goes to the sender only (the loop guard).
    const answer = await ctl({
      type: "session-send",
      sessionId: "b",
      to: { roles: ["coder"] },
      replyTo: id,
      text: "on it",
    });
    expect(answer.sessionSend).toEqual({
      status: "delivered",
      to: { identity: a.identity, name: "lead" },
      replyTo: id,
    });
    await vi.waitFor(() => expect(messages(a)).toHaveLength(1));
    expect(messages(a)[0]).toMatchObject({ text: "on it", replyTo: id, from: { name: "alpha" } });
    expect(messages(a)[0]?.multicast).toBeUndefined();
    expect(messages(c)).toHaveLength(1);

    // Only a recipient answers it, and only a multicast the switchboard knows.
    const outsider = await refusal(
      ctl({ type: "session-send", sessionId: "d", replyTo: id, text: "me too" }),
    );
    expect(outsider.message).toContain("was not sent to this session");
    const forgotten = await refusal(
      ctl({ type: "session-send", sessionId: "b", replyTo: "mc-000000000000", text: "x" }),
    );
    expect(forgotten.message).toContain("no multicast mc-000000000000");
    expect(messages(d)).toEqual([]);
  });

  it("holds an answer while the multicast's sender is away", async () => {
    const a = await attach("a", "lead");
    const b = await attach("b", "alpha");
    const sent = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { sessions: ["alpha"] },
      text: "ping",
    });
    const id = sent.sessionSend?.multicast?.id ?? "";
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    a.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(1));
    const answer = await ctl({ type: "session-send", sessionId: "b", replyTo: id, text: "pong" });
    expect(answer.sessionSend).toMatchObject({ status: "held", replyTo: id });
    const back = await attach("a2", "lead", undefined, a.identity);
    await vi.waitFor(() => expect(messages(back)).toHaveLength(1));
    expect(messages(back)[0]).toMatchObject({ text: "pong", replyTo: id, held: true });
  });

  it("hands one copy of its files to every recipient, gone once each fetched them", async () => {
    await attach("a", "lead");
    const b = await attach("b", "alpha");
    const c = await attach("c", "beta");
    const notes = path.join(dir, "notes.md");
    await writeFile(notes, "the plan");
    await ctl({
      type: "session-send",
      sessionId: "a",
      to: { sessions: ["alpha", "beta"] },
      text: "read this",
      files: [{ path: notes }],
    });
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    await vi.waitFor(() => expect(messages(c)).toHaveLength(1));
    const handOff = messages(b)[0]?.handOff ?? "";
    expect(handOff).toMatch(/^[0-9a-f]{32}$/);
    expect(messages(c)[0]?.handOff).toBe(handOff);

    const fetchInto = async (session: Session, sessionId: string, name: string) => {
      const listed = await ctl({ type: "hand-off", sessionId, handOff });
      return fetchHandOff(
        session.bridge,
        sessionId,
        listed.handOff ?? { id: "", files: [] },
        path.join(dir, name, "inbox"),
      );
    };
    await fetchInto(b, "b", "alpha");
    // One recipient fetched it: still there for the other.
    expect((await stat(path.join(dir, "hand-offs", handOff))).isDirectory()).toBe(true);
    // The same recipient fetching again doesn't count twice.
    await fetchInto(b, "b", "alpha-again");
    expect((await stat(path.join(dir, "hand-offs", handOff))).isDirectory()).toBe(true);
    await fetchInto(c, "c", "beta");
    await expect(stat(path.join(dir, "hand-offs", handOff))).rejects.toThrow();
  });

  it("keeps the files for a recipient it is held for until that one fetched them", async () => {
    await attach("a", "lead");
    const b = await attach("b", "alpha");
    const c = await attach("c", "beta");
    c.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(2));
    const notes = path.join(dir, "notes.md");
    await writeFile(notes, "the plan");
    await ctl({
      type: "session-send",
      sessionId: "a",
      to: { sessions: ["alpha", c.identity] },
      text: "read this",
      files: [{ path: notes }],
    });
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    const handOff = messages(b)[0]?.handOff ?? "";
    const fetchInto = async (session: Session, sessionId: string, name: string) => {
      const listed = await ctl({ type: "hand-off", sessionId, handOff });
      return fetchHandOff(
        session.bridge,
        sessionId,
        listed.handOff ?? { id: "", files: [] },
        path.join(dir, name, "inbox"),
      );
    };
    await fetchInto(b, "b", "alpha");
    // The held recipient has not fetched it yet: still there.
    expect((await stat(path.join(dir, "hand-offs", handOff))).isDirectory()).toBe(true);
    const back = await attach("c2", "beta", undefined, c.identity);
    await vi.waitFor(() => expect(messages(back)).toHaveLength(1));
    expect(messages(back)[0]?.handOff).toBe(handOff);
    await fetchInto(back, "c2", "beta");
    await expect(stat(path.join(dir, "hand-offs", handOff))).rejects.toThrow();
  });

  it("names the recipients whose plugin can't receive files; they get the text with a note", async () => {
    await attach("a", "lead");
    const b = await attach("b", "alpha");
    // A plugin from before features: it gets the text only.
    const c = await attach("c", "beta", undefined, undefined, []);
    const notes = path.join(dir, "notes.md");
    await writeFile(notes, "the plan");
    const sent = await ctl({
      type: "session-send",
      sessionId: "a",
      to: { sessions: ["alpha", "beta"] },
      text: "read this",
      files: [{ path: notes }],
    });
    const multicast = sent.sessionSend?.multicast;
    expect(multicast?.recipients).toEqual(["alpha", "beta"]);
    expect(multicast?.filesNotReceived).toEqual([
      "beta (its teleclaude plugin is too old to receive files; update it)",
    ]);
    expect(multicast?.line).toMatch(
      /Got the text without the files: beta \(its teleclaude plugin is too old to receive files; update it\)\.$/,
    );
    await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
    await vi.waitFor(() => expect(messages(c)).toHaveLength(1));
    const handOff = messages(b)[0]?.handOff ?? "";
    expect(messages(b)[0]?.text).toBe("read this");
    expect(messages(c)[0]?.handOff).toBeUndefined();
    expect(messages(c)[0]?.text).toMatch(/^read this\n\n\[teleclaude: 1 file\(s\).*notes\.md/);
    // Its share was let go: once alpha fetched the files, the copy goes.
    const listed = await ctl({ type: "hand-off", sessionId: "b", handOff });
    await fetchHandOff(
      b.bridge,
      "b",
      listed.handOff ?? { id: "", files: [] },
      path.join(dir, "alpha", "inbox"),
    );
    await expect(stat(path.join(dir, "hand-offs", handOff))).rejects.toThrow();
  });
});
