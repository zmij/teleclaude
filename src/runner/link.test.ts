import { describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardError } from "../shared/client.js";
import type { RequestBody, SessionEvent } from "../shared/protocol.js";
import type { OwnerMessage } from "./conversion.js";
import { type LinkConnection, SwitchboardLink } from "./link.js";

/** A switchboard connection, recorded. */
class FakeConnection implements LinkConnection {
  readonly requests: RequestBody[] = [];
  #events: ((event: SessionEvent) => void)[] = [];
  #closes: (() => void)[] = [];
  closed = false;
  /** What `runner-check` answers: whether the session attached during the grace. */
  get attachedByCheck(): boolean {
    return this.place.attachedLater === true;
  }

  constructor(
    readonly place: {
      chatId: number;
      threadId?: number;
      attached?: boolean;
      attachedLater?: boolean;
    },
    /** Sends refused as "not attached" before one goes through (the session attaching late). */
    public refuseSends = 0,
  ) {}

  async request(body: RequestBody): Promise<Reply> {
    this.requests.push(body);
    if (body.type === "runner") {
      return { runner: this.place };
    }
    if (body.type === "runner-check") {
      return { attached: this.attachedByCheck };
    }
    if (body.type === "send") {
      if (this.refuseSends > 0) {
        this.refuseSends -= 1;
        throw new SwitchboardError("not-attached", "only the attached session can send");
      }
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

function setup(
  place: { chatId: number; threadId?: number; attached?: boolean; attachedLater?: boolean } = {
    chatId: 7,
  },
  refuseSends = 0,
  harness = false,
) {
  const connections: FakeConnection[] = [];
  const messages: OwnerMessage[] = [];
  const stops: number[] = [];
  const presses: SessionEvent[] = [];
  const logs: string[] = [];
  const link = new SwitchboardLink(
    {
      connect: async () => {
        const connection = new FakeConnection(place, refuseSends);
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
      onPress: (event) => presses.push(event),
      ...(harness && { harness }),
    },
  );
  const controller = new AbortController();
  const running = link.run(controller.signal);
  return { link, connections, messages, stops, presses, logs, controller, running };
}

const message: OwnerMessage = {
  type: "message",
  text: "hi",
  chat: { id: 7, type: "private" },
  from: { id: 7 },
};

describe("SwitchboardLink", () => {
  it("says in its runner request that it takes the harness commands, when it does", async () => {
    const { link, connections, controller, running } = setup({ chatId: 7 }, 0, true);
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(connections[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
      harness: true,
    });
    controller.abort();
    await running;
  });

  it("wraps the session once its id is known, then passes the owner's messages on", async () => {
    const { link, connections, messages, controller, running } = setup();
    expect(connections).toHaveLength(0);
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(connections[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
    });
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

  it("asks with owner-only buttons, passes presses on and keeps the topic's status", async () => {
    const { link, connections, presses, controller, running } = setup({ chatId: 7, threadId: 9 });
    link.setWaiting(true);
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    // Waiting before the link was up: said once linked.
    await vi.waitFor(() =>
      expect(connections[0]?.requests[1]).toEqual({
        type: "runner-status",
        sessionId: "s1",
        status: "waiting",
      }),
    );
    const buttons = [[{ text: "✅ Allow", label: "ask:1:allow" }]];
    await link.send("<b>Allow?</b>", { html: true, buttons });
    expect(connections[0]?.requests[2]).toEqual({
      type: "send",
      sessionId: "s1",
      text: "<b>Allow?</b>",
      chatId: 7,
      threadId: 9,
      format: "html",
      buttons,
      who: "owner",
    });
    await link.edit(3, "done", { html: true, removeButtons: true });
    expect(connections[0]?.requests[3]).toEqual({
      type: "edit",
      sessionId: "s1",
      chatId: 7,
      messageId: 3,
      text: "done",
      format: "html",
      removeButtons: true,
    });
    const press: SessionEvent = {
      type: "button-press",
      chatId: 7,
      messageId: 3,
      text: "✅ Allow",
      label: "ask:1:allow",
      user: { id: 7 },
    };
    connections[0]?.emit(press);
    expect(presses).toEqual([press]);
    link.setWaiting(false);
    link.setWaiting(false);
    await vi.waitFor(() =>
      expect(connections[0]?.requests.filter((r) => r.type === "runner-status")).toHaveLength(2),
    );
    expect(connections[0]?.requests.at(-1)).toEqual({
      type: "runner-status",
      sessionId: "s1",
      status: "online",
    });
    controller.abort();
    await running;
  });

  it("waits for the session to attach before a send goes through", async () => {
    const { link, connections, logs, controller, running } = setup({ chatId: 7 }, 2);
    link.setSession("s1");
    const sent = await link.send("↻ updated", { silent: true });
    expect(sent).toEqual([expect.any(Number)]);
    const sends = connections[0]?.requests.filter((r) => r.type === "send") ?? [];
    expect(sends).toHaveLength(3);
    expect(logs.filter((line) => line.includes("sending to the owner failed"))).toEqual([]);
    controller.abort();
    await running;
  });

  it("says when claude's session never attached after linking, once, and asks the switchboard to tell the owner", async () => {
    const { link, connections, logs, controller, running } = setup({ chatId: 7, attached: false });
    link.setSession("s1");
    await vi.waitFor(() =>
      expect(connections[0]?.requests.some((r) => r.type === "runner-check")).toBe(true),
    );
    expect(connections[0]?.requests.find((r) => r.type === "runner-check")).toEqual({
      type: "runner-check",
      sessionId: "s1",
      notify: true,
    });
    await vi.waitFor(() =>
      expect(logs).toContainEqual(expect.stringMatching(/has not attached to the bot/)),
    );
    // A reconnect of the same session doesn't tell again.
    connections[0]?.close();
    await vi.waitFor(() => expect(connections).toHaveLength(2));
    await vi.waitFor(() => expect(link.linked).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(connections[1]?.requests.some((r) => r.type === "runner-check")).toBe(false);
    controller.abort();
    await running;
  });

  it("stays quiet when the session attaches during the grace, or had already", async () => {
    const late = setup({ chatId: 7, attached: false, attachedLater: true });
    const connection = () => late.connections[0];
    late.link.setSession("s1");
    await vi.waitFor(() => expect(late.link.linked).toBe(true));
    await vi.waitFor(() =>
      expect(connection()?.requests.some((r) => r.type === "runner-check")).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(late.logs.filter((line) => line.includes("has not attached"))).toEqual([]);
    late.controller.abort();
    await late.running;

    const early = setup({ chatId: 7, attached: true });
    early.link.setSession("s1");
    await vi.waitFor(() => expect(early.link.linked).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(early.connections[0]?.requests.some((r) => r.type === "runner-check")).toBe(false);
    early.controller.abort();
    await early.running;
  });

  it("gives up on a send the switchboard keeps refusing as not attached", async () => {
    const { link, logs, controller, running } = setup({ chatId: 7 }, 1_000);
    link.setSession("s1");
    expect(await link.send("hello", {})).toBeUndefined();
    expect(logs).toContainEqual(expect.stringMatching(/sending to the owner failed/));
    controller.abort();
    await running;
  });

  it("reports the usage reading, again once linked (#225, step 6)", async () => {
    const { link, connections, controller, running } = setup({ chatId: 7 });
    const reading = {
      windows: [{ kind: "five_hour", percentUsed: 100, resetsAt: 1_800_000_000_000 }],
      limited: true,
      resetsAt: 1_800_000_000_000,
    };
    link.reportLimits(reading);
    link.setSession("s1");
    await vi.waitFor(() =>
      expect(connections[0]?.requests.find((r) => r.type === "limits")).toEqual({
        type: "limits",
        sessionId: "s1",
        ...reading,
      }),
    );
    link.reportLimits({ windows: [], limited: false });
    await vi.waitFor(() =>
      expect(connections[0]?.requests.at(-1)).toEqual({
        type: "limits",
        sessionId: "s1",
        windows: [],
        limited: false,
      }),
    );
    controller.abort();
    await running;
  });

  it("sends the session's h_ commands for the menu, again after a reconnect", async () => {
    const { link, connections, controller, running } = setup({ chatId: 7 }, 0, true);
    const menu = [{ command: "h_compact", description: "Free up context" }];
    link.reportMenu(menu);
    link.setSession("s1");
    const sent = (index: number) =>
      connections[index]?.requests.find((r) => r.type === "runner-commands");
    await vi.waitFor(() =>
      expect(sent(0)).toEqual({ type: "runner-commands", sessionId: "s1", commands: menu }),
    );
    connections[0]?.close();
    await vi.waitFor(() => expect(sent(1)).toEqual(sent(0)));
    link.reportMenu([]);
    await vi.waitFor(() =>
      expect(connections[1]?.requests.at(-1)).toEqual({
        type: "runner-commands",
        sessionId: "s1",
        commands: [],
      }),
    );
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
    expect(connections[2]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s2",
      name: "project",
    });
    controller.abort();
    await running;
  });

  it("starts what a spawn event asks for and answers on the same connection", async () => {
    const connections: FakeConnection[] = [];
    const asked: string[] = [];
    const link = new SwitchboardLink(
      {
        connect: async () => {
          const connection = new FakeConnection({ chatId: 7 });
          connections.push(connection);
          return connection;
        },
        sleep: async () => {},
        log: () => {},
        debug: () => {},
      },
      {
        name: "project",
        onMessage: () => {},
        onSpawn: async (event) => {
          asked.push(event.request);
          if (event.spec.name === "taken") {
            throw new Error("the name taken is taken here");
          }
          return { name: "fresh", folder: "/work/spawns/fresh", lifetime: "persistent" };
        },
      },
    );
    const controller = new AbortController();
    const running = link.run(controller.signal);
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    const spawn = (request: string, name: string): SessionEvent => ({
      type: "spawn",
      request,
      spec: { folder: { kind: "root" }, name },
      deadline: Date.now() + 30_000,
    });
    connections[0]?.emit(spawn("r1", "fresh"));
    connections[0]?.emit(spawn("r2", "taken"));
    await vi.waitFor(() =>
      expect(connections[0]?.requests.filter((r) => r.type === "spawn-answer")).toEqual([
        {
          type: "spawn-answer",
          sessionId: "s1",
          request: "r1",
          started: { name: "fresh", folder: "/work/spawns/fresh", lifetime: "persistent" },
        },
        {
          type: "spawn-answer",
          sessionId: "s1",
          request: "r2",
          error: "the name taken is taken here",
        },
      ]),
    );
    expect(asked).toEqual(["r1", "r2"]);
    controller.abort();
    await running;
  });

  it("carries its extension parts' channel and the spawn form's queries", async () => {
    const connections: FakeConnection[] = [];
    const heard: unknown[] = [];
    const link = new SwitchboardLink(
      {
        connect: async () => {
          const connection = new FakeConnection({ chatId: 7 });
          connections.push(connection);
          return connection;
        },
        sleep: async () => {},
        log: () => {},
        debug: () => {},
      },
      {
        name: "project",
        onMessage: () => {},
        onPartCall: async (event) =>
          event.method === "ping" ? { result: "pong" } : { error: "no", code: "unknown-method" },
        onPartEvent: (event) => heard.push(event.event),
        onSpawnQuery: async (event) => {
          if (event.query.what !== "options") {
            throw new Error("only options here");
          }
          return { kinds: [] };
        },
        onSpawnControl: async (event) => ({ ok: true, did: event.control.action }),
      },
    );
    // Not linked yet: a call is no-head at once.
    expect(await link.partCall("github", "open-items", {}, 1000)).toMatchObject({
      code: "no-head",
    });
    const controller = new AbortController();
    const running = link.run(controller.signal);
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    const connection = connections[0];
    const base = { extension: "github", input: null, bot: "tcldbot", deadline: Date.now() + 5000 };
    connection?.emit({ type: "part-call", call: "c1", method: "ping", ...base });
    connection?.emit({ type: "part-call", call: "c2", method: "other", ...base });
    connection?.emit({ type: "part-event", extension: "github", event: "hi", data: 1, bot: "b" });
    connection?.emit({
      type: "spawn-query",
      request: "q1",
      query: { what: "options" },
      deadline: 0,
    });
    connection?.emit({
      type: "spawn-query",
      request: "q2",
      query: { what: "resolve", extension: "github", kind: "worktree", option: "x" },
      deadline: 0,
    });
    connection?.emit({
      type: "spawn-control",
      request: "q3",
      control: { name: "fix", action: "stop" },
      deadline: 0,
    });
    await vi.waitFor(() =>
      expect(
        connection?.requests.filter(
          (r) => r.type === "part-call-answer" || r.type === "spawn-query-answer",
        ),
      ).toEqual([
        { type: "part-call-answer", sessionId: "s1", call: "c1", result: "pong" },
        {
          type: "part-call-answer",
          sessionId: "s1",
          call: "c2",
          error: "no",
          code: "unknown-method",
        },
        { type: "spawn-query-answer", sessionId: "s1", request: "q1", answer: { kinds: [] } },
        { type: "spawn-query-answer", sessionId: "s1", request: "q2", error: "only options here" },
        {
          type: "spawn-query-answer",
          sessionId: "s1",
          request: "q3",
          answer: { ok: true, did: "stop" },
        },
      ]),
    );
    expect(heard).toEqual(["hi"]);
    // A call over the link: an older switchboard that sends no answer is no-head.
    expect(await link.partCall("github", "open-items", { repo: "a/b" }, 1000)).toMatchObject({
      code: "no-head",
    });
    expect(connection?.requests.at(-1)).toMatchObject({
      type: "part-call",
      sessionId: "s1",
      extension: "github",
      method: "open-items",
      timeoutMs: 1000,
    });
    controller.abort();
    await running;
  });

  it("declares the spawn protocol, its runner parts and busy folders, and passes the others' on", async () => {
    const connections: FakeConnection[] = [];
    let seq = 1;
    const others: unknown[] = [];
    const link = new SwitchboardLink(
      {
        connect: async () => {
          const connection = new FakeConnection({ chatId: 7 });
          connections.push(connection);
          return connection;
        },
        sleep: async () => {},
        log: () => {},
        debug: () => {},
      },
      {
        name: "project",
        onMessage: () => {},
        spawnProtocol: 2,
        extensions: () => [{ name: "github", version: 1 }],
        busy: () => ({
          instance: "i1",
          runner: "project",
          seq,
          folders: [{ name: "project", folder: "/work/project" }],
        }),
        onBusy: (folders) => others.push(folders),
      },
    );
    const controller = new AbortController();
    const running = link.run(controller.signal);
    // Not linked yet: nothing to report on; the runner request carries it.
    link.reportBusy();
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(connections[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
      spawnProtocol: 2,
      extensions: [{ name: "github", version: 1 }],
      busy: {
        instance: "i1",
        runner: "project",
        seq: 1,
        folders: [{ name: "project", folder: "/work/project" }],
      },
    });
    seq = 2;
    link.reportBusy();
    await vi.waitFor(() =>
      expect(connections[0]?.requests.at(-1)).toMatchObject({
        type: "busy-folders",
        sessionId: "s1",
        busy: { seq: 2 },
      }),
    );
    connections[0]?.emit({
      type: "busy-folders",
      folders: [
        { name: "review", folder: "/work/review", runner: "other" },
        { name: "bad", folder: "relative", runner: "other" },
      ],
    });
    expect(others).toEqual([[{ name: "review", folder: "/work/review", runner: "other" }]]);
    controller.abort();
    await running;
  });

  it("tells the switchboard its models in the runner request, and again when they change", async () => {
    const connections: FakeConnection[] = [];
    let models = [{ provider: "anthropic", available: true, models: ["opus"] }];
    const link = new SwitchboardLink(
      {
        connect: async () => {
          const connection = new FakeConnection({ chatId: 7 });
          connections.push(connection);
          return connection;
        },
        sleep: async () => {},
        log: () => {},
        debug: () => {},
      },
      { name: "project", onMessage: () => {}, models: () => models },
    );
    const controller = new AbortController();
    const running = link.run(controller.signal);
    // Not linked yet: nothing to report on; the runner request carries it.
    link.reportModels();
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(connections[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
      models: [{ provider: "anthropic", available: true, models: ["opus"] }],
    });
    models = [{ provider: "anthropic", available: true, models: ["opus", "sonnet"] }];
    link.reportModels();
    await vi.waitFor(() =>
      expect(connections[0]?.requests.at(-1)).toEqual({
        type: "spawn-models",
        sessionId: "s1",
        models: [{ provider: "anthropic", available: true, models: ["opus", "sonnet"] }],
      }),
    );
    controller.abort();
    await running;
  });
});
