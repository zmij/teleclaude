import { describe, expect, it, vi } from "vitest";
import type { Reply } from "../shared/client.js";
import type { RequestBody, SessionEvent } from "../shared/protocol.js";
import type { OwnerMessage } from "./conversion.js";
import { type LinkConnection, SidecarLink } from "./link.js";

/** A sidecar connection, recorded. */
class FakeConnection implements LinkConnection {
  readonly requests: RequestBody[] = [];
  #events: ((event: SessionEvent) => void)[] = [];
  #closes: (() => void)[] = [];
  closed = false;

  constructor(readonly place: { chatId: number; threadId?: number }) {}

  async request(body: RequestBody): Promise<Reply> {
    this.requests.push(body);
    if (body.type === "wrap") {
      return { wrap: this.place };
    }
    if (body.type === "send") {
      return { sent: { messageIds: [this.requests.length] } } as Reply;
    }
    return {};
  }

  onEvent(listener: (event: SessionEvent) => void): void {
    this.#events.push(listener);
  }

  onClose(listener: () => void): void {
    this.#closes.push(listener);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const listener of this.#closes) {
      listener();
    }
  }

  emit(event: SessionEvent): void {
    for (const listener of this.#events) {
      listener(event);
    }
  }
}

function setup(place: { chatId: number; threadId?: number } = { chatId: 7 }) {
  const connections: FakeConnection[] = [];
  const messages: OwnerMessage[] = [];
  const stops: number[] = [];
  const logs: string[] = [];
  const link = new SidecarLink(
    {
      connect: async () => {
        const connection = new FakeConnection(place);
        connections.push(connection);
        return connection;
      },
      sleep: (ms, signal) =>
        new Promise((resolve) => {
          const timer = setTimeout(resolve, Math.min(ms, 5));
          signal.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          });
        }),
      log: (line) => logs.push(line),
      debug: () => {},
    },
    {
      name: "project",
      onMessage: (message) => messages.push(message),
      onDraftStopped: (draftId) => stops.push(draftId),
    },
  );
  const controller = new AbortController();
  const running = link.run(controller.signal);
  return { link, connections, messages, stops, logs, controller, running };
}

const message: OwnerMessage = {
  type: "message",
  text: "hi",
  chat: { id: 7, type: "private" },
  from: { id: 7 },
};

describe("SidecarLink", () => {
  it("wraps the session once its id is known, then passes the owner's messages on", async () => {
    const { link, connections, messages, controller, running } = setup();
    expect(connections).toHaveLength(0);
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(connections[0]?.requests[0]).toEqual({ type: "wrap", sessionId: "s1", name: "project" });
    connections[0]?.emit(message);
    connections[0]?.emit({ type: "attached" });
    expect(messages).toEqual([message]);
    controller.abort();
    await running;
  });

  it("sends to the owner's chat, in the session's topic when it has one", async () => {
    const { link, connections, controller, running } = setup({ chatId: 7, threadId: 9 });
    link.setSession("s1");
    const ids = await link.send("**hi**", { markdown: true, silent: true });
    expect(ids).toEqual([2]);
    expect(connections[0]?.requests[1]).toEqual({
      type: "send",
      sessionId: "s1",
      text: "**hi**",
      chatId: 7,
      threadId: 9,
      format: "markdown",
      silent: true,
    });
    await link.edit(2, "done");
    expect(connections[0]?.requests[2]).toEqual({
      type: "edit",
      sessionId: "s1",
      chatId: 7,
      messageId: 2,
      text: "done",
    });
    controller.abort();
    await running;
  });

  it("streams drafts with a Stop button, and passes Stop presses on", async () => {
    const { link, connections, stops, controller, running } = setup({ chatId: 7, threadId: 9 });
    // Not linked yet: a draft isn't worth waiting for, and isn't a failure.
    expect(await link.draft(5, "early")).toBe(true);
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(await link.draft(5, "Hi **there**")).toBe(true);
    expect(connections[0]?.requests[1]).toEqual({
      type: "draft",
      sessionId: "s1",
      draftId: 5,
      text: "Hi **there**",
      markdown: true,
      canStop: true,
    });
    connections[0]?.emit({ type: "draft-stopped", draftId: 5 });
    expect(stops).toEqual([5]);
    controller.abort();
    await running;
  });

  it("links again when the connection drops, and wraps a new session afresh", async () => {
    const { link, connections, controller, running } = setup();
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    connections[0]?.close();
    await vi.waitFor(() => expect(connections).toHaveLength(2));
    await vi.waitFor(() => expect(link.linked).toBe(true));
    link.setSession("s2");
    await vi.waitFor(() => expect(connections).toHaveLength(3));
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(connections[2]?.requests[0]).toEqual({ type: "wrap", sessionId: "s2", name: "project" });
    controller.abort();
    await running;
  });
});
