import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BridgeOutput, runBridge } from "../src/bridge/bridge.js";
import { SidecarConnection } from "../src/shared/client.js";
import { SidecarServer } from "../src/sidecar/server.js";

const OWNER = 1;

describe("bridge", () => {
  let dir: string;
  let socketPath: string;
  let server: SidecarServer | undefined;
  let controller: AbortController;
  let outputs: BridgeOutput[];
  let done: Promise<void>;

  async function startServer(): Promise<SidecarServer> {
    const started = new SidecarServer({
      messenger: { send: async () => [] },
      ownerChatId: OWNER,
      canSendTo: () => true,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
    });
    await started.listen(socketPath);
    server = started;
    return started;
  }

  function startBridge(): void {
    done = runBridge({
      bot: "test_bot",
      sessionId: "s1",
      label: "project",
      connect: () => SidecarConnection.connect(socketPath),
      emit: (output) => outputs.push(output),
      retryDelaysMs: [20, 40],
      signal: controller.signal,
    });
  }

  async function ctl(type: "attach" | "status") {
    const connection = await SidecarConnection.connect(socketPath);
    try {
      return await connection.request({ type, sessionId: "s1" });
    } finally {
      connection.close();
    }
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-bridge-"));
    socketPath = path.join(dir, "bot.sock");
    controller = new AbortController();
    outputs = [];
  });

  afterEach(async () => {
    controller.abort();
    await done;
    await server?.close();
    server = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("registers the session and forwards sidecar events", async () => {
    await startServer();
    startBridge();
    await vi.waitFor(() =>
      expect(outputs).toEqual([{ type: "ready", bot: "test_bot", reconnect: false }]),
    );

    await ctl("attach");
    await vi.waitFor(() =>
      expect(outputs).toContainEqual({ type: "event", event: { type: "attached" } }),
    );
    // The first session to attach is told it holds the front desk.
    await vi.waitFor(() =>
      expect(outputs.at(-1)).toMatchObject({
        type: "event",
        event: { type: "front-desk", front: true, reason: "the first session attached" },
      }),
    );
  });

  it("keeps retrying until a sidecar appears, reporting the failure once", async () => {
    startBridge();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(outputs.filter((o) => o.type === "error")).toHaveLength(1);

    await startServer();
    await vi.waitFor(() => expect(outputs.at(-1)).toMatchObject({ type: "ready" }));
  });

  it("reconnects after the sidecar restarts, without re-attaching", async () => {
    const first = await startServer();
    startBridge();
    await vi.waitFor(() => expect(outputs.at(-1)).toMatchObject({ type: "ready" }));
    await ctl("attach");

    await first.close();
    await vi.waitFor(() => expect(outputs).toContainEqual({ type: "sidecar-lost" }));
    await startServer();

    await vi.waitFor(() =>
      expect(outputs.at(-1)).toEqual({ type: "ready", bot: "test_bot", reconnect: true }),
    );
    expect((await ctl("status")).status).toMatchObject({ registered: true, attached: false });
  });

  it("stops when aborted", async () => {
    await startServer();
    startBridge();
    await vi.waitFor(() => expect(outputs.at(-1)).toMatchObject({ type: "ready" }));
    controller.abort();
    await done;
    await vi.waitFor(() => expect(server?.sessions).toBe(0));
  });
});
