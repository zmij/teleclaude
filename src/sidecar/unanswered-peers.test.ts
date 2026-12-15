import { describe, expect, it } from "vitest";
import { excerptOf, UnansweredPeers } from "./unanswered-peers.js";

const message = (sessionId: string, sentAt: number, identity?: string) => ({
  sender: { sessionId, ...(identity !== undefined && { identity }) },
  recipient: { identity: "id-b", name: "beta" },
  sentAt,
  excerpt: `from ${sessionId} at ${sentAt}`,
});

describe("UnansweredPeers", () => {
  it("keeps a delivered message until it is taken, once", () => {
    const peers = new UnansweredPeers();
    peers.delivered("b", message("a", 1000));
    expect(peers.take("b", 2000)).toEqual([message("a", 1000)]);
    expect(peers.take("b", 2000)).toEqual([]);
  });

  it("drops what the recipient answered: anything it sent the sender", () => {
    const peers = new UnansweredPeers();
    peers.delivered("b", message("a", 1000, "id-a"));
    peers.delivered("b", message("c", 1000));
    // An answer to another session answers nothing of a's.
    peers.answered("b", { sessionId: "z" });
    expect(peers.size).toBe(2);
    // By identity: a's harness session may have changed.
    peers.answered("b", { identity: "id-a" });
    expect(peers.take("b", 2000).map((m) => m.sender.sessionId)).toEqual(["c"]);
  });

  it("counts only what the recipient sent, not what others sent the sender", () => {
    const peers = new UnansweredPeers();
    peers.delivered("b", message("a", 1000));
    peers.answered("c", { sessionId: "a" });
    expect(peers.size).toBe(1);
  });

  it("forgets messages past their time, the oldest past the most kept, and ended sessions", () => {
    const peers = new UnansweredPeers({ ttlMs: 10_000, max: 2 });
    peers.delivered("b", message("a", 1000));
    peers.delivered("b", message("a", 2000));
    peers.delivered("b", message("a", 3000));
    expect(peers.size).toBe(2);
    expect(peers.take("b", 12_500).map((m) => m.sentAt)).toEqual([3000]);
    peers.delivered("c", message("a", 1000));
    peers.forget("c");
    expect(peers.take("c", 1000)).toEqual([]);
  });
});

describe("excerptOf", () => {
  it("keeps a short text on one line", () => {
    expect(excerptOf("  please\n review   the PR ")).toBe("please review the PR");
  });

  it("cuts a long one with an ellipsis", () => {
    const cut = excerptOf("word ".repeat(40), 20);
    expect(cut.length).toBeLessThanOrEqual(20);
    expect(cut.endsWith("…")).toBe(true);
  });
});
