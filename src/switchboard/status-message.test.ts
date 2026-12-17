import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  recentLinesOf,
  renderStatus,
  StatusBoard,
  type StatusBoardDeps,
  type StatusSnapshot,
  type StoredStatus,
} from "./status-message.js";

const SNAPSHOT: StatusSnapshot = {
  username: "test_bot",
  build: "0.1.65 (abc)",
  startedAt: 0,
  polling: true,
  session: { label: "teleclaude (1234)", since: 0 },
};

/** A fake Telegram and store around a board; every time of day reads `hh:mm`. */
function setup(overrides: Partial<StatusBoardDeps> = {}) {
  let stored: StoredStatus | undefined;
  let nextId = 100;
  let nextRow = 1;
  const sends: string[] = [];
  const edits: { messageId: number; text: string }[] = [];
  const lines: string[] = [];
  const logs: string[] = [];
  const pins: number[] = [];
  let snapshot: StatusSnapshot = SNAPSHOT;
  let editError: string | undefined;
  const deps: StatusBoardDeps = {
    send: async (text) => {
      sends.push(text);
      return nextId++;
    },
    edit: async (messageId, text) => {
      if (editError !== undefined) {
        throw new Error(editError);
      }
      edits.push({ messageId, text });
    },
    snapshot: async () => snapshot,
    store: {
      current: () => stored,
      sent: (messageId, text) => {
        stored = { row: nextRow++, messageId, text };
      },
      edited: (row, text) => {
        if (stored?.row === row) {
          stored = { ...stored, text };
        }
      },
      retired: () => {
        stored = undefined;
      },
      pinned: (messageId) => {
        if (stored?.messageId === messageId) {
          stored = { ...stored, pinned: true };
        }
      },
    },
    sendLine: async (text) => {
      lines.push(text);
    },
    now: () => Date.now(),
    disconnectedAfterMs: 10 * 60_000,
    debounceMs: 2000,
    log: (_level, event) => {
      logs.push(event);
    },
    clock: () => "hh:mm",
    ...overrides,
  };
  return {
    board: new StatusBoard(deps),
    sends,
    edits,
    lines,
    logs,
    pins,
    get stored() {
      return stored;
    },
    setStored(value: StoredStatus) {
      stored = value;
    },
    setSnapshot(value: StatusSnapshot) {
      snapshot = value;
    },
    failEdits(message: string | undefined) {
      editError = message;
    },
  };
}

describe("renderStatus", () => {
  it("shows the build, polling, session, delegation, voice and recent events", () => {
    const text = renderStatus(
      { ...SNAPSHOT, delegation: "triage (haiku)", transcription: "ready" },
      ["hh:mm Attached to teleclaude (1234)."],
      0,
      () => "hh:mm",
    );
    expect(text).toContain("📟 @test_bot status");
    expect(text).toContain("teleclaude 0.1.65 (abc), started hh:mm");
    expect(text).toContain("Telegram: polling");
    expect(text).toContain("Session: teleclaude (1234), since hh:mm");
    expect(text).toContain("Delegation: triage (haiku)");
    expect(text).toContain("Voice: ready");
    expect(text).toContain("Recent:\n• hh:mm Attached to teleclaude (1234).");
  });

  it("says when no session is connected, and leaves out delegation then", () => {
    const text = renderStatus(
      { ...SNAPSHOT, session: undefined, delegation: "triage" },
      [],
      0,
      () => "hh:mm",
    );
    expect(text).toContain("Session: none connected");
    expect(text).not.toContain("Delegation");
    expect(text).not.toContain("Recent:");
  });

  it("round-trips its recent lines, so a restarted switchboard keeps them", () => {
    const text = renderStatus(SNAPSHOT, ["a", "b"], 0, () => "hh:mm");
    expect(recentLinesOf(text)).toEqual(["a", "b"]);
    expect(recentLinesOf("no status here")).toEqual([]);
  });
});

describe("StatusBoard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends one message for a burst of lifecycle events, then edits it", async () => {
    const t = setup();
    t.board.start("Switchboard started.");
    await t.board.event("restarting", "Restarting (requested by ctl).");
    // A restart is written at once: the switchboard is about to exit.
    expect(t.sends).toHaveLength(1);
    await t.board.event("reattached", "Attached to teleclaude (reconnected).");
    await t.board.event("detached", "teleclaude detached.");
    expect(t.edits).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.sends).toHaveLength(1);
    expect(t.edits).toHaveLength(1);
    expect(t.edits[0]?.messageId).toBe(100);
    expect(t.edits[0]?.text).toContain("teleclaude detached.");
    expect(t.logs).toContain("status.sent");
    expect(t.logs).toContain("status.edited");
    await t.board.close();
  });

  it("coalesces events within the debounce into one update", async () => {
    const t = setup();
    t.board.start("Switchboard started.");
    await t.board.event("attached", "Attached to a.");
    await t.board.event("detached", "a detached.");
    await t.board.event("attached", "Attached to b.");
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.sends).toHaveLength(1);
    expect(t.edits).toHaveLength(0);
    expect(t.sends[0]).toContain("Attached to b.");
    await t.board.close();
  });

  it("sends a new message silently when Telegram can no longer edit the old one", async () => {
    const t = setup();
    t.setStored({ row: 7, messageId: 55, text: "old" });
    t.failEdits("Bad Request: message to edit not found");
    t.board.start("Switchboard started.");
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.sends).toHaveLength(1);
    expect(t.stored?.messageId).toBe(100);
    expect(t.logs).toContain("status.replaced");
    await t.board.close();
  });

  it("takes 'message is not modified' as done, and leaves other edit errors for the next update", async () => {
    const t = setup();
    t.setStored({ row: 7, messageId: 55, text: "old" });
    t.failEdits("Bad Request: message is not modified");
    await t.board.refresh();
    expect(t.sends).toHaveLength(0);
    expect(t.logs).not.toContain("status.failed");
    t.failEdits("fetch failed");
    t.setSnapshot({ ...SNAPSHOT, polling: false });
    await t.board.refresh();
    expect(t.sends).toHaveLength(0);
    expect(t.logs).toContain("status.failed");
    await t.board.close();
  });

  it("keeps the recent events of the previous switchboard's message", async () => {
    const t = setup();
    t.setStored({
      row: 7,
      messageId: 55,
      text: renderStatus(SNAPSHOT, ["hh:mm Restarting: updating to 0.1.65."], 0, () => "hh:mm"),
    });
    t.board.start("Switchboard started.");
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.edits[0]?.text).toContain("Restarting: updating to 0.1.65.");
    expect(t.edits[0]?.text).toContain("Switchboard started.");
    await t.board.close();
  });

  it("sends one silent line when a session stays disconnected, not when it comes back", async () => {
    const t = setup();
    t.board.start("Switchboard started.");
    await t.board.event("disconnected", "teleclaude disconnected.");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await t.board.event("reattached", "Attached to teleclaude (reconnected).");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.lines).toHaveLength(0);
    await t.board.event("disconnected", "teleclaude disconnected.");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.lines).toEqual(["No session connected for 10 min (teleclaude disconnected)."]);
    await t.board.close();
  });

  it("sends no disconnected line after a deliberate detach", async () => {
    const t = setup();
    t.board.start("Switchboard started.");
    await t.board.event("detached", "teleclaude detached.");
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(t.lines).toHaveLength(0);
    await t.board.close();
  });

  it("watches a session that was attached when the previous switchboard stopped", async () => {
    const t = setup();
    t.board.start("Switchboard started.", "teleclaude disconnected (the switchboard restarted).");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.lines).toHaveLength(1);
    await t.board.close();
  });

  it("does not watch a session that attached again before the board started", async () => {
    // Seen live: the session reattached while the new switchboard set its menus,
    // so its attach was noted before start() and nothing disarmed the timer.
    let attached = true;
    const t = setup({ attached: () => attached });
    t.board.start("Switchboard started.", "teleclaude disconnected (the switchboard restarted).");
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(t.lines).toHaveLength(0);
    // A later drop is still reported.
    attached = false;
    await t.board.event("disconnected", "teleclaude disconnected.");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.lines).toEqual(["No session connected for 10 min (teleclaude disconnected)."]);
    await t.board.close();
  });

  it("stays quiet when a session is attached by the time the timer fires", async () => {
    let attached = false;
    const t = setup({ attached: () => attached });
    await t.board.event("disconnected", "teleclaude disconnected.");
    attached = true; // attached without an event reaching the board
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.lines).toHaveLength(0);
    await t.board.close();
  });

  it("pins a new status message when configured, and survives a refused pin", async () => {
    const pins: number[] = [];
    const t = setup({
      pin: async (messageId) => {
        pins.push(messageId);
        throw new Error("not enough rights");
      },
    });
    await t.board.refresh();
    expect(pins).toEqual([100]);
    expect(t.stored?.messageId).toBe(100);
    await t.board.close();
  });

  it("pins a status message that was there before pinning was turned on, once", async () => {
    const pins: number[] = [];
    const t = setup({
      pin: async (messageId) => {
        pins.push(messageId);
      },
    });
    t.setStored({ row: 7, messageId: 42, text: "old" });
    t.board.start("Switchboard started.");
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.sends).toEqual([]);
    expect(pins).toEqual([42]);
    expect(t.stored?.pinned).toBe(true);
    expect(t.logs).toContain("status.pinned");
    // Recorded: later updates don't pin again.
    await t.board.event("attached", "Attached.");
    await vi.advanceTimersByTimeAsync(2000);
    await t.board.refresh();
    expect(pins).toEqual([42]);
    await t.board.close();
  });

  it("logs a refused pin once and doesn't retry it on every edit", async () => {
    const pins: number[] = [];
    const t = setup({
      pin: async (messageId) => {
        pins.push(messageId);
        throw new Error("not enough rights");
      },
    });
    t.setStored({ row: 7, messageId: 42, text: "old" });
    await t.board.refresh();
    await t.board.event("attached", "Attached.");
    await vi.advanceTimersByTimeAsync(2000);
    await t.board.event("detached", "Detached.");
    await vi.advanceTimersByTimeAsync(2000);
    expect(pins).toEqual([42]);
    expect(t.logs.filter((event) => event === "status.failed")).toHaveLength(1);
    await t.board.close();
  });

  it("leaves a message already known pinned alone", async () => {
    const pins: number[] = [];
    const t = setup({
      pin: async (messageId) => {
        pins.push(messageId);
      },
    });
    t.setStored({ row: 7, messageId: 42, text: "old", pinned: true });
    await t.board.refresh();
    expect(pins).toEqual([]);
    await t.board.close();
  });

  it("drops the old pin and pins the new message when it has to replace one", async () => {
    const pins: number[] = [];
    const unpins: number[] = [];
    const t = setup({
      pin: async (messageId) => {
        pins.push(messageId);
      },
      unpin: async (messageId) => {
        unpins.push(messageId);
      },
    });
    t.setStored({ row: 7, messageId: 42, text: "old", pinned: true });
    t.failEdits("Bad Request: message to edit not found");
    await t.board.refresh();
    expect(unpins).toEqual([42]);
    expect(t.sends).toHaveLength(1);
    expect(pins).toEqual([100]);
    expect(t.stored).toMatchObject({ messageId: 100, pinned: true });
    await t.board.close();
  });

  it("pins nothing when pinning is off", async () => {
    const t = setup();
    t.setStored({ row: 7, messageId: 42, text: "old" });
    await t.board.refresh();
    expect(t.logs).not.toContain("status.pinned");
    await t.board.close();
  });
});
