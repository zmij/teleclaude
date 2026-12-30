import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import { remoteBot, Secret } from "../src/shared/config.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { DEFAULT_ROLES, type RolesConfig } from "../src/shared/roles.js";
import type { SandboxesConfig, SandboxProfile } from "../src/shared/sandboxes.js";
import { connectToBot } from "../src/shared/switchboard.js";
import { PermissionRelay } from "../src/switchboard/permission-relay.js";
import {
  type IncomingMessage,
  type Messenger,
  SANDBOX_OFFLINE_REPLY,
  type SessionTopics,
  SwitchboardServer,
  type SwitchboardServerOptions,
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

/** The bot's roles: Bob's own, bound to his App with settings rights, and the team's dev. */
const ROLES: RolesConfig = {
  default: "generic",
  defined: new Map([
    ...DEFAULT_ROLES.defined,
    ["dev", { dispatch: "first-available" }],
    ["bob", { dispatch: "first-available", githubApp: "bob-bot", settings: true }],
  ]),
};

class Recorder implements Messenger {
  readonly sent: { chatId: number; text: string; threadId?: number }[] = [];
  #next = 100;
  async send(chatId: number, text: string, threadId?: number): Promise<number[]> {
    this.sent.push({ chatId, text, ...(threadId !== undefined && { threadId }) });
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
    talksTo: ["playground"],
    ownerTerminal: false,
    frontDesk: false,
    container: true,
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
  /** The plans the fake custodian was asked for, and the GitHub extension's calls. */
  let plansAsked: string[];
  let tokenCalls: {
    tool: string;
    input: unknown;
    identity: string;
    owner?: boolean;
    roles?: readonly string[];
    sandbox?: boolean;
  }[];

  async function start(
    config: SandboxesConfig = sandboxes(),
    extra: Partial<SwitchboardServerOptions> = {},
  ): Promise<void> {
    messenger = new Recorder();
    asked = [];
    plansAsked = [];
    tokenCalls = [];
    server = new SwitchboardServer({
      botName: "mybot",
      sandboxPlan: async (plan) => {
        plansAsked.push(plan);
        return new Secret(`token-of-${plan}`);
      },
      extensions: {
        list: () => ({ tools: [], skill: "", extensions: [] }),
        call: async (tool, input, caller) => {
          tokenCalls.push({
            tool,
            input,
            identity: caller.identity,
            ...(caller.owner !== undefined && { owner: caller.owner }),
            roles: caller.roles,
            ...(caller.sandbox !== undefined && { sandbox: caller.sandbox }),
          });
          return { text: "a token", data: { token: "ghs_fake" } };
        },
        command: async () => "",
      },
      messenger,
      ownerChatId: OWNER,
      canSendTo: () => true,
      onShutdown: () => {},
      sessions: store.sessions,
      transfersDir: dir,
      sandboxes: config,
      askOwner: async (ask) => {
        asked.push(ask);
        return asked.length;
      },
      guidanceCheckMs: 0,
      ...extra,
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

  /** Each socket's runner: the connection that claimed its profile. */
  const runners = new Map<string, SwitchboardConnection>();

  /** The profile's runner on a socket, claimed on first use. */
  async function runnerOf(socket: string): Promise<SwitchboardConnection> {
    let runner = runners.get(socket);
    if (runner === undefined) {
      runner = await connect(socket);
      await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "claim" },
      });
      runners.set(socket, runner);
    }
    return runner;
  }

  /** The profile's runner names a session's creator (none in a per-profile profile). */
  async function name(socket: string, session: string, creator?: number): Promise<Reply> {
    return (await runnerOf(socket)).request({
      type: "sandbox-runner",
      sessionId: "runner",
      action: { kind: "session", session, ...(creator !== undefined && { creator }) },
    });
  }

  /** A session named by its runner, registered and attached on a socket; its events. */
  async function attach(
    socket: string,
    sessionId: string,
    extra: Record<string, unknown> = {},
  ): Promise<{ connection: SwitchboardConnection; events: SessionEvent[]; reply: Reply }> {
    const { creator, ...rest } = extra as { creator?: number };
    extra = rest;
    if (socket !== ownerSocket) {
      await name(socket, sessionId, creator);
    }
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
    runners.clear();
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

    it("takes a client in the container straight on the socket, which proves nothing", async () => {
      const bot = remoteBot("production", "mybot", {
        socket: sandboxSocket,
        sandbox: "playground",
      });
      const link = await connectToBot(bot);
      open.push(link);
      const { status } = await link.request({ type: "status", sessionId: "s" });
      expect(status?.sandbox).toEqual({ profile: "playground" });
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
    it("is named by the profile's runner, and belongs to the profile", async () => {
      const link = await connect(sandboxSocket);
      await link.request({ type: "register", sessionId: "a1", label: "a1" });
      // Not named: no attach, whatever the session says.
      expect(await refusal(link.request({ type: "attach", sessionId: "a1" }))).toBe(
        "sandbox-refused",
      );
      expect(await refusal(name(sandboxSocket, "a1", CAROL))).toBe("sandbox-refused");
      expect(await refusal(name(sandboxSocket, "a1", OWNER))).toBe("sandbox-refused");
      expect(await refusal(name(sandboxSocket, "a1"))).toBe("sandbox-refused");
      await name(sandboxSocket, "a1", ALICE);
      const reply = await link.request({ type: "attach", sessionId: "a1" });
      expect(reply.roles?.guidance?.sandbox).toMatchObject({
        profile: "playground",
        creator: { id: ALICE, name: "Alice" },
        instructions: "Make games.",
        creatorInstructions: "Alice likes puzzles.",
      });
      expect(reply.roles?.guidance?.tools.deny).toContain("mcp__teleclaude__spawn");
      expect(reply.roles?.guidance?.tools.deny).toContain("mcp__teleclaude__runner_restart");
      // Teleclaude's owner-only tools are not listed to it.
      const listed = await link.request({ type: "extensions", sessionId: "a1" });
      expect(listed.extensions?.ownerTools).toBeUndefined();
    });

    it("attaches a session whose attach came before its runner linked again and named it", async () => {
      // After a switchboard restart the session's bridge registers and its plugin
      // attaches (over a one-shot connection, as ctl does) before the runner has
      // linked again: the attach is refused, as it has not been named yet.
      const bridge = await connect(sandboxSocket);
      const events: SessionEvent[] = [];
      bridge.onEvent((event) => events.push(event));
      await bridge.request({ type: "register", sessionId: "a1", label: "a1" });
      const early = await connect(sandboxSocket);
      expect(
        await refusal(
          early.request({ type: "attach", sessionId: "a1", identity: { name: "a1" } } as never),
        ),
      ).toBe("sandbox-refused");
      // Bob's session attaches only after its runner names it: nothing to tell it.
      const bob = await connect(sandboxSocket);
      const bobEvents: SessionEvent[] = [];
      bob.onEvent((event) => bobEvents.push(event));
      await bob.request({ type: "register", sessionId: "b1", label: "b1" });
      // The runner links again and names its sessions: the refused one is told to attach.
      await name(sandboxSocket, "a1", ALICE);
      await name(sandboxSocket, "b1", BOB);
      await vi.waitFor(() => expect(events.map((event) => event.type)).toContain("attach-again"), {
        timeout: 5_000,
      });
      const again = await connect(sandboxSocket);
      const reply = await again.request({
        type: "attach",
        sessionId: "a1",
        identity: { name: "a1" },
      } as never);
      expect(reply.roles?.guidance?.sandbox?.creator).toMatchObject({ id: ALICE });
      await vi.waitFor(() => expect(events.map((event) => event.type)).toContain("attached"), {
        timeout: 5_000,
      });
      // Told once: naming it again (the runner's next reconnect) tells it nothing more.
      await name(sandboxSocket, "a1", ALICE);
      // A round trip on each bridge: an event written before its answer has arrived.
      await bridge.request({ type: "status", sessionId: "a1" });
      await bob.request({ type: "status", sessionId: "b1" });
      expect(bobEvents.map((event) => event.type)).not.toContain("attach-again");
      expect(events.filter((event) => event.type === "attach-again")).toHaveLength(1);
    });

    it("is named by the runner alone: one claim at a time, and only the claimer names", async () => {
      await runnerOf(sandboxSocket);
      const other = await connect(sandboxSocket);
      expect(
        await refusal(
          other.request({ type: "sandbox-runner", sessionId: "x", action: { kind: "claim" } }),
        ),
      ).toBe("sandbox-refused");
      expect(
        await refusal(
          other.request({
            type: "sandbox-runner",
            sessionId: "x",
            action: { kind: "session", session: "a1", creator: ALICE },
          }),
        ),
      ).toBe("unauthorized");
      // Not on the owner's socket.
      const owner = await connect(ownerSocket);
      expect(
        await refusal(
          owner.request({ type: "sandbox-runner", sessionId: "x", action: { kind: "claim" } }),
        ),
      ).toBe("bad-request");
    });

    it("can't change later", async () => {
      await attach(sandboxSocket, "a1", { creator: ALICE });
      expect(await refusal(name(sandboxSocket, "a1", BOB))).toBe("sandbox-refused");
    });

    it("tells the runner what the profile serves", async () => {
      const runner = await connect(sandboxSocket);
      const reply = await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "claim" },
      });
      expect(reply.sandboxRunner?.profile).toMatchObject({
        profile: "playground",
        per: "creator",
        container: true,
        repos: ["me/shared"],
        creators: [
          { id: ALICE, name: "Alice", repos: [] },
          { id: BOB, name: "Bob", repos: [] },
        ],
      });
      // Nothing about its chats.
      expect(JSON.stringify(reply.sandboxRunner)).not.toContain(String(GROUP));
    });

    it("gives the runner the profile's plan alone", async () => {
      await server.close();
      await start(sandboxes({ plan: "main" }));
      const runner = await runnerOf(sandboxSocket);
      const reply = await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "credentials" },
      });
      expect(reply.sandboxRunner?.credentials).toEqual({ plan: "main", token: "token-of-main" });
      expect(plansAsked).toEqual(["main"]);
      // A profile without a plan has none to give; nobody but its runner asks.
      const solo = await runnerOf(soloSocket);
      expect(
        await refusal(
          solo.request({ type: "sandbox-runner", sessionId: "r", action: { kind: "credentials" } }),
        ),
      ).toBe("sandbox-refused");
      const other = await connect(sandboxSocket);
      expect(
        await refusal(
          other.request({
            type: "sandbox-runner",
            sessionId: "r",
            action: { kind: "credentials" },
          }),
        ),
      ).toBe("unauthorized");
      expect(plansAsked).toEqual(["main"]);
    });

    it("gives the runner tokens for the profile's and the creator's repositories, as their roles", async () => {
      await server.close();
      const config = sandboxes({ roles: ["dev"] });
      const creators = new Map(config.creators);
      creators.set(BOB, {
        id: BOB,
        name: "Bob",
        sandbox: "playground",
        repos: ["me/bob"],
        roles: ["bob"],
      });
      await start({ ...config, creators }, { roles: ROLES });
      const runner = await runnerOf(sandboxSocket);
      const token = (action: Record<string, unknown>) =>
        runner.request({
          type: "sandbox-runner",
          sessionId: "runner",
          action: { kind: "token", ...action } as never,
        });
      expect(
        (await token({ repo: "me/shared", creator: ALICE })).sandboxRunner?.token?.data,
      ).toEqual({
        token: "ghs_fake",
      });
      await token({ repo: "me/bob", creator: BOB });
      // The extension picks the App from the roles (the creator's first); none is named here.
      expect(tokenCalls).toEqual([
        {
          tool: "github_token",
          input: { repo: "me/shared" },
          identity: "sandbox:playground:2001",
          owner: false,
          roles: ["dev"],
          sandbox: true,
        },
        {
          tool: "github_token",
          input: { repo: "me/bob" },
          identity: "sandbox:playground:2002",
          owner: false,
          roles: ["bob", "dev"],
          sandbox: true,
        },
      ]);
      // Bob's repository is not Alice's; nobody's is outside the profile; a creator is named.
      expect(await refusal(token({ repo: "me/bob", creator: ALICE }))).toBe("sandbox-refused");
      expect(await refusal(token({ repo: "someone/else", creator: ALICE }))).toBe(
        "sandbox-refused",
      );
      expect(await refusal(token({ repo: "me/shared" }))).toBe("sandbox-refused");
      expect(await refusal(token({ repo: "me/shared", creator: CAROL }))).toBe("sandbox-refused");
      expect(tokenCalls).toHaveLength(2);
    });

    it("takes a reloaded profile's roles and repositories at once (setSandboxes)", async () => {
      await server.close();
      await start(sandboxes(), { roles: ROLES });
      const runner = await runnerOf(sandboxSocket);
      const token = (action: Record<string, unknown>) =>
        runner.request({
          type: "sandbox-runner",
          sessionId: "runner",
          action: { kind: "token", ...action } as never,
        });
      expect(await refusal(token({ repo: "me/new", creator: ALICE }))).toBe("sandbox-refused");
      // A config reload: the profile gives a role and one more repository.
      server.setSandboxes(sandboxes({ roles: ["dev"], repos: ["me/shared", "me/new"] }));
      await token({ repo: "me/new", creator: ALICE });
      expect(tokenCalls.at(-1)).toMatchObject({
        tool: "github_token",
        input: { repo: "me/new" },
        roles: ["dev"],
      });
    });

    it("holds one live session in a per-creator profile", async () => {
      await attach(sandboxSocket, "a1", { creator: ALICE });
      const second = await connect(sandboxSocket);
      await second.request({ type: "register", sessionId: "a2", label: "a2" });
      await name(sandboxSocket, "a2", ALICE);
      expect(await refusal(second.request({ type: "attach", sessionId: "a2" }))).toBe(
        "sandbox-refused",
      );
      // Bob's is his own.
      await name(sandboxSocket, "b1", BOB);
      const third = await connect(sandboxSocket);
      await third.request({ type: "register", sessionId: "b1", label: "b1" });
      await third.request({ type: "attach", sessionId: "b1" });
    });

    it("is none in a per-profile profile", async () => {
      const link = await connect(soloSocket);
      await link.request({ type: "register", sessionId: "c1", label: "c1" });
      expect(await refusal(name(soloSocket, "c1", CAROL))).toBe("sandbox-refused");
      await name(soloSocket, "c1");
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

    describe("a press in a creator's DM", () => {
      function press(chatId: number, messageId: number, user = chatId): SessionEvent {
        return {
          type: "button-press",
          chatId,
          messageId,
          text: "Yes",
          label: "yes",
          user: { id: user, access: "dm" },
        };
      }

      function presses(events: SessionEvent[]) {
        return events.filter(
          (event): event is Extract<SessionEvent, { type: "button-press" }> =>
            event.type === "button-press",
        );
      }

      async function sentBy(connection: SwitchboardConnection, sessionId: string, chatId: number) {
        const { sent } = await connection.request({
          type: "send",
          sessionId,
          chatId,
          text: "pick one",
        });
        const [messageId] = sent?.messageIds ?? [];
        expect(messageId).toBeDefined();
        return messageId as number;
      }

      it("goes to the creator's sandbox when under its message, as their DM does", async () => {
        const front = await attach(ownerSocket, "front");
        const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
        const id = await sentBy(alice.connection, "a1", ALICE);
        server.notifyAttached(press(ALICE, id));
        await vi.waitFor(() => expect(presses(alice.events)).toEqual([press(ALICE, id)]));
        expect(presses(front.events)).toHaveLength(0);
      });

      it("is held for the creator's sandbox while it is away, and reaches it back", async () => {
        await attach(ownerSocket, "front");
        const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
        const id = await sentBy(alice.connection, "a1", ALICE);
        const identity = alice.reply.identity?.id;
        expect(identity).toBeDefined();
        alice.connection.close();
        await vi.waitFor(() =>
          expect(server.attachedSessions().map((session) => session.label)).not.toContain("a1"),
        );
        server.notifyAttached(press(ALICE, id));
        await vi.waitFor(() =>
          expect(messenger.sent.filter((sent) => sent.text === SANDBOX_OFFLINE_REPLY)).toEqual([
            { chatId: ALICE, text: SANDBOX_OFFLINE_REPLY },
          ]),
        );
        const back = await attach(sandboxSocket, "a2", { creator: ALICE });
        await vi.waitFor(() => expect(presses(back.events)).toEqual([press(ALICE, id)]));
      });

      it("goes to the front desk under the front desk's own message", async () => {
        const front = await attach(ownerSocket, "front");
        const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
        const id = await sentBy(front.connection, "front", ALICE);
        server.notifyAttached(press(ALICE, id));
        await vi.waitFor(() => expect(presses(front.events)).toHaveLength(1));
        expect(presses(alice.events)).toHaveLength(0);
      });

      it("goes to the front desk, naming the session, under another session's message", async () => {
        const front = await attach(ownerSocket, "front");
        const other = await attach(ownerSocket, "other");
        const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
        const id = await sentBy(other.connection, "other", ALICE);
        server.notifyAttached(press(ALICE, id));
        await vi.waitFor(() =>
          expect(presses(front.events)).toEqual([
            { ...press(ALICE, id), meantFor: { session: "other", reason: "not-owner" } },
          ]),
        );
        expect(presses(alice.events)).toHaveLength(0);
        expect(presses(other.events)).toHaveLength(0);
      });

      it("keeps someone else's press in their DM with the front desk, as before (#225)", async () => {
        const front = await attach(ownerSocket, "front");
        const other = await attach(ownerSocket, "other");
        await attach(sandboxSocket, "a1", { creator: ALICE });
        const id = await sentBy(other.connection, "other", DAVE);
        server.notifyAttached(press(DAVE, id));
        await vi.waitFor(() =>
          expect(presses(front.events)).toEqual([
            { ...press(DAVE, id), meantFor: { session: "other", reason: "not-owner" } },
          ]),
        );
        expect(presses(other.events)).toHaveLength(0);
      });
    });

    it("sends a per-profile sandbox every one of its creators' DMs", async () => {
      const carol = await attach(soloSocket, "c1");
      await server.deliverMessage(dm(CAROL, "hi"));
      await vi.waitFor(() => expect(messages(carol.events)).toHaveLength(1));
    });
  });

  describe("roles", () => {
    async function withRoles(): Promise<void> {
      await server.close();
      const config = sandboxes({ roles: ["dev"] });
      const creators = new Map(config.creators);
      creators.set(BOB, { id: BOB, name: "Bob", sandbox: "playground", repos: [], roles: ["bob"] });
      await start({ ...config, creators }, { roles: ROLES });
    }

    it("holds its creator's and its profile's roles, whatever the plugin says", async () => {
      await withRoles();
      await attach(ownerSocket, "front");
      const bob = await attach(sandboxSocket, "b1", { creator: BOB, roles: ["front-desk"] });
      expect(bob.reply.roles?.held).toEqual(["bob", "dev"]);
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      expect(alice.reply.roles?.held).toEqual(["dev"]);
      // Asking for its held ones changes nothing; another is refused, and the owner's
      // /role too: a sandbox's roles are the config's.
      await bob.connection.request({ type: "roles", sessionId: "b1", roles: ["bob"] });
      expect(
        await refusal(
          bob.connection.request({ type: "roles", sessionId: "b1", roles: ["front-desk"] }),
        ),
      ).toBe("sandbox-refused");
      expect(await server.changeRoles(bob.reply.identity?.id ?? "", "remove", "dev")).toMatchObject(
        { status: "sandbox", held: ["bob", "dev"] },
      );
      const owner = await connect(ownerSocket);
      const listed = (await owner.request({ type: "sessions", sessionId: "front" })).sessions;
      expect(listed?.find((s) => s.name === "b1")?.roles).toEqual(["bob", "dev"]);
    });

    it("takes its roles' work", async () => {
      await withRoles();
      await attach(ownerSocket, "front");
      const bob = await attach(sandboxSocket, "b1", { creator: BOB });
      await server.deliverMessage(
        {
          text: "fix the build",
          chat: { id: GROUP, type: "supergroup" },
          from: { id: DAVE, access: "group" },
        },
        { role: "bob" },
      );
      await vi.waitFor(() => expect(messages(bob.events)).toHaveLength(1));
    });

    it("never takes a watch's events that keep off sandboxes, by role or by identity", async () => {
      await withRoles();
      const front = await attach(ownerSocket, "front");
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      expect(alice.reply.roles?.held).toEqual(["dev"]);
      const watchEvents = (events: SessionEvent[]) =>
        events.filter((event) => event.type === "watch-event");
      const concern = (summary: string, names: { role?: string; identity?: string }) =>
        ({
          type: "watch-event",
          watch: { source: "concerns", target: "t", route: "agent", noSandbox: true, ...names },
          event: { source: "concerns", target: "t", at: 1, summary },
        }) as SessionEvent;
      // The role's only holder is a sandbox: the work waits for another holder.
      server.notifyAttached(concern("for dev", { role: "dev" }));
      // By its identity: dropped at the sandbox's door.
      server.notifyAttached(concern("for alice", { identity: alice.reply.identity?.id ?? "" }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(watchEvents(alice.events)).toHaveLength(0);
      expect(watchEvents(front.events)).toHaveLength(0);
      const dev = await attach(ownerSocket, "dev-1", { roles: ["dev"] });
      await vi.waitFor(() => expect(JSON.stringify(watchEvents(dev.events))).toContain("for dev"));
      expect(watchEvents(alice.events)).toHaveLength(0);
      // Other watch events still reach a sandbox holding the role.
      await dev.connection.request({ type: "detach", sessionId: "dev-1" });
      server.notifyAttached({
        ...concern("open", { role: "dev" }),
        watch: { source: "github", target: "t", route: "agent", role: "dev" },
      } as SessionEvent);
      await vi.waitFor(() => expect(watchEvents(alice.events)).toHaveLength(1));
    });

    it("never stands in for a role it does not hold", async () => {
      await withRoles();
      const front = await attach(ownerSocket, "front");
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      await server.deliverMessage(
        {
          text: "for bob",
          chat: { id: GROUP, type: "supergroup" },
          from: { id: DAVE, access: "group" },
        },
        { role: "bob" },
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(messages(alice.events)).toHaveLength(0);
      expect(messages(front.events).length).toBeLessThanOrEqual(1);
    });

    it("names a session's roles to the extension; outside a session, a token names its App", async () => {
      await withRoles();
      const bob = await attach(sandboxSocket, "b1", { creator: BOB });
      await bob.connection.request({
        type: "extension-call",
        sessionId: "b1",
        tool: "github_token",
        input: { repo: "me/shared" },
      });
      expect(tokenCalls.at(-1)).toMatchObject({
        input: { repo: "me/shared" },
        roles: ["bob", "dev"],
        sandbox: true,
        owner: false,
      });
      // A shell on the owner's account (git-credential --app): no session, the App named.
      const shell = await connect(ownerSocket);
      await shell.request({
        type: "extension-call",
        sessionId: "ctl",
        tool: "github_token",
        input: { repo: "me/shared", app: "bob-bot" },
      });
      expect(tokenCalls.at(-1)).toMatchObject({ identity: "", owner: true, roles: [] });
      expect(
        await refusal(
          shell.request({
            type: "extension-call",
            sessionId: "ctl",
            tool: "github_token",
            input: { repo: "me/shared" },
          }),
        ),
      ).toBe("not-attached");
      expect(tokenCalls).toHaveLength(2);
    });

    it("has settings rights only through a role with settings: true", async () => {
      await withRoles();
      await attach(sandboxSocket, "a1", { creator: ALICE });
      await attach(sandboxSocket, "b1", { creator: BOB });
      expect(server.settingsRights("a1")).toBe(false);
      expect(server.settingsRights("b1")).toBe(true);
    });
  });

  describe("extension tools", () => {
    const tool = (name: string) => ({
      name,
      extension: name.split("_")[0] as string,
      description: name,
      inputSchema: { type: "object" },
    });
    let callers: { tool: string; sandbox?: boolean; files?: string }[];

    async function withExtensions(): Promise<void> {
      await server.close();
      callers = [];
      await start(sandboxes(), {
        extensions: {
          list: () => ({
            tools: [
              "images_generate",
              "knowledge_concern_find",
              "github_token",
              "github_app_bind",
            ].map(tool),
            skill: "",
            extensions: ["images", "knowledge", "github"],
          }),
          call: async (name, _input, caller) => {
            callers.push({
              tool: name,
              ...(caller.sandbox !== undefined && { sandbox: caller.sandbox }),
              ...(caller.files !== undefined && { files: caller.files }),
            });
            return { text: "started" };
          },
          command: async () => "",
          settingsTool: (name) => name === "github_app_bind",
          sandboxTool: (name) => name === "images_generate",
        },
      });
    }

    it("shows a sandbox the tools opened to it, and hides the other extensions' tools", async () => {
      await withExtensions();
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const deny = alice.reply.roles?.guidance?.tools.deny ?? [];
      expect(deny).toContain("mcp__teleclaude__knowledge_concern_find");
      expect(deny).toContain("mcp__teleclaude__github_app_bind");
      expect(deny).not.toContain("mcp__teleclaude__images_generate");
      expect(deny).not.toContain("mcp__teleclaude__github_token");
    });

    it("lists a sandbox only the extension tools its policy lets it call", async () => {
      await withExtensions();
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const reply = await alice.connection.request({ type: "extensions", sessionId: "a1" });
      // No settings role: the settings tool is hidden, as the other extensions' tools.
      expect(reply.extensions?.tools.map((tool) => tool.name)).toEqual([
        "images_generate",
        "github_token",
      ]);
    });

    it("lists the owner's sessions the settings tools only through a role with settings: true", async () => {
      await server.close();
      callers = [];
      await start(sandboxes(), {
        roles: ROLES,
        extensions: {
          list: () => ({
            tools: ["images_generate", "github_token", "github_app_bind"].map(tool),
            skill: "",
            extensions: ["images", "github"],
          }),
          call: async () => ({ text: "started" }),
          command: async () => "",
          settingsTool: (name) => name === "github_app_bind",
          sandboxTool: (name) => name === "images_generate",
        },
      });
      const owner = await attach(ownerSocket, "owner-1");
      const names = async () =>
        (
          await owner.connection.request({ type: "extensions", sessionId: "owner-1" })
        ).extensions?.tools.map((tool) => tool.name);
      expect(await names()).toEqual(["images_generate", "github_token"]);
      await owner.connection.request({ type: "roles", sessionId: "owner-1", roles: ["bob"] });
      expect(await names()).toEqual(["images_generate", "github_token", "github_app_bind"]);
    });

    it("lists an owner-only tool to the owner's sessions, never to a sandbox, opened to it or not", async () => {
      await server.close();
      callers = [];
      await start(sandboxes(), {
        extensions: {
          list: () => ({
            tools: ["images_generate", "github_token", "github_app_create"].map(tool),
            skill: "",
            extensions: ["images", "github"],
          }),
          call: async () => ({ text: "started" }),
          command: async () => "",
          ownerTool: (name) => name === "github_app_create" || name === "images_generate",
          sandboxTool: (name) => name === "images_generate",
        },
      });
      const names = async (connection: SwitchboardConnection, sessionId: string) =>
        (await connection.request({ type: "extensions", sessionId })).extensions?.tools.map(
          (tool) => tool.name,
        );
      const owner = await attach(ownerSocket, "owner-1");
      expect(await names(owner.connection, "owner-1")).toEqual([
        "images_generate",
        "github_token",
        "github_app_create",
      ]);
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      expect(await names(alice.connection, "a1")).toEqual(["github_token"]);
    });

    it("calls a tool opened to sandboxes as a sandbox, its files as contents; refuses the others", async () => {
      await withExtensions();
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const reply = await alice.connection.request({
        type: "extension-call",
        sessionId: "a1",
        tool: "images_generate",
        input: { prompt: "a cat", dir: "/workspace/out" },
      });
      expect(reply.extensionAnswer).toEqual({ text: "started" });
      expect(callers).toEqual([{ tool: "images_generate", sandbox: true, files: "contents" }]);
      expect(
        await refusal(
          alice.connection.request({
            type: "extension-call",
            sessionId: "a1",
            tool: "knowledge_concern_find",
            input: {},
          }),
        ),
      ).toBe("sandbox-refused");
      expect(callers).toHaveLength(1);
    });

    it("attributes a per-creator sandbox's calls to its creator, never the owner", async () => {
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const identity = alice.reply.identity?.id as string;
      // Nothing delivered yet: for anyone else's session that is the owner; here, Alice.
      expect(server.grantCallerOf(identity)).toMatchObject({
        attribution: { kind: "person", id: ALICE, creator: true },
        sandbox: "playground",
        sandboxCreator: ALICE,
      });
      expect(server.grantCallerOf(identity)?.unattributed).toBeUndefined();
      await server.deliverMessage(dm(ALICE, "draw a cat"));
      await vi.waitFor(() => expect(messages(alice.events)).toHaveLength(1));
      expect(server.grantCallerOf(identity)?.attribution).toMatchObject({ id: ALICE });
    });

    it("attributes a per-profile sandbox's calls to the person its work is for, else to nobody", async () => {
      const carol = await attach(soloSocket, "c1");
      const identity = carol.reply.identity?.id as string;
      expect(server.grantCallerOf(identity)).toMatchObject({
        sandbox: "solo",
        unattributed: expect.stringContaining("never the owner"),
      });
      await server.deliverMessage(dm(CAROL, "draw a dog"));
      await vi.waitFor(() => expect(messages(carol.events)).toHaveLength(1));
      const caller = server.grantCallerOf(identity);
      expect(caller?.attribution).toMatchObject({ kind: "person", id: CAROL });
      expect(caller?.unattributed).toBeUndefined();
      expect(caller?.sandboxCreator).toBeUndefined();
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
  describe("runners per creator", () => {
    async function claim(socket: string, creator?: number): Promise<Reply> {
      const link = await connect(socket);
      return link.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "claim", ...(creator !== undefined && { creator }) },
      });
    }

    it("claims one creator, told of that creator alone; each creator has a runner of their own", async () => {
      const alice = await claim(sandboxSocket, ALICE);
      expect(alice.sandboxRunner?.profile).toMatchObject({
        creator: ALICE,
        creators: [{ id: ALICE, name: "Alice", repos: [] }],
      });
      // Bob's runner is another; a second one for Alice is refused.
      expect((await claim(sandboxSocket, BOB)).sandboxRunner?.profile?.creator).toBe(BOB);
      expect(await refusal(claim(sandboxSocket, ALICE))).toBe("sandbox-refused");
    });

    it("keeps whole-profile and per-creator claims apart", async () => {
      await claim(sandboxSocket, ALICE);
      expect(await refusal(claim(sandboxSocket))).toBe("sandbox-refused");
      await server.close();
      await start();
      await claim(sandboxSocket);
      expect(await refusal(claim(sandboxSocket, BOB))).toBe("sandbox-refused");
    });

    it("refuses a creator of another profile, and a per-profile profile's creators", async () => {
      expect(await refusal(claim(sandboxSocket, CAROL))).toBe("sandbox-refused");
      expect(await refusal(claim(soloSocket, CAROL))).toBe("sandbox-refused");
    });

    it("names and gets tokens for its own creator only", async () => {
      const link = await connect(sandboxSocket);
      await link.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "claim", creator: ALICE },
      });
      const ask = (action: Record<string, unknown>) =>
        link.request({ type: "sandbox-runner", sessionId: "runner", action: action as never });
      await ask({ kind: "session", session: "a1", creator: ALICE });
      expect(await refusal(ask({ kind: "session", session: "b1", creator: BOB }))).toBe(
        "sandbox-refused",
      );
      expect(await refusal(ask({ kind: "token", repo: "me/shared", creator: BOB }))).toBe(
        "sandbox-refused",
      );
      expect(
        (await ask({ kind: "token", repo: "me/shared", creator: ALICE })).sandboxRunner?.token,
      ).toBeDefined();
    });

    it("frees the creator when its runner goes", async () => {
      const link = await connect(sandboxSocket);
      await link.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "claim", creator: ALICE },
      });
      link.close();
      await vi.waitFor(async () =>
        expect((await claim(sandboxSocket, ALICE)).sandboxRunner?.profile?.creator).toBe(ALICE),
      );
    });
  });

  describe("apps from contents", () => {
    let published: { action: Record<string, unknown>; files: Record<string, string> }[];
    let unpackedIn: string | undefined;
    let publishers: { operator: boolean }[];

    async function readTree(root: string, rel = ""): Promise<Record<string, string>> {
      const out: Record<string, string> = {};
      for (const entry of await readdir(path.join(root, rel), { withFileTypes: true })) {
        const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) {
          Object.assign(out, await readTree(root, child));
        } else {
          out[child] = await readFile(path.join(root, child), "utf8");
        }
      }
      return out;
    }

    beforeEach(async () => {
      published = [];
      publishers = [];
      unpackedIn = undefined;
      await server.close();
      await start(sandboxes(), {
        apps: async (action, publisher) => {
          if (action.kind === "publish") {
            publishers.push(publisher);
            unpackedIn = action.dir;
            published.push({
              action: action as unknown as Record<string, unknown>,
              files: await readTree(action.dir),
            });
          }
          return { summary: "published" };
        },
      });
    });

    async function upload(connection: SwitchboardConnection, name: string, text: string) {
      const reply = await connection.request({
        type: "upload",
        sessionId: "a1",
        name,
        data: Buffer.from(text).toString("base64"),
      });
      return reply.transfer?.id as string;
    }

    it("unpacks the uploads into a private folder, publishes with sandbox isolation, then removes it", async () => {
      const { connection } = await attach(sandboxSocket, "a1", { creator: ALICE });
      const index = await upload(connection, "index.html", "<h1>game</h1>");
      const script = await upload(connection, "game.js", "play()");
      await connection.request({
        type: "apps",
        sessionId: "a1",
        action: {
          kind: "publish",
          contents: {
            name: "game",
            files: [
              { path: "index.html", upload: index },
              { path: "js/game.js", upload: script },
              { path: "empty.txt" },
            ],
          },
        },
      });
      expect(published).toHaveLength(1);
      expect(published[0]?.files).toEqual({
        "index.html": "<h1>game</h1>",
        "js/game.js": "play()",
        "empty.txt": "",
      });
      expect(path.basename(unpackedIn as string)).toBe("game");
      expect(published[0]?.action).toMatchObject({
        isolation: "sandbox",
        access: { users: [ALICE], dm: false, group: false, chats: [GROUP] },
      });
      expect(published[0]?.action.contents).toBeUndefined();
      // Not the operator's: its app names no environment variables.
      expect(publishers).toEqual([{ operator: false }]);
      // Gone once published: the apps keep their own copy.
      await expect(stat(unpackedIn as string)).rejects.toThrow();
    });

    it("keeps access within the profile, and takes no folder", async () => {
      const { connection } = await attach(sandboxSocket, "a1", { creator: ALICE });
      const index = await upload(connection, "index.html", "x");
      const publish = (extra: Record<string, unknown>) =>
        connection.request({
          type: "apps",
          sessionId: "a1",
          action: {
            kind: "publish",
            contents: { name: "game", files: [{ path: "index.html", upload: index }] },
            ...extra,
          } as never,
        });
      expect(await refusal(publish({ access: { dm: true } }))).toBe("sandbox-refused");
      expect(await refusal(publish({ access: { chats: [OTHER_GROUP] } }))).toBe("sandbox-refused");
      expect(await refusal(publish({ isolation: "path" }))).toBe("sandbox-refused");
      expect(
        await refusal(
          connection.request({
            type: "apps",
            sessionId: "a1",
            action: { kind: "publish", dir: dir },
          }),
        ),
      ).toBe("sandbox-refused");
      // Narrower access is kept as asked.
      await publish({ access: { users: [ALICE] } });
      expect(published.at(-1)?.action.access).toEqual({ users: [ALICE] });
    });

    it("takes no upload of another connection", async () => {
      const other = await attach(sandboxSocket, "b1", { creator: BOB });
      const theirs = await other.connection.request({
        type: "upload",
        sessionId: "b1",
        name: "secret.html",
        data: Buffer.from("bob's").toString("base64"),
      });
      const { connection } = await attach(sandboxSocket, "a1", { creator: ALICE });
      expect(
        await refusal(
          connection.request({
            type: "apps",
            sessionId: "a1",
            action: {
              kind: "publish",
              contents: {
                name: "game",
                files: [{ path: "index.html", upload: theirs.transfer?.id as string }],
              },
            },
          }),
        ),
      ).toBe("apps-failed");
      expect(published).toHaveLength(0);
    });
  });

  describe("a model the profile refuses", () => {
    it("is told to the creator, in plain words, and to the owner", async () => {
      await server.close();
      await start(sandboxes({ model: "sonnet", models: { allow: ["claude-sonnet-*"] } }));
      await name(sandboxSocket, "a1", ALICE);
      const runner = await runnerOf(sandboxSocket);
      await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "model-refused", session: "a1", model: "claude-opus-4-1" },
      });
      await vi.waitFor(() => expect(messenger.sent.length).toBeGreaterThanOrEqual(2));
      const toAlice = messenger.sent.find((sent) => sent.chatId === ALICE);
      expect(toAlice?.text).toContain("claude-opus-4-1");
      expect(toAlice?.text).toContain("owner sets which models");
      const toOwner = messenger.sent.find((sent) => sent.chatId === OWNER);
      expect(toOwner?.text).toContain("Alice's session");
      expect(toOwner?.text).toContain("allow claude-sonnet-*");
      // Only for a session this runner named.
      expect(
        await refusal(
          runner.request({
            type: "sandbox-runner",
            sessionId: "runner",
            action: { kind: "model-refused", session: "unknown", model: "x" },
          }),
        ),
      ).toBe("sandbox-refused");
    });
  });

  describe("a session's briefs (#409)", () => {
    let choices: Map<string, boolean>;
    let posted: { sessionId: string; label: string; as: string; text: string }[];

    async function startBriefs(extra: Partial<SandboxProfile> = {}): Promise<void> {
      await server.close();
      choices = new Map();
      posted = [];
      await start(sandboxes(extra), {
        briefChoices: {
          get: (slot) => choices.get(slot),
          set: (slot, on) => choices.set(slot, on),
        },
        postBrief: async (sessionId, label, as, text) => {
          posted.push({ sessionId, label, as, text });
        },
      });
    }

    function brief(runner: SwitchboardConnection, session: string, text: string): Promise<Reply> {
      return runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "brief", session, as: "brief", text },
      });
    }

    it("are posted to the owner for a session its runner named, while on", async () => {
      await startBriefs({ brief: true });
      const runner = await runnerOf(sandboxSocket);
      const { reply } = await attach(sandboxSocket, "a1", { creator: ALICE });
      await brief(runner, "a1", "Making a maze; next: monsters.");
      expect(posted).toEqual([
        { sessionId: "a1", label: "a1", as: "brief", text: "Making a maze; next: monsters." },
      ]);
      expect(await refusal(brief(runner, "unknown", "x"))).toBe("sandbox-refused");
      // The owner's /brief off in the session's topic: kept, and told to the runner.
      const events: SessionEvent[] = [];
      runner.onEvent((event) => events.push(event));
      const slot = server.sandboxSlotOf(reply.identity?.id ?? "");
      expect(slot).toEqual({ profile: "playground", creator: ALICE });
      expect(server.setSandboxBrief(slot ?? { profile: "" }, false)).toBe(true);
      await vi.waitFor(() =>
        expect(events).toContainEqual({ type: "sandbox-control", creator: ALICE, brief: false }),
      );
      expect(server.sandboxBriefOn("playground", ALICE)).toBe(false);
      expect(server.sandboxBriefOn("playground", BOB)).toBe(true);
      expect(await refusal(brief(runner, "a1", "more"))).toBe("sandbox-refused");
      expect(posted).toHaveLength(1);
    });

    it("are off by default, and the claim tells the runner which sessions have them", async () => {
      await startBriefs();
      choices.set("sandbox:playground:2002", true);
      const runner = await connect(sandboxSocket);
      const reply = await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "claim" },
      });
      expect(reply.sandboxRunner?.profile?.creators).toEqual([
        expect.not.objectContaining({ brief: true }),
        expect.objectContaining({ id: BOB, brief: true }),
      ]);
      expect(server.sandboxSlotOf("no-such-identity")).toBeUndefined();
    });

    it("ask the runner for a digest, on demand or on the profile's schedule, and post it with briefs off", async () => {
      await startBriefs({ digest: { at: "20:00", maxAgeMs: 60 * 60_000, maxTurns: 5 } });
      const runner = await connect(sandboxSocket);
      const events: SessionEvent[] = [];
      runner.onEvent((event) => events.push(event));
      const reply = await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "claim" },
      });
      // The runner hears the caps, whatever the briefs.
      expect(reply.sandboxRunner?.profile?.digest).toEqual({ maxAgeMs: 60 * 60_000, maxTurns: 5 });
      expect(server.requestSandboxDigest({ profile: "playground", creator: ALICE })).toBe(true);
      expect(server.scheduledSandboxDigests("playground")).toBe(2);
      expect(server.scheduledSandboxDigests("elsewhere")).toBe(0);
      await vi.waitFor(() =>
        expect(events).toEqual([
          { type: "sandbox-control", creator: ALICE, digest: "demand" },
          { type: "sandbox-control", creator: ALICE, digest: "scheduled" },
          { type: "sandbox-control", creator: BOB, digest: "scheduled" },
        ]),
      );
      await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "session", session: "a1", creator: ALICE },
      });
      await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "brief", session: "a1", as: "digest", text: "1 turn.\nA maze." },
      });
      expect(posted).toEqual([
        { sessionId: "a1", label: expect.any(String), as: "digest", text: "1 turn.\nA maze." },
      ]);
    });
  });

  describe("a session's permission prompts, from its runner", () => {
    it("go to the owner in the session's topic, the creator seeing one wait; only the owner decides", async () => {
      const sent: {
        chatId: number;
        text: string;
        threadId?: number;
        messageId: number;
        allow?: string;
      }[] = [];
      const edits: { chat_id: number; text: string }[] = [];
      const answered: string[] = [];
      const topics = new Map<string, number>();
      const sessionTopics: SessionTopics = {
        enable: async () => true,
        ensure: async (identity) => {
          if (!topics.has(identity)) {
            topics.set(identity, 700 + topics.size);
          }
          return topics.get(identity);
        },
        known: (identity) => topics.get(identity),
        identityOf: (threadId) => [...topics].find(([, thread]) => thread === threadId)?.[0],
        status: async () => undefined,
        adopt: (identity, threadId) => {
          topics.set(identity, threadId);
        },
      };
      let nextMessage = 50;
      const relay: PermissionRelay = new PermissionRelay({
        telegram: {
          send: async (chatId, text, options) => {
            const messageId = nextMessage++;
            const markup = options?.replyMarkup as
              | { inline_keyboard: { callback_data: string }[][] }
              | undefined;
            const allow = markup?.inline_keyboard[0]?.[0]?.callback_data;
            sent.push({
              chatId,
              text,
              ...(options?.threadId !== undefined && { threadId: options.threadId }),
              messageId,
              ...(allow !== undefined && { allow }),
            });
            return [messageId];
          },
          answerCallback: async (_id, text) => {
            answered.push(text ?? "");
          },
          removeButtons: async () => {},
          callApi: async (_method, params) => {
            edits.push(params as { chat_id: number; text: string });
            return true as never;
          },
        },
        ownerId: OWNER,
        // Off for the bot: a sandbox's prompts still go to the owner.
        enabled: false,
        timeoutMs: 60_000,
        log: () => {},
        terminal: (sessionId) => server.sandboxTerminal(sessionId),
        ownerThread: (sessionId) => server.ownerTopicFor(sessionId),
      });
      await server.close();
      await start(sandboxes(), {
        sessionTopics,
        permission: (sessionId, label, action, options) =>
          relay.handle(sessionId, label, action, options),
      });
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const runner = await runnerOf(sandboxSocket);
      const permission = (session: string, action: unknown): Promise<Reply> =>
        runner.request({
          type: "sandbox-runner",
          sessionId: "runner",
          action: { kind: "permission", session, action },
        } as never);
      const asked = await permission("a1", { kind: "ask", tool: "Bash", preview: "git push" });
      expect(asked.permission?.kind).toBe("asked");
      const requestId = asked.permission?.kind === "asked" ? asked.permission.requestId : 0;
      const question = sent.find((m) => m.chatId === OWNER);
      expect(question?.text).toContain("a1: Bash");
      expect(question?.text).toContain("Only your answer counts");
      expect(question?.threadId).toBe(topics.get(alice.reply.identity?.id as string));
      expect(sent.find((m) => m.chatId === ALICE)?.text).toBe(
        "⏳ Waiting for the owner's approval: Bash",
      );
      expect(question?.allow).toMatch(new RegExp(`^p:${requestId}:`));
      const press = (from: number) =>
        relay.onPress({
          id: `press-${from}`,
          from: { id: from },
          data: question?.allow,
          message: { message_id: question?.messageId ?? 0, chat: { id: OWNER } },
        } as never);
      // The creator's press decides nothing.
      await press(ALICE);
      expect(answered).toEqual(["Only the bot's owner can answer this."]);
      const waiting = await permission("a1", { kind: "wait", requestId, waitMs: 0 });
      expect(waiting.permission).toEqual({ kind: "state", requestId, state: "pending" });
      await press(OWNER);
      const decided = await permission("a1", { kind: "wait", requestId, waitMs: 0 });
      expect(decided.permission).toEqual({ kind: "state", requestId, state: "allowed" });
      expect(
        edits.some((e) => e.chat_id === ALICE && e.text.startsWith("✅ Allowed by the owner")),
      ).toBe(true);
      // Only for a session this runner named, and only from the runner that claimed the profile.
      expect(
        await refusal(permission("unknown", { kind: "ask", tool: "Bash", preview: "x" })),
      ).toBe("sandbox-refused");
      expect(
        await refusal(
          alice.connection.request({
            type: "sandbox-runner",
            sessionId: "a1",
            action: {
              kind: "permission",
              session: "a1",
              action: { kind: "wait", requestId, waitMs: 0 },
            },
          }),
        ),
      ).toBe("unauthorized");
    });
  });

  describe("before a creator has connected", () => {
    let opened: Set<number>;
    let topics: Map<string, number>;
    let renamed: { threadId: number; name: string }[];

    beforeEach(async () => {
      opened = new Set([BOB]);
      topics = new Map();
      renamed = [];
      let nextThread = 500;
      const sessionTopics: SessionTopics = {
        enable: async () => true,
        ensure: async (identity) => {
          if (!topics.has(identity)) {
            topics.set(identity, nextThread++);
          }
          return topics.get(identity);
        },
        known: (identity) => topics.get(identity),
        identityOf: (threadId) => [...topics].find(([, thread]) => thread === threadId)?.[0],
        status: async () => undefined,
        adopt: (identity, threadId) => {
          topics.set(identity, threadId);
        },
      };
      await server.close();
      await start(sandboxes(), {
        privateChatOpened: (userId) => opened.has(userId),
        sessionTopics,
        renameRunnerTopic: async (threadId, name) => {
          renamed.push({ threadId, name });
        },
        topicStatusDelayMs: 1,
      });
    });

    function inTopic(threadId: number, text: string): IncomingMessage {
      return {
        text,
        chat: { id: OWNER, type: "private", threadId },
        from: { id: OWNER, access: "owner" },
      };
    }

    it("has the owner's DM for its terminal, in a topic marked not connected yet", async () => {
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const identity = alice.reply.identity?.id as string;
      await vi.waitFor(() => expect(topics.get(identity)).toBeDefined());
      const threadId = topics.get(identity) as number;
      await vi.waitFor(() =>
        expect(renamed.some((r) => r.name.includes("Alice not connected yet"))).toBe(true),
      );
      // The owner's messages there are the owner's, to the session.
      await server.deliverMessage(inTopic(threadId, "are you alive?"));
      await vi.waitFor(() => expect(messages(alice.events)).toHaveLength(1));
      expect(messages(alice.events)[0]?.from.access).toBe("owner");
      // Its answers go there by default; not to Alice, whom the bot can't message yet.
      await alice.connection.request({ type: "send", sessionId: "a1", text: "alive" });
      expect(messenger.sent.at(-1)).toMatchObject({ chatId: OWNER, text: "alive" });
      expect(server.sandboxTerminal("a1")).toBeUndefined();
      // Bob, connected, has no topic of the owner's.
      const bob = await attach(sandboxSocket, "b1", { creator: BOB });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(topics.get(bob.reply.identity?.id as string)).toBeUndefined();
      expect(
        await refusal(
          bob.connection.request({ type: "send", sessionId: "b1", chatId: OWNER, text: "x" }),
        ),
      ).toBe("sandbox-refused");
    });

    it("gives a sandbox whose terminal is its creator's a topic for its requests to the owner (#407)", async () => {
      const front = await attach(ownerSocket, "front");
      const bob = await attach(sandboxSocket, "b1", { creator: BOB });
      const identity = bob.reply.identity?.id as string;
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(topics.get(identity)).toBeUndefined();
      expect(server.ownerWalledOff(identity)).toBe(true);
      // Its requests to the owner get a topic all the same...
      const threadId = await server.ownerTopicFor("b1");
      expect(threadId).toBeDefined();
      expect(topics.get(identity)).toBe(threadId);
      // ...but the owner's messages there still don't reach it.
      await server.deliverMessage(inTopic(threadId as number, "hello?"));
      await vi.waitFor(() => expect(messages(front.events)).toHaveLength(1));
      expect(messages(bob.events)).toHaveLength(0);
      // Nor does the sync take the topic as its terminal.
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(renamed.some((r) => r.threadId === threadId)).toBe(false);
    });

    it("moves to the creator when they open their chat; the owner is told once, the topic closed", async () => {
      const front = await attach(ownerSocket, "front");
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const identity = alice.reply.identity?.id as string;
      await vi.waitFor(() => expect(topics.get(identity)).toBeDefined());
      const threadId = topics.get(identity) as number;
      opened.add(ALICE);
      await server.privateChatOpened(ALICE);
      const told = messenger.sent.filter(
        (sent) => sent.chatId === OWNER && sent.text.includes("opened their private chat"),
      );
      expect(told).toHaveLength(1);
      expect(told[0]?.text).toContain("Its topic here is closed");
      await vi.waitFor(() =>
        expect(
          renamed.some((r) => r.threadId === threadId && r.name.includes("moved to Alice")),
        ).toBe(true),
      );
      expect(server.sandboxTerminal("a1")).toBe(ALICE);
      // The owner's messages in the old topic no longer reach the sandbox.
      await server.deliverMessage(inTopic(threadId, "still there?"));
      await vi.waitFor(() => expect(messages(front.events)).toHaveLength(1));
      expect(messages(alice.events)).toHaveLength(0);
      // Alice's DM is its terminal now; the owner's chat is closed to it.
      await server.deliverMessage(dm(ALICE, "hi"));
      await vi.waitFor(() => expect(messages(alice.events)).toHaveLength(1));
      expect(
        await refusal(
          alice.connection.request({ type: "send", sessionId: "a1", chatId: OWNER, text: "x" }),
        ),
      ).toBe("sandbox-refused");
    });

    it("gives a moved terminal's topic back to the owner when a reload turns on owner-terminal", async () => {
      await attach(ownerSocket, "front");
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const identity = alice.reply.identity?.id as string;
      await vi.waitFor(() => expect(topics.get(identity)).toBeDefined());
      const threadId = topics.get(identity) as number;
      opened.add(ALICE);
      await server.privateChatOpened(ALICE);
      await vi.waitFor(() =>
        expect(
          renamed.some((r) => r.threadId === threadId && r.name.includes("moved to Alice")),
        ).toBe(true),
      );
      server.setSandboxes(sandboxes({ ownerTerminal: true }));
      // At once, not at the next attach: the topic is the session's again, under its own name.
      await vi.waitFor(() =>
        expect(renamed.filter((r) => r.threadId === threadId).at(-1)?.name).toMatch(
          /^(?!.*(moved to|not connected)).+/,
        ),
      );
      await server.deliverMessage(inTopic(threadId, "back?"));
      await vi.waitFor(() => expect(messages(alice.events)).toHaveLength(1));
      expect(messages(alice.events)[0]?.from.access).toBe("owner");
    });

    it("keeps the topic with owner-terminal", async () => {
      await server.close();
      await start(sandboxes({ ownerTerminal: true }), {
        privateChatOpened: (userId) => opened.has(userId),
        sessionTopics: {
          enable: async () => true,
          ensure: async (identity) => {
            topics.set(identity, topics.get(identity) ?? 700);
            return topics.get(identity);
          },
          known: (identity) => topics.get(identity),
          identityOf: (threadId) => [...topics].find(([, thread]) => thread === threadId)?.[0],
          status: async () => undefined,
          adopt: () => {},
        },
      });
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      await vi.waitFor(() => expect(topics.size).toBe(1));
      opened.add(ALICE);
      await server.privateChatOpened(ALICE);
      expect(messenger.sent.at(-1)?.text).toContain("stays yours");
      await server.deliverMessage(inTopic(700, "still there?"));
      await vi.waitFor(() => expect(messages(alice.events)).toHaveLength(1));
    });
  });

  describe("health", () => {
    it("shows every sandbox session the config expects, the missing ones marked", async () => {
      const owner = await attach(ownerSocket, "front");
      const health = async () =>
        (await owner.connection.request({ type: "sessions", sessionId: "front" })).sandboxHealth;
      // No runner yet: everything is missing.
      expect(await health()).toEqual([
        expect.objectContaining({
          profile: "playground",
          creator: { id: ALICE, name: "Alice" },
          runner: false,
          attached: false,
          missing: "runner",
        }),
        expect.objectContaining({
          profile: "playground",
          creator: { id: BOB, name: "Bob" },
          missing: "runner",
        }),
        expect.objectContaining({ profile: "solo", session: "solo", missing: "runner" }),
      ]);
      // Alice's session is live; Bob's runner has none for him.
      const alice = await attach(sandboxSocket, "a1", { creator: ALICE });
      const runner = await runnerOf(sandboxSocket);
      await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "report", session: "a1", model: "claude-sonnet-4-5", restarts: 2 },
      });
      await runner.request({
        type: "sandbox-runner",
        sessionId: "runner",
        action: { kind: "report", session: "a1", turn: true },
      });
      await server.deliverMessage(dm(ALICE, "hi"));
      await vi.waitFor(() => expect(messages(alice.events)).toHaveLength(1));
      await alice.connection.request({ type: "send", sessionId: "a1", text: "hello" });
      const [aliceHealth, bobHealth] = (await health()) ?? [];
      expect(aliceHealth).toMatchObject({
        session: "a1",
        runner: true,
        attached: true,
        connected: true,
        model: "claude-sonnet-4-5",
        restarts: 2,
      });
      expect(aliceHealth?.missing).toBeUndefined();
      for (const at of [aliceHealth?.lastInAt, aliceHealth?.lastOutAt, aliceHealth?.lastTurnAt]) {
        expect(at).toBeGreaterThan(0);
      }
      expect(bobHealth).toMatchObject({ runner: true, attached: false, missing: "session" });
      // The owner's status says the same; a sandbox is told nothing of it.
      const { status } = await owner.connection.request({ type: "status", sessionId: "front" });
      expect(status?.sandboxHealth).toHaveLength(3);
      expect(
        (await alice.connection.request({ type: "sessions", sessionId: "a1" })).sandboxHealth,
      ).toBeUndefined();
    });
  });
});
