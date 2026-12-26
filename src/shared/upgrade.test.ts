import { afterEach, describe, expect, it, vi } from "vitest";
import type { StatusResult } from "./protocol.js";
import { busyWith, compareVersions, SwitchboardUpgrader, shouldUpgrade } from "./upgrade.js";

describe("compareVersions", () => {
  it("orders by semver precedence", () => {
    expect(compareVersions("0.1.59", "0.1.57")).toBe(1);
    expect(compareVersions("0.1.57", "0.1.59")).toBe(-1);
    expect(compareVersions("0.1.10", "0.1.9")).toBe(1);
    expect(compareVersions("1.0.0", "0.99.99")).toBe(1);
    expect(compareVersions("0.1.59", "0.1.59")).toBe(0);
    expect(compareVersions("0.2.0-rc.1", "0.2.0")).toBe(-1);
    expect(compareVersions("0.2.0-rc.2", "0.2.0-rc.10")).toBe(-1);
    expect(compareVersions("0.2.0-alpha", "0.2.0-1")).toBe(1);
  });

  it("refuses what isn't a version", () => {
    expect(compareVersions("unknown", "0.1.59")).toBeUndefined();
    expect(compareVersions("0.1.59", "")).toBeUndefined();
  });
});

describe("shouldUpgrade", () => {
  const own = { version: "0.1.59", source: "464250dfac18" };

  it("replaces an older switchboard, never a newer or equal one", () => {
    expect(shouldUpgrade(own, { version: "0.1.57", source: "aaaaaaaaaaaa" })).toBe(true);
    expect(shouldUpgrade(own, { version: "0.1.60", source: "bbbbbbbbbbbb" })).toBe(false);
    expect(shouldUpgrade(own, { version: "0.1.59", source: "464250dfac18" })).toBe(false);
  });

  it("leaves switchboards whose build it can't read", () => {
    expect(shouldUpgrade(own, {})).toBe(false);
    expect(shouldUpgrade({ version: "unknown" }, { version: "0.1.57" })).toBe(false);
    expect(shouldUpgrade(own, { version: "unknown" })).toBe(false);
  });

  it("replaces another build of the same version only if it started before this one was installed", () => {
    const other = { version: "0.1.59", source: "cccccccccccc" };
    expect(shouldUpgrade(own, { ...other, startedAt: 1000 }, 2000)).toBe(true);
    expect(shouldUpgrade(own, { ...other, startedAt: 3000 }, 2000)).toBe(false);
    expect(shouldUpgrade(own, other, 2000)).toBe(false);
    expect(shouldUpgrade(own, { ...other, startedAt: 1000 })).toBe(false);
  });
});

describe("busyWith", () => {
  it("names work a restart would drop", () => {
    expect(busyWith({})).toBeUndefined();
    expect(busyWith({ transcriptionQueue: 0, pendingPermissions: 0, transcription: "ready" })).toBe(
      undefined,
    );
    expect(busyWith({ transcriptionQueue: 2 })).toMatch(/2 voice note/);
    expect(busyWith({ pendingPermissions: 1 })).toMatch(/1 permission prompt/);
    expect(busyWith({ transcription: "installing" })).toMatch(/installing/);
  });
});

describe("SwitchboardUpgrader", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const status = (fields: Partial<StatusResult>): StatusResult => ({
    registered: false,
    attached: false,
    ...fields,
  });

  function upgrader(
    statuses: StatusResult[],
    extra: {
      maxDeferMs?: number;
      cannotStart?: () => Promise<string | undefined>;
      log?: (line: string) => void;
    } = {},
  ) {
    const restarts: string[] = [];
    let index = 0;
    let clock = 0;
    const subject = new SwitchboardUpgrader({
      own: { version: "0.1.59", source: "464250dfac18" },
      status: async () => statuses[Math.min(index++, statuses.length - 1)] as StatusResult,
      restart: async (reason) => {
        restarts.push(reason);
      },
      recheckMs: 1000,
      now: () => clock,
      ...extra,
    });
    return {
      subject,
      restarts,
      advance: (ms: number) => {
        clock += ms;
      },
    };
  }

  it("restarts an older switchboard, saying why", async () => {
    const { subject, restarts } = upgrader([status({ version: "0.1.57" })]);
    expect(await subject.check()).toBe("restarted");
    expect(restarts).toEqual(["updating to 0.1.59 (464250dfac18)"]);
  });

  it("leaves an older switchboard running when a new one could not start", async () => {
    const lines: string[] = [];
    const { subject, restarts } = upgrader([status({ version: "0.1.57" })], {
      cannotStart: async () => "the config is invalid",
      log: (line) => lines.push(line),
    });
    expect(await subject.check()).toBe("current");
    expect(restarts).toEqual([]);
    expect(lines).toEqual([
      "switchboard runs 0.1.57, older than 0.1.59 (464250dfac18), but is left running: a new one could not start (the config is invalid)",
    ]);
  });

  it("leaves an equal or newer switchboard alone", async () => {
    for (const version of ["0.1.59", "0.1.60"]) {
      const { subject, restarts } = upgrader([
        status({ version, ...(version === "0.1.59" && { source: "464250dfac18" }) }),
      ]);
      expect(await subject.check()).toBe("current");
      expect(restarts).toEqual([]);
    }
  });

  it("counts a failed status check as current", async () => {
    const subject = new SwitchboardUpgrader({
      own: { version: "0.1.59" },
      status: async () => {
        throw new Error("gone");
      },
      restart: async () => {
        throw new Error("must not restart");
      },
    });
    expect(await subject.check()).toBe("current");
  });

  it("waits until a busy switchboard is idle, then restarts it", async () => {
    vi.useFakeTimers();
    const { subject, restarts } = upgrader([
      status({ version: "0.1.57", transcriptionQueue: 1 }),
      status({ version: "0.1.57", transcriptionQueue: 1 }),
      status({ version: "0.1.57" }),
    ]);
    expect(await subject.check()).toBe("deferred");
    await vi.advanceTimersByTimeAsync(1000);
    expect(restarts).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(restarts).toEqual(["updating to 0.1.59 (464250dfac18)"]);
    subject.stop();
  });

  it("restarts a busy switchboard anyway after waiting long enough", async () => {
    const { subject, restarts, advance } = upgrader(
      [status({ version: "0.1.57", pendingPermissions: 1 })],
      { maxDeferMs: 5000 },
    );
    expect(await subject.check()).toBe("deferred");
    advance(5000);
    expect(await subject.check()).toBe("restarted");
    expect(restarts).toHaveLength(1);
    subject.stop();
  });

  it("gives up when an older switchboard keeps coming back", async () => {
    const { subject, restarts } = upgrader([status({ version: "0.1.57" })]);
    const outcomes = [];
    for (let i = 0; i < 5; i++) {
      outcomes.push(await subject.check());
    }
    expect(outcomes).toEqual(["restarted", "restarted", "restarted", "current", "current"]);
    expect(restarts).toHaveLength(3);
  });
});
