import { describe, expect, it } from "vitest";
import {
  ApiActivity,
  ago,
  ERROR_WINDOW_MS,
  evaluateHealth,
  HEARTBEAT_STALE_MS,
  type HealthInput,
  healthExitCode,
} from "./health.js";

const base = (overrides: Partial<HealthInput> = {}): HealthInput => ({
  now: 1_000_000,
  startedAt: 900_000,
  polling: true,
  activity: { lastPollOkAt: 990_000, recentErrors: 0 },
  storeOk: true,
  ...overrides,
});

describe("ApiActivity", () => {
  it("records the heartbeat, updates and errors, counting errors over a window", () => {
    let now = 0;
    const activity = new ApiActivity(() => now);
    activity.pollOk();
    now = 10;
    activity.update();
    activity.error("sendMessage", "400: Bad Request: chat not found");
    expect(activity.snapshot()).toEqual({
      lastPollOkAt: 0,
      lastUpdateAt: 10,
      lastError: { at: 10, where: "sendMessage", message: "400: Bad Request: chat not found" },
      recentErrors: 1,
    });
    now = 10 + ERROR_WINDOW_MS + 1;
    expect(activity.snapshot().recentErrors).toBe(0);
    expect(activity.snapshot().lastError?.where).toBe("sendMessage");
  });

  it("keeps error messages short", () => {
    const activity = new ApiActivity(() => 0);
    activity.error("getUpdates", "x".repeat(1000));
    expect(activity.snapshot().lastError?.message).toHaveLength(300);
  });
});

describe("evaluateHealth", () => {
  it("is ok when polling, heartbeat, errors, store and loop are fine", () => {
    const report = evaluateHealth(base({ eventLoopDelayMs: 12 }));
    expect(report.status).toBe("ok");
    expect(report.checks.map((c) => c.name)).toEqual([
      "polling",
      "heartbeat",
      "telegram-errors",
      "store",
      "event-loop",
    ]);
  });

  it("by webhook: checks the subscription instead of the heartbeat", () => {
    const now = 1_000_000;
    const webhook = (state: NonNullable<HealthInput["webhook"]>, polling = true) =>
      evaluateHealth(base({ polling, activity: { recentErrors: 0 }, webhook: state }));
    const ok = webhook({ subscribed: true, pending: 3 });
    expect(ok.status).toBe("ok");
    expect(ok.checks.map((c) => c.name)).toEqual([
      "updates",
      "webhook",
      "telegram-errors",
      "store",
    ]);
    expect(ok.checks[1]?.detail).toBe("3 update(s) waiting at Telegram");
    expect(webhook({ subscribed: true, pending: 0 }, false).status).toBe("down");
    expect(webhook({ subscribed: false, pending: 0 }).status).toBe("down");
    expect(webhook({ error: "timed out" }).status).toBe("degraded");
    const failed = webhook({
      subscribed: true,
      pending: 9,
      lastError: { at: now - 60_000, message: "Connection refused" },
    });
    expect(failed.status).toBe("degraded");
    expect(failed.checks[1]?.detail).toMatch(/a delivery failed .* ago: Connection refused/);
    // An old failure doesn't count.
    expect(
      webhook({
        subscribed: true,
        pending: 0,
        lastError: { at: now - ERROR_WINDOW_MS - 1, message: "Connection refused" },
      }).status,
    ).toBe("ok");
  });

  it("is down when not polling or the store does not answer", () => {
    expect(evaluateHealth(base({ polling: false })).status).toBe("down");
    expect(evaluateHealth(base({ storeOk: false })).status).toBe("down");
  });

  it("is degraded on a stale heartbeat, many errors, failed transcription or a slow loop", () => {
    const now = 1_000_000;
    expect(
      evaluateHealth(
        base({ activity: { lastPollOkAt: now - HEARTBEAT_STALE_MS - 1, recentErrors: 0 } }),
      ).status,
    ).toBe("degraded");
    expect(
      evaluateHealth(
        base({
          activity: {
            lastPollOkAt: now - 1000,
            recentErrors: 5,
            lastError: { at: now, where: "sendMessage", message: "429: Too Many Requests" },
          },
        }),
      ).checks.find((c) => c.name === "telegram-errors"),
    ).toMatchObject({ status: "degraded", detail: expect.stringMatching(/5 Telegram error.*429/) });
    expect(evaluateHealth(base({ transcription: "failed: no python3" })).status).toBe("degraded");
    expect(evaluateHealth(base({ eventLoopDelayMs: 2500 })).status).toBe("degraded");
  });

  it("gives a fresh switchboard time for its first poll", () => {
    const report = evaluateHealth(base({ startedAt: 999_000, activity: { recentErrors: 0 } }));
    expect(report.checks.find((c) => c.name === "heartbeat")).toMatchObject({
      status: "ok",
      detail: expect.stringMatching(/no successful poll yet/),
    });
  });

  it("skips transcription when it is not configured", () => {
    const names = evaluateHealth(base({ transcription: "not-configured" })).checks.map(
      (c) => c.name,
    );
    expect(names).not.toContain("transcription");
  });
});

describe("healthExitCode and ago", () => {
  it("maps statuses to exit codes", () => {
    expect([healthExitCode("ok"), healthExitCode("degraded"), healthExitCode("down")]).toEqual([
      0, 1, 2,
    ]);
  });

  it("formats short durations", () => {
    expect([ago(42_000), ago(5 * 60_000), ago(3 * 3_600_000), ago(3 * 86_400_000)]).toEqual([
      "42s",
      "5m",
      "3h",
      "3d",
    ]);
  });
});
