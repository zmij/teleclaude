import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RunnerLinks } from "../src/runner/runner-link.js";
import { SwitchboardConnection } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import type { SpawnEvent } from "../src/shared/spawn.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";

const OWNER_CHAT = 1001;
const KEY = "runner:abcdefgh0123";

class Quiet implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

const capability = {
  capability: "images.generate" as const,
  provider: "codex",
  harness: "codex",
  plan: "chatgpt",
  models: [{ model: "gpt-image-2", edits: true, sizes: ["auto"] }],
  ready: { ok: true as const },
};
const FACTS = { runner: "0123456789abcdef", harnesses: ["codex"], capabilities: [capability] };
const busy = (instance: string, runner: string) => ({ instance, runner, seq: 1, folders: [] });

/** A runner's own link (`runner-link`): the runner process, with or without sessions. */
describe("a runner's own link", () => {
  let dir: string;
  let socketPath: string;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-runner-link-"));
    socketPath = path.join(dir, "bot.sock");
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
    });
    await server.listen(socketPath);
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function connect(): Promise<SwitchboardConnection> {
    const connection = await SwitchboardConnection.connect(socketPath);
    open.push(connection);
    return connection;
  }

  function nextEvent(connection: SwitchboardConnection, type: string): Promise<SessionEvent> {
    return new Promise((resolve) =>
      connection.onEvent((event) => {
        if (event.type === type) {
          resolve(event);
        }
      }),
    );
  }

  it("links a runner with no session: spawns, the spawn form and model calls reach it", async () => {
    const runner = await connect();
    await runner.request({
      type: "runner-link",
      sessionId: KEY,
      name: "home",
      spawnProtocol: 8,
      busy: busy("i-home", "home"),
      modelFacts: FACTS,
    });
    expect(server.spawnQueryLinks()).toMatchObject([
      { hosted: KEY, name: "home", spawnProtocol: 8 },
    ]);
    expect(server.spawnFormRunners(undefined).runners).toMatchObject([
      { hosted: KEY, name: "home", sessions: [] },
    ]);
    expect(server.servableModels()).toMatchObject([
      { runner: FACTS.runner, name: "home", link: { sessionId: KEY } },
    ]);
    // No session holds the menu's harness commands: the runner's own link takes none.
    expect(server.runnerCommandsOffered).toBe(false);

    const asked = server.spawnForOwner(undefined, { folder: { kind: "root" }, name: "fresh" });
    const event = (await nextEvent(runner, "spawn")) as SpawnEvent;
    expect(event.spec).toMatchObject({ name: "fresh" });
    await runner.request({
      type: "spawn-answer",
      sessionId: KEY,
      request: event.request,
      started: { name: "fresh", folder: "/w/spawns/fresh", lifetime: "persistent" },
    });
    expect(await asked).toMatchObject({ ok: true, spawn: { name: "fresh", runner: "home" } });

    runner.close();
    await vi.waitFor(() => expect(server.spawnQueryLinks()).toEqual([]));
  });

  it("counts a runner once beside its sessions' links, its own session's link speaking for it", async () => {
    const bridge = await connect();
    await bridge.request({ type: "register", sessionId: "a", label: "home" });
    await bridge.request({ type: "attach", sessionId: "a", identity: { name: "home" } });
    const own = await connect();
    await own.request({
      type: "runner-link",
      sessionId: KEY,
      name: "home",
      busy: busy("i-1", "home"),
    });
    const session = await connect();
    await session.request({
      type: "runner",
      sessionId: "a",
      name: "home",
      harness: true,
      busy: busy("i-1", "home"),
    });
    expect(server.spawnQueryLinks()).toMatchObject([{ hosted: "a" }]);
    // The only runner: a spawn goes without naming it.
    const asked = server.spawnForOwner(undefined, { folder: { kind: "root" }, name: "x" });
    const event = (await nextEvent(session, "spawn")) as SpawnEvent;
    await session.request({
      type: "spawn-answer",
      sessionId: "a",
      request: event.request,
      started: { name: "x", folder: "/w/x", lifetime: "persistent" },
    });
    expect(await asked).toMatchObject({ ok: true });

    // Its session gone, the runner's own link speaks for it again.
    session.close();
    await vi.waitFor(() => expect(server.spawnQueryLinks()).toMatchObject([{ hosted: KEY }]));
  });

  it("refuses a link key on a session's request, a session's id as a key, and a key another link holds", async () => {
    const runner = await connect();
    await expect(runner.request({ type: "runner", sessionId: KEY, name: "x" })).rejects.toThrow(
      /not a runner link's key/,
    );
    await expect(
      runner.request({ type: "runner-link", sessionId: "a", name: "x" }),
    ).rejects.toThrow(/runner:<id>/);
    await runner.request({ type: "runner-link", sessionId: KEY, name: "home" });
    const other = await connect();
    await expect(
      other.request({ type: "runner-link", sessionId: KEY, name: "home" }),
    ).rejects.toThrow(/another link holds/);
    // Its answers only on its own connection.
    await expect(
      other.request({ type: "model-capabilities", sessionId: KEY, facts: FACTS }),
    ).rejects.toThrow(/only the session's runner/);
  });

  it("is what a runner's RunnerLinks keeps: queries answered on it, linked again after a drop", async () => {
    const controller = new AbortController();
    const connections: SwitchboardConnection[] = [];
    const asked: unknown[] = [];
    const links = new RunnerLinks(
      {
        bots: [
          {
            connect: async () => {
              const connection = await connect();
              connections.push(connection);
              return connection;
            },
          },
        ],
        sleep: async () => {},
        log: () => {},
        debug: () => {},
      },
      {
        key: KEY,
        name: "home",
        spawnProtocol: 8,
        busy: () => busy("i-home", "home"),
        onSpawnQuery: async (event) => {
          asked.push(event.query);
          return {
            plans: [{ name: "sfp", provider: "claude", kind: "setup-token" }],
            warnings: [],
          };
        },
      },
    );
    const running = links.run(controller.signal);
    await vi.waitFor(() => expect(links.linked).toBe(true));
    const [link] = server.spawnQueryLinks();
    expect(link).toMatchObject({ hosted: KEY });
    if (link === undefined) {
      return;
    }
    expect(await server.spawnQueries.custodyPlans(link)).toMatchObject({
      plans: [{ name: "sfp" }],
    });
    expect(asked).toEqual([{ what: "custody-plans" }]);
    connections[0]?.close();
    await vi.waitFor(() => expect(connections).toHaveLength(2));
    await vi.waitFor(() => expect(links.linked).toBe(true));
    expect(server.spawnQueryLinks()).toMatchObject([{ hosted: KEY }]);
    controller.abort();
    await running;
  });
});
