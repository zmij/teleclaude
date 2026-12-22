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
  readonly events: ((event: unknown) => void)[] = [];
  onEvent(listener: (event: unknown) => void): void {
    this.events.push(listener);
  }
  push(event: unknown): void {
    for (const listener of this.events) {
      listener(event);
    }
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

  it("has one of an account's bots tell the owner of a state, the others take it quietly", async () => {
    const connections = new Map<string, FakeConnection>();
    let running = ["first_bot", "second_bot"];
    const { links } = setUp(async (bot) => {
      if (!running.includes(bot)) {
        throw new Error("connect ENOENT");
      }
      const connection = new FakeConnection();
      connections.set(bot, connection);
      return connection;
    });
    const told = (bot: string) =>
      (connections.get(bot)?.requests ?? [])
        .filter((body) => body.type === "account-state")
        .map((body) => `${body.state}${"toldElsewhere" in body ? " (told elsewhere)" : ""}`);
    links.set("personal", ["first_bot", "second_bot", "third_bot"], 42, { state: "logged-in" });
    await flush();
    expect(told("first_bot")).toEqual(["logged-in"]);
    expect(told("second_bot")).toEqual(["logged-in (told elsewhere)"]);
    links.state("personal", { state: "unavailable" });
    await flush();
    expect(told("first_bot")).toEqual(["logged-in", "unavailable"]);
    expect(told("second_bot")).toEqual([
      "logged-in (told elsewhere)",
      "unavailable (told elsewhere)",
    ]);
    // A bot linking later takes the state that was told already quietly too.
    running = [...running, "third_bot"];
    links.retry("third_bot");
    await flush();
    expect(told("third_bot")).toEqual(["unavailable (told elsewhere)"]);
    // A link that couldn't tell it leaves the telling to the next one.
    const first = connections.get("first_bot");
    if (first === undefined) {
      throw new Error("no first link");
    }
    first.request = async (body) => {
      first.requests.push(body);
      throw new Error("the switchboard went away");
    };
    links.state("personal", { state: "logged-in" });
    await flush();
    expect(told("second_bot").at(-1)).toBe("logged-in");
    expect(told("third_bot").at(-1)).toBe("logged-in (told elsewhere)");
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

  it("closes the links of a bot no longer listed, and all of an account gone", async () => {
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

  it("links an account not logged in without a user, and registers again when it logs in or out", async () => {
    const connection = new FakeConnection();
    const { links } = setUp(async () => connection);
    links.set("personal", ["my_bot"], undefined, { state: "logged-out" });
    await flush();
    expect(connection.requests[0]).toEqual({
      type: "envoy",
      sessionId: "envoy:personal",
      account: "personal",
      version: "1.2.3",
    });
    links.set("personal", ["my_bot"], 42, { state: "logged-in" });
    await flush();
    expect(connection.requests.at(-1)).toMatchObject({ type: "envoy", userId: 42 });
    expect(connection.closed).toBe(false);
    links.set("personal", ["my_bot"], undefined, { state: "logged-out" });
    await flush();
    expect(connection.requests.at(-1)).toEqual({
      type: "envoy",
      sessionId: "envoy:personal",
      account: "personal",
      version: "1.2.3",
    });
  });

  it("closes a link whose switchboard refuses the login's user, and tries again at the next", async () => {
    const connection = new FakeConnection();
    const { links } = setUp(async () => connection);
    links.set("personal", ["my_bot"], undefined, { state: "logged-out" });
    await flush();
    connection.refuse = new SwitchboardError("envoy-refused", "not this bot's owner");
    links.set("personal", ["my_bot"], 7, { state: "logged-in" });
    await flush();
    expect(connection.closed).toBe(true);
    expect(links.info("personal")[0]?.state).toBe("refused");
    connection.refuse = undefined;
    connection.closed = false;
    links.set("personal", ["my_bot"], 42, { state: "logged-in" });
    await flush();
    expect(links.info("personal")[0]?.state).toBe("linked");
  });

  it("passes the switchboard's events on, tells requests on a link, and its end", async () => {
    const connection = new FakeConnection();
    const events: unknown[] = [];
    const closed: string[] = [];
    const links = new Links({
      connect: async () => connection,
      version: "1.2.3",
      log: () => {},
      onEvent: (account, bot, event) => events.push({ account, bot, event }),
      onClose: (account, bot) => closed.push(`${account}/${bot}`),
    });
    await expect(links.request("personal", "my_bot", { type: "ping" } as never)).rejects.toThrow(
      "isn't linked",
    );
    links.set("personal", ["my_bot"], undefined, { state: "logged-out" });
    await flush();
    connection.push({ type: "envoy-logout", account: "personal" });
    expect(events).toEqual([
      { account: "personal", bot: "my_bot", event: { type: "envoy-logout", account: "personal" } },
    ]);
    await links.request("personal", "my_bot", { type: "ping" } as never);
    expect(connection.requests.at(-1)).toEqual({ type: "ping" });
    connection.close();
    expect(closed).toEqual(["personal/my_bot"]);
  });
});
