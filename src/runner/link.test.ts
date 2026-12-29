import { describe, expect, it, vi } from "vitest";
import { attachClaude, feed } from "../../test/fixtures/claude-session.js";
import { type Reply, SwitchboardError } from "../shared/client.js";
import type { ModelFacts } from "../shared/model-calls.js";
import type { RequestBody, SessionEvent } from "../shared/protocol.js";
import type { ButtonPressEvent } from "./asks.js";
import { Conversation, type OwnerMessage } from "./conversion.js";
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
    if (body.type === "queue" && body.action === "release") {
      // Released, but for message 13 (cancelled meanwhile).
      return {
        queue: { released: body.messages.filter((ref) => ref.messageId !== 13) },
      } as Reply;
    }
    if (body.type === "upload") {
      return { transfer: { id: "up1", size: body.data.length } };
    }
    if (body.type === "transcribe") {
      return { transcript: { text: `said in chat ${this.place.chatId}` } } as Reply;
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
  identity?: (bot: string | undefined) => Promise<string | undefined>,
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
      ...(identity !== undefined && { identity }),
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
      placeEvents: true,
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
      placeEvents: true,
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

  it("sends a file as contents to the owner's chat (a shell command's output)", async () => {
    const { link, connections, controller, running } = setup({ chatId: 7, threadId: 9 });
    link.setSession("s1");
    expect(await link.sendFile("shell-1.txt", Buffer.from("output"), "$ ls")).toBe(true);
    expect(connections[0]?.requests.slice(1)).toEqual([
      {
        type: "upload",
        sessionId: "s1",
        name: "shell-1.txt",
        data: Buffer.from("output").toString("base64"),
      },
      {
        type: "send-media",
        sessionId: "s1",
        files: [{ upload: "up1", kind: "document" }],
        caption: "$ ls",
        chatId: 7,
        threadId: 9,
        silent: true,
      },
    ]);
    controller.abort();
    await running;
  });

  it("names the session's identity on the bot when it links, and moves where the switchboard says", async () => {
    const asked: (string | undefined)[] = [];
    const identity = "01a28ec4-2e0e-7934-9ac5-77b979251f4b";
    const { link, connections, controller, running } = setup(
      { chatId: 7, threadId: 9 },
      0,
      false,
      async (bot) => {
        asked.push(bot);
        return identity;
      },
    );
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(asked).toEqual([undefined]);
    expect(connections[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
      identity,
      placeEvents: true,
    });
    // Its session attached under an identity with a topic of its own: the runner moves there.
    connections[0]?.emit({ type: "runner-place", chatId: 7, threadId: 12 });
    await link.send("hi", {});
    expect(connections[0]?.requests.at(-1)).toMatchObject({
      type: "send",
      chatId: 7,
      threadId: 12,
    });
    controller.abort();
    await running;
  });

  it("links without an identity when reading it fails", async () => {
    const { link, connections, controller, running } = setup({ chatId: 7 }, 0, false, async () => {
      throw new Error("unreadable");
    });
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(connections[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
      placeEvents: true,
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

  it("names its messages with buttons again when it links again", async () => {
    const { link, connections, controller, running } = setup({ chatId: 7 });
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    expect(connections[0]?.requests[0]).not.toHaveProperty("buttons");
    const asked = await link.send("Allow?", {
      html: true,
      buttons: [[{ text: "✅ Allow", label: "ask:1:allow" }]],
    });
    await link.send("plain", {});
    // The switchboard restarted (or the link dropped): the question's presses come back here.
    connections[0]?.close();
    await vi.waitFor(() => expect(connections).toHaveLength(2));
    await vi.waitFor(() => expect(connections[1]?.requests[0]?.type).toBe("runner"));
    expect(connections[1]?.requests[0]).toMatchObject({ type: "runner", buttons: asked });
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
      placeEvents: true,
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
      placeEvents: true,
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
      placeEvents: true,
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

  it("tells the switchboard its model tools in the runner request, and again when they change", async () => {
    const connections: FakeConnection[] = [];
    const runner = "0123456789abcdef";
    let facts: ModelFacts | undefined;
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
      { name: "project", onMessage: () => {}, modelFacts: () => facts },
    );
    const controller = new AbortController();
    const running = link.run(controller.signal);
    link.setSession("s1");
    await vi.waitFor(() => expect(link.linked).toBe(true));
    // Not checked yet: the claim carries none.
    expect(connections[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
      placeEvents: true,
    });
    facts = { runner, harnesses: [], capabilities: [] };
    link.reportModelFacts();
    await vi.waitFor(() =>
      expect(connections[0]?.requests.at(-1)).toEqual({
        type: "model-capabilities",
        sessionId: "s1",
        facts: { runner, harnesses: [], capabilities: [] },
      }),
    );
    controller.abort();
    await running;
  });
});

/** A runner attached to two bots: its own (chat 7, topic 9) and other_bot (chat 8, topic 4). */
function setupTerminals(
  options: {
    otherDrafts?: boolean;
    /** `runner: typing:` of the own bot and of other_bot. */
    ownTyping?: boolean;
    otherTyping?: boolean;
    /** The own bot's sends refused (as not attached) this many times. */
    ownRefuses?: number;
    /** other_bot's switchboard never answers the connection. */
    otherHangs?: boolean;
  } = {},
) {
  const own: FakeConnection[] = [];
  const other: FakeConnection[] = [];
  const messages: OwnerMessage[] = [];
  const presses: SessionEvent[] = [];
  const actions: unknown[][] = [];
  const clock = { now: 1_000 };
  const link = new SwitchboardLink(
    {
      connect: async () => {
        const connection = new FakeConnection({ chatId: 7, threadId: 9 }, options.ownRefuses);
        own.push(connection);
        return connection;
      },
      others: [
        {
          bot: "other_bot",
          connect: async () => {
            if (options.otherHangs === true) {
              return new Promise<never>(() => {});
            }
            const connection = new FakeConnection({ chatId: 8, threadId: 4 });
            other.push(connection);
            return connection;
          },
          drafts: options.otherDrafts ?? true,
          ...(options.otherTyping !== undefined && { typing: options.otherTyping }),
        },
      ],
      now: () => clock.now,
      // A wait for the link never ends by itself: only a link coming up ends it.
      sleep: (ms, signal) =>
        new Promise((resolve) => {
          const timer = setTimeout(resolve, ms >= 30_000 ? 60_000 : Math.min(ms, 5));
          signal.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          });
        }),
      log: () => {},
      debug: () => {},
    },
    {
      name: "project",
      ...(options.ownTyping !== undefined && { typing: options.ownTyping }),
      onMessage: (message) => messages.push(message),
      onPress: (event) => presses.push(event),
      onQueueAction: (...args) => actions.push(args),
    },
  );
  const controller = new AbortController();
  const running = link.run(controller.signal);
  return { link, own, other, messages, presses, actions, clock, controller, running };
}

const sendsOf = (connection: FakeConnection | undefined) =>
  connection?.requests.filter((r) => r.type === "send" || r.type === "edit") ?? [];

describe("SwitchboardLink with several bots (#287)", () => {
  it("is the terminal in every bot's owner chat; another bot's messages say which", async () => {
    const { link, own, other, messages, actions, controller, running } = setupTerminals();
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests[0]?.type).toBe("runner"));
    expect(own[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
      placeEvents: true,
    });
    expect(other[0]?.requests[0]).toEqual({
      type: "runner",
      sessionId: "s1",
      name: "project",
      placeEvents: true,
    });
    own[0]?.emit(message);
    other[0]?.emit({ ...message, chat: { id: 8, type: "private" }, messageId: 5 });
    other[0]?.emit({ type: "queue-action", action: "cancel", chatId: 8, messageId: 5 });
    expect(messages).toEqual([
      message,
      { ...message, chat: { id: 8, type: "private" }, messageId: 5, bot: "other_bot" },
    ]);
    expect(actions).toEqual([["cancel", 8, 5, "other_bot"]]);
    controller.abort();
    await running;
  });

  it("puts a prompt in every chat; a press under either copy names the lead's message, and an edit reaches both", async () => {
    const { link, own, other, presses, controller, running } = setupTerminals();
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests).toHaveLength(1));
    const buttons = [[{ text: "✅ Allow", label: "ask:1:allow" }]];
    const ids = await link.send("Allow?", { html: true, buttons });
    expect(ids).toEqual([2]);
    await vi.waitFor(() => expect(sendsOf(other[0])).toHaveLength(1));
    expect(sendsOf(other[0])[0]).toEqual({
      type: "send",
      sessionId: "s1",
      text: "Allow?",
      chatId: 8,
      threadId: 4,
      format: "html",
      buttons,
      who: "owner",
    });
    // other_bot's copy is its message 2 too; told apart by the connection it came on.
    other[0]?.emit({
      type: "button-press",
      chatId: 8,
      messageId: 2,
      text: "✅ Allow",
      label: "ask:1:allow",
      user: { id: 8 },
    });
    // A press under a message it no longer knows names none.
    other[0]?.emit({
      type: "button-press",
      chatId: 8,
      messageId: 99,
      text: "⏳",
      label: "stall:1:wait",
      user: { id: 8 },
    });
    expect(presses.map((press) => (press as { messageId: number }).messageId)).toEqual([2, 0]);
    // The first answer decides: the prompt shows it, without buttons, in both chats.
    await link.edit(2, "✅ Allowed", { html: true, removeButtons: true });
    await vi.waitFor(() => expect(sendsOf(other[0])).toHaveLength(2));
    for (const [connection, chatId] of [
      [own[0], 7],
      [other[0], 8],
    ] as const) {
      expect(sendsOf(connection).at(-1)).toEqual({
        type: "edit",
        sessionId: "s1",
        chatId,
        messageId: 2,
        text: "✅ Allowed",
        format: "html",
        removeButtons: true,
      });
    }
    controller.abort();
    await running;
  });

  it("keeps each copy's own ids for edits", async () => {
    const { link, own, other, controller, running } = setupTerminals();
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests).toHaveLength(1));
    // Something only the own bot's chat gets moves its ids ahead of other_bot's.
    await link.send("↻ updated", { own: true });
    const ids = await link.send("progress", {});
    expect(ids).toEqual([3]);
    await vi.waitFor(() => expect(sendsOf(other[0])).toHaveLength(1));
    await link.edit(3, "progress, done");
    await vi.waitFor(() => expect(sendsOf(other[0])).toHaveLength(2));
    expect(sendsOf(own[0]).map((r) => r.text)).toEqual(["↻ updated", "progress", "progress, done"]);
    expect(sendsOf(other[0])).toEqual([
      expect.objectContaining({ type: "send", text: "progress" }),
      expect.objectContaining({ type: "edit", messageId: 2, text: "progress, done" }),
    ]);
    controller.abort();
    await running;
  });

  it("doesn't hold the own bot's chat up for a bot whose switchboard doesn't answer", async () => {
    const { link, own, controller } = setupTerminals({ otherHangs: true });
    link.setSession("s1");
    expect(await link.send("hi", {})).toEqual([2]);
    await link.edit(2, "hi again");
    expect(sendsOf(own[0])).toHaveLength(2);
    // other_bot's loop still waits on its connection: not awaited.
    controller.abort();
  });

  it("leads with another bot's copy when the own bot's chat doesn't take a message", async () => {
    const { link, own, other, presses, controller, running } = setupTerminals({
      ownRefuses: 100,
    });
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests).toHaveLength(1));
    const ids = await link.send("Allow?", {});
    expect(ids).toEqual([-1]);
    other[0]?.emit({
      type: "button-press",
      chatId: 8,
      messageId: 2,
      text: "✅ Allow",
      label: "ask:1:allow",
      user: { id: 8 },
    });
    expect(presses).toEqual([expect.objectContaining({ messageId: -1 })]);
    await link.edit(-1, "✅ Allowed", { removeButtons: true });
    await vi.waitFor(() =>
      expect(sendsOf(other[0]).at(-1)).toEqual(
        expect.objectContaining({ type: "edit", messageId: 2, removeButtons: true }),
      ),
    );
    expect(own[0]?.requests.some((r) => r.type === "edit")).toBe(false);
    controller.abort();
    await running;
  });

  it("drafts where the bot takes them, and shows typing… where it doesn't", async () => {
    const { link, own, other, clock, controller, running } = setupTerminals({
      otherDrafts: false,
    });
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests).toHaveLength(1));
    expect(await link.draft(5, "Hi")).toBe(true);
    expect(await link.draft(5, "Hi there")).toBe(true);
    clock.now += 5_000;
    expect(await link.draft(5, "Hi there, owner")).toBe(true);
    expect(own[0]?.requests.filter((r) => r.type === "draft")).toHaveLength(3);
    expect(other[0]?.requests.slice(1)).toEqual([
      {
        type: "chat-action",
        sessionId: "s1",
        chatId: 8,
        threadId: 4,
        action: "typing",
        durationMs: 60_000,
      },
      expect.objectContaining({ type: "chat-action" }),
    ]);
    controller.abort();
    await running;
  });

  it('never shows "typing…" in a chat whose bot has runner: typing: false', async () => {
    const { link, own, other, controller, running } = setupTerminals({
      ownTyping: false,
      otherDrafts: false,
    });
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests).toHaveLength(1));
    await link.typing();
    // other_bot takes no drafts: "typing…" there in their place; the own bot's chat: nothing.
    expect(await link.draft(5, "Hi")).toBe(true);
    expect(own[0]?.requests.some((r) => r.type === "chat-action")).toBe(false);
    expect(other[0]?.requests.filter((r) => r.type === "chat-action")).toHaveLength(2);
    controller.abort();
    await running;
  });

  it('shows no "typing…" in place of drafts where the bot turned it off', async () => {
    const { link, other, controller, running } = setupTerminals({
      otherDrafts: false,
      otherTyping: false,
    });
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests).toHaveLength(1));
    await link.typing();
    await link.draft(5, "Hi");
    expect(other[0]?.requests.some((r) => r.type === "chat-action")).toBe(false);
    controller.abort();
    await running;
  });

  it("asks each bot's switchboard about the owner's messages from its own chat", async () => {
    const { link, own, other, controller, running } = setupTerminals();
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests).toHaveLength(1));
    expect(await link.transcribe(5, "other_bot")).toBe("said in chat 8");
    expect(await link.transcribe(5)).toBe("said in chat 7");
    expect(await link.transcribe(5, "unknown_bot")).toBeUndefined();
    await link.queueHold({ chatId: 8, messageId: 12, bot: "other_bot" });
    expect(other[0]?.requests.at(-1)).toEqual({
      type: "queue",
      sessionId: "s1",
      action: "hold",
      messages: [{ chatId: 8, messageId: 12 }],
    });
    const released = await link.queueRelease([
      { chatId: 7, messageId: 12 },
      { chatId: 8, messageId: 13, bot: "other_bot" },
      { chatId: 8, messageId: 14, bot: "other_bot" },
    ]);
    expect(released).toEqual([
      { chatId: 7, messageId: 12 },
      { chatId: 8, messageId: 14, bot: "other_bot" },
    ]);
    expect(own[0]?.requests.at(-1)).toEqual(
      expect.objectContaining({ type: "queue", messages: [{ chatId: 7, messageId: 12 }] }),
    );
    controller.abort();
    await running;
  });

  it("lets the first answer to a permission, from either chat, decide, and shows it in both", async () => {
    const { link, own, other, presses, controller, running } = setupTerminals();
    const stdin: string[] = [];
    const conversation = new Conversation(
      {
        out: link,
        now: () => 0,
        setTimer: () => ({ cancel() {} }),
        log: () => {},
        debug: () => {},
      },
      { progress: "none", drafts: false },
    );
    attachClaude(conversation, (line) => stdin.push(line), { connecting: false });
    link.setSession("s1");
    await vi.waitFor(() => expect(other[0]?.requests).toHaveLength(1));
    feed(conversation, {
      type: "control_request",
      request_id: "r1",
      request: {
        subtype: "can_use_tool",
        tool_name: "Bash",
        input: { command: "make" },
        tool_use_id: "t1",
      },
    });
    await conversation.settled();
    await vi.waitFor(() => expect(sendsOf(other[0])).toHaveLength(1));
    const buttons = (r: RequestBody | undefined) =>
      (r as { buttons?: unknown } | undefined)?.buttons;
    expect(buttons(sendsOf(other[0])[0])).toEqual([
      [
        { text: "✅ Allow", label: "ask:1:allow" },
        { text: "❌ Deny", label: "ask:1:deny" },
      ],
    ]);
    expect(buttons(sendsOf(own[0])[0])).toEqual(buttons(sendsOf(other[0])[0]));
    // Allowed in other_bot's chat: its copy is its message 2.
    other[0]?.emit({
      type: "button-press",
      chatId: 8,
      messageId: 2,
      text: "✅ Allow",
      label: "ask:1:allow",
      user: { id: 8 },
    });
    for (const event of presses) {
      conversation.onButtonPress(event as ButtonPressEvent);
    }
    await conversation.settled();
    const answers = stdin.map((line) => JSON.parse(line) as { type: string; response?: unknown });
    expect(answers.filter((line) => line.type === "control_response")).toEqual([
      {
        type: "control_response",
        response: {
          subtype: "success",
          request_id: "r1",
          response: expect.objectContaining({ behavior: "allow" }),
        },
      },
    ]);
    await vi.waitFor(() => expect(sendsOf(other[0])).toHaveLength(2));
    for (const connection of [own[0], other[0]]) {
      expect(sendsOf(connection).at(-1)).toEqual(
        expect.objectContaining({ type: "edit", messageId: 2, removeButtons: true }),
      );
    }
    controller.abort();
    await running;
  });
});
