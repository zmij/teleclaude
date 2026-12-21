import { describe, expect, it } from "vitest";
import { SwitchboardError } from "../shared/client.js";
import type { RequestBody } from "../shared/protocol.js";
import { type LinkConnection, Links } from "./links.js";

class FakeConnection implements LinkConnection {
  readonly requests: RequestBody[] = [];
  readonly #close: (() => void)[] = [];
  closed = false;
  refuse: SwitchboardError | undefined;
  async request(body: RequestBody): Promise<unknown> {
    this.requests.push(body);
    if (this.refuse !== undefined && body.type === "envoy") {
      throw this.refuse;
    }
    return {};
  }
  onClose(listener: () => void): void {
    this.#close.push(listener);
  }
  close(): void {
    this.closed = true;
    for (const listener of this.#close) {
      listener();
    }
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setUp(connect: (bot: string) => Promise<LinkConnection>) {
  const logs: string[] = [];
  const links = new Links({ connect, version: "1.2.3", log: (line) => logs.push(line) });
  return { links, logs };
}

describe("the envoy's links", () => {
  it("registers as the account's envoy, then tells its state, and each change", async () => {
    const connection = new FakeConnection();
    const { links } = setUp(async () => connection);
    links.set("personal", ["my_bot"], 42, { state: "logged-in" });
    await flush();
    expect(connection.requests).toEqual([
      {
        type: "envoy",
        sessionId: "envoy:personal",
        account: "personal",
        userId: 42,
        version: "1.2.3",
      },
      {
        type: "account-state",
        sessionId: "envoy:personal",
        account: "personal",
        state: "logged-in",
      },
    ]);
    expect(links.info("personal")).toEqual([{ bot: "my_bot", state: "linked" }]);
    links.state("personal", { state: "flood-wait", until: 99 });
    await flush();
    expect(connection.requests.at(-1)).toEqual({
      type: "account-state",
      sessionId: "envoy:personal",
      account: "personal",
      state: "flood-wait",
      until: 99,
    });
  });

  it("waits for a switchboard that isn't running, and links when asked to try again", async () => {
    let running = false;
    const connection = new FakeConnection();
    const { links } = setUp(async () => {
      if (!running) {
        throw new Error("connect ENOENT");
      }
      return connection;
    });
    links.set("personal", ["my_bot"], 42, { state: "logged-in" });
    await flush();
    expect(links.info("personal")).toEqual([
      { bot: "my_bot", state: "waiting", reason: "connect ENOENT" },
    ]);
    running = true;
    links.retry();
    await flush();
    expect(links.info("personal")).toEqual([{ bot: "my_bot", state: "linked" }]);
    connection.close();
    expect(links.info("personal")[0]?.state).toBe("waiting");
  });

  it("keeps a refusal's reason and logs it", async () => {
    const connection = new FakeConnection();
    connection.refuse = new SwitchboardError("envoy-refused", "this bot uses no envoy account");
    const { links, logs } = setUp(async () => connection);
    links.set("personal", ["my_bot"], 42, { state: "logged-in" });
    await flush();
    expect(links.info("personal")).toEqual([
      { bot: "my_bot", state: "refused", reason: "envoy-refused: this bot uses no envoy account" },
    ]);
    expect(connection.closed).toBe(true);
    expect(logs[0]).toContain("refused the link");
  });

  it("closes the links of a bot no longer listed, and all of a logged-out account", async () => {
    const connections = new Map<string, FakeConnection>();
    const { links } = setUp(async (bot) => {
      const connection = new FakeConnection();
      connections.set(bot, connection);
      return connection;
    });
    links.set("personal", ["a", "b"], 42, { state: "logged-in" });
    await flush();
    links.set("personal", ["b"], 42, { state: "logged-in" });
    expect(connections.get("a")?.closed).toBe(true);
    expect(connections.get("b")?.closed).toBe(false);
    links.set("personal", [], undefined, { state: "logged-out" });
    expect(connections.get("b")?.closed).toBe(true);
    expect(links.info("personal")).toEqual([]);
  });
});
