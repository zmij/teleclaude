import { describe, expect, it } from "vitest";
import { type AlertKind, DEFAULT_ALERTS } from "../shared/config.js";
import type { SessionEvent } from "../shared/protocol.js";
import { Alerts, alertText, pollingStopDetail, recoveryLine, recoveryText } from "./alerts.js";

const MINUTE = 60_000;

function setup(
  config = DEFAULT_ALERTS,
  options: { failSend?: boolean; failEdit?: boolean; noId?: boolean } = {},
) {
  let clock = 1_000_000;
  const sent: { text: string; notice: string }[] = [];
  const edits: { messageId: number; text: string }[] = [];
  const notes: string[] = [];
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
      return options.noId ? undefined : 100 + sent.length;
    },
    edit: async (messageId, text) => {
      if (options.failEdit) {
        throw new Error("400: Bad Request: message to edit not found");
      }
      edits.push({ messageId, text });
    },
    note: (text) => notes.push(text),
    // Minutes since the start, so spans are easy to read.
    clock: (at) => `m${(at - 1_000_000) / MINUTE}`,
    notify: (event) => events.push(event),
    log: (_level, event, _body, kind) => logs.push(`${event}:${kind}`),
    count: (kind: AlertKind, phase) => counts.push(`${kind}:${phase}`),
  });
  return {
    alerts,
    sent,
    edits,
    notes,
    events,
    counts,
    logs,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("owner alerts", () => {
  it("alerts once when a condition starts and turns the alert into a one-line recovery", async () => {
    const t = setup();
    await t.alerts.raise("store", "the store does not answer");
    await t.alerts.raise("store", "the store does not answer");
    expect(t.alerts.active("store")).toBe(true);
    expect(t.sent).toEqual([{ text: alertText("store", "my_bot", "x"), notice: "alert" }]);
    expect(t.events).toEqual([
      { type: "degraded", kind: "store", detail: "the store does not answer" },
    ]);

    t.advance(5 * MINUTE);
    await t.alerts.clear("store");
    await t.alerts.clear("store");
    expect(t.alerts.active("store")).toBe(false);
    // No second message: the alert itself becomes the recovery line.
    expect(t.sent).toHaveLength(1);
    expect(t.edits).toEqual([
      { messageId: 101, text: recoveryLine("store", "my_bot", "m0", "m5") },
    ]);
    expect(t.edits[0]?.text).toBe("✅ my_bot: message store not answering m0–m5, recovered");
    expect(t.events.at(-1)).toMatchObject({
      type: "degraded",
      kind: "store",
      detail: recoveryText("store", "my_bot"),
      recovered: true,
    });
    expect(t.counts).toEqual(["store:raised", "store:sent", "store:recovered"]);
    expect(t.notes).toEqual([
      "⚠️ message store not answering",
      "✅ message store not answering: over",
    ]);
  });

  it("sends the recovery line quietly when the alert can't be edited", async () => {
    const t = setup(DEFAULT_ALERTS, { failEdit: true });
    await t.alerts.raise("telegram-errors", "12 errors in 5 minutes");
    await t.alerts.clear("telegram-errors");
    expect(t.sent.at(-1)).toEqual({
      text: "✅ my_bot: Telegram errors m0, recovered",
      notice: "alert-recovered",
    });
    expect(t.logs).toContain("alert.edit_failed:telegram-errors");
    expect(t.counts).toEqual([
      "telegram-errors:raised",
      "telegram-errors:sent",
      "telegram-errors:recovered",
    ]);
  });

  it("sends the recovery line when the alert's message id is unknown", async () => {
    const t = setup(DEFAULT_ALERTS, { noId: true });
    await t.alerts.raise("polling", "conflict");
    await t.alerts.clear("polling");
    expect(t.edits).toEqual([]);
    expect(t.sent.map((s) => s.notice)).toEqual(["alert", "alert-recovered"]);
  });

  it("holds back an alert of the same kind within the cooldown, and its recovery", async () => {
    const t = setup();
    await t.alerts.raise("polling", "conflict");
    await t.alerts.clear("polling");
    t.advance(29 * MINUTE);
    await t.alerts.raise("polling", "conflict");
    await t.alerts.clear("polling");
    expect(t.sent).toHaveLength(1);
    expect(t.edits).toHaveLength(1);
    expect(t.counts).toContain("polling:suppressed");
    // The session hears about every start and end, and so does the status message.
    expect(t.events).toHaveLength(4);
    expect(t.notes).toHaveLength(4);

    // Past the cooldown (wide margin), it alerts again.
    t.advance(5 * MINUTE);
    await t.alerts.raise("polling", "conflict");
    expect(t.sent).toHaveLength(2);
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
    expect(t.notes).toEqual([]);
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
