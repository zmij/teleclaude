import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BudgetFact } from "../src/shared/budget.js";
import { SwitchboardConnection } from "../src/shared/client.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";

const OWNER_CHAT = 1001;

class FakeOwner implements Messenger {
  readonly sent: string[] = [];

  async send(chatId: number, text: string): Promise<number[]> {
    if (chatId === OWNER_CHAT) {
      this.sent.push(text);
    }
    return [this.sent.length];
  }
}

/** Budget facts and alerts through the switchboard: the usage reports and the bridge's poll. */
describe("switchboard budget facts", () => {
  let dir: string;
  let socketPath: string;
  let owner: FakeOwner;
  let server: SwitchboardServer;
  let alertsOn: boolean;
  const open: SwitchboardConnection[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-budget-"));
    socketPath = path.join(dir, "bot.sock");
    owner = new FakeOwner();
    alertsOn = false;
    server = new SwitchboardServer({
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      polling: { active: true, async resume() {} },
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      onShutdown: () => {},
      budgetAlerts: () => alertsOn,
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

  async function attached(id: string): Promise<SwitchboardConnection> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    const ctl = await SwitchboardConnection.connect(socketPath);
    try {
      await ctl.request({ type: "attach", sessionId: id });
    } finally {
      ctl.close();
    }
    return bridge;
  }

  async function limits(id: string, percentUsed: number, resetsAt?: number): Promise<void> {
    const ctl = await SwitchboardConnection.connect(socketPath);
    try {
      await ctl.request({
        type: "limits",
        sessionId: id,
        windows: [{ kind: "seven_day", percentUsed, ...(resetsAt !== undefined && { resetsAt }) }],
        limited: false,
      });
    } finally {
      ctl.close();
    }
  }

  it("keeps a usage report as the budget fact, and the bridge's newer poll over it", async () => {
    const bridge = await attached("a");
    await limits("a", 41);
    expect(server.factsOf("a")?.budget).toMatchObject({
      source: "claude",
      windows: [{ kind: "seven_day", percent: 41 }],
      limited: false,
    });
    const reportedAt = server.factsOf("a")?.budget?.at ?? 0;
    // An older poll does not replace a newer report.
    const older: BudgetFact = {
      source: "claude",
      windows: [{ kind: "five_hour", percent: 5 }],
      limited: false,
      at: reportedAt - 1000,
    };
    await bridge.request({ type: "session-facts", sessionId: "a", facts: { budget: older } });
    expect(server.factsOf("a")?.budget?.windows[0]?.kind).toBe("seven_day");
    const newer = { ...older, at: reportedAt + 1000 };
    await bridge.request({
      type: "session-facts",
      sessionId: "a",
      facts: { budget: newer, load: { avg5: 1, cpus: 2, at: 1 } },
    });
    expect(server.factsOf("a")).toMatchObject({ budget: newer, load: { avg5: 1 } });
  });

  it("tells the owner once per account, window and level, only when alerts are on", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.parse("2026-12-15T12:00:00Z"));
      const resetsAt = Date.parse("2026-12-21T06:00:00Z");
      await attached("a");
      await attached("b");
      await limits("a", 80, resetsAt);
      expect(owner.sent.filter((text) => text.includes("Budget"))).toEqual([]);

      alertsOn = true;
      await limits("a", 80, resetsAt);
      await vi.waitFor(() =>
        expect(owner.sent.filter((text) => text.includes("Budget"))).toEqual([
          expect.stringMatching(
            /^🟠 Budget warning: week at 80% on the claude account of project-a/,
          ),
        ]),
      );
      // The same account through another session, and the same level again: told already.
      await limits("b", 82, resetsAt);
      await limits("a", 84, resetsAt);
      await limits("a", 91, resetsAt);
      await vi.waitFor(() =>
        expect(owner.sent.filter((text) => text.includes("Budget"))).toHaveLength(2),
      );
      expect(owner.sent.at(-1)).toMatch(/^🔴 Budget critical: week at 91%/);
      await limits("a", 95, resetsAt);
      // After the window resets, its levels are told again.
      vi.setSystemTime(resetsAt + 1000);
      await limits("a", 76, resetsAt + 7 * 24 * 3_600_000);
      await vi.waitFor(() =>
        expect(owner.sent.filter((text) => text.includes("Budget"))).toHaveLength(3),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
