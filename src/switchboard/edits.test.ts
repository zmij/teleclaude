import { describe, expect, it } from "vitest";
import { DEFAULT_DELIVER_EDITS, type DeliverEditsConfig } from "../shared/config.js";
import { type EditInfo, EditRelay, type EditRelayDeps, OLD_MESSAGE_MS } from "./edits.js";

const NOW = 1_800_000_000_000;

interface Harness {
  relay: EditRelay;
  delivered: { sessionId: string; edit: EditInfo; previous: string; model: string }[];
  replaced: { holder: string; edit: EditInfo }[];
  /** Runs the timers that are due by `ms` from now. */
  advance(ms: number): void;
}

function harness(
  options: {
    config?: DeliverEditsConfig | undefined;
    allowed?: number[];
    queued?: Map<string, string>;
    handed?: Map<string, string>;
  } = {},
): Harness {
  let clock = NOW;
  const timers: { at: number; run: () => void; cancelled: boolean }[] = [];
  const delivered: Harness["delivered"] = [];
  const replaced: Harness["replaced"] = [];
  const config = "config" in options ? options.config : DEFAULT_DELIVER_EDITS;
  const deps: EditRelayDeps = {
    config: () => config,
    allowed: (id) => (options.allowed ?? [7]).includes(id),
    queuedBy: (chat, message) => options.queued?.get(`${chat}:${message}`),
    handedTo: (chat, message) =>
      (options.handed ?? new Map([["1:10", "s1"]])).get(`${chat}:${message}`),
    replaceQueued: async (holder, edit) => {
      replaced.push({ holder, edit });
      return true;
    },
    deliver: async (sessionId, edit, previous, model) => {
      delivered.push({ sessionId, edit, previous, model });
      return true;
    },
    now: () => clock,
    setTimer: (ms, run) => {
      const timer = { at: clock + ms, run, cancelled: false };
      timers.push(timer);
      return {
        cancel: () => {
          timer.cancelled = true;
        },
      };
    },
    log: () => {},
  };
  return {
    relay: new EditRelay(deps),
    delivered,
    replaced,
    advance(ms) {
      clock += ms;
      for (const timer of timers.splice(0)) {
        if (timer.cancelled) {
          continue;
        }
        if (timer.at <= clock) {
          timer.run();
        } else {
          timers.push(timer);
        }
      }
    },
  };
}

function edit(
  text: string,
  previous: string | undefined,
  overrides: Partial<EditInfo> = {},
): EditInfo {
  return {
    chatId: 1,
    messageId: 10,
    sentAt: NOW - 60_000,
    fromId: 7,
    forwarded: false,
    text,
    previous,
    ...overrides,
  };
}

describe("EditRelay", () => {
  it("passes nothing on while deliver-edits is off", async () => {
    const h = harness({ config: undefined });
    expect(await h.relay.onEdit(edit("b", "a"))).toBe("off");
    h.advance(60_000);
    expect(h.delivered).toEqual([]);
  });

  it("stores edits of forwarded, old and unknown messages only", async () => {
    const h = harness();
    expect(await h.relay.onEdit(edit("b", "a", { forwarded: true }))).toBe("forwarded");
    expect(await h.relay.onEdit(edit("b", "a", { sentAt: NOW - OLD_MESSAGE_MS - 1 }))).toBe("old");
    expect(await h.relay.onEdit(edit("b", undefined))).toBe("old");
    expect(await h.relay.onEdit(edit("b", "a", { fromId: 99 }))).toBe("no-access");
    expect(await h.relay.onEdit(edit("b", "a", { messageId: 11 }))).toBe("not-delivered");
    h.advance(60_000);
    expect(h.delivered).toEqual([]);
  });

  it("passes the last edit on once the message has been quiet for the debounce", async () => {
    const h = harness();
    expect(await h.relay.onEdit(edit("b", "a"))).toBe("debounced");
    h.advance(20_000);
    expect(await h.relay.onEdit(edit("c", "b"))).toBe("debounced");
    h.advance(20_000);
    expect(h.delivered).toEqual([]);
    h.advance(10_000);
    expect(h.delivered).toHaveLength(1);
    expect(h.delivered[0]).toMatchObject({ sessionId: "s1", previous: "a", model: "haiku" });
    expect(h.delivered[0]?.edit.text).toBe("c");
    expect(h.relay.waiting).toBe(0);
  });

  it("drops an edit back to the text the session got", async () => {
    const h = harness();
    await h.relay.onEdit(edit("b", "a"));
    await h.relay.onEdit(edit("a", "b"));
    h.advance(DEFAULT_DELIVER_EDITS.debounceMs);
    expect(h.delivered).toEqual([]);
  });

  it("gives an edit of a queued message to its holder at once", async () => {
    const h = harness({ queued: new Map([["1:10", "plugin:s1"]]) });
    expect(await h.relay.onEdit(edit("b", "a"))).toBe("queued");
    expect(h.replaced).toEqual([{ holder: "plugin:s1", edit: edit("b", "a") }]);
    h.advance(60_000);
    expect(h.delivered).toEqual([]);
  });

  it("uses the configured debounce and model", async () => {
    const h = harness({ config: { debounceMs: 5_000, model: "sonnet" } });
    await h.relay.onEdit(edit("b", "a"));
    h.advance(5_000);
    expect(h.delivered[0]?.model).toBe("sonnet");
  });

  it("drops what waits when stopped", async () => {
    const h = harness();
    await h.relay.onEdit(edit("b", "a"));
    h.relay.stop();
    h.advance(60_000);
    expect(h.delivered).toEqual([]);
  });
});
