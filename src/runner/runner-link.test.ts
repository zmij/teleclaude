import { describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardError } from "../shared/client.js";
import type { RequestBody, SessionEvent } from "../shared/protocol.js";
import type { LinkConnection, ModelCallLink } from "./link.js";
import { RunnerLinks } from "./runner-link.js";

const KEY = "runner:abcdefgh0123";

/** A switchboard connection, recorded; `older`: one that knows no runner-link. */
class FakeConnection implements LinkConnection {
  readonly requests: RequestBody[] = [];
  #events: ((event: SessionEvent) => void)[] = [];
  #closes: (() => void)[] = [];
  closed = false;

  constructor(readonly older = false) {}

  async request(body: RequestBody): Promise<Reply> {
    this.requests.push(body);
    if (body.type === "runner-link" && this.older) {
      throw new SwitchboardError("bad-request", "unknown request type: runner-link");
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

function setup(make: () => FakeConnection, others: (() => FakeConnection)[] = []) {
  const made: FakeConnection[] = [];
  const lines: string[] = [];
  const connect = (factory: () => FakeConnection) => async () => {
    const connection = factory();
    made.push(connection);
    return connection;
  };
  const calls: { link: ModelCallLink; call: string }[] = [];
  const links = new RunnerLinks(
    {
      bots: [
        { connect: connect(make) },
        ...others.map((factory, index) => ({ bot: `other${index}`, connect: connect(factory) })),
      ],
      sleep: async () => {},
      log: (line) => lines.push(line),
      debug: () => {},
    },
    {
      key: KEY,
      name: "home",
      spawnProtocol: 8,
      busy: () => ({ instance: "i", runner: "home", seq: 1, folders: [] }),
      models: () => [],
      endedSpawns: ["s1"],
      onSpawn: async () => ({ name: "fresh", folder: "/w/fresh", lifetime: "persistent" }),
      onSpawnQuery: async () => ({ plans: [], warnings: [] }),
      onModelCall: (link, event) => calls.push({ link, call: event.call }),
    },
  );
  const controller = new AbortController();
  const running = links.run(controller.signal);
  return {
    links,
    made,
    lines,
    calls,
    stop: async () => {
      controller.abort();
      await running;
    },
  };
}

describe("RunnerLinks", () => {
  it("links to every bot with the runner's own key, no session needed", async () => {
    const { links, made, stop } = setup(() => new FakeConnection(), [() => new FakeConnection()]);
    await vi.waitFor(() => expect(made).toHaveLength(2));
    await vi.waitFor(() => expect(links.linked).toBe(true));
    for (const connection of made) {
      expect(connection.requests[0]).toEqual({
        type: "runner-link",
        sessionId: KEY,
        name: "home",
        spawnProtocol: 8,
        busy: { instance: "i", runner: "home", seq: 1, folders: [] },
        models: [],
        endedSpawns: ["s1"],
      });
    }
    await stop();
    expect(made.every((connection) => connection.closed)).toBe(true);
  });

  it("answers spawns and queries on the connection they came on, named by its key", async () => {
    const { made, stop } = setup(() => new FakeConnection());
    await vi.waitFor(() => expect(made[0]?.requests).toHaveLength(1));
    const connection = made[0] as FakeConnection;
    connection.emit({
      type: "spawn",
      request: "r1",
      spec: { folder: { kind: "root" }, name: "fresh" },
      deadline: 0,
    } as SessionEvent);
    connection.emit({ type: "spawn-query", request: "q1", query: { what: "custody-plans" } });
    await vi.waitFor(() =>
      expect(connection.requests.map((request) => request.type)).toEqual([
        "runner-link",
        "spawn-answer",
        "spawn-query-answer",
      ]),
    );
    expect(connection.requests[1]).toMatchObject({
      sessionId: KEY,
      request: "r1",
      started: { name: "fresh" },
    });
    expect(connection.requests[2]).toMatchObject({
      sessionId: KEY,
      request: "q1",
      answer: { plans: [], warnings: [] },
    });
    await stop();
  });

  it("takes model calls on its link, named by its key and bot", async () => {
    const { made, calls, stop } = setup(() => new FakeConnection(), [() => new FakeConnection()]);
    await vi.waitFor(() => expect(made).toHaveLength(2));
    await vi.waitFor(() => expect(made[1]?.requests).toHaveLength(1));
    made[1]?.emit({ type: "model-call", call: "c1" } as SessionEvent);
    expect(calls).toEqual([
      { link: { connection: made[1], sessionId: KEY, bot: "other0" }, call: "c1" },
    ]);
    await stop();
  });

  it("with an older switchboard, keeps the connection without a link and asks again once it closes", async () => {
    let older = true;
    const { links, made, lines, stop } = setup(() => new FakeConnection(older));
    await vi.waitFor(() => expect(made[0]?.requests).toHaveLength(1));
    expect(links.linked).toBe(false);
    expect(made[0]?.closed).toBe(false);
    expect(lines.join("\n")).toMatch(/older and takes no runner link/);
    // Reports wait for a link.
    links.reportBusy();
    expect(made[0]?.requests).toHaveLength(1);
    // The switchboard restarts on a newer version.
    older = false;
    made[0]?.close();
    await vi.waitFor(() => expect(links.linked).toBe(true));
    expect(made).toHaveLength(2);
    links.reportBusy();
    expect(made[1]?.requests.map((request) => request.type)).toEqual([
      "runner-link",
      "busy-folders",
    ]);
    await stop();
  });
});
