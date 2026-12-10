import { describe, expect, it } from "vitest";
import { classifyJoin, describeJoinSource, parseJoinSource } from "./join-source.js";

const OWNER = 1;
const EVE = 3;
const eve = { id: EVE, username: "eve" };
const mod = { id: 5, username: "mod", name: "Mo D" };

describe("classifyJoin", () => {
  it("tells each way in apart", () => {
    expect(classifyJoin({ joinerId: EVE, from: eve }, OWNER)).toEqual({
      kind: "direct",
      ownerInvited: false,
    });
    expect(classifyJoin({ joinerId: EVE, from: mod }, OWNER)).toEqual({
      kind: "added",
      by: mod,
      ownerInvited: false,
    });
    const link = { link: "https://t.me/+AbCdEf", name: "Friends", creator: mod };
    expect(classifyJoin({ joinerId: EVE, from: eve, link }, OWNER)).toEqual({
      kind: "link",
      link,
      ownerInvited: false,
    });
    expect(classifyJoin({ joinerId: EVE, from: mod, link, viaJoinRequest: true }, OWNER)).toEqual({
      kind: "request",
      by: mod,
      link,
      ownerInvited: false,
    });
    expect(classifyJoin({ joinerId: EVE, from: eve, viaJoinRequest: true }, OWNER)).toEqual({
      kind: "request",
      ownerInvited: false,
    });
    expect(classifyJoin({ joinerId: EVE, from: eve, link, viaFolderLink: true }, OWNER)).toEqual({
      kind: "folder",
      link,
      ownerInvited: false,
    });
  });

  it("keeps the creator of a link another administrator made, though the link is shortened", () => {
    const shortened = { link: "https://t.me/+AbC…", creator: mod };
    const source = classifyJoin({ joinerId: EVE, from: eve, link: shortened }, OWNER);
    expect(source.link?.creator).toEqual(mod);
    expect(describeJoinSource(source)).toBe("via a link (made by @mod)");
  });

  it("marks the owner's guests: added by them, their link, or a request they approved", () => {
    const owner = { id: OWNER, username: "boss" };
    expect(classifyJoin({ joinerId: EVE, from: owner }, OWNER).ownerInvited).toBe(true);
    expect(
      classifyJoin({ joinerId: EVE, from: eve, link: { creator: owner } }, OWNER).ownerInvited,
    ).toBe(true);
    expect(
      classifyJoin({ joinerId: EVE, from: owner, viaJoinRequest: true }, OWNER).ownerInvited,
    ).toBe(true);
    expect(
      classifyJoin(
        { joinerId: EVE, from: eve, link: { creator: owner }, viaFolderLink: true },
        OWNER,
      ).ownerInvited,
    ).toBe(true);
    expect(classifyJoin({ joinerId: OWNER, from: owner }, OWNER).ownerInvited).toBe(false);
  });
});

describe("describeJoinSource", () => {
  it("says how they joined in a few words", () => {
    expect(describeJoinSource({ kind: "added", by: mod, ownerInvited: false })).toBe(
      "added by @mod",
    );
    expect(
      describeJoinSource({
        kind: "request",
        by: { id: OWNER },
        link: { name: "Friends" },
        ownerInvited: true,
      }),
    ).toBe('join request approved by user 1, via the link "Friends", invited by the owner');
    expect(describeJoinSource({ kind: "folder", ownerInvited: false })).toBe("via a chat folder");
    expect(describeJoinSource({ kind: "direct", ownerInvited: false })).toMatch(/on their own/);
  });
});

describe("parseJoinSource", () => {
  it("reads a stored source back, and refuses what isn't one", () => {
    const source = {
      kind: "link",
      link: { name: "F", creator: mod, approval: false },
      ownerInvited: false,
    };
    expect(parseJoinSource(JSON.parse(JSON.stringify(source)))).toEqual(source);
    expect(parseJoinSource({ kind: "teleport", ownerInvited: true })).toBeUndefined();
    expect(parseJoinSource("added")).toBeUndefined();
  });
});
