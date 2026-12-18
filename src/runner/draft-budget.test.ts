import { describe, expect, it } from "vitest";
import { DRAFT_INTERVAL_MS } from "./conversion.js";
import { DraftBudget } from "./draft-budget.js";

/** A clock and timers moved by hand. */
function clock() {
  let now = 0;
  const timers: { at: number; run: () => void; cancelled: boolean }[] = [];
  return {
    now: () => now,
    setTimer: (ms: number, run: () => void) => {
      const timer = { at: now + ms, run, cancelled: false };
      timers.push(timer);
      return {
        cancel: () => {
          timer.cancelled = true;
        },
      };
    },
    advance(ms: number) {
      now += ms;
      for (const timer of timers.splice(0)) {
        if (timer.cancelled) {
          continue;
        }
        if (timer.at <= now) {
          timer.run();
        } else {
          timers.push(timer);
        }
      }
    },
  };
}

describe("DraftBudget", () => {
  it("gives one session an update at once, then one per interval", () => {
    const time = clock();
    const budget = new DraftBudget(time);
    const a = {};
    const got: number[] = [];
    budget.request(a, () => got.push(time.now()));
    expect(got).toEqual([0]);
    budget.request(a, () => got.push(time.now()));
    time.advance(DRAFT_INTERVAL_MS - 1);
    expect(got).toEqual([0]);
    time.advance(1);
    expect(got).toEqual([0, DRAFT_INTERVAL_MS]);
  });

  it("takes the waiting sessions in turn, so each updates less often", () => {
    const time = clock();
    const budget = new DraftBudget(time);
    const order: string[] = [];
    const keys = { a: {}, b: {}, c: {} };
    // Each asks again as soon as it got one: three sessions streaming all the time.
    const ask = (name: "a" | "b" | "c") =>
      budget.request(keys[name], () => {
        order.push(name);
        ask(name);
      });
    // The chat's last update went out just now.
    budget.request({}, () => {});
    ask("a");
    ask("b");
    ask("c");
    for (let i = 0; i < 6; i++) {
      time.advance(DRAFT_INTERVAL_MS);
    }
    expect(order).toEqual(["a", "b", "c", "a", "b", "c"]);
  });

  it("keeps a session's place when it asks again while waiting, the latest callback running", () => {
    const time = clock();
    const budget = new DraftBudget(time);
    const a = {};
    const b = {};
    const got: string[] = [];
    budget.request(a, () => got.push("a"));
    budget.request(b, () => got.push("b1"));
    budget.request(a, () => got.push("a2"));
    budget.request(b, () => got.push("b2"));
    time.advance(DRAFT_INTERVAL_MS);
    time.advance(DRAFT_INTERVAL_MS);
    expect(got).toEqual(["a", "b2", "a2"]);
  });

  it("drops a cancelled session from the line", () => {
    const time = clock();
    const budget = new DraftBudget(time);
    const a = {};
    const b = {};
    const got: string[] = [];
    budget.request(a, () => got.push("a"));
    budget.request(b, () => got.push("b"));
    expect(budget.waiting).toBe(1);
    budget.cancel(b);
    expect(budget.waiting).toBe(0);
    time.advance(DRAFT_INTERVAL_MS * 3);
    expect(got).toEqual(["a"]);
    // A cancel of one that isn't waiting changes nothing.
    budget.cancel(b);
    budget.request(b, () => got.push("b"));
    expect(got).toEqual(["a", "b"]);
  });
});
