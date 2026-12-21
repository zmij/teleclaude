import { describe, expect, it } from "vitest";
import { envoyStateNotice, noticeSilent } from "./notices.js";

describe("the envoy's notices", () => {
  it("tells the owner of changes, not of an account found as it was or a flood wait", () => {
    expect(envoyStateNotice("personal", "logged-in", undefined)).toBeUndefined();
    expect(envoyStateNotice("personal", "logged-in", "logged-in")).toBeUndefined();
    expect(envoyStateNotice("personal", "flood-wait", "logged-in")).toBeUndefined();
    expect(envoyStateNotice("personal", "logged-in", "logged-out")).toContain("logged in");
    expect(envoyStateNotice("personal", "logged-out", undefined)).toBeUndefined();
    expect(envoyStateNotice("personal", "logged-out", "logged-in")).toContain("logged out");
    expect(envoyStateNotice("personal", "revoked", undefined)).toContain(
      "teleclaude envoy login personal",
    );
    expect(envoyStateNotice("personal", "frozen", "logged-in")).toContain("froze");
    expect(envoyStateNotice("personal", "unavailable", "logged-in")).toContain(
      "teleclaude envoy status",
    );
  });

  it("makes a sound: the account is the owner's own", () => {
    expect(noticeSilent("envoy", true)).toBe(false);
  });
});
