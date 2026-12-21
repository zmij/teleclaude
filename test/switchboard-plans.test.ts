import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SwitchboardConnection } from "../src/shared/client.js";
import type { PlanFact } from "../src/switchboard/plan-facts.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";

const OWNER_CHAT = 1001;

class FakeOwner implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

/** The bot's plan list for runners, and plan facts from a runner's usage readings. */
describe("switchboard plans", () => {
  let dir: string;
  let socketPath: string;
  let server: SwitchboardServer;
  let botPlans: () => Promise<string[] | undefined>;
  let facts: PlanFact[];
  const open: SwitchboardConnection[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-plans-"));
    socketPath = path.join(dir, "bot.sock");
    facts = [];
    botPlans = async () => undefined;
    server = new SwitchboardServer({
      messenger: new FakeOwner(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      botPlans: () => botPlans(),
      planFact: (fact) => facts.push(fact),
    });
    await server.listen(socketPath);
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function connect(): Promise<SwitchboardConnection> {
    const connection = await SwitchboardConnection.connect(socketPath);
    open.push(connection);
    return connection;
  }

  it("answers the bot's plan list, none when the bot has no list, and an error when it can't be read", async () => {
    const runner = await connect();
    expect((await runner.request({ type: "bot-plans", sessionId: "runner" })).botPlans).toEqual({});
    botPlans = async () => ["work", "home"];
    expect((await runner.request({ type: "bot-plans", sessionId: "runner" })).botPlans).toEqual({
      plans: ["work", "home"],
    });
    botPlans = async () => {
      throw new Error("config.yaml: broken");
    };
    await expect(runner.request({ type: "bot-plans", sessionId: "runner" })).rejects.toThrow(
      /config\.yaml: broken/,
    );
  });

  it("records a plan fact from a runner session's reading on a plan, and not from others", async () => {
    const bridge = await connect();
    await bridge.request({ type: "register", sessionId: "a", label: "project-a" });
    const ctl = await connect();
    await ctl.request({ type: "attach", sessionId: "a" });
    const runner = await connect();
    await runner.request({ type: "runner", sessionId: "a", name: "project" });

    const windows = [{ kind: "five_hour" as const, percentUsed: 30, resetsAt: 2_000_000 }];
    // A reading without a plan, and one from another connection: no fact.
    await runner.request({ type: "limits", sessionId: "a", windows, limited: false });
    await ctl.request({ type: "limits", sessionId: "a", windows, limited: false, plan: "work" });
    expect(facts).toEqual([]);

    await runner.request({ type: "limits", sessionId: "a", windows, limited: false, plan: "work" });
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ plan: "work", windows, limited: false });
    expect(facts[0]?.custodian).toMatch(/^[^@]+@.+$/);
  });
});
