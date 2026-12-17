import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import { fetchHandOff } from "../src/shared/contents.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * Messages between a bot's sessions (#225, step 11): a session names another
 * by identity or name; the switchboard delivers it as an event, or holds it while
 * the other is away.
 */

const OWNER_CHAT = 1001;

class Quiet implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

interface Session {
  bridge: SwitchboardConnection;
  events: SessionEvent[];
  identity: string;
}

describe("switchboard IPC: messages between sessions (#225, step 11)", () => {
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

  /** `features`: what its plugin reports (this build's by default; none: a plugin from before). */
  async function attach(
    sessionId: string,
    name: string,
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
      features,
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
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessions: store.sessions,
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
    const bridge = await SwitchboardConnection.connect(socketPath);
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

  describe("a recipient out of usage limits", () => {
    type Failed = Extract<SessionEvent, { type: "session-message-failed" }>;
    const failures = (session: Session) =>
      session.events.filter((event): event is Failed => event.type === "session-message-failed");

    async function outOfUsage(sessionId: string, resetsAt?: number): Promise<void> {
      await ctl({
        type: "limits",
        sessionId,
        windows: [
          {
            kind: "five_hour",
            percentUsed: 100,
            ...(resetsAt !== undefined && { resetsAt }),
          },
        ],
        limited: true,
        ...(resetsAt !== undefined && { resetsAt }),
      });
    }

    it("refuses a message to it, saying when it resets, and delivers nothing", async () => {
      await attach("a", "teleclaude");
      const b = await attach("b", "poc");
      await outOfUsage("b", Date.now() + 2 * 60 * 60 * 1000);
      const refused = await refusal(
        ctl({ type: "session-send", sessionId: "a", to: "poc", text: "are you there?" }),
      );
      expect(refused.code).toBe("session-send-failed");
      expect(refused.message).toMatch(
        /^poc is out of usage limits until (\w{3} )?\d\d:\d\d; it can't answer\./,
      );
      // Not held for it either, whatever hold says.
      const held = await refusal(
        ctl({ type: "session-send", sessionId: "a", to: "poc", text: "x", hold: true }),
      );
      expect(held.code).toBe("session-send-failed");
      expect(messages(b)).toEqual([]);
    });

    it("says when the reset time is unknown", async () => {
      await attach("a", "teleclaude");
      await attach("b", "poc");
      await outOfUsage("b");
      const refused = await refusal(
        ctl({ type: "session-send", sessionId: "a", to: "poc", text: "x" }),
      );
      expect(refused.message).toMatch(/^poc is out of usage limits \(reset time unknown\);/);
    });

    it("tells the sender when it runs out before it answers, once", async () => {
      const a = await attach("a", "teleclaude");
      const b = await attach("b", "poc");
      await ctl({
        type: "session-send",
        sessionId: "a",
        to: "poc",
        text: "please review\nthe   plan for the release",
      });
      await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
      const sentAt = messages(b)[0]?.sentAt;
      const resetsAt = Date.now() + 2 * 60 * 60 * 1000;
      await outOfUsage("b", resetsAt);
      await vi.waitFor(() => expect(failures(a)).toHaveLength(1));
      expect(failures(a)[0]).toMatchObject({
        reason: "out-of-usage",
        to: { identity: b.identity, name: "poc" },
        sentAt,
        excerpt: "please review the plan for the release",
        resetsAt,
      });
      expect(failures(a)[0]?.until).toMatch(/^ until (\w{3} )?\d\d:\d\d$/);
      // The same limit reported again tells nothing new.
      await outOfUsage("b", resetsAt);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(failures(a)).toHaveLength(1);
    });

    it("tells nothing about a message it answered", async () => {
      const a = await attach("a", "teleclaude");
      const b = await attach("b", "poc");
      const c = await attach("c", "qa");
      await ctl({ type: "session-send", sessionId: "a", to: "poc", text: "question one" });
      await ctl({ type: "session-send", sessionId: "c", to: "poc", text: "question two" });
      await vi.waitFor(() => expect(messages(b)).toHaveLength(2));
      // poc answers teleclaude, not qa.
      await ctl({ type: "session-send", sessionId: "b", to: a.identity, text: "answer one" });
      await outOfUsage("b", Date.now() + 60 * 60 * 1000);
      await vi.waitFor(() => expect(failures(c)).toHaveLength(1));
      expect(failures(c)[0]?.excerpt).toBe("question two");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(failures(a)).toEqual([]);
    });
  });

  describe("files between sessions", () => {
    async function source(name: string, contents: string | Buffer): Promise<string> {
      const at = path.join(dir, name);
      await writeFile(at, contents);
      return at;
    }

    it("hands a copy over with the message; the sender may delete its own", async () => {
      await attach("a", "teleclaude");
      const b = await attach("b", "poc");
      const notes = await source("notes.md", "the plan");
      await ctl({
        type: "session-send",
        sessionId: "a",
        to: "poc",
        text: "see the notes",
        files: [{ path: notes }],
      });
      await rm(notes);
      await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
      const message = messages(b)[0];
      expect(message?.handOff).toMatch(/^[0-9a-f]{32}$/);
      expect(message?.files).toEqual([
        { name: "notes.md", size: 8, path: expect.stringContaining(path.join(dir, "hand-offs")) },
      ]);
      expect(await readFile(message?.files?.[0]?.path ?? "", "utf8")).toBe("the plan");
      // The recipient's plugin asks for them (ctl hand-off): the same paths on this host.
      const listed = await ctl({
        type: "hand-off",
        sessionId: "b",
        handOff: message?.handOff ?? "",
      });
      expect(listed.handOff?.files).toEqual(message?.files);
    });

    it("fetches the contents into an inbox for a session on another host, then lets the copy go", async () => {
      await attach("a", "teleclaude");
      const b = await attach("b", "poc");
      const bytes = Buffer.alloc(700 * 1024, 5);
      await ctl({
        type: "session-send",
        sessionId: "a",
        to: "poc",
        text: "two files",
        files: [{ path: await source("data.bin", bytes) }, { path: await source("x.txt", "x") }],
      });
      await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
      const handOff = messages(b)[0]?.handOff ?? "";
      const listed = await ctl({ type: "hand-off", sessionId: "b", handOff });
      const inbox = path.join(dir, "project", ".teleclaude", "inbox");
      const fetched = await fetchHandOff(
        b.bridge,
        "b",
        listed.handOff ?? { id: "", files: [] },
        inbox,
      );
      expect(fetched.files.map((file) => file.path)).toEqual([
        path.join(inbox, handOff, "data.bin"),
        path.join(inbox, handOff, "x.txt"),
      ]);
      expect(await readFile(fetched.files[0]?.path ?? "")).toEqual(bytes);
      expect(await readFile(fetched.files[1]?.path ?? "", "utf8")).toBe("x");
      // The inbox keeps itself out of git.
      expect(await readFile(path.join(inbox, ".gitignore"), "utf8")).toMatch(/^\*$/m);
      // Every file fetched: the switchboard's copy is gone.
      const gone = await refusal(ctl({ type: "hand-off", sessionId: "b", handOff }));
      expect(gone.code).toBe("transfer-failed");
      await expect(stat(path.join(dir, "hand-offs", handOff))).rejects.toThrow();
    });

    it("keeps a held message's files until the session comes back", async () => {
      await attach("a", "teleclaude");
      const b = await attach("b", "poc");
      b.bridge.close();
      await vi.waitFor(() => expect(server.sessions).toBe(1));
      const held = await ctl({
        type: "session-send",
        sessionId: "a",
        to: b.identity,
        text: "for later",
        files: [{ path: await source("later.txt", "kept") }],
      });
      expect(held.sessionSend?.status).toBe("held");
      const back = await attach("b2", "poc", b.identity);
      await vi.waitFor(() => expect(messages(back)).toHaveLength(1));
      expect(messages(back)[0]).toMatchObject({ text: "for later", held: true });
      expect(await readFile(messages(back)[0]?.files?.[0]?.path ?? "", "utf8")).toBe("kept");
    });

    describe("to a session whose plugin can't receive files", () => {
      type NotReceived = Extract<SessionEvent, { type: "session-files-not-received" }>;
      const notices = (session: Session) =>
        session.events.filter(
          (event): event is NotReceived => event.type === "session-files-not-received",
        );

      it("delivers the text with a note, not the files, and tells the sender at once", async () => {
        await attach("a", "teleclaude");
        // A plugin from before features reports none.
        const b = await attach("b", "poc", undefined, []);
        const sent = await ctl({
          type: "session-send",
          sessionId: "a",
          to: "poc",
          text: "see the notes",
          files: [{ path: await source("notes.md", "the plan") }],
        });
        expect(sent.sessionSend).toEqual({
          status: "delivered",
          to: { identity: b.identity, name: "poc" },
          filesNotReceived: {
            to: { identity: b.identity, name: "poc" },
            reason: "its teleclaude plugin is too old to receive files; update it",
          },
        });
        await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
        const message = messages(b)[0];
        expect(message?.handOff).toBeUndefined();
        expect(message?.files).toBeUndefined();
        expect(message?.text).toMatch(
          /^see the notes\n\n\[teleclaude: 1 file\(s\) came with this message \(notes\.md\), but this session's teleclaude plugin is too old to receive files/,
        );
        // Its copy is not kept for a session that won't fetch it.
        await vi.waitFor(async () =>
          expect(await readdir(path.join(dir, "hand-offs"))).toEqual([]),
        );
      });

      it("hands the files to a plugin that reports hand-offs", async () => {
        await attach("a", "teleclaude");
        const b = await attach("b", "poc", undefined, ["hand-offs", "from-the-future"]);
        const sent = await ctl({
          type: "session-send",
          sessionId: "a",
          to: "poc",
          text: "x",
          files: [{ path: await source("x.txt", "x") }],
        });
        expect(sent.sessionSend?.filesNotReceived).toBeUndefined();
        await vi.waitFor(() => expect(messages(b)).toHaveLength(1));
        expect(messages(b)[0]?.files).toHaveLength(1);
        expect(messages(b)[0]?.text).toBe("x");
      });

      it("checks a held message when it is delivered, and tells the sender then", async () => {
        const a = await attach("a", "teleclaude");
        const b = await attach("b", "poc");
        b.bridge.close();
        await vi.waitFor(() => expect(server.sessions).toBe(1));
        const held = await ctl({
          type: "session-send",
          sessionId: "a",
          to: b.identity,
          text: "for later",
          files: [{ path: await source("later.txt", "kept") }],
        });
        // Held: nothing is known yet about the plugin it comes back with.
        expect(held.sessionSend).toEqual({
          status: "held",
          to: { identity: b.identity, name: "poc" },
        });
        // It comes back on an older plugin.
        const back = await attach("b2", "poc", b.identity, []);
        await vi.waitFor(() => expect(messages(back)).toHaveLength(1));
        expect(messages(back)[0]).toMatchObject({ held: true });
        expect(messages(back)[0]?.files).toBeUndefined();
        expect(messages(back)[0]?.text).toMatch(
          /^for later\n\n\[teleclaude: 1 file\(s\).*later\.txt/,
        );
        await vi.waitFor(() => expect(notices(a)).toHaveLength(1));
        expect(notices(a)[0]).toEqual({
          type: "session-files-not-received",
          to: { identity: b.identity, name: "poc" },
          reason: "its teleclaude plugin is too old to receive files; update it",
          files: ["later.txt"],
          sentAt: expect.any(Number),
          excerpt: "for later",
        });
      });
    });

    it("refuses a folder, and sends nothing", async () => {
      await attach("a", "teleclaude");
      const b = await attach("b", "poc");
      const folder = path.join(dir, "work");
      await mkdir(folder);
      const refused = await refusal(
        ctl({
          type: "session-send",
          sessionId: "a",
          to: "poc",
          text: "x",
          files: [{ path: folder }],
        }),
      );
      expect(refused.code).toBe("session-send-failed");
      expect(refused.message).toMatch(/is a folder.*tar/);
      expect(messages(b)).toHaveLength(0);
    });

    it("refuses a hand-off to a session that is not attached", async () => {
      await attach("a", "teleclaude");
      const refused = await refusal(
        ctl({ type: "hand-off", sessionId: "nobody", handOff: "0".repeat(32) }),
      );
      expect(refused.code).toBe("not-attached");
    });
  });
});
