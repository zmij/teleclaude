import { describe, expect, it } from "vitest";
import { Claim } from "./claim.js";

const recipients = [
  { sessionId: "a", identity: "id-a", name: "alpha" },
  { sessionId: "b", identity: "id-b", name: "beta" },
  { sessionId: "identity:id-c", identity: "id-c", name: "gamma" },
];

describe("Claim (the one response policy)", () => {
  it("gives it to the first claim; the others see it taken", () => {
    const claim = new Claim("fo-0123456789ab", "reviewer", recipients, 60_000);
    expect(claim.claim("a", "id-a", 1000)).toEqual({ status: "claimed", until: 61_000 });
    expect(claim.holder?.name).toBe("alpha");
    expect(claim.claim("b", "id-b", 2000)).toEqual({
      status: "taken",
      by: "alpha",
      answered: false,
    });
    expect(claim.claim("a", "id-a", 3000)).toEqual({ status: "yours", until: 61_000 });
    expect(claim.claim("z", undefined, 3000)).toEqual({ status: "not-a-recipient" });
  });

  it("finds a recipient by its identity under another harness session", () => {
    const claim = new Claim("mc-0123456789ab", "reviewer", recipients, 60_000);
    expect(claim.claim("c-now", "id-c", 0)).toMatchObject({ status: "claimed" });
    expect(claim.holder?.name).toBe("gamma");
  });

  it("makes the claim final with the holder's answer; an unclaimed answer claims it", () => {
    const claim = new Claim("fo-0123456789ab", "reviewer", recipients, 60_000);
    expect(claim.answer("b", "id-b", 0)).toMatchObject({ status: "claimed" });
    expect(claim.answered).toBe(true);
    expect(claim.until).toBeUndefined();
    expect(claim.answer("a", "id-a", 0)).toEqual({ status: "taken", by: "beta", answered: true });
    expect(claim.answer("b", "id-b", 0)).toEqual({ status: "yours" });
    // Answered: it never lapses, and can't be given back.
    expect(claim.lapse(10 ** 9)).toBeUndefined();
    expect(claim.lapse(0, true)).toBeUndefined();
    expect(claim.release("b", "id-b")).toBe("answered");
  });

  it("lapses an unanswered claim in time, or when forced; then anyone may claim it", () => {
    const claim = new Claim("fo-0123456789ab", "reviewer", recipients, 60_000);
    claim.claim("a", "id-a", 0);
    expect(claim.lapse(59_999)).toBeUndefined();
    expect(claim.lapse(60_000)?.name).toBe("alpha");
    expect(claim.holder).toBeUndefined();
    expect(claim.claim("b", "id-b", 70_000)).toEqual({ status: "claimed", until: 130_000 });
    expect(claim.lapse(70_001, true)?.name).toBe("beta");
    expect(claim.claim("a", "id-a", 80_000)).toMatchObject({ status: "claimed" });
  });

  it("lets only the holder give it back", () => {
    const claim = new Claim("fo-0123456789ab", "reviewer", recipients, 60_000);
    expect(claim.release("a", "id-a")).toBe("not-yours");
    claim.claim("a", "id-a", 0);
    expect(claim.release("b", "id-b")).toBe("not-yours");
    expect(claim.release("z", undefined)).toBe("not-a-recipient");
    expect(claim.release("a", "id-a")).toBe("released");
    expect(claim.holder).toBeUndefined();
    expect(claim.others(undefined)).toHaveLength(3);
  });
});
