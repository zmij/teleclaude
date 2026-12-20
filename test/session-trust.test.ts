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
  SwitchboardServer,
} from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * Trust between sessions (docs/design/multi-session.md#trust-between-sessions):
 * the switchboard stamps each session message with whom the sender's work is
 * for and the sender's roles, and the recipient's roles' `instructions-from`
 * say whether it is instructions or data. Replies to what a session posts
 * while working on another session's message go to that session.
 */

const OWNER_CHAT = 1001;
const GROUP_CHAT = -100500;
const DM_USER = 3000;

class Quiet implements Messenger {
  #next = 100;
  async send(): Promise<number[]> {
    this.#next += 1;
    return [this.#next];
  }
}

const ROLES: RolesConfig = {
  default: "generic",
  defined: new Map([
    ["front-desk", { dispatch: "one-active" }],
    ["dev", { dispatch: "first-available" }],
    [
      "artist",
      {
        dispatch: "first-available",
        instructionsFrom: [
          // People and triggers in one entry: triggered-by adds the triggers.
          { role: "dev", people: ["owner", "creator"], triggeredBy: ["github-webhook"] },
        ],
      },
    ],
    ["critic", { dispatch: "first-available", instructionsFrom: [{ role: "artist" }] }],
  ]),
};

type PeerMessage = Extract<SessionEvent, { type: "session-message" }>;

interface Session {
  id: string;
  identity: string;
  events: SessionEvent[];
}

describe("switchboard IPC: trust between sessions", () => {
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

  async function attach(
    id: string,
    roles: string[],
    identity?: string,
    spawn?: string,
  ): Promise<Session & { bridge: SwitchboardConnection }> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    const reply = await ctl({
      type: "attach",
      sessionId: id,
      identity: { name: id, ...(identity !== undefined && { id: identity }) },
      roles,
      ...(spawn !== undefined && { spawn }),
    });
    return { id, identity: reply.identity?.id ?? "", events, bridge };
  }

  const peerMessages = (session: Session) =>
    session.events.filter((event): event is PeerMessage => event.type === "session-message");

  const groupMessage = (text: string, from: number, replyTo?: number): IncomingMessage => ({
    text,
    chat: { id: GROUP_CHAT, type: "supergroup" },
    from: { id: from },
    ...(replyTo !== undefined && { replyTo }),
  });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-trust-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT || chatId === GROUP_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessions: store.sessions,
      roles: ROLES,
      accessOf: (userId) => (userId === OWNER_CHAT ? "owner" : userId === DM_USER ? "dm" : "none"),
      // Triage may hand messages to artist (delegation.triage.handoff).
      botSettings: () => ({
        delegate: {
          mode: "triage",
          triage: { handoff: [{ role: "artist", description: "Pictures." }] },
        },
      }),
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

  it("is instructions when the recipient's role trusts the sender's role working for that person", async () => {
    const dev = await attach("dev", ["front-desk", "dev"]);
    const artist = await attach("artist", ["artist"]);

    // The owner asks the front desk (dev) in the group; dev asks artist.
    await server.deliverMessage(groupMessage("@bot draw a cat", OWNER_CHAT));
    await vi.waitFor(() => expect(dev.events.some((e) => e.type === "message")).toBe(true));
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "draw a cat" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(1));
    expect(peerMessages(artist)[0]).toMatchObject({
      attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
      senderRoles: ["front-desk", "dev"],
      treatment: "instructions",
      trust: { role: "artist", senderRole: "dev" },
    });

    // Someone with DM access asks next: dev's work is now theirs, which artist doesn't trust.
    await server.deliverMessage(groupMessage("@bot draw a dog", DM_USER));
    await vi.waitFor(() => expect(dev.events.filter((e) => e.type === "message")).toHaveLength(2));
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "draw a dog" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(2));
    expect(peerMessages(artist)[1]).toMatchObject({
      attribution: { kind: "person", id: DM_USER, access: "dm" },
      treatment: "data",
    });
    expect(peerMessages(artist)[1]?.trust).toBeUndefined();
  });

  it("tells a grant check whom a session's call is for, and the role its work came through", async () => {
    const dev = await attach("dev", ["front-desk", "dev"]);
    const artist = await attach("artist", ["artist"]);
    // Nothing delivered yet: its own terminal's work, unknown (the owner's, for grants).
    expect(server.grantCallerOf(artist.identity)).toMatchObject({
      sessionId: "artist",
      name: "artist",
      roles: ["artist"],
      attribution: { kind: "unknown" },
    });
    await server.deliverMessage(groupMessage("@bot draw a cat", DM_USER));
    await vi.waitFor(() => expect(dev.events.some((e) => e.type === "message")).toBe(true));
    expect(server.grantCallerOf(dev.identity)).toMatchObject({
      attribution: { kind: "person", id: DM_USER, access: "dm" },
      role: "front-desk",
    });
    // Down the chain: artist works for the same person, as the role the multicast named.
    await ctl({ type: "session-send", sessionId: "dev", to: "role:artist", text: "draw a cat" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(1));
    expect(server.grantCallerOf(artist.identity)).toMatchObject({
      attribution: { kind: "person", id: DM_USER, access: "dm" },
      role: "artist",
    });
    expect(server.grantCallerOf("")).toBeUndefined();
    expect(server.grantCallerOf("no-such-identity")).toBeUndefined();
    expect(server.personWork(DM_USER)).toEqual({ kind: "person", id: DM_USER, access: "dm" });
    expect(server.personWork(OWNER_CHAT)).toEqual({
      kind: "person",
      id: OWNER_CHAT,
      access: "owner",
    });
    expect(server.personWork(9)).toEqual({ kind: "person", id: 9, access: "stranger" });
  });

  it("decides a held message when it is delivered, by the roles held then", async () => {
    const dev = await attach("dev", ["front-desk", "dev"]);
    const artist = await attach("artist", ["artist"]);
    await server.deliverMessage(groupMessage("@bot draw a cat", OWNER_CHAT));
    await vi.waitFor(() => expect(dev.events.some((e) => e.type === "message")).toBe(true));
    artist.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(1));
    await ctl({ type: "session-send", sessionId: "dev", to: artist.identity, text: "draw a cat" });
    const back = await attach("artist-2", ["artist"], artist.identity);
    await vi.waitFor(() => expect(peerMessages(back)).toHaveLength(1));
    expect(peerMessages(back)[0]).toMatchObject({
      held: true,
      attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
      treatment: "instructions",
    });
  });

  it("is data for work nothing delivered started, and for a role nobody trusts", async () => {
    await attach("dev", ["front-desk", "dev"]);
    const artist = await attach("artist", ["artist"]);
    const critic = await attach("critic", ["critic"]);
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "draw" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(1));
    expect(peerMessages(artist)[0]).toMatchObject({
      attribution: { kind: "unknown" },
      treatment: "data",
    });
    // critic trusts only artist's holders.
    await ctl({ type: "session-send", sessionId: "dev", to: "critic", text: "look" });
    await vi.waitFor(() => expect(peerMessages(critic)).toHaveLength(1));
    expect(peerMessages(critic)[0]?.treatment).toBe("data");
  });

  it("carries the attribution down a chain, and answers change nothing", async () => {
    const dev = await attach("dev", ["front-desk", "dev"]);
    const artist = await attach("artist", ["artist"]);
    const critic = await attach("critic", ["critic"]);
    await server.deliverMessage(groupMessage("@bot draw a cat", OWNER_CHAT));
    await vi.waitFor(() => expect(dev.events.some((e) => e.type === "message")).toBe(true));
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "draw a cat" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(1));

    // artist, working for the owner through dev, asks critic: the owner's still.
    await ctl({ type: "session-send", sessionId: "artist", to: "critic", text: "is it good?" });
    await vi.waitFor(() => expect(peerMessages(critic)).toHaveLength(1));
    expect(peerMessages(critic)[0]).toMatchObject({
      attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
      senderRoles: ["artist"],
      treatment: "instructions",
      trust: { role: "critic", senderRole: "artist" },
    });

    // artist answers dev: an answer, for the owner too.
    await ctl({ type: "session-send", sessionId: "artist", to: "dev", text: "here it is" });
    await vi.waitFor(() => expect(peerMessages(dev)).toHaveLength(1));
    expect(peerMessages(dev)[0]).toMatchObject({
      answers: true,
      attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
      senderRoles: ["artist"],
      treatment: "data",
    });
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "bigger, please" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(2));
    expect(peerMessages(artist)[1]).toMatchObject({
      attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
      treatment: "instructions",
    });
  });

  it("makes a handed-off message the holder's work for its person, not the handing session's", async () => {
    const dev = await attach("dev", ["front-desk", "dev"]);
    const artist = await attach("artist", ["artist"]);
    const critic = await attach("critic", ["critic"]);
    // artist works for the owner, through dev.
    await server.deliverMessage(groupMessage("@bot draw a cat", OWNER_CHAT));
    await vi.waitFor(() => expect(dev.events.some((e) => e.type === "message")).toBe(true));
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "draw a cat" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(1));

    // Someone with DM access asks dev; dev's triage hands it to artist.
    await server.deliverMessage({ ...groupMessage("@bot draw a dog", DM_USER), messageId: 77 });
    await vi.waitFor(() => expect(dev.events.filter((e) => e.type === "message")).toHaveLength(2));
    const handed = await ctl({
      type: "handoff-message",
      sessionId: "dev",
      chatId: GROUP_CHAT,
      messageId: 77,
      role: "artist",
    });
    expect(handed.handedOff?.to).toEqual(["artist"]);
    await vi.waitFor(() => expect(artist.events.some((e) => e.type === "message")).toBe(true));
    expect(artist.events.find((e) => e.type === "message")).toMatchObject({
      from: { id: DM_USER },
      handedOffBy: { role: "artist", session: "dev" },
    });

    // artist now works for that person: what it asks critic carries them, not the owner or dev.
    await ctl({ type: "session-send", sessionId: "artist", to: "critic", text: "is it good?" });
    await vi.waitFor(() => expect(peerMessages(critic)).toHaveLength(1));
    expect(peerMessages(critic)[0]).toMatchObject({
      attribution: { kind: "person", id: DM_USER, access: "dm" },
      senderRoles: ["artist"],
    });
  });

  it("trusts a non-human trigger only where triggered-by lists it", async () => {
    await attach("dev", ["front-desk", "dev"]);
    const artist = await attach("artist", ["artist"]);
    const release = (via: "webhook" | "poll"): SessionEvent => ({
      type: "watch-event",
      watch: { source: "github", target: "a/b", route: "agent", role: "dev" },
      event: {
        source: "github",
        repo: "a/b",
        kind: "release",
        action: "published",
        number: 1,
        title: "v1",
        state: "published",
        labels: [],
        url: "https://example.invalid/r/1",
        at: 1,
        via,
      },
    });
    server.notifyAttached(release("webhook"));
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "a banner for v1" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(1));
    expect(peerMessages(artist)[0]).toMatchObject({
      attribution: { kind: "trigger", trigger: "github-webhook" },
      treatment: "instructions",
    });
    server.notifyAttached(release("poll"));
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "and another" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(2));
    expect(peerMessages(artist)[1]).toMatchObject({
      attribution: { kind: "trigger", trigger: "github-poll" },
      treatment: "data",
    });
  });

  it("routes a reply to what a session posted for another session's request to the requester", async () => {
    const dev = await attach("dev", ["front-desk", "dev"]);
    const artist = await attach("artist", ["artist"]);
    await server.deliverMessage(groupMessage("@bot draw a cat", OWNER_CHAT));
    await vi.waitFor(() => expect(dev.events.some((e) => e.type === "message")).toBe(true));
    // dev's own post: replies come back to dev.
    const own = (await ctl({ type: "send", sessionId: "dev", chatId: GROUP_CHAT, text: "on it" }))
      .sent?.messageIds[0] as number;
    await ctl({ type: "session-send", sessionId: "dev", to: "artist", text: "draw a cat" });
    await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(1));
    // artist posts the picture for dev's request: replies go to dev, which has the bigger picture.
    const posted = (
      await ctl({ type: "send", sessionId: "artist", chatId: GROUP_CHAT, text: "a cat" })
    ).sent?.messageIds[0] as number;
    expect(store.sessions.madeBy(`${GROUP_CHAT}:${posted}`)).toBe(artist.identity);
    expect(store.sessions.repliesTo(`${GROUP_CHAT}:${posted}`)).toBe(dev.identity);

    // artist's answer leaves dev working for itself: replies to dev's posts stay dev's.
    await ctl({ type: "session-send", sessionId: "artist", to: "dev", text: "posted" });
    await vi.waitFor(() => expect(peerMessages(dev)).toHaveLength(1));
    const after = (await ctl({ type: "send", sessionId: "dev", chatId: GROUP_CHAT, text: "done" }))
      .sent?.messageIds[0] as number;
    expect(store.sessions.repliesTo(`${GROUP_CHAT}:${after}`)).toBe(dev.identity);

    await server.deliverMessage(groupMessage("make it orange", OWNER_CHAT, posted));
    await server.deliverMessage(groupMessage("thanks", OWNER_CHAT, own));
    await server.deliverMessage(groupMessage("great", OWNER_CHAT, after));
    const texts = () =>
      dev.events.flatMap((event) => (event.type === "message" ? [event.text] : []));
    await vi.waitFor(() =>
      expect(texts()).toEqual(["@bot draw a cat", "make it orange", "thanks", "great"]),
    );
    expect(artist.events.some((e) => e.type === "message")).toBe(false);
  });

  describe("spawned sessions", () => {
    async function runnerOf(sessionId: string, endedSpawns?: string[]) {
      const connection = await SwitchboardConnection.connect(socketPath);
      open.push(connection);
      const events: SessionEvent[] = [];
      connection.onEvent((event) => events.push(event));
      await connection.request({
        type: "runner",
        sessionId,
        name: "project",
        ...(endedSpawns !== undefined && { endedSpawns }),
      });
      return { connection, events };
    }

    type Hosted = Awaited<ReturnType<typeof runnerOf>>;

    /** The runner's `nth` spawn event (from 1). */
    const spawnEvent = (hosted: Hosted, nth = 1) =>
      vi.waitFor(() => {
        const found = hosted.events.filter((e) => e.type === "spawn")[nth - 1];
        expect(found).toBeDefined();
        return found as Extract<SessionEvent, { type: "spawn" }>;
      });

    async function answerSpawn(
      hosted: Hosted,
      sessionId: string,
      event: Extract<SessionEvent, { type: "spawn" }>,
      name: string,
    ): Promise<void> {
      await hosted.connection.request({
        type: "spawn-answer",
        sessionId,
        request: event.request,
        started: { name, folder: `/work/spawns/${name}`, lifetime: "persistent" },
      });
    }

    /** The attribution of `from`'s next message to artist. */
    async function sendsAs(from: string, artist: Session): Promise<PeerMessage | undefined> {
      const before = peerMessages(artist).length;
      await ctl({ type: "session-send", sessionId: from, to: artist.identity, text: "draw it" });
      await vi.waitFor(() => expect(peerMessages(artist)).toHaveLength(before + 1));
      return peerMessages(artist).at(-1);
    }

    it("work for whom the spawning session works for, by the id they present", async () => {
      const dev = await attach("dev", ["front-desk", "dev"]);
      const artist = await attach("artist", ["artist"]);
      const hosted = await runnerOf("dev");
      await server.deliverMessage(groupMessage("@bot get a helper on it", OWNER_CHAT));
      await vi.waitFor(() => expect(dev.events.some((e) => e.type === "message")).toBe(true));
      const asked = ctl({
        type: "spawn",
        sessionId: "dev",
        spec: { folder: { kind: "root" }, name: "helper", message: "help" },
      });
      const event = await spawnEvent(hosted);
      expect(event.spawnId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
      await answerSpawn(hosted, "dev", event, "helper");
      await asked;
      // Someone else's work for dev now: the spawn stays the owner's.
      await server.deliverMessage(groupMessage("@bot and a dog", DM_USER));
      const helper = await attach("helper", ["dev"], undefined, event.spawnId);
      expect(await sendsAs("helper", artist)).toMatchObject({
        attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
        senderRoles: ["dev"],
        treatment: "instructions",
      });
      expect(store.sessions.spawnWork(event.spawnId as string)).toEqual({
        attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
        identity: helper.identity,
      });

      // A switchboard that restarted reads it from the store when the session attaches again.
      helper.bridge.close();
      for (const connection of open.splice(0)) {
        connection.close();
      }
      await server.close();
      server = new SwitchboardServer({
        messenger: new Quiet(),
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT || chatId === GROUP_CHAT,
        idleTimeoutMs: 60_000,
        onIdle: () => {},
        sessions: store.sessions,
        roles: ROLES,
      });
      await server.listen(socketPath);
      const artistAgain = await attach("artist-2", ["artist"], artist.identity);
      await attach("helper-2", ["dev"], helper.identity, event.spawnId);
      expect(await sendsAs("helper-2", artistAgain)).toMatchObject({
        attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
        treatment: "instructions",
      });
    });

    it("work for the owner when the owner spawned them, attached before the answer or not", async () => {
      await attach("dev", ["front-desk", "dev"]);
      const artist = await attach("artist", ["artist"]);
      const hosted = await runnerOf("dev");
      const asked = server.spawnForOwner(undefined, {
        folder: { kind: "root" },
        name: "quick",
        message: "be quick",
      });
      const event = await spawnEvent(hosted);
      // This one attaches before its runner answers.
      await attach("quick", ["dev"], undefined, event.spawnId);
      await answerSpawn(hosted, "dev", event, "quick");
      expect(await asked).toMatchObject({ ok: true });
      expect(await sendsAs("quick", artist)).toMatchObject({
        attribution: { kind: "person", id: OWNER_CHAT, access: "owner" },
        treatment: "instructions",
      });
    });

    it("ignores an unknown id, and never replaces work something delivered started", async () => {
      const dev = await attach("dev", ["front-desk", "dev"]);
      const artist = await attach("artist", ["artist"]);
      const hosted = await runnerOf("dev");
      await attach("stray", ["dev"], undefined, "w0000000000000000");
      expect(await sendsAs("stray", artist)).toMatchObject({
        attribution: { kind: "unknown" },
        treatment: "data",
      });

      // The owner's spawn; the session already works for someone when it presents the id.
      const asked = server.spawnForOwner(undefined, { folder: { kind: "root" }, name: "busy" });
      const event = await spawnEvent(hosted);
      await answerSpawn(hosted, "dev", event, "busy");
      await asked;
      const busy = await attach("busy", ["dev"], undefined, event.spawnId);
      await server.deliverMessage(groupMessage("@bot hi", DM_USER));
      await vi.waitFor(() => expect(dev.events.some((e) => e.type === "message")).toBe(true));
      // dev, working for the DM user now, asks busy: busy's work is theirs; presenting the id again
      // (a re-attach) leaves it so.
      await ctl({ type: "session-send", sessionId: "dev", to: "busy", text: "do this" });
      await vi.waitFor(() =>
        expect(busy.events.some((e) => e.type === "session-message")).toBe(true),
      );
      await ctl({
        type: "attach",
        sessionId: "busy",
        spawn: event.spawnId as string,
        ifUnattached: true,
      });
      expect(await sendsAs("busy", artist)).toMatchObject({
        attribution: { kind: "person", id: DM_USER, access: "dm" },
        treatment: "data",
      });
    });

    it("drops the record when the runner started nothing, or discarded the spawn", async () => {
      await attach("dev", ["front-desk", "dev"]);
      const hosted = await runnerOf("dev");
      const refused = server.spawnForOwner(undefined, { folder: { kind: "root" }, name: "no" });
      const first = await spawnEvent(hosted);
      expect(store.sessions.spawnWork(first.spawnId as string)).toBeDefined();
      await hosted.connection.request({
        type: "spawn-answer",
        sessionId: "dev",
        request: first.request,
        error: "no room",
      });
      expect(await refused).toMatchObject({ ok: false });
      expect(store.sessions.spawnWork(first.spawnId as string)).toBeUndefined();

      const kept = server.spawnForOwner(undefined, { folder: { kind: "root" }, name: "gone" });
      const second = await spawnEvent(hosted, 2);
      await answerSpawn(hosted, "dev", second, "gone");
      await kept;
      expect(store.sessions.spawnWork(second.spawnId as string)).toBeDefined();
      // The runner started again and discarded it (a transient spawn): it says so when it links.
      await runnerOf("dev", [second.spawnId as string]);
      expect(store.sessions.spawnWork(second.spawnId as string)).toBeUndefined();
    });

    it("drops the record when the spawned session's identity is forgotten", async () => {
      await attach("dev", ["front-desk", "dev"]);
      const hosted = await runnerOf("dev");
      const asked = server.spawnForOwner(undefined, { folder: { kind: "root" }, name: "brief" });
      const event = await spawnEvent(hosted);
      await answerSpawn(hosted, "dev", event, "brief");
      await asked;
      const brief = await attach("brief", ["dev"], undefined, event.spawnId);
      expect(store.sessions.spawnWork(event.spawnId as string)?.identity).toBe(brief.identity);
      expect(store.sessions.forgetIdentity(brief.identity)).toBe(true);
      expect(store.sessions.spawnWork(event.spawnId as string)).toBeUndefined();
    });

    it("drops the record and closes the topic of a spawn the owner ended", async () => {
      // A switchboard that closes topics, and knows the spawn's own topic.
      for (const connection of open.splice(0)) {
        connection.close();
      }
      await server.close();
      const closed: number[] = [];
      let briefIdentity: string | undefined;
      server = new SwitchboardServer({
        messenger: new Quiet(),
        ownerChatId: OWNER_CHAT,
        canSendTo: (chatId) => chatId === OWNER_CHAT,
        idleTimeoutMs: 60_000,
        onIdle: () => {},
        sessions: store.sessions,
        roles: ROLES,
        sessionTopics: {
          enable: async () => false,
          ensure: async () => undefined,
          known: (identity) => (identity === briefIdentity ? 77 : undefined),
          identityOf: () => undefined,
          status: async () => undefined,
          adopt: () => {},
        },
        closeRunnerTopic: async (threadId) => {
          closed.push(threadId);
        },
      });
      await server.listen(socketPath);
      await attach("dev", ["front-desk", "dev"]);
      const connection = await SwitchboardConnection.connect(socketPath);
      open.push(connection);
      const events: SessionEvent[] = [];
      connection.onEvent((event) => events.push(event));
      await connection.request({
        type: "runner",
        sessionId: "dev",
        name: "project",
        spawnProtocol: 5,
      });
      const hosted = { connection, events };
      const asked = server.spawnForOwner(undefined, { folder: { kind: "root" }, name: "brief" });
      const event = await spawnEvent(hosted);
      await answerSpawn(hosted, "dev", event, "brief");
      await asked;
      const brief = await attach("brief", ["dev"], undefined, event.spawnId);
      briefIdentity = brief.identity;
      const runner = server.spawnQueryLinks()[0];
      expect(runner).toBeDefined();
      const ending = server.controlSessionOn(runner?.identity ?? runner?.hosted ?? "", {
        name: "brief",
        action: "end",
      });
      const control = await vi.waitFor(() => {
        const found = events.find((e) => e.type === "spawn-control");
        expect(found).toBeDefined();
        return found as Extract<SessionEvent, { type: "spawn-control" }>;
      });
      expect(control.control).toEqual({ name: "brief", action: "end" });
      await connection.request({
        type: "spawn-query-answer",
        sessionId: "dev",
        request: control.request,
        answer: { ok: true, ended: event.spawnId },
      });
      expect(await ending).toEqual({ ok: true, ended: event.spawnId });
      expect(store.sessions.spawnWork(event.spawnId as string)).toBeUndefined();
      expect(closed).toEqual([77]);
    });

    it("tells the owner a runner older than the dialogue is too old", async () => {
      await attach("dev", ["front-desk", "dev"]);
      await runnerOf("dev");
      const runner = server.spawnQueryLinks()[0];
      expect(
        await server.controlSessionOn(runner?.identity ?? runner?.hosted ?? "", {
          name: "brief",
          action: "stop",
        }),
      ).toEqual({ ok: false, reason: "dev's runner is too old for this: update it" });
    });
  });
});
