import { describe, expect, it } from "vitest";
import { PeerGuard, peerGuardNotice } from "./peers.js";

const CHAT = -100;
const OTHER = -200;

function guard(ratePerMinute = 3, maxChain = 100, cooldownMs = 30 * 60_000) {
  let now = 1_000_000;
  const g = new PeerGuard({ ratePerMinute, maxChain }, cooldownMs, () => now);
  return {
    g,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("PeerGuard", () => {
  it("delivers up to the rate per minute, per chat, then holds back until the minute passes", () => {
    const { g, advance } = guard(3);
    expect([1, 2, 3].map(() => g.admit(CHAT).verdict)).toEqual(["deliver", "deliver", "deliver"]);
    expect(g.admit(CHAT)).toEqual({ verdict: "peer-rate-limited", notify: true });
    expect(g.admit(CHAT)).toEqual({ verdict: "peer-rate-limited", notify: false });
    // Another chat has its own budget.
    expect(g.admit(OTHER).verdict).toBe("deliver");
    advance(60_000);
    expect(g.admit(CHAT).verdict).toBe("deliver");
  });

  it("stops a chain of peer messages until a person writes", () => {
    const { g, advance } = guard(100, 2);
    expect(g.admit(CHAT).verdict).toBe("deliver");
    advance(10_000);
    expect(g.admit(CHAT).verdict).toBe("deliver");
    expect(g.admit(CHAT)).toEqual({ verdict: "peer-loop", notify: true });
    advance(10 * 60_000);
    // Time alone does not end a loop.
    expect(g.admit(CHAT)).toEqual({ verdict: "peer-loop", notify: false });
    g.human(CHAT);
    expect(g.admit(CHAT).verdict).toBe("deliver");
  });

  it("tells the owner at most once per cooldown per chat", () => {
    const { g, advance } = guard(100, 1, 30 * 60_000);
    g.admit(CHAT);
    expect(g.admit(CHAT).notify).toBe(true);
    g.human(CHAT);
    g.admit(CHAT);
    expect(g.admit(CHAT)).toEqual({ verdict: "peer-loop", notify: false });
    advance(30 * 60_000);
    g.human(CHAT);
    g.admit(CHAT);
    expect(g.admit(CHAT).notify).toBe(true);
  });

  it("words the notice by guard", () => {
    expect(peerGuardNotice("peer-loop", '"Team"')).toMatch(/too many messages in a row in "Team"/);
    expect(peerGuardNotice("peer-rate-limited", '"Team"')).toMatch(/writing too fast in "Team"/);
  });
});
