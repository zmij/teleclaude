import { describe, expect, it } from "vitest";
import { Claim } from "./claims.js";

const holders = [
  { sessionId: "s1", identity: "id-1", name: "alpha" },
  { sessionId: "s2", identity: "id-2", name: "beta" },
];

describe("Claim", () => {
  it("gives the claim to the first holder and tells a later one who holds it", () => {
    const claim = new Claim("fo-1", "reviewer", holders);
    expect(claim.claim({ sessionId: "s1" }, 0)).toEqual({
      status: "claimed",
      answered: false,
      already: false,
    });
    expect(claim.claim({ sessionId: "s2" }, 1)).toEqual({
      status: "taken",
      by: "alpha",
      answered: false,
    });
    expect(claim.claim({ sessionId: "s1" }, 2)).toMatchObject({ status: "claimed", already: true });
    expect(claim.holder?.name).toBe("alpha");
    expect(claim.others(holders[0] as (typeof holders)[0]).map((r) => r.name)).toEqual(["beta"]);
  });

  it("refuses a session it was not sent to", () => {
    const claim = new Claim("fo-1", "reviewer", holders);
    expect(claim.claim({ sessionId: "s9" }, 0)).toEqual({ status: "not-a-recipient" });
    expect(claim.check({ sessionId: "s9" }).ok).toBe(false);
  });

  it("knows a holder by its identity under another harness session", () => {
    const claim = new Claim("fo-1", "reviewer", holders);
    expect(claim.claim({ sessionId: "s1-again", identity: "id-1" }, 0).status).toBe("claimed");
    expect(claim.check({ sessionId: "s1" })).toEqual({ ok: true });
  });

  it("lets only the holder answer, and only once claimed", () => {
    const claim = new Claim("fo-1", "reviewer", holders);
    const before = claim.check({ sessionId: "s1" });
    expect(before.ok).toBe(false);
    expect(before.ok === false && before.reason).toMatch(/claim it first/);
    claim.claim({ sessionId: "s1" }, 0);
    expect(claim.check({ sessionId: "s1" })).toEqual({ ok: true });
    const other = claim.check({ sessionId: "s2" });
    expect(other.ok === false && other.reason).toMatch(/claimed by alpha/);
  });

  it("never expires without an expiry", () => {
    const claim = new Claim("fo-1", "reviewer", holders);
    claim.claim({ sessionId: "s1" }, 0);
    expect(claim.expiresAt).toBeUndefined();
    expect(claim.expire(Number.MAX_SAFE_INTEGER)).toBeUndefined();
    expect(claim.holder?.name).toBe("alpha");
  });

  it("releases an unanswered claim at its expiry, for another holder to claim", () => {
    const claim = new Claim("fo-1", "reviewer", holders, 60_000);
    expect(claim.claim({ sessionId: "s1" }, 1000)).toMatchObject({ expiresAt: 61_000 });
    expect(claim.expire(60_999)).toBeUndefined();
    expect(claim.expire(61_000)?.name).toBe("alpha");
    expect(claim.holder).toBeUndefined();
    expect(claim.claim({ sessionId: "s2" }, 62_000)).toMatchObject({
      status: "claimed",
      expiresAt: 122_000,
    });
    expect(claim.check({ sessionId: "s1" }).ok).toBe(false);
  });

  it("keeps an answered claim past its expiry", () => {
    const claim = new Claim("fo-1", "reviewer", holders, 60_000);
    claim.claim({ sessionId: "s1" }, 0);
    claim.answer({ sessionId: "s2" });
    expect(claim.answered).toBe(false);
    claim.answer({ sessionId: "s1" });
    expect(claim.answered).toBe(true);
    expect(claim.expiresAt).toBeUndefined();
    expect(claim.expire(120_000)).toBeUndefined();
    expect(claim.claim({ sessionId: "s2" }, 120_000)).toEqual({
      status: "taken",
      by: "alpha",
      answered: true,
    });
  });
});
