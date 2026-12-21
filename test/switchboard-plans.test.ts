import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SwitchboardConnection } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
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

  it("records a plan fact from a model call's reading, for the plan the call was given on", async () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const runner = await connect();
    const events: SessionEvent[] = [];
    runner.onEvent((event) => events.push(event));
    await runner.request({
      type: "runner",
      sessionId: "r",
      name: "pics",
      modelFacts: {
        runner: "0123456789abcdef",
        harnesses: ["codex"],
        capabilities: [
          {
            capability: "images.generate",
            provider: "codex",
            harness: "codex",
            plan: "pics",
            models: [{ model: "gpt-image-2", edits: true, sizes: ["auto"] }],
            ready: { ok: true },
          },
        ],
      },
    });
    const request = { capability: "images.generate" as const, provider: "codex", prompt: "a cat" };
    const given = async () => {
      await vi.waitFor(() => expect(events.some((each) => each.type === "model-call")).toBe(true));
      const event = events.find((each) => each.type === "model-call");
      events.length = 0;
      if (event?.type !== "model-call") {
        throw new Error("no call");
      }
      return event.call;
    };
    const windows = [{ kind: "seven_day", percentUsed: 12, resetsAt: 2_000_000 }];

    // A made picture with the plan's reading: the plan's fact.
    const made = server.callModel(request, new AbortController().signal);
    const call = await given();
    const upload = await runner.request({
      type: "upload",
      sessionId: "r",
      name: "picture.png",
      data: Buffer.from(PNG).toString("base64"),
    });
    await runner.request({
      type: "model-call-result",
      sessionId: "r",
      call,
      images: [{ upload: upload.transfer?.id ?? "", mime: "image/png" }],
      reading: { windows, limited: false },
    });
    expect(await made).toMatchObject({ ok: true, plan: "pics" });
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ plan: "pics", windows, limited: false });
    expect(facts[0]?.custodian).toMatch(/^[^@]+@.+$/);

    // A failed call's reading too; a result without one (an older runner) records nothing.
    const failed = server.callModel(request, new AbortController().signal);
    await runner.request({
      type: "model-call-result",
      sessionId: "r",
      call: await given(),
      error: { kind: "limited", message: "the plan's limit is reached" },
      reading: { windows, limited: true, resetsAt: 2_000_000 },
    });
    expect(await failed).toMatchObject({ ok: false });
    expect(facts[1]).toMatchObject({ plan: "pics", limited: true, resetsAt: 2_000_000 });
    const old = server.callModel(request, new AbortController().signal);
    await runner.request({
      type: "model-call-result",
      sessionId: "r",
      call: await given(),
      error: { kind: "failed", message: "x" },
    });
    await old;
    expect(facts).toHaveLength(2);
  });
});
