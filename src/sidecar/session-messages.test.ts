import { describe, expect, it } from "vitest";
import { describeCandidates, resolvePeer, SendWindow } from "./session-messages.js";

const A = "0195f3a0-0000-7000-8000-00000000000a";
const B = "0195f3a0-0000-7000-8000-00000000000b";
const C = "0195f3a0-0000-7000-8000-00000000000c";

const attached = [
  { identity: A, name: "teleclaude", sessionId: "s-a" },
  { identity: B, name: "poc", sessionId: "s-b" },
];
const away = [{ identity: C, name: "docs" }];

describe("resolvePeer", () => {
  it("finds an attached session by identity, in any case", () => {
    expect(resolvePeer(B.toUpperCase(), attached, away)).toEqual({
      kind: "attached",
      target: attached[1],
    });
  });

  it("finds a session by name, case-insensitively, attached ones first", () => {
    expect(resolvePeer("POC", attached, away)).toMatchObject({
      kind: "attached",
      target: { sessionId: "s-b" },
    });
    expect(resolvePeer("docs", attached, away)).toEqual({ kind: "away", target: away[0] });
  });

  it("finds a known identity that is neither attached nor listed as away", () => {
    const known = "0195f3a0-0000-7000-8000-0000000000ff";
    expect(resolvePeer(known, attached, away, (id) => (id === known ? "old" : undefined))).toEqual({
      kind: "away",
      target: { identity: known, name: "old" },
    });
  });

  it("refuses a name two sessions share, listing them", () => {
    const twins = [...attached, { identity: C, name: "poc", sessionId: "s-c" }];
    const found = resolvePeer("poc", twins, []);
    expect(found.kind).toBe("ambiguous");
    expect(found.kind === "ambiguous" && found.candidates.map((c) => c.identity)).toEqual([B, C]);
  });

  it("refuses an unknown session, listing who is there", () => {
    const found = resolvePeer("nobody", attached, away);
    expect(found.kind).toBe("unknown");
    expect(found.kind === "unknown" && describeCandidates(found.candidates)).toBe(
      `teleclaude (${A}), poc (${B}), docs (${C})`,
    );
    expect(resolvePeer("0195f3a0-0000-7000-8000-000000000999", attached, away).kind).toBe(
      "unknown",
    );
  });
});

describe("SendWindow", () => {
  it("lets a sender through up to the limit in the window, then says how long to wait", () => {
    const window = new SendWindow(3, 1000);
    expect(window.admit("a", 0)).toBeUndefined();
    expect(window.admit("a", 100)).toBeUndefined();
    expect(window.admit("a", 200)).toBeUndefined();
    expect(window.admit("a", 300)).toBe(700);
    // Another sender has its own window.
    expect(window.admit("b", 300)).toBeUndefined();
    // A refused send is not counted: room again once the oldest leaves the window.
    expect(window.admit("a", 1001)).toBeUndefined();
    expect(window.admit("a", 1050)).toBe(50);
  });
});
