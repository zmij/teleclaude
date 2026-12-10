import { describe, expect, it } from "vitest";
import type { GroupInfo } from "../shared/protocol.js";
import type { BotMembership } from "./admin-store.js";
import { MEMBERSHIP_RETRY_MS, MembershipLearner } from "./membership.js";

const GROUP = -100123;

const info = (status = "member"): GroupInfo => ({
  id: GROUP,
  title: "Team",
  type: "supergroup",
  status,
  rights: status === "administrator" ? ["can_pin_messages"] : [],
  isForum: false,
  joinToSend: false,
  memberPermissions: [],
});

function setup(lookup: (chatId: number) => Promise<GroupInfo> = async () => info()) {
  const rows = new Map<number, BotMembership>();
  const reports: unknown[] = [];
  let calls = 0;
  let clock = 1_000;
  const learner = new MembershipLearner({
    lookup: (chatId) => {
      calls++;
      return lookup(chatId);
    },
    membership: (chatId) => rows.get(chatId),
    setMembership: (m) => rows.set(m.chatId, m),
    report: (outcome) => reports.push(outcome),
    now: () => clock,
  });
  return {
    learner,
    rows,
    reports,
    calls: () => calls,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("MembershipLearner", () => {
  it("looks up a group with no record on its first update and records the answer", async () => {
    const t = setup(async () => info("administrator"));
    await t.learner.observe(GROUP);
    expect(t.calls()).toBe(1);
    expect(t.rows.get(GROUP)).toEqual({
      chatId: GROUP,
      chatType: "supergroup",
      title: "Team",
      status: "administrator",
      rights: ["can_pin_messages"],
      updatedAt: 1_000,
    });
    expect(t.reports).toEqual([{ kind: "learned", chatId: GROUP, status: "administrator" }]);
  });

  it("never looks up private chats or groups that already have a record", async () => {
    const t = setup();
    t.rows.set(GROUP, {
      chatId: GROUP,
      chatType: "supergroup",
      status: "left",
      rights: [],
      updatedAt: 1,
    });
    expect(t.learner.observe(GROUP)).toBeUndefined();
    expect(t.learner.observe(42)).toBeUndefined();
    expect(t.calls()).toBe(0);
    expect(t.rows.get(GROUP)?.status).toBe("left");
  });

  it("asks once while a lookup is in flight", async () => {
    let release: (value: GroupInfo) => void = () => {};
    const t = setup(() => new Promise((resolve) => (release = resolve)));
    const first = t.learner.observe(GROUP);
    expect(t.learner.observe(GROUP)).toBeUndefined();
    expect(t.learner.observe(GROUP)).toBeUndefined();
    release(info());
    await first;
    expect(t.calls()).toBe(1);
    expect(t.learner.observe(GROUP)).toBeUndefined(); // recorded now
  });

  it("retries a failed lookup only after the backoff", async () => {
    let fail = true;
    const t = setup(async () => {
      if (fail) {
        throw new Error("Too Many Requests");
      }
      return info();
    });
    await t.learner.observe(GROUP);
    expect(t.rows.has(GROUP)).toBe(false);
    expect(t.reports).toEqual([{ kind: "failed", chatId: GROUP, error: "Too Many Requests" }]);

    t.advance(MEMBERSHIP_RETRY_MS - 1);
    expect(t.learner.observe(GROUP)).toBeUndefined();
    expect(t.calls()).toBe(1);

    fail = false;
    t.advance(1);
    await t.learner.observe(GROUP);
    expect(t.calls()).toBe(2);
    expect(t.rows.get(GROUP)?.status).toBe("member");
  });

  it("keeps a record that arrived while the lookup ran", async () => {
    let release: (value: GroupInfo) => void = () => {};
    const t = setup(() => new Promise((resolve) => (release = resolve)));
    const lookup = t.learner.observe(GROUP);
    t.rows.set(GROUP, {
      chatId: GROUP,
      chatType: "supergroup",
      status: "administrator",
      rights: [],
      updatedAt: 5,
    });
    release(info("member"));
    await lookup;
    expect(t.rows.get(GROUP)?.status).toBe("administrator");
    expect(t.reports).toEqual([]);
  });

  it("never rejects when the store fails, and retries later", async () => {
    const t = setup();
    const learner = new MembershipLearner({
      lookup: async () => info(),
      membership: () => undefined,
      setMembership: () => {
        throw new Error("database is closed");
      },
      report: (outcome) => t.reports.push(outcome),
    });
    await expect(learner.observe(GROUP)).resolves.toBeUndefined();
    expect(t.reports).toEqual([{ kind: "failed", chatId: GROUP, error: "database is closed" }]);
    expect(learner.observe(GROUP)).toBeUndefined();
  });

  it("backfills groups one after another", async () => {
    const order: number[] = [];
    let running = 0;
    const t = setup(async (chatId) => {
      running++;
      expect(running).toBe(1);
      order.push(chatId);
      await Promise.resolve();
      running--;
      return { ...info(), id: chatId };
    });
    await t.learner.backfill([GROUP, -100456, 7]);
    expect(order).toEqual([GROUP, -100456]);
    expect([...t.rows.keys()]).toEqual([GROUP, -100456]);
  });
});
