import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * A watch a session holds itself (an extension's event source naming an
 * identity, as the knowledge extension's concern watches do): its events go
 * to that session alone, and are held for it while it is away, never handed
 * to the front desk or another session.
 */

class Quiet implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

describe("switchboard: watch events for one session by its identity", () => {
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

  async function attach(id: string, identity?: string) {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    const reply = await ctl({
      type: "attach",
      sessionId: id,
      identity: { name: id, ...(identity !== undefined && { id: identity }) },
    });
    return { identity: reply.identity?.id ?? "", events };
  }

  const watchEvent = (identity: string, summary: string): SessionEvent => ({
    type: "watch-event",
    watch: { source: "concerns", target: `session:${identity}`, route: "agent", identity },
    event: { source: "concerns", target: `session:${identity}`, at: 1, summary },
  });

  const watchEvents = (events: SessionEvent[]) =>
    events.filter((event) => event.type === "watch-event");

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-watch-identity-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: 1001,
      canSendTo: () => true,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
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

  it("goes to that session alone, and waits for it while it is away", async () => {
    const front = await attach("front");
    const holder = await attach("holder");
    server.notifyAttached(watchEvent(holder.identity, "first"));
    await vi.waitFor(() => expect(watchEvents(holder.events)).toHaveLength(1));
    expect(watchEvents(front.events)).toHaveLength(0);

    await ctl({ type: "detach", sessionId: "holder" });
    server.notifyAttached(watchEvent(holder.identity, "while away"));
    // Held for the holder: the front desk never gets it.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(watchEvents(front.events)).toHaveLength(0);

    const back = await attach("holder-again", holder.identity);
    await vi.waitFor(() =>
      expect(JSON.stringify(watchEvents(back.events))).toContain("while away"),
    );
    expect(watchEvents(front.events)).toHaveLength(0);
  });
});
