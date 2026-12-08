import { mkdtemp, rm, stat } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SidecarConnection, SidecarError } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { NO_SESSION_REPLY, type OwnerChannel, SidecarServer } from "../src/sidecar/server.js";

/** Records what the sidecar sends to the Telegram owner. */
class FakeOwner implements OwnerChannel {
  readonly sent: string[] = [];
  failNext = false;

  async send(text: string): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("telegram is down");
    }
    this.sent.push(text);
  }
}

/** A simulated plugin instance: a registered bridge connection collecting events. */
interface Session {
  id: string;
  bridge: SidecarConnection;
  events: SessionEvent[];
}

describe("sidecar IPC with several sessions", () => {
  let dir: string;
  let socketPath: string;
  let owner: FakeOwner;
  let server: SidecarServer;
  let onIdle: () => void;
  const open: SidecarConnection[] = [];

  async function startServer(idleTimeoutMs = 60_000): Promise<void> {
    server = new SidecarServer({ owner, idleTimeoutMs, onIdle: () => onIdle() });
    await server.listen(socketPath);
  }

  async function session(id: string): Promise<Session> {
    const bridge = await SidecarConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return { id, bridge, events };
  }

  /** A one-shot ctl request on its own connection, as the plugin's commands do it. */
  async function ctl(body: Parameters<SidecarConnection["request"]>[0]): Promise<Reply> {
    const connection = await SidecarConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ipc-"));
    socketPath = path.join(dir, "bot.sock");
    owner = new FakeOwner();
    onIdle = () => {};
    await startServer();
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it.skipIf(process.platform === "win32")("creates a socket only its owner can use", async () => {
    expect((await stat(socketPath)).mode & 0o777).toBe(0o600);
  });

  it("delivers owner messages to the attached session only", async () => {
    const a = await session("a");
    const b = await session("b");

    await ctl({ type: "attach", sessionId: "a" });
    await server.deliverOwnerMessage("hello a");

    await vi.waitFor(() =>
      expect(a.events).toEqual([{ type: "attached" }, { type: "message", text: "hello a" }]),
    );
    expect(b.events).toEqual([]);
    expect(owner.sent).toEqual(["Attached to project-a."]);
  });

  it("transfers attachment without restarting anything", async () => {
    const a = await session("a");
    const b = await session("b");

    await ctl({ type: "attach", sessionId: "a" });
    await ctl({ type: "attach", sessionId: "b" });
    await server.deliverOwnerMessage("for b");

    await vi.waitFor(() =>
      expect(b.events).toEqual([{ type: "attached" }, { type: "message", text: "for b" }]),
    );
    expect(a.events).toEqual([
      { type: "attached" },
      { type: "detached", reason: "taken-over", by: "project-b" },
    ]);
    const status = await ctl({ type: "status", sessionId: "a" });
    expect(status.status).toEqual({
      registered: true,
      attached: false,
      attachedLabel: "project-b",
    });
  });

  it("lets only the attached session send, enforced by the sidecar", async () => {
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a" });

    await ctl({ type: "send", sessionId: "a", text: "reply from a" });
    await expect(ctl({ type: "send", sessionId: "b", text: "sneaky" })).rejects.toMatchObject({
      code: "not-attached",
    });
    expect(owner.sent).toEqual(["Attached to project-a.", "reply from a"]);
  });

  it("reports a failed send to the session", async () => {
    await session("a");
    await ctl({ type: "attach", sessionId: "a" });
    owner.failNext = true;

    await expect(ctl({ type: "send", sessionId: "a", text: "x" })).rejects.toMatchObject({
      code: "send-failed",
      message: "telegram is down",
    });
  });

  it("refuses to attach a session without a live bridge", async () => {
    const error = await ctl({ type: "attach", sessionId: "ghost" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SidecarError);
    expect(error).toMatchObject({ code: "not-registered" });
  });

  it("clears attachment when the attached session terminates, and tells the owner", async () => {
    const a = await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a" });

    a.bridge.close();
    await vi.waitFor(() => expect(owner.sent).toContain("project-a disconnected."));
    await server.deliverOwnerMessage("anyone there?");

    expect(owner.sent.at(-1)).toBe(NO_SESSION_REPLY);
    expect((await ctl({ type: "status", sessionId: "b" })).status?.attachedLabel).toBeUndefined();
  });

  it("keeps attachment when a detached session terminates", async () => {
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a" });

    b.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(1));
    await server.deliverOwnerMessage("still here");

    await vi.waitFor(() =>
      expect(a.events.at(-1)).toEqual({ type: "message", text: "still here" }),
    );
  });

  it("does not restore attachment when a session reconnects", async () => {
    const a = await session("a");
    await ctl({ type: "attach", sessionId: "a" });

    a.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(0));
    const again = await session("a");
    await server.deliverOwnerMessage("hello?");

    expect(owner.sent.at(-1)).toBe(NO_SESSION_REPLY);
    expect(again.events).toEqual([]);
  });

  it("answers the owner when no session is attached", async () => {
    await session("a");
    await server.deliverOwnerMessage("hi");
    expect(owner.sent).toEqual([NO_SESSION_REPLY]);
  });

  it("rejects malformed requests without dropping the connection", async () => {
    const connection = await SidecarConnection.connect(socketPath);
    open.push(connection);
    await expect(
      connection.request({ type: "attach", sessionId: "" } as never),
    ).rejects.toMatchObject({ code: "bad-request" });
    expect((await connection.request({ type: "status", sessionId: "a" })).status).toEqual({
      registered: false,
      attached: false,
    });
  });

  it("drops a connection that sends garbage", async () => {
    const raw = connect(socketPath);
    const closed = new Promise<void>((resolve) => raw.on("close", () => resolve()));
    raw.on("error", () => {});
    raw.write("this is not json\n");
    await closed;
  });

  it("goes idle only once no session is registered", async () => {
    await server.close();
    let idle = 0;
    onIdle = () => idle++;
    await startServer(50);

    const a = await session("a");
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(idle).toBe(0);

    a.bridge.close();
    await vi.waitFor(() => expect(idle).toBe(1), { timeout: 1000 });
  });

  it("goes idle when nobody registers after start", async () => {
    await server.close();
    let idle = 0;
    onIdle = () => idle++;
    await startServer(50);
    await vi.waitFor(() => expect(idle).toBe(1), { timeout: 1000 });
  });
});
