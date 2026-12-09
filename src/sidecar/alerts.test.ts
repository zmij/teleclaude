import { describe, expect, it } from "vitest";
import { type AlertKind, DEFAULT_ALERTS } from "../shared/config.js";
import type { SessionEvent } from "../shared/protocol.js";
import { Alerts, alertText, pollingStopDetail, recoveryText } from "./alerts.js";

const MINUTE = 60_000;

function setup(config = DEFAULT_ALERTS, options: { failSend?: boolean } = {}) {
  let clock = 1_000_000;
  const sent: { text: string; notice: string }[] = [];
  const events: SessionEvent[] = [];
  const counts: string[] = [];
  const logs: string[] = [];
  const alerts = new Alerts({
    config,
    bot: "my_bot",
    now: () => clock,
    send: async (text, notice) => {
      if (options.failSend) {
        throw new Error("401: Unauthorized");
      }
      sent.push({ text, notice });
    },
    notify: (event) => events.push(event),
    log: (_level, event, _body, kind) => logs.push(`${event}:${kind}`),
    count: (kind: AlertKind, phase) => counts.push(`${kind}:${phase}`),
  });
  return {
    alerts,
    sent,
    events,
    counts,
    logs,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("owner alerts", () => {
  it("alerts once when a condition starts and tells of the recovery", async () => {
    const t = setup();
    await t.alerts.raise("store", "the store does not answer");
    await t.alerts.raise("store", "the store does not answer");
    expect(t.alerts.active("store")).toBe(true);
    expect(t.sent).toEqual([{ text: alertText("store", "my_bot", "x"), notice: "alert" }]);
    expect(t.events).toEqual([
      { type: "degraded", kind: "store", detail: "the store does not answer" },
    ]);

    await t.alerts.clear("store");
    await t.alerts.clear("store");
    expect(t.alerts.active("store")).toBe(false);
    expect(t.sent.at(-1)).toEqual({
      text: recoveryText("store", "my_bot"),
      notice: "alert-recovered",
    });
    expect(t.sent).toHaveLength(2);
    expect(t.events.at(-1)).toMatchObject({ type: "degraded", kind: "store", recovered: true });
    expect(t.counts).toEqual(["store:raised", "store:sent", "store:recovered"]);
  });

  it("holds back an alert of the same kind within the cooldown, and its recovery", async () => {
    const t = setup();
    await t.alerts.raise("polling", "conflict");
    await t.alerts.clear("polling");
    t.advance(29 * MINUTE);
    await t.alerts.raise("polling", "conflict");
    await t.alerts.clear("polling");
    expect(t.sent).toHaveLength(2);
    expect(t.counts).toContain("polling:suppressed");
    // The session hears about every start and end.
    expect(t.events).toHaveLength(4);

    // Past the cooldown (wide margin), it alerts again.
    t.advance(5 * MINUTE);
    await t.alerts.raise("polling", "conflict");
    expect(t.sent).toHaveLength(3);
    expect(t.sent.at(-1)?.notice).toBe("alert");
  });

  it("keeps the cooldown per kind", async () => {
    const t = setup();
    await t.alerts.raise("polling", "conflict");
    await t.alerts.raise("store", "down");
    expect(t.sent.map((s) => s.notice)).toEqual(["alert", "alert"]);
  });

  it("sends nothing for a kind that is off, but still tells the session", async () => {
    const t = setup({
      ...DEFAULT_ALERTS,
      kinds: { ...DEFAULT_ALERTS.kinds, transcription: false },
    });
    await t.alerts.raise("transcription", "pip failed");
    await t.alerts.clear("transcription");
    expect(t.sent).toEqual([]);
    expect(t.events).toHaveLength(2);
  });

  it("counts and logs a failed send, and never rejects", async () => {
    const t = setup(DEFAULT_ALERTS, { failSend: true });
    await expect(t.alerts.raise("polling", "unauthorized")).resolves.toBeUndefined();
    expect(t.counts).toEqual(["polling:raised", "polling:failed"]);
    expect(t.logs).toContain("alert.failed:polling");
  });

  it("describes why polling stopped", () => {
    expect(pollingStopDetail({ kind: "conflict" })).toMatch(/another program/);
    expect(pollingStopDetail({ kind: "unauthorized" })).toMatch(/token/);
    expect(pollingStopDetail({ kind: "error", message: "502: Bad Gateway" })).toBe(
      "502: Bad Gateway",
    );
  });
});
