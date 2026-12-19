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

  it("without a peer id, counts every message (a chain) until a person writes", () => {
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

  it("never holds a run of one bot's messages as a loop", () => {
    const { g } = guard(100, 2);
    g.spoke(CHAT); // this bot asked; the peer answers with status lines and an answer
    const run = [1, 2, 3, 4, 5, 6].map(() => g.admit(CHAT, 7).verdict);
    expect(run).toEqual(Array(6).fill("deliver"));
  });

  it("holds bots answering each other back and forth at max-chain exchanges", () => {
    const { g } = guard(100, 2);
    g.spoke(CHAT);
    expect(g.admit(CHAT, 7).verdict).toBe("deliver"); // exchange 1
    g.spoke(CHAT);
    expect(g.admit(CHAT, 7).verdict).toBe("deliver"); // exchange 2
    expect(g.admit(CHAT, 7).verdict).toBe("deliver"); // the same bot again: no exchange
    g.spoke(CHAT);
    expect(g.admit(CHAT, 7)).toEqual({ verdict: "peer-loop", notify: true });
    // Two peers answering each other count too.
    expect(g.admit(CHAT, 8).verdict).toBe("peer-loop");
    // A person writing starts over.
    g.human(CHAT);
    expect(g.admit(CHAT, 7).verdict).toBe("deliver");
    expect(g.admit(CHAT, 8).verdict).toBe("deliver");
  });

  it("does not count a peer's first message after a person as an exchange", () => {
    const { g } = guard(100, 1);
    g.human(CHAT);
    expect(g.admit(CHAT, 7).verdict).toBe("deliver");
    expect(g.admit(CHAT, 8).verdict).toBe("deliver"); // exchange 1
    expect(g.admit(CHAT, 7).verdict).toBe("peer-loop");
  });

  it("words the notice by guard", () => {
    expect(peerGuardNotice("peer-loop", '"Team"')).toMatch(
      /back and forth too many times in "Team"/,
    );
    expect(peerGuardNotice("peer-rate-limited", '"Team"')).toMatch(/writing too fast in "Team"/);
  });
});
