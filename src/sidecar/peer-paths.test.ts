import { describe, expect, it } from "vitest";
import { cachedGroups, type PathUser, permits } from "./peer-paths.js";

const alice: PathUser = { uid: 1001, user: "alice", groups: [100, 200] };

describe("permits", () => {
  it("uses the owner bits for the file's owner, even when others' bits would allow", () => {
    expect(permits({ uid: 1001, gid: 5, mode: 0o644 }, alice, 4)).toBe(true);
    expect(permits({ uid: 1001, gid: 5, mode: 0o044 }, alice, 4)).toBe(false);
  });

  it("uses the group bits for a member of the file's group", () => {
    expect(permits({ uid: 0, gid: 200, mode: 0o640 }, alice, 4)).toBe(true);
    expect(permits({ uid: 0, gid: 200, mode: 0o604 }, alice, 4)).toBe(false);
  });

  it("uses the others' bits for everyone else", () => {
    expect(permits({ uid: 0, gid: 5, mode: 0o644 }, alice, 4)).toBe(true);
    expect(permits({ uid: 0, gid: 5, mode: 0o640 }, alice, 4)).toBe(false);
    expect(permits({ uid: 0, gid: 5, mode: 0o600 }, alice, 4)).toBe(false);
  });

  it("asks for every bit wanted (a folder to read and enter)", () => {
    expect(permits({ uid: 0, gid: 5, mode: 0o755 }, alice, 5)).toBe(true);
    expect(permits({ uid: 0, gid: 5, mode: 0o711 }, alice, 5)).toBe(false);
    expect(permits({ uid: 0, gid: 5, mode: 0o711 }, alice, 1)).toBe(true);
  });
});

describe("cachedGroups", () => {
  it("asks once a minute per user", async () => {
    let asked = 0;
    let now = 0;
    const groups = cachedGroups(
      async () => {
        asked++;
        return [asked];
      },
      () => now,
    );
    expect(await groups("alice")).toEqual([1]);
    expect(await groups("alice")).toEqual([1]);
    now = 61_000;
    expect(await groups("alice")).toEqual([2]);
    expect(asked).toBe(2);
  });
});
