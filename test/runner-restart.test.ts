import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * The `runner_restart` tool's request (`runner-restart`): the switchboard carries it to the
 * runner of the session named, else the asker's own, as a `spawn-control` `restart-runner` on
 * that runner's link, and answers with what the runner did.
 */

const OWNER_CHAT = 1001;

class Quiet implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

type ControlEvent = Extract<SessionEvent, { type: "spawn-control" }>;

describe("runner-restart", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let server: SwitchboardServer;
  const open: SwitchboardConnection[] = [];

  async function connect(): Promise<SwitchboardConnection> {
    const connection = await SwitchboardConnection.connect(socketPath);
    open.push(connection);
    return connection;
  }

  async function attach(id: string): Promise<SwitchboardConnection> {
    const bridge = await connect();
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    await bridge.request({ type: "attach", sessionId: id, identity: { name: id } });
    return bridge;
  }

  /** A runner's link for a session it runs, taking spawn protocol `protocol`. */
  async function runnerOf(sessionId: string, protocol = 9) {
    const connection = await connect();
    const events: SessionEvent[] = [];
    connection.onEvent((event) => events.push(event));
    await connection.request({
      type: "runner",
      sessionId,
      name: sessionId,
      spawnProtocol: protocol,
    });
    return { connection, events, sessionId };
  }

  type Runner = Awaited<ReturnType<typeof runnerOf>>;

  const controlOf = (runner: Runner) =>
    vi.waitFor(() => {
      const found = runner.events.find((event) => event.type === "spawn-control");
      expect(found).toBeDefined();
      return found as ControlEvent;
    });

  async function answer(runner: Runner, event: ControlEvent, value: unknown): Promise<void> {
    await runner.connection.request({
      type: "spawn-query-answer",
      sessionId: runner.sessionId,
      request: event.request,
      answer: value,
    });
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

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-runner-restart-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      sessions: store.sessions,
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

  it("restarts the asking session's own runner once idle", async () => {
    const dev = await attach("dev");
    const runner = await runnerOf("dev");
    const asked = dev.request({ type: "runner-restart", sessionId: "dev", when: "idle" });
    const event = await controlOf(runner);
    expect(event.control).toEqual({
      name: "dev",
      action: "restart-runner",
      when: "idle",
      by: "session dev",
    });
    await answer(runner, event, { ok: true, restart: "later" });
    expect((await asked).runnerRestart).toEqual({
      runner: "dev",
      session: "dev",
      self: true,
      outcome: "later",
    });
  });

  it("restarts another session's runner now, and only that runner", async () => {
    const dev = await attach("dev");
    const own = await runnerOf("dev");
    await attach("ops");
    const other = await runnerOf("ops");
    const asked = dev.request({
      type: "runner-restart",
      sessionId: "dev",
      session: "ops",
      when: "now",
    });
    const event = await controlOf(other);
    expect(event.control).toMatchObject({ name: "ops", action: "restart-runner", when: "now" });
    await answer(other, event, { ok: true, restart: "now" });
    expect((await asked).runnerRestart).toEqual({
      runner: "ops",
      session: "ops",
      self: false,
      outcome: "now",
    });
    expect(own.events.some((e) => e.type === "spawn-control")).toBe(false);
  });

  it("passes on the runner's refusal", async () => {
    const dev = await attach("dev");
    const runner = await runnerOf("dev");
    const asked = refusal(dev.request({ type: "runner-restart", sessionId: "dev", when: "now" }));
    const event = await controlOf(runner);
    await answer(runner, event, { ok: false, reason: "this runner can't restart itself" });
    expect(await asked).toEqual({
      code: "runner-restart-failed",
      message: "this runner can't restart itself",
    });
  });

  it("answers clearly for an unknown session, one no runner runs, and an older runner", async () => {
    const dev = await attach("dev");
    const ask = (session?: string) =>
      refusal(
        dev.request({
          type: "runner-restart",
          sessionId: "dev",
          ...(session !== undefined && { session }),
          when: "idle",
        }),
      );
    const unknown = await ask("nobody");
    expect(unknown.code).toBe("runner-restart-failed");
    expect(unknown.message).toMatch(/^no session "nobody" on this bot/);
    expect(await ask()).toEqual({
      code: "runner-restart-failed",
      message: "dev is not run by a runner (teleclaude run), so there is no runner to restart",
    });
    await attach("old");
    const older = await runnerOf("old", 8);
    const old = await ask("old");
    expect(old.code).toBe("runner-restart-failed");
    expect(old.message).toMatch(/runs an older teleclaude.*\/restart_runner/);
    expect(older.events.some((e) => e.type === "spawn-control")).toBe(false);
  });

  it("is refused to a session that is not attached", async () => {
    const bridge = await connect();
    await bridge.request({ type: "register", sessionId: "loose", label: "loose" });
    expect(
      (await refusal(bridge.request({ type: "runner-restart", sessionId: "loose", when: "idle" })))
        .code,
    ).toBe("not-attached");
  });

  it("is listed to the owner's own sessions with the extension tools", async () => {
    const dev = await attach("dev");
    const listed = await dev.request({ type: "extensions", sessionId: "dev" });
    expect(listed.extensions?.ownerTools).toEqual(["runner_restart"]);
  });
});
