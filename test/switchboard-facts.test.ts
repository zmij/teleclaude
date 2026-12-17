import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Reply, SwitchboardConnection } from "../src/shared/client.js";
import type { InfoResult } from "../src/shared/protocol.js";
import type { PeriodicFacts } from "../src/shared/session-facts.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

const OWNER_CHAT = 1001;

class FakeMessenger implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

const BOT_INFO = { kind: "bot", info: { bot: "fake_bot", groups: [] } } as unknown as InfoResult;

const PERIODIC: PeriodicFacts = {
  load: { avg5: 1.5, cpus: 8, at: 1_000 },
  disk: { free: 10 * 2 ** 30, total: 100 * 2 ** 30, at: 1_000 },
};

describe("switchboard: session facts (docs/design/session-metadata.md)", () => {
  let dir: string;
  let socketPath: string;
  let server: SwitchboardServer;
  let store: MessageStore;
  const open: SwitchboardConnection[] = [];

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  /** A session's bridge, registered. */
  async function bridge(id: string): Promise<SwitchboardConnection> {
    const connection = await SwitchboardConnection.connect(socketPath);
    open.push(connection);
    await connection.request({ type: "register", sessionId: id, label: id });
    return connection;
  }

  async function attach(id: string, model?: string): Promise<string> {
    const reply = await ctl({
      type: "attach",
      sessionId: id,
      identity: {
        name: id,
        host: "box",
        facts: { os: "linux", arch: "x64", osVersion: "6.8.0", harness: "claude-code 2.1.341" },
      },
      ...(model !== undefined && { model }),
    });
    return reply.identity?.id ?? "";
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-facts-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    server = new SwitchboardServer({
      messenger: new FakeMessenger(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessions: store.sessions,
      describe: async () => BOT_INFO,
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

  it("keeps what a session reports on attach, with its model and how it connects", async () => {
    await bridge("alpha");
    const identity = await attach("alpha", "opus-x");
    const expected = {
      os: "linux",
      arch: "x64",
      osVersion: "6.8.0",
      harness: "claude-code 2.1.341",
      model: "opus-x",
      via: "local",
      reportedAt: expect.any(Number),
    };
    expect((await ctl({ type: "sessions", sessionId: "alpha" })).sessions?.[0]?.facts).toEqual(
      expected,
    );
    expect((await ctl({ type: "status", sessionId: "alpha" })).status?.facts).toEqual(expected);
    // Stored under its identity, the model as attribution knows it.
    expect(store.sessions.facts(identity)).toEqual(expected);
    await ctl({ type: "session-model", sessionId: "alpha", model: "sonnet-y" });
    expect(store.sessions.facts(identity)?.model).toBe("sonnet-y");
  });

  it("replaces the facts on each attach: a fact no longer reported is gone", async () => {
    await bridge("alpha");
    const identity = await attach("alpha");
    await ctl({ type: "detach", sessionId: "alpha" });
    await ctl({
      type: "attach",
      sessionId: "alpha",
      identity: { id: identity, name: "alpha", facts: { os: "darwin" } },
    });
    const facts = store.sessions.facts(identity);
    expect(facts?.os).toBe("darwin");
    expect(facts?.harness).toBeUndefined();
  });

  it("takes periodic facts from the session's own bridge, and stores them while attached", async () => {
    const connection = await bridge("alpha");
    // Before the attach: kept, then shown and stored with the attach.
    await connection.request({ type: "session-facts", sessionId: "alpha", facts: PERIODIC });
    const identity = await attach("alpha");
    expect(store.sessions.facts(identity)).toMatchObject(PERIODIC);
    // A later measurement replaces only what it carries.
    const dirSize = { bytes: 4096, complete: false, at: 2_000 };
    await connection.request({ type: "session-facts", sessionId: "alpha", facts: { dirSize } });
    const facts = (await ctl({ type: "status", sessionId: "alpha" })).status?.facts;
    expect(facts).toMatchObject({ ...PERIODIC, dirSize });
    expect(store.sessions.facts(identity)).toMatchObject({ ...PERIODIC, dirSize });
  });

  it("refuses periodic facts from anything but the session's bridge", async () => {
    await bridge("alpha");
    await attach("alpha");
    await expect(
      ctl({ type: "session-facts", sessionId: "alpha", facts: PERIODIC }),
    ).rejects.toMatchObject({ code: "not-registered" });
    const other = await bridge("beta");
    await expect(
      other.request({ type: "session-facts", sessionId: "alpha", facts: PERIODIC }),
    ).rejects.toMatchObject({ code: "not-registered" });
    expect((await ctl({ type: "status", sessionId: "alpha" })).status?.facts?.load).toBeUndefined();
  });

  it("adds the asking session's facts to info, and only for an attached session", async () => {
    await bridge("alpha");
    await attach("alpha");
    const reply = await ctl({ type: "info", sessionId: "alpha" });
    expect(reply.info).toEqual(BOT_INFO);
    expect(reply.sessionFacts).toMatchObject({ name: "alpha", facts: { os: "linux" } });
    const outside = await ctl({ type: "info", sessionId: "nobody" });
    expect(outside.info).toEqual(BOT_INFO);
    expect(outside.sessionFacts).toBeUndefined();
  });

  it("finds an identity's facts: the attached session's, else the stored ones", async () => {
    await bridge("alpha");
    const identity = await attach("alpha");
    expect(server.identityFacts(identity)).toMatchObject({
      name: "alpha",
      facts: { via: "local" },
    });
    await ctl({ type: "detach", sessionId: "alpha" });
    expect(server.identityFacts(identity)).toMatchObject({ name: "alpha", facts: { os: "linux" } });
    expect(server.identityFacts("unknown")).toBeUndefined();
  });
});
