import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import type { SandboxesConfig, SandboxProfile } from "../src/shared/sandboxes.js";
import {
  type IncomingMessage,
  type Messenger,
  SANDBOX_OFFLINE_REPLY,
  SwitchboardServer,
} from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * Creators and sandboxes, step 1 (docs/design/sandboxes.md): a sandbox link is
 * known by its socket; it attaches sessions for its profile's creators only,
 * is held to the profile's chats and peers, and a creator's DM is their
 * sandbox's terminal. No Telegram here: a recording Messenger stands in.
 */

const OWNER = 1001;
const ALICE = 2001;
const BOB = 2002;
const CAROL = 2003;
/** Someone with DM access who is no creator. */
const DAVE = 3001;
const GROUP = -100500;
const OTHER_GROUP = -100900;

class Recorder implements Messenger {
  readonly sent: { chatId: number; text: string }[] = [];
  #next = 100;
  async send(chatId: number, text: string): Promise<number[]> {
    this.sent.push({ chatId, text });
    return [this.#next++];
  }
}

function playground(extra: Partial<SandboxProfile> = {}): SandboxProfile {
  return {
    name: "playground",
    per: "creator",
    chats: [GROUP],
    instructions: { text: "Make games." },
    repos: ["me/shared"],
    githubApp: "playground-bot",
    talksTo: ["playground"],
    ownerTerminal: false,
    frontDesk: false,
    ...extra,
  };
}

function sandboxes(extra: Partial<SandboxProfile> = {}): SandboxesConfig {
  const profile = playground(extra);
  const solo: SandboxProfile = { ...playground(), name: "solo", per: "profile", talksTo: ["solo"] };
  return {
    profiles: new Map([
      [profile.name, profile],
      [solo.name, solo],
    ]),
    creators: new Map([
      [
        ALICE,
        {
          id: ALICE,
          name: "Alice",
          sandbox: "playground",
          repos: [],
          instructions: { text: "Alice likes puzzles." },
        },
      ],
      [BOB, { id: BOB, name: "Bob", sandbox: "playground", repos: [] }],
      [CAROL, { id: CAROL, name: "Carol", sandbox: "solo", repos: [] }],
    ]),
  };
}

describe("sandbox links", () => {
  let dir: string;
  let ownerSocket: string;
  let sandboxSocket: string;
  let soloSocket: string;
  let server: SwitchboardServer;
  let store: MessageStore;
  let messenger: Recorder;
  let asked: {
    text: string;
    creator?: { id: number; name: string };
    answer: (a: boolean) => void;
  }[];
  const open: SwitchboardConnection[] = [];

  async function start(config: SandboxesConfig = sandboxes()): Promise<void> {
    messenger = new Recorder();
    asked = [];
    server = new SwitchboardServer({
      messenger,
      ownerChatId: OWNER,
      canSendTo: () => true,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      onShutdown: () => {},
      sessions: store.sessions,
      transfersDir: dir,
      sandboxes: config,
      askOwner: async (ask) => {
        asked.push(ask);
        return asked.length;
      },
      guidanceCheckMs: 0,
    });
    await server.listen(ownerSocket);
    await server.listenSandbox("playground", sandboxSocket);
    await server.listenSandbox("solo", soloSocket);
  }

  async function connect(socket: string): Promise<SwitchboardConnection> {
    const connection = await SwitchboardConnection.connect(socket);
    open.push(connection);
    return connection;
  }

  /** A session registered and attached on a socket; its events. */
  async function attach(
    socket: string,
    sessionId: string,
    extra: Record<string, unknown> = {},
  ): Promise<{ connection: SwitchboardConnection; events: SessionEvent[]; reply: Reply }> {
    const connection = await connect(socket);
    const events: SessionEvent[] = [];
    connection.onEvent((event) => events.push(event));
    await connection.request({ type: "register", sessionId, label: sessionId });
    const reply = await connection.request({
      type: "attach",
      sessionId,
      identity: { name: sessionId },
      ...extra,
    } as never);
    return { connection, events, reply };
  }

  async function refusal(promise: Promise<Reply>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof SwitchboardError) {
        return error.code;
      }
      throw error;
    }
    return "accepted";
  }

  function messages(events: SessionEvent[]) {
    return events.filter(
      (event): event is Extract<SessionEvent, { type: "message" }> => event.type === "message",
    );
  }

  function dm(from: number, text: string, access: "dm" | "owner" = "dm"): IncomingMessage {
    return {
      text,
      chat: { id: from, type: "private" },
      from: { id: from, name: `user ${from}`, access },
    };
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-sandbox-"));
    ownerSocket = path.join(dir, "bot.sock");
    sandboxSocket = path.join(dir, "bot.sandbox-playground.sock");
    soloSocket = path.join(dir, "bot.sandbox-solo.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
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

  it("opens each profile's socket for this user alone", async () => {
    expect((await stat(sandboxSocket)).mode & 0o777).toBe(0o600);
    expect(server.sandboxSockets.get("playground")).toBe(sandboxSocket);
  });

  describe("the link's identity", () => {
    it("comes from the socket: it proves and names nothing", async () => {
      const link = await connect(sandboxSocket);
      for (const request of [
        { type: "auth-challenge", sessionId: "auth" },
        { type: "auth-remote", sessionId: "auth", user: "owner", host: "here" },
      ]) {
        expect(["sandbox-refused", "bad-request"]).toContain(
          await refusal(link.request(request as never)),
        );
      }
      const { status } = await link.request({ type: "status", sessionId: "s" });
      expect(status?.sandbox).toEqual({ profile: "playground" });
      // Not a session of the owner's: nothing about others.
      expect(status?.attachedSessions).toBeUndefined();
    });

    it("asks nothing for a session it did not register", async () => {
      const link = await connect(sandboxSocket);
      expect(
        await refusal(link.request({ type: "send", sessionId: "s", chatId: GROUP, text: "x" })),
      ).toBe("not-registered");
    });

    it("can't act for the owner's sessions", async () => {
      await attach(ownerSocket, "owner-1");
      const link = await connect(sandboxSocket);
      expect(
        await refusal(link.request({ type: "register", sessionId: "owner-1", label: "x" })),
      ).toBe("unauthorized");
    });

    it("never takes an identity recorded for someone else", async () => {
      const owner = await attach(ownerSocket, "owner-1");
      const ownerIdentity = owner.reply.identity?.id;
      expect(ownerIdentity).toBeDefined();
      const alice = await attach(sandboxSocket, "a1", {
        creator: ALICE,
        identity: { id: ownerIdentity, name: "a1" },
      });
      expect(alice.reply.identity?.id).toBeDefined();
      expect(alice.reply.identity?.id).not.toBe(ownerIdentity);
    });
  });

  describe("the creator", () => {
    it("is named on attach and belongs to the profile", async () => {
      const link = await connect(sandboxSocket);
      await link.request({ type: "register", sessionId: "a1", label: "a1" });
      expect(await refusal(link.request({ type: "attach", sessionId: "a1" }))).toBe(
        "sandbox-refused",
      );
      expect(await refusal(link.request({ type: "attach", sessionId: "a1", creator: CAROL }))).toBe(
        "sandbox-refused",
      );
      expect(await refusal(link.request({ type: "attach", sessionId: "a1", creator: OWNER }))).toBe(
        "sandbox-refused",
      );
      const reply = await link.request({ type: "attach", sessionId: "a1", creator: ALICE });
      expect(reply.roles?.guidance?.sandbox).toMatchObject({
        profile: "playground",
        creator: { id: ALICE, name: "Alice" },
        instructions: "Make games.",
        creatorInstructions: "Alice likes puzzles.",
      });
      expect(reply.roles?.guidance?.tools.deny).toContain("mcp__teleclaude__spawn");
    });

    it("can't change later", async () => {
      const { connection } = await attach(sandboxSocket, "a1", { creator: ALICE });
      expect(
        await refusal(connection.request({ type: "attach", sessionId: "a1", creator: BOB })),
      ).toBe("sandbox-refused");
    });

    it("holds one live session in a per-creator profile", async () => {
      await attach(sandboxSocket, "a1", { creator: ALICE });
      const second = await connect(sandboxSocket);
      await second.request({ type: "register", sessionId: "a2", label: "a2" });
      expect(
        await refusal(second.request({ type: "attach", sessionId: "a2", creator: ALICE })),
      ).toBe("sandbox-refused");
      // Bob's is his own.
      await second.request({ type: "attach", sessionId: "a2", creator: BOB });
    });

    it("is none in a per-profile profile", async () => {
      const link = await connect(soloSocket);
      await link.request({ type: "register", sessionId: "c1", label: "c1" });
      expect(await refusal(link.request({ type: "attach", sessionId: "c1", creator: CAROL }))).toBe(
        "sandbox-refused",
      );
      await link.request({ type: "attach", sessionId: "c1" });
    });
  });

  describe("requests", () => {
    it("refuses owner-level requests and roles", async () => {
      const { connection } = await attach(sandboxSocket, "a1", { creator: ALICE });
      for (const request of [
        { type: "shutdown" },
        { type: "access", action: "list" },
        { type: "logs", query: {} },
        { type: "spawn", spec: { folder: { kind: "root" } } },
        { type: "roles", roles: ["front-desk"] },
        { type: "usage", range: "today", by: "session" },
      ]) {
        expect(await refusal(connection.request({ ...request, sessionId: "a1" } as never))).toBe(
          "sandbox-refused",
        );
      }
    });

    it("posts in its chats only, and its creator's DM by default", async () => {
      const { connection } = await attach(sandboxSocket, "a1", { creator: ALICE });
      await connection.request({ type: "send", sessionId: "a1", chatId: GROUP, text: "hi" });
      await connection.request({ type: "send", sessionId: "a1", text: "to Alice" });
      expect(
        await refusal(
          connection.request({ type: "send", sessionId: "a1", chatId: OTHER_GROUP, text: "x" }),
        ),
      ).toBe("sandbox-refused");
      expect(
        await refusal(
          connection.request({ type: "send", sessionId: "a1", chatId: OWNER, text: "x" }),
        ),
      ).toBe("sandbox-refused");
      // The owner's chat has only the switchboard's notices (the attach), nothing of the sandbox's.
      expect(
        messenger.sent.filter((sent) => sent.chatId !== OWNER).map((sent) => sent.chatId),
      ).toEqual([GROUP, ALICE]);
      expect(messenger.sent.some((sent) => sent.chatId === OWNER && sent.text === "x")).toBe(false);
    });

    it("names no files: they travel as contents", async () => {
      const { connection } = await attach(sandboxSocket, "a1", { creator: ALICE });
      expect(
        await refusal(
          connection.request({
            type: "send-media",
            sessionId: "a1",
            chatId: GROUP,
            files: [{ path: "/etc/passwd" }],
          }),
        ),
      ).toBe("sandbox-refused");
      expect(
        await refusal(
          connection.request({
            type: "download",
            sessionId: "a1",
            chatId: GROUP,
            messageId: 1,
            dir: "/tmp",
          }),
        ),
      ).toBe("sandbox-refused");
    });

    it("talks to the front desk and its own profile's sessions, not the owner's others", async () => {
      await attach(ownerSocket, "front");
      await attach(ownerSocket, "private-work");
      await attach(sandboxSocket, "b1", { creator: BOB });
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const send = (to: string) =>
        alice.connection.request({ type: "session-send", sessionId: "a1", to, text: "hi" });
      expect((await send("front")).sessionSend).toBeDefined();
      expect((await send("b1")).sessionSend).toBeDefined();
      expect(await refusal(send("private-work"))).toBe("sandbox-refused");
      // Carol's sandbox is another profile, which playground does not talk to.
      await attach(soloSocket, "c1");
      expect(await refusal(send("c1"))).toBe("sandbox-refused");
      // The sessions it is shown are the ones it may reach.
      const { sessions } = await alice.connection.request({ type: "sessions", sessionId: "a1" });
      expect(sessions?.map((session) => session.name).sort()).toEqual(["a1", "b1", "front"]);
    });
  });

  describe("routing", () => {
    it("sends a creator's DM to their sandbox, marked as a creator's", async () => {
      await attach(ownerSocket, "front");
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const bob = await attach(sandboxSocket, "b1", { creator: BOB });
      await server.deliverMessage(dm(ALICE, "make me a game"));
      await vi.waitFor(() => expect(messages(alice.events)).toHaveLength(1));
      expect(messages(alice.events)[0]?.from.creator).toEqual({
        name: "Alice",
        sandbox: "playground",
      });
      expect(messages(bob.events)).toHaveLength(0);
    });

    it("keeps someone else's DM and the owner's away from sandboxes", async () => {
      const front = await attach(ownerSocket, "front");
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      await server.deliverMessage(dm(DAVE, "hello"));
      await server.deliverMessage(dm(OWNER, "status?", "owner"));
      await vi.waitFor(() => expect(messages(front.events)).toHaveLength(2));
      expect(messages(alice.events)).toHaveLength(0);
    });

    it("never makes a sandbox the front desk", async () => {
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      await server.deliverMessage({
        text: "@bot hi",
        chat: { id: GROUP, type: "supergroup" },
        from: { id: DAVE, access: "group" },
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(messages(alice.events)).toHaveLength(0);
    });

    it("holds a creator's DM while their sandbox is away, and tells them once", async () => {
      await attach(ownerSocket, "front");
      await server.deliverMessage(dm(ALICE, "first"));
      await server.deliverMessage(dm(ALICE, "second"));
      expect(messenger.sent.filter((sent) => sent.text === SANDBOX_OFFLINE_REPLY)).toEqual([
        { chatId: ALICE, text: SANDBOX_OFFLINE_REPLY },
      ]);
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      await vi.waitFor(() => expect(JSON.stringify(alice.events)).toContain("second"));
      expect(JSON.stringify(alice.events)).toContain("first");
    });

    it("sends a reply to a sandbox's message to that sandbox", async () => {
      await attach(ownerSocket, "front");
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const { sent } = await alice.connection.request({
        type: "send",
        sessionId: "a1",
        chatId: GROUP,
        text: "here is your game",
      });
      const [messageId] = sent?.messageIds ?? [];
      expect(messageId).toBeDefined();
      for (const [from, access] of [
        [OWNER, "owner"],
        [ALICE, "both"],
        [DAVE, "group"],
      ] as const) {
        await server.deliverMessage({
          text: "nice",
          chat: { id: GROUP, type: "supergroup" },
          from: { id: from, access },
          replyTo: messageId as number,
        });
      }
      await vi.waitFor(() => expect(messages(alice.events)).toHaveLength(3));
      // Only the creator is marked as one: the session's guidance says theirs is instructions.
      expect(messages(alice.events).map((message) => message.from.creator?.name)).toEqual([
        undefined,
        "Alice",
        undefined,
      ]);
    });

    it("sends a per-profile sandbox every one of its creators' DMs", async () => {
      const carol = await attach(soloSocket, "c1");
      await server.deliverMessage(dm(CAROL, "hi"));
      await vi.waitFor(() => expect(messages(carol.events)).toHaveLength(1));
    });
  });

  describe("requests that need the owner", () => {
    it("go to the owner, and the answer comes back as the owner's", async () => {
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const reply = await alice.connection.request({
        type: "owner-request",
        sessionId: "a1",
        text: "May I use me/other?",
      });
      expect(reply.ownerRequest).toEqual({ requestId: 1 });
      expect(asked[0]).toMatchObject({
        text: "May I use me/other?",
        creator: { id: ALICE, name: "Alice" },
      });
      asked[0]?.answer(true);
      await vi.waitFor(() =>
        expect(alice.events).toContainEqual({
          type: "owner-answer",
          requestId: 1,
          allowed: true,
          text: "May I use me/other?",
        }),
      );
      expect(server.sandboxTerminal("a1")).toBe(ALICE);
    });

    it("are for sandbox sessions only", async () => {
      const owner = await attach(ownerSocket, "front");
      expect(
        await refusal(
          owner.connection.request({ type: "owner-request", sessionId: "front", text: "x" }),
        ),
      ).toBe("bad-request");
    });
  });
});
